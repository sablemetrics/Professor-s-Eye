import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { REPO_ROOT } from '../paths';

export const WEB_DIST = path.join(REPO_ROOT, 'web/dist');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Serves the built web app (web/dist, from `npm run build -w web`) so one port serves phones and
 * tablets on the LAN: `/` is the app (hash routing, so no rewrites), hashed /assets/* are cached
 * for a year, everything else (index.html, sw.js, manifest) is revalidated. Skipped when there's
 * no build (development uses Vite on :5173).
 */
export function webRoutes(app: FastifyInstance, dist = WEB_DIST) {
  if (!fs.existsSync(path.join(dist, 'index.html'))) return false;
  const send = (file: string, reply: import('fastify').FastifyReply) => {
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    const immutable = file.startsWith(path.join(dist, 'assets') + path.sep);
    return reply
      .type(type)
      .header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache')
      .send(fs.readFileSync(file));
  };
  app.get('/', async (_req, reply) => send(path.join(dist, 'index.html'), reply));
  app.get<{ Params: { '*': string } }>('/*', async (req, reply) => {
    const rel = req.params['*'];
    const file = path.resolve(dist, rel);
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
      return reply.code(404).send({ error: 'not_found', message: 'Not found.' });
    return send(file, reply);
  });
  return true;
}
