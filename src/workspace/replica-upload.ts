import { createHash } from 'node:crypto';
import { HttpError } from '../http/request.ts';
import { BROWSER_CHUNK_BYTES, BROWSER_MAX_CHUNKS, WORKSPACE_ID } from '../shared/browser-workspace.ts';

const uploadId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const age = 300_000;
const object = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};

export function windowsReplicaUploads() {
  const sessions = new Map<string, {
    hash: string; bytes: number; parts: Buffer[]; expires: number; applying: boolean;
  }>();
  return async (action: string, actor: string, value: unknown, apply: (input: unknown) => Promise<unknown>) => {
    const { id, hash, size, index, data } = object(value);
    if (typeof id !== 'string' || !uploadId.test(id)) throw new HttpError(400, 'Invalid Windows upload.');
    const now = Date.now(), key = actor + ':' + id;
    for (const [id, session] of sessions) if (session.expires < now && !session.applying) sessions.delete(id);
    let session = sessions.get(key);
    if (action === 'upload') {
      if (!Number.isSafeInteger(size) || Number(size) < 1 || Number(size) > BROWSER_CHUNK_BYTES * BROWSER_MAX_CHUNKS ||
        typeof hash !== 'string' || !WORKSPACE_ID.test(hash)) throw new HttpError(400, 'Invalid Windows upload.');
      if (session && (session.hash !== hash || session.bytes !== size)) throw new HttpError(409, 'Windows upload changed. Retry sync.');
      if (!session) {
        if (sessions.size >= 2) throw new HttpError(503, 'The Mac is receiving another copy. Try again.');
        session = { hash, bytes: Number(size), parts: [], expires: now + age, applying: false };
        sessions.set(key, session);
      }
      session.expires = now + age;
      return { next: session.parts.length };
    }
    if (!session) throw new HttpError(409, 'Windows upload expired. Retry sync.');
    if (session.applying) throw new HttpError(503, 'The Mac is applying this copy. Try again.');
    session.expires = now + age;
    if (action === 'chunk') {
      const offset = Number(index);
      if (!Number.isSafeInteger(index) || offset < 0 || offset > session.parts.length ||
        offset >= Math.ceil(session.bytes / BROWSER_CHUNK_BYTES) || typeof data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
        throw new HttpError(400, 'Invalid Windows upload part.');
      }
      const part = Buffer.from(data, 'base64');
      if (part.length !== Math.min(BROWSER_CHUNK_BYTES, session.bytes - offset * BROWSER_CHUNK_BYTES)) throw new HttpError(400, 'Windows upload part is incomplete.');
      const previous = session.parts[offset];
      if (previous && !previous.equals(part)) throw new HttpError(409, 'Windows upload changed. Retry sync.');
      if (!previous) session.parts.push(part);
      return { next: session.parts.length };
    }
    if (action !== 'commit' || session.parts.length !== Math.ceil(session.bytes / BROWSER_CHUNK_BYTES)) {
      throw new HttpError(409, 'Windows upload has missing parts.');
    }
    const buffer = Buffer.concat(session.parts);
    if (createHash('sha256').update(buffer).digest('hex') !== session.hash) {
      sessions.delete(key);
      throw new HttpError(400, 'Windows upload did not pass its check.');
    }
    let input: unknown;
    try { input = JSON.parse(buffer.toString('utf8')); } catch { throw new HttpError(400, 'Windows upload could not be read.'); }
    if (object(input).id !== id) throw new HttpError(400, 'Invalid Windows upload receipt.');
    session.applying = true;
    try { return await apply(input); }
    finally { sessions.delete(key); }
  };
}
