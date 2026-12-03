/**
 * Compare two dotted version strings numerically, part by part: -1 when `a`
 * is older, 0 when equal, 1 when newer. So 1.10.0 is newer than 1.9.0, which
 * a string comparison gets wrong. Missing parts count as 0 (1.2 == 1.2.0) and
 * anything after the digits of a part is ignored (1.2.0-beta == 1.2.0).
 *
 * Pure, with no React Native imports, so it can be tested on its own.
 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const parts = (v: string) => v.trim().split('.').map((p) => parseInt(p, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}
