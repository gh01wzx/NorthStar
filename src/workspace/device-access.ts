import { createWindowsPair } from './windows-pair.ts';
import { advertiseWindows } from './windows-discovery.ts';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { HttpError } from '../http/request.ts';
import type { LocalServer, SecureBinding } from '../http/local-server.ts';
import type { TLSSocket } from 'node:tls';
import { onSharingNetwork, privateAddress, sharingNetworks } from './device-network.ts';
import type { SharingNetwork } from './device-network.ts';
import { sharingCertificate } from './device-certificate.ts';
import type { SharingCertificate } from './device-certificate.ts';
import { DEVICE_COOKIE, DEVICE_PORT, type DeviceSettings } from '../shared/devices.ts';
import { readBrowserAddress, type BrowserAddress } from './browser-address.ts';

const SESSION_TIME = 90 * 24 * 60 * 60_000;
const PAIR_TIME = 5 * 60_000;
const MAX_DEVICES = 20;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
type Device = DeviceSettings['devices'][number] & { digest: string; expiresAt: number; kind?: 'windows' | 'browser' };
type Configuration = { address: string; enabled: boolean; database: string; devices: Device[] };
type OpenSharing = (binding: SecureBinding) => Promise<LocalServer>;
const blank: Configuration = { address: '', enabled: false, database: '', devices: [] };
const own = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};

export function deviceSharingConfigured(profile: string) {
  try {
    const value = own(JSON.parse(readFileSync(join(profile, 'devices.json'), 'utf8')));
    return value.enabled === true && typeof value.address === 'string' && privateAddress(value.address);
  }
  catch { return false; }
}

export function deviceDatabaseIdentity(directory: string) {
  try {
    const stat = statSync(join(directory, 'tracker.db'), { bigint: true });
    return stat.isFile() ? [stat.dev, stat.ino, stat.birthtimeNs].join(':') : '';
  } catch { return ''; }
}

export function createDeviceAccess(profile: string, database: string, port = DEVICE_PORT,
  networks: () => SharingNetwork[] = sharingNetworks, currentCertificate = sharingCertificate, browserAddress = readBrowserAddress) {
  const path = join(profile, 'devices.json');
  let config = blank, error = '', listener: LocalServer | undefined, stopping = false;
  let certificate: SharingCertificate | undefined;
  const windows = createWindowsPair(name => enroll(name, 'windows'));
  let stopAdvertising: (() => void) | undefined, endAdvertising: ReturnType<typeof setTimeout> | undefined;
  function stopWindows() {
    clearTimeout(endAdvertising);
    stopAdvertising?.(); stopAdvertising = undefined;
    return windows.close();
  }
  function openWindows() {
    const network = networkFor(config.address);
    if (!network || !status().enabled) throw new HttpError(409, 'Enable device sharing first.');
    stopWindows();
    const state = windows.arm();
    stopAdvertising = advertiseWindows(network, () => windows.status().open && !windows.status().paired);
    endAdvertising = setTimeout(stopWindows, 120_000);
    endAdvertising.unref();
    return state;
  }
  const origin = () => config.address ? `https://${config.address}:${port}` : '';
  const browserOrigin = () => browser ? `https://${browser.hostname}:${port}` : origin();
  const networkFor = (address: string) => privateAddress(address) ? networks().find(network => network.address === address) : undefined;
  let queue = Promise.resolve();
  let browser: BrowserAddress | undefined, browserError = '';
  let invitation: { digest: string; expiresAt: number } | undefined;
  if (existsSync(path)) {
    try {
      const value = own(JSON.parse(readFileSync(path, 'utf8')));
      if (typeof value.login === 'string' && typeof value.origin === 'string' && value.address === undefined) {
        error = 'Choose a local network and pair your browsers again.';
      } else {
        if (typeof value.address !== 'string' || !privateAddress(value.address) || typeof value.enabled !== 'boolean'
          || typeof value.database !== 'string' || !Array.isArray(value.devices)) throw new Error();
        const devices = value.devices.filter((item): item is Device => {
          const d = own(item);
          return typeof d.id === 'string' && typeof d.name === 'string' && typeof d.expiresAt === 'number'
            && typeof d.digest === 'string' && /^[a-f0-9]{64}$/.test(d.digest);
        });
        config = { address: value.address, enabled: value.enabled, database: value.database, devices };
        if (config.database !== database || !database) {
          config = { ...config, enabled: false, devices: [] };
          error = 'The host database changed. Check the data before enabling sharing again.';
        }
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
    const available = networks().filter(network => privateAddress(network.address));
    const attached = available.some(network => network.address === config.address);
    return {
      configured: config.enabled, enabled: config.enabled && !!listener && attached, address: config.address,
      browserOrigin: config.enabled && listener && attached ? browserOrigin() : '', browserError,
      browserNeedsTrust: !browser,
      browserLinkPending: !!invitation && invitation.expiresAt > Date.now(),
      networks: available.map(({ name, address }) => ({ name, address })),
      error: error || (config.enabled && !attached ? 'This Mac has a different local network address. Choose the current address and enable sharing again.' : ''),
      devices: config.devices.filter(device => device.expiresAt > Date.now()).map(({ id, name }) => ({ id, name })),
    };
  }

  async function start(host: OpenSharing) {
    if (config.enabled && !listener && !stopping && networkFor(config.address)) {
      try { certificate = await currentCertificate(profile, config.address); }
      catch {
        error = 'Could not prepare the FocusFlow network certificate.';
        return status();
      }
      refreshBrowser();
      try { listener = await host({ address: config.address, tls: { key: certificate.key, cert: certificate.cert,
        SNICallback: (name, callback) => callback(null, name.toLowerCase() === browser?.hostname ? browser.tls : undefined) } }); }
      catch { error = 'The device sharing port is in use or could not open.'; }
    }
    return status();
  }

  function refreshBrowser() {
    const previous = browser?.hostname;
    browserError = '';
    try { browser = browserAddress(profile); }
    catch {
      browser = undefined;
      browserError = 'Check the Mac browser address and its HTTPS certificate.';
    }
    if (previous !== browser?.hostname) invitation = undefined;
    return status();
  }

  function configure(input: unknown, host: OpenSharing) {
    const value = own(input);
    const change = queue.then(async () => {
      if (stopping) throw new HttpError(503, 'The host is closing.');
      if (value.enabled === false) {
        if (config.address) save({ ...config, enabled: false, devices: [] });
        invitation = undefined; stopWindows();
        await listener?.close();
        listener = undefined;
        certificate = undefined;
        error = '';
        return status();
      }
      const address = typeof value.address === 'string' ? value.address.trim() : '';
      if (value.enabled !== true || !networkFor(address)) throw new HttpError(400, "Choose an address from this Mac's local network.");
      if (!database) throw new HttpError(409, 'The host database is unavailable.');
      const keep = config.enabled && address === config.address && config.database === database;
      if (!keep && listener) {
        await listener.close();
        listener = undefined;
        certificate = undefined;
      }
      save({ address, enabled: true, database, devices: keep ? config.devices : [] });
      if (!keep) { invitation = undefined; stopWindows(); }
      error = '';
      return start(host);
    });
    queue = change.then(() => {}, () => {});
    return change;
  }

  function publicCertificate() {
    if (!certificate || !status().enabled) throw new HttpError(409, 'Enable device sharing first.');
    return certificate.publicCertificate;
  }

  function beginWindows(input: unknown) {
    if (!certificate) throw new HttpError(409, 'Enable device sharing first.');
    return windows.begin(input, certificate.fingerprint);
  }

  function revoke(input: unknown) {
    const id = own(input).id;
    if (typeof id !== 'string') throw new HttpError(400, 'Choose a paired device.');
    save({ ...config, devices: config.devices.filter(device => device.id !== id) });
    return status();
  }

  function originFor(request: IncomingMessage, upstream: string) {
    const socket = request.socket as TLSSocket & { servername?: string | false };
    const network = networkFor(config.address);
    if (stopping || !config.enabled || !listener || !network || upstream !== origin()
      || socket.encrypted !== true || request.socket.localAddress !== config.address
      || !onSharingNetwork(network, request.socket.remoteAddress ?? '')) {
      throw new HttpError(403, 'Connect to the same local network as the Mac.');
    }
    return browser && typeof socket.servername === 'string' && socket.servername.toLowerCase() === browser.hostname ? browserOrigin() : upstream;
  }

  function device(request: IncomingMessage) {
    const token = request.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(DEVICE_COOKIE + '='))?.slice(DEVICE_COOKIE.length + 1);
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    const digest = hash(token);
    return config.enabled && !stopping ? config.devices.find(entry => entry.digest === digest && entry.expiresAt > Date.now()) : undefined;
  }

  function browserLink() {
    const address = status().browserOrigin;
    if (!address) throw new HttpError(409, 'Set up the Mac browser address first.');
    const secret = randomBytes(32).toString('base64url');
    invitation = { digest: hash(secret), expiresAt: Date.now() + PAIR_TIME };
    return { link: `${address}/#pair=${secret}`, expiresAt: invitation.expiresAt };
  }

  function pairBrowser(input: unknown, response: ServerResponse) {
    const { secret, name } = own(input);
    if (!invitation || invitation.expiresAt <= Date.now() || typeof secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(secret)
      || !timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(invitation.digest))) {
      throw new HttpError(403, 'Ask the Mac for a new browser link.');
    }
    const token = enroll(typeof name === 'string' && name.trim() && name.length <= 60 ? name : 'Browser', 'browser');
    invitation = undefined;
    response.setHeader('Set-Cookie', `${DEVICE_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TIME / 1000}`);
  }

  function enroll(name: string, kind: NonNullable<Device['kind']>) {
    const devices = config.devices.filter(device => device.expiresAt > Date.now());
    if (devices.length >= MAX_DEVICES) throw new HttpError(409, 'Remove an unused device on the Mac.');
    const token = randomBytes(32).toString('base64url');
    save({ ...config, devices: [...devices, { id: randomUUID(), name: name.trim(), digest: hash(token), kind, expiresAt: Date.now() + SESSION_TIME }] });
    return token;
  }

  async function close() {
    stopping = true;
    await queue;
    stopWindows();
    await listener?.close();
  }

  return { start, configure, status, revoke, originFor, isBrowserOrigin: (value: string) => value === browserOrigin(), device, browserLink, pairBrowser, refreshBrowser,
    publicCertificate, windows, openWindows, beginWindows, stopWindows, close };
}
