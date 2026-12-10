// Tu capital en XTB. XTB no tiene API (la cerró en marzo de 2025), así que los
// montos se copian de su app ("Inversión" → "Vista general"). Entre una copia y
// otra, cada fondo se estima con el cambio de su precio y del dólar desde ese
// momento (los tres fondos cotizan en dólares; XTB los muestra en pesos). Lo
// usan el panel y las alertas.

export const FONDOS = ['QQQ', 'EEM', 'SMH'];

// Lee un monto escrito como lo muestra XTB ("127 065.26", "-785.09") o con el
// formato chileno ("127.065,26"). Devuelve NaN si no es un número.
export function leerMonto(t) {
  if (typeof t === 'number') return t;
  let s = String(t == null ? '' : t).replace(/[\s  $]|CLP/gi, '');
  if (!s) return NaN;
  const coma = s.lastIndexOf(','), punto = s.lastIndexOf('.');
  if (coma >= 0 && punto >= 0) s = coma > punto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (coma >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1 || /^-?\d{1,3}\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN;
}

// Revisa lo ingresado: { total, posiciones: { QQQ: { valor, ganancia }, ... } }.
export function validarCapital(c) {
  const e = [];
  if (!c || !(c.total > 0) || !isFinite(c.total)) e.push('El total debe ser un monto mayor que cero.');
  const p = (c && c.posiciones) || {};
  let suma = 0;
  for (const k of FONDOS) {
    const x = p[k];
    if (!x || !isFinite(x.valor) || x.valor < 0) { e.push('Falta el valor de ' + k + '.'); continue; }
    if (!isFinite(x.ganancia)) { e.push('Falta el beneficio de ' + k + '.'); continue; }
    if (x.ganancia > x.valor) e.push('El beneficio de ' + k + ' no puede ser mayor que su valor.');
    suma += x.valor;
  }
  if (c && c.total > 0 && suma > c.total + 1) e.push('Los fondos suman más que el total.');
  return e;
}

// Capital de hoy. precios: { QQQ: { p, ref }, ..., USD: { p } } con p = precio del
// ETF en XTB (QQQM, EIMI, SMH), ref = su referencia de EE.UU. (QQQ, EEM, SMH) y
// USD = dólar en pesos, como se guardan en c.precios al copiar. Sin el dólar de
// la copia o el de ahora, queda como estaba ese día. Los porcentajes siguen el
// criterio de XTB: pesos sobre el total (con efectivo) y beneficio sobre lo depositado.
export function capitalHoy(c, precios) {
  if (!c || !c.posiciones) return null;
  const d0 = c.precios && c.precios.USD && c.precios.USD.p, d1 = precios && precios.USD && precios.USD.p;
  const dolar = d0 > 0 && d1 > 0 ? { antes: d0, ahora: d1 } : null, fx = dolar ? d1 / d0 : 1;
  const fondos = {};
  let invertido = 0, ganancia = 0, base = 0;
  for (const k of FONDOS) {
    const x = c.posiciones[k] || { valor: 0, ganancia: 0 }, a = c.precios && c.precios[k], b = precios && precios[k];
    let r = 1, estimado = false;
    if (a && b && a.p > 0 && b.p > 0) { r = b.p / a.p; estimado = true; }
    else if (a && b && a.ref > 0 && b.ref > 0) { r = b.ref / a.ref; estimado = true; }
    const valor = x.valor * r * fx, g = x.ganancia + (valor - x.valor), costo = x.valor - x.ganancia;
    fondos[k] = { valor, ganancia: g, costo, gananciaPct: costo > 0 ? g / costo * 100 : 0, cambio: (r * fx - 1) * 100, estimado };
    invertido += valor; ganancia += g; base += x.valor;
  }
  const efectivo = Math.max(0, c.total - base), total = invertido + efectivo;
  for (const k of FONDOS) fondos[k].peso = total > 0 ? fondos[k].valor / total * 100 : 0;
  return {
    fecha: c.fecha, totalCopiado: c.total, total, efectivo, invertido, ganancia, dolar,
    gananciaPct: total - ganancia > 0 ? ganancia / (total - ganancia) * 100 : 0,
    cambio: c.total > 0 ? (total / c.total - 1) * 100 : 0, fondos,
  };
}

// Cómo repartir un aporte para acercarte a tus pesos sin vender: cada fondo
// recibe en proporción a lo que le falta para su peso objetivo (el que está
// sobre su objetivo no recibe). pesos: { QQQ: 55, EEM: 25, SMH: 20 }.
export function repartirAporte(valores, pesos, monto) {
  const out = {};
  if (!(monto > 0)) { for (const k of FONDOS) out[k] = 0; return out; }
  const W = FONDOS.reduce((s, k) => s + (+pesos[k] || 0), 0) || 1;
  const total = FONDOS.reduce((s, k) => s + (valores[k] || 0), 0) + monto;
  const falta = {}; let sf = 0;
  for (const k of FONDOS) { falta[k] = Math.max(0, total * (+pesos[k] || 0) / W - (valores[k] || 0)); sf += falta[k]; }
  for (const k of FONDOS) out[k] = sf > 0 ? falta[k] * monto / sf : monto * (+pesos[k] || 0) / W;
  return out;
}

// Diferencia de cada fondo con su peso objetivo, en puntos (negativo: le falta).
export function desvios(cap, pesos) {
  const W = FONDOS.reduce((s, k) => s + (+pesos[k] || 0), 0) || 1, o = {};
  for (const k of FONDOS) o[k] = cap.fondos[k].peso - (+pesos[k] || 0) * 100 / W;
  return o;
}
