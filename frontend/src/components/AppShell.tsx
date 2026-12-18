'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  api,
  broadcastAuthEvent,
  clearSavedApiData,
  setOnUnauthorized,
  subscribeAuthEvents,
} from '@/lib/api';
import { Block } from '@/lib/types';
import { getCurrentISTClock } from '@/lib/timezone';
import { elapsedMs, formatClock } from '@/lib/actual';
import { Icon } from '@/components/Icon';
import { ToastProvider, useToast } from '@/components/providers/ToastProvider';
import {
  AppDataProvider,
  useAppData,
} from '@/components/providers/AppDataProvider';
import { ViewProvider, useView } from '@/components/providers/ViewProvider';
import { ModalProvider, useModal } from '@/components/providers/ModalProvider';
import { useBlockActions } from '@/components/block-actions';
import { DebtDrawer } from '@/components/modals/DebtDrawer';
import { QuickTaskModal } from '@/components/modals/QuickTaskModal';
import { AFTER_LOGIN_KEY, safeAfterLogin } from '@/lib/capture';
import { OfflineStatus, useOnSynced } from '@/components/OfflineStatus';
import { isNetworkError, setOfflineUser } from '@/lib/offline';

type AuthState = 'checking' | 'authed' | 'guest';

function isAuthRoutePath(pathname: string): boolean {
  return pathname === '/login' || pathname === '/register';
}

interface AppShellProps {
  children: React.ReactNode;
}

function AppShellInner({
  children,
  authState,
  setAuthState,
  onAccountMismatch,
}: {
  children: React.ReactNode;
  authState: AuthState;
  setAuthState: React.Dispatch<React.SetStateAction<AuthState>>;
  onAccountMismatch: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();
  const { debt, overdueTasks, refreshDebt, refreshAppData, now, runningBlock } = useAppData();
  const { me, partner, isDemo, demoExpiresAt, view, setView, isPartnerView, partnerLabel } = useView();
  const [resettingDemo, setResettingDemo] = useState(false);
  const { handleBlockAction } = useBlockActions({ onRefreshScreen: refreshDebt });
  useOnSynced(refreshDebt);
  const [clock, setClock] = useState('');
  const [runningElapsed, setRunningElapsed] = useState('');

  useEffect(() => {
    setOfflineUser(authState === 'authed' && me ? me.id : null);
  }, [authState, me]);

  useEffect(() => {
    setClock(getCurrentISTClock());
  }, [now]);

  useEffect(() => {
    if (!runningBlock) {
      setRunningElapsed('');
      return;
    }

    setRunningElapsed(formatClock(elapsedMs(runningBlock, Date.now())));

    const tick = () => {
      if (document.visibilityState === 'visible') {
        setRunningElapsed(formatClock(elapsedMs(runningBlock, Date.now())));
      }
    };

    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [runningBlock]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isPartnerView) return;
      if (e.key === 'n' || e.key === 'N') {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (document.querySelector('.modal-backdrop')) return;
        if (
          e.target instanceof Element &&
          e.target.closest('input, textarea, select, [contenteditable]')
        ) {
          return;
        }
        e.preventDefault();
        openModal(
          <QuickTaskModal
            onClose={closeModal}
            onSuccess={refreshDebt}
          />
        );
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [openModal, closeModal, refreshDebt, isPartnerView]);

  const handleOpenDebt = () => {
    openModal(
      <DebtDrawer
        debtBlocks={debt.blocks}
        overdueTasks={overdueTasks}
        onClose={closeModal}
        onResolve={(block: Block, action: 'done' | 'partial' | 'skip') => {
          handleBlockAction(block, action);
        }}
      />
    );
  };

  const handleLogout = async () => {
    try {
      await api.logout();
      await clearSavedApiData();
      broadcastAuthEvent('logout');
      showToast('Logged out');
      setAuthState('guest');
      router.replace('/login');
    } catch {
      showToast('Failed to logout', 'error');
    }
  };

  const handleResetDemo = async () => {
    setResettingDemo(true);
    try {
      await api.resetDemo();
      await clearSavedApiData();
      if (me?.id) setOfflineUser(me.id);
      setView('me');
      await refreshAppData();
      showToast('Demo sandbox reset', 'success');
      window.location.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reset demo', 'error');
    } finally {
      setResettingDemo(false);
    }
  };

  if (isAuthRoutePath(pathname)) {
    return <main className="app-container">{children}</main>;
  }

  return (
    <>
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true"></span>
            <span className="brand-name">Cadence</span>
          </div>

          <nav className="app-nav" aria-label="Main">
            <Link
              href="/"
              className={`nav-item ${pathname === '/' ? 'active' : ''}`}
              data-page="today"
            >
              <span className="nav-icon">
                <Icon name="sun" />
              </span>
              <span className="nav-label">Today</span>
            </Link>
            <Link
              href="/tasks"
              className={`nav-item ${pathname === '/tasks' ? 'active' : ''}`}
              data-page="tasks"
            >
              <span className="nav-icon">
                <Icon name="checklist" />
              </span>
              <span className="nav-label">Tasks</span>
            </Link>
            <Link
              href="/week"
              className={`nav-item ${pathname === '/week' ? 'active' : ''}`}
              data-page="week"
            >
              <span className="nav-icon">
                <Icon name="calendar" />
              </span>
              <span className="nav-label">Week</span>
            </Link>
            <Link
              href="/upcoming"
              className={`nav-item ${
                pathname === '/upcoming' ? 'active' : ''
              }`}
              data-page="upcoming"
            >
              <span className="nav-icon">
                <Icon name="list" />
              </span>
              <span className="nav-label">Upcoming</span>
            </Link>
            <Link
              href="/review"
              className={`nav-item ${pathname === '/review' ? 'active' : ''}`}
              data-page="review"
            >
              <span className="nav-icon">
                <Icon name="chart" />
              </span>
              <span className="nav-label">Review</span>
            </Link>
          </nav>

          {partner ? (
            <div
              className="header-view-switch"
              role="group"
              aria-label="Switch schedule view"
            >
              <button
                type="button"
                className={`view-switch-btn ${view === 'me' ? 'active' : ''}`}
                aria-pressed={view === 'me'}
                onClick={() => setView('me')}
              >
                You
              </button>
              <button
                type="button"
                className={`view-switch-btn ${view === 'partner' ? 'active' : ''}`}
                aria-pressed={view === 'partner'}
                onClick={() => setView('partner')}
              >
                {partnerLabel}
              </button>
            </div>
          ) : null}

          <div className="header-actions">
            {runningBlock ? (
              <Link
                href="/now"
                id="header-running-pill"
                className="running-pill"
                title={`Running: ${
                  runningBlock.category_private
                    ? runningBlock.category_name || 'Private'
                    : runningBlock.title
                }`}
              >
                <span className="running-dot" aria-hidden="true" />
                <span className="running-clock">
                  {runningElapsed || '00:00'}
                </span>
                <span className="running-title">
                  {runningBlock.category_private
                    ? runningBlock.category_name || 'Private'
                    : runningBlock.title}
                </span>
              </Link>
            ) : null}
            <OfflineStatus
              userId={me?.id ?? null}
              onAccountMismatch={onAccountMismatch}
            />
            <button
              id="debt-badge"
              className="chip chip-danger"
              style={{ display: debt.count > 0 ? 'inline-flex' : 'none' }}
              title="Unresolved past blocks"
              onClick={handleOpenDebt}
            >
              <Icon name="alert" />
              <span>
                <span id="debt-count">{debt.count}</span> debt
              </span>
            </button>
            <span className="header-clock" id="header-clock">
              {clock || '--:--'}
            </span>
            <Link
              href="/settings"
              className={`btn-icon ${pathname === '/settings' ? 'active' : ''}`}
              style={{ display: authState === 'authed' ? 'inline-flex' : 'none' }}
              title="Settings"
              aria-label="Settings"
            >
              <Icon name="settings" />
            </Link>
            <button
              id="logout-btn"
              className="btn-icon"
              style={{ display: authState === 'authed' ? 'inline-flex' : 'none' }}
              title="Log out"
              aria-label="Log out"
              onClick={handleLogout}
            >
              <Icon name="logout" />
            </button>
          </div>
        </div>
      </header>

      <div className="shell-banners">
        {isDemo && authState === 'authed' ? (
          <div className="partner-banner" role="status" id="demo-banner">
            <div className="partner-banner-inner" style={{ gap: '8px', flexWrap: 'wrap' }}>
              <span>
                Demo sandbox · synthetic data
                {demoExpiresAt ? ` · expires ${new Date(demoExpiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
              </span>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  id="demo-reset-btn"
                  type="button"
                  className="partner-banner-btn"
                  disabled={resettingDemo}
                  onClick={handleResetDemo}
                >
                  {resettingDemo ? 'Resetting...' : 'Reset demo'}
                </button>
                <button
                  type="button"
                  className="partner-banner-btn"
                  onClick={handleLogout}
                >
                  Exit demo
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {isPartnerView && pathname !== '/settings' ? (
          <div className="partner-banner" role="status">
            <div className="partner-banner-inner">
              <span>
                Viewing {partnerLabel}&apos;s schedule · read-only
              </span>
              <button
                type="button"
                className="partner-banner-btn"
                onClick={() => setView('me')}
              >
                Back to mine
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {authState === 'authed' ? (
        <main className="app-container">{children}</main>
      ) : (
        <main className="app-container app-shell-loading" />
      )}
    </>
  );
}

export function AppShell({ children }: AppShellProps) {
  const [mounted, setMounted] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const [authState, setAuthState] = useState<AuthState>(() =>
    isAuthRoutePath(pathname) ? 'guest' : 'checking'
  );
  const redirectingRef = useRef(false);

  // Installable app + offline shell. Production builds only, so `next dev` never caches pages.
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // The app works without it; installation and offline support are simply unavailable.
    });
  }, []);

  const handleUnauthorized = useCallback(() => {
    void clearSavedApiData();
    setAuthState('guest');
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      // Preserve /capture or /settings?partner_invite=... across sign-in.
      const candidate = window.location.pathname + window.location.search;
      if (safeAfterLogin(candidate)) {
        try {
          sessionStorage.setItem(AFTER_LOGIN_KEY, candidate);
        } catch {
          // Storage unavailable: the shared text is lost, the app still works.
        }
      }
      router.replace('/login');
    }
  }, [router]);

  const handleAccountMismatch = useCallback(() => {
    void clearSavedApiData().then(() => {
      window.location.reload();
    });
  }, []);

  // Multi-tab auth isolation: if another tab signs out, expires, or switches accounts,
  // clear local caches immediately and resync this tab.
  useEffect(() => {
    return subscribeAuthEvents((action) => {
      void clearSavedApiData();
      if (action === 'logout' || action === 'expired') {
        setAuthState('guest');
        if (!isAuthRoutePath(pathname)) {
          router.replace('/login');
        }
      } else if (action === 'login') {
        window.location.reload();
      }
    });
  }, [pathname, router]);

  useEffect(() => {
    setMounted(true);

    setOnUnauthorized(handleUnauthorized);

    if (isAuthRoutePath(pathname)) {
      setAuthState('guest');
      redirectingRef.current = false;
      return;
    }

    setAuthState('checking');
    let active = true;

    api
      .checkAuth()
      .then(() => {
        if (active) {
          setAuthState('authed');
          redirectingRef.current = false;
        }
      })
      .catch((err) => {
        if (!active) return;
        // No network and nothing saved yet: stay in the app (it shows what this device has);
        // a real sign-out is detected on the next answer from the server.
        if (isNetworkError(err)) {
          setAuthState('authed');
          return;
        }
        handleUnauthorized();
      });

    return () => {
      active = false;
      setOnUnauthorized(null);
    };
  }, [pathname, handleUnauthorized]);

  if (!mounted) {
    return (
      <div className="app-shell-loading">
        <span>Loading...</span>
      </div>
    );
  }

  return (
    <ToastProvider>
      <AppDataProvider authenticated={authState === 'authed'}>
        <ViewProvider authenticated={authState === 'authed'}>
          <ModalProvider>
            <AppShellInner
              authState={authState}
              setAuthState={setAuthState}
              onAccountMismatch={handleAccountMismatch}
            >
              {children}
            </AppShellInner>
          </ModalProvider>
        </ViewProvider>
      </AppDataProvider>
    </ToastProvider>
  );
}
