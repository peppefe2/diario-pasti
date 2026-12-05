// Nutrient math. All per100 objects are values per 100 g (or 100 ml, treated as grams).

export const NUTRIENTS = ['kcal', 'p', 'c', 'f', 'fib', 'sug', 'sat', 'salt'];

export const LABELS = {
  kcal: 'kcal', p: 'Proteine', c: 'Carboidrati', f: 'Grassi',
  fib: 'Fibre', sug: 'Zuccheri', sat: 'Saturi', salt: 'Sale',
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function emptyTotals() {
  return Object.fromEntries(NUTRIENTS.map((k) => [k, 0]));
}

// Physical limits per 100 g, plus 5% for rounding in source data (5 g of oil logged as 46 kcal):
// anything above is a data error, not food.
const MAX100 = { kcal: 950, p: 105, c: 105, f: 105, fib: 105, sug: 105, sat: 105, salt: 105 };

export function cleanPer100(src = {}) {
  const out = {};
  for (const k of NUTRIENTS) {
    const v = num(src[k]);
    out[k] = v === null || v < 0 || v > MAX100[k] ? null : v;
  }
  return out;
}

export function clampGrams(g) {
  const v = num(g);
  if (v === null || v < 0) return 0;
  return Math.min(v, 5000);
}

// Totals for a given weight. Missing nutrients stay null so the UI can tell "0" from "unknown".
export function scale(per100, grams) {
  const g = num(grams) ?? 0;
  const out = {};
  for (const k of NUTRIENTS) {
    const v = num(per100?.[k]);
    out[k] = v === null ? null : (v * g) / 100;
  }
  return out;
}

export function sumTotals(list) {
  const out = emptyTotals();
  for (const t of list) {
    for (const k of NUTRIENTS) out[k] += num(t?.[k]) ?? 0;
  }
  return out;
}

// Weighted per100 of a set of components [{grams, per100}].
export function combinePer100(components) {
  const grams = components.reduce((s, c) => s + (num(c.grams) ?? 0), 0);
  const per100 = {};
  for (const k of NUTRIENTS) {
    let known = true;
    let total = 0;
    for (const c of components) {
      const v = num(c.per100?.[k]);
      if (v === null) { known = false; break; }
      total += (v * (num(c.grams) ?? 0)) / 100;
    }
    per100[k] = known && grams > 0 ? (total * 100) / grams : null;
  }
  return { grams, per100 };
}

// Energy check: kcal ≈ 4·protein + 4·carbs + 9·fat + 2·fibre.
// Returns { ok, estimate, reason }. Catches common crowd-data mistakes
// (cooked values on a dry product, a wrong decimal, a missing digit).
export function atwaterCheck(per100) {
  const kcal = num(per100?.kcal);
  const p = num(per100?.p);
  const c = num(per100?.c);
  const f = num(per100?.f);
  if (kcal === null) return { ok: false, estimate: null, reason: 'kcal mancanti' };
  if (p === null || c === null || f === null) {
    return { ok: false, estimate: null, reason: 'macronutrienti incompleti' };
  }
  const estimate = 4 * p + 4 * c + 9 * f + 2 * (num(per100.fib) ?? 0);
  const diff = Math.abs(estimate - kcal);
  const rel = diff / Math.max(kcal, estimate, 1);
  if (diff > 25 && rel > 0.2) {
    return { ok: false, estimate, reason: `kcal dichiarate ${Math.round(kcal)}, dai macro ne risultano ${Math.round(estimate)}` };
  }
  return { ok: true, estimate, reason: '' };
}

export function fmt(v, digits = 0) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const m = 10 ** digits;
  return String(Math.round(v * m) / m).replace('.', ',');
}

// Grams from what the user said, using product metadata when the unit is a count.
export function gramsFor({ quantity, unit, llmGrams, servingG, packageG }) {
  const q = num(quantity) && quantity > 0 ? quantity : 1;
  if (unit === 'g' || unit === 'ml') return num(llmGrams) ?? q;
  if (unit === 'confezione' && num(packageG)) return q * packageG;
  if ((unit === 'pezzi' || unit === 'porzione') && num(servingG)) return q * servingG;
  if (unit === 'pezzi' && num(packageG) && packageG <= 250) return q * packageG;
  return num(llmGrams) ?? 100;
}
