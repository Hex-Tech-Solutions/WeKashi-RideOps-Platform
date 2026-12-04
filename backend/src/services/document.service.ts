import fs from 'fs';
import path from 'path';
import { prisma } from '../lib/prisma';
import { UPLOAD_DIR } from '../lib/storage';
import { NotFoundError, ForbiddenError, ValidationError } from '../types';
import { DOC_TYPE_RULES, replaceBlockedReason } from '../lib/documentTypes';
import { recomputeKycStatus, grantBonusIfKycApproved } from './kyc.service';
import { logger } from '../lib/logger';
import { notifyDocumentRejected, notifyKycApproved } from './driverNotice.service';
import { JOINING_BONUS_CREDITS } from '../lib/creditPacks';
import { listAwaitingDocs } from '../lib/awaitingDocs';

/**
 * Check, before the file is stored, that the driver may upload a new version
 * of this type. Throws a ValidationError explaining why not.
 */
export async function assertCanUploadDocument(driverId: string, type: string): Promise<void> {
  const latest = await prisma.driverDocument.findFirst({
    where: { driverId, type },
    orderBy: { createdAt: 'desc' },
    select: { status: true, expiry: true },
  });
  const reason = replaceBlockedReason(latest, DOC_TYPE_RULES[type]?.label ?? 'document');
  if (reason) throw new ValidationError(reason);
}

export async function addDriverDocument(
  driverId: string,
  input: { type: string; fileUrl: string; number?: string; expiry?: Date },
) {
  return prisma.driverDocument.create({
    data: {
      driverId,
      type: input.type,
      fileUrl: input.fileUrl,
      number: input.number,
      expiry: input.expiry,
    },
  });
}

export async function listDriverDocuments(driverId: string) {
  return prisma.driverDocument.findMany({ where: { driverId }, orderBy: { createdAt: 'desc' } });
}

export async function deleteDriverDocument(id: string, driverId: string) {
  const doc = await prisma.driverDocument.findUnique({ where: { id } });
  if (!doc || doc.driverId !== driverId) throw new NotFoundError('Document not found');
  // Only an upload the vendor hasn't reviewed yet can be withdrawn. Verified and
  // rejected documents are kept so the vendor always has the record.
  if (doc.status !== 'pending') {
    throw new ValidationError('Reviewed documents cannot be deleted.');
  }
  await prisma.driverDocument.delete({ where: { id } });
  // Best-effort file cleanup (local dev only)
  const filename = path.basename(doc.fileUrl);
  fs.promises.unlink(path.join(UPLOAD_DIR, filename)).catch(() => undefined);
}

export async function listDocumentsForVendor(driverId: string, vendorId?: string) {
  const driver = await prisma.driver.findUnique({ where: { id: driverId } });
  if (!driver) throw new NotFoundError('Driver not found');
  if (vendorId && driver.vendorId !== vendorId) throw new ForbiddenError('Access denied');
  return prisma.driverDocument.findMany({ where: { driverId }, orderBy: { createdAt: 'desc' } });
}

export async function setDocumentStatus(
  docId: string,
  status: 'pending' | 'verified' | 'rejected',
  reviewedBy: string,
  rejectionNote?: string,
  vendorId?: string,
) {
  const doc = await prisma.driverDocument.findUnique({ where: { id: docId }, include: { driver: true } });
  if (!doc) throw new NotFoundError('Document not found');
  if (vendorId && doc.driver.vendorId !== vendorId) throw new ForbiddenError('Access denied');

  // Review rules:
  //   pending  -> verified | rejected
  //   verified -> rejected (a problem found later)
  //   rejected -> nothing. A rejected file is final; the driver must upload a
  //               new document, which starts again as pending.
  if (doc.status === 'rejected') {
    throw new ValidationError('This document was rejected. The driver must upload a new one for review.');
  }
  if (status === doc.status) {
    throw new ValidationError(`This document is already ${status}.`);
  }
  if (status === 'pending') {
    throw new ValidationError('A reviewed document cannot be moved back to pending.');
  }

  // Only the driver's latest upload of each type can be reviewed — older
  // copies are history once a replacement has been uploaded.
  const newer = await prisma.driverDocument.count({
    where: { driverId: doc.driverId, type: doc.type, createdAt: { gt: doc.createdAt } },
  });
  if (newer > 0) {
    throw new ValidationError('A newer version of this document has been uploaded. Review that one instead.');
  }

  // Store the review and the resulting KYC status together (#1).
  const { updated, kyc } = await prisma.$transaction(async (tx) => {
    const updated = await tx.driverDocument.update({
      where: { id: docId },
      data: {
        status,
        reviewedBy,
        reviewedAt: new Date(),
        rejectionNote: status === 'rejected' ? (rejectionNote ?? null) : null,
      },
    });
    const kyc = await recomputeKycStatus(doc.driverId, tx);
    return { updated, kyc };
  });
  // Joining bonus is granted only once KYC is approved (once per person).
  // A failure here must not undo the review that was just saved.
  const bonus = await grantBonusIfKycApproved(doc.driverId, kyc).catch((err) => {
    logger.error({ err, driverId: doc.driverId }, 'Joining bonus grant after KYC approval failed');
    return 'skipped' as const;
  });
  // KYC just became approved (first time, or again after a rejection/expiry):
  // tell the driver, and mention the credits when the bonus was added.
  if (kyc.from !== 'approved' && kyc.to === 'approved') {
    void notifyKycApproved(doc.driverId, bonus === 'granted' ? JOINING_BONUS_CREDITS : 0);
  }
  // Rejected (incl. a renewal upload): KYC is now rejected; tell the driver to
  // upload a new copy. Best-effort, never blocks the review.
  if (status === 'rejected') {
    void notifyDocumentRejected(doc.driverId, doc.type, rejectionNote);
  }
  return updated;
}

// Count pending documents per vendor — used for approval badge in vendor nav
export async function countPendingDocsForVendor(vendorId: string): Promise<number> {
  // Same rule as the Drivers tab: uploads superseded by a newer reviewed upload don't count.
  return (await listAwaitingDocs({ vendorId })).length;
}
