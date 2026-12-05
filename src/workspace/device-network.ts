import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

export interface SharingNetwork {
  name: string;
  address: string;
  netmask: string;
}

function ipv4(address: string): number {
  return address.split('.').reduce((number, part) => number * 256 + Number(part), 0);
}

export function privateAddress(address: string): boolean {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || a === 172 && b! >= 16 && b! <= 31 || a === 192 && b === 168;
}

export function sharingNetworks(): SharingNetwork[] {
  const networks: SharingNetwork[] = [];
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    // On a Mac, en interfaces cover Wi-Fi and Ethernet. Skip VPNs, bridges and loopback.
    if (!/^en\d+$/.test(name)) continue;
    for (const item of addresses ?? []) {
      if (item.family === 'IPv4' && !item.internal && privateAddress(item.address)) {
        networks.push({ name, address: item.address, netmask: item.netmask });
      }
    }
  }
  return networks;
}

export function onSharingNetwork(network: SharingNetwork, peer: string): boolean {
  if (!privateAddress(peer) || !privateAddress(network.address) || !isIPv4(network.netmask)) return false;
  const mask = ipv4(network.netmask);
  return mask !== 0 && (ipv4(peer) & mask) === (ipv4(network.address) & mask);
}
