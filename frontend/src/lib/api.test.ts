import { describe, expect, it } from 'vitest';
import { viewPath } from './api';

describe('viewPath', () => {
  it('leaves your own reads unchanged', () => {
    expect(viewPath('/api/blocks?date=2026-12-01')).toBe('/api/blocks?date=2026-12-01');
    expect(viewPath('/api/categories', 'me')).toBe('/api/categories');
  });

  it('adds as=partner with the right separator', () => {
    expect(viewPath('/api/categories', 'partner')).toBe('/api/categories?as=partner');
    expect(viewPath('/api/blocks?date=2026-12-01', 'partner')).toBe(
      '/api/blocks?date=2026-12-01&as=partner'
    );
  });
});
