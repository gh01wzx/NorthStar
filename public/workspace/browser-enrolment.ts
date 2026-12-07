import { pairBrowser, renewBrowser } from '../../src/client/devices.ts';

type Enrolment = { deviceId: string; key: CryptoKey };

function storage(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('focusflow-device-enrolment', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('device');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function read(slot = 'enrolment'): Promise<Enrolment | undefined> {
  const db = await storage();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('device').objectStore('device').get(slot);
      request.onsuccess = () => resolve(request.result as Enrolment | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

async function save(enrolment: Enrolment, slot = 'enrolment') {
  const db = await storage();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('device', 'readwrite');
      transaction.objectStore('device').put(enrolment, slot);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

function base64url(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function enrolBrowser(name: string, secret: string) {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const key = base64url(await crypto.subtle.exportKey('spki', keys.publicKey));
  const deviceId = crypto.randomUUID();
  // A lost claim response can be recovered by proving the original key.
  const candidate = { deviceId, key: keys.privateKey };
  await save(candidate, 'candidate');
  try {
    const reply = await pairBrowser(name, secret, key, deviceId);
    if (reply.deviceId !== deviceId) throw new Error('Could not pair this device.');
    await save(candidate);
  } catch (failure) {
    if (!await prove(candidate)) throw failure;
    await save(candidate);
  }
}

async function prove({ deviceId, key }: Enrolment) {
  try {
    const { nonce } = await renewBrowser(deviceId);
    if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(nonce)) return false;
    const payload = JSON.stringify(['FocusFlow browser session 1', location.origin, deviceId, nonce]);
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(payload));
    return (await renewBrowser(deviceId, base64url(signature))).paired === true;
  } catch { return false; }
}

let renewing: Promise<boolean> | undefined;
export function renewBrowserSession() {
  renewing ??= (async () => {
    const enrolment = await read();
    if (enrolment && await prove(enrolment)) return true;
    const candidate = await read('candidate');
    if (!candidate || candidate.deviceId === enrolment?.deviceId || !await prove(candidate)) return false;
    await save(candidate);
    return true;
  })().catch(() => false).finally(() => { renewing = undefined; });
  return renewing;
}
