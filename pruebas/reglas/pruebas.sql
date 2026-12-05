-- Pruebas de las reglas de acceso. Cada línea "ok" es una prueba que pasó;
-- si una falla, el script se detiene con "FALLA: ...".
\set ON_ERROR_STOP on
set client_min_messages = notice;

create schema pruebas;
create sequence pruebas.n;
grant usage on schema pruebas to anon, authenticated, service_role;
grant usage on sequence pruebas.n to anon, authenticated, service_role;

-- Debe funcionar sin error.
create function pruebas.ok(nombre text, consulta text) returns void language plpgsql as $$
begin
  begin execute consulta;
  exception when others then raise exception 'FALLA: % (%: %)', nombre, current_user, sqlerrm; end;
  raise notice 'ok % - %', nextval('pruebas.n'), nombre;
end $$;
-- Debe fallar con un error que coincida con el patrón.
create function pruebas.falla(nombre text, consulta text, patron text) returns void language plpgsql as $$
begin
  begin execute consulta;
  exception when others then
    if sqlerrm !~* patron then raise exception 'FALLA: % (error inesperado: %)', nombre, sqlerrm; end if;
    raise notice 'ok % - %', nextval('pruebas.n'), nombre; return;
  end;
  raise exception 'FALLA: % (no dio error)', nombre;
end $$;
-- El resultado (texto) debe ser igual al esperado.
create function pruebas.igual(nombre text, consulta text, esperado text) returns void language plpgsql as $$
declare r text;
begin
  begin execute consulta into r;
  exception when others then raise exception 'FALLA: % (%: %)', nombre, current_user, sqlerrm; end;
  if r is distinct from esperado then raise exception 'FALLA: % (dio %, se esperaba %)', nombre, r, esperado; end if;
  raise notice 'ok % - %', nextval('pruebas.n'), nombre;
end $$;
grant execute on all functions in schema pruebas to anon, authenticated, service_role;

-- Datos: tu correo autorizado, tu cuenta y una cuenta ajena creada "por fuera".
insert into public.autorizados values ('yo@ejemplo.cl');
select pruebas.ok('se crea la cuenta del correo autorizado (sin importar mayúsculas)',
  $q$insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', ' Yo@Ejemplo.cl ')$q$);
select pruebas.falla('se rechaza crear una cuenta con otro correo',
  $q$insert into auth.users (id, email) values (gen_random_uuid(), 'otro@ejemplo.cl')$q$, 'SIN_INVITACION');
set session_replication_role = replica;  -- salta el disparador para simular una cuenta ajena
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000b', 'intruso@ejemplo.cl');
set session_replication_role = origin;

-- Lo que escriben las funciones de Supabase (service_role).
set role service_role;
select pruebas.ok('las funciones escriben el historial', $q$insert into public.historial (simbolo, dia, d, c) values ('QQQ', '2026-12-04', '{2026-12-03,2026-12-04}', '{500,501}')$q$);
select pruebas.ok('las funciones escriben precios', $q$insert into public.vivo (simbolo, p, pc, fecha, fuente) values ('EIMI', 40.1, 0.5, '2026-12-04', 'google_finance')$q$);
select pruebas.ok('las funciones escriben velas', $q$insert into public.velas (simbolo, t, c) values ('QQQM', '{"2026-12-04 09:30:00"}', '{210}')$q$);
select pruebas.ok('las funciones escriben eventos', $q$insert into public.eventos (dia, lista) values ('2026-12-04', '[]')$q$);
select pruebas.ok('las funciones escriben el estado', $q$insert into public.estado (clave, valor) values ('decision', '"Aporte normal"')$q$);
select pruebas.ok('las funciones registran la decisión del lunes', $q$insert into public.decisiones (semana, fecha, decision) values ('2026-S49', '2026-11-30', 'Aporte normal')$q$);
select pruebas.ok('las funciones cambian ajustes', $q$update public.ajustes set hora_decision = '07:00'$q$);
select pruebas.falla('historial: fechas y cierres del mismo largo', $q$insert into public.historial (simbolo, dia, d, c) values ('SMH', 'x', '{2026-12-04}', '{1,2}')$q$, 'check');
select pruebas.falla('precios: no se acepta un precio cero', $q$insert into public.vivo (simbolo, p, fecha, fuente) values ('SMH', 0, 'x', 'twelve_velas')$q$, 'check');
select pruebas.falla('precios: fuente conocida', $q$insert into public.vivo (simbolo, p, fecha, fuente) values ('SMH', 1, 'x', 'otra')$q$, 'check');
select pruebas.falla('eventos: una sola fila', $q$insert into public.eventos (id, dia, lista) values (2, 'x', '[]')$q$, 'check');
select pruebas.falla('ajustes: una sola fila', $q$insert into public.ajustes (id) values (2)$q$, 'check');
select pruebas.falla('decisiones: semana con formato AAAA-Sss', $q$insert into public.decisiones (semana, fecha, decision) values ('2026-49', '2026-11-30', 'x')$q$, 'check');
reset role;

-- Sin sesión (anon): nada.
set role anon;
select pruebas.falla('sin sesión no se ve el historial', 'select * from public.historial', 'permission denied');
select pruebas.falla('sin sesión no se ven precios', 'select * from public.vivo', 'permission denied');
select pruebas.falla('sin sesión no se ven decisiones', 'select * from public.decisiones', 'permission denied');
select pruebas.falla('sin sesión no se ven ajustes', 'select * from public.ajustes', 'permission denied');
select pruebas.falla('sin sesión no se ve el estado', 'select * from public.estado', 'permission denied');
select pruebas.falla('sin sesión no se cambian ajustes', $q$update public.ajustes set retorno_esperado = 9$q$, 'permission denied');
select pruebas.falla('sin sesión no se ve el correo autorizado', 'select * from public.autorizados', 'permission denied');
select pruebas.falla('sin sesión no se puede usar es_dueno', 'select privado.es_dueno()', 'permission denied');
reset role;

-- Cuenta ajena (con sesión, pero no autorizada): no ve ni cambia nada.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
select pruebas.igual('cuenta ajena: historial vacío', 'select count(*)::text from public.historial', '0');
select pruebas.igual('cuenta ajena: precios vacíos', 'select count(*)::text from public.vivo', '0');
select pruebas.igual('cuenta ajena: velas vacías', 'select count(*)::text from public.velas', '0');
select pruebas.igual('cuenta ajena: eventos vacíos', 'select count(*)::text from public.eventos', '0');
select pruebas.igual('cuenta ajena: estado vacío', 'select count(*)::text from public.estado', '0');
select pruebas.igual('cuenta ajena: ajustes vacíos', 'select count(*)::text from public.ajustes', '0');
select pruebas.igual('cuenta ajena: decisiones vacías', 'select count(*)::text from public.decisiones', '0');
select pruebas.igual('cuenta ajena: no cambia ajustes',
  $q$with x as (update public.ajustes set retorno_esperado = 12 returning 1) select count(*)::text from x$q$, '0');
select pruebas.igual('cuenta ajena: no marca decisiones',
  $q$with x as (update public.decisiones set hecho = 'nada' returning 1) select count(*)::text from x$q$, '0');
select pruebas.igual('cuenta ajena: es_dueno es falso', 'select privado.es_dueno()::text', 'false');
select pruebas.falla('cuenta ajena: no puede autorizarse a sí misma', $q$insert into public.autorizados values ('intruso@ejemplo.cl')$q$, 'permission denied');
reset role;

-- Tu cuenta.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select pruebas.igual('dueño: es_dueno es verdadero', 'select privado.es_dueno()::text', 'true');
select pruebas.igual('dueño: ve el historial', 'select count(*)::text from public.historial', '1');
select pruebas.igual('dueño: ve precios', 'select count(*)::text from public.vivo', '1');
select pruebas.igual('dueño: ve velas', 'select count(*)::text from public.velas', '1');
select pruebas.igual('dueño: ve eventos', 'select count(*)::text from public.eventos', '1');
select pruebas.igual('dueño: ve el estado', 'select count(*)::text from public.estado', '1');
select pruebas.igual('dueño: ve ajustes', 'select pesos::text from public.ajustes', '{"EEM": 25, "QQQ": 55, "SMH": 20}');
select pruebas.igual('dueño: ve decisiones', 'select count(*)::text from public.decisiones', '1');
select pruebas.falla('dueño: no ve la tabla de autorizados', 'select * from public.autorizados', 'permission denied');

select pruebas.ok('dueño: cambia los pesos si suman 100', $q$update public.ajustes set pesos = '{"QQQ": 50, "EEM": 30, "SMH": 20}'$q$);
select pruebas.ok('dueño: acepta pesos con decimales', $q$update public.ajustes set pesos = '{"QQQ": 55.5, "EEM": 24.5, "SMH": 20}'$q$);
select pruebas.falla('dueño: pesos que suman 99', $q$update public.ajustes set pesos = '{"QQQ": 54, "EEM": 25, "SMH": 20}'$q$, 'check');
select pruebas.falla('dueño: peso negativo', $q$update public.ajustes set pesos = '{"QQQ": 105, "EEM": -5, "SMH": 0}'$q$, 'check');
select pruebas.falla('dueño: ETF desconocido', $q$update public.ajustes set pesos = '{"QQQ": 55, "VTI": 25, "SMH": 20}'$q$, 'check');
select pruebas.falla('dueño: falta un ETF', $q$update public.ajustes set pesos = '{"QQQ": 80, "SMH": 20}'$q$, 'check');
select pruebas.falla('dueño: peso como texto', $q$update public.ajustes set pesos = '{"QQQ": "55", "EEM": 25, "SMH": 20}'$q$, 'check');
select pruebas.falla('dueño: hora mal escrita', $q$update public.ajustes set hora_decision = '7:00'$q$, 'check');
select pruebas.falla('dueño: hora imposible', $q$update public.ajustes set hora_eventos = '24:10'$q$, 'check');
select pruebas.falla('dueño: umbral de caída positivo', $q$update public.ajustes set caida_cartera = 3$q$, 'check');
select pruebas.falla('dueño: retorno esperado absurdo', $q$update public.ajustes set retorno_esperado = 50$q$, 'check');
select pruebas.ok('dueño: cambia horas, umbrales y resumen', $q$update public.ajustes set hora_decision = '08:30', caida_cartera = -2.5, caida_smh = -6, resumen_diario = false$q$);
select pruebas.falla('dueño: no cambia el id de ajustes', $q$update public.ajustes set id = 2$q$, 'permission denied');
select pruebas.falla('dueño: no cambia la fecha de ajustes a mano', $q$update public.ajustes set actualizado = now() - interval '1 year'$q$, 'permission denied');
select pruebas.falla('dueño: no agrega filas de ajustes', $q$insert into public.ajustes (id) values (3)$q$, 'permission denied');
select pruebas.falla('dueño: no borra ajustes', $q$delete from public.ajustes$q$, 'permission denied');

select pruebas.ok('dueño: marca qué hizo la semana', $q$update public.decisiones set hecho = 'adelante', monto = 150000, nota = 'tramo extra' where semana = '2026-S49'$q$);
select pruebas.igual('dueño: la fecha de marcado la pone la base', $q$select (marcado is not null)::text from public.decisiones where semana = '2026-S49'$q$, 'true');
select pruebas.falla('dueño: "hecho" con valor inválido', $q$update public.decisiones set hecho = 'vendi' where semana = '2026-S49'$q$, 'check');
select pruebas.falla('dueño: monto negativo', $q$update public.decisiones set monto = -1 where semana = '2026-S49'$q$, 'check');
select pruebas.falla('dueño: no cambia lo que dijo la alerta', $q$update public.decisiones set decision = 'Buena semana para adelantar'$q$, 'permission denied');
select pruebas.falla('dueño: no cambia las probabilidades guardadas', $q$update public.decisiones set p1s = 0.9$q$, 'permission denied');
select pruebas.falla('dueño: no inventa semanas', $q$insert into public.decisiones (semana, fecha, decision) values ('2026-S50', '2026-12-07', 'x')$q$, 'permission denied');
select pruebas.falla('dueño: no borra semanas', $q$delete from public.decisiones$q$, 'permission denied');
select pruebas.falla('dueño: no escribe precios', $q$insert into public.vivo (simbolo, p, fecha, fuente) values ('SMH', 1, 'x', 'twelve_velas')$q$, 'permission denied');
select pruebas.falla('dueño: no cambia precios', $q$update public.vivo set p = 1$q$, 'permission denied');
select pruebas.falla('dueño: no cambia el historial', $q$update public.historial set c = '{1,1}'$q$, 'permission denied');
select pruebas.falla('dueño: no borra el historial', $q$delete from public.historial$q$, 'permission denied');
select pruebas.falla('dueño: no cambia el estado de las alertas', $q$update public.estado set valor = '"x"'$q$, 'permission denied');
select pruebas.falla('dueño: no escribe eventos', $q$update public.eventos set lista = '[]'$q$, 'permission denied');
reset role;

do $$ begin raise notice '% pruebas de reglas de acceso: todas pasaron', currval('pruebas.n'); end $$;
