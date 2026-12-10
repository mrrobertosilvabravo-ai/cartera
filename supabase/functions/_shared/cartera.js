/******************************************************************
 * ALERTAS DE MI CARTERA — lógica de las funciones de Supabase.
 * Es la misma lógica que tenía Google Apps Script (2026-10-30f), con tres
 * cambios de fondo:
 *   - Los precios se descargan una sola vez y quedan en la base de datos;
 *     el panel los lee de ahí (ya no gasta créditos de Twelve Data).
 *   - La memoria de las alertas vive en la tabla "estado" (antes,
 *     propiedades del script) y los ajustes en la tabla "ajustes".
 *   - Señal de vida: si una fuente falla 3 veces seguidas, te avisa.
 *
 * No depende de Supabase directamente: recibe "db", "http" y "ahora", así
 * que las pruebas pueden simular cualquier día, hora y respuesta.
 ******************************************************************/
import { MODEL } from './modelo.js';
import { crearReloj, semanaISO } from './horario.js';
import { seriesConVivo, vivoAlCierre, vivoDesdeVelas } from './series.js';
import { AJUSTES_POR_DEFECTO, validarAjustes } from './ajustes.js';
import { FONDOS, capitalHoy, desvios, repartirAporte } from './capital.js';

export const CHILE = 'America/Santiago', NY = 'America/New_York';

// Tus ETF en XTB. "ref" es el ETF de EE.UU. equivalente que se usa para el cálculo (tiene más historia).
// Horario en la hora local de cada bolsa. Los pesos están en la tabla "ajustes".
export const MIS_ETF = [
  { xtb: 'QQQM.US', simbolo: 'QQQM', bolsa: 'EEUU', ref: 'QQQ', nombre: 'NASDAQ 100', zona: NY, abre: '09:30', cierra: '16:00' },
  { xtb: 'EIMI.UK', simbolo: 'EIMI', google: 'LON:EIMI', bolsa: 'LSE', ref: 'EEM', nombre: 'Emergentes', zona: 'Europe/London', abre: '08:00', cierra: '16:30' },
  { xtb: 'SMH.US', simbolo: 'SMH', bolsa: 'EEUU', ref: 'SMH', nombre: 'Semiconductores', zona: NY, abre: '09:30', cierra: '16:00' },
];

export const HIST_A = ['QQQ', 'EEM', 'SMH', 'HYG', 'IEF', 'RSP', 'SPY'];   // historial que usan las alertas
export const HIST_B = ['UUP', 'BNO', 'EWY'];                               // solo para el panel
export const SENALES = ['HYG', 'IEF', 'RSP', 'SPY', 'UUP', 'BNO', 'EWY'];  // cotización cada 30 min
export const VELAS = MIS_ETF.map((e) => (e.bolsa === 'EEUU' ? e.simbolo : e.ref));            // QQQM, EEM, SMH
export const COTIZAR = MIS_ETF.map((e) => e.ref).filter((s) => VELAS.indexOf(s) < 0);        // QQQ
export const LIMITE_DIA = 800, LIMITE_MINUTO = 8;
export const HISTORIA_DESDE = '1999-01-01';   // hasta dónde se completa la historia hacia atrás

// Quita fechas repetidas (Twelve Data entrega EEM con días duplicados); queda el último valor de cada fecha.
export function sinRepetidos(d, c) {
  const D = [], C = [];
  for (let i = 0; i < d.length; i++) {
    if (!isFinite(c[i]) || c[i] <= 0) continue;
    if (D.length && D[D.length - 1] === d[i]) { C[C.length - 1] = c[i]; continue; }
    if (D.length && d[i] < D[D.length - 1]) continue;   // fuera de orden: se ignora
    D.push(d[i]); C.push(c[i]);
  }
  return { d: D, c: C };
}
// Une lo guardado con lo recién descargado: lo nuevo manda desde su primera fecha. Si en esa fecha
// los precios no coinciden (división de acciones o ajuste por dividendos), reescala lo anterior.
export function combinarHistorial(viejo, nuevo, avisar = () => {}) {
  if (!viejo || !viejo.d || !viejo.d.length) return nuevo;
  if (!nuevo.d.length) return sinRepetidos(viejo.d, viejo.c);
  const v = sinRepetidos(viejo.d, viejo.c), f0 = nuevo.d[0];
  let corte = v.d.findIndex((f) => f >= f0); if (corte < 0) corte = v.d.length;
  let factor = 1;
  if (corte < v.d.length && v.d[corte] === f0) {
    const r = nuevo.c[0] / v.c[corte];
    if (isFinite(r) && Math.abs(r - 1) > 0.002) { factor = r; avisar('historial anterior reescalado ×' + r.toFixed(4) + ' (ajuste de precios)'); }
  }
  return { d: v.d.slice(0, corte).concat(nuevo.d), c: v.c.slice(0, corte).map((x) => x * factor).concat(nuevo.c) };
}
const FALLOS_PARA_AVISAR = 3;

export { AJUSTES_POR_DEFECTO, validarAjustes };

// Memoria de las alertas, con la misma forma que las propiedades del script.
class Memoria {
  constructor(valores) { this.v = { ...valores }; this.c = {}; }
  getProperty(k) { return this.v[k] === undefined ? null : this.v[k]; }
  setProperty(k, x) { if (typeof x === 'object' || this.v[k] !== x) { this.v[k] = x; this.c[k] = x; } }
  cambios() { return this.c; }
}

const num = (x) => typeof x === 'number' && isFinite(x);

export function crearCartera({ db, http, env, ahora = () => new Date(), log = console.log, esperar = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const R = crearReloj(ahora);
  let P, AJ, MIS, avisosSalud, cache;

  /* ---------- inicio y cierre de cada tarea ---------- */
  async function iniciar() {
    P = new Memoria(await db.leerEstado());
    const a = { ...AJUSTES_POR_DEFECTO, ...(await db.leerAjustes()) };
    for (const k of ['retorno_esperado', 'caida_cartera', 'caida_smh']) a[k] = +a[k];
    const errores = validarAjustes(a);
    if (errores.length) { log('Ajustes inválidos, uso los de fábrica: ' + errores.join(' ')); AJ = { ...AJUSTES_POR_DEFECTO }; }
    else AJ = a;
    MIS = MIS_ETF.map((e) => ({ ...e, peso: AJ.pesos[e.ref] }));
    avisosSalud = []; cache = {};
  }
  async function terminar() {
    if (avisosSalud.length) await enviar(avisosSalud.join('\n\n'));
    await db.guardarEstado(P.cambios());
  }

  /* ---------- salud de las fuentes ---------- */
  const NOMBRE_FUENTE = { twelve: 'Twelve Data (precios de EE.UU.)', londres: 'el precio de EIMI en Londres (tu hoja de Google)', calendario: 'el calendario de eventos (Forex Factory)', fed: 'la página de la Reserva Federal', bls: 'los datos del BLS (inflación y empleo)' };
  // Cada fuente tiene su propia fila en "estado" (salud_twelve, salud_londres…),
  // así dos tareas que corren a la vez no se pisan.
  function salud(fuente, ok, msg) {
    const k = 'salud_' + fuente, x = { ...(P.getProperty(k) || { n: 0 }) }, t = R.ahora().toISOString();
    if (ok) {
      if (x.avisado) avisosSalud.push(`Volvió a responder ${NOMBRE_FUENTE[fuente] || fuente}.`);
      if (x.n || !x.ok || Date.parse(t) - Date.parse(x.ok) > 30 * 60000) P.setProperty(k, { ok: t, n: 0 });
    } else {
      x.n = (x.n || 0) + 1; x.err = t; x.msg = String(msg || 'error').slice(0, 300);
      if (x.n >= FALLOS_PARA_AVISAR && !x.avisado) {
        x.avisado = true;
        avisosSalud.push(`No pude leer ${NOMBRE_FUENTE[fuente] || fuente} (${x.n} intentos seguidos). Último error: ${x.msg}\nMientras tanto, las alertas que dependen de esa fuente pueden no llegar.`);
      }
      P.setProperty(k, x);
    }
  }
  function lineaSalud() {
    const malas = Object.keys(NOMBRE_FUENTE).filter((f) => { const x = P.getProperty('salud_' + f); return x && x.n >= FALLOS_PARA_AVISAR; });
    const cr = P.getProperty('creditos'), usados = cr && cr.dia === R.hora(NY).date ? cr.usados : 0;
    return (malas.length ? 'Fuentes con problemas: ' + malas.map((k) => NOMBRE_FUENTE[k]).join(', ') + '.' : 'Todas las fuentes responden.') +
      ' Créditos de Twelve Data hoy: ' + usados + ' de ' + LIMITE_DIA + '.';
  }

  /* ---------- Twelve Data (con conteo de créditos) ---------- */
  function usarCreditos(n) {
    const dia = R.hora(NY).date, cr = P.getProperty('creditos');
    P.setProperty('creditos', { dia, usados: (cr && cr.dia === dia ? cr.usados : 0) + n });
  }
  // Llamada a Twelve Data con un reintento si se alcanzó el límite por minuto.
  // opcional: un error no cuenta como falla de la fuente (por ejemplo, pedir fechas que no existen).
  async function td(path, params, silencioso, opcional) {
    usarCreditos(String(params.symbol || '').split(',').filter(Boolean).length || 1);
    const q = { ...params, apikey: env.TWELVE_KEY };
    const url = 'https://api.twelvedata.com/' + path + '?' + Object.keys(q).map((k) => k + '=' + encodeURIComponent(q[k])).join('&');
    for (let intento = 0; intento < 2; intento++) {
      let j = null, txt = '';
      try { const r = await http(url); txt = await r.text(); j = JSON.parse(txt); } catch (e) { txt = txt || String(e); j = null; }
      if (j && j.status === 'error' && j.code === 429 && intento === 0) { await esperar(65000); continue; }
      if (!j || j.status === 'error') {
        const m = j ? j.message : txt.slice(0, 200);
        if (!silencioso) log('Twelve Data: ' + m);
        if (!opcional) salud('twelve', false, m);
        return null;
      }
      salud('twelve', true); return j;
    }
    return null;
  }
  const porSimbolo = (j, syms) => { if (syms.length === 1) { const o = {}; o[syms[0]] = j; return o; } return j; };

  /* ---------- datos guardados (se leen una vez por tarea) ---------- */
  async function vivo() { return cache.vivo || (cache.vivo = await db.leerVivo()); }
  async function velas() { return cache.velas || (cache.velas = await db.leerVelas()); }
  async function eventos() {
    if (cache.ev) return cache.ev;
    const e = await db.leerEventos();
    return (cache.ev = (e && e.lista) || []);
  }

  /* ---------- tarea "precios" (cada 5 min) ---------- */
  // Historial diario: baja lo reciente (5.000 días la primera vez, después ~2 años) y lo mezcla con lo guardado.
  async function descargarHistorial(syms) {
    const N = R.hora(NY), previo = await db.leerHistorial(syms);
    const tamano = syms.every((s) => previo[s]) ? '600' : '5000';
    const j = await td('time_series', { symbol: syms.join(','), interval: '1day', outputsize: tamano, order: 'ASC' });
    if (!j) return;
    const o = porSimbolo(j, syms);
    for (const s of syms) {
      const x = o[s];
      if (!x || x.status === 'error' || !x.values) { P.setProperty('hist_fallo_' + s, N.date); log('Sin historial para ' + s + (x && x.message ? ': ' + x.message : '')); continue; }
      const nuevo = sinRepetidos(x.values.map((v) => v.datetime.slice(0, 10)), x.values.map((v) => parseFloat(v.close)));
      const h = combinarHistorial(previo[s], nuevo, (m) => log(s + ': ' + m));
      await db.guardarHistorial(s, { dia: N.date, d: h.d, c: h.c });
    }
  }
  // Una vez: completa la historia hacia atrás (hasta HISTORIA_DESDE) de a 5.000 días por símbolo.
  async function historiaAntigua(simbolos, maximo) {
    const pendientes = simbolos.filter((s) => P.getProperty('hist_antigua_' + s) !== 'completa');
    if (!pendientes.length) return;
    const H = await db.leerHistorial(pendientes);
    let hechos = 0;
    for (const s of pendientes) {
      if (hechos >= maximo) break;
      if (!H[s] || !H[s].d.length) continue;
      const h = { dia: H[s].dia, ...sinRepetidos(H[s].d, H[s].c) };
      if (h.d[0] <= HISTORIA_DESDE) { P.setProperty('hist_antigua_' + s, 'completa'); continue; }
      const fin = new Date(Date.parse(h.d[0] + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
      hechos++;
      const x = await td('time_series', { symbol: s, interval: '1day', outputsize: '5000', end_date: fin, order: 'ASC' }, true, true);
      if (!x || x.status === 'error' || !x.values || !x.values.length) { P.setProperty('hist_antigua_' + s, 'completa'); continue; }
      const viejo = sinRepetidos(x.values.map((v) => v.datetime.slice(0, 10)), x.values.map((v) => parseFloat(v.close)));
      const desde = viejo.d.findIndex((f) => f >= HISTORIA_DESDE), corte = viejo.d.findIndex((f) => f >= h.d[0]);
      const ini = Math.max(0, desde), finI = corte < 0 ? viejo.d.length : corte;
      const d = viejo.d.slice(ini, finI).concat(h.d), c = viejo.c.slice(ini, finI).concat(h.c);
      if (finI - ini === 0 || viejo.d[0] <= HISTORIA_DESDE || x.values.length < 4990) P.setProperty('hist_antigua_' + s, 'completa');
      await db.guardarHistorial(s, { dia: h.dia, d, c });
      log(s + ': historia desde ' + d[0] + ' (' + d.length + ' días)');
    }
  }
  async function descargarVelasYCotizacion() {
    const j = await td('time_series', { symbol: VELAS.join(','), interval: '5min', outputsize: '800', order: 'ASC' });
    const filas = [];
    if (j) {
      const o = porSimbolo(j, VELAS);
      for (const s of VELAS) {
        const x = o[s];
        if (!x || x.status === 'error' || !x.values || !x.values.length) continue;
        const v = { t: x.values.map((y) => y.datetime), c: x.values.map((y) => parseFloat(y.close)) };
        await db.guardarVelas(s, v);
        const L = vivoDesdeVelas(v);
        if (L) filas.push({ simbolo: s, p: L.p, pc: L.pc, fecha: L.date, fuente: 'twelve_velas' });
      }
    }
    if (COTIZAR.length) await cotizar(COTIZAR, filas);
    if (filas.length) await db.guardarVivo(filas);
    cache.vivo = null; cache.velas = null;
  }
  async function cotizar(syms, filas) {
    const j = await td('quote', { symbol: syms.join(',') });
    if (!j) return;
    const o = porSimbolo(j, syms), hoyNY = R.hora(NY).date;
    for (const s of syms) {
      const q = o[s]; if (!q || q.status === 'error') continue;
      const p = parseFloat(q.close); if (!isFinite(p) || p <= 0) continue;
      const pc = parseFloat(q.percent_change);
      filas.push({ simbolo: s, p, pc: isFinite(pc) ? pc : null, fecha: String(q.datetime || hoyNY).slice(0, 10), fuente: 'twelve_cotizacion' });
    }
  }

  // Dólar en pesos chilenos (Twelve Data, 1 crédito): para estimar tu capital en CLP.
  async function descargarDolar() {
    P.setProperty('dolar_t', String(R.ahora().getTime()));
    const q = await td('quote', { symbol: 'USD/CLP' }, false, true);
    if (!q || q.status === 'error') return;
    const p = parseFloat(q.close); if (!isFinite(p) || p <= 0) return;
    const pc = parseFloat(q.percent_change);
    await db.guardarVivo([{ simbolo: 'USDCLP', p, pc: isFinite(pc) ? pc : null, fecha: String(q.datetime || R.hora(CHILE).date).slice(0, 10), fuente: 'twelve_cotizacion', moneda: 'CLP' }]);
    cache.vivo = null;
  }

  async function tareaPrecios() {
    const N = R.hora(NY), cl = R.hora(CHILE);
    const dias = await db.leerDiasHistorial();
    const falta = (syms) => syms.filter((s) => dias[s] !== N.date && P.getProperty('hist_fallo_' + s) !== N.date);
    const faltaA = falta(HIST_A), faltaB = falta(HIST_B);
    const sinVelas = !Object.keys(await velas()).length;
    const trasCierre = N.dow <= 5 && N.min >= 965 && P.getProperty('velas_cierre') !== N.date;
    const quiereVelas = eeuuAbierto() || trasCierre || sinVelas;

    // Máximo 8 créditos por minuto: lo que no cabe queda para la próxima vuelta (5 min).
    let libre = LIMITE_MINUTO;
    const plan = [];
    if (faltaA.length) plan.push([faltaA.length, () => descargarHistorial(faltaA)]);
    if (quiereVelas) plan.push([VELAS.length + COTIZAR.length, async () => { await descargarVelasYCotizacion(); if (trasCierre) P.setProperty('velas_cierre', N.date); }]);
    if (faltaB.length) plan.push([faltaB.length, () => descargarHistorial(faltaB)]);
    // Dólar: cada 30 min con alguna de tus bolsas abierta, una vez tras el cierre de Nueva York y la primera vez.
    const ultDolar = +P.getProperty('dolar_t') || 0;
    if ((N.dow <= 5 && (MIS.some(etfAbierto) || trasCierre) && R.ahora().getTime() - ultDolar >= 29 * 60e3) || !ultDolar) plan.push([1, descargarDolar]);
    for (const [costo, f] of plan) if (costo <= libre) { libre -= costo; await f(); }
    // Con Nueva York cerrada y créditos libres en este minuto: completar la historia antigua (una vez).
    if (!eeuuAbierto() && libre > 0 && !faltaA.length) await historiaAntigua([...HIST_A, ...HIST_B], libre);

    // Calendario de eventos: una vez al día (si falla, se reintenta en la próxima vuelta).
    const ev = await db.leerEventos();
    if (!ev || ev.dia !== cl.date) {
      try {
        const r = await http(MODEL.CAL_URL);
        const list = MODEL.parseCalendar(JSON.parse(await r.text()));
        if (!list) throw new Error('respuesta sin eventos (HTTP ' + r.status + ')');
        await db.guardarEventos(cl.date, list); cache.ev = list; salud('calendario', true);
      } catch (e) { log('Calendario no disponible: ' + e); salud('calendario', false, e.message || e); }
    }

    // ¿Llega el precio de Londres? Con Londres abierta hace más de 30 min, debería tener menos de 30 min.
    const lon = MIS.filter((e) => e.bolsa !== 'EEUU');
    for (const e of lon) {
      const t = R.hora(e.zona);
      if (!(t.dow <= 5 && t.min >= hm(e.abre) + 30 && t.min < hm(e.cierra))) continue;
      const x = (await vivo())[e.simbolo], edad = x ? (R.ahora() - x.t) / 60000 : Infinity;
      if (edad > 30) salud('londres', false, x ? `el último precio llegó hace ${Math.round(edad)} min` : 'todavía no llega ningún precio');
    }

    try { await momentoCompra(); } catch (err) { log('Momento de compra: ' + err); }
  }

  /* ---------- tarea "senales" (cada 30 min con Nueva York abierta) ---------- */
  async function tareaSenales() {
    if (!eeuuAbierto()) return;
    const filas = [];
    await cotizar(SENALES, filas);
    if (filas.length) await db.guardarVivo(filas);
  }

  /* ---------- precio de Londres (lo envía tu hoja de Google) ---------- */
  async function recibirLondres(b) {
    const e = MIS.find((x) => x.bolsa !== 'EEUU' && (b.xtb === x.xtb || b.simbolo === x.simbolo));
    const p = parseFloat(b.precio), pc = parseFloat(b.cambio_pct);
    if (!e) return { ok: false, error: 'ETF desconocido' };
    if (!isFinite(p) || p <= 0 || !isFinite(pc) || Math.abs(pc) > 50) return { ok: false, error: 'precio o cambio inválido' };
    await db.guardarVivo([{ simbolo: e.simbolo, p, pc, fecha: R.hora(CHILE).date, hora_precio: String(b.hora_precio || '').slice(0, 16), moneda: String(b.moneda || 'USD').slice(0, 5), fuente: 'google_finance' }]);
    salud('londres', true);
    return { ok: true };
  }

  /* ---------- revisión automática (cada 15 min) ---------- */
  async function revisar() {
    const cl = R.hora(CHILE), hoy = cl.date;
    if (cl.dow > 5) return;                                   // fin de semana en Chile
    const EV = await eventos();

    // Recordatorio de eventos, una vez al día a la hora elegida
    if (cl.min >= hm(AJ.hora_eventos) && P.getProperty('evento_dia') !== hoy) {
      const ev = EV.filter((e) => { const d = dias(hoy, e[0]); return d === 0 || d === 1; });
      if (ev.length) await enviar('Evento importante:\n' + ev.map(lineaEvento).join('\n') + '\nLa volatilidad suele subir; las señales técnicas valen menos hasta que pase.');
      P.setProperty('evento_dia', hoy);
    }

    // Resultados de eventos (Fed, inflación, empleo…) y reacción de tus ETF
    try { await resultadosEventos(EV); } catch (err) { log('Resultados de eventos: ' + err); }

    const abierto = MIS.some(etfAbierto), eeuu = eeuuAbierto();
    const pendienteDecision = cl.dow === 1 && cl.min >= hm(AJ.hora_decision) && P.getProperty('decision_semana') !== semana();
    // Al cierre de tus mercados (15 min después, con la última vela ya descargada): resumen y
    // "cambios de hoy" (recomendación, diagnóstico y medias), una vez al día.
    const pendienteCierre = !abierto && cl.min >= hm(ultimoCierreChile()) + 15 && P.getProperty('resumen_dia') !== hoy;
    if (!abierto && !eeuu && !pendienteDecision && !pendienteCierre) return;

    const r = await calcular();
    if (!r) return;
    const avisos = [];

    // 1. Decisión de la semana. Se calcula solo con precios de cierre (ver calcular), así que durante
    //    el día no cambia: el lunes se envía y, si cambia, se avisa al cierre en "Cambios de hoy".
    const decAntes = P.getProperty('decision'), ahoraTxt = R.formatDate(R.ahora(), CHILE, 'dd/MM HH:mm');
    const cambiaDecision = pendienteCierre && decAntes && decAntes !== r.dec[0] && !pendienteDecision;
    if (pendienteDecision) {
      await enviar('Decisión de la semana: ' + r.dec[0] + '\n' + r.dec[2] + (await lineaIntradia(r.dec[0])) + '\n\n' + horarios() + '\n\n' + resumen(r, EV));
      P.setProperty('decision_semana', semana());
      await registrarDecision(r);
    }
    if (pendienteDecision || !decAntes || cambiaDecision) {
      if (r.dec[0] !== decAntes) P.setProperty('decision_ts', String(R.ahora().getTime()));
      P.setProperty('decision', r.dec[0]); P.setProperty('decision_hora', ahoraTxt);
    }
    P.setProperty('revisado', ahoraTxt);
    P.setProperty('patron', r.patron[0]);

    // 2. Caída fuerte del día: solo con precios de hoy (antes de que abra Nueva York no hay datos de hoy de QQQM y SMH)
    if (P.getProperty('caida_dia') !== hoy) {
      const smh = r.hoy.SMH ? r.chgEtf.SMH : null, cartera = r.todosHoy ? r.chgCartera : null;
      if ((cartera != null && cartera <= AJ.caida_cartera) || (smh != null && smh <= AJ.caida_smh)) {
        avisos.push('Caída fuerte hoy: ' + [cartera != null ? 'cartera ' + sg(cartera) : '', smh != null ? 'semiconductores ' + sg(smh) : ''].filter(Boolean).join(', ') + '. Según tu plan, una caída grande es momento de adelantar un tramo de reinversión.');
        P.setProperty('caida_dia', hoy);
      }
    }

    if (avisos.length) await enviar(avisos.join('\n\n') + '\n\n' + resumen(r, EV));

    // 3. Al cierre: cambios del día respecto del cierre anterior (diagnóstico y cruces de medias) y resumen.
    if (pendienteCierre) {
      const cambios = [];
      if (cambiaDecision) cambios.push('Cambió la recomendación de la semana: de "' + decAntes + '" a "' + r.dec[0] + '".\n' + r.dec[2]);
      const patAntes = P.getProperty('patron_cierre');
      if (patAntes && patAntes !== r.patron[0]) cambios.push('Cambió el diagnóstico: de "' + patAntes + '" a "' + r.patron[0] + '".\n' + r.patron[2]);
      P.setProperty('patron_cierre', r.patron[0]);
      ['QQQ', 'SMH'].forEach((s) => {
        const a = r.res[s]; if (!a) return;
        [['50', a.above50], ['200', a.above200]].forEach((m) => {
          const k = 'ma' + m[0] + '_' + s + '_cierre', antes = P.getProperty(k), ahoraMa = m[1] ? '1' : '0';
          if (antes !== null && antes !== ahoraMa) cambios.push('La referencia de ' + nombreDe(s) + ' (' + s + ') ' + (m[1] ? 'cerró sobre' : 'cerró bajo') + ' su media de ' + m[0] + ' días.');
          P.setProperty(k, ahoraMa);
        });
      });
      const txtCambios = cambios.length ? 'Cambios de hoy:\n' + cambios.join('\n') + '\n\n' : '';
      if (AJ.resumen_diario) await enviar('Resumen del día (cerraron tus mercados):\n\n' + txtCambios + resumen(r, EV) + '\n\n' + lineaSalud());
      else if (cambios.length) await enviar(txtCambios.trim());
      P.setProperty('resumen_dia', hoy);
      await db.borrarEstadoViejo(['res_', 'rx_', 'hist_fallo_'], 30);
    }
  }

  async function registrarDecision(r) {
    const cl = R.hora(CHILE), S = r.S.PORT, w = r.h['1w'], m = r.h['1m'], rk = r.riesgo;
    await db.registrarDecision({
      semana: semana(), fecha: cl.date, decision: r.dec[0], tono: r.dec[1], explicacion: r.dec[2],
      p1s: w.p, base1s: w.base, p1m: m.p, base1m: m.base, riesgo: rk ? rk.p : null, base_riesgo: rk ? rk.base : null,
      fecha_valor: S.d[S.d.length - 1], valor_cartera: S.c[S.c.length - 1],
    });
  }

  /* ---------- cálculo ---------- */
  async function calcular() {
    const H = await db.leerHistorial(HIST_A);
    if (!Object.keys(H).length) return null;
    const V = await vivo(), hoyCl = R.hora(CHILE).date, N = R.hora(NY), hoyNY = N.date;
    const vivoS = seriesConVivo(H, V, HIST_A);                       // con el precio de ahora: cambio del día
    const S = seriesConVivo(H, vivoAlCierre(V, hoyNY, N.min), HIST_A); // solo cierres: recomendación, riesgo y diagnóstico

    // Cambio del día de tus ETF de XTB: Londres desde tu hoja; QQQM desde Twelve Data (SMH es su propia referencia)
    const vivoXTB = {};
    MIS.forEach((e) => {
      const x = V[e.simbolo]; if (!x || !num(x.pc)) return;
      if (e.bolsa !== 'EEUU' && x.date === hoyCl) vivoXTB[e.simbolo] = x.pc;
      if (e.bolsa === 'EEUU' && e.simbolo !== e.ref && x.date === hoyNY) vivoXTB[e.simbolo] = x.pc;
    });

    const F = MODEL.features(S), res = {}, pesos = {};
    MIS.forEach((e) => { res[e.ref] = MODEL.analyze(e.ref, S, 21, F); pesos[e.ref] = e.peso; });
    S.PORT = MODEL.portfolioSeries(S, pesos); if (!S.PORT) return null;
    const h = {};
    [['1w', 5], ['1m', 21]].forEach((z) => { const a = MODEL.analyze('PORT', S, z[1], F); h[z[0]] = { p: a.p, base: a.base, moves: a.moves, cal: a.calib, usaSenal: a.usaSenal }; });
    const riesgo = MODEL.riskAnalyze('PORT', S, 21, -0.05, F);
    const evSoon = (await eventos()).some((e) => { const d = dias(hoyCl, e[0]); return d >= 0 && d <= 2; });

    // Cambio del día: el de tu ETF en XTB si hay precio en vivo; si no, el de su referencia (con su fecha)
    const chgEtf = {}, fechaEtf = {}, hoyEtf = {}; let tot = 0, wsum = 0;
    MIS.forEach((e) => {
      let c = null, f = null;
      if (vivoXTB[e.simbolo] != null) { c = vivoXTB[e.simbolo]; f = e.bolsa === 'EEUU' ? hoyNY : hoyCl; }
      else if (vivoS[e.ref] && vivoS[e.ref].c.length > 1) { const x = vivoS[e.ref], n = x.c.length; c = (x.c[n - 1] / x.c[n - 2] - 1) * 100; f = x.d[n - 1]; }
      chgEtf[e.ref] = c; fechaEtf[e.ref] = f; hoyEtf[e.ref] = f === (e.bolsa === 'EEUU' ? hoyNY : hoyCl);
      if (c != null) { tot += c * e.peso; wsum += e.peso; }
    });
    const nombres = { QQQ: 'Nasdaq', EEM: 'Emergentes', SMH: 'Semis' };
    const D = MODEL.diagnose(MIS.map((e) => ({ name: nombres[e.ref] || e.nombre, w: e.peso, r: res[e.ref] })));
    const patron = [D.label, D.tone, D.summary + '\n- ' + D.reasons.join('\n- ')];
    // Tu capital en XTB (última copia), estimado con los precios de ahora.
    const copia = await db.leerCapital(), preciosAhora = {};
    for (const e of MIS) {
      const x = V[e.simbolo], rf = V[e.ref] || (H[e.ref] ? { p: H[e.ref].c[H[e.ref].c.length - 1] } : null);
      preciosAhora[e.ref] = { p: x ? x.p : null, ref: rf ? rf.p : null };
    }
    if (V.USDCLP) preciosAhora.USD = { p: V.USDCLP.p };
    const capital = copia ? capitalHoy(copia, preciosAhora) : null;
    return { h, res, patron, dec: MODEL.decision(h['1w'], h['1m'], evSoon, riesgo), riesgo, capital, chgEtf, fechaEtf, hoy: hoyEtf, todosHoy: MIS.every((e) => hoyEtf[e.ref]), chgCartera: wsum ? tot / wsum : 0, enVivo: Object.keys(vivoXTB).length > 0, S };
  }

  /* ---------- momento de compra dentro del día (velas de 5 min) ---------- */
  async function intradiaAhora() {
    const w = {}; MIS.forEach((e) => { w[e.bolsa === 'EEUU' ? e.simbolo : e.ref] = e.peso; });
    const V = await velas(), S = {};
    Object.keys(w).forEach((s) => { if (V[s]) S[s] = V[s]; });
    return MODEL.intraday(S, w);
  }
  // Línea "cuándo comprar hoy" para los avisos de adelantar (solo con Nueva York abierta)
  async function lineaIntradia(dec) {
    if (dec !== 'Buena semana para adelantar' || !eeuuAbierto()) return '';
    try {
      const I = await intradiaAhora(); if (!I) return ''; const M = MODEL.intradayMsg(I);
      return '\n\nCuándo comprar hoy (velas de 5 min): ' + M[0] + '. ' + M[2] + (M[1] === 't-good' ? '' : '\nTe aviso cuando sea buen momento.');
    } catch (e) { return ''; }
  }
  // Con Nueva York abierta, si la semana es para adelantar: avisa una vez al día cuando el intradía es favorable.
  async function momentoCompra() {
    const hoy = R.hora(CHILE).date;
    if (!eeuuAbierto() || P.getProperty('decision') !== 'Buena semana para adelantar' || P.getProperty('intra_aviso') === hoy) return;
    const I = await intradiaAhora(); if (!I || I.sinceOpen < 30) return;
    if (['cruce', 'retroceso', 'girando'].indexOf(I.st) < 0) return;
    const M = MODEL.intradayMsg(I);
    await enviar('Buen momento para tu tramo extra: ' + M[0] + '\n' + M[2] + '\nHoy tu cartera va ' + (I.dayChg >= 0 ? '+' : '') + I.dayChg.toFixed(1) + '%; última hora ' + (I.h1Chg >= 0 ? '+' : '') + I.h1Chg.toFixed(1) + '%.');
    P.setProperty('intra_aviso', hoy);
  }

  /* ---------- eventos ---------- */
  // "Hoy 15:00: Decisión de la Fed — después del cierre de Londres; el efecto lo verás mañana"
  function lineaEvento(e) {
    const hoy = R.hora(CHILE).date, d = new Date(e[2] || (e[0] + 'T12:00:00Z'));
    const fecha = R.formatDate(d, CHILE, 'yyyy-MM-dd'), hc = R.formatDate(d, CHILE, 'HH:mm'), mins = hm(hc);
    const cuando = fecha === hoy ? 'Hoy' : 'Mañana';
    const cerrados = MIS.filter((x) => hm(horaChile(x, x.cierra)) <= mins).map((x) => x.xtb);
    const nota = cerrados.length === MIS.length ? ' (tus ETF ya habrán cerrado: el efecto lo verás en la apertura siguiente)'
      : cerrados.length ? ' (' + cerrados.join(' y ') + (cerrados.length > 1 ? ' ya habrán cerrado)' : ' ya habrá cerrado)') : '';
    return '- ' + cuando + ' ' + hc + ' (hora de Chile): ' + e[1] + nota;
  }

  // Desde 5 minutos después de cada evento: envía el resultado (si se puede leer) y, 30 minutos después, la reacción de tus ETF.
  async function resultadosEventos(EV) {
    const ahoraD = R.ahora();
    for (const e of EV) {
      if (!e[2] || /Conferencia de prensa/.test(e[1])) continue;
      const t = new Date(e[2]), min = (ahoraD - t) / 60000, key = e[0] + '|' + e[1];
      if (min < 5 || min > 20 * 60) continue;
      if (P.getProperty('res_' + key) !== 'ok') {
        let txt = null;
        try { txt = await resultadoDe(e, t); } catch (err) { log('Resultado ' + e[1] + ': ' + err); }
        if (txt) { await enviar(txt); P.setProperty('res_' + key, 'ok'); }
        else if (min > 90 || !/Fed|IPC|empleo/.test(e[1])) {
          await enviar('Se publicó: ' + e[1] + ' (' + R.formatDate(t, CHILE, 'HH:mm') + ' hora de Chile).' + pronosticos(e) + significado(e[1]) + '\nEl dato real no lo puedo leer automáticamente para este evento; la reacción de tus ETF, con su interpretación, te llegará en unos 30 minutos.');
          P.setProperty('ultimo_sesgo', 'neutral');
          P.setProperty('res_' + key, 'ok');
        }
      }
      if (min >= 30 && P.getProperty('rx_' + key) !== 'ok' && eeuuAbierto()) {
        let rx = null;
        try { rx = await reaccion(t); } catch (err) { log('Reacción: ' + err); }
        if (rx) { await enviar('Reacción a ' + e[1] + ':\n' + rx); P.setProperty('rx_' + key, 'ok'); }
      }
    }
  }
  function pronosticos(e) {
    const d = (e[3] || []).filter((x) => x.f || x.p);
    return d.length ? '\n' + d.map((x) => '- ' + x.t + ': pronóstico ' + (x.f || '–') + ', anterior ' + (x.p || '–')).join('\n') : '';
  }
  function impacto(dir, titulo) {
    P.setProperty('ultimo_sesgo', dir);
    if (dir === 'dura') return '\n\n' + (titulo || 'Qué suele provocar (sorpresa "dura": tasas más altas o por más tiempo)') + ':\n- QQQM: presión a la baja; las tasas altas restan valor a las empresas de crecimiento.\n- SMH: suele ser el más golpeado, por ser el más volátil.\n- EIMI: el dólar tiende a subir, lo que suele restar a emergentes.\nPara tu aporte: no vendas por la noticia. Si la caída es fuerte, según tu plan es momento de adelantar un tramo.';
    if (dir === 'suave') return '\n\nQué suele provocar (sorpresa "suave": tasas más bajas o alivio):\n- QQQM y SMH: suelen subir; SMH con más fuerza.\n- EIMI: el dólar tiende a bajar, lo que suele ayudar a emergentes.\nPara tu aporte: las subidas por sorpresas suaves suelen ser rápidas. Mantén tu aporte normal sin perseguir el precio.';
    P.setProperty('ultimo_sesgo', 'neutral');
    return '\n\nSin sorpresa: el dato salió en línea con lo esperado, así que no suele mover mucho al mercado por sí solo. Para tu aporte: sigue tu calendario normal.';
  }
  async function resultadoDe(e, t) {
    if (/Decisión de tasas de la Fed/.test(e[1])) {
      const f = R.formatDate(t, NY, 'yyyyMMdd');
      let r;
      try { r = await http('https://www.federalreserve.gov/newsevents/pressreleases/monetary' + f + 'a.htm'); }
      catch (err) { salud('fed', false, err.message || err); return null; }
      if (r.status !== 200) return null;                         // todavía no se publica
      salud('fed', true);
      const txt = (await r.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const m = txt.match(/decided to (raise|lower|maintain) the target range for the federal funds rate(?: by ([\d\-\/]+) percentage points?)? (?:to|at) ([\d\-\/]+) to ([\d\-\/]+) percent/i);
      if (!m) return null;
      const acc = { raise: 'SUBE la tasa', lower: 'BAJA la tasa', maintain: 'MANTIENE la tasa' }[m[1].toLowerCase()];
      const rango = pctTxt(fraccion(m[3])) + ' – ' + pctTxt(fraccion(m[4]));
      const votos = (txt.match(/Voting against[^.]*\./i) || [''])[0], esperado = pronNum(e, /Federal Funds Rate/i), real = fraccion(m[4]);
      const dir = esperado == null ? (m[1].toLowerCase() === 'raise' ? 'dura' : m[1].toLowerCase() === 'lower' ? 'suave' : 'neutral') : real > esperado + .01 ? 'dura' : real < esperado - .01 ? 'suave' : 'neutral';
      const sesgoVotos = /preferred to raise/i.test(votos) ? ' Algunos miembros querían subir más: sesgo a nuevas alzas.' : /preferred to lower/i.test(votos) ? ' Algunos miembros querían bajar: sesgo a recortes.' : '';
      return 'Resultado de la Fed: ' + acc + (m[2] ? ' en ' + pctTxt(fraccion(m[2])) + ' puntos' : '') + ' → rango ' + rango + '.' + pronosticos(e) + (votos ? '\nHubo votos en contra dentro de la Fed: el comité está dividido.' + sesgoVotos : '') +
        (esperado != null ? '\n' + (dir === 'dura' ? 'Fue más dura de lo esperado.' : dir === 'suave' ? 'Fue más suave de lo esperado.' : 'Fue lo que esperaba el mercado; ahora importa el tono de la conferencia de prensa (30 minutos después).') : '') +
        (dir === 'neutral' && sesgoVotos.indexOf('subir') >= 0 ? impacto('dura', 'Qué podría provocar (decisión esperada, pero con sesgo a más alzas)') : impacto(dir)) + '\nLa reacción real de tus ETF te llegará en unos 30 minutos.';
    }
    if (/Inflación IPC/.test(e[1])) {
      const b = await bls(['CUSR0000SA0', 'CUSR0000SA0L1E', 'CUUR0000SA0', 'CUUR0000SA0L1E'], t); if (!b) return null;
      const mm = cambio(b.CUSR0000SA0, 1), cmm = cambio(b.CUSR0000SA0L1E, 1), yy = cambio(b.CUUR0000SA0, 12), cyy = cambio(b.CUUR0000SA0L1E, 12);
      const f = pronNum(e, /^CPI y\/y/i), fm = pronNum(e, /^CPI m\/m/i), dif = f != null && yy != null ? yy - f : fm != null && mm != null ? mm - fm : null;
      let cola;
      if (dif == null) cola = impacto('neutral');
      else {
        const dir = dif >= .1 ? 'dura' : dif <= -.1 ? 'suave' : 'neutral';
        cola = '\n' + (dir === 'dura' ? 'Inflación MAYOR a lo esperado: aumenta la probabilidad de que la Fed suba tasas.' : dir === 'suave' ? 'Inflación MENOR a lo esperado: baja la presión para subir tasas.' : 'Inflación en línea con lo esperado.') + impacto(dir);
      }
      const parte = (anual, mes) => (anual != null ? pctTxt(anual, 1) + ' anual' : 'anual sin dato') + (mes != null ? ' (' + (mes >= 0 ? '+' : '') + pctTxt(mes, 1) + ' en el mes)' : '');
      const falta = yy == null || cyy == null ? '\nEl BLS no tiene el dato de hace un año (no publicó ese mes), así que falta la variación anual.' : '';
      return 'Inflación IPC de ' + b._mes + ': ' + parte(yy, mm) + '. Subyacente: ' + parte(cyy, cmm) + '.' + falta + pronosticos(e) + cola;
    }
    if (/Informe de empleo/.test(e[1])) {
      const b2 = await bls(['CES0000000001', 'LNS14000000'], t); if (!b2) return null;
      const pay = b2.CES0000000001, d1 = nivel(pay, 0), d0 = nivel(pay, 1), des = nivel(b2.LNS14000000, 0);
      if (d1 == null || d0 == null || des == null) return null;
      const emp = Math.round(d1 - d0);
      const f = pronNum(e, /Non-Farm/i), fu = pronNum(e, /Unemployment Rate/i), dif = f != null ? emp - f : null;
      let cola;
      if (dif == null && fu == null) cola = impacto('neutral');
      else {
        const fuerte = (dif != null && dif >= 50) || (fu != null && des <= fu - .1), debil = (dif != null && dif <= -50) || (fu != null && des >= fu + .2);
        if (fuerte && !debil) cola = '\nEmpleo MÁS FUERTE de lo esperado: la economía resiste, pero con inflación alta eso da a la Fed motivos para seguir subiendo tasas.' + impacto('dura');
        else if (debil && !fuerte) cola = '\nEmpleo MÁS DÉBIL de lo esperado: baja la presión para subir tasas (bueno para tecnología), aunque si se repite puede despertar temor de recesión.' + impacto('suave');
        else cola = '\nEmpleo en línea con lo esperado.' + impacto('neutral');
      }
      return 'Informe de empleo de ' + b2._mes + ': ' + (emp >= 0 ? '+' : '') + emp + ' mil empleos; desempleo ' + pctTxt(des, 1) + '.' + pronosticos(e) + cola;
    }
    return null;
  }
  // Datos oficiales de la oficina de estadísticas laborales de EE.UU. (BLS). Solo devuelve datos si ya está el mes recién publicado.
  async function bls(series, t) {
    const y = +R.formatDate(t, NY, 'yyyy');
    let j;
    try {
      const r = await http('https://api.bls.gov/publicAPI/v1/timeseries/data/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seriesid: series, startyear: String(y - 1), endyear: String(y) }) });
      j = JSON.parse(await r.text());
    } catch (err) { salud('bls', false, err.message || err); return null; }
    if (!j || j.status !== 'REQUEST_SUCCEEDED') { salud('bls', false, (j && j.message && j.message.join ? j.message.join(' ') : 'respuesta inesperada')); return null; }
    salud('bls', true);
    const out = {}, mesEsperado = (+R.formatDate(t, NY, 'M') + 10) % 12 + 1;   // mes anterior al de publicación
    j.Results.series.forEach((s) => { out[s.seriesID] = s.data.filter((x) => /^M\d\d$/.test(x.period) && x.period !== 'M13'); });
    const ult = out[series[0]] && out[series[0]][0]; if (!ult || +ult.period.slice(1) !== mesEsperado) return null;
    out._mes = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][mesEsperado];
    return out;
  }
  // Interpreta la reacción y la compara con lo que se esperaba según la sorpresa
  function lectura(mov) {
    const s = P.getProperty('ultimo_sesgo') || 'neutral';
    let txt = mov >= 1 ? '\nEl mercado lo tomó BIEN.' : mov <= -1 ? '\nEl mercado lo tomó MAL.' : '\nReacción moderada: el mercado no le dio mucha importancia.';
    if (s === 'dura' && mov >= 1) txt += ' Ojo: subió pese a una sorpresa dura; el mercado puede estar mirando otra cosa (resultados de empresas, IA).';
    if (s === 'suave' && mov <= -1) txt += ' Ojo: cayó pese a una sorpresa suave; puede haber temor a que la economía se esté enfriando demasiado.';
    if (mov <= -2) txt += '\nCaída fuerte: según tu plan, puede ser buen momento para adelantar un tramo. No vendas por la reacción del día.';
    return txt;
  }
  // Movimiento de tus ETF de EE.UU. desde justo antes del evento (o desde el cierre anterior si el evento fue antes de la apertura)
  async function reaccion(t) {
    const us = MIS.filter((e) => e.bolsa === 'EEUU'); if (!us.length) return null;
    const tNY = R.formatDate(t, NY, 'yyyy-MM-dd HH:mm:ss'), antesApertura = +R.formatDate(t, NY, 'H') * 60 + +R.formatDate(t, NY, 'm') < 570;
    const lineas = [];
    if (antesApertura) {
      const V = await vivo(), hoyNY = R.hora(NY).date, movs = [];
      us.forEach((e) => { const x = V[e.simbolo]; if (x && x.date === hoyNY && num(x.pc)) { movs.push(x.pc); lineas.push(e.xtb + ' ' + sg(x.pc)); } });
      if (!lineas.length) return null;
      return lineas.join(' · ') + ' desde el cierre de ayer (el dato salió antes de la apertura).' + lectura(movs.reduce((a, b) => a + b, 0) / movs.length);
    }
    const VL = await velas(), movimientos = [];
    us.forEach((e) => {
      const x = VL[e.simbolo]; if (!x || !x.t.length) return;
      let k = -1; for (let i = x.t.length - 1; i >= 0; i--) if (x.t[i] <= tNY) { k = i; break; }
      if (k < 0) return;
      const ch = (x.c[x.c.length - 1] / x.c[k] - 1) * 100; movimientos.push(ch); lineas.push(e.xtb + ' ' + sg(ch));
    });
    if (!lineas.length) return null;
    const lon = MIS.filter((e) => e.bolsa !== 'EEUU' && !etfAbierto(e)).map((e) => e.xtb);
    const mov = movimientos.length ? movimientos.reduce((a, b) => a + b, 0) / movimientos.length : 0;
    return lineas.join(' · ') + ' desde el anuncio.' + lectura(mov) + (lon.length ? '\n' + lon.join(', ') + ' ya cerró en Londres: verás su reacción en la próxima apertura.' : '');
  }

  /* ---------- mensajes ---------- */
  function resumen(r, EV) {
    const hoy = R.hora(CHILE).date, prox = EV.filter((e) => dias(hoy, e[0]) >= 0)[0];
    const lineas = [];
    [['1w', '1 semana'], ['1m', '1 mes']].forEach((z) => {
      const x = r.h[z[0]], m = x.moves;
      lineas.push(z[1] + ': sube ' + pc(x.p) + (x.usaSenal ? ' (promedio ' + pc(x.base) + ')' : ' (promedio histórico)') + ' · si sube ' + sg(m.up * 100) + ', si baja ' + sg(m.dn * 100));
    });
    if (r.riesgo) lineas.push('Riesgo de caída de 5% o más en 1 mes: ' + pc(r.riesgo.p) + ' (normal ' + pc(r.riesgo.base) + ')' + (r.capital ? ' · en tu capital, 5% son unos ' + clp(r.capital.total * .05) : '') + (r.riesgo.margen ? '\n' + MODEL.margenRiesgo(r.riesgo) : ''));
    lineas.push('Recomendación: ' + r.dec[0]);
    if (r.capital) lineas.push(...lineasCapital(r.capital));
    lineas.push('Mercado: ' + r.patron[0]);
    if (r.todosHoy) lineas.push('Hoy: ' + MIS.map((e) => { const c = r.chgEtf[e.ref]; return e.xtb + ' ' + (c != null ? sg(c) : '–'); }).join(' · ') + ' · cartera ' + sg(r.chgCartera));
    else lineas.push('Último cambio de cada bolsa: ' + MIS.map((e) => { const c = r.chgEtf[e.ref], f = r.fechaEtf[e.ref]; return e.xtb + ' ' + (c != null ? sg(c) : '–') + (r.hoy[e.ref] ? ' (hoy)' : f ? ' (' + diaCorto(f) + ')' : ''); }).join(' · '));
    if (prox) { const d = dias(hoy, prox[0]); lineas.push('Próximo evento: ' + prox[1] + ' (' + (d === 0 ? 'hoy' : d === 1 ? 'mañana' : 'en ' + d + ' días') + ')'); }
    return lineas.join('\n');
  }
  // Tu capital en XTB: total estimado, pesos frente al objetivo y a qué fondo va primero el próximo aporte.
  function lineasCapital(cap) {
    const d = desvios(cap, AJ.pesos), nombre = (k) => (MIS.find((e) => e.ref === k) || { xtb: k }).xtb;
    const copiado = R.formatDate(new Date(cap.fecha), CHILE, 'dd/MM HH:mm');
    const falta = FONDOS.filter((k) => d[k] <= -1).sort((a, b) => d[a] - d[b]);
    const g = (x) => (x >= 0 ? '+' : '-') + clp(Math.abs(x));
    return [
      'Tu capital en XTB: ' + clp(cap.total) + ' (estimado' + (cap.dolar ? ' con el dólar a $' + num1(cap.dolar.ahora) : '') + '; copiado el ' + copiado + ') · beneficio ' + g(cap.ganancia) + ' (' + sg(cap.gananciaPct) + ')',
      'Pesos: ' + MIS.map((e) => e.xtb + ' ' + pctTxt(cap.fondos[e.ref].peso, 1) + ' (objetivo ' + AJ.pesos[e.ref] + ')').join(' · ') + (cap.efectivo >= 1 ? ' · efectivo ' + clp(cap.efectivo) : ''),
      falta.length ? 'Tu próximo aporte: primero a ' + falta.map((k) => nombre(k) + ' (' + pctTxt(-d[k], 1).replace('%', '') + ' pts bajo su objetivo)').join(' y ') + '.' : 'Tus pesos están a menos de 1 punto de tu objetivo: reparte el aporte según tus pesos.',
    ];
  }
  function horarios() {
    const vistos = {}, partes = [];
    MIS.forEach((e) => {
      const k = e.bolsa; if (vistos[k]) return; vistos[k] = 1;
      partes.push((e.bolsa === 'LSE' ? 'Londres' : e.bolsa === 'EEUU' ? 'Nueva York' : e.bolsa) + ' ' + horaChile(e, e.abre) + '–' + horaChile(e, e.cierra));
    });
    return 'Horario de tus ETF hoy (hora de Chile): ' + partes.join(' · ');
  }
  // Prefijo opcional (secreto PREFIJO_TELEGRAM), siempre seguido de un espacio.
  function prefijo() { const p = String(env.PREFIJO || '').trim(); return p ? p + ' ' : ''; }
  async function enviar(texto) {
    try {
      const r = await http('https://api.telegram.org/bot' + env.TELEGRAM_TOKEN + '/sendMessage', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: prefijo() + texto }),
      });
      if (!r.ok) log('Telegram respondió ' + r.status + ': ' + (await r.text()).slice(0, 200));
    } catch (e) { log('Telegram: ' + e); }
  }

  /* ---------- respaldo semanal del registro ---------- */
  async function respaldo() {
    const filas = await db.leerDecisiones();
    if (!filas.length) return;
    const cols = ['semana', 'fecha', 'decision', 'p1s', 'base1s', 'p1m', 'base1m', 'riesgo', 'base_riesgo', 'fecha_valor', 'valor_cartera', 'hecho', 'monto', 'nota', 'marcado'];
    const celda = (v) => { if (v == null) return ''; const s = String(v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const csv = '\uFEFF' + cols.join(',') + '\n' + filas.map((f) => cols.map((c) => celda(f[c])).join(',')).join('\n') + '\n';
    const fd = new FormData();
    fd.append('chat_id', env.TELEGRAM_CHAT_ID);
    fd.append('caption', prefijo() + 'Respaldo semanal de tu registro de aportes (' + filas.length + ' semanas). Guárdalo: el plan gratuito de Supabase no hace copias de seguridad.');
    fd.append('document', new Blob([csv], { type: 'text/csv' }), 'registro-cartera-' + R.hora(CHILE).date + '.csv');
    try { await http('https://api.telegram.org/bot' + env.TELEGRAM_TOKEN + '/sendDocument', { method: 'POST', body: fd }); }
    catch (e) { log('Respaldo por Telegram: ' + e); }
  }

  /* ---------- horarios ---------- */
  function etfAbierto(e) { const t = R.hora(e.zona); return t.dow <= 5 && t.min >= hm(e.abre) && t.min < hm(e.cierra); }
  function eeuuAbierto() { const t = R.hora(NY); return t.dow <= 5 && t.min >= 570 && t.min < 960; }
  function horaChile(e, hhmm) { return horaEnChile(e, hhmm, R); }
  function ultimoCierreChile() { return MIS.map((e) => horaChile(e, e.cierra)).sort().pop(); }
  function nombreDe(ref) { const e = MIS.filter((x) => x.ref === ref)[0]; return e ? e.xtb : ref; }
  function semana() { return semanaISO(R.hora(CHILE).date); }

  /* ---------- tareas ---------- */
  const TAREAS = {
    precios: tareaPrecios,
    senales: tareaSenales,
    revisar,
    respaldo,
    // Envía el estado actual ahora mismo, aunque los mercados estén cerrados.
    probar: async () => {
      const r = await calcular();
      if (!r) { await enviar('Prueba de alertas: la conexión con Telegram funciona, pero todavía no hay historial de precios. Espera unos 10 minutos y vuelve a probar.'); return; }
      await enviar('Prueba de alertas: todo funciona.\n\n' + horarios() + '\n\n' + resumen(r, await eventos()) + '\n\n' + lineaSalud());
    },
  };

  return {
    async ejecutar(tarea) {
      if (!TAREAS[tarea]) throw new Error('Tarea desconocida: ' + tarea);
      await iniciar();
      try { await TAREAS[tarea](); } finally { await terminar(); }
    },
    async londres(cuerpo) {
      await iniciar();
      try { return await recibirLondres(cuerpo || {}); } finally { await terminar(); }
    },
  };
}

/* ---------- utilidades ---------- */
// Convierte una hora local de la bolsa a hora de Chile de hoy (R = reloj)
export function horaEnChile(e, hhmm, R) {
  const dif = R.hora(CHILE).min - R.hora(e.zona).min, m = ((hm(hhmm) + dif) % 1440 + 1440) % 1440;
  return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2);
}
export function hm(s) { const p = String(s).split(':'); return (+p[0]) * 60 + (+p[1]); }
export function dias(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5); }
function pc(p) { return Math.round(p * 100) + '%'; }
export function sg(v) { return (v > 0 ? '+' : '') + (Math.round(v * 10) / 10).toString().replace('.', ',') + '%'; }
export function fraccion(s) { // "3-3/4" -> 3.75 ; "1/4" -> 0.25 ; "4" -> 4
  s = String(s).trim(); let m = s.match(/^(\d+)-(\d+)\/(\d+)$/); if (m) return +m[1] + m[2] / m[3];
  m = s.match(/^(\d+)\/(\d+)$/); if (m) return m[1] / m[2]; return parseFloat(s);
}
function pctTxt(v, d) { return (Math.round(v * Math.pow(10, d || 2)) / Math.pow(10, d || 2)).toFixed(d || 2).replace('.', ',') + '%'; }
// Qué significa cada evento cuyo dato no se lee automáticamente
function significado(n) {
  const M = {
    'PIB': 'Mide el crecimiento de la economía. Más alto de lo esperado: bueno para las ganancias de las empresas, pero puede sostener tasas altas. Más bajo: temor a desaceleración, aunque acerca recortes de tasas.',
    'Inflación PCE': 'Es la medida de inflación que más mira la Fed. Si sale más alta de lo esperado, aumenta el riesgo de alzas de tasas (malo para tecnología); más baja, lo contrario.',
    'Precios al productor (IPP)': 'Inflación de los costos de las empresas; suele anticipar el IPC. Alta: sesgo a más alzas de tasas.',
    'Ventas minoristas': 'Mide el consumo. Fuertes: economía sólida pero más presión inflacionaria; débiles: temor a desaceleración.',
    'Índice ISM': 'Encuesta a empresas. Sobre 50 indica expansión y bajo 50, contracción.',
    'Vacantes de empleo (JOLTS)': 'Muchas vacantes: mercado laboral apretado, más presión sobre salarios e inflación.',
    'Confianza del consumidor': 'Anticipa el consumo. Muy baja: temor a desaceleración.',
    'Actas de la Fed': 'Detalle de la última reunión. Si muestran más miembros a favor de subir tasas, sesgo duro.',
    'Discurso del presidente de la Fed': 'El tono importa: si insiste en que la inflación es alta, sesgo a más alzas; si se muestra tranquilo, alivio.',
  };
  return M[n] ? '\nQué significa: ' + M[n] : '';
}
function pronNum(e, re) { const x = (e[3] || []).filter((d) => re.test(d.t) && d.f)[0]; if (!x) return null; const v = parseFloat(x.f.replace(',', '.')); return isFinite(v) ? v : null; }
// Valor del mes que está "meses" antes del último publicado, buscado por año y mes (no por posición:
// si el BLS no publicó un mes, ese dato falta en vez de correr los demás). null si no existe.
// Pesos chilenos sin decimales: 127.065 CLP
function clp(x) { return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' CLP'; }
function num1(x) { const [e, d] = x.toFixed(1).split('.'); return e.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + d; }
function nivel(data, meses) {
  if (!data || !data.length) return null;
  let y = +data[0].year, m = +data[0].period.slice(1) - meses;
  while (m <= 0) { m += 12; y--; }
  const x = data.find((d) => +d.year === y && d.period === 'M' + String(m).padStart(2, '0'));
  const v = x ? parseFloat(x.value) : NaN;
  return isFinite(v) ? v : null;
}
function cambio(data, meses) { const a = nivel(data, 0), b = nivel(data, meses); return a != null && b != null ? (a / b - 1) * 100 : null; }
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
function diaCorto(f) { const d = new Date(f + 'T12:00:00Z'); return DIAS[d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1); }
