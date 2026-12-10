// Señales por fecha para una serie, calculadas solo con el pasado.
import { MODEL } from '../pruebas/referencia/modelo-original.js';   // modelo anterior (2026-10-30f): punto de comparación
import { sma, ema, rsi, vol20, medianaExpansiva, medianaMovil } from './motor.mjs';
export function senales(S, sym, F) {
  const s = S[sym], c = s.c, d = s.d, N = c.length;
  const m50 = sma(c, 50), m200 = sma(c, 200), r = rsi(c), v = vol20(c);
  const vTotal = (() => { const b = v.filter((x) => x != null).sort((a, b) => a - b); return b[Math.floor(b.length / 2)]; })();
  const vExp = medianaExpansiva(v), v252 = medianaMovil(v, 252);
  const mapa = (a, b) => { if (!S[a] || !S[b]) return null; const mb = new Map(S[b].d.map((x, i) => [x, S[b].c[i]])), out = new Map(); S[a].d.forEach((x, i) => { const y = mb.get(x); if (y) out.set(x, S[a].c[i] / y); }); return out; };
  const cred = mapa('HYG', 'IEF'), ampl = mapa('RSP', 'SPY');
  const cambio63 = (m) => { if (!m) return () => null; const fechas = [...m.keys()], idx = new Map(fechas.map((x, i) => [x, i])); return (fecha) => { const k = idx.get(fecha); if (k == null || k < 63) return null; return m.get(fechas[k]) / m.get(fechas[k - 63]) - 1; }; };
  const cred63 = cambio63(cred), ampl63 = cambio63(ampl);
  const maxPrev = new Array(N).fill(null); for (let i = 251; i < N; i++) { let mx = -Infinity; for (let k = i - 251; k <= i; k++) if (c[k] > mx) mx = c[k]; maxPrev[i] = mx; }
  return {
    c, d, N, m50, m200, r, v, vTotal, vExp, v252,
    core: (vm) => (i) => (c[i] > m50[i] ? 1 : 0) + '' + (c[i] > m200[i] ? 1 : 0) + (r[i] < 35 ? 0 : r[i] > 65 ? 2 : 1) + (v[i] > vm(i) ? 1 : 0),
    feat: (f) => (i) => { const x = F[f]; if (!x) return null; const st = x.map[d[i]]; return st == null ? null : String(st); },
    mes: (i) => d[i].slice(5, 7),
    mom121: (i) => (i >= 252 ? c[i - 21] / c[i - 252] - 1 : null),
    mom3: (i) => (i >= 63 ? c[i] / c[i - 63] - 1 : null),
    dist200: (i) => (m200[i] && v[i] ? (c[i] / m200[i] - 1) / v[i] : null),
    volRel: (i) => (v252[i] ? v[i] / v252[i] : null),
    caida52: (i) => (maxPrev[i] ? c[i] / maxPrev[i] - 1 : null),
    cred63: (i) => cred63(d[i]), ampl63: (i) => ampl63(d[i]),
    // estado del riesgo actual (igual que riskAnalyze)
    riesgoEstado: (() => { const vs = new Array(N).fill(null); for (let i = 272; i < N; i++) { const w = v.slice(i - 251, i + 1).filter((x) => x != null).sort((a, b) => a - b), med = w[Math.floor(w.length / 2)]; vs[i] = v[i] > med * 1.25 ? 2 : v[i] < med * .85 ? 0 : 1; } return vs; })(),
  };
}
