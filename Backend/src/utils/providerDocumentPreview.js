import cloudinary from "../config/cloudinary.js";

export function signAuthenticatedAsset({ publicId, resourceType, format }, expiresAt) {
  if (!publicId || !resourceType || !format) return null;
  return cloudinary.utils.private_download_url(publicId, format, {
    resource_type: resourceType,
    type: "authenticated",
    expires_at: expiresAt,
    attachment: false,
  });
}

export function signProviderDocumentPreview(asset) {
  return signAuthenticatedAsset(asset, Math.floor(Date.now() / 1000) + 300);
}
