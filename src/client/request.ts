let sender = (transport: typeof fetch, path: string, init: RequestInit) => transport(path, init);

export function setWorkspaceSender(send: typeof sender) { sender = send; }

export class WorkspaceConflict extends Error {
  readonly current: unknown;
  constructor(message: string, current: unknown) { super(message); this.current = current; }
}

// The browser reports a request without an answer as a TypeError with its own words, such as "Failed to fetch".
// It stays a TypeError, with words a person can use.
async function send(transport: typeof fetch, path: string, init: RequestInit): Promise<Response> {
  try { return await sender(transport, path, init); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new TypeError('NorthStar did not answer. Try again, and restart NorthStar if it keeps happening.', { cause: error });
  }
}

// Transport and error handling shared by local clients. Each client still validates its own data.
export async function requestJson(transport: typeof fetch, path: string, init: RequestInit, failure: string,
  unreadable?: string | null): Promise<unknown> {
  const response = await send(transport, path, init);
  let payload: unknown;
  try { payload = await response.json(); }
  catch (error) {
    if (unreadable === undefined) throw error;
    if (unreadable !== null) throw new Error(unreadable);
    payload = null;
  }
  if (!response.ok) {
    const error = payload && typeof payload === 'object' && 'error' in payload ? payload.error : undefined;
    const message = typeof error === 'string' ? error : failure;
    if (response.status === 412 && payload && typeof payload === 'object' && 'current' in payload) {
      throw new WorkspaceConflict(message, payload.current);
    }
    throw new Error(message);
  }
  return payload;
}

export function jsonOptions(value: unknown, read: RequestInit = {}): RequestInit {
  return value === undefined ? read : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}
