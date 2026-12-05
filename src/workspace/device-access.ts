import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { HttpError } from '../http/request.ts';
import type { LocalServer } from '../http/local-server.ts';
import { DEVICE_PORT, type DeviceSettings } from '../shared/devices.ts';

const COOKIE = '__Host-focusflow-device';
const SESSION_TIME = 90 * 24 * 60 * 60_000;
const PAIR_TIME = 5 * 60_000;
const MAX_DEVICES = 20;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
type Device = DeviceSettings['devices'][number] & { digest: string };
type Configuration = { origin: string; login: string; enabled: boolean; database: string; devices: Device[] };
const blank: Configuration = { origin: '', login: '', enabled: false, database: '', devices: [] };
const own = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const privateOrigin = (value: unknown) => typeof value === 'string' && /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net$/.test(value);
const loginName = (value: unknown) => typeof value === 'string' && /^[^\s,\x00-\x1f\x7f]{1,200}$/.test(value);

export function deviceSharingConfigured(profile: string) {
  try { return own(JSON.parse(readFileSync(join(profile, 'devices.json'), 'utf8'))).enabled === true; }
  catch { return false; }
}

export function deviceDatabaseIdentity(directory: string) {
  try {
    const stat = statSync(join(directory, 'tracker.db'), { bigint: true });
    return stat.isFile() ? [stat.dev, stat.ino, stat.birthtimeNs].join(':') : '';
  } catch { return ''; }
}

export function createDeviceAccess(profile: string, database: string, port = DEVICE_PORT) {
  const path = join(profile, 'devices.json');
  let config = blank, error = '', listener: LocalServer | undefined, stopping = false;
  let queue = Promise.resolve();
  let pairing: { digest: string; remaining: number; expiresAt: number } | undefined;
  if (existsSync(path)) {
    try {
      const value = own(JSON.parse(readFileSync(path, 'utf8')));
      if (!privateOrigin(value.origin) || !loginName(value.login) || typeof value.enabled !== 'boolean'
        || typeof value.database !== 'string' || !Array.isArray(value.devices)) throw new Error();
      const devices = value.devices.filter((item): item is Device => {
        const d = own(item);
        return typeof d.id === 'string' && typeof d.name === 'string' && typeof d.expiresAt === 'number'
          && typeof d.digest === 'string' && /^[a-f0-9]{64}$/.test(d.digest);
      });
      config = { origin: String(value.origin), login: String(value.login), enabled: value.enabled, database: value.database, devices };
      if (config.database !== database || !database) {
        config = { ...config, enabled: false, devices: [] };
        error = 'The host database changed. Check the data before enabling sharing again.';
      }
    } catch { error = 'Could not read device sharing settings.'; }
  }

  function save(next: Configuration) {
    try {
      writeFileSync(path + '.tmp', JSON.stringify(next), { mode: 0o600 });
      renameSync(path + '.tmp', path);
    } catch { throw new HttpError(500, 'Could not save device sharing settings.'); }
    config = next;
  }

  function status(): DeviceSettings {
    return {
      available: true, enabled: config.enabled && !!listener, origin: config.origin, login: config.login, port, error,
      devices: config.devices.filter(device => device.expiresAt > Date.now()).map(({ id, name, expiresAt }) => ({ id, name, expiresAt })),
    };
  }

  async function start(host: () => Promise<LocalServer>) {
    if (config.enabled && !listener && !stopping) {
      try { listener = await host(); }
      catch { error = 'The device sharing port is in use or could not open.'; }
    }
    return status();
  }

  function configure(input: unknown, host: () => Promise<LocalServer>) {
    const value = own(input);
    const change = queue.then(async () => {
      if (stopping) throw new HttpError(503, 'The host is closing.');
      if (value.enabled === false) {
        if (config.origin) save({ ...config, enabled: false, devices: [] });
        pairing = undefined;
        await listener?.close();
        listener = undefined;
        error = '';
        return status();
      }
      const origin = typeof value.origin === 'string' ? value.origin.trim().toLowerCase().replace(/\/$/, '') : '';
      const login = typeof value.login === 'string' ? value.login.trim().toLowerCase() : '';
      if (value.enabled !== true || !privateOrigin(origin) || !loginName(login)) throw new HttpError(400, 'Enter the Tailscale HTTPS address and account login.');
      if (!database) throw new HttpError(409, 'The host database is unavailable.');
      const keep = config.enabled && origin === config.origin && login === config.login && config.database === database;
      save({ origin, login, enabled: true, database, devices: keep ? config.devices : [] });
      if (!keep) pairing = undefined;
      error = '';
      return start(host);
    });
    queue = change.then(() => {}, () => {});
    return change;
  }

  function code() {
    if (!status().enabled) throw new HttpError(409, 'Enable device sharing first.');
    const code = String(randomInt(100_000_000)).padStart(8, '0');
    pairing = { digest: hash(code), expiresAt: Date.now() + PAIR_TIME, remaining: 5 };
    return { code, expiresAt: pairing.expiresAt };
  }

  function revoke(input: unknown) {
    const id = own(input).id;
    if (typeof id !== 'string') throw new HttpError(400, 'Choose a paired device.');
    save({ ...config, devices: config.devices.filter(device => device.id !== id) });
    return status();
  }

  function originFor(request: IncomingMessage, upstream: string) {
    const origin = config.origin;
    const host = new URL(origin || 'https://invalid').host;
    const header = request.headers;
    if (stopping || !config.enabled || !listener || request.socket.remoteAddress !== '127.0.0.1'
      || (header.host !== host && header.host !== new URL(upstream).host)
      || header['x-forwarded-host'] !== host || header['x-forwarded-proto'] !== 'https'
      || typeof header['tailscale-user-login'] !== 'string' || header['tailscale-user-login'].toLowerCase() !== config.login) {
      throw new HttpError(403, 'Use the private FocusFlow address with the approved Tailscale account.');
    }
    return origin;
  }

  function device(request: IncomingMessage) {
    const token = request.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    const digest = hash(token);
    return config.enabled && !stopping ? config.devices.find(entry => entry.digest === digest && entry.expiresAt > Date.now()) : undefined;
  }

  function pair(input: unknown, response: ServerResponse) {
    const { code, name } = own(input);
    if (!config.enabled || stopping || !pairing || pairing.expiresAt <= Date.now() || pairing.remaining <= 0) {
      throw new HttpError(429, 'Ask the Mac for a new pairing code.');
    }
    pairing.remaining--;
    if (typeof code !== 'string' || !/^\d{8}$/.test(code)
      || !timingSafeEqual(Buffer.from(hash(code)), Buffer.from(pairing.digest))) throw new HttpError(403, 'The pairing code is incorrect.');
    if (typeof name !== 'string' || !name.trim() || name.length > 60) throw new HttpError(400, 'Enter a device name.');
    const devices = config.devices.filter(device => device.expiresAt > Date.now());
    if (devices.length >= MAX_DEVICES) throw new HttpError(409, 'Remove an unused device on the Mac.');
    const token = randomBytes(32).toString('base64url');
    save({ ...config, devices: [...devices, { id: randomUUID(), name: name.trim(), digest: hash(token), expiresAt: Date.now() + SESSION_TIME }] });
    pairing = undefined;
    response.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TIME / 1000}`);
  }

  async function close() {
    stopping = true;
    await queue;
    await listener?.close();
  }

  return { start, configure, status, code, revoke, originFor, device, pair, close };
}
