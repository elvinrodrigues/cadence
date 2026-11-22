import { describe, it, expect } from 'vitest';
import { displayTitle } from './privacy';

describe('displayTitle', () => {
  it('shows the title for normal categories', () => {
    expect(displayTitle({ title: 'DSA', category_private: false, category_name: 'DSA' })).toBe('DSA');
    expect(displayTitle({ title: 'No category' })).toBe('No category');
  });
  it('shows only the category name for private categories', () => {
    expect(displayTitle({ title: 'Call with her', category_private: true, category_name: 'Private' })).toBe('Private');
    expect(displayTitle({ title: 'x', category_private: true, category_name: null })).toBe('Private');
  });
});
