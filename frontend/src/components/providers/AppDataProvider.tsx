'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
} from 'react';
import { Category, DebtResponse, Settings } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { getTodayDateString } from '@/lib/timezone';

interface AppDataContextValue {
  categories: Category[];
  settings: Settings;
  debt: DebtResponse;
  refreshDebt: () => Promise<void>;
  refreshAppData: () => Promise<void>;
  today: string | null;
  now: number;
  isDesktop: boolean | null;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);

export function AppDataProvider({
  authenticated,
  children,
}: {
  authenticated: boolean;
  children: React.ReactNode;
}) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [debt, setDebt] = useState<DebtResponse>({ count: 0, blocks: [] });
  // Stable SSR initial values
  const [today, setToday] = useState<string | null>(null);
  const [now, setNow] = useState<number>(0);
  const [isDesktop, setIsDesktop] = useState<boolean | null>(null);

  const refreshDebt = useCallback(async () => {
    try {
      const data = await api.getDebt();
      setDebt({
        count: data.count || 0,
        blocks: data.blocks || [],
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.warn('Debt check failed:', err);
    }
  }, []);

  const refreshAppData = useCallback(async () => {
    try {
      const [cats, setts] = await Promise.all([
        api.getCategories().catch((err) => {
          if (err instanceof ApiError && err.status === 401) return [];
          throw err;
        }),
        api.getSettings().catch((err) => {
          if (err instanceof ApiError && err.status === 401) return {};
          throw err;
        }),
      ]);
      setCategories(cats || []);
      setSettings(setts || {});
      await refreshDebt();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.error('Failed to refresh app data:', err);
    }
  }, [refreshDebt]);

  useEffect(() => {
    // After mount: compute real IST date, now timestamp, and matchMedia
    const currentToday = getTodayDateString();
    setToday(currentToday);
    setNow(Date.now());

    const mq = window.matchMedia('(min-width: 900px)');
    setIsDesktop(mq.matches);

    const onMqChange = (e: MediaQueryListEvent) => {
      setIsDesktop(e.matches);
    };
    mq.addEventListener('change', onMqChange);

    // 30s tick to keep clock, now line, and date rollover current
    const timer = setInterval(() => {
      setNow(Date.now());
      const newToday = getTodayDateString();
      setToday((prev) => (prev !== newToday ? newToday : prev));
    }, 30000);

    return () => {
      clearInterval(timer);
      mq.removeEventListener('change', onMqChange);
    };
  }, []);

  useEffect(() => {
    if (authenticated) {
      refreshAppData();
    }
  }, [authenticated, refreshAppData]);

  return (
    <AppDataContext.Provider
      value={{
        categories,
        settings,
        debt,
        refreshDebt,
        refreshAppData,
        today,
        now,
        isDesktop,
      }}
    >
      {children}
    </AppDataContext.Provider>
  );
}

export function useAppData(): AppDataContextValue {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error('useAppData must be used within AppDataProvider');
  return ctx;
}
