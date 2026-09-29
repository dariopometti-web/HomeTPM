// -----------------------------------------------------------------------
// HomeTPM billing — RevenueCat wrapper (Block 9.1, October 2026)
//
// A thin, platform-aware layer around `react-native-purchases`.
//
// Why a wrapper and not the SDK directly?
//   • Web + Expo Go cannot run the native module. We short-circuit those
//     platforms so the app still loads and lets the developer exercise the
//     mock (dev-toggle) subscription flow in preview.
//   • Bundle-time env selection: DEV builds use the Test Store key (which
//     works without live App Store / Play Console products); production
//     builds use the platform-specific public SDK keys.
//   • Single source of truth for entitlement + package identifiers so the
//     rest of the app never needs to know RevenueCat concepts.
// -----------------------------------------------------------------------

import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import Constants from 'expo-constants';

// The entitlement identifier configured on the RevenueCat dashboard.
// Post-rebrand it is exactly "HomeTPM Pro" (capitalised, single space) —
// the RC dashboard permits an entitlement rename when the products are
// re-attached, which we did during the HomeTPM cutover. The backend
// still maps it to the tier "premium" (see ENTITLEMENT_TO_TIER).
export const ENTITLEMENT_PREMIUM = 'HomeTPM Pro';

// Product/package identifiers, kept as constants so store setup can be
// verified with a single grep.
export const PRODUCT_MONTHLY = 'homeflow_premium_monthly';
export const PRODUCT_YEARLY = 'hometpm_premium_yearly';

// The offering the paywall reads packages from. RevenueCat lets us change
// prices/products remotely by editing this offering on the dashboard.
export const OFFERING_DEFAULT = 'default';

// A stable device UUID, stored in the OS keychain. Used as `App User ID`
// so a single device keeps its subscription across app relaunches. When
// we ship user accounts in the future, `Purchases.logIn(userId)` migrates
// this anonymous ID onto the real account.
const DEVICE_ID_KEY = 'homeflow.rc.app_user_id';

// Cache the SDK module lazily — we don't want to `require` it on web, where
// the native module doesn't exist.
type PurchasesModule = typeof import('react-native-purchases').default;
type PurchasesTypes = typeof import('react-native-purchases');
let _sdk: PurchasesModule | null = null;
let _sdkTypes: PurchasesTypes | null = null;
let _configured = false;
let _appUserId: string | null = null;

/** Fetch or lazily create the persistent App User ID for this device. */
export async function getDeviceAppUserId(): Promise<string> {
  if (_appUserId) return _appUserId;
  try {
    // SecureStore only exists on iOS/Android. On web we fall back to a
    // volatile in-memory id.
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      let id = await SecureStore.getItemAsync(DEVICE_ID_KEY);
      if (!id) {
        id = Crypto.randomUUID();
        await SecureStore.setItemAsync(DEVICE_ID_KEY, id);
      }
      _appUserId = id;
      return id;
    }
  } catch { /* fall through */ }
  _appUserId = Crypto.randomUUID();
  return _appUserId;
}

/** True on platforms that DO run the native RevenueCat SDK. */
export function nativePurchasesSupported(): boolean {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return false;
  // Expo Go cannot execute native modules that weren't bundled at build time.
  // Detect it via `Constants.appOwnership` (returns 'expo' in Expo Go).
  const ownership = (Constants as any)?.appOwnership;
  if (ownership === 'expo') return false;
  return true;
}

function resolveApiKey(): string | null {
  // Priority (Oct 2026 · TestFlight $3.99 pricing incident):
  //
  //   1. If we are on iOS/Android AND a well-formed platform PRODUCTION
  //      key is available (`appl_…` / `goog_…`), ALWAYS prefer it — even
  //      in __DEV__ builds. Rationale: the RevenueCat Test Store returns
  //      placeholder pricing hardcoded to `US$3.99 / US$24.99`. If a
  //      TestFlight or Xcode build accidentally leaks `__DEV__=true` (a
  //      known EAS profile misconfiguration), the old ordering would
  //      pick the test key and show USD in TestFlight — which is EXACTLY
  //      the mismatch physical users reported vs Apple's EUR purchase
  //      sheet. Preferring the platform key first makes this impossible.
  //
  //   2. Otherwise, in __DEV__ we accept the Test Store key so preview /
  //      Expo Go / simulators still exercise the paywall UI end-to-end.
  //
  //   3. Nothing available → null. RC init is skipped and the app opens
  //      in free-tier mode (rather than being killed by the SDK's
  //      "test-key-in-release" safety abort).
  const testKey = process.env.EXPO_PUBLIC_RC_TEST_KEY;
  const iosKey = process.env.EXPO_PUBLIC_RC_IOS_KEY;
  const androidKey = process.env.EXPO_PUBLIC_RC_ANDROID_KEY;

  if (Platform.OS === 'ios' && iosKey && iosKey.startsWith('appl_')) return iosKey;
  if (Platform.OS === 'android' && androidKey && androidKey.startsWith('goog_')) return androidKey;

  if (__DEV__ && testKey && testKey.startsWith('test_')) return testKey;

  return null;
}

/** Initialise the SDK exactly once. Safe to call from anywhere. */
export async function configureRevenueCat(): Promise<boolean> {
  if (_configured) return true;
  if (!nativePurchasesSupported()) return false;

  const apiKey = resolveApiKey();
  if (!apiKey) {
    // No key at all — skip. Surface via a console warning so the dev sees
    // that RC will short-circuit to the mock path.
     
    console.warn('[revenuecat] no API key configured, falling back to mock');
    return false;
  }

  // Dynamic import must be inside try/catch: on release iOS builds with the
  // New Architecture enabled, a broken native binding would otherwise throw
  // synchronously and take down the app on startup (this was the observed
  // TestFlight crash in build 103).
  try {
    const mod = await import('react-native-purchases');
    _sdk = mod.default;
    _sdkTypes = mod;
  } catch (e) {
    console.warn('[revenuecat] failed to load native module:', e);
    return false;
  }

  let appUserID: string;
  try {
    appUserID = await getDeviceAppUserId();
  } catch (e) {
    console.warn('[revenuecat] failed to resolve app user id:', e);
    _sdk = null;
    return false;
  }

  try {
    const modAny = _sdkTypes as any;
    _sdk!.setLogLevel(__DEV__ ? modAny.LOG_LEVEL.DEBUG : modAny.LOG_LEVEL.ERROR);
    _sdk!.configure({ apiKey, appUserID });
    _configured = true;
    return true;
  } catch (e) {
     
    console.warn('[revenuecat] configure failed:', e);
    _sdk = null;
    return false;
  }
}

/** Return the SDK, once configured. Null on unsupported platforms. */
export async function getPurchases(): Promise<PurchasesModule | null> {
  if (!_configured) await configureRevenueCat();
  return _sdk;
}

/** Read the RC exported types on platforms that support the SDK. */
export async function getPurchasesTypes(): Promise<PurchasesTypes | null> {
  if (!_configured) await configureRevenueCat();
  return _sdkTypes;
}

// The generic package shape we hand to the UI. Purposely narrower than
// PurchasesPackage so the paywall doesn't have to know RC types.
export type PricedPackage = {
  identifier: string;                 // '$rc_monthly', '$rc_annual', ...
  product_id: string;                 // 'homeflow_premium_monthly', ...
  price_string: string;               // '€3.99', 'US$29.99', ...
  price: number;                      // 3.99
  currency: string;                   // 'EUR', 'USD'
  period: 'MONTHLY' | 'ANNUAL' | 'WEEKLY' | 'LIFETIME' | 'UNKNOWN';
  raw?: unknown;                      // Original RC package for purchase()
};

function normalisePackage(pkg: any): PricedPackage | null {
  if (!pkg) return null;
  const p = pkg.product || {};
  const pt = String(pkg.packageType || '').toUpperCase();
  const period: PricedPackage['period'] =
    pt.includes('ANN') ? 'ANNUAL' :
    pt.includes('MON') ? 'MONTHLY' :
    pt.includes('WEEK') ? 'WEEKLY' :
    pt.includes('LIFE') ? 'LIFETIME' : 'UNKNOWN';
  return {
    identifier: String(pkg.identifier || ''),
    product_id: String(p.identifier || ''),
    price_string: String(p.priceString || ''),
    price: Number(p.price || 0),
    currency: String(p.currencyCode || 'EUR'),
    period,
    raw: pkg,
  };
}

/** Fetch the current offering packages. Empty array when unavailable. */
export async function getCurrentPackages(): Promise<PricedPackage[]> {
  const sdk = await getPurchases();
  if (!sdk) return [];
  try {
    const offerings = await sdk.getOfferings();
    const current = offerings.current || (offerings.all && offerings.all[OFFERING_DEFAULT]);
    if (!current) return [];
    const pkgs = current.availablePackages || [];
    return pkgs.map(normalisePackage).filter(Boolean) as PricedPackage[];
  } catch (e) {
     
    console.warn('[revenuecat] getOfferings failed:', e);
    return [];
  }
}

export type PurchaseResult =
  | { status: 'purchased'; entitlements: string[]; app_user_id: string }
  | { status: 'restored'; entitlements: string[]; app_user_id: string }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

function extractActiveEntitlements(customerInfo: any): string[] {
  const active = (customerInfo?.entitlements?.active) || {};
  return Object.keys(active);
}

/** Debug diagnostic — snapshot of everything the SDK exposes about the
 *  current customer + configuration. Never called in production code
 *  paths, only from the "Debug info" button on the paywall. */
export async function debugSnapshot(): Promise<Record<string, unknown>> {
  const key = resolveApiKey();
  const keyMasked = key
    ? `${key.slice(0, 6)}…${key.slice(-4)} (len=${key.length})`
    : 'NULL';
  const appUserId = await getDeviceAppUserId().catch(() => 'error');
  const supported = nativePurchasesSupported();
  const bundleId =
    (Constants as any)?.expoConfig?.ios?.bundleIdentifier ||
    (Constants as any)?.manifest?.ios?.bundleIdentifier ||
    'unknown';
  const snap: Record<string, unknown> = {
    api_key: keyMasked,
    key_kind: key
      ? key.startsWith('appl_')
        ? 'ios_production'
        : key.startsWith('goog_')
        ? 'android_production'
        : key.startsWith('test_')
        ? '⚠️ TEST_STORE'
        : 'unknown_prefix'
      : 'missing',
    __DEV__,
    supported,
    bundle_id: bundleId,
    app_user_id: appUserId,
    configured: _configured,
    entitlement_expected: ENTITLEMENT_PREMIUM,
    product_monthly: PRODUCT_MONTHLY,
    product_yearly: PRODUCT_YEARLY,
    offering_default: OFFERING_DEFAULT,
  };
  if (!supported) return snap;
  const sdk = await getPurchases();
  if (!sdk) { snap.sdk = 'not_loaded'; return snap; }
  try {
    const rcAppUserID = await (sdk as any).getAppUserID?.();
    snap.rc_app_user_id = rcAppUserID;
  } catch (e: any) { snap.rc_app_user_id_error = String(e?.message || e); }
  try {
    const info = await sdk.getCustomerInfo();
    snap.customer_info = {
      original_app_user_id: (info as any)?.originalAppUserId,
      management_url: (info as any)?.managementURL,
      first_seen: (info as any)?.firstSeen,
      request_date: (info as any)?.requestDate,
      original_purchase_date: (info as any)?.originalPurchaseDate,
      all_purchased_product_ids: (info as any)?.allPurchasedProductIdentifiers,
      active_subscriptions: (info as any)?.activeSubscriptions,
      entitlements_active: Object.keys((info as any)?.entitlements?.active || {}),
      entitlements_all: Object.keys((info as any)?.entitlements?.all || {}),
      non_subscription_transactions:
        ((info as any)?.nonSubscriptionTransactions || []).length,
      latest_expiration_date: (info as any)?.latestExpirationDate,
    };
  } catch (e: any) {
    snap.customer_info_error = String(e?.message || e);
  }
  try {
    const offerings = await sdk.getOfferings();
    const cur = (offerings as any)?.current;
    snap.offerings = {
      current_identifier: cur?.identifier || null,
      package_count: (cur?.availablePackages || []).length,
      packages: (cur?.availablePackages || []).map((p: any) => ({
        pkg_id: p.identifier,
        product_id: p.product?.identifier,
        price: p.product?.priceString,
      })),
    };
  } catch (e: any) {
    snap.offerings_error = String(e?.message || e);
  }
  // Also expose last raw purchase result if we captured one.
  snap.last_purchase_debug = _lastPurchaseDebug;
  return snap;
}

// Kept in module scope so the debug dump can show the LAST purchase call's
// raw output even after the modal was closed. Wiped on next attempt.
let _lastPurchaseDebug: Record<string, unknown> | null = null;

/** Fetch the native Apple/Google "Manage subscription" URL from the SDK.
 *  On iOS this is `https://apps.apple.com/account/subscriptions` (deep-links
 *  into the Settings app on device). On unsupported platforms → null. */
export async function getManagementURL(): Promise<string | null> {
  if (!nativePurchasesSupported()) return null;
  const sdk = await getPurchases();
  if (!sdk) return null;
  try {
    const info = await sdk.getCustomerInfo();
    return (info as any)?.managementURL || null;
  } catch { return null; }
}

/** Trigger a real store purchase for the given package. */
export async function purchasePackage(pkg: PricedPackage): Promise<PurchaseResult> {
  const sdk = await getPurchases();
  if (!sdk) return { status: 'error', message: 'purchases_unsupported_on_this_platform' };
  if (!pkg.raw) return { status: 'error', message: 'invalid_package' };
  try {
    const result = await sdk.purchasePackage(pkg.raw as any);
    const ci: any = result.customerInfo;
    _lastPurchaseDebug = {
      at: new Date().toISOString(),
      requested_product_id: pkg.product_id,
      requested_package_id: pkg.identifier,
      returned_product_identifier: (result as any)?.productIdentifier,
      original_app_user_id: ci?.originalAppUserId,
      active_subscriptions: ci?.activeSubscriptions,
      entitlements_active_keys: Object.keys(ci?.entitlements?.active || {}),
      entitlements_active_full: ci?.entitlements?.active,
      all_purchased_product_ids: ci?.allPurchasedProductIdentifiers,
      latest_expiration_date: ci?.latestExpirationDate,
      request_date: ci?.requestDate,
    };
    console.warn('[revenuecat] purchase result:', JSON.stringify(_lastPurchaseDebug));
    return {
      status: 'purchased',
      entitlements: extractActiveEntitlements(result.customerInfo),
      app_user_id: ci?.originalAppUserId || (await getDeviceAppUserId()),
    };
  } catch (e: any) {
    _lastPurchaseDebug = {
      at: new Date().toISOString(),
      requested_product_id: pkg.product_id,
      requested_package_id: pkg.identifier,
      error_message: String(e?.message || e),
      error_code: e?.code,
      error_underlying: e?.underlyingErrorMessage,
      user_cancelled: !!e?.userCancelled,
    };
    console.warn('[revenuecat] purchase FAILED:', JSON.stringify(_lastPurchaseDebug));
    if (e?.userCancelled) return { status: 'cancelled' };
    return { status: 'error', message: String(e?.message || e || 'purchase_failed') };
  }
}

/** Ask the store to restore prior purchases (required by App Store rules). */
export async function restorePurchases(): Promise<PurchaseResult> {
  const sdk = await getPurchases();
  if (!sdk) return { status: 'error', message: 'purchases_unsupported_on_this_platform' };
  try {
    const info = await sdk.restorePurchases();
    return {
      status: 'restored',
      entitlements: extractActiveEntitlements(info),
      app_user_id: (info as any)?.originalAppUserId || (await getDeviceAppUserId()),
    };
  } catch (e: any) {
    return { status: 'error', message: String(e?.message || e || 'restore_failed') };
  }
}

/** Read the current entitlement snapshot without making a purchase. */
export async function getActiveEntitlements(): Promise<string[]> {
  const sdk = await getPurchases();
  if (!sdk) return [];
  try {
    // Bounded RC call (Sep 2026 · Apple 2.1(a) fix) — RevenueCat.getCustomerInfo
    // can hang on cold start if the RC servers are slow or the device network
    // is throttled (observed in Apple review farm). We race it against a
    // 6s timeout so a stalled SDK cannot block startup or app-gate logic.
    // On timeout we return [] (no entitlement) — safe fallback: the user
    // sees the free tier and can retry. NEVER hangs indefinitely.
    const info = await Promise.race([
      sdk.getCustomerInfo(),
      new Promise<null>((r) => setTimeout(() => r(null), 6000)),
    ]);
    if (!info) return [];
    return extractActiveEntitlements(info as any);
  } catch { return []; }
}

/**
 * Self-healing helper (Nov 2026): the RC SDK exposes an entitlement snapshot
 * that is authoritative for the device holder, but the backend subscription
 * doc is only updated when the RC webhook lands. If we detect that the SDK
 * says the user has Premium AND the app has an app_user_id, we force a
 * server-verified rc-sync (which re-checks against RC's REST API).
 *
 * Called by AI endpoints on HTTP 402 to auto-resolve the "device says premium
 * but backend still says free" race after a fresh purchase or logIn.
 *
 * Returns true if the sync succeeded and the caller should retry the request.
 */
export async function syncEntitlementIfNeeded(): Promise<boolean> {
  try {
    const sdk = await getPurchases();
    if (!sdk) return false;
    const info: any = await sdk.getCustomerInfo();
    const activeKeys = Object.keys(info?.entitlements?.active || {});
    if (!activeKeys.includes(ENTITLEMENT_PREMIUM)) return false;
    const appUserId = info?.originalAppUserId || (await getDeviceAppUserId());
    if (!appUserId) return false;
    // Lazy import to avoid a circular dep with src/api.ts.
    const { HomeTPM } = await import('@/src/api');
    await HomeTPM.subscriptionRcSync(appUserId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Link the current RevenueCat session to the HomeTPM account UUID.
 *
 * Called immediately after a successful Sign in with Apple. Purchases.logIn()
 * associates any existing anonymous entitlement to the persistent account so
 * a plan bought on this device before signing in remains attached to the
 * user across reinstalls and devices.
 *
 * STRICT MODE (per user directive Nov 2026): if logIn returns an unexpected
 * state we throw so the caller can surface a diagnostic. We do NOT silently
 * fall back to alternative sync logic — RC is the source of truth.
 */
export async function linkRevenueCatAccount(): Promise<{ appUserId: string; created: boolean } | null> {
  const sdk = await getPurchases();
  if (!sdk) return null;
  // Read the HomeTPM account UUID from the auth store lazily so we don't
  // create a circular import at module load time.
  const { getAuthSnapshot } = await import('@/src/auth/store');
  const snap = getAuthSnapshot();
  if (!snap.accountId) throw new Error('No accountId — call after signInWithApple');
  const result = await sdk.logIn(snap.accountId);
  // `result.customerInfo` reflects the merged entitlements; `result.created`
  // is true when RC minted a brand-new app-user-id.
  const info = result?.customerInfo;
  if (!info) throw new Error('RC logIn returned no customerInfo');
  return { appUserId: snap.accountId, created: !!result.created };
}

/** Detach the RC session at logout so the next login starts clean. */
export async function unlinkRevenueCatAccount(): Promise<void> {
  const sdk = await getPurchases();
  if (!sdk) return;
  try { await sdk.logOut(); } catch { /* not logged in */ }
}

// ---------------------------------------------------------------------------
// Active subscription snapshot (Nov 2026 — subscription-manage source of truth)
// ---------------------------------------------------------------------------
// Returns a normalised view derived DIRECTLY from RevenueCat's CustomerInfo
// so the "Gestisci abbonamento" screen always reflects the live entitlement
// (post-plan-change, post-restore, post-relaunch) instead of the possibly
// stale backend cache. NEVER used to change entitlement or gate features —
// only to render the current-plan card correctly.
export type ActiveSubSnapshot = {
  entitlementId: string;                 // e.g. "HomeTPM Pro"
  productIdentifier: string | null;      // e.g. "hometpm_premium_yearly"
  expirationDate: Date | null;
  willRenew: boolean;
  // The product the subscription will renew INTO. Differs from
  // productIdentifier only when the user scheduled a plan change / downgrade
  // that Apple/Google will apply at the next renewal.
  autoRenewingProductId: string | null;
  periodType: string | null;             // "normal" | "trial" | "intro"
  store: string | null;                  // "APP_STORE" | "PLAY_STORE" | ...
  isSandbox: boolean;
  managementURL: string | null;
};

/**
 * Read the active subscription snapshot from RevenueCat's CustomerInfo.
 * Returns null when the SDK isn't available (web/Expo Go) OR when there is
 * no active entitlement — callers should fall back to the backend status in
 * that case.
 *
 * The lookup priority mirrors what RC's own dashboard uses:
 *  1) `entitlements.active[<entitlement>]` → gives us productIdentifier + expirationDate + willRenew
 *  2) `subscriptionsByProductIdentifier[productIdentifier]` (iOS) / `.subscriptions[...]` → gives us the *pending* auto-renew product for a scheduled plan change
 *
 * We match the entitlement by name (`ENTITLEMENT_PREMIUM = "HomeTPM Pro"`)
 * so this is safe against the customer having several entitlements enabled.
 */
export async function getActiveSubscriptionSnapshot(): Promise<ActiveSubSnapshot | null> {
  const sdk = await getPurchases();
  if (!sdk) return null;
  try {
    const info: any = await sdk.getCustomerInfo();
    const active = info?.entitlements?.active || {};
    // Prefer the HomeTPM Pro entitlement, but if the customer has ANY
    // active entitlement we still return it (multi-tier future-proofing).
    let entKey: string | null = null;
    if (active[ENTITLEMENT_PREMIUM]) entKey = ENTITLEMENT_PREMIUM;
    else {
      const keys = Object.keys(active);
      if (keys.length > 0) entKey = keys[0];
    }
    if (!entKey) return null;
    const ent: any = active[entKey];

    const productIdentifier: string | null = ent?.productIdentifier || null;
    const expirationDate: Date | null = ent?.expirationDate
      ? new Date(ent.expirationDate)
      : null;
    // RC exposes willRenew on the entitlement itself (bool) — treat missing
    // as `true` (default StoreKit behaviour is auto-renew) so we don't
    // display a false "expires on" for genuinely auto-renewing subs.
    const willRenew: boolean = typeof ent?.willRenew === 'boolean' ? ent.willRenew : true;

    // Pending plan change — Apple returns the next product on the
    // per-productId subscription record. RC v7+ exposes it either as a
    // top-level map (`subscriptionsByProductIdentifier`) or a legacy
    // dictionary (`subscriptions`). We look under both keys to survive
    // SDK-version drift.
    let autoRenewingProductId: string | null = null;
    if (productIdentifier) {
      const subMap =
        info?.subscriptionsByProductIdentifier ||
        info?.subscriptions ||
        {};
      const subRec: any = subMap?.[productIdentifier];
      if (subRec) {
        // Different SDK versions expose the "future" product under
        // different keys; probe all known ones.
        const candidate =
          subRec.autoRenewingProduct ||
          subRec.autoResumeDate?.productIdentifier ||
          subRec.productPlanIdentifier ||
          null;
        // A pending change is only a pending change when the future
        // product is DIFFERENT from the current one.
        if (candidate && candidate !== productIdentifier) {
          autoRenewingProductId = candidate;
        }
      }
    }

    return {
      entitlementId: entKey,
      productIdentifier,
      expirationDate,
      willRenew,
      autoRenewingProductId,
      periodType: ent?.periodType || null,
      store: ent?.store || null,
      isSandbox: !!ent?.isSandbox,
      managementURL: info?.managementURL || null,
    };
  } catch (e) {
    console.warn('[revenuecat] getActiveSubscriptionSnapshot failed:', e);
    return null;
  }
}
