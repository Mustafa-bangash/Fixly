BEGIN;

-- Only these entry points are granted to the isolated catalog login.
CREATE FUNCTION public.fixly_catalog_staff(token text, permission text, lock_staff boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor text;
BEGIN
  IF token IS NULL OR token !~ '^[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION 'Catalog access denied' USING ERRCODE = 'FC403';
  END IF;

  SELECT s."staffId" INTO actor
  FROM public."AdminSession" s
  JOIN public."AdminStaff" a ON a."userId" = s."staffId"
  JOIN public."User" u ON u."id" = a."userId"
  WHERE s."digest" = encode(sha256(convert_to(token, 'UTF8')), 'hex')
    AND s."idleExpiresAt" > clock_timestamp() AT TIME ZONE 'UTC'
    AND s."expiresAt" > clock_timestamp() AT TIME ZONE 'UTC'
    AND a."enabled" AND u."role" = 'ADMIN' AND u."isVerified"
    AND a."permissions" @> ARRAY['admin:access', permission];

  IF lock_staff AND actor IS NOT NULL THEN
    -- Match Admin's staff/user authorization lock order before locking the session.
    PERFORM 1 FROM public."AdminStaff" a JOIN public."User" u ON u."id" = a."userId"
    WHERE a."userId" = actor AND a."enabled" AND u."role" = 'ADMIN' AND u."isVerified"
      AND a."permissions" @> ARRAY['admin:access', permission]
    FOR SHARE OF a, u;
    IF NOT FOUND THEN
      actor := NULL;
    ELSE
      SELECT s."staffId" INTO actor FROM public."AdminSession" s
      WHERE s."digest" = encode(sha256(convert_to(token, 'UTF8')), 'hex')
        AND s."staffId" = actor AND s."idleExpiresAt" > clock_timestamp() AT TIME ZONE 'UTC'
        AND s."expiresAt" > clock_timestamp() AT TIME ZONE 'UTC'
      FOR SHARE OF s;
    END IF;
  END IF;

  IF actor IS NULL THEN
    RAISE EXCEPTION 'Catalog access denied' USING ERRCODE = 'FC403';
  END IF;
  RETURN actor;
END;
$$;

CREATE FUNCTION public.fixly_admin_catalog_read(
  token text, subcategory boolean, parent_id text, entry_id text, history boolean,
  search text, status_filter public."ServiceCatalogStatus", page_no integer, before_id bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
DECLARE page_offset integer;
BEGIN
  PERFORM public.fixly_catalog_staff(token,
    CASE WHEN history THEN 'categories:audit:read' ELSE 'categories:read' END, false);
  IF page_no IS NULL OR page_no NOT BETWEEN 1 AND 1000 OR subcategory IS NULL OR history IS NULL
     OR subcategory <> (parent_id IS NOT NULL) OR (history AND entry_id IS NULL)
     OR parent_id !~ '^[A-Za-z0-9_-]{1,128}$' OR entry_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR char_length(search) > 120 OR before_id < 1 OR (NOT history AND before_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid catalog input' USING ERRCODE = 'FC400';
  END IF;
  page_offset := (page_no - 1) * 20;

  IF subcategory AND NOT EXISTS (SELECT FROM public."ServiceCategory" WHERE id = parent_id) THEN
    RAISE EXCEPTION 'Catalog parent not found' USING ERRCODE = 'FC404';
  END IF;

  IF entry_id IS NOT NULL THEN
    IF subcategory THEN
      SELECT to_jsonb(c) || jsonb_build_object('isAvailable', v."isAvailable") INTO result
      FROM public."ServiceSubcategory" c JOIN public."ServiceSubcategoryAvailability" v ON v.id = c.id
      WHERE c.id = entry_id AND c."categoryId" = parent_id;
    ELSE
      SELECT to_jsonb(c) - 'seedKey' INTO result FROM public."ServiceCategory" c WHERE c.id = entry_id;
    END IF;
    IF result IS NULL THEN
      RAISE EXCEPTION 'Catalog entry not found' USING ERRCODE = 'FC404';
    END IF;
    IF NOT history THEN RETURN result; END IF;

    SELECT coalesce(jsonb_agg(to_jsonb(event) ORDER BY event.id::bigint DESC), '[]') INTO result
    FROM (
      SELECT id::text, actor, action, reason, before - 'seedKey' AS before, after - 'seedKey' AS after, "createdAt",
        coalesce(after->>'name', before->>'name', result->>'name') AS "displayName"
      FROM public."ServiceCatalogAudit" a
      WHERE "entityType" = CASE WHEN subcategory THEN 'SUBCATEGORY' ELSE 'CATEGORY' END AND "entityId" = entry_id
        AND (before_id IS NULL OR a.id < before_id)
      ORDER BY a.id DESC LIMIT 21
    ) event;
  ELSIF subcategory THEN
    SELECT coalesce(jsonb_agg(to_jsonb(entry) ORDER BY entry.name, entry.id), '[]') INTO result
    FROM (
      SELECT c.*, v."isAvailable"
      FROM public."ServiceSubcategory" c JOIN public."ServiceSubcategoryAvailability" v ON v.id = c.id
      WHERE c."categoryId" = parent_id AND (status_filter IS NULL OR c.status = status_filter)
        AND (search IS NULL OR strpos(public.fixly_catalog_normalize(c.name) COLLATE pg_catalog."C", public.fixly_catalog_normalize(search)) > 0)
      ORDER BY c.name, c.id LIMIT 21 OFFSET page_offset
    ) entry;
  ELSE
    SELECT coalesce(jsonb_agg(to_jsonb(entry) - 'seedKey' ORDER BY entry.name, entry.id), '[]') INTO result
    FROM (
      SELECT c.* FROM public."ServiceCategory" c
      WHERE (status_filter IS NULL OR c.status = status_filter)
        AND (search IS NULL OR strpos(public.fixly_catalog_normalize(c.name) COLLATE pg_catalog."C", public.fixly_catalog_normalize(search)) > 0)
      ORDER BY c.name, c.id LIMIT 21 OFFSET page_offset
    ) entry;
  END IF;
  RETURN result;
END;
$$;

CREATE FUNCTION public.fixly_admin_catalog_write(
  token text, operation text, parent_id text, entry_id text, expected_revision integer,
  label text, details text, set_details boolean, reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
SET fixly.catalog_actor = '' SET fixly.catalog_reason = '' AS $$
DECLARE actor text;
DECLARE revision_now integer;
DECLARE state_now public."ServiceCatalogStatus";
DECLARE state_next public."ServiceCatalogStatus";
DECLARE parent_state public."ServiceCatalogStatus";
DECLARE result jsonb;
BEGIN
  IF operation IS NULL OR operation NOT IN ('create', 'update', 'disable', 'enable', 'archive') THEN
    RAISE EXCEPTION 'Invalid catalog operation' USING ERRCODE = 'FC400';
  END IF;
  actor := public.fixly_catalog_staff(token, 'categories:' || operation, true);
  IF set_details IS NULL OR char_length(details) > 2000
     OR (NOT set_details AND details IS NOT NULL)
     OR (operation IN ('create', 'update') AND reason IS NOT NULL)
     OR (label IS NOT NULL AND (char_length(label) > 120 OR public.fixly_catalog_normalize(label) COLLATE pg_catalog."C" = ''))
     OR (parent_id IS NOT NULL AND parent_id !~ '^[A-Za-z0-9_-]{1,128}$')
     OR (operation = 'create' AND (label IS NULL OR entry_id IS NOT NULL OR expected_revision IS NOT NULL))
     OR (operation <> 'create' AND (entry_id IS NULL OR entry_id !~ '^[A-Za-z0-9_-]{1,128}$'
          OR expected_revision IS NULL OR expected_revision < 1))
     OR (operation = 'update' AND label IS NULL AND NOT set_details)
     OR (operation IN ('disable', 'enable', 'archive') AND
         (label IS NOT NULL OR set_details OR reason IS NULL OR public.fixly_catalog_normalize(reason) COLLATE pg_catalog."C" = ''))
     OR char_length(reason) > 500 THEN
    RAISE EXCEPTION 'Invalid catalog input' USING ERRCODE = 'FC400';
  END IF;

  IF parent_id IS NOT NULL THEN
    SELECT status INTO parent_state FROM public."ServiceCategory" WHERE id = parent_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Catalog parent not found' USING ERRCODE = 'FC404'; END IF;
    IF operation = 'create' AND parent_state = 'ARCHIVED' THEN
      RAISE EXCEPTION 'Catalog parent is archived' USING ERRCODE = 'FC409';
    END IF;
  END IF;

  IF operation <> 'create' THEN
    IF parent_id IS NULL THEN
      SELECT revision, status INTO revision_now, state_now
      FROM public."ServiceCategory" WHERE id = entry_id FOR UPDATE;
    ELSE
      SELECT revision, status INTO revision_now, state_now
      FROM public."ServiceSubcategory" WHERE id = entry_id AND "categoryId" = parent_id FOR UPDATE;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'Catalog entry not found' USING ERRCODE = 'FC404'; END IF;
    IF revision_now <> expected_revision THEN
      RAISE EXCEPTION 'Catalog revision is stale' USING ERRCODE = 'FC412';
    END IF;
    IF state_now = 'ARCHIVED'
       OR (operation = 'disable' AND state_now <> 'ACTIVE')
       OR (operation IN ('enable', 'archive') AND state_now <> 'DISABLED') THEN
      RAISE EXCEPTION 'Invalid catalog lifecycle transition' USING ERRCODE = 'FC409';
    END IF;
  END IF;

  state_next := CASE operation WHEN 'disable' THEN 'DISABLED' WHEN 'enable' THEN 'ACTIVE'
    WHEN 'archive' THEN 'ARCHIVED' ELSE state_now END;
  PERFORM set_config('fixly.catalog_actor', actor, true);
  PERFORM set_config('fixly.catalog_reason', coalesce(reason, 'Admin catalog ' || operation), true);

  IF parent_id IS NULL THEN
    IF operation = 'create' THEN
      INSERT INTO public."ServiceCategory" AS c (id, name, description)
      VALUES (gen_random_uuid()::text, label, details) RETURNING to_jsonb(c) - 'seedKey' INTO result;
    ELSE
      UPDATE public."ServiceCategory" AS c
      SET name = coalesce(label, c.name), description = CASE WHEN set_details THEN details ELSE c.description END,
          status = state_next
      WHERE c.id = entry_id AND c.revision = expected_revision RETURNING to_jsonb(c) - 'seedKey' INTO result;
    END IF;
  ELSE
    IF operation = 'create' THEN
      INSERT INTO public."ServiceSubcategory" AS c (id, "categoryId", name, description)
      VALUES (gen_random_uuid()::text, parent_id, label, details) RETURNING to_jsonb(c) INTO result;
    ELSE
      UPDATE public."ServiceSubcategory" AS c
      SET name = coalesce(label, c.name), description = CASE WHEN set_details THEN details ELSE c.description END,
          status = state_next
      WHERE c.id = entry_id AND c."categoryId" = parent_id AND c.revision = expected_revision RETURNING to_jsonb(c) INTO result;
    END IF;
    result := result || jsonb_build_object('isAvailable', parent_state = 'ACTIVE' AND result->>'status' = 'ACTIVE');
  END IF;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.fixly_catalog_staff(text,text,boolean),
  public.fixly_catalog_record_audit(),
  public.fixly_admin_catalog_read(text,boolean,text,text,boolean,text,public."ServiceCatalogStatus",integer,bigint),
  public.fixly_admin_catalog_write(text,text,text,text,integer,text,text,boolean,text)
  FROM PUBLIC;

COMMIT;
