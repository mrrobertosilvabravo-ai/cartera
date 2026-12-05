// Función "cartera" de Supabase.
//
//   POST /functions/v1/cartera?tarea=precios|senales|revisar|respaldo|probar
//        La llama pg_cron (script 2). Responde al tiro y sigue trabajando.
//   POST /functions/v1/cartera?tarea=londres
//        La llama tu hoja de Google con el precio de EIMI en Londres.
//
// Todas las llamadas deben traer la cabecera x-clave-cartera con el secreto
// CLAVE_CARTERA. Secretos que hay que crear en Supabase (Edge Functions →
// Secrets): CLAVE_CARTERA, TWELVE_KEY, TELEGRAM_TOKEN, TELEGRAM_CHAT_ID y,
// solo durante la comparación con Apps Script, PREFIJO_TELEGRAM.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { crearCartera } from '../_shared/cartera.js';
import { crearDatos } from '../_shared/datos-supabase.js';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

function claveSecreta(): string {
  try {
    const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    if (k && k.default) return k.default;
  } catch { /* proyecto con claves antiguas */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}

function iguales(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const sb = createClient(Deno.env.get('SUPABASE_URL') ?? '', claveSecreta(), { auth: { persistSession: false } });

function nuevaCartera() {
  return crearCartera({
    db: crearDatos(sb),
    http: (url: string, opciones?: RequestInit) => fetch(url, { ...opciones, signal: AbortSignal.timeout(25000) }),
    env: {
      TWELVE_KEY: Deno.env.get('TWELVE_KEY') ?? '',
      TELEGRAM_TOKEN: Deno.env.get('TELEGRAM_TOKEN') ?? '',
      TELEGRAM_CHAT_ID: Deno.env.get('TELEGRAM_CHAT_ID') ?? '',
      // Opcional, mientras conviven ambos sistemas: por ejemplo "[Supabase] ".
      PREFIJO: Deno.env.get('PREFIJO_TELEGRAM') ?? '',
    },
  });
}

Deno.serve(async (req) => {
  if (!iguales(req.headers.get('x-clave-cartera') ?? '', Deno.env.get('CLAVE_CARTERA') ?? '')) {
    return new Response('No autorizado', { status: 401 });
  }
  const tarea = new URL(req.url).searchParams.get('tarea') ?? '';

  if (tarea === 'londres') {
    let cuerpo = {};
    try { cuerpo = await req.json(); } catch { /* cuerpo vacío */ }
    const r = await nuevaCartera().londres(cuerpo);
    return Response.json(r, { status: r.ok ? 200 : 400 });
  }

  if (tarea === 'probar') {
    await nuevaCartera().ejecutar('probar');
    return Response.json({ ok: true, tarea });
  }

  if (!['precios', 'senales', 'revisar', 'respaldo'].includes(tarea)) {
    return Response.json({ ok: false, error: 'tarea desconocida' }, { status: 400 });
  }
  // Responde de inmediato (pg_cron no espera) y termina el trabajo en segundo plano.
  const trabajo = nuevaCartera().ejecutar(tarea).catch((e) => console.error(`Tarea ${tarea}:`, e));
  EdgeRuntime.waitUntil(trabajo);
  return Response.json({ ok: true, tarea });
});
