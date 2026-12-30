import { useEffect, useState, type FormEvent } from 'react';
import { Bell, Pause, Play, Trash2 } from 'lucide-react';
import type { AlertRule, AnalyzedProduct } from '../../shared/types.ts';
import {
  convertFromRub,
  convertToRub,
  CURRENCY_META,
  formatPrice,
  formatTime,
  getCurrencySymbol,
  type CurrencyCode,
  type Lang,
} from '../lib/format.ts';
import { localizeMarketplace, UI_TEXT } from '../lib/i18n.ts';

interface AlertsViewProps {
  products: AnalyzedProduct[];
  alerts: AlertRule[];
  currency: CurrencyCode;
  lang: Lang;
  isSignedIn: boolean;
  onSignIn: () => void;
  onCreateAlert: (productId: string, targetPrice: number) => Promise<void>;
  onToggleAlert: (alert: AlertRule) => Promise<void>;
  onDeleteAlert: (alertId: string) => Promise<void>;
}

export function AlertsView({
  products,
  alerts,
  currency,
  lang,
  isSignedIn,
  onSignIn,
  onCreateAlert,
  onToggleAlert,
  onDeleteAlert,
}: AlertsViewProps) {
  const t = UI_TEXT[lang].alerts;
  const meta = CURRENCY_META[currency];
  const sym = getCurrencySymbol(currency, lang);
  const roundInput = (rub: number) => {
    const val = convertFromRub(rub, currency);
    return meta.decimals === 0 ? String(Math.round(val)) : val.toFixed(2);
  };
  const [selectedProductId, setSelectedProductId] = useState(products[0]?.id ?? '');
  const [targetInput, setTargetInput] = useState(
    products[0] ? roundInput(products[0].currentPrice * 0.92) : '',
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedProduct = products.find((p) => p.id === selectedProductId) ?? products[0];

  useEffect(() => {
    if (selectedProduct) {
      setTargetInput(roundInput(selectedProduct.targetPrice || selectedProduct.currentPrice * 0.92));
    }
  }, [currency]);

  const handleProductChange = (id: string) => {
    setSelectedProductId(id);
    const p = products.find((x) => x.id === id);
    if (p) {
      setTargetInput(roundInput(p.targetPrice || p.currentPrice * 0.92));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!selectedProduct) {
      setError(t.errNoProduct);
      return;
    }
    const raw = Number(targetInput);
    const priceRub = convertToRub(raw, currency);
    if (!Number.isFinite(raw) || raw <= 0 || priceRub < 10) {
      setError(t.errBadPrice);
      return;
    }
    setSaving(true);
    try {
      await onCreateAlert(selectedProduct.id, priceRub);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errBadPrice);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {!isSignedIn && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.cloudTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t.cloudSub}
            </p>
          </div>
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.signInGoogle}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
            {t.newTitle}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            {t.newSub}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.product}
              </label>
              <select
                value={selectedProduct?.id ?? ''}
                onChange={(e) => handleProductChange(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({localizeMarketplace(p.marketplace, lang, true)})
                  </option>
                ))}
              </select>
            </div>

            {selectedProduct && (
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 py-2 border-y border-slate-100 dark:border-slate-800">
                <span>{t.currentPrice}</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {formatPrice(selectedProduct.currentPrice, currency, lang)}
                </span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.notifyBelow}, {sym}
              </label>
              <input
                type="number"
                required
                step={meta.decimals === 0 ? 1 : '0.01'}
                min={meta.decimals === 0 ? 1 : 0.1}
                value={targetInput}
                onChange={(e) => setTargetInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {error && (
              <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={saving || products.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {saving ? t.saving : t.createBtn}
            </button>
          </form>
        </section>

        <section className="lg:col-span-8 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.activeTitle} ({alerts.length})
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {isSignedIn ? t.synced : t.local}
            </span>
          </div>

          {alerts.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Bell className="w-6 h-6 mx-auto text-slate-400" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                {t.emptyTitle}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.emptySub}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-[#0E1420] border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">{t.colProduct}</th>
                    <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.colThreshold}</th>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">{t.colStatus}</th>
                    <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.colUpdated}</th>
                    <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {alerts.map((rule) => {
                    const statusText =
                      rule.status === 'triggered'
                        ? `${t.triggered} (${formatPrice(rule.triggeredPrice, currency, lang)})`
                        : rule.status === 'paused'
                          ? t.paused
                          : t.waiting;
                    const statusColor =
                      rule.status === 'triggered'
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : rule.status === 'paused'
                          ? 'text-slate-500 dark:text-slate-400'
                          : 'text-blue-600 dark:text-blue-400';
                    return (
                      <tr key={rule.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 max-w-[280px]">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {rule.productTitle}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {localizeMarketplace(rule.marketplace, lang)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          ≤ {formatPrice(rule.targetPrice, currency, lang)}
                        </td>
                        <td className={`px-4 py-3 text-xs whitespace-nowrap ${statusColor}`}>
                          {statusText}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {rule.updatedAt ? formatTime(rule.updatedAt, lang) : '—'}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void onToggleAlert(rule)}
                              title={
                                rule.status === 'paused'
                                  ? UI_TEXT[lang].table.resume
                                  : UI_TEXT[lang].table.pause
                              }
                              className="p-2 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              {rule.status === 'paused' ? (
                                <Play className="w-3.5 h-3.5" />
                              ) : (
                                <Pause className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteAlert(rule.id)}
                              title={UI_TEXT[lang].table.delete}
                              className="p-2 rounded text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
