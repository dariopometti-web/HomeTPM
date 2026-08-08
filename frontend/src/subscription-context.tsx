import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { HomeTPM, SubscriptionStatus, SubscriptionTier } from '@/src/api';
import {
  configureRevenueCat,
  getCurrentPackages,
  purchasePackage as rcPurchase,
  restorePurchases as rcRestore,
  nativePurchasesSupported,
  PricedPackage,
  PurchaseResult,
} from '@/src/billing/revenuecat';

// -----------------------------------------------------------------------
// SubscriptionContext v2 — multi-tier, RevenueCat-backed.
//
// The context is a UNION of two data sources:
//   1. Backend `/subscription/status` — authoritative snapshot updated by
//      the RevenueCat webhook, or by the dev-toggle in DEV builds.
//   2. RevenueCat SDK — used ONLY to trigger purchases/restore and to
//      surface live store prices in the paywall.
//
// The `tier` field is the single value the app must gate on. Never inspect
// `is_premium` directly — call `hasFeature('ai_chat')` instead so that
// bumping a feature to a higher tier is a one-liner (touching only the
// backend FEATURE_MIN_TIER map).
// -----------------------------------------------------------------------

type Ctx = {
  status: SubscriptionStatus | null;
  loading: boolean;

  // Convenience selectors — thin wrappers around `status`.
  tier: SubscriptionTier;
  isPremium: boolean;
  hasFeature: (feature: string) => boolean;
  hasAtLeast: (minTier: SubscriptionTier) => boolean;

  // Purchase flow (production only — no-op fallback in preview).
  packages: PricedPackage[];
  packagesLoading: boolean;
  loadPackages: () => Promise<void>;
  purchase: (pkg: PricedPackage) => Promise<PurchaseResult>;
  restore: () => Promise<PurchaseResult>;
  purchasesSupported: boolean;

  // Backend refresh + DEV shortcut for preview/testing.
  refresh: () => Promise<void>;
  devToggle?: (on: boolean | { tier?: SubscriptionTier }) => Promise<void>;
};

const noAsync = async () => {};

const SubscriptionContext = createContext<Ctx>({
  status: null,
  loading: true,
  tier: 'free',
  isPremium: false,
  hasFeature: () => false,
  hasAtLeast: () => false,
  packages: [],
  packagesLoading: false,
  loadPackages: noAsync,
  purchase: async () => ({ status: 'error', message: 'no_provider' }),
  restore: async () => ({ status: 'error', message: 'no_provider' }),
  purchasesSupported: false,
  refresh: noAsync,
});

// Local mirror of the tier hierarchy so `hasAtLeast` works even before the
// backend response arrives. Backend can override via `status.tier_hierarchy`.
const DEFAULT_HIERARCHY: Record<string, number> = {
  free: 0, premium: 1, lifetime: 1, family: 2, business: 3,
};

export function SubscriptionProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [packages, setPackages] = useState<PricedPackage[]>([]);
  const [packagesLoading, setPackagesLoading] = useState(false);
  const purchasesSupportedRef = useRef<boolean>(nativePurchasesSupported());

  const refresh = useCallback(async () => {
    try {
      const s = await HomeTPM.subscriptionStatus();
      setStatus(s);
    } catch { /* backend down → treat as free */ }
    finally { setLoading(false); }
  }, []);

  const loadPackages = useCallback(async () => {
    // On unsupported platforms we still return an empty list so the paywall
    // renders its "coming soon" state — no SDK calls attempted.
    if (!purchasesSupportedRef.current) { setPackages([]); return; }
    setPackagesLoading(true);
    try {
      await configureRevenueCat();
      const list = await getCurrentPackages();
      setPackages(list);
    } catch {
      setPackages([]);
    } finally {
      setPackagesLoading(false);
    }
  }, []);

  const purchase = useCallback(async (pkg: PricedPackage): Promise<PurchaseResult> => {
    const result = await rcPurchase(pkg);
    if (result.status === 'purchased' || result.status === 'restored') {
      // Webhook eventually updates the backend, but we refresh eagerly so
      // the UI unlocks within seconds without waiting for RC → server.
      await refresh();
    }
    return result;
  }, [refresh]);

  const restore = useCallback(async (): Promise<PurchaseResult> => {
    const result = await rcRestore();
    if (result.status === 'restored') await refresh();
    return result;
  }, [refresh]);

  const devToggle = useCallback(async (opt: boolean | { tier?: SubscriptionTier }) => {
    const payload = typeof opt === 'boolean' ? { premium: opt } : opt;
    const s = await HomeTPM.subscriptionDevToggle(payload as any);
    setStatus(s);
  }, []);

  // Pre-fetch RC configuration + subscription status on mount.
  // IMPORTANT: RC init is deferred to a next tick so that (a) the app shell
  // renders BEFORE any native module is touched — if the native binding
  // fails to load, the JS thread has already handed the UI to the user, and
  // (b) any synchronous throw inside the SDK cannot take down the app on
  // startup, which was the iOS TestFlight crash observed in build 102.
  useEffect(() => {
    refresh();
    if (!purchasesSupportedRef.current) return;
    const timer = setTimeout(() => {
      (async () => {
        try {
          await configureRevenueCat();
        } catch (err) {
          // Never propagate — RC failing must not brick the app.
          console.warn('[subscription] RC init failed:', err);
        }
      })();
    }, 800);
    return () => clearTimeout(timer);
  }, [refresh]);

  const tier: SubscriptionTier = (status?.tier || 'free') as SubscriptionTier;
  const hierarchy = status?.tier_hierarchy || DEFAULT_HIERARCHY;

  const hasAtLeast = useCallback((min: SubscriptionTier) => {
    const cur = hierarchy[tier] ?? 0;
    const need = hierarchy[min] ?? 0;
    return cur >= need;
  }, [tier, hierarchy]);

  const hasFeature = useCallback((feature: string) => {
    // Prefer the backend-provided feature flag when available (already
    // reconciled with tier + expiry). Fall back to the feature matrix.
    if (status?.features && feature in status.features) return !!status.features[feature];
    const min = status?.feature_matrix?.[feature] as SubscriptionTier | undefined;
    if (!min) return false;
    return hasAtLeast(min);
  }, [status, hasAtLeast]);

  const value = useMemo<Ctx>(() => ({
    status,
    loading,
    tier,
    isPremium: hasAtLeast('premium'),
    hasFeature,
    hasAtLeast,
    packages,
    packagesLoading,
    loadPackages,
    purchase,
    restore,
    purchasesSupported: purchasesSupportedRef.current,
    refresh,
    devToggle: __DEV__ ? devToggle : undefined,
  }), [
    status, loading, tier, hasFeature, hasAtLeast,
    packages, packagesLoading, loadPackages, purchase, restore, refresh, devToggle,
  ]);

  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}

export function useSubscription(): Ctx {
  return useContext(SubscriptionContext);
}
