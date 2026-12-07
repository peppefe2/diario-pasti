// Import of the FatSecret "Food Diary Report - Detailed Report" CSV (export from the app).
// Layout: a day row ("martedì, dicembre 1, 2026", totals...), then meal rows, food rows and, under each
// food, its portion ("125 g", "2 fette (28 g)"). FatSecret indents them with spaces, but rows are
// classified by content so the file still reads after a spreadsheet re-save (spaces stripped, padding
// commas, double-encoded accents, "0,054" turned into 54).
// The CSV gives totals per food; per-100 g values are derived from the portion weight.

const MONTHS = {
  gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8,
  settembre: 9, ottobre: 10, novembre: 11, dicembre: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8,
  september: 9, october: 10, november: 11, december: 12,
};

// Whole-label match: meal rows are recognised by name, not by indentation,
// because a spreadsheet re-save strips the leading spaces.
const MEALS = [
  [/^(colazione|breakfast)$/i, 'colazione'],
  [/^(pranzo|lunch)$/i, 'pranzo'],
  [/^(cena|dinner)$/i, 'cena'],
  [/^(snacks?\s*\/\s*(altro|other)|snacks?|spuntin[io]|merenda|altro|other)$/i, 'altro'],
];

// Bytes 0x80-0x9F of Windows-1252, to undo "Ã¨"-style double encoding.
const CP1252 = {
  0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88,
  0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93,
  0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B,
  0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F,
};

// A UTF-8 file read as Windows-1252 and saved again as UTF-8 turns "martedì" into "martedÃ¬".
export function fixMojibake(text) {
  if (!/Ã[\u0080-\u00BF]|â€|ï»¿/.test(text)) return text;
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c <= 0xFF) bytes[i] = c;
    else if (CP1252[c] !== undefined) bytes[i] = CP1252[c];
    else return text; // real non-Latin text: not double encoded
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return text;
  }
}

const COLUMNS = [
  [/^(cal|energ)/i, 'kcal'], [/^(gras|fat)/i, 'f'], [/^sat/i, 'sat'], [/^carb/i, 'c'],
  [/^fib/i, 'fib'], [/^(zucch|sug)/i, 'sug'], [/^prot/i, 'p'], [/^sod/i, 'sodium'],
];

// Same bounds as cleanPer100: physical limit + 5% rounding tolerance, so imported totals stay exact.
const LIMIT = { kcal: 950, p: 105, c: 105, f: 105, fib: 105, sug: 105, sat: 105, salt: 105 };

export function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// Italian exports use the decimal comma ("73,79"), English ones the decimal point ("73.79").
let decimalComma = true;

const num = (s) => {
  if (s === undefined || s === null) return null;
  const raw = String(s).trim();
  const t = decimalComma ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
  if (t === '') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
};

// "martedì, dicembre 1, 2026" / "Tuesday, December 1, 2026" -> "2026-12-01"
export function parseDay(s) {
  const m = String(s).trim().toLowerCase().match(/([a-zà-ù]+)\s+(\d{1,2}),\s*(\d{4})\s*$/);
  if (!m || !MONTHS[m[1]]) return null;
  return `${m[3]}-${String(MONTHS[m[1]]).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

const qty = (s) => {
  const t = s.trim();
  const frac = t.match(/^(\d+)\/(\d+)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  const mixed = t.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  return num(t);
};

// "125 g" -> 125; "2 fette (28 g)" -> 56; "1 pizza, 330 g" -> 330; "1 tazzina (60 ml)" -> 60
export function parsePortion(s) {
  const t = String(s || '').trim();
  let m = t.match(/^([\d.,/ ]+?)\s*(g|gr|ml|grammi)$/i);
  if (m) return qty(m[1]);
  m = t.match(/^([\d.,/ ]+?)\s+.*?[(,]\s*([\d.,]+)\s*(g|ml)\s*\)?$/i);
  if (m) {
    const n = qty(m[1]);
    const each = num(m[2]);
    if (n !== null && each !== null) return n * each;
  }
  m = t.match(/^([\d.,/ ]+?)\s*(kg|l)$/i);
  if (m && qty(m[1]) !== null) return qty(m[1]) * 1000;
  return null;
}

// A spreadsheet re-save can turn "0,054" into 54 (read as a thousands separator).
// Only physically impossible values are touched: saturated fat above total fat, sugars above
// carbohydrates, any nutrient above the portion weight. Returns how many values were fixed.
function repairTotals(t, grams) {
  let fixed = 0;
  const impossible = (k, v) => (k === 'sat' && t.f !== null && v > t.f + 0.01)
    || (k === 'sug' && t.c !== null && v > t.c + 0.01)
    || (grams && v > grams);
  for (const k of ['f', 'c', 'p', 'sat', 'sug', 'fib']) {
    const v = t[k];
    if (v === null || !Number.isInteger(v) || v < 1 || v > 999 || !impossible(k, v)) continue;
    if (!impossible(k, v / 1000)) { t[k] = v / 1000; fixed++; } else t[k] = null;
  }
  return fixed;
}

function per100From(totals, grams) {
  const out = {};
  for (const k of Object.keys(LIMIT)) {
    const v = totals[k];
    if (v === null || v === undefined || !grams) { out[k] = null; continue; }
    const x = (v * 100) / grams;
    out[k] = x >= 0 && x <= LIMIT[k] ? Math.round(x * 1000) / 1000 : null;
  }
  return out;
}

export function parseFatSecret(text) {
  decimalComma = true;
  const rows = parseCSV(fixMojibake(text).replace(/^﻿/, ''));
  const entries = [];
  const warnings = [];
  let cols = null;
  let day = null;
  let meal = null;
  let last = null;
  let seq = 0;
  let repaired = 0;
  let fileTotals = null;
  let declared = null;
  const val = (r, k) => (cols[k] === undefined ? null : num(r[cols[k]]));

  const flush = () => {
    if (!last) return;
    const grams = last.grams;
    const unknown = !grams;
    const g = unknown ? 100 : grams;
    repaired += repairTotals(last.totals, grams);
    entries.push({
      id: `fs-${last.date}-${last.meal}-${last.n}`,
      date: last.date,
      meal: last.meal,
      name: last.name,
      brand: '',
      grams: g,
      per100: per100From(last.totals, g),
      source: 'fatsecret',
      ref: null,
      said: last.portion,
      components: null,
      flags: unknown ? [`porzione "${last.portion || '?'}" non convertibile in grammi: i totali sono giusti, i grammi no`] : [],
      createdAt: new Date(`${last.date}T12:00:00`).getTime() + seq++,
      _totals: last.totals,
    });
    if (unknown) warnings.push(`${last.date}: "${last.name}" (${last.portion || 'porzione mancante'}) importato con totali esatti ma senza grammi.`);
    last = null;
  };

  for (const raw of rows) {
    const r = [...raw];
    while (r.length && !String(r[r.length - 1]).trim()) r.pop(); // padding added by spreadsheets
    if (!r.length) continue;
    const label = String(r[0]).trim();
    if (label.startsWith('#')) {
      // "# Food Diary Report - Detailed Report","martedì, dicembre 1, 2026","giovedì, dicembre 31, 2026"
      const a = parseDay(r[1] || '');
      const b = parseDay(r[2] || '');
      if (!declared && a && b) declared = { from: a <= b ? a : b, to: a <= b ? b : a };
      continue;
    }

    if (!cols && /^(data|date)$/i.test(label)) {
      decimalComma = /^data$/i.test(label);
      cols = {};
      r.forEach((h, i) => {
        const hit = COLUMNS.find(([re]) => re.test(String(h).trim()));
        if (hit && cols[hit[1]] === undefined) cols[hit[1]] = i;
      });
      continue;
    }
    if (!cols) continue; // period summary before the details

    const d = parseDay(label);
    if (d) { flush(); day = d; meal = null; continue; }
    if (/^(totale|total|totals)$/i.test(label)) {
      flush();
      day = null;
      fileTotals = { kcal: val(r, 'kcal'), f: val(r, 'f'), c: val(r, 'c'), p: val(r, 'p') };
      continue;
    }
    if (!day) continue;

    const mealHit = MEALS.find(([re]) => re.test(label));
    if (mealHit) { flush(); meal = mealHit[1]; continue; }

    if (label && val(r, 'kcal') !== null) {
      flush();
      const sodium = val(r, 'sodium');
      const m = meal || 'altro';
      last = {
        date: day,
        meal: m,
        n: entries.filter((e) => e.date === day && e.meal === m).length,
        name: label.slice(0, 120),
        portion: '',
        grams: null,
        totals: {
          kcal: val(r, 'kcal'), p: val(r, 'p'), c: val(r, 'c'), f: val(r, 'f'), fib: val(r, 'fib'), sug: val(r, 'sug'), sat: val(r, 'sat'),
          salt: sodium === null ? null : (sodium * 2.5) / 1000,
        },
      };
      continue;
    }
    if (last && !last.portion) {
      // A portion containing a comma may arrive unquoted and split across fields: rejoin it.
      const portion = r.map((x) => String(x)).join(',').trim();
      last.portion = portion.slice(0, 120);
      last.grams = parsePortion(portion);
    }
  }
  flush();

  if (repaired) warnings.unshift(`Corretti ${repaired} valori rovinati da un foglio di calcolo (per esempio "0,054" diventato 54).`);

  // Cross-check with the "Totale" row of the file, when present.
  let check = null;
  if (fileTotals && entries.length) {
    check = {};
    for (const k of ['kcal', 'f', 'c', 'p']) {
      if (fileTotals[k] === null) continue;
      const sum = entries.reduce((s, e) => s + (e._totals[k] || 0), 0);
      check[k] = { file: fileTotals[k], computed: Math.round(sum * 100) / 100, ok: Math.abs(sum - fileTotals[k]) <= Math.max(1, fileTotals[k] * 0.005) };
    }
  }
  for (const e of entries) delete e._totals;

  const dates = [...new Set(entries.map((e) => e.date))].sort();
  const from = dates[0] || null;
  const to = dates[dates.length - 1] || null;
  // Days this file is authoritative for: from the start of the exported period to the last day with data.
  // Stopping at the last day with data means an older export can never wipe days logged after it.
  const replace = from ? { from: declared && declared.from < from ? declared.from : from, to } : null;
  return { entries, warnings, check, repaired, days: dates.length, from, to, declared, replace };
}

// One catalogue product per distinct food, with its most recent portion as the usual one.
export function catalogFromEntries(entries) {
  const byName = new Map();
  for (const e of [...entries].sort((a, b) => a.createdAt - b.createdAt)) {
    if (e.flags.length || e.per100.kcal === null) continue;
    const key = e.name.toLowerCase();
    const prev = byName.get(key);
    // "2 tazzine di caffè (60 ml)" -> one unit of 60 g labelled "tazzine di caffè (60 ml)"
    let unitG = e.grams;
    let unitLabel = '';
    const m = (e.said || '').match(/^\s*([\d.,/ ]+?)\s+(\D.*)$/);
    if (m && !/^(g|gr|ml|grammi)$/i.test(m[2].trim())) {
      const n = qty(m[1]);
      if (n && n > 0) { unitG = Math.round((e.grams / n) * 10) / 10; unitLabel = m[2].trim().slice(0, 40); }
    }
    byName.set(key, {
      id: `fs-${key.replace(/[^a-z0-9]+/g, '-').slice(0, 50)}`,
      kind: 'product',
      name: e.name,
      brand: '',
      barcode: '',
      per100: e.per100,
      servingG: unitG,
      servingLabel: unitLabel,
      packageG: null,
      source: 'fatsecret',
      ref: null,
      components: null,
      useCount: (prev?.useCount || 0) + 1,
      lastUsed: e.createdAt,
      createdAt: prev?.createdAt || e.createdAt,
    });
  }
  return [...byName.values()];
}
