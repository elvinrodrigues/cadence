'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
} from 'react';
import { Block, Category, DebtResponse, Settings, Task } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { getTodayDateString } from '@/lib/timezone';

interface AppDataContextValue {
  categories: Category[];
  settings: Settings;
  settingsLoaded: boolean;
  debt: DebtResponse;
  overdueTasks: Task[];
  runningBlock: Block | null;
  refreshRunning: () => Promise<void>;
  refreshDebt: () => Promise<void>;
  refreshAppData: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  refreshCategories: () => Promise<void>;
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
  const [settingsLoaded, setSettingsLoaded] = useState<boolean>(false);
  const [debt, setDebt] = useState<DebtResponse>({ count: 0, blocks: [] });
  const [overdueTasks, setOverdueTasks] = useState<Task[]>([]);
  const [runningBlock, setRunningBlock] = useState<Block | null>(null);
  // Stable SSR initial values
  const [today, setToday] = useState<string | null>(null);
  const [now, setNow] = useState<number>(0);
  const [isDesktop, setIsDesktop] = useState<boolean | null>(null);

  const refreshDebt = useCallback(async () => {
    try {
      const [debtData, overdueData] = await Promise.all([
        api.getDebt().catch((err) => {
          if (err instanceof ApiError && err.status === 401) return { count: 0, blocks: [] };
          throw err;
        }),
        api.getTasks({ status: 'overdue' }).catch((err) => {
          if (err instanceof ApiError && err.status === 401) return [];
          throw err;
        }),
      ]);
      const blocks = debtData?.blocks || [];
      const tasks = overdueData || [];
      setDebt({
        count: blocks.length + tasks.length,
        blocks,
      });
      setOverdueTasks(tasks);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.warn('Debt check failed:', err);
    }
  }, []);

  const refreshSettings = useCallback(async () => {
    try {
      const setts = await api.getSettings();
      setSettings(setts || {});
      setSettingsLoaded(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.warn('Failed to refresh settings:', err);
    }
  }, []);

  const refreshCategories = useCallback(async () => {
    try {
      const cats = await api.getCategories();
      setCategories(cats || []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.warn('Failed to refresh categories:', err);
    }
  }, []);

  const refreshRunning = useCallback(async () => {
    try {
      const running = await api.getRunningBlock().catch((err) => {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      });
      setRunningBlock(running || null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.warn('Failed to load running block:', err);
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
      setSettingsLoaded(true);
      await Promise.all([refreshDebt(), refreshRunning()]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.error('Failed to refresh app data:', err);
    }
  }, [refreshDebt, refreshRunning]);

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

  useEffect(() => {
    if (!authenticated) return;
    refreshRunning();

    const interval = setInterval(refreshRunning, 60000);
    const onFocus = () => {
      refreshRunning();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [authenticated, refreshRunning]);

  return (
    <AppDataContext.Provider
      value={{
        categories,
        settings,
        settingsLoaded,
        debt,
        overdueTasks,
        runningBlock,
        refreshRunning,
        refreshDebt,
        refreshAppData,
        refreshSettings,
        refreshCategories,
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
