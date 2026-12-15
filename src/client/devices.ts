import type { DeviceSettings, WorkspaceTimer, WindowsPairStatus, WindowsLinkStatus, WindowsReplicationStatus } from '../shared/devices.ts';
import { jsonOptions, requestJson } from './request.ts';

const request = (path: string, input?: unknown) => requestJson(fetch, '/api/' + path, jsonOptions(input), 'Could not reach the Mac.');
async function sessionRequest(path: string, input?: unknown) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000);
  try {
    return await requestJson(fetch, '/api/' + path, { ...jsonOptions(input), signal: controller.signal }, 'Could not reach the Mac.');
  } finally { clearTimeout(timer); }
}

// The change count of this computer's data, which paired devices also write to. Null when it cannot be read.
export async function readDataRevision(): Promise<number | null> {
  const response = await fetch('/api/device-status', { cache: 'no-store' });
  if (!response.ok) return null;
  const { revision } = await response.json() as { revision: unknown };
  return typeof revision === 'number' ? revision : null;
}

export const deviceSettings = async (input?: unknown) => await request('device-settings', input) as DeviceSettings;
export const makeBrowserLink = async (address: string) => await request('device-settings/browser-link', { address }) as { link: string; expiresAt: number };
export const shareBrowserProfile = () => request('device-settings/browser-profile', {});
export const refreshBrowserAddress = async () => await request('device-settings/browser-refresh', {}) as DeviceSettings;
export const revokeDevice = async (id: string) => await request('device-settings/revoke', { id }) as DeviceSettings;
export const deviceSession = async () => await sessionRequest('device-session') as { paired: boolean };
export const pairBrowser = async (name: string, secret: string, key: string, id: string) =>
  await sessionRequest('device-browser-pair', { name, secret, key, id }) as { deviceId?: string };

export const renewBrowser = async (id: string, signature?: string) =>
  await sessionRequest('device-browser-renew', { id, signature }) as { nonce?: string; paired?: boolean };
export const readTimer = async () => await request('timer') as WorkspaceTimer | null;
export const changeTimer = async (action: 'start' | 'stop' | 'cancel', input: unknown) => await request('timer/' + action, input) as WorkspaceTimer | null;

export const macWindowsPair = async (action: 'status' | 'open' | 'allow' | 'cancel', input?: unknown) =>
  await request('windows-pair/' + action, input) as WindowsPairStatus;

export const findMacs = async () => await request('windows-link/find', {}) as { addresses: string[] };
export const windowsLink = async () => await request('windows-link') as WindowsLinkStatus;
export const startWindowsLink = async (address: string) => await request('windows-link/start', { address }) as { code: string };
export const finishWindowsLink = (action: 'confirm' | 'cancel' | 'disconnect' | 'open-copy' | 'standalone') => request('windows-link/' + action, {});
export const windowsReplication = async (action?: 'sync' | 'use-mac' | 'use-windows') =>
  await request('windows-link/' + (action ?? 'sync'), action ? { confirm: action !== 'sync' } : undefined) as WindowsReplicationStatus;
// On the Mac: `mac`, or the ID of a connected Windows PC whose copy is the latest.
export const chooseLatestCopy = async (source: string) => await request('device-settings/latest', { source }) as { synced: string[] };
export const showWindowsBackups = () => request('windows-link/show-backups', {});
// The owner's answer to a Windows change the Mac turned down.
export const settleWindowsChange = (input: { id: string; take: 'retry' | 'mac' | 'local'; previous?: string }) =>
  request('windows-link/review-change', input) as Promise<WindowsReplicationStatus>;
