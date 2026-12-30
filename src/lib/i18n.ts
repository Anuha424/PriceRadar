import type {
  AnalyzerParams,
  Marketplace,
  PriceAnalysis,
} from '../../shared/types.ts';
import { formatPrice, type CurrencyCode, type Lang } from './format.ts';

export type { Lang };

const MARKETPLACE_NAMES: Record<Marketplace, { ru: string; en: string; shortRu: string; shortEn: string }> = {
  ozon: { ru: 'Ozon', en: 'Ozon', shortRu: 'Ozon', shortEn: 'Ozon' },
  wb: { ru: 'Wildberries', en: 'Wildberries', shortRu: 'WB', shortEn: 'WB' },
  yandex: { ru: 'Яндекс Маркет', en: 'Yandex Market', shortRu: 'Я.Маркет', shortEn: 'Y.Market' },
};

const CATEGORY_MAP_EN: Record<string, string> = {
  'Аудио': 'Audio',
  'Техника для дома': 'Home Appliances',
  'Кухонная техника': 'Kitchen Appliances',
  'Комплектующие': 'PC Components',
  'Мониторы': 'Monitors',
  'Периферия': 'Peripherals',
  'Носимые устройства': 'Wearables',
  'Электроника': 'Electronics',
};

const BLUEPRINT_SUMMARY_EN: Record<string, string> = {
  'go-main':
    'Fiber v2 HTTP API, goroutine worker pool (goquery/colly), Redis Streams scheduler, and SSE hub for real-time price streaming.',
  'go-mod':
    'Go module dependencies: Fiber v2, goquery HTML parser, and Redis client.',
  'go-dockerfile':
    'Multi-stage minimal Docker build for Go API Gateway (~18 MB).',
  'py-playwright':
    'Async Playwright scraper for Ozon, Wildberries, and Yandex Market with JS rendering and basic anti-bot headers.',
  'py-fastapi':
    'FastAPI service powered by Pandas and Scikit-learn: computes baseline median, pre-promo spike, Z-score, trend slope, and Buy/Wait/Fake verdict.',
  'py-req':
    'Python dependencies for Playwright, FastAPI, Pandas, and Scikit-learn.',
  'py-dockerfile':
    'Container image for FastAPI analytics and Playwright Chromium worker.',
  'web-lite-html':
    'Lightweight dashboard without heavy JS frameworks: plain HTML, HTMX, EventSource SSE, Tailwind CSS, and Chart.js.',
  'docker-compose':
    'Unified Docker Compose orchestration for Go Gateway, Python Playwright, FastAPI ML, Redis Streams, and TimescaleDB.',
};

const BLUEPRINT_SERVICE_EN: Record<string, string> = {
  'go-core': 'Go Core & API Gateway',
  'python-ml': 'Python Playwright & ML',
  'web-lite': 'HTML + HTMX + Chart.js',
  'infra': 'Docker Compose',
};

export function localizeMarketplace(mp: Marketplace, lang: Lang, short = false): string {
  const m = MARKETPLACE_NAMES[mp];
  if (short) return lang === 'en' ? m.shortEn : m.shortRu;
  return lang === 'en' ? m.en : m.ru;
}

export function localizeCategory(category: string, lang: Lang): string {
  if (lang === 'ru') return category;
  return CATEGORY_MAP_EN[category] ?? category;
}

export function localizeBlueprintSummary(id: string, fallback: string, lang: Lang): string {
  if (lang === 'ru') return fallback;
  return BLUEPRINT_SUMMARY_EN[id] ?? fallback;
}

export function localizeBlueprintService(
  service: 'go-core' | 'python-ml' | 'web-lite' | 'infra',
  fallback: string,
  lang: Lang,
): string {
  if (lang === 'ru') return fallback;
  return BLUEPRINT_SERVICE_EN[service] ?? fallback;
}

export function getLocalizedAnalysis(
  analysis: PriceAnalysis,
  params: AnalyzerParams,
  currency: CurrencyCode,
  lang: Lang,
): { verdictLabel: string; discountLabel: string; explanation: string } {
  const med = formatPrice(analysis.baselineMedian, currency, lang);
  const oldP = formatPrice(analysis.claimedOldPrice, currency, lang);
  const targetDrop = formatPrice(
    Math.round(analysis.baselineMedian * (1 - params.minRealDropPct / 100)),
    currency,
    lang,
  );
  const weeklySlope = formatPrice(Math.abs(analysis.trendSlopePerWeek), currency, lang);
  const slopeSign = analysis.trendSlopePerWeek >= 0 ? '+' : '−';
  const trueSign = analysis.trueDiscountPct >= 0 ? '−' : '+';
  const trueAbs = Math.abs(analysis.trueDiscountPct);

  if (lang === 'ru') {
    if (analysis.isFakeDiscount) {
      const hasSpike =
        analysis.prePromoSpikePct >= params.spikeThresholdPct &&
        analysis.claimedDiscountPct >= 10 &&
        analysis.trueDiscountPct < params.minRealDropPct;
      return {
        verdictLabel: 'Фейковая скидка',
        discountLabel: 'Завышение перед акцией',
        explanation: hasSpike
          ? `Заявлено −${analysis.claimedDiscountPct}%, но перед акцией цена поднималась на +${analysis.prePromoSpikePct}% к медиане (${med}). Реальная разница от базы: ${trueSign}${trueAbs}%.`
          : `Зачёркнутая цена (${oldP}) на +${analysis.oldPriceInflationPct}% выше медианы за период (${med}). Фактическая выгода составляет всего ${trueSign}${trueAbs}%.`,
      };
    }
    if (analysis.verdict === 'buy') {
      return {
        verdictLabel: 'Покупать',
        discountLabel: 'Честная скидка',
        explanation: `Цена на ${analysis.trueDiscountPct}% ниже медианы (${med}), Z-score ${analysis.zScore}. Предпродажного скачка не зафиксировано (пик +${Math.max(0, analysis.prePromoSpikePct)}%).`,
      };
    }
    const trendWord =
      analysis.trendSlopePerWeek < -250
        ? 'нисходящий тренд'
        : analysis.trendSlopePerWeek > 250
          ? 'цена растёт'
          : 'цена стабильна';
    return {
      verdictLabel: 'Подождать',
      discountLabel: 'Обычная цена',
      explanation: `Отклонение от медианы (${med}) составляет ${trueSign}${trueAbs}%, ${trendWord} (${slopeSign}${weeklySlope}/нед). Стоит дождаться снижения ниже ${targetDrop}.`,
    };
  }

  // English localization
  if (analysis.isFakeDiscount) {
    const hasSpike =
      analysis.prePromoSpikePct >= params.spikeThresholdPct &&
      analysis.claimedDiscountPct >= 10 &&
      analysis.trueDiscountPct < params.minRealDropPct;
    return {
      verdictLabel: 'Fake discount',
      discountLabel: 'Pre-promo markup',
      explanation: hasSpike
        ? `Claimed −${analysis.claimedDiscountPct}%, but price spiked +${analysis.prePromoSpikePct}% above median (${med}) before the promo. Real gap vs baseline: ${trueSign}${trueAbs}%.`
        : `Crossed-out price (${oldP}) is +${analysis.oldPriceInflationPct}% above the period median (${med}). Actual saving is only ${trueSign}${trueAbs}%.`,
    };
  }
  if (analysis.verdict === 'buy') {
    return {
      verdictLabel: 'Buy now',
      discountLabel: 'Genuine discount',
      explanation: `Price is ${analysis.trueDiscountPct}% below median (${med}), Z-score ${analysis.zScore}. No pre-promo spike detected (peak +${Math.max(0, analysis.prePromoSpikePct)}%).`,
    };
  }
  const trendWordEn =
    analysis.trendSlopePerWeek < -250
      ? 'downward trend'
      : analysis.trendSlopePerWeek > 250
        ? 'price rising'
        : 'price stable';
  return {
    verdictLabel: 'Wait',
    discountLabel: 'Normal price',
    explanation: `Deviation from median (${med}) is ${trueSign}${trueAbs}%, ${trendWordEn} (${slopeSign}${weeklySlope}/wk). Wait for a drop below ${targetDrop}.`,
  };
}

export const PATCHS_TEXT_EN = `PRICERADAR — PATCHS.TXT
========================

Status: Update coming soon!

Upcoming marketplaces and stores to be added to monitoring:
- DNS (dns-shop.ru)
- Citilink (citilink.ru)
- M.Video & Eldorado (mvideo.ru, eldorado.ru)
- Megamarket (megamarket.ru)
- Avito (avito.ru — listings & used tech tracking)
- AliExpress Russia (aliexpress.ru)

More planned features:
- Extended Playwright parsing rules for JS-heavy product cards.
- CSV & Excel price history export in your active currency.
- Historical FX rate tracking for more accurate cross-currency comparisons.
- Telegram & Email price drop notifications.

Note: Exchange rates in the currency switcher are indicative
(base storage currency in the database is RUB ₽).`;

export const UI_TEXT = {
  ru: {
    brand: 'ПрайсРадар',
    nav: {
      monitor: 'Мониторинг',
      analytics: 'Аналитика и ML',
      alerts: 'Оповещения',
      blueprints: 'Архитектура и код',
    },
    titles: {
      monitor: 'Мониторинг цен',
      analytics: 'Аналитика и ML',
      alerts: 'Оповещения о ценах',
      blueprints: 'Архитектура и код сервисов',
    },
    stream: {
      live: 'SSE активен',
      reconnecting: 'Переподключение',
      connecting: 'Подключение',
      workers: 'Воркеры',
      inCloud: 'В облаке',
      itemsUnit: 'поз.',
    },
    updates: {
      title: 'Скоро обновление',
      subtitle: 'Новые магазины · PATCHS.TXT',
      modalSub: 'План ближайших обновлений и новых магазинов',
      download: 'Скачать PATCHS.TXT',
      close: 'Закрыть',
      loading: 'Загрузка PATCHS.TXT…',
    },
    header: {
      themeToLight: 'Включить светлую тему',
      themeToDark: 'Включить тёмную тему',
      currencyAria: 'Выбор валюты',
      langAria: 'Переключение языка',
      signIn: 'Войти',
      addProduct: 'Добавить товар',
      openMenu: 'Открыть меню',
      closeMenu: 'Закрыть меню',
    },
    cloudNudge: {
      text: 'Ваш облачный список в Firestore пока пуст. Сохраните стартовую подборку (5 товаров) в аккаунт?',
      action: 'Сохранить в облако',
      saving: 'Сохранение…',
    },
    kpi: {
      tracked: 'Отслеживается товаров',
      trackedSub: 'Ozon · WB · Я.Маркет',
      buyNow: 'Покупать сейчас',
      buyNowSub: 'подтверждённые скидки',
      fake: 'Фейковые скидки',
      fakeSub: 'обнаружено завышение',
      hitTarget: 'Достигли целевой цены',
      hitTargetSub: 'готовы к заказу',
    },
    inspector: {
      cardLink: 'Карточка',
      days: 'дн.',
      target: 'Цель',
      save: 'Сохранить',
      check: 'Проверить',
      min: 'Мин',
      max: 'Макс',
      empty: 'Выберите товар в таблице ниже для просмотра графика',
      chartPrice: 'Цена товара',
      chartMedian: 'Скользящая медиана (7д)',
      chartTarget: 'Целевая цена',
      fakeZone: 'Зона завышения',
    },
    feed: {
      title: 'Лента обновлений (SSE)',
      subtitle: 'Поток котировок без перезагрузки',
      sweep: 'Опрос',
      empty: 'Ожидание событий от сборщика…',
    },
    table: {
      searchPlaceholder: 'Поиск по названию, артикулу или категории…',
      all: 'Все',
      allVerdicts: 'Все вердикты',
      verdictBuy: 'Покупать',
      verdictWait: 'Подождать',
      verdictAvoid: 'Фейковая скидка',
      emptyFiltered: 'По выбранным фильтрам товаров не найдено',
      resetFilters: 'Сбросить фильтры',
      colProduct: 'Товар',
      colPrice: 'Цена',
      colVsMedian: 'К медиане',
      colTarget: 'Цель',
      colVerdict: 'Вердикт',
      colActions: 'Управление',
      storefront: 'витрина',
      paused: 'На паузе',
      pause: 'Пауза',
      resume: 'Возобновить',
      delete: 'Удалить',
      retry: 'Повторить',
    },
    analytics: {
      kpiGenuine: 'Честные скидки (Покупать)',
      kpiGenuineSub: 'ниже медианы на',
      kpiFake: 'Фейковые скидки',
      kpiFakeSub: 'отсечено детектором',
      kpiWait: 'Ожидание (Подождать)',
      kpiWaitSub: 'в пределах нормы',
      kpiGap: 'Среднее завышение скидки',
      kpiGapSub: 'разница заявленной и реальной',
      thresholdsTitle: 'Пороги детектора скидок',
      thresholdsSub: 'Параметры зеркалят модель Python FastAPI (Pandas + Scikit-learn)',
      resetThresholds: 'Сбросить к значениям по умолчанию',
      medianWindow: 'Окно базовой медианы',
      daysUnit: 'дней',
      spikeThreshold: 'Порог скачка перед акцией',
      spikeHint: 'Если за 18 дней до скидки цена подскакивала выше порога к медиане — флаг фейковой акции.',
      inflationThreshold: 'Завышение зачёркнутой цены',
      inflationHint: 'Максимально допустимый отрыв «старой» цены на витрине от реальной медианы.',
      minDrop: 'Минимум для «Покупать»',
      minDropHint: 'Реальное снижение ниже медианы, необходимое для рекомендации к покупке.',
      claimedVsRealTitle: 'Заявленная vs реальная скидка (Chart.js)',
      claimedVsRealSub: 'Сравнение витринного процента от зачёркнутой цены и фактической экономии к медиане за',
      claimedLabel: 'Заявленная скидка, %',
      realLabel: 'Реальная скидка к медиане, %',
      mpSectionTitle: 'Распределение по площадкам (Ozon, WB, Яндекс Маркет)',
      mpSectionSub: 'Структура вердиктов и сравнение честности скидок между маркетплейсами',
      mpFilterAll: 'Все площадки',
      mpChartBuy: 'Покупать',
      mpChartWait: 'Подождать',
      mpChartFake: 'Фейковая скидка',
      mpColStore: 'Площадка',
      mpColCount: 'Товаров',
      mpColBuyShare: 'Честные',
      mpColFakeShare: 'Фейк',
      mpColAvgReal: 'Ср. реальная скидка',
      mpColSavings: 'Реальная экономия',
      mpColBest: 'Лучшее предложение',
      auditTitle: 'Протокол статистического аудита',
      colMedian: 'Медиана',
      colPeak: 'Пик до акции',
      colClaimed: 'Заявлено',
      colReal: 'Реально',
      colTrend: 'Тренд / нед',
      colVerdict: 'Вердикт',
      noData: 'Нет товаров на выбранной площадке.',
    },
    alerts: {
      cloudTitle: 'Облачная синхронизация оповещений',
      cloudSub: 'Сейчас правила действуют только в текущей сессии браузера. Войдите в аккаунт, чтобы сохранять их в Firebase Firestore.',
      signInGoogle: 'Войти через Google',
      newTitle: 'Новое правило уведомления',
      newSub: 'Срабатывает автоматически при поступлении события из SSE-потока',
      product: 'Товар',
      currentPrice: 'Текущая цена',
      notifyBelow: 'Уведомить при цене ниже',
      createBtn: 'Создать оповещение',
      saving: 'Сохранение…',
      activeTitle: 'Активные правила',
      synced: 'Синхронизировано с Firestore',
      local: 'Локальный режим',
      emptyTitle: 'Нет настроенных оповещений',
      emptySub: 'Выберите товар слева и задайте целевую цену, чтобы получить сигнал при её достижении.',
      colProduct: 'Товар',
      colThreshold: 'Порог',
      colStatus: 'Статус',
      colUpdated: 'Обновлено',
      colActions: 'Действия',
      triggered: 'Сработало',
      paused: 'На паузе',
      waiting: 'Ожидание цены',
      errNoProduct: 'Сначала добавьте хотя бы один товар.',
      errBadPrice: 'Укажите корректную целевую цену.',
    },
    blueprints: {
      loading: 'Загрузка комплекта исходных файлов…',
      archTitle: 'Продакшн-архитектура Go + Python + HTML/HTMX',
      archSub: 'Готовый комплект исходников для развёртывания через Docker Compose на вашем сервере',
      filesCount: 'файлов',
      filterAll: 'Все модули',
      copy: 'Копировать',
      copied: 'Скопировано',
      download: 'Скачать',
    },
    addModal: {
      title: 'Добавить товар в мониторинг',
      sub: 'Автоопределение площадки по ссылке Ozon, Wildberries или Яндекс Маркет',
      urlLabel: 'Ссылка на карточку товара',
      titleLabel: 'Название товара',
      titlePlaceholder: 'Например: Sony PlayStation 5 Slim 1TB',
      marketplaceLabel: 'Площадка',
      categoryLabel: 'Категория',
      currentLabel: 'Текущая',
      oldLabel: 'Старая',
      targetLabel: 'Целевая',
      modeLabel: 'Режим сборщика',
      modeFast: 'Go HTTP (быстрый)',
      modePw: 'Python Playwright (JS)',
      cancel: 'Отмена',
      submit: 'Добавить в трекинг',
      saving: 'Сохранение…',
      errTitle: 'Введите название товара (минимум 2 символа).',
      errPrice: 'Укажите корректную текущую цену в',
      errOld: 'Старая перечёркнутая цена не может быть ниже текущей.',
    },
    toasts: {
      goalHit: 'Цель достигнута',
      signInOk: 'Вход выполнен, облачная синхронизация активна',
      signInFail: 'Вход через Google отменён или заблокирован браузером',
      signOutOk: 'Вы вышли из аккаунта',
      seedOk: 'Стартовые товары сохранены в ваше облачное хранилище',
      seedFail: 'Не удалось сохранить список в Firestore',
      themeFail: 'Не удалось сохранить тему в облако',
      paramsFail: 'Не удалось сохранить пороги в облако',
      syncFail: 'Ошибка синхронизации с Firestore',
      sweepUpdated: 'Обновлено цен',
      sweepNone: 'Нет активных товаров для опроса',
      sweepFail: 'Ошибка запуска сборщика',
      added: 'Добавлен',
      pausedOn: 'Мониторинг поставлен на паузу',
      pausedOff: 'Мониторинг возобновлён',
      statusFail: 'Не удалось изменить статус мониторинга',
      targetBad: 'Некорректная целевая цена',
      targetSaved: 'Целевая цена обновлена',
      targetFail: 'Ошибка сохранения целевой цены',
      deleted: 'Удалён из мониторинга',
      deleteFail: 'Не удалось удалить товар',
      alertCreated: 'Правило оповещения создано',
    },
  },
  en: {
    brand: 'PriceRadar',
    nav: {
      monitor: 'Monitoring',
      analytics: 'Analytics & ML',
      alerts: 'Alerts',
      blueprints: 'Architecture & Code',
    },
    titles: {
      monitor: 'Price Monitoring',
      analytics: 'Analytics & ML',
      alerts: 'Price Alerts',
      blueprints: 'Service Architecture & Code',
    },
    stream: {
      live: 'SSE live',
      reconnecting: 'Reconnecting',
      connecting: 'Connecting',
      workers: 'Workers',
      inCloud: 'Cloud items',
      itemsUnit: '',
    },
    updates: {
      title: 'Update coming soon',
      subtitle: 'New stores · PATCHS.TXT',
      modalSub: 'Upcoming releases and new marketplace integrations',
      download: 'Download PATCHS.TXT',
      close: 'Close',
      loading: 'Loading PATCHS.TXT…',
    },
    header: {
      themeToLight: 'Switch to light theme',
      themeToDark: 'Switch to dark theme',
      currencyAria: 'Select currency',
      langAria: 'Switch language',
      signIn: 'Sign in',
      addProduct: 'Add product',
      openMenu: 'Open menu',
      closeMenu: 'Close menu',
    },
    cloudNudge: {
      text: 'Your Firestore watchlist is empty. Save the starter pack (5 products) to your cloud account?',
      action: 'Save to cloud',
      saving: 'Saving…',
    },
    kpi: {
      tracked: 'Tracked products',
      trackedSub: 'Ozon · WB · Y.Market',
      buyNow: 'Buy now',
      buyNowSub: 'verified real drops',
      fake: 'Fake discounts',
      fakeSub: 'markup detected',
      hitTarget: 'Target reached',
      hitTargetSub: 'ready to order',
    },
    inspector: {
      cardLink: 'Product page',
      days: 'd',
      target: 'Target',
      save: 'Save',
      check: 'Check',
      min: 'Min',
      max: 'Max',
      empty: 'Select a product in the table below to inspect its price history',
      chartPrice: 'Product price',
      chartMedian: 'Rolling median (7d)',
      chartTarget: 'Target price',
      fakeZone: 'Markup zone',
    },
    feed: {
      title: 'Live updates (SSE)',
      subtitle: 'Real-time price stream without reload',
      sweep: 'Poll',
      empty: 'Waiting for collector events…',
    },
    table: {
      searchPlaceholder: 'Search by title, SKU, or category…',
      all: 'All',
      allVerdicts: 'All verdicts',
      verdictBuy: 'Buy now',
      verdictWait: 'Wait',
      verdictAvoid: 'Fake discount',
      emptyFiltered: 'No products match the selected filters',
      resetFilters: 'Reset filters',
      colProduct: 'Product',
      colPrice: 'Price',
      colVsMedian: 'Vs median',
      colTarget: 'Target',
      colVerdict: 'Verdict',
      colActions: 'Actions',
      storefront: 'listed',
      paused: 'Paused',
      pause: 'Pause',
      resume: 'Resume',
      delete: 'Delete',
      retry: 'Retry',
    },
    analytics: {
      kpiGenuine: 'Genuine drops (Buy)',
      kpiGenuineSub: 'below median by',
      kpiFake: 'Fake discounts',
      kpiFakeSub: 'flagged by detector',
      kpiWait: 'Waitlist (Wait)',
      kpiWaitSub: 'within normal range',
      kpiGap: 'Avg discount inflation',
      kpiGapSub: 'claimed vs actual gap',
      thresholdsTitle: 'Discount detector thresholds',
      thresholdsSub: 'Parameters mirror the Python FastAPI model (Pandas + Scikit-learn)',
      resetThresholds: 'Reset to defaults',
      medianWindow: 'Baseline median window',
      daysUnit: 'days',
      spikeThreshold: 'Pre-promo spike threshold',
      spikeHint: 'If price jumped above this threshold over median within 18 days prior — flag as fake promo.',
      inflationThreshold: 'Crossed-out price markup',
      inflationHint: 'Max allowed gap between displayed old price and historical median.',
      minDrop: 'Minimum drop to Buy',
      minDropHint: 'Actual drop below median required to trigger a Buy verdict.',
      claimedVsRealTitle: 'Claimed vs real discount (Chart.js)',
      claimedVsRealSub: 'Comparing storefront markdown against real savings vs median over',
      claimedLabel: 'Claimed discount, %',
      realLabel: 'Real discount vs median, %',
      mpSectionTitle: 'Marketplace distribution (Ozon, WB, Yandex Market)',
      mpSectionSub: 'Verdict breakdown and discount fairness comparison across stores',
      mpFilterAll: 'All stores',
      mpChartBuy: 'Buy now',
      mpChartWait: 'Wait',
      mpChartFake: 'Fake discount',
      mpColStore: 'Marketplace',
      mpColCount: 'Items',
      mpColBuyShare: 'Genuine',
      mpColFakeShare: 'Fake',
      mpColAvgReal: 'Avg real drop',
      mpColSavings: 'Real savings',
      mpColBest: 'Top deal',
      auditTitle: 'Statistical audit log',
      colMedian: 'Median',
      colPeak: 'Pre-promo peak',
      colClaimed: 'Claimed',
      colReal: 'Actual',
      colTrend: 'Trend / wk',
      colVerdict: 'Verdict',
      noData: 'No products on the selected marketplace.',
    },
    alerts: {
      cloudTitle: 'Cloud alert sync',
      cloudSub: 'Rules currently apply to this browser session only. Sign in to persist them in Firebase Firestore.',
      signInGoogle: 'Sign in with Google',
      newTitle: 'New alert rule',
      newSub: 'Triggers automatically on incoming SSE price updates',
      product: 'Product',
      currentPrice: 'Current price',
      notifyBelow: 'Notify below price',
      createBtn: 'Create alert',
      saving: 'Saving…',
      activeTitle: 'Active rules',
      synced: 'Synced with Firestore',
      local: 'Local mode',
      emptyTitle: 'No alert rules yet',
      emptySub: 'Pick a product on the left and set a target price to get notified when it drops.',
      colProduct: 'Product',
      colThreshold: 'Threshold',
      colStatus: 'Status',
      colUpdated: 'Updated',
      colActions: 'Actions',
      triggered: 'Triggered',
      paused: 'Paused',
      waiting: 'Watching price',
      errNoProduct: 'Add at least one product first.',
      errBadPrice: 'Enter a valid target price.',
    },
    blueprints: {
      loading: 'Loading blueprint source files…',
      archTitle: 'Production architecture: Go + Python + HTML/HTMX',
      archSub: 'Ready-to-deploy source bundle orchestrated with Docker Compose',
      filesCount: 'files',
      filterAll: 'All modules',
      copy: 'Copy',
      copied: 'Copied',
      download: 'Download',
    },
    addModal: {
      title: 'Track new product',
      sub: 'Auto-detects Ozon, Wildberries, or Yandex Market from the link',
      urlLabel: 'Product page URL',
      titleLabel: 'Product title',
      titlePlaceholder: 'e.g. Sony PlayStation 5 Slim 1TB',
      marketplaceLabel: 'Marketplace',
      categoryLabel: 'Category',
      currentLabel: 'Current',
      oldLabel: 'Old price',
      targetLabel: 'Target',
      modeLabel: 'Scraper mode',
      modeFast: 'Go HTTP (fast)',
      modePw: 'Python Playwright (JS)',
      cancel: 'Cancel',
      submit: 'Start tracking',
      saving: 'Saving…',
      errTitle: 'Enter a product title (at least 2 characters).',
      errPrice: 'Enter a valid current price in',
      errOld: 'Old crossed-out price cannot be lower than current price.',
    },
    toasts: {
      goalHit: 'Target hit',
      signInOk: 'Signed in, cloud sync is active',
      signInFail: 'Google sign-in was cancelled or blocked',
      signOutOk: 'Signed out',
      seedOk: 'Starter products saved to your cloud account',
      seedFail: 'Failed to save list to Firestore',
      themeFail: 'Failed to save theme to cloud',
      paramsFail: 'Failed to save thresholds to cloud',
      syncFail: 'Firestore sync error',
      sweepUpdated: 'Prices updated',
      sweepNone: 'No active products to poll',
      sweepFail: 'Failed to trigger collector',
      added: 'Added',
      pausedOn: 'Tracking paused',
      pausedOff: 'Tracking resumed',
      statusFail: 'Failed to update tracking status',
      targetBad: 'Invalid target price',
      targetSaved: 'Target price updated',
      targetFail: 'Failed to save target price',
      deleted: 'Removed from tracking',
      deleteFail: 'Failed to delete product',
      alertCreated: 'Alert rule created',
    },
  },
} as const;
