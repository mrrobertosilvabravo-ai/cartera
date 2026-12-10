import { MODEL } from '../pruebas/referencia/modelo-original.js';   // modelo anterior (2026-10-30f): punto de comparación
import { cargar } from './cargar.mjs';
import { senales } from './senales.mjs';
import { motorEstados, motorLogistico, resultados } from './motor.mjs';
import { skill, intervalo, diferencia, pct } from './estadistica.mjs';
const S = cargar(), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, { QQQ: 55, EEM: 25, SMH: 20 });
const series = process.argv[2] ? process.argv[2].split(',') : ['PORT', 'QQQ', 'SMH'];
const plazos = process.argv[3] ? process.argv[3].split(',').map(Number) : [5, 21, 63];

function variantes(g, hz) {
  const o = resultados(g.c, hz);
  const FE = ['credito', 'amplitud', 'chips'].map((f) => ({ clave: g.feat(f), K: 150 }));
  const mes = { clave: g.mes, K: 600 };
  const sinFuturo = g.core((i) => g.vExp[i]);
  const bucket = (fn, cortes) => (i) => { const x = fn(i); if (x == null) return null; let k = 0; while (k < cortes.length && x > cortes[k]) k++; return String(k); };
  const tend = (i) => (g.m200[i] == null || g.mom121(i) == null ? null : (g.c[i] > g.m200[i] ? 1 : 0) + '' + (g.mom121(i) > 0 ? 1 : 0));
  const tendVol = (i) => { const t = tend(i), vr = g.volRel(i); return t == null || vr == null ? null : t + (vr > 1 ? 1 : 0); };
  const X = (fns) => g.c.map((_, i) => { const x = fns.map((f) => f(i)); return x.some((y) => y == null || !isFinite(y)) ? null : x; });
  return {
    'A actual': motorEstados(o, hz, { principal: g.core(() => g.vTotal), ajustes: [...FE, mes] }),
    'B sin mirar el futuro': motorEstados(o, hz, { principal: sinFuturo, ajustes: [...FE, mes] }),
    'C B sin efecto mes': motorEstados(o, hz, { principal: sinFuturo, ajustes: FE }),
    'D B solo estado técnico': motorEstados(o, hz, { principal: sinFuturo, ajustes: [] }),
    'E B estado técnico K=300': motorEstados(o, hz, { principal: sinFuturo, Kp: 300, ajustes: [] }),
    'F tendencia 200d + 12 meses': motorEstados(o, hz, { principal: tend, Kp: 200 }),
    'G F + volatilidad relativa': motorEstados(o, hz, { principal: tendVol, Kp: 200 }),
    'H caída desde máx. 52 sem.': motorEstados(o, hz, { principal: bucket(g.caida52, [-.2, -.1, -.05]), Kp: 200 }),
    'I logístico tendencia': motorLogistico(o, hz, X([g.dist200, g.mom121])),
    'J logístico completo': motorLogistico(o, hz, X([g.dist200, g.mom121, g.mom3, (i) => (g.volRel(i) ? Math.log(g.volRel(i)) : null), g.cred63, g.ampl63, g.caida52])),
  };
}
for (const sym of series) {
  const g = senales(S, sym, F);
  for (const hz of plazos) {
    const V = variantes(g, hz), A = V['A actual'];
    console.log(`\n== ${sym} · sube en ${hz} días ==  (desde ${g.d[A[0][3]]})`);
    console.log('variante'.padEnd(30), 'skill', '   IC90          ', 'P>0 ', '| vs actual', '  IC90           P(mejor)');
    for (const [k, cal] of Object.entries(V)) {
      const ci = intervalo(cal), df = diferencia(A, cal);
      console.log(k.padEnd(30), pct(skill(cal)), `[${pct(ci.p05)},${pct(ci.p95)}]`, (ci.pPos * 100).toFixed(0).padStart(3) + '%', '|', pct(df.dif), `[${pct(df.p05)},${pct(df.p95)}]`, (df.pMejor * 100).toFixed(0).padStart(3) + '%');
    }
  }
}
