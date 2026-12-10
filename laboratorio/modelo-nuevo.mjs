// Revisa el modelo nuevo (2026-12-10) con los datos reales: compuerta, riesgo y tiempo de cálculo.
import { MODEL } from '../supabase/functions/_shared/modelo.js';
import { MODEL as ORIGINAL } from '../pruebas/referencia/modelo-original.js';
import { cargar } from './cargar.mjs';
const S = cargar(), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, { QQQ: 55, EEM: 25, SMH: 20 });
const f = (x) => (x * 100).toFixed(1);
for (const sym of ['PORT', 'QQQ', 'SMH']) {
  console.log(`\n== ${sym} ==`);
  for (const hz of [5, 21, 63]) {
    const a = MODEL.analyze(sym, S, hz, F), o = ORIGINAL.analyze(sym, S, hz, ORIGINAL.features(S));
    console.log(`sube en ${hz} d: señal técnica ${f(a.pEstado)}% (precisión ${f(a.calib.skill)}%, confianza ${f(a.calib.conf)}%) → muestra ${f(a.p)}% ${a.usaSenal ? '(señal)' : '(promedio)'} · antes mostraba ${f(o.p)}%`);
  }
  for (const [hz, thr] of [[21, -.05], [5, -.03]]) {
    const r = MODEL.riskAnalyze(sym, S, hz, thr, F), o = ORIGINAL.riskAnalyze(sym, S, hz, thr, ORIGINAL.features(S));
    console.log(`caída ${-thr * 100}% en ${hz} d: ${f(r.p)}% (normal ${f(r.base)}%) precisión ${f(r.calib.skill)}% confianza ${f(r.calib.conf)}% · volatilidad ${f(r.state.volAnual)}% (percentil ${f(r.state.volPct)}) · antes ${f(o.p)}% precisión ${f(o.calib.skill)}%`);
  }
}
const h = {}; for (const [k, z] of [['1w', 5], ['1m', 21]]) { const a = MODEL.analyze('PORT', S, z, F); h[k] = { p: a.p, base: a.base, usaSenal: a.usaSenal, cal: MODEL.calibration([a.cal]) }; }
const rk = MODEL.riskAnalyze('PORT', S, 21, -.05, F);
console.log('\nDecisión con datos al', S.PORT.d.at(-1), '→', MODEL.decision(h['1w'], h['1m'], false, rk));
const t0 = performance.now();
const F2 = MODEL.features(S); for (const r of ['QQQ', 'EEM', 'SMH']) MODEL.analyze(r, S, 21, F2); MODEL.analyze('PORT', S, 5, F2); MODEL.analyze('PORT', S, 21, F2); MODEL.riskAnalyze('PORT', S, 21, -.05, F2);
console.log('revisión completa:', (performance.now() - t0).toFixed(0), 'ms');

// Riesgo alto con margen (+10 para entrar, bajo +7 para salir): cuántas veces habría cambiado.
{
  const r = MODEL.riskAnalyze('PORT', S, 21, -.05, F);
  let sin = 0, con = 0, a0 = null, a1 = false, diasAlto = 0;
  for (const [p, , b] of r.cal) {
    const d = p - b, s0 = d >= .10;
    if (a0 !== null && s0 !== a0) sin++; a0 = s0;
    const s1 = d >= .10 ? true : d < .07 ? false : a1; if (s1 !== a1) con++; a1 = s1; if (s1) diasAlto++;
  }
  const años = r.cal.length / 252;
  console.log(`\nRiesgo alto en ${r.cal.length} días: cambios sin margen ${sin} (${(sin / años).toFixed(1)} al año), con margen ${con} (${(con / años).toFixed(1)} al año); días en riesgo alto ${(diasAlto / r.cal.length * 100).toFixed(0)}%`);
  console.log(`Hoy: ${(r.p * 100).toFixed(1)}% vs normal ${(r.base * 100).toFixed(1)}% → alto ${r.alto}, en el margen ${r.margen}, desde ${r.desde}`);
}
