-- Run as the reviewed view owner with SELECT on the referenced source columns.
-- Grant the Admin runtime access to these projections only.
BEGIN;

CREATE OR REPLACE VIEW public.fixly_admin_customer_details WITH (security_barrier = true) AS
SELECT "id", "fullName", "email", "phone", "isVerified", "profilePhotoUrl",
       "createdAt" AT TIME ZONE 'UTC' AS "createdAt"
FROM public."User"
WHERE "role" = 'CUSTOMER';

CREATE OR REPLACE VIEW public.fixly_admin_customer_activity WITH (security_barrier = true) AS
SELECT event."customerId", event."type", event."recordId", event."requestId", event."status",
       event."timestamp" AT TIME ZONE 'UTC' AS "timestamp"
FROM (
  SELECT request."customerId", milestone."type", request."id" AS "recordId",
         request."id" AS "requestId", request."status"::text AS "status", milestone."timestamp"
  FROM public."RepairRequest" AS request
  CROSS JOIN LATERAL (VALUES
    ('REQUEST_CREATED', request."createdAt"),
    ('REQUEST_SUBMITTED', request."submittedAt")
  ) AS milestone("type", "timestamp")

  UNION ALL

  SELECT request."customerId", 'BID_CREATED', bid."id", request."id",
         bid."status"::text, bid."createdAt"
  FROM public."Bid" AS bid
  JOIN public."RepairRequest" AS request ON request."id" = bid."requestId"

  UNION ALL

  SELECT job."customerId", milestone."type", job."id", job."requestId",
         job."status"::text, milestone."timestamp"
  FROM public."Job" AS job
  JOIN public."RepairRequest" AS request
    ON request."id" = job."requestId" AND request."customerId" = job."customerId"
  CROSS JOIN LATERAL (VALUES
    ('JOB_CONFIRMED', job."confirmedAt"),
    ('JOB_STARTED', job."startedAt"),
    ('JOB_COMPLETED', job."completedAt")
  ) AS milestone("type", "timestamp")
) AS event
JOIN public."User" AS customer ON customer."id" = event."customerId" AND customer."role" = 'CUSTOMER'
WHERE event."timestamp" IS NOT NULL;

REVOKE ALL ON public.fixly_admin_customer_details, public.fixly_admin_customer_activity FROM PUBLIC;
GRANT SELECT ON public.fixly_admin_customer_details, public.fixly_admin_customer_activity TO fixly_admin_auth_runtime;

COMMIT;
