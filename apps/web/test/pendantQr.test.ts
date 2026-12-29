import { expect, it } from 'vitest';
import { qr } from '../src/qr/matrix.ts';

// Independent byte-mode matrices from npm's bundled qrcode-terminal (Arase).
// Hex rows, most significant module first. Left-pad rows to the version width.
const fixtures = [
  { profile: '1L', text: 'hello', mask: 7,
    rows: '1fcb7f.105a41.17595d.174a5d.17515d.105341.1fd57f.1f00.1a6c76.fb843.6f58d.2920b.16d50.1e35.1fdcae.104fb0.174a71.17562f.174d15.105cc0.1fd72a',
  },
  { profile: '2M', text: 'Pendant 123', mask: 2,
    rows: '1fcae7f.1042f41.1759a5d.175565d.175135d.1059041.1fd557f.12500.17c117c.509e84.c51f6f.17bfa03.6f67f.1db0380.176b04b.110a581.17d61fd.19d1b.1fccf53.1059b12.175d7fc.1750055.175724d.1046681.1fd2127',
  },
  { profile: '3Q', text: 'a second group', mask: 3,
    rows: '1fc4b57f.10529341.1756615d.174bab5d.1747ca5d.1043b341.1fd5557f.83e00.ec12306.198a9813.145254cc.c81568b.3cb380a.41cd644.14fbeeba.83accdb.569ddeb.a0f1374.13d77244.28bce59.bc6ddfa.1d3110.1fc8eb58.105d2713.174d85f6.17549db4.1751f021.105916b2.1fc4298e',
  },
  { profile: '5M', text: 'https://staging.run.synthetos.com/p/#AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', mask: 0,
    rows: '1fcd0ccc7f.105de7b741.1749c1555d.174f96665d.175f03635d.1041ebab41.1fd555557f.5dffd00.154be31112.171babbb89.12c7840c7f.12086aea62.19419d89e7.1e3479dd42.577045567.bacaddd10.11c55333d9.ca4f3bb89.14fb800ff.1e975eaea2.b45bd99c4.12227999ea.778044467.192eacee10.ae30133d9.916b338b.15ff8c887f.a3daeea22.11ca518df5.1539db1a.1fc385475b.1044edcd18.175b5711f9.17483bb138.175d34cb1f.10435eeab2.1fd871cbc7',
  },
] as const;

it.each(fixtures)('matches the reference matrix for $profile mask $mask', ({ profile, text, rows }) => {
  const matrix = qr(text, profile);
  expect(rows).toBe(matrix.map(row => BigInt('0b' + row.map(Number).join('')).toString(16)).join('.'));
});

it('matches an independent 14-H matrix for the staging link before overlay', async () => {
  const matrix = qr('https://staging.run.synthetos.com/p/#' + 'A'.repeat(43));
  expect(matrix).toHaveLength(73);
  const bytes = new TextEncoder().encode(matrix.flat().map(Number).join(''));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  // qrcode-terminal makeImpl(false, 6), row-major bit string.
  expect(Array.from(hash, n => n.toString(16).padStart(2, '0')).join(''))
    .toBe('27ebbfffe13346414b26d624e369fa1aa188c90af0d2a92209d179a510e8bcd0');
});

it('selects a mask and bounds the encoded byte length', () => {
  expect(qr('x'.repeat(194))).toHaveLength(73);
  expect(() => qr('é'.repeat(98))).toThrow();
});
