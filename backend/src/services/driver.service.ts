import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { NotFoundError, ForbiddenError, ValidationError, ConflictError, NearbyDriver } from '../types';
import { requireIndianRegNo, assertRegNoAvailable, normalizeRegNo, IDENTITY_CONFLICT_MESSAGE } from '../lib/identity';
import { profileMissing, type FuelType } from '../lib/driverProfile';
import { noExpiredDocSql } from '../lib/rideEligibility';
import { faceCheckOkSql, hasValidFaceCheck, getFaceCheckState } from './faceCheck.service';
import { listExpiringDocs } from './docExpiry.service';
import { logger } from '../lib/logger';
import { bufferDriverLocation, clearDriverPosition } from '../lib/locationBuffer';
import { isDriverOnline, setDriverOnlineCache } from '../lib/driverOnlineCache';
import { getDriverActiveRide } from '../lib/activeRideCache';
import { JOINING_BONUS_CREDITS } from '../lib/creditPacks';
import { listAwaitingDocs } from '../lib/awaitingDocs';

// Next-ride queueing: a driver whose in-progress ride's drop is within this
// straight-line distance of their current location is "finishing" and becomes
// eligible to accept a new broadcast (held as a queued ride). Tunable.
export const FINISHING_DISTANCE_KM = 0.3;

export interface CreateDriverInput {
  /** Canonical +91 mobile (caller normalises + checks for duplicates). */
  phone: string;
  fullName: string;
  vendorId: string;
  /** Canonical reg no (caller validates + checks availability). */
  regNo: string;
}

/**
 * Vendor "Add driver" (#22). The vendor vouches for the driver, so the account
 * starts ACTIVE (no Approvals step) and can sign in with OTP straight away.
 * KYC is still pending, so the driver gets no rides until documents are
 * verified. The Vehicle row (reg no only) is created and linked atomically.
 */
export async function createDriver(input: CreateDriverInput) {
  const driver = await prisma.$transaction(async (tx) => {
    const vehicle = await tx.vehicle.create({ data: { vendorId: input.vendorId, regNo: input.regNo } });
    return tx.driver.create({
      data: {
        phone: input.phone,
        fullName: input.fullName,
        vendorId: input.vendorId,
        vehicleId: vehicle.id,
        status: 'active',
        kycStatus: 'pending',
        signupSource: 'vendor',
      },
    });
  });
  // No credits yet: the joining bonus is granted when KYC is first approved.
  return driver;
}

export interface SetVehicleInput {
  vehicleType?: 'hatchback' | 'sedan' | 'suv';
  seats?: number;
  fuelType?: FuelType;
  vehicleNo?: string;
}

const isReleasedRegNo = (reg: string | null | undefined) => !reg || /^(removed|rejected):/.test(reg);

/**
 * Save vehicle details (#4). Writes type + seats on the driver (used for ride
 * matching) and seats + fuel on the linked Vehicle row, so vendor views and
 * the RC check use one record.
 *  - Driver: may set the vehicle number only when none is on file. After that
 *    only the vendor can change it.
 *  - Vendor (own drivers) / admin: may change everything, e.g. to correct the
 *    number after checking the RC.
 * A new or changed number must be valid and not used by anyone else.
 */
export async function setDriverVehicle(
  driverId: string,
  input: SetVehicleInput,
  actor: { role: 'driver' } | { role: 'vendor'; vendorId: string } | { role: 'admin' },
) {
  const driver = await prisma.driver.findUnique({
    where: { id: driverId },
    select: { id: true, vendorId: true, status: true, vehicleId: true, vehicle: { select: { id: true, regNo: true } } },
  });
  if (!driver || driver.status === 'removed' || driver.status === 'rejected') throw new NotFoundError('Driver not found');
  if (actor.role === 'vendor' && driver.vendorId !== actor.vendorId) {
    throw new ForbiddenError('You can only edit drivers belonging to your vendor');
  }

  const currentReg = isReleasedRegNo(driver.vehicle?.regNo) ? null : normalizeRegNo(driver.vehicle!.regNo);
  const newReg = input.vehicleNo ? requireIndianRegNo(input.vehicleNo) : null;
  if (!currentReg && !newReg && actor.role === 'driver') {
    throw new ValidationError('Enter your vehicle number');
  }
  if (newReg && currentReg && newReg !== currentReg && actor.role === 'driver') {
    throw new ValidationError('Your vehicle number is locked. Ask your vendor to change it.');
  }

  try {
    return await prisma.$transaction(async (tx) => {
      let vehicleId = currentReg ? driver.vehicleId : null;

      if (newReg && newReg !== currentReg) {
        await assertRegNoAvailable(newReg, driverId, tx);
        const sharedWith = vehicleId
          ? await tx.driver.count({ where: { vehicleId, id: { not: driverId }, status: { notIn: ['removed', 'rejected'] } } })
          : 0;
        if (vehicleId && sharedWith === 0) {
          await tx.vehicle.update({ where: { id: vehicleId }, data: { regNo: newReg } });
        } else {
          const v = await tx.vehicle.create({ data: { vendorId: driver.vendorId, regNo: newReg } });
          vehicleId = v.id;
        }
      }

      const vehicleData: { capacity?: number; fuelType?: string } = {};
      if (input.seats !== undefined) vehicleData.capacity = input.seats;
      if (input.fuelType !== undefined) vehicleData.fuelType = input.fuelType;
      if (vehicleId && Object.keys(vehicleData).length > 0) {
        await tx.vehicle.update({ where: { id: vehicleId }, data: vehicleData });
      }

      const updated = await tx.driver.update({
        where: { id: driverId },
        data: {
          ...(input.vehicleType !== undefined ? { vehicleType: input.vehicleType } : {}),
          ...(input.seats !== undefined ? { seats: input.seats } : {}),
          ...(vehicleId !== driver.vehicleId ? { vehicleId } : {}),
        },
        select: { vehicleType: true, seats: true, vehicle: { select: { regNo: true, capacity: true, fuelType: true } } },
      });
      logger.info({ driverId, by: actor.role, regChanged: !!newReg && newReg !== currentReg }, 'Driver vehicle saved');
      return updated;
    });
  } catch (e: any) {
    if (e?.code === 'P2002') throw new ConflictError(IDENTITY_CONFLICT_MESSAGE);
    throw e;
  }
}

export async function listDrivers(filters: {
  vendorId?: string;
  status?: string;
  /** Free-text search: name, phone(s), DL / gov ID, vehicle number or vendor name (case-insensitive). */
  q?: string;
  /**
   * Effective status, as the Drivers tab shows it: ACTIVE only when the account is
   * active AND KYC is approved; PENDING is everything else that is not blacklisted.
   */
  view?: 'active' | 'pending' | 'blacklisted';
  /** Only drivers who have uploaded at least one document awaiting review. */
  docsPending?: boolean;
  /** Attach per-driver ride count, completed count and earnings (completed fares). */
  withStats?: boolean;
  page?: number;
  limit?: number;
}) {
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const skip = (page - 1) * limit;

  // Deleted (removed) accounts and rejected sign-up requests are history only.
  const where: Record<string, unknown> = { status: { notIn: ['removed', 'rejected'] } };
  if (filters.vendorId) where.vendorId = filters.vendorId;
  if (filters.status && filters.status !== 'removed' && filters.status !== 'rejected') where.status = filters.status;
  if (filters.view === 'active') {
    where.status = 'active';
    where.kycStatus = 'approved';
  } else if (filters.view === 'blacklisted') {
    where.status = 'blacklisted';
  } else if (filters.view === 'pending') {
    where.status = { notIn: ['removed', 'rejected', 'blacklisted'] };
    where.NOT = { status: 'active', kycStatus: 'approved' };
  }
  if (filters.docsPending) {
    const awaiting = await listAwaitingDocs({ vendorId: filters.vendorId });
    where.id = { in: [...new Set(awaiting.map((a) => a.driverId))] };
  }
  const q = filters.q?.trim();
  if (q) {
    where.OR = [
      { fullName: { contains: q, mode: 'insensitive' } },
      { phone: { contains: q } },
      { altPhone: { contains: q } },
      { dlNumber: { contains: q, mode: 'insensitive' } },
      { govIdNumber: { contains: q, mode: 'insensitive' } },
      { vehicle: { is: { regNo: { contains: q, mode: 'insensitive' } } } },
      { vendor: { is: { name: { contains: q, mode: 'insensitive' } } } },
    ];
  }

  const [drivers, total] = await Promise.all([
    prisma.driver.findMany({
      where,
      skip,
      take: limit,
      include: { vendor: { select: { name: true } }, vehicle: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.driver.count({ where }),
  ]);

  // Which documents each driver on this page has waiting for review. A pending
  // upload of a type the driver already has VERIFIED is a renewal / replacement:
  // it never changes KYC, so an approved driver can still have documents to review.
  // Uploads superseded by a newer reviewed upload of the same type are NOT counted.
  const pendingRows = drivers.length ? await listAwaitingDocs({ driverIds: drivers.map((d) => d.id) }) : [];
  const pendingList = new Map<string, Array<{ type: string; renewal: boolean }>>();
  const pendingCount = new Map<string, number>();
  for (const r of pendingRows) {
    pendingCount.set(r.driverId, (pendingCount.get(r.driverId) ?? 0) + 1);
    const list = pendingList.get(r.driverId) ?? [];
    if (!list.some((x) => x.type === r.type)) list.push({ type: r.type, renewal: r.renewal });
    pendingList.set(r.driverId, list);
  }
  const docInfo = (id: string) => ({
    pendingDocs: pendingCount.get(id) ?? 0,
    pendingDocList: pendingList.get(id) ?? [],
  });
  if (!filters.withStats) {
    return { drivers: drivers.map((d) => ({ ...d, ...docInfo(d.id) })), total, page, limit };
  }

  // Per-driver numbers for just this page's drivers, computed in the database over
  // ALL their rides (not a capped recent-rides list).
  const grouped = drivers.length
    ? await prisma.ride.groupBy({
        by: ['driverId', 'status'],
        where: { driverId: { in: drivers.map((d) => d.id) } },
        _count: { _all: true },
        _sum: { price: true },
      })
    : [];
  const stats = new Map<string, { rides: number; completed: number; earnings: number }>();
  for (const g of grouped) {
    if (!g.driverId) continue;
    const s = stats.get(g.driverId) ?? { rides: 0, completed: 0, earnings: 0 };
    s.rides += g._count._all;
    if (g.status === 'completed') {
      s.completed += g._count._all;
      s.earnings += g._sum.price ?? 0;
    }
    stats.set(g.driverId, s);
  }
  return {
    drivers: drivers.map((d) => ({
      ...d,
      ...docInfo(d.id),
      stats: stats.get(d.id) ?? { rides: 0, completed: 0, earnings: 0 },
    })),
    total,
    page,
    limit,
  };
}

/**
 * Headline numbers for a vendor's dashboard / earnings / sidebar badge. Counted
 * in the database over the vendor's WHOLE fleet, so they stay right past 20 drivers
 * and 200 rides.
 */
export async function getFleetSummary(vendorId: string) {
  const base: Prisma.DriverWhereInput = { vendorId, status: { notIn: ['removed', 'rejected'] } };
  const completedWhere: Prisma.RideWhereInput = { status: 'completed', driver: { vendorId } };
  const [total, active, online, pending, pendingKyc, blacklisted, docsPendingDrivers, completedAgg, topGroups] = await Promise.all([
    prisma.driver.count({ where: base }),
    // Active = account active AND KYC approved (same rule as the Drivers tab).
    prisma.driver.count({ where: { ...base, status: 'active', kycStatus: 'approved' } }),
    prisma.driver.count({ where: { ...base, isOnline: true } }),
    prisma.driver.count({ where: { vendorId, status: 'pending' } }),
    prisma.driver.count({ where: { ...base, OR: [{ kycStatus: 'pending' }, { status: 'pending' }] } }),
    prisma.driver.count({ where: { ...base, status: 'blacklisted' } }),
    listAwaitingDocs({ vendorId }).then((rows) => new Set(rows.map((r) => r.driverId)).size),
    prisma.ride.aggregate({ where: completedWhere, _sum: { price: true }, _count: { _all: true } }),
    prisma.ride.groupBy({
      by: ['driverId'],
      where: completedWhere,
      _sum: { price: true },
      _count: { _all: true },
      orderBy: { _sum: { price: 'desc' } },
      take: 4,
    }),
  ]);
  const topIds = topGroups.map((g) => g.driverId).filter((id): id is string => !!id);
  const [topDrivers, rideTotals] = await Promise.all([
    topIds.length
      ? prisma.driver.findMany({ where: { id: { in: topIds } }, select: { id: true, fullName: true, rating: true } })
      : Promise.resolve([]),
    topIds.length
      ? prisma.ride.groupBy({ by: ['driverId'], where: { driverId: { in: topIds } }, _count: { _all: true } })
      : Promise.resolve([]),
  ]);
  const top = topGroups
    .filter((g) => g.driverId)
    .map((g) => {
      const d = topDrivers.find((x) => x.id === g.driverId);
      return {
        id: g.driverId as string,
        fullName: d?.fullName ?? 'Driver',
        rating: d?.rating ?? 0,
        rides: rideTotals.find((r) => r.driverId === g.driverId)?._count._all ?? g._count._all,
        earnings: g._sum.price ?? 0,
      };
    });
  return {
    drivers: { total, active, online, pending, pendingKyc, blacklisted, docsPendingDrivers },
    earnings: { total: completedAgg._sum.price ?? 0, completedRides: completedAgg._count._all },
    top,
  };
}

export async function getDriver(id: string) {
  const driver = await prisma.driver.findUnique({
    where: { id },
    include: { vendor: { select: { name: true, vendorCode: true } }, vehicle: true },
  });
  if (!driver) throw new NotFoundError('Driver not found');

  // Attach the list of document types that are verified but now past their
  // expiry date — used by the driver app to show targeted warnings.
  const expiredDocs = await prisma.driverDocument.findMany({
    where: {
      driverId: id,
      status: 'verified',
      expiry: { not: null, lt: new Date() },
    },
    select: { type: true },
  });

  // Newest non-rejected Profile Photo document, shown as the avatar.
  const photoDoc = await prisma.driverDocument.findFirst({
    where: { driverId: id, type: 'photo', status: { not: 'rejected' } },
    orderBy: { createdAt: 'desc' },
    select: { fileUrl: true },
  });

  // Joining bonus state for the driver app banner:
  //   granted      — already received
  //   awaiting_kyc — will be granted when KYC is first approved
  //   not_eligible — withheld (same person already had a bonus on another account)
  let joiningBonus: 'granted' | 'awaiting_kyc' | 'not_eligible' = 'granted';
  if (!driver.joiningBonusGrantedAt) {
    const withheld = await prisma.identityFlag.count({
      where: { kind: 'repeat_joining_bonus', driverId: id },
    });
    joiningBonus = withheld > 0 ? 'not_eligible' : 'awaiting_kyc';
  }

  // walletBalance is intentionally omitted — the in-app wallet has been removed.
  const { walletBalance: _walletBalance, ...driverPublic } = driver as typeof driver & { walletBalance?: number };
  return {
    ...driverPublic,
    expiredDocTypes: expiredDocs.map((d) => d.type),
    photoUrl: photoDoc?.fileUrl ?? null,
    joiningBonus,
    joiningBonusCredits: JOINING_BONUS_CREDITS,
    // #9: what must be filled in before documents can be uploaded.
    profileMissing: profileMissing(driver),
    // Phase 2: face check state (the app opens the selfie screen when due).
    faceCheck: await getFaceCheckState(id, driver),
    // #13: verified documents expiring within 30 days (or expired).
    // Best-effort: a failure here must never break the driver's profile load.
    expiringDocs: (await listExpiringDocs({ driverId: id }).catch((err) => {
      logger.error({ err, driverId: id }, 'Expiring-docs lookup failed');
      return [];
    })).map((d) => ({
      type: d.type, expiry: d.expiry, daysLeft: d.daysLeft, renewalPending: d.renewalPending,
    })),
  };
}

export async function updateDriverStatus(
  id: string,
  status: 'pending' | 'active' | 'blacklisted' | 'expired',
  requestorVendorId?: string,
) {
  const driver = await prisma.driver.findUnique({ where: { id } });
  // A deleted account or rejected request can't be brought back — the person
  // signs up again.
  if (!driver || driver.status === 'removed' || driver.status === 'rejected') {
    throw new NotFoundError('Driver not found');
  }

  if (requestorVendorId && driver.vendorId !== requestorVendorId) {
    throw new ForbiddenError('You can only update drivers belonging to your vendor');
  }

  const updated = await prisma.driver.update({
    where: { id },
    data: { status },
  });

  // ── Session revocation ─────────────────────────────────────────────────────
  // Blacklisting/expiring a driver must cut off access immediately, not after
  // their 7-day refresh token runs out. We (a) revoke every refresh token so
  // they can't mint a new access token, and (b) set a short-lived Redis block
  // key that authenticate() checks, so their CURRENT (<=15 min) access token is
  // rejected on the very next request. Re-activating clears the block.
  const { revokeDriverAccess, clearDriverBlock } = await import('./sessionRevocation');
  const { notifyAccountSuspended, notifyAccountReactivated, notifyKycApproved } = await import('./driverNotice.service');
  const wasSuspended = driver.status === 'blacklisted' || driver.status === 'expired';
  if (status === 'blacklisted' || status === 'expired') {
    await revokeDriverAccess(id);
    // Tell them why rides stopped (push token is kept, so this reaches them).
    if (driver.status !== status) void notifyAccountSuspended(id);
  } else if (status === 'active') {
    await clearDriverBlock(id);
    // KYC may already be approved (documents verified while the account was
    // pending or suspended). grantJoiningBonus only grants when the account is
    // active AND KYC is approved, once per account and once per person, so a
    // plain activation without approved KYC still grants nothing.
    const { grantJoiningBonus } = await import('./creditPack.service');
    const bonus = await grantJoiningBonus(id).catch((err) => {
      logger.error({ err, driverId: id }, 'Joining bonus grant on activation failed');
      return 'skipped' as const;
    });
    if (bonus === 'granted') void notifyKycApproved(id, JOINING_BONUS_CREDITS);
    else if (wasSuspended) void notifyAccountReactivated(id);
  }

  return updated;
}

/**
 * Delete (soft-remove) a driver account — the vendor's way to let a driver
 * move to another vendor.
 *
 * History (rides, payments, documents, credits) is kept. The phone is renamed
 * so the number — and every other identity key, which the duplicate checks
 * ignore on removed accounts — is free for a new sign-up.
 *
 * Rules:
 *  - A vendor can only delete their own drivers.
 *  - A BLACKLISTED driver can only be deleted by an admin, so deleting can't
 *    be used to wipe a blacklist.
 *  - Not allowed while the driver has any assigned / in-progress ride
 *    (including claimed scheduled rides) or rental.
 */
export async function removeDriver(
  driverId: string,
  actor: { role: 'vendor' | 'admin'; vendorId?: string },
): Promise<void> {
  const driver = await prisma.driver.findUnique({ where: { id: driverId } });
  if (!driver || driver.status === 'removed' || driver.status === 'rejected') {
    throw new NotFoundError('Driver not found');
  }
  if (actor.role === 'vendor' && driver.vendorId !== actor.vendorId) {
    throw new ForbiddenError('You can only delete drivers belonging to your vendor');
  }
  if (driver.status === 'blacklisted' && actor.role !== 'admin') {
    throw new ForbiddenError('A blacklisted driver can only be deleted by an admin');
  }

  const [rides, rentals] = await Promise.all([
    prisma.ride.count({ where: { driverId, status: { in: ['assigned', 'in_progress'] } } }),
    prisma.rental.count({ where: { driverId, status: { in: ['assigned', 'in_progress'] } } }),
  ]);
  if (rides + rentals > 0) {
    throw new ValidationError(
      'This driver has rides or rentals assigned. They must finish or release them before the account can be deleted.',
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.driver.update({
      where: { id: driverId },
      data: {
        status: 'removed',
        removedAt: new Date(),
        // Keep the original number inside the renamed value for the record.
        phone: `removed:${driverId.slice(0, 8)}:${driver.phone}`,
        isOnline: false,
        locationUpdatedAt: null,
        fcmToken: null,
      },
    });
    // Withdraw any open ride offers.
    await tx.$executeRaw`
      UPDATE ride_offers SET response = 'expired'
      WHERE driver_id = ${driverId} AND response = 'pending'
    `;
    // Free the vehicle number for a new sign-up, unless another active driver
    // still uses this vehicle. The row is kept (rename) so trip history still
    // points at it.
    if (driver.vehicleId) {
      const others = await tx.driver.count({
        where: { vehicleId: driver.vehicleId, id: { not: driverId }, status: { notIn: ['removed', 'rejected'] } },
      });
      if (others === 0) {
        await tx.$executeRaw`
          UPDATE vehicles SET reg_no = ${'removed:' + driverId.slice(0, 8) + ':'} || reg_no
          WHERE id = ${driver.vehicleId} AND reg_no NOT LIKE 'removed:%'
        `;
      }
    }
  });

  const { revokeDriverAccess } = await import('./sessionRevocation');
  await revokeDriverAccess(driverId);
  // The deletion cleared the stored push token, so notify using the one read
  // before it was deleted.
  const { notifyAccountRemoved } = await import('./driverNotice.service');
  void notifyAccountRemoved(driverId, driver.fcmToken);
  logger.info({ driverId, by: actor.role }, 'Driver account removed');
}

export async function updateDriverLocation(
  driverId: string,
  lat: number,
  lng: number,
  io?: import('socket.io').Server,
): Promise<void> {
  // ── Find active ride (Redis-cached; invalidated on every ride state change) ─
  const activeRide = await getDriverActiveRide(driverId);

  // An offline driver is not tracked: a ping that arrives after "Go offline" is
  // dropped. (A driver on a ride is always tracked, for the supervisor and SOS.)
  if (!activeRide && !(await isDriverOnline(driverId))) {
    // Info level on purpose: an offline phone that keeps pinging should be rare,
    // and this is how to spot one in the logs (driver id only, no position).
    logger.info({ driverId }, 'Ignored location ping from an offline driver');
    return;
  }

  // ── Buffer position in Redis (bulk DB write happens every 60s) ────────────
  // This replaces the direct DB write on every ping.
  await bufferDriverLocation(
    driverId,
    lat,
    lng,
    activeRide?.id ?? null,
    activeRide?.status === 'in_progress',
  );

  // ── Socket.io: emit to supervisor immediately (real-time, no buffer) ──────
  if (io && activeRide) {
    io.of('/supervisor')
      .to(`supervisor:${activeRide.supervisorId}`)
      .emit('driver:location_update', {
        rideId:   activeRide.id,
        driverId,
        lat,
        lng,
        ts: Date.now(),
      });
  }

  logger.debug({ driverId, lat, lng }, 'Driver location buffered');
}

// All online cabs with a known GPS position — for the admin live map.
export async function listLiveDriverLocations() {
  const rows = await prisma.$queryRaw<Array<{
    id: string; full_name: string; vehicle_type: string | null; status: string;
    is_online: boolean; lat: number; lng: number;
  }>>`
    SELECT id, full_name, vehicle_type, status, is_online,
      ST_Y(current_location::geometry) as lat,
      ST_X(current_location::geometry) as lng
    FROM drivers
    WHERE is_online = true AND current_location IS NOT NULL
  `;
  return rows.map((r) => ({
    id: r.id, fullName: r.full_name, vehicleType: r.vehicle_type,
    status: r.status, isOnline: r.is_online, lat: r.lat, lng: r.lng,
  }));
}

export async function findNearbyDrivers(
  lat: number,
  lng: number,
  radiusKm: number,
  vehicleType?: string | null,
): Promise<NearbyDriver[]> {
  const vt = vehicleType ?? null;
  const drivers = await prisma.$queryRaw<NearbyDriver[]>`
    SELECT id, full_name, rating, vehicle_id,
      ST_Distance(current_location, ST_Point(${lng}, ${lat})::geography) as distance_m
    FROM drivers
    WHERE is_online = true
      AND status = 'active'
      AND kyc_status = 'approved'
      AND ${noExpiredDocSql('drivers.id')}
      -- Phase 2: no broadcasts without a valid face check.
      AND ${faceCheckOkSql('drivers')}
      AND current_location IS NOT NULL
      AND (${vt}::text IS NULL OR vehicle_type = ${vt})
      AND ST_DWithin(
        current_location,
        ST_Point(${lng}, ${lat})::geography,
        ${radiusKm * 1000}
      )
      -- Active-ride gate (next-ride queueing): block drivers on an active ride
      -- UNLESS they are FINISHING it — i.e. the ride is in_progress and the
      -- driver is within FINISHING_DISTANCE_KM (straight line) of its drop. A
      -- not-yet-started ('assigned') active ride never qualifies.
      AND NOT EXISTS (
        SELECT 1 FROM rides act
        WHERE act.driver_id = drivers.id
          AND act.queued_behind_ride_id IS NULL
          AND act.status IN ('assigned', 'in_progress')
          AND NOT (
            act.status = 'in_progress'
            AND ST_DWithin(
              drivers.current_location,
              act.drop_point,
              ${FINISHING_DISTANCE_KM * 1000}
            )
          )
      )
      -- At most one queued ride: block drivers who already hold one.
      AND NOT EXISTS (
        SELECT 1 FROM rides q
        WHERE q.driver_id = drivers.id
          AND q.status = 'assigned'
          AND q.queued_behind_ride_id IS NOT NULL
      )
      -- Active-rental gate: a driver on a rental (accepted → until drop OTP) is
      -- busy with a secondary service and must NOT receive normal broadcasts.
      -- Rentals are open-ended (no fixed drop), so there's no "finishing"
      -- exception — the driver frees up only when the rental completes.
      AND NOT EXISTS (
        SELECT 1 FROM rentals rt
        WHERE rt.driver_id = drivers.id
          AND rt.status IN ('assigned', 'in_progress')
      )
      -- Credit gate: at least one credit NOT already committed to an
      -- accepted/claimed ride that hasn't burned its credit yet (spareCredits).
      AND (
        SELECT COALESCE(SUM(cp.credits_remaining), 0) FROM credit_packs cp
        WHERE cp.driver_id = drivers.id
          AND cp.status = 'active'
          AND cp.credits_remaining > 0
          AND cp.expires_at > NOW()
      ) > (
        SELECT COUNT(*) FROM rides rr
        WHERE rr.driver_id = drivers.id
          AND rr.status IN ('assigned', 'in_progress')
          AND rr.credit_consumed = false
      )
    ORDER BY distance_m
    LIMIT 20
  `;
  return drivers;
}

// Count online, active, KYC-approved, available (no active ride) drivers by vehicle type.
export async function vehicleAvailability(
  lat: number,
  lng: number,
  radiusKm: number,
): Promise<Record<string, number>> {
  const rows = await prisma.$queryRaw<Array<{ vehicle_type: string | null; count: bigint }>>`
    SELECT vehicle_type, COUNT(*)::bigint as count
    FROM drivers
    WHERE is_online = true
      AND status = 'active'
      AND kyc_status = 'approved'
      AND ${noExpiredDocSql('drivers.id')}
      AND ${faceCheckOkSql('drivers')}
      AND current_location IS NOT NULL
      AND vehicle_type IS NOT NULL
      AND ST_DWithin(current_location, ST_Point(${lng}, ${lat})::geography, ${radiusKm * 1000})
      AND id NOT IN (
        SELECT driver_id FROM rides
        WHERE driver_id IS NOT NULL
          AND status IN ('assigned', 'in_progress')
      )
      -- Credit gate (same rule as spareCredits).
      AND (
        SELECT COALESCE(SUM(cp.credits_remaining), 0) FROM credit_packs cp
        WHERE cp.driver_id = drivers.id
          AND cp.status = 'active'
          AND cp.credits_remaining > 0
          AND cp.expires_at > NOW()
      ) > (
        SELECT COUNT(*) FROM rides rr
        WHERE rr.driver_id = drivers.id
          AND rr.status IN ('assigned', 'in_progress')
          AND rr.credit_consumed = false
      )
    GROUP BY vehicle_type
  `;
  const out: Record<string, number> = {};
  for (const r of rows) if (r.vehicle_type) out[r.vehicle_type] = Number(r.count);
  return out;
}

export async function setDriverOnlineStatus(
  driverId: string,
  isOnline: boolean,
): Promise<void> {
  await prisma.driver.update({
    where: { id: driverId },
    // Going online seeds the heartbeat immediately so there's never an
    // is_online=true / location_updated_at=NULL window the sweeper can't reason
    // about. Going offline clears it. While online, the 60s location flush keeps
    // it fresh (see locationBuffer.ts).
    data: { isOnline, locationUpdatedAt: isOnline ? new Date() : null },
  });
  // Order matters: flip the cached flag first so a ping landing right now is
  // rejected, then drop the buffered position so the next flush cannot use it.
  await setDriverOnlineCache(driverId, isOnline);
  if (!isOnline) await clearDriverPosition(driverId);
}

// Rides currently broadcasting that this driver has a pending offer for.
// No cap — every eligible pending offer is returned; the driver app renders
// this as a scrollable list. Soonest-expiring first, since those need action
// first.
export async function listDriverOffers(driverId: string) {
  // Safety net: a driver busy on a rental sees no broadcasts, even if offer
  // rows were created before they accepted the rental.
  const onRental = await prisma.rental.count({
    where: { driverId, status: { in: ['assigned', 'in_progress'] } },
  });
  if (onRental > 0) return [];
  // Phase 2: offers made before the face check ran out are hidden too.
  if (!(await hasValidFaceCheck(driverId))) return [];

  const offers = await prisma.rideOffer.findMany({
    where: { driverId, response: 'pending', ride: { status: 'broadcasting' } },
    include: {
      ride: {
        select: {
          id: true,
          type: true,
          status: true,
          pickupAddress: true,
          dropAddress: true,
          paxCount: true,
          capacity: true,
          price: true,
          isAc: true,
          vehicleType: true,
          escortRequired: true,
          escortCharge: true,
          escortName: true,
          distanceKm: true,
          broadcastExpiresAt: true,
          plannedStartTime: true,
          createdAt: true,
        },
      },
    },
    orderBy: { ride: { broadcastExpiresAt: 'asc' } },
  });
  if (offers.length === 0) return [];

  // Pickup coordinates so the app can show how far the driver is from each
  // pickup. Prisma can't select PostGIS geography columns, hence the raw query.
  const ids = offers.map((o) => o.ride.id);
  const coords = await prisma.$queryRaw<Array<{ id: string; pickup_lat: number; pickup_lng: number }>>`
    SELECT id,
           ST_Y(pickup_point::geometry) AS pickup_lat,
           ST_X(pickup_point::geometry) AS pickup_lng
    FROM rides
    WHERE id IN (${Prisma.join(ids)})
  `;
  const byId = new Map(coords.map((c) => [c.id, c]));

  // First pickup's scheduled time — the earliest stop (lowest seq) that has a
  // supervisor-set pickup time. Shown on the offer card so the driver knows
  // when the first employee expects to be collected.
  const firstPickups = await prisma.ridePax.findMany({
    where: { rideId: { in: ids }, scheduledPickupTime: { not: null } },
    orderBy: { seq: 'asc' },
    select: { rideId: true, scheduledPickupTime: true },
  });
  const firstPickupByRide = new Map<string, string>();
  for (const p of firstPickups) {
    if (!firstPickupByRide.has(p.rideId) && p.scheduledPickupTime) {
      firstPickupByRide.set(p.rideId, p.scheduledPickupTime);
    }
  }

  return offers.map((o) => ({
    ...o.ride,
    pickupLat: byId.get(o.ride.id)?.pickup_lat ?? null,
    pickupLng: byId.get(o.ride.id)?.pickup_lng ?? null,
    firstPickupTime: firstPickupByRide.get(o.ride.id) ?? null,
  }));
}

// Total count of pending offers for this driver — used to show "N available"
// on the Rides tab badge without re-deriving it from the (already uncapped)
// offers list on every render.
export async function countDriverOffers(driverId: string): Promise<number> {
  const onRental = await prisma.rental.count({
    where: { driverId, status: { in: ['assigned', 'in_progress'] } },
  });
  if (onRental > 0) return 0;
  if (!(await hasValidFaceCheck(driverId))) return 0;
  return prisma.rideOffer.count({
    where: { driverId, response: 'pending', ride: { status: 'broadcasting' } },
  });
}

/**
 * Nearby ONLINE cabs around a point, for the live booking-map overlay (the
 * "cars moving near the pickup" view like Rapido/Uber). Returns coordinates +
 * vehicle type + a coarse heading so the client can rotate the car icon.
 *
 * Deliberately lighter than findNearbyDrivers(): this is a visual availability
 * indicator, so it only requires online + active + approved + a GPS fix. It
 * intentionally does NOT apply the credit/active-ride/queued gates — the map is
 * showing "cabs in the area", not "who will get this exact broadcast".
 */
export interface NearbyCab {
  id: string;
  lat: number;
  lng: number;
  vehicleType: string | null;
  bearing: number | null; // degrees, 0 = north; null if unknown
}

export async function listNearbyCabs(
  lat: number,
  lng: number,
  radiusKm: number,
  vehicleType?: string | null,
): Promise<NearbyCab[]> {
  const vt = vehicleType ?? null;
  const rows = await prisma.$queryRaw<Array<{
    id: string; vehicle_type: string | null; lat: number; lng: number;
  }>>`
    SELECT id, vehicle_type,
      ST_Y(current_location::geometry) AS lat,
      ST_X(current_location::geometry) AS lng
    FROM drivers
    WHERE is_online = true
      AND status = 'active'
      AND kyc_status = 'approved'
      AND ${noExpiredDocSql('drivers.id')}
      AND current_location IS NOT NULL
      AND (${vt}::text IS NULL OR vehicle_type = ${vt})
      AND ST_DWithin(current_location, ST_Point(${lng}, ${lat})::geography, ${radiusKm * 1000})
    ORDER BY ST_Distance(current_location, ST_Point(${lng}, ${lat})::geography)
    LIMIT 25
  `;
  // bearing is derived client-side from consecutive polls (the car rotates
  // toward its direction of travel), so it isn't queried here.
  return rows.map((r) => ({
    id: r.id,
    lat: r.lat,
    lng: r.lng,
    vehicleType: r.vehicle_type,
    bearing: null,
  }));
}
