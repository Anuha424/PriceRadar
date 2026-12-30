export type CurrencyCode = 'RUB' | 'USD' | 'EUR' | 'KZT' | 'BYN' | 'UZS';
export type Lang = 'ru' | 'en';

export const CURRENCY_META: Record<
  CurrencyCode,
  {
    code: CurrencyCode;
    symbol: string;
    symbolEn: string;
    label: string;
    labelEn: string;
    rateFromRub: number;
    decimals: number;
  }
> = {
  RUB: { code: 'RUB', symbol: '₽', symbolEn: '₽', label: 'RUB ₽', labelEn: 'RUB ₽', rateFromRub: 1, decimals: 0 },
  USD: { code: 'USD', symbol: '$', symbolEn: '$', label: 'USD $', labelEn: 'USD $', rateFromRub: 1 / 92, decimals: 2 },
  EUR: { code: 'EUR', symbol: '€', symbolEn: '€', label: 'EUR €', labelEn: 'EUR €', rateFromRub: 1 / 100, decimals: 2 },
  KZT: { code: 'KZT', symbol: '₸', symbolEn: '₸', label: 'KZT ₸', labelEn: 'KZT ₸', rateFromRub: 5.2, decimals: 0 },
  BYN: { code: 'BYN', symbol: 'Br', symbolEn: 'Br', label: 'BYN Br', labelEn: 'BYN Br', rateFromRub: 1 / 28.5, decimals: 2 },
  UZS: { code: 'UZS', symbol: 'сум', symbolEn: "so'm", label: 'UZS сум', labelEn: "UZS so'm", rateFromRub: 140, decimals: 0 },
};

export const CURRENCY_LIST: CurrencyCode[] = ['RUB', 'USD', 'EUR', 'KZT', 'BYN', 'UZS'];

export function getCurrencySymbol(currency: CurrencyCode, lang: Lang = 'ru'): string {
  return lang === 'en' ? CURRENCY_META[currency].symbolEn : CURRENCY_META[currency].symbol;
}

export function getCurrencyLabel(currency: CurrencyCode, lang: Lang = 'ru'): string {
  return lang === 'en' ? CURRENCY_META[currency].labelEn : CURRENCY_META[currency].label;
}

export function convertFromRub(rubValue: number, currency: CurrencyCode): number {
  const meta = CURRENCY_META[currency];
  return rubValue * meta.rateFromRub;
}

export function convertToRub(value: number, currency: CurrencyCode): number {
  const meta = CURRENCY_META[currency];
  return Math.round(value / meta.rateFromRub);
}

export function formatPrice(
  rubValue: number,
  currency: CurrencyCode = 'RUB',
  lang: Lang = 'ru',
): string {
  const meta = CURRENCY_META[currency];
  const converted = rubValue * meta.rateFromRub;
  const locale = lang === 'en' ? 'en-US' : 'ru-RU';
  const formatted = converted.toLocaleString(locale, {
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals,
  });
  const sym = getCurrencySymbol(currency, lang);
  return `${formatted} ${sym}`;
}

export function formatSignedPrice(
  rubDelta: number,
  currency: CurrencyCode = 'RUB',
  lang: Lang = 'ru',
): string {
  const sym = getCurrencySymbol(currency, lang);
  if (Math.abs(rubDelta) < 0.0001) {
    return `0 ${sym}`;
  }
  const meta = CURRENCY_META[currency];
  const converted = Math.abs(rubDelta) * meta.rateFromRub;
  const sign = rubDelta > 0 ? '+' : '−';
  const locale = lang === 'en' ? 'en-US' : 'ru-RU';
  const formatted = converted.toLocaleString(locale, {
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals,
  });
  return `${sign}${formatted} ${sym}`;
}

export function formatRub(value: number): string {
  return formatPrice(value, 'RUB', 'ru');
}

export function formatSignedRub(delta: number): string {
  return formatSignedPrice(delta, 'RUB', 'ru');
}

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}`;
}

export function formatTime(iso: string, lang: Lang = 'ru'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(lang === 'en' ? 'en-GB' : 'ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function detectMarketplaceFromUrl(url: string): 'ozon' | 'wb' | 'yandex' | null {
  const lower = url.toLowerCase();
  if (lower.includes('ozon.ru')) return 'ozon';
  if (lower.includes('wildberries.ru') || lower.includes('wb.ru')) return 'wb';
  if (lower.includes('market.yandex.ru') || lower.includes('yandex.ru/product')) return 'yandex';
  return null;
}

export function extractSkuFromUrl(url: string): string {
  const matches = url.match(/(\d{6,14})/);
  return matches ? matches[1] : String(Math.floor(100000000 + Math.random() * 899999999));
}
