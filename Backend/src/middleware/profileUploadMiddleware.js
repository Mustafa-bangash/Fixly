import multer from "multer";

const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
}).single("photo");

/** Parse one profile photo and translate multipart errors into API responses. */
export function uploadProfilePhoto(req, res, next) {
  photoUpload(req, res, (error) => {
    if (error) {
      return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
        message: error.code === "LIMIT_FILE_SIZE"
          ? "Photo must not exceed 5 MiB"
          : "Supply one photo file and no extra fields",
      });
    }

    return next();
  });
}
