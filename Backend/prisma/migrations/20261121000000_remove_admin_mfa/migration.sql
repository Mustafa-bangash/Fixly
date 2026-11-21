BEGIN;

CREATE OR REPLACE FUNCTION public.fixly_admin_revoke_on_staff_change() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT NEW."enabled" OR NEW."passwordHash" IS DISTINCT FROM OLD."passwordHash"
    OR NOT COALESCE('admin:access' = ANY(NEW."permissions"), false) THEN
    DELETE FROM public."AdminSession" WHERE "staffId" = NEW."userId";
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fixly_admin_revoke_on_role_loss() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM public."AdminStaff" WHERE "userId" = NEW."id" FOR UPDATE;
  DELETE FROM public."AdminSession" WHERE "staffId" = NEW."id";
  RETURN NEW;
END;
$$;

-- Serialize successful login with staff changes without UPDATE on AdminStaff.
CREATE FUNCTION public.fixly_admin_lock_login(staff_id TEXT, expected_hash TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM public."AdminStaff" AS staff
  WHERE staff."userId" = staff_id AND staff.enabled AND staff."passwordHash" = expected_hash
    AND 'admin:access' = ANY(staff.permissions)
  FOR UPDATE;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_lock_login(TEXT, TEXT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'fixly_admin_auth_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.fixly_admin_lock_login(TEXT, TEXT) TO fixly_admin_auth_runtime;
  END IF;
END;
$$;

DROP TABLE public."AdminRecoveryCode", public."AdminChallenge", public."AdminMfa";
ALTER TABLE public."AdminStaff"
  DROP COLUMN "enrollmentDigest",
  DROP COLUMN "enrollmentExpiresAt";

COMMIT;
