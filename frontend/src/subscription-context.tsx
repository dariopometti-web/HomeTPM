import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { HomeFlow, SubscriptionStatus } from '@/src/api';

// Central store for the Premium subscription status. Reloads on demand
// (e.g. after the dev-toggle flips or after a real IAP purchase completes).
type Ctx = {
  status: SubscriptionStatus | null;
  isPremium: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
  devToggle?: (on: boolean) => Promise<void>;
};

const SubscriptionContext = createContext<Ctx>({
  status: null, isPremium: false, loading: true, refresh: async () => {},
});

export function SubscriptionProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const s = await HomeFlow.subscriptionStatus();
      setStatus(s);
    } catch { /* ignore — falls back to free by default */ }
    finally { setLoading(false); }
  }, []);

  const devToggle = useCallback(async (on: boolean) => {
    // Guarded by __DEV__ on the caller too, but harmless if the backend is dev.
    const s = await HomeFlow.subscriptionDevToggle(on);
    setStatus(s);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <SubscriptionContext.Provider value={{
      status,
      isPremium: !!status?.is_premium,
      loading,
      refresh,
      devToggle,
    }}>
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscription(): Ctx {
  return useContext(SubscriptionContext);
}
