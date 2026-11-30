// A folder of files for an AI tool the owner runs. Empty folder means the feature is off.
export interface AiFolderStatus { folder: string; hideTitles: boolean; written: string | null; canChoose: boolean; canReveal: boolean }
// Written by the interface, in the chosen language.
export interface AiTexts { ask: string; schema: string; pointer: string; reports: { month: string; text: string }[] }

export function parseAiFolder(value: unknown): AiFolderStatus {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  if (typeof record.folder !== 'string' || typeof record.hideTitles !== 'boolean' || (record.written !== null && typeof record.written !== 'string')
    || typeof record.canChoose !== 'boolean' || typeof record.canReveal !== 'boolean') throw new Error('Could not read the AI folder settings.');
  return record as unknown as AiFolderStatus;
}
