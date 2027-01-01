// Dev helper: `node serve.ts` puts game/ on http://localhost:8080, and `--port 9000` moves it
// to http://localhost:9000, so Aurora Bonspiel can be played in desktop Chrome without any build
// step. Node 22 standard library only. It is only for playing locally; the shipped game is the
// static folder itself and runs from any static host (ES modules need http, not file://).
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('./game/', import.meta.url)));
const argv = process.argv.slice(2);
const portArg = argv.includes('--port') ? Number(argv[argv.indexOf('--port') + 1]) : 8080;
const port = Number.isInteger(portArg) && portArg > 0 && portArg < 65536 ? portArg : 8080;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end('method not allowed');
    return;
  }
  let wanted: string;
  try {
    wanted = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end('bad request');
    return;
  }
  if (wanted.endsWith('/')) wanted += 'index.html';
  const file = resolve(join(ROOT, wanted));
  if (file !== ROOT && !file.startsWith(ROOT + sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  let bytes: number;
  try {
    const st = statSync(file);
    if (st.isDirectory()) {
      res.writeHead(301, { location: encodeURI(wanted) + '/' }).end(); // the path was decoded above, so re-encode it for the header
      return;
    }
    if (!st.isFile()) throw new Error('not a file');
    bytes = st.size;
  } catch {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': bytes,
    'cache-control': 'no-store',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on('error', () => res.destroy()); // a read failure mid-response must not take the dev server down
  stream.pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`Aurora Bonspiel is on http://localhost:${port}`));
