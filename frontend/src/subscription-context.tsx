import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { HomeTPM, SubscriptionStatus, SubscriptionTier } from '@/src/api';
import {
  configureRevenueCat,
  getCurrentPackages,
  purchasePackage as rcPurchase,
  restorePurchases as rcRestore,
  getActiveEntitlements,
  nativePurchasesSupported,
  ENTITLEMENT_PREMIUM,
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

  // FASE 6 — Client-side entitlement state.
  //
  // The backend `/subscription/status` is updated by the RevenueCat webhook,
  // which can lag several seconds behind an actual purchase. RevenueCat's
  // native SDK, however, exposes the ACTIVE entitlement on the very
  // CustomerInfo returned by `purchasePackage()`/`getCustomerInfo()` — this
  // is what StoreKit + RC just validated, and it is authoritative for the
  // device the user is holding.
  //
  // We therefore keep a SECOND "client premium" flag derived from the SDK
  // and OR it with the backend tier when computing `isPremium`. That way
  // the paywall closes IMMEDIATELY after the Apple sheet confirms, without
  // waiting for the webhook, and stays that way even if a subsequent
  // backend refresh returns `free` while the webhook is still in flight.
  const [clientEntitlementActive, setClientEntitlementActive] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const s = await HomeTPM.subscriptionStatus();
      setStatus(s);
    } catch { /* backend down → treat as free */ }
    finally { setLoading(false); }
  }, []);

  // Read the current entitlement snapshot from the RC SDK. Fast (in-memory
  // cached by RC after the first call). Safe to call on cold start and
  // after every purchase/restore.
  //
  // Self-healing (Nov 2026): if the SDK says the user has an active premium
  // entitlement AND the backend refresh returns tier=free, trigger a single
  // server-verified rc-sync so `require_premium` on the backend starts
  // returning 200 within 1-2s. This closes the "webhook lag" race that
  // previously left the AI Assistant behind a silent 402 wall.
  const refreshClientEntitlement = useCallback(async () => {
    if (!purchasesSupportedRef.current) return;
    try {
      const active = await getActiveEntitlements();
      const hasPremium = active.includes(ENTITLEMENT_PREMIUM);
      setClientEntitlementActive(hasPremium);
      if (hasPremium) {
        // Wait for the backend refresh to settle before checking whether we
        // need to reconcile. `status` may still be null at cold start, so
        // give it one refresh() pass then decide.
        await refresh();
        // Read the FRESH status via a second call — closures capture the
        // stale `status` from the previous render.
        try {
          const fresh = await HomeTPM.subscriptionStatus();
          const backendPremium = (fresh?.tier || 'free') !== 'free';
          if (!backendPremium) {
            const { syncEntitlementIfNeeded } = await import('@/src/billing/revenuecat');
            const synced = await syncEntitlementIfNeeded();
            if (synced) await refresh();
          }
        } catch { /* backend transient — retry on next mount */ }
      }
    } catch {
      // never override to false on error — a transient SDK hiccup must
      // NOT downgrade a user who already had Premium.
    }
  }, [refresh]);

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
      if (result.entitlements.includes(ENTITLEMENT_PREMIUM)) {
        setClientEntitlementActive(true);
      }
      // Fire-and-forget backend reconciliation. Prefer rc-sync (immediate,
      // server-verified) so `require_premium()` starts returning 200 within
      // 1-2 seconds without waiting for the webhook. Falls back silently
      // to a plain `refresh()` if rc-sync isn't configured/reachable.
      if (result.app_user_id) {
        HomeTPM.subscriptionRcSync(result.app_user_id)
          .catch(() => { /* webhook will still reconcile eventually */ })
          .finally(refresh);
      } else {
        refresh();
      }
    }
    return result;
  }, [refresh]);

  const restore = useCallback(async (): Promise<PurchaseResult> => {
    const result = await rcRestore();
    if (result.status === 'restored') {
      if (result.entitlements.includes(ENTITLEMENT_PREMIUM)) {
        setClientEntitlementActive(true);
      }
      if (result.app_user_id) {
        HomeTPM.subscriptionRcSync(result.app_user_id)
          .catch(() => {})
          .finally(refresh);
      } else {
        refresh();
      }
    }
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
  //
  // COLD START — after RC init succeeds we ALSO call `getActiveEntitlements()`
  // so a user who already bought Premium on a previous session sees the
  // paywall closed and the AI features unlocked immediately, without
  // having to reach the backend at all.
  //
  // SIWA (Nov 2026): subscribe to the auth store and re-fetch subscription
  // status whenever the account/home changes so a fresh sign-in immediately
  // reflects the correct tier for THAT account (no leftover state from a
  // previous account, no forced FREE while the request that fired before
  // auth hydration returned 401).
  useEffect(() => {
    let cancelled = false;
    let lastAccountId: string | null = null;
    let lastHomeId: string | null = null;

    (async () => {
      const { subscribeAuth } = await import('@/src/auth/store');
      const unsub = subscribeAuth((snap) => {
        if (cancelled) return;
        // Once auth hydration finished (loading=false), we can stop the
        // spinner regardless of sign-in state. Signed-out users see the
        // sign-in gate — the subscription context is not queried.
        if (!snap.loading) setLoading(false);
        // Detect logout / account switch → wipe the cached status so we
        // never render a previous account's tier for a new one.
        if (!snap.accountId && (lastAccountId || lastHomeId)) {
          lastAccountId = null; lastHomeId = null;
          setStatus(null); setClientEntitlementActive(false);
          return;
        }
        // Only refresh when we have BOTH an account + a home, and when the
        // (account, home) pair changed. Skipping empty states avoids the
        // guaranteed 401 storm from calling scoped endpoints without a
        // bearer.
        if (snap.accountId && snap.homeId &&
            (snap.accountId !== lastAccountId || snap.homeId !== lastHomeId)) {
          lastAccountId = snap.accountId;
          lastHomeId = snap.homeId;
          refresh();
        }
      });
      return () => { unsub(); };
    })();

    if (!purchasesSupportedRef.current) return () => { cancelled = true; };
    const timer = setTimeout(() => {
      (async () => {
        try {
          const ok = await configureRevenueCat();
          if (ok) await refreshClientEntitlement();
        } catch (err) {
          // Never propagate — RC failing must not brick the app.
          console.warn('[subscription] RC init failed:', err);
        }
      })();
    }, 800);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [refresh, refreshClientEntitlement]);

  const backendTier: SubscriptionTier = (status?.tier || 'free') as SubscriptionTier;
  const hierarchy = status?.tier_hierarchy || DEFAULT_HIERARCHY;

  // If the client-side RC entitlement is active, treat the user as at
  // least 'premium'. This is the linchpin of the FASE 6 fix: even when
  // the backend refresh returns free (because the webhook hasn't landed
  // yet), the paywall unlocks and the AI features light up.
  const tier: SubscriptionTier = useMemo(() => {
    if (clientEntitlementActive) {
      const backendRank = hierarchy[backendTier] ?? 0;
      const premiumRank = hierarchy['premium'] ?? 1;
      // If the backend already reports a HIGHER tier (family, business,
      // lifetime), keep it. Otherwise upgrade to at least 'premium'.
      return backendRank >= premiumRank ? backendTier : 'premium';
    }
    return backendTier;
  }, [clientEntitlementActive, backendTier, hierarchy]);

  const hasAtLeast = useCallback((min: SubscriptionTier) => {
    const cur = hierarchy[tier] ?? 0;
    const need = hierarchy[min] ?? 0;
    return cur >= need;
  }, [tier, hierarchy]);

  const hasFeature = useCallback((feature: string) => {
    // Client entitlement override — if RC says the user is Premium, unlock
    // any feature whose minimum tier is <= premium. This handles the case
    // where the backend `features` map still says the feature is off
    // because the webhook hasn't updated the record yet.
    if (clientEntitlementActive) {
      const min = (status?.feature_matrix?.[feature] as SubscriptionTier | undefined) ?? 'premium';
      if ((hierarchy[min] ?? 0) <= (hierarchy['premium'] ?? 1)) return true;
    }
    // Prefer the backend-provided feature flag when available (already
    // reconciled with tier + expiry). Fall back to the feature matrix.
    if (status?.features && feature in status.features) return !!status.features[feature];
    const min = status?.feature_matrix?.[feature] as SubscriptionTier | undefined;
    if (!min) return false;
    return hasAtLeast(min);
  }, [clientEntitlementActive, status, hierarchy, hasAtLeast]);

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
