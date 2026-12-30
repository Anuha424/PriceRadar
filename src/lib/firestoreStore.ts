import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  AlertRule,
  AlertStatus,
  AnalyzedProduct,
  AnalyzerParams,
  ThemeMode,
} from '../../shared/types.ts';
import { DEFAULT_ANALYZER_PARAMS } from '../../shared/types.ts';
import { db, handleFirestoreError, OperationType } from './firebase.ts';

const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80);
  return ID_PATTERN.test(cleaned) ? cleaned : `item-${Date.now()}`;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export interface UserPreferencesDoc {
  uid: string;
  displayName: string;
  email: string;
  theme: ThemeMode;
  analyzerSpikePct: number;
  analyzerInflationPct: number;
  analyzerMinDropPct: number;
}

export async function ensureUserProfile(
  user: User,
  fallbackTheme: ThemeMode,
): Promise<UserPreferencesDoc> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: user.uid,
        displayName: String(data.displayName || user.displayName || 'Пользователь'),
        email: String(data.email || user.email || ''),
        theme: data.theme === 'dark' ? 'dark' : 'light',
        analyzerSpikePct: Number(data.analyzerSpikePct ?? DEFAULT_ANALYZER_PARAMS.spikeThresholdPct),
        analyzerInflationPct: Number(data.analyzerInflationPct ?? DEFAULT_ANALYZER_PARAMS.inflationThresholdPct),
        analyzerMinDropPct: Number(data.analyzerMinDropPct ?? DEFAULT_ANALYZER_PARAMS.minRealDropPct),
      };
    }

    const displayName = (user.displayName || user.email?.split('@')[0] || 'Пользователь').slice(0, 100);
    const email = (user.email || '').slice(0, 160);
    const payload = {
      uid: user.uid,
      displayName,
      email,
      theme: fallbackTheme,
      analyzerSpikePct: DEFAULT_ANALYZER_PARAMS.spikeThresholdPct,
      analyzerInflationPct: DEFAULT_ANALYZER_PARAMS.inflationThresholdPct,
      analyzerMinDropPct: DEFAULT_ANALYZER_PARAMS.minRealDropPct,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid: user.uid,
      displayName,
      email,
      theme: fallbackTheme,
      analyzerSpikePct: DEFAULT_ANALYZER_PARAMS.spikeThresholdPct,
      analyzerInflationPct: DEFAULT_ANALYZER_PARAMS.inflationThresholdPct,
      analyzerMinDropPct: DEFAULT_ANALYZER_PARAMS.minRealDropPct,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveUserTheme(uid: string, theme: ThemeMode): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      theme,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveUserAnalyzerParams(
  uid: string,
  params: AnalyzerParams,
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      analyzerSpikePct: clamp(params.spikeThresholdPct, 5, 40),
      analyzerInflationPct: clamp(params.inflationThresholdPct, 5, 50),
      analyzerMinDropPct: clamp(params.minRealDropPct, 2, 30),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadUserTrackedMeta(uid: string): Promise<
  Array<{
    id: string;
    targetPrice: number;
    paused: boolean;
    marketplace: string;
    title: string;
    sku: string;
    category: string;
    url: string;
    scrapeMode: string;
    currentPrice: number;
    claimedOldPrice: number;
  }>
> {
  const path = `users/${uid}/tracked`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        targetPrice: Number(x.targetPrice || 0),
        paused: Boolean(x.paused),
        marketplace: String(x.marketplace || 'ozon'),
        title: String(x.title || ''),
        sku: String(x.sku || ''),
        category: String(x.category || 'Электроника'),
        url: String(x.url || 'https://www.ozon.ru/'),
        scrapeMode: String(x.scrapeMode || 'fast_http'),
        currentPrice: Number(x.currentPrice || 0),
        claimedOldPrice: Number(x.claimedOldPrice || 0),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveTrackedProduct(
  uid: string,
  product: AnalyzedProduct,
): Promise<void> {
  const id = sanitizeId(product.id);
  const path = `users/${uid}/tracked/${id}`;
  const currentPrice = clamp(Math.round(product.currentPrice), 1, 5_000_000);
  const claimedOldPrice = clamp(
    Math.max(Math.round(product.claimedOldPrice), currentPrice),
    currentPrice,
    5_000_000,
  );
  const targetPrice = clamp(Math.round(product.targetPrice), 1, 5_000_000);
  const safeUrl = product.url.startsWith('https://')
    ? product.url.slice(0, 500)
    : `https://www.ozon.ru/product/${sanitizeId(product.sku)}/`;

  try {
    const ref = doc(db, 'users', uid, 'tracked', id);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        targetPrice,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    await setDoc(ref, {
      id,
      ownerId: uid,
      marketplace: product.marketplace,
      sku: (product.sku || id).slice(0, 40),
      title: product.title.slice(0, 160),
      category: (product.category || 'Электроника').slice(0, 60),
      url: safeUrl,
      scrapeMode: product.scrapeMode,
      currentPrice,
      claimedOldPrice,
      targetPrice,
      verdict: product.analysis.verdict,
      isFakeDiscount: Boolean(product.analysis.isFakeDiscount),
      paused: Boolean(product.paused),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function seedInitialUserWorkspace(
  uid: string,
  products: AnalyzedProduct[],
): Promise<void> {
  const sample = products.slice(0, 5);
  const batch = writeBatch(db);
  for (const product of sample) {
    const id = sanitizeId(product.id);
    const currentPrice = clamp(Math.round(product.currentPrice), 1, 5_000_000);
    const claimedOldPrice = clamp(
      Math.max(Math.round(product.claimedOldPrice), currentPrice),
      currentPrice,
      5_000_000,
    );
    const targetPrice = clamp(Math.round(product.targetPrice), 1, 5_000_000);
    const safeUrl = product.url.startsWith('https://')
      ? product.url.slice(0, 500)
      : `https://www.ozon.ru/product/${sanitizeId(product.sku)}/`;

    batch.set(doc(db, 'users', uid, 'tracked', id), {
      id,
      ownerId: uid,
      marketplace: product.marketplace,
      sku: (product.sku || id).slice(0, 40),
      title: product.title.slice(0, 160),
      category: (product.category || 'Электроника').slice(0, 60),
      url: safeUrl,
      scrapeMode: product.scrapeMode,
      currentPrice,
      claimedOldPrice,
      targetPrice,
      verdict: product.analysis.verdict,
      isFakeDiscount: Boolean(product.analysis.isFakeDiscount),
      paused: Boolean(product.paused),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/tracked`);
  }
}

export async function updateTrackedTarget(
  uid: string,
  productId: string,
  targetPrice: number,
): Promise<void> {
  const id = sanitizeId(productId);
  const path = `users/${uid}/tracked/${id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'tracked', id), {
      targetPrice: clamp(Math.round(targetPrice), 1, 5_000_000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTrackedPaused(
  uid: string,
  productId: string,
  paused: boolean,
): Promise<void> {
  const id = sanitizeId(productId);
  const path = `users/${uid}/tracked/${id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'tracked', id), {
      paused,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTrackedProduct(
  uid: string,
  productId: string,
): Promise<void> {
  const id = sanitizeId(productId);
  const path = `users/${uid}/tracked/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'tracked', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadUserAlerts(uid: string): Promise<AlertRule[]> {
  const path = `users/${uid}/alerts`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        ownerId: String(x.ownerId || uid),
        productId: String(x.productId || ''),
        productTitle: String(x.productTitle || ''),
        marketplace: x.marketplace === 'wb' || x.marketplace === 'yandex' ? x.marketplace : 'ozon',
        targetPrice: Number(x.targetPrice || 0),
        triggeredPrice: Number(x.triggeredPrice || 0),
        status:
          x.status === 'triggered' || x.status === 'paused' ? x.status : 'active',
        updatedAt: x.updatedAt?.toDate ? x.updatedAt.toDate().toISOString() : undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveAlertRule(uid: string, rule: AlertRule): Promise<void> {
  const id = sanitizeId(rule.id);
  const productId = sanitizeId(rule.productId);
  const path = `users/${uid}/alerts/${id}`;
  try {
    const ref = doc(db, 'users', uid, 'alerts', id);
    await setDoc(ref, {
      id,
      ownerId: uid,
      productId,
      productTitle: rule.productTitle.slice(0, 160),
      marketplace: rule.marketplace,
      targetPrice: clamp(Math.round(rule.targetPrice), 1, 5_000_000),
      triggeredPrice: clamp(Math.round(rule.triggeredPrice || 0), 0, 5_000_000),
      status: rule.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAlertRuleStatus(
  uid: string,
  alertId: string,
  status: AlertStatus,
  triggeredPrice?: number,
): Promise<void> {
  const id = sanitizeId(alertId);
  const path = `users/${uid}/alerts/${id}`;
  try {
    if (typeof triggeredPrice === 'number') {
      await updateDoc(doc(db, 'users', uid, 'alerts', id), {
        status,
        triggeredPrice: clamp(Math.round(triggeredPrice), 0, 5_000_000),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'users', uid, 'alerts', id), {
        status,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAlertRule(uid: string, alertId: string): Promise<void> {
  const id = sanitizeId(alertId);
  const path = `users/${uid}/alerts/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'alerts', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
