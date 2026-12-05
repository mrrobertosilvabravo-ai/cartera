-- =====================================================================
--  Mi cartera · Script 2 de 2: revisiones automáticas (cada 5 y 15 min).
--
--  Antes de ejecutarlo:
--    1. Publica la función "cartera" (GitHub Actions lo hace solo).
--    2. Guarda dos datos en Vault, cambiando los valores (ver README):
--
--         select vault.create_secret('https://TU-PROYECTO.supabase.co', 'cartera_url');
--         select vault.create_secret('TU-CLAVE-CARTERA', 'cartera_clave');
--
--  Después pega este archivo en "SQL Editor" y presiona "Run".
--  Las horas de pg_cron son UTC; la función decide qué hacer según la
--  hora de cada bolsa, así que los cambios de horario no la afectan.
-- =====================================================================

-- Si estas dos líneas dan error, activa "Cron" en Integrations y "pg_net" en
-- Database → Extensions, y vuelve a ejecutar el script.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Llama a la función "cartera" con la clave guardada en Vault.
create or replace function privado.llamar_cartera(tarea text) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'cartera_url')
           || '/functions/v1/cartera?tarea=' || tarea,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-clave-cartera', (select decrypted_secret from vault.decrypted_secrets where name = 'cartera_clave')),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
$$;
revoke all on function privado.llamar_cartera(text) from public, anon, authenticated;

-- Si ya existían (por ejecutar el script dos veces), se reemplazan.
do $$
declare j text;
begin
  foreach j in array array['cartera-precios', 'cartera-senales', 'cartera-revisar', 'cartera-respaldo', 'cartera-limpiar']
  loop
    if exists (select 1 from cron.job where jobname = j) then perform cron.unschedule(j); end if;
  end loop;
end;
$$;

-- Lunes a viernes (UTC).
-- Precios en vivo, velas de 5 min, historial diario, calendario y "buen momento": cada 5 min.
select cron.schedule('cartera-precios',  '*/5 * * * 1-5',       $$select privado.llamar_cartera('precios')$$);
-- Señales de mercado (crédito, amplitud, dólar, petróleo, Corea): cada 30 min.
select cron.schedule('cartera-senales',  '2,32 * * * 1-5',      $$select privado.llamar_cartera('senales')$$);
-- Revisión y alertas de Telegram: cada 15 min, un minuto después de los precios.
select cron.schedule('cartera-revisar',  '1,16,31,46 * * * 1-5', $$select privado.llamar_cartera('revisar')$$);
-- Respaldo del registro semanal por Telegram: viernes 23:00 UTC (20:00 o 19:00 en Chile).
select cron.schedule('cartera-respaldo', '0 23 * * 5',          $$select privado.llamar_cartera('respaldo')$$);
-- Limpieza del historial de ejecuciones de pg_cron (todos los días).
select cron.schedule('cartera-limpiar',  '30 4 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);

-- Para ver si corren:   select jobname, schedule, active from cron.job;
-- Últimas ejecuciones:  select * from cron.job_run_details order by start_time desc limit 20;
-- Para detener todo:    select cron.unschedule(jobname) from cron.job where jobname like 'cartera-%';
