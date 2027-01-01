import { useEffect, useRef, useState } from 'react';
import {
  Chart,
  BarController,
  BarElement,
  CategoryScale,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import {
  Check,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  AnalyzerParams,
  LookupResult,
  Marketplace,
  ScrapeMode,
  ThemeMode,
  TrafficPoint,
} from '../../shared/types.ts';
import {
  convertFromRub,
  convertToRub,
  CURRENCY_META,
  detectMarketplaceFromUrl,
  formatPrice,
  formatShortDate,
  formatTime,
  getCurrencySymbol,
  type CurrencyCode,
  type Lang,
} from '../lib/format.ts';
import { getLocalizedAnalysis, localizeMarketplace, UI_TEXT } from '../lib/i18n.ts';
import { PriceChart } from './PriceChart.tsx';

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Tooltip,
  Legend,
  Filler,
);

interface LookupViewProps {
  params: AnalyzerParams;
  theme: ThemeMode;
  currency: CurrencyCode;
  lang: Lang;
  history: LookupResult[];
  existingProductKeys: Set<string>;
  onSaveHistory: (item: LookupResult) => void;
  onClearHistory: () => void;
  onAddToMonitor: (payload: {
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

const SAMPLE_QUERIES: Array<{ label: string; query: string; marketplace: Marketplace }> = [
  { label: 'WB · 219483012', query: '219483012', marketplace: 'wb' },
  { label: 'WB · 13859305', query: '13859305', marketplace: 'wb' },
  { label: 'WB · 146972802', query: '146972802', marketplace: 'wb' },
];

function TrafficChart({
  traffic,
  theme,
  lang,
}: {
  traffic: TrafficPoint[];
  theme: ThemeMode;
  lang: Lang;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart<'bar'> | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const isDark = theme === 'dark';
    const gridColor = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
    const tickColor = isDark ? '#94A3B8' : '#64748B';
    const labels = traffic.map((p) => formatShortDate(p.date));
    const values = traffic.map((p) => p.index);
    const barColors = values.map((v) =>
      v >= 78
        ? isDark
          ? 'rgba(245, 158, 11, 0.78)'
          : 'rgba(217, 119, 6, 0.78)'
        : v >= 58
          ? isDark
            ? 'rgba(96, 165, 250, 0.72)'
            : 'rgba(37, 99, 235, 0.72)'
          : isDark
            ? 'rgba(148, 163, 184, 0.45)'
            : 'rgba(100, 116, 139, 0.35)',
    );

    chartRef.current = new Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: UI_TEXT[lang].lookup.trafficLegend,
            data: values,
            backgroundColor: barColors,
            borderRadius: 3,
            maxBarThickness: 16,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
            titleColor: isDark ? '#F8FAFC' : '#0F172A',
            bodyColor: isDark ? '#CBD5E1' : '#334155',
            borderColor: isDark ? '#334155' : '#E2E8F0',
            borderWidth: 1,
            padding: 10,
            cornerRadius: 6,
            titleFont: { family: '"IBM Plex Mono", monospace', size: 11 },
            bodyFont: { family: '"IBM Plex Mono", monospace', size: 12 },
            callbacks: {
              title: (items) => {
                const idx = items[0]?.dataIndex ?? 0;
                return traffic[idx]?.date || '';
              },
              label: (ctx) => ` ${UI_TEXT[lang].lookup.trafficLegend}: ${ctx.parsed.y}/100`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { color: gridColor },
            ticks: {
              color: tickColor,
              maxTicksLimit: 9,
              font: { family: '"IBM Plex Mono", monospace', size: 11 },
            },
          },
          y: {
            min: 0,
            max: 100,
            grid: { color: gridColor },
            border: { display: false },
            ticks: {
              color: tickColor,
              stepSize: 25,
              font: { family: '"IBM Plex Mono", monospace', size: 11 },
            },
          },
        },
      },
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [traffic, theme, lang]);

  return (
    <div className="h-[220px] w-full relative">
      <canvas ref={canvasRef} aria-label={UI_TEXT[lang].lookup.trafficChartTitle} />
    </div>
  );
}

export function LookupView({
  params,
  theme,
  currency,
  lang,
  history,
  existingProductKeys,
  onSaveHistory,
  onClearHistory,
  onAddToMonitor,
}: LookupViewProps) {
  const t = UI_TEXT[lang].lookup;
  const [query, setQuery] = useState('');
  const [marketplace, setMarketplace] = useState<Marketplace>('wb');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<LookupResult | null>(history[0] ?? null);
  const [overrideCurrent, setOverrideCurrent] = useState('');
  const [overrideOld, setOverrideOld] = useState('');
  const [adding, setAdding] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Set<string>>(() => new Set());

  const syncOverrideInputs = (item: LookupResult, cur: CurrencyCode) => {
    const meta = CURRENCY_META[cur];
    const curVal = convertFromRub(item.currentPrice, cur);
    const oldVal = convertFromRub(item.claimedOldPrice, cur);
    setOverrideCurrent(meta.decimals === 0 ? String(Math.round(curVal)) : curVal.toFixed(2));
    setOverrideOld(meta.decimals === 0 ? String(Math.round(oldVal)) : oldVal.toFixed(2));
  };

  useEffect(() => {
    if (active) {
      syncOverrideInputs(active, currency);
    }
  }, [active?.id, active?.currentPrice, active?.claimedOldPrice, currency]);

  const handleQueryChange = (val: string) => {
    setQuery(val);
    const detected = detectMarketplaceFromUrl(val);
    if (detected) setMarketplace(detected);
  };

  const runLookup = async (
    targetQuery: string,
    targetMp: Marketplace,
    currentPriceOverrideRub?: number,
    claimedOldPriceOverrideRub?: number,
  ) => {
    const trimmed = targetQuery.trim();
    if (!trimmed) {
      setError(t.errEmpty);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          marketplace: targetMp,
          params,
          currentPriceOverride: currentPriceOverrideRub,
          claimedOldPriceOverride: claimedOldPriceOverrideRub,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.result) {
        throw new Error(json.error || t.errFailed);
      }
      const nextResult = json.result as LookupResult;
      setActive(nextResult);
      onSaveHistory(nextResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errFailed);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runLookup(query, marketplace);
  };

  const handleRecalculate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!active) return;
    const rawCur = Number(overrideCurrent);
    const rawOld = Number(overrideOld);
    const curRub = Number.isFinite(rawCur) && rawCur > 0 ? convertToRub(rawCur, currency) : undefined;
    const oldRub = Number.isFinite(rawOld) && rawOld > 0 ? convertToRub(rawOld, currency) : undefined;
    void runLookup(active.url || active.sku, active.marketplace, curRub, oldRub);
  };

  const handleAdd = async () => {
    if (!active) return;
    setAdding(true);
    try {
      await onAddToMonitor({
        marketplace: active.marketplace,
        sku: active.sku,
        title: active.title,
        category: active.category,
        url: active.url,
        scrapeMode: active.scrapeMode,
        currentPrice: active.currentPrice,
        claimedOldPrice: active.claimedOldPrice,
        targetPrice: active.targetPrice,
      });
    } finally {
      setAdding(false);
    }
  };

  const activeLoc = active
    ? getLocalizedAnalysis(active.analysis, params, currency, lang)
    : null;

  const isAlreadyTracked = active
    ? existingProductKeys.has(`${active.marketplace}:${active.sku}`)
    : false;

  const fetchNoteText = (note: LookupResult['fetchNote']) => {
    if (note === 'live_ok') return t.noteLiveOk;
    if (note === 'live_partial') return t.noteLivePartial;
    if (note === 'sku_estimated') return t.noteSkuEstimated;
    return t.noteBlockedFallback;
  };

  const sym = getCurrencySymbol(currency, lang);
  const priceStep = CURRENCY_META[currency].decimals === 0 ? 1 : '0.01';

  return (
    <div className="space-y-6">
      {/* Search Bar Card */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {t.heading}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-3xl leading-relaxed">
            {t.subheading}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder={t.placeholder}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <select
            aria-label={UI_TEXT[lang].addModal.marketplaceLabel}
            value={marketplace}
            onChange={(e) => setMarketplace(e.target.value as Marketplace)}
            className="px-3 py-2 text-sm rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 shrink-0"
          >
            <option value="ozon">Ozon</option>
            <option value="wb">Wildberries</option>
            <option value="yandex">{localizeMarketplace('yandex', lang)}</option>
          </select>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-medium rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            {loading ? t.analyzing : t.analyzeBtn}
          </button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>{t.examplesLabel}</span>
          {SAMPLE_QUERIES.map((sample) => (
            <button
              key={sample.label}
              type="button"
              onClick={() => {
                setQuery(sample.query);
                setMarketplace(sample.marketplace);
                void runLookup(sample.query, sample.marketplace);
              }}
              className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-mono transition-colors cursor-pointer"
            >
              {sample.label}
            </button>
          ))}
        </div>

        {error && (
          <p className="mt-3 text-xs font-medium text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Main Result Area */}
        <div className="xl:col-span-8 space-y-6 min-w-0">
          {!active || !activeLoc ? (
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.emptyTitle}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 max-w-md mx-auto leading-relaxed">
                {t.emptySub}
              </p>
            </section>
          ) : (
            <>
              {/* Verdict Summary Card */}
              <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div className="min-w-0 flex items-start gap-4">
                    {active.imageUrl && !brokenImages.has(active.imageUrl) && (
                      <img
                        src={active.imageUrl}
                        alt={active.title}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenImages((prev) => new Set(prev).add(active.imageUrl!))
                        }
                        className="w-20 h-24 sm:w-24 sm:h-28 object-cover rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {localizeMarketplace(active.marketplace, lang)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{active.sku}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-medium ${
                            active.source === 'live_html'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {active.isRealPriceHistory
                            ? t.sourceRealHistory
                            : active.source === 'live_html'
                              ? t.sourceLiveNoHistory
                              : t.sourceEstimated}
                        </span>
                        <a
                          href={active.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          {t.openCard}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      <h3 className="mt-1.5 text-lg font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                        {active.title}
                      </h3>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 space-y-0.5">
                        {active.seller && (
                          <div>
                            {t.sellerLabel}: <span className="text-slate-700 dark:text-slate-300 font-medium">{active.seller}</span>
                          </div>
                        )}
                        <p>{fetchNoteText(active.fetchNote)}</p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col md:items-end shrink-0 gap-2">
                    <div className="flex items-baseline gap-2.5">
                      <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatPrice(active.currentPrice, currency, lang)}
                      </span>
                      {active.claimedOldPrice > active.currentPrice && (
                        <span className="text-sm font-mono tabular-nums text-slate-400 line-through">
                          {formatPrice(active.claimedOldPrice, currency, lang)}
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-xs font-semibold ${
                        active.analysis.verdict === 'buy'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : active.analysis.verdict === 'avoid'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {activeLoc.verdictLabel} · {activeLoc.discountLabel}
                    </div>
                    <button
                      type="button"
                      disabled={adding || isAlreadyTracked}
                      onClick={() => void handleAdd()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {isAlreadyTracked ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          {t.addedToMonitor}
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          {t.addToMonitor}
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Explanation */}
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {activeLoc.explanation}
                </p>

                {/* Metrics Row */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-1">
                  <div className="p-3 rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.metricRealDiscount}
                    </div>
                    <div
                      className={`mt-1 text-sm font-semibold font-mono tabular-nums ${
                        active.analysis.trueDiscountPct >= params.minRealDropPct
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : active.analysis.trueDiscountPct < 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {active.analysis.trueDiscountPct >= 0 ? '−' : '+'}
                      {Math.abs(active.analysis.trueDiscountPct)}%
                    </div>
                  </div>
                  <div className="p-3 rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.metricClaimedDiscount}
                    </div>
                    <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      −{active.analysis.claimedDiscountPct}%
                    </div>
                  </div>
                  <div className="p-3 rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.metricMedian}
                    </div>
                    <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatPrice(active.analysis.baselineMedian, currency, lang)}
                    </div>
                  </div>
                  <div className="p-3 rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.metricAvgTraffic}
                    </div>
                    <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                      {active.avgTrafficIndex}/100
                    </div>
                  </div>
                  <div className="p-3 rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.metricPeakTraffic}
                    </div>
                    <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                      {active.peakTrafficIndex}/100
                    </div>
                  </div>
                  <div className="p-3 rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.metricVolatility}
                    </div>
                    <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {active.volatilityPct}%
                    </div>
                  </div>
                </div>

                {/* Manual Price Override */}
                <form
                  onSubmit={handleRecalculate}
                  className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-end gap-3"
                >
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300 w-full sm:w-auto sm:mr-2 self-center">
                    {t.overrideTitle}:
                  </div>
                  <label className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{t.currentPriceLabel} ({sym})</span>
                    <input
                      type="number"
                      step={priceStep}
                      value={overrideCurrent}
                      onChange={(e) => setOverrideCurrent(e.target.value)}
                      className="w-32 px-2.5 py-1.5 text-xs font-mono tabular-nums rounded bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{t.oldPriceLabel} ({sym})</span>
                    <input
                      type="number"
                      step={priceStep}
                      value={overrideOld}
                      onChange={(e) => setOverrideOld(e.target.value)}
                      className="w-32 px-2.5 py-1.5 text-xs font-mono tabular-nums rounded bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                  >
                    {t.recalcBtn}
                  </button>
                </form>
              </section>

              {/* Price History Chart */}
              <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                  {t.priceChartTitle}
                </h3>
                <PriceChart
                  product={{
                    ...active,
                    seller: localizeMarketplace(active.marketplace, lang),
                    inStock: true,
                    lastCheckedAt: active.checkedAt,
                    paused: false,
                  }}
                  days={params.days}
                  theme={theme}
                  currency={currency}
                  lang={lang}
                  height={250}
                />
              </section>

              {/* Traffic / Demand Index Chart */}
              <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
                <div className="mb-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {t.trafficChartTitle}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {t.trafficChartSub}
                  </p>
                </div>
                <TrafficChart traffic={active.traffic} theme={theme} lang={lang} />
              </section>
            </>
          )}
        </div>

        {/* Recent Lookups Sidebar */}
        <aside className="xl:col-span-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.historyTitle}
            </h3>
            {history.length > 0 && (
              <button
                type="button"
                onClick={onClearHistory}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t.historyClear}
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {t.historyEmpty}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[560px] overflow-y-auto -mx-1 px-1">
              {history.map((item) => {
                const isSelected = active?.id === item.id;
                const loc = getLocalizedAnalysis(item.analysis, params, currency, lang);
                const verdictColor =
                  item.analysis.verdict === 'buy'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : item.analysis.verdict === 'avoid'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-amber-600 dark:text-amber-400';

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActive(item)}
                    className={`w-full text-left py-3 px-2 -mx-2 rounded transition-colors cursor-pointer flex items-center gap-3 ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    {item.imageUrl && !brokenImages.has(item.imageUrl) && (
                      <img
                        src={item.imageUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenImages((prev) => new Set(prev).add(item.imageUrl!))
                        }
                        className="w-10 h-12 object-cover rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {localizeMarketplace(item.marketplace, lang, true)} ·{' '}
                          <span className="font-mono">{item.sku}</span>
                        </span>
                        <span className="font-mono tabular-nums shrink-0">
                          {formatTime(item.checkedAt, lang)}
                        </span>
                      </div>
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate mt-1">
                        {item.title}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1 text-xs">
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {formatPrice(item.currentPrice, currency, lang)}
                        </span>
                        <span className={`font-semibold ${verdictColor}`}>
                          {loc.verdictLabel}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
