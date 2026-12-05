export const DEVICE_PORT = 42871;
export const DEVICE_PROTOCOL = 1;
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
  available: boolean;
  enabled: boolean;
  configured: boolean;
  origin: string;
  browserOrigin: string;
  browserError: string;
  browserLinkPending: boolean;
  address: string;
  networks: { name: string; address: string }[];
  fingerprint: string;
  error: string;
  devices: { id: string; name: string; expiresAt: number }[];
}

export interface WorkspaceTimer {
  id: string;
  taskId: string;
  startedAt: number;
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
  code: string;
}
