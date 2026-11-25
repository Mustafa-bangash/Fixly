-- Run after migrations and the existing Admin grants as the reviewed object owner.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

DO $$
DECLARE
  function_id oid;
  runtime_id oid := 'fixly_admin_auth_runtime'::regrole;
  owner_id oid := current_user::regrole;
BEGIN
  -- The executor must be the trusted migration/object owner, not merely a
  -- role that can grant EXECUTE. Validate both functions before either grant.
  IF NOT EXISTS (SELECT FROM pg_class c
    WHERE c.oid = 'public."ProviderApprovalAudit"'::regclass AND c.relowner = owner_id)
     OR NOT EXISTS (SELECT FROM pg_class c
    WHERE c.oid = 'public."ProviderSkillAssessment"'::regclass AND c.relowner = owner_id)
  THEN
    RAISE EXCEPTION 'Run approval grants as the trusted Feature 4 migration owner';
  END IF;
  FOREACH function_id IN ARRAY ARRAY[
    'public.fixly_admin_provider_approval(text,text,text,text,jsonb)'::regprocedure::oid,
    'public.fixly_admin_provider_skill_assessment(text,text,text,text,jsonb)'::regprocedure::oid
  ] LOOP
    IF NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid = function_id AND p.proowner = owner_id AND p.prosecdef
        AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp', 'TimeZone=UTC']
        AND cardinality(p.proconfig) = 2
    ) THEN
      RAISE EXCEPTION 'Unexpected approval function ownership or security configuration: %', function_id::regprocedure;
    END IF;
    IF EXISTS (
      SELECT FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
      WHERE p.oid = function_id AND
        (a.grantor <> owner_id OR a.grantee NOT IN (owner_id, runtime_id)
          OR (a.grantee = runtime_id AND (a.is_grantable OR a.privilege_type <> 'EXECUTE')))
    ) THEN
      RAISE EXCEPTION 'Unexpected approval function grants or grant options: %', function_id::regprocedure;
    END IF;
  END LOOP;

  -- Authentication reads staff records. Only trusted staff managers may write
  -- them. These checks include table grants, column grants, PUBLIC and
  -- inherited privileges. The membership check below also rejects SET ROLE paths.
  IF has_any_column_privilege(runtime_id, 'public."AdminStaff"', 'INSERT, UPDATE')
     OR has_table_privilege(runtime_id, 'public."AdminStaff"', 'DELETE, TRUNCATE, TRIGGER')
  THEN
    RAISE EXCEPTION 'Admin runtime must have no AdminStaff write privileges';
  END IF;

  IF pg_has_role('fixly_admin_auth_runtime', current_user, 'MEMBER')
     OR EXISTS (
       SELECT FROM pg_roles r
       WHERE r.rolname = 'fixly_admin_auth_runtime'
         AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
           OR EXISTS (SELECT FROM pg_auth_members m WHERE m.member = r.oid OR m.roleid = r.oid)
           OR EXISTS (SELECT FROM pg_database d WHERE d.datname = current_database() AND d.datdba = r.oid))
     )
     OR has_schema_privilege('fixly_admin_auth_runtime', 'public', 'CREATE')
     OR EXISTS (
       SELECT FROM unnest(ARRAY[
         'public."User"'::regclass,
         'public."ProviderProfile"'::regclass, 'public."ProviderSkill"'::regclass,
         'public."ProviderDocument"'::regclass, 'public."ProviderVerificationState"'::regclass,
         'public."ProviderInterview"'::regclass, 'public."ProviderSkillAssessment"'::regclass,
         'public."ProviderApprovalAudit"'::regclass
       ]) AS protected_relation(oid)
       WHERE has_any_column_privilege('fixly_admin_auth_runtime', oid, 'SELECT, INSERT, UPDATE, REFERENCES')
          OR has_table_privilege('fixly_admin_auth_runtime', oid, 'DELETE, TRUNCATE, TRIGGER')
          OR CASE WHEN current_setting('server_version_num')::integer >= 170000
            THEN has_table_privilege('fixly_admin_auth_runtime', oid, 'MAINTAIN') ELSE false END
     )
  THEN
    RAISE EXCEPTION 'Admin runtime must have no role memberships, elevated privileges, or direct provider approval data access';
  END IF;
END
$$;

GRANT EXECUTE ON FUNCTION public.fixly_admin_provider_approval(text, text, text, text, jsonb),
  public.fixly_admin_provider_skill_assessment(text, text, text, text, jsonb)
  TO fixly_admin_auth_runtime;

COMMIT;
