-- Run as the trusted migration owner after provisioning fixly_admin_catalog_runtime.
-- For this login in the target database, configure both log_parameter_max_length
-- and log_parameter_max_length_on_error to 0 before enabling catalog connections.
-- Disable bind capture on any proxy and tracing layer serving these connections.
-- Keep catalog DML and audit context settings limited to trusted database writers.
-- Audit attribution for application calls is established by the scoped write routine.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

DO $$
DECLARE
  runtime oid := 'fixly_admin_catalog_runtime'::regrole;
  routine oid;
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE oid = runtime AND
      (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member = runtime OR roleid = runtime)
     OR EXISTS (SELECT FROM pg_database WHERE datname = current_database() AND datdba = runtime)
     OR has_schema_privilege(runtime, 'public', 'CREATE')
     OR EXISTS (
       SELECT FROM unnest(ARRAY[
         'public."ServiceCategory"'::regclass, 'public."ServiceSubcategory"'::regclass,
         'public."ServiceSubcategoryAvailability"'::regclass, 'public."ServiceCatalogAudit"'::regclass,
         'public."AdminStaff"'::regclass, 'public."AdminSession"'::regclass, 'public."User"'::regclass
       ]) AS protected_relation(id)
       WHERE has_any_column_privilege(runtime, id, 'SELECT, INSERT, UPDATE, REFERENCES')
          OR has_table_privilege(runtime, id, 'DELETE, TRUNCATE, TRIGGER')
          OR CASE WHEN current_setting('server_version_num')::integer >= 170000
             THEN has_table_privilege(runtime, id, 'MAINTAIN') ELSE false END
     )
     OR has_sequence_privilege(runtime, 'public."ServiceCatalogAudit_id_seq"', 'USAGE, SELECT, UPDATE')
     OR has_function_privilege(runtime, 'public.fixly_catalog_staff(text,text,boolean)', 'EXECUTE')
     OR has_function_privilege(runtime, 'public.fixly_catalog_record_audit()', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'Unsafe catalog runtime privileges';
  END IF;

  FOREACH routine IN ARRAY ARRAY[
    'public.fixly_admin_catalog_read(text,boolean,text,text,boolean,text,public."ServiceCatalogStatus",integer,bigint)'::regprocedure::oid,
    'public.fixly_admin_catalog_write(text,text,text,text,integer,text,text,boolean,text)'::regprocedure::oid
  ] LOOP
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid = routine AND proowner = current_user::regrole
      AND prosecdef AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp'])
      OR EXISTS (
        SELECT FROM pg_proc p
        CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        WHERE p.oid = routine AND (a.grantor <> p.proowner OR a.grantee NOT IN (p.proowner, runtime)
          OR (a.grantee = runtime AND a.is_grantable))
      ) THEN
      RAISE EXCEPTION 'Unsafe catalog routine ownership or grants';
    END IF;
  END LOOP;
END;
$$;

GRANT USAGE ON SCHEMA public TO fixly_admin_catalog_runtime;
GRANT EXECUTE ON FUNCTION
  public.fixly_admin_catalog_read(text,boolean,text,text,boolean,text,public."ServiceCatalogStatus",integer,bigint),
  public.fixly_admin_catalog_write(text,text,text,text,integer,text,text,boolean,text)
  TO fixly_admin_catalog_runtime;

COMMIT;
