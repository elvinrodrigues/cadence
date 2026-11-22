'use client';

import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react';
import { Icon } from '@/components/Icon';

export type ToastType = 'info' | 'success' | 'error' | 'warning';

interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
  count: number;
  exiting: boolean;
}

interface ToastContextValue {
  showToast: (message: string, type?: ToastType, durationMs?: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

// At most this many toasts are visible; older ones are dropped first.
export const MAX_TOASTS = 3;
const EXIT_MS = 180;

const ICONS: Record<ToastType, 'circleCheck' | 'alert' | 'circle'> = {
  success: 'circleCheck',
  error: 'alert',
  warning: 'alert',
  info: 'circle',
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
    setToasts((prev) => prev.map((x) => (x.id === id ? { ...x, exiting: true } : x)));
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), EXIT_MS);
  }, []);

  const schedule = useCallback(
    (id: number, durationMs: number) => {
      const old = timers.current.get(id);
      if (old) clearTimeout(old);
      timers.current.set(id, setTimeout(() => dismiss(id), durationMs));
    },
    [dismiss]
  );

  const showToast = useCallback(
    (message: string, type: ToastType = 'info', durationMs?: number) => {
      if (
        message.includes('401') ||
        message.includes('Session expired') ||
        message.toLowerCase().includes('unauthorized')
      ) {
        return;
      }
      const duration = durationMs ?? (type === 'error' ? 5000 : 3000);

      setToasts((prev) => {
        // Same message already showing: bump its counter and restart its timer instead of stacking.
        const same = prev.find((t) => !t.exiting && t.message === message && t.type === type);
        if (same) {
          schedule(same.id, duration);
          return prev.map((t) => (t.id === same.id ? { ...t, count: t.count + 1 } : t));
        }
        const id = nextId.current++;
        schedule(id, duration);
        const next = [...prev, { id, message, type, count: 1, exiting: false }];
        // Drop the oldest visible toasts beyond the limit.
        const visible = next.filter((t) => !t.exiting);
        const overflow = visible.length - MAX_TOASTS;
        if (overflow > 0) {
          const dropIds = new Set(visible.slice(0, overflow).map((t) => t.id));
          dropIds.forEach((dropId) => {
            const t = timers.current.get(dropId);
            if (t) clearTimeout(t);
            timers.current.delete(dropId);
          });
          return next.filter((t) => !dropIds.has(t.id));
        }
        return next;
      });
    },
    [schedule]
  );

  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((t) => clearTimeout(t));
      map.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div id="toast-container" className="toast-container" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.type} ${t.exiting ? 'is-exiting' : ''}`}>
            <span className="toast-icon">
              <Icon name={ICONS[t.type]} size={16} />
            </span>
            <span className="toast-message">
              {t.message}
              {t.count > 1 ? <span className="toast-count"> ×{t.count}</span> : null}
            </span>
            <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
