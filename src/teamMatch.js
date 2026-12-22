import similarity from 'string-similarity';

const ALIASES = {
  'athletic club': 'athletic bilbao',
  'internazionale milano': 'inter milan',
  'bayern munchen': 'bayern munich',
  'sporting clube portugal': 'sporting lisbon',
  '1 koln': 'koln',
  'wolverhampton wanderers': 'wolves'
};
const NOISE = /\b(fc|cf|afc|ac|as|sc|sv|ssc|rc|rcd|cd|ud|ca|fk|sk|bk|us|calcio|de|la|1|04|05|1899|1901|1907|1909|1846)\b/g;

export function normalizeTeam(name) {
  const plain = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/gi, 'o')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const core = plain.replace(NOISE, ' ').replace(/\s+/g, ' ').trim() || plain;
  return ALIASES[plain] || ALIASES[core] || core;
}

const score = (a, b) => similarity.compareTwoStrings(normalizeTeam(a), normalizeTeam(b));

/**
 * Find the entry describing the same match under another provider's team names.
 * Kickoff must agree within 3 hours, so only a handful of candidates ever compete.
 * `candidates` need { home, away, kickoff }.
 */
export function findSameMatch({ home, away, kickoff }, candidates) {
  const t = new Date(kickoff).getTime();
  let best = null;
  let bestScore = 0;
  for (const c of candidates) {
    if (Math.abs(new Date(c.kickoff).getTime() - t) > 3 * 3600 * 1000) continue;
    const h = score(home, c.home);
    const a = score(away, c.away);
    // One side may be spelled very differently, but then the other must be a clear match.
    if (Math.max(h, a) < 0.6 || Math.min(h, a) < 0.2) continue;
    if (h + a > bestScore) { best = c; bestScore = h + a; }
  }
  return best;
}
