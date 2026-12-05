import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSecureContext, getCACertificates, type SecureContext } from 'node:tls';

export type BrowserAddress = { hostname: string; tls: SecureContext };

// The browser also validates the certificate against its own trust store on every connection.
export function readBrowserAddress(profile: string): BrowserAddress | undefined {
  const directory = join(profile, 'browser-https');
  let hostname: string;
  try { hostname = readFileSync(join(directory, 'hostname.txt'), 'utf8').trim().toLowerCase(); }
  catch (failure) {
    if (failure instanceof Error && 'code' in failure && failure.code === 'ENOENT') return undefined;
    throw failure;
  }
  if (hostname.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(hostname)) {
    throw new Error('INVALID_BROWSER_HOSTNAME');
  }
  const cert = readFileSync(join(directory, 'fullchain.pem'), 'utf8');
  const key = readFileSync(join(directory, 'privkey.pem'));
  const certificates = (cert.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).map(value => new X509Certificate(value));
  const leaf = certificates[0];
  const valid = (value: X509Certificate) => value.validFromDate.getTime() <= Date.now() && Date.now() <= value.validToDate.getTime();
  const issuedBy = (value: X509Certificate, issuer: X509Certificate) => issuer.ca && valid(issuer)
    && value.checkIssued(issuer) && value.verify(issuer.publicKey);
  if (!leaf || leaf.ca || leaf.checkIssued(leaf) || !valid(leaf) || !leaf.checkHost(hostname, { subject: 'never' })
    || certificates.slice(1).some((value, index) => !issuedBy(certificates[index]!, value))) {
    throw new Error('INVALID_BROWSER_CERTIFICATE');
  }
  const end = certificates.at(-1)!;
  if (!getCACertificates('bundled').some(value => issuedBy(end, new X509Certificate(value)))) {
    throw new Error('UNTRUSTED_BROWSER_CERTIFICATE');
  }
  return { hostname, tls: createSecureContext({ key, cert, minVersion: 'TLSv1.2' }) };
}
