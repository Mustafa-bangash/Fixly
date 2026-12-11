import { prisma } from "../config/prisma.js";
import { isRepairRequestId } from "../services/providerRequestEligibility.js";
import { customerScoreView, providerScoreAggregates } from "../services/providerScoreService.js";
import { AppError } from "../utils/apperror.js";

export async function readProviderScore(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const providerId = req.user.role === "PROVIDER" ? req.user.id : req.params.providerId;
    if (!isRepairRequestId(providerId) || Object.keys(req.query ?? {}).length) {
      throw new AppError("Invalid provider score request.", 400);
    }
    const score = await prisma.$transaction(async tx => {
      if (!await tx.providerProfile.findUnique({ where: { userId: providerId }, select: { userId: true } })) {
        throw new AppError("Provider not found", 404);
      }
      const result = (await providerScoreAggregates(tx, [providerId])).get(providerId);
      return req.user.role === "PROVIDER" ? result : customerScoreView(result);
    }, { isolationLevel: "RepeatableRead" });
    return res.json(score);
  } catch (error) {
    if (error instanceof AppError) return res.status(error.status).json({ message: error.message });
    return res.status(500).json({ message: "Unable to read provider score. Please try again." });
  }
}
