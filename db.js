import { cleanPer100, clampGrams } from './nutrition.js';

// Minimal IndexedDB layer. Everything stays on the phone.

const DB_NAME = 'diario-pasti';
const VERSION = 2;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('entries')) {
        const s = db.createObjectStore('entries', { keyPath: 'id' });
        s.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains('catalog')) {
        const s = db.createObjectStore('catalog', { keyPath: 'id' });
        s.createIndex('barcode', 'barcode');
      }
      if (!db.objectStoreNames.contains('brandCache')) db.createObjectStore('brandCache', { keyPath: 'slug' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('weights')) db.createObjectStore('weights', { keyPath: 'date' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = 'readonly') {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

export async function put(name, value) { return wrap((await store(name, 'readwrite')).put(value)); }
export async function get(name, key) { return wrap((await store(name)).get(key)); }
export async function del(name, key) { return wrap((await store(name, 'readwrite')).delete(key)); }
export async function all(name) { return wrap((await store(name)).getAll()); }
export async function clear(name) { return wrap((await store(name, 'readwrite')).clear()); }

export async function byIndex(name, index, value) {
  return wrap((await store(name)).index(index).getAll(value));
}

export async function getSetting(key, fallback = null) {
  const row = await get('settings', key);
  return row ? row.value : fallback;
}
export async function setSetting(key, value) { return put('settings', { key, value }); }

export async function entriesFor(date) {
  const list = await byIndex('entries', 'date', date);
  return list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function entriesBetween(from, to) {
  return wrap((await store('entries')).index('date').getAll(IDBKeyRange.bound(from, to)));
}

// Deletes every entry of `source` dated from..to and writes `entries`, all in one transaction:
// either the whole replacement happens or nothing changes.
export async function replaceSourceInRange(source, from, to, entries) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('entries', 'readwrite');
    const store = tx.objectStore('entries');
    let removed = 0;
    const cursorReq = store.index('date').openCursor(IDBKeyRange.bound(from, to));
    cursorReq.onsuccess = () => {
      const cur = cursorReq.result;
      if (cur) {
        if (cur.value.source === source) { cur.delete(); removed++; }
        cur.continue();
      } else {
        for (const e of entries) store.put(e);
      }
    };
    tx.oncomplete = () => resolve(removed);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Importazione annullata'));
  });
}

export async function exportAll() {
  const [entries, catalog, settings, weights] = await Promise.all([all('entries'), all('catalog'), all('settings'), all('weights')]);
  // The API key is personal: never put it in an export file.
  const safeSettings = settings.filter((s) => s.key !== 'geminiKey');
  return { app: 'diario-pasti', version: 2, exportedAt: new Date().toISOString(), entries, catalog, weights, settings: safeSettings };
}

// ---- import: every field is re-validated, nothing is stored as received ----
const MEALS = ['colazione', 'pranzo', 'cena', 'altro'];
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const str = (s, n = 120) => (typeof s === 'string' ? s.slice(0, n) : '');
const idOf = (s) => (typeof s === 'string' && /^[\w-]{1,64}$/.test(s) ? s : uid());
const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function cleanRef(r) {
  if (!r || typeof r !== 'object') return null;
  const out = {};
  for (const k of ['off', 'ciqual', 'catalog', 'barcode']) {
    const v = r[k];
    if (typeof v === 'string' && /^[\w-]{1,64}$/.test(v)) out[k] = v;
    else if (finite(v) !== null) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

function cleanComponents(list) {
  if (!Array.isArray(list)) return null;
  return list.slice(0, 40).map((c) => ({
    name: str(c?.name) || 'Ingrediente', grams: clampGrams(c?.grams), per100: cleanPer100(c?.per100), source: str(c?.source, 20),
  }));
}

export function cleanEntry(e) {
  if (!e || typeof e !== 'object' || !isDate(e.date) || !MEALS.includes(e.meal)) return null;
  return {
    id: idOf(e.id), date: e.date, meal: e.meal,
    name: str(e.name) || 'Voce', brand: str(e.brand, 60), grams: clampGrams(e.grams),
    per100: cleanPer100(e.per100), source: str(e.source, 20), ref: cleanRef(e.ref), said: str(e.said, 500),
    components: cleanComponents(e.components),
    flags: Array.isArray(e.flags) ? e.flags.slice(0, 5).map((f) => str(f, 200)) : [],
    createdAt: finite(e.createdAt) ?? Date.now(),
  };
}

export function cleanCatalog(c) {
  if (!c || typeof c !== 'object' || !str(c.name)) return null;
  const g = (v) => (finite(v) !== null && v > 0 && v <= 5000 ? v : null);
  return {
    id: idOf(c.id), kind: c.kind === 'dish' ? 'dish' : 'product', name: str(c.name), brand: str(c.brand, 60),
    barcode: typeof c.barcode === 'string' && /^\d{0,14}$/.test(c.barcode) ? c.barcode : '',
    per100: cleanPer100(c.per100), servingG: g(c.servingG), servingLabel: str(c.servingLabel, 40), packageG: g(c.packageG),
    source: str(c.source, 20), ref: cleanRef(c.ref), components: cleanComponents(c.components),
    useCount: Math.max(0, Math.min(1e6, Math.round(finite(c.useCount) ?? 0))),
    lastUsed: finite(c.lastUsed) ?? Date.now(), createdAt: finite(c.createdAt) ?? Date.now(),
  };
}

export function cleanWeight(w) {
  const kg = finite(w?.kg);
  if (!isDate(w?.date) || kg === null || kg < 20 || kg > 400) return null;
  return { date: w.date, kg: Math.round(kg * 10) / 10 };
}

function cleanSetting(s) {
  if (s?.key === 'geminiModel' && typeof s.value === 'string' && /^[\w.-]{1,80}$/.test(s.value)) return s;
  if (s?.key === 'goals' && s.value && typeof s.value === 'object') {
    const v = {};
    for (const k of ['kcal', 'p', 'c', 'f']) { const x = finite(s.value[k]); v[k] = x !== null && x > 0 && x < 20000 ? x : null; }
    return { key: 'goals', value: v };
  }
  return null; // the API key and anything unknown are never imported
}

export async function importAll(data, { replace = false } = {}) {
  if (!data || typeof data !== 'object' || data.app !== 'diario-pasti') throw new Error('File non riconosciuto');
  const entries = (Array.isArray(data.entries) ? data.entries : []).slice(0, 200000).map(cleanEntry).filter(Boolean);
  const catalog = (Array.isArray(data.catalog) ? data.catalog : []).slice(0, 20000).map(cleanCatalog).filter(Boolean);
  const weights = (Array.isArray(data.weights) ? data.weights : []).slice(0, 20000).map(cleanWeight).filter(Boolean);
  const settings = (Array.isArray(data.settings) ? data.settings : []).map(cleanSetting).filter(Boolean);
  if (replace) { await clear('entries'); await clear('catalog'); }
  for (const e of entries) await put('entries', e);
  for (const c of catalog) await put('catalog', c);
  for (const w of weights) await put('weights', w);
  for (const s of settings) await put('settings', s);
  return entries.length + catalog.length + weights.length;
}
