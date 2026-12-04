/**
 * Short-lived Redis cache of "is this driver online?", so the GPS ping handler can
 * ignore pings from a driver who has gone offline without a database read per ping
 * (same idea as activeRideCache).
 *
 * Why it exists: a ping that arrives just after "Go offline" (the phone's GPS
 * service, a request already in flight) must not store a position for an offline
 * driver. Offline drivers are not tracked.
 *
 *   - setDriverOnlineCache() is called whenever a driver goes online / offline.
 *   - The TTL is a safety net for any path that changes is_online without calling it
 *     (e.g. stale push-token pruning): the worst case is a stale answer for TTL seconds.
 *   - Fails open to the database if Redis errors.
 */
import { redis } from './redis';
import { prisma } from './prisma';

const KEY_PREFIX = 'driveronline:';
const TTL_SECONDS = 60;

export async function isDriverOnline(driverId: string): Promise<boolean> {
  try {
    const v = await redis.get(`${KEY_PREFIX}${driverId}`);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {
    /* fall through to the database */
  }
  const d = await prisma.driver.findUnique({ where: { id: driverId }, select: { isOnline: true } });
  const online = d?.isOnline ?? false;
  await setDriverOnlineCache(driverId, online);
  return online;
}

export async function setDriverOnlineCache(driverId: string, online: boolean): Promise<void> {
  try {
    await redis.setex(`${KEY_PREFIX}${driverId}`, TTL_SECONDS, online ? '1' : '0');
  } catch {
    /* best effort */
  }
}
