import { MODEL } from '../pruebas/referencia/modelo-original.js';   // modelo anterior (2026-10-30f): punto de comparación
import { cargar } from './cargar.mjs';
import { senales } from './senales.mjs';
import { motorEstados, resultados } from './motor.mjs';
const S = cargar(), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, { QQQ: 55, EEM: 25, SMH: 20 });
for (const sym of ['PORT', 'QQQ']) for (const [hz, thr] of [[21, -.05], [5, -.03]]) {
  const g = senales(S, sym, F), o = resultados(g.c, hz, 'caida', thr), cred = F.credito ? F.credito.map : null;
  const st = (i) => g.riesgoEstado[i] == null ? null : g.riesgoEstado[i] + '' + (g.c[i] > g.m200[i] ? 1 : 0) + (cred && cred[g.d[i]] != null ? cred[g.d[i]] : 'x');
  const cal = motorEstados(o, hz, { principal: st, Kp: 40, inicio: 272, minBase: 400, ini0: .2, limites: [0, 1] });
  const ref = MODEL.riskAnalyze(sym, S, hz, thr, F).cal;
  const igual = cal.length === ref.length && cal.every((x, k) => Math.abs(x[0] - ref[k][0]) < 1e-12 && x[1] === ref[k][1] && x[3] === ref[k][3]);
  console.log(sym, hz, thr, 'igual al modelo del panel:', igual, cal.length, ref.length);
}
