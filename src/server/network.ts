import { networkInterfaces } from 'node:os';

export interface Address { name: string; address: string }

const VIRTUAL = /docker|veth|^br-|virbr|vmnet|vbox|vethernet|utun|^tun|^tap|tailscale|^zt|^wg|wsl|hyper-v|loopback/i;

function score(a: Address): number {
  let n = VIRTUAL.test(a.name) ? -100 : 0;
  if (a.address.startsWith('192.168.')) n += 30;
  else if (a.address.startsWith('10.')) n += 20;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) n += 10;
  else if (a.address.startsWith('169.254.')) n -= 50;
  if (/wi-?fi|wlan|wlp|^en0/i.test(a.name)) n += 5;
  return n;
}

/** IPv4 addresses phones might reach, most likely Wi-Fi first. */
export function lanAddresses(interfaces = networkInterfaces()): Address[] {
  return Object.entries(interfaces)
    .flatMap(([name, list]) => (list ?? [])
      .filter((i) => i.family === 'IPv4' && !i.internal)
      .map((i) => ({ name, address: i.address })))
    .sort((a, b) => score(b) - score(a));
}
