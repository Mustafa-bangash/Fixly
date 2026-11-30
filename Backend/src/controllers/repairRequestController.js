
import {
  getMyRepairRequestOffers,
  listMyRepairRequests,
  getMyRepairRequest,
  createRepairRequestDraft,
  updateDraftServiceLocation,
  updateDraftClassification,
  getServiceCategories,
  submitRepairRequest,
  cancelRepairRequest,
} from "../services/repairRequestService.js";

import { AppError } from "../utils/apperror.js";
import { acceptCustomerBid } from "../services/customerBidAcceptanceService.js";

function handleError(res, error) {
  const databaseMessage = error?.meta?.driverAdapterError?.cause?.originalMessage ?? error?.message;
  if (typeof databaseMessage === "string" && databaseMessage.includes("FIXLY_CUSTOMER_REQUEST_BLOCKED")) {
    return res.status(403).json({ message: "This account cannot open new service requests." });
  }
  if (error instanceof AppError) {
    return res.status(error.status).json({
      message: error.message,
    });
  }

  console.error("Repair request controller error", {
    code: /^P[0-9]{4}$/.test(error?.code) ? error.code : undefined,
  });

  return res.status(500).json({
    message: "Something went wrong. Please try again.",
  });
}

/**
 * POST /api/repair-requests/drafts
 */
export async function createRepairRequestDraftController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const {
      categoryId,
      subcategoryId,
      description,
      isComplexJob,
      isEmergency,
      emergencyType,
      serviceArea,
      detailedAddress,
      landmark, latitude, longitude, locationSource,
    } = req.body ?? {};

    const draft = await createRepairRequestDraft({
      userId: req.user.id,
      categoryId,
      subcategoryId,
      description,
      isComplexJob,
      isEmergency,
      emergencyType,
      serviceArea,
      detailedAddress,
      landmark, latitude, longitude, locationSource,
    });

    return res.status(201).json({
      message: "Repair request draft created successfully",
      draft,
    });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateDraftServiceLocationController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    return res.json(await updateDraftServiceLocation({
      userId: req.user.id, requestId: req.params.requestId, input: req.body,
    }));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateDraftClassificationController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    return res.json(await updateDraftClassification({
      userId: req.user.id, requestId: req.params.requestId, input: req.body,
    }));
  } catch (error) {
    return handleError(res, error);
  }
}

/**
 * POST /api/repair-requests/:requestId/submit
 */
export async function submitRepairRequestController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const submittedRequest = await submitRepairRequest({
      userId: req.user.id,
      requestId: req.params.requestId,
    });

    return res.status(200).json({
      message: submittedRequest.alreadySubmitted
        ? "Repair request was already submitted"
        : "Repair request submitted successfully",
      alreadySubmitted: submittedRequest.alreadySubmitted,
      request: {
        id: submittedRequest.id,
        categoryId: submittedRequest.categoryId,
        subcategoryId: submittedRequest.subcategoryId,
        categoryNameSnapshot: submittedRequest.categoryNameSnapshot,
        subcategoryNameSnapshot: submittedRequest.subcategoryNameSnapshot,
        category: submittedRequest.category,
        subcategory: submittedRequest.subcategory,
        description: submittedRequest.description,
        isComplexJob: submittedRequest.isComplexJob,
        isEmergency: submittedRequest.isEmergency,
        emergencyType: submittedRequest.emergencyType,
        status: submittedRequest.status,
        serviceArea: submittedRequest.serviceArea,
        detailedAddress: submittedRequest.detailedAddress,
        landmark: submittedRequest.landmark,
        latitude: submittedRequest.latitude,
        longitude: submittedRequest.longitude,
        locationSource: submittedRequest.locationSource,
        submittedAt: submittedRequest.submittedAt,
        biddingDurationMinutes:
          submittedRequest.biddingDurationMinutes,
        biddingDeadline: submittedRequest.biddingDeadline,
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
}

/**
 * GET /api/repair-requests/categories
 */
export async function getServiceCategoriesController(req, res) {
  try {
    const categories = await getServiceCategories();

    return res.status(200).json({ categories });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function listMyRepairRequestsController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    return res.status(200).json(await listMyRepairRequests({
      userId: req.user.id, query: req.query,
    }));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getMyRepairRequestController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    return res.status(200).json(await getMyRepairRequest({
      userId: req.user.id, requestId: req.params.requestId, query: req.query,
    }));
  } catch (error) {
    return handleError(res, error);
  }
}


export async function getMyRepairRequestOffersController(req, res) {
  try {
    return res.status(200).json(await getMyRepairRequestOffers({
      userId: req.user.id, requestId: req.params.requestId, query: req.query,
    }));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function cancelRepairRequestController(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const result = await cancelRepairRequest({
      userId: req.user.id, requestId: req.params.requestId,
    });
    return res.status(200).json({
      message: result.alreadyCancelled ? "Repair request was already cancelled" : "Repair request cancelled",
      ...result,
    });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function acceptCustomerBidController(req, res) {
  try {
    const { replayed, ...result } = await acceptCustomerBid({
      userId: req.user.id, requestId: req.params.requestId, bidId: req.params.bidId,
      input: req.body, query: req.query,
    });
    return res.status(replayed ? 200 : 201).json({
      message: "Provider selected successfully.",
      ...result,
    });
  } catch (error) {
    return handleError(res, error);
  }
}
