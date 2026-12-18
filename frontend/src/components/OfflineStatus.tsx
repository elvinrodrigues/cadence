'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ACCOUNT_MISMATCH_EVENT,
  QUEUE_EVENT,
  STATE_EVENT,
  SYNCED_EVENT,
  offlineState,
  pendingOps,
  setOfflineState,
  setOfflineUser,
} from '@/lib/offline';
import { SyncResult, flushQueue } from '@/lib/offline-sync';
import { useToast } from '@/components/providers/ToastProvider';
import { Icon } from '@/components/Icon';

const RETRY_MS = 20_000;

/** Run `cb` after queued offline actions were synced (pages reload their data). */
export function useOnSynced(cb: () => void): void {
  const ref = useRef(cb);
  useEffect(() => {
    ref.current = cb;
  }, [cb]);
  useEffect(() => {
    const handler = () => ref.current();
    window.addEventListener(SYNCED_EVENT, handler);
    return () => window.removeEventListener(SYNCED_EVENT, handler);
  }, []);
}

/**
 * Header chip ("Offline · 2 waiting", "Syncing…") plus the sync loop: replays queued actions
 * when the app regains the network, comes back to the foreground, or every 20s while some wait.
 */
export function OfflineStatus({
  userId,
  onAccountMismatch,
}: {
  userId: number | null;
  onAccountMismatch?: () => void;
}) {
  const { showToast } = useToast();
  const [pending, setPending] = useState(0);
  const [state, setState] = useState(offlineState());
  const [browserOffline, setBrowserOffline] = useState(false);

  useEffect(() => {
    setOfflineUser(userId);
    setPending(pendingOps().length);
  }, [userId]);

  useEffect(() => {
    const sync = () => {
      if (userId == null || pendingOps().length === 0) return;
      void flushQueue();
    };
    const onQueue = () => setPending(pendingOps().length);
    const onState = () => setState(offlineState());
    const onOnline = () => {
      setBrowserOffline(false);
      setOfflineState({ offline: false });
      sync();
    };
    const onOffline = () => setBrowserOffline(true);
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    const onSynced = (e: Event) => {
      const r = (e as CustomEvent<SyncResult>).detail;
      if (r.synced > 0) {
        showToast(`Synced ${r.synced} offline change${r.synced === 1 ? '' : 's'}`, 'success');
      }
      for (const f of r.failed) {
        showToast(`Couldn't sync "${f.label}": ${f.error}`, 'error');
      }
    };
    const onMismatch = () => {
      showToast('Signed-in account changed; reloading', 'error');
      onAccountMismatch?.();
    };

    setBrowserOffline(typeof navigator !== 'undefined' && navigator.onLine === false);
    window.addEventListener(QUEUE_EVENT, onQueue);
    window.addEventListener(STATE_EVENT, onState);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener(SYNCED_EVENT, onSynced);
    window.addEventListener(ACCOUNT_MISMATCH_EVENT, onMismatch);
    document.addEventListener('visibilitychange', onVisible);
    // Another tab may have changed the queue.
    window.addEventListener('storage', onQueue);
    sync();
    const timer = setInterval(sync, RETRY_MS);
    return () => {
      window.removeEventListener(QUEUE_EVENT, onQueue);
      window.removeEventListener(STATE_EVENT, onState);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener(SYNCED_EVENT, onSynced);
      window.removeEventListener(ACCOUNT_MISMATCH_EVENT, onMismatch);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('storage', onQueue);
      clearInterval(timer);
    };
  }, [userId, showToast, onAccountMismatch]);

  const offline = browserOffline || state.offline;
  if (!offline && pending === 0 && !state.syncing) return null;

  let text = 'Offline';
  if (state.syncing) text = 'Syncing…';
  else if (!offline && pending > 0) text = `${pending} waiting to sync`;
  else if (pending > 0) text = `Offline · ${pending} waiting`;

  return (
    <span
      className={`chip offline-chip ${offline ? 'is-offline' : ''}`}
      id="offline-chip"
      role="status"
      title={
        offline
          ? 'No connection. Showing what was saved on this device; your taps sync when you are back online.'
          : 'Sending changes made while offline'
      }
    >
      <Icon name="alert" size={14} />
      <span>{text}</span>
    </span>
  );
}
