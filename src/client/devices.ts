import type { CertificateTarget, DeviceSettings, WorkspaceTimer, WindowsPairStatus, WindowsLinkStatus } from '../shared/devices.ts';
import { jsonOptions, requestJson } from './request.ts';

const request = (path: string, input?: unknown) => requestJson(fetch, '/api/' + path, jsonOptions(input), 'Could not reach the Mac.');

export const deviceSettings = async (input?: unknown) => await request('device-settings', input) as DeviceSettings;
export const saveDeviceCertificate = async (target: CertificateTarget) => await request('device-settings/certificate', { target }) as { saved: boolean };
export const makePairingCode = async () => await request('device-settings/code', {}) as { code: string; expiresAt: number };
export const revokeDevice = async (id: string) => await request('device-settings/revoke', { id }) as DeviceSettings;
export const deviceSession = async () => await request('device-session') as { paired: boolean };
export const pairDevice = (name: string, code: string) => request('device-pair', { name, code });
export const readTimer = async () => await request('timer') as WorkspaceTimer | null;
export const changeTimer = async (action: 'start' | 'stop' | 'cancel', input: unknown) => await request('timer/' + action, input) as WorkspaceTimer | null;

export const macWindowsPair = async (action: 'status' | 'open' | 'allow' | 'cancel', input?: unknown) =>
  await request('windows-pair/' + action, input) as WindowsPairStatus;

export const findMacs = async () => await request('windows-link/find', {}) as { addresses: string[] };
export const windowsLink = async (action?: 'start' | 'confirm' | 'cancel' | 'disconnect', input?: unknown) =>
  await request('windows-link' + (action ? '/' + action : ''), action ? input ?? {} : undefined) as WindowsLinkStatus;
