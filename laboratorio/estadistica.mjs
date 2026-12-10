// Precisión fuera de muestra (Brier skill score) con intervalo por bootstrap de bloques.
// cal: [[p, resultado(0/1), base, i], ...] en orden de fecha.
export function skill(cal) {
  let B = 0, B0 = 0;
  for (const [p, o, b] of cal) { B += (p - o) ** 2; B0 += (b - o) ** 2; }
  return 1 - B / B0;
}
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// Bootstrap circular por bloques (los días seguidos comparten futuro, así que se remuestrean en bloques).
export function intervalo(cal, bloque = 63, n = 2000, seed = 7) {
  const N = cal.length, e = cal.map(([p, o, b]) => [(p - o) ** 2, (b - o) ** 2]), r = rng(seed), out = [];
  const nb = Math.ceil(N / bloque);
  for (let k = 0; k < n; k++) {
    let B = 0, B0 = 0;
    for (let j = 0; j < nb; j++) { const s = Math.floor(r() * N); for (let t = 0; t < bloque; t++) { const x = e[(s + t) % N]; B += x[0]; B0 += x[1]; } }
    out.push(1 - B / B0);
  }
  out.sort((a, b) => a - b);
  return { p05: out[Math.floor(.05 * n)], p95: out[Math.floor(.95 * n)], pPos: out.filter((x) => x > 0).length / n };
}
// Diferencia de precisión entre dos variantes sobre las mismas fechas (pareado).
export function diferencia(calA, calB, bloque = 63, n = 2000, seed = 11) {
  const mB = new Map(calB.map((x) => [x[3], x])), par = calA.filter((x) => mB.has(x[3])).map((x) => [x, mB.get(x[3])]);
  const N = par.length, r = rng(seed), out = [];
  const tot = (idx) => { let a = 0, b = 0, z = 0; for (const k of idx) { const [x, y] = par[k]; a += (x[0] - x[1]) ** 2; b += (y[0] - y[1]) ** 2; z += (x[2] - x[1]) ** 2; } return (a - b) / z; };   // positivo = la variante acierta mejor que la actual
  const todo = tot(par.map((_, k) => k)), nb = Math.ceil(N / bloque);
  for (let k = 0; k < n; k++) { const idx = []; for (let j = 0; j < nb; j++) { const s = Math.floor(r() * N); for (let t = 0; t < bloque; t++) idx.push((s + t) % N); } out.push(tot(idx)); }
  out.sort((a, b) => a - b);
  return { dif: todo, p05: out[Math.floor(.05 * n)], p95: out[Math.floor(.95 * n)], pMejor: out.filter((x) => x > 0).length / n, n: N };
}
export const pct = (x) => (x * 100).toFixed(1).padStart(5);
