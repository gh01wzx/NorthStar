import type { Task } from './tasks.ts';

export const DEVICE_PORT = 42871;
export const DEVICE_PROTOCOL = 1;
export const DEVICE_COOKIE = '__Host-focusflow-device';
export const OPERATION_WINDOW = 24 * 60 * 60_000;
export const OPERATION_ID = /^(\d{13})\.[0-9a-f-]{36}$/;

export interface DeviceStatus {
  protocol: number;
  epoch: string;
  revision: number;
  timeZone: string;
  today: string;
}

export interface DeviceSettings {
  enabled: boolean;
  configured: boolean;
  browserOrigin: string;
  browserError: string;
  browserLinkPending: boolean;
  browserNeedsTrust: boolean;
  address: string;
  networks: { name: string; address: string }[];
  error: string;
  // `online` marks a Windows PC that asked the Mac for news in the last few seconds.
  devices: { id: string; name: string; kind?: 'windows' | 'browser'; online?: boolean }[];
}

export interface WorkspaceTimer {
  id: string;
  taskId: string;
  startedAt: number;
  task?: Task;
}

export interface WindowsPairStatus {
  open: boolean;
  name: string;
  code: string;
  approved: boolean;
  paired: boolean;
}

export interface WindowsLinkStatus {
  configured: boolean;
  disconnected: boolean;
  address: string;
  savedCopy?: true;
}

export interface WindowsReplicationStatus {
  phase: 'connecting' | 'connected' | 'offline' | 'pair' | 'conflict' | 'different' | 'choose' | 'update' | 'credentials' | 'identity' | 'error';
  ready: boolean;
  pending: boolean;
  lastSync: number;
  revision: number;
  timeZone: string;
  // Changes the Mac turned down, kept for the owner to review.
  held?: { id: string; path: string; reason: string; input: unknown; current?: unknown }[];
}
