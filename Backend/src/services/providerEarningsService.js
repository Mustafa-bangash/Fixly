import { earningsDayStart, earningsMonth } from "./earningsCalendar.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";

const cents = value => BigInt(value.toFixed(2).replace(".", ""));
const decimal = value => `${value / 100n}.${String(value % 100n).padStart(2, "0")}`;

export async function providerEarnings({ userId, query }) {
  if (Object.keys(query).some(key => !["page", "status", "from", "to"].includes(key))) throw new AppError("Invalid filters.", 400);
  const page = Number(query.page ?? 1);
  const status = query.status ?? "all";
  if (query.page !== undefined && (typeof query.page !== "string" || !/^[1-9]\d{0,8}$/.test(query.page))) throw new AppError("Invalid page.", 400);
  if (!Number.isSafeInteger(page) || page < 1 || !["all", "confirmed", "pending", "disputed", "historical"].includes(status)) throw new AppError("Invalid page or status.", 400);
  const dates = ["from", "to"].map(key => {
    const value = query[key];
    if (value === undefined) return null;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new AppError("Invalid date.", 400);
    return earningsDayStart(value);
  });
  if (dates[0] && dates[1] && dates[0] > dates[1]) throw new AppError("Invalid date range.", 400);
  const jobs = await prisma.job.findMany({
    where: { providerId: userId, outcomeReportedAt: { not: null }, OR: [{ payment: null }, { payment: { method: "CASH" } }] },
    select: { id: true, confirmedAt: true, completedAt: true, outcomeReportedAt: true,
      acceptedBid: { select: { price: true } }, request: { select: { category: { select: { name: true } } } },
      payment: { select: { amount: true, status: true, cashManaged: true, paidAt: true, actions: true } } },
    orderBy: [{ outcomeReportedAt: "desc" }, { id: "desc" }],
  });
  const month = earningsMonth(new Date());
  let total = 0n, monthly = 0n, pending = 0n;
  const rows = jobs.map(job => {
    const payment = job.payment;
    const amount = payment?.amount ?? job.acceptedBid.price;
    const disputed = payment?.status === "DISPUTED" || payment?.actions.some(action => action.action === "dispute");
    const confirmed = payment?.cashManaged && payment.status === "PAID" && payment.paidAt &&
      ["CUSTOMER", "PROVIDER"].every(role => payment.actions.some(action => action.action === "confirm" && action.role === role && action.amount?.equals(amount)));
    const state = disputed ? "disputed" : confirmed ? "confirmed" : payment && !payment.cashManaged ? "historical" : "pending";
    if (state === "confirmed") {
      total += cents(amount);
      if (earningsMonth(payment.paidAt) === month) monthly += cents(amount);
    }
    if (state === "pending") pending += cents(amount);
    return { bookingId: job.id, service: job.request.category.name, originalAmount: job.acceptedBid.price.toFixed(2),
      amount: amount.toFixed(2), status: state, bookedAt: job.confirmedAt, completedAt: job.completedAt,
      outcomeAt: job.outcomeReportedAt, paidAt: payment?.paidAt ?? null };
  });
  const filtered = rows.filter(row => (status === "all" || row.status === status) &&
    (!dates[0] || row.outcomeAt >= dates[0]) && (!dates[1] || row.outcomeAt.getTime() < dates[1].getTime() + 86400000));
  return { summary: { total: decimal(total), monthly: decimal(monthly), pending: decimal(pending), month },
    payments: filtered.slice((page - 1) * 20, page * 20), page, pageSize: 20, total: filtered.length };
}
