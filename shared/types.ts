export type Marketplace = 'ozon' | 'wb' | 'yandex';
export type ScrapeMode = 'fast_http' | 'playwright_js';
export type Verdict = 'buy' | 'wait' | 'avoid';
export type DiscountStatus = 'genuine' | 'fake' | 'normal';
export type AlertStatus = 'active' | 'triggered' | 'paused';
export type ThemeMode = 'light' | 'dark';

export interface PricePoint {
  date: string; // YYYY-MM-DD
  price: number;
  note?: string;
}

export interface AnalyzerParams {
  days: number; // 30 | 60 | 90
  spikeThresholdPct: number; // pre-promo spike % above median
  inflationThresholdPct: number; // claimedOldPrice % above median
  minRealDropPct: number; // genuine discount % below median for BUY verdict
}

export interface PriceAnalysis {
  currentPrice: number;
  claimedOldPrice: number;
  baselineMedian: number;
  trimmedMean: number;
  minPrice: number;
  maxPrice: number;
  prePromoPeak: number;
  prePromoSpikePct: number;
  oldPriceInflationPct: number;
  claimedDiscountPct: number;
  trueDiscountPct: number;
  discountGapPct: number;
  zScore: number;
  trendSlopePerWeek: number;
  discountStatus: DiscountStatus;
  isFakeDiscount: boolean;
  verdict: Verdict;
  verdictLabel: string;
  discountLabel: string;
  explanation: string;
  fakeZoneStartDate: string | null;
  fakeZoneEndDate: string | null;
  rollingMedian: number[];
}

export interface ProductRecord {
  id: string;
  marketplace: Marketplace;
  sku: string;
  title: string;
  category: string;
  url: string;
  scrapeMode: ScrapeMode;
  currentPrice: number;
  claimedOldPrice: number;
  targetPrice: number;
  seller: string;
  inStock: boolean;
  lastCheckedAt: string;
  paused: boolean;
  history: PricePoint[];
}

export interface AnalyzedProduct extends ProductRecord {
  analysis: PriceAnalysis;
}

export interface AlertRule {
  id: string;
  ownerId?: string;
  productId: string;
  productTitle: string;
  marketplace: Marketplace;
  targetPrice: number;
  triggeredPrice: number;
  status: AlertStatus;
  updatedAt?: string;
}

export interface PriceEventLog {
  id: string;
  productId: string;
  title: string;
  marketplace: Marketplace;
  oldPrice: number;
  newPrice: number;
  delta: number;
  scrapeMode: ScrapeMode;
  verdict: Verdict;
  timestamp: string;
}

export interface CollectorStatus {
  running: boolean;
  lastSweepAt: string;
  nextSweepInSec: number;
  sweepsCompleted: number;
  connectedClients: number;
  activeWorkers: number;
}

export interface BlueprintFile {
  id: string;
  service: 'go-core' | 'python-ml' | 'web-lite' | 'infra';
  serviceLabel: string;
  path: string;
  filename: string;
  language: 'go' | 'python' | 'html' | 'yaml' | 'dockerfile' | 'text';
  summary: string;
  content: string;
}

export interface TrafficPoint {
  date: string; // YYYY-MM-DD
  index: number; // 0..100 normalized buyer demand / traffic index
}

export type LookupDataSource = 'live_html' | 'estimated';
export type LookupFetchNote =
  | 'live_ok'
  | 'live_partial'
  | 'blocked_fallback'
  | 'sku_estimated';

export interface LookupResult {
  id: string;
  query: string;
  marketplace: Marketplace;
  sku: string;
  title: string;
  category: string;
  url: string;
  scrapeMode: ScrapeMode;
  currentPrice: number;
  claimedOldPrice: number;
  targetPrice: number;
  source: LookupDataSource;
  fetchNote: LookupFetchNote;
  checkedAt: string;
  history: PricePoint[];
  traffic: TrafficPoint[];
  analysis: PriceAnalysis;
  volatilityPct: number;
  avgTrafficIndex: number;
  peakTrafficIndex: number;
  imageUrl?: string;
  seller?: string;
  isRealPriceHistory?: boolean;
}

export const MARKETPLACE_META: Record<
  Marketplace,
  { name: string; short: string; domain: string; accent: string }
> = {
  ozon: {
    name: 'Ozon',
    short: 'Ozon',
    domain: 'ozon.ru',
    accent: '#005BFF',
  },
  wb: {
    name: 'Wildberries',
    short: 'WB',
    domain: 'wildberries.ru',
    accent: '#CB11AB',
  },
  yandex: {
    name: 'Яндекс Маркет',
    short: 'Я.Маркет',
    domain: 'market.yandex.ru',
    accent: '#D97706',
  },
};

export const DEFAULT_ANALYZER_PARAMS: AnalyzerParams = {
  days: 90,
  spikeThresholdPct: 12,
  inflationThresholdPct: 15,
  minRealDropPct: 7,
};
