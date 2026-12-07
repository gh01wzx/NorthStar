import { safeStorage } from 'electron';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError } from '../http/request.ts';
import type { WindowsLinkStorage } from '../workspace/windows-client.ts';

export function windowsLinkStorage(profile: string): WindowsLinkStorage {
  const path = join(profile, 'windows-link.bin');
  const disconnected = Buffer.from('FOCUSFLOW_DISCONNECTED_V1');
  const copy = Buffer.from('FOCUSFLOW_SAVED_COPY_V1');
  const standalone = Buffer.from('FOCUSFLOW_STANDALONE_V1');
  return {
    exists: () => existsSync(path),
    async load() {
      const saved = await readFile(path);
      if (saved.equals(disconnected)) return { disconnected: true };
      if (saved.equals(standalone)) return { standalone: true };
      if (saved.equals(copy)) return { disconnected: true, savedCopy: true };
      const { result } = await safeStorage.decryptStringAsync(saved);
      return JSON.parse(result) as unknown;
    },
    async save(link) {
      try {
        if ('standalone' in link) {
          await writeFile(path + '.tmp', standalone, { mode: 0o600 });
          await rename(path + '.tmp', path);
          return;
        }
        if (!('disconnected' in link) && !await safeStorage.isAsyncEncryptionAvailable()) throw new Error('WINDOWS_STORAGE_UNAVAILABLE');
        const data = 'disconnected' in link ? (link.savedCopy ? copy : disconnected) : await safeStorage.encryptStringAsync(JSON.stringify(link));
        await writeFile(path + '.tmp', data, { mode: 0o600 });
        await rename(path + '.tmp', path);
      } catch { throw new HttpError(500, 'Could not save the Mac connection in Windows protected storage.'); }
    },
  };
}
