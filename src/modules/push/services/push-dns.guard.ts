import { UnsafePushEndpointError } from '@modules/push/errors/UnsafePushEndpointError';
import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

export abstract class PushDnsResolver {
  abstract resolve(
    hostname: string,
  ): Promise<{ address: string; family: number }[]>;
}
@Injectable()
export class SystemPushDnsResolver implements PushDnsResolver {
  resolve(hostname: string) {
    return lookup(hostname, { all: true, verbatim: true });
  }
}
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(network, prefix, 'ipv6');

@Injectable()
export class PushDnsGuard {
  constructor(private readonly resolver: PushDnsResolver) {}
  async resolve(endpoint: string) {
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new UnsafePushEndpointError();
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hash ||
      Boolean(url.port) ||
      isIP(url.hostname.replace(/^\[|\]$/g, ''))
    )
      throw new UnsafePushEndpointError();
    const addresses = await this.resolver.resolve(url.hostname);
    if (
      !addresses.length ||
      addresses.some(
        ({ address, family }) =>
          (family !== 4 && family !== 6) ||
          blocked.check(address, family === 4 ? 'ipv4' : 'ipv6'),
      )
    )
      throw new UnsafePushEndpointError();
    return addresses;
  }
}
