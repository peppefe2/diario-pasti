// Synthetic FatSecret exports (invented foods and numbers) in Italian and English layouts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFatSecret, parsePortion, parseDay, catalogFromEntries } from './fatsecret.js';
import { scale, sumTotals } from './nutrition.js';

const IT = `#-------------------------------------------
# Food Diary Report - Detailed Report,"lunedì, marzo 2, 2026","martedì, marzo 3, 2026"
#-------------------------------------------

#-------------------------------------------
# Period Summary
#-------------------------------------------
Media Giornaliera,Cal ( kcal),Gras( g),Carb( g),Prot( g)
Totale,500,"10,5","60,2","30,1"

#-------------------------------------------
# Report Details
#-------------------------------------------
Data,Cal ( kcal),Gras( g),Sat( g),Carb( g),Fibre( g),Zucch( g),Prot( g),Sod( mg),Coles( mg),Potassio( mg)

"lunedì, marzo 2, 2026",700,"20,5","5,1","80,2","6,3","12,1","40,4",900,0,300
 Colazione,100,"2,5","1,2","15,1",0,"10,2","5,3",50,0,100
  Biscotti Prova,100,"2,5","1,2","15,1",0,"10,2","5,3",50,,
   2 biscotti (12,5 g)
 Pranzo,600,18,"3,9","65,1","6,3","1,9","35,1",850,0,200
  Pizza Finta Margherita,500,"14,2","3,1","60,0","5,1","1,9","20,2",800,,
"   1 pizza, 250 g"
  Olio di Prova,46,5,"0,7",0,0,0,0,0,0,0
   5 g
  Insalata Mista,54,"-0",0,"5,1","1,2",,"14,9",50,,
   1 porzione
 Cena,,,,,,,,,,
 Snacks/Altro,,,,,,,,,,

"martedì, marzo 3, 2026",30,"0,1",0,"7,5",1,6,"0,3",1,0,100
 Snacks/Altro,30,"0,1",0,"7,5",1,6,"0,3",1,0,100
  Mela Prova,30,"0,1",0,"7,5",1,6,"0,3",1,,
   60 g

Totale,730,"20,6","5,1","87,7","7,3","18,1","40,7",901,0,400
`;

const EN = `#-------------------------------------------
# Report Details
#-------------------------------------------
Date,Cals ( kcal),Fat( g),Sat( g),Carbs( g),Fiber( g),Sugar( g),Prot( g),Sod( mg),Chol( mg),Potassium( mg)
"Monday, March 2, 2026","1,250",40.5,10,150.25,10,20,60.75,1000,0,0
 Breakfast,"1,250",40.5,10,150.25,10,20,60.75,1000,0,0
  Test Granola,"1,250",40.5,10,150.25,10,20,60.75,1000,,
   1/2 kg
`;

test('dates and portions', () => {
  assert.equal(parseDay('martedì, dicembre 1, 2026'), '2026-12-01');
  assert.equal(parseDay('Monday, March 2, 2026'), '2026-03-02');
  assert.equal(parseDay('Totale'), null);
  assert.equal(parsePortion('125 g'), 125);
  assert.equal(parsePortion('2 fette (28 g)'), 56);
  assert.equal(parsePortion('1 pizza, 330 g'), 330);
  assert.equal(parsePortion('1 tazzina di caffè espresso (60 ml)'), 60);
  assert.equal(parsePortion('1/2 tazza (120 ml)'), 60);
  assert.equal(parsePortion('1 porzione'), null);
});

test('italian detailed report', () => {
  const r = parseFatSecret(IT);
  assert.equal(r.days, 2);
  assert.equal(r.entries.length, 5);
  const [bisc, pizza, oil, salad, apple] = r.entries;
  assert.equal(bisc.meal, 'colazione');
  assert.equal(bisc.grams, 25);
  assert.equal(pizza.grams, 250);
  assert.equal(pizza.per100.kcal, 200);
  assert.equal(oil.per100.kcal, 920, 'rounding overshoot kept so totals match FatSecret');
  assert.equal(salad.flags.length, 1, 'portion without grams is flagged');
  assert.equal(salad.per100.sug, null, 'empty field stays unknown');
  assert.equal(apple.meal, 'altro');
  assert.ok(Math.abs(apple.per100.salt - (1 * 2.5) / 1000 / 60 * 100) < 0.001);
  const tot = sumTotals(r.entries.map((e) => scale(e.per100, e.grams)));
  assert.ok(Math.abs(tot.kcal - 730) < 0.01, 'totals match the report');
  assert.equal(r.warnings.length, 1);
  // same file twice -> same ids, so a re-import overwrites instead of duplicating
  assert.deepEqual(parseFatSecret(IT).entries.map((e) => e.id), r.entries.map((e) => e.id));
  const cat = catalogFromEntries(r.entries);
  assert.equal(cat.length, 4, 'the flagged item stays out of the catalogue');
  const biscCat = cat.find((c) => c.name === 'Biscotti Prova');
  assert.equal(biscCat.servingG, 12.5);
  assert.equal(biscCat.servingLabel, 'biscotti (12,5 g)');
});

test('english report with thousands separators', () => {
  const r = parseFatSecret(EN);
  assert.equal(r.entries.length, 1);
  const e = r.entries[0];
  assert.equal(e.grams, 500);
  assert.equal(e.per100.kcal, 250);
  assert.equal(e.per100.c, 30.05);
  assert.equal(e.id, 'fs-2026-03-02-colazione-0');
});

// The same synthetic report after a trip through a spreadsheet: indentation stripped, rows padded
// with commas, accents double-encoded, and "0,DDD" values turned into integers.
function mangle(csv) {
  const lines = csv.split('\n').map((l) => {
    let x = l.replace(/^ +/, '');
    x = x.replace(/"0,(\d{3})"/g, (_, d) => String(Number(d)));
    const n = (x.match(/,/g) || []).length;
    return x + ','.repeat(Math.max(0, 10 - n));
  });
  const text = '﻿' + lines.join('\r\n');
  const bytes = new TextEncoder().encode(text);
  return Array.from(bytes, (b) => String.fromCharCode(b === 0x80 ? 0x20AC : b)).join(''); // read as Latin-1/cp1252
}

const IT_SAT = IT.replace('Biscotti Prova,100,"2,5","1,2"', 'Biscotti Prova,100,"2,5","0,125"');

test('report re-saved by a spreadsheet', () => {
  const clean = parseFatSecret(IT_SAT);
  const damaged = mangle(IT_SAT);
  assert.ok(damaged.includes('lunedÃ¬'), 'accents are double-encoded in the damaged copy');
  assert.ok(damaged.includes('Biscotti Prova,100,"2,5",125,'), 'decimal turned into an integer');
  const r = parseFatSecret(damaged);
  assert.equal(r.entries.length, clean.entries.length);
  assert.equal(r.repaired, 1);
  const strip = (e) => JSON.stringify([e.id, e.name, e.grams, e.per100, e.said]);
  assert.deepEqual(r.entries.map(strip), clean.entries.map(strip));
  assert.match(r.warnings[0], /Corretti 1 valori/);
  assert.equal(r.check.kcal.ok, true);
});
