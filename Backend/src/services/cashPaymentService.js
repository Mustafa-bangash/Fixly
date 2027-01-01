import { AppError } from "../utils/apperror.js";
import { withLockedBooking } from "./bookingService.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";

const fields = { propose: ["amount", "reason"], accept: [], reject: [], confirm: ["amount"], dispute: ["reason"] };
const conflict = message => { throw new AppError(message, 409); };

function command(body) {
  if (!body || typeof body.action !== "string" || !Object.hasOwn(fields, body.action) || !Number.isSafeInteger(body.version) || body.version < 0 ||
      Object.keys(body).some(key => !["action", "version", ...fields[body.action]].includes(key))) {
    throw new AppError("Invalid payment action or version.", 400);
  }
  const { action, version } = body;
  let amount = null, reason = null;
  if (fields[action].includes("amount")) {
    if (typeof body.amount !== "string" || !/^(0|[1-9]\d{0,34})(\.\d{1,2})?$/.test(body.amount)) {
      throw new AppError("Enter a PKR amount with up to two decimal places.", 400);
    }
    amount = body.amount.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  }
  if (fields[action].includes("reason")) {
    reason = typeof body.reason === "string" && body.reason.trim();
    if (!reason || reason.length > 500 || reason.includes("\0")) throw new AppError("Provide a reason of 1–500 characters.", 400);
  }
  return { action, version, amount, reason };
}

function snapshot(payment, originalAmount) {
  const history = (payment?.actions ?? []).map(({ action, role, reason, version, createdAt, amount }) =>
    ({ action, role, reason, version, createdAt, amount: amount?.toFixed() ?? null }));
  const latestRevision = history.findLast(e => ["propose", "accept", "reject"].includes(e.action));
  return {
    originalAmount, amount: payment?.amount.toFixed() ?? originalAmount,
    status: payment?.status === "PAID" ? "Paid" : "Not Paid",
    managed: payment?.cashManaged ?? true, version: history.length,
    proposal: latestRevision?.action === "propose" ? latestRevision : null,
    confirmations: history.filter(e => e.action === "confirm").map(e => e.role),
    history,
  };
}

export async function cashPayment(args, write = false) {
  const { bookingId, role, userId, query, tokenVersion, expiresAt } = args;
  if (!isRepairRequestId(bookingId) || Object.keys(query ?? {}).length) throw new AppError("Invalid payment request.", 400);
  const change = write ? command(args.input) : null;
  return withLockedBooking({ bookingId, role, userId, tokenVersion, expiresAt, allowCompleted: true, evaluateWarranty: write ? true : "READ", action: "Cash payment" },
    async (tx, job) => {
      if (!job.serviceOutcome || !job.outcomeReportedAt || !["IN_PROGRESS", "COMPLETED"].includes(job.status)) {
        conflict("Payment is available after the service outcome.");
      }
      if (role === "CUSTOMER") {
        const [user] = await tx.$queryRaw`SELECT "tokenVersion" FROM "User" WHERE id = ${userId}
          AND role = 'CUSTOMER' AND "isVerified" AND NOT "customerSuspended" FOR SHARE`;
        if (user?.tokenVersion !== tokenVersion || (expiresAt != null && expiresAt <= Date.now())) throw new AppError("Authentication required", 401);
      }
      const bid = await tx.bid.findUniqueOrThrow({ where: { id: job.acceptedBidId }, select: { price: true } });
      const original = bid.price.toFixed();
      const lookup = { where: { jobId: bookingId }, include: { actions: { orderBy: { version: "asc" } } } };
      let payment = await tx.payment.findUnique(lookup);
      if (payment && payment.method !== "CASH") conflict("This booking has a historical non-cash payment.");
      const state = snapshot(payment, original);
      // History retains resolved concerns too. Only an open dispute warrants a warning.
      async function response(record, replayed) {
        const payment = snapshot(record, original);
        const result = { payment, ...(replayed !== undefined && { replayed }) };
        if (role === "PROVIDER") {
          result.paymentConcernOpen = Boolean(await tx.dispute.findFirst({
            where: { jobId: bookingId, kind: { in: ["CUSTOMER_PAYMENT_CONCERN", "PROVIDER_PAYMENT_CONCERN"] },
              status: { not: "RESOLVED" } },
            select: { id: true },
          }));
          result.paymentSettled = !result.paymentConcernOpen && payment.managed && payment.status === "Paid" &&
            Boolean(record?.paidAt) && ["CUSTOMER", "PROVIDER"].every(actor =>
              payment.history.some(event => event.action === "confirm" && event.role === actor && event.amount === payment.amount));
        }
        return result;
      }
      if (!change) return response(payment);
      const { action, version, reason, amount } = change;
      if (version !== state.version) {
        const prior = state.history[version];
        if (prior?.role === role && prior.action === action && prior.amount === amount && prior.reason === reason) {
          return response(payment, true);
        }
        conflict("Payment changed. Review the latest amount and try again.");
      }
      if (action !== "dispute" && (!state.managed || state.status === "Paid")) conflict("This payment record is locked.");
      if (action === "propose" && (state.proposal || state.confirmations.length)) conflict("The amount is locked.");
      if (["accept", "reject"].includes(action) && (!state.proposal || state.proposal.role === role)) conflict("Only the other participant can decide a pending proposal.");
      if (action === "confirm" && (amount !== state.amount || state.proposal || state.confirmations.includes(role))) conflict("Review the payable amount and confirmation progress.");
      if (!payment) payment = await tx.payment.create({ data: { jobId: bookingId, amount: original, method: "CASH", cashManaged: true } });
      if (action === "dispute") {
        const kind = role + "_PAYMENT_CONCERN";
        if (state.history.some(e => e.action === action && e.role === role)) conflict("Your disagreement is already recorded.");
        await tx.dispute.create({ data: { kind, jobId: bookingId, raisedById: userId, reason } });
      }
      if (action === "accept" || (action === "confirm" && state.confirmations.length === 1)) {
        const data = action === "accept" ? { amount: state.proposal.amount } : { status: "PAID", paidAt: new Date() };
        await tx.payment.update({ where: { id: payment.id }, data });
      }
      await tx.cashPaymentAction.create({ data: { paymentId: payment.id, role, ...change } });
      return response(await tx.payment.findUniqueOrThrow(lookup), false);
    });
}
