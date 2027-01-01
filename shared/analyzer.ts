import type {
  AnalyzerParams,
  DiscountStatus,
  PriceAnalysis,
  PricePoint,
  Verdict,
} from './types.ts';
import { DEFAULT_ANALYZER_PARAMS } from './types.ts';

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function roundRub(value: number): number {
  return Math.round(value);
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function trimmedMean(values: number[], trimRatio = 0.1): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const trimCount = Math.floor(sorted.length * trimRatio);
  const sliced = sorted.slice(trimCount, sorted.length - trimCount);
  const target = sliced.length > 0 ? sliced : sorted;
  return target.reduce((sum, v) => sum + v, 0) / target.length;
}

export function stdDev(values: number[], meanValue: number): number {
  if (values.length < 2) return 0;
  const variance =
    values.reduce((acc, v) => acc + Math.pow(v - meanValue, 2), 0) /
    (values.length - 1);
  return Math.sqrt(variance);
}

/**
 * Simple OLS slope (RUB per day) converted to RUB per week.
 */
export function linearSlopePerWeek(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const xMean = (n - 1) / 2;
  const yMean = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - xMean;
    num += dx * (values[i] - yMean);
    den += dx * dx;
  }
  if (den === 0) return 0;
  return roundRub((num / den) * 7);
}

export function computeRollingMedian(values: number[], windowSize = 7): number[] {
  return values.map((_, idx) => {
    const start = Math.max(0, idx - windowSize + 1);
    return roundRub(median(values.slice(start, idx + 1)));
  });
}

/**
 * Mirrors the Python FastAPI Pandas/Scikit-learn fake-discount detection pipeline:
 * 1. Computes baseline median over historical window (excluding the last 14-day promo zone when available).
 * 2. Detects pre-promo artificial spike inside the last 18 days.
 * 3. Compares claimed old price discount vs real discount relative to baseline median.
 * 4. Returns verdict: buy ("Покупать"), avoid ("Фейковая скидка"), or wait ("Подождать").
 */
export function analyzePriceHistory(
  history: PricePoint[],
  currentPrice: number,
  claimedOldPrice: number,
  rawParams: Partial<AnalyzerParams> = {},
): PriceAnalysis {
  const params: AnalyzerParams = {
    days: clamp(rawParams.days ?? DEFAULT_ANALYZER_PARAMS.days, 14, 180),
    spikeThresholdPct: clamp(
      rawParams.spikeThresholdPct ?? DEFAULT_ANALYZER_PARAMS.spikeThresholdPct,
      5,
      40,
    ),
    inflationThresholdPct: clamp(
      rawParams.inflationThresholdPct ?? DEFAULT_ANALYZER_PARAMS.inflationThresholdPct,
      5,
      50,
    ),
    minRealDropPct: clamp(
      rawParams.minRealDropPct ?? DEFAULT_ANALYZER_PARAMS.minRealDropPct,
      2,
      30,
    ),
  };

  const windowPoints = history.slice(-params.days);
  const prices = windowPoints.map((p) => p.price);
  const safeCurrent = currentPrice || prices[prices.length - 1] || 0;
  const safeOld = Math.max(claimedOldPrice || safeCurrent, safeCurrent);

  const prePromoSlice =
    windowPoints.length > 24 ? windowPoints.slice(0, -14) : windowPoints;
  const baselinePrices = prePromoSlice.map((p) => p.price);
  const baselineMedian = roundRub(median(baselinePrices));
  const baselineTrimmedMean = roundRub(trimmedMean(baselinePrices, 0.1));
  const sd = stdDev(baselinePrices, baselineTrimmedMean);

  const minPrice = prices.length ? Math.min(...prices) : safeCurrent;
  const maxPrice = prices.length ? Math.max(...prices) : safeCurrent;

  // Detect spike in recent 18 days excluding today
  const recentWindow =
    windowPoints.length > 6 ? windowPoints.slice(-18, -1) : windowPoints;
  let prePromoPeak = safeCurrent;
  let peakIndexInWindow = -1;
  for (let i = 0; i < recentWindow.length; i++) {
    if (recentWindow[i].price >= prePromoPeak) {
      prePromoPeak = recentWindow[i].price;
      peakIndexInWindow = windowPoints.length - 18 + i;
      if (peakIndexInWindow < 0) peakIndexInWindow = i;
    }
  }

  const prePromoSpikePct =
    baselineMedian > 0
      ? round1(((prePromoPeak - baselineMedian) / baselineMedian) * 100)
      : 0;
  const oldPriceInflationPct =
    baselineMedian > 0
      ? round1(((safeOld - baselineMedian) / baselineMedian) * 100)
      : 0;
  const claimedDiscountPct =
    safeOld > 0 ? round1(((safeOld - safeCurrent) / safeOld) * 100) : 0;
  const trueDiscountPct =
    baselineMedian > 0
      ? round1(((baselineMedian - safeCurrent) / baselineMedian) * 100)
      : 0;
  const discountGapPct = round1(Math.max(0, claimedDiscountPct - trueDiscountPct));
  const zScore = sd > 0 ? round1((safeCurrent - baselineTrimmedMean) / sd) : 0;

  const trendSlice = prices.slice(-21);
  const trendSlopePerWeek = linearSlopePerWeek(trendSlice);
  const rollingMedian = computeRollingMedian(prices, 7);

  const hasArtificialSpike =
    prePromoSpikePct >= params.spikeThresholdPct &&
    claimedDiscountPct >= 10 &&
    trueDiscountPct < params.minRealDropPct;

  const hasInflatedCrossedPrice =
    oldPriceInflationPct >= params.inflationThresholdPct &&
    claimedDiscountPct >= 12 &&
    trueDiscountPct < Math.max(4, params.minRealDropPct - 2);

  const isFakeDiscount = hasArtificialSpike || hasInflatedCrossedPrice;

  let discountStatus: DiscountStatus = 'normal';
  let verdict: Verdict = 'wait';
  let verdictLabel = 'Подождать';
  let discountLabel = 'Обычная цена';
  let explanation = '';
  let fakeZoneStartDate: string | null = null;
  let fakeZoneEndDate: string | null = null;

  if (isFakeDiscount) {
    discountStatus = 'fake';
    verdict = 'avoid';
    verdictLabel = 'Фейковая скидка';
    discountLabel = 'Завышение перед акцией';

    const startIdx = Math.max(0, (peakIndexInWindow >= 0 ? peakIndexInWindow : windowPoints.length - 10) - 3);
    const endIdx = Math.min(windowPoints.length - 1, Math.max(startIdx + 2, windowPoints.length - 1));
    fakeZoneStartDate = windowPoints[startIdx]?.date ?? null;
    fakeZoneEndDate = windowPoints[endIdx]?.date ?? null;

    if (hasArtificialSpike) {
      explanation = `Заявлено −${claimedDiscountPct}%, но перед акцией цена поднималась на +${prePromoSpikePct}% к медиане (${formatNum(baselineMedian)} ₽). Реальная разница от базы: ${trueDiscountPct >= 0 ? '−' : '+'}${Math.abs(trueDiscountPct)}%.`;
    } else {
      explanation = `Зачёркнутая цена (${formatNum(safeOld)} ₽) на +${oldPriceInflationPct}% выше медианы за период (${formatNum(baselineMedian)} ₽). Фактическая выгода составляет всего ${trueDiscountPct >= 0 ? '−' : '+'}${Math.abs(trueDiscountPct)}%.`;
    }
  } else if (
    trueDiscountPct >= params.minRealDropPct ||
    (safeCurrent <= minPrice * 1.03 && trueDiscountPct >= 3)
  ) {
    discountStatus = 'genuine';
    verdict = 'buy';
    verdictLabel = 'Покупать';
    discountLabel = 'Честная скидка';
    explanation = `Цена на ${trueDiscountPct}% ниже медианы (${formatNum(baselineMedian)} ₽), Z-score ${zScore}. Предпродажного скачка не зафиксировано (пик +${Math.max(0, prePromoSpikePct)}%).`;
  } else {
    discountStatus = 'normal';
    verdict = 'wait';
    verdictLabel = 'Подождать';
    discountLabel = 'Обычная цена';
    const trendWord =
      trendSlopePerWeek < -250
        ? 'нисходящий тренд'
        : trendSlopePerWeek > 250
          ? 'цена растёт'
          : 'цена стабильна';
    explanation = `Отклонение от медианы (${formatNum(baselineMedian)} ₽) составляет ${trueDiscountPct >= 0 ? '−' : '+'}${Math.abs(trueDiscountPct)}%, ${trendWord} (${trendSlopePerWeek >= 0 ? '+' : ''}${formatNum(trendSlopePerWeek)} ₽/нед). Стоит дождаться снижения ниже ${formatNum(roundRub(baselineMedian * (1 - params.minRealDropPct / 100)))} ₽.`;
  }

  return {
    currentPrice: safeCurrent,
    claimedOldPrice: safeOld,
    baselineMedian,
    trimmedMean: baselineTrimmedMean,
    minPrice,
    maxPrice,
    prePromoPeak,
    prePromoSpikePct,
    oldPriceInflationPct,
    claimedDiscountPct,
    trueDiscountPct,
    discountGapPct,
    zScore,
    trendSlopePerWeek,
    discountStatus,
    isFakeDiscount,
    verdict,
    verdictLabel,
    discountLabel,
    explanation,
    fakeZoneStartDate,
    fakeZoneEndDate,
    rollingMedian,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatNum(value: number): string {
  return Math.round(value).toLocaleString('ru-RU');
}

/**
 * Computes normalized price volatility (coefficient of variation in %).
 */
export function computeVolatilityPct(history: PricePoint[]): number {
  if (history.length < 2) return 0;
  const prices = history.map((p) => p.price);
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
  if (mean <= 0) return 0;
  const sd = stdDev(prices, mean);
  return round1((sd / mean) * 100);
}

/**
 * Derives a deterministic 0..100 estimated demand/traffic interest curve
 * aligned with price drops and pre-promo spikes.
 */
export function buildTrafficIndex(
  history: PricePoint[],
  baselineMedian: number,
  isFakeDiscount: boolean,
  seed: number,
): { date: string; index: number }[] {
  const safeBase = Math.max(1, baselineMedian);
  return history.map((pt, i) => {
    const wave = Math.sin((i / 7) + seed * 0.37) * 9;
    const priceGap = (safeBase - pt.price) / safeBase; // positive when cheaper
    const dropBoost = priceGap > 0 ? Math.min(34, priceGap * 190) : 0;
    const isPromoTail = i >= history.length - 14;
    const fakePromoBurst =
      isFakeDiscount && isPromoTail
        ? 18 + Math.sin(((i - (history.length - 14)) / 14) * Math.PI) * 20
        : 0;
    const raw = 44 + wave + dropBoost + fakePromoBurst;
    return {
      date: pt.date,
      index: Math.round(clamp(raw, 12, 99)),
    };
  });
}
