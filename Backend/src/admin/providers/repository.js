
import { PAGE_SIZE } from "../customers/pagination.js";

async function interviewQuery(db, sql, params) {
  try {
    const { rows: [row] } = await db.query(sql, params);
    return row.result;
  } catch (error) {
    if (error.code === "FI409") return { error: "INTERVIEWER_INELIGIBLE" };
    throw error;
  }
}

export function createProviderRepository(db) {
  return {
    async approval(providerId, skillId, staffId, operation, input, assessment) {
      const query = assessment
        ? "SELECT public.fixly_admin_provider_skill_assessment($1, $2, $3, $4, $5) AS result"
        : "SELECT public.fixly_admin_provider_approval($1, $2, $3, $4, $5) AS result";
      return interviewQuery(db, query, [providerId, skillId, staffId, operation, input]);
    },
    async interview(providerId, staffId, operation, input) {
      return interviewQuery(db,
        "SELECT public.fixly_admin_provider_interview($1, $2, $3, $4) AS result",
        [providerId, staffId, operation, input],
      );
    },
    async review(providerId, documentId, staffId, reason) {
      const { rows: [row] } = await db.query(
        "SELECT public.fixly_admin_review_provider_document($1, $2, $3, $4) AS result",
        [providerId, documentId, staffId, reason],
      );
      return row.result;
    },
    async unblock(providerId, staffId, reason) {
      const { rows: [row] } = await db.query(
        "SELECT public.fixly_admin_unblock_provider_document_uploads($1, $2, $3) AS result",
        [providerId, staffId, reason],
      );
      return row.result;
    },
    async history(providerId, page) {
      const { rows } = await db.query(`
        SELECT h."id", h."documentId", h."action", h."reason", h."adminStaffId", h."adminEmail",
               h."createdAt" AT TIME ZONE 'UTC' AS "createdAt"
        FROM public.fixly_admin_provider_profiles p
        LEFT JOIN LATERAL (
          SELECT * FROM public.fixly_admin_provider_document_review_history
          WHERE "providerId" = p."id"
          ORDER BY "createdAt" DESC, "id" DESC
          LIMIT $2 OFFSET $3
        ) h ON true
        WHERE p."id" = $1
        ORDER BY h."createdAt" DESC, h."id" DESC
      `, [providerId, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
      return rows.length ? rows.filter((row) => row.id !== null) : null;
    },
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
