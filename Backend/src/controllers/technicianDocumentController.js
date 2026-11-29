
import {
  uploadProviderDocument,
  getProviderVerificationStatus,
} from "../services/technicianDocumentService.js";
import { AppError } from "../utils/apperror.js";

/**
 * TECHNICIAN DOCUMENT UPLOAD
 *
 * POST /api/technician/me/documents/:documentType
 */
export async function uploadProviderDocumentController(req, res) {
  try {
    const document = await uploadProviderDocument({
      providerId: req.user.id,
      documentType: req.params.documentType,
      file: req.file,
      tokenVersion: req.authSession?.tokenVersion,
      expiresAt: req.authSession?.expiresAt,
    });

    return res.status(200).json({
      message: "Verification document uploaded successfully",
      document,
    });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.status).json({
        message: error.message,
      });
    }

    console.error("Technician document upload failed:", error);

    return res.status(500).json({
      message: "Unable to upload verification document",
    });
  }
}


/**
 * GET TECHNICIAN VERIFICATION STATUS
 *
 * GET /api/technician/me/verification-status
 */
export async function getProviderVerificationStatusController(req, res) {
  try {
    const verification = await getProviderVerificationStatus(req.user.id);

    return res.status(200).json({
      message: "Verification status retrieved successfully",
      verification,
    });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.status).json({
        message: error.message,
      });
    }

    console.error("Technician verification status retrieval failed:", error);

    return res.status(500).json({
      message: "Unable to retrieve verification status",
    });
  }
}
