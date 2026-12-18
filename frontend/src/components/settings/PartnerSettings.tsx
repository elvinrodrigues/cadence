'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  PartnerInvitationSummary,
  PartnerInviteInspectResponse,
  PublicUser,
  api,
} from '@/lib/api';
import { useView, displayName } from '@/components/providers/ViewProvider';
import { useToast } from '@/components/providers/ToastProvider';

function extractInviteToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed, window.location.origin);
    const param = u.searchParams.get('partner_invite');
    if (param) return param.trim();
  } catch {
    // Plain token pasted directly
  }
  return trimmed;
}

export function PartnerSettings() {
  const { isDemo, refreshMe } = useView();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [partner, setPartner] = useState<PublicUser | null>(null);
  const [pendingInvites, setPendingInvites] = useState<PartnerInvitationSummary[]>([]);

  const [creatingInvite, setCreatingInvite] = useState(false);
  const [latestLink, setLatestLink] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<number | null>(null);

  const [incomingToken, setIncomingToken] = useState('');
  const [pasteInput, setPasteInput] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PartnerInviteInspectResponse | null>(null);
  const [actingInvite, setActingInvite] = useState(false);

  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const loadPartnerStatus = useCallback(async () => {
    try {
      const res = await api.getPartnerStatus();
      setPartner(res.partner);
      setPendingInvites(res.pending_invitations || []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(err instanceof Error ? err.message : 'Failed to load partner settings', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  const inspectToken = useCallback(async (tok: string) => {
    const clean = extractInviteToken(tok);
    if (!clean) return;
    setIncomingToken(clean);
    setInspecting(true);
    setInspectError(null);
    setPreview(null);
    try {
      const res = await api.inspectPartnerInvite(clean);
      setPreview(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setInspectError(err instanceof Error ? err.message : 'Invalid partner invitation');
    } finally {
      setInspecting(false);
    }
  }, []);

  useEffect(() => {
    void loadPartnerStatus();
    const params = new URLSearchParams(window.location.search);
    const tok = params.get('partner_invite');
    if (tok) {
      void inspectToken(tok);
    }
  }, [loadPartnerStatus, inspectToken]);

  const clearInviteQueryParam = () => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('partner_invite')) {
        url.searchParams.delete('partner_invite');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore history errors
    }
  };

  const handleCreateInvite = async () => {
    setCreatingInvite(true);
    try {
      const res = await api.createPartnerInvite();
      const fullUrl = `${window.location.origin}${res.invite_path}`;
      setLatestLink(fullUrl);
      await loadPartnerStatus();
      showToast('Partner invitation created', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(err instanceof Error ? err.message : 'Failed to create invitation', 'error');
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopyLink = async () => {
    if (!latestLink) return;
    try {
      await navigator.clipboard.writeText(latestLink);
      showToast('Invitation link copied', 'success');
    } catch {
      showToast('Copy failed — select and copy the link manually', 'error');
    }
  };

  const handleShareLink = async () => {
    if (!latestLink || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: 'Cadence partner invitation',
        text: 'Join me as a partner on Cadence (read-only schedule sharing).',
        url: latestLink,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleRevoke = async (id: number) => {
    setRevokingId(id);
    try {
      await api.revokePartnerInvite(id);
      setLatestLink(null);
      await loadPartnerStatus();
      showToast('Invitation revoked', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(err instanceof Error ? err.message : 'Failed to revoke invitation', 'error');
    } finally {
      setRevokingId(null);
    }
  };

  const handleAcceptInvite = async () => {
    if (!incomingToken) return;
    setActingInvite(true);
    try {
      const res = await api.acceptPartnerInvite(incomingToken);
      setPreview(null);
      setIncomingToken('');
      setPasteInput('');
      setLatestLink(null);
      clearInviteQueryParam();
      await Promise.all([loadPartnerStatus(), refreshMe()]);
      showToast(`Connected with ${displayName(res.partner)}`, 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setInspectError(err instanceof Error ? err.message : 'Failed to accept invitation');
    } finally {
      setActingInvite(false);
    }
  };

  const handleDeclineInvite = async () => {
    if (!incomingToken) return;
    setActingInvite(true);
    try {
      await api.declinePartnerInvite(incomingToken);
      setPreview(null);
      setIncomingToken('');
      setPasteInput('');
      clearInviteQueryParam();
      showToast('Invitation declined');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setInspectError(err instanceof Error ? err.message : 'Failed to decline invitation');
    } finally {
      setActingInvite(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      await api.disconnectPartner();
      setConfirmDisconnect(false);
      await Promise.all([loadPartnerStatus(), refreshMe()]);
      showToast('Partner disconnected');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(err instanceof Error ? err.message : 'Failed to disconnect partner', 'error');
    } finally {
      setDisconnecting(false);
    }
  };

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <section id="partner" className="settings-section" aria-labelledby="settings-partner-title">
      <h2 id="settings-partner-title" className="settings-section-title">
        Partner
      </h2>

      {inspecting ? (
        <div className="warning-box">Checking partner invitation...</div>
      ) : null}

      {inspectError ? (
        <div className="error-box" style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
          <span>{inspectError}</span>
          <button
            type="button"
            className="action-btn btn-sm"
            onClick={() => {
              setInspectError(null);
              setIncomingToken('');
              clearInviteQueryParam();
            }}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {preview ? (
        <div
          className="warning-box"
          style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
        >
          <div>
            <strong>{displayName(preview.invitation ? { id: preview.invitation.inviter_id, username: preview.invitation.inviter_username, display_name: preview.invitation.inviter_display_name } : null)}</strong>{' '}
            (<span style={{ fontFamily: 'monospace' }}>@{preview.invitation.inviter_username}</span>) invited you to connect as partners.
          </div>
          <div style={{ fontSize: '12px' }}>
            Partners can view each other&apos;s schedules read-only and react to finished blocks. Private categories and notes stay hidden.
          </div>
          {preview.is_self ? (
            <div style={{ fontSize: '12px' }}>
              You created this invitation. Share the link with the person you want to connect with.
            </div>
          ) : preview.viewer_has_partner ? (
            <div style={{ fontSize: '12px' }}>
              Disconnect your current partner before accepting a new invitation.
            </div>
          ) : (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={actingInvite}
                onClick={handleAcceptInvite}
              >
                {actingInvite ? 'Connecting...' : 'Accept & connect'}
              </button>
              <button
                type="button"
                className="action-btn btn-sm"
                disabled={actingInvite}
                onClick={handleDeclineInvite}
              >
                Decline
              </button>
            </div>
          )}
        </div>
      ) : null}

      {loading ? (
        <p className="form-hint">Loading partner status...</p>
      ) : partner ? (
        <div>
          <div className="list-row" style={{ marginBottom: '12px' }}>
            <div className="list-row-main">
              <span className="list-row-title">
                {displayName(partner)}{' '}
                <span style={{ fontSize: '12px', color: 'var(--text-3)', fontWeight: 400 }}>
                  @{partner.username}
                </span>
              </span>
              <span className="form-hint">
                Connected partner · mutual read-only schedule access
              </span>
            </div>
          </div>

          {isDemo ? (
            <div className="warning-box" style={{ marginBottom: 0 }}>
              Demo mode — Maya is a pre-linked synthetic partner for testing read-only schedule view and reactions. Inviting real users or disconnecting is disabled in demo mode.
            </div>
          ) : confirmDisconnect ? (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn-danger"
                disabled={disconnecting}
                onClick={handleDisconnect}
              >
                {disconnecting ? 'Disconnecting...' : 'Confirm disconnect'}
              </button>
              <button
                type="button"
                className="action-btn"
                disabled={disconnecting}
                onClick={() => setConfirmDisconnect(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="action-btn is-danger"
              onClick={() => setConfirmDisconnect(true)}
            >
              Disconnect partner
            </button>
          )}
        </div>
      ) : (
        <div>
          <p className="form-hint" style={{ marginBottom: '14px' }}>
            No partner connected. Create a single-use expiring link to share with someone who already has a Cadence account, or paste an invitation link you received.
          </p>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
            <button
              type="button"
              className="btn-primary"
              disabled={creatingInvite}
              onClick={handleCreateInvite}
            >
              {creatingInvite ? 'Creating link...' : 'Create partner invitation'}
            </button>
          </div>

          {latestLink ? (
            <div
              style={{
                padding: '12px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border)',
                background: 'var(--surface-2)',
                marginBottom: '16px',
              }}
            >
              <div className="form-label" style={{ marginBottom: '6px' }}>
                Single-use invitation link (expires in 48 hours)
              </div>
              <input
                type="text"
                className="form-input"
                readOnly
                value={latestLink}
                onFocus={(e) => e.currentTarget.select()}
                style={{ marginBottom: '8px', fontSize: '12px' }}
              />
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button type="button" className="action-btn btn-sm" onClick={handleCopyLink}>
                  Copy link
                </button>
                {canShare ? (
                  <button type="button" className="action-btn btn-sm" onClick={handleShareLink}>
                    Share
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {pendingInvites.length > 0 ? (
            <div style={{ marginBottom: '16px' }}>
              <div className="cat-group-label" style={{ marginBottom: '6px' }}>
                Pending invitations
              </div>
              {pendingInvites.map((inv) => (
                <div key={inv.id} className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">Invitation #{inv.id}</span>
                    <span className="form-hint">
                      Expires {new Date(inv.expires_at).toLocaleString()}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="action-btn btn-sm is-danger"
                    disabled={revokingId === inv.id}
                    onClick={() => handleRevoke(inv.id)}
                  >
                    {revokingId === inv.id ? 'Revoking...' : 'Revoke'}
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void inspectToken(pasteInput);
            }}
            style={{ borderTop: '1px solid var(--border)', paddingTop: '14px' }}
          >
            <label className="form-label" htmlFor="partner-invite-paste">
              Have an invitation link or code?
            </label>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <input
                id="partner-invite-paste"
                type="text"
                className="form-input"
                placeholder="Paste partner invitation URL or token"
                value={pasteInput}
                onChange={(e) => setPasteInput(e.target.value)}
                style={{ flex: '1 1 220px' }}
              />
              <button
                type="submit"
                className="action-btn"
                disabled={inspecting || !pasteInput.trim()}
              >
                Review invitation
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
