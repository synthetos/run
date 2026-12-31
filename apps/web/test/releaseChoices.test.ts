import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it, vi } from 'vitest';
import { verifyFirmwareReleases } from '@synthetos/protocol';
import { ReleaseChoices } from '../src/update/ReleaseChoices.tsx';
import { OtherVersions, selectFile, type Choices } from '../src/workspace/views/firmware/OtherVersions.tsx';
const row = { repo: 'synthetos/TinyG', tag: '450.09', file: 'tinyg-450.09.hex', date: '2026-11-15T00:00:00Z', notes: '# TinyG 450.09\nBuilt from `a9a71aff`\n**Known issue:** <img src=x onerror=alert(1)>', prerelease: true, sha256: null, size: 10, unavailable: 'GitHub did not provide a SHA-256 digest.' };
it('both release views escape GitHub notes, label prereleases and unknown control support, and disable missing digests', async () => {
  const verdict = await verifyFirmwareReleases({ format: 'synthetos-run/github-releases@1', releases: [row] }, { environment: 'staging', now: new Date() });
  if (!verdict.ok) throw Error('bad fixture');
  const pick = () => undefined;
  const hub = { releases: { ok: true as const, list: verdict.releases } } as Choices['hub'];
  const views = [
    renderToString(h(ReleaseChoices, { list: verdict.releases.boards[0]!, failure: null, blocked: null, busy: false, pick })),
    renderToString(h(OtherVersions, { featured: null, current: 450.06, minimum: 450.07, rows: verdict.releases.boards[0]!.releases, releases: { hub, enabled: true, blocked: null, pick } as unknown as Choices })),
  ];
  for (const html of views) {
    expect(html).not.toContain('Recommended');
    expect(html).toContain('Pre-release');
    expect(html).toContain('2026-11-15');
    expect(html).toContain('Run will connect read-only to this version until Run is updated.');
    expect(html).toContain('&lt;img');
    expect(html).toContain('TinyG 450.09');
    expect(html).toContain('Built from a9a71aff');
    expect(html).toContain('Known issue:');
    expect(html).not.toMatch(/# TinyG|\*\*Known issue|`a9a71aff`/);
    expect(html).not.toContain('<img');
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain('GitHub did not provide a SHA-256 digest.');
  }
});

it('an older release Run reads only as read-only still carries the downgrade note (safety text) in the compact rows', async () => {
  const older = { ...row, tag: '450.09', file: 'tinyg-450.09.hex', notes: 'older build', sha256: 'a'.repeat(64), unavailable: null };
  const verdict = await verifyFirmwareReleases({ format: 'synthetos-run/github-releases@1', releases: [older] }, { environment: 'staging', now: new Date() });
  if (!verdict.ok) throw Error('bad fixture');
  const hub = { releases: { ok: true as const, list: verdict.releases } } as Choices['hub'];
  const pick = () => undefined;
  const html = renderToString(h(OtherVersions, { featured: null, current: 450.10, minimum: 450.07, rows: verdict.releases.boards[0]!.releases, releases: { hub, enabled: true, blocked: null, pick } as unknown as Choices }));
  expect(html).toContain('data-release-note="downgrade"');
  expect(html).toContain('Run will connect read-only to this version until Run is updated.');
});

it('rejects an exact local release match outside this hardware picker’s eligible rows', async () => {
  const bytes = new TextEncoder().encode('test release');
  const sha256 = await (await import('@synthetos/flasher')).sha256Hex(bytes);
  const all = [450.06, 450.07].map(fb => ({ fb, hv: 8, file: String(fb), size: bytes.length, sha256: fb === 450.06 ? sha256 : '0'.repeat(64) }));
  const hub = { releases: { ok: true, list: { boards: [{ hv: 8, releases: all }] } } };
  const releases = { hub, shown: { hv: 8 }, pickLocal: vi.fn(), rejectLocal: vi.fn() } as unknown as Choices;
  const rows = all.filter(r => r.fb >= 450.07) as unknown as Parameters<typeof selectFile>[1]['rows'];
  await selectFile(new File([bytes], 'renamed.hex'), { rows, releases, current: 450.07, featured: null, minimum: 450.07 });
  expect(releases.rejectLocal).toHaveBeenCalledOnce();
  expect(releases.pickLocal).not.toHaveBeenCalled();
});

it('omits releases below the catalog minimum from the public update and wizard picker', async () => {
  const releases = ['450.06', '450.07'].map(tag => ({ ...row, tag, file: 'tinyg-' + tag + '.hex', notes: '', sha256: 'b'.repeat(64), unavailable: null }));
  const result = await verifyFirmwareReleases({ format: 'synthetos-run/github-releases@1', releases }, { environment: 'production', now: new Date() });
  if (!result.ok) throw Error('bad fixture');
  const list = result.releases.boards[0]!;
  expect(list.releases.some(r => r.fb === 450.06)).toBe(true);
  const html = renderToString(h(ReleaseChoices, { list, failure: null, blocked: null, busy: false, pick: () => undefined }));
  expect(html).not.toContain('450.06');
  expect(html).toContain('Install 450.07');
});
