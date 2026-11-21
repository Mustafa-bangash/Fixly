import { randomUUID } from "node:crypto";
import { prisma } from "../../config/prisma.js";
import { postBrevoEmail } from "../../services/emailService.js";

async function sendNotice(email, message) {
  const response = await postBrevoEmail({
    sender: { email: process.env.BREVO_SENDER_EMAIL, name: process.env.BREVO_SENDER_NAME || "Fixly" },
    to: [{ email }],
    subject: "Update to your Fixly account",
    textContent: message,
  }, process.env.BREVO_API_KEY);
  if (!response.ok) throw new Error("Moderation email delivery failed");
}

export async function deliverCustomerModerationNotifications({
  db = prisma, send = sendNotice, now = () => new Date(),
} = {}) {
  for (let index = 0; index < 10; index++) {
    const token = randomUUID();
    const claimTime = now();
    const [row] = await db.$queryRaw`
      WITH pending AS (
        SELECT delivery."notificationId", customer.email, notice.payload->>'message' AS message
        FROM public."CustomerModerationDelivery" AS delivery
        JOIN public."Notification" AS notice ON notice.id = delivery."notificationId"
        JOIN public."User" AS customer ON customer.id = notice."userId" AND customer.role = 'CUSTOMER'
        WHERE delivery."deliveredAt" IS NULL AND delivery."nextAttemptAt" <= ${claimTime}
        ORDER BY delivery."nextAttemptAt", notice."createdAt", delivery."notificationId"
        LIMIT 1 FOR UPDATE OF delivery SKIP LOCKED
      )
      UPDATE public."CustomerModerationDelivery" AS delivery
      SET "claimToken" = ${token}, "attempts" = delivery.attempts + 1,
          "nextAttemptAt" = ${new Date(+claimTime + 120_000)}
      FROM pending WHERE delivery."notificationId" = pending."notificationId"
      RETURNING delivery."notificationId", delivery.attempts, pending.email, pending.message
    `;
    if (!row) return;
    const where = { notificationId: row.notificationId, claimToken: token };
    try {
      await send(row.email, row.message);
    } catch {
      const delayMinutes = Math.min(60, 2 ** Math.min(6, row.attempts - 1));
      await db.customerModerationDelivery.updateMany({
        where, data: { claimToken: null, nextAttemptAt: new Date(+now() + delayMinutes * 60_000) },
      });
      console.warn("Customer moderation email delivery deferred");
      continue;
    }
    await db.customerModerationDelivery.updateMany({
      where, data: { claimToken: null, deliveredAt: now() },
    });
  }
}

export function startCustomerModerationNotifications() {
  if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) return;
  let running = false;
  async function deliver() {
    if (running) return;
    running = true;
    try {
      await deliverCustomerModerationNotifications();
    } catch {
      console.error("Customer moderation notification worker failed");
    } finally {
      running = false;
    }
  }
  void deliver();
  setInterval(deliver, 60_000).unref();
}
