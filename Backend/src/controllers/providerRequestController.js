import { prisma } from "../config/prisma.js";
import { listProviderRepairRequests, getProviderRepairRequest } from "../services/providerRequestService.js";
import { AppError } from "../utils/apperror.js";
import { submitProviderBid } from "../services/providerBidService.js";
import { listProviderBids, getProviderBid } from "../services/providerBidReadService.js";

async function discoveryStillAuthorized(req) {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { role: true, isVerified: true, tokenVersion: true, providerModerationState: true },
  });
  return user?.role === "PROVIDER" && user.isVerified && user.tokenVersion === req.authSession.tokenVersion &&
    user.providerModerationState === "ACTIVE" &&
    (req.authSession.expiresAt === undefined || req.authSession.expiresAt > Date.now());
}

export async function listProviderRepairRequestsController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const result = await listProviderRepairRequests({
      userId: req.user.id,
      query: req.query,
    });
    if ((result.requests.length || result.categories?.length) && !await discoveryStillAuthorized(req)) {
      throw new AppError("Provider discovery is unavailable", 403);
    }
    return res.status(200).json(result);
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getProviderRepairRequestController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const result = await getProviderRepairRequest({
      userId: req.user.id, requestId: req.params.requestId, query: req.query,
    });
    if (!await discoveryStillAuthorized(req)) throw new AppError("Repair request not found", 404);
    return res.status(200).json(result);
  } catch (error) {
    return handleError(res, error);
  }
}

export async function submitProviderBidController(req, res) {
  try {
    const bid = await submitProviderBid({
      userId: req.user.id,
      requestId: req.params.requestId,
      input: req.body,
      bidId: req.params.bidId,
      tokenVersion: req.authSession?.tokenVersion,
      expiresAt: req.authSession?.expiresAt,
    });
    return res.status(req.params.bidId ? 200 : 201).json({ bid });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function listProviderBidsController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    return res.status(200).json(await listProviderBids({ userId: req.user.id, query: req.query }));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getProviderBidController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    return res.status(200).json(await getProviderBid({
      userId: req.user.id, bidId: req.params.bidId, query: req.query,
    }));
  } catch (error) {
    return handleError(res, error);
  }
}

function handleError(res, error) {
  if (error instanceof AppError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Provider request controller error", {
    code: /^P[0-9]{4}$/.test(error?.code) ? error.code : undefined,
  });
  return res.status(500).json({ message: "Something went wrong. Please try again." });
}
