BEGIN;

-- Full Unicode case folding uses PostgreSQL 18+ and UTF-8.
DO $$
BEGIN
  IF current_setting('server_version_num')::integer < 180000 OR getdatabaseencoding() <> 'UTF8' THEN
    RAISE EXCEPTION 'Service catalog requires PostgreSQL 18+ with UTF-8 encoding';
  END IF;
END;
$$;

CREATE TYPE public."ServiceCatalogStatus" AS ENUM ('ACTIVE', 'DISABLED', 'ARCHIVED');

CREATE FUNCTION public.fixly_catalog_normalize(label text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog
AS $$
  SELECT btrim(regexp_replace(
    normalize(casefold(normalize(label, NFKC) COLLATE pg_catalog.pg_unicode_fast), NFKC)
      COLLATE pg_catalog."C",
    U&'[\0009-\000D\0020\0085\00A0\1680\2000-\200A\2028\2029\202F\205F\3000]+', ' ', 'g'));
$$;

-- Run before changing legacy rows or building the unique index.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM public."ServiceCategory"
    GROUP BY public.fixly_catalog_normalize("name") COLLATE pg_catalog."C"
    HAVING count(*) > 1 OR public.fixly_catalog_normalize("name") COLLATE pg_catalog."C" = ''
  ) THEN
    RAISE EXCEPTION 'Resolve blank or colliding normalized service category names before migrating';
  END IF;
END;
$$;

ALTER TABLE public."ServiceCategory"
  ADD COLUMN "status" public."ServiceCatalogStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "revision" integer NOT NULL DEFAULT 1,
  ADD COLUMN "seedKey" text,
  ADD CONSTRAINT "ServiceCategory_name_nonblank" CHECK (public.fixly_catalog_normalize("name") COLLATE pg_catalog."C" <> '');

CREATE UNIQUE INDEX "ServiceCategory_normalized_name_key"
  ON public."ServiceCategory" (public.fixly_catalog_normalize("name") COLLATE pg_catalog."C");
CREATE UNIQUE INDEX "ServiceCategory_seedKey_key" ON public."ServiceCategory" ("seedKey");

-- Match only recognized bootstrap labels. Keep the original ID and display label.
UPDATE public."ServiceCategory"
SET "seedKey" = public.fixly_catalog_normalize("name")
WHERE public.fixly_catalog_normalize("name") COLLATE pg_catalog."C" IN (
  'plumbing', 'electrician', 'carpenter', 'painter', 'sofa cleaning',
  'washroom cleaning', 'deep house cleaning', 'water tank cleaning'
);

CREATE TABLE public."ServiceSubcategory" (
  "id" text NOT NULL PRIMARY KEY,
  "categoryId" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "status" public."ServiceCatalogStatus" NOT NULL DEFAULT 'ACTIVE',
  "revision" integer NOT NULL DEFAULT 1,
  CONSTRAINT "ServiceSubcategory_name_nonblank" CHECK (public.fixly_catalog_normalize("name") COLLATE pg_catalog."C" <> ''),
  CONSTRAINT "ServiceSubcategory_categoryId_fkey" FOREIGN KEY ("categoryId")
    REFERENCES public."ServiceCategory" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "ServiceSubcategory_categoryId_id_key"
  ON public."ServiceSubcategory" ("categoryId", "id");
CREATE UNIQUE INDEX "ServiceSubcategory_category_normalized_name_key"
  ON public."ServiceSubcategory" ("categoryId" COLLATE pg_catalog."C", public.fixly_catalog_normalize("name") COLLATE pg_catalog."C");

CREATE VIEW public."ServiceSubcategoryAvailability" AS
SELECT child."id", child."categoryId",
       child."status" = 'ACTIVE' AND parent."status" = 'ACTIVE' AS "isAvailable"
FROM public."ServiceSubcategory" child
JOIN public."ServiceCategory" parent ON parent."id" = child."categoryId";

ALTER TABLE public."RepairRequest"
  ADD COLUMN "subcategoryId" text,
  ADD COLUMN "categoryNameSnapshot" text,
  ADD COLUMN "subcategoryNameSnapshot" text,
  ADD CONSTRAINT "RepairRequest_categoryId_subcategoryId_fkey" FOREIGN KEY ("categoryId", "subcategoryId")
    REFERENCES public."ServiceSubcategory" ("categoryId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX "RepairRequest_categoryId_subcategoryId_idx"
  ON public."RepairRequest" ("categoryId", "subcategoryId");

CREATE FUNCTION public.fixly_catalog_snapshot_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW."categoryId" IS DISTINCT FROM OLD."categoryId" THEN
    SELECT "name" INTO NEW."categoryNameSnapshot" FROM public."ServiceCategory" WHERE "id" = NEW."categoryId";
  ELSE
    NEW."categoryNameSnapshot" := OLD."categoryNameSnapshot";
  END IF;

  IF TG_OP = 'INSERT' OR NEW."subcategoryId" IS DISTINCT FROM OLD."subcategoryId" THEN
    SELECT "name" INTO NEW."subcategoryNameSnapshot" FROM public."ServiceSubcategory"
    WHERE "categoryId" = NEW."categoryId" AND "id" = NEW."subcategoryId";
  ELSE
    NEW."subcategoryNameSnapshot" := OLD."subcategoryNameSnapshot";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER fixly_catalog_snapshot_request
BEFORE INSERT OR UPDATE OF "categoryId", "subcategoryId", "categoryNameSnapshot", "subcategoryNameSnapshot"
ON public."RepairRequest" FOR EACH ROW EXECUTE FUNCTION public.fixly_catalog_snapshot_request();

CREATE TABLE public."ServiceCatalogAudit" (
  "id" bigserial PRIMARY KEY,
  "entityType" text NOT NULL,
  "entityId" text NOT NULL,
  "actor" text NOT NULL,
  "action" text NOT NULL,
  "reason" text NOT NULL,
  "before" jsonb,
  "after" jsonb NOT NULL,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ServiceCatalogAudit_entityType_entityId_id_idx"
  ON public."ServiceCatalogAudit" ("entityType", "entityId", "id");

CREATE FUNCTION public.fixly_catalog_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Catalog entries cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'ACTIVE' THEN
      RAISE EXCEPTION 'New catalog entries must be active' USING ERRCODE = '23514';
    END IF;
    NEW."revision" := 1;
    RETURN NEW;
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR (to_jsonb(NEW)->'categoryId') IS DISTINCT FROM (to_jsonb(OLD)->'categoryId')
    OR (to_jsonb(NEW)->'seedKey') IS DISTINCT FROM (to_jsonb(OLD)->'seedKey') THEN
    RAISE EXCEPTION 'Catalog identity cannot change' USING ERRCODE = '23514';
  END IF;

  IF OLD."status" = 'ARCHIVED' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Archived catalog entries cannot change' USING ERRCODE = '23514';
  END IF;

  IF NEW."status" <> OLD."status" AND NOT (
    (OLD."status" = 'ACTIVE' AND NEW."status" = 'DISABLED') OR
    (OLD."status" = 'DISABLED' AND NEW."status" IN ('ACTIVE', 'ARCHIVED'))
  ) THEN
    RAISE EXCEPTION 'Invalid catalog lifecycle transition' USING ERRCODE = '23514';
  END IF;

  NEW."revision" := OLD."revision";
  IF NEW IS DISTINCT FROM OLD THEN
    NEW."revision" := OLD."revision" + 1;
  END IF;
  RETURN NEW;
END;
$$;

-- Writers supply transaction-local context. Store the event in the same transaction.
CREATE FUNCTION public.fixly_catalog_record_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  audit_actor text := nullif(btrim(current_setting('fixly.catalog_actor', true)), '');
  audit_reason text := nullif(btrim(current_setting('fixly.catalog_reason', true)), '');
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  -- Preserve direct category creation by existing database callers.
  IF TG_OP = 'INSERT' AND TG_ARGV[0] = 'CATEGORY' AND audit_actor IS NULL AND audit_reason IS NULL THEN
    audit_actor := 'database:' || session_user;
    audit_reason := 'Direct category creation';
  END IF;
  IF audit_actor IS NULL OR audit_reason IS NULL THEN
    RAISE EXCEPTION 'Catalog writes require an audit actor and reason' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public."ServiceCatalogAudit" ("entityType", "entityId", "actor", "action", "reason", "before", "after")
  VALUES (TG_ARGV[0], NEW."id", audit_actor,
    CASE WHEN TG_OP = 'INSERT' THEN 'CREATE' WHEN NEW."status" <> OLD."status" THEN NEW."status"::text ELSE 'UPDATE' END,
    audit_reason, CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END, to_jsonb(NEW));
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.fixly_catalog_reject_audit_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Catalog audit is append-only' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER fixly_catalog_guard BEFORE INSERT OR UPDATE
ON public."ServiceCategory" FOR EACH ROW EXECUTE FUNCTION public.fixly_catalog_guard();
CREATE TRIGGER fixly_catalog_no_delete BEFORE DELETE OR TRUNCATE
ON public."ServiceCategory" FOR EACH STATEMENT EXECUTE FUNCTION public.fixly_catalog_guard();
CREATE TRIGGER fixly_catalog_audit AFTER INSERT OR UPDATE
ON public."ServiceCategory" FOR EACH ROW EXECUTE FUNCTION public.fixly_catalog_record_audit('CATEGORY');

CREATE TRIGGER fixly_catalog_guard BEFORE INSERT OR UPDATE
ON public."ServiceSubcategory" FOR EACH ROW EXECUTE FUNCTION public.fixly_catalog_guard();
CREATE TRIGGER fixly_catalog_no_delete BEFORE DELETE OR TRUNCATE
ON public."ServiceSubcategory" FOR EACH STATEMENT EXECUTE FUNCTION public.fixly_catalog_guard();
CREATE TRIGGER fixly_catalog_audit AFTER INSERT OR UPDATE
ON public."ServiceSubcategory" FOR EACH ROW EXECUTE FUNCTION public.fixly_catalog_record_audit('SUBCATEGORY');

CREATE TRIGGER fixly_catalog_audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
ON public."ServiceCatalogAudit" FOR EACH STATEMENT EXECUTE FUNCTION public.fixly_catalog_reject_audit_mutation();

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON
  public."ServiceCategory", public."ServiceSubcategory" FROM PUBLIC;
REVOKE ALL ON public."ServiceCatalogAudit", public."ServiceCatalogAudit_id_seq" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fixly_catalog_snapshot_request() FROM PUBLIC;

COMMIT;
