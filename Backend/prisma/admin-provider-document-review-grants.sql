-- Run after the provider document review migration as the reviewed object owner.
-- This login is trusted to supply the staff ID from the authenticated HTTP
-- session. Restrict its credentials and database access to the Admin backend.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

DO $$
BEGIN
  -- Effective table privileges do not cover privileges acquired via SET ROLE.
  IF pg_has_role('fixly_admin_auth_runtime', current_user, 'MEMBER')
     OR EXISTS (
       SELECT FROM pg_roles r
       WHERE r.rolname = 'fixly_admin_auth_runtime'
         AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
           OR EXISTS (SELECT FROM pg_auth_members m WHERE m.member = r.oid)
           OR EXISTS (SELECT FROM pg_database d WHERE d.datname = current_database() AND d.datdba = r.oid))
     )
     OR has_schema_privilege('fixly_admin_auth_runtime', 'public', 'CREATE')
     OR has_any_column_privilege('fixly_admin_auth_runtime',
       'public.fixly_admin_provider_document_review_history', 'INSERT, UPDATE')
     OR has_table_privilege('fixly_admin_auth_runtime',
       'public.fixly_admin_provider_document_review_history', 'DELETE, TRIGGER')
     OR EXISTS (
       SELECT FROM unnest(ARRAY[
         'public."ProviderProfile"'::regclass, 'public."ProviderDocument"'::regclass,
         'public."ProviderVerificationState"'::regclass, 'public."ProviderDocumentReviewAudit"'::regclass
       ]) AS protected_table(oid)
       WHERE has_any_column_privilege('fixly_admin_auth_runtime', oid, 'SELECT, INSERT, UPDATE, REFERENCES')
          OR has_table_privilege('fixly_admin_auth_runtime', oid, 'DELETE, TRUNCATE, TRIGGER')
          OR CASE WHEN current_setting('server_version_num')::integer >= 170000
             THEN has_table_privilege('fixly_admin_auth_runtime', oid, 'MAINTAIN') ELSE false END
     )
  THEN
    RAISE EXCEPTION 'Admin runtime must have no role memberships, elevated privileges, or direct provider review access';
  END IF;
END
$$;

GRANT SELECT ON public.fixly_admin_provider_document_review_history TO fixly_admin_auth_runtime;
GRANT EXECUTE ON FUNCTION public.fixly_admin_review_provider_document(text, text, text, text),
  public.fixly_admin_unblock_provider_document_uploads(text, text, text) TO fixly_admin_auth_runtime;

COMMIT;
