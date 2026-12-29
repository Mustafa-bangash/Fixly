
import api from "./axiosInstance.js";

/**
 * Fetch available service categories.
 */
export async function getServiceCategories(signal) {
  const response = await api.get("/repair-requests/categories", { signal });

  return response.data;
}

/**
 * Create a repair request draft.
 * The request remains in DRAFT status until final submission.
 */
export async function createRepairRequestDraft({
  categoryId,
  subcategoryId = null,
  description,
  isComplexJob = false,
  isEmergency = false,
  emergencyType = null,
  serviceArea,
  detailedAddress,
  latitude,
  longitude,
  landmark,
  locationSource,
}) {
  const response = await api.post("/repair-requests/drafts", {
    categoryId,
    ...(subcategoryId ? { subcategoryId } : {}),
    description,
    isComplexJob,
    isEmergency,
    emergencyType,
    serviceArea,
    detailedAddress,
    latitude,
    longitude,
    landmark,
    locationSource,
  });

  return response.data;
}

export async function updateDraftServiceLocation(requestId, location) {
  const { data } = await api.patch(`/repair-requests/${encodeURIComponent(requestId)}/location`, location);
  return data;
}

/**
 * Upload photos and/or a video to an existing repair request draft.
 */
export async function uploadRepairRequestMedia(
  requestId,
  images = [],
  video = null,
  onUploadProgress,
) {
  const formData = new FormData();

  images.forEach((item) => {
    formData.append("images", item.file ?? item);
  });

  if (video) {
    formData.append("video", video.file ?? video);
  }

  const response = await api.post(
    `/upload/${encodeURIComponent(requestId)}/media`,
    formData,
    {
      headers: {
        "Content-Type": undefined,
      },
      onUploadProgress: (event) => {
        if (!onUploadProgress) return;
        if (Number.isFinite(event.total) && event.total > 0 && Number.isFinite(event.loaded)) {
          onUploadProgress(Math.min(100, Math.max(0, Math.round((event.loaded / event.total) * 100))));
        } else {
          onUploadProgress(null);
        }
      },
    },
  );

  return response.data;
}

/**
 * Submit an existing repair request draft for bidding.
 * The backend validates the draft and determines its bidding deadline.
 */
export async function submitRepairRequest(requestId) {
  const response = await api.post(
    `/repair-requests/${encodeURIComponent(requestId)}/submit`,
  );

  return response.data;
}

/** Read only the signed-in customer's requests; ownership comes from the cookie. */
export async function getMyRepairRequests({ page = 1, limit = 100, status, signal } = {}) {
  const response = await api.get("/repair-requests", {
    params: { page, limit, ...(status ? { status } : {}) },
    signal,
  });
  return response.data;
}

export async function getMyRepairRequest(requestId, signal) {
  const response = await api.get(`/repair-requests/${encodeURIComponent(requestId)}`, { signal });
  return response.data;
}

export async function cancelRepairRequest(requestId, signal) {
  const response = await api.post(`/repair-requests/${encodeURIComponent(requestId)}/cancel`, undefined, { signal });
  return response.data;
}

export async function acceptRepairRequestOffer(requestId, bidId, signal) {
  const { data, status } = await api.post(
    `/repair-requests/${encodeURIComponent(requestId)}/offers/${encodeURIComponent(bidId)}/accept`,
    {},
    { signal },
  );
  if (![200, 201].includes(status) || data?.request?.id !== requestId || data.request.status !== 'CONFIRMED' ||
      data.acceptedBid?.id !== bidId || data.acceptedBid.status !== 'ACCEPTED' ||
      typeof data.job?.id !== 'string' || !data.job.id || data.job.status !== 'CONFIRMED' ||
      !Number.isFinite(Date.parse(data.job.confirmedAt))) {
    throw new Error('Invalid offer acceptance response');
  }
  return data;
}

/** Opt-in completed-work reads; ordinary request consumers remain unchanged. */
export async function getCompletedRepairHistory({ page = 1, limit = 100, signal } = {}) {
  const response = await api.get('/repair-requests', {
    params: { history: 'completed', page, limit }, signal,
  });
  return response.data;
}

export async function getCompletedRepair(requestId, signal) {
  const response = await api.get(`/repair-requests/${encodeURIComponent(requestId)}`, {
    params: { history: 'completed' }, signal,
  });
  return response.data;
}

/** Read-only offers; the shared client supplies cookie authentication. */
export async function getMyRepairRequestOffers(requestId, { page = 1, limit = 100, status, sort = 'newest', signal } = {}) {
  const response = await api.get(`/repair-requests/${encodeURIComponent(requestId)}/offers`, {
    params: { page, limit, ...(status ? { status } : {}), sort }, signal,
  });
  return response.data;
}

export async function updateDraftClassification(requestId, categoryId, subcategoryId) {
  const { data } = await api.patch(`/repair-requests/${encodeURIComponent(requestId)}/classification`, {
    categoryId,
    subcategoryId: subcategoryId || null,
  });
  return data;
}
