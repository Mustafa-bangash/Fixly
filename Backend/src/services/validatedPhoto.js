import sharp from "sharp";
import { AppError } from "../utils/apperror.js";

export const photoLimit = 5;
export const photoByteLimit = 5 * 1024 * 1024;
const supportedFormats = { jpeg: "jpg", png: "png", webp: "webp" };

export async function validatePhoto(buffer, { stripMetadata = false } = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new AppError("Each photo must be a valid JPEG, PNG or WebP image.", 400);
  }
  if (buffer.length > photoByteLimit) throw new AppError("Each photo must be 5 MB or smaller.", 413);
  try {
    const image = sharp(buffer, { failOn: "warning", limitInputPixels: 24_000_000 });
    const metadata = await image.metadata();
    const format = supportedFormats[metadata.format];
    if (!format || (metadata.pages ?? 1) !== 1) throw new Error();
    if (stripMetadata) {
      // Sharp drops metadata by default. Apply orientation before removing it.
      return { format, buffer: await image.autoOrient().toFormat(metadata.format).toBuffer() };
    }
    await image.stats();
    return { format, buffer };
  } catch {
    throw new AppError("Each photo must be a valid JPEG, PNG or WebP image of up to 24 megapixels.", 400);
  }
}
