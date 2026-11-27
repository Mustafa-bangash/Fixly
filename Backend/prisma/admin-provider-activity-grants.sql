-- Permission-changing provisioning script. Run as the reviewed migration/database
-- owner with error-stop enabled during intentional feature activation.
-- A successful run grants feature EXECUTE. Use the Feature 5 guide's read-only
-- effective privilege query for scheduled drift checks.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

DO $$
DECLARE
  runtime name := 'fixly_admin_auth_runtime';
  feature_relations regclass[] := ARRAY[
    'public."ProviderActivityAccessAudit"'::regclass,
    'public.fixly_admin_provider_activity_ids'::regclass,
    'public.fixly_admin_provider_activity_bids'::regclass,
    'public.fixly_admin_provider_activity_jobs'::regclass
  ];
  prerequisites regclass[] := ARRAY[
    'public."User"'::regclass, 'public."ProviderProfile"'::regclass,
    'public."RepairRequest"'::regclass, 'public."Bid"'::regclass,
    'public."Job"'::regclass, 'public."ServiceCategory"'::regclass,
    'public."AdminStaff"'::regclass, 'public."AdminSession"'::regclass
  ];
  read_function regprocedure := 'public.fixly_admin_read_provider_activity(text,text,uuid,text,date,date,uuid,integer,public."BidStatus",public."RequestStatus",public."JobStatus")'::regprocedure;
  relation record;
  routine record;
  privilege text;
  table_privileges text[] := ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES', 'DELETE', 'TRUNCATE', 'TRIGGER'];
  allowed_privileges text[];
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = runtime AND rolcanlogin
                 AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member = runtime::regrole)
     OR NOT EXISTS (SELECT FROM pg_database WHERE datname = current_database() AND datdba = current_user::regrole)
     OR current_user = runtime
     OR EXISTS (SELECT FROM pg_namespace WHERE nspowner = runtime::regrole OR
                (nspname = 'public' AND nspowner NOT IN (current_user::regrole, to_regrole('pg_database_owner'))))
     OR EXISTS (SELECT FROM pg_namespace WHERE nspname !~ '^pg_(temp|toast_temp)_[0-9]+$'
                AND has_schema_privilege(runtime, oid, 'CREATE'))
     OR has_database_privilege(runtime, current_database(), 'CREATE')
     OR has_schema_privilege(runtime, 'public', 'USAGE WITH GRANT OPTION')
     OR has_database_privilege(runtime, current_database(), 'CONNECT WITH GRANT OPTION, TEMPORARY WITH GRANT OPTION')
  THEN
    RAISE EXCEPTION 'Admin runtime must have no elevated or direct provider activity privileges';
  END IF;

  IF current_setting('server_version_num')::integer >= 170000 THEN
    table_privileges := array_append(table_privileges, 'MAINTAIN');
  END IF;
  IF current_setting('fsync') <> 'on' OR current_setting('full_page_writes') <> 'on' THEN
    RAISE EXCEPTION 'Provider activity auditing requires fsync and full_page_writes';
  END IF;

  FOR relation IN
    SELECT c.oid, c.relname, c.relkind FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  LOOP
    allowed_privileges := CASE
      WHEN relation.relname = 'AdminSession' THEN ARRAY['SELECT', 'INSERT', 'DELETE']
      WHEN relation.relname = 'AdminAuthThrottle' THEN ARRAY['SELECT', 'INSERT', 'UPDATE']
      WHEN relation.relname = 'AdminAuthEvent' THEN ARRAY['INSERT']
      WHEN relation.relname IN ('AdminStaff', 'fixly_admin_customer_details', 'fixly_admin_customer_activity',
        'fixly_admin_customer_search', 'fixly_admin_provider_profiles', 'fixly_admin_provider_skills',
        'fixly_admin_provider_documents', 'fixly_admin_provider_document_review_history') THEN ARRAY['SELECT']
      ELSE ARRAY[]::text[]
    END;
    FOREACH privilege IN ARRAY table_privileges LOOP
      IF has_table_privilege(runtime, relation.oid, privilege || ' WITH GRANT OPTION')
         OR (privilege <> ALL(allowed_privileges) AND has_table_privilege(runtime, relation.oid, privilege)) THEN
        RAISE EXCEPTION 'Admin runtime has direct provider activity privileges or unexpected table privileges on %', relation.relname;
      END IF;
    END LOOP;
    IF EXISTS (
      SELECT FROM pg_attribute a
      WHERE a.attrelid = relation.oid AND a.attnum > 0 AND NOT a.attisdropped
        AND a.attacl IS NOT NULL AND EXISTS (
          SELECT FROM aclexplode(a.attacl) acl
          WHERE acl.grantee IN (0, runtime::regrole::oid)
            AND NOT (relation.relname = 'AdminSession' AND a.attname = 'idleExpiresAt'
                     AND acl.grantee = runtime::regrole::oid AND acl.privilege_type = 'UPDATE' AND NOT acl.is_grantable)
        )
    ) THEN
      RAISE EXCEPTION 'Admin runtime has direct provider activity privileges or unexpected column privileges on %', relation.relname;
    END IF;
  END LOOP;

  FOR routine IN
    SELECT p.oid, p.proname, p.proacl, pg_get_function_identity_arguments(p.oid) AS arguments
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND has_schema_privilege(runtime, n.oid, 'USAGE')
  LOOP
    IF has_function_privilege(runtime, routine.oid, 'EXECUTE WITH GRANT OPTION')
       OR (has_function_privilege(runtime, routine.oid, 'EXECUTE')
           AND routine.oid <> read_function
           AND routine.oid <> ALL(array_remove(ARRAY[
             to_regprocedure('public.fixly_admin_eligible(text)'),
             to_regprocedure('public.fixly_admin_lock_login(text,text)'),
             to_regprocedure('public.fixly_admin_moderate_customer(text,text,text,text,text)'),
             to_regprocedure('public.fixly_admin_provider_document_asset(text,text)'),
             to_regprocedure('public.fixly_admin_review_provider_document(text,text,text,text)'),
             to_regprocedure('public.fixly_admin_unblock_provider_document_uploads(text,text,text)'),
             to_regprocedure('public.fixly_admin_provider_interview(text,text,text,jsonb)'),
             to_regprocedure('public.fixly_admin_provider_approval(text,text,text,text,jsonb)'),
             to_regprocedure('public.fixly_admin_provider_skill_assessment(text,text,text,text,jsonb)'),
             to_regprocedure('public.fixly_check_customer_request_write(text)'),
             to_regprocedure('public.fixly_guard_customer_booking_write()'),
             to_regprocedure('public.fixly_guard_customer_message()'),
             to_regprocedure('public.fixly_guard_customer_request_write()'),
             to_regprocedure('public.guard_cancelled_request_status()'),
             to_regprocedure('public.guard_cancelled_request_write()')
           ]::oid[], NULL))) THEN
      RAISE EXCEPTION 'Unexpected Admin runtime function execution on %(%)', routine.proname, routine.arguments;
    END IF;
  END LOOP;

  IF EXISTS (SELECT FROM pg_class WHERE oid = ANY(feature_relations || prerequisites)
             AND (relowner <> current_user::regrole OR 'security_invoker=true' = ANY(reloptions)))
     OR EXISTS (SELECT FROM pg_class WHERE oid = 'public."ProviderActivityAccessAudit"'::regclass AND relpersistence <> 'p')
     OR EXISTS (SELECT FROM pg_proc WHERE oid IN (read_function, 'public.fixly_admin_eligible(text)'::regprocedure)
                AND (proowner <> current_user::regrole OR NOT prosecdef
                     OR NOT COALESCE(proconfig @> ARRAY['search_path=pg_catalog, pg_temp'], false)))
     OR EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
                WHERE c.oid = ANY(feature_relations) AND acl.grantee <> c.relowner)
     OR EXISTS (SELECT FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) acl
                WHERE a.attrelid = ANY(feature_relations) AND acl.grantee <> current_user::regrole)
     OR EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
                WHERE p.oid = read_function AND acl.grantee <> p.proowner
                  AND NOT (acl.grantee = runtime::regrole AND acl.privilege_type = 'EXECUTE' AND NOT acl.is_grantable))
     OR EXISTS (SELECT FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
                WHERE d.defaclrole = current_user::regrole AND d.defaclnamespace IN (0, 'public'::regnamespace)
                  AND d.defaclobjtype IN ('r', 'f') AND acl.grantee <> d.defaclrole
                  AND NOT (d.defaclobjtype = 'f' AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
                           AND d.defaclnamespace = 0))
  THEN
    RAISE EXCEPTION 'Review provider activity object ownership and grants before deployment';
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fixly_admin_read_provider_activity(
  text, text, uuid, text, date, date, uuid, integer, public."BidStatus", public."RequestStatus", public."JobStatus"
) TO fixly_admin_auth_runtime;

COMMIT;
