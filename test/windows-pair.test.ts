import assert from 'node:assert/strict';
import test from 'node:test';
import { createWindowsPair, matchingNumber, pairingCommitment, pairingSecret } from '../src/workspace/windows-pair.ts';
import { createWindowsClient } from '../src/workspace/windows-client.ts';

const root = '01:02:03';

test('Windows pairing commits to the secret before the Mac challenge and grants one session only after approval', () => {
  const granted: string[] = [];
  const host = createWindowsPair(name => { granted.push(name); return 'test-token'; });
  const nonce = pairingSecret();
  assert.throws(() => host.begin({ name: 'Windows', commitment: pairingCommitment(nonce) }, root), /Connect a Windows PC/);
  host.arm();
  const { id, challenge } = host.begin({ name: 'Windows', commitment: pairingCommitment(nonce) }, root);
  assert.throws(() => host.begin({ name: 'Other', commitment: pairingCommitment(pairingSecret()) }, root), /already has a pairing request/);
  assert.throws(() => host.show({ id, nonce: pairingSecret() }), /Invalid Windows pairing request/);
  assert.throws(() => host.approve(), /Wait until both computers/);
  assert.throws(() => host.claim({ id, nonce }), /Click Allow on the Mac first/);
  assert.deepEqual(granted, []);

  host.show({ id, nonce });
  assert.match(host.status().code, /^\d{8}$/);
  assert.equal(host.status().code, matchingNumber(root, id, nonce, challenge));
  host.approve();
  assert.deepEqual(granted, []);
  assert.throws(() => host.claim({ id, nonce: pairingSecret() }), /Invalid Windows pairing request/);
  assert.deepEqual(host.claim({ id, nonce }), { token: 'test-token' });
  assert.deepEqual(host.claim({ id, nonce }), { token: 'test-token' });
  assert.deepEqual(granted, ['Windows']);
  assert.equal(host.status().paired, true);
  host.close();
  assert.throws(() => host.claim({ id, nonce }), /Connect a Windows PC/);
});

test('Windows numbers depend on the identity and both contributions', () => {
  const nonce = 'a'.repeat(64), challenge = 'b'.repeat(64), id = '32c8aaf5-1eb6-4ed2-a502-fc4ec51d08cd';
  const code = matchingNumber(root, id, nonce, challenge);
  assert.notEqual(code, matchingNumber('01:02:04', id, nonce, challenge));
  assert.notEqual(code, matchingNumber(root, id, 'c'.repeat(64), challenge));
  assert.notEqual(code, matchingNumber(root, id, nonce, 'd'.repeat(64)));
});

test('disconnect replaces the unreadable Windows link with a persistent disconnected state', async () => {
  let saved: unknown;
  const storage = {
    exists: () => true,
    async load() { if (!saved) throw new Error('Windows key is not available'); return saved; },
    async save(value: unknown) { saved = value; },
  };
  const client = await createWindowsClient(storage);
  assert.deepEqual(client.status(), { configured: true, disconnected: false, address: '' });
  await assert.rejects(() => client.forward('/api/tasks', undefined, {}), /could not read the saved Mac connection/);
  const disconnected = { configured: false, disconnected: true, address: '' };
  assert.deepEqual(await client.pair('disconnect', {}), disconnected);
  assert.deepEqual(saved, { disconnected: true });
  assert.deepEqual((await createWindowsClient(storage)).status(), disconnected);
});

// A public test root whose private key was discarded. The client checks only that it is a self-signed authority.
const TEST_ROOT = 'MIIBpDCCAUmgAwIBAgIUdl6zBjbmC4QEbLl9km6QgHB7QoYwCgYIKoZIzj0EAwIwHjEcMBoGA1UEAwwTTm9ydGhTdGFyIHRlc3Qgcm9vdDAgFw0yNjEyMDgyMjA2MTlaGA8yMTI2MTExNDIyMDYxOVowHjEcMBoGA1UEAwwTTm9ydGhTdGFyIHRlc3Qgcm9vdDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABB9lcFnkoRyl5fJowf59JUeaIun9/1iLpfySluq7c4SzAKPK07IUvnUZpySH5CqjhtmPQ0F8Ylp+9kxJc3dEtS+jYzBhMB0GA1UdDgQWBBTQPKBBsDYYxjhPPUp/GmLgkMe6lzAfBgNVHSMEGDAWgBTQPKBBsDYYxjhPPUp/GmLgkMe6lzAPBgNVHRMBAf8EBTADAQH/MA4GA1UdDwEB/wQEAwICBDAKBggqhkjOPQQDAgNJADBGAiEAuFuYwTidehBoXhjF3VxP1btEdEya6Fb5u5AiD7TFjUsCIQCNbUC2cwDjej1zxuOgxhnvty+ed86sH76BW369rIeWzQ==';

test('stopping the Windows client ends a waiting request to the Mac at once and sends no more', async () => {
  const storage = { exists: () => true, load: async () => ({ address: '192.168.20.30', root: TEST_ROOT, token: 'a'.repeat(43) }), save: async () => {} };
  let requests = 0, searches = 0;
  const client = await createWindowsClient(storage, () => true, async () => { searches++; return []; },
    (_address, _path, _input, _root, _token, _extra, _port, signal) => new Promise<never>((_resolve, reject) => {
      requests++;
      // A Mac that never answers: only the stop ends this request.
      signal?.addEventListener('abort', () => { reject(new Error('aborted')); }, { once: true });
    }));
  assert.equal(client.status().configured, true);
  const waiting = client.forward('/api/windows-replica/request', undefined, {});
  client.stop();
  await assert.rejects(waiting, /The Mac is unreachable/);
  await assert.rejects(client.forward('/api/windows-replica/-', undefined, {}), /The Mac is unreachable/);
  assert.equal(requests, 1);
  assert.equal(searches, 0);
});
