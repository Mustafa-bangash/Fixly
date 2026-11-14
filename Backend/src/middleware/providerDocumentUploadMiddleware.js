
import multer from "multer";

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MiB
    files: 1,
    fields: 0,
    parts: 1,
  },
}).single("document");

/**
 * Accept one provider verification document.
 * File content and format will be validated in the service.
 */
export function uploadProviderDocument(req, res, next) {
  documentUpload(req, res, (error) => {
    if (error) {
      const isTooLarge = error.code === "LIMIT_FILE_SIZE";

      return res.status(isTooLarge ? 413 : 400).json({
        message: isTooLarge
          ? "Document must not exceed 10 MiB"
          : "Upload one document file at a time",
      });
    }

    return next();
  });
}
