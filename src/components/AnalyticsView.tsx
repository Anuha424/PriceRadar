import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';
import { RotateCcw } from 'lucide-react';
import {
  DEFAULT_ANALYZER_PARAMS,
  type AnalyzedProduct,
  type AnalyzerParams,
  type Marketplace,
  type ThemeMode,
} from '../../shared/types.ts';
import { formatPrice, formatSignedPrice, type CurrencyCode, type Lang } from '../lib/format.ts';
import { getLocalizedAnalysis, localizeMarketplace, UI_TEXT } from '../lib/i18n.ts';

Chart.register(
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
);

interface AnalyticsViewProps {
  products: AnalyzedProduct[];
  params: AnalyzerParams;
  theme: ThemeMode;
  currency: CurrencyCode;
  lang: Lang;
  onChangeParams: (next: AnalyzerParams) => void;
  onSelectProduct: (id: string) => void;
}

const MARKETPLACES: Marketplace[] = ['ozon', 'wb', 'yandex'];

export function AnalyticsView({
  products,
  params,
  theme,
  currency,
  lang,
  onChangeParams,
  onSelectProduct,
}: AnalyticsViewProps) {
  const t = UI_TEXT[lang].analytics;
  const [mpFilter, setMpFilter] = useState<'all' | Marketplace>('all');
  const barCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const barChartRef = useRef<Chart<'bar'> | null>(null);
  const mpCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mpChartRef = useRef<Chart<'bar'> | null>(null);

  const scopedProducts = useMemo(
    () => (mpFilter === 'all' ? products : products.filter((p) => p.marketplace === mpFilter)),
    [products, mpFilter],
  );

  const genuineCount = scopedProducts.filter((p) => p.analysis.verdict === 'buy').length;
  const fakeCount = scopedProducts.filter((p) => p.analysis.isFakeDiscount).length;
  const waitCount = scopedProducts.filter((p) => p.analysis.verdict === 'wait').length;
  const avgGap =
    scopedProducts.length > 0
      ? Math.round(
          (scopedProducts.reduce((s, p) => s + p.analysis.discountGapPct, 0) /
            scopedProducts.length) *
            10,
        ) / 10
      : 0;

  // Marketplace comparison stats (always across all three stores)
  const marketplaceStats = useMemo(() => {
    return MARKETPLACES.map((mp) => {
      const items = products.filter((p) => p.marketplace === mp);
      const count = items.length;
      const buy = items.filter((p) => p.analysis.verdict === 'buy').length;
      const wait = items.filter((p) => p.analysis.verdict === 'wait').length;
      const fake = items.filter((p) => p.analysis.isFakeDiscount).length;
      const buyShare = count > 0 ? Math.round((buy / count) * 100) : 0;
      const fakeShare = count > 0 ? Math.round((fake / count) * 100) : 0;
      const avgReal =
        count > 0
          ? Math.round(
              (items.reduce((s, p) => s + p.analysis.trueDiscountPct, 0) / count) * 10,
            ) / 10
          : 0;
      const totalSavingsRub = items.reduce((s, p) => {
        const diff = p.analysis.baselineMedian - p.currentPrice;
        return diff > 0 ? s + diff : s;
      }, 0);
      const bestDeal =
        items.length > 0
          ? [...items].sort((a, b) => b.analysis.trueDiscountPct - a.analysis.trueDiscountPct)[0]
          : null;

      return {
        marketplace: mp,
        count,
        buy,
        wait,
        fake,
        buyShare,
        fakeShare,
        avgReal,
        totalSavingsRub,
        bestDeal,
      };
    });
  }, [products]);

  // Stacked bar chart: Verdict distribution per marketplace
  useEffect(() => {
    const canvas = mpCanvasRef.current;
    if (!canvas) return;
    if (mpChartRef.current) {
      mpChartRef.current.destroy();
      mpChartRef.current = null;
    }

    const isDark = theme === 'dark';
    const gridColor = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
    const tickColor = isDark ? '#94A3B8' : '#64748B';

    mpChartRef.current = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: marketplaceStats.map((s) => localizeMarketplace(s.marketplace, lang)),
        datasets: [
          {
            label: t.mpChartBuy,
            data: marketplaceStats.map((s) => s.buy),
            backgroundColor: isDark ? 'rgba(74, 222, 128, 0.8)' : 'rgba(22, 163, 74, 0.82)',
            borderRadius: 4,
          },
          {
            label: t.mpChartWait,
            data: marketplaceStats.map((s) => s.wait),
            backgroundColor: isDark ? 'rgba(251, 191, 36, 0.78)' : 'rgba(217, 119, 6, 0.78)',
            borderRadius: 4,
          },
          {
            label: t.mpChartFake,
            data: marketplaceStats.map((s) => s.fake),
            backgroundColor: isDark ? 'rgba(248, 113, 113, 0.8)' : 'rgba(220, 38, 38, 0.78)',
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: tickColor,
              font: { family: '"Manrope", sans-serif', size: 12 },
              boxWidth: 14,
              padding: 14,
            },
          },
          tooltip: {
            backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
            titleColor: isDark ? '#F8FAFC' : '#0F172A',
            bodyColor: isDark ? '#CBD5E1' : '#334155',
            borderColor: isDark ? '#334155' : '#E2E8F0',
            borderWidth: 1,
            bodyFont: { family: '"IBM Plex Mono", monospace', size: 12 },
          },
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            border: { color: gridColor },
            ticks: {
              color: tickColor,
              font: { family: '"Manrope", sans-serif', size: 12, weight: 500 },
            },
          },
          y: {
            stacked: true,
            beginAtZero: true,
            grid: { color: gridColor },
            border: { display: false },
            ticks: {
              color: tickColor,
              stepSize: 1,
              font: { family: '"IBM Plex Mono", monospace', size: 11 },
            },
          },
        },
      },
    });

    return () => {
      if (mpChartRef.current) {
        mpChartRef.current.destroy();
        mpChartRef.current = null;
      }
    };
  }, [marketplaceStats, theme, lang, t.mpChartBuy, t.mpChartWait, t.mpChartFake]);

  // Grouped bar chart: Claimed vs real discount %
  useEffect(() => {
    const canvas = barCanvasRef.current;
    if (!canvas) return;
    if (barChartRef.current) {
      barChartRef.current.destroy();
      barChartRef.current = null;
    }

    const isDark = theme === 'dark';
    const gridColor = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
    const tickColor = isDark ? '#94A3B8' : '#64748B';

    const items = scopedProducts.slice(0, 10);
    const labels = items.map((p) =>
      p.title.length > 20 ? `${p.title.slice(0, 20)}…` : p.title,
    );
    const claimed = items.map((p) => Math.max(0, p.analysis.claimedDiscountPct));
    const real = items.map((p) => Math.max(0, p.analysis.trueDiscountPct));

    barChartRef.current = new Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: t.claimedLabel,
            data: claimed,
            backgroundColor: isDark ? 'rgba(248, 113, 113, 0.65)' : 'rgba(220, 38, 38, 0.65)',
            borderRadius: 4,
          },
          {
            label: t.realLabel,
            data: real,
            backgroundColor: isDark ? 'rgba(74, 222, 128, 0.78)' : 'rgba(22, 163, 74, 0.78)',
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: tickColor,
              font: { family: '"Manrope", sans-serif', size: 12 },
              boxWidth: 14,
              padding: 16,
            },
          },
          tooltip: {
            backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
            titleColor: isDark ? '#F8FAFC' : '#0F172A',
            bodyColor: isDark ? '#CBD5E1' : '#334155',
            borderColor: isDark ? '#334155' : '#E2E8F0',
            borderWidth: 1,
            bodyFont: { family: '"IBM Plex Mono", monospace', size: 12 },
            callbacks: {
              label: (c) => ` ${c.dataset.label}: ${Number(c.parsed.y).toFixed(1)}%`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { color: gridColor },
            ticks: {
              color: tickColor,
              maxRotation: 25,
              font: { family: '"Manrope", sans-serif', size: 11 },
            },
          },
          y: {
            beginAtZero: true,
            grid: { color: gridColor },
            border: { display: false },
            ticks: {
              color: tickColor,
              font: { family: '"IBM Plex Mono", monospace', size: 11 },
              callback: (v) => `${v}%`,
            },
          },
        },
      },
    });

    return () => {
      if (barChartRef.current) {
        barChartRef.current.destroy();
        barChartRef.current = null;
      }
    };
  }, [scopedProducts, theme, t.claimedLabel, t.realLabel]);

  const gapUnit = lang === 'en' ? 'pp' : 'п.п.';

  return (
    <div className="space-y-6">
      {/* Marketplace scope filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setMpFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              mpFilter === 'all'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.mpFilterAll}
          </button>
          {MARKETPLACES.map((mp) => (
            <button
              key={mp}
              type="button"
              onClick={() => setMpFilter(mp)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                mpFilter === mp
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {localizeMarketplace(mp, lang, true)}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t.kpiGenuine}</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {genuineCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t.kpiGenuineSub} {params.minRealDropPct}%+
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t.kpiFake}</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-red-600 dark:text-red-400">
            {fakeCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t.kpiFakeSub}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t.kpiWait}</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {waitCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t.kpiWaitSub}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t.kpiGap}</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {avgGap} {gapUnit}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t.kpiGapSub}
          </div>
        </div>
      </div>

      {/* Marketplace Distribution Block (New) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <div className="xl:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.mpSectionTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t.mpSectionSub}
            </p>
          </div>
          <div className="flex-1 min-h-[240px]">
            <canvas ref={mpCanvasRef} />
          </div>
        </div>

        <div className="xl:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.mpColStore} · Ozon / WB / {localizeMarketplace('yandex', lang, true)}
            </h2>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-[#0E1420] border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">{t.mpColStore}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.mpColCount}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.mpColBuyShare}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.mpColFakeShare}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.mpColAvgReal}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.mpColSavings}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {marketplaceStats.map((s) => (
                  <tr
                    key={s.marketplace}
                    onClick={() => setMpFilter(mpFilter === s.marketplace ? 'all' : s.marketplace)}
                    className={`transition-colors cursor-pointer ${
                      mpFilter === s.marketplace
                        ? 'bg-blue-50/60 dark:bg-blue-950/25'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {localizeMarketplace(s.marketplace, lang)}
                      </div>
                      {s.bestDeal && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[200px] mt-0.5">
                          {t.mpColBest}: {s.bestDeal.title}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {s.count}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      {s.buyShare}%
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                      {s.fakeShare}%
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {s.avgReal >= 0 ? '−' : '+'}
                      {Math.abs(s.avgReal)}%
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatPrice(s.totalSavingsRub, currency, lang)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ML Thresholds + Claimed vs Real Bar Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.thresholdsTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t.thresholdsSub}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onChangeParams(DEFAULT_ANALYZER_PARAMS)}
              title={t.resetThresholds}
              className="p-2 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label className="font-medium text-slate-700 dark:text-slate-300">
                  {t.medianWindow}
                </label>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {params.days} {t.daysUnit}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                {[30, 60, 90].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => onChangeParams({ ...params, days: d })}
                    className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                      params.days === d
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {d} {t.daysUnit}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label
                  htmlFor="spike-slider"
                  className="font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.spikeThreshold}
                </label>
                <span className="font-mono tabular-nums text-red-600 dark:text-red-400">
                  +{params.spikeThresholdPct}%
                </span>
              </div>
              <input
                id="spike-slider"
                type="range"
                min={5}
                max={35}
                step={1}
                value={params.spikeThresholdPct}
                onChange={(e) =>
                  onChangeParams({ ...params, spikeThresholdPct: Number(e.target.value) })
                }
                className="w-full accent-blue-600 cursor-pointer"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t.spikeHint}
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label
                  htmlFor="inflation-slider"
                  className="font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.inflationThreshold}
                </label>
                <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  +{params.inflationThresholdPct}%
                </span>
              </div>
              <input
                id="inflation-slider"
                type="range"
                min={5}
                max={45}
                step={1}
                value={params.inflationThresholdPct}
                onChange={(e) =>
                  onChangeParams({ ...params, inflationThresholdPct: Number(e.target.value) })
                }
                className="w-full accent-blue-600 cursor-pointer"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t.inflationHint}
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label
                  htmlFor="drop-slider"
                  className="font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.minDrop}
                </label>
                <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  −{params.minRealDropPct}%
                </span>
              </div>
              <input
                id="drop-slider"
                type="range"
                min={2}
                max={25}
                step={1}
                value={params.minRealDropPct}
                onChange={(e) =>
                  onChangeParams({ ...params, minRealDropPct: Number(e.target.value) })
                }
                className="w-full accent-blue-600 cursor-pointer"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t.minDropHint}
              </p>
            </div>
          </div>
        </section>

        <section className="xl:col-span-8 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.claimedVsRealTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t.claimedVsRealSub} {params.days} {t.daysUnit}
            </p>
          </div>
          <div className="h-[320px] w-full">
            <canvas ref={barCanvasRef} />
          </div>
        </section>
      </div>

      {/* Audit table */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t.auditTitle}
          </h2>
        </div>
        {scopedProducts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">{t.noData}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-[#0E1420] border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">{UI_TEXT[lang].table.colProduct}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.colMedian}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.colPeak}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.colClaimed}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.colReal}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.colTrend}</th>
                  <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Z-score</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">{t.colVerdict}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {scopedProducts.map((item) => {
                  const a = item.analysis;
                  const loc = getLocalizedAnalysis(a, params, currency, lang);
                  const verdictColor =
                    a.verdict === 'buy'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : a.verdict === 'avoid'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-amber-600 dark:text-amber-400';

                  return (
                    <tr
                      key={item.id}
                      onClick={() => onSelectProduct(item.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="px-4 py-3 max-w-[300px]">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {localizeMarketplace(item.marketplace, lang)} · {loc.discountLabel}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatPrice(a.baselineMedian, currency, lang)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={
                            a.prePromoSpikePct >= params.spikeThresholdPct
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-600 dark:text-slate-400'
                          }
                        >
                          {a.prePromoSpikePct >= 0 ? '+' : ''}
                          {a.prePromoSpikePct}%
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        −{a.claimedDiscountPct}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                        <span
                          className={
                            a.trueDiscountPct >= params.minRealDropPct
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {a.trueDiscountPct >= 0 ? '−' : '+'}
                          {Math.abs(a.trueDiscountPct)}%
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                        <span
                          className={
                            a.trendSlopePerWeek < 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : a.trendSlopePerWeek > 0
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-slate-500'
                          }
                        >
                          {formatSignedPrice(a.trendSlopePerWeek, currency, lang)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {a.zScore > 0 ? `+${a.zScore}` : a.zScore}
                      </td>
                      <td className={`px-4 py-3 text-xs font-semibold whitespace-nowrap ${verdictColor}`}>
                        {loc.verdictLabel}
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
  );
}
