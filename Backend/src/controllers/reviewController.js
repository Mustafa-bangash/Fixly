import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { authorizeReviewSubmission, getBookingReview, listProviderReviews, submitBookingReview } from "../services/reviewService.js";
import { photoByteLimit, photoLimit } from "../services/validatedPhoto.js";
import { AppError } from "../utils/apperror.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: photoByteLimit + 1, files: photoLimit, fields: 3, fieldSize: 4096, parts: 9 },
}).array("photos", photoLimit);

export const reviewSubmitRate = rateLimit({
  windowMs: 60_000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false,
  keyGenerator: req => req.user.id,
  message: { message: "Too many review attempts. Please wait and try again." },
});

function args(req) {
  return { userId: req.user.id, role: req.user.role, bookingId: req.params.bookingId, providerId: req.params.providerId,
    query: req.query, session: req.authSession, submissionKey: req.get("Idempotency-Key") };
}

function reviewHandler(operation) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      return await operation(req, res);
    } catch (error) {
      if (error instanceof AppError) return res.status(error.status).json({ message: error.message });
      if (error?.code === "P2002") return res.status(409).json({ message: "A review submission already exists." });
      console.error("Review operation failed", { code: /^P[0-9]{4}$/.test(error?.code) ? error.code : undefined });
      return res.status(500).json({ message: "Unable to verify the review operation. Please try again." });
    }
  };
}

export const readBookingReview = reviewHandler(async (req, res) => res.json(await getBookingReview(args(req))));
export const readProviderReviews = reviewHandler(async (req, res) => res.json(await listProviderReviews(args(req))));
export const createBookingReview = reviewHandler(async (req, res) => {
  const multipart = !!req.is("multipart/form-data");
  if (!multipart && !req.is("application/json")) throw new AppError("Send a JSON or multipart review.", 415);
  const context = args(req);
  await authorizeReviewSubmission(context);
  if (multipart) await new Promise((resolve, reject) => upload(req, res, error => {
    if (!error) return resolve();
    if (error.code === "LIMIT_FILE_SIZE") return reject(new AppError("Each photo must be 5 MB or smaller.", 413));
    return reject(new AppError("Send a rating, written feedback, at least one tag and up to 5 optional photos.", 400));
  }));
  const result = await submitBookingReview(context, req.body, req.files ?? [], multipart);
  return res.status(result.replayed ? 200 : 201).json(result);
});
