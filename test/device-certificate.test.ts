import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { duplexPair } from 'node:stream';
import { connect, createSecureContext, TLSSocket } from 'node:tls';
import test from 'node:test';
import { appleCertificateProfile, sharingCertificate } from '../src/workspace/device-certificate.ts';
import { onSharingNetwork, privateAddress } from '../src/workspace/device-network.ts';

const mac = process.platform === 'darwin';
const address = '192.168.20.30';

test('the shared listener accepts only peers in a selected private IPv4 network', () => {
  const network = { name: 'en0', address, netmask: '255.255.255.0' };
  assert.equal(onSharingNetwork(network, '192.168.20.1'), true);
  for (const peer of ['192.168.21.1', '127.0.0.1', '169.254.1.2', '8.8.8.8', '::ffff:192.168.20.1']) {
    assert.equal(onSharingNetwork(network, peer), false, peer);
  }
  assert.equal(onSharingNetwork({ ...network, netmask: '0.0.0.0' }, '192.168.20.1'), false);
  assert.equal(privateAddress('172.16.0.1'), true);
  assert.equal(privateAddress('172.32.0.1'), false);
});

test('macOS creates a reusable root and an IP-matched HTTPS certificate; only its public root is exported', { skip: !mac }, async context => {
  const directory = await mkdtemp(join(tmpdir(), 'focusflow-network-certificate-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const material = await sharingCertificate(directory, address);
  const root = new X509Certificate(material.publicCertificate);
  const leaf = new X509Certificate(material.cert);
  assert.ok(root.ca);
  assert.equal(leaf.ca, false);
  assert.ok(leaf.verify(root.publicKey));
  assert.equal(leaf.checkIP(address), address);
  assert.equal(leaf.checkIP('192.168.20.31'), undefined);
  assert.ok(Date.parse(leaf.validTo) - Date.now() <= 365 * 86_400_000);
  assert.equal(material.fingerprint, root.fingerprint256);
  assert.equal((await stat(join(directory, 'device-certificate', 'authority', 'key.pem'))).mode & 0o777, 0o600);
  const profile = appleCertificateProfile(material.publicCertificate);
  const payloadType = execFileSync('/usr/bin/plutil', ['-extract', 'PayloadContent.0.PayloadType', 'raw', '-o', '-', '-'],
    { input: profile, encoding: 'utf8' });
  assert.equal(payloadType.trim(), 'com.apple.security.root');
  assert.ok(profile.toString().includes(material.publicCertificate.toString('base64')));
  assert.ok(!profile.toString().includes('PRIVATE KEY'));

  const moved = await sharingCertificate(directory, '192.168.20.31');
  assert.equal(moved.fingerprint, material.fingerprint);
  assert.equal(new X509Certificate(moved.cert).checkIP('192.168.20.31'), '192.168.20.31');
  await assert.rejects(sharingCertificate(directory, '203.0.113.10'), /INVALID_SHARING_ADDRESS/);

  // Exercise real TLS and Node's normal certificate verification over paired in-memory streams.
  const serverContext = createSecureContext({ key: material.key, cert: material.cert, minVersion: 'TLSv1.2' });
  async function handshake(host: string, ca?: string) {
    const [peer, hostStream] = duplexPair();
    const secure = new TLSSocket(hostStream, { isServer: true, secureContext: serverContext });
    const browser = connect({ socket: peer, host, ...(ca ? { ca } : {}) });
    try {
      await new Promise<void>((resolve, reject) => {
        secure.on('error', reject);
        browser.once('error', reject);
        browser.once('secureConnect', resolve);
      });
      assert.ok(browser.authorized);
    } finally { browser.destroy(); secure.destroy(); }
  }

  await handshake(address, root.toString());
  await assert.rejects(handshake(address), /verify|issuer/i);
  await assert.rejects(handshake('192.168.20.31', root.toString()), /does not match/i);
});
