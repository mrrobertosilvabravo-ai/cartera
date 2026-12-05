-- =====================================================================
--  Mi cartera · Script 1 de 2: tablas, validaciones y reglas de acceso.
--
--  Cómo usarlo: en Supabase abre "SQL Editor" → "New query", pega todo
--  este archivo y presiona "Run". Se ejecuta una sola vez en un proyecto
--  nuevo.
--
--  Reglas que aplica la base de datos (no el panel):
--    * Solo puede crear cuenta el correo de la tabla autorizados (el tuyo).
--    * Solo esa cuenta lee los datos. Sin sesión no se ve nada.
--    * Desde el panel solo se pueden cambiar los ajustes y marcar qué
--      hiciste cada semana. Precios, historial, estado y decisiones los
--      escriben únicamente las funciones de Supabase (clave secreta).
--    * Los pesos deben sumar 100 y los ajustes tienen límites razonables.
-- =====================================================================

-- Las funciones auxiliares van en un esquema que la API no publica.
create schema if not exists privado;
revoke all on schema privado from public;
grant usage on schema privado to authenticated;


-- ---------------------------------------------------------------------
-- 1. Validaciones
-- ---------------------------------------------------------------------

-- Pesos de la cartera: exactamente QQQ (QQQM), EEM (EIMI) y SMH, cada uno
-- entre 0 y 100, y que sumen 100.
create function privado.pesos_validos(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    jsonb_typeof(p) = 'object'
    and (select array_agg(k order by k) from jsonb_object_keys(p) as k) = array['EEM', 'QQQ', 'SMH']
    and (select bool_and(jsonb_typeof(v) = 'number' and (v::text)::numeric between 0 and 100)
         from jsonb_each(p) as e(k, v))
    and (select sum((v::text)::numeric) from jsonb_each(p) as e(k, v)) = 100,
  false);
$$;

create function privado.hora_valida(h text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(h ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$', false);
$$;


-- ---------------------------------------------------------------------
-- 2. Tablas
-- ---------------------------------------------------------------------

-- Correo que puede crear la cuenta (el tuyo). Se agrega desde el SQL Editor.
create table public.autorizados (
  correo     text primary key check (correo = lower(btrim(correo))),
  creado_en  timestamptz not null default now()
);

-- Historial diario de cada ETF de referencia (1 fila por símbolo).
create table public.historial (
  simbolo      text primary key check (simbolo ~ '^[A-Z0-9.]{1,12}$'),
  dia          text not null,                 -- fecha de Nueva York de la descarga
  d            date[] not null,               -- fechas
  c            double precision[] not null,   -- cierres
  actualizado  timestamptz not null default now(),
  check (cardinality(d) = cardinality(c))
);

-- Último precio de cada símbolo: EE.UU. (Twelve Data) y EIMI en Londres (Google Finance).
create table public.vivo (
  simbolo      text primary key check (simbolo ~ '^[A-Z0-9.]{1,12}$'),
  p            double precision not null check (p > 0),
  pc           double precision,              -- cambio % del día
  fecha        text not null,                 -- día del precio
  hora_precio  text,                          -- hora informada por la fuente (Londres)
  moneda       text,
  fuente       text not null check (fuente in ('twelve_cotizacion', 'twelve_velas', 'google_finance')),
  t            timestamptz not null default now()
);

-- Velas de 5 minutos de los últimos ~10 días (1 fila por símbolo).
create table public.velas (
  simbolo      text primary key check (simbolo ~ '^[A-Z0-9.]{1,12}$'),
  t            text[] not null,               -- "AAAA-MM-DD HH:MM:SS", hora de Nueva York
  c            double precision[] not null,
  actualizado  timestamptz not null default now(),
  check (cardinality(t) = cardinality(c))
);

-- Eventos económicos de la semana (Forex Factory).
create table public.eventos (
  id           int primary key default 1 check (id = 1),
  dia          text not null,
  lista        jsonb not null,
  actualizado  timestamptz not null default now()
);

-- Memoria de las alertas (reemplaza las "propiedades del script"):
-- última decisión, avisos ya enviados, salud de las fuentes, créditos.
create table public.estado (
  clave        text primary key check (length(clave) between 1 and 200),
  valor        jsonb,
  actualizado  timestamptz not null default now()
);

-- Ajustes que cambias desde el panel. Una sola fila.
create table public.ajustes (
  id                int primary key default 1 check (id = 1),
  pesos             jsonb not null default '{"QQQ": 55, "EEM": 25, "SMH": 20}'
                    check (privado.pesos_validos(pesos)),
  retorno_esperado  numeric(4,1) not null default 7.8 check (retorno_esperado between 0 and 20),
  hora_decision     text not null default '07:00' check (privado.hora_valida(hora_decision)),
  hora_eventos      text not null default '07:00' check (privado.hora_valida(hora_eventos)),
  caida_cartera     numeric(4,1) not null default -3 check (caida_cartera between -20 and -0.5),
  caida_smh         numeric(4,1) not null default -5 check (caida_smh between -30 and -0.5),
  resumen_diario    boolean not null default true,
  actualizado       timestamptz not null default now()
);
insert into public.ajustes default values;

-- Registro semanal: lo que dijo la alerta del lunes y lo que hiciste tú.
create table public.decisiones (
  semana         text primary key check (semana ~ '^[0-9]{4}-S[0-9]{2}$'),
  fecha          date not null,                 -- día en que se envió (hora de Chile)
  enviada        timestamptz not null default now(),
  decision       text not null,
  tono           text,
  explicacion    text,
  p1s            double precision,  base1s       double precision,
  p1m            double precision,  base1m       double precision,
  riesgo         double precision,  base_riesgo  double precision,
  fecha_valor    date,                          -- último día del historial usado
  valor_cartera  double precision,              -- valor de la serie de la cartera ese día
  hecho          text check (hecho in ('normal', 'adelante', 'minimo', 'nada')),
  monto          numeric(14,2) check (monto >= 0 and monto < 1e12),
  nota           text check (length(nota) <= 500),
  marcado        timestamptz
);
create index on public.decisiones (fecha desc);


-- ---------------------------------------------------------------------
-- 3. Funciones y disparadores
-- ---------------------------------------------------------------------

-- Verdadero si quien está conectado es el dueño (su correo está autorizado).
create function privado.es_dueno() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    join public.autorizados a on a.correo = lower(btrim(u.email))
    where u.id = auth.uid()
  );
$$;

-- Al crear una cuenta: si el correo no está autorizado, se rechaza.
create function privado.al_crear_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.autorizados where correo = lower(btrim(new.email))) then
    raise exception 'SIN_INVITACION: el correo % no está autorizado', lower(btrim(new.email));
  end if;
  return new;
end;
$$;

create trigger al_crear_usuario
  before insert on auth.users
  for each row execute function privado.al_crear_usuario();

-- Fecha de modificación de los ajustes y fecha en que marcaste una semana.
create function privado.tocar_ajustes() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.actualizado := now();
  return new;
end;
$$;
create trigger tocar_ajustes before update on public.ajustes
  for each row execute function privado.tocar_ajustes();

create function privado.marcar_decision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.hecho, new.monto, new.nota) is distinct from (old.hecho, old.monto, old.nota) then
    new.marcado := now();
  end if;
  return new;
end;
$$;
create trigger marcar_decision before update on public.decisiones
  for each row execute function privado.marcar_decision();


-- ---------------------------------------------------------------------
-- 4. Permisos de la API
--    anon (sin sesión) no ve nada. authenticated pasa por las reglas RLS.
--    service_role (funciones de Supabase) escribe todo.
-- ---------------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;

grant select on
  public.historial, public.vivo, public.velas, public.eventos,
  public.estado, public.ajustes, public.decisiones
to authenticated;

grant update (pesos, retorno_esperado, hora_decision, hora_eventos, caida_cartera, caida_smh, resumen_diario)
  on public.ajustes to authenticated;
grant update (hecho, monto, nota) on public.decisiones to authenticated;

grant all on all tables in schema public to service_role;

revoke all on all functions in schema privado from public, anon;
grant execute on function privado.es_dueno() to authenticated;
grant execute on function privado.pesos_validos(jsonb), privado.hora_valida(text) to authenticated, service_role;

-- El servicio de inicio de sesión de Supabase ejecuta el disparador de cuentas.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema privado to supabase_auth_admin;
    grant execute on function privado.al_crear_usuario() to supabase_auth_admin;
    grant select on public.autorizados to supabase_auth_admin;
  end if;
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Reglas de acceso por fila (RLS)
-- ---------------------------------------------------------------------

alter table public.autorizados  enable row level security;
alter table public.historial    enable row level security;
alter table public.vivo         enable row level security;
alter table public.velas        enable row level security;
alter table public.eventos      enable row level security;
alter table public.estado       enable row level security;
alter table public.ajustes      enable row level security;
alter table public.decisiones   enable row level security;

create policy "dueño: ver historial"  on public.historial  for select to authenticated using ((select privado.es_dueno()));
create policy "dueño: ver precios"    on public.vivo       for select to authenticated using ((select privado.es_dueno()));
create policy "dueño: ver velas"      on public.velas      for select to authenticated using ((select privado.es_dueno()));
create policy "dueño: ver eventos"    on public.eventos    for select to authenticated using ((select privado.es_dueno()));
create policy "dueño: ver estado"     on public.estado     for select to authenticated using ((select privado.es_dueno()));
create policy "dueño: ver ajustes"    on public.ajustes    for select to authenticated using ((select privado.es_dueno()));
create policy "dueño: ver decisiones" on public.decisiones for select to authenticated using ((select privado.es_dueno()));

create policy "dueño: cambiar ajustes" on public.ajustes for update to authenticated
  using ((select privado.es_dueno())) with check ((select privado.es_dueno()));
create policy "dueño: marcar qué hizo" on public.decisiones for update to authenticated
  using ((select privado.es_dueno())) with check ((select privado.es_dueno()));

-- autorizados: RLS activo y sin reglas = nadie accede por la API.
