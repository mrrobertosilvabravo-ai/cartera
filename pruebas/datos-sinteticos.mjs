// Datos inventados para las pruebas: no hacen falta claves ni internet.
// Precios diarios con tendencia y volatilidad parecidas a las de cada ETF,
// y velas de 5 minutos para el intradía.

export function generador(semilla) {
  let s = semilla | 0;
  const rnd = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  return { rnd, gauss };
}

// Días hábiles (lunes a viernes) que terminan en "hasta" (AAAA-MM-DD).
export function diasHabiles(n, hasta = '2026-11-20') {
  const out = [], d0 = new Date(hasta + 'T12:00:00Z');
  for (let i = 0; out.length < n; i++) {
    const d = new Date(d0); d.setUTCDate(d0.getUTCDate() - i);
    if (d.getUTCDay() % 6 === 0) continue;
    out.unshift(d.toISOString().slice(0, 10));
  }
  return out;
}

const PARAM = {
  QQQ: [.0005, .013], EEM: [.0002, .011], SMH: [.0007, .02], HYG: [.0001, .004], IEF: [0, .004],
  RSP: [.0003, .011], SPY: [.0003, .011], UUP: [0, .004], BNO: [.0001, .02], EWY: [.0002, .015],
};

// Historial diario {SIM: {d:[fechas], c:[cierres]}} con períodos de calma y de turbulencia.
export function historial(semilla = 1, n = 5000, hasta) {
  const { gauss } = generador(semilla), d = diasHabiles(n, hasta), S = {};
  const regimen = d.map((_, i) => 1 + .8 * Math.max(0, Math.sin(i / 230)) ** 3);
  for (const [sim, [mu, vol]] of Object.entries(PARAM)) {
    let p = 100; const c = [];
    for (let i = 0; i < n; i++) { p *= Math.exp(mu + Math.sin(i / 180) * .0006 + vol * regimen[i] * gauss()); c.push(+p.toFixed(2)); }
    S[sim] = { d: d.slice(), c };
  }
  return S;
}

// Velas de 5 minutos (hora de Nueva York) de los últimos "dias" días hábiles.
// "inicio": precio de partida de cada símbolo (por defecto 200).
export function velas(semilla = 1, dias = 10, hasta = '2026-11-20', simbolos = ['QQQM', 'EEM', 'SMH'], inicio = {}) {
  const { gauss } = generador(semilla), fechas = diasHabiles(dias, hasta), out = {};
  for (const sim of simbolos) {
    let p = inicio[sim] || 200; const t = [], c = [];
    for (const f of fechas) for (let m = 570; m < 960; m += 5) {
      p *= Math.exp(.00002 + .0015 * gauss());
      t.push(`${f} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`); c.push(+p.toFixed(2));
    }
    out[sim] = { t, c };
  }
  return out;
}

// Copia de S recortada hasta el índice i (incluido) en todas las series.
export function recortar(S, fecha) {
  const out = {};
  for (const [k, s] of Object.entries(S)) {
    const n = s.d.findLastIndex((x) => x <= fecha) + 1;
    out[k] = { d: s.d.slice(0, n), c: s.c.slice(0, n) };
  }
  return out;
}
