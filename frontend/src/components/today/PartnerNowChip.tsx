'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { api, ApiError } from '@/lib/api';
import { Block } from '@/lib/types';
import { formatTimeKolkata } from '@/lib/timezone';
import { displayTitle } from '@/lib/privacy';

interface PartnerNowChipProps {
  partnerLabel: string;
  today: string;
  now: number;
  onOpenPartnerView: () => void;
}

export function PartnerNowChip({
  partnerLabel,
  today,
  now,
  onOpenPartnerView,
}: PartnerNowChipProps) {
  const [partnerBlocks, setPartnerBlocks] = useState<Block[]>([]);
  const lastFetchRef = useRef<number>(0);
  const inFlightRef = useRef(false);

  const fetchBlocks = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const blocks = await api.getBlocksForDate(today, 'partner');
      setPartnerBlocks(blocks || []);
      lastFetchRef.current = Date.now();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      // Silently ignore background chip errors
    } finally {
      inFlightRef.current = false;
    }
  }, [today]);

  useEffect(() => {
    fetchBlocks();
  }, [fetchBlocks]);

  useEffect(() => {
    const shouldFetch = Date.now() - lastFetchRef.current >= 60000;
    if (shouldFetch) {
      fetchBlocks();
    }
  }, [now, fetchBlocks]);

  const { statusText, isFree } = useMemo(() => {
    // Current block: start <= now < end, preferring one with actual_start_at and no actual_end_at
    const currentCandidates = partnerBlocks.filter((b) => {
      if (b.status === 'skipped') return false;
      if (b.actual_start_at && !b.actual_end_at) return true;
      const start = Date.parse(b.start_at);
      const end = Date.parse(b.end_at);
      return start <= now && now < end;
    });

    const current =
      currentCandidates.find((b) => b.actual_start_at && !b.actual_end_at) ||
      currentCandidates[0] ||
      null;

    if (current) {
      const title = displayTitle(current);
      const until = formatTimeKolkata(current.end_at);
      return {
        statusText: `${partnerLabel}: ${title} · until ${until}`,
        isFree: false,
      };
    }

    // Next block: earliest block starting after now
    const upcoming = partnerBlocks
      .filter((b) => {
        if (b.status === 'skipped') return false;
        return Date.parse(b.start_at) > now;
      })
      .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));

    const next = upcoming[0] || null;

    if (next) {
      const title = displayTitle(next);
      const startTime = formatTimeKolkata(next.start_at);
      return {
        statusText: `${partnerLabel}: free · next ${title} at ${startTime}`,
        isFree: true,
      };
    }

    return {
      statusText: `${partnerLabel}: free`,
      isFree: true,
    };
  }, [partnerBlocks, now, partnerLabel]);

  return (
    <button
      type="button"
      className="partner-now-chip"
      onClick={onOpenPartnerView}
      aria-label={`Switch to ${partnerLabel}'s schedule: ${statusText}`}
    >
      <span
        className={`partner-now-dot ${isFree ? 'is-free' : ''}`}
        aria-hidden="true"
      />
      <span className="partner-now-text">{statusText}</span>
    </button>
  );
}
