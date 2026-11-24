BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

CREATE TYPE public."ProviderDocumentStatus" AS ENUM ('PENDING', 'APPROVED', 'CORRECTION_REQUIRED');
CREATE TYPE public."ProviderDocumentReviewAction" AS ENUM ('DOCUMENT_APPROVED', 'CORRECTION_REQUESTED', 'UPLOADS_UNBLOCKED');

-- The Feature 1 view is provisioned separately and may already exist.
DO $$
DECLARE
  view_owner text;
  runtime_can_read boolean;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO view_owner
  FROM pg_class WHERE oid = to_regclass('public.fixly_admin_provider_documents');
  IF view_owner IS NOT NULL THEN
    IF to_regrole('fixly_admin_auth_runtime') IS NOT NULL THEN
      runtime_can_read := has_table_privilege('fixly_admin_auth_runtime', 'public.fixly_admin_provider_documents', 'SELECT');
    END IF;
    DROP VIEW public.fixly_admin_provider_documents;
  END IF;

  ALTER TABLE public."ProviderDocument" ALTER COLUMN "status" DROP DEFAULT;
  ALTER TABLE public."ProviderDocument" ALTER COLUMN "status" TYPE public."ProviderDocumentStatus"
    USING (CASE WHEN "status"::text = 'REJECTED' THEN 'CORRECTION_REQUIRED' ELSE "status"::text END)::public."ProviderDocumentStatus";
  ALTER TABLE public."ProviderDocument" ALTER COLUMN "status" SET DEFAULT 'PENDING';
  ALTER TABLE public."ProviderDocument" RENAME COLUMN "rejectionReason" TO "correctionReason";

  IF view_owner IS NOT NULL THEN
    CREATE VIEW public.fixly_admin_provider_documents WITH (security_barrier = true) AS
    SELECT d."id", d."providerId", d."documentType", d."status", d."format",
           d."reviewedAt" AT TIME ZONE 'UTC' AS "reviewedAt", d."correctionReason",
           d."updatedAt" AT TIME ZONE 'UTC' AS "updatedAt"
    FROM public."ProviderDocument" d
    JOIN public.fixly_admin_provider_profiles p ON p."id" = d."providerId";
    REVOKE ALL ON public.fixly_admin_provider_documents FROM PUBLIC;
    IF runtime_can_read THEN
      GRANT SELECT ON public.fixly_admin_provider_documents TO fixly_admin_auth_runtime;
    END IF;
    EXECUTE format('ALTER VIEW public.fixly_admin_provider_documents OWNER TO %I', view_owner);
  END IF;
END
$$;

CREATE TABLE public."ProviderVerificationState" (
  "providerId" text PRIMARY KEY REFERENCES public."ProviderProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  "activeCorrectionCount" integer NOT NULL DEFAULT 0,
  "documentUploadsBlocked" boolean NOT NULL DEFAULT false,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamp(3) NOT NULL,
  "blockedAt" timestamp(3),
  CONSTRAINT "ProviderVerificationState_correction_check"
    CHECK ("activeCorrectionCount" BETWEEN 0 AND 3
       AND "documentUploadsBlocked" = ("activeCorrectionCount" = 3)
       AND "documentUploadsBlocked" = ("blockedAt" IS NOT NULL))
);

CREATE TABLE public."ProviderDocumentReviewAudit" (
  "id" text PRIMARY KEY,
  "providerId" text NOT NULL REFERENCES public."ProviderProfile"("userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  "documentId" text REFERENCES public."ProviderDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "action" public."ProviderDocumentReviewAction" NOT NULL,
  "reason" text,
  "adminStaffId" text NOT NULL,
  "adminEmail" text NOT NULL,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProviderDocumentReviewAudit_action_check"
    CHECK (("documentId" IS NULL) = ("action" = 'UPLOADS_UNBLOCKED')
       AND ("reason" IS NULL) = ("action" = 'DOCUMENT_APPROVED'))
);

CREATE INDEX "ProviderDocument_publicId_resourceType_idx"
  ON public."ProviderDocument" ("publicId", "resourceType");
CREATE INDEX "ProviderDocumentReviewAudit_providerId_createdAt_id_idx"
  ON public."ProviderDocumentReviewAudit" ("providerId", "createdAt", "id");
CREATE INDEX "ProviderDocumentReviewAudit_documentId_idx"
  ON public."ProviderDocumentReviewAudit" ("documentId");

CREATE VIEW public.fixly_admin_provider_document_review_history WITH (security_barrier = true) AS
SELECT "id", "providerId", "documentId", "action", "reason", "adminStaffId", "adminEmail", "createdAt"
FROM public."ProviderDocumentReviewAudit";

CREATE FUNCTION public.fixly_admin_review_provider_document(
  provider_id text, document_id text, staff_id text, correction_reason text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  staff_email text;
  document_status public."ProviderDocumentStatus";
  review_time timestamp(3);
  audit_action public."ProviderDocumentReviewAction";
BEGIN
  SELECT a."email" INTO staff_email FROM public."AdminStaff" a
  WHERE a."userId" = staff_id AND a."enabled"
    AND a."permissions" @> ARRAY['admin:access', 'providers:documents:review']
  FOR SHARE;
  IF NOT FOUND OR NOT public.fixly_admin_eligible(staff_id) THEN RETURN 'FORBIDDEN'; END IF;
  IF correction_reason IS NOT NULL AND correction_reason !~ '[^[:space:]]' THEN
    RETURN 'INVALID_REASON';
  END IF;

  -- Every review, unblock and upload persistence operation locks this row first.
  PERFORM 1 FROM public."ProviderProfile" p
  JOIN public."User" u ON u."id" = p."userId"
  WHERE p."userId" = provider_id AND u."role" = 'PROVIDER' FOR NO KEY UPDATE OF p;
  IF NOT FOUND THEN RETURN 'PROVIDER_NOT_FOUND'; END IF;
  SELECT "status" INTO document_status FROM public."ProviderDocument"
    WHERE "providerId" = provider_id AND "id" = document_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'DOCUMENT_NOT_FOUND'; END IF;
  IF document_status <> 'PENDING' THEN RETURN 'DOCUMENT_NOT_PENDING'; END IF;

  review_time := clock_timestamp() AT TIME ZONE 'UTC';
  IF correction_reason IS NULL THEN
    document_status := 'APPROVED';
    audit_action := 'DOCUMENT_APPROVED';
  ELSE
    INSERT INTO public."ProviderVerificationState" AS state
      ("providerId", "activeCorrectionCount", "createdAt", "updatedAt")
    VALUES (provider_id, 1, review_time, review_time)
    ON CONFLICT ("providerId") DO UPDATE SET
      "activeCorrectionCount" = state."activeCorrectionCount" + 1,
      "documentUploadsBlocked" = state."activeCorrectionCount" = 2,
      "blockedAt" = CASE WHEN state."activeCorrectionCount" = 2 THEN review_time END,
      "updatedAt" = review_time
    WHERE NOT state."documentUploadsBlocked";
    IF NOT FOUND THEN RETURN 'DOCUMENT_UPLOADS_BLOCKED'; END IF;
    document_status := 'CORRECTION_REQUIRED';
    audit_action := 'CORRECTION_REQUESTED';
  END IF;

  UPDATE public."ProviderDocument" SET "status" = document_status, "reviewedBy" = staff_id,
    "reviewedAt" = review_time, "correctionReason" = correction_reason, "updatedAt" = review_time
  WHERE "providerId" = provider_id AND "id" = document_id;

  INSERT INTO public."ProviderDocumentReviewAudit"
    ("id", "providerId", "documentId", "action", "reason", "adminStaffId", "adminEmail", "createdAt")
  VALUES (gen_random_uuid()::text, provider_id, document_id, audit_action, correction_reason, staff_id, staff_email, review_time);
  RETURN 'OK';
END
$$;

CREATE FUNCTION public.fixly_admin_unblock_provider_document_uploads(provider_id text, staff_id text, reason text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  staff_email text;
  unblock_time timestamp(3);
BEGIN
  SELECT a."email" INTO staff_email FROM public."AdminStaff" a
  WHERE a."userId" = staff_id AND a."enabled"
    AND a."permissions" @> ARRAY['admin:access', 'providers:documents:unblock']
  FOR SHARE;
  IF NOT FOUND OR NOT public.fixly_admin_eligible(staff_id) THEN RETURN 'FORBIDDEN'; END IF;
  IF reason IS NULL OR reason !~ '[^[:space:]]' THEN RETURN 'INVALID_REASON'; END IF;

  PERFORM 1 FROM public."ProviderProfile" p
  JOIN public."User" u ON u."id" = p."userId"
  WHERE p."userId" = provider_id AND u."role" = 'PROVIDER' FOR NO KEY UPDATE OF p;
  IF NOT FOUND THEN RETURN 'PROVIDER_NOT_FOUND'; END IF;
  unblock_time := clock_timestamp() AT TIME ZONE 'UTC';
  UPDATE public."ProviderVerificationState" SET "activeCorrectionCount" = 0,
    "documentUploadsBlocked" = false, "blockedAt" = NULL, "updatedAt" = unblock_time
  WHERE "providerId" = provider_id AND "documentUploadsBlocked";
  IF NOT FOUND THEN RETURN 'DOCUMENT_UPLOADS_NOT_BLOCKED'; END IF;

  INSERT INTO public."ProviderDocumentReviewAudit"
    ("id", "providerId", "action", "reason", "adminStaffId", "adminEmail", "createdAt")
  VALUES (gen_random_uuid()::text, provider_id, 'UPLOADS_UNBLOCKED', reason, staff_id, staff_email, unblock_time);
  RETURN 'OK';
END
$$;

REVOKE ALL ON public.fixly_admin_provider_document_review_history FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fixly_admin_review_provider_document(text, text, text, text),
  public.fixly_admin_unblock_provider_document_uploads(text, text, text) FROM PUBLIC;

COMMIT;
