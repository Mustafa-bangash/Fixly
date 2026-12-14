import { randomUUID } from "node:crypto";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { assertPreBidMessagePrivacy } from "./preBidMessagePolicy.js";
import { bidLifecycleBlockReason, isRepairRequestId, lockEligibleBidProvider } from "./providerRequestEligibility.js";

const MAX_PROPOSAL_LENGTH = 1000;
const MAX_ETA_MINUTES = 2147483647;
const BID_FIELDS = new Set(["price", "note", "etaMinutes", "warrantyDays"]);

export function validateBid(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !BID_FIELDS.has(key))) {
    throw new AppError("Invalid bid fields.", 400);
  }

  const { price, note, etaMinutes, warrantyDays = 0 } = input;
  if (![0, 7, 15, 30, 60, 90].includes(warrantyDays)) throw new AppError("Invalid warranty duration.", 400);
  // DECIMAL(65,30) supports 35 whole digits. PKR quotes use up to two fractional digits.
  if (typeof price !== "string" || !/^(?:0|[1-9]\d{0,34})(?:\.\d{1,2})?$/.test(price) ||
      !/[1-9]/.test(price) || /\s/.test(price)) {
    throw new AppError("Price must be a positive PKR decimal string with up to two fractional digits.", 400);
  }

  const proposal = typeof note === "string" ? note.trim() : "";
  if (!proposal || proposal.length > MAX_PROPOSAL_LENGTH || proposal.includes("\u0000")) {
    throw new AppError("A proposal of 1 to 1000 characters is required.", 400);
  }
  assertPreBidMessagePrivacy(proposal);

  if (etaMinutes !== undefined &&
      (!Number.isInteger(etaMinutes) || etaMinutes < 1 || etaMinutes > MAX_ETA_MINUTES)) {
    throw new AppError("ETA must be a positive integer number of minutes.", 400);
  }
  return { price, note: proposal, etaMinutes: etaMinutes ?? null, warrantyDays };
}

export async function submitProviderBid({ userId, requestId, input, tokenVersion, expiresAt, bidId }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (!isRepairRequestId(requestId)) throw new AppError("Invalid repair request ID", 400);
  const { price, note, etaMinutes, warrantyDays } = validateBid(input);
  if (bidId !== undefined && !isRepairRequestId(bidId)) throw new AppError("Invalid bid ID", 400);

  return prisma.$transaction(async tx => {
    // Cancellation, booking guards and messaging take the request lock first.
    const [locked] = await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${requestId} FOR UPDATE`;
    if (!locked) throw new AppError("Repair request not found", 404);
    const request = await tx.repairRequest.findUnique({
      where: { id: requestId },
      select: {
        categoryId: true, status: true, biddingDeadline: true, isEmergency: true, serviceArea: true,
        job: { select: { id: true } },
        bids: { where: { status: "ACCEPTED" }, take: 1, select: { id: true } },
      },
    });

    const eligible = await lockEligibleBidProvider(tx, { providerId: userId, categoryId: request.categoryId, tokenVersion, isEmergency: request.isEmergency, serviceArea: request.serviceArea });
    if (!eligible) throw new AppError("You are not eligible to bid on this request.", 403);

    if (request.isEmergency && etaMinutes === null) throw new AppError("An estimated arrival time is required for emergency bids.", 400);

    const unavailable = "This request is no longer open for bidding.";
    if (bidLifecycleBlockReason({ ...request, assigned: Boolean(request.job) || request.bids.length > 0 })) {
      throw new AppError(unavailable, 409);
    }

    if (expiresAt !== undefined && expiresAt <= Date.now()) throw new AppError("Authentication required", 401);

    if (bidId !== undefined) {
      const [revised] = await tx.$queryRaw`
        UPDATE "Bid" SET "warrantyDays" = ${warrantyDays}, price = ${price}::numeric,
          note = ${note}, "etaMinutes" = ${etaMinutes}::integer
        WHERE id = ${bidId} AND "requestId" = ${requestId} AND "providerId" = ${userId}
          AND status = 'PENDING' AND EXISTS (SELECT 1 FROM "RepairRequest"
            WHERE id = ${requestId} AND "biddingDeadline" > clock_timestamp() AT TIME ZONE 'UTC')
        RETURNING *`;
      if (!revised) throw new AppError("Bid is unavailable for revision.", 409);
      return { ...revised, price: revised.price.toFixed() };
    }

    // Use a fresh PostgreSQL clock at insertion, including after any lock wait.
    // Prisma stores biddingDeadline as a timestamp without time zone in UTC.
    const [bid] = await tx.$queryRaw`
      WITH current_time_utc AS MATERIALIZED (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now)
      INSERT INTO "Bid" (id, "requestId", "providerId", price, "etaMinutes", note, "warrantyDays", status, "createdAt")
      SELECT ${randomUUID()}, request.id, ${userId}, ${price}::numeric, ${etaMinutes}::integer, ${note}, ${warrantyDays},
        'PENDING', current_time_utc.now
      FROM "RepairRequest" AS request CROSS JOIN current_time_utc
      WHERE request.id = ${requestId} AND request."biddingDeadline" > current_time_utc.now
      ON CONFLICT ("requestId", "providerId") WHERE status = 'PENDING' DO NOTHING
      RETURNING id, "requestId", "providerId", price, "etaMinutes", note, "warrantyDays", status, "createdAt"
    `;
    if (bid) return { ...bid, price: bid.price.toFixed() };

    const pending = await tx.bid.findFirst({
      where: { requestId, providerId: userId, status: "PENDING" },
      select: { id: true },
    });
    throw new AppError(pending ? "You already have an active bid for this request." : unavailable, 409);
  }, { isolationLevel: "ReadCommitted" });
}
