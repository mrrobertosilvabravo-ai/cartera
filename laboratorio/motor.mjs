// Motores de predicción para el laboratorio. Todos son "prequenciales":
// en cada fecha i solo usan resultados ya conocidos (j + hz <= i).
// Devuelven cal: [[p, resultado, base, i], ...], igual que el modelo del panel.

export function sma(c, n) { const o = new Array(c.length).fill(null); let s = 0; for (let i = 0; i < c.length; i++) { s += c[i]; if (i >= n) s -= c[i - n]; if (i >= n - 1) o[i] = s / n; } return o; }
export function ema(c, n) { const o = new Array(c.length).fill(null), k = 2 / (n + 1); let e = c[0]; for (let i = 0; i < c.length; i++) { e = i ? c[i] * k + e * (1 - k) : c[i]; o[i] = e; } return o; }
export function rsi(c, n = 14) { const o = new Array(c.length).fill(null); let g = 0, l = 0; for (let i = 1; i < c.length; i++) { const d = c[i] - c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0); if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } } else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } } return o; }
export function vol20(c) { const o = new Array(c.length).fill(null); for (let i = 20; i < c.length; i++) { let s = 0, s2 = 0; for (let j = i - 19; j <= i; j++) { const r = Math.log(c[j] / c[j - 1]); s += r; s2 += r * r; } const m = s / 20; o[i] = Math.sqrt(Math.max(s2 / 20 - m * m, 0)) * Math.sqrt(252); } return o; }
// Mediana expansiva (solo pasado) y móvil de "n" días.
export function medianaExpansiva(v) { const o = new Array(v.length).fill(null), w = []; for (let i = 0; i < v.length; i++) { if (v[i] != null) { let lo = 0, hi = w.length; while (lo < hi) { const m = (lo + hi) >> 1; if (w[m] < v[i]) lo = m + 1; else hi = m; } w.splice(lo, 0, v[i]); } o[i] = w.length ? w[Math.floor(w.length / 2)] : null; } return o; }
export function medianaMovil(v, n) { const o = new Array(v.length).fill(null); for (let i = n - 1; i < v.length; i++) { const w = v.slice(i - n + 1, i + 1).filter((x) => x != null).sort((a, b) => a - b); if (w.length > n / 2) o[i] = w[Math.floor(w.length / 2)]; } return o; }
const logit = (p) => { p = Math.min(.999, Math.max(.001, p)); return Math.log(p / (1 - p)); }, sigm = (x) => 1 / (1 + Math.exp(-x));

// Resultado a predecir en cada fecha: sube en hz días (dir) o cae thr en algún momento (riesgo).
export function resultados(c, hz, tipo = 'sube', thr = -.05) {
  const N = c.length, o = new Array(N).fill(null);
  for (let j = 0; j + hz < N; j++) {
    if (tipo === 'sube') o[j] = c[j + hz] > c[j] ? 1 : 0;
    else { let mn = Infinity; for (let k = j + 1; k <= j + hz; k++) if (c[k] < mn) mn = c[k]; o[j] = mn / c[j] - 1 <= thr ? 1 : 0; }
  }
  return o;
}

// Motor de estados: frecuencias por estado con encogimiento hacia el promedio (como el panel),
// más "ajustes" opcionales en escala logit (como crédito, amplitud, mes).
// estados: {nombre: {clave(i)->string|null, K}} ; el primero es el principal.
export function motorEstados(o, hz, { principal, Kp = 50, ajustes = [], damp = .5, inicio = 200, minBase = 500, ini0 = .58, limites = [.05, .95] }) {
  const N = o.length, cal = [];
  const cp = {}, ca = ajustes.map(() => ({}));
  let bn = 0, bu = 0;
  const add = (j) => {
    if (o[j] == null) return; const up = o[j]; bn++; bu += up;
    const k = principal(j); if (k != null) { const t = cp[k] = cp[k] || [0, 0]; t[0]++; t[1] += up; }
    ajustes.forEach((a, q) => { const s = a.clave(j); if (s == null) return; const t = ca[q][s] = ca[q][s] || [0, 0]; t[0]++; t[1] += up; });
  };
  const predict = (i) => {
    const base = bn ? bu / bn : ini0, k = principal(i), t = (k != null && cp[k]) || [0, 0];
    let lo = logit((t[1] + Kp * base) / (t[0] + Kp));
    ajustes.forEach((a, q) => { const s = a.clave(i); if (s == null) return; const x = ca[q][s] || [0, 0]; lo += damp * (logit((x[1] + a.K * base) / (x[0] + a.K)) - logit(base)); });
    const p = ajustes.length ? sigm(lo) : (t[1] + Kp * base) / (t[0] + Kp);
    return { p: Math.min(limites[1], Math.max(limites[0], p)), base };
  };
  for (let i = inicio; i < N; i++) {
    const j = i - hz; if (j >= inicio) add(j);
    if (bn >= minBase && o[i] != null) { const r = predict(i); cal.push([r.p, o[i], r.base, i]); }
  }
  return cal;
}

// Motor logístico con penalización (ridge), reentrenado cada "cada" días con lo ya conocido.
export function motorLogistico(o, hz, X, { inicio = 200, minBase = 500, cada = 21, lambda = 10, ini0 = .58, limites = [.05, .95] } = {}) {
  const N = o.length, cal = [], d = X[0] ? null : null;
  let w = null, mu = null, sd = null, bn = 0, bu = 0, ult = -1e9;
  const filas = [];
  const ajustar = () => {
    const P = X[filas[0]].length; mu = new Array(P).fill(0); sd = new Array(P).fill(0);
    for (const j of filas) for (let q = 0; q < P; q++) mu[q] += X[j][q] / filas.length;
    for (const j of filas) for (let q = 0; q < P; q++) sd[q] += (X[j][q] - mu[q]) ** 2 / filas.length;
    sd = sd.map((s) => Math.sqrt(s) || 1);
    const Z = filas.map((j) => [1, ...X[j].map((x, q) => (x - mu[q]) / sd[q])]), y = filas.map((j) => o[j]);
    const D = P + 1; w = w && w.length === D ? w : new Array(D).fill(0);
    for (let it = 0; it < 8; it++) {
      const g = new Array(D).fill(0), H = Array.from({ length: D }, () => new Array(D).fill(0));
      for (let n = 0; n < Z.length; n++) {
        let e = 0; for (let q = 0; q < D; q++) e += w[q] * Z[n][q];
        const p = sigm(e), r = p * (1 - p);
        for (let a = 0; a < D; a++) { g[a] += (p - y[n]) * Z[n][a]; for (let b = a; b < D; b++) H[a][b] += r * Z[n][a] * Z[n][b]; }
      }
      for (let a = 1; a < D; a++) { g[a] += lambda * w[a]; H[a][a] += lambda; }
      for (let a = 0; a < D; a++) for (let b = 0; b < a; b++) H[a][b] = H[b][a];
      const paso = resolver(H, g); for (let q = 0; q < D; q++) w[q] -= paso[q];
    }
  };
  for (let i = inicio; i < N; i++) {
    const j = i - hz;
    if (j >= inicio && o[j] != null) { bn++; bu += o[j]; if (X[j]) filas.push(j); }
    if (bn >= minBase && o[i] != null && X[i]) {
      if (i - ult >= cada) { ajustar(); ult = i; }
      let e = w[0]; for (let q = 0; q < X[i].length; q++) e += w[q + 1] * (X[i][q] - mu[q]) / sd[q];
      cal.push([Math.min(limites[1], Math.max(limites[0], sigm(e))), o[i], bu / bn, i]);
    }
  }
  return cal;
}
function resolver(A, b) { const n = b.length, M = A.map((r, i) => [...r, b[i]]); for (let i = 0; i < n; i++) { let m = i; for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[m][i])) m = k; [M[i], M[m]] = [M[m], M[i]]; for (let k = i + 1; k < n; k++) { const f = M[k][i] / M[i][i]; for (let q = i; q <= n; q++) M[k][q] -= f * M[i][q]; } } const x = new Array(n).fill(0); for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let q = i + 1; q < n; q++) s -= M[i][q] * x[q]; x[i] = s / M[i][i]; } return x; }
