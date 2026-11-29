import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { authorizeEvidenceSubmission, evidenceByteLimit, evidencePhotoLimit, getBeforeRepairEvidence, getAfterRepairEvidence,
  submitBeforeRepairEvidence, submitAfterRepairEvidence } from "../services/repairEvidenceService.js";
import { isRepairRequestId } from "../services/providerRequestEligibility.js";
import { AppError } from "../utils/apperror.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: evidenceByteLimit + 1, files: evidencePhotoLimit, fields: 2, fieldSize: 4096 },
}).array("photos", evidencePhotoLimit);

function args(req) {
  return { userId: req.user.id, bookingId: req.params.bookingId, query: req.query,
    session: req.authSession, submissionKey: req.get("Idempotency-Key") };
}

function sendError(res, error) {
  if (error instanceof AppError) return res.status(error.status).json({ message: error.message });
  console.error("Repair evidence operation failed", { code: /^P[0-9]{4}$/.test(error?.code) ? error.code : undefined });
  return res.status(500).json({ message: "Unable to verify the evidence operation. Check tracking before retrying." });
}

export const evidenceUploadRate = rateLimit({
  windowMs: 60_000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false,
  keyGenerator: req => req.user.id,
  skip: req => !req.is("multipart/form-data"),
  message: { message: "Too many upload attempts. Please wait and try again." },
});

export function startWithEvidence(req, res, next) {
  if (!req.is("multipart/form-data")) return next();
  return writeEvidence(req, res, false);
}
export const recordServiceOutcome = (req, res) => writeEvidence(req, res, true);

async function writeEvidence(req, res, after) {
  try {
    if (!req.is("multipart/form-data")) throw new AppError("Expected multipart evidence.", 400);
    const input = args(req);
    if (!isRepairRequestId(input.submissionKey)) throw new AppError("A valid Idempotency-Key is required.", 400);
    await authorizeEvidenceSubmission(input, after);
    await new Promise((resolve, reject) => upload(req, res, error => {
      if (!error) return resolve();
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
        return reject(new AppError("Each photo must be 5 MB or smaller.", 413));
      }
      return reject(new AppError(after ? "Send 1–5 photos, a final repair description and an outcome." :
        "Send 1–5 photos and one initial problem description.", 400));
    }));
    const result = await (after ? submitAfterRepairEvidence : submitBeforeRepairEvidence)(input, req.body, req.files);
    if (!result.replayed) void req.app.locals.publishBookingJourney?.(input.bookingId)?.catch(() => {});
    return res.status(200).json(result);
  } catch (error) {
    return sendError(res, error);
  }
}

export const readBeforeRepairEvidence = (req, res) => readEvidence(req, res, getBeforeRepairEvidence);
export const readAfterRepairEvidence = (req, res) => readEvidence(req, res, getAfterRepairEvidence);

async function readEvidence(req, res, getEvidence) {
  try {
    return res.json(await getEvidence(args(req)));
  } catch (error) {
    return sendError(res, error);
  }
}
