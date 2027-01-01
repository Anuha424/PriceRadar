import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  Activity,
  BarChart3,
  Bell,
  Code2,
  ExternalLink,
  GitCompareArrows,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { analyzePriceHistory } from '../shared/analyzer.ts';
import {
  DEFAULT_ANALYZER_PARAMS,
  type AlertRule,
  type AnalyzedProduct,
  type AnalyzerParams,
  type BlueprintFile,
  type CollectorStatus,
  type LookupResult,
  type Marketplace,
  type PriceEventLog,
  type ScrapeMode,
  type ThemeMode,
  type Verdict,
} from '../shared/types.ts';
import { AddProductModal } from './components/AddProductModal.tsx';
import { AlertsView } from './components/AlertsView.tsx';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import { BlueprintsView } from './components/BlueprintsView.tsx';
import { CompareView } from './components/CompareView.tsx';
import { LookupView } from './components/LookupView.tsx';
import { PriceChart } from './components/PriceChart.tsx';
import { auth, googleProvider } from './lib/firebase.ts';
import {
  deleteAlertRule,
  deleteTrackedProduct,
  ensureUserProfile,
  loadUserAlerts,
  loadUserTrackedMeta,
  saveAlertRule,
  saveTrackedProduct,
  saveUserAnalyzerParams,
  saveUserTheme,
  seedInitialUserWorkspace,
  updateAlertRuleStatus,
  updateTrackedPaused,
  updateTrackedTarget,
} from './lib/firestoreStore.ts';
import {
  convertFromRub,
  convertToRub,
  CURRENCY_LIST,
  CURRENCY_META,
  formatPrice,
  formatSignedPrice,
  formatTime,
  getCurrencyLabel,
  getCurrencySymbol,
  type CurrencyCode,
  type Lang,
} from './lib/format.ts';
import {
  getLocalizedAnalysis,
  localizeCategory,
  localizeMarketplace,
  PATCHS_TEXT_EN,
  UI_TEXT,
} from './lib/i18n.ts';

type NavTab = 'monitor' | 'lookup' | 'compare' | 'analytics' | 'alerts' | 'blueprints';

const NAV_ORDER: Array<{ id: NavTab; icon: typeof Activity }> = [
  { id: 'monitor', icon: Activity },
  { id: 'lookup', icon: ScanSearch },
  { id: 'compare', icon: GitCompareArrows },
  { id: 'analytics', icon: BarChart3 },
  { id: 'alerts', icon: Bell },
  { id: 'blueprints', icon: Code2 },
];

interface ToastItem {
  id: string;
  title: string;
  tone: 'info' | 'success' | 'danger';
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem('priceradar_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // ignore storage errors
  }
  return 'light';
}

function readInitialCurrency(): CurrencyCode {
  try {
    const saved = localStorage.getItem('priceradar_currency');
    if (saved && saved in CURRENCY_META) return saved as CurrencyCode;
  } catch {
    // ignore storage errors
  }
  return 'RUB';
}

function readInitialLang(): Lang {
  try {
    const saved = localStorage.getItem('priceradar_lang');
    if (saved === 'en' || saved === 'ru') return saved;
  } catch {
    // ignore storage errors
  }
  return 'ru';
}

const LOOKUP_HISTORY_KEY = 'priceradar_lookup_history';

function readInitialLookupHistory(): LookupResult[] {
  try {
    const raw = localStorage.getItem(LOOKUP_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 12) as LookupResult[];
  } catch {
    return [];
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('monitor');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [currency, setCurrency] = useState<CurrencyCode>(readInitialCurrency);
  const [lang, setLang] = useState<Lang>(readInitialLang);
  const [patchModalOpen, setPatchModalOpen] = useState(false);
  const [patchText, setPatchText] = useState<string>('');

  const [products, setProducts] = useState<AnalyzedProduct[]>([]);
  const [lookupHistory, setLookupHistory] = useState<LookupResult[]>(readInitialLookupHistory);
  const [events, setEvents] = useState<PriceEventLog[]>([]);
  const [blueprints, setBlueprints] = useState<BlueprintFile[]>([]);
  const [alerts, setAlerts] = useState<AlertRule[]>([]);
  const [params, setParams] = useState<AnalyzerParams>(DEFAULT_ANALYZER_PARAMS);
  const [collector, setCollector] = useState<CollectorStatus | null>(null);
  const [streamState, setStreamState] = useState<'connecting' | 'live' | 'reconnecting'>(
    'connecting',
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [marketFilter, setMarketFilter] = useState<'all' | Marketplace>('all');
  const [verdictFilter, setVerdictFilter] = useState<'all' | Verdict>('all');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [editingTarget, setEditingTarget] = useState<string>('');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Auth state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSyncedCount, setCloudSyncedCount] = useState<number | null>(null);
  const [seedingCloud, setSeedingCloud] = useState(false);

  const paramsRef = useRef<AnalyzerParams>(params);
  paramsRef.current = params;
  const currencyRef = useRef<CurrencyCode>(currency);
  currencyRef.current = currency;
  const langRef = useRef<Lang>(lang);
  langRef.current = lang;
  const saveParamsTimerRef = useRef<number | null>(null);

  const t = UI_TEXT[lang];

  const pushToast = useCallback((title: string, tone: ToastItem['tone'] = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [{ id, title, tone }, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  // Apply theme to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('priceradar_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem('priceradar_currency', currency);
    } catch {
      // ignore storage errors
    }
  }, [currency]);

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('priceradar_lang', lang);
    } catch {
      // ignore storage errors
    }
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem(LOOKUP_HISTORY_KEY, JSON.stringify(lookupHistory.slice(0, 12)));
    } catch {
      // ignore storage errors
    }
  }, [lookupHistory]);

  const handleSaveLookupHistory = useCallback((item: LookupResult) => {
    setLookupHistory((prev) => {
      const filtered = prev.filter((p) => p.id !== item.id);
      return [item, ...filtered].slice(0, 12);
    });
  }, []);

  const handleClearLookupHistory = useCallback(() => {
    setLookupHistory([]);
  }, []);

  const existingProductKeys = useMemo(
    () => new Set(products.map((p) => `${p.marketplace}:${p.sku}`)),
    [products],
  );

  const openPatchesModal = useCallback(async () => {
    setPatchModalOpen(true);
    if (!patchText) {
      try {
        const res = await fetch('/api/patches');
        if (res.ok) {
          const json = await res.json();
          setPatchText(String(json.content || ''));
        } else {
          setPatchText('Скоро обновление: в мониторинг будут добавлены новые магазины (подробности в PATCHS.TXT).');
        }
      } catch {
        setPatchText('Скоро обновление: в мониторинг будут добавлены новые магазины (подробности в PATCHS.TXT).');
      }
    }
  }, [patchText]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      if (user) {
        void saveUserTheme(user.uid, next).catch(() => {
          pushToast(UI_TEXT[langRef.current].toasts.themeFail, 'danger');
        });
      }
      return next;
    });
  }, [user, pushToast]);

  // Initial API load (products + blueprints)
  const fetchInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [prodRes, bpRes] = await Promise.all([
        fetch('/api/products'),
        fetch('/api/blueprints'),
      ]);
      if (!prodRes.ok) throw new Error(langRef.current === 'en' ? 'Failed to load catalog' : 'Сервер вернул ошибку загрузки каталога');
      const prodJson = await prodRes.json();
      const loadedProducts: AnalyzedProduct[] = prodJson.products ?? [];
      setProducts(loadedProducts);
      setEvents(prodJson.events ?? []);
      setCollector(prodJson.collector ?? null);
      if (loadedProducts[0]) {
        setSelectedId((prev) => prev ?? loadedProducts[0].id);
      }
      if (bpRes.ok) {
        const bpJson = await bpRes.json();
        setBlueprints(bpJson.files ?? []);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : langRef.current === 'en'
            ? 'API connection error'
            : 'Ошибка соединения с API',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchInitialData();
  }, [fetchInitialData]);

  // Real Server-Sent Events subscription
  useEffect(() => {
    const es = new EventSource('/api/prices/stream');

    es.onopen = () => {
      setStreamState('live');
    };

    es.onerror = () => {
      setStreamState('reconnecting');
    };

    es.addEventListener('connected', (evt) => {
      setStreamState('live');
      try {
        const payload = JSON.parse((evt as MessageEvent).data);
        if (payload.collector) setCollector(payload.collector);
        if (Array.isArray(payload.events) && payload.events.length > 0) {
          setEvents((prev) => (prev.length === 0 ? payload.events : prev));
        }
      } catch {
        // ignore malformed frame
      }
    });

    es.addEventListener('collector:status', (evt) => {
      try {
        setCollector(JSON.parse((evt as MessageEvent).data));
      } catch {
        // ignore
      }
    });

    es.addEventListener('price:updated', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent).data);
        const incoming: AnalyzedProduct | undefined = payload.product;
        const logEntry: PriceEventLog | undefined = payload.event;

        if (incoming) {
          const recomputed: AnalyzedProduct = {
            ...incoming,
            analysis: analyzePriceHistory(
              incoming.history,
              incoming.currentPrice,
              incoming.claimedOldPrice,
              paramsRef.current,
            ),
          };
          setProducts((prev) => {
            const exists = prev.some((p) => p.id === recomputed.id);
            if (!exists) return [recomputed, ...prev];
            return prev.map((p) => (p.id === recomputed.id ? recomputed : p));
          });
        }

        if (logEntry) {
          setEvents((prev) => {
            if (prev.some((e) => e.id === logEntry.id)) return prev;
            return [logEntry, ...prev].slice(0, 30);
          });
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('product:added', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent).data);
        const added: AnalyzedProduct | undefined = payload.product;
        if (!added) return;
        setProducts((prev) => {
          if (prev.some((p) => p.id === added.id)) return prev;
          return [
            {
              ...added,
              analysis: analyzePriceHistory(
                added.history,
                added.currentPrice,
                added.claimedOldPrice,
                paramsRef.current,
              ),
            },
            ...prev,
          ];
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('product:removed', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent).data);
        const removedId = String(payload.productId || '');
        if (!removedId) return;
        setProducts((prev) => prev.filter((p) => p.id !== removedId));
      } catch {
        // ignore
      }
    });

    es.addEventListener('alert:triggered', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent).data);
        const curLang = langRef.current;
        pushToast(
          `${UI_TEXT[curLang].toasts.goalHit}: ${payload.title} — ${formatPrice(payload.newPrice, currencyRef.current, curLang)}`,
          'success',
        );
        setAlerts((prev) =>
          prev.map((a) =>
            a.productId === payload.productId && a.status === 'active'
              ? {
                  ...a,
                  status: 'triggered',
                  triggeredPrice: payload.newPrice,
                  updatedAt: payload.timestamp,
                }
              : a,
          ),
        );
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
    };
  }, [pushToast]);

  // Firebase Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setCloudSyncedCount(null);
        return;
      }
      try {
        const profile = await ensureUserProfile(nextUser, readInitialTheme());
        setTheme(profile.theme);
        setParams((prev) => ({
          ...prev,
          spikeThresholdPct: profile.analyzerSpikePct,
          inflationThresholdPct: profile.analyzerInflationPct,
          minRealDropPct: profile.analyzerMinDropPct,
        }));

        const [trackedMeta, userAlerts] = await Promise.all([
          loadUserTrackedMeta(nextUser.uid),
          loadUserAlerts(nextUser.uid),
        ]);
        setCloudSyncedCount(trackedMeta.length);
        setAlerts(userAlerts);

        if (trackedMeta.length > 0) {
          const metaMap = new Map(trackedMeta.map((m) => [m.id, m]));
          setProducts((prev) =>
            prev.map((p) => {
              const saved = metaMap.get(p.id);
              if (!saved) return p;
              return {
                ...p,
                targetPrice: saved.targetPrice || p.targetPrice,
                paused: saved.paused,
              };
            }),
          );
        }
      } catch {
        pushToast(UI_TEXT[langRef.current].toasts.syncFail, 'danger');
      }
    });

    return unsubscribe;
  }, [pushToast]);

  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      pushToast(t.toasts.signInOk, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('popup-closed-by-user')) {
        pushToast(t.toasts.signInFail, 'danger');
      }
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setAlerts([]);
    setCloudSyncedCount(null);
    pushToast(t.toasts.signOutOk, 'info');
  };

  const handleSeedCloud = async () => {
    if (!user || products.length === 0) return;
    setSeedingCloud(true);
    try {
      await seedInitialUserWorkspace(user.uid, products);
      setCloudSyncedCount(Math.min(5, products.length));
      pushToast(t.toasts.seedOk, 'success');
    } catch {
      pushToast(t.toasts.seedFail, 'danger');
    } finally {
      setSeedingCloud(false);
    }
  };

  const handleChangeParams = useCallback(
    (next: AnalyzerParams) => {
      setParams(next);
      setProducts((prev) =>
        prev.map((p) => ({
          ...p,
          analysis: analyzePriceHistory(
            p.history,
            p.currentPrice,
            p.claimedOldPrice,
            next,
          ),
        })),
      );
      if (user) {
        if (saveParamsTimerRef.current) {
          window.clearTimeout(saveParamsTimerRef.current);
        }
        saveParamsTimerRef.current = window.setTimeout(() => {
          void saveUserAnalyzerParams(user.uid, next).catch(() => {
            pushToast(UI_TEXT[langRef.current].toasts.paramsFail, 'danger');
          });
        }, 1100);
      }
    },
    [user, pushToast],
  );

  const handleManualSweep = async (productId?: string) => {
    setSweeping(true);
    try {
      const res = await fetch('/api/collector/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(productId ? { productId } : {}),
      });
      if (!res.ok) throw new Error('Sweep error');
      const json = await res.json();
      if (json.collector) setCollector(json.collector);
      const count = Array.isArray(json.updated) ? json.updated.length : 0;
      pushToast(
        count > 0 ? `${t.toasts.sweepUpdated}: ${count}` : t.toasts.sweepNone,
        'info',
      );
    } catch {
      pushToast(t.toasts.sweepFail, 'danger');
    } finally {
      setSweeping(false);
    }
  };

  const handleAddProduct = async (payload: {
    marketplace: Marketplace;
    sku: string;
    title: string;
    category: string;
    url: string;
    scrapeMode: ScrapeMode;
    currentPrice: number;
    claimedOldPrice: number;
    targetPrice: number;
  }) => {
    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || t.toasts.added);
    const created: AnalyzedProduct = {
      ...json.product,
      analysis: analyzePriceHistory(
        json.product.history,
        json.product.currentPrice,
        json.product.claimedOldPrice,
        params,
      ),
    };
    setProducts((prev) =>
      prev.some((p) => p.id === created.id) ? prev : [created, ...prev],
    );
    setSelectedId(created.id);
    if (user) {
      await saveTrackedProduct(user.uid, created);
      setCloudSyncedCount((prev) => (prev ?? 0) + 1);
    }
    pushToast(`${t.toasts.added}: ${created.title}`, 'success');
  };

  const handleTogglePause = async (product: AnalyzedProduct) => {
    const nextPaused = !product.paused;
    setProducts((prev) =>
      prev.map((p) => (p.id === product.id ? { ...p, paused: nextPaused } : p)),
    );
    try {
      await fetch(`/api/products/${encodeURIComponent(product.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused: nextPaused }),
      });
      if (user) {
        await saveTrackedProduct(user.uid, { ...product, paused: nextPaused });
        await updateTrackedPaused(user.uid, product.id, nextPaused);
      }
      pushToast(nextPaused ? t.toasts.pausedOn : t.toasts.pausedOff, 'info');
    } catch {
      pushToast(t.toasts.statusFail, 'danger');
    }
  };

  const handleSaveTargetPrice = async (product: AnalyzedProduct) => {
    const raw = Number(editingTarget);
    const valRub = convertToRub(raw, currency);
    if (!Number.isFinite(raw) || raw <= 0 || valRub < 10) {
      pushToast(t.toasts.targetBad, 'danger');
      return;
    }
    setProducts((prev) =>
      prev.map((p) => (p.id === product.id ? { ...p, targetPrice: valRub } : p)),
    );
    try {
      await fetch(`/api/products/${encodeURIComponent(product.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPrice: valRub }),
      });
      if (user) {
        await saveTrackedProduct(user.uid, { ...product, targetPrice: valRub });
        await updateTrackedTarget(user.uid, product.id, valRub);
      }
      pushToast(`${t.toasts.targetSaved}: ${formatPrice(valRub, currency, lang)}`, 'success');
    } catch {
      pushToast(t.toasts.targetFail, 'danger');
    }
  };

  const handleDeleteProduct = async (product: AnalyzedProduct) => {
    setProducts((prev) => prev.filter((p) => p.id !== product.id));
    if (selectedId === product.id) {
      setSelectedId(products.find((p) => p.id !== product.id)?.id ?? null);
    }
    try {
      await fetch(`/api/products/${encodeURIComponent(product.id)}`, {
        method: 'DELETE',
      });
      if (user) {
        await deleteTrackedProduct(user.uid, product.id);
        setCloudSyncedCount((prev) => (prev && prev > 0 ? prev - 1 : 0));
      }
      pushToast(`${t.toasts.deleted}: ${product.title}`, 'info');
    } catch {
      pushToast(t.toasts.deleteFail, 'danger');
    }
  };

  const handleCreateAlert = async (productId: string, targetPrice: number) => {
    const product = products.find((p) => p.id === productId);
    if (!product) throw new Error(t.alerts.errNoProduct);
    const rule: AlertRule = {
      id: `alr-${product.marketplace}-${Date.now().toString(36)}`,
      ownerId: user?.uid,
      productId: product.id,
      productTitle: product.title,
      marketplace: product.marketplace,
      targetPrice,
      triggeredPrice: product.currentPrice <= targetPrice ? product.currentPrice : 0,
      status: product.currentPrice <= targetPrice ? 'triggered' : 'active',
      updatedAt: new Date().toISOString(),
    };
    if (user) {
      await saveTrackedProduct(user.uid, product);
      await saveAlertRule(user.uid, rule);
    }
    setAlerts((prev) => [rule, ...prev]);
    pushToast(t.toasts.alertCreated, 'success');
  };

  const handleToggleAlert = async (rule: AlertRule) => {
    const nextStatus = rule.status === 'paused' ? 'active' : 'paused';
    setAlerts((prev) =>
      prev.map((a) =>
        a.id === rule.id
          ? { ...a, status: nextStatus, updatedAt: new Date().toISOString() }
          : a,
      ),
    );
    if (user) {
      await updateAlertRuleStatus(user.uid, rule.id, nextStatus);
    }
  };

  const handleDeleteAlert = async (alertId: string) => {
    setAlerts((prev) => prev.filter((a) => a.id !== alertId));
    if (user) {
      await deleteAlertRule(user.uid, alertId);
    }
  };

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (marketFilter !== 'all' && p.marketplace !== marketFilter) return false;
      if (verdictFilter !== 'all' && p.analysis.verdict !== verdictFilter) return false;
      if (
        q &&
        !p.title.toLowerCase().includes(q) &&
        !p.sku.toLowerCase().includes(q) &&
        !p.category.toLowerCase().includes(q) &&
        !localizeCategory(p.category, 'en').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, searchQuery, marketFilter, verdictFilter]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedId) ?? filteredProducts[0] ?? products[0] ?? null,
    [products, selectedId, filteredProducts],
  );

  useEffect(() => {
    if (selectedProduct) {
      const meta = CURRENCY_META[currency];
      const converted = convertFromRub(selectedProduct.targetPrice, currency);
      setEditingTarget(meta.decimals === 0 ? String(Math.round(converted)) : converted.toFixed(2));
    }
  }, [selectedProduct?.id, selectedProduct?.targetPrice, currency]);

  const buyCount = products.filter((p) => p.analysis.verdict === 'buy').length;
  const fakeCount = products.filter((p) => p.analysis.isFakeDiscount).length;
  const hitTargetCount = products.filter((p) => p.currentPrice <= p.targetPrice).length;

  const streamLabel =
    streamState === 'live'
      ? t.stream.live
      : streamState === 'reconnecting'
        ? t.stream.reconnecting
        : t.stream.connecting;

  const displayedPatchText =
    lang === 'en' ? PATCHS_TEXT_EN : patchText || t.updates.loading;

  const selectedLoc = selectedProduct
    ? getLocalizedAnalysis(selectedProduct.analysis, params, currency, lang)
    : null;

  return (
    <div className="min-h-screen flex bg-gradient-to-br from-slate-50 via-slate-50 to-blue-50/40 dark:from-[#0B0F17] dark:via-[#0B0F17] dark:to-[#0F172A] text-slate-900 dark:text-slate-100">
      {/* Mobile sidebar backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/45 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-60 shrink-0 flex flex-col bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xl border-r border-slate-200 dark:border-slate-800 transition-transform duration-200 lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            {t.brand}
          </span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label={t.header.closeMenu}
            className="lg:hidden p-1.5 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ORDER.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{t.nav[item.id]}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium">
              <span
                className={`w-2 h-2 rounded-full ${
                  streamState === 'live'
                    ? 'bg-emerald-500'
                    : streamState === 'reconnecting'
                      ? 'bg-amber-500'
                      : 'bg-slate-400'
                }`}
              />
              {streamLabel}
            </span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {collector ? `${collector.sweepsCompleted}` : '—'}
            </span>
          </div>
          <div className="text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>{t.stream.workers}</span>
            <span className="font-mono tabular-nums">
              {collector ? `${collector.activeWorkers}` : '—'}
            </span>
          </div>
          {user && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>{t.stream.inCloud}</span>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                {cloudSyncedCount ?? 0}
                {t.stream.itemsUnit ? ` ${t.stream.itemsUnit}` : ''}
              </span>
            </div>
          )}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => void openPatchesModal()}
              className="w-full text-left text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
            >
              <div className="font-medium">{t.updates.title}</div>
              <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5">
                {t.updates.subtitle}
              </div>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Full-width Liquid Glass Top Taskbar */}
        <header className="sticky top-0 z-30 w-full h-14 px-4 sm:px-6 liquid-glass-bar overflow-hidden flex items-center justify-between gap-3">
          {/* Optical lens and specular sheen overlays */}
          <div className="liquid-glass-lens" aria-hidden="true" />
          <div className="liquid-glass-sheen" aria-hidden="true" />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/95 dark:via-white/35 to-transparent"
          />

          <div className="relative z-10 flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label={t.header.openMenu}
                className="lg:hidden p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0 flex items-center gap-2 text-sm">
                <span className="hidden sm:inline text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {t.brand}
                </span>
                <span className="hidden sm:inline text-slate-300 dark:text-slate-600">/</span>
                <h1 className="font-semibold text-slate-900 dark:text-slate-50 truncate">
                  {t.titles[activeTab]}
                </h1>
              </div>
            </div>

            <div className="relative z-10 flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* RU / EN Language Switcher */}
              <div
                role="group"
                aria-label={t.header.langAria}
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.06] dark:border-white/10 shrink-0"
              >
                {(['ru', 'en'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLang(code)}
                    className={`px-2 py-1 text-[11px] font-semibold font-mono uppercase rounded-md transition-all cursor-pointer whitespace-nowrap ${
                      lang === code
                        ? 'bg-white/95 dark:bg-white/20 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>

              {/* Currency Selector (includes UZS) */}
              <select
                aria-label={t.header.currencyAria}
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="px-2 py-1.5 text-xs font-mono font-medium rounded-lg bg-white/70 dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/15 text-slate-800 dark:text-slate-100 hover:bg-white/90 dark:hover:bg-white/[0.14] focus:outline-none focus:ring-2 focus:ring-blue-500/60 cursor-pointer shrink-0 transition-colors"
              >
                {CURRENCY_LIST.map((code) => (
                  <option
                    key={code}
                    value={code}
                    className="bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100"
                  >
                    {getCurrencyLabel(code, lang)}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? t.header.themeToLight : t.header.themeToDark}
                title={theme === 'dark' ? t.header.themeToLight : t.header.themeToDark}
                className="p-2 rounded-lg bg-white/65 dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/15 text-slate-700 dark:text-slate-200 hover:bg-white/95 dark:hover:bg-white/[0.14] transition-colors cursor-pointer shrink-0"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              {authReady && (
                user ? (
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    title={user.email || user.displayName || 'Profile'}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-white/65 dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/15 text-slate-800 dark:text-slate-100 hover:bg-white/95 dark:hover:bg-white/[0.14] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span className="hidden md:inline max-w-[110px] truncate">
                      {user.displayName || user.email}
                    </span>
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSignIn()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-white/65 dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/15 text-slate-800 dark:text-slate-100 hover:bg-white/95 dark:hover:bg-white/[0.14] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t.header.signIn}</span>
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600/95 hover:bg-blue-600 text-white shadow-[0_2px_10px_rgba(37,99,235,0.35)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">{t.header.addProduct}</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 pt-4 max-w-[1440px] w-full mx-auto space-y-6">
          {user && cloudSyncedCount === 0 && products.length > 0 && (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t.cloudNudge.text}
              </p>
              <button
                type="button"
                disabled={seedingCloud}
                onClick={() => void handleSeedCloud()}
                className="px-3.5 py-1.5 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                {seedingCloud ? t.cloudNudge.saving : t.cloudNudge.action}
              </button>
            </div>
          )}

          {loadError && (
            <div className="bg-white dark:bg-[#111827] border border-red-300 dark:border-red-900 rounded-lg p-5 flex items-center justify-between gap-4">
              <p className="text-sm text-red-600 dark:text-red-400">{loadError}</p>
              <button
                type="button"
                onClick={() => void fetchInitialData()}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {t.table.retry}
              </button>
            </div>
          )}

          {loading ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((k) => (
                  <div
                    key={k}
                    className="h-24 rounded-lg bg-slate-200/70 dark:bg-slate-800/60 animate-pulse"
                  />
                ))}
              </div>
              <div className="h-80 rounded-lg bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
            </div>
          ) : activeTab === 'monitor' ? (
            <>
              {/* KPI Row */}
              <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {t.kpi.tracked}
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {products.length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {t.kpi.trackedSub}
                  </div>
                </div>
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {t.kpi.buyNow}
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {buyCount}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {t.kpi.buyNowSub}
                  </div>
                </div>
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {t.kpi.fake}
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-red-600 dark:text-red-400">
                    {fakeCount}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {t.kpi.fakeSub}
                  </div>
                </div>
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {t.kpi.hitTarget}
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                    {hitTargetCount}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {t.kpi.hitTargetSub}
                  </div>
                </div>
              </section>

              {/* Selected Product Chart.js Inspector + Live SSE Stream */}
              <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
                <div className="xl:col-span-8 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col">
                  {selectedProduct && selectedLoc ? (
                    <>
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                        <div className="min-w-0">
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                            <span>{localizeMarketplace(selectedProduct.marketplace, lang)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{selectedProduct.sku}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {selectedProduct.scrapeMode === 'playwright_js'
                                ? 'Playwright JS'
                                : 'Go HTTP'}
                            </span>
                            <a
                              href={selectedProduct.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline ml-1"
                            >
                              {t.inspector.cardLink}
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                          <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                            {selectedProduct.title}
                          </h2>
                        </div>

                        <div className="flex items-end md:items-end flex-col shrink-0">
                          <div className="flex items-baseline gap-2.5">
                            <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {formatPrice(selectedProduct.currentPrice, currency, lang)}
                            </span>
                            {selectedProduct.claimedOldPrice > selectedProduct.currentPrice && (
                              <span className="text-sm font-mono tabular-nums text-slate-400 line-through">
                                {formatPrice(selectedProduct.claimedOldPrice, currency, lang)}
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-xs font-semibold mt-0.5 ${
                              selectedProduct.analysis.verdict === 'buy'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : selectedProduct.analysis.verdict === 'avoid'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {selectedLoc.verdictLabel} · {selectedLoc.discountLabel}
                          </span>
                        </div>
                      </div>

                      <div className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                          {[30, 60, 90].map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => handleChangeParams({ ...params, days: d })}
                              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                                params.days === d
                                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              {d} {t.inspector.days}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-2">
                          <label
                            htmlFor="target-edit"
                            className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap"
                          >
                            {t.inspector.target}, {getCurrencySymbol(currency, lang)}:
                          </label>
                          <input
                            id="target-edit"
                            type="number"
                            step={CURRENCY_META[currency].decimals === 0 ? 1 : '0.01'}
                            value={editingTarget}
                            onChange={(e) => setEditingTarget(e.target.value)}
                            className="w-28 px-2 py-1 text-xs font-mono tabular-nums rounded bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSaveTargetPrice(selectedProduct)}
                            className="px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                          >
                            {t.inspector.save}
                          </button>
                          <button
                            type="button"
                            disabled={sweeping}
                            onClick={() => void handleManualSweep(selectedProduct.id)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            <RefreshCw className={`w-3 h-3 ${sweeping ? 'animate-spin' : ''}`} />
                            {t.inspector.check}
                          </button>
                        </div>
                      </div>

                      <div className="flex-1 min-h-[260px]">
                        <PriceChart
                          product={selectedProduct}
                          days={params.days}
                          theme={theme}
                          currency={currency}
                          lang={lang}
                          height={270}
                        />
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 leading-relaxed flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <p>{selectedLoc.explanation}</p>
                        <div className="flex items-center gap-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                          <span>
                            {t.inspector.min}: {formatPrice(selectedProduct.analysis.minPrice, currency, lang)}
                          </span>
                          <span>
                            {t.inspector.max}: {formatPrice(selectedProduct.analysis.maxPrice, currency, lang)}
                          </span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="h-72 flex items-center justify-center text-sm text-slate-500">
                      {t.inspector.empty}
                    </div>
                  )}
                </div>

                {/* Live SSE Stream Feed */}
                <div className="xl:col-span-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col">
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {t.feed.title}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {t.feed.subtitle}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={sweeping}
                      onClick={() => void handleManualSweep()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${sweeping ? 'animate-spin' : ''}`} />
                      {t.feed.sweep}
                    </button>
                  </div>

                  <div className="flex-1 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-y-auto max-h-[380px] -mx-1 px-1">
                    {events.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-500">
                        {t.feed.empty}
                      </div>
                    ) : (
                      events.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => setSelectedId(ev.productId)}
                          className="w-full text-left py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded px-2 -mx-2 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-500 dark:text-slate-400 truncate">
                              {localizeMarketplace(ev.marketplace, lang, true)} ·{' '}
                              {ev.scrapeMode === 'playwright_js' ? 'PW' : 'HTTP'}
                            </span>
                            <span className="font-mono tabular-nums text-slate-400 shrink-0">
                              {formatTime(ev.timestamp, lang)}
                            </span>
                          </div>
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate mt-1">
                            {ev.title}
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-1 font-mono tabular-nums text-xs">
                            <span className="text-slate-700 dark:text-slate-300">
                              {formatPrice(ev.newPrice, currency, lang)}
                            </span>
                            <span
                              className={
                                ev.delta < 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : ev.delta > 0
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-slate-400'
                              }
                            >
                              {formatSignedPrice(ev.delta, currency, lang)}
                            </span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </section>

              {/* Product Table */}
              <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={t.table.searchPlaceholder}
                      className="w-full pl-9 pr-3 py-1.5 text-sm rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                      {(['all', 'ozon', 'wb', 'yandex'] as const).map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setMarketFilter(id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                            marketFilter === id
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {id === 'all' ? t.table.all : localizeMarketplace(id, lang, true)}
                        </button>
                      ))}
                    </div>

                    <select
                      aria-label={t.table.allVerdicts}
                      value={verdictFilter}
                      onChange={(e) => setVerdictFilter(e.target.value as 'all' | Verdict)}
                      className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="all">{t.table.allVerdicts}</option>
                      <option value="buy">{t.table.verdictBuy}</option>
                      <option value="wait">{t.table.verdictWait}</option>
                      <option value="avoid">{t.table.verdictAvoid}</option>
                    </select>
                  </div>
                </div>

                {filteredProducts.length === 0 ? (
                  <div className="p-12 text-center space-y-3">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      {t.table.emptyFiltered}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setMarketFilter('all');
                        setVerdictFilter('all');
                      }}
                      className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {t.table.resetFilters}
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-slate-50 dark:bg-[#0E1420] border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3 font-medium">{t.table.colProduct}</th>
                          <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.table.colPrice}</th>
                          <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.table.colVsMedian}</th>
                          <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.table.colTarget}</th>
                          <th className="px-4 py-3 font-medium whitespace-nowrap">{t.table.colVerdict}</th>
                          <th className="px-4 py-3 font-medium text-right whitespace-nowrap">{t.table.colActions}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {filteredProducts.map((p) => {
                          const isSelected = selectedProduct?.id === p.id;
                          const a = p.analysis;
                          const loc = getLocalizedAnalysis(a, params, currency, lang);
                          const verdictColor =
                            a.verdict === 'buy'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : a.verdict === 'avoid'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400';

                          return (
                            <tr
                              key={p.id}
                              onClick={() => setSelectedId(p.id)}
                              className={`transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-blue-50/60 dark:bg-blue-950/25'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                              } ${p.paused ? 'opacity-65' : ''}`}
                            >
                              <td className="px-4 py-3 max-w-[340px]">
                                <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {p.title}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                  {localizeMarketplace(p.marketplace, lang)} ·{' '}
                                  {localizeCategory(p.category, lang)} ·{' '}
                                  <span className="font-mono">{p.sku}</span>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                  {formatPrice(p.currentPrice, currency, lang)}
                                </div>
                                {a.claimedDiscountPct > 0 && (
                                  <div className="text-xs font-mono tabular-nums text-slate-400">
                                    {t.table.storefront} −{a.claimedDiscountPct}%
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                                <span
                                  className={
                                    a.trueDiscountPct >= params.minRealDropPct
                                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                      : a.trueDiscountPct < 0
                                        ? 'text-red-600 dark:text-red-400'
                                        : 'text-slate-600 dark:text-slate-300'
                                  }
                                >
                                  {a.trueDiscountPct >= 0 ? '−' : '+'}
                                  {Math.abs(a.trueDiscountPct)}%
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {formatPrice(p.targetPrice, currency, lang)}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className={`text-xs font-semibold ${verdictColor}`}>
                                  {loc.verdictLabel}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                  {p.paused ? t.table.paused : loc.discountLabel}
                                </div>
                              </td>
                              <td
                                className="px-4 py-3 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleTogglePause(p)}
                                    title={p.paused ? t.table.resume : t.table.pause}
                                    className="p-2 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    {p.paused ? (
                                      <Play className="w-3.5 h-3.5" />
                                    ) : (
                                      <Pause className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteProduct(p)}
                                    title={t.table.delete}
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
            </>
          ) : activeTab === 'lookup' ? (
            <LookupView
              params={params}
              theme={theme}
              currency={currency}
              lang={lang}
              history={lookupHistory}
              existingProductKeys={existingProductKeys}
              onSaveHistory={handleSaveLookupHistory}
              onClearHistory={handleClearLookupHistory}
              onAddToMonitor={handleAddProduct}
            />
          ) : activeTab === 'compare' ? (
            <CompareView
              products={products}
              lookupHistory={lookupHistory}
              params={params}
              theme={theme}
              currency={currency}
              lang={lang}
            />
          ) : activeTab === 'analytics' ? (
            <AnalyticsView
              products={products}
              params={params}
              theme={theme}
              currency={currency}
              lang={lang}
              onChangeParams={handleChangeParams}
              onSelectProduct={(id) => {
                setSelectedId(id);
                setActiveTab('monitor');
              }}
            />
          ) : activeTab === 'alerts' ? (
            <AlertsView
              products={products}
              alerts={alerts}
              currency={currency}
              lang={lang}
              isSignedIn={Boolean(user)}
              onSignIn={() => void handleSignIn()}
              onCreateAlert={handleCreateAlert}
              onToggleAlert={handleToggleAlert}
              onDeleteAlert={handleDeleteAlert}
            />
          ) : (
            <BlueprintsView files={blueprints} lang={lang} />
          )}
        </main>
      </div>

      <AddProductModal
        open={addModalOpen}
        currency={currency}
        lang={lang}
        onClose={() => setAddModalOpen(false)}
        onSubmit={handleAddProduct}
      />

      {patchModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="patches-title"
          onClick={() => setPatchModalOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2
                  id="patches-title"
                  className="text-sm font-semibold font-mono text-slate-900 dark:text-slate-100"
                >
                  PATCHS.TXT
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t.updates.modalSub}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPatchModalOpen(false)}
                aria-label={t.header.closeMenu}
                className="p-2 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 bg-slate-50 dark:bg-[#0B0F17] max-h-[60vh] overflow-y-auto">
              <pre className="text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                {displayedPatchText}
              </pre>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([patchText || displayedPatchText], {
                    type: 'text/plain;charset=utf-8',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'PATCHS.TXT';
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  URL.revokeObjectURL(url);
                }}
                className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {t.updates.download}
              </button>
              <button
                type="button"
                onClick={() => setPatchModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
              >
                {t.updates.close}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toasts */}
      {toasts.length > 0 && (
        <div
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)]"
          aria-live="polite"
        >
          {toasts.map((item) => (
            <div
              key={item.id}
              className={`px-4 py-3 rounded-md border text-xs font-medium bg-white dark:bg-[#111827] ${
                item.tone === 'success'
                  ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : item.tone === 'danger'
                    ? 'border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
              }`}
            >
              {item.title}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
