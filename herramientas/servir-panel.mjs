// Muestra el panel en http://localhost:8080 para probarlo en el computador.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const raiz = path.resolve(new URL('../web', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };
const puerto = +(process.env.PUERTO || 8080);
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(raiz, p);
  if (!f.startsWith(raiz) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('No existe'); return; }
  res.writeHead(200, { 'Content-Type': tipos[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
}).listen(puerto, () => console.log(`Panel en http://localhost:${puerto} (Ctrl+C para detener)`));
