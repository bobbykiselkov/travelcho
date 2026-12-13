import Fastify from 'fastify';
import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reverseGeocode, searchPlaces } from './geocode.js';
import { computeRoute, TRANSPORT_MODES, type TransportMode } from './routing.js';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

const latLng = {
  type: 'array',
  items: [
    { type: 'number', minimum: -90, maximum: 90 },
    { type: 'number', minimum: -540, maximum: 540 },
  ],
  minItems: 2,
  maxItems: 2,
} as const;

app.get('/api/health', async () => ({ ok: true }));

app.post<{ Body: { from: [number, number]; to: [number, number]; mode: TransportMode } }>(
  '/api/route',
  {
    schema: {
      body: {
        type: 'object',
        required: ['from', 'to', 'mode'],
        properties: { from: latLng, to: latLng, mode: { type: 'string', enum: TRANSPORT_MODES } },
      },
    },
  },
  async (req) => {
    const { from, to, mode } = req.body;
    return computeRoute(from, to, mode, req.log);
  },
);

app.get<{ Querystring: { lat: number; lng: number } }>(
  '/api/geocode/reverse',
  {
    schema: {
      querystring: {
        type: 'object',
        required: ['lat', 'lng'],
        properties: {
          lat: { type: 'number', minimum: -90, maximum: 90 },
          lng: { type: 'number', minimum: -540, maximum: 540 },
        },
      },
    },
  },
  async (req) => {
    const { lat, lng } = req.query;
    const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
    try {
      return { name: await reverseGeocode(lat, wrapped) };
    } catch (err) {
      req.log.warn({ err }, 'reverse geocoding failed');
      return { name: null };
    }
  },
);

app.get<{ Querystring: { q: string; lat?: number; lng?: number } }>(
  '/api/geocode/search',
  {
    schema: {
      querystring: {
        type: 'object',
        required: ['q'],
        properties: {
          q: { type: 'string', minLength: 2, maxLength: 200 },
          lat: { type: 'number', minimum: -90, maximum: 90 },
          lng: { type: 'number', minimum: -540, maximum: 540 },
        },
      },
    },
  },
  async (req, reply) => {
    const { q, lat, lng } = req.query;
    const near = lat !== undefined && lng !== undefined ? { lat, lng: ((((lng + 180) % 360) + 360) % 360) - 180 } : undefined;
    try {
      return { results: await searchPlaces(q.trim(), near) };
    } catch (err) {
      req.log.warn({ err }, 'place search failed');
      return reply.code(502).send({ results: [] });
    }
  },
);

// In production, serve the built client from the same origin.
const clientDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (existsSync(clientDist)) {
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
  };
  app.get('/*', async (req, reply) => {
    const rel = decodeURIComponent(req.url.split('?')[0]);
    let file = path.join(clientDist, rel);
    if (!file.startsWith(clientDist) || !existsSync(file) || !statSync(file).isFile()) file = path.join(clientDist, 'index.html');
    return reply.type(types[path.extname(file)] ?? 'application/octet-stream').send(await readFile(file));
  });
}

const port = Number(process.env.PORT ?? 3001);
app.listen({ port, host: process.env.HOST ?? '127.0.0.1' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
