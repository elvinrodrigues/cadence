'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useToast } from '@/components/providers/ToastProvider';

export default function LoginPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      await api.login(password);
      showToast('Welcome to Cadence', 'success');
      router.replace('/');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Invalid credentials';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section id="login-view" className="login-view" style={{ display: 'flex' }}>
      <div className="login-card">
        <span className="brand-mark brand-mark-lg" aria-hidden="true" />
        <h2 className="login-title">Sign in to Cadence</h2>
        <p className="login-sub">Plan, do, review.</p>

        {error ? (
          <div id="login-error" className="error-box">
            {error}
          </div>
        ) : null}

        <form id="login-form" onSubmit={handleSubmit}>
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
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className="btn-primary btn-block"
            disabled={submitting}
          >
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </div>
    </section>
  );
}
