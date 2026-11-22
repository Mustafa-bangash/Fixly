BEGIN;

CREATE TABLE public."AdminStaff" (
  "userId" TEXT PRIMARY KEY REFERENCES public."User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "email" TEXT NOT NULL UNIQUE CHECK ("email" = lower(btrim("email"))),
  "passwordHash" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "enrollmentDigest" TEXT,
  "enrollmentExpiresAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("enrollmentDigest" IS NULL) = ("enrollmentExpiresAt" IS NULL))
);

CREATE TABLE public."AdminMfa" (
  "staffId" TEXT PRIMARY KEY REFERENCES public."AdminStaff"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  "encryptedSecret" TEXT NOT NULL,
  "lastCounter" BIGINT NOT NULL,
  "enrolledAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public."AdminChallenge" (
  "digest" TEXT PRIMARY KEY,
  "staffId" TEXT NOT NULL UNIQUE REFERENCES public."AdminStaff"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  "pendingSecret" TEXT
);

CREATE TABLE public."AdminSession" (
  "digest" TEXT PRIMARY KEY,
  "staffId" TEXT NOT NULL REFERENCES public."AdminStaff"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "idleExpiresAt" TIMESTAMPTZ NOT NULL,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  CHECK ("idleExpiresAt" <= "expiresAt")
);
CREATE INDEX "AdminSession_staffId_idx" ON public."AdminSession"("staffId");
CREATE INDEX "AdminSession_idleExpiresAt_idx" ON public."AdminSession"("idleExpiresAt");

CREATE TABLE public."AdminRecoveryCode" (
  "digest" TEXT PRIMARY KEY,
  "staffId" TEXT NOT NULL REFERENCES public."AdminStaff"("userId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AdminRecoveryCode_staffId_idx" ON public."AdminRecoveryCode"("staffId");

CREATE TABLE public."AdminAuthEvent" (
  "id" TEXT PRIMARY KEY,
  "staffId" TEXT,
  "event" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AdminAuthEvent_createdAt_idx" ON public."AdminAuthEvent"("createdAt");

CREATE TABLE public."AdminAuthThrottle" (
  "digest" TEXT PRIMARY KEY,
  "attempts" INTEGER NOT NULL,
  "expiresAt" TIMESTAMPTZ NOT NULL
);
CREATE INDEX "AdminAuthThrottle_expiresAt_idx" ON public."AdminAuthThrottle"("expiresAt");

-- Verify the live marketplace role without exposing any User columns to Admin.
CREATE FUNCTION public.fixly_admin_eligible(staff_id TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."User" AS u
    JOIN public."AdminStaff" AS s ON s."userId" = u."id"
    WHERE s."userId" = staff_id AND u."role" = 'ADMIN' AND u."isVerified"
  );
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_eligible(TEXT) FROM PUBLIC;

CREATE FUNCTION public.fixly_admin_revoke_on_staff_change() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT NEW."enabled" OR NEW."passwordHash" IS DISTINCT FROM OLD."passwordHash"
    OR NOT COALESCE('admin:access' = ANY(NEW."permissions"), false) THEN
    DELETE FROM public."AdminSession" WHERE "staffId" = NEW."userId";
    DELETE FROM public."AdminChallenge" WHERE "staffId" = NEW."userId";
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_revoke_on_staff_change() FROM PUBLIC;
CREATE TRIGGER "AdminStaff_revoke_sessions"
AFTER UPDATE OF "enabled", "passwordHash", "permissions" ON public."AdminStaff"
FOR EACH ROW EXECUTE FUNCTION public.fixly_admin_revoke_on_staff_change();

-- Serialize marketplace role loss with concurrent Admin session issuance.
CREATE FUNCTION public.fixly_admin_revoke_on_role_loss() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM public."AdminStaff" WHERE "userId" = NEW."id" FOR UPDATE;
  DELETE FROM public."AdminSession" WHERE "staffId" = NEW."id";
  DELETE FROM public."AdminChallenge" WHERE "staffId" = NEW."id";
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_revoke_on_role_loss() FROM PUBLIC;
CREATE TRIGGER "User_revoke_admin_sessions"
AFTER UPDATE OF "role", "isVerified" ON public."User"
FOR EACH ROW WHEN (
  OLD."role" = 'ADMIN' AND OLD."isVerified" AND (NEW."role" <> 'ADMIN' OR NOT NEW."isVerified")
) EXECUTE FUNCTION public.fixly_admin_revoke_on_role_loss();

REVOKE ALL ON public."AdminStaff", public."AdminMfa", public."AdminChallenge",
  public."AdminSession", public."AdminRecoveryCode", public."AdminAuthEvent",
  public."AdminAuthThrottle" FROM PUBLIC;

COMMIT;
