'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { api, setOnUnauthorized } from '@/lib/api';
import { Block } from '@/lib/types';
import { getCurrentISTClock } from '@/lib/timezone';
import { Icon } from '@/components/Icon';
import { ToastProvider, useToast } from '@/components/providers/ToastProvider';
import {
  AppDataProvider,
  useAppData,
} from '@/components/providers/AppDataProvider';
import { ModalProvider, useModal } from '@/components/providers/ModalProvider';
import { DebtDrawer } from '@/components/modals/DebtDrawer';
import { SkipReasonModal } from '@/components/modals/SkipReasonModal';
import { WhatDidYouDoModal } from '@/components/modals/WhatDidYouDoModal';
import { LogTimeModal } from '@/components/modals/LogTimeModal';

type AuthState = 'checking' | 'authed' | 'guest';

interface AppShellProps {
  children: React.ReactNode;
}

function AppShellInner({
  children,
  authState,
  setAuthState,
}: {
  children: React.ReactNode;
  authState: AuthState;
  setAuthState: React.Dispatch<React.SetStateAction<AuthState>>;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();
  const { debt, refreshDebt, now } = useAppData();
  const [clock, setClock] = useState('');

  useEffect(() => {
    setClock(getCurrentISTClock());
  }, [now]);

  const handleOpenDebt = () => {
    openModal(
      <DebtDrawer
        debtBlocks={debt.blocks}
        onClose={closeModal}
        onResolve={async (block: Block, action: 'done' | 'partial' | 'skip') => {
          if (action === 'skip') {
            openModal(
              <SkipReasonModal
                block={block}
                onClose={closeModal}
                onConfirm={async (reason) => {
                  try {
                    await api.updateStatus(block.id, 'skipped', reason);
                    showToast(`Resolved: ${block.title}`, 'success');
                    await refreshDebt();
                    if (Date.parse(block.start_at) < Date.now()) {
                      openModal(
                        <WhatDidYouDoModal
                          block={block}
                          onClose={closeModal}
                          onLogIt={() => {
                            openModal(
                              <LogTimeModal
                                defaultDate={block.start_at.slice(0, 10)}
                                defaultCategoryId={block.category_id}
                                onClose={closeModal}
                                onSuccess={refreshDebt}
                              />
                            );
                          }}
                        />
                      );
                    }
                  } catch (err) {
                    const message =
                      err instanceof Error
                        ? err.message
                        : 'Failed to resolve block';
                    showToast(message, 'error');
                  }
                }}
              />
            );
          } else {
            try {
              await api.updateStatus(block.id, action);
              showToast(`Marked ${action}: ${block.title}`, 'success');
              await refreshDebt();
            } catch (err) {
              const message =
                err instanceof Error ? err.message : 'Failed to resolve block';
              showToast(message, 'error');
            }
          }
        }}
      />
    );
  };

  const handleLogout = async () => {
    try {
      await api.logout();
      showToast('Logged out');
      setAuthState('guest');
      router.replace('/login');
    } catch {
      showToast('Failed to logout', 'error');
    }
  };

  const isLoginPage = pathname === '/login';

  if (isLoginPage) {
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
            <button
              type="button"
              className="nav-item"
              data-page="review"
              onClick={() => showToast('Review is coming soon', 'info')}
            >
              <span className="nav-icon">
                <Icon name="chart" />
              </span>
              <span className="nav-label">Review</span>
              <span className="nav-soon">Soon</span>
            </button>
          </nav>

          <div className="header-actions">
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
    pathname === '/login' ? 'guest' : 'checking'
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
    setAuthState('guest');
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      router.replace('/login');
    }
  }, [router]);

  useEffect(() => {
    setMounted(true);

    setOnUnauthorized(handleUnauthorized);

    if (pathname === '/login') {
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
      .catch(() => {
        if (active) {
          handleUnauthorized();
        }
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
        <ModalProvider>
          <AppShellInner
            authState={authState}
            setAuthState={setAuthState}
          >
            {children}
          </AppShellInner>
        </ModalProvider>
      </AppDataProvider>
    </ToastProvider>
  );
}
