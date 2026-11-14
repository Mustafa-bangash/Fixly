
import api from "./axiosInstance.js";

/**
 * Upload or replace a technician verification document.
 */
export async function uploadTechnicianDocument(documentType, file) {
  const body = new FormData();
  body.append("document", file);

  const response = await api.post(
    `/technician/me/documents/${documentType}`,
    body,
    {
      headers: {
        "Content-Type": undefined,
      },
    }
  );

  return response.data;
}

/**
 * Get technician document and interview verification status.
 */
export async function getTechnicianVerificationStatus() {
  const response = await api.get(
    "/technician/me/verification-status"
  );

  return response.data;
}
