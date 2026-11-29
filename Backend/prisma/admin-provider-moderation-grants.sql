-- Run on the intended database as the reviewed object owner with ON_ERROR_STOP.
-- The marketplace login is supplied with -v marketplace_role=YOUR_RUNTIME_ROLE.
BEGIN;
SET LOCAL fixly.moderation_marketplace_role = :'marketplace_role';
REVOKE EXECUTE ON FUNCTION public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,text,integer)
  FROM fixly_admin_auth_runtime;
REVOKE SELECT ("commandId", "providerId", state) ON public."ProviderModerationEvent" FROM :"marketplace_role";
REVOKE SELECT, UPDATE (attempts, "claimToken", "nextAttemptAt", "deliveredAt")
  ON public."ProviderModerationDelivery" FROM :"marketplace_role";
GRANT USAGE ON SCHEMA public TO fixly_admin_feature_runtime, fixly_provider_notice_runtime;
GRANT EXECUTE ON FUNCTION public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,boolean,text,integer),
  public.fixly_admin_emergency_follow_ups(text,text,uuid,uuid,integer) TO fixly_admin_feature_runtime;
GRANT EXECUTE ON FUNCTION public.fixly_claim_provider_notice(uuid),
  public.fixly_finish_provider_notice(uuid,uuid,boolean) TO fixly_provider_notice_runtime;
GRANT EXECUTE ON FUNCTION public.fixly_lock_provider_marketplace(text,integer,boolean) TO :"marketplace_role";
GRANT SELECT ("providerModerationState", "providerLocationEpoch") ON public."User" TO :"marketplace_role";
GRANT SELECT ("providerEpoch"), INSERT ("providerEpoch"), UPDATE ("providerEpoch")
  ON public."BookingLiveLocation" TO :"marketplace_role";
\ir admin-provider-moderation-verify-body.sql
COMMIT;
