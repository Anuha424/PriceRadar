import type { BlueprintFile } from './types.ts';

export const BLUEPRINT_FILES: BlueprintFile[] = [
  {
    id: 'go-main',
    service: 'go-core',
    serviceLabel: 'Go Core & API Gateway',
    path: 'go-core/main.go',
    filename: 'main.go',
    language: 'go',
    summary:
      'HTTP API на Fiber v2, пул воркеров на горутинах (goquery/colly), планировщик задач через Redis Streams и SSE-хаб для стриминга цен без перезагрузки.',
    content: `package main

import (
\t"bufio"
\t"context"
\t"encoding/json"
\t"fmt"
\t"log"
\t"net/http"
\t"os"
\t"os/signal"
\t"strconv"
\t"strings"
\t"sync"
\t"syscall"
\t"time"

\t"github.com/PuerkitoBio/goquery"
\t"github.com/gofiber/fiber/v2"
\t"github.com/gofiber/fiber/v2/middleware/cors"
\t"github.com/redis/go-redis/v9"
)

type ScrapeTask struct {
\tProductID   string \`json:"productId"\`
\tMarketplace string \`json:"marketplace"\` // ozon | wb | yandex
\tURL         string \`json:"url"\`
\tMode        string \`json:"mode"\` // fast_http | playwright_js
}

type PriceUpdateEvent struct {
\tEventID     string    \`json:"id"\`
\tProductID   string    \`json:"productId"\`
\tMarketplace string    \`json:"marketplace"\`
\tPrice       int       \`json:"price"\`
\tOldPrice    int       \`json:"oldPrice"\`
\tVerdict     string    \`json:"verdict"\`
\tCheckedAt   time.Time \`json:"checkedAt"\`
}

// SSEHub рассылает обновления цен всем подключенным вкладкам браузера.
type SSEHub struct {
\tmu      sync.RWMutex
\tclients map[chan []byte]struct{}
}

func NewSSEHub() *SSEHub {
\treturn &SSEHub{clients: make(map[chan []byte]struct{})}
}

func (h *SSEHub) Subscribe() chan []byte {
\tch := make(chan []byte, 32)
\th.mu.Lock()
\th.clients[ch] = struct{}{}
\th.mu.Unlock()
\treturn ch
}

func (h *SSEHub) Unsubscribe(ch chan []byte) {
\th.mu.Lock()
\tdelete(h.clients, ch)
\tclose(ch)
\th.mu.Unlock()
}

func (h *SSEHub) Broadcast(eventName string, payload any) {
\tdata, err := json.Marshal(payload)
\tif err != nil {
\t\treturn
\t}
\tmsg := []byte(fmt.Sprintf("event: %s\\ndata: %s\\n\\n", eventName, data))
\th.mu.RLock()
\tfor ch := range h.clients {
\t\tselect {
\t\tcase ch <- msg:
\t\tdefault:
\t\t\t// Не блокируем остальные клиенты, если конкретный канал переполнен
\t\t}
\t}
\th.mu.RUnlock()
}

// FastScraper опрашивает легкие HTML-страницы и открытые API без запуска браузера.
func FastScraper(ctx context.Context, client *http.Client, task ScrapeTask) (int, int, error) {
\treq, err := http.NewRequestWithContext(ctx, http.MethodGet, task.URL, nil)
\tif err != nil {
\t\treturn 0, 0, err
\t}
\treq.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0")
\treq.Header.Set("Accept-Language", "ru-RU,ru;q=0.9")

\tresp, err := client.Do(req)
\tif err != nil {
\t\treturn 0, 0, err
\t}
\tdefer resp.Body.Close()

\tif resp.StatusCode != http.StatusOK {
\t\treturn 0, 0, fmt.Errorf("unexpected status %d for %s", resp.StatusCode, task.Marketplace)
\t}

\tdoc, err := goquery.NewDocumentFromReader(resp.Body)
\tif err != nil {
\t\treturn 0, 0, err
\t}

\tparseRub := func(sel string) int {
\t\traw := doc.Find(sel).First().Text()
\t\tvar digits strings.Builder
\t\tfor _, r := range raw {
\t\t\tif r >= '0' && r <= '9' {
\t\t\t\tdigits.WriteRune(r)
\t\t\t}
\t\t}
\t\tval, _ := strconv.Atoi(digits.String())
\t\treturn val
\t}

\tprice := parseRub("[data-widget='webPrice'] span, .price-block__final-price, [data-auto='snippet-price-current']")
\toldPrice := parseRub(".price-block__old-price, [data-auto='snippet-price-old']")
\tif oldPrice < price {
\t\toldPrice = price
\t}
\treturn price, oldPrice, nil
}

func startWorkerPool(ctx context.Context, workers int, tasks <-chan ScrapeTask, rdb *redis.Client, hub *SSEHub) {
\thttpClient := &http.Client{Timeout: 8 * time.Second}
\tvar wg sync.WaitGroup

\tfor i := 0; i < workers; i++ {
\t\twg.Add(1)
\t\tgo func(workerID int) {
\t\t\tdefer wg.Done()
\t\t\tfor {
\t\t\t\tselect {
\t\t\t\tcase <-ctx.Done():
\t\t\t\t\treturn
\t\t\t\tcase task := <-tasks:
\t\t\t\t\tif task.Mode == "playwright_js" {
\t\t\t\t\t\t// Передаем тяжелый JS-рендер в очередь Redis для Python Playwright
\t\t\t\t\t\tpayload, _ := json.Marshal(task)
\t\t\t\t\t\trdb.XAdd(ctx, &redis.XAddArgs{
\t\t\t\t\t\t\tStream: "tasks:playwright",
\t\t\t\t\t\t\tValues: map[string]any{"payload": string(payload)},
\t\t\t\t\t\t})
\t\t\t\t\t\tcontinue
\t\t\t\t\t}
\t\t\t\t\tprice, oldPrice, err := FastScraper(ctx, httpClient, task)
\t\t\t\t\tif err != nil {
\t\t\t\t\t\tlog.Printf("[worker %d] scrape failed: %v", workerID, err)
\t\t\t\t\t\tcontinue
\t\t\t\t\t}
\t\t\t\t\tevt := PriceUpdateEvent{
\t\t\t\t\t\tEventID:     fmt.Sprintf("%s-%d", task.ProductID, time.Now().UnixMilli()),
\t\t\t\t\t\tProductID:   task.ProductID,
\t\t\t\t\t\tMarketplace: task.Marketplace,
\t\t\t\t\t\tPrice:       price,
\t\t\t\t\t\tOldPrice:    oldPrice,
\t\t\t\t\t\tVerdict:     "pending_ml",
\t\t\t\t\t\tCheckedAt:   time.Now().UTC(),
\t\t\t\t\t}
\t\t\t\t\thub.Broadcast("price:updated", evt)
\t\t\t\t}
\t\t\t}
\t\t}(i + 1)
\t}
\twg.Wait()
}

func main() {
\tredisAddr := os.Getenv("REDIS_ADDR")
\tif redisAddr == "" {
\t\tredisAddr = "redis:6379"
\t}
\trdb := redis.NewClient(&redis.Options{Addr: redisAddr})
\thub := NewSSEHub()
\ttaskQueue := make(chan ScrapeTask, 256)

\tctx, cancel := context.WithCancel(context.Background())
\tdefer cancel()
\tgo startWorkerPool(ctx, 8, taskQueue, rdb, hub)

\tapp := fiber.New(fiber.Config{DisableStartupMessage: true})
\tapp.Use(cors.New())

\t// SSE поток для HTMX / EventSource фронтенда
\tapp.Get("/api/prices/stream", func(c *fiber.Ctx) error {
\t\tc.Set("Content-Type", "text/event-stream")
\t\tc.Set("Cache-Control", "no-cache")
\t\tc.Set("Connection", "keep-alive")
\t\tch := hub.Subscribe()

\t\tc.Context().SetBodyStreamWriter(func(w *bufio.Writer) {
\t\t\tdefer hub.Unsubscribe(ch)
\t\t\tticker := time.NewTicker(15 * time.Second)
\t\t\tdefer ticker.Stop()

\t\t\tfmt.Fprintf(w, "event: connected\\ndata: {\\"status\\":\\"ok\\"}\\n\\n")
\t\t\tif err := w.Flush(); err != nil {
\t\t\t\treturn
\t\t\t}
\t\t\tfor {
\t\t\t\tselect {
\t\t\t\tcase msg, ok := <-ch:
\t\t\t\t\tif !ok {
\t\t\t\t\t\treturn
\t\t\t\t\t}
\t\t\t\t\tif _, err := w.Write(msg); err != nil {
\t\t\t\t\t\treturn
\t\t\t\t\t}
\t\t\t\t\tif err := w.Flush(); err != nil {
\t\t\t\t\t\treturn
\t\t\t\t\t}
\t\t\t\tcase <-ticker.C:
\t\t\t\t\tif _, err := w.WriteString(": heartbeat\\n\\n"); err != nil {
\t\t\t\t\t\treturn
\t\t\t\t\t}
\t\t\t\t\tif err := w.Flush(); err != nil {
\t\t\t\t\t\treturn
\t\t\t\t\t}
\t\t\t\t}
\t\t\t}
\t\t})
\t\treturn nil
\t})

\tapp.Post("/api/tasks/enqueue", func(c *fiber.Ctx) error {
\t\tvar task ScrapeTask
\t\tif err := c.BodyParser(&task); err != nil {
\t\t\treturn c.Status(http.StatusBadRequest).JSON(fiber.Map{"error": "invalid payload"})
\t\t}
\t\ttaskQueue <- task
\t\treturn c.Status(http.StatusAccepted).JSON(fiber.Map{"queued": true, "mode": task.Mode})
\t})

\tgo func() {
\t\tsig := make(chan os.Signal, 1)
\t\tsignal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
\t\t<-sig
\t\tcancel()
\t\t_ = app.Shutdown()
\t}()

\tlog.Println("Go API Gateway listening on :8080")
\tlog.Fatal(app.Listen(":8080"))
}
`,
  },
  {
    id: 'go-mod',
    service: 'go-core',
    serviceLabel: 'Go Core & API Gateway',
    path: 'go-core/go.mod',
    filename: 'go.mod',
    language: 'text',
    summary: 'Зависимости Go-сервиса: Fiber v2, goquery для HTML-парсинга и Redis клиент.',
    content: `module priceradar/go-core

go 1.23

require (
\tgithub.com/PuerkitoBio/goquery v1.10.0
\tgithub.com/gofiber/fiber/v2 v2.52.5
\tgithub.com/redis/go-redis/v9 v9.7.0
)
`,
  },
  {
    id: 'go-dockerfile',
    service: 'go-core',
    serviceLabel: 'Go Core & API Gateway',
    path: 'go-core/Dockerfile',
    filename: 'Dockerfile',
    language: 'dockerfile',
    summary: 'Многоступенчатая сборка минимального Docker-образа Go API Gateway (~18 МБ).',
    content: `FROM golang:1.23-alpine AS builder
WORKDIR /app
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /go-core main.go

FROM alpine:3.20
RUN apk add --no-cache ca-certificates
COPY --from=builder /go-core /usr/local/bin/go-core
EXPOSE 8080
CMD ["go-core"]
`,
  },
  {
    id: 'py-playwright',
    service: 'python-ml',
    serviceLabel: 'Python Playwright & ML',
    path: 'python-ml/scraper_playwright.py',
    filename: 'scraper_playwright.py',
    language: 'python',
    summary:
      'Тяжелый парсер на Playwright для карточек Ozon, Wildberries и Яндекс Маркета с JS-рендером и обходом базовых антибот-проверок.',
    content: `import asyncio
import json
import os
import re
from typing import Dict, Any

import redis.asyncio as redis
from playwright.async_api import async_playwright

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
STREAM_IN = "tasks:playwright"
STREAM_OUT = "prices:raw"

SELECTORS: Dict[str, Dict[str, str]] = {
    "ozon": {
        "price": "[data-widget='webPrice'] span:first-child",
        "old_price": "[data-widget='webPrice'] span:nth-child(2)",
    },
    "wb": {
        "price": ".price-block__final-price",
        "old_price": ".price-block__old-price",
    },
    "yandex": {
        "price": "[data-auto='snippet-price-current']",
        "old_price": "[data-auto='snippet-price-old']",
    },
}


def parse_rub(text: str | None) -> int:
    if not text:
        return 0
    digits = re.sub(r"[^0-9]", "", text)
    return int(digits) if digits else 0


async def scrape_card(browser, task: Dict[str, Any]) -> Dict[str, Any]:
    marketplace = task["marketplace"]
    sel = SELECTORS[marketplace]

    context = await browser.new_context(
        locale="ru-RU",
        viewport={"width": 1440, "height": 900},
        user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0",
    )
    page = await context.new_page()
    try:
        # Блокируем тяжелые изображения и шрифты для ускорения рендера
        await page.route(
            "**/*",
            lambda route: route.abort()
            if route.request.resource_type in {"image", "media", "font"}
            else route.continue_(),
        )
        await page.goto(task["url"], wait_until="domcontentloaded", timeout=25000)
        await page.wait_for_selector(sel["price"], timeout=12000)

        price_text = await page.locator(sel["price"]).first.text_content()
        old_loc = page.locator(sel["old_price"]).first
        old_text = await old_loc.text_content() if await old_loc.count() > 0 else ""

        current_price = parse_rub(price_text)
        claimed_old = max(parse_rub(old_text), current_price)

        return {
            "productId": task["productId"],
            "marketplace": marketplace,
            "currentPrice": current_price,
            "claimedOldPrice": claimed_old,
            "mode": "playwright_js",
        }
    finally:
        await context.close()


async def worker_loop() -> None:
    rdb = redis.from_url(REDIS_URL, decode_responses=True)
    last_id = "$"

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        print("Playwright worker listening on stream:", STREAM_IN)
        try:
            while True:
                entries = await rdb.xread({STREAM_IN: last_id}, block=5000, count=4)
                for _stream, messages in entries:
                    for msg_id, fields in messages:
                        last_id = msg_id
                        task = json.loads(fields["payload"])
                        try:
                            result = await scrape_card(browser, task)
                            await rdb.xadd(STREAM_OUT, {"payload": json.dumps(result)})
                        except Exception as exc:
                            print(f"scrape error for {task.get('productId')}: {exc}")
        finally:
            await browser.close()
            await rdb.aclose()


if __name__ == "__main__":
    asyncio.run(worker_loop())
`,
  },
  {
    id: 'py-fastapi',
    service: 'python-ml',
    serviceLabel: 'Python Playwright & ML',
    path: 'python-ml/analytics_api.py',
    filename: 'analytics_api.py',
    language: 'python',
    summary:
      'FastAPI сервис на Pandas и Scikit-learn: вычисляет базовую медиану, предпродажный скачок, Z-score, наклон тренда и выдает вердикт «Покупать» / «Подождать» / «Фейковая скидка».',
    content: `from typing import List, Literal
import numpy as np
import pandas as pd
from fastapi import FastAPI
from pydantic import BaseModel, Field
from sklearn.linear_model import LinearRegression

app = FastAPI(title="PriceRadar ML Analytics")


class PricePoint(BaseModel):
    date: str
    price: float = Field(gt=0)


class AnalyzeRequest(BaseModel):
    current_price: float = Field(gt=0)
    claimed_old_price: float = Field(gt=0)
    history: List[PricePoint]
    spike_threshold_pct: float = Field(default=12.0, ge=5.0, le=40.0)
    inflation_threshold_pct: float = Field(default=15.0, ge=5.0, le=50.0)
    min_real_drop_pct: float = Field(default=7.0, ge=2.0, le=30.0)


class AnalyzeResponse(BaseModel):
    baseline_median: float
    pre_promo_spike_pct: float
    claimed_discount_pct: float
    true_discount_pct: float
    z_score: float
    trend_slope_per_week: float
    is_fake_discount: bool
    verdict: Literal["buy", "wait", "avoid"]
    verdict_label: str
    explanation: str


@app.post("/analyze", response_model=AnalyzeResponse)
def analyze_price(req: AnalyzeRequest) -> AnalyzeResponse:
    df = pd.DataFrame([p.model_dump() for p in req.history])
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values("date").reset_index(drop=True)

    # База считается без последних 14 дней, чтобы предпродажный пик не искажал медиану
    baseline_df = df.iloc[:-14] if len(df) > 24 else df
    baseline_median = float(baseline_df["price"].median())
    std = float(baseline_df["price"].std(ddof=1)) or 1.0
    mean_base = float(baseline_df["price"].mean())

    recent_df = df.iloc[-18:-1] if len(df) > 6 else df
    pre_promo_peak = float(recent_df["price"].max())

    pre_promo_spike_pct = ((pre_promo_peak - baseline_median) / baseline_median) * 100.0
    old_inflation_pct = ((req.claimed_old_price - baseline_median) / baseline_median) * 100.0
    claimed_discount_pct = ((req.claimed_old_price - req.current_price) / req.claimed_old_price) * 100.0
    true_discount_pct = ((baseline_median - req.current_price) / baseline_median) * 100.0
    z_score = (req.current_price - mean_base) / std

    # Линейная регрессия за последние 21 день (руб/неделю)
    tail = df.tail(21)
    X = np.arange(len(tail)).reshape(-1, 1)
    y = tail["price"].to_numpy()
    slope_per_week = float(LinearRegression().fit(X, y).coef_[0] * 7.0) if len(tail) >= 2 else 0.0

    has_spike = (
        pre_promo_spike_pct >= req.spike_threshold_pct
        and claimed_discount_pct >= 10.0
        and true_discount_pct < req.min_real_drop_pct
    )
    has_inflated_old = (
        old_inflation_pct >= req.inflation_threshold_pct
        and claimed_discount_pct >= 12.0
        and true_discount_pct < max(4.0, req.min_real_drop_pct - 2.0)
    )
    is_fake = has_spike or has_inflated_old

    if is_fake:
        verdict = "avoid"
        label = "Фейковая скидка"
        reason = (
            f"Заявлено -{claimed_discount_pct:.1f}%, однако перед акцией цена выросла на "
            f"+{pre_promo_spike_pct:.1f}% к медиане ({baseline_median:.0f} ₽)."
        )
    elif true_discount_pct >= req.min_real_drop_pct:
        verdict = "buy"
        label = "Покупать"
        reason = (
            f"Реальное снижение {true_discount_pct:.1f}% относительно медианы "
            f"({baseline_median:.0f} ₽), Z-score = {z_score:.2f}."
        )
    else:
        verdict = "wait"
        label = "Подождать"
        reason = (
            f"Отклонение от медианы {true_discount_pct:.1f}%, тренд {slope_per_week:+.0f} ₽/нед."
        )

    return AnalyzeResponse(
        baseline_median=round(baseline_median, 0),
        pre_promo_spike_pct=round(pre_promo_spike_pct, 1),
        claimed_discount_pct=round(claimed_discount_pct, 1),
        true_discount_pct=round(true_discount_pct, 1),
        z_score=round(z_score, 2),
        trend_slope_per_week=round(slope_per_week, 0),
        is_fake_discount=is_fake,
        verdict=verdict,
        verdict_label=label,
        explanation=reason,
    )
`,
  },
  {
    id: 'py-req',
    service: 'python-ml',
    serviceLabel: 'Python Playwright & ML',
    path: 'python-ml/requirements.txt',
    filename: 'requirements.txt',
    language: 'text',
    summary: 'Зависимости Python-сервиса для Playwright, FastAPI, Pandas и Scikit-learn.',
    content: `fastapi==0.115.6
uvicorn[standard]==0.34.0
pandas==2.2.3
numpy==2.2.1
scikit-learn==1.6.1
playwright==1.49.1
redis==5.2.1
pydantic==2.10.4
`,
  },
  {
    id: 'py-dockerfile',
    service: 'python-ml',
    serviceLabel: 'Python Playwright & ML',
    path: 'python-ml/Dockerfile',
    filename: 'Dockerfile',
    language: 'dockerfile',
    summary: 'Образ для FastAPI-аналитики и Chromium-воркера Playwright.',
    content: `FROM mcr.microsoft.com/playwright/python:v1.49.1-noble
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
EXPOSE 8000
CMD ["uvicorn", "analytics_api:app", "--host", "0.0.0.0", "--port", "8000"]
`,
  },
  {
    id: 'web-lite-html',
    service: 'web-lite',
    serviceLabel: 'HTML + HTMX + Chart.js',
    path: 'web-lite/index.html',
    filename: 'index.html',
    language: 'html',
    summary:
      'Облегченный дашборд без тяжелых JS-фреймворков: чистый HTML, HTMX, EventSource для SSE, Tailwind CSS и Chart.js одним скриптом.',
    content: `<!doctype html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ПрайсРадар — Лёгкий дашборд</title>
  <script src="https://unpkg.com/htmx.org@2.0.4"></script>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"></script>
</head>
<body class="bg-slate-50 text-slate-900 font-sans">
  <header class="border-b border-slate-200 bg-white px-6 py-4 flex items-center justify-between">
    <span class="font-semibold text-lg tracking-tight">ПрайсРадар</span>
    <div class="flex items-center gap-4 text-sm">
      <span id="stream-state" class="text-slate-500">SSE: подключение…</span>
      <button
        hx-post="/api/collector/run"
        hx-swap="none"
        class="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition">
        Опросить сейчас
      </button>
    </div>
  </header>

  <main class="max-w-6xl mx-auto p-6 space-y-6">
    <section class="bg-white border border-slate-200 rounded-lg p-5">
      <h2 class="text-sm font-semibold text-slate-700 mb-3">Динамика цены (Chart.js)</h2>
      <div class="h-72"><canvas id="priceChart"></canvas></div>
    </section>

    <section class="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <table class="w-full text-sm text-left">
        <thead class="bg-slate-50 border-b border-slate-200 text-slate-500">
          <tr>
            <th class="px-4 py-3 font-medium">Товар</th>
            <th class="px-4 py-3 font-medium">Площадка</th>
            <th class="px-4 py-3 font-medium text-right">Цена</th>
            <th class="px-4 py-3 font-medium text-right">Вердикт</th>
          </tr>
        </thead>
        <tbody id="rows" class="divide-y divide-slate-100"></tbody>
      </table>
    </section>
  </main>

  <script>
    const ctx = document.getElementById('priceChart');
    const chart = new Chart(ctx, {
      type: 'line',
      data: { labels: [], datasets: [{ label: 'Цена, ₽', data: [], borderColor: '#2563EB', tension: 0.25 }] },
      options: { responsive: true, maintainAspectRatio: false }
    });

    const source = new EventSource('/api/prices/stream');
    const stateEl = document.getElementById('stream-state');

    source.onopen = () => { stateEl.textContent = 'SSE: поток активен'; };
    source.onerror = () => { stateEl.textContent = 'SSE: переподключение…'; };

    source.addEventListener('price:updated', (e) => {
      const payload = JSON.parse(e.data);
      const row = document.getElementById('row-' + payload.productId);
      if (row) {
        row.querySelector('.price-cell').textContent = payload.newPrice.toLocaleString('ru-RU') + ' ₽';
      }
      chart.data.labels.push(new Date().toLocaleTimeString('ru-RU'));
      chart.data.datasets[0].data.push(payload.newPrice);
      if (chart.data.labels.length > 24) {
        chart.data.labels.shift();
        chart.data.datasets[0].data.shift();
      }
      chart.update('none');
    });
  </script>
</body>
</html>
`,
  },
  {
    id: 'docker-compose',
    service: 'infra',
    serviceLabel: 'Docker Compose',
    path: 'docker-compose.yml',
    filename: 'docker-compose.yml',
    language: 'yaml',
    summary:
      'Единая оркестрация Go Gateway, Python Playwright, Python FastAPI ML, Redis Streams и PostgreSQL.',
    content: `services:
  go-core:
    build: ./go-core
    ports:
      - "8080:8080"
    environment:
      - REDIS_ADDR=redis:6379
      - ML_API_URL=http://python-ml:8000
      - DATABASE_URL=postgres://priceradar:priceradar@postgres:5432/priceradar
    depends_on:
      - redis
      - postgres
      - python-ml

  python-ml:
    build: ./python-ml
    ports:
      - "8000:8000"
    environment:
      - REDIS_URL=redis://redis:6379/0
    depends_on:
      - redis

  playwright-worker:
    build: ./python-ml
    command: ["python", "scraper_playwright.py"]
    environment:
      - REDIS_URL=redis://redis:6379/0
    depends_on:
      - redis

  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"

  postgres:
    image: timescale/timescaledb:latest-pg16
    environment:
      - POSTGRES_DB=priceradar
      - POSTGRES_USER=priceradar
      - POSTGRES_PASSWORD=priceradar
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

volumes:
  pgdata:
`,
  },
];
