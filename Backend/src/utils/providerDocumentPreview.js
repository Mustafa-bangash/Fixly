import cloudinary from "../config/cloudinary.js";

export function signProviderDocumentPreview({ publicId, resourceType, format }) {
  if (!publicId || !resourceType || !format) return null;
  return cloudinary.utils.private_download_url(publicId, format, {
    resource_type: resourceType,
    type: "authenticated",
    expires_at: Math.floor(Date.now() / 1000) + 300,
    attachment: false,
  });
}