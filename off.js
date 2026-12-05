// Open Food Facts client (read-only). Data © Open Food Facts contributors, ODbL.
// Note: browsers do not let a page set a custom User-Agent; calls are few and cached.
import { brandSlug, rank } from './match.js';
import { cleanPer100 } from './nutrition.js';
import * as db from './db.js';

const WORLD = 'https://world.openfoodfacts.org';
const SEARCH = 'https://search.openfoodfacts.org/search';
const FIELDS = 'code,product_name,product_name_it,brands,quantity,product_quantity,serving_size,serving_quantity,nutriments,unique_scans_n';
const BRAND_TTL_MS = 30 * 24 * 3600 * 1000;
const MAX_BRAND_PAGES = 3;

const toNum = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

function brandText(b) {
  if (Array.isArray(b)) return b.map((x) => String(x).replace(/^[a-z]{2}:/, '')).join(', ');
  return String(b || '').split(',')[0].trim();
}

export function compactProduct(p) {
  if (!p) return null;
  const n = p.nutriments || {};
  let kcal = toNum(n['energy-kcal_100g']);
  if (kcal === null && toNum(n.energy_100g) !== null) kcal = toNum(n.energy_100g) / 4.184;
  return {
    code: String(p.code || ''),
    name: String(p.product_name_it || p.product_name || '').trim().slice(0, 120),
    brand: brandText(p.brands).slice(0, 60),
    quantity: String(p.quantity || '').slice(0, 40),
    packageG: toNum(p.product_quantity),
    servingG: toNum(p.serving_quantity),
    servingLabel: p.serving_size || '',
    scans: toNum(p.unique_scans_n) || 0,
    per100: cleanPer100({
      kcal,
      p: toNum(n.proteins_100g),
      c: toNum(n.carbohydrates_100g),
      f: toNum(n.fat_100g),
      fib: toNum(n.fiber_100g),
      sug: toNum(n.sugars_100g),
      sat: toNum(n['saturated-fat_100g']),
      salt: toNum(n.salt_100g),
    }),
  };
}

async function getJSON(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  try {
    return { status: res.status, data: JSON.parse(text) };
  } catch {
    throw new Error(res.status === 503 || res.status === 429
      ? 'Open Food Facts è sovraccarico o limita le richieste: riprova tra un minuto.'
      : `Risposta non valida da Open Food Facts (${res.status})`);
  }
}

export async function getProduct(code) {
  const clean = String(code).replace(/\D/g, '');
  if (!clean) return null;
  const { data } = await getJSON(`${WORLD}/api/v2/product/${clean}.json?fields=${FIELDS}`);
  if (!data || data.status !== 1 || !data.product) return null;
  return compactProduct({ code: clean, ...data.product });
}

async function fetchBrand(slug, countryFilter) {
  const out = [];
  for (let page = 1; page <= MAX_BRAND_PAGES; page++) {
    const country = countryFilter ? '&countries_tags_en=italy' : '';
    const url = `${WORLD}/api/v2/search?brands_tags=${encodeURIComponent(slug)}${country}&page_size=100&page=${page}&sort_by=unique_scans_n&fields=${FIELDS}`;
    const { data } = await getJSON(url);
    const products = (data?.products || []).map(compactProduct).filter((p) => p && p.name);
    out.push(...products);
    const count = data?.count || 0;
    if (page * 100 >= count || !products.length) break;
  }
  return out;
}

// All products of a brand sold in Italy (most scanned first), cached for 30 days.
export async function brandProducts(brand, { force = false } = {}) {
  const slug = brandSlug(brand);
  if (!slug) return [];
  if (!force) {
    const cached = await db.get('brandCache', slug).catch(() => null);
    const ttl = cached?.products?.length ? BRAND_TTL_MS : 24 * 3600 * 1000;
    if (cached && Date.now() - cached.fetchedAt < ttl) return cached.products;
  }
  let products = await fetchBrand(slug, true);
  if (!products.length) products = await fetchBrand(slug, false);
  await db.put('brandCache', { slug, brand, fetchedAt: Date.now(), products }).catch(() => {});
  return products;
}

export async function textSearch(query, limit = 20) {
  const url = `${SEARCH}?q=${encodeURIComponent(query)}&langs=it&page_size=${limit}&fields=${FIELDS}`;
  const { status, data } = await getJSON(url);
  if (status !== 200) return [];
  return (data?.hits || []).map(compactProduct).filter((p) => p && p.name);
}

export function hasNutrition(p) {
  return p.per100.kcal !== null && p.per100.p !== null && p.per100.c !== null && p.per100.f !== null;
}

// Shortlist for "brand + product name": brand catalogue first, free-text search as backup.
export async function findBranded(brand, product, limit = 8) {
  const query = product || brand;
  let list = [];
  let errors = [];
  if (brand) {
    try { list = await brandProducts(brand); } catch (e) { errors.push(e.message); }
  }
  const bonus = (p) => (hasNutrition(p) ? 0.05 : -0.3) + Math.min(0.1, Math.log10(1 + p.scans) / 20);
  let ranked = rank(query, list, (p) => p.name, { limit, bonus });
  if (!ranked.length || ranked[0]._score < 0.6) {
    try {
      const extra = await textSearch(`${brand || ''} ${product || ''}`.trim());
      const seen = new Set(ranked.map((p) => p.code));
      const more = rank(`${brand || ''} ${query}`, extra, (p) => `${p.brand} ${p.name}`, { limit, bonus, minScore: 0.15 })
        .filter((p) => !seen.has(p.code));
      ranked = [...ranked, ...more].sort((a, b) => b._score - a._score).slice(0, limit);
    } catch (e) { errors.push(e.message); }
  }
  return { candidates: ranked.filter(hasNutrition), errors };
}

export function productToCandidate(p) {
  return {
    source: 'off',
    ref: { off: p.code },
    name: p.name,
    brand: p.brand,
    detail: [p.brand, p.quantity].filter(Boolean).join(' · '),
    per100: p.per100,
    servingG: p.servingG,
    packageG: p.packageG,
    servingLabel: p.servingLabel,
    barcode: p.code,
  };
}
