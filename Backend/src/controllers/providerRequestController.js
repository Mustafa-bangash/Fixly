import { listProviderRepairRequests } from "../services/providerRequestService.js";
import { AppError } from "../utils/apperror.js";

export async function listProviderRepairRequestsController(req, res) {
  try {
    return res.status(200).json(await listProviderRepairRequests({
      userId: req.user.id,
      query: req.query,
    }));
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.status).json({ message: error.message });
    }
    console.error("Provider request controller error", {
      code: /^P[0-9]{4}$/.test(error?.code) ? error.code : undefined,
    });
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  }
}
