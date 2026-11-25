
-- Run as the reviewed object owner, or SET ROLE to that owner first.
-- The owner must have SELECT on the referenced source columns. Provision the
-- Admin runtime separately using admin-auth-grants.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

DO $$
BEGIN
  IF pg_has_role('fixly_admin_auth_runtime', current_user, 'MEMBER')
     OR has_schema_privilege('fixly_admin_auth_runtime', 'public', 'CREATE')
     OR has_any_column_privilege('fixly_admin_auth_runtime', 'public."User"', 'SELECT, INSERT, UPDATE, REFERENCES')
     OR has_table_privilege('fixly_admin_auth_runtime', 'public."User"', 'DELETE, TRUNCATE, TRIGGER')
  THEN
    RAISE EXCEPTION 'Admin runtime must be separate from the provider object owner and have no direct User access';
  END IF;
END
$$;

CREATE OR REPLACE VIEW public.fixly_admin_provider_profiles WITH (security_barrier = true) AS
SELECT u."id", u."fullName", u."email", u."phone", u."profilePhotoUrl",
       u."isVerified" AS "emailVerified", u."createdAt" AT TIME ZONE 'UTC' AS "createdAt",
       p."isVerified", p."bio", p."serviceCity", p."serviceAreas", p."workingRadiusKm"
FROM public."User" u
JOIN public."ProviderProfile" p ON p."userId" = u."id"
WHERE u."role" = 'PROVIDER';

CREATE OR REPLACE VIEW public.fixly_admin_provider_skills WITH (security_barrier = true) AS
SELECT s."id", s."providerId", s."categoryId", c."name" AS "categoryName",
       s."verificationStatus", s."reviewedAt" AT TIME ZONE 'UTC' AS "reviewedAt", s."reviewRevision",
       s."assessmentRequired", s."rejectionReason"
FROM public."ProviderSkill" s
JOIN public."ServiceCategory" c ON c."id" = s."categoryId"
JOIN public.fixly_admin_provider_profiles p ON p."id" = s."providerId"
WHERE s."removedAt" IS NULL;

CREATE OR REPLACE VIEW public.fixly_admin_provider_documents WITH (security_barrier = true) AS
SELECT d."id", d."providerId", d."documentType", d."status", d."format",
       d."reviewedAt" AT TIME ZONE 'UTC' AS "reviewedAt", d."correctionReason",
       d."updatedAt" AT TIME ZONE 'UTC' AS "updatedAt"
FROM public."ProviderDocument" d
JOIN public.fixly_admin_provider_profiles p ON p."id" = d."providerId";

CREATE OR REPLACE FUNCTION public.fixly_admin_provider_document_asset(provider_id text, document_id text)
RETURNS TABLE ("publicId" text, "resourceType" text, "format" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT d."publicId", d."resourceType", d."format"
  FROM public."ProviderDocument" d
  JOIN public.fixly_admin_provider_profiles p ON p."id" = d."providerId"
  WHERE d."providerId" = provider_id AND d."id" = document_id
$$;

-- CREATE OR REPLACE preserves ownership and existing grants. Reject objects
-- owned by a different role and unexpected grants left by a previous deployment.
DO $$
DECLARE
  owner_id oid := current_user::regrole;
  view_ids oid[] := ARRAY[
    'public.fixly_admin_provider_profiles'::regclass,
    'public.fixly_admin_provider_skills'::regclass,
    'public.fixly_admin_provider_documents'::regclass
  ];
  asset_function oid := 'public.fixly_admin_provider_document_asset(text, text)'::regprocedure;
BEGIN
  IF EXISTS (SELECT FROM pg_class WHERE oid = ANY(view_ids) AND relowner <> owner_id)
     OR EXISTS (SELECT FROM pg_proc WHERE oid = asset_function AND proowner <> owner_id)
  THEN
    RAISE EXCEPTION 'Run provider grants as the reviewed owner of all four provider objects';
  END IF;

  -- PostgreSQL versions before 15 always use the view owner's privileges.
  IF EXISTS (
    SELECT FROM pg_class
    WHERE oid = ANY(view_ids) AND 'security_invoker=true' = ANY(reloptions)
  ) THEN
    RAISE EXCEPTION 'Provider views must use the reviewed owner privileges';
  END IF;
END
$$;

REVOKE ALL ON public.fixly_admin_provider_profiles, public.fixly_admin_provider_skills,
  public.fixly_admin_provider_documents FROM PUBLIC, fixly_admin_auth_runtime;
REVOKE ALL ON FUNCTION public.fixly_admin_provider_document_asset(text, text)
  FROM PUBLIC, fixly_admin_auth_runtime;

DO $$
DECLARE
  owner_id oid := current_user::regrole;
  view_ids oid[] := ARRAY[
    'public.fixly_admin_provider_profiles'::regclass,
    'public.fixly_admin_provider_skills'::regclass,
    'public.fixly_admin_provider_documents'::regclass
  ];
  asset_function oid := 'public.fixly_admin_provider_document_asset(text, text)'::regprocedure;
BEGIN
  IF EXISTS (
    SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
    WHERE c.oid = ANY(view_ids) AND acl.grantee <> owner_id
  ) OR EXISTS (
    SELECT FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) acl
    WHERE a.attrelid = ANY(view_ids) AND acl.grantee <> owner_id
  ) OR EXISTS (
    SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) acl
    WHERE p.oid = asset_function AND acl.grantee <> owner_id
  ) THEN
    RAISE EXCEPTION 'Review and revoke unexpected provider object or column grants before deployment';
  END IF;
END
$$;

GRANT SELECT ON public.fixly_admin_provider_profiles, public.fixly_admin_provider_skills,
  public.fixly_admin_provider_documents TO fixly_admin_auth_runtime;
GRANT EXECUTE ON FUNCTION public.fixly_admin_provider_document_asset(text, text) TO fixly_admin_auth_runtime;

COMMIT;
