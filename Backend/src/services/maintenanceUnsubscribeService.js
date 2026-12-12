import { prisma } from '../config/prisma.js';
import { verifyUnsubscribeToken } from './maintenanceEmailPolicy.js';
import { AppError } from '../utils/apperror.js';
export async function unsubscribeMaintenanceEmail(token, { client = prisma, secret = process.env.MAINTENANCE_UNSUBSCRIBE_SECRET } = {}) {
  const id = verifyUnsubscribeToken(token, secret);
  if (!id) throw new AppError('Unsubscribe link unavailable.', 404);
  return client.$transaction(async tx => {
    const row = await tx.maintenanceEmailDispatch.findUnique({ where: { id }, include: { delivery: { include: { cycle: true } } } });
    if (!row) throw new AppError('Unsubscribe link unavailable.', 404);
    const { customerId, kind } = row.delivery.cycle;
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${customerId} FOR UPDATE`;
    const preference = await tx.maintenancePreference.findUnique({ where: { customerId_kind: { customerId, kind } } });
    // A token is scoped to its consent generation: old email links cannot undo a later explicit opt-in.
    if (preference?.email && +preference.emailConsentAt === +row.delivery.emailConsentAt) {
      await tx.maintenancePreference.update({ where: { customerId_kind: { customerId, kind } }, data: { email: false, emailConsentAt: null } });
      await tx.maintenanceDelivery.updateMany({ where: { cycle: { customerId, kind }, emailState: 'PREPARED' }, data: { emailState: 'CANCELLED' } });
      if (!preference.inApp) await tx.maintenanceCycle.updateMany({ where: { customerId, kind, followUpStatus: 'PENDING' }, data: { followUpStatus: 'SUPPRESSED' } });
      await tx.maintenanceEmailDispatch.updateMany({ where: { state: 'READY', delivery: { cycle: { customerId, kind } } }, data: { state: 'CANCELLED' } });
    }
    return { unsubscribed: true };
  });
}
