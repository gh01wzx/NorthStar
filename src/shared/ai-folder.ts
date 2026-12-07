// A folder of files for an AI tool the owner runs. Empty folder means the feature is off.
export interface AiFolderStatus { folder: string; hideTitles: boolean; written: string | null; canChoose: boolean; canReveal: boolean; error?: string }

export function parseAiFolder(value: unknown): AiFolderStatus {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  if (typeof record.folder !== 'string' || typeof record.hideTitles !== 'boolean' || (record.written !== null && typeof record.written !== 'string')
    || typeof record.canChoose !== 'boolean' || typeof record.canReveal !== 'boolean' || record.error !== undefined && typeof record.error !== 'string') throw new Error('Could not read the AI folder settings.');
  return record as unknown as AiFolderStatus;
}
