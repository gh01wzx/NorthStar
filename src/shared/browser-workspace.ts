export const BROWSER_WORKSPACE_PROTOCOL = 1;
export const BROWSER_CHUNK_BYTES = 384 * 1024;
export const BROWSER_MAX_CHUNKS = 256;
export const WORKSPACE_ID = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

type Cell = string | number | null;
export type ReplicaImage = Record<string, Cell[][]>;
export interface ChangeGuard { table: string; key: string; before: Cell[] | null }
export interface BrowserChange {
  id: string;
  at: number;
  path: string;
  input: unknown;
  guards: ChangeGuard[];
}
export interface BrowserHead {
  protocol: number;
  version: number;
  authority: string;
  digest: string;
  timeZone: string;
  chunks: number;
  size: number;
}
export interface BrowserSeed { head: BrowserHead; image: ReplicaImage; verifiedAt: number }
export interface BrowserSyncState {
  ready: boolean;
  timeZone: string;
  authority: string;
  lastSync: number;
  pending: number;
  held: { id: string; path: string; reason: string; input: unknown; current?: unknown }[];
}
const object = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};
export function parseBrowserChange(value: unknown): BrowserChange | undefined {
  const item = object(value);
  if (typeof item.id !== 'string' || !idPattern.test(item.id) || !Number.isSafeInteger(item.at)
    || typeof item.path !== 'string' || item.path.length > 180 || !Object.hasOwn(item, 'input')
    || !Array.isArray(item.guards) || item.guards.length > 4096) return undefined;
  for (const value of item.guards) {
    const guard = object(value);
    if (typeof guard.table !== 'string' || !/^[a-z_]{1,48}$/.test(guard.table) || typeof guard.key !== 'string'
      || guard.key.length > 2000 || guard.before !== null && (!Array.isArray(guard.before)
        || guard.before.length > 50 || !guard.before.every(cell => cell === null || typeof cell === 'string' || Number.isSafeInteger(cell)))) return undefined;
  }
  return { id: item.id, at: Number(item.at), path: item.path, input: item.input, guards: item.guards };
}
export function parseBrowserHead(value: unknown): BrowserHead {
  const head = object(value);
  if (!Number.isSafeInteger(head.version) || head.protocol !== BROWSER_WORKSPACE_PROTOCOL
    || typeof head.authority !== 'string' || !WORKSPACE_ID.test(head.authority)
    || typeof head.digest !== 'string' || !WORKSPACE_ID.test(head.digest) || typeof head.timeZone !== 'string'
    || !Number.isSafeInteger(head.size) || Number(head.size) < 1
    || !Number.isSafeInteger(head.chunks) || Number(head.chunks) < 1 || Number(head.chunks) > BROWSER_MAX_CHUNKS
    || Number(head.chunks) !== Math.ceil(Number(head.size) / BROWSER_CHUNK_BYTES)) throw new Error('The Mac sent an invalid workspace summary.');
  return { protocol: BROWSER_WORKSPACE_PROTOCOL, version: Number(head.version), authority: head.authority, digest: head.digest, timeZone: head.timeZone,
    chunks: Number(head.chunks), size: Number(head.size) };
}
