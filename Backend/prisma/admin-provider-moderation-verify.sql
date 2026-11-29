-- Read-only verification. Supply the same -v marketplace_role as provisioning.
BEGIN READ ONLY;
SET LOCAL fixly.moderation_marketplace_role = :'marketplace_role';
\ir admin-provider-moderation-verify-body.sql
COMMIT;
