import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { isRepairRequestId, lockEligibleBidProvider } from "./providerRequestEligibility.js";

import { journeyPreviewEnabled } from "./journeyPreview.js";

const jobSummary = { id: true, status: true, confirmedAt: true };
const conflict = "This request already has a selection or booking conflict.";

function outcome(requestId, bidId, { id, status, confirmedAt }, replayed) {
  return {
    replayed,
    request: { id: requestId, status: "CONFIRMED" },
    acceptedBid: { id: bidId, status: "ACCEPTED" },
    job: { id, status, confirmedAt },
  };
}

export async function acceptCustomerBid({ userId, requestId, bidId, input, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (!isRepairRequestId(requestId) || !isRepairRequestId(bidId)) {
    throw new AppError("Invalid repair request or bid ID.", 400);
  }
  if (Object.keys(query).length || (input !== undefined &&
      (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length))) {
    throw new AppError("Bid acceptance does not take any request fields.", 400);
  }

  try {
    return await prisma.$transaction(async tx => {
      const [owned] = await tx.$queryRaw`SELECT id FROM "RepairRequest"
        WHERE id = ${requestId} AND "customerId" = ${userId} FOR UPDATE`;
      if (!owned) throw new AppError("Repair request not found", 404);

      const request = await tx.repairRequest.findUnique({
        where: { id: requestId },
        select: {
          customerId: true, categoryId: true, status: true, biddingDeadline: true, isEmergency: true,
          job: { select: { ...jobSummary, acceptedBidId: true, customerId: true, providerId: true } },
          bids: { where: { status: "ACCEPTED" }, take: 2, select: { id: true } },
        },
      });
      const bid = await tx.bid.findFirst({
        where: { id: bidId, requestId },
        select: { status: true, providerId: true, warrantyDays: true },
      });
      if (!bid) throw new AppError("Bid not found", 404);

      const { job, bids } = request;
      if (job || bids.length) {
        if (job?.acceptedBidId === bidId && job.customerId === request.customerId &&
            job.providerId === bid.providerId && job.status === "CONFIRMED" &&
            request.status === "CONFIRMED" && bid.status === "ACCEPTED" &&
            bids.length === 1 && bids[0].id === bidId) {
          const pending = await tx.bid.findFirst({
            where: { requestId, status: "PENDING" }, select: { id: true },
          });
          if (!pending) return outcome(requestId, bidId, job, true);
        }
        throw new AppError(conflict, 409);
      }

      if (!["OPEN", "BIDDING_CLOSED"].includes(request.status) || request.biddingDeadline === null) {
        throw new AppError("This request can no longer accept offers.", 409);
      }
      if (bid.status !== "PENDING") throw new AppError("This bid is no longer available for selection.", 409);

      // Independent legacy foreign keys can link this request's bids to another Job.
      const linkedJob = await tx.job.findFirst({
        where: { acceptedBid: { requestId } },
        select: { id: true },
      });
      if (linkedJob) throw new AppError(conflict, 409);

      if (!await lockEligibleBidProvider(tx, { providerId: bid.providerId, categoryId: request.categoryId, isEmergency: request.isEmergency, existingBid: true })) {
        throw new AppError("This provider is no longer eligible for this request.", 409);
      }

      const updated = await tx.bid.updateMany({
        where: { id: bidId, requestId, providerId: bid.providerId, status: "PENDING" },
        data: { status: "ACCEPTED" },
      });
      if (updated.count !== 1) throw new AppError(conflict, 409);
      await tx.bid.updateMany({
        where: { requestId, status: "PENDING" },
        data: { status: "REJECTED" },
      });
      const newJob = await tx.job.create({
        data: {
          requestId, acceptedBidId: bidId, customerId: request.customerId, providerId: bid.providerId,
          warrantyDays: bid.warrantyDays,
          status: "CONFIRMED", journeyStage: journeyPreviewEnabled() ? "CONFIRMED" : null,
        },
        select: jobSummary,
      });
      await tx.repairRequest.update({
        where: { id: requestId }, data: { status: "CONFIRMED" }, select: { id: true },
      });
      return outcome(requestId, bidId, newJob, false);
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (error?.code === "P2002") throw new AppError(conflict, 409);
    if (error?.code === "P2034") throw new AppError("Selection was interrupted. Please retry.", 409);
    throw error;
  }
}
