BEGIN;

CREATE TABLE public."ProviderActivityAccessAudit" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL CHECK ("endpoint" IN ('summary', 'bids', 'jobs')),
    "filters" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT "ProviderActivityAccessAudit_pkey" PRIMARY KEY ("id")
);

CREATE VIEW public.fixly_admin_provider_activity_ids WITH (security_barrier = true) AS
SELECT p."userId" AS "providerId"
FROM public."ProviderProfile" p
JOIN public."User" u ON u."id" = p."userId" AND u."role" = 'PROVIDER';

CREATE VIEW public.fixly_admin_provider_activity_bids WITH (security_barrier = true) AS
SELECT b."providerId", b."id", b."requestId", r."categoryId", c."name" AS "categoryName",
       b."price", b."etaMinutes", b."createdAt", b."status" AS "bidStatus",
       r."status" AS "requestStatus"
FROM public."Bid" b
JOIN public.fixly_admin_provider_activity_ids p ON p."providerId" = b."providerId"
JOIN public."RepairRequest" r ON r."id" = b."requestId"
JOIN public."ServiceCategory" c ON c."id" = r."categoryId";

CREATE VIEW public.fixly_admin_provider_activity_jobs WITH (security_barrier = true) AS
SELECT j."providerId", j."id", j."requestId", j."acceptedBidId", r."categoryId",
       c."name" AS "categoryName", b."price" AS "acceptedBidPrice", j."confirmedAt",
       j."startedAt", j."completedAt", j."status" AS "jobStatus", r."status" AS "requestStatus"
FROM public."Job" j
JOIN public.fixly_admin_provider_activity_ids p ON p."providerId" = j."providerId"
JOIN public."RepairRequest" r ON r."id" = j."requestId" AND r."customerId" = j."customerId"
JOIN public."Bid" b ON b."id" = j."acceptedBidId"
  AND b."requestId" = j."requestId" AND b."providerId" = j."providerId" AND b."status" = 'ACCEPTED'
JOIN public."ServiceCategory" c ON c."id" = r."categoryId";

CREATE FUNCTION public.fixly_admin_read_provider_activity(
    session_digest text, staff_id text, provider_id uuid, endpoint text,
    from_date date, to_date date, category_id uuid, page_number integer,
    bid_status public."BidStatus", request_status public."RequestStatus", job_status public."JobStatus"
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
SET DateStyle = 'ISO, YMD' SET TimeZone = 'UTC'
AS $$
DECLARE
    actor_id text;
    staff_enabled boolean;
    staff_permissions text[];
    eligible boolean;
    idle_expiry timestamptz;
    absolute_expiry timestamptz;
    decision_time timestamptz;
    lower_utc timestamp;
    upper_utc timestamp;
    filters jsonb;
    result jsonb;
    items jsonb;
    row_limit integer;
    row_offset integer;
BEGIN
    IF provider_id IS NULL OR from_date IS NULL OR to_date IS NULL
       OR NOT isfinite(from_date) OR NOT isfinite(to_date)
       OR from_date NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
       OR to_date NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
       OR to_date - from_date NOT BETWEEN 0 AND 364
       OR NOT COALESCE(CASE endpoint
         WHEN 'summary' THEN page_number IS NULL AND bid_status IS NULL AND request_status IS NULL AND job_status IS NULL
         WHEN 'bids' THEN page_number BETWEEN 1 AND 1000 AND job_status IS NULL
         WHEN 'jobs' THEN page_number BETWEEN 1 AND 1000 AND bid_status IS NULL AND request_status IS NULL
       END, false) THEN
        RAISE EXCEPTION 'Invalid activity filters' USING ERRCODE = '22023';
    END IF;

    IF session_digest IS NULL OR octet_length(session_digest) <> 64
       OR session_digest !~ '^[0-9a-f]{64}$' OR staff_id IS NULL THEN
        RAISE EXCEPTION 'Admin session required' USING ERRCODE = 'FA401';
    END IF;

    -- Check the pairing before locking any actor rows, then recheck under lock.
    IF NOT EXISTS (SELECT FROM public."AdminSession" s
                   WHERE s."digest" = session_digest AND s."staffId" = staff_id) THEN
        RAISE EXCEPTION 'Admin session required' USING ERRCODE = 'FA401';
    END IF;

    -- Staff before session follows staff revocation. Role revocation holds User first
    -- and then locks staff. NOWAIT on User avoids that lock inversion.
    SELECT a."enabled", a."permissions" INTO staff_enabled, staff_permissions
    FROM public."AdminStaff" a WHERE a."userId" = staff_id FOR SHARE;
    BEGIN
        SELECT u."role" = 'ADMIN' AND u."isVerified" INTO eligible
        FROM public."User" u WHERE u."id" = staff_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
        RAISE EXCEPTION 'Admin eligibility lock busy' USING ERRCODE = 'FA503';
    END;
    SELECT s."staffId", s."idleExpiresAt", s."expiresAt" INTO actor_id, idle_expiry, absolute_expiry
    FROM public."AdminSession" s
    WHERE s."digest" = session_digest AND s."staffId" = staff_id FOR SHARE;

    decision_time := clock_timestamp();
    IF actor_id IS NULL OR staff_enabled IS DISTINCT FROM true OR eligible IS DISTINCT FROM true
       OR idle_expiry <= decision_time OR absolute_expiry <= decision_time THEN
        RAISE EXCEPTION 'Admin session required' USING ERRCODE = 'FA401';
    END IF;
    IF NOT staff_permissions @> ARRAY['admin:access', 'providers:activity:read'] THEN
        RAISE EXCEPTION 'Activity permission required' USING ERRCODE = 'FA403';
    END IF;

    IF NOT EXISTS (SELECT FROM public.fixly_admin_provider_activity_ids p WHERE p."providerId" = provider_id::text) THEN
        RETURN NULL;
    END IF;

    lower_utc := (from_date::timestamp AT TIME ZONE 'Asia/Karachi') AT TIME ZONE 'UTC';
    upper_utc := ((to_date + 1)::timestamp AT TIME ZONE 'Asia/Karachi') AT TIME ZONE 'UTC';
    filters := jsonb_strip_nulls(jsonb_build_object(
        'from', from_date, 'to', to_date, 'timeZone', 'Asia/Karachi', 'categoryId', category_id,
        'page', page_number, 'bidStatus', bid_status, 'requestStatus', request_status, 'jobStatus', job_status
    ));
    result := jsonb_build_object('providerId', provider_id, 'filters', filters, 'interval', jsonb_build_object(
        'from', lower_utc AT TIME ZONE 'UTC', 'to', upper_utc AT TIME ZONE 'UTC'
    ));
    row_limit := CASE WHEN page_number = 1000 THEN 20 ELSE 21 END;
    row_offset := (page_number - 1) * 20;

    IF endpoint = 'summary' THEN
        SELECT result || jsonb_build_object('metrics', to_jsonb(metrics)) INTO result FROM (

  WITH bids AS MATERIALIZED (
    SELECT "requestId", "bidStatus", "requestStatus"
    FROM public.fixly_admin_provider_activity_bids
    WHERE "providerId" = provider_id::text AND "createdAt" >= lower_utc AND "createdAt" < upper_utc
      AND (category_id::text IS NULL OR "categoryId" = category_id::text)
  ), jobs AS MATERIALIZED (
    SELECT "requestId", "requestStatus", "jobStatus",
           "confirmedAt" >= lower_utc AND "confirmedAt" < upper_utc AS confirmed,
           "startedAt" >= lower_utc AND "startedAt" < upper_utc AND "startedAt" >= "confirmedAt" AS started,
           "completedAt" >= lower_utc AND "completedAt" < upper_utc AND "completedAt" >= "confirmedAt"
           AND ("startedAt" IS NULL OR "startedAt" BETWEEN "confirmedAt" AND "completedAt") AS completed
    FROM public.fixly_admin_provider_activity_jobs
    WHERE "providerId" = provider_id::text AND (category_id::text IS NULL OR "categoryId" = category_id::text)
      AND (("confirmedAt" >= lower_utc AND "confirmedAt" < upper_utc)
        OR ("startedAt" >= lower_utc AND "startedAt" < upper_utc)
        OR ("completedAt" >= lower_utc AND "completedAt" < upper_utc AND "jobStatus" = 'COMPLETED' AND "requestStatus" = 'COMPLETED'))
  )
  SELECT
    (SELECT count(*) FROM bids) AS "submittedBids",
    (SELECT count(DISTINCT "requestId") FROM bids) AS "distinctRequestsBidOn",
    (SELECT jsonb_object_agg(status, total) FROM (
      SELECT "bidStatus" AS status, count(*) AS total FROM bids GROUP BY "bidStatus"
    ) counts) AS "currentBidStatuses",
    (SELECT count(*) FROM jobs WHERE confirmed) AS "confirmedBookings",
    (SELECT count(*) FROM jobs WHERE started) AS "startedJobs",
    (SELECT count(*) FROM jobs WHERE completed AND "jobStatus" = 'COMPLETED' AND "requestStatus" = 'COMPLETED') AS "recordedCompletions",
    (SELECT jsonb_object_agg(status, total) FROM (
      SELECT "jobStatus" AS status, count(*) AS total FROM jobs WHERE confirmed GROUP BY "jobStatus"
    ) counts) AS "currentJobStatuses",
    (SELECT count(*) FROM (
      SELECT "requestId" FROM bids WHERE "requestStatus" = 'CANCELLED'
      UNION
      SELECT "requestId" FROM jobs WHERE confirmed AND "requestStatus" = 'CANCELLED'
    ) links) AS "currentlyCancelledLinkedRequests"

        ) AS metrics;
    ELSE
        IF endpoint = 'bids' THEN
            SELECT COALESCE(jsonb_agg(to_jsonb(row_data) ORDER BY row_data."submittedAt" DESC, row_data."bidId" DESC), '[]'::jsonb) INTO items FROM (
    SELECT id AS "bidId", "requestId", "categoryId", "categoryName", price::text AS "quotedPrice",
           "etaMinutes", "createdAt" AT TIME ZONE 'UTC' AS "submittedAt", "bidStatus", "requestStatus"
    FROM public.fixly_admin_provider_activity_bids
    WHERE "providerId" = provider_id::text AND "createdAt" >= lower_utc AND "createdAt" < upper_utc AND (category_id::text IS NULL OR "categoryId" = category_id::text)
      AND (bid_status::public."BidStatus" IS NULL OR "bidStatus" = bid_status)
      AND (request_status::public."RequestStatus" IS NULL OR "requestStatus" = request_status)
    ORDER BY "createdAt" DESC, id DESC LIMIT row_limit OFFSET row_offset
  ) AS row_data;
        ELSE
            SELECT COALESCE(jsonb_agg(to_jsonb(row_data) ORDER BY row_data."confirmedAt" DESC, row_data."jobId" DESC), '[]'::jsonb) INTO items FROM (
    SELECT id AS "jobId", "requestId", "acceptedBidId", "categoryId", "categoryName", "acceptedBidPrice"::text,
           "confirmedAt" AT TIME ZONE 'UTC' AS "confirmedAt", "startedAt" AT TIME ZONE 'UTC' AS "startedAt",
           "completedAt" AT TIME ZONE 'UTC' AS "completedAt", "jobStatus", "requestStatus",
           array_remove(ARRAY[
             CASE WHEN "startedAt" < "confirmedAt" THEN 'START_BEFORE_CONFIRMATION' END,
             CASE WHEN "completedAt" < "confirmedAt" THEN 'COMPLETION_BEFORE_CONFIRMATION' END,
             CASE WHEN "completedAt" < "startedAt" THEN 'COMPLETION_BEFORE_START' END,
             CASE WHEN "jobStatus" = 'COMPLETED' AND "requestStatus" = 'COMPLETED' AND "completedAt" IS NULL THEN 'COMPLETION_TIMESTAMP_MISSING' END,
             CASE WHEN ("jobStatus" = 'COMPLETED') <> ("requestStatus" = 'COMPLETED')
               OR ("completedAt" IS NOT NULL AND ("jobStatus" <> 'COMPLETED' OR "requestStatus" <> 'COMPLETED')) THEN 'COMPLETION_STATUS_MISMATCH' END
           ], NULL) AS "dataQualityIssues"
    FROM public.fixly_admin_provider_activity_jobs AS j
    WHERE "providerId" = provider_id::text AND j."confirmedAt" >= lower_utc AND j."confirmedAt" < upper_utc AND (category_id::text IS NULL OR "categoryId" = category_id::text)
      AND (job_status::public."JobStatus" IS NULL OR "jobStatus" = job_status)
    ORDER BY j."confirmedAt" DESC, id DESC LIMIT row_limit OFFSET row_offset
  ) AS row_data;
        END IF;
        result := result || jsonb_build_object(
            endpoint, CASE WHEN jsonb_array_length(items) > 20 THEN items - 20 ELSE items END,
            'pagination', jsonb_build_object('page', page_number, 'pageSize', 20, 'hasNext', jsonb_array_length(items) > 20)
        );
    END IF;

    INSERT INTO public."ProviderActivityAccessAudit" ("id", "staffId", "providerId", "endpoint", "filters")
    VALUES (gen_random_uuid()::text, actor_id, provider_id::text, endpoint, filters);
    RETURN result;
END;
$$;


REVOKE ALL ON public."ProviderActivityAccessAudit", public.fixly_admin_provider_activity_ids,
  public.fixly_admin_provider_activity_bids, public.fixly_admin_provider_activity_jobs FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fixly_admin_read_provider_activity(
  text, text, uuid, text, date, date, uuid, integer, public."BidStatus", public."RequestStatus", public."JobStatus"
) FROM PUBLIC;

COMMIT;
