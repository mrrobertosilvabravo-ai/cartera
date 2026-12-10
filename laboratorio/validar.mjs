// Comprueba que el motor de estados reproduce exactamente el modelo del panel.
import { MODEL } from '../pruebas/referencia/modelo-original.js';   // modelo anterior (2026-10-30f): punto de comparación
import { cargar } from './cargar.mjs';
import { senales } from './senales.mjs';
import { motorEstados, resultados } from './motor.mjs';
const S = cargar(), F = MODEL.features(S); S.PORT = MODEL.portfolioSeries(S, { QQQ: 55, EEM: 25, SMH: 20 });
for (const sym of ['PORT', 'QQQ']) for (const hz of [5, 21]) {
  const g = senales(S, sym, F), o = resultados(g.c, hz);
  const cal = motorEstados(o, hz, { principal: g.core(() => g.vTotal), Kp: 50, ajustes: [{ clave: g.feat('credito'), K: 150 }, { clave: g.feat('amplitud'), K: 150 }, { clave: g.feat('chips'), K: 150 }, { clave: g.mes, K: 600 }] });
  const ref = MODEL.analyze(sym, S, hz, F).cal;
  const igual = cal.length === ref.length && cal.every((x, k) => Math.abs(x[0] - ref[k][0]) < 1e-12 && x[1] === ref[k][1] && x[3] === ref[k][3]);
  console.log(sym, hz, 'igual al modelo del panel:', igual, cal.length, ref.length);
}
