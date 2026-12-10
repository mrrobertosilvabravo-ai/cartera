// Tu capital en XTB: lectura de montos, estimación con precios y reparto del aporte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerMonto, validarCapital, capitalHoy, repartirAporte, desvios } from '../supabase/functions/_shared/capital.js';

// Lo que mostraba XTB el 10/12/2026 a las 17:14.
const XTB = {
  fecha: '2026-12-10T20:14:00Z', total: 127065.26,
  posiciones: { QQQ: { valor: 69776.56, ganancia: -2935.12 }, EEM: { valor: 32696.52, ganancia: -785.09 }, SMH: { valor: 22806.85, ganancia: -3614.80 } },
  precios: { QQQ: { p: 261.47, ref: 600 }, EEM: { p: 47.41, ref: 50 }, SMH: { p: 417.71, ref: 417.71 } },
};
const PESOS = { QQQ: 55, EEM: 25, SMH: 20 };
const r2 = (x) => Math.round(x * 100) / 100;

test('montos: como los muestra XTB y con formato chileno', () => {
  const casos = [['127 065.26', 127065.26], ['-7 335.01', -7335.01], ['127.065,26', 127065.26], ['127,065.26', 127065.26],
    ['127065,26', 127065.26], ['32.696', 32696], ['1.785,33', 1785.33], ['1785.33', 1785.33], ['1.234.567', 1234567],
    [' 69 776.56 ', 69776.56], ['-785.09', -785.09], ['12,5', 12.5], ['127 065.26 CLP', 127065.26], ['$ 1.000', 1000]];
  for (const [t, v] of casos) assert.equal(leerMonto(t), v, t);
  for (const t of ['', 'abc', '1,2,3', '--5']) assert.ok(Number.isNaN(leerMonto(t)), t);
});

test('capital: con los precios del momento de la copia da lo mismo que XTB', () => {
  assert.deepEqual(validarCapital(XTB), []);
  const c = capitalHoy(XTB, XTB.precios);
  assert.equal(r2(c.total), 127065.26);
  assert.equal(r2(c.efectivo), 1785.33);
  assert.equal(r2(c.ganancia), -7335.01);
  assert.equal(c.gananciaPct.toFixed(2), '-5.46');                     // XTB: −5,46 %
  assert.equal(c.fondos.QQQ.gananciaPct.toFixed(2), '-4.04');
  assert.equal(c.fondos.EEM.gananciaPct.toFixed(2), '-2.34');
  assert.equal(c.fondos.SMH.gananciaPct.toFixed(2), '-13.68');
  assert.equal(c.fondos.QQQ.peso.toFixed(1), '54.9');
  assert.equal(c.fondos.EEM.peso.toFixed(1), '25.7');
});

test('capital: cada fondo cambia con su precio; el efectivo no', () => {
  const c = capitalHoy(XTB, { QQQ: { p: 261.47 * 1.02 }, EEM: { p: 47.41 }, SMH: { p: 417.71 * .95 } });
  assert.equal(r2(c.fondos.QQQ.valor), r2(69776.56 * 1.02));
  assert.equal(r2(c.fondos.SMH.ganancia), r2(-3614.80 + 22806.85 * -.05));
  assert.equal(r2(c.efectivo), 1785.33);
  assert.equal(r2(c.total), r2(69776.56 * 1.02 + 32696.52 + 22806.85 * .95 + 1785.33));
  // Sin precio del ETF de XTB, usa su referencia de EE.UU.; sin ninguno, lo deja como estaba.
  const d = capitalHoy(XTB, { QQQ: { ref: 606 }, EEM: {}, SMH: null });
  assert.equal(r2(d.fondos.QQQ.valor), r2(69776.56 * 1.01));
  assert.equal(d.fondos.EEM.valor, 32696.52);
  assert.equal(d.fondos.SMH.estimado, false);
});

test('capital: con el dólar de la copia y el de ahora, los fondos lo siguen; el efectivo no', () => {
  const c = capitalHoy({ ...XTB, precios: { ...XTB.precios, USD: { p: 1000 } } }, { ...XTB.precios, USD: { p: 1020 } });
  assert.deepEqual(c.dolar, { antes: 1000, ahora: 1020 });
  assert.equal(r2(c.fondos.QQQ.valor), r2(69776.56 * 1.02));
  assert.equal(r2(c.total), r2((69776.56 + 32696.52 + 22806.85) * 1.02 + 1785.33));
  // Sin el dólar de la copia (o el de ahora), queda como ese día.
  assert.equal(capitalHoy(XTB, { ...XTB.precios, USD: { p: 1020 } }).dolar, null);
  assert.equal(r2(capitalHoy(XTB, { ...XTB.precios, USD: { p: 1020 } }).total), 127065.26);
});

test('próximo aporte: va a lo que está bajo su objetivo, sin vender', () => {
  const v = { QQQ: 69776.56, EEM: 32696.52, SMH: 22806.85 };
  const a = repartirAporte(v, PESOS, 1785.33);                         // tu efectivo
  assert.equal(Math.round(a.SMH), 1713); assert.equal(Math.round(a.QQQ), 72); assert.equal(a.EEM, 0);
  const b = repartirAporte(v, PESOS, 20000);
  assert.equal(r2(b.QQQ + b.EEM + b.SMH), 20000);
  assert.ok(b.SMH > b.EEM);
  // Con un aporte grande, todos quedan casi en su peso.
  const c = repartirAporte(v, PESOS, 1e7), t = 69776.56 + 32696.52 + 22806.85 + 1e7;
  for (const k of ['QQQ', 'EEM', 'SMH']) assert.ok(Math.abs((v[k] + c[k]) / t * 100 - PESOS[k]) < .1, k);
  assert.deepEqual(repartirAporte(v, PESOS, 0), { QQQ: 0, EEM: 0, SMH: 0 });
  const dv = desvios(capitalHoy(XTB, XTB.precios), PESOS);
  assert.equal(dv.SMH.toFixed(1), '-2.1');
});

test('capital: revisa lo ingresado', () => {
  const malo = (cambio) => validarCapital({ ...XTB, ...cambio });
  assert.match(malo({ total: 0 }).join(), /total/);
  assert.match(malo({ total: 100000 }).join(), /suman más que el total/);
  assert.match(malo({ posiciones: { ...XTB.posiciones, SMH: { valor: 10, ganancia: 20 } } }).join(), /beneficio de SMH/);
  assert.match(malo({ posiciones: { QQQ: XTB.posiciones.QQQ, EEM: XTB.posiciones.EEM } }).join(), /valor de SMH/);
  assert.match(malo({ posiciones: { ...XTB.posiciones, EEM: { valor: 1, ganancia: NaN } } }).join(), /beneficio de EEM/);
});
