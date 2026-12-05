// Text normalisation and fuzzy ranking used to shortlist candidates before the LLM picks.

const STOP = new Set([
  'di', 'del', 'della', 'dei', 'delle', 'al', 'alla', 'allo', 'ai', 'alle', 'con', 'e', 'il', 'la', 'lo',
  'gli', 'le', 'i', 'un', 'una', 'uno', 'in', 'da', 'per', 'g', 'gr', 'grammi', 'ml', 'the', 'of', 'and',
  'with', 'de', 'du', 'des', 'et', 'a', 'au', 'aux',
]);

const NEUTRAL = new Set(['raw', 'pulp', 'peel', 'cooked', 'unsalted', 'average', 'fresh', 'plain', 'or', 'without', 'skin', 'boiled', 'water', 'crudo', 'cotto']);

export function normalize(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();
}

export function tokens(s) {
  return normalize(s).split(' ').filter((t) => t && !STOP.has(t));
}

// Open Food Facts brand tag: lowercase, no accents, words joined by "-".
export function brandSlug(brand) {
  return normalize(brand).replace(/%/g, '').trim().replace(/\s+/g, '-');
}

function trigrams(t) {
  const s = `  ${t} `;
  const out = new Set();
  for (let i = 0; i < s.length - 2; i++) out.add(s.slice(i, i + 3));
  return out;
}

export function trigramSim(a, b) {
  const A = trigrams(a);
  const B = trigrams(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return (2 * inter) / (A.size + B.size || 1);
}

// Inverse document frequency over a corpus of names: rare words ("pecorino") count more than common ones ("cheese").
export function buildIdf(texts) {
  const df = new Map();
  for (const t of texts) for (const tok of new Set(tokens(t))) df.set(tok, (df.get(tok) || 0) + 1);
  const n = texts.length;
  return (tok) => Math.log((n + 1) / ((df.get(tok) || 0) + 1)) + 1;
}

// Share of query tokens found in the candidate (exact > prefix > fuzzy), optionally IDF-weighted.
export function scoreName(query, candidate, weight = () => 1) {
  const q = tokens(query);
  const c = tokens(candidate);
  if (!q.length || !c.length) return 0;
  let total = 0;
  let wsum = 0;
  for (const qt of q) {
    const w = weight(qt);
    wsum += w;
    let best = 0;
    for (const ct of c) {
      if (qt === ct) { best = 1; break; }
      if (qt.length >= 3 && (ct.startsWith(qt) || qt.startsWith(ct)) && Math.min(qt.length, ct.length) >= 3) {
        best = Math.max(best, 0.75);
      } else {
        const sim = trigramSim(qt, ct);
        if (sim > 0.5) best = Math.max(best, sim * 0.7);
      }
    }
    total += best * w;
  }
  // Small penalty for long candidate names that only match a fraction of their words
  // (state words like "raw" or "pulp" don't count as extra words).
  const extra = c.filter((t) => !NEUTRAL.has(t)).length || 1;
  const precision = Math.min(1, q.length / extra);
  return (total / wsum) * 0.85 + precision * 0.15;
}

// items: array; getText(item) -> string; bonus(item) -> number in [-0.3, 0.2]
export function rank(query, items, getText, { limit = 8, bonus = () => 0, minScore = 0.2, weight } = {}) {
  const scored = [];
  for (const it of items) {
    const s = scoreName(query, getText(it), weight);
    if (s >= minScore) scored.push({ it, s: s + bonus(it) });
  }
  scored.sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((x) => ({ ...x.it, _score: Math.round(x.s * 100) / 100 }));
}
