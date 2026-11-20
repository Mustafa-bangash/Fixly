import { randomUUID } from "node:crypto";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { assertPreBidMessagePrivacy } from "./preBidMessagePolicy.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";

const MAX_PROPOSAL_LENGTH = 1000;
const MAX_ETA_MINUTES = 2147483647;
const BID_FIELDS = new Set(["price", "note", "etaMinutes"]);

function validateBid(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !BID_FIELDS.has(key))) {
    throw new AppError("Invalid bid fields.", 400);
  }

  const { price, note, etaMinutes } = input;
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
  return { price, note: proposal, etaMinutes: etaMinutes ?? null };
}

export async function submitProviderBid({ userId, requestId, input }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (!isRepairRequestId(requestId)) throw new AppError("Invalid repair request ID", 400);
  const { price, note, etaMinutes } = validateBid(input);
  const relaxedVerification = process.env.PROVIDER_BID_VERIFICATION_REQUIRED === "false";

  return prisma.$transaction(async tx => {
    // Cancellation, booking guards and messaging take the request lock first.
    const [locked] = await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${requestId} FOR UPDATE`;
    if (!locked) throw new AppError("Repair request not found", 404);
    const request = await tx.repairRequest.findUnique({
      where: { id: requestId },
      select: {
        categoryId: true, status: true, biddingDeadline: true,
        job: { select: { id: true } },
        bids: { where: { status: "ACCEPTED" }, take: 1, select: { id: true } },
      },
    });

    // Hold shared locks on eligibility records through commit so revocation
    // either takes effect before this check or waits until the bid is recorded.
    const [eligible] = await tx.$queryRaw`
      SELECT profile."userId" FROM "User" AS account
      JOIN "ProviderProfile" AS profile ON profile."userId" = account.id
      JOIN "ProviderSkill" AS skill ON skill."providerId" = profile."userId"
      WHERE account.id = ${userId} AND account.role = 'PROVIDER' AND account."isVerified"
        AND skill."categoryId" = ${request.categoryId}
        AND (profile."isVerified" OR ${relaxedVerification})
        AND (skill."verificationStatus" = 'APPROVED'
          OR (${relaxedVerification} AND skill."verificationStatus" = 'PENDING'))
      FOR SHARE OF account, profile, skill
    `;
    if (!eligible) throw new AppError("You are not eligible to bid on this request.", 403);

    const unavailable = "This request is no longer open for bidding.";
    if (request.status !== "OPEN" || request.biddingDeadline === null || request.job || request.bids.length) {
      throw new AppError(unavailable, 409);
    }

    // Use a fresh PostgreSQL clock at insertion, including after any lock wait.
    // Prisma stores biddingDeadline as a timestamp without time zone in UTC.
    const [bid] = await tx.$queryRaw`
      WITH current_time_utc AS MATERIALIZED (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now)
      INSERT INTO "Bid" (id, "requestId", "providerId", price, "etaMinutes", note, status, "createdAt")
      SELECT ${randomUUID()}, request.id, ${userId}, ${price}::numeric, ${etaMinutes}::integer, ${note},
        'PENDING', current_time_utc.now
      FROM "RepairRequest" AS request CROSS JOIN current_time_utc
      WHERE request.id = ${requestId} AND request."biddingDeadline" > current_time_utc.now
      ON CONFLICT ("requestId", "providerId") WHERE status = 'PENDING' DO NOTHING
      RETURNING id, "requestId", "providerId", price, "etaMinutes", note, status, "createdAt"
    `;
    if (bid) return { ...bid, price: bid.price.toFixed() };

    const pending = await tx.bid.findFirst({
      where: { requestId, providerId: userId, status: "PENDING" },
      select: { id: true },
    });
    throw new AppError(pending ? "You already have an active bid for this request." : unavailable, 409);
  }, { isolationLevel: "ReadCommitted" });
}
