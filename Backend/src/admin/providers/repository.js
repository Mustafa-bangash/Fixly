import { PAGE_SIZE } from "../customers/pagination.js";

export function createProviderRepository(db) {
  return {
    async list(term, page) {
      const { rows } = await db.query(`
        SELECT "id", "fullName", "serviceCity", "isVerified", "createdAt"
        FROM public.fixly_admin_provider_profiles
        WHERE $1::text = '' OR strpos(lower("fullName"), lower($1)) > 0
          OR strpos(lower("email"), lower($1)) > 0
          OR strpos("phone", $1) > 0
        ORDER BY lower("fullName"), "id"
        LIMIT $2 OFFSET $3
      `, [term, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
      return rows;
    },
    async details(providerId) {
      const { rows } = await db.query(`
        SELECT p."id", p."fullName", p."email", p."phone", p."profilePhotoUrl",
               p."emailVerified", p."isVerified", p."createdAt", p."bio",
               p."serviceCity", p."serviceAreas", p."workingRadiusKm",
               COALESCE((SELECT jsonb_agg(to_jsonb(s) - 'providerId' ORDER BY s."categoryName", s."id")
                         FROM public.fixly_admin_provider_skills s WHERE s."providerId" = p."id"), '[]') AS skills,
               COALESCE((SELECT jsonb_agg(to_jsonb(d) - 'providerId' ORDER BY d."documentType")
                         FROM public.fixly_admin_provider_documents d WHERE d."providerId" = p."id"), '[]') AS documents
        FROM public.fixly_admin_provider_profiles p
        WHERE p."id" = $1
      `, [providerId]);
      return rows[0] ?? null;
    },
    async document(providerId, documentId) {
      const { rows } = await db.query(`
        SELECT "publicId", "resourceType", "format"
        FROM public.fixly_admin_provider_document_asset($1, $2)
      `, [providerId, documentId]);
      return rows[0] ?? null;
    },
  };
}