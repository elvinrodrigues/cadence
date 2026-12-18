import { describe, it, expect } from 'vitest';
import { captureDraft, safeAfterLogin, TASK_TITLE_MAX } from './capture';

describe('captureDraft', () => {
  it('uses the shared title and puts text and url in notes', () => {
    expect(captureDraft({ title: 'OS notes', text: 'Unit 3 summary', url: 'https://example.com/os' })).toEqual({
      title: 'OS notes',
      notes: 'Unit 3 summary\nhttps://example.com/os',
    });
  });

  it('takes the first line of text as the title when there is no title', () => {
    expect(captureDraft({ text: 'Revise deadlocks\nBanker algorithm too' })).toEqual({
      title: 'Revise deadlocks',
      notes: 'Banker algorithm too',
    });
  });

  it('pulls a link out of the text (apps that share "text + link")', () => {
    expect(captureDraft({ text: 'Watch this https://youtu.be/abc123 later' })).toEqual({
      title: 'Watch this later',
      notes: 'https://youtu.be/abc123',
    });
  });

  it('falls back to the site name for a bare link', () => {
    expect(captureDraft({ url: 'https://www.geeksforgeeks.org/dbms' })).toEqual({
      title: 'geeksforgeeks.org',
      notes: 'https://www.geeksforgeeks.org/dbms',
    });
  });

  it('returns an empty draft for nothing shared', () => {
    expect(captureDraft({})).toEqual({ title: '', notes: '' });
  });

  it('clips an over-long title to the server limit', () => {
    const d = captureDraft({ text: 'x'.repeat(400) });
    expect(Array.from(d.title)).toHaveLength(TASK_TITLE_MAX);
    expect(d.title.endsWith('…')).toBe(true);
  });
});

describe('safeAfterLogin', () => {
  it('only allows /capture and /settings?partner_invite URLs', () => {
    expect(safeAfterLogin('/capture?text=hi')).toBe('/capture?text=hi');
    expect(safeAfterLogin('/capture')).toBe('/capture');
    expect(safeAfterLogin('/settings?partner_invite=deadbeef1234')).toBe('/settings?partner_invite=deadbeef1234');
    expect(safeAfterLogin('/settings?partner_invite=bad/path')).toBeNull();
    expect(safeAfterLogin('//evil.example/capture')).toBeNull();
    expect(safeAfterLogin('https://evil.example')).toBeNull();
    expect(safeAfterLogin('/settings')).toBeNull();
    expect(safeAfterLogin(null)).toBeNull();
  });
});
