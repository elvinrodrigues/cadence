'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, broadcastAuthEvent, clearSavedApiData } from '@/lib/api';
import { useView } from '@/components/providers/ViewProvider';
import { useToast } from '@/components/providers/ToastProvider';

export function AccountSettings() {
  const router = useRouter();
  const { me, isDemo, refreshMe } = useView();
  const { showToast } = useToast();

  const [displayName, setDisplayName] = useState(me?.display_name ?? '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);

  useEffect(() => {
    setDisplayName(me?.display_name ?? '');
  }, [me?.display_name]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await api.updateAccount(displayName.trim());
      await refreshMe();
      showToast('Profile saved', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(err instanceof Error ? err.message : 'Failed to save profile', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);

    if (newPassword.length < 8 || newPassword.length > 128) {
      setPwError('New password must be between 8 and 128 characters.');
      return;
    }
    if (me?.username && newPassword.toLowerCase() === me.username.toLowerCase()) {
      setPwError('New password cannot match your username.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      if (res.reauth) {
        await clearSavedApiData();
        broadcastAuthEvent('logout');
        showToast(res.message, 'success');
        router.replace('/login');
        return;
      }
      showToast(res.message || 'Password updated', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && err.message.includes('Session expired')) return;
      setPwError(err instanceof Error ? err.message : 'Failed to update password');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleLogoutAll = async () => {
    setLoggingOutAll(true);
    try {
      await api.logoutAll();
      await clearSavedApiData();
      broadcastAuthEvent('logout');
      showToast('Signed out from all devices', 'success');
      router.replace('/login');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(err instanceof Error ? err.message : 'Failed to sign out everywhere', 'error');
    } finally {
      setLoggingOutAll(false);
      setConfirmLogoutAll(false);
    }
  };

  return (
    <section className="settings-section" aria-labelledby="settings-account-title">
      <h2 id="settings-account-title" className="settings-section-title">
        Account
      </h2>

      {isDemo ? (
        <div className="warning-box">
          Demo sandbox account ({me ? `@${me.username}` : 'temporary visitor'}) — profile updates, password changes, and multi-device revocation are disabled in demo mode.
        </div>
      ) : (
        <>

      <form onSubmit={handleSaveProfile} style={{ marginBottom: '22px' }}>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="account-username">
              Username
            </label>
            <input
              id="account-username"
              type="text"
              className="form-input"
              value={me ? `@${me.username}` : ''}
              disabled
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="account-display-name">
              Display name
            </label>
            <input
              id="account-display-name"
              type="text"
              className="form-input"
              placeholder="Name shown in Cadence"
              maxLength={100}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>
        </div>
        <button type="submit" className="btn-primary" disabled={savingProfile || !me}>
          {savingProfile ? 'Saving...' : 'Save profile'}
        </button>
      </form>

      <div style={{ borderTop: '1px solid var(--border)', paddingTop: '18px', marginBottom: '22px' }}>
        <h3 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '12px' }}>
          Change password
        </h3>
        {pwError ? <div className="error-box">{pwError}</div> : null}
        <form onSubmit={handleChangePassword}>
          <div className="form-group" style={{ maxWidth: '340px' }}>
            <label className="form-label" htmlFor="account-current-pw">
              Current password
            </label>
            <input
              id="account-current-pw"
              type="password"
              className="form-input"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="account-new-pw">
                New password
              </label>
              <input
                id="account-new-pw"
                type="password"
                className="form-input"
                placeholder="At least 8 characters"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="account-confirm-pw">
                Confirm new password
              </label>
              <input
                id="account-confirm-pw"
                type="password"
                className="form-input"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
          </div>
          <button type="submit" className="action-btn" disabled={savingPassword}>
            {savingPassword ? 'Updating...' : 'Update password'}
          </button>
          <div className="form-hint" style={{ marginTop: '6px' }}>
            Changing your password signs out all other devices.
          </div>
        </form>
      </div>

      <div style={{ borderTop: '1px solid var(--border)', paddingTop: '18px' }}>
        <h3 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '6px' }}>
          Sessions
        </h3>
        <p className="form-hint" style={{ marginBottom: '12px' }}>
          Sign out from every browser and installed PWA where this account is signed in.
        </p>
        {confirmLogoutAll ? (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="btn-danger"
              disabled={loggingOutAll}
              onClick={handleLogoutAll}
            >
              {loggingOutAll ? 'Signing out...' : 'Confirm sign out everywhere'}
            </button>
            <button
              type="button"
              className="action-btn"
              disabled={loggingOutAll}
              onClick={() => setConfirmLogoutAll(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="action-btn is-danger"
            onClick={() => setConfirmLogoutAll(true)}
          >
            Log out from all devices
          </button>
        )}
      </div>
        </>
      )}
    </section>
  );
}
