import { createHash, X509Certificate, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { privateAddress } from './device-network.ts';

const run = promisify(execFile);
const openssl = process.platform === 'darwin' ? '/usr/bin/openssl' : 'openssl';
const common = '[req]\ndistinguished_name = name\n[name]\n';
const authority = common + '[authority]\nbasicConstraints = critical, CA:TRUE, pathlen:0\nkeyUsage = critical, keyCertSign, cRLSign\nsubjectKeyIdentifier = hash\n';

async function command(directory: string, ...args: string[]) {
  await run(openssl, args, { cwd: directory, timeout: 15_000, windowsHide: true });
}

export interface SharingCertificate {
  key: Buffer;
  cert: Buffer;
  publicCertificate: Buffer;
  fingerprint: string;
}

export async function sharingCertificate(profile: string, address: string): Promise<SharingCertificate> {
  if (!privateAddress(address)) throw new Error('INVALID_SHARING_ADDRESS');
  const directory = join(profile, 'device-certificate');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const installed = join(directory, 'authority');
  const scratch = await mkdtemp(join(directory, 'prepare-'));
  try {
    let root = await readFile(join(installed, 'root.pem')).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!root) {
      const unpublished = join(scratch, 'authority');
      await mkdir(unpublished, { mode: 0o700 });
      await writeFile(join(unpublished, 'key.pem'), '', { mode: 0o600, flag: 'wx' });
      await writeFile(join(unpublished, 'root.cnf'), authority, { mode: 0o600, flag: 'wx' });
      const suffix = randomBytes(4).toString('hex');
      await command(unpublished, 'req', '-new', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '3650',
        '-config', 'root.cnf', '-extensions', 'authority', '-subj', '/CN=FocusFlow Local Network ' + suffix,
        '-keyout', 'key.pem', '-out', 'root.pem');
      root = await readFile(join(unpublished, 'root.pem'));
      // Publish both parts of the authority together. An interrupted generation stays private.
      await rename(unpublished, installed);
    }
    const publicRoot = new X509Certificate(root);
    const expiry = Date.parse(publicRoot.validTo);
    const days = Math.min(365, Math.floor((expiry - Date.now()) / 86_400_000));
    if (!publicRoot.ca || !publicRoot.verify(publicRoot.publicKey) || days < 1) throw new Error('INVALID_SHARING_AUTHORITY');
    const leaf = common + '[server]\nbasicConstraints = critical, CA:FALSE\nkeyUsage = critical, digitalSignature, keyEncipherment\n'
      + 'extendedKeyUsage = serverAuth\nauthorityKeyIdentifier = keyid:always\nsubjectAltName = IP:' + address + '\n';
    await writeFile(join(scratch, 'leaf.cnf'), leaf, { mode: 0o600, flag: 'wx' });
    await writeFile(join(scratch, 'leaf.key'), '', { mode: 0o600, flag: 'wx' });
    await command(scratch, 'req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-config', 'leaf.cnf', '-subj',
      '/CN=FocusFlow', '-keyout', 'leaf.key', '-out', 'leaf.csr');
    await command(scratch, 'x509', '-req', '-in', 'leaf.csr', '-CA', join(installed, 'root.pem'), '-CAkey', join(installed, 'key.pem'),
      '-set_serial', '0x' + randomBytes(16).toString('hex'), '-days', String(days), '-sha256', '-extfile', 'leaf.cnf',
      '-extensions', 'server', '-out', 'leaf.pem');
    const [key, cert] = await Promise.all([readFile(join(scratch, 'leaf.key')), readFile(join(scratch, 'leaf.pem'))]);
    const server = new X509Certificate(cert);
    if (!server.checkIP(address) || !server.verify(publicRoot.publicKey)) throw new Error('INVALID_SHARING_LEAF');
    return { key, cert, publicCertificate: publicRoot.raw, fingerprint: publicRoot.fingerprint256 };
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

// The profile carries only the public root. Apple presents the installation and trust prompts.
export function appleCertificateProfile(publicCertificate: Buffer): Buffer {
  function id(purpose: string) {
    const bytes = createHash('sha256').update(purpose).update(publicCertificate).digest().subarray(0, 16);
    bytes[6] = (bytes[6]! & 0x0f) | 0x80;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = bytes.toString('hex');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-').toUpperCase();
  }
  const certificateId = id('certificate'), profileId = id('profile');
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>focusflow.local.${profileId}</string>
  <key>PayloadUUID</key><string>${profileId}</string>
  <key>PayloadDisplayName</key><string>FocusFlow Local Network</string>
  <key>PayloadContent</key><array><dict>
    <key>PayloadType</key><string>com.apple.security.root</string>
    <key>PayloadVersion</key><integer>1</integer>
    <key>PayloadIdentifier</key><string>focusflow.local.${profileId}.certificate</string>
    <key>PayloadUUID</key><string>${certificateId}</string>
    <key>PayloadDisplayName</key><string>FocusFlow Local Network Certificate</string>
    <key>PayloadCertificateFileName</key><string>FocusFlow-Local-Network.cer</string>
    <key>PayloadContent</key><data>${publicCertificate.toString('base64')}</data>
  </dict></array>
</dict></plist>
`);
}
