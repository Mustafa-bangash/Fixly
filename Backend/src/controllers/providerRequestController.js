import { listProviderRepairRequests, getProviderRepairRequest } from "../services/providerRequestService.js";
import { AppError } from "../utils/apperror.js";
import { submitProviderBid } from "../services/providerBidService.js";
import { listProviderBids, getProviderBid } from "../services/providerBidReadService.js";

export async function listProviderRepairRequestsController(req, res) {
  try {
    return res.status(200).json(await listProviderRepairRequests({
      userId: req.user.id,
      query: req.query,
    }));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getProviderRepairRequestController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    return res.status(200).json(await getProviderRepairRequest({
      userId: req.user.id, requestId: req.params.requestId, query: req.query,
    }));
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
    });
    return res.status(201).json({ bid });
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
