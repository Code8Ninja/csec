/**
 * Pelayan pembangunan tempatan (tanpa Vercel CLI).
 * Menghidangkan public/index.html di "/" dan Function yang sama seperti
 * pengeluaran di "/api/data" (logik api/_radar.js).
 *
 * Penggunaan:  node scripts/local-dev.mjs [port]     (lalai: PORT atau 8787)
 * Token tempatan: salin .env.example -> .env.local dan isi CF_API_TOKEN.
 * Tanpa token, halaman memaparkan DATA CONTOH.
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRadarData } from '../api/_radar.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Baca .env.local (format KEY=nilai) jika ada, tanpa menimpa env sedia ada.
const envPath = path.join(root, '.env.local');
if (existsSync(envPath)) {
  const text = await readFile(envPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const port = Number(process.argv[2] || process.env.PORT || 8787);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/data') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
      }
      const data = await getRadarData(process.env.CF_API_TOKEN);
      const s = data.sections || {};
      const hasData = Boolean(
        (Array.isArray(s.l3.values) && s.l3.values.length) ||
          (Array.isArray(s.l7.values) && s.l7.values.length) ||
          (Array.isArray(s.origins.rows) && s.origins.rows.length),
      );
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60, s-maxage=900, stale-while-revalidate=300',
      });
      return res.end(JSON.stringify({ ok: hasData, ...(hasData ? {} : { error: 'radar_unavailable' }), ...data }));
    }
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'not_found' }));
    }
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const file = path.join(root, 'public', rel);
    if (!file.startsWith(path.join(root, 'public'))) {
      res.writeHead(403); return res.end('Forbidden');
    }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    return res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Radar tempatan: http://0.0.0.0:${port}/  (token: ${process.env.CF_API_TOKEN ? 'ada' : 'tiada — DATA CONTOH'})`);
});
