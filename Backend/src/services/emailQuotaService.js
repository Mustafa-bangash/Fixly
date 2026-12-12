import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { brevoRequest } from './brevoTransport.js';
import { DAY, quotaAllows, remainingProviderQuota } from './maintenanceEmailPolicy.js';

let unsafeUntil = 0;
export async function markAccountingUnsafe(client = prisma) {
  unsafeUntil = Date.now() + DAY;
  try { await client.emailQuotaSafety.updateMany({ where: { id: 'brevo', safeAfter: { lt: new Date(unsafeUntil) } }, data: { safeAfter: new Date(unsafeUntil) } }); }
  catch { /* Essential delivery must remain available during an accounting outage. */ }
}
export async function reserveEssentialUsage(units, client = prisma) {
  try {
    return await client.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(671245,2)::text`;
      if (unsafeUntil > Date.now()) await tx.emailQuotaSafety.updateMany({ where: { id: 'brevo', safeAfter: { lt: new Date(unsafeUntil) } }, data: { safeAfter: new Date(unsafeUntil) } });
      return tx.emailUsage.create({ data: { id: randomUUID(), kind: 'ESSENTIAL', units } });
    }, { timeout: 5000, maxWait: 1000 });
  } catch { await markAccountingUnsafe(client); return null; }
}
export async function finishUsage(id, state, client = prisma) {
  if (!id) return;
  try { await client.emailUsage.update({ where: { id }, data: { state } }); }
  catch { await markAccountingUnsafe(client); }
}
export async function reserveReminderUsage(dispatchId, config, now, client = prisma, request = brevoRequest) {
  return client.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(671245,2)::text`;
    const safety = await tx.emailQuotaSafety.findUnique({ where: { id: 'brevo' } });
    if (!safety || +safety.safeAfter > +now || unsafeUntil > +now) return null;
    const response = await request('/account');
    if (!response.ok) return null;
    let remaining;
    try { remaining = remainingProviderQuota(await response.json()); } catch { return null; }
    const rows = await tx.emailUsage.findMany({ where: { createdAt: { gte: new Date(+now - DAY) } } });
    const total = rows.reduce((n, r) => n + r.units, 0);
    const reminders = rows.filter(r => r.kind === 'MAINTENANCE').reduce((n, r) => n + r.units, 0);
    // Accepted asynchronous campaigns and ambiguous sends may not yet appear in provider credits.
    const pending = await tx.emailUsage.aggregate({ where: { OR: [
      { state: { in: ['RESERVED','UNKNOWN'] } },
      { kind: 'MAINTENANCE', dispatch: { state: { in: ['ACCEPTED','UNKNOWN','IN_FLIGHT'] } } },
    ] }, _sum: { units: true } });
    if (!quotaAllows({ total, reminders, remaining, pending: pending._sum.units ?? 0, limit: config.limit, reserve: config.reserve })) return null;
    return tx.emailUsage.create({ data: { id: randomUUID(), kind: 'MAINTENANCE', units: 1, dispatchId, createdAt: now } });
  }, { timeout: 20000 });
}
