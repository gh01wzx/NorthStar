import { X509Certificate } from 'node:crypto';
import { Agent, request } from 'node:https';
import { hostname } from 'node:os';
import { HttpError } from '../http/request.ts';
import { DEVICE_COOKIE, DEVICE_PORT, type WindowsLinkStatus } from '../shared/devices.ts';
import { privateAddress } from './device-network.ts';
import { findWindowsHosts, nearbyAddress } from './windows-discovery.ts';
import { matchingNumber, pairingCommitment, pairingSecret } from './windows-pair.ts';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HEX = /^[a-f0-9]{64}$/;
type Link = { address: string; root: string; token: string };
type Disconnected = { disconnected: true; savedCopy?: true };
type Standalone = { standalone: true };
type Pending = Omit<Link, 'token'> & { id: string; nonce: string; until: number };
type Reply = { status: number; body: unknown };
const object = (input: unknown) => input && typeof input === 'object' ? input as Record<string, unknown> : {};

function certificate(base64: string) {
  if (base64.length > 16_384 || !/^[A-Za-z0-9+/=]+$/.test(base64)) throw new Error('INVALID_MAC_ROOT');
  const value = new X509Certificate(Buffer.from(base64, 'base64'));
  if (!value.ca || !value.verify(value.publicKey)) throw new Error('INVALID_MAC_ROOT');
  return value;
}

// Only the public certificate is read before trust is established. All later requests use the
// selected authority as their sole trust anchor, plus Node's HTTPS address check.
export function macRequest(address: string, path: string, input: unknown, root?: string, token?: string, extra: Record<string, string> = {},
  port = DEVICE_PORT, signal?: AbortSignal): Promise<Reply> {
  if (!privateAddress(address) || (!root && (path !== '/api/windows-pair/certificate' || input !== undefined || token))) {
    throw new Error('INVALID_MAC_REQUEST');
  }
  const origin = `https://${address}:${port}`, body = input === undefined ? undefined : JSON.stringify(input);
  const headers = { ...extra, ...(body ? { Origin: origin, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } : {}),
    ...(token ? { Cookie: DEVICE_COOKIE + '=' + token } : {}) };
  const agent = new Agent({ proxyEnv: {} });
  return new Promise<Reply>((resolve, reject) => {
    const outgoing = request(origin + path, { method: body === undefined ? 'GET' : 'POST', headers, agent, ...(signal ? { signal } : {}),
      ...(root ? { ca: certificate(root).toString() } : { rejectUnauthorized: false }) }, response => {
      let size = 0;
      const chunks: Buffer[] = [];
      response.on('error', reject);
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > (root ? 32 * 1024 * 1024 : 20_000)) { outgoing.destroy(new Error('MAC_REPLY_TOO_LARGE')); return; }
        chunks.push(chunk);
      });
      response.on('end', () => {
        try { resolve({ status: response.statusCode ?? 502, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown }); }
        catch (failure) { reject(failure); }
      });
    });
    const timeout = setTimeout(() => outgoing.destroy(new Error('MAC_REQUEST_TIMEOUT')), 4500);
    outgoing.on('error', reject);
    outgoing.once('close', () => clearTimeout(timeout));
    outgoing.end(body);
  }).finally(() => agent.destroy());
}

export interface WindowsLinkStorage {
  exists(): boolean;
  load(): Promise<unknown>;
  save(link: Link | Disconnected | Standalone): Promise<void>;
}

export async function createWindowsClient(storage: WindowsLinkStorage, nearby = nearbyAddress,
  find = findWindowsHosts, contact = macRequest) {
  let configured = storage.exists(), disconnected = false, savedCopy = false, link: Link | undefined, pending: Pending | undefined, searching = false;
  let nextDiscovery = 0;
  // Quitting ends requests to the Mac at once, so NorthStar does not wait out a slow or missing Mac. A sync
  // saves what it sends before sending it, so a request cut off here is sent again at the next start.
  const stopping = new AbortController();
  async function readLink() {
    try {
      const value = object(await storage.load());
      if (value.standalone === true) { configured = false; disconnected = false; savedCopy = false; }
      else if (value.disconnected === true) { configured = false; disconnected = true; savedCopy = value.savedCopy === true; }
      if (typeof value.address === 'string' && privateAddress(value.address) && typeof value.root === 'string'
        && typeof value.token === 'string' && TOKEN.test(value.token)) {
        certificate(value.root);
        link = { address: value.address, root: value.root, token: value.token };
      }
    } catch { /* A saved link remains selected until the owner explicitly switches workspaces. */ }
  }

  if (configured) await readLink();

  const status = (): WindowsLinkStatus => ({ configured, disconnected, address: link?.address ?? '', ...(savedCopy ? { savedCopy: true } : {}) });
  async function call(address: string, path: string, data: unknown, root?: string, token?: string, headers?: Record<string, string>) {
    if (!nearby(address)) throw new HttpError(503, 'Connect to the same local network as the Mac.');
    if (stopping.signal.aborted) throw new HttpError(503, 'The Mac is unreachable. Check the connection and try again.');
    try { return await contact(address, path, data, root, token, headers, DEVICE_PORT, stopping.signal); }
    catch (failure) {
      const code = object(failure).code;
      if (root && typeof code === 'string' && /CERT|ISSUER|SELF_SIGNED|VERIFY_LEAF/.test(code)) {
        throw new HttpError(495, 'The Mac could not prove its saved identity. Verify the Mac before pairing again.');
      }
      throw new HttpError(503, 'The Mac is unreachable. Check the connection and try again.');
    }
  }

  async function pair(action: string, input: unknown) {
    if (searching) throw new HttpError(409, 'Wait for the current Windows connection step.');
    searching = true;
    try {
      if (action === 'find') return { addresses: await find() };
      if (action === 'cancel') { pending = undefined; return status(); }
      if (action === 'open-copy' && disconnected) {
        await storage.save({ disconnected: true, savedCopy: true });
        savedCopy = true;
        return status();
      }
      if (action === 'standalone' && disconnected) {
        await storage.save({ standalone: true });
        return status();
      }
      if (action === 'disconnect') {
        const previous = link;
        await storage.save({ disconnected: true }); configured = false; disconnected = true; savedCopy = false; pending = undefined; link = undefined;
        if (previous) await call(previous.address, '/api/windows-pair/disconnect', {}, previous.root, previous.token).catch(() => {});
        return status();
      }
      if (action === 'start') {
        pending = undefined;
        const { address } = object(input);
        if (typeof address !== 'string' || !privateAddress(address)) throw new HttpError(400, 'Choose a Mac on this local network.');
        const initial = await call(address, '/api/windows-pair/certificate', undefined);
        const { root } = object(initial.body);
        if (initial.status !== 200 || typeof root !== 'string') throw new HttpError(409, 'On the Mac, open Connect a Windows PC first.');
        let fingerprint: string;
        try { fingerprint = certificate(root).fingerprint256; } catch { throw new HttpError(400, 'The Mac sent an invalid certificate.'); }
        const nonce = pairingSecret();
        const response = await call(address, '/api/windows-pair/start', { name: hostname().slice(0, 60) || 'Windows PC', commitment: pairingCommitment(nonce) }, root);
        const { id, challenge } = valueOf(response);
        if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || typeof challenge !== 'string' || !HEX.test(challenge)) {
          throw new HttpError(400, 'Invalid Windows pairing request.');
        }
        valueOf(await call(address, '/api/windows-pair/show', { id, nonce }, root));
        pending = { address, root, id, nonce, until: Date.now() + 115_000 };
        return { code: matchingNumber(fingerprint, id, nonce, challenge) };
      }
      if (action === 'confirm') {
        if (!pending || Date.now() >= pending.until) throw new HttpError(409, 'On the Mac, open Connect a Windows PC first.');
        const { address, root, id, nonce } = pending;
        const { token } = valueOf(await call(address, '/api/windows-pair/claim', { id, nonce }, root));
        if (typeof token !== 'string' || !TOKEN.test(token)) throw new HttpError(400, 'Invalid Windows pairing request.');
        const next = { address, root, token };
        await storage.save(next); link = next; configured = true; disconnected = false; savedCopy = false; pending = undefined;
        return status();
      }
      throw new HttpError(404, 'Not found');
    } finally { searching = false; }
  }

  async function forward(path: string, data: unknown, headers: Record<string, string>) {
    if (configured && !link) await readLink();
    if (!link) throw new HttpError(423, 'Windows could not read the saved Mac connection.');
    const saved = link;
    try { return await call(saved.address, path, data, saved.root, saved.token, headers); }
    catch (failure) {
      if (stopping.signal.aborted || Date.now() < nextDiscovery) throw failure;
      nextDiscovery = Date.now() + 15_000;
      const candidates = (await find()).filter(address => address !== saved.address && nearby(address));
      // Probe without workspace credentials. Only TLS under the saved root can confirm a candidate.
      const checked = await Promise.all(candidates.map(async address => {
        try {
          const reply = await call(address, '/api/device-session', undefined, saved.root);
          if (reply.status === 200 && typeof object(reply.body).paired === 'boolean') return address;
        } catch { /* Discovery can include an unrelated Mac. */ }
        return undefined;
      }));
      const address = checked.find(value => value !== undefined);
      if (!address || link !== saved) throw failure;
      const next = { ...saved, address };
      await storage.save(next);
      link = next;
      return call(address, path, data, next.root, next.token, headers);
    }
  }

  return { status, pair, forward, stop: () => { stopping.abort(); } };
}

function valueOf(reply: Reply) {
  const fields = object(reply.body);
  if (reply.status !== 200) {
    const message = typeof fields.error === 'string' && fields.error.length < 180 ? fields.error : 'Invalid Windows pairing request.';
    throw new HttpError(409, message);
  }
  return fields;
}
