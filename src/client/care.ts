import { jsonOptions, requestJson } from './request.ts';
import { parseCareStatus, parseDataImport, parseDataMove } from '../shared/care.ts';
import type { BackupMode, DataImport, DataMove, DataMoveMode } from '../shared/care.ts';

async function request(path: string, body?: unknown): Promise<unknown> {
  const payload = await requestJson(fetch, '/api/care' + path, jsonOptions(body, { cache: 'no-store' }), 'Could not reach the local service.', null);
  return payload;
}

export const readCare = async () => parseCareStatus(await request(''));
export const backupNow = async () => parseCareStatus(await request('/backup', {}));
export const chooseBackupFolder = async () => parseCareStatus(await request('/choose-folder', {}));
export const clearBackupFolder = async () => parseCareStatus(await request('/clear-folder', {}));
export const saveCarePreferences = async (change: { loginItem?: boolean; reminders?: boolean; backupMode?: BackupMode }) =>
  parseCareStatus(await request('/preferences', change));
// Deletes the API keys and the Codex sign-in that earlier versions saved.
export const removeSavedKeys = async () => parseCareStatus(await request('/remove-keys', {}));
export const revealData = async () => parseCareStatus(await request('/reveal-data', {}));
export const chooseDataFolder = async () => parseDataMove(await request('/data-choose', {}));
export const defaultDataFolder = async () => parseDataMove(await request('/data-default', {}));
export async function moveData(move: DataMove, mode: DataMoveMode): Promise<void> {
  await request('/data-move', { confirmation: move.confirmation, mode });
}
export const chooseImport = async () => parseDataImport(await request('/import-choose', {}));
export async function importData(chosen: DataImport): Promise<void> {
  await request('/import', { confirmation: chosen.confirmation });
}
export async function cancelImport(chosen: DataImport): Promise<void> {
  await request('/import-cancel', { confirmation: chosen.confirmation });
}
// The written files; empty when the save dialog was closed without a choice.
export async function exportData(format: 'json' | 'csv' | 'file'): Promise<string[]> {
  const result = await request('/export', { format });
  const files = result && typeof result === 'object' && 'files' in result ? result.files : null;
  if (!Array.isArray(files) || !files.every(file => typeof file === 'string')) throw new Error('Could not read the export result.');
  return files;
}
