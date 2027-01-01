import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  analyzePriceHistory,
  buildTrafficIndex,
  computeVolatilityPct,
} from './shared/analyzer.ts';
import { BLUEPRINT_FILES } from './shared/blueprints.ts';
import {
  DEFAULT_ANALYZER_PARAMS,
  type AnalyzedProduct,
  type AnalyzerParams,
  type CollectorStatus,
  type LookupDataSource,
  type LookupFetchNote,
  type LookupResult,
  type Marketplace,
  type PriceEventLog,
  type PricePoint,
  type ProductRecord,
  type ScrapeMode,
} from './shared/types.ts';
import { createInitialCatalog, createProductWithHistory } from './server/catalog.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const SWEEP_INTERVAL_MS = 18_000;

const app = express();
app.use(express.json({ limit: '512kb' }));

// Server-authoritative state
let products: ProductRecord[] = createInitialCatalog();
let eventLogs: PriceEventLog[] = [];
let sweepsCompleted = 1;
let lastSweepAt = new Date().toISOString();
let nextSweepAt = Date.now() + SWEEP_INTERVAL_MS;
let isSweeping = false;

const sseClients = new Set<Response>();

function parseAnalyzerParams(src: Record<string, unknown>): AnalyzerParams {
  const toNum = (val: unknown, fallback: number, min: number, max: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };
  return {
    days: toNum(src.days, DEFAULT_ANALYZER_PARAMS.days, 14, 180),
    spikeThresholdPct: toNum(
      src.spikeThresholdPct,
      DEFAULT_ANALYZER_PARAMS.spikeThresholdPct,
      5,
      40,
    ),
    inflationThresholdPct: toNum(
      src.inflationThresholdPct,
      DEFAULT_ANALYZER_PARAMS.inflationThresholdPct,
      5,
      50,
    ),
    minRealDropPct: toNum(
      src.minRealDropPct,
      DEFAULT_ANALYZER_PARAMS.minRealDropPct,
      2,
      30,
    ),
  };
}

function getAnalyzedProducts(params: AnalyzerParams): AnalyzedProduct[] {
  return products.map((product) => ({
    ...product,
    analysis: analyzePriceHistory(
      product.history,
      product.currentPrice,
      product.claimedOldPrice,
      params,
    ),
  }));
}

function getCollectorStatus(): CollectorStatus {
  return {
    running: isSweeping,
    lastSweepAt,
    nextSweepInSec: Math.max(0, Math.round((nextSweepAt - Date.now()) / 1000)),
    sweepsCompleted,
    connectedClients: sseClients.size,
    activeWorkers: 4,
  };
}

function broadcastSSE(eventName: string, payload: unknown): void {
  const chunk = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(chunk);
    } catch {
      sseClients.delete(res);
    }
  }
}

function runCollectorSweep(targetProductId?: string): PriceEventLog[] {
  if (isSweeping) return [];
  isSweeping = true;
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  const generated: PriceEventLog[] = [];

  try {
    const candidates = targetProductId
      ? products.filter((p) => p.id === targetProductId && !p.paused)
      : products.filter((p) => !p.paused);

    // Pick 1-2 items per scheduled sweep (or exact target on manual check)
    const batch = targetProductId
      ? candidates
      : [...candidates]
          .sort(() => Math.random() - 0.5)
          .slice(0, Math.min(2, candidates.length));

    for (const item of batch) {
      const oldPrice = item.currentPrice;
      const pctMove = (Math.random() - 0.52) * 0.036; // slight downward bias
      let newPrice = Math.round((oldPrice * (1 + pctMove)) / 10) * 10;
      newPrice = Math.max(500, newPrice);

      // Keep genuine drops realistic around median and fake spikes near base
      const lastPoint = item.history[item.history.length - 1];
      if (lastPoint && lastPoint.date === today) {
        lastPoint.price = newPrice;
      } else {
        item.history.push({ date: today, price: newPrice });
        if (item.history.length > 120) item.history.shift();
      }
      item.currentPrice = newPrice;
      if (item.claimedOldPrice < newPrice) item.claimedOldPrice = newPrice;
      item.lastCheckedAt = nowIso;

      const analysis = analyzePriceHistory(
        item.history,
        item.currentPrice,
        item.claimedOldPrice,
        DEFAULT_ANALYZER_PARAMS,
      );

      const log: PriceEventLog = {
        id: `evt-${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        productId: item.id,
        title: item.title,
        marketplace: item.marketplace,
        oldPrice,
        newPrice,
        delta: newPrice - oldPrice,
        scrapeMode: item.scrapeMode,
        verdict: analysis.verdict,
        timestamp: nowIso,
      };
      generated.push(log);
      eventLogs.unshift(log);

      broadcastSSE('price:updated', {
        event: log,
        product: { ...item, analysis },
      });

      if (newPrice <= item.targetPrice && oldPrice > item.targetPrice) {
        broadcastSSE('alert:triggered', {
          id: `alr-${item.id}-${Date.now()}`,
          productId: item.id,
          title: item.title,
          marketplace: item.marketplace,
          targetPrice: item.targetPrice,
          newPrice,
          timestamp: nowIso,
        });
      }
    }

    if (eventLogs.length > 60) {
      eventLogs = eventLogs.slice(0, 60);
    }
    sweepsCompleted += 1;
    lastSweepAt = nowIso;
    nextSweepAt = Date.now() + SWEEP_INTERVAL_MS;
  } finally {
    isSweeping = false;
    broadcastSSE('collector:status', getCollectorStatus());
  }

  return generated;
}

// Seed initial recent event log entries so stream panel is populated immediately
eventLogs = products.slice(0, 4).map((p, idx) => {
  const prev = p.history[p.history.length - 2]?.price ?? p.currentPrice;
  const analysis = analyzePriceHistory(p.history, p.currentPrice, p.claimedOldPrice);
  return {
    id: `init-${p.id}-${idx}`,
    productId: p.id,
    title: p.title,
    marketplace: p.marketplace,
    oldPrice: prev,
    newPrice: p.currentPrice,
    delta: p.currentPrice - prev,
    scrapeMode: p.scrapeMode,
    verdict: analysis.verdict,
    timestamp: new Date(Date.now() - (idx + 1) * 45_000).toISOString(),
  };
});

// Scheduled server collector sweep
const schedulerTimer = setInterval(() => {
  if (sseClients.size > 0) {
    runCollectorSweep();
  } else {
    nextSweepAt = Date.now() + SWEEP_INTERVAL_MS;
  }
}, SWEEP_INTERVAL_MS);

// API Routes
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', collector: getCollectorStatus() });
});

app.get('/api/products', (req: Request, res: Response) => {
  const params = parseAnalyzerParams(req.query as Record<string, unknown>);
  res.json({
    products: getAnalyzedProducts(params),
    events: eventLogs.slice(0, 25),
    collector: getCollectorStatus(),
    params,
  });
});

app.post('/api/products/analyze', (req: Request, res: Response) => {
  const body = req.body ?? {};
  const params = parseAnalyzerParams(body.params ?? body);
  if (typeof body.productId === 'string') {
    const found = products.find((p) => p.id === body.productId);
    if (!found) {
      res.status(404).json({ error: 'Товар не найден' });
      return;
    }
    res.json({
      productId: found.id,
      analysis: analyzePriceHistory(
        found.history,
        found.currentPrice,
        found.claimedOldPrice,
        params,
      ),
      params,
    });
    return;
  }

  res.json({
    products: getAnalyzedProducts(params),
    params,
  });
});

app.post('/api/products', (req: Request, res: Response) => {
  const body = req.body ?? {};
  const title = String(body.title ?? '').trim().slice(0, 160);
  const url = String(body.url ?? '').trim().slice(0, 500);
  const marketplaceRaw = String(body.marketplace ?? 'ozon');
  const marketplace: Marketplace =
    marketplaceRaw === 'wb' || marketplaceRaw === 'yandex' ? marketplaceRaw : 'ozon';
  const scrapeMode: ScrapeMode =
    body.scrapeMode === 'playwright_js' ? 'playwright_js' : 'fast_http';
  const currentPrice = Math.round(Number(body.currentPrice));
  const claimedOldPrice = Math.round(Number(body.claimedOldPrice || currentPrice));
  const targetPrice = Math.round(Number(body.targetPrice || Math.round(currentPrice * 0.92)));
  const category = String(body.category ?? 'Электроника').trim().slice(0, 60);
  const sku = String(body.sku ?? String(Math.floor(100000000 + Math.random() * 899999999)))
    .trim()
    .slice(0, 40);

  if (title.length < 2) {
    res.status(400).json({ error: 'Укажите корректное название товара (минимум 2 символа).' });
    return;
  }
  if (!Number.isFinite(currentPrice) || currentPrice < 10 || currentPrice > 5_000_000) {
    res.status(400).json({ error: 'Некорректная текущая цена.' });
    return;
  }
  const safeUrl = url.startsWith('https://')
    ? url
    : marketplace === 'ozon'
      ? `https://www.ozon.ru/product/${sku}/`
      : marketplace === 'wb'
        ? `https://www.wildberries.ru/catalog/${sku}/detail.aspx`
        : `https://market.yandex.ru/product/${sku}`;

  const created = createProductWithHistory({
    marketplace,
    sku,
    title,
    category,
    url: safeUrl,
    scrapeMode,
    currentPrice,
    claimedOldPrice: Math.max(claimedOldPrice, currentPrice),
    targetPrice: Math.max(10, targetPrice),
  });

  products.unshift(created);
  const analyzed: AnalyzedProduct = {
    ...created,
    analysis: analyzePriceHistory(
      created.history,
      created.currentPrice,
      created.claimedOldPrice,
      DEFAULT_ANALYZER_PARAMS,
    ),
  };

  broadcastSSE('product:added', { product: analyzed });
  res.status(201).json({ product: analyzed });
});

app.patch('/api/products/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const item = products.find((p) => p.id === id);
  if (!item) {
    res.status(404).json({ error: 'Товар не найден' });
    return;
  }
  if (typeof req.body?.targetPrice === 'number' && Number.isFinite(req.body.targetPrice)) {
    item.targetPrice = Math.max(10, Math.min(5_000_000, Math.round(req.body.targetPrice)));
  }
  if (typeof req.body?.paused === 'boolean') {
    item.paused = req.body.paused;
  }
  const analyzed = {
    ...item,
    analysis: analyzePriceHistory(item.history, item.currentPrice, item.claimedOldPrice),
  };
  broadcastSSE('price:updated', { product: analyzed });
  res.json({ product: analyzed });
});

app.delete('/api/products/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const before = products.length;
  products = products.filter((p) => p.id !== id);
  if (products.length === before) {
    res.status(404).json({ error: 'Товар не найден' });
    return;
  }
  broadcastSSE('product:removed', { productId: id });
  res.json({ deleted: true, productId: id });
});

app.post('/api/collector/run', (req: Request, res: Response) => {
  const productId =
    typeof req.body?.productId === 'string' ? req.body.productId : undefined;
  const updated = runCollectorSweep(productId);
  res.json({
    ok: true,
    updated,
    collector: getCollectorStatus(),
  });
});

app.get('/api/blueprints', (_req: Request, res: Response) => {
  res.json({ files: BLUEPRINT_FILES });
});

app.get('/api/patches', (_req: Request, res: Response) => {
  const candidates = [
    path.resolve(__dirname, 'PATCHS.TXT'),
    path.resolve(__dirname, '..', 'PATCHS.TXT'),
  ];
  const patchPath = candidates.find((p) => fs.existsSync(p));
  if (!patchPath) {
    res.status(404).json({ error: 'PATCHS.TXT не найден' });
    return;
  }
  const content = fs.readFileSync(patchPath, 'utf-8');
  res.json({ filename: 'PATCHS.TXT', content });
});

const ALLOWED_LOOKUP_HOSTS = new Set([
  'ozon.ru',
  'www.ozon.ru',
  'wildberries.ru',
  'www.wildberries.ru',
  'market.yandex.ru',
  'yandex.ru',
]);

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function sanitizeExtractedText(raw: string): string {
  const decoded = raw
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ');
  return decoded
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

function parsePriceNumber(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, '').replace(/,/g, '.').replace(/[^\d.]/g, '');
  if (!cleaned) return null;
  const num = Math.round(Number(cleaned));
  if (!Number.isFinite(num) || num < 10 || num > 5_000_000) return null;
  return num;
}

function detectMarketplaceByHost(hostname: string): Marketplace | null {
  const h = hostname.toLowerCase();
  if (h === 'ozon.ru' || h === 'www.ozon.ru') return 'ozon';
  if (h === 'wildberries.ru' || h === 'www.wildberries.ru') return 'wb';
  if (h === 'market.yandex.ru' || h === 'yandex.ru') return 'yandex';
  return null;
}

function buildCanonicalMarketplaceUrl(marketplace: Marketplace, sku: string): string {
  const cleanSku = sku.replace(/[^\dA-Za-z_-]/g, '').slice(0, 32) || '100000001';
  if (marketplace === 'ozon') return `https://www.ozon.ru/product/${cleanSku}/`;
  if (marketplace === 'wb') return `https://www.wildberries.ru/catalog/${cleanSku}/detail.aspx`;
  return `https://market.yandex.ru/product/${cleanSku}`;
}

function validateSafeMarketplaceUrl(raw: string): { url: string; marketplace: Marketplace } | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port !== '' && parsed.port !== '443') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_LOOKUP_HOSTS.has(host)) return null;
    const marketplace = detectMarketplaceByHost(host);
    if (!marketplace) return null;
    if (host === 'yandex.ru' && !parsed.pathname.startsWith('/product')) return null;
    return { url: parsed.toString(), marketplace };
  } catch {
    return null;
  }
}

async function fetchMarketplaceMetadata(safeUrl: string): Promise<{
  title: string | null;
  price: number | null;
  oldPrice: number | null;
  reached: boolean;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(safeUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.7',
      },
    });
    if (!res.ok || !res.body) {
      return { title: null, price: null, oldPrice: null, reached: false };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      return { title: null, price: null, oldPrice: null, reached: false };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let bytesRead = 0;
    const MAX_BYTES = 512 * 1024;
    let html = '';
    while (bytesRead < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        bytesRead += value.byteLength;
        html += decoder.decode(value, { stream: true });
      }
    }
    html += decoder.decode();
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors
    }

    const ogTitleMatch =
      html.match(/<meta[^>]+(?:property|name)=["']og:title["'][^>]+content=["']([^"']{2,220})["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']{2,220})["'][^>]+(?:property|name)=["']og:title["']/i) ||
      html.match(/<title[^>]*>([^<]{2,220})<\/title>/i);

    const rawTitle = ogTitleMatch ? sanitizeExtractedText(ogTitleMatch[1]) : '';
    const isBotPage =
      /antibot|captcha|доступ ограничен|почти готово|verify you are|fab_chlg/i.test(rawTitle);
    const title = rawTitle && !isBotPage ? rawTitle : null;

    let price: number | null = null;
    const metaPriceMatch =
      html.match(/<meta[^>]+property=["']product:price:amount["'][^>]+content=["']([^"']{1,30})["']/i) ||
      html.match(/<meta[^>]+itemprop=["']price["'][^>]+content=["']([^"']{1,30})["']/i);
    if (metaPriceMatch) {
      price = parsePriceNumber(metaPriceMatch[1]);
    }

    if (price === null) {
      const jsonLdMatch = html.match(/"offers"\s*:\s*\{[\s\S]{0,600}?"price"\s*:\s*"?([\d.,\s]{2,16})"?/i);
      if (jsonLdMatch) {
        price = parsePriceNumber(jsonLdMatch[1]);
      }
    }

    let oldPrice: number | null = null;
    const highPriceMatch = html.match(/"highPrice"\s*:\s*"?([\d.,\s]{2,16})"?/i);
    if (highPriceMatch) {
      oldPrice = parsePriceNumber(highPriceMatch[1]);
    }

    return {
      title,
      price,
      oldPrice: oldPrice && price && oldPrice >= price ? oldPrice : null,
      reached: Boolean(title || price),
    };
  } catch {
    return { title: null, price: null, oldPrice: null, reached: false };
  } finally {
    clearTimeout(timeout);
  }
}

function buildLookupHistory(
  seed: number,
  currentPrice: number,
  claimedOldPrice: number,
  days = 90,
): { history: PricePoint[]; scenario: 'genuine' | 'fake' | 'normal' } {
  const rng = seededRand(seed);
  const scenarioRoll = seed % 10;
  const scenario: 'genuine' | 'fake' | 'normal' =
    scenarioRoll < 3 ? 'genuine' : scenarioRoll < 7 ? 'fake' : 'normal';

  const baseMedian =
    scenario === 'genuine'
      ? Math.round((currentPrice * (1.14 + rng() * 0.08)) / 10) * 10
      : scenario === 'fake'
        ? Math.round((currentPrice * (0.98 + rng() * 0.05)) / 10) * 10
        : Math.round((currentPrice * (1.01 + rng() * 0.04)) / 10) * 10;

  const history: PricePoint[] = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - i);
    const iso = dt.toISOString().slice(0, 10);

    let price = baseMedian;
    const noise = (rng() - 0.5) * 0.045;
    if (i === 0) {
      price = currentPrice;
    } else if (scenario === 'fake' && i >= 4 && i <= 14) {
      // Pre-promo artificial markup wave
      const bump = 0.17 + Math.sin(((i - 4) / 10) * Math.PI) * 0.09;
      price = Math.round((baseMedian * (1 + bump + noise * 0.35)) / 10) * 10;
    } else if (scenario === 'genuine' && i <= 7) {
      const progress = 1 - i / 8;
      price = Math.round((baseMedian - (baseMedian - currentPrice) * progress) / 10) * 10;
    } else if (scenario === 'normal') {
      const wave = Math.sin(i / 8 + seed * 0.1) * 0.035;
      price = Math.round((baseMedian * (1 + wave + noise)) / 10) * 10;
    } else {
      price = Math.round((baseMedian * (1 + noise)) / 10) * 10;
    }

    history.push({ date: iso, price: Math.max(10, price) });
  }

  // Ensure claimedOldPrice stays coherent for fake/genuine visual check
  void claimedOldPrice;
  return { history, scenario };
}

interface WbRouteEntry {
  from: number;
  to: number;
  host: string;
}

const WB_HOST_RE = /^basket-\d{2,3}\.wbbasket\.ru$/;
let wbRouteCache: { expiresAt: number; routes: WbRouteEntry[] } | null = null;

async function fetchJsonSafe(url: string, maxBytes = 512 * 1024, timeoutMs = 4500): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'application/json',
      },
    });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let bytes = 0;
    let raw = '';
    while (bytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        bytes += value.byteLength;
        raw += decoder.decode(value, { stream: true });
      }
    }
    raw += decoder.decode();
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors
    }
    if (bytes > maxBytes) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getWbBasketHost(vol: number): Promise<string | null> {
  const now = Date.now();
  if (!wbRouteCache || wbRouteCache.expiresAt < now) {
    const data = (await fetchJsonSafe(
      'https://cdn.wbbasket.ru/api/v3/upstreams',
      256 * 1024,
      4000,
    )) as {
      origin?: {
        mediabasket_route_map?: Array<{
          hosts?: Array<{ vol_range_from?: unknown; vol_range_to?: unknown; host?: unknown }>;
        }>;
      };
    } | null;

    const rawHosts = data?.origin?.mediabasket_route_map?.[0]?.hosts;
    const routes: WbRouteEntry[] = [];
    if (Array.isArray(rawHosts)) {
      for (const h of rawHosts) {
        const from = Number(h.vol_range_from);
        const to = Number(h.vol_range_to);
        const host = typeof h.host === 'string' ? h.host.trim().toLowerCase() : '';
        if (
          Number.isFinite(from) &&
          Number.isFinite(to) &&
          WB_HOST_RE.test(host)
        ) {
          routes.push({ from, to, host });
        }
      }
    }
    if (routes.length > 0) {
      wbRouteCache = { expiresAt: now + 60 * 60 * 1000, routes };
    }
  }

  const routes = wbRouteCache?.routes ?? [];
  const match = routes.find((r) => vol >= r.from && vol <= r.to);
  return match?.host ?? null;
}

function expandPricePointsToDaily(points: Array<{ dt: number; price: number }>): PricePoint[] {
  const sorted = [...points].sort((a, b) => a.dt - b.dt);
  if (sorted.length === 0) return [];
  if (sorted.length === 1) {
    return [{ date: new Date(sorted[0].dt * 1000).toISOString().slice(0, 10), price: sorted[0].price }];
  }

  const daily: PricePoint[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const next = sorted[i + 1];
    const curDate = new Date(cur.dt * 1000);
    daily.push({
      date: curDate.toISOString().slice(0, 10),
      price: cur.price,
    });
    if (next) {
      const gapDays = Math.min(14, Math.max(0, Math.round((next.dt - cur.dt) / 86400) - 1));
      for (let d = 1; d <= gapDays; d++) {
        const midDate = new Date((cur.dt + d * 86400) * 1000);
        const iso = midDate.toISOString().slice(0, 10);
        daily.push({ date: iso, price: cur.price });
      }
    }
  }
  return daily.slice(-90);
}

async function fetchWildberriesProduct(sku: string): Promise<{
  title: string;
  category: string;
  seller?: string;
  imageUrl?: string;
  history: PricePoint[];
  currentPrice: number | null;
  oldPrice: number | null;
  hasRealHistory: boolean;
} | null> {
  if (!/^\d{4,16}$/.test(sku)) return null;
  const numSku = Number(sku);
  if (!Number.isSafeInteger(numSku) || numSku <= 0) return null;

  const vol = Math.floor(numSku / 100000);
  const part = Math.floor(numSku / 1000);
  const basketHost = await getWbBasketHost(vol);
  if (!basketHost || !WB_HOST_RE.test(basketHost)) return null;

  const base = `https://${basketHost}/vol${vol}/part${part}/${sku}`;
  const [cardRes, historyRes, sellerRes] = await Promise.allSettled([
    fetchJsonSafe(`${base}/info/ru/card.json`),
    fetchJsonSafe(`${base}/info/price-history.json`),
    fetchJsonSafe(`${base}/info/sellers.json`, 128 * 1024),
  ]);

  const card = (cardRes.status === 'fulfilled' ? cardRes.value : null) as {
    imt_name?: unknown;
    subj_name?: unknown;
    subj_root_name?: unknown;
    selling?: { brand_name?: unknown };
    media?: { photo_count?: unknown };
  } | null;

  if (!card || (typeof card.imt_name !== 'string' && typeof card.subj_name !== 'string')) {
    return null;
  }

  const rawName = typeof card.imt_name === 'string' ? sanitizeExtractedText(card.imt_name) : '';
  const rawSubj = typeof card.subj_name === 'string' ? sanitizeExtractedText(card.subj_name) : '';
  const rawRoot = typeof card.subj_root_name === 'string' ? sanitizeExtractedText(card.subj_root_name) : '';
  const rawBrand =
    typeof card.selling?.brand_name === 'string'
      ? sanitizeExtractedText(card.selling.brand_name)
      : '';

  const baseTitle = rawName || rawSubj || `Товар Wildberries #${sku}`;
  const title =
    rawBrand && !baseTitle.toLowerCase().includes(rawBrand.toLowerCase())
      ? `${rawBrand} · ${baseTitle}`.slice(0, 160)
      : baseTitle;
  const category = rawRoot || rawSubj || 'Wildberries';

  const photoCount = Number(card.media?.photo_count ?? 0);
  const imageUrl =
    Number.isFinite(photoCount) && photoCount > 0
      ? `${base}/images/c516x688/1.webp`
      : undefined;

  const sellerData = (sellerRes.status === 'fulfilled' ? sellerRes.value : null) as {
    supplierName?: unknown;
    trademark?: unknown;
  } | null;
  const sellerRaw =
    typeof sellerData?.supplierName === 'string'
      ? sellerData.supplierName
      : typeof sellerData?.trademark === 'string'
        ? sellerData.trademark
        : '';
  const seller = sellerRaw ? sanitizeExtractedText(sellerRaw) : undefined;

  const rawHistory = historyRes.status === 'fulfilled' ? historyRes.value : null;
  const parsedPoints: Array<{ dt: number; price: number }> = [];
  if (Array.isArray(rawHistory)) {
    for (const entry of rawHistory) {
      const dt = Number((entry as { dt?: unknown })?.dt);
      const rubKopecks = Number((entry as { price?: { RUB?: unknown } })?.price?.RUB);
      if (Number.isFinite(dt) && dt > 1500000000 && Number.isFinite(rubKopecks)) {
        const rubPrice = Math.round(rubKopecks / 100);
        if (rubPrice >= 10 && rubPrice <= 5_000_000) {
          parsedPoints.push({ dt, price: rubPrice });
        }
      }
    }
  }

  const expandedHistory = expandPricePointsToDaily(parsedPoints);
  const hasRealHistory = expandedHistory.length >= 2;
  const currentPrice =
    expandedHistory.length > 0 ? expandedHistory[expandedHistory.length - 1].price : null;
  const maxHistorical =
    expandedHistory.length > 0 ? Math.max(...expandedHistory.map((p) => p.price)) : null;

  return {
    title,
    category,
    seller,
    imageUrl,
    history: expandedHistory,
    currentPrice,
    oldPrice: maxHistorical && currentPrice && maxHistorical >= currentPrice ? maxHistorical : currentPrice,
    hasRealHistory,
  };
}

function neutralTitleForMarketplace(marketplace: Marketplace, sku: string): string {
  const name =
    marketplace === 'wb'
      ? 'Wildberries'
      : marketplace === 'yandex'
        ? 'Яндекс Маркет'
        : 'Ozon';
  return `Товар ${name} (артикул ${sku})`;
}

app.post('/api/lookup', async (req: Request, res: Response) => {
  const body = req.body ?? {};
  const rawQuery = String(body.query ?? '').trim().slice(0, 500);
  if (rawQuery.length < 3) {
    res.status(400).json({ error: 'Введите ссылку на товар или числовой артикул.' });
    return;
  }

  const mpHintRaw = String(body.marketplace ?? 'wb');
  const mpHint: Marketplace =
    mpHintRaw === 'ozon' || mpHintRaw === 'yandex' ? mpHintRaw : 'wb';
  const params = parseAnalyzerParams(body.params ?? body);
  const currentOverride = parsePriceNumber(String(body.currentPriceOverride ?? ''));
  const oldOverride = parsePriceNumber(String(body.claimedOldPriceOverride ?? ''));

  const isUrlAttempt = /^https?:\/\//i.test(rawQuery) || rawQuery.includes('.');
  const isNumericSku = /^\d{4,16}$/.test(rawQuery.replace(/\s+/g, ''));

  let marketplace: Marketplace = mpHint;
  let sku = '';
  let safeUrl = '';
  let validatedUrl: { url: string; marketplace: Marketplace } | null = null;

  if (isNumericSku) {
    sku = rawQuery.replace(/\s+/g, '');
    safeUrl = buildCanonicalMarketplaceUrl(marketplace, sku);
  } else if (isUrlAttempt) {
    const normalizedInput = /^https?:\/\//i.test(rawQuery)
      ? rawQuery
      : `https://${rawQuery}`;
    validatedUrl = validateSafeMarketplaceUrl(normalizedInput);
    if (!validatedUrl) {
      res.status(400).json({
        error:
          'Поддерживаются только HTTPS-ссылки на Ozon, Wildberries и Яндекс Маркет (или числовой артикул).',
      });
      return;
    }
    marketplace = validatedUrl.marketplace;
    safeUrl = validatedUrl.url;
    const skuMatch = safeUrl.match(/(\d{5,16})/);
    sku = skuMatch ? skuMatch[1] : String(hashString(safeUrl)).slice(0, 9);
  } else {
    const digits = rawQuery.match(/(\d{4,16})/);
    if (!digits) {
      res.status(400).json({
        error:
          'Не удалось распознать артикул или ссылку. Вставьте URL карточки или цифры артикула.',
      });
      return;
    }
    sku = digits[1];
    safeUrl = buildCanonicalMarketplaceUrl(marketplace, sku);
  }

  // Always resolve the real marketplace product first (never shadow with demo DB items)
  let source: LookupDataSource = 'estimated';
  let fetchNote: LookupFetchNote = isNumericSku ? 'sku_estimated' : 'blocked_fallback';
  let liveTitle: string | null = null;
  let liveCategory = 'Электроника';
  let liveSeller: string | undefined;
  let liveImageUrl: string | undefined;
  let livePrice: number | null = null;
  let liveOldPrice: number | null = null;
  let realHistory: PricePoint[] | null = null;

  if (marketplace === 'wb') {
    const wb = await fetchWildberriesProduct(sku);
    if (wb) {
      liveTitle = wb.title;
      liveCategory = wb.category;
      liveSeller = wb.seller;
      liveImageUrl = wb.imageUrl;
      livePrice = wb.currentPrice;
      liveOldPrice = wb.oldPrice;
      source = 'live_html';
      if (wb.hasRealHistory) {
        realHistory = wb.history;
        fetchNote = 'live_ok';
      } else {
        fetchNote = 'live_partial';
      }
    }
  } else {
    const targetFetchUrl = validatedUrl?.url ?? buildCanonicalMarketplaceUrl(marketplace, sku);
    const fetched = await fetchMarketplaceMetadata(targetFetchUrl);
    if (fetched.reached) {
      liveTitle = fetched.title;
      livePrice = fetched.price;
      liveOldPrice = fetched.oldPrice;
      if (liveTitle && livePrice) {
        source = 'live_html';
        fetchNote = 'live_ok';
      } else if (liveTitle || livePrice) {
        source = 'live_html';
        fetchNote = 'live_partial';
      }
    } else if (isNumericSku) {
      // Auto-probe Wildberries CDN when user pastes a numeric SKU without changing store selector
      const wbProbe = await fetchWildberriesProduct(sku);
      if (wbProbe) {
        marketplace = 'wb';
        safeUrl = buildCanonicalMarketplaceUrl('wb', sku);
        liveTitle = wbProbe.title;
        liveCategory = wbProbe.category;
        liveSeller = wbProbe.seller;
        liveImageUrl = wbProbe.imageUrl;
        livePrice = wbProbe.currentPrice;
        liveOldPrice = wbProbe.oldPrice;
        source = 'live_html';
        if (wbProbe.hasRealHistory) {
          realHistory = wbProbe.history;
          fetchNote = 'live_ok';
        } else {
          fetchNote = 'live_partial';
        }
      }
    }
  }

  const seed = hashString(`${marketplace}:${sku}`);
  const rng = seededRand(seed);
  const baseEstimatedPrice = Math.round((1500 + rng() * 18000) / 100) * 100;
  const resolvedCurrentPrice = currentOverride ?? livePrice ?? baseEstimatedPrice;

  const computedOldPrice =
    realHistory && realHistory.length >= 2
      ? Math.max(...realHistory.map((p) => p.price), resolvedCurrentPrice)
      : Math.round((resolvedCurrentPrice * (1.12 + rng() * 0.22)) / 10) * 10;
  const resolvedOldPrice = Math.max(
    oldOverride ?? liveOldPrice ?? computedOldPrice,
    resolvedCurrentPrice,
  );

  let history: PricePoint[];
  let isRealPriceHistory = false;
  if (realHistory && realHistory.length >= 2) {
    isRealPriceHistory = true;
    history = realHistory.map((pt, idx, arr) =>
      idx === arr.length - 1 && currentOverride ? { ...pt, price: resolvedCurrentPrice } : pt,
    );
  } else {
    history = buildLookupHistory(seed, resolvedCurrentPrice, resolvedOldPrice, 90).history;
  }

  const analysis = analyzePriceHistory(history, resolvedCurrentPrice, resolvedOldPrice, params);
  const windowHistory = history.slice(-params.days);
  const volatilityPct = computeVolatilityPct(windowHistory);
  const traffic = buildTrafficIndex(
    windowHistory,
    analysis.baselineMedian,
    analysis.isFakeDiscount,
    seed,
  );
  const avgTrafficIndex = Math.round(
    traffic.reduce((acc, t) => acc + t.index, 0) / Math.max(1, traffic.length),
  );
  const peakTrafficIndex = Math.max(...traffic.map((t) => t.index), 0);

  const title = liveTitle ?? neutralTitleForMarketplace(marketplace, sku);
  const targetPrice = Math.max(
    10,
    Math.round((Math.min(analysis.baselineMedian, resolvedCurrentPrice) * 0.92) / 10) * 10,
  );

  const result: LookupResult = {
    id: `lookup-${marketplace}-${sku}`,
    query: rawQuery,
    marketplace,
    sku,
    title,
    category: liveCategory,
    url: safeUrl,
    scrapeMode: marketplace === 'ozon' ? 'playwright_js' : 'fast_http',
    currentPrice: resolvedCurrentPrice,
    claimedOldPrice: resolvedOldPrice,
    targetPrice,
    source,
    fetchNote,
    checkedAt: new Date().toISOString(),
    history,
    traffic,
    analysis,
    volatilityPct,
    avgTrafficIndex,
    peakTrafficIndex,
    imageUrl: liveImageUrl,
    seller: liveSeller,
    isRealPriceHistory,
  };

  res.json({ result });
});

// Server-Sent Events stream
app.get('/api/prices/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  sseClients.add(res);

  // Send initial sync payload
  const initPayload = {
    collector: getCollectorStatus(),
    events: eventLogs.slice(0, 15),
  };
  res.write(`event: connected\ndata: ${JSON.stringify(initPayload)}\n\n`);
  broadcastSSE('collector:status', getCollectorStatus());

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 15_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
    broadcastSSE('collector:status', getCollectorStatus());
  });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const resolvedDist = fs.existsSync(distDir)
      ? distDir
      : path.resolve(__dirname, '..', 'dist');
    app.use(express.static(resolvedDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(resolvedDist, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ПрайсРадар API & UI running on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    clearInterval(schedulerTimer);
    for (const client of sseClients) {
      try {
        client.end();
      } catch {}
    }
    sseClients.clear();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
