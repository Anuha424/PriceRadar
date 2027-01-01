import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Chart,
  CategoryScale,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import { computeVolatilityPct } from '../../shared/analyzer.ts';
import type {
  AnalyzedProduct,
  AnalyzerParams,
  LookupResult,
  Marketplace,
  PriceAnalysis,
  PricePoint,
  ThemeMode,
} from '../../shared/types.ts';
import {
  convertFromRub,
  CURRENCY_META,
  formatPrice,
  formatShortDate,
  formatSignedPrice,
  getCurrencySymbol,
  type CurrencyCode,
  type Lang,
} from '../lib/format.ts';
import { getLocalizedAnalysis, localizeMarketplace, UI_TEXT } from '../lib/i18n.ts';

Chart.register(
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Tooltip,
  Legend,
  Filler,
);

interface ComparableItem {
  key: string;
  title: string;
  marketplace: Marketplace;
  sku: string;
  origin: 'catalog' | 'lookup';
  currentPrice: number;
  history: PricePoint[];
  analysis: PriceAnalysis;
  volatilityPct: number;
}

interface CompareViewProps {
  products: AnalyzedProduct[];
  lookupHistory: LookupResult[];
  params: AnalyzerParams;
  theme: ThemeMode;
  currency: CurrencyCode;
  lang: Lang;
}

type CompareMode = 'currency' | 'index';

export function CompareView({
  products,
  lookupHistory,
  params,
  theme,
  currency,
  lang,
}: CompareViewProps) {
  const t = UI_TEXT[lang].compare;
  const [mode, setMode] = useState<CompareMode>('index');
  const [windowDays, setWindowDays] = useState<number>(params.days);

  const items = useMemo<ComparableItem[]>(() => {
    const seen = new Set<string>();
    const list: ComparableItem[] = [];

    for (const p of products) {
      const key = `cat:${p.id}`;
      seen.add(`${p.marketplace}:${p.sku}`);
      list.push({
        key,
        title: p.title,
        marketplace: p.marketplace,
        sku: p.sku,
        origin: 'catalog',
        currentPrice: p.currentPrice,
        history: p.history,
        analysis: p.analysis,
        volatilityPct: computeVolatilityPct(p.history.slice(-windowDays)),
      });
    }

    for (const l of lookupHistory) {
      const mpKey = `${l.marketplace}:${l.sku}`;
      if (seen.has(mpKey)) continue;
      seen.add(mpKey);
      list.push({
        key: `lkp:${l.id}`,
        title: l.title,
        marketplace: l.marketplace,
        sku: l.sku,
        origin: 'lookup',
        currentPrice: l.currentPrice,
        history: l.history,
        analysis: l.analysis,
        volatilityPct: computeVolatilityPct(l.history.slice(-windowDays)),
      });
    }

    return list;
  }, [products, lookupHistory, windowDays]);

  const [keyA, setKeyA] = useState<string>('');
  const [keyB, setKeyB] = useState<string>('');

  useEffect(() => {
    if (items.length === 0) return;
    if (!keyA || !items.some((i) => i.key === keyA)) {
      setKeyA(items[0].key);
    }
    if (!keyB || !items.some((i) => i.key === keyB) || keyB === keyA) {
      const fallbackB = items.find((i) => i.key !== (keyA || items[0].key)) ?? items[0];
      setKeyB(fallbackB.key);
    }
  }, [items, keyA, keyB]);

  const itemA = items.find((i) => i.key === keyA) ?? items[0] ?? null;
  const itemB = items.find((i) => i.key === keyB) ?? items[1] ?? items[0] ?? null;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart<'line'> | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !itemA || !itemB) return;

    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const sliceA = itemA.history.slice(-windowDays);
    const sliceB = itemB.history.slice(-windowDays);
    const len = Math.max(sliceA.length, sliceB.length);
    const padToLen = (arr: PricePoint[]) => {
      if (arr.length === len || arr.length === 0) return arr;
      const missing = len - arr.length;
      const first = arr[0];
      return [...Array.from({ length: missing }, () => first), ...arr];
    };

    const alignedA = padToLen(sliceA);
    const alignedB = padToLen(sliceB);
    const labels = alignedA.map((p) => formatShortDate(p.date));
    const rawDates = alignedA.map((p) => p.date);

    const meta = CURRENCY_META[currency];
    const sym = getCurrencySymbol(currency, lang);
    const locale = lang === 'en' ? 'en-US' : 'ru-RU';
    const roundVal = (v: number) =>
      meta.decimals === 0 ? Math.round(v) : Math.round(v * 100) / 100;

    const baseA = Math.max(1, alignedA[0]?.price ?? 1);
    const baseB = Math.max(1, alignedB[0]?.price ?? 1);

    const dataA =
      mode === 'index'
        ? alignedA.map((p) => Math.round((p.price / baseA) * 1000) / 10)
        : alignedA.map((p) => roundVal(convertFromRub(p.price, currency)));
    const dataB =
      mode === 'index'
        ? alignedB.map((p) => Math.round((p.price / baseB) * 1000) / 10)
        : alignedB.map((p) => roundVal(convertFromRub(p.price, currency)));

    const isDark = theme === 'dark';
    const gridColor = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
    const tickColor = isDark ? '#94A3B8' : '#64748B';
    const colorA = isDark ? '#60A5FA' : '#2563EB';
    const colorB = isDark ? '#34D399' : '#059669';

    chartRef.current = new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: `${t.itemA}: ${itemA.title.slice(0, 32)}`,
            data: dataA,
            borderColor: colorA,
            backgroundColor: isDark ? 'rgba(96, 165, 250, 0.10)' : 'rgba(37, 99, 235, 0.07)',
            borderWidth: 2,
            tension: 0.22,
            pointRadius: 0,
            pointHoverRadius: 5,
            fill: false,
          },
          {
            label: `${t.itemB}: ${itemB.title.slice(0, 32)}`,
            data: dataB,
            borderColor: colorB,
            backgroundColor: isDark ? 'rgba(52, 211, 153, 0.10)' : 'rgba(5, 150, 105, 0.07)',
            borderWidth: 2,
            tension: 0.22,
            pointRadius: 0,
            pointHoverRadius: 5,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            align: 'start',
            labels: {
              color: tickColor,
              usePointStyle: true,
              pointStyle: 'line',
              boxWidth: 22,
              padding: 16,
              font: { family: '"Manrope", system-ui, sans-serif', size: 12, weight: 500 },
            },
          },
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
              title: (ctxItems) => {
                const idx = ctxItems[0]?.dataIndex ?? 0;
                return rawDates[idx] || '';
              },
              label: (ctx) => {
                const val = Number(ctx.parsed.y ?? 0);
                if (mode === 'index') {
                  return ` ${ctx.dataset.label}: ${val.toFixed(1)}%`;
                }
                const formatted = val.toLocaleString(locale, {
                  minimumFractionDigits: meta.decimals,
                  maximumFractionDigits: meta.decimals,
                });
                return ` ${ctx.dataset.label}: ${formatted} ${sym}`;
              },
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
            grid: { color: gridColor },
            border: { display: false },
            ticks: {
              color: tickColor,
              maxTicksLimit: 6,
              font: { family: '"IBM Plex Mono", monospace', size: 11 },
              callback: (v) =>
                mode === 'index'
                  ? `${Number(v).toFixed(0)}%`
                  : `${Number(v).toLocaleString(locale, { maximumFractionDigits: meta.decimals })} ${sym}`,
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
  }, [itemA, itemB, mode, windowDays, theme, currency, lang, t.itemA, t.itemB]);

  if (items.length < 2 || !itemA || !itemB) {
    return (
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center">
        <p className="text-sm text-slate-600 dark:text-slate-300">{t.needTwoItems}</p>
      </section>
    );
  }

  const locA = getLocalizedAnalysis(itemA.analysis, params, currency, lang);
  const locB = getLocalizedAnalysis(itemB.analysis, params, currency, lang);

  // Determine objective deal winner
  const scoreItem = (it: ComparableItem) => {
    let score = it.analysis.trueDiscountPct;
    if (it.analysis.verdict === 'buy') score += 10;
    if (it.analysis.isFakeDiscount) score -= 25;
    if (it.analysis.trendSlopePerWeek < 0) score += 2;
    return score;
  };
  const scoreA = scoreItem(itemA);
  const scoreB = scoreItem(itemB);
  const winner: ComparableItem | null =
    itemA.analysis.verdict === 'avoid' && itemB.analysis.verdict === 'avoid'
      ? null
      : Math.abs(scoreA - scoreB) < 2
        ? null
        : scoreA > scoreB
          ? itemA
          : itemB;

  const verdictTextClass = (verdict: PriceAnalysis['verdict']) =>
    verdict === 'buy'
      ? 'text-emerald-600 dark:text-emerald-400'
      : verdict === 'avoid'
        ? 'text-red-600 dark:text-red-400'
        : 'text-amber-600 dark:text-amber-400';

  const recMessage = (() => {
    if (itemA.analysis.isFakeDiscount && itemB.analysis.isFakeDiscount) {
      return `${t.recBothWait} ${t.recFakeWarn}`;
    }
    if (winner) {
      const winnerLoc = winner === itemA ? locA : locB;
      return `${t.recPrefer} «${winner.title}» (${localizeMarketplace(winner.marketplace, lang)} · ${winnerLoc.verdictLabel}, ${winner.analysis.trueDiscountPct >= 0 ? '−' : '+'}${Math.abs(winner.analysis.trueDiscountPct)}%).`;
    }
    if (itemA.analysis.verdict === 'wait' && itemB.analysis.verdict === 'wait') {
      return t.recBothWait;
    }
    return t.recTie;
  })();

  return (
    <div className="space-y-6">
      {/* Controls Card */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.heading}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t.subheading}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setMode('currency')}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'currency'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.modeCurrency}
              </button>
              <button
                type="button"
                onClick={() => setMode('index')}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'index'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.modeIndex}
              </button>
            </div>

            <div className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              {[30, 60, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setWindowDays(d)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    windowDays === d
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {d} {UI_TEXT[lang].inspector.days}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <label className="flex flex-col gap-1.5 text-xs">
            <span className="font-medium text-blue-600 dark:text-blue-400">
              {t.itemA}
            </span>
            <select
              value={itemA.key}
              onChange={(e) => setKeyA(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {items.map((it) => (
                <option key={it.key} value={it.key}>
                  [{it.origin === 'catalog' ? t.sourceCatalog : t.sourceLookup}] {localizeMarketplace(it.marketplace, lang, true)} — {it.title}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-xs">
            <span className="font-medium text-emerald-600 dark:text-emerald-400">
              {t.itemB}
            </span>
            <select
              value={itemB.key}
              onChange={(e) => setKeyB(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              {items.map((it) => (
                <option key={it.key} value={it.key}>
                  [{it.origin === 'catalog' ? t.sourceCatalog : t.sourceLookup}] {localizeMarketplace(it.marketplace, lang, true)} — {it.title}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {/* Recommendation Strip */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 shrink-0">
          {t.recommendationTitle}
        </div>
        <p className="text-sm text-slate-900 dark:text-slate-100 sm:text-right">
          {recMessage}
        </p>
      </section>

      {/* Dual Line Chart */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
          {mode === 'index' ? t.chartTitleIndex : t.chartTitleCurrency}
        </h3>
        <div className="h-[300px] w-full relative">
          <canvas ref={canvasRef} aria-label={t.chartTitleCurrency} />
        </div>
      </section>

      {/* Metrics Matrix */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-[#0E1420] border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">{t.metricHeader}</th>
                <th className="px-4 py-3 font-medium text-right text-blue-600 dark:text-blue-400 max-w-[260px] truncate">
                  {itemA.title}
                </th>
                <th className="px-4 py-3 font-medium text-right text-emerald-600 dark:text-emerald-400 max-w-[260px] truncate">
                  {itemB.title}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              <tr>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{t.metricCurrent}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {formatPrice(itemA.currentPrice, currency, lang)}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {formatPrice(itemB.currentPrice, currency, lang)}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{t.metricMedian}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {formatPrice(itemA.analysis.baselineMedian, currency, lang)}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {formatPrice(itemB.analysis.baselineMedian, currency, lang)}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{t.metricRealDiscount}</td>
                <td
                  className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                    itemA.analysis.trueDiscountPct >= params.minRealDropPct
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : itemA.analysis.trueDiscountPct < 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {itemA.analysis.trueDiscountPct >= 0 ? '−' : '+'}
                  {Math.abs(itemA.analysis.trueDiscountPct)}%
                </td>
                <td
                  className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                    itemB.analysis.trueDiscountPct >= params.minRealDropPct
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : itemB.analysis.trueDiscountPct < 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {itemB.analysis.trueDiscountPct >= 0 ? '−' : '+'}
                  {Math.abs(itemB.analysis.trueDiscountPct)}%
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{t.metricSpike}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {itemA.analysis.prePromoSpikePct >= 0 ? '+' : ''}
                  {itemA.analysis.prePromoSpikePct}%
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {itemB.analysis.prePromoSpikePct >= 0 ? '+' : ''}
                  {itemB.analysis.prePromoSpikePct}%
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{t.metricVolatility}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {itemA.volatilityPct}%
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {itemB.volatilityPct}%
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{t.metricTrend}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {formatSignedPrice(itemA.analysis.trendSlopePerWeek, currency, lang)}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {formatSignedPrice(itemB.analysis.trendSlopePerWeek, currency, lang)}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{t.metricZScore}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {itemA.analysis.zScore}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {itemB.analysis.zScore}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{t.metricVerdict}</td>
                <td className={`px-4 py-3 text-right font-semibold ${verdictTextClass(itemA.analysis.verdict)}`}>
                  {locA.verdictLabel}
                </td>
                <td className={`px-4 py-3 text-right font-semibold ${verdictTextClass(itemB.analysis.verdict)}`}>
                  {locB.verdictLabel}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
