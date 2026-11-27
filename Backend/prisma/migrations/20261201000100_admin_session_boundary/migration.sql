BEGIN;
CREATE FUNCTION public.fixly_admin_session_insert(hash text, staff text, issued timestamptz,
  idle_until timestamptz, absolute_until timestamptz) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public."AdminSession" ("digest", "staffId", "createdAt", "idleExpiresAt", "expiresAt")
    VALUES (hash, staff, issued, idle_until, absolute_until);
$$;
CREATE FUNCTION public.fixly_admin_session_read(hash text, checked_at timestamptz)
RETURNS TABLE ("staffId" text, "idleExpiresAt" timestamptz, "expiresAt" timestamptz, permissions text[])
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s."staffId", s."idleExpiresAt", s."expiresAt", a.permissions
    FROM public."AdminSession" s JOIN public."AdminStaff" a ON a."userId" = s."staffId"
    WHERE s.digest = hash AND s."idleExpiresAt" > checked_at AND s."expiresAt" > checked_at
      AND a.enabled AND public.fixly_admin_eligible(a."userId");
$$;
CREATE FUNCTION public.fixly_admin_session_touch(hash text, checked_at timestamptz, extend_until timestamptz)
RETURNS TABLE ("idleExpiresAt" timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public."AdminSession" s SET "idleExpiresAt" = LEAST(s."expiresAt", GREATEST(s."idleExpiresAt", extend_until))
    FROM public."AdminStaff" a WHERE a."userId" = s."staffId" AND s.digest = hash
      AND s."idleExpiresAt" > checked_at AND s."expiresAt" > checked_at
      AND a.enabled AND public.fixly_admin_eligible(a."userId")
    RETURNING s."idleExpiresAt";
$$;
CREATE FUNCTION public.fixly_admin_session_revoke(hash text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  DELETE FROM public."AdminSession" WHERE digest = hash;
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_session_insert(text,text,timestamptz,timestamptz,timestamptz),
  public.fixly_admin_session_read(text,timestamptz), public.fixly_admin_session_touch(text,timestamptz,timestamptz),
  public.fixly_admin_session_revoke(text) FROM PUBLIC;
DO $$
BEGIN
  IF to_regrole('fixly_admin_auth_runtime') IS NOT NULL THEN
    REVOKE ALL ON public."AdminSession" FROM fixly_admin_auth_runtime;
    REVOKE UPDATE ("idleExpiresAt") ON public."AdminSession" FROM fixly_admin_auth_runtime;
    IF to_regprocedure('public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,text,integer)') IS NOT NULL THEN
      REVOKE EXECUTE ON FUNCTION public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,text,integer)
        FROM fixly_admin_auth_runtime;
    END IF;
    GRANT EXECUTE ON FUNCTION public.fixly_admin_session_insert(text,text,timestamptz,timestamptz,timestamptz),
      public.fixly_admin_session_read(text,timestamptz), public.fixly_admin_session_touch(text,timestamptz,timestamptz),
      public.fixly_admin_session_revoke(text) TO fixly_admin_auth_runtime;
  END IF;
END;
$$;

COMMIT;
