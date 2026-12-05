// End-to-end pipeline with mocked Gemini and Open Food Facts responses.
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const here = new URL('.', import.meta.url);
const calls = [];

globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  calls.push(url);
  const json = (obj, status = 200) => ({ ok: status < 400, status, json: async () => obj, text: async () => JSON.stringify(obj) });
  if (url.endsWith('ciqual.json')) {
    const txt = await readFile(new URL('ciqual.json', here), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(txt), text: async () => txt };
  }
  if (url.includes('generativelanguage.googleapis.com')) {
    const body = JSON.parse(init.body);
    const sys = body.systemInstruction.parts[0].text;
    let out;
    if (sys.startsWith('Sei il parser')) {
      out = {
        meal: 'pranzo', day_offset: 0, items: [
          { text: '80 g di spaghetti', kind: 'generic', product: 'spaghetti', generic_en: 'Dried pasta, raw', quantity: 80, unit: 'g', grams: 80, state: 'crudo' },
          { text: 'uno yogurt Fage 0%', kind: 'brand', brand: 'Fage', product: 'yogurt greco 0%', generic_en: 'Greek yogurt, fat free', quantity: 1, unit: 'confezione', grams: 150, state: 'non_detto' },
          { text: 'una carbonara al ristorante', kind: 'dish', product: 'Carbonara', generic_en: 'Carbonara pasta', quantity: 1, unit: 'porzione', grams: 230, state: 'non_detto',
            components: [
              { generic_en: 'Dried pasta, raw', name_it: 'spaghetti', grams: 120 },
              { generic_en: 'Egg yolk, raw', name_it: 'tuorlo', grams: 40 },
              { generic_en: 'Pecorino cheese', name_it: 'pecorino', grams: 25 },
            ] },
        ],
      };
    } else {
      const keys = [...body.contents[0].parts[0].text.matchAll(/key=(\S+)/g)].map((m) => m[1]);
      out = { choices: keys.map((k) => ({ key: k, choice: 0 })) };
    }
    return json({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] });
  }
  if (url.includes('world.openfoodfacts.org/api/v2/search')) {
    return json({ count: 2, products: [
      { code: '5201054017616', product_name: 'Yogurt greco Total 0%', brands: 'Fage', quantity: '170 g', product_quantity: 170, nutriments: { 'energy-kcal_100g': 54, proteins_100g: 10.3, carbohydrates_100g: 3, fat_100g: 0, salt_100g: 0.1 }, unique_scans_n: 40 },
      { code: '5201054017630', product_name: 'Yogurt greco 5%', brands: 'Fage', quantity: '150 g', product_quantity: 150, nutriments: { 'energy-kcal_100g': 93, proteins_100g: 9, carbohydrates_100g: 3, fat_100g: 5 }, unique_scans_n: 10 },
    ] });
  }
  if (url.includes('search.openfoodfacts.org')) return json({ hits: [] });
  throw new Error(`unexpected fetch ${url}`);
};

const { interpret, itemTotals, itemGrams, displayName, itemToEntry, itemToCatalog } = await import('./resolve.js');

test('text to confirmed items', async () => {
  const out = await interpret('a pranzo 80 g di spaghetti, uno yogurt Fage 0% e una carbonara al ristorante', {
    key: 'test', model: 'gemini-test', catalog: [],
  });
  assert.equal(out.meal, 'pranzo');
  assert.equal(out.items.length, 3);

  const [pasta, yog, carb] = out.items;
  assert.equal(pasta.kind, 'generic');
  assert.equal(displayName(pasta), 'Spaghetti');
  assert.match(pasta.candidates[pasta.chosen].name, /Dried pasta, raw/);
  assert.equal(itemGrams(pasta), 80);
  assert.ok(itemTotals(pasta).kcal > 250 && itemTotals(pasta).kcal < 300);

  assert.equal(yog.kind, 'brand');
  assert.equal(displayName(yog), 'Yogurt greco Total 0%');
  assert.equal(itemGrams(yog), 170, 'one package = product_quantity');
  assert.ok(Math.abs(itemTotals(yog).kcal - 54 * 1.7) < 0.01);
  assert.equal(yog.saveToCatalog, true);

  assert.equal(carb.kind, 'dish');
  assert.equal(itemGrams(carb), 185);
  assert.ok(itemTotals(carb).kcal > 500);

  const entry = itemToEntry(yog, { date: '2026-12-05', meal: 'pranzo' });
  assert.equal(entry.source, 'off');
  assert.equal(entry.ref.off, '5201054017616');
  const cat = itemToCatalog(carb);
  assert.equal(cat.kind, 'dish');
  assert.equal(cat.components.length, 3);

  // Brand list fetched once, then served from cache.
  const before = calls.filter((u) => u.includes('api/v2/search')).length;
  await interpret('yogurt fage', { key: 'test', model: 'gemini-test', catalog: [] });
  const after = calls.filter((u) => u.includes('api/v2/search')).length;
  assert.equal(after, before, 'second lookup uses the 30-day brand cache');
});
