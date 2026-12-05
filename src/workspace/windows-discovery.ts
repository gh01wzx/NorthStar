import { randomUUID } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { onSharingNetwork, privateAddress } from './device-network.ts';
import type { SharingNetwork } from './device-network.ts';

const PORT = 42872;
const prefix = 'FocusFlow Windows 1 ';
const queryPattern = /^FocusFlow Windows 1 [0-9a-f-]{36}$/;

export function advertiseWindows(network: SharingNetwork, open: () => boolean) {
  const socket = createSocket('udp4');
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    try { socket.close(); } catch { /* A failed bind can already have closed the socket. */ }
  }
  socket.on('error', close);
  socket.on('message', (packet, peer) => {
    if (open() && packet.length === prefix.length + 36 && onSharingNetwork(network, peer.address) && queryPattern.test(packet.toString())) {
      socket.send(packet, peer.port, peer.address, () => {});
    }
  });
  socket.bind(PORT);
  socket.unref();
  return close;
}

function networks(): SharingNetwork[] {
  return Object.entries(networkInterfaces()).flatMap(([name, items]) => (items ?? [])
    .filter(item => item.family === 'IPv4' && !item.internal && privateAddress(item.address))
    .map(({ address, netmask }) => ({ name, address, netmask })));
}

export const nearbyAddress = (address: string) => networks().some(network => onSharingNetwork(network, address));

export async function findWindowsHosts(): Promise<string[]> {
  const all = networks();
  if (!all.length) return [];
  return new Promise(resolve => {
    const socket = createSocket('udp4'), heard = new Set<string>(), query = prefix + randomUUID();
    const timeout = setTimeout(done, 1400);

    function done() {
      clearTimeout(timeout);
      try { socket.close(); } catch { /* The socket may have failed to bind. */ }
      resolve([...heard]);
    }

    socket.on('error', done);
    socket.on('message', (packet, peer) => {
      if (peer.port === PORT && packet.toString() === query && all.some(network => onSharingNetwork(network, peer.address))
        && heard.size < 8) heard.add(peer.address);
    });
    socket.bind(() => {
      try { socket.setBroadcast(true); } catch { done(); return; }
      for (const { address, netmask } of all) {
        const mask = netmask.split('.').map(Number);
        const broadcast = address.split('.').map((part, index) => Number(part) | (255 ^ mask[index]!)).join('.');
        socket.send(query, PORT, broadcast, () => {});
      }
    });
  });
}
