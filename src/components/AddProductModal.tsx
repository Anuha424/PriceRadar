import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { Marketplace, ScrapeMode } from '../../shared/types.ts';
import {
  convertToRub,
  CURRENCY_META,
  detectMarketplaceFromUrl,
  extractSkuFromUrl,
  getCurrencySymbol,
  type CurrencyCode,
  type Lang,
} from '../lib/format.ts';
import { localizeCategory, localizeMarketplace, UI_TEXT } from '../lib/i18n.ts';

interface AddProductModalProps {
  open: boolean;
  currency: CurrencyCode;
  lang: Lang;
  onClose: () => void;
  onSubmit: (payload: {
    marketplace: Marketplace;
    sku: string;
    title: string;
    category: string;
    url: string;
    scrapeMode: ScrapeMode;
    currentPrice: number;
    claimedOldPrice: number;
    targetPrice: number;
  }) => Promise<void>;
}

const CATEGORIES = [
  'Аудио',
  'Техника для дома',
  'Кухонная техника',
  'Комплектующие',
  'Мониторы',
  'Периферия',
  'Носимые устройства',
  'Электроника',
];

export function AddProductModal({ open, currency, lang, onClose, onSubmit }: AddProductModalProps) {
  const t = UI_TEXT[lang].addModal;
  const meta = CURRENCY_META[currency];
  const sym = getCurrencySymbol(currency, lang);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [marketplace, setMarketplace] = useState<Marketplace>('ozon');
  const [category, setCategory] = useState('Электроника');
  const [scrapeMode, setScrapeMode] = useState<ScrapeMode>('fast_http');
  const [currentPrice, setCurrentPrice] = useState('');
  const [claimedOldPrice, setClaimedOldPrice] = useState('');
  const [targetPrice, setTargetPrice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleUrlChange = (value: string) => {
    setUrl(value);
    const detected = detectMarketplaceFromUrl(value);
    if (detected) {
      setMarketplace(detected);
      if (detected === 'ozon') setScrapeMode('playwright_js');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const rawCurrent = Number(currentPrice);
    const rawOld = Number(claimedOldPrice || currentPrice);
    const rawTarget = Number(targetPrice || rawCurrent * 0.9);
    const parsedCurrent = convertToRub(rawCurrent, currency);
    const parsedOld = convertToRub(rawOld, currency);
    const parsedTarget = convertToRub(rawTarget, currency);

    if (title.trim().length < 2) {
      setError(t.errTitle);
      return;
    }
    if (!Number.isFinite(rawCurrent) || rawCurrent <= 0 || parsedCurrent < 10) {
      setError(`${t.errPrice} ${meta.code}.`);
      return;
    }
    if (parsedOld < parsedCurrent) {
      setError(t.errOld);
      return;
    }

    const sku = extractSkuFromUrl(url);
    const safeUrl = url.trim().startsWith('https://')
      ? url.trim()
      : marketplace === 'ozon'
        ? `https://www.ozon.ru/product/${sku}/`
        : marketplace === 'wb'
          ? `https://www.wildberries.ru/catalog/${sku}/detail.aspx`
          : `https://market.yandex.ru/product/${sku}`;

    setSubmitting(true);
    try {
      await onSubmit({
        marketplace,
        sku,
        title: title.trim(),
        category,
        url: safeUrl,
        scrapeMode,
        currentPrice: Math.round(parsedCurrent),
        claimedOldPrice: Math.max(Math.round(parsedOld), Math.round(parsedCurrent)),
        targetPrice: Math.max(10, Math.round(parsedTarget)),
      });
      setUrl('');
      setTitle('');
      setCurrentPrice('');
      setClaimedOldPrice('');
      setTargetPrice('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errPrice);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-product-title"
    >
      <div className="w-full max-w-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2
              id="add-product-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {t.title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t.sub}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={UI_TEXT[lang].header.closeMenu}
            className="p-2 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {t.urlLabel}
            </label>
            <input
              type="url"
              value={url}
              onChange={(e) => handleUrlChange(e.target.value)}
              placeholder="https://www.ozon.ru/product/..."
              className="w-full px-3 py-2 text-sm rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {t.titleLabel}
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t.titlePlaceholder}
              className="w-full px-3 py-2 text-sm rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.marketplaceLabel}
              </label>
              <select
                value={marketplace}
                onChange={(e) => setMarketplace(e.target.value as Marketplace)}
                className="w-full px-3 py-2 text-sm rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="ozon">{localizeMarketplace('ozon', lang)}</option>
                <option value="wb">{localizeMarketplace('wb', lang)}</option>
                <option value="yandex">{localizeMarketplace('yandex', lang)}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.categoryLabel}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {localizeCategory(c, lang)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.currentLabel}, {sym}
              </label>
              <input
                type="number"
                required
                step={meta.decimals === 0 ? 1 : '0.01'}
                min={meta.decimals === 0 ? 1 : 0.1}
                value={currentPrice}
                onChange={(e) => setCurrentPrice(e.target.value)}
                placeholder={currency === 'UZS' ? '4200000' : currency === 'RUB' ? '29990' : '320'}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.oldLabel}, {sym}
              </label>
              <input
                type="number"
                step={meta.decimals === 0 ? 1 : '0.01'}
                min={meta.decimals === 0 ? 1 : 0.1}
                value={claimedOldPrice}
                onChange={(e) => setClaimedOldPrice(e.target.value)}
                placeholder={currency === 'UZS' ? '5500000' : currency === 'RUB' ? '39990' : '420'}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.targetLabel}, {sym}
              </label>
              <input
                type="number"
                step={meta.decimals === 0 ? 1 : '0.01'}
                min={meta.decimals === 0 ? 1 : 0.1}
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                placeholder={currency === 'UZS' ? '3800000' : currency === 'RUB' ? '26990' : '290'}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {t.modeLabel}
            </span>
            <div className="grid grid-cols-2 gap-2 p-1 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setScrapeMode('fast_http')}
                className={`px-3 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  scrapeMode === 'fast_http'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.modeFast}
              </button>
              <button
                type="button"
                onClick={() => setScrapeMode('playwright_js')}
                className={`px-3 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  scrapeMode === 'playwright_js'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.modePw}
              </button>
            </div>
          </div>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {submitting ? t.saving : t.submit}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
