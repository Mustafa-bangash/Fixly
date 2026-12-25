import { lockProviderAccess } from "./providerModerationPolicy.js";
import { logProfilePhotoFailure } from "../utils/profilePhotoDiagnostics.js";
import cloudinary from "../config/cloudinary.js";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { prisma } from "../config/prisma.js";
import { PHONE_REGEX } from "../utils/validators.js";
import { AppError } from "../utils/apperror.js";
import { marketplaceCatalogError } from "./marketplaceCatalog.js";

const publicProfileFields = {
  id: true,
  role: true,
  fullName: true,
  email: true,
  phone: true,
  isVerified: true,
  profilePhotoUrl: true,
  createdAt: true,
  updatedAt: true,

  customerProfile: {
    select: {
      savedAddressText: true,
      savedLatitude: true,
      savedLongitude: true,
    },
  },

  providerProfile: {
    select: {
      bio: true,
      workingRadiusKm: true,
      isVerified: true,
      reliabilityScore: true,
      completedJobsCount: true,
      cancelledJobsCount: true,
      baseLatitude: true,
      baseLongitude: true,
      serviceCity: true,
      emergencyAvailable: true,
      serviceAreas: true,
      skills: {
        where: { removedAt: null },
        select: {
          verificationStatus: true,
          category: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },
    },
  },
};

/**
 * Get the complete profile of an authenticated user.
 *
 * Customers receive their CustomerProfile.
 * Providers receive their ProviderProfile.
 */
export async function getMyProfile(userId) {
  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: publicProfileFields,
  });

  if (!user) {
    throw new AppError("User not found", 404);
  }

  return user;
}

/** Update only the authenticated user's editable profile fields. */
export async function updateMyProfile(userId, input, tokenVersion, expiresAt) {
  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new AppError("Provide fullName or phone to update", 400);
  }

  const customerFields = [
    "savedAddressText",
    "savedLatitude",
    "savedLongitude",
  ];
  const providerFields = [
    "bio",
    "workingRadiusKm",
    "serviceCity",
    "emergencyAvailable",
    "serviceAreas",
    "skills",
    "skillCategoryIds",
  ];
  const fields = Object.keys(input);
  if (!fields.length)
    throw new AppError("Provide at least one profile field to update", 400);
  if (
    fields.some(
      (field) =>
        !["fullName", "phone", ...customerFields, ...providerFields].includes(
          field,
        ),
    )
  ) {
    throw new AppError("Unknown or protected profile field", 400);
  }
  const current = await getMyProfile(userId);
  if (
    !["CUSTOMER", "PROVIDER"].includes(current.role) ||
    (current.role !== "CUSTOMER" &&
      fields.some((f) => customerFields.includes(f))) ||
    (current.role !== "PROVIDER" &&
      fields.some((f) => providerFields.includes(f)))
  ) {
    throw new AppError("You cannot update these profile fields", 403);
  }

  const useSkillIds = Object.hasOwn(input, "skillCategoryIds");
  const useSkillNames = Object.hasOwn(input, "skills");
  if (useSkillIds && useSkillNames) {
    throw new AppError("Provide either skillCategoryIds or skills", 400);
  }
  const requestedSkills = useSkillIds ? input.skillCategoryIds : input.skills;
  if ((useSkillIds || useSkillNames) && (
    !Array.isArray(requestedSkills) ||
    requestedSkills.some(skill => typeof skill !== "string" || !skill.trim()) ||
    new Set(requestedSkills).size !== requestedSkills.length
  )) {
    throw new AppError("Skills must be an array of unique category names or IDs.", 400);
  }

  const data = {};
  if (Object.hasOwn(input, "fullName")) {
    if (
      typeof input.fullName !== "string" ||
      input.fullName.trim().length < 2
    ) {
      throw new AppError("Full name must contain at least 2 characters", 400);
    }
    data.fullName = input.fullName.trim();
  }

  if (Object.hasOwn(input, "phone")) {
    if (
      typeof input.phone !== "string" ||
      !PHONE_REGEX.test(input.phone.trim())
    ) {
      throw new AppError(
        "Phone must contain 10–15 digits with an optional leading +",
        400,
      );
    }
    data.phone = input.phone.trim();
  }

  const relation = {};
  if (Object.hasOwn(input, "emergencyAvailable")) {
    if (typeof input.emergencyAvailable !== "boolean") throw new AppError("Emergency availability must be true or false", 400);
    relation.emergencyAvailable = input.emergencyAvailable;
  }
  for (const [field, max] of [
    ["savedAddressText", 1000],
    ["bio", 2000],
  ]) {
    if (!Object.hasOwn(input, field)) continue;
    const value = input[field];
    if (
      value !== null &&
      (typeof value !== "string" || !value.trim() || value.trim().length > max)
    ) {
      throw new AppError(
        `${field} must be null or a nonempty string up to ${max} characters`,
        400,
      );
    }
    relation[field] = value === null ? null : value.trim();
  }
  const hasLat = Object.hasOwn(input, "savedLatitude");
  const hasLng = Object.hasOwn(input, "savedLongitude");
  if (hasLat !== hasLng)
    throw new AppError("Supply savedLatitude and savedLongitude together", 400);
  if (hasLat) {
    const lat = input.savedLatitude,
      lng = input.savedLongitude;
    if (
      !(lat === null && lng === null) &&
      !(
        typeof lat === "number" &&
        Number.isFinite(lat) &&
        Math.abs(lat) <= 90 &&
        typeof lng === "number" &&
        Number.isFinite(lng) &&
        Math.abs(lng) <= 180
      )
    ) {
      throw new AppError("Coordinates must be valid numbers or both null", 400);
    }
    relation.savedLatitude = lat;
    relation.savedLongitude = lng;
  }
  if (Object.hasOwn(input, "workingRadiusKm")) {
    if (
      !Number.isInteger(input.workingRadiusKm) ||
      input.workingRadiusKm < 1 ||
      input.workingRadiusKm > 100
    ) {
      throw new AppError(
        "Working radius must be an integer from 1 to 100 kilometers",
        400,
      );
    }
    relation.workingRadiusKm = input.workingRadiusKm;
  }
  const serviceAreaOptions = {
    Islamabad: [
      "F-7",
      "F-10",
      "G-9",
      "G-11",
      "I-8",
      "E-11",
      "Bahria Enclave",
      "DHA Phase 2",
    ],
    Rawalpindi: [
      "Satellite Town",
      "Saddar",
      "Chaklala",
      "Bahria Town",
      "Gulraiz",
      "Commercial Market",
      "Westridge",
      "Adiala Road",
    ],
  };

  const serviceCity = Object.hasOwn(input, "serviceCity")
    ? input.serviceCity
    : current.providerProfile?.serviceCity;

  if (Object.hasOwn(input, "serviceCity")) {
    if (
      typeof input.serviceCity !== "string" ||
      !Object.hasOwn(serviceAreaOptions, input.serviceCity)
    ) {
      throw new AppError("City must be Islamabad or Rawalpindi", 400);
    }

    relation.serviceCity = input.serviceCity;
  }

  if (Object.hasOwn(input, "serviceAreas")) {
    if (
      !Array.isArray(input.serviceAreas) ||
      input.serviceAreas.length === 0 ||
      !serviceCity ||
      input.serviceAreas.some(
        (area) =>
          typeof area !== "string" ||
          !serviceAreaOptions[serviceCity].includes(area),
      ) ||
      new Set(input.serviceAreas).size !== input.serviceAreas.length
    ) {
      throw new AppError("Select valid service areas for your city", 400);
    }

    relation.serviceAreas = input.serviceAreas;
  }

  if (
    Object.hasOwn(input, "serviceCity") &&
    !Object.hasOwn(input, "serviceAreas") &&
    (current.providerProfile?.serviceAreas?.length ?? 0) > 0 &&
    current.providerProfile.serviceAreas.some(
      (area) => !serviceAreaOptions[input.serviceCity].includes(area),
    )
  ) {
    throw new AppError(
      "Update your service areas when changing your city",
      400,
    );
  }

  if (Object.keys(relation).length) {
    data[current.role === "CUSTOMER" ? "customerProfile" : "providerProfile"] =
      {
        upsert: { create: relation, update: relation },
      };
  }

    try {
    return await prisma.$transaction(async (tx) => {
      if (current.role === "PROVIDER")
        await lockProviderAccess(tx, userId, tokenVersion, { update: Object.keys(data).length > 0, expiresAt });
      // Update ordinary profile fields, if any.
      if (Object.keys(data).length > 0) {
        await tx.user.update({
          where: { id: userId },
          data,
          select: { id: true },
        });
      }

      // Save selected provider skills, if included in the request.
      if (requestedSkills !== undefined) {
        // Serialize selection changes with document, interview and approval writes.
        const [profile] = await tx.$queryRaw`
          SELECT "isVerified" FROM public."ProviderProfile"
          WHERE "userId" = ${userId} FOR NO KEY UPDATE
        `;
        if (!profile) throw new AppError("Technician profile not found", 404);

        const lookupField = useSkillIds ? "id" : "name";
        const requestedCategories = await tx.serviceCategory.findMany({
          where: { [lookupField]: { in: requestedSkills } },
          select: { id: true, name: true },
          orderBy: { id: "asc" },
        });
        if (requestedCategories.length !== requestedSkills.length) {
          const found = new Set(requestedCategories.map(category => category[lookupField]));
          throw new AppError(`Invalid service categories: ${requestedSkills.filter(value => !found.has(value)).join(", ")}`, 400);
        }
        const categoryIds = requestedCategories.map(category => category.id);

        await tx.providerSkill.updateMany({
          data: { removedAt: new Date(), reviewRevision: { increment: 1 } },
          where: {
            providerId: userId,
            removedAt: null,
            ...(categoryIds.length > 0
              ? { categoryId: { notIn: categoryIds } }
              : {}),
          },
        });

        if (profile.isVerified) {
          await tx.providerSkill.updateMany({
            where: {
              providerId: userId, categoryId: { in: categoryIds }, removedAt: { not: null },
              verificationStatus: "PENDING",
            },
            data: { assessmentRequired: true },
          });
        }

        await tx.providerSkill.updateMany({
          where: { providerId: userId, categoryId: { in: categoryIds }, removedAt: { not: null } },
          data: { removedAt: null, reviewRevision: { increment: 1 } },
        });

        // Let the database set review defaults so the profile writer only
        // needs INSERT on selection fields. Retained rows keep their decision.
        for (const category of requestedCategories) {
          await tx.$executeRaw`
            INSERT INTO public."ProviderSkill" (id, "providerId", "categoryId", "assessmentRequired")
            VALUES (${randomUUID()}, ${userId}, ${category.id}, ${profile.isVerified})
            ON CONFLICT ("providerId", "categoryId") DO NOTHING
          `;
        }
      }

      // Return the updated profile, including saved skills.
      return await tx.user.findUnique({
        where: { id: userId },
        select: publicProfileFields,
      });
    });
  } catch (error) {
    if (error.code === "P2002" && Object.hasOwn(input, "phone")) {
      throw new AppError("This phone number is already registered", 409);
    }

    if (error.code === "P2025") {
      throw new AppError("User not found", 404);
    }

    throw marketplaceCatalogError(error);
  }
}

export const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024;

// Only URLs generated by this feature, in this cloud and user's namespace,
// can identify an asset for deletion. Legacy/unrecognized URLs are left alone.
function ownedPhotoId(url, userId) {
  if (typeof url !== "string") return null;
  const prefix = `https://res.cloudinary.com/${cloudinary.config().cloud_name}/image/upload/f_auto,q_auto/`;
  if (!url.startsWith(prefix)) return null;
  const id = url.slice(prefix.length).split("?")[0];
  const folder = `fixly/profile-photos/${encodeURIComponent(userId)}/`;
  return id.startsWith(folder) &&
    /^[0-9a-f-]{36}$/.test(id.slice(folder.length))
    ? id
    : null;
}

async function cleanupPhoto(publicId) {
  if (!publicId) return;
  try {
    const result = await cloudinary.uploader.destroy(publicId, {
      resource_type: "image",
      invalidate: true,
    });
    if (!["ok", "not found"].includes(result?.result))
      throw new Error("Deletion not confirmed");
  } catch (error) {
    logProfilePhotoFailure("cloudinary.destroy", error);
    // No photo cleanup table exists. Keep the DB reference consistent and log
    // only a server-generated asset ID so operators can retry safely.
    console.error("Profile photo cleanup requires retry", { publicId });
  }
}

export async function changeMyProfilePhoto(userId, file, remove = false, tokenVersion, expiresAt) {
  const current = await getMyProfile(userId);
  if (!["CUSTOMER", "PROVIDER"].includes(current.role))
    throw new AppError("Profile photo editing is not allowed", 403);
  let publicId = null;
  let url = null;
  if (!remove) {
    if (!file?.buffer?.length)
      throw new AppError("A photo file is required", 400);
    if (file.buffer.length > MAX_PROFILE_PHOTO_BYTES)
      throw new AppError("Photo must not exceed 5 MiB", 413);
    try {
      const image = sharp(file.buffer, {
        limitInputPixels: 25000000,
        animated: true,
      });
      const metadata = await image.metadata();
      if (
        !["jpeg", "png", "webp"].includes(metadata.format) ||
        (metadata.pages || 1) !== 1
      )
        throw new Error("Unsupported image");
      // Decode all pixels to reject corrupt content; upload the original bytes.
      await image.stats();
    } catch {
      throw new AppError(
        "Photo must be a valid, static JPEG, PNG, or WebP image",
        400,
      );
    }
    const config = cloudinary.config();
    const missingSettings = ["cloud_name", "api_key", "api_secret"].filter(
      (key) => typeof config[key] !== "string" || !config[key].trim(),
    );
    if (missingSettings.length) {
      logProfilePhotoFailure(
        "cloudinary.configuration",
        new Error("Missing cloud configuration"),
        { missingSettings },
      );
      throw new AppError(
        "Profile photo uploads are temporarily unavailable",
        503,
      );
    }
    publicId = `fixly/profile-photos/${encodeURIComponent(userId)}/${randomUUID()}`;
    try {
      await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          { public_id: publicId, resource_type: "image", overwrite: false },
          (error, result) =>
            error
              ? reject(error)
              : result?.public_id === publicId
                ? resolve(result)
                : reject(new Error("Invalid upload result")),
        );
        stream.on("error", reject);
        stream.end(file.buffer);
      });
    } catch (error) {
      logProfilePhotoFailure("cloudinary.upload", error);
      // Ambiguous upload outcomes may have created an asset; only this fresh,
      // server-generated ID is eligible for compensating deletion.
      await cleanupPhoto(publicId);
      throw new AppError("Unable to upload profile photo", 502);
    }
    try {
      url = cloudinary.url(publicId, {
        secure: true,
        force_version: false,
        url_analytics: false,
        transformation: [{ fetch_format: "auto", quality: "auto" }],
      });
    } catch (error) {
      logProfilePhotoFailure("cloudinary.delivery_url", error);
      await cleanupPhoto(publicId);
      throw new AppError("Unable to prepare profile photo", 502);
    }
  }
  let profile;
  try {
    // Compare-and-set avoids overwriting a concurrent photo change.
    const save = db => db.user.update({
      where: { id: userId, profilePhotoUrl: current.profilePhotoUrl },
      data: { profilePhotoUrl: url },
      select: publicProfileFields,
    });
    profile = current.role === "PROVIDER" ? await prisma.$transaction(async tx => {
      await lockProviderAccess(tx, userId, tokenVersion, { update: true, expiresAt });
      return save(tx);
    }) : await save(prisma);
  } catch (error) {
    logProfilePhotoFailure("database.photo_update", error);
    // A network error can occur after the database committed. Re-read before
    // deleting the new asset so a successful write cannot lose its image.
    let latest;
    try {
      latest = await getMyProfile(userId);
    } catch (readError) {
      logProfilePhotoFailure("database.photo_reconciliation", readError);
      if (readError instanceof AppError && readError.status === 404) {
        await cleanupPhoto(publicId);
        throw readError;
      }
      if (publicId)
        console.error("Profile photo reconciliation required", { publicId });
      throw error;
    }
    if (error.code !== "P2025" && latest.profilePhotoUrl === url) {
      profile = latest;
    } else {
      await cleanupPhoto(publicId);
      if (error.code === "P2025")
        throw new AppError("Profile photo changed; please retry", 409);
      throw error;
    }
  }
  await cleanupPhoto(ownedPhotoId(current.profilePhotoUrl, userId));
  return profile;
}
