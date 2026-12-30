import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { analyzePriceHistory } from './shared/analyzer.ts';
import { BLUEPRINT_FILES } from './shared/blueprints.ts';
import {
  DEFAULT_ANALYZER_PARAMS,
  type AnalyzedProduct,
  type AnalyzerParams,
  type CollectorStatus,
  type Marketplace,
  type PriceEventLog,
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
