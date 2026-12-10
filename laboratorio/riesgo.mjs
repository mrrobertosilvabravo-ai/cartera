import { MODEL } from '../pruebas/referencia/modelo-original.js';   // modelo anterior (2026-10-30f): punto de comparación
import { cargar } from './cargar.mjs';
import { senales } from './senales.mjs';
import { motorEstados, motorLogistico, resultados, medianaExpansiva } from './motor.mjs';
import { skill, intervalo, diferencia, pct } from './estadistica.mjs';
const S = cargar(), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, { QQQ: 55, EEM: 25, SMH: 20 });
const series = (process.argv[2] || 'PORT,QQQ,SMH').split(','), casos = [[21, -.05], [5, -.03], [63, -.10]];
for (const sym of series) {
  const g = senales(S, sym, F), cred = F.credito ? F.credito.map : null;
  // terciles de volatilidad con lo conocido hasta cada día
  const vs = g.v.map((x) => x), ter = (() => { const o = new Array(g.N).fill(null), w = []; for (let i = 0; i < g.N; i++) { if (vs[i] != null) { let lo = 0, hi = w.length; while (lo < hi) { const m = (lo + hi) >> 1; if (w[m] < vs[i]) lo = m + 1; else hi = m; } w.splice(lo, 0, vs[i]); } if (w.length > 250) o[i] = vs[i] > w[Math.floor(w.length * 2 / 3)] ? 2 : vs[i] > w[Math.floor(w.length / 3)] ? 1 : 0; } return o; })();
  const X = (fns) => g.c.map((_, i) => { const x = fns.map((f) => f(i)); return x.some((y) => y == null || !isFinite(y)) ? null : x; });
  const lv = (i) => (g.v[i] ? Math.log(g.v[i]) : null), lvr = (i) => (g.volRel(i) ? Math.log(g.volRel(i)) : null);
  for (const [hz, thr] of casos) {
    const o = resultados(g.c, hz, 'caida', thr), op = { inicio: 272, minBase: 400, ini0: .2, limites: [0, 1] };
    const tr = (i) => (g.c[i] > g.m200[i] ? 1 : 0), cr = (i) => (cred && cred[g.d[i]] != null ? cred[g.d[i]] : 'x');
    const V = {
      'A actual': motorEstados(o, hz, { ...op, principal: (i) => (g.riesgoEstado[i] == null ? null : g.riesgoEstado[i] + '' + tr(i) + cr(i)), Kp: 40 }),
      'B actual con K=150': motorEstados(o, hz, { ...op, principal: (i) => (g.riesgoEstado[i] == null ? null : g.riesgoEstado[i] + '' + tr(i) + cr(i)), Kp: 150 }),
      'C sin crédito': motorEstados(o, hz, { ...op, principal: (i) => (g.riesgoEstado[i] == null ? null : g.riesgoEstado[i] + '' + tr(i)), Kp: 40 }),
      'D nivel de volatilidad (tercil)': motorEstados(o, hz, { ...op, principal: (i) => (ter[i] == null ? null : String(ter[i])), Kp: 40 }),
      'E D + tendencia 200d': motorEstados(o, hz, { ...op, principal: (i) => (ter[i] == null ? null : ter[i] + '' + tr(i)), Kp: 40 }),
      'F logístico volatilidad': motorLogistico(o, hz, X([lv]), op),
      'G logístico vol + relativa + tend.': motorLogistico(o, hz, X([lv, lvr, g.dist200]), op),
      'H logístico completo': motorLogistico(o, hz, X([lv, lvr, g.dist200, g.cred63, g.ampl63, g.caida52, g.mom121]), op),
    };
    const A = V['A actual'];
    console.log(`\n== ${sym} · caída ≥${-thr * 100}% en ${hz} días ==  (desde ${g.d[A[0][3]]}, frecuencia real ${pct(A.reduce((s, x) => s + x[1], 0) / A.length)}%)`);
    console.log('variante'.padEnd(34), 'skill', '   IC90          ', 'P>0 ', '| vs actual', '  IC90           P(mejor)');
    for (const [k, cal] of Object.entries(V)) {
      const ci = intervalo(cal), df = diferencia(A, cal);
      console.log(k.padEnd(34), pct(skill(cal)), `[${pct(ci.p05)},${pct(ci.p95)}]`, (ci.pPos * 100).toFixed(0).padStart(3) + '%', '|', pct(df.dif), `[${pct(df.p05)},${pct(df.p95)}]`, (df.pMejor * 100).toFixed(0).padStart(3) + '%');
    }
  }
}
