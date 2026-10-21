-- =====================================================================
-- Outil de suivi financier : planification nocturne des synchronisations
-- pg_cron fonctionne en UTC : 2 h UTC = 3 h (hiver) ou 4 h (été) à Paris.
-- La clé secrète « fin_sync » est lue dans Vault au moment de l'appel ; elle
-- n'apparaît ni dans ce fichier ni dans la définition des tâches.
-- =====================================================================

select cron.schedule(
  'fin-sync-evoliz',
  '0 2 * * *',
  $$
  select net.http_post(
    url := 'https://hhkofvbptnrtwbazftlm.supabase.co/functions/v1/fin-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'fin_sync_secret_key')
    ),
    body := '{"source": "evoliz"}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

select cron.schedule(
  'fin-sync-payfit',
  '20 2 * * *',
  $$
  select net.http_post(
    url := 'https://hhkofvbptnrtwbazftlm.supabase.co/functions/v1/fin-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'fin_sync_secret_key')
    ),
    body := '{"source": "payfit"}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

select cron.schedule(
  'fin-sync-airtable',
  '30 2 * * *',
  $$
  select net.http_post(
    url := 'https://hhkofvbptnrtwbazftlm.supabase.co/functions/v1/fin-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'fin_sync_secret_key')
    ),
    body := '{"source": "airtable"}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);
