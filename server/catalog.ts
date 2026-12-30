import type { Marketplace, PricePoint, ProductRecord, ScrapeMode } from '../shared/types.ts';

function dateDaysAgo(daysAgo: number): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/**
 * Deterministic pseudo-random helper so initial histories look realistic and stable.
 */
function seededNoise(seed: number, step: number): number {
  const x = Math.sin(seed * 12.9898 + step * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

function buildHistory(
  seed: number,
  basePrice: number,
  profile: 'genuine_drop' | 'fake_spike' | 'inflated_old' | 'steady' | 'volatile_wait',
  finalPrice: number,
): PricePoint[] {
  const days = 90;
  const points: PricePoint[] = [];

  for (let i = days - 1; i >= 0; i--) {
    const step = days - 1 - i;
    const wave = Math.sin(step / 9 + seed) * 0.022;
    const jitter = seededNoise(seed, step) * 0.015;
    let price = basePrice * (1 + wave + jitter);
    let note: string | undefined;

    if (profile === 'genuine_drop') {
      if (i <= 7) {
        const dropProgress = (7 - i) / 7;
        price = basePrice - (basePrice - finalPrice) * Math.pow(dropProgress, 0.8);
        if (i === 7) note = 'Старт честного снижения';
      }
    } else if (profile === 'fake_spike') {
      if (i >= 5 && i <= 15) {
        // Classic pre-sale markup before "discount"
        const rise = i >= 11 ? (15 - i) / 4 : 1;
        price = basePrice * (1 + 0.21 * rise) + seededNoise(seed, step) * basePrice * 0.01;
        if (i === 12) note = 'Искусственное завышение перед акцией';
      } else if (i < 5) {
        const descend = (5 - i) / 5;
        price = basePrice * 1.19 - (basePrice * 1.19 - finalPrice) * descend;
      }
    } else if (profile === 'inflated_old') {
      if (i <= 4) {
        price = basePrice * 0.995 + (finalPrice - basePrice * 0.995) * ((4 - i) / 4);
      }
    } else if (profile === 'volatile_wait') {
      price = basePrice * (1 + Math.sin(step / 6 + seed * 2) * 0.065 + jitter);
      if (i === 0) price = finalPrice;
    } else if (profile === 'steady') {
      if (i === 0) price = finalPrice;
    }

    if (i === 0) {
      price = finalPrice;
    }

    points.push({
      date: dateDaysAgo(i),
      price: Math.max(100, Math.round(price / 10) * 10),
      note,
    });
  }

  return points;
}

export function createInitialCatalog(): ProductRecord[] {
  const now = new Date().toISOString();

  return [
    {
      id: 'ozon-sony-xm5',
      marketplace: 'ozon',
      sku: '1184920451',
      title: 'Sony WH-1000XM5, чёрные',
      category: 'Аудио',
      url: 'https://www.ozon.ru/product/sony-wh-1000xm5-1184920451/',
      scrapeMode: 'playwright_js',
      currentPrice: 28490,
      claimedOldPrice: 36990,
      targetPrice: 29000,
      seller: 'Ozon Global / ElectroHub',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(1, 33900, 'genuine_drop', 28490),
    },
    {
      id: 'wb-dyson-hd07',
      marketplace: 'wb',
      sku: '174208913',
      title: 'Фен Dyson Supersonic HD07 (Copper/Nickel)',
      category: 'Техника для дома',
      url: 'https://www.wildberries.ru/catalog/174208913/detail.aspx',
      scrapeMode: 'playwright_js',
      currentPrice: 39890,
      claimedOldPrice: 54990,
      targetPrice: 35000,
      seller: 'Premium Beauty Store',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(2, 40500, 'fake_spike', 39890),
    },
    {
      id: 'ym-apple-airpods-pro-2',
      marketplace: 'yandex',
      sku: '102394812041',
      title: 'Apple AirPods Pro 2 (USB-C, MagSafe)',
      category: 'Аудио',
      url: 'https://market.yandex.ru/product--airpods-pro-2/102394812041',
      scrapeMode: 'fast_http',
      currentPrice: 19290,
      claimedOldPrice: 24990,
      targetPrice: 19500,
      seller: 'Яндекс Маркет',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(3, 22400, 'genuine_drop', 19290),
    },
    {
      id: 'ozon-samsung-990pro',
      marketplace: 'ozon',
      sku: '943827105',
      title: 'SSD Samsung 990 PRO 2TB M.2 NVMe PCIe 4.0',
      category: 'Комплектующие',
      url: 'https://www.ozon.ru/product/ssd-samsung-990-pro-2tb-943827105/',
      scrapeMode: 'fast_http',
      currentPrice: 16490,
      claimedOldPrice: 23900,
      targetPrice: 14900,
      seller: 'IT-Direct Moscow',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(4, 16900, 'inflated_old', 16490),
    },
    {
      id: 'wb-xiaomi-s20plus',
      marketplace: 'wb',
      sku: '219485002',
      title: 'Робот-пылесос Xiaomi Robot Vacuum S20+',
      category: 'Техника для дома',
      url: 'https://www.wildberries.ru/catalog/219485002/detail.aspx',
      scrapeMode: 'fast_http',
      currentPrice: 24790,
      claimedOldPrice: 31990,
      targetPrice: 23000,
      seller: 'Xiaomi Official RU',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(5, 25200, 'steady', 24790),
    },
    {
      id: 'ym-lg-27gp850',
      marketplace: 'yandex',
      sku: '101445982301',
      title: 'Монитор LG UltraGear 27GP850-B, 27" IPS 165 Гц',
      category: 'Мониторы',
      url: 'https://market.yandex.ru/product--lg-27gp850/101445982301',
      scrapeMode: 'playwright_js',
      currentPrice: 29990,
      claimedOldPrice: 37490,
      targetPrice: 30500,
      seller: 'Ситилинк Экспресс',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(6, 34900, 'genuine_drop', 29990),
    },
    {
      id: 'ozon-delonghi-magnifica',
      marketplace: 'ozon',
      sku: '551908341',
      title: 'Кофемашина De’Longhi Magnifica S ECAM 22.110.B',
      category: 'Кухонная техника',
      url: 'https://www.ozon.ru/product/delonghi-magnifica-s-551908341/',
      scrapeMode: 'playwright_js',
      currentPrice: 36990,
      claimedOldPrice: 49990,
      targetPrice: 31500,
      seller: 'HomeBarista',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(7, 37600, 'fake_spike', 36990),
    },
    {
      id: 'wb-garmin-265',
      marketplace: 'wb',
      sku: '198374610',
      title: 'Умные часы Garmin Forerunner 265, 46 мм',
      category: 'Носимые устройства',
      url: 'https://www.wildberries.ru/catalog/198374610/detail.aspx',
      scrapeMode: 'fast_http',
      currentPrice: 41200,
      claimedOldPrice: 45900,
      targetPrice: 37500,
      seller: 'RunTech Pro',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(8, 41500, 'volatile_wait', 41200),
    },
    {
      id: 'ym-marshall-emberton2',
      marketplace: 'yandex',
      sku: '102001849312',
      title: 'Портативная колонка Marshall Emberton II',
      category: 'Аудио',
      url: 'https://market.yandex.ru/product--marshall-emberton-2/102001849312',
      scrapeMode: 'fast_http',
      currentPrice: 11890,
      claimedOldPrice: 16990,
      targetPrice: 12000,
      seller: 'SoundLab',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(9, 13900, 'genuine_drop', 11890),
    },
    {
      id: 'ozon-keychron-q1pro',
      marketplace: 'ozon',
      sku: '1329048112',
      title: 'Клавиатура Keychron Q1 Pro Wireless (Red Switch)',
      category: 'Периферия',
      url: 'https://www.ozon.ru/product/keychron-q1-pro-1329048112/',
      scrapeMode: 'playwright_js',
      currentPrice: 17990,
      claimedOldPrice: 24500,
      targetPrice: 15500,
      seller: 'KeyStore RU',
      inStock: true,
      lastCheckedAt: now,
      paused: false,
      history: buildHistory(10, 18200, 'fake_spike', 17990),
    },
  ];
}

export function createProductWithHistory(input: {
  marketplace: Marketplace;
  sku: string;
  title: string;
  category: string;
  url: string;
  scrapeMode: ScrapeMode;
  currentPrice: number;
  claimedOldPrice: number;
  targetPrice: number;
}): ProductRecord {
  const id = `${input.marketplace}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const seed = Math.floor(Math.random() * 100) + 11;
  const impliedDiscount =
    input.claimedOldPrice > input.currentPrice
      ? (input.claimedOldPrice - input.currentPrice) / input.claimedOldPrice
      : 0;
  const basePrice =
    impliedDiscount >= 0.22 ? Math.round(input.currentPrice * 1.12) : Math.round(input.currentPrice * 1.03);
  const profile =
    impliedDiscount >= 0.25 ? 'fake_spike' : impliedDiscount >= 0.12 ? 'genuine_drop' : 'steady';

  return {
    id,
    marketplace: input.marketplace,
    sku: input.sku,
    title: input.title,
    category: input.category,
    url: input.url,
    scrapeMode: input.scrapeMode,
    currentPrice: input.currentPrice,
    claimedOldPrice: input.claimedOldPrice,
    targetPrice: input.targetPrice,
    seller:
      input.marketplace === 'ozon'
        ? 'Ozon'
        : input.marketplace === 'wb'
          ? 'Wildberries'
          : 'Яндекс Маркет',
    inStock: true,
    lastCheckedAt: new Date().toISOString(),
    paused: false,
    history: buildHistory(seed, basePrice, profile, input.currentPrice),
  };
}
