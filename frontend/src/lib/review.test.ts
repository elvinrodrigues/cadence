import { describe, it, expect } from 'vitest';
import { barPercent, inlineRuns, formatCompact, formatMinutes, parseReviewMarkdown, shiftWeek, weekRangeLabel } from './review';

describe('week helpers', () => {
  it('moves by whole weeks from any day', () => {
    expect(shiftWeek('2026-11-23', 1)).toBe('2026-11-30');
    expect(shiftWeek('2026-11-26', -1)).toBe('2026-11-16');
  });
  it('labels a week range', () => {
    expect(weekRangeLabel('2026-11-23')).toBe('23–29 Nov');
    expect(weekRangeLabel('2026-11-30')).toBe('30 Nov – 6 Dec');
  });
  it('scales bars safely', () => {
    expect(barPercent(30, 120)).toBe(25);
    expect(barPercent(5, 0)).toBe(0);
    expect(barPercent(200, 100)).toBe(100);
  });
  it('formats minutes', () => {
    expect(formatMinutes(150)).toBe('2h 30m');
    expect(formatMinutes(45)).toBe('45m');
    expect(formatMinutes(120)).toBe('2h');
    expect(formatCompact(810)).toBe('13.5h');
    expect(formatCompact(45)).toBe('45m');
    expect(formatCompact(120)).toBe('2h');
  });
});

describe('parseReviewMarkdown', () => {
  it('reads headings, paragraphs and lists', () => {
    const md = [
      '## Summary',
      'Good week.',
      'Focus up.',
      '',
      '## Patterns',
      '1. **Late nights.** 3 of 4 skips',
      '   followed short sleep.',
      '2. Second',
      '- a bullet',
    ].join('\n');
    expect(parseReviewMarkdown(md)).toEqual([
      { kind: 'heading', text: 'Summary' },
      { kind: 'paragraph', text: 'Good week. Focus up.' },
      { kind: 'heading', text: 'Patterns' },
      { kind: 'list', ordered: true, items: ['**Late nights.** 3 of 4 skips followed short sleep.', 'Second'] },
      { kind: 'list', ordered: false, items: ['a bullet'] },
    ]);
  });
  it('keeps HTML as plain text', () => {
    expect(parseReviewMarkdown('<script>x</script>')).toEqual([{ kind: 'paragraph', text: '<script>x</script>' }]);
  });
});

describe('inlineRuns', () => {
  it('splits bold and italic runs', () => {
    expect(inlineRuns('a **b** c *d* e')).toEqual([
      { style: 'plain', text: 'a ' },
      { style: 'bold', text: 'b' },
      { style: 'plain', text: ' c ' },
      { style: 'italic', text: 'd' },
      { style: 'plain', text: ' e' },
    ]);
  });
  it('leaves stray asterisks alone', () => {
    expect(inlineRuns('2 * 3 = 6')).toEqual([{ style: 'plain', text: '2 * 3 = 6' }]);
  });
});
