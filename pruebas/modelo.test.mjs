// Pruebas del modelo. Corren en GitHub antes de cada publicación (npm test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODEL } from '../supabase/functions/_shared/modelo.js';
import { MODEL as ORIGINAL } from './referencia/modelo-original.js';
import { historial, velas, recortar } from './datos-sinteticos.mjs';

const PESOS = { QQQ: 55, EEM: 25, SMH: 20 };

// Todo lo que calculan el panel y las alertas, con un modelo dado.
function todo(M, S0) {
  const S = structuredClone(S0), F = M.features(S), out = { F };
  for (const r of ['QQQ', 'EEM', 'SMH']) { out['a21' + r] = M.analyze(r, S, 21, F); out['a5' + r] = M.analyze(r, S, 5, F); }
  S.PORT = M.portfolioSeries(S, PESOS); out.PORT = S.PORT;
  for (const hz of [5, 21, 63, 252]) { const a = M.analyze('PORT', S, hz, F); out['p' + hz] = a; out['cal' + hz] = M.calibration([a.cal]); }
  out.r5 = M.riskAnalyze('PORT', S, 5, -.03, F); out.r21 = M.riskAnalyze('PORT', S, 21, -.05, F);
  const h = (a, c) => ({ p: a.p, base: a.base, moves: a.moves, cal: c, r: a });
  out.dec = M.decision(h(out.p5, out.cal5), h(out.p21, out.cal21), false, out.r21);
  out.decEv = M.decision(h(out.p5, out.cal5), h(out.p21, out.cal21), true, out.r21);
  out.bt = M.backtest(S.PORT, out.p5.cal, out.p21.cal, out.r21.cal);
  out.diag = M.diagnose(['QQQ', 'EEM', 'SMH'].map((r) => ({ name: r, w: PESOS[r], r: out['a21' + r] })));
  out.st = M.shortTerm('PORT', S); out.tm = M.timing('PORT', S);
  out.lt = [5, 15, 20].map((y) => M.longTerm(S.PORT, y, .078));
  return out;
}

for (const semilla of [1, 2, 3]) {
  test(`el modelo nuevo da exactamente lo mismo que el original (datos de prueba ${semilla})`, () => {
    const S = historial(semilla);
    assert.deepStrictEqual(todo(MODEL, S), todo(ORIGINAL, S));
  });
}

test('el intradía da lo mismo que el original', () => {
  const V = velas(4), w = { QQQM: 55, EEM: 25, SMH: 20 };
  const a = MODEL.intraday(V, w), b = ORIGINAL.intraday(V, w);
  assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(MODEL.intradayMsg(a), ORIGINAL.intradayMsg(b));
});

test('el cálculo de cada revisión cabe holgado en el límite de CPU de Supabase', () => {
  const S = historial(5);
  const revision = () => {
    const F = MODEL.features(S);
    for (const r of ['QQQ', 'EEM', 'SMH']) MODEL.analyze(r, S, 21, F);
    S.PORT = MODEL.portfolioSeries(S, PESOS);
    MODEL.analyze('PORT', S, 5, F); MODEL.analyze('PORT', S, 21, F);
    MODEL.riskAnalyze('PORT', S, 21, -.05, F);
  };
  revision();
  const t0 = performance.now(); revision(); const ms = performance.now() - t0;
  console.log(`  revisión completa: ${ms.toFixed(0)} ms`);
  assert.ok(ms < 1000, `tardó ${ms.toFixed(0)} ms`);
});

// "Calibración honesta": en cada fecha del pasado solo se usa lo que se sabía ese día.
// Se comprueba recalculando con los datos recortados en esa fecha.
test('riesgo de caída: no usa datos del futuro', () => {
  const S = historial(6, 2600), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, PESOS);
  const r = MODEL.riskAnalyze('PORT', S, 21, -.05, F);
  for (const k of [0, 200, 700, r.cal.length - 1]) {
    const [p, , , i] = r.cal[k], fecha = S.PORT.d[i];
    const T = recortar(S, fecha); delete T.PORT; const FT = MODEL.features(T); T.PORT = MODEL.portfolioSeries(T, PESOS);
    assert.equal(MODEL.riskAnalyze('PORT', T, 21, -.05, FT).p, p, `fecha ${fecha}`);
  }
});

test('probabilidad de subida: no usa datos del futuro', {
  todo: 'analyze() separa "volatilidad alta/baja" con la mediana de TODA la historia (vmed), incluidos días posteriores. Ver README, "Pendiente después de la comparación".',
}, () => {
  const S = historial(6, 2600), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, PESOS);
  const a = MODEL.analyze('PORT', S, 21, F);
  for (const k of [0, 300, a.cal.length - 1]) {
    const [p, , , i] = a.cal[k], fecha = S.PORT.d[i];
    const T = recortar(S, fecha); delete T.PORT; const FT = MODEL.features(T); T.PORT = MODEL.portfolioSeries(T, PESOS);
    assert.equal(MODEL.analyze('PORT', T, 21, FT).p, p, `fecha ${fecha}`);
  }
});

// Regla semanal en el límite. w y m: probabilidad (p) y lo normal (base) a 1 semana y 1 mes.
const pb = (p, base) => ({ p, base });
test('regla semanal: adelantar', () => {
  const conSkill = (x) => ({ ...x, cal: { skill: .01 } });
  const dec = (w, m, rm) => MODEL.decision(conSkill(w), conSkill(m), false, rm)[0];
  assert.equal(dec(pb(.651, .60), pb(.60, .60)), 'Buena semana para adelantar');      // 1 semana +5,1 pts
  assert.equal(dec(pb(.649, .60), pb(.60, .60)), 'Aporte normal');                    // 1 semana +4,9 pts
  assert.equal(dec(pb(.631, .60), pb(.631, .60)), 'Buena semana para adelantar');     // +3,1 y +3,1
  assert.equal(dec(pb(.631, .60), pb(.629, .60)), 'Aporte normal');                   // +3,1 y +2,9
  assert.equal(dec(pb(.549, .60), pb(.569, .60)), 'Semana débil: aporte mínimo');     // −5,1 y −3,1
  assert.equal(dec(pb(.549, .60), pb(.571, .60)), 'Aporte normal');                   // −5,1 y −2,9
});

test('regla semanal: riesgo alto manda sobre adelantar, solo si su precisión es positiva', () => {
  const w = { p: .70, base: .60, cal: { skill: .01 } }, m = { p: .70, base: .60, cal: { skill: .01 } };
  const rm = (skill) => ({ p: .301, base: .20, thr: -.05, calib: { skill } });
  assert.equal(MODEL.decision(w, m, false, rm(.01))[0], 'Riesgo alto: aporte mínimo');
  assert.equal(MODEL.decision(w, m, false, rm(-.01))[0], 'Buena semana para adelantar');
});

test('regla semanal: si nada supera al promedio, aporte normal y lo dice', () => {
  const w = { p: .70, base: .60, cal: { skill: -.01 } }, m = { p: .70, base: .60, cal: { skill: -.02 } };
  const d = MODEL.decision(w, m, false, { p: .5, base: .2, thr: -.05, calib: { skill: -.01 } });
  assert.equal(d[0], 'Aporte normal'); assert.equal(d[1], 't-na');
  assert.match(MODEL.decision(w, m, true, null)[2], /evento importante/);
});

test('calendario: lee una semana guardada de Forex Factory', async () => {
  const fs = await import('node:fs');
  const lista = MODEL.parseCalendar(JSON.parse(fs.readFileSync(new URL('./muestras/forex-factory.json', import.meta.url))));
  assert.deepStrictEqual(lista.map((e) => [e[0], e[1]]), [
    ['2026-12-09', 'Inflación IPC'], ['2026-12-10', 'Decisión de tasas de la Fed'], ['2026-12-10', 'Conferencia de prensa de la Fed'],
  ]);
  assert.equal(lista[0][3].length, 2);   // IPC general y subyacente quedan juntos
  assert.equal(MODEL.parseCalendar({ error: 'x' }), null);
});
