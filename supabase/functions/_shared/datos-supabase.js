// Lectura y escritura en la base de datos de Supabase (con la clave secreta,
// que solo existe dentro de las funciones). Las pruebas usan una versión en
// memoria con las mismas funciones (pruebas/datos-memoria.mjs).

function revisar({ data, error }) {
  if (error) throw new Error('Base de datos: ' + error.message);
  return data;
}

export function crearDatos(sb) {
  return {
    async leerEstado() {
      const filas = revisar(await sb.from('estado').select('clave, valor'));
      return Object.fromEntries(filas.map((f) => [f.clave, f.valor]));
    },
    async guardarEstado(cambios) {
      const filas = Object.entries(cambios).map(([clave, valor]) => ({ clave, valor, actualizado: new Date().toISOString() }));
      if (filas.length) revisar(await sb.from('estado').upsert(filas));
    },
    async borrarEstadoViejo(prefijos, dias) {
      const limite = new Date(Date.now() - dias * 864e5).toISOString();
      for (const p of prefijos) revisar(await sb.from('estado').delete().like('clave', p + '%').lt('actualizado', limite));
    },
    async leerAjustes() {
      return revisar(await sb.from('ajustes').select('*').eq('id', 1).maybeSingle()) || {};
    },
    async leerDiasHistorial() {
      const filas = revisar(await sb.from('historial').select('simbolo, dia'));
      return Object.fromEntries(filas.map((f) => [f.simbolo, f.dia]));
    },
    async leerHistorial(simbolos) {
      const filas = revisar(await sb.from('historial').select('simbolo, dia, d, c').in('simbolo', simbolos));
      return Object.fromEntries(filas.map((f) => [f.simbolo, { dia: f.dia, d: f.d, c: f.c }]));
    },
    async guardarHistorial(simbolo, h) {
      revisar(await sb.from('historial').upsert({ simbolo, dia: h.dia, d: h.d, c: h.c, actualizado: new Date().toISOString() }));
    },
    async leerVivo() {
      const filas = revisar(await sb.from('vivo').select('*'));
      return Object.fromEntries(filas.map((f) => [f.simbolo, { p: f.p, pc: f.pc, date: f.fecha, t: Date.parse(f.t), cur: f.moneda, tt: f.hora_precio, fuente: f.fuente }]));
    },
    async guardarVivo(filas) {
      const t = new Date().toISOString();
      revisar(await sb.from('vivo').upsert(filas.map((f) => ({ hora_precio: null, moneda: null, ...f, t }))));
    },
    async leerVelas() {
      const filas = revisar(await sb.from('velas').select('simbolo, t, c'));
      return Object.fromEntries(filas.map((f) => [f.simbolo, { t: f.t, c: f.c }]));
    },
    async guardarVelas(simbolo, v) {
      revisar(await sb.from('velas').upsert({ simbolo, t: v.t, c: v.c, actualizado: new Date().toISOString() }));
    },
    async leerEventos() {
      return revisar(await sb.from('eventos').select('dia, lista').eq('id', 1).maybeSingle());
    },
    async guardarEventos(dia, lista) {
      revisar(await sb.from('eventos').upsert({ id: 1, dia, lista, actualizado: new Date().toISOString() }));
    },
    // Última copia de tu capital en XTB (script 3). Sin la tabla o sin filas: null.
    async leerCapital() {
      const { data, error } = await sb.from('capital').select('fecha, total, posiciones, precios').order('fecha', { ascending: false }).limit(1);
      if (error || !data || !data.length) return null;
      const f = data[0];
      return { fecha: f.fecha, total: +f.total, posiciones: f.posiciones, precios: f.precios };
    },
    async registrarDecision(fila) {
      revisar(await sb.from('decisiones').upsert(fila, { onConflict: 'semana', ignoreDuplicates: true }));
    },
    async leerDecisiones() {
      return revisar(await sb.from('decisiones').select('*').order('fecha', { ascending: true }));
    },
  };
}
