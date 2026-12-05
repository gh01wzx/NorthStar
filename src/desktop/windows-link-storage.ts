import { safeStorage } from 'electron';
import { existsSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError } from '../http/request.ts';
import type { WindowsLinkStorage } from '../workspace/windows-client.ts';

export function windowsLinkStorage(profile: string): WindowsLinkStorage {
  const path = join(profile, 'windows-link.bin');
  return {
    exists: () => existsSync(path),
    async load() {
      const saved = await readFile(path);
      const { result } = await safeStorage.decryptStringAsync(saved);
      return JSON.parse(result) as unknown;
    },
    async save(link) {
      try {
        if (!link) { await rm(path, { force: true }); return; }
        if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('WINDOWS_STORAGE_UNAVAILABLE');
        const data = await safeStorage.encryptStringAsync(JSON.stringify(link));
        await writeFile(path + '.tmp', data, { mode: 0o600 });
        await rename(path + '.tmp', path);
      } catch { throw new HttpError(500, 'Could not save the Mac connection in Windows protected storage.'); }
    },
  };
}
