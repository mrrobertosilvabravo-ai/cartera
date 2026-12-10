// Base de datos en memoria con las mismas funciones que datos-supabase.js.
export function crearDatosMemoria(inicial = {}, ahora = () => new Date()) {
  const T = {
    estado: {}, ajustes: { id: 1, pesos: { QQQ: 55, EEM: 25, SMH: 20 }, retorno_esperado: '7.8', hora_decision: '07:00', hora_eventos: '07:00', caida_cartera: '-3', caida_smh: '-5', resumen_diario: true },
    historial: {}, vivo: {}, velas: {}, eventos: null, decisiones: {}, ...structuredClone(inicial),
  };
  const ahoraIso = () => ahora().toISOString();
  return {
    T,
    async leerEstado() { return Object.fromEntries(Object.entries(T.estado).map(([k, v]) => [k, structuredClone(v.valor)])); },
    async guardarEstado(c) { for (const [k, v] of Object.entries(c)) T.estado[k] = { valor: structuredClone(v), actualizado: ahoraIso() }; },
    async borrarEstadoViejo(prefijos, dias) {
      const lim = ahora().getTime() - dias * 864e5;
      for (const k of Object.keys(T.estado)) if (prefijos.some((p) => k.startsWith(p)) && Date.parse(T.estado[k].actualizado) < lim) delete T.estado[k];
    },
    async leerAjustes() { return structuredClone(T.ajustes); },
    async leerDiasHistorial() { return Object.fromEntries(Object.entries(T.historial).map(([k, v]) => [k, v.dia])); },
    async leerHistorial(s) { return Object.fromEntries(s.filter((k) => T.historial[k]).map((k) => [k, structuredClone(T.historial[k])])); },
    async guardarHistorial(s, h) { T.historial[s] = structuredClone(h); },
    async leerVivo() { return structuredClone(T.vivo); },
    async guardarVivo(filas) {
      for (const f of filas) T.vivo[f.simbolo] = { p: f.p, pc: f.pc ?? null, date: f.fecha, t: ahora().getTime(), cur: f.moneda ?? null, tt: f.hora_precio ?? null, fuente: f.fuente };
    },
    async leerVelas() { return structuredClone(T.velas); },
    async guardarVelas(s, v) { T.velas[s] = structuredClone(v); },
    async leerEventos() { return structuredClone(T.eventos); },
    async guardarEventos(dia, lista) { T.eventos = { dia, lista: structuredClone(lista) }; },
    async leerCapital() { const c = (T.capital || []).slice().sort((a, b) => (a.fecha < b.fecha ? 1 : -1))[0]; return c ? structuredClone(c) : null; },
    async registrarDecision(f) { if (!T.decisiones[f.semana]) T.decisiones[f.semana] = structuredClone(f); },
    async leerDecisiones() { return Object.values(T.decisiones).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)); },
  };
}
