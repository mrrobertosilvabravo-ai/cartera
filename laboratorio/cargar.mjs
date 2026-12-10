// Carga el historial exportado de Supabase y quita los días repetidos (EEM).
import fs from 'node:fs';
export function cargar(archivo = new URL('./datos.csv', import.meta.url)) {
  const lineas = fs.readFileSync(archivo, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).slice(1);
  const S = {};
  for (const l of lineas) {
    const [sim, f, c] = l.split(',').map((x) => x.replace(/^"|"$/g, ''));
    const d = f.split(' '), cc = c.split(' ').map(Number), D = [], C = [];
    for (let i = 0; i < d.length; i++) { if (D.length && D[D.length - 1] === d[i]) { C[C.length - 1] = cc[i]; continue; } D.push(d[i]); C.push(cc[i]); }
    S[sim] = { d: D, c: C };
  }
  return S;
}
