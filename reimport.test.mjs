// Re-importing FatSecret exports: covered days are rewritten, manual entries and later days are kept.
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseFatSecret } from './fatsecret.js';
import * as db from './db.js';

const src = await readFile(new URL('./fatsecret.test.mjs', import.meta.url), 'utf8');
const OLDER = src.split('const IT = `')[1].split('`;')[0];
// Corrected in FatSecret: oil removed and salad changed on the 2nd, the 3rd deleted, the 4th added.
const NEWER = OLDER
  .replace('"martedì, marzo 3, 2026"\n#', '"mercoledì, marzo 4, 2026"\n#')
  .replace(/  Olio di Prova[^\n]*\n   5 g\n/, '')
  .replace('  Insalata Mista,54', '  Insalata Mista,80')
  .replace('"martedì, marzo 3, 2026",30', '"mercoledì, marzo 4, 2026",30');

async function importText(text) {
  const p = parseFatSecret(text);
  const entries = p.entries.map(db.cleanEntry).filter(Boolean);
  return db.replaceSourceInRange('fatsecret', p.replace.from, p.replace.to, entries);
}
const day = async (d) => (await db.entriesFor(d)).map((e) => `${e.source === 'fatsecret' ? '' : '*'}${e.name}`).sort();

test('newer export rewrites the covered days', async () => {
  assert.equal(await importText(OLDER), 0);
  await db.put('entries', db.cleanEntry({ id: 'manual-1', date: '2026-03-02', meal: 'cena', name: 'Voce manuale', grams: 100, per100: { kcal: 100 }, source: 'manual' }));
  assert.deepEqual(await day('2026-03-02'), ['*Voce manuale', 'Biscotti Prova', 'Insalata Mista', 'Olio di Prova', 'Pizza Finta Margherita']);

  const p = parseFatSecret(NEWER);
  assert.deepEqual(p.replace, { from: '2026-03-02', to: '2026-03-04' });
  const removed = await importText(NEWER);
  assert.equal(removed, 5);
  assert.deepEqual(await day('2026-03-02'), ['*Voce manuale', 'Biscotti Prova', 'Insalata Mista', 'Pizza Finta Margherita'], 'oil gone, no duplicate salad, manual entry kept');
  const salad = (await db.entriesFor('2026-03-02')).find((e) => e.name === 'Insalata Mista');
  assert.equal(Math.round((salad.per100.kcal * salad.grams) / 100), 80, 'corrected value wins');
  assert.deepEqual(await day('2026-03-03'), [], 'day deleted in FatSecret is cleared');
  assert.deepEqual(await day('2026-03-04'), ['Mela Prova']);
});

test('an older export imported later does not wipe more recent days', async () => {
  await importText(OLDER); // covers 2-3 March only
  assert.deepEqual(await day('2026-03-04'), ['Mela Prova'], 'the 4th, logged after that export, is untouched');
  assert.deepEqual(await day('2026-03-02'), ['*Voce manuale', 'Biscotti Prova', 'Insalata Mista', 'Olio di Prova', 'Pizza Finta Margherita']);
});
