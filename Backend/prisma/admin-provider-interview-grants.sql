-- Run after migrations and the existing Admin grants as the reviewed object owner.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

DO $$
BEGIN
  IF pg_has_role('fixly_admin_auth_runtime', current_user, 'MEMBER')
     OR EXISTS (
       SELECT FROM pg_roles r
       WHERE r.rolname = 'fixly_admin_auth_runtime'
         AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
           OR EXISTS (SELECT FROM pg_auth_members m WHERE m.member = r.oid)
           OR EXISTS (SELECT FROM pg_database d WHERE d.datname = current_database() AND d.datdba = r.oid))
     )
     OR has_schema_privilege('fixly_admin_auth_runtime', 'public', 'CREATE')
     OR EXISTS (
       SELECT FROM unnest(ARRAY[
         'public."ProviderInterview"'::regclass, 'public."ProviderInterviewAudit"'::regclass,
         'public."ProviderProfile"'::regclass, 'public."ProviderSkill"'::regclass,
         'public."ProviderDocument"'::regclass, 'public."ProviderVerificationState"'::regclass,
         'public."User"'::regclass, 'public.fixly_admin_interview_staff'::regclass,
         'public.fixly_admin_interview_peers'::regclass, 'public.fixly_admin_interview_history'::regclass
       ]) AS protected_relation(oid)
       WHERE has_any_column_privilege('fixly_admin_auth_runtime', oid, 'SELECT, INSERT, UPDATE, REFERENCES')
          OR has_table_privilege('fixly_admin_auth_runtime', oid, 'DELETE, TRUNCATE, TRIGGER')
          OR CASE WHEN current_setting('server_version_num')::integer >= 170000
            THEN has_table_privilege('fixly_admin_auth_runtime', oid, 'MAINTAIN') ELSE false END
     )
  THEN
    RAISE EXCEPTION 'Admin runtime must have no role memberships, elevated privileges, or direct interview data access';
  END IF;
END
$$;

-- The runtime passes the staff ID established by the Admin session middleware.
GRANT EXECUTE ON FUNCTION public.fixly_admin_provider_interview(text, text, text, jsonb)
  TO fixly_admin_auth_runtime;

COMMIT;
