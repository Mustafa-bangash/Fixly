-- Run as the reviewed object owner after applying the migration. Provision the
-- fixly_admin_auth_runtime login separately with no memberships or elevated flags.
BEGIN;
GRANT USAGE ON SCHEMA public TO fixly_admin_auth_runtime;
GRANT EXECUTE ON FUNCTION public.fixly_admin_eligible(TEXT) TO fixly_admin_auth_runtime;
GRANT EXECUTE ON FUNCTION public.fixly_admin_lock_login(TEXT, TEXT) TO fixly_admin_auth_runtime;
GRANT SELECT ON public."AdminStaff" TO fixly_admin_auth_runtime;
GRANT SELECT, INSERT, UPDATE ("idleExpiresAt"), DELETE
  ON public."AdminSession" TO fixly_admin_auth_runtime;
GRANT INSERT ON public."AdminAuthEvent" TO fixly_admin_auth_runtime;
GRANT SELECT, INSERT, UPDATE ON public."AdminAuthThrottle" TO fixly_admin_auth_runtime;
COMMIT;
