import { describe, expect, it } from 'vitest';
import { addressKey, rateAddress } from '../src/rateAddress.ts';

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

  it('counts a missing or unreadable address as one shared bucket per spelling (fails closed)', () => {
    expect(rateAddress(null)).toBe('unknown');
    expect(rateAddress('')).toBe('unknown');
    expect(rateAddress('not an address')).toBe('not an address');
    expect(rateAddress('1:2:3:4:5:6:7:8:9')).toBe('1:2:3:4:5:6:7:8:9');
    expect(rateAddress('1::2::3')).toBe('1::2::3');
  });
});

describe('addressKey: the keyed hash of that part, never the address', () => {
  const key = new Uint8Array(32).fill(7);
  it('is 32 characters, the same for one /64 and different for another', async () => {
    const a = await addressKey(key, '2001:db8:1:2::1');
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(await addressKey(key, '2001:db8:1:2:9::')).toBe(a);
    expect(await addressKey(key, '2001:db8:1:3::1')).not.toBe(a);
    expect(a).not.toContain('2001');
  });
});
