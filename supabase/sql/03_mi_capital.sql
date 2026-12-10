-- =====================================================================
--  Mi cartera · Script 3: tu capital en XTB.
--
--  Cómo usarlo: en Supabase abre "SQL Editor" → "New query", pega todo
--  este archivo y presiona "Run". Se ejecuta una sola vez, después de los
--  scripts 1 y 2.
--
--  Guarda lo que copias de la app de XTB (total, y valor y beneficio de
--  cada fondo) junto con el precio de cada fondo en ese momento. Cada vez
--  que lo actualizas se agrega una fila; el panel y las alertas usan la
--  última.
--
--  Reglas: solo tu cuenta la ve y agrega filas desde el panel; nadie la
--  cambia ni la borra desde el panel (para corregir, agrega una nueva).
-- =====================================================================

-- Posiciones: exactamente QQQ (QQQM), EEM (EIMI) y SMH, cada una con
-- "valor" (>= 0) y "ganancia" (números, la ganancia no mayor que el valor).
create function privado.posiciones_validas(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'object'
    and (select array_agg(k order by k) from jsonb_object_keys(p) k) = array['EEM', 'QQQ', 'SMH']
    and (select bool_and(
           jsonb_typeof(v) = 'object'
           and jsonb_typeof(v->'valor') = 'number' and jsonb_typeof(v->'ganancia') = 'number'
           and (v->>'valor')::numeric >= 0 and (v->>'valor')::numeric < 1e13
           and (v->>'ganancia')::numeric <= (v->>'valor')::numeric
           and (v->>'ganancia')::numeric > -1e13)
         from jsonb_each(p) as e(k, v))
$$;

-- Los fondos no pueden sumar más que el total (lo demás es efectivo).
create function privado.capital_cuadra(p jsonb, total numeric) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(sum((v->>'valor')::numeric), 0) <= total + 1 from jsonb_each(p) as e(k, v)
$$;

create table public.capital (
  id          uuid primary key default gen_random_uuid(),
  fecha       timestamptz not null default now(),
  total       numeric(16,2) not null check (total > 0 and total < 1e13),
  posiciones  jsonb not null check (privado.posiciones_validas(posiciones)),
  precios     jsonb check (precios is null or jsonb_typeof(precios) = 'object'),
  check (privado.capital_cuadra(posiciones, total))
);
create index on public.capital (fecha desc);

alter table public.capital enable row level security;
revoke all on public.capital from anon, authenticated;
grant select on public.capital to authenticated;
grant insert (total, posiciones, precios) on public.capital to authenticated;
grant all on public.capital to service_role;
revoke all on function privado.posiciones_validas(jsonb), privado.capital_cuadra(jsonb, numeric) from public, anon;
grant execute on function privado.posiciones_validas(jsonb), privado.capital_cuadra(jsonb, numeric) to authenticated, service_role;

create policy "dueño: ver su capital"     on public.capital for select to authenticated using ((select privado.es_dueno()));
create policy "dueño: anotar su capital"  on public.capital for insert to authenticated with check ((select privado.es_dueno()));
