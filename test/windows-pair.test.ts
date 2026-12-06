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
