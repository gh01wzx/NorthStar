import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../http/request.ts';

const VALID_SECRET = /^[a-f0-9]{64}$/;
const lifetime = 120_000;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export const pairingSecret = () => randomBytes(32).toString('hex');
export const pairingCommitment = (nonce: string) => digest('FocusFlow Windows nonce v1 ' + nonce);
export function matchingNumber(fingerprint: string, id: string, nonce: string, challenge: string) {
  const bytes = createHash('sha256').update(JSON.stringify(['FocusFlow Windows match v1', fingerprint, id, nonce, challenge])).digest();
  return String(bytes.readUInt32BE() % 100_000_000).padStart(8, '0');
}
const object = (input: unknown) => input && typeof input === 'object' ? input as Record<string, unknown> : {};

export function createWindowsPair(allowDevice: (name: string) => string) {
  let until = 0;
  let attempt: {
    id: string; name: string; commitment: string; challenge: string; fingerprint: string;
    reviewed: boolean; code: string; token?: string;
  } | undefined;

  function status() {
    if (Date.now() >= until) return { open: false, name: '', code: '', approved: false, paired: false };
    return { open: true, name: attempt?.code ? attempt.name : '', code: attempt?.code ?? '',
      approved: attempt?.reviewed ?? false, paired: !!attempt?.token };
  }

  function arm() { until = Date.now() + lifetime; attempt = undefined; return status(); }
  function close() { until = 0; attempt = undefined; return status(); }

  function requireOpen() {
    if (!status().open) throw new HttpError(409, 'On the Mac, open Connect a Windows PC first.');
  }

  function begin(input: unknown, fingerprint: string) {
    requireOpen();
    if (attempt) throw new HttpError(409, 'This Mac already has a pairing request. Start again on the Mac.');
    const { name, commitment } = object(input);
    if (typeof name !== 'string' || !name.trim() || name.length > 60 || typeof commitment !== 'string' || !VALID_SECRET.test(commitment)) {
      throw new HttpError(400, 'Invalid Windows pairing request.');
    }
    const id = randomUUID(), challenge = pairingSecret();
    attempt = { id, name: name.trim(), commitment, challenge, fingerprint, code: '', reviewed: false };
    return { id, challenge };
  }

  function prove(input: unknown) {
    requireOpen();
    const { id, nonce } = object(input);
    if (!attempt || attempt.id !== id || typeof nonce !== 'string' || !VALID_SECRET.test(nonce)
      || !timingSafeEqual(Buffer.from(pairingCommitment(nonce)), Buffer.from(attempt.commitment))) {
      throw new HttpError(403, 'Invalid Windows pairing request.');
    }
    return { attempt, nonce };
  }

  function show(input: unknown) {
    const { attempt, nonce } = prove(input);
    attempt.code = matchingNumber(attempt.fingerprint, attempt.id, nonce, attempt.challenge);
    return { ready: true };
  }

  function approve() {
    requireOpen();
    if (!attempt?.code) throw new HttpError(409, 'Wait until both computers show a number.');
    attempt.reviewed = true;
    return status();
  }

  function claim(input: unknown) {
    const { attempt } = prove(input);
    if (!attempt.reviewed) throw new HttpError(409, 'Click Allow on the Mac first.');
    // A retry after a lost reply receives the same authorization.
    attempt.token ??= allowDevice(attempt.name);
    return { token: attempt.token };
  }

  return { status, arm, close, requireOpen, begin, show, approve, claim };
}
