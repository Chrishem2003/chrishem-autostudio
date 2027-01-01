-- Run once in the Supabase SQL editor after deploying. Replace both placeholders.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('PASTE_CRON_SECRET_HERE', 'autostudio_cron_secret');

select cron.schedule('autostudio-enqueue', '* * * * *', $$
  select net.http_post(
    url := 'https://YOUR-DOMAIN/api/public/cron/run-scheduled',
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets where name = 'autostudio_cron_secret')))
$$);

-- Each call processes at most one queued run, so call often: every 5 seconds is up to 12 a minute.
select cron.schedule('autostudio-worker', '5 seconds', $$
  select net.http_post(
    url := 'https://YOUR-DOMAIN/api/public/cron/run-execution-job',
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets where name = 'autostudio_cron_secret')),
    timeout_milliseconds := 300000)
$$);
