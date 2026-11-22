import { describe, expect, it } from 'vitest';
import { createInFlight } from './inflight';

describe('createInFlight', () => {
  it('runs a key once while it is in flight', async () => {
    const run = createInFlight();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fn = async () => {
      calls++;
      await gate;
    };
    const a = run('task:1', fn);
    const b = run('task:1', fn);
    const c = run('task:2', fn);
    release();
    await Promise.all([a, b, c]);
    expect(calls).toBe(2);
  });

  it('allows the key again after completion or failure', async () => {
    const run = createInFlight();
    let calls = 0;
    await run('k', async () => {
      calls++;
    });
    await run('k', async () => {
      calls++;
      throw new Error('boom');
    }).catch(() => {});
    await run('k', async () => {
      calls++;
    });
    expect(calls).toBe(3);
  });
});
