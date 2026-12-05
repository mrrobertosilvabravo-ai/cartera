// Cómo se combinan el historial diario y el último precio. Lo usan el panel y
// las alertas, para que ambos calculen exactamente con la misma serie.

// Historial + último precio: si el precio es de un día nuevo se agrega; si es
// del mismo día que el último cierre, lo reemplaza.
export function seriesConVivo(hist, vivo, simbolos) {
  const S = {};
  for (const s of simbolos) {
    const h = hist[s];
    if (!h || !h.d || !h.d.length) continue;
    const d = h.d.slice(), c = h.c.slice(), L = vivo && vivo[s];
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
