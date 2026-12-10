// Copia al panel los archivos que comparte con las funciones de Supabase
// (modelo, series, ajustes y capital). Lo usan GitHub Actions al publicar y
// "npm run panel" para verlo en el computador. web/compartido no se sube a git.
import fs from 'node:fs';
const origen = new URL('../supabase/functions/_shared/', import.meta.url);
const destino = new URL('../web/compartido/', import.meta.url);
fs.mkdirSync(destino, { recursive: true });
for (const f of ['modelo.js', 'series.js', 'ajustes.js', 'capital.js']) fs.copyFileSync(new URL(f, origen), new URL(f, destino));
console.log('Panel listo en web/ (con compartido/modelo.js, series.js, ajustes.js y capital.js).');
