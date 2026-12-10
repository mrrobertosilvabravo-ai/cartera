import { MODEL } from '../pruebas/referencia/modelo-original.js';   // modelo anterior (2026-10-30f): punto de comparación
import { cargar } from './cargar.mjs';
import { senales } from './senales.mjs';
import { motorEstados, motorLogistico, resultados } from './motor.mjs';
import { skill, diferencia, pct } from './estadistica.mjs';
const S = cargar(), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, { QQQ: 55, EEM: 25, SMH: 20 });
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
for (const sym of ['PORT', 'QQQ', 'SMH']) {
  const g = senales(S, sym, F), c = g.c, o = resultados(c, 21, 'caida', -.05), cred = F.credito.map;
  const op = { inicio: 272, minBase: 400, ini0: .2, limites: [0, 1] };
  const vol = motorLogistico(o, 21, c.map((_, i) => (g.v[i] ? [Math.log(g.v[i])] : null)), op);
  const actual = motorEstados(o, 21, { ...op, principal: (i) => (g.riesgoEstado[i] == null ? null : g.riesgoEstado[i] + '' + (c[i] > g.m200[i] ? 1 : 0) + (cred[g.d[i]] != null ? cred[g.d[i]] : 'x')), Kp: 40 });
  // 1) mitades del período: ¿la mejora del modelo de volatilidad se sostiene?
  const mitad = vol[Math.floor(vol.length / 2)][3];
  const parte = (cal, a) => cal.filter((x) => (a ? x[3] < mitad : x[3] >= mitad));
  console.log(`\n== ${sym} ==`);
  for (const [n, a] of [['1ª mitad', true], ['2ª mitad', false]]) {
    const df = diferencia(parte(actual, a), parte(vol, a));
    console.log(`riesgo 5%/1 mes, ${n} (${g.d[parte(vol, a)[0][3]].slice(0, 4)}–${g.d[parte(vol, a).at(-1)[3]].slice(0, 4)}): actual ${pct(skill(parte(actual, a)))}% · volatilidad ${pct(skill(parte(vol, a)))}% · mejora ${pct(df.dif)} [${pct(df.p05)},${pct(df.p95)}]`);
  }
  // 2) rentabilidad a 6 y 12 meses: semanas de riesgo alto (20% superior) vs el resto, con intervalo
  const M = new Map(vol.map((x) => [x[3], x[0] - x[2]])), dias = [...M.keys()].filter((i) => i + 252 < c.length);
  const qs = dias.map((i) => M.get(i)).sort((a, b) => a - b), u = qs[Math.floor(.8 * (qs.length - 1))];
  for (const h of [126, 252]) {
    const fila = dias.map((i) => [M.get(i) > u ? 1 : 0, c[i + h] / c[i] - 1]);
    const est = (idx) => { let a = 0, na = 0, b = 0, nb = 0; for (const k of idx) { const [al, r] = fila[k]; if (al) { a += r; na++; } else { b += r; nb++; } } return na && nb ? a / na - b / nb : 0; };
    const N = fila.length, r = rng(3), bl = h, sims = [];
    for (let k = 0; k < 2000; k++) { const idx = []; for (let j = 0; j < Math.ceil(N / bl); j++) { const s = Math.floor(r() * N); for (let t = 0; t < bl; t++) idx.push((s + t) % N); } sims.push(est(idx)); }
    sims.sort((a, b) => a - b);
    console.log(`rentabilidad a ${h === 126 ? '6' : '12'} meses tras riesgo alto, menos el resto: ${pct(est(fila.map((_, k) => k)))} pts  IC90 [${pct(sims[100])},${pct(sims[1900])}]  P(>0) ${(sims.filter((x) => x > 0).length / 20).toFixed(0)}%`);
  }
  // 3) regla al revés: guardar 25% normalmente e invertir la reserva en semanas de riesgo alto
  const R = new Map(vol.map((x) => [x[3], x[0] - x[2]])), ini = vol[0][3]; let uD = 0, uR = 0, caja = 0;
  for (let i = ini; i < c.length; i += 5) { const p = c[i]; uD += 1 / p; caja += 1; const d = R.get(i); if (d != null && d >= .10) { uR += caja / p; caja = 0; } else { uR += .75 / p; caja -= .75; } }
  const pf = c.at(-1); console.log(`aporte semanal: guardar 25% y usarlo en semanas de riesgo alto: ${(((uR * pf + caja) / (uD * pf) - 1) * 100).toFixed(2)}% vs aporte fijo`);
}
