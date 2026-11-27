
import { logProfilePhotoFailure } from "../utils/profilePhotoDiagnostics.js";
import { getMyProfile, updateMyProfile, changeMyProfilePhoto } from "../services/profileService.js";
import { AppError } from "../utils/apperror.js";

/**
 * GET /api/profile/me
 *
 * Return the complete profile of
 * the currently authenticated user.
 */
export async function getMyProfileController(req, res) {
  try {
    // The authentication middleware provides the user ID.
    const userId = req.user.id;

    // Fetch profile information from the service.
    const profile = await getMyProfile(userId);

    // Return the profile to the frontend.
    return res.status(200).json({
      message: "Profile fetched successfully",
      profile,
    });
  } catch (error) {
    // Handle known application errors.
    if (error instanceof AppError) {
      return res.status(error.status).json({
        message: error.message,
      });
    }

    // Handle unexpected errors.
    console.error("Get profile failed");

    return res.status(500).json({
      message: "Unable to fetch profile",
    });
  }
}

/** PATCH /api/profile/me */
export async function updateMyProfileController(req, res) {
  try {
    const profile = await updateMyProfile(req.user.id, req.body, req.authSession?.tokenVersion, req.authSession?.expiresAt);

    return res.status(200).json({
      message: "Profile updated successfully",
      profile,
    });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.status).json({ message: error.message });
    }

    console.error("Update profile failed",error);
    return res.status(500).json({ message: "Unable to update profile" });
  }
}

export async function changeMyProfilePhotoController(req, res) {
  try {
    if (Object.keys(req.body || {}).length) throw new AppError("Photo endpoint does not accept extra fields", 400);
    const remove = req.method === "DELETE";
    const profile = await changeMyProfilePhoto(req.user.id, req.file, remove, req.authSession?.tokenVersion, req.authSession?.expiresAt);
    return res.status(200).json({ message: remove ? "Profile photo removed successfully" : "Profile photo updated successfully", profile });
  } catch (error) {
    if (error instanceof AppError) return res.status(error.status).json({ message: error.message });
    logProfilePhotoFailure("controller.photo_request", error);
    return res.status(500).json({ message: "Unable to update profile photo" });
  }
}
