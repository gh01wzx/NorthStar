export const BROWSER_WORKSPACE_PROTOCOL = 1;
export const BROWSER_CHUNK_BYTES = 384 * 1024;
export const BROWSER_MAX_CHUNKS = 256;
export const BROWSER_WRITE_BYTES = 1024 * 1024;
export const WORKSPACE_ID = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

type Cell = string | number | null;
export type ReplicaImage = Record<string, Cell[][]>;

// Older images a device can still read, upgraded the way the schema migrations upgrade a database.
export const UPGRADABLE_IMAGES: readonly number[] = [42, 43, 44, 45, 46];
export function upgradeReplicaImage(image: ReplicaImage, version: number): ReplicaImage {
  let result = image;
  // Schema 42 images predate the shared split data and the saved point rates.
  if (version <= 42) {
    const rates = new Map(result.personal_scoring!.map(row => [row[0], row[2]]));
    const latest = new Map<Cell | undefined, Cell[]>();
    for (const row of result.personal_plan_versions!) {
      const previous = latest.get(row[1]);
      if (!previous || String(previous[3]) < String(row[3])
        || previous[3] === row[3] && (String(previous[2]) < String(row[2])
          || previous[2] === row[2] && Number(previous[0]) < Number(row[0]))) latest.set(row[1], row);
    }
    result = { ...result, ticket_ai: [], personal_plan_versions: result.personal_plan_versions!.map(row =>
      [...row, latest.get(row[1]) === row ? rates.get(row[1]) ?? null : null]) };
  }
  // Schema 43 images predate named bonuses and the switch that stops a habit at its goal.
  if (version <= 43) {
    const entries = result.personal_entries!;
    const goals = new Set(entries.filter(row => row[1] === 'earn' && row[8] === 0 && row[9] === 0 && Number(row[10]) > 0).map(row => row[0]));
    result = { ...result,
      personal_entries: entries.map(row => [...row, goals.has(row[0]) || row[1] === 'reverse' && goals.has(row[11]) ? 'goal' : null]),
      personal_scoring: result.personal_scoring!.map(row => [...row, 0]),
      personal_plan_versions: result.personal_plan_versions!.map(row => [...row, 0]) };
  }
  // Schema 45 images predate stages that belong to other stages.
  if (version <= 45) result = { ...result, milestones: result.milestones!.map(row => [...row, null]) };
  // Schema 46 images predate the order of Today.
  if (version <= 46) result = { ...result, today_order: [] };
  return result;
}
export interface ChangeGuard { table: string; key: string; before: Cell[] | null }
// Whether replaying a change touched a record that changed since the device saved it: the first
// record whose state before differs from what the device saw. A timed observation uses the plan the
// Mac has for when it was recorded, so its task and its new points records are not compared.
export function changeConflict(change: { path: string; guards: ChangeGuard[] }, actual: ChangeGuard[]): ChangeGuard | undefined {
  const expected = new Map(change.guards.map(guard => [guard.table + ':' + guard.key, JSON.stringify(guard.before)]));
  const observation = change.path === '/api/personal/log';
  return actual.find(guard => !(observation && (guard.table === 'tasks' || guard.table === 'personal_entries' && guard.before === null))
    && expected.get(guard.table + ':' + guard.key) !== JSON.stringify(guard.before));
}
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
  revision?: number;
  pending: number;
  archives?: BrowserArchive[];
  held: { id: string; path: string; reason: string; input: unknown; current?: unknown }[];
}
export const browserNotePath = (path: string) => path === '/api/insights/note'
  || /^\/api\/(?:tasks\/[a-f0-9-]{36}\/note|project-tickets\/[a-f0-9-]{36}\/result)$/.test(path);

export interface BrowserArchive { id: string; savedAt: number; pending: number }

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
