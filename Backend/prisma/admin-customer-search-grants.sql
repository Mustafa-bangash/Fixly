-- Optional DBA provisioning after review. Apply as a trusted view owner with
-- SELECT on the referenced User columns (id, role, fullName, email, phone).
-- Keep direct User privileges away from the Admin auth runtime.
BEGIN;
CREATE OR REPLACE VIEW public.fixly_admin_customer_search WITH (security_barrier = true) AS
SELECT "id", "fullName", "email", "phone"
FROM public."User"
WHERE "role" = 'CUSTOMER';
REVOKE ALL ON public.fixly_admin_customer_search FROM PUBLIC;
GRANT SELECT ON public.fixly_admin_customer_search TO fixly_admin_auth_runtime;
COMMIT;
