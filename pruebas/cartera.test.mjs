// Pruebas de las alertas: se simula el reloj, la base de datos y cada servicio
// externo (Twelve Data, Telegram, Forex Factory, la Fed y el BLS).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { crearCartera, validarAjustes, horaEnChile, MIS_ETF, HIST_A, HIST_B, AJUSTES_POR_DEFECTO } from '../supabase/functions/_shared/cartera.js';
import { crearReloj, semanaISO } from '../supabase/functions/_shared/horario.js';
import { seriesConVivo, vivoAlCierre } from '../supabase/functions/_shared/series.js';
import { crearDatosMemoria } from './datos-memoria.mjs';
import { historial, velas } from './datos-sinteticos.mjs';

const muestra = (n) => fs.readFileSync(new URL('./muestras/' + n, import.meta.url), 'utf8');
const H = historial(11, 5000, '2026-12-04');                      // último cierre: viernes 4 de diciembre
const V = velas(12, 10, '2026-12-07', ['QQQM', 'EEM', 'SMH'], { QQQM: H.QQQ.c.at(-1) * .41, EEM: H.EEM.c.at(-1), SMH: H.SMH.c.at(-1) });   // velas hasta el lunes 7

function respuesta(cuerpo, status = 200) {
  const txt = typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo);
  return { status, ok: status >= 200 && status < 300, text: async () => txt, json: async () => JSON.parse(txt) };
}

// Escenario completo: reloj, base de datos y servicios simulados.
function escenario(fechaIso, { db: inicial, datos = H, repetidos = null, blsSinMes = false, dolar = 1038.92 } = {}) {
  const reloj = { t: new Date(fechaIso) };
  const ahora = () => new Date(reloj.t);
  const db = crearDatosMemoria(inicial, ahora);
  const telegram = [], llamadas = [], logs = [];
  const fallas = { twelve: false };
  const http = async (url, op = {}) => {
    llamadas.push(url);
    const u = new URL(url);
    if (u.host === 'api.twelvedata.com') {
      if (fallas.twelve) return respuesta({ status: 'error', code: 500, message: 'servicio caído' });
      const syms = u.searchParams.get('symbol').split(','), out = {};
      for (const s of syms) {
        if (u.pathname === '/quote' && s === 'USD/CLP') out[s] = { symbol: s, close: String(dolar), percent_change: '0.38', datetime: '2026-12-07' };
        else if (u.pathname === '/quote') { const h = H[s]; out[s] = { symbol: s, close: String(h.c.at(-1) * 1.004), percent_change: '0.4', datetime: '2026-12-07' }; }
        else if (u.searchParams.get('interval') === '1day') out[s] = diario(s, datos[s], u.searchParams, repetidos && repetidos[s]);
        else out[s] = { meta: { symbol: s }, values: V[s].t.map((t, i) => ({ datetime: t, close: String(V[s].c[i]) })), status: 'ok' };
      }
      return respuesta(syms.length === 1 ? out[syms[0]] : out);
    }
    if (u.host === 'api.telegram.org') {
      if (u.pathname.endsWith('/sendDocument')) telegram.push({ documento: op.body });
      else telegram.push(JSON.parse(op.body).text);
      return respuesta({ ok: true });
    }
    if (u.host === 'nfs.faireconomy.media') return respuesta(muestra('forex-factory.json'));
    if (u.host === 'www.federalreserve.gov') return u.pathname.includes('20261210') ? respuesta(muestra('fed-2026-12-10.html')) : respuesta('no', 404);
    if (u.host === 'api.bls.gov') return respuesta(bls(JSON.parse(op.body).seriesid, blsSinMes));
    throw new Error('URL inesperada en la prueba: ' + url);
  };
  const cartera = () => crearCartera({ db, http, env: { TWELVE_KEY: 'k', TELEGRAM_TOKEN: 't', TELEGRAM_CHAT_ID: '1' }, ahora, log: (m) => logs.push(m), esperar: async () => {} });
  return {
    db, telegram, llamadas, logs, fallas, reloj,
    ir(fechaIso) { reloj.t = new Date(fechaIso); },
    correr: (tarea) => cartera().ejecutar(tarea),
    londres: (b) => cartera().londres(b),
    creditos: () => (db.T.estado.creditos ? db.T.estado.creditos.valor.usados : 0),
  };
}

// Serie diaria como la entrega Twelve Data: respeta outputsize y end_date, y puede repetir días.
function diario(sym, h, q, rep) {
  let v = h.d.map((d, i) => ({ datetime: d, close: String(h.c[i]) }));
  const fin = q.get('end_date'); if (fin) v = v.filter((x) => x.datetime <= fin);
  v = v.slice(-(+q.get('outputsize') || 30));
  if (rep) v = v.flatMap((x) => (x.datetime >= rep[0] && x.datetime <= rep[1] ? [x, x] : [x])).slice(-(+q.get('outputsize') || 30));
  if (!v.length) return { code: 400, message: 'No data is available on the specified dates. Try setting different start/end dates.', status: 'error' };
  return { meta: { symbol: sym }, values: v, status: 'ok' };
}

// IPC de noviembre 2026: 3,0% anual y +0,4% en el mes.
// blsSinMes: el mes de hace un año no se publicó (como octubre de 2025) y viene con "-".
function bls(series, blsSinMes) {
  const meses = [];
  for (let i = 0; i < 14; i++) { const m = 11 - i, y = m > 0 ? 2026 : 2025, mm = ((m - 1 + 12) % 12) + 1; meses.push({ year: String(y), period: 'M' + String(mm).padStart(2, '0') }); }
  return {
    status: 'REQUEST_SUCCEEDED',
    Results: { series: series.map((id) => ({ seriesID: id, data: meses.map((x, i) => ({ ...x, value: i === 12 && blsSinMes ? '-' : String(i === 0 ? 103 * 1.004 : i === 12 ? 103 * 1.004 / 1.03 : 103) })) })) },
  };
}

// Deja la base con historial, velas y precios, como tras las primeras vueltas del día.
async function conDatos(fechaIso, opciones) {
  const E = escenario('2026-12-07T08:10:00Z', opciones);
  await E.correr('precios'); E.ir('2026-12-07T08:15:00Z'); await E.correr('precios');
  E.ir(fechaIso);
  return E;
}

test('precios: baja el historial sin pasar de 8 créditos por minuto', async () => {
  const E = escenario('2026-12-07T08:10:00Z');            // lunes 05:10 en Chile, Nueva York cerrada
  await E.correr('precios');
  assert.deepEqual(Object.keys(E.db.T.historial).sort(), [...HIST_A].sort());
  assert.equal(E.creditos(), 7 + 1, 'historial y el dólar');
  assert.equal(E.db.T.vivo.USDCLP.p, 1038.92);
  assert.equal(Object.keys(E.db.T.velas).length, 0, 'las velas quedan para la próxima vuelta');
  assert.equal(E.db.T.eventos.dia, '2026-12-07');

  E.ir('2026-12-07T08:15:00Z');
  await E.correr('precios');
  assert.deepEqual(Object.keys(E.db.T.historial).sort(), [...HIST_A, ...HIST_B].sort());
  assert.deepEqual(Object.keys(E.db.T.velas).sort(), ['EEM', 'QQQM', 'SMH']);
  assert.ok(E.db.T.vivo.QQQ && E.db.T.vivo.QQQM && E.db.T.vivo.SMH, 'quedan los precios en vivo');
  assert.equal(E.creditos(), 8 + 4 + 3 + 1, 'el crédito que sobra en el minuto va a la historia antigua');

  // Historia antigua: un crédito por símbolo, sin pasar de 8 por minuto, y una sola vez.
  E.ir('2026-12-07T08:20:00Z'); await E.correr('precios');
  assert.equal(E.creditos(), 16 + 8);
  E.ir('2026-12-07T08:25:00Z'); await E.correr('precios');
  assert.equal(E.creditos(), 16 + 8 + 1);
  assert.equal(E.logs.filter((m) => /Twelve Data/.test(m)).length, 0, 'pedir fechas sin datos no es una falla');
  assert.equal(E.db.T.estado.salud_twelve?.valor?.n ?? 0, 0);

  E.ir('2026-12-07T08:30:00Z');
  const antes = E.llamadas.length;
  await E.correr('precios');
  assert.equal(E.llamadas.length, antes, 'con todo al día y Nueva York cerrada no gasta créditos');
});

test('historial: quita días repetidos y completa la historia antigua hacia atrás', async () => {
  const L = historial(11, 7400, '2026-12-04');                   // desde 1998
  const E = escenario('2026-12-07T08:10:00Z', { datos: L, repetidos: { EEM: ['2013-03-11', '2021-11-05'] } });
  for (const t of ['08:10', '08:15', '08:20', '08:25', '08:30']) { E.ir('2026-12-07T' + t + ':00Z'); await E.correr('precios'); }
  for (const s of [...HIST_A, ...HIST_B]) {
    const h = E.db.T.historial[s];
    assert.ok(h.d[0] >= '1999-01-01' && h.d[0] < '1999-01-10', s + ' parte en ' + h.d[0]);
    assert.equal(new Set(h.d).size, h.d.length, s + ' sin días repetidos');
    assert.ok(h.d.every((d, i) => !i || d > h.d[i - 1]), s + ' en orden');
    const k = L[s].d.indexOf(h.d[0]);
    assert.deepEqual(h.c, L[s].c.slice(k), s + ' mismos precios');
  }

  // Al día siguiente baja solo ~2 años y lo une con lo guardado.
  const largo = E.db.T.historial.QQQ.d.length;
  E.ir('2026-12-08T08:10:00Z'); await E.correr('precios');
  assert.ok(E.llamadas.some((u) => /time_series\?symbol=QQQ%2C.*outputsize=600/.test(u)), 'pide 600 días');
  assert.equal(E.db.T.historial.QQQ.d.length, largo, 'no pierde la historia antigua');
  assert.equal(E.db.T.historial.QQQ.dia, '2026-12-08');
});

test('precios: con Nueva York abierta actualiza velas y cotización cada vuelta (4 créditos)', async () => {
  const E = await conDatos('2026-12-07T15:00:00Z');        // 12:00 en Chile, 10:00 en Nueva York
  const c0 = E.creditos();
  await E.correr('precios');
  assert.equal(E.creditos() - c0, 4 + 1, 'velas, cotización y el dólar (cada 30 min)');
  E.ir('2026-12-07T15:05:00Z'); const c1 = E.creditos(); await E.correr('precios');
  assert.equal(E.creditos() - c1, 4, 'el dólar no se repite antes de 30 min');
  const c2 = E.creditos(); await E.correr('senales');
  assert.equal(E.creditos() - c2, 7, 'las señales de mercado son 7 créditos más');
  assert.ok(E.db.T.vivo.HYG && E.db.T.vivo.EWY);
});

test('lunes: envía la decisión de la semana una sola vez y la registra', async () => {
  const E = await conDatos('2026-12-07T10:01:00Z');        // lunes 07:01 en Chile
  await E.correr('revisar');
  const dec = E.telegram.filter((m) => typeof m === 'string' && m.startsWith('Decisión de la semana:'));
  assert.equal(dec.length, 1);
  assert.match(dec[0], /Horario de tus ETF hoy \(hora de Chile\): Nueva York 11:30–18:00 · Londres 05:00–13:30/);
  assert.match(dec[0], /1 semana: sube \d+% \(promedio( histórico| \d+%)\)/);
  const fila = E.db.T.decisiones['2026-S50'];
  assert.ok(fila, 'queda en el registro');
  assert.equal(fila.fecha, '2026-12-07');
  assert.equal(fila.fecha_valor, '2026-12-04', 'la decisión usa el cierre del viernes');
  assert.ok(fila.p1s > 0 && fila.p1s < 1);
  assert.equal(E.db.T.estado.decision.valor, fila.decision);

  E.ir('2026-12-07T10:16:00Z');
  await E.correr('revisar');
  assert.equal(E.telegram.filter((m) => typeof m === 'string' && m.startsWith('Decisión de la semana:')).length, 1);
});

test('recordatorio de eventos: a las 07:00 avisa lo de hoy y mañana', async () => {
  const E = await conDatos('2026-12-08T10:01:00Z');        // martes 07:01 en Chile
  await E.correr('revisar');
  const ev = E.telegram.find((m) => typeof m === 'string' && m.startsWith('Evento importante:'));
  assert.ok(ev);
  assert.match(ev, /- Mañana 10:30 \(hora de Chile\): Inflación IPC/);
});

test('caída fuerte: avisa una vez al día', async () => {
  const E = await conDatos('2026-12-07T17:01:00Z');        // 14:01 en Chile
  E.db.T.estado.decision_semana = { valor: '2026-S50' };
  const ult = (s) => H[s].c.at(-1);
  await E.db.guardarVivo([
    { simbolo: 'QQQM', p: 100, pc: -4, fecha: '2026-12-07', fuente: 'twelve_velas' },
    { simbolo: 'SMH', p: ult('SMH') * .94, pc: -6, fecha: '2026-12-07', fuente: 'twelve_velas' },
    { simbolo: 'EIMI', p: 40, pc: -3, fecha: '2026-12-07', fuente: 'google_finance' },
  ]);
  await E.correr('revisar');
  const caida = E.telegram.filter((m) => typeof m === 'string' && m.includes('Caída fuerte hoy'));
  assert.equal(caida.length, 1);
  assert.match(caida[0], /cartera -4,1%, semiconductores -6%/);
  E.ir('2026-12-07T17:16:00Z'); await E.correr('revisar');
  assert.equal(E.telegram.filter((m) => typeof m === 'string' && m.includes('Caída fuerte hoy')).length, 1);
});

test('señal de vida: si Twelve Data falla seguido avisa una vez, y avisa cuando vuelve', async () => {
  const E = await conDatos('2026-12-07T15:00:00Z');
  E.fallas.twelve = true;
  for (const m of ['15:00', '15:05', '15:10']) { E.ir(`2026-12-07T${m}:00Z`); await E.correr('precios'); }
  const caido = E.telegram.filter((m) => typeof m === 'string' && m.startsWith('No pude leer Twelve Data'));
  assert.equal(caido.length, 1);
  E.fallas.twelve = false; E.ir('2026-12-07T15:15:00Z'); await E.correr('precios');
  assert.ok(E.telegram.some((m) => m === 'Volvió a responder Twelve Data (precios de EE.UU.).'));
});

test('precio de Londres: lo guarda y avisa si deja de llegar', async () => {
  const E = await conDatos('2026-12-07T09:00:00Z');        // 06:00 en Chile, Londres abierta desde 05:00
  assert.deepEqual(await E.londres({ xtb: 'EIMI.UK', precio: '40.12', cambio_pct: '0.85', moneda: 'USD', hora_precio: '2026-12-07 05:58' }), { ok: true });
  assert.equal(E.db.T.vivo.EIMI.p, 40.12);
  assert.equal(E.db.T.vivo.EIMI.fuente, 'google_finance');
  assert.equal((await E.londres({ xtb: 'EIMI.UK', precio: 'Loading…', cambio_pct: '0' })).ok, false);
  assert.equal((await E.londres({ xtb: 'VWO.US', precio: '40', cambio_pct: '0' })).ok, false);
  for (const m of ['09:40', '09:45', '09:50']) { E.ir(`2026-12-07T${m}:00Z`); await E.correr('precios'); }
  assert.ok(E.telegram.some((m) => typeof m === 'string' && m.startsWith('No pude leer el precio de EIMI en Londres')));
});

test('resultado de la Fed: lee el comunicado y lo compara con lo esperado', async () => {
  const E = await conDatos('2026-12-10T19:10:00Z');        // jueves, 10 min después de la decisión
  E.db.T.estado.decision_semana = { valor: '2026-S50' };
  E.db.T.estado.evento_dia = { valor: '2026-12-10' };
  await E.correr('revisar');
  const fed = E.telegram.find((m) => typeof m === 'string' && m.startsWith('Resultado de la Fed'));
  assert.ok(fed, 'envía el resultado');
  assert.match(fed, /BAJA la tasa en 0,25% puntos → rango 3,50% – 3,75%/);
  assert.match(fed, /Fue lo que esperaba el mercado/);
  assert.match(fed, /Algunos miembros querían bajar: sesgo a recortes/);
  E.ir('2026-12-10T19:16:00Z'); await E.correr('revisar');
  assert.equal(E.telegram.filter((m) => typeof m === 'string' && m.startsWith('Resultado de la Fed')).length, 1, 'no lo repite');
});

test('resultado del IPC: lee los datos del BLS', async () => {
  const E = await conDatos('2026-12-09T13:40:00Z');        // 10 min después del IPC
  E.db.T.estado.decision_semana = { valor: '2026-S50' };
  E.db.T.estado.evento_dia = { valor: '2026-12-09' };
  await E.correr('revisar');
  const ipc = E.telegram.find((m) => typeof m === 'string' && m.startsWith('Inflación IPC de noviembre'));
  assert.ok(ipc);
  assert.match(ipc, /3,0% anual \(\+0,4% en el mes\)/);
});

test('resumen al cierre: incluye el estado de las fuentes y los créditos', async () => {
  const E = await conDatos('2026-12-07T21:16:00Z');        // 18:16 en Chile, 15 min después del cierre de Nueva York
  E.db.T.estado.decision_semana = { valor: '2026-S50' };
  await E.correr('revisar');
  const r = E.telegram.find((m) => typeof m === 'string' && m.startsWith('Resumen del día'));
  assert.ok(r);
  assert.match(r, /Todas las fuentes responden\. Créditos de Twelve Data hoy: 16 de 800\./);
});

const textos = (E, inicio) => E.telegram.filter((m) => typeof m === 'string' && (!inicio || m.includes(inicio)));

test('recomendación: durante el día no cambia; si cambia, se avisa al cierre en "Cambios de hoy"', async () => {
  const E = await conDatos('2026-12-07T15:01:00Z');        // lunes 12:01 en Chile, mercados abiertos
  E.db.T.estado.decision_semana = { valor: '2026-S50' };
  E.db.T.estado.decision = { valor: 'Buena semana para adelantar' };
  for (const m of ['15:01', '15:16', '15:31', '18:46']) { E.ir('2026-12-07T' + m + ':00Z'); await E.correr('revisar'); }
  assert.equal(textos(E, 'Cambió la recomendación').length, 0, 'durante el día no avisa');
  assert.equal(E.db.T.estado.decision.valor, 'Buena semana para adelantar', 'ni cambia la guardada');

  E.ir('2026-12-07T21:16:00Z'); await E.correr('revisar');
  const r = textos(E, 'Resumen del día');
  assert.equal(r.length, 1);
  const actual = E.db.T.estado.decision.valor;
  assert.notEqual(actual, 'Buena semana para adelantar');
  assert.match(r[0], new RegExp('Cambios de hoy:\\nCambió la recomendación de la semana: de "Buena semana para adelantar" a "' + actual + '"'));
  assert.equal(textos(E, 'Cambió la recomendación').length, 1, 'solo una vez');
});

test('recomendación y riesgo: usan el cierre anterior mientras Nueva York está abierta', async () => {
  const E = await conDatos('2026-12-07T15:01:00Z');        // Nueva York 10:01
  const riesgo = () => { const m = textos(E, 'Prueba de alertas').at(-1); return m.match(/Riesgo de caída de 5% o más en 1 mes: [^\n]+/)[0]; };
  await E.correr('probar');
  const antes = riesgo();
  // Hoy SMH cae 12 % y QQQ 6 %: no cambia nada hasta el cierre.
  const ult = (s) => E.db.T.historial[s].c.at(-1);
  await E.db.guardarVivo([
    { simbolo: 'SMH', p: ult('SMH') * .88, pc: -12, fecha: '2026-12-07', fuente: 'twelve_velas' },
    { simbolo: 'QQQ', p: ult('QQQ') * .94, pc: -6, fecha: '2026-12-07', fuente: 'twelve_cotizacion' },
  ]);
  E.ir('2026-12-07T17:01:00Z'); await E.correr('probar');
  assert.equal(riesgo(), antes);
  assert.match(textos(E, 'Prueba de alertas').at(-1), /SMH\.US -12%/, 'el cambio del día sí usa el precio de ahora');
  E.ir('2026-12-07T21:16:00Z'); await E.correr('probar');   // 16:16 en Nueva York: ya cuenta el cierre de hoy
  assert.notEqual(riesgo(), antes);
});

test('precios para la recomendación: el de hoy cuenta recién a las 16:15 de Nueva York', () => {
  const V = { SMH: { p: 1, date: '2026-12-07' }, EEM: { p: 2, date: '2026-12-04' } };
  assert.deepEqual(Object.keys(vivoAlCierre(V, '2026-12-07', 16 * 60 + 14)), ['EEM']);
  assert.deepEqual(Object.keys(vivoAlCierre(V, '2026-12-07', 16 * 60 + 15)), ['SMH', 'EEM']);
  assert.deepEqual(Object.keys(vivoAlCierre(V, '2026-12-08', 9 * 60)), ['SMH', 'EEM']);
});

test('diagnóstico y medias móviles: se informan al cierre, en "Cambios de hoy"', async () => {
  const E = await conDatos('2026-12-07T15:01:00Z');
  E.db.T.estado.decision_semana = { valor: '2026-S50' };
  E.db.T.estado.patron = { valor: 'Otro diagnóstico' };
  E.db.T.estado.patron_cierre = { valor: 'Otro diagnóstico' };
  E.db.T.estado.ma50_QQQ_cierre = { valor: 'x' };            // fuerza un cambio de lado de la media de 50
  for (const m of ['15:01', '15:16', '15:31']) { E.ir('2026-12-07T' + m + ':00Z'); await E.correr('revisar'); }
  assert.equal(textos(E, 'Cambió el diagnóstico').length, 0, 'durante el día no avisa');
  assert.equal(textos(E, 'su media de').length, 0);

  E.ir('2026-12-07T21:01:00Z'); await E.correr('revisar');   // 18:01 en Chile: todavía falta la última vela
  assert.equal(textos(E, 'Resumen del día').length, 0);
  E.ir('2026-12-07T21:16:00Z'); await E.correr('revisar');   // 18:16 en Chile: resumen del cierre
  const r = textos(E, 'Resumen del día');
  assert.equal(r.length, 1);
  assert.match(r[0], /Cambios de hoy:\nCambió el diagnóstico: de "Otro diagnóstico" a "/);
  assert.match(r[0], /La referencia de .+ \(QQQ\) cerró (sobre|bajo) su media de 50 días\./);
  assert.equal(textos(E, 'Cambió el diagnóstico').length, 1, 'solo en el resumen');
});

test('caída fuerte: no avisa con la caída de la sesión anterior (lunes antes de que abra Nueva York)', async () => {
  const E = await conDatos('2026-12-07T10:01:00Z');        // lunes 07:01 en Chile
  const ult = E.db.T.historial.SMH.c.length - 1, smh = E.db.T.historial.SMH.c[ult - 1] * .92, qqq = E.db.T.historial.QQQ.c[ult - 1] * .95;
  E.db.T.historial.SMH.c[ult] = smh; E.db.T.historial.QQQ.c[ult] = qqq;   // el viernes cayó fuerte
  await E.db.guardarVivo([
    { simbolo: 'SMH', p: smh, pc: -8, fecha: '2026-12-04', fuente: 'twelve_velas' },
    { simbolo: 'QQQM', p: 100, pc: -5, fecha: '2026-12-04', fuente: 'twelve_velas' },
    { simbolo: 'QQQ', p: qqq, pc: -5, fecha: '2026-12-04', fuente: 'twelve_cotizacion' },
    { simbolo: 'EEM', p: E.db.T.historial.EEM.c[ult], pc: -1, fecha: '2026-12-04', fuente: 'twelve_velas' },
  ]);
  await E.correr('revisar');
  assert.equal(textos(E, 'Caída fuerte hoy').length, 0);
  const dec = textos(E, 'Decisión de la semana')[0];
  assert.match(dec, /Último cambio de cada bolsa: QQQM\.US -5% \(vie 4\/12\) · EIMI\.UK .+ \(vie 4\/12\) · SMH\.US -8% \(vie 4\/12\)/);
  assert.doesNotMatch(dec, /\nHoy: /);
});

test('resultado del IPC: si falta el mes de hace un año lo dice (sin "NaN")', async () => {
  const E = await conDatos('2026-12-09T13:40:00Z', { blsSinMes: true });
  E.db.T.estado.decision_semana = { valor: '2026-S50' };
  E.db.T.estado.evento_dia = { valor: '2026-12-09' };
  await E.correr('revisar');
  const ipc = textos(E, 'Inflación IPC de noviembre')[0];
  assert.ok(ipc);
  assert.doesNotMatch(ipc, /NaN/);
  assert.match(ipc, /anual sin dato \(\+0,4% en el mes\)/);
  assert.match(ipc, /El BLS no tiene el dato de hace un año/);
});

test('historial guardado con días repetidos (versión anterior): se limpia al completar la historia antigua', async () => {
  const L = historial(11, 7400, '2026-12-04');
  const E = escenario('2026-12-07T08:10:00Z', { datos: L });
  await E.correr('precios');
  const h = E.db.T.historial.EEM, rep = (a) => a.flatMap((x, i) => (h.d[i] >= '2013-03-11' && h.d[i] <= '2021-11-05' ? [x, x] : [x]));
  E.db.T.historial.EEM = { ...h, d: rep(h.d), c: rep(h.c) };
  for (const t of ['08:15', '08:20', '08:25']) { E.ir('2026-12-07T' + t + ':00Z'); await E.correr('precios'); }
  const e = E.db.T.historial.EEM;
  assert.equal(new Set(e.d).size, e.d.length);
  assert.ok(e.d[0] < '1999-01-10');
  assert.deepEqual(e.c, L.EEM.c.slice(L.EEM.d.indexOf(e.d[0])));
});

test('serie con el último precio: un día repetido cuenta una vez y el precio de hoy se agrega', () => {
  const H2 = { EEM: { d: ['2026-12-02', '2026-12-03', '2026-12-03', '2026-12-04'], c: [10, 11, 11, 12] } };
  assert.deepEqual(seriesConVivo(H2, { EEM: { p: 13, date: '2026-12-07' } }, ['EEM']).EEM, { d: ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'], c: [10, 11, 12, 13] });
  assert.deepEqual(seriesConVivo(H2, { EEM: { p: 12.5, date: '2026-12-04' } }, ['EEM']).EEM.c, [10, 11, 12.5]);
});

test('tu capital en XTB: total, pesos, próximo aporte y la caída en pesos', async () => {
  const E = await conDatos('2026-12-07T15:01:00Z');
  const V = E.db.T.vivo, precios = {};
  for (const [k, x] of [['QQQ', 'QQQM'], ['EEM', 'EIMI'], ['SMH', 'SMH']]) precios[k] = { p: V[x] ? V[x].p : null, ref: V[k] ? V[k].p : null };
  precios.USD = { p: V.USDCLP.p };
  E.db.T.capital = [{ fecha: '2026-12-07T14:50:00Z', total: 127065.26, precios,
    posiciones: { QQQ: { valor: 69776.56, ganancia: -2935.12 }, EEM: { valor: 32696.52, ganancia: -785.09 }, SMH: { valor: 22806.85, ganancia: -3614.80 } } }];
  await E.correr('probar');
  const m = textos(E, 'Prueba de alertas').at(-1);
  assert.match(m, /Tu capital en XTB: 127\.065 CLP \(estimado con el dólar a \$1\.038,9; copiado el 07\/12 11:50\) · beneficio -7\.335 CLP \(-5,5%\)/);
  assert.match(m, /Pesos: QQQM\.US 54,9% \(objetivo 55\) · EIMI\.UK 25,7% \(objetivo 25\) · SMH\.US 17,9% \(objetivo 20\) · efectivo 1\.785 CLP/);
  assert.match(m, /Tu próximo aporte: primero a SMH\.US \(2,1 pts bajo su objetivo\)\./);
  assert.match(m, /en tu capital, 5% son unos 6\.353 CLP/);
});

test('tu capital en XTB: sigue al dólar desde la copia', async () => {
  const E = await conDatos('2026-12-07T15:01:00Z');
  const V = E.db.T.vivo, precios = { USD: { p: 1000 } };
  for (const [k, x] of [['QQQ', 'QQQM'], ['EEM', 'EIMI'], ['SMH', 'SMH']]) precios[k] = { p: V[x] ? V[x].p : null, ref: V[k] ? V[k].p : null };
  E.db.T.capital = [{ fecha: '2026-12-07T14:50:00Z', total: 101000, precios,
    posiciones: { QQQ: { valor: 55000, ganancia: 0 }, EEM: { valor: 25000, ganancia: 0 }, SMH: { valor: 20000, ganancia: 0 } } }];
  await E.correr('probar');                                   // dólar de ahora: 1.038,92 (+3,9 %)
  assert.match(textos(E, 'Prueba de alertas').at(-1), /Tu capital en XTB: 104\.892 CLP/);   // 100.000 × 1,03892 + 1.000 de efectivo
});

test('sin capital guardado, los mensajes no lo mencionan', async () => {
  const E = await conDatos('2026-12-07T15:01:00Z');
  await E.correr('probar');
  assert.doesNotMatch(textos(E, 'Prueba de alertas').at(-1), /capital/);
});

test('respaldo semanal: manda el registro como archivo CSV', async () => {
  const E = await conDatos('2026-12-07T10:01:00Z');
  await E.correr('revisar');
  E.ir('2026-12-11T23:00:00Z'); await E.correr('respaldo');
  const doc = E.telegram.find((m) => m.documento);
  assert.ok(doc);
  const bytes = new Uint8Array(await doc.documento.get('document').arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xEF, 0xBB, 0xBF], 'con marca UTF-8 para que Excel lea los tildes');
  const csv = await doc.documento.get('document').text();
  assert.match(csv, /^semana,fecha,decision/);
  assert.match(csv, /\n2026-S50,2026-12-07,/);
});

test('prefijo opcional en los mensajes (para distinguirlos durante la comparación)', async () => {
  const E = await conDatos('2026-12-07T10:01:00Z');
  const enviados = [];
  const { crearCartera: cc } = await import('../supabase/functions/_shared/cartera.js');
  const http = async (url, op) => { if (url.includes('telegram')) { enviados.push(JSON.parse(op.body).text); return respuesta({ ok: true }); } return respuesta('[]'); };
  await cc({ db: E.db, http, env: { TELEGRAM_TOKEN: 't', TELEGRAM_CHAT_ID: '1', PREFIJO: '[Supabase]' }, ahora: () => new Date('2026-12-07T10:01:00Z'), log: () => {} }).ejecutar('revisar');
  assert.ok(enviados.length && enviados.every((m) => m.startsWith('[Supabase] ')));
});

test('ajustes inválidos en la base: usa los de fábrica y lo anota', async () => {
  const E = await conDatos('2026-12-07T10:01:00Z');
  E.db.T.ajustes.pesos = { QQQ: 60, EEM: 25, SMH: 20 };
  await E.correr('revisar');
  assert.ok(E.logs.some((l) => l.startsWith('Ajustes inválidos')));
  assert.ok(E.telegram.some((m) => typeof m === 'string' && m.startsWith('Decisión de la semana:')));
});

test('validación de ajustes (la misma regla que la base de datos)', () => {
  assert.deepEqual(validarAjustes(AJUSTES_POR_DEFECTO), []);
  const con = (c) => validarAjustes({ ...AJUSTES_POR_DEFECTO, ...c });
  assert.match(con({ pesos: { QQQ: 55, EEM: 25, SMH: 19 } })[0], /suman 99/);
  assert.match(con({ pesos: { QQQ: 105, EEM: -5, SMH: 0 } })[0], /entre 0 y 100/);
  assert.match(con({ pesos: { QQQ: 80, SMH: 20 } })[0], /QQQM, EIMI y SMH/);
  assert.match(con({ hora_decision: '7:00' })[0], /HH:MM/);
  assert.match(con({ caida_cartera: 2 })[0], /entre −20% y −0,5%/);
  assert.deepEqual(con({ pesos: { QQQ: 55.5, EEM: 24.5, SMH: 20 } }), []);
});

test('cambios de horario: la apertura de cada bolsa en hora de Chile', () => {
  const lon = MIS_ETF.find((e) => e.bolsa === 'LSE'), ny = MIS_ETF.find((e) => e.bolsa === 'EEUU');
  const en = (iso) => { const R = crearReloj(() => new Date(iso)); return [horaEnChile(lon, lon.abre, R), horaEnChile(ny, ny.abre, R)]; };
  assert.deepEqual(en('2026-12-07T15:00:00Z'), ['05:00', '11:30']);   // verano en Chile, invierno en el norte
  assert.deepEqual(en('2026-03-10T15:00:00Z'), ['05:00', '10:30']);   // EE.UU. ya adelantó la hora (8 de marzo)
  assert.deepEqual(en('2026-03-31T15:00:00Z'), ['04:00', '10:30']);   // Londres también (29 de marzo)
  assert.deepEqual(en('2026-04-06T15:00:00Z'), ['03:00', '09:30']);   // Chile atrasó la hora (4 de abril)
  assert.deepEqual(en('2026-07-15T15:00:00Z'), ['03:00', '09:30']);   // invierno en Chile
  assert.deepEqual(en('2026-09-08T15:00:00Z'), ['04:00', '10:30']);   // Chile adelantó la hora (6 de septiembre)
});

test('semana ISO para el registro', () => {
  assert.equal(semanaISO('2026-12-07'), '2026-S50');
  assert.equal(semanaISO('2027-01-01'), '2026-S53');
  assert.equal(semanaISO('2026-01-01'), '2026-S01');
  assert.equal(semanaISO('2026-12-31'), '2026-S53');
});
