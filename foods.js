// Generic foods from the ANSES-CIQUAL table, bundled with the app (works offline).
import { rank, buildIdf } from './match.js';
import { cleanPer100 } from './nutrition.js';

let cache = null;
let idf = null;

export async function loadFoods() {
  if (cache) return cache;
  const res = await fetch('./ciqual.json');
  const data = await res.json();
  const idx = Object.fromEntries(data.columns.map((c, i) => [c, i]));
  cache = data.rows.map((r) => ({
    code: r[idx.code],
    en: r[idx.name_en],
    fr: r[idx.name_fr],
    group: r[idx.group],
    per100: cleanPer100({
      kcal: r[idx.kcal], p: r[idx.p], c: r[idx.c], f: r[idx.f],
      fib: r[idx.fib], sug: r[idx.sug], sat: r[idx.sat], salt: r[idx.salt],
    }),
  }));
  idf = buildIdf(cache.map((f) => f.en));
  return cache;
}

const penalty = (f) => (/prepacked|canned|with |w |, home-made|reconstituted|sandwich|filled/i.test(f.en) ? -0.06 : 0)
  + (f.en.length < 32 ? 0.03 : 0)
  + (/\braw\b/i.test(f.en) ? 0.02 : 0)
  + (/nectar|compote|juice|dried|powder|puree|jam/i.test(f.en) ? -0.03 : 0);

// queries: one string or several (main term + fallback); results are merged, best score wins.
export async function searchFoods(queries, limit = 8) {
  const foods = await loadFoods();
  const list = (Array.isArray(queries) ? queries : [queries]).filter(Boolean);
  const best = new Map();
  for (const q of list) {
    for (const f of rank(q, foods, (x) => x.en, { limit: limit + 4, bonus: penalty, weight: idf, minScore: 0.25 })) {
      if (!best.has(f.code) || best.get(f.code)._score < f._score) best.set(f.code, f);
    }
  }
  return [...best.values()].sort((a, b) => b._score - a._score).slice(0, limit);
}

export function foodToCandidate(f) {
  return {
    source: 'ciqual',
    ref: { ciqual: f.code },
    name: f.en,
    detail: f.fr,
    per100: f.per100,
  };
}
