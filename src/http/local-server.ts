import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { createServer as createSecureServer } from 'node:https';
import type { ServerOptions } from 'node:https';

export interface LocalServer {
  origin: string;
  close(): Promise<void>;
}

// Ports browsers refuse to open, from the Fetch standard. A system may hand one out as a free port.
const REFUSED = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
const ANY = Array<number>(20).fill(0);

// The first wanted port that is free, or any other. Zero asks the system for one.
async function listen(server: Server, wanted: readonly number[], host: string, fixed: boolean): Promise<number> {
  let last: unknown;
  for (const port of [...wanted.filter(value => !REFUSED.has(value)), ...(fixed ? [] : ANY)]) {
    try {
      await new Promise<void>((resolve, reject) => {
        function failed(error: Error) { server.off('listening', ready); reject(error); }
        function ready() { server.off('error', failed); resolve(); }
        server.once('error', failed);
        server.once('listening', ready);
        server.listen(port, host);
      });
    } catch (error) {
      last = error;
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EPERM') throw error;
      continue;
    }
    const address = server.address();
    if (address && typeof address !== 'string' && !REFUSED.has(address.port)) return address.port;
    await new Promise<void>(resolve => { server.close(() => { resolve(); }); });
    last = new Error('EXPECTED_TCP_ADDRESS');
  }
  throw last;
}

export interface SecureBinding {
  address: string;
  tls: Pick<ServerOptions, 'key' | 'cert' | 'SNICallback'>;
}

export type LocalHandler = (request: IncomingMessage, response: ServerResponse, origin: string) => Promise<void>;

// The browser keeps small state per address, so a caller that should find it again wants its own ports.
export async function listenLocal(handler: LocalHandler, dispose: () => void, cancelOwned?: () => Promise<void>, wanted: readonly number[] = [], binding?: SecureBinding): Promise<LocalServer> {
  let origin = '';
  let stopping = false;
  let closing: Promise<void> | undefined;
  const sockets = new Set<Socket>();
  const handlers = new Set<Promise<void>>();
  function handle(request: IncomingMessage, response: ServerResponse) {
    if (stopping) { response.writeHead(503, { Connection: 'close' }); response.end(); return; }
    const pending = Promise.resolve().then(() => {
      if (!response.destroyed) return handler(request, response, origin);
      return undefined;
    }).catch(() => { response.destroy(); });
    handlers.add(pending);
    void pending.then(() => { handlers.delete(pending); });
  }
  const server = binding
    ? createSecureServer({ ...binding.tls, minVersion: 'TLSv1.2', headersTimeout: 10_000, requestTimeout: 20_000 }, handle)
    : createServer(handle);
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => { sockets.delete(socket); });
  });
  try {
    const host = binding?.address ?? '127.0.0.1';
    origin = `${binding ? 'https' : 'http'}://${host}:${await listen(server, wanted, host, !!binding)}`;
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    origin,
    close() {
      if (closing) return closing;
      stopping = true;
      const stopped = new Promise<void>((resolve, reject) => {
        server.close(error => { error ? reject(error) : resolve(); });
      });
      // Active or incomplete bodies are not idle. End every owned connection so
      // body readers settle; finish accepted handlers before closing their data.
      for (const socket of sockets) socket.destroy();
      closing = (async () => {
        const results = await Promise.allSettled([stopped, Promise.resolve().then(cancelOwned)]);
        await Promise.all([...handlers]);
        dispose();
        if (results.some(result => result.status === 'rejected')) throw new Error('LOCAL_SERVER_SHUTDOWN_FAILED');
      })();
      return closing;
    },
  };
}
