// Import of the FatSecret "Food Diary Report - Detailed Report" CSV (export from the app).
// Layout: a day row ("martedì, dicembre 1, 2026", totals...), meal rows indented by one space,
// food rows by two spaces, and the portion on the next row indented by three ("125 g", "2 fette (28 g)").
// The CSV gives totals per food; per-100 g values are derived from the portion weight.

const MONTHS = {
  gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8,
  settembre: 9, ottobre: 10, novembre: 11, dicembre: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8,
  september: 9, october: 10, november: 11, december: 12,
};

const MEALS = [
  [/^(colazione|breakfast)/i, 'colazione'],
  [/^(pranzo|lunch)/i, 'pranzo'],
  [/^(cena|dinner)/i, 'cena'],
  [/^(snack|spuntin|altro|other)/i, 'altro'],
];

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

const indent = (s) => (String(s).match(/^ */) || [''])[0].length;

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
  const rows = parseCSV(text.replace(/^﻿/, ''));
  const entries = [];
  const warnings = [];
  let cols = null;
  let day = null;
  let meal = null;
  let last = null;
  let seq = 0;

  const flush = () => {
    if (!last) return;
    const grams = last.grams;
    const unknown = !grams;
    const g = unknown ? 100 : grams;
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
    });
    if (unknown) warnings.push(`${last.date}: "${last.name}" (${last.portion || 'porzione mancante'}) importato con totali esatti ma senza grammi.`);
    last = null;
  };

  for (const r of rows) {
    const first = r[0] ?? '';
    if (/^\s*#/.test(first) || r.every((c) => !String(c).trim())) continue;

    if (!cols && /^(data|date)$/i.test(first.trim())) {
      decimalComma = /^data$/i.test(first.trim());
      cols = {};
      r.forEach((h, i) => {
        const hit = COLUMNS.find(([re]) => re.test(h.trim()));
        if (hit && cols[hit[1]] === undefined) cols[hit[1]] = i;
      });
      continue;
    }
    if (!cols) continue; // period summary before the details

    const lvl = indent(first);
    const label = first.trim();

    if (lvl === 0) {
      flush();
      const d = parseDay(label);
      if (d) { day = d; meal = null; } else day = null; // "Totale" row ends the data
      continue;
    }
    if (!day) continue;

    if (lvl === 1) {
      flush();
      const hit = MEALS.find(([re]) => re.test(label));
      meal = hit ? hit[1] : 'altro';
      continue;
    }
    if (lvl === 2 && r.length > 1) {
      flush();
      const val = (k) => (cols[k] === undefined ? null : num(r[cols[k]]));
      const sodium = val('sodium');
      last = {
        date: day,
        meal: meal || 'altro',
        n: entries.filter((e) => e.date === day && e.meal === (meal || 'altro')).length,
        name: label.slice(0, 120),
        portion: '',
        grams: null,
        totals: {
          kcal: val('kcal'), p: val('p'), c: val('c'), f: val('f'), fib: val('fib'), sug: val('sug'), sat: val('sat'),
          salt: sodium === null ? null : (sodium * 2.5) / 1000,
        },
      };
      continue;
    }
    if (lvl >= 3 && last) {
      // A portion containing a comma may arrive unquoted and split across fields: rejoin it.
      const portion = r.join(',').trim();
      last.portion = portion.slice(0, 120);
      last.grams = parsePortion(portion);
    }
  }
  flush();

  const dates = [...new Set(entries.map((e) => e.date))].sort();
  return { entries, warnings, days: dates.length, from: dates[0] || null, to: dates[dates.length - 1] || null };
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
