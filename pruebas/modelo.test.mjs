// Pruebas del modelo. Corren en GitHub antes de cada publicación (npm test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODEL } from '../supabase/functions/_shared/modelo.js';
import { MODEL as ORIGINAL } from './referencia/modelo-original.js';
import { historial, velas, recortar } from './datos-sinteticos.mjs';

const PESOS = { QQQ: 55, EEM: 25, SMH: 20 };

// Lo que NO cambió en la versión 2026-12-10 (indicadores, diagnóstico, corto y largo plazo).
const IGUALES = ['sym', 'd', 'c', 'm50', 'm200', 'last', 'prev', 'chg1', 'sigs', 'slow', 'fast', 'above50', 'above200', 'base'];
const elegir = (a) => (a ? Object.fromEntries(IGUALES.map((k) => [k, a[k]])) : a);
function sinCambios(M, S0) {
  const S = structuredClone(S0), F = M.features(S), out = { F };
  const A = {};
  for (const r of ['QQQ', 'EEM', 'SMH']) { A['a21' + r] = M.analyze(r, S, 21, F); out['a21' + r] = elegir(A['a21' + r]); out['a5' + r] = elegir(M.analyze(r, S, 5, F)); }
  S.PORT = M.portfolioSeries(S, PESOS); out.PORT = S.PORT;
  for (const hz of [5, 21, 63, 252]) out['p' + hz] = elegir(M.analyze('PORT', S, hz, F));
  out.diag = M.diagnose(['QQQ', 'EEM', 'SMH'].map((r) => ({ name: r, w: PESOS[r], r: A['a21' + r] })));
  out.st = M.shortTerm('PORT', S); out.tm = M.timing('PORT', S);
  out.lt = [5, 15, 20].map((y) => M.longTerm(S.PORT, y, .078));
  return out;
}

for (const semilla of [1, 2, 3]) {
  test(`indicadores, diagnóstico, corto y largo plazo: iguales al modelo original (datos de prueba ${semilla})`, () => {
    const S = historial(semilla);
    const a = sinCambios(MODEL, S), b = sinCambios(ORIGINAL, S);
    for (const k of Object.keys(b)) assert.deepStrictEqual(a[k], b[k], k);
  });
}

test('probabilidad de subida: muestra el promedio histórico salvo que la señal pase la compuerta', () => {
  for (const semilla of [1, 2, 3]) {
    const S = historial(semilla), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, PESOS);
    for (const hz of [5, 21]) {
      const a = MODEL.analyze('PORT', S, hz, F);
      assert.equal(a.usaSenal, a.calib.conf >= MODEL.CONF_MIN);
      assert.equal(a.p, a.usaSenal ? a.pEstado : a.base);
    }
  }
});

test('confianza: alta si el modelo supera al promedio en casi todo el período, baja si no', () => {
  // y alterna en bloques; "bueno" acierta con 0,7, "malo" se equivoca con 0,7; base 0,5.
  const y = Array.from({ length: 2000 }, (_, i) => (Math.floor(i / 7) % 2));
  const bueno = y.map((v, i) => [v ? .7 : .3, v, .5, i]), malo = y.map((v, i) => [v ? .3 : .7, v, .5, i]);
  assert.equal(MODEL.calibration([bueno]).conf, 1);
  assert.equal(MODEL.calibration([malo]).conf, 0);
  // Mitad bueno, mitad malo: la precisión total es casi cero y la confianza queda lejos de 90 %.
  const mezcla = bueno.slice(0, 1000).concat(malo.slice(1000));
  const c = MODEL.calibration([mezcla]).conf;
  assert.ok(c > .05 && c < .9, 'confianza ' + c);
  assert.equal(MODEL.confianza(bueno.slice(0, 100)), 0);   // muy pocos datos: no confía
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

test('probabilidad de subida: no usa datos del futuro', () => {
  const S = historial(6, 2600), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, PESOS);
  const a = MODEL.analyze('PORT', S, 21, F);
  for (const k of [0, 300, a.cal.length - 1]) {
    const [p, , , i] = a.cal[k], fecha = S.PORT.d[i];
    const T = recortar(S, fecha); delete T.PORT; const FT = MODEL.features(T); T.PORT = MODEL.portfolioSeries(T, PESOS);
    assert.equal(MODEL.analyze('PORT', T, 21, FT).pEstado, p, `fecha ${fecha}`);
  }
});

test('riesgo de caída: informa el nivel de volatilidad de hoy', () => {
  const S = historial(7, 2600), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, PESOS);
  const r = MODEL.riskAnalyze('PORT', S, 21, -.05, F);
  assert.ok(r.state.volPct >= 0 && r.state.volPct <= 1);
  assert.equal(r.state.vol, r.state.volPct >= 2 / 3 ? 2 : r.state.volPct < 1 / 3 ? 0 : 1);
  assert.ok(r.p > 0 && r.p < 1 && r.calib.conf >= 0 && r.calib.conf <= 1);
});

// Regla semanal en el límite. w y m: probabilidad (p) y lo normal (base) a 1 semana y 1 mes.
const pb = (p, base) => ({ p, base });
test('regla semanal: adelantar', () => {
  const conSenal = (x) => ({ ...x, usaSenal: true });
  const dec = (w, m, rm) => MODEL.decision(conSenal(w), conSenal(m), false, rm)[0];
  assert.equal(dec(pb(.651, .60), pb(.60, .60)), 'Buena semana para adelantar');      // 1 semana +5,1 pts
  assert.equal(dec(pb(.649, .60), pb(.60, .60)), 'Aporte normal');                    // 1 semana +4,9 pts
  assert.equal(dec(pb(.631, .60), pb(.631, .60)), 'Buena semana para adelantar');     // +3,1 y +3,1
  assert.equal(dec(pb(.631, .60), pb(.629, .60)), 'Aporte normal');                   // +3,1 y +2,9
  assert.equal(dec(pb(.549, .60), pb(.569, .60)), 'Semana débil: aporte mínimo');     // −5,1 y −3,1
  assert.equal(dec(pb(.549, .60), pb(.571, .60)), 'Aporte normal');                   // −5,1 y −2,9
});

test('regla semanal: riesgo alto pide mantener el aporte, solo si pasa la compuerta', () => {
  const w = { p: .70, base: .60, usaSenal: true }, m = { p: .70, base: .60, usaSenal: true };
  const rm = (conf) => ({ p: .301, base: .20, thr: -.05, calib: { skill: .02, conf } });
  const d = MODEL.decision(w, m, false, rm(.95));
  assert.equal(d[0], 'Riesgo alto: mantén tu aporte'); assert.equal(d[1], 't-warn');
  assert.match(d[2], /Haz tu aporte habitual/);
  assert.equal(MODEL.decision(w, m, false, rm(.85))[0], 'Buena semana para adelantar');
  // Riesgo apenas bajo el umbral de 10 puntos: no avisa.
  assert.equal(MODEL.decision(w, m, false, { p: .299, base: .20, thr: -.05, calib: { conf: .99 } })[0], 'Buena semana para adelantar');
});

test('regla semanal: si nada supera al promedio, aporte normal y lo dice', () => {
  const w = { p: .70, base: .60, usaSenal: false }, m = { p: .30, base: .60, usaSenal: false };
  const d = MODEL.decision(w, m, false, { p: .25, base: .2, thr: -.05, calib: { conf: .99 } });
  assert.equal(d[0], 'Aporte normal'); assert.equal(d[1], 't-na');
  assert.match(d[2], /Ninguna señal de dirección supera al promedio/);
  assert.match(MODEL.decision(w, m, true, null)[2], /no cambia tu aporte/);
  // El aviso de esperar al evento solo acompaña a "adelantar".
  const ad = MODEL.decision({ p: .70, base: .60, usaSenal: true }, { p: .70, base: .60, usaSenal: true }, true, null);
  assert.match(ad[2], /espera a que pase para el tramo extra/);
});

test('simulación: la regla solo cambia el aporte si la señal de dirección pasa la compuerta', () => {
  const S = historial(8, 2600), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, PESOS);
  const a5 = MODEL.analyze('PORT', S, 5, F), a21 = MODEL.analyze('PORT', S, 21, F), rk = MODEL.riskAnalyze('PORT', S, 21, -.05, F);
  const sin = MODEL.backtest(S.PORT, a5.cal, a21.cal, rk.cal, false).res;
  assert.equal(sin.regla.ad, 0); assert.equal(sin.regla.mi, 0);
  assert.equal(sin.regla.valor.toFixed(6), sin.dca.valor.toFixed(6));
  const con = MODEL.backtest(S.PORT, a5.cal, a21.cal, rk.cal, true).res;
  assert.ok(con.regla.ad + con.regla.mi > 0);
});

// Velas recortadas hasta la vela k (como se veían en ese momento)
function hastaVela(V, t) { const o = {}; for (const s of Object.keys(V)) { const n = V[s].t.filter((x) => x <= t).length; o[s] = { t: V[s].t.slice(0, n), c: V[s].c.slice(0, n) }; } return o; }

test('intradía: indicadores iguales al original; el estado cambia solo si dura 15 minutos', () => {
  const V = velas(4), w = { QQQM: 55, EEM: 25, SMH: 20 };
  const a = MODEL.intraday(V, w), b = ORIGINAL.intraday(V, w);
  for (const k of ['ind', 'dayChg', 'h1Chg', 'day', 'sinceOpen', 'toClose', 't', 'c', 'per']) assert.deepStrictEqual(a[k], b[k], k);
  assert.equal(a.ahora, b.st, '"ahora" es el estado de la última vela, como antes');

  // Recorre el último día vela por vela: cada cambio del estado mostrado tuvo 3 velas seguidas con ese estado.
  const T = V.QQQM.t.slice(-78), crudo = [], mostrado = [];
  for (const t of T) { const x = hastaVela(V, t); crudo.push(ORIGINAL.intraday(x, w).st); mostrado.push(MODEL.intraday(x, w).st); }
  let cambiosAntes = 0, cambiosAhora = 0;
  for (let k = 1; k < T.length; k++) {
    if (crudo[k] !== crudo[k - 1]) cambiosAntes++;
    if (mostrado[k] !== mostrado[k - 1]) {
      cambiosAhora++;
      assert.ok(k >= 2 && crudo[k] === mostrado[k] && crudo[k - 1] === mostrado[k] && crudo[k - 2] === mostrado[k], 'vela ' + T[k]);
    }
  }
  assert.ok(cambiosAntes > 6, 'los datos de prueba cambian seguido (' + cambiosAntes + ')');
  assert.ok(cambiosAhora < cambiosAntes / 2, cambiosAhora + ' cambios frente a ' + cambiosAntes);
  console.log(`  último día: ${cambiosAntes} cambios antes, ${cambiosAhora} ahora`);
});

test('riesgo alto con margen: entra a +10 pts, sale bajo +7 y avisa cuando está entre ambos', () => {
  for (const semilla of [6, 7, 8]) {
    const S = historial(semilla, 2600), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, PESOS);
    const r = MODEL.riskAnalyze('PORT', S, 21, -.05, F), dl = r.p - r.base;
    if (dl >= .10) assert.equal(r.alto, true);
    if (dl < .07) assert.equal(r.alto, false);
    assert.equal(r.margen, dl >= .07 && dl < .10);
    assert.ok(r.desde === null || r.desde <= S.PORT.d.at(-1));
  }
  const rm = (p, alto) => ({ p, base: .20, thr: -.05, alto, margen: p - .20 >= .07 && p - .20 < .10, calib: { conf: .95 } });
  const w = { p: .6, base: .6, usaSenal: false };
  // En el margen, manda el estado anterior.
  assert.equal(MODEL.decision(w, w, false, rm(.285, true))[0], 'Riesgo alto: mantén tu aporte');
  assert.match(MODEL.decision(w, w, false, rm(.285, true))[2], /En el margen: está 8,5 pts sobre lo normal; sigue como riesgo alto hasta que baje de 7 pts\./);
  assert.equal(MODEL.decision(w, w, false, rm(.285, false))[0], 'Aporte normal');
  assert.equal(MODEL.margenRiesgo(rm(.285, false)), 'En el margen: está 8,5 pts sobre lo normal; pasa a riesgo alto si llega a 10 pts.');
  assert.equal(MODEL.margenRiesgo(rm(.2999, false)), 'En el margen: está 9,9 pts sobre lo normal; pasa a riesgo alto si llega a 10 pts.');
  assert.equal(MODEL.margenRiesgo(rm(.32, true)), '', 'fuera del margen no dice nada');
  assert.equal(MODEL.margenRiesgo(rm(.25, false)), '');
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
