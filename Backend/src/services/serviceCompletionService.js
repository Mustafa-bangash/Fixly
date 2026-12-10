import { AppError } from "../utils/apperror.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";
import { transitionTime, withLockedBooking } from "./bookingService.js";

export function serviceOutcomeResult(job, request, replayed, completionConcernOpen) {
  return { replayed, booking: {
    id: job.id, status: job.status, journeyStage: job.journeyStage, completedAt: job.completedAt,
    serviceOutcome: job.serviceOutcome, outcomeReportedAt: job.outcomeReportedAt, completionConcernOpen,
    request: { id: request.id, status: request.status },
  } };
}

export const confirmCompletion = args => decideCompletion(args, false);
export const raiseCompletionConcern = args => decideCompletion(args, true);

async function decideCompletion({ userId, bookingId, input, query, session }, raiseConcern) {
  if (!isRepairRequestId(bookingId) || Object.keys(query ?? {}).length ||
      (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input)))) {
    throw new AppError("Invalid completion request.", 400);
  }
  const { reason, description } = input ?? {};
  if (raiseConcern && (Object.keys(input ?? {}).some(key => !["reason", "description"].includes(key)) ||
      typeof reason !== "string" || !reason.trim() || reason.trim().length > 120 || reason.includes("\0") ||
      (description !== undefined && (typeof description !== "string" || description.trim().length > 1000 ||
        description.includes("\0"))))) {
    throw new AppError("Provide a reason of 1–120 characters and an optional description of up to 1000 characters.", 400);
  }
  if (!raiseConcern && Object.keys(input ?? {}).length) throw new AppError("Confirmation takes no request fields.", 400);

  return withLockedBooking({ userId, bookingId, role: "CUSTOMER", action: "Service completion", allowCompleted: true, evaluateWarranty: true },
    async (tx, job, request) => {
      const [customer] = await tx.$queryRaw`
        SELECT "tokenVersion" FROM "User" WHERE id = ${userId}
          AND role = 'CUSTOMER' AND "isVerified" AND NOT "customerSuspended" FOR SHARE`;
      if (!customer || customer.tokenVersion !== session?.tokenVersion ||
          (session.expiresAt != null && session.expiresAt <= Date.now())) {
        throw new AppError("Authentication required", 401);
      }
      const evidence = job.serviceOutcome && await tx.repairEvidence.findFirst({
        where: { jobId: job.id, stage: "AFTER", state: "FINALIZED", finalizedAt: job.outcomeReportedAt },
        select: { id: true },
      });
      if (!evidence) throw new AppError("Wait for the provider to submit the service outcome.", 409);
      const kind = "SERVICE_COMPLETION_CONCERN";
      const concern = await tx.dispute.findUnique({ where: { jobId_kind: { jobId: job.id, kind } } });
      if (job.status === "COMPLETED") {
        if (raiseConcern) throw new AppError("This booking is already completed.", 409);
        return serviceOutcomeResult(job, request, true, false);
      }
      const open = Boolean(concern && concern.status !== "RESOLVED");
      if (raiseConcern) {
        const details = { reason: reason.trim(), description: description?.trim() || null };
        if (concern) {
          if (concern.reason !== details.reason || concern.description !== details.description) {
            throw new AppError("A concern has already been recorded for this booking.", 409);
          }
          return serviceOutcomeResult(job, request, true, open);
        }
        await tx.dispute.create({ data: {
          jobId: job.id, raisedById: userId, kind, ...details,
          createdAt: await transitionTime(tx, job.outcomeReportedAt),
        } });
        return serviceOutcomeResult(job, request, false, true);
      }
      if (open) throw new AppError("Completion is blocked while the concern is open.", 409);
      const completedAt = await transitionTime(tx, job.outcomeReportedAt);
      await tx.job.update({ where: { id: job.id }, data: { status: "COMPLETED", completedAt } });
      await tx.repairRequest.update({ where: { id: request.id }, data: { status: "COMPLETED" } });
      return serviceOutcomeResult({ ...job, completedAt, status: "COMPLETED" },
        { ...request, status: "COMPLETED" }, false, false);
    });
}
