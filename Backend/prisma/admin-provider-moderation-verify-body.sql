-- Manifest version 1. Run inside the caller's provisioning or read-only transaction.
DO $$
DECLARE
  auth_role constant name := 'fixly_admin_auth_runtime';
  feature_role constant name := 'fixly_admin_feature_runtime';
  notice_role constant name := 'fixly_provider_notice_runtime';
  marketplace_role constant name := current_setting('fixly.moderation_marketplace_role');
  runtime name;
  routine record;
  relation record;
  allowed_role name;
BEGIN
  IF current_setting('fsync') <> 'on' OR current_setting('full_page_writes') <> 'on'
    OR EXISTS (
      SELECT FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
      WHERE d.defaclrole = current_user::regrole AND d.defaclnamespace IN (0, 'public'::regnamespace)
        AND d.defaclobjtype IN ('r','f') AND a.grantee <> d.defaclrole
        AND NOT (d.defaclobjtype = 'f' AND d.defaclnamespace = 0 AND a.grantee = 0
          AND a.privilege_type = 'EXECUTE' AND NOT a.is_grantable)
    )
  THEN RAISE EXCEPTION 'Unsafe moderation durability or default privileges'; END IF;
  IF marketplace_role IN (auth_role, feature_role, notice_role) THEN
    RAISE EXCEPTION 'Marketplace must have a separate runtime login';
  END IF;
  FOREACH runtime IN ARRAY ARRAY[auth_role, feature_role, notice_role, marketplace_role] LOOP
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = runtime AND rolcanlogin AND NOT
      (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
      OR EXISTS (SELECT FROM pg_auth_members WHERE member = to_regrole(runtime))
      OR EXISTS (SELECT FROM pg_database WHERE datname = current_database() AND datdba = to_regrole(runtime))
      OR EXISTS (
        SELECT FROM pg_namespace WHERE nspowner = to_regrole(runtime) OR
          (nspname NOT LIKE 'pg_temp_%' AND nspname NOT LIKE 'pg_toast_temp_%' AND has_schema_privilege(runtime, oid, 'CREATE'))
      )
      OR has_schema_privilege(runtime, 'public', 'USAGE WITH GRANT OPTION')
      OR has_database_privilege(runtime, current_database(), 'CREATE, CONNECT WITH GRANT OPTION, TEMPORARY WITH GRANT OPTION')
    THEN RAISE EXCEPTION 'Unsafe runtime role %', runtime; END IF;

    FOR relation IN SELECT c.oid, c.relname, c.relowner FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r','p','m','v','f')
    LOOP
      IF relation.relowner = to_regrole(runtime) OR (
        relation.relname IN ('AdminSession', 'ProviderModerationEvent', 'ProviderModerationFollowUp',
          'ProviderModerationDelivery', 'ProviderEmergencyActivation', 'ProviderActivityAccessAudit')
        AND relation.relowner <> current_user::regrole
      ) OR (
        (runtime IN (feature_role, notice_role) OR relation.relname IN (
          'AdminSession', 'ProviderModerationEvent', 'ProviderModerationFollowUp',
          'ProviderModerationDelivery', 'ProviderEmergencyActivation', 'ProviderActivityAccessAudit'
        ) OR (runtime = marketplace_role AND relation.relname IN ('AdminStaff','AdminAuthThrottle','AdminAuthEvent'))) AND (
          has_any_column_privilege(runtime, relation.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
          OR has_table_privilege(runtime, relation.oid, 'DELETE, TRUNCATE, TRIGGER')
        )
      ) OR has_any_column_privilege(runtime, relation.oid,
        'SELECT WITH GRANT OPTION, INSERT WITH GRANT OPTION, UPDATE WITH GRANT OPTION, REFERENCES WITH GRANT OPTION')
        OR has_table_privilege(runtime, relation.oid, 'DELETE WITH GRANT OPTION, TRUNCATE WITH GRANT OPTION, TRIGGER WITH GRANT OPTION')
      THEN RAISE EXCEPTION 'Unsafe table or column privileges for % on %', runtime, relation.relname; END IF;
    END LOOP;
  END LOOP;

  FOR routine IN SELECT * FROM (VALUES
    ('public.fixly_admin_session_insert(text,text,timestamptz,timestamptz,timestamptz)', auth_role),
    ('public.fixly_admin_session_read(text,timestamptz)', auth_role),
    ('public.fixly_admin_session_touch(text,timestamptz,timestamptz)', auth_role),
    ('public.fixly_admin_session_revoke(text)', auth_role),
    ('public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,boolean,text,integer)', feature_role),
    ('public.fixly_admin_emergency_follow_ups(text,text,uuid,uuid,integer)', feature_role),
    ('public.fixly_claim_provider_notice(uuid)', notice_role),
    ('public.fixly_finish_provider_notice(uuid,uuid,boolean)', notice_role),
    ('public.fixly_lock_provider_marketplace(text,integer,boolean)', marketplace_role),
    ('public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,text,integer)', NULL::name)
  ) AS m(signature, grantee)
  LOOP
    allowed_role := routine.grantee;
    IF NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid = to_regprocedure(routine.signature) AND p.prosecdef
        AND p.proowner = current_user::regrole AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
        AND NOT EXISTS (
          SELECT FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
          WHERE a.grantee <> p.proowner AND (allowed_role IS NULL OR a.grantee <> to_regrole(allowed_role)
            OR a.privilege_type <> 'EXECUTE' OR a.is_grantable)
        )
        AND (allowed_role IS NULL OR has_function_privilege(allowed_role, p.oid, 'EXECUTE'))
    ) THEN RAISE EXCEPTION 'Unexpected privilege manifest for %', routine.signature; END IF;
  END LOOP;
  IF EXISTS (
    SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN unnest(ARRAY[feature_role, notice_role]) AS scoped(role_name)
    WHERE n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
      AND n.nspname !~ '^pg_(temp|toast_temp)_[0-9]+$'
      AND has_schema_privilege(scoped.role_name, n.oid, 'USAGE')
      AND has_function_privilege(scoped.role_name, p.oid, 'EXECUTE')
      AND (has_function_privilege(scoped.role_name, p.oid, 'EXECUTE WITH GRANT OPTION')
        OR p.oid <> ALL(array_remove(ARRAY[
          to_regprocedure('public.guard_cancelled_request_write()'),
          to_regprocedure('public.guard_cancelled_request_status()'),
          to_regprocedure('public.fixly_check_customer_request_write(text)'),
          to_regprocedure('public.fixly_guard_customer_request_write()'),
          to_regprocedure('public.fixly_guard_customer_booking_write()'),
          to_regprocedure('public.fixly_guard_customer_message()'),
          CASE WHEN scoped.role_name = feature_role THEN
            to_regprocedure('public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,boolean,text,integer)') END,
          CASE WHEN scoped.role_name = feature_role THEN
            to_regprocedure('public.fixly_admin_emergency_follow_ups(text,text,uuid,uuid,integer)') END,
          CASE WHEN scoped.role_name = feature_role THEN
            to_regprocedure('public.fixly_admin_read_provider_activity(text,text,uuid,text,date,date,uuid,integer,public."BidStatus",public."RequestStatus",public."JobStatus")') END,
          CASE WHEN scoped.role_name = notice_role THEN to_regprocedure('public.fixly_claim_provider_notice(uuid)') END,
          CASE WHEN scoped.role_name = notice_role THEN to_regprocedure('public.fixly_finish_provider_notice(uuid,uuid,boolean)') END
        ], NULL)))
  ) THEN RAISE EXCEPTION 'Unexpected scoped runtime routine execution'; END IF;
  IF EXISTS (
    SELECT FROM unnest(ARRAY['providerModerationState','providerModerationRevision',
      'providerRestrictedBeforeSuspension','providerStateBeforeDeactivation','providerPeerSanctionedAt',
      'providerLocationEpoch']) AS protected(column_name)
    WHERE has_column_privilege(marketplace_role, 'public."User"', protected.column_name, 'UPDATE')
  ) OR has_column_privilege(marketplace_role, 'public."ProviderInterview"', 'peerAppointmentAt', 'UPDATE')
    OR has_column_privilege(marketplace_role, 'public."ProviderSkillAssessment"', 'peerAppointmentAt', 'UPDATE')
  THEN RAISE EXCEPTION 'Unsafe marketplace moderation state update grant'; END IF;
  IF NOT has_column_privilege(marketplace_role, 'public."User"', 'providerModerationState', 'SELECT')
    OR NOT has_column_privilege(marketplace_role, 'public."User"', 'providerLocationEpoch', 'SELECT')
    OR NOT (has_column_privilege(marketplace_role, 'public."BookingLiveLocation"', 'providerEpoch', 'SELECT')
      AND has_column_privilege(marketplace_role, 'public."BookingLiveLocation"', 'providerEpoch', 'INSERT')
      AND has_column_privilege(marketplace_role, 'public."BookingLiveLocation"', 'providerEpoch', 'UPDATE'))
  THEN RAISE EXCEPTION 'Missing marketplace enforcement grants'; END IF;
END;
$$;
