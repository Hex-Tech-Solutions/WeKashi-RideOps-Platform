/**
 * Documents that genuinely await a vendor's review.
 *
 * A driver can upload the same document type more than once. When a NEWER upload
 * of that type has already been reviewed (verified or rejected), an older upload
 * that is still "pending" is superseded: KYC ignores it and nobody needs to review
 * it. Counting it made approved drivers show phantom "docs to review".
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';

export interface AwaitingDoc {
  driverId: string;
  type: string;
  /** true when the driver already has a verified copy of this type (a renewal). */
  renewal: boolean;
}

export async function listAwaitingDocs(opts: { driverIds?: string[]; vendorId?: string }): Promise<AwaitingDoc[]> {
  // An explicit but empty driver list means "none", not "everyone".
  if (opts.driverIds && opts.driverIds.length === 0) return [];
  const vendorFilter = opts.vendorId
    ? Prisma.sql`AND dr.vendor_id::text = ${opts.vendorId}`
    : Prisma.empty;
  const driverFilter = opts.driverIds
    ? Prisma.sql`AND d.driver_id::text IN (${Prisma.join(opts.driverIds)})`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<Array<{ driver_id: string; type: string; renewal: boolean }>>`
    SELECT d.driver_id::text AS driver_id,
           d.type,
           EXISTS (
             SELECT 1 FROM driver_documents v
             WHERE v.driver_id::text = d.driver_id::text AND v.type = d.type AND v.status = 'verified'
           ) AS renewal
    FROM driver_documents d
    JOIN drivers dr ON dr.id::text = d.driver_id::text
    WHERE d.status = 'pending'
      AND dr.status::text NOT IN ('removed', 'rejected')
      ${vendorFilter}
      ${driverFilter}
      AND NOT EXISTS (
        SELECT 1 FROM driver_documents r
        WHERE r.driver_id::text = d.driver_id::text
          AND r.type = d.type
          AND r.status IN ('verified', 'rejected')
          AND r.created_at > d.created_at
      )
  `;
  return rows.map((r) => ({ driverId: r.driver_id, type: r.type, renewal: r.renewal }));
}
