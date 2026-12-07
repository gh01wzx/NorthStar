import { createWindowsPair } from './windows-pair.ts';
import { spawn } from 'node:child_process';
import { createSecureContext } from 'node:tls';
import { advertiseWindows } from './windows-discovery.ts';
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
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
const MAX_INVITATIONS = 8;
const DEVICE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
type Device = DeviceSettings['devices'][number] & { digest: string; expiresAt: number | null; kind?: 'windows' | 'browser'; key?: string };
type Configuration = { address: string; enabled: boolean; database: string; devices: Device[]; workspace?: string; network?: { name: string; networkAddress: string; netmask: string } };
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
  let stopAdvertising: (() => void) | undefined;
  let stopBrowserName: (() => void) | undefined;
  const stopWindows = () => windows.close();
  const active = (device: Device) => device.expiresAt === null ? device.kind === 'windows' : device.expiresAt > Date.now();
  const invitations = new Map<string, number>();
  const renewals = new Map<string, { nonce: string; until: number }>();
  function pruneInvitations() {
    const now = Date.now();
    for (const [digest, until] of invitations) if (until <= now) invitations.delete(digest);
  }
  function openWindows() {
    const network = networkFor(config.address);
    if (!network || !status().enabled) throw new HttpError(409, 'Enable device sharing first.');
    stopWindows();
    return windows.arm();
  }
  const origin = () => config.address ? `https://${config.address}:${port}` : '';
  const browserName = () => browser?.hostname ?? certificate?.hostname;
  const browserOrigin = () => browserName() ? `https://${browserName()}:${port}` : origin();
  const networkFor = (address: string) => privateAddress(address) ? networks().find(network => network.address === address) : undefined;
  let queue = Promise.resolve();
  let browser: BrowserAddress | undefined, browserError = '';
  let monitor: ReturnType<typeof setInterval> | undefined;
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
          return typeof d.id === 'string' && typeof d.name === 'string'
            && (typeof d.expiresAt === 'number' || d.expiresAt === null && d.kind === 'windows')
            && typeof d.digest === 'string' && /^[a-f0-9]{64}$/.test(d.digest);
        });
        const network = own(value.network);
        config = { address: value.address, enabled: value.enabled, database: value.database, devices,
          ...(typeof value.workspace === 'string' && value.workspace ? { workspace: value.workspace } : {}),
          ...(typeof network.name === 'string' && typeof network.networkAddress === 'string' && typeof network.netmask === 'string'
            ? { network: { name: network.name, networkAddress: network.networkAddress, netmask: network.netmask } } : {}) };
        if (config.database !== database || !database) {
          config = { ...config, enabled: false, devices: [], workspace: database };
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

  const workspaceIdentity = () => config.database === database && config.workspace ? config.workspace : database;
  function keepTrustForCopy(destination: string) {
    if (!destination || !database || config.database !== database || !config.address) return undefined;
    const previous = config;
    save({ ...config, database: destination, workspace: workspaceIdentity() });
    return () => save(previous);
  }

  function status(): DeviceSettings {
    const available = networks().filter(network => privateAddress(network.address));
    const attached = available.some(network => network.address === config.address);
    pruneInvitations();
    return {
      configured: !!config.address, enabled: config.enabled && !!listener && attached, address: config.address,
      browserOrigin: config.enabled && listener && attached ? browserOrigin() : '', browserError,
      browserNeedsTrust: !browser,
      browserLinkPending: invitations.size > 0,
      networks: available.map(({ name, address }) => ({ name, address })),
      error: error || (config.enabled && !attached ? 'This Mac has a different local network address. Choose the current address and enable sharing again.' : ''),
      devices: config.devices.filter(device => active(device) || !!device.key).map(({ id, name, kind }) => ({ id, name, ...kind ? { kind } : {} })),
    };
  }

  async function stopListening() {
    stopAdvertising?.(); stopAdvertising = undefined;
    stopBrowserName?.(); stopBrowserName = undefined;
    const previous = listener;
    listener = undefined; certificate = undefined;
    await previous?.close();
  }

  async function start(host: OpenSharing) {
    if (config.enabled && !listener && !stopping && networkFor(config.address)) {
      try { certificate = await currentCertificate(profile, config.address); }
      catch {
        error = 'Could not prepare the NorthStar network certificate.';
        return status();
      }
      refreshBrowser();
      try {
        const localTls = certificate.hostname
          ? createSecureContext({ key: certificate.key, cert: certificate.cert, minVersion: 'TLSv1.2' })
          : undefined;
        listener = await host({ address: config.address, tls: { key: certificate.key, cert: certificate.cert,
          SNICallback: (name, callback) => {
            const requested = name.toLowerCase();
            callback(null, requested === browser?.hostname ? browser.tls : requested === certificate?.hostname ? localTls : undefined);
          } } });
      }
      catch { error = 'The device sharing port is in use or could not open.'; }
      const network = networkFor(config.address);
      if (listener && network) {
        error = '';
        if (process.platform === 'darwin') {
          stopAdvertising = advertiseWindows(network, () => !!listener && !stopping);
          if (certificate.hostname) {
            const publisher = spawn('/usr/bin/dns-sd',
              ['-P', certificate.hostname.split('.')[0]!, '_focusflow._tcp', 'local', String(port), certificate.hostname, network.address],
              { stdio: 'ignore' });
            publisher.on('error', () => { error = 'Could not publish the local browser address.'; });
            publisher.on('exit', () => {
              if (stopBrowserName) error = 'Could not publish the local browser address.';
            });
            stopBrowserName = () => {
              publisher.removeAllListeners('exit');
              publisher.kill();
            };
          }
        }
      }
    }
    return status();
  }

  function watch(host: OpenSharing) {
    const reconcile = () => {
      const next = queue.then(async () => {
        if (!config.enabled || stopping) return;
        const current = networkFor(config.address);
        if (current && !config.network) {
          save({ ...config, network: { name: current.name, networkAddress: current.address, netmask: current.netmask } });
        }
        if (current) { await start(host); return; }
        const policy = config.network;
        const matching = policy && networks().filter(network => network.name === policy.name &&
          network.netmask === policy.netmask && onSharingNetwork({ ...policy, address: policy.networkAddress }, network.address));
        await stopListening();
        stopWindows();
        if (matching && matching.length === 1) {
          save({ ...config, address: matching[0]!.address });
          await start(host);
        }
      });
      queue = next.catch(() => { error = 'Could not update the local network connection.'; });
      return queue;
    };
    monitor ??= setInterval(() => void reconcile(), 4000);
    monitor.unref();
    return reconcile();
  }

  function refreshBrowser() {
    const previous = browser?.hostname;
    browserError = '';
    try { browser = browserAddress(profile); }
    catch {
      browser = undefined;
      browserError = 'Check the Mac browser address and its HTTPS certificate.';
    }
    if (previous !== browser?.hostname) invitations.clear();
    return status();
  }

  function configure(input: unknown, host: OpenSharing) {
    const value = own(input);
    const change = queue.then(async () => {
      if (stopping) throw new HttpError(503, 'The host is closing.');
      if (value.enabled === false) {
        if (config.address) save({ ...config, enabled: false, devices: value.forget === true ? [] : config.devices });
        invitations.clear(); renewals.clear(); stopWindows();
        await stopListening();
        error = '';
        return status();
      }
      const address = typeof value.address === 'string' ? value.address.trim() : '';
      const network = networkFor(address);
      if (value.enabled !== true || !network) throw new HttpError(400, "Choose an address from this Mac's local network.");
      if (!database) throw new HttpError(409, 'The host database is unavailable.');
      const sameBinding = config.enabled && address === config.address && config.database === database;
      if (!sameBinding) {
        await stopListening();
        invitations.clear(); stopWindows();
      }
      save({ address, enabled: true, database, devices: config.database === database ? config.devices : [], workspace: workspaceIdentity(),
        network: { name: network.name, networkAddress: network.address, netmask: network.netmask } });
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
    renewals.delete(id);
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
    if (typeof socket.servername === 'string') {
      const name = socket.servername.toLowerCase();
      if (name === browser?.hostname || name === certificate?.hostname) return `https://${name}:${port}`;
    }
    return upstream;
  }

  function device(request: IncomingMessage) {
    const token = request.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(DEVICE_COOKIE + '='))?.slice(DEVICE_COOKIE.length + 1);
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    const digest = hash(token);
    return config.enabled && !stopping ? config.devices.find(entry => entry.digest === digest && active(entry)) : undefined;
  }

  function browserLink() {
    const address = status().browserOrigin;
    if (!address) throw new HttpError(409, 'Set up the Mac browser address first.');
    pruneInvitations();
    if (invitations.size >= MAX_INVITATIONS) throw new HttpError(429, 'Wait for an unused link to expire.');
    const secret = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + PAIR_TIME;
    invitations.set(hash(secret), expiresAt);
    return { link: `${address}/#pair=${secret}`, expiresAt };
  }

  function setBrowserSession(response: ServerResponse, token: string) {
    response.setHeader('Set-Cookie', `${DEVICE_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TIME / 1000}`);
  }

  function browserKey(input: unknown): string | undefined {
    if (input === undefined) return undefined;
    if (typeof input !== 'string' || !/^[A-Za-z0-9_-]{70,160}$/.test(input)) throw new HttpError(400, 'Invalid browser key.');
    try {
      const key = createPublicKey({ key: Buffer.from(input, 'base64url'), format: 'der', type: 'spki' });
      if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1') return input;
    } catch { /* Refuse invalid public keys. */ }
    throw new HttpError(400, 'Invalid browser key.');
  }

  function pairBrowser(input: unknown, response: ServerResponse) {
    const { secret, name, key, id } = own(input);
    pruneInvitations();
    const digest = typeof secret === 'string' && /^[A-Za-z0-9_-]{43}$/.test(secret) ? hash(secret) : '';
    if (!invitations.has(digest)) {
      throw new HttpError(403, 'Ask the Mac for a new browser link.');
    }
    const publicKey = browserKey(key);
    if (publicKey && (typeof id !== 'string' || !DEVICE_ID.test(id) || config.devices.some(device => device.id === id))) {
      throw new HttpError(400, 'Invalid browser device identity.');
    }
    const deviceId = typeof id === 'string' && publicKey ? id : randomUUID();
    const token = enroll(typeof name === 'string' && name.trim() && name.length <= 60 ? name : 'Browser', 'browser', publicKey, deviceId);
    invitations.delete(digest);
    setBrowserSession(response, token);
    return { paired: true, deviceId };
  }

  function renewBrowser(input: unknown, response: ServerResponse) {
    const { id, signature } = own(input);
    const entry = typeof id === 'string' && config.devices.find(device => device.id === id && device.kind === 'browser' && device.key);
    if (!entry || !entry.key) throw new HttpError(401, 'Ask the Mac for a new browser link.');
    if (signature === undefined) {
      const active = renewals.get(entry.id);
      if (active && active.until > Date.now()) return { nonce: active.nonce };
      const nonce = randomBytes(32).toString('base64url');
      renewals.set(entry.id, { nonce, until: Date.now() + 60_000 });
      return { nonce };
    }
    const challenge = renewals.get(entry.id);
    if (!challenge || challenge.until <= Date.now() || typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) {
      throw new HttpError(401, 'Could not renew the device session.');
    }
    const payload = JSON.stringify(['FocusFlow browser session 1', browserOrigin(), entry.id, challenge.nonce]);
    const key = createPublicKey({ key: Buffer.from(entry.key, 'base64url'), format: 'der', type: 'spki' });
    if (!verify('sha256', Buffer.from(payload), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))) {
      throw new HttpError(401, 'Could not renew the device session.');
    }
    const token = randomBytes(32).toString('base64url');
    save({ ...config, devices: config.devices.map(item => item.id === entry.id
      ? { ...item, digest: hash(token), expiresAt: Date.now() + SESSION_TIME } : item) });
    renewals.delete(entry.id);
    setBrowserSession(response, token);
    return { paired: true };
  }

  function enroll(name: string, kind: NonNullable<Device['kind']>, key?: string, id: string = randomUUID()) {
    const devices = config.devices.filter(device => active(device) || !!device.key);
    if (devices.length >= MAX_DEVICES) throw new HttpError(409, 'Remove an unused device on the Mac.');
    const token = randomBytes(32).toString('base64url');
    save({ ...config, devices: [...devices, { id, name: name.trim(), digest: hash(token), kind,
      expiresAt: kind === 'windows' ? null : Date.now() + SESSION_TIME, ...(key ? { key } : {}) }] });
    return token;
  }

  async function close() {
    stopping = true;
    clearInterval(monitor);
    await queue;
    stopWindows();
    await stopListening();
  }

  return { start: watch, configure, status, revoke, originFor, isBrowserOrigin: (value: string) => value === browserOrigin(), device, browserLink, pairBrowser, renewBrowser, refreshBrowser, workspaceIdentity, keepTrustForCopy,
    publicCertificate, windows, openWindows, beginWindows, stopWindows, close };
}
