-- These run only as triggers; nobody needs to call them through the API.
revoke all on function public.enforce_run_limit() from public, anon, authenticated;
revoke all on function public.enforce_live_limit() from public, anon, authenticated;
