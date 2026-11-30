import { randomUUID } from "node:crypto";
import { postBrevoEmail } from "../../services/emailService.js";

const messages = {
  provider: "Your Fixly service provider account status has changed.",
  customer: "An account update may affect one or more of your Fixly bookings. Check your booking details for the current status.",
  staff: "An emergency provider account action affected active bookings. Review the case in Admin emergency follow-ups.",
};

async function sendNotice({ email, audience, commandId, providerId, state, deliveryId }) {
  let message = messages[audience];
  if (audience === "provider") message += " The resulting status was " + state.toLowerCase() + ".";
  if (audience === "staff") message += " Provider: " + providerId + ". Moderation event: " + commandId + ".";
  const response = await postBrevoEmail({
    sender: { email: process.env.BREVO_SENDER_EMAIL, name: process.env.BREVO_SENDER_NAME || "Fixly" },
    to: [{ email }],
    subject: "Fixly account or booking update",
    textContent: message,
    headers: { idempotencyKey: deliveryId },
  }, process.env.BREVO_API_KEY);
  if (response.ok) return;
  if (response.status === 400 && (await response.json()).code === "duplicate_parameter") return;
  throw new Error("Moderation email delivery failed");
}

export async function deliverProviderModerationNotifications({ db, send = sendNotice }) {
  for (let index = 0; index < 10; index++) {
    const token = randomUUID();
    const { rows: [{ notice }] } = await db.query(
      "SELECT public.fixly_claim_provider_notice($1) AS notice", [token],
    );
    if (!notice) return;
    if (notice.suppressed) continue;
    let sent = false;
    try {
      await send(notice);
      sent = true;
    } catch {
      console.error("Provider moderation notice delivery failed", { deliveryId: notice.deliveryId, attempts: notice.attempts });
    }
    const { rows: [{ acknowledged }] } = await db.query(
      "SELECT public.fixly_finish_provider_notice($1,$2,$3) AS acknowledged", [notice.deliveryId, token, sent],
    );
    if (!acknowledged) console.error("Provider moderation notice claim expired", { deliveryId: notice.deliveryId });
  }
}

export function startProviderModerationNotifications(db) {
  if (!db || !process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) return;
  let running = false;
  async function deliver() {
    if (running) return;
    running = true;
    try {
      await deliverProviderModerationNotifications({ db });
    } catch {
      console.error("Provider moderation notification worker failed");
    } finally {
      running = false;
    }
  }
  void deliver();
  setInterval(deliver, 60_000).unref();
}
