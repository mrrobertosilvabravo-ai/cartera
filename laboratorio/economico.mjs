// ¿Sirve en la práctica reducir el aporte cuando el riesgo de caída está alto?
// 1) Rentabilidad posterior según el riesgo pronosticado (fuera de muestra).
// 2) Simulación de aportes semanales: aporte fijo vs reducir con riesgo alto.
import { MODEL } from '../pruebas/referencia/modelo-original.js';   // modelo anterior (2026-10-30f): punto de comparación
import { cargar } from './cargar.mjs';
import { senales } from './senales.mjs';
import { motorEstados, motorLogistico, resultados } from './motor.mjs';
const S = cargar(), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, { QQQ: 55, EEM: 25, SMH: 20 });
for (const sym of (process.argv[2] || 'PORT,QQQ,SMH').split(',')) {
  const g = senales(S, sym, F), c = g.c, hz = 21, o = resultados(c, hz, 'caida', -.05), cred = F.credito.map;
  const op = { inicio: 272, minBase: 400, ini0: .2, limites: [0, 1] };
  const actual = motorEstados(o, hz, { ...op, principal: (i) => (g.riesgoEstado[i] == null ? null : g.riesgoEstado[i] + '' + (c[i] > g.m200[i] ? 1 : 0) + (cred[g.d[i]] != null ? cred[g.d[i]] : 'x')), Kp: 40 });
  const X = c.map((_, i) => (g.v[i] ? [Math.log(g.v[i])] : null));
  const vol = motorLogistico(o, hz, X, op);
  // p y base por día (incluye los últimos días sin resultado: se recalcula la predicción con todo lo conocido)
  const porDia = (cal) => new Map(cal.map((x) => [x[3], x]));
  console.log(`\n== ${sym}: rentabilidad posterior según el riesgo pronosticado (modelo de volatilidad, fuera de muestra) ==`);
  const M = porDia(vol), dias = [...M.keys()].filter((i) => i + 252 < c.length);
  const qs = dias.map((i) => M.get(i)[0] - M.get(i)[2]).sort((a, b) => a - b), corte = (q) => qs[Math.floor(q * (qs.length - 1))];
  const grupos = [['riesgo bajo (20% inferior)', -Infinity, corte(.2)], ['medio', corte(.2), corte(.8)], ['riesgo alto (20% superior)', corte(.8), Infinity]];
  console.log('grupo'.padEnd(28), 'n', '  1 mes', ' 3 meses', ' 6 meses', ' 12 meses', ' P(sube 12m)');
  for (const [n, a, b] of grupos) {
    const I = dias.filter((i) => { const d = M.get(i)[0] - M.get(i)[2]; return d > a && d <= b; });
    const r = (h) => (I.reduce((s, i) => s + c[i + h] / c[i] - 1, 0) / I.length * 100).toFixed(1).padStart(6) + '%';
    console.log(n.padEnd(28), String(I.length).padStart(4), r(21), r(63), r(126), r(252), (I.filter((i) => c[i + 252] > c[i]).length / I.length * 100).toFixed(0).padStart(8) + '%');
  }
  // Simulación semanal: misma plata en todas
  const sim = (cal, umbral) => {
    const R = porDia(cal), ini = cal[0][3]; let uD = 0, uR = 0, caja = 0, semanas = 0, altas = 0;
    for (let i = ini; i < c.length; i += 5) {
      const p = c[i]; semanas++; uD += 1 / p; caja += 1;
      const x = R.get(i), alto = x && x[0] - x[2] >= umbral, normal = x && x[0] - x[2] < umbral / 2;
      if (alto) { uR += .5 / p; caja -= .5; altas++; } else if (normal) { uR += caja / p; caja = 0; } else { uR += 1 / p; caja -= 1; }
    }
    const pf = c[c.length - 1];
    return { vs: ((uR * pf + caja) / (uD * pf) - 1) * 100, altas, semanas };
  };
  for (const [n, cal] of [['regla actual', actual], ['regla con modelo de volatilidad', vol]]) {
    const s = sim(cal, .10);
    console.log(`Aporte semanal reduciendo a la mitad con riesgo alto (${n}): ${s.vs >= 0 ? '+' : ''}${s.vs.toFixed(2)}% vs aporte fijo · ${s.altas} de ${s.semanas} semanas en "riesgo alto"`);
  }
}
