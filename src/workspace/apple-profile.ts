import { X509Certificate, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Share the public certificate through the Mac share sheet. The private key stays on the Mac.
export async function writeAppleProfile(directory: string, certificate: Buffer) {
  const root = new X509Certificate(certificate);
  if (!root.ca) throw new Error('INVALID_APPLE_ROOT');
  const id = 'app.focusflow.local-network.' + root.fingerprint256.replaceAll(':', '').toLowerCase();
  const path = join(directory, 'FocusFlow-Local-Network.mobileconfig');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadDisplayName</key><string>FocusFlow Local Network</string>
  <key>PayloadIdentifier</key><string>${id}</string>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadUUID</key><string>${randomUUID()}</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key><string>FocusFlow.cer</string>
      <key>PayloadContent</key><data>${root.raw.toString('base64')}</data>
      <key>PayloadDisplayName</key><string>FocusFlow Local Network Certificate</string>
      <key>PayloadIdentifier</key><string>${id}.certificate</string>
      <key>PayloadType</key><string>com.apple.security.root</string>
      <key>PayloadUUID</key><string>${randomUUID()}</string>
      <key>PayloadVersion</key><integer>1</integer>
    </dict>
  </array>
</dict>
</plist>
`;
  await writeFile(path, xml, { mode: 0o600 });
  return path;
}
