// Run: node --test *.test.mjs   (needs `npm i fake-indexeddb` for the pipeline test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { atwaterCheck, gramsFor, combinePer100, scale, sumTotals } from './nutrition.js';
import { brandSlug, normalize, scoreName, rank } from './match.js';

test('atwater flags cooked values on dry pasta', () => {
  assert.equal(atwaterCheck({ kcal: 359, p: 13.5, c: 70.2, f: 2, fib: 3 }).ok, true);
  const bad = atwaterCheck({ kcal: 359, p: 1, c: 30, f: 1.7 });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /kcal dichiarate/);
  assert.equal(atwaterCheck({ kcal: 100, p: null, c: 1, f: 1 }).ok, false);
});

test('grams from units', () => {
  assert.equal(gramsFor({ quantity: 80, unit: 'g', llmGrams: 80 }), 80);
  assert.equal(gramsFor({ quantity: 1, unit: 'confezione', llmGrams: 125, packageG: 170 }), 170);
  assert.equal(gramsFor({ quantity: 2, unit: 'pezzi', llmGrams: 50, servingG: 12.5 }), 25);
  assert.equal(gramsFor({ quantity: 1, unit: 'pezzi', llmGrams: 150, packageG: 125 }), 125);
  assert.equal(gramsFor({ quantity: 1, unit: 'porzione', llmGrams: 300 }), 300);
});

test('combine and scale', () => {
  const { grams, per100 } = combinePer100([
    { grams: 100, per100: { kcal: 350, p: 12, c: 70, f: 2, fib: 3, sug: 3, sat: 0.4, salt: 0 } },
    { grams: 10, per100: { kcal: 900, p: 0, c: 0, f: 100, fib: 0, sug: 0, sat: 15, salt: 0 } },
  ]);
  assert.equal(grams, 110);
  assert.ok(Math.abs(per100.kcal - (350 + 90) / 1.1) < 0.01);
  const t = scale(per100, 110);
  assert.ok(Math.abs(t.kcal - 440) < 0.01);
  assert.equal(sumTotals([t, t]).kcal, t.kcal * 2);
  assert.equal(scale({ kcal: 100, p: null }, 50).p, null);
});

test('brand slug and matching', () => {
  assert.equal(brandSlug('Mulino Bianco'), 'mulino-bianco');
  assert.equal(brandSlug('Müller'), 'muller');
  assert.equal(normalize('Pâtes sèches'), 'pates seches');
  assert.ok(scoreName('yogurt greco 0%', 'Yogurt greco Total 0%') > scoreName('yogurt greco 0%', 'Yogurt intero al caffè'));
  const r = rank('mozzarella', [{ n: 'Mozzarella di latte' }, { n: 'Ricotta' }], (x) => x.n);
  assert.equal(r.length, 1);
});

test('import sanitises hostile files', async () => {
  globalThis.indexedDB ??= undefined;
  const { cleanEntry, cleanCatalog, cleanWeight } = await import('./db.js');
  assert.equal(cleanEntry({ date: '2026-12-05', meal: 'pranzo<script>' }), null);
  assert.equal(cleanEntry({ date: 'x', meal: 'pranzo' }), null);
  const e = cleanEntry({ id: '"><img src=x onerror=alert(1)>', date: '2026-12-05', meal: 'cena', name: 'a'.repeat(5000), grams: 1e9, per100: { kcal: 5000, p: -3, c: 10, f: 2 }, evil: 'x' });
  assert.notEqual(e.id, '"><img src=x onerror=alert(1)>');
  assert.equal(e.name.length, 120);
  assert.equal(e.grams, 5000);
  assert.equal(e.per100.kcal, null);
  assert.equal(e.per100.p, null);
  assert.equal(e.per100.c, 10);
  assert.equal('evil' in e, false);
  assert.equal(cleanCatalog({ name: 'Yogurt', barcode: 'abc' }).barcode, '');
  assert.equal(cleanWeight({ date: '2026-12-05', kg: 1000 }), null);
  assert.equal(cleanWeight({ date: '2026-12-05', kg: 72.44 }).kg, 72.4);
});
