import { useEffect, useRef } from 'react';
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
  type Plugin,
} from 'chart.js';
import type { AnalyzedProduct, ThemeMode } from '../../shared/types.ts';
import {
  convertFromRub,
  CURRENCY_META,
  formatShortDate,
  getCurrencySymbol,
  type CurrencyCode,
  type Lang,
} from '../lib/format.ts';
import { UI_TEXT } from '../lib/i18n.ts';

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

interface PriceChartProps {
  product: AnalyzedProduct;
  days: number;
  theme: ThemeMode;
  currency: CurrencyCode;
  lang: Lang;
  height?: number;
}

export function PriceChart({
  product,
  days,
  theme,
  currency,
  lang,
  height = 280,
}: PriceChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart<'line'> | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const t = UI_TEXT[lang].inspector;
    const points = product.history.slice(-days);
    const labels = points.map((p) => formatShortDate(p.date));
    const rawDates = points.map((p) => p.date);
    const meta = CURRENCY_META[currency];
    const sym = getCurrencySymbol(currency, lang);
    const locale = lang === 'en' ? 'en-US' : 'ru-RU';
    const roundVal = (v: number) =>
      meta.decimals === 0 ? Math.round(v) : Math.round(v * 100) / 100;
    const prices = points.map((p) => roundVal(convertFromRub(p.price, currency)));
    const medianSeries = product.analysis.rollingMedian
      .slice(-points.length)
      .map((v) => roundVal(convertFromRub(v, currency)));
    const targetConverted = roundVal(convertFromRub(product.targetPrice, currency));
    const targetSeries = points.map(() => targetConverted);

    const isDark = theme === 'dark';
    const gridColor = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
    const tickColor = isDark ? '#94A3B8' : '#64748B';
    const priceLineColor =
      product.analysis.verdict === 'avoid'
        ? isDark
          ? '#F87171'
          : '#DC2626'
        : product.analysis.verdict === 'buy'
          ? isDark
            ? '#4ADE80'
            : '#16A34A'
          : isDark
            ? '#60A5FA'
            : '#2563EB';
    const fillGradientColor =
      product.analysis.verdict === 'avoid'
        ? isDark
          ? 'rgba(248, 113, 113, 0.14)'
          : 'rgba(220, 38, 38, 0.09)'
        : product.analysis.verdict === 'buy'
          ? isDark
            ? 'rgba(74, 222, 128, 0.14)'
            : 'rgba(22, 163, 74, 0.09)'
          : isDark
            ? 'rgba(96, 165, 250, 0.14)'
            : 'rgba(37, 99, 235, 0.08)';

    const fakeZonePlugin: Plugin<'line'> = {
      id: 'fakeDiscountZone',
      beforeDatasetsDraw(chart) {
        const { fakeZoneStartDate, fakeZoneEndDate, isFakeDiscount } = product.analysis;
        if (!isFakeDiscount || !fakeZoneStartDate || !fakeZoneEndDate) return;
        const startIdx = rawDates.findIndex((d) => d >= fakeZoneStartDate);
        const endIdx = rawDates.findIndex((d) => d >= fakeZoneEndDate);
        if (startIdx < 0) return;
        const resolvedEnd = endIdx >= 0 ? endIdx : rawDates.length - 1;
        const { ctx, chartArea, scales } = chart;
        const xScale = scales.x;
        const xStart = xScale.getPixelForValue(startIdx);
        const xEnd = xScale.getPixelForValue(resolvedEnd);
        if (!chartArea) return;

        ctx.save();
        ctx.fillStyle = isDark ? 'rgba(239, 68, 68, 0.12)' : 'rgba(220, 38, 38, 0.08)';
        ctx.fillRect(xStart, chartArea.top, Math.max(8, xEnd - xStart), chartArea.bottom - chartArea.top);
        ctx.fillStyle = isDark ? '#FCA5A5' : '#B91C1C';
        ctx.font = '500 11px "Manrope", system-ui, sans-serif';
        ctx.textAlign = 'left';
        const labelX = Math.min(xStart + 6, chartArea.right - 125);
        ctx.fillText(t.fakeZone, labelX, chartArea.top + 14);
        ctx.restore();
      },
    };

    const allValues = [
      ...prices,
      targetConverted,
      roundVal(convertFromRub(product.analysis.baselineMedian, currency)),
    ];
    const minVal = Math.min(...allValues);
    const maxVal = Math.max(...allValues);
    const pad = Math.max(meta.decimals === 0 ? 50 : 2, (maxVal - minVal) * 0.14);

    chartRef.current = new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: t.chartPrice,
            data: prices,
            borderColor: priceLineColor,
            backgroundColor: fillGradientColor,
            borderWidth: 2,
            fill: true,
            tension: 0.2,
            pointRadius: 0,
            pointHoverRadius: 5,
            pointHoverBackgroundColor: priceLineColor,
            pointHoverBorderColor: isDark ? '#0B0F17' : '#FFFFFF',
            pointHoverBorderWidth: 2,
          },
          {
            label: t.chartMedian,
            data: medianSeries,
            borderColor: isDark ? '#94A3B8' : '#64748B',
            borderWidth: 1.5,
            borderDash: [4, 4],
            fill: false,
            tension: 0.25,
            pointRadius: 0,
            pointHoverRadius: 3,
          },
          {
            label: t.chartTarget,
            data: targetSeries,
            borderColor: isDark ? '#FBBF24' : '#D97706',
            borderWidth: 1.25,
            borderDash: [6, 4],
            fill: false,
            pointRadius: 0,
            pointHoverRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            align: 'start',
            labels: {
              color: tickColor,
              usePointStyle: true,
              pointStyle: 'line',
              boxWidth: 20,
              padding: 16,
              font: {
                family: '"Manrope", system-ui, sans-serif',
                size: 12,
                weight: 500,
              },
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
            titleFont: {
              family: '"IBM Plex Mono", monospace',
              size: 11,
            },
            bodyFont: {
              family: '"IBM Plex Mono", monospace',
              size: 12,
            },
            callbacks: {
              title: (items) => {
                const idx = items[0]?.dataIndex ?? 0;
                return rawDates[idx] || '';
              },
              label: (ctx) => {
                const val = Number(ctx.parsed.y ?? 0);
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
            grid: {
              display: false,
            },
            border: {
              color: gridColor,
            },
            ticks: {
              color: tickColor,
              maxTicksLimit: 9,
              font: {
                family: '"IBM Plex Mono", monospace',
                size: 11,
              },
            },
          },
          y: {
            min: Math.max(0, minVal - pad),
            max: maxVal + pad,
            grid: {
              color: gridColor,
            },
            border: {
              display: false,
            },
            ticks: {
              color: tickColor,
              maxTicksLimit: 6,
              font: {
                family: '"IBM Plex Mono", monospace',
                size: 11,
              },
              callback: (value) =>
                `${Number(value).toLocaleString(locale, {
                  maximumFractionDigits: meta.decimals,
                })} ${sym}`,
            },
          },
        },
      },
      plugins: [fakeZonePlugin],
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [product, days, theme, currency, lang]);

  return (
    <div style={{ height }} className="w-full relative">
      <canvas ref={canvasRef} aria-label={`${UI_TEXT[lang].inspector.chartPrice}: ${product.title}`} />
    </div>
  );
}
