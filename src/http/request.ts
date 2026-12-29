import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed || response.writableEnded) return;
  const json = JSON.stringify(body);
  // The overview repeats shared context for every project to keep the existing response contract.
  // Browsers can receive those same bytes compressed, without changing the decoded JSON.
  if (response.req.url?.startsWith('/api/project-actions')) {
    response.setHeader('Vary', 'Accept-Encoding');
    const accepted = (response.req.headers['accept-encoding'] ?? '').split(',').map(part => part.toLowerCase().split(';').map(value => value.trim()));
    const gzip = accepted.find(([name]) => name === 'gzip') ?? accepted.find(([name]) => name === '*');
    const quality = gzip?.slice(1).find(part => part.trim().startsWith('q='));
    if (gzip && (quality === undefined || Number(quality.trim().slice(2)) > 0) && json && Buffer.byteLength(json) > 1024) {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip' });
      response.end(gzipSync(json, { level: 1 }));
      return;
    }
  }
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(json);
}

// The list animation adds one empty style element and fills it from the script. The hash is that of an empty
// text, so this lets in nothing else: an inline style with content, and every inline script, stay blocked.
const POLICY = "default-src 'self'; style-src 'self' 'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='; "
  + "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";

export function secureRequest(request: IncomingMessage, response: ServerResponse, origin: string): void {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', POLICY);
  if (request.headers.host !== new URL(origin).host) throw new HttpError(403, 'Invalid host');
  if (request.headers.origin && request.headers.origin !== origin) throw new HttpError(403, 'Invalid origin');
}

export async function readJson(request: IncomingMessage, origin: string, limit = 4096): Promise<unknown> {
  if (request.headers.origin !== origin) throw new HttpError(403, 'Origin required');
  if (request.headers['content-type'] !== 'application/json') throw new HttpError(415, 'JSON required');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new HttpError(413, 'Request too large');
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}
