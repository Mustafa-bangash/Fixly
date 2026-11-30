BEGIN;

-- SHARE conflicts with lifecycle/name updates and is held until the marketplace
-- write commits. Lock the parent before the child to keep the lock order stable.
CREATE FUNCTION public.fixly_marketplace_require_category(category_id text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE category_status public."ServiceCatalogStatus";
BEGIN
  SELECT "status" INTO category_status FROM public."ServiceCategory"
    WHERE id = category_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P4301', MESSAGE = 'FIXLY_MARKETPLACE_CATEGORY_NOT_FOUND';
  END IF;
  IF category_status <> 'ACTIVE' THEN
    RAISE EXCEPTION USING ERRCODE = 'P4302', MESSAGE = 'FIXLY_MARKETPLACE_SERVICE_UNAVAILABLE';
  END IF;
END;
$$;

CREATE FUNCTION public.fixly_marketplace_request_selection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE child_status public."ServiceCatalogStatus";
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('DRAFT', 'OPEN') THEN RETURN NEW; END IF;
  ELSE
    IF OLD."status" <> 'DRAFT' AND (
      NEW."status" = 'DRAFT'
      OR (NEW."status" = 'OPEN' AND OLD."status" <> 'OPEN')
      OR NEW."categoryId" IS DISTINCT FROM OLD."categoryId"
      OR NEW."subcategoryId" IS DISTINCT FROM OLD."subcategoryId"
    ) THEN
      RAISE EXCEPTION 'Published request classification and draft/open transitions are immutable'
        USING ERRCODE = '23514';
    END IF;

    IF NEW."categoryId" IS NOT DISTINCT FROM OLD."categoryId"
      AND NEW."subcategoryId" IS NOT DISTINCT FROM OLD."subcategoryId"
      AND NOT (OLD."status" = 'DRAFT' AND NEW."status" = 'OPEN') THEN
      RETURN NEW;
    END IF;
  END IF;

  PERFORM public.fixly_marketplace_require_category(NEW."categoryId");
  IF NEW."subcategoryId" IS NOT NULL THEN
    SELECT "status" INTO child_status FROM public."ServiceSubcategory"
      WHERE "categoryId" = NEW."categoryId" AND id = NEW."subcategoryId" FOR SHARE;
    -- The composite foreign key handles missing and mismatched children.
    IF child_status <> 'ACTIVE' THEN
      RAISE EXCEPTION USING ERRCODE = 'P4302', MESSAGE = 'FIXLY_MARKETPLACE_SERVICE_UNAVAILABLE';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Runs before the existing snapshot trigger.
CREATE TRIGGER fixly_catalog_marketplace_request
BEFORE INSERT OR UPDATE OF "categoryId", "subcategoryId", "status"
ON public."RepairRequest" FOR EACH ROW EXECUTE FUNCTION public.fixly_marketplace_request_selection();

CREATE FUNCTION public.fixly_marketplace_skill_selection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."removedAt" IS NULL THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM public.fixly_marketplace_require_category(NEW."categoryId");
    ELSIF OLD."removedAt" IS NOT NULL OR NEW."categoryId" IS DISTINCT FROM OLD."categoryId" THEN
      PERFORM public.fixly_marketplace_require_category(NEW."categoryId");
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- AFTER INSERT guards successful inserts while allowing the existing
-- ON CONFLICT DO NOTHING path for already-selected skills.
CREATE TRIGGER fixly_catalog_marketplace_skill
AFTER INSERT OR UPDATE OF "removedAt", "categoryId" ON public."ProviderSkill"
FOR EACH ROW EXECUTE FUNCTION public.fixly_marketplace_skill_selection();

CREATE FUNCTION public.fixly_marketplace_new_assessment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE category_id text;
BEGIN
  SELECT "categoryId" INTO STRICT category_id FROM public."ProviderSkill"
    WHERE id = NEW."skillId" FOR SHARE;
  PERFORM public.fixly_marketplace_require_category(category_id);
  RETURN NEW;
END;
$$;

-- The existing scheduling routine uses INSERT ... ON CONFLICT DO UPDATE.
-- An AFTER INSERT trigger gates only new assessment records.
CREATE TRIGGER fixly_catalog_marketplace_assessment
AFTER INSERT ON public."ProviderSkillAssessment"
FOR EACH ROW EXECUTE FUNCTION public.fixly_marketplace_new_assessment();

REVOKE ALL ON FUNCTION public.fixly_marketplace_require_category(text),
  public.fixly_marketplace_request_selection(), public.fixly_marketplace_skill_selection(),
  public.fixly_marketplace_new_assessment() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
    WHERE p.oid IN (
      'public.fixly_marketplace_require_category(text)'::regprocedure,
      'public.fixly_marketplace_request_selection()'::regprocedure,
      'public.fixly_marketplace_skill_selection()'::regprocedure,
      'public.fixly_marketplace_new_assessment()'::regprocedure
    ) AND a.grantee <> p.proowner
  ) THEN
    RAISE EXCEPTION 'Unexpected default grants on marketplace catalog functions';
  END IF;
END;
$$;

COMMIT;
