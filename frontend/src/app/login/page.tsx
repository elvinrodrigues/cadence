'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, broadcastAuthEvent, clearSavedApiData } from '@/lib/api';
import { AFTER_LOGIN_KEY, safeAfterLogin } from '@/lib/capture';
import { useToast } from '@/components/providers/ToastProvider';

export default function LoginPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [startingDemo, setStartingDemo] = useState(false);
  const [publicSignup, setPublicSignup] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [configLoaded, setConfigLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getAuthConfig()
      .then((cfg) => {
        if (!active) return;
        setPublicSignup(Boolean(cfg.public_signup));
        setDemoMode(Boolean(cfg.demo_mode));
        setConfigLoaded(true);
      })
      .catch(() => {
        if (active) setConfigLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      await clearSavedApiData();
      const res = await api.login(username.trim().toLowerCase(), password);
      broadcastAuthEvent('login', res.user?.id ?? null);
      showToast('Welcome to Cadence', 'success');
      let next: string | null = null;
      try {
        next = safeAfterLogin(sessionStorage.getItem(AFTER_LOGIN_KEY));
        sessionStorage.removeItem(AFTER_LOGIN_KEY);
      } catch {
        next = null;
      }
      router.replace(next ?? '/');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Invalid credentials';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleTryDemo = async () => {
    setError(null);
    setStartingDemo(true);
    try {
      await clearSavedApiData();
      const res = await api.startDemo();
      broadcastAuthEvent('login', res.user?.id ?? null);
      showToast('Entered isolated demo sandbox', 'success');
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start demo');
    } finally {
      setStartingDemo(false);
    }
  };

  return (
    <section id="login-view" className="login-view" style={{ display: 'flex' }}>
      <div className="login-card">
        <span className="brand-mark brand-mark-lg" aria-hidden="true" />
        <h2 className="login-title">
          {demoMode ? 'Cadence Interactive Demo' : 'Sign in to Cadence'}
        </h2>
        <p className="login-sub">
          {demoMode
            ? 'Isolated temporary sandbox with synthetic study data.'
            : 'Plan, do, review.'}
        </p>

        {error ? (
          <div id="login-error" className="error-box">
            {error}
          </div>
        ) : null}

        {demoMode ? (
          <div>
            <p className="form-hint" style={{ textAlign: 'center', marginBottom: '16px' }}>
              No registration or password needed. Your demo workspace includes today&apos;s schedule, multi-week review history, weekly targets, and a sample partner view, and expires automatically.
            </p>
            <button
              id="try-demo-btn"
              type="button"
              className="btn-primary btn-block"
              disabled={startingDemo}
              onClick={handleTryDemo}
            >
              {startingDemo ? 'Preparing demo workspace...' : 'Try Demo'}
            </button>
          </div>
        ) : (
          <>
            <form id="login-form" onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label" htmlFor="login-username">
                  Username
                </label>
                <input
                  type="text"
                  id="login-username"
                  className="form-input"
                  placeholder="Your username"
                  required
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="login-password">
                  Password
                </label>
                <input
                  type="password"
                  id="login-password"
                  className="form-input"
                  placeholder="Your password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <button
                type="submit"
                className="btn-primary btn-block"
                disabled={submitting || !configLoaded}
              >
                {submitting ? 'Signing in...' : 'Sign in'}
              </button>
            </form>

            {publicSignup ? (
              <p className="login-sub" style={{ marginTop: '16px', marginBottom: 0 }}>
                New here?{' '}
                <Link href="/register" style={{ color: 'var(--accent)', fontWeight: 500 }}>
                  Create an account
                </Link>
              </p>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
