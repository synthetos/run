import { describe, expect, it } from 'vitest';
import { addressBuckets, rateAddress, rateNetwork } from '../src/rateAddress.ts';

describe('rateAddress: the part of an edge address a rate limit counts', () => {
  it('keeps an IPv4 address as it is', () => {
    expect(rateAddress('203.0.113.7')).toBe('203.0.113.7');
    expect(rateAddress('198.51.100.1')).toBe('198.51.100.1');
  });

  it('reduces an IPv6 address to its /64, in one spelling', () => {
    const net = '2001:db8:1:2::/64';
    for (const ip of ['2001:db8:1:2::1', '2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:0DB8:0001:0002:0:0:0:9', '2001:db8:1:2:a:b:c:d', '2001:db8:1:2::']) {
      expect(rateAddress(ip), ip).toBe(net);
    }
    expect(rateAddress('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(rateAddress('::1')).toBe('0:0:0:0::/64');
    expect(rateAddress('::')).toBe('0:0:0:0::/64');
    expect(rateAddress('fe80::1:2:3:4')).toBe('fe80:0:0:0::/64');
    expect(rateAddress('2001:db8::5:1:2:3')).toBe('2001:db8:0:0::/64');
    expect(rateAddress('2001:db8:0:5::1')).toBe('2001:db8:0:5::/64');
  });

  it('treats an IPv4-mapped IPv6 address as the IPv4 address', () => {
    expect(rateAddress('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(rateAddress('::FFFF:203.0.113.7')).toBe('203.0.113.7');
  });

  it('treats a 6to4 address (2002::/16) as the IPv4 address it embeds', () => {
    expect(rateAddress('2002:102:304::1')).toBe('1.2.3.4');
    expect(rateAddress('2002:cb00:7107:5:6::1')).toBe('203.0.113.7');
    expect(rateAddress('2002:CB00:7107:ffff::')).toBe('203.0.113.7');
  });

  it('writes an IPv4 address in one spelling', () => {
    expect(rateAddress('001.002.003.004')).toBe('1.2.3.4');
  });

  it('counts a missing address as `unknown` and every unreadable one as one shared `unparsed` (fails closed)', () => {
    expect(rateAddress(null)).toBe('unknown');
    expect(rateAddress('')).toBe('unknown');
    const unreadable = [
      'not an address', '1:2:3:4:5:6:7:8:9', '1::2::3', ' 1.2.3.4', '1.2.3.4 ', 'fe80::1%eth0', '[2001:db8:5:6::1]',
      '2001:00db8:5:6::1', '1.2.3.4, 5.6.7.8', '0x7f.0.0.1', '1.2.3.256', '2001:db8::1.2.3', 'unknown',
    ];
    for (const ip of unreadable) expect(rateAddress(ip), ip).toBe('unparsed');
  });
});

describe('rateNetwork: the coarser count next to the address one', () => {
  it('is the /48 of an IPv6 address, the same for every /64 in it', () => {
    for (const ip of ['2001:db8:5:6::1', '2001:db8:5:ffff::1', '2001:0DB8:0005::']) expect(rateNetwork(ip), ip).toBe('2001:db8:5::/48');
    expect(rateNetwork('2001:db8:6:6::1')).toBe('2001:db8:6::/48');
  });

  it('is null where the address count already covers the whole network', () => {
    for (const ip of ['203.0.113.7', '::ffff:1.2.3.4', '2002:102:304::1', null, '', 'not an address']) expect(rateNetwork(ip), String(ip)).toBeNull();
  });
});

describe('addressBuckets: the keyed counts one request takes, never the address', () => {
  const key = new Uint8Array(32).fill(7);
  it('IPv4: one count at the limit', async () => {
    const [only, ...rest] = await addressBuckets(key, '203.0.113.7', 20, 16);
    expect(rest).toEqual([]);
    expect(only?.limit).toBe(20);
    expect(only?.key).toMatch(/^[0-9a-f]{32}$/);
  });

  it('IPv6: the /64 at the limit and the /48 at the caller\'s factor times it, the /64 first', async () => {
    const [a64, a48] = await addressBuckets(key, '2001:db8:1:2::1', 20, 16);
    expect([a64?.limit, a48?.limit]).toEqual([20, 320]);
    expect((await addressBuckets(key, '2001:db8:1:2::1', 30, 4)).map((b) => b.limit)).toEqual([30, 120]);
    expect(a64?.key).not.toBe(a48?.key);
    const [b64, b48] = await addressBuckets(key, '2001:db8:1:3::1', 20, 16);
    expect(b64?.key).not.toBe(a64?.key);
    expect(b48?.key).toBe(a48?.key);
    expect(`${a64?.key}${a48?.key}`).not.toContain('2001');
  });

  it('a 6to4 address takes the same count as its IPv4 address', async () => {
    expect(await addressBuckets(key, '2002:cb00:7107:9::1', 20, 16)).toEqual(await addressBuckets(key, '203.0.113.7', 20, 16));
  });
});
