// Guesses which branch an eSSL machine belongs to from the names eTimeTrack gives it,
// e.g. "FIT7_SAHARANPUR" -> "FIT7 Saharanpur", "HSC_HRD" / "HARIDWAR SPORTS COMPLEX" -> "Haridwar Sports Complex".
// Only a clear winner is returned; anything unclear stays with the agent's branch for an admin to pick.

type BranchLike = { id: string; name: string; brand: string; code: string };

const words = (s: string) =>
  s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !["the", "and", "of", "gym", "gyms"].includes(w));

export function matchBranch(deviceNames: (string | null | undefined)[], branches: BranchLike[]): string | null {
  const dev = new Set(deviceNames.filter(Boolean).flatMap((n) => words(String(n))));
  if (dev.size === 0) return null;
  const scored = branches.map((b) => {
    const brand = new Set([...words(b.brand), ...words(b.code)]);
    const name = new Set(words(b.name).filter((w) => !brand.has(w)));
    let score = 0;
    for (const w of dev) {
      if (brand.has(w)) score += 2;
      else if (name.has(w)) score += 1;
    }
    return { id: b.id, score };
  }).sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  if (!best || best.score < 2) return null;
  if (next && next.score === best.score) return null;
  return best.id;
}
