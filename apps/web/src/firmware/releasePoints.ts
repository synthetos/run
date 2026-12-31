/** Optional highlights only. The full release notes remain available separately. */
export function releasePoints(changelog: string): string[] {
  const points: string[] = [];
  let inside = false;
  for (const line of changelog.split(/\r?\n/)) {
    if (!inside) {
      inside = line.trimEnd() === '## For users';
      continue;
    }
    if (/^#{1,6}(?:\s|$)/.test(line)) break;
    if (!line.startsWith('- ')) continue;
    const text = line.slice(2)
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]*>|(?:https?:\/\/|www\.)\S+/gi, '')
      .trim();
    if (text) points.push(Array.from(text).slice(0, 90).join(''));
    if (points.length === 3) break;
  }
  return points;
}
