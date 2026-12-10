// Cómo se combinan el historial diario y el último precio. Lo usan el panel y
// las alertas, para que ambos calculen exactamente con la misma serie.

// Historial + último precio: si el precio es de un día nuevo se agrega; si es
// del mismo día que el último cierre, lo reemplaza. Un día repetido en el
// historial (Twelve Data los entregó para EEM) cuenta una sola vez.
export function seriesConVivo(hist, vivo, simbolos) {
  const S = {};
  for (const s of simbolos) {
    const h = hist[s];
    if (!h || !h.d || !h.d.length) continue;
    const d = [], c = [], L = vivo && vivo[s];
    for (let i = 0; i < h.d.length; i++) {
      const n = d.length;
      if (n && h.d[i] <= d[n - 1]) { if (h.d[i] === d[n - 1]) c[n - 1] = h.c[i]; continue; }
      d.push(h.d[i]); c.push(h.c[i]);
    }
    if (L && L.p != null && isFinite(L.p) && L.date) {
      if (L.date > d[d.length - 1]) { d.push(L.date); c.push(L.p); }
      else if (L.date === d[d.length - 1]) c[c.length - 1] = L.p;
    }
    S[s] = { d, c };
  }
  return S;
}

// Último precio a partir de las velas de 5 minutos: cierre de la última vela y
// cambio contra el último cierre del día anterior.
export function vivoDesdeVelas(v) {
  const t = v.t, c = v.c, n = t.length;
  if (!n) return null;
  let prev = null;
  for (let k = n - 1; k >= 0; k--) if (t[k].slice(0, 10) < t[n - 1].slice(0, 10)) { prev = c[k]; break; }
  return { p: c[n - 1], pc: prev ? (c[n - 1] / prev - 1) * 100 : null, date: t[n - 1].slice(0, 10) };
}

// Precios para la recomendación: solo cierres. Un precio en vivo de hoy cuenta
// recién a las 16:15 de Nueva York (cerró a las 16:00 y a las 16:05 se bajó la
// última vela); antes se usa el cierre anterior. Así la recomendación cambia a
// lo más una vez al día y no con cada vela.
export const CIERRE_NY = 16 * 60 + 15;
export function vivoAlCierre(vivo, hoyNY, minutoNY) {
  const o = {};
  for (const s of Object.keys(vivo || {})) { const x = vivo[s]; if (x && (x.date !== hoyNY || minutoNY >= CIERRE_NY)) o[s] = x; }
  return o;
}
