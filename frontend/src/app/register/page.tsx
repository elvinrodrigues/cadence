'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, broadcastAuthEvent, clearSavedApiData } from '@/lib/api';
import { useToast } from '@/components/providers/ToastProvider';

const USERNAME_RE = /^[a-z0-9_]{2,50}$/;

type RegisterMode = 'loading' | 'invite' | 'public' | 'invite-only' | 'demo-only' | 'invalid';

export default function RegisterPage() {
  const router = useRouter();
  const { showToast } = useToast();

  const [token, setToken] = useState('');
  const [mode, setMode] = useState<RegisterMode>('loading');
  const [lockedUsername, setLockedUsername] = useState(false);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const tok = (params.get('token') || '').trim();
    setToken(tok);

    (async () => {
      try {
        const cfg = await api.getAuthConfig();
        if (!active) return;

        if (cfg.demo_mode) {
          setMode('demo-only');
          return;
        }

        if (tok) {
          try {
            const inv = await api.checkInvite(tok);
            if (!active) return;
            if (inv.username) {
              setUsername(inv.username);
              setLockedUsername(true);
            }
            if (inv.display_name) {
              setDisplayName(inv.display_name);
            }
            setMode('invite');
          } catch (err) {
            if (!active) return;
            setError(err instanceof Error ? err.message : 'Invitation link is invalid');
            setMode('invalid');
          }
          return;
        }

        if (cfg.public_signup) {
          setMode('public');
        } else {
          setMode('invite-only');
        }
      } catch {
        if (!active) return;
        setError('Unable to reach server. Please check your connection and try again.');
        setMode('invalid');
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const normalizedUsername = username.trim().toLowerCase();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!USERNAME_RE.test(normalizedUsername)) {
      setError('Username must be 2-50 characters using lowercase letters, digits, or _.');
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setError('Password must be between 8 and 128 characters.');
      return;
    }
    if (password.toLowerCase() === normalizedUsername) {
      setError('Password cannot match your username.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await clearSavedApiData();
      const res = await api.register({
        ...(token ? { token } : {}),
        username: normalizedUsername,
        display_name: displayName.trim(),
        password,
      });
      broadcastAuthEvent('login', res.user?.id ?? null);
      showToast('Account created', 'success');
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create account');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section id="register-view" className="login-view" style={{ display: 'flex' }}>
      <div className="login-card">
        <span className="brand-mark brand-mark-lg" aria-hidden="true" />
        <h2 className="login-title">Create your Cadence account</h2>
        <p className="login-sub">
          {mode === 'invite'
            ? 'Complete your invited account setup.'
            : 'Plan, do, review.'}
        </p>

        {mode === 'loading' ? (
          <p className="login-sub" style={{ marginBottom: 0 }}>Checking invitation...</p>
        ) : null}

        {mode === 'demo-only' ? (
          <>
            <div className="warning-box">
              This instance is running in Demo Mode. No account registration is needed — use Try Demo on the sign-in page.
            </div>
            <Link href="/login" className="btn-primary btn-block" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}>
              Go to Try Demo
            </Link>
          </>
        ) : null}

        {mode === 'invite-only' ? (
          <>
            <div className="warning-box">
              Registration on this server is invite-only. Ask an administrator for an invitation link, or sign in if you already have an account.
            </div>
            <Link href="/login" className="btn-primary btn-block" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}>
              Back to sign in
            </Link>
          </>
        ) : null}

        {mode === 'invalid' ? (
          <>
            {error ? <div className="error-box">{error}</div> : null}
            <Link href="/login" className="btn-primary btn-block" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}>
              Back to sign in
            </Link>
          </>
        ) : null}

        {mode === 'invite' || mode === 'public' ? (
          <>
            {error ? (
              <div id="register-error" className="error-box">
                {error}
              </div>
            ) : null}

            <form id="register-form" onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label" htmlFor="reg-username">
                  Username
                </label>
                <input
                  type="text"
                  id="reg-username"
                  className="form-input"
                  placeholder="e.g. alex_study"
                  required
                  disabled={lockedUsername}
                  autoFocus={!lockedUsername}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
                <div className="form-hint">
                  {lockedUsername
                    ? 'Reserved by your invitation.'
                    : '2-50 chars: lowercase letters, digits, or _.'}
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="reg-display">
                  Display name <span style={{ color: 'var(--text-3)', fontWeight: 400 }}>(optional)</span>
                </label>
                <input
                  type="text"
                  id="reg-display"
                  className="form-input"
                  placeholder="Name shown in Cadence"
                  maxLength={100}
                  autoFocus={lockedUsername}
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="reg-password">
                  Password
                </label>
                <input
                  type="password"
                  id="reg-password"
                  className="form-input"
                  placeholder="At least 8 characters"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="reg-confirm">
                  Confirm password
                </label>
                <input
                  type="password"
                  id="reg-confirm"
                  className="form-input"
                  placeholder="Repeat your password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>

              <button
                type="submit"
                className="btn-primary btn-block"
                disabled={submitting}
              >
                {submitting ? 'Creating account...' : 'Create account'}
              </button>
            </form>

            <p className="login-sub" style={{ marginTop: '16px', marginBottom: 0 }}>
              Already have an account?{' '}
              <Link href="/login" style={{ color: 'var(--accent)', fontWeight: 500 }}>
                Sign in
              </Link>
            </p>
          </>
        ) : null}
      </div>
    </section>
  );
}
