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

export async function exportAll() {
  const [entries, catalog, settings, weights] = await Promise.all([all('entries'), all('catalog'), all('settings'), all('weights')]);
  // The API key is personal: never put it in an export file.
  const safeSettings = settings.filter((s) => s.key !== 'geminiKey');
  return { app: 'diario-pasti', version: 2, exportedAt: new Date().toISOString(), entries, catalog, weights, settings: safeSettings };
}

export async function importAll(data, { replace = false } = {}) {
  if (!data || data.app !== 'diario-pasti') throw new Error('File non riconosciuto');
  if (replace) { await clear('entries'); await clear('catalog'); }
  let n = 0;
  for (const e of data.entries || []) { await put('entries', e); n++; }
  for (const c of data.catalog || []) { await put('catalog', c); n++; }
  for (const w of data.weights || []) { await put('weights', w); n++; }
  for (const s of data.settings || []) if (s.key !== 'geminiKey') await put('settings', s);
  return n;
}
