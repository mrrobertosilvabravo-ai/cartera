// Ajustes que cambias desde el panel (tabla "ajustes"). La validación es la
// misma que aplica la base de datos (script 1); la usan el panel y las alertas.
export const AJUSTES_POR_DEFECTO = {
  pesos: { QQQ: 55, EEM: 25, SMH: 20 }, retorno_esperado: 7.8,
  hora_decision: '07:00', hora_eventos: '07:00', caida_cartera: -3, caida_smh: -5, resumen_diario: true,
};

// Mismas reglas que la base de datos (script 1). Devuelve la lista de problemas.
export function validarAjustes(a) {
  const e = [];
  const p = a && a.pesos, claves = p && typeof p === 'object' ? Object.keys(p).sort() : [];
  if (claves.join() !== 'EEM,QQQ,SMH') e.push('Los pesos deben ser de QQQM, EIMI y SMH.');
  else {
    if (claves.some((k) => typeof p[k] !== 'number' || !isFinite(p[k]) || p[k] < 0 || p[k] > 100)) e.push('Cada peso debe estar entre 0 y 100.');
    else if (Math.abs(p.QQQ + p.EEM + p.SMH - 100) > 1e-9) e.push(`Los pesos suman ${+(p.QQQ + p.EEM + p.SMH).toFixed(2)}; deben sumar 100.`);
  }
  const hora = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
  if (!hora.test(a.hora_decision)) e.push('La hora del aviso semanal debe ser HH:MM (por ejemplo 07:00).');
  if (!hora.test(a.hora_eventos)) e.push('La hora del recordatorio de eventos debe ser HH:MM (por ejemplo 07:00).');
  if (!(a.caida_cartera >= -20 && a.caida_cartera <= -0.5)) e.push('La caída de la cartera que avisa debe estar entre −20% y −0,5%.');
  if (!(a.caida_smh >= -30 && a.caida_smh <= -0.5)) e.push('La caída de semiconductores que avisa debe estar entre −30% y −0,5%.');
  if (!(a.retorno_esperado >= 0 && a.retorno_esperado <= 20)) e.push('El retorno esperado debe estar entre 0% y 20%.');
  return e;
}
