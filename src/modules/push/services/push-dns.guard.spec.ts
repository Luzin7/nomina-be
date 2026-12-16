import { UnsafePushEndpointError } from '@modules/push/errors/UnsafePushEndpointError';
import {
  PushDnsGuard,
  PushDnsResolver,
} from '@modules/push/services/push-dns.guard';

describe('PushDnsGuard', () => {
  const resolver: jest.Mocked<PushDnsResolver> = { resolve: jest.fn() };
  const guard = new PushDnsGuard(resolver);
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '169.254.1.1',
    '100.64.0.1',
    '192.168.1.1',
  ])('blocks private address %s', async (address) => {
    resolver.resolve.mockResolvedValue([{ address, family: 4 }]);
    await expect(
      guard.resolve('https://push.example/test'),
    ).rejects.toBeInstanceOf(UnsafePushEndpointError);
  });
  it.each([
    '::1',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '64:ff9b::808:808',
  ])('blocks local IPv6 address %s', async (address) => {
    resolver.resolve.mockResolvedValue([{ address, family: 6 }]);
    await expect(
      guard.resolve('https://push.example/test'),
    ).rejects.toBeInstanceOf(UnsafePushEndpointError);
  });
  it('rejects nonstandard ports before DNS lookup', async () => {
    resolver.resolve.mockClear();
    await expect(
      guard.resolve('https://push.example:8443/test'),
    ).rejects.toBeInstanceOf(UnsafePushEndpointError);
    expect(resolver.resolve).not.toHaveBeenCalled();
  });
  it('rejects a mixed answer', async () => {
    resolver.resolve.mockResolvedValue([
      { address: '8.8.8.8', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ]);
    await expect(
      guard.resolve('https://push.example/test'),
    ).rejects.toBeInstanceOf(UnsafePushEndpointError);
  });
  it('returns verified public addresses', async () => {
    resolver.resolve.mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
    await expect(guard.resolve('https://push.example/test')).resolves.toEqual([
      { address: '8.8.8.8', family: 4 },
    ]);
  });
});
