'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api, ApiError, PublicUser, ViewAs } from '@/lib/api';

// Whose schedule is on screen. 'partner' is read-only: pages must hide every action.
interface ViewContextValue {
  me: PublicUser | null;
  partner: PublicUser | null;
  isDemo: boolean;
  demoExpiresAt: string | null;
  view: ViewAs;
  setView: (view: ViewAs) => void;
  isPartnerView: boolean;
  // Name to show for the partner ("Her", the display name, or the username).
  partnerLabel: string;
  refreshMe: () => Promise<void>;
}

const ViewContext = createContext<ViewContextValue | null>(null);

const STORAGE_KEY = 'cadence.view';

function readStoredView(): ViewAs {
  try {
    return sessionStorage.getItem(STORAGE_KEY) === 'partner' ? 'partner' : 'me';
  } catch {
    return 'me';
  }
}

export function displayName(u: PublicUser | null | undefined): string {
  if (!u) return '';
  return u.display_name?.trim() || u.username;
}

export function ViewProvider({
  authenticated,
  children,
}: {
  authenticated: boolean;
  children: React.ReactNode;
}) {
  const [me, setMe] = useState<PublicUser | null>(null);
  const [partner, setPartner] = useState<PublicUser | null>(null);
  const [isDemo, setIsDemo] = useState(false);
  const [demoExpiresAt, setDemoExpiresAt] = useState<string | null>(null);
  const [view, setViewState] = useState<ViewAs>('me');
  // Pages wait for this, so they load the right person's data the first time
  // (otherwise a restored partner view would briefly show your own data).
  const [loaded, setLoaded] = useState(false);

  const refreshMe = useCallback(async () => {
    if (!authenticated) return;
    try {
      const res = await api.getMe();
      setMe(res.user);
      setPartner(res.partner);
      setIsDemo(Boolean(res.demo));
      setDemoExpiresAt(res.demo_expires_at ?? null);
      if (!res.partner) {
        setViewState('me');
        try {
          sessionStorage.removeItem(STORAGE_KEY);
        } catch {
          // Ignore storage error
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.warn('Failed to refresh account:', err);
    }
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated) {
      setMe(null);
      setPartner(null);
      setIsDemo(false);
      setDemoExpiresAt(null);
      setViewState('me');
      setLoaded(false);
      return;
    }
    let active = true;
    api
      .getMe()
      .then((res) => {
        if (!active) return;
        setMe(res.user);
        setPartner(res.partner);
        setIsDemo(Boolean(res.demo));
        setDemoExpiresAt(res.demo_expires_at ?? null);
        // Restore the last view in this tab, but never a partner view without a partner.
        setViewState(res.partner ? readStoredView() : 'me');
        setLoaded(true);
      })
      .catch((err) => {
        if (!active) return;
        // Still show the app (your own view) if the account can't be loaded.
        setLoaded(true);
        if (err instanceof ApiError && err.status === 401) return;
        console.warn('Failed to load account:', err);
      });
    return () => {
      active = false;
    };
  }, [authenticated]);

  const setView = useCallback(
    (next: ViewAs) => {
      const v: ViewAs = next === 'partner' && partner ? 'partner' : 'me';
      setViewState(v);
      try {
        sessionStorage.setItem(STORAGE_KEY, v);
      } catch {
        // Storage can be unavailable (private mode); the view still works for this page.
      }
    },
    [partner]
  );

  const value = useMemo<ViewContextValue>(
    () => ({
      me,
      partner,
      isDemo,
      demoExpiresAt,
      view: partner ? view : 'me',
      setView,
      isPartnerView: Boolean(partner) && view === 'partner',
      partnerLabel: displayName(partner) || 'Partner',
      refreshMe,
    }),
    [me, partner, isDemo, demoExpiresAt, view, setView, refreshMe]
  );

  if (authenticated && !loaded) {
    return (
      <div className="app-shell-loading">
        <span>Loading...</span>
      </div>
    );
  }

  return <ViewContext.Provider value={value}>{children}</ViewContext.Provider>;
}

export function useView(): ViewContextValue {
  const ctx = useContext(ViewContext);
  if (!ctx) throw new Error('useView must be used within ViewProvider');
  return ctx;
}
