import { describe, it, expect, vi, beforeEach } from 'vitest';

const { store, redisMock, findUnique } = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    store,
    redisMock: {
      get: vi.fn(async (k: string) => store.get(k) ?? null),
      setex: vi.fn(async (k: string, _ttl: number, v: string) => { store.set(k, v); return 'OK'; }),
      del: vi.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    },
    findUnique: vi.fn(),
  };
});

vi.mock('../src/lib/redis', () => ({ redis: redisMock }));
vi.mock('../src/lib/prisma', () => ({ prisma: { driver: { findUnique } } }));

import { isDriverOnline, setDriverOnlineCache } from '../src/lib/driverOnlineCache';

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
});

describe('driverOnlineCache', () => {
  it('reads the database on a cache miss, then answers from the cache', async () => {
    findUnique.mockResolvedValue({ isOnline: true });
    expect(await isDriverOnline('d1')).toBe(true);
    expect(await isDriverOnline('d1')).toBe(true);
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('treats a driver who went offline as offline without touching the database', async () => {
    await setDriverOnlineCache('d1', false);
    expect(await isDriverOnline('d1')).toBe(false);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('going online flips the cached answer straight away', async () => {
    await setDriverOnlineCache('d1', false);
    await setDriverOnlineCache('d1', true);
    expect(await isDriverOnline('d1')).toBe(true);
  });

  it('an unknown driver is offline', async () => {
    findUnique.mockResolvedValue(null);
    expect(await isDriverOnline('nobody')).toBe(false);
  });

  it('falls back to the database if Redis fails', async () => {
    redisMock.get.mockRejectedValueOnce(new Error('redis down'));
    findUnique.mockResolvedValue({ isOnline: false });
    expect(await isDriverOnline('d1')).toBe(false);
  });
});
