import * as db from './db.js';
import { h, clear, toast, sheet, field, dateStr, addDays, prettyDate, mealByTime } from './ui.js';
import { NUTRIENTS, LABELS, fmt, scale, sumTotals, cleanPer100, atwaterCheck } from './nutrition.js';
import {
  interpret, itemTotals, itemGrams, displayName, currentCandidate, chooseCandidate,
  itemFromCandidate, itemToEntry, itemToCatalog, catalogToCandidate,
} from './resolve.js';
import { getProduct, productToCandidate, hasNutrition, textSearch, findBranded } from './off.js';
import { searchFoods, foodToCandidate, loadFoods } from './foods.js';
import { listModels, pickDefaultModel, generateJSON } from './llm.js';
import { LABEL_SYSTEM, LABEL_SCHEMA } from './prompts.js';
import { scannerSupported, startScanner, photoToBase64 } from './scan.js';
import { voiceSupported, listen } from './voice.js';
import { rank, normalize } from './match.js';
import { barChart, lineChart } from './charts.js';
import { italianToCiqual } from './lexicon.js';
import { parseFatSecret, catalogFromEntries } from './fatsecret.js';

const VERSION = '1.1.2';
const MEALS = ['colazione', 'pranzo', 'cena', 'altro'];
const MEAL_LABEL = { colazione: 'Colazione', pranzo: 'Pranzo', cena: 'Cena', altro: 'Altro' };
const SOURCE_LABEL = {
  off: 'Open Food Facts', ciqual: 'CIQUAL', catalog: 'Catalogo', label: 'Etichetta',
  manual: 'Manuale', stima: 'Stima LLM', piatto: 'Piatto', estimate: 'Stima LLM', fatsecret: 'FatSecret',
};

const state = {
  view: 'diario',
  date: dateStr(),
  key: '',
  model: '',
  pending: { items: [], meal: null, mealManual: false, date: null, text: '' },
  goals: {},
  busy: false,
};

const $main = () => document.getElementById('main');

// ---------------------------------------------------------------- boot
async function boot() {
  if (window.top !== window.self) {
    document.body.textContent = 'Per sicurezza il diario non funziona dentro altre pagine: aprilo direttamente da peppefe2.github.io/diario-pasti.';
    return;
  }
  if ('serviceWorker' in navigator) {
    // When a new version takes over an open page, reload once so the page and its files match.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  state.key = await db.getSetting('geminiKey', '');
  state.model = await db.getSetting('geminiModel', '');
  state.goals = await db.getSetting('goals', {});
  const saved = await db.getSetting('pending', null);
  if (saved?.items) state.pending = saved;
  navigator.storage?.persist?.().catch(() => {});
  loadFoods().catch(() => {});
  window.addEventListener('hashchange', route);
  route();
}

function route() {
  const v = (location.hash || '#diario').slice(1);
  state.view = ['diario', 'aggiungi', 'andamento', 'catalogo', 'impostazioni'].includes(v) ? v : 'diario';
  for (const a of document.querySelectorAll('.tabbar a')) a.classList.toggle('active', a.dataset.view === state.view);
  render();
}

function go(view) {
  if (location.hash === `#${view}`) render();
  else location.hash = view;
}

function render() {
  const main = clear($main());
  window.scrollTo(0, 0);
  if (state.view === 'diario') renderDiary(main);
  else if (state.view === 'aggiungi') renderAdd(main);
  else if (state.view === 'andamento') renderProgress(main);
  else if (state.view === 'catalogo') renderCatalog(main);
  else renderSettings(main);
}

async function savePending() {
  await db.setSetting('pending', state.pending).catch(() => {});
}

function macroLine(t) {
  return h('span', { class: 'macros' },
    h('b', {}, `${fmt(t.kcal)} kcal`), ' · P ', fmt(t.p), ' · C ', fmt(t.c), ' · G ', fmt(t.f));
}

// ---------------------------------------------------------------- diary
async function renderDiary(main) {
  const entries = await db.entriesFor(state.date);
  const totals = sumTotals(entries.map((e) => scale(e.per100, e.grams)));

  main.append(
    h('header', { class: 'daybar' },
      h('button', { class: 'icon-btn', 'aria-label': 'Giorno precedente', onclick: () => { state.date = addDays(state.date, -1); render(); } }, '‹'),
      h('div', { class: 'daytitle' },
        h('h1', {}, prettyDate(state.date)),
        state.date !== dateStr() ? h('button', { class: 'link', onclick: () => { state.date = dateStr(); render(); } }, 'torna a oggi') : null),
      h('button', { class: 'icon-btn', 'aria-label': 'Giorno successivo', onclick: () => { state.date = addDays(state.date, 1); render(); } }, '›')),
  );

  if (!state.key) {
    main.append(h('div', { class: 'notice' },
      'Per interpretare testo e voce serve una chiave Gemini gratuita. ',
      h('a', { href: '#impostazioni' }, 'Aggiungila nelle impostazioni'), '. Barcode, ricerca e catalogo funzionano anche senza.'));
  }

  const g = state.goals || {};
  const left = g.kcal ? g.kcal - totals.kcal : null;
  const bar = (v, goal) => (goal ? h('span', { class: 'bar-track' }, h('span', { class: `bar-fill${v > goal * 1.05 ? ' over' : ''}`, style: { width: `${Math.min(100, (v / goal) * 100)}%` } })) : null);
  main.append(h('section', { class: 'totals' },
    h('div', { class: 'kcal-big' }, h('span', { class: 'num' }, fmt(totals.kcal)), h('span', { class: 'unit' }, g.kcal ? `/ ${fmt(g.kcal)} kcal` : 'kcal')),
    g.kcal ? h('div', { class: 'kcal-left' }, bar(totals.kcal, g.kcal), h('span', {}, left >= 0 ? `restano ${fmt(left)} kcal` : `oltre di ${fmt(-left)} kcal`)) : null,
    h('div', { class: 'macro-grid' },
      ...['p', 'c', 'f'].map((k) => h('div', { class: `macro m-${k}` },
        h('span', { class: 'v' }, g[k] ? `${fmt(totals[k])} / ${fmt(g[k])} g` : `${fmt(totals[k])} g`),
        h('span', { class: 'l' }, LABELS[k]), bar(totals[k], g[k])))),
    h('div', { class: 'micro-row' },
      ...['fib', 'sug', 'sat', 'salt'].map((k) => h('span', {}, `${LABELS[k]} ${fmt(totals[k], 1)} g`)))));

  for (const meal of MEALS) {
    const list = entries.filter((e) => e.meal === meal);
    const sub = sumTotals(list.map((e) => scale(e.per100, e.grams)));
    const sec = h('section', { class: 'meal' },
      h('div', { class: 'meal-head' },
        h('h2', {}, MEAL_LABEL[meal]),
        h('span', { class: 'meal-kcal' }, list.length ? `${fmt(sub.kcal)} kcal` : ''),
        h('button', { class: 'chip-btn', onclick: () => copyMeal(meal), title: 'Copia lo stesso pasto da ieri' }, '↻ come ieri'),
        h('button', { class: 'chip-btn add', 'aria-label': `Aggiungi a ${MEAL_LABEL[meal]}`, onclick: () => startAdd(meal) }, '+')));
    if (!list.length) sec.append(h('p', { class: 'empty' }, 'Niente registrato.'));
    for (const e of list) {
      const t = scale(e.per100, e.grams);
      sec.append(h('button', { class: 'entry', onclick: () => editEntry(e) },
        h('span', { class: 'entry-name' }, e.name, e.brand ? h('small', {}, ` · ${e.brand}`) : null,
          e.flags?.length ? h('span', { class: 'warn-dot', title: e.flags.join('; ') }, ' ⚠') : null),
        h('span', { class: 'entry-g' }, `${fmt(e.grams)} g`),
        h('span', { class: 'entry-kcal' }, `${fmt(t.kcal)} kcal`)));
    }
    main.append(sec);
  }

  main.append(h('div', { class: 'fab-space' }));
  main.append(h('button', { class: 'fab', 'aria-label': 'Registra a voce', onclick: () => startAdd(null, true) }, h('span', { class: 'mic' }, '🎙'), 'Parla'));
}

function startAdd(meal, voice = false) {
  if (meal) { state.pending.meal = meal; state.pending.mealManual = true; }
  state.pending.date = state.date;
  state.autoVoice = voice;
  go('aggiungi');
}

async function copyMeal(meal) {
  const prev = (await db.entriesFor(addDays(state.date, -1))).filter((e) => e.meal === meal);
  if (!prev.length) return toast(`Ieri a ${MEAL_LABEL[meal].toLowerCase()} non c'è niente da copiare.`);
  for (const e of prev) await db.put('entries', { ...e, id: db.uid(), date: state.date, createdAt: Date.now() });
  toast(`Copiate ${prev.length} voci da ieri.`, 'ok');
  render();
}

function editEntry(e) {
  const grams = h('input', { type: 'number', inputmode: 'decimal', min: '0', step: '1', value: String(Math.round(e.grams)) });
  const meal = h('select', {}, ...MEALS.map((m) => h('option', { value: m, selected: m === e.meal }, MEAL_LABEL[m])));
  const date = h('input', { type: 'date', value: e.date });
  const preview = h('p', { class: 'preview' });
  const update = () => { preview.replaceChildren(macroLine(scale(e.per100, Number(grams.value) || 0))); };
  grams.addEventListener('input', update);
  update();
  const n = e.per100 || {};
  const content = h('div', {},
    h('p', { class: 'muted' }, `${SOURCE_LABEL[e.source] || e.source} · per 100 g: ${fmt(n.kcal)} kcal, P ${fmt(n.p, 1)}, C ${fmt(n.c, 1)}, G ${fmt(n.f, 1)}`),
    e.said ? h('p', { class: 'muted' }, `Detto: “${e.said}”`) : null,
    e.flags?.length ? h('p', { class: 'warn' }, `⚠ ${e.flags.join('; ')}`) : null,
    e.components?.length ? h('ul', { class: 'components' }, ...e.components.map((c) => h('li', {}, `${c.name}: ${fmt(c.grams)} g`))) : null,
    h('div', { class: 'row' }, field('Grammi', grams), field('Pasto', meal), field('Giorno', date)),
    preview,
    h('div', { class: 'actions' },
      h('button', { class: 'btn danger', onclick: async () => { await db.del('entries', e.id); s.close(); toast('Voce eliminata.'); render(); } }, 'Elimina'),
      h('button', { class: 'btn', onclick: async () => { await addEntryToCatalog(e); s.close(); } }, 'Salva nel catalogo'),
      h('button', { class: 'btn primary', onclick: async () => {
        await db.put('entries', { ...e, grams: Number(grams.value) || 0, meal: meal.value, date: date.value || e.date });
        s.close(); render();
      } }, 'Salva')));
  const s = sheet(e.name, content);
}

async function addEntryToCatalog(e) {
  const catalog = await db.all('catalog');
  const exists = catalog.find((c) => normalize(`${c.brand} ${c.name}`) === normalize(`${e.brand} ${e.name}`));
  if (exists) return toast('È già nel catalogo.');
  await db.put('catalog', {
    id: db.uid(), kind: e.components?.length ? 'dish' : 'product', name: e.name, brand: e.brand || '',
    barcode: e.ref?.off || '', per100: e.per100, servingG: e.grams, servingLabel: 'porzione', packageG: null,
    source: e.source, ref: e.ref, components: e.components || null, useCount: 1, lastUsed: Date.now(), createdAt: Date.now(),
  });
  toast('Aggiunto al catalogo.', 'ok');
}

// ---------------------------------------------------------------- add / confirm
function renderAdd(main) {
  const p = state.pending;
  if (!p.date) p.date = state.date;
  if (!p.meal) p.meal = mealByTime();

  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  const text = h('textarea', {
    rows: 3,
    placeholder: 'Es. a pranzo 80 g di spaghetti Barilla al pomodoro, una mozzarella Granarolo e una mela',
    value: p.text || '',
  });
  text.addEventListener('input', () => { p.text = text.value; savePending(); });

  const chips = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Pasto' },
    ...MEALS.map((m) => h('button', {
      class: `chip${p.meal === m ? ' on' : ''}`, role: 'radio', 'aria-checked': String(p.meal === m),
      onclick: () => { p.meal = m; p.mealManual = true; savePending(); render(); },
    }, MEAL_LABEL[m])));
  const date = h('input', { type: 'date', value: p.date, onchange: (ev) => { p.date = ev.target.value; savePending(); } });

  let rec = null;
  let autoRun = state.autoVoice && voiceSupported();
  state.autoVoice = false;
  const micBtn = h('button', { class: 'btn mic-btn', type: 'button' }, '🎙 Parla');
  micBtn.addEventListener('click', () => {
    if (rec) { rec.stop(); return; }
    if (!voiceSupported()) return toast('Riconoscimento vocale non disponibile: usa il microfono della tastiera.', 'error');
    const before = text.value ? `${text.value.trim()} ` : '';
    micBtn.classList.add('recording');
    micBtn.textContent = '■ Stop';
    rec = listen({
      onText: (t) => { text.value = before + t; p.text = text.value; },
      onError: (m) => toast(m, 'error'),
      onEnd: () => {
        rec = null; micBtn.classList.remove('recording'); micBtn.textContent = '🎙 Parla'; savePending();
        if (text.value.trim() && autoRun) { autoRun = false; runInterpret(text.value, status); }
      },
    });
  });

  const go2 = h('button', { class: 'btn primary', type: 'button', onclick: () => runInterpret(text.value, status) }, 'Interpreta');

  main.append(
    h('h1', { class: 'view-title' }, 'Aggiungi'),
    h('div', { class: 'add-top' }, chips, field('Giorno', date)),
    h('div', { class: 'input-box' }, text, h('div', { class: 'input-actions' }, micBtn, go2)),
    h('div', { class: 'tools' },
      h('button', { class: 'tool', onclick: openScanner }, h('span', { 'aria-hidden': 'true' }, '▥'), 'Barcode'),
      h('button', { class: 'tool', onclick: openLabelPhoto }, h('span', { 'aria-hidden': 'true' }, '◰'), 'Foto etichetta'),
      h('button', { class: 'tool', onclick: openManualSearch }, h('span', { 'aria-hidden': 'true' }, '⌕'), 'Cerca')),
    status,
  );

  const list = h('div', { class: 'pending' });
  main.append(list);
  renderPending(list);

  if (autoRun) setTimeout(() => micBtn.click(), 150);
}

async function runInterpret(text, status) {
  if (state.busy) return;
  if (!text.trim()) return toast('Scrivi o detta cosa hai mangiato.');
  if (text.length > 1500) return toast('Testo troppo lungo: dividi il pasto in più frasi.', 'error');
  if (!state.key) return toast('Aggiungi prima la chiave Gemini nelle impostazioni.', 'error');
  state.busy = true;
  status.className = 'status busy';
  try {
    const catalog = (await db.all('catalog')).sort((a, b) => (b.useCount || 0) - (a.useCount || 0));
    const out = await interpret(text, {
      key: state.key, model: state.model, catalog,
      onStep: (s) => { status.textContent = s; },
    });
    const p = state.pending;
    if (out.meal) p.meal = out.meal;
    if (out.dayOffset) p.date = addDays(dateStr(), out.dayOffset);
    p.items.push(...out.items);
    p.text = '';
    status.textContent = out.items.length ? 'Controlla le voci e salva.' : 'Non ho riconosciuto alimenti nella frase.';
    status.className = 'status';
    await savePending();
    render();
  } catch (e) {
    status.textContent = e.message;
    status.className = 'status error';
  } finally {
    state.busy = false;
  }
}

function sourceBadge(cand) {
  const src = cand ? (cand.source === 'catalog' ? 'catalog' : cand.source) : 'stima';
  return h('span', { class: `badge s-${src}` }, SOURCE_LABEL[src] || src);
}

function renderPending(list) {
  const p = state.pending;
  clear(list);
  if (!p.items.length) return;
  for (const item of p.items) list.append(itemCard(item, list));
  const tot = sumTotals(p.items.map(itemTotals));
  list.append(h('div', { class: 'confirm-bar' },
    h('div', {}, h('div', { class: 'muted' }, `${MEAL_LABEL[p.meal]} · ${prettyDate(p.date)}`), macroLine(tot)),
    h('div', { class: 'confirm-actions' },
      h('button', { class: 'btn', onclick: async () => { p.items = []; await savePending(); render(); } }, 'Svuota'),
      h('button', { class: 'btn primary', onclick: saveAll }, 'Salva nel diario'))));
}

function itemCard(item, list) {
  const refresh = async () => { await savePending(); renderPending(list); };
  const cand = currentCandidate(item);
  const totals = itemTotals(item);
  const card = h('article', { class: 'item' });

  const grams = h('input', {
    type: 'number', inputmode: 'decimal', min: '0', step: '1', class: 'grams',
    value: String(Math.round(itemGrams(item))), 'aria-label': 'Grammi',
    disabled: item.kind === 'dish',
  });
  const live = h('div', { class: 'live' }, macroLine(totals));
  grams.addEventListener('input', () => {
    item.grams = Number(grams.value) || 0;
    item.gramsEdited = true;
    live.replaceChildren(macroLine(itemTotals(item)));
  });
  grams.addEventListener('change', refresh);

  card.append(
    h('div', { class: 'item-head' },
      h('div', {},
        h('h3', {}, displayName(item)),
        h('div', { class: 'item-sub' }, item.kind === 'dish' ? h('span', { class: 'badge s-piatto' }, 'Piatto') : sourceBadge(cand),
          cand?.source === 'ciqual' ? h('span', { class: 'muted' }, ` ${cand.name}`) : (cand?.detail ? h('span', { class: 'muted' }, ` ${cand.detail}`) : null))),
      h('button', { class: 'icon-btn', 'aria-label': 'Rimuovi', onclick: async () => { state.pending.items = state.pending.items.filter((x) => x !== item); await refresh(); } }, '✕')),
    item.said ? h('p', { class: 'said' }, `“${item.said}”`) : null,
    h('div', { class: 'item-row' }, h('label', { class: 'grams-wrap' }, grams, h('span', {}, 'g')), live),
  );

  for (const f of item.flags || []) card.append(h('p', { class: 'warn' }, `⚠ ${f}`));
  for (const e of item.errors || []) card.append(h('p', { class: 'warn' }, `⚠ ${e}`));

  if (item.kind === 'dish') {
    const ul = h('div', { class: 'components' });
    for (const c of item.components) ul.append(componentRow(c, item, list));
    card.append(ul);
  }

  const actions = h('div', { class: 'item-actions' });
  if (item.kind !== 'dish' && item.candidates.length > 1) {
    actions.append(h('button', { class: 'link', onclick: () => chooseSheet(item, refresh) }, `Cambia voce (${item.candidates.length})`));
  }
  if (item.kind !== 'dish') actions.append(h('button', { class: 'link', onclick: () => manualValues(item, refresh) }, 'Valori a mano'));
  const save = h('input', { type: 'checkbox', checked: !!item.saveToCatalog });
  save.addEventListener('change', async () => { item.saveToCatalog = save.checked; await savePending(); });
  if (!(cand?.source === 'catalog')) actions.append(h('label', { class: 'check' }, save, ' salva nel catalogo'));
  card.append(actions);
  return card;
}

function componentRow(c, dish, list) {
  const refresh = async () => { await savePending(); renderPending(list); };
  const cand = currentCandidate(c);
  const g = h('input', { type: 'number', inputmode: 'decimal', min: '0', step: '1', class: 'grams small', value: String(Math.round(c.grams)), 'aria-label': `Grammi di ${c.name}` });
  g.addEventListener('change', async () => { c.grams = Number(g.value) || 0; c.gramsEdited = true; await refresh(); });
  return h('div', { class: 'comp' },
    h('div', { class: 'comp-name' }, h('span', {}, c.name), h('small', { class: 'muted' }, cand ? ` → ${cand.name}` : ' → stima LLM')),
    h('label', { class: 'grams-wrap' }, g, h('span', {}, 'g')),
    h('button', { class: 'link', onclick: () => chooseSheet(c, refresh) }, 'cambia'),
    c.flags?.length ? h('span', { class: 'warn-dot', title: c.flags.join('; ') }, '⚠') : null);
}

function chooseSheet(item, refresh) {
  const body = h('div', { class: 'cands' });
  const s = sheet('Scegli la voce', body);
  item.candidates.forEach((c, i) => {
    const n = c.per100;
    const check = atwaterCheck(n);
    body.append(h('button', {
      class: `cand${i === item.chosen ? ' on' : ''}`,
      onclick: async () => { chooseCandidate(item, i); s.close(); await refresh(); },
    },
      h('span', { class: 'cand-name' }, c.name, c.detail ? h('small', {}, ` · ${c.detail}`) : null),
      h('span', { class: 'cand-meta' }, sourceBadge(c), ` ${fmt(n.kcal)} kcal · P ${fmt(n.p, 1)} · C ${fmt(n.c, 1)} · G ${fmt(n.f, 1)} /100 g`,
        check.ok ? null : h('span', { class: 'warn' }, ' ⚠ incoerente'))));
  });
  if (item.estimate) {
    body.append(h('button', { class: `cand${item.chosen < 0 ? ' on' : ''}`, onclick: async () => { chooseCandidate(item, -1); s.close(); await refresh(); } },
      h('span', { class: 'cand-name' }, 'Stima dell\'LLM'),
      h('span', { class: 'cand-meta' }, `${fmt(item.estimate.kcal)} kcal/100 g`)));
  }
}

function per100Inputs(per100 = {}) {
  const inputs = {};
  const grid = h('div', { class: 'grid4' });
  for (const k of NUTRIENTS) {
    inputs[k] = h('input', { type: 'number', inputmode: 'decimal', step: 'any', min: '0', value: per100[k] ?? '' });
    grid.append(field(`${LABELS[k]}${k === 'kcal' ? '' : ' (g)'}`, inputs[k]));
  }
  const read = () => cleanPer100(Object.fromEntries(NUTRIENTS.map((k) => [k, inputs[k].value === '' ? null : Number(inputs[k].value)])));
  return { grid, read };
}

function manualValues(item, refresh) {
  const cand = currentCandidate(item);
  const name = h('input', { type: 'text', value: cand?.name || item.name });
  const { grid, read } = per100Inputs(cand?.per100 || {});
  const s = sheet('Valori per 100 g', h('div', {},
    field('Nome', name), grid,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: async () => {
      const per100 = read();
      if (per100.kcal === null) return toast('Servono almeno le kcal.', 'error');
      item.candidates.push({ source: 'manual', ref: null, name: name.value || item.name, brand: cand?.brand || '', detail: 'inserito a mano', per100 });
      chooseCandidate(item, item.candidates.length - 1);
      s.close(); await refresh();
    } }, 'Usa questi valori'))));
}

async function addPendingItem(item) {
  state.pending.items.push(item);
  await savePending();
  if (state.view === 'aggiungi') render(); else go('aggiungi');
}

async function saveAll() {
  const p = state.pending;
  const catalog = await db.all('catalog');
  for (const item of p.items) {
    const entry = itemToEntry(item, { date: p.date, meal: p.meal });
    await db.put('entries', entry);
    const cand = currentCandidate(item);
    if (cand?.source === 'catalog') {
      const c = catalog.find((x) => x.id === cand.catalogId);
      if (c) await db.put('catalog', { ...c, useCount: (c.useCount || 0) + 1, lastUsed: Date.now() });
    } else if (item.saveToCatalog && (cand || item.kind === 'dish')) {
      const rec = itemToCatalog(item);
      const dup = catalog.find((c) => (rec.barcode && c.barcode === rec.barcode)
        || normalize(`${c.brand} ${c.name}`) === normalize(`${rec.brand} ${rec.name}`));
      if (dup) await db.put('catalog', { ...dup, per100: rec.per100, useCount: (dup.useCount || 0) + 1, lastUsed: Date.now() });
      else { await db.put('catalog', rec); catalog.push(rec); }
    }
  }
  const n = p.items.length;
  state.date = p.date;
  state.pending = { items: [], meal: null, mealManual: false, date: null, text: '' };
  await savePending();
  toast(`Salvate ${n} voci.`, 'ok');
  go('diario');
}

// ---------------------------------------------------------------- barcode
async function lookupBarcode(code) {
  const local = await db.byIndex('catalog', 'barcode', code);
  if (local.length) return { cand: catalogToCandidate(local[0]) };
  const p = await getProduct(code);
  if (!p) return { missing: 'not_found' };
  if (!hasNutrition(p)) return { missing: 'no_nutrition', product: p };
  return { cand: productToCandidate(p) };
}

function openScanner() {
  const video = h('video', { playsinline: true, muted: true, class: 'scanner' });
  const manual = h('input', { type: 'text', inputmode: 'numeric', placeholder: 'oppure scrivi il codice', 'aria-label': 'Codice a barre' });
  const msg = h('p', { class: 'muted' }, scannerSupported() ? 'Inquadra il codice a barre.' : 'Scanner non disponibile su questo browser: scrivi il codice.');
  let scanner = null;
  const handle = async (code) => {
    msg.textContent = `Cerco ${code}…`;
    try {
      const r = await lookupBarcode(code);
      if (r.cand) {
        s.close();
        const item = itemFromCandidate(r.cand, { grams: r.cand.servingG || 100, said: `barcode ${code}`, saveToCatalog: r.cand.source !== 'catalog' });
        await addPendingItem(item);
        toast(`${r.cand.name}: controlla i grammi.`, 'ok');
      } else {
        msg.textContent = r.missing === 'no_nutrition'
          ? `“${r.product.name || code}” è su Open Food Facts ma senza valori nutrizionali. Usa la foto dell'etichetta.`
          : 'Prodotto non trovato su Open Food Facts. Usa la foto dell\'etichetta.';
        state.labelBarcode = code;
      }
    } catch (e) { msg.textContent = e.message; }
  };
  const s = sheet('Barcode', h('div', {},
    scannerSupported() ? video : null, msg,
    h('div', { class: 'row' }, manual, h('button', { class: 'btn', onclick: () => manual.value.trim() && handle(manual.value.trim()) }, 'Cerca')),
    h('button', { class: 'btn', onclick: () => { s.close(); openLabelPhoto(); } }, 'Foto etichetta')),
  { onClose: () => scanner?.stop() });
  if (scannerSupported()) {
    scanner = startScanner(video);
    scanner.result.then((code) => code && handle(code)).catch((e) => { msg.textContent = `Fotocamera non disponibile: ${e.message}`; });
  }
}

// ---------------------------------------------------------------- label photo
function openLabelPhoto() {
  if (!state.key) return toast('La lettura dell\'etichetta usa Gemini: aggiungi la chiave nelle impostazioni.', 'error');
  const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' } });
  document.body.append(input);
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    toast('Leggo l\'etichetta…');
    try {
      const data = await photoToBase64(file);
      const out = await generateJSON({
        key: state.key, model: state.model, system: LABEL_SYSTEM, schema: LABEL_SCHEMA,
        parts: [{ inline_data: { mime_type: 'image/jpeg', data } }, { text: 'Trascrivi la tabella nutrizionale di questa confezione.' }],
        temperature: 0,
      });
      labelForm(out);
    } catch (e) { toast(e.message, 'error'); }
  });
  input.click();
}

function labelForm(out) {
  const v = (x) => (typeof x === 'number' && x >= 0 ? x : null);
  const name = h('input', { type: 'text', value: out.name || '' });
  const brand = h('input', { type: 'text', value: out.brand || '' });
  const barcode = h('input', { type: 'text', inputmode: 'numeric', value: (out.barcode || state.labelBarcode || '').replace(/\D/g, '') });
  const serving = h('input', { type: 'number', inputmode: 'decimal', value: v(out.serving_g) ?? '' });
  const pkg = h('input', { type: 'number', inputmode: 'decimal', value: v(out.package_g) ?? '' });
  const { grid, read } = per100Inputs(Object.fromEntries(NUTRIENTS.map((k) => [k, v(out[k])])));
  const s = sheet('Controlla i valori letti', h('div', {},
    h('p', { class: 'muted' }, 'Confronta con l\'etichetta: correggi se qualcosa non torna.'),
    h('div', { class: 'row' }, field('Nome', name), field('Marca', brand)),
    h('div', { class: 'row' }, field('Barcode', barcode), field('Porzione (g)', serving), field('Confezione (g)', pkg)),
    grid,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: async () => {
      const per100 = read();
      if (per100.kcal === null) return toast('Servono almeno le kcal.', 'error');
      const cand = {
        source: 'label', ref: { barcode: barcode.value || null }, name: name.value || 'Prodotto', brand: brand.value,
        detail: [brand.value, 'da etichetta'].filter(Boolean).join(' · '), per100,
        servingG: Number(serving.value) || null, packageG: Number(pkg.value) || null, barcode: barcode.value,
      };
      state.labelBarcode = null;
      s.close();
      await addPendingItem(itemFromCandidate(cand, { grams: cand.servingG || 100, said: 'foto etichetta', saveToCatalog: true }));
    } }, 'Aggiungi'))));
}

// ---------------------------------------------------------------- manual search
function openManualSearch() {
  const q = h('input', { type: 'search', placeholder: 'es. mela, Fage 0%, biscotti Pan di Stelle', 'aria-label': 'Cerca alimento' });
  const results = h('div', { class: 'cands' });
  const offBtn = h('button', { class: 'btn' }, 'Cerca su Open Food Facts');
  let timer = null;
  const pick = async (cand) => {
    s.close();
    await addPendingItem(itemFromCandidate(cand, { grams: cand.servingG || 100, said: q.value, saveToCatalog: cand.source === 'off' }));
  };
  const row = (c) => h('button', { class: 'cand', onclick: () => pick(c) },
    h('span', { class: 'cand-name' }, c.name, c.detail ? h('small', {}, ` · ${c.detail}`) : null),
    h('span', { class: 'cand-meta' }, sourceBadge(c), ` ${fmt(c.per100.kcal)} kcal/100 g`));
  const local = async () => {
    const text = q.value.trim();
    clear(results);
    if (text.length < 2) return;
    const catalog = await db.all('catalog');
    const cat = rank(text, catalog, (c) => `${c.brand || ''} ${c.name}`, { limit: 5, minScore: 0.35 }).map(catalogToCandidate);
    const foods = (await searchFoods([italianToCiqual(text), text], 8)).map(foodToCandidate);
    for (const c of [...cat, ...foods]) results.append(row(c));
    if (!results.childElementCount) results.append(h('p', { class: 'muted' }, 'Nessun risultato locale.'));
  };
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(local, 200); });
  offBtn.addEventListener('click', async () => {
    const text = q.value.trim();
    if (!text) return;
    offBtn.disabled = true;
    offBtn.textContent = 'Cerco…';
    try {
      const words = text.split(/\s+/);
      let found = (await textSearch(text)).filter(hasNutrition);
      if (!found.length && words.length > 1) {
        const { candidates } = await findBranded(words[words.length - 1], words.slice(0, -1).join(' '));
        found = candidates;
      }
      clear(results);
      if (!found.length) results.append(h('p', { class: 'muted' }, 'Niente su Open Food Facts. Prova la foto dell\'etichetta.'));
      for (const p of found.slice(0, 12)) results.append(row(productToCandidate(p)));
    } catch (e) { toast(e.message, 'error'); }
    offBtn.disabled = false;
    offBtn.textContent = 'Cerca su Open Food Facts';
  });
  const s = sheet('Cerca', h('div', {}, q, offBtn, results));
  setTimeout(() => q.focus(), 100);
}

// ---------------------------------------------------------------- progress: goals, charts, weight
async function renderProgress(main) {
  const width = Math.min(window.innerWidth, 720) - 58;
  const today = dateStr();
  const from = addDays(today, -13);
  const entries = await db.entriesBetween(from, today);
  const days = [];
  for (let i = 0; i < 14; i++) days.push(addDays(from, i));
  const perDay = days.map((d) => sumTotals(entries.filter((e) => e.date === d).map((e) => scale(e.per100, e.grams))));
  const logged = perDay.map((t, i) => ({ t, d: days[i] })).filter((x) => x.t.kcal > 0);
  const last7 = logged.filter((x) => x.d >= addDays(today, -6));
  const avg = (k, list) => (list.length ? list.reduce((s, x) => s + x.t[k], 0) / list.length : null);

  // goals
  const g = state.goals || {};
  const inputs = {};
  const goalRow = h('div', { class: 'grid4' });
  for (const k of ['kcal', 'p', 'c', 'f']) {
    inputs[k] = h('input', { type: 'number', inputmode: 'decimal', min: '0', step: '1', value: g[k] ?? '' });
    goalRow.append(field(k === 'kcal' ? 'kcal' : `${LABELS[k]} (g)`, inputs[k]));
  }
  const saveGoals = h('button', { class: 'btn primary', onclick: async () => {
    const goals = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value === '' ? null : Number(el.value)]));
    state.goals = goals;
    await db.setSetting('goals', goals);
    toast('Obiettivi salvati.', 'ok');
    render();
  } }, 'Salva obiettivi');

  // weight
  const weights = (await db.all('weights')).sort((a, b) => a.date.localeCompare(b.date));
  const kg = h('input', { type: 'number', inputmode: 'decimal', step: '0.1', min: '20', max: '400', placeholder: 'es. 72,4', 'aria-label': 'Peso in kg' });
  const wdate = h('input', { type: 'date', value: today, 'aria-label': 'Data della pesata' });
  const saveW = h('button', { class: 'btn primary', onclick: async () => {
    const v = Number(String(kg.value).replace(',', '.'));
    if (!(v > 20 && v < 400)) return toast('Peso non valido.', 'error');
    await db.put('weights', { date: wdate.value || today, kg: Math.round(v * 10) / 10 });
    toast('Peso salvato.', 'ok');
    render();
  } }, 'Salva peso');
  const recentW = weights.slice(-90).map((w) => ({ date: w.date, v: w.kg }));
  const lastW = weights[weights.length - 1];
  const deltaFrom = (days) => {
    if (!lastW) return null;
    const ref = [...weights].reverse().find((w) => w.date <= addDays(lastW.date, -days));
    return ref ? lastW.kg - ref.kg : null;
  };
  const d7 = deltaFrom(7);
  const d30 = deltaFrom(30);
  const sign = (v) => (v > 0 ? '+' : '') + fmt(v, 1);

  const chartBox = h('div', { class: 'chart-box' });
  chartBox.append(barChart({
    labels: days.map((d) => String(Number(d.slice(8)))),
    values: perDay.map((t) => t.kcal),
    goal: g.kcal || null,
    width,
    unit: ' kcal',
  }));

  main.append(
    h('h1', { class: 'view-title' }, 'Andamento'),
    h('section', { class: 'card' },
      h('h2', {}, 'Ultimi 14 giorni'),
      chartBox,
      h('div', { class: 'stats' },
        h('div', {}, h('b', {}, last7.length ? `${fmt(avg('kcal', last7))} kcal` : '–'), h('span', {}, 'media 7 giorni')),
        h('div', {}, h('b', {}, last7.length ? `${fmt(avg('p', last7))} · ${fmt(avg('c', last7))} · ${fmt(avg('f', last7))} g` : '–'), h('span', {}, 'P · C · G medi')),
        h('div', {}, h('b', {}, `${logged.length}/14`), h('span', {}, 'giorni registrati'))),
      h('p', { class: 'muted' }, 'Le medie contano solo i giorni con almeno una voce.')),
    h('section', { class: 'card' },
      h('h2', {}, 'Peso'),
      h('div', { class: 'row' }, field('kg', kg), field('Giorno', wdate), saveW),
      lastW ? h('div', { class: 'stats' },
        h('div', {}, h('b', {}, `${fmt(lastW.kg, 1)} kg`), h('span', {}, `ultimo, ${prettyDate(lastW.date)}`)),
        h('div', {}, h('b', {}, d7 === null ? '–' : `${sign(d7)} kg`), h('span', {}, 'su 7 giorni')),
        h('div', {}, h('b', {}, d30 === null ? '–' : `${sign(d30)} kg`), h('span', {}, 'su 30 giorni'))) : h('p', { class: 'muted' }, 'Nessuna pesata registrata.'),
      recentW.length >= 2 ? h('div', { class: 'chart-box' }, lineChart({ points: recentW, width, unit: 'kg' })) : null,
      weights.length ? h('details', {}, h('summary', {}, 'Pesate registrate'),
        ...[...weights].reverse().slice(0, 30).map((w) => h('div', { class: 'wrow' },
          h('span', {}, prettyDate(w.date)), h('b', {}, `${fmt(w.kg, 1)} kg`),
          h('button', { class: 'link', onclick: async () => { await db.del('weights', w.date); render(); } }, 'elimina')))) : null),
    h('section', { class: 'card' },
      h('h2', {}, 'Obiettivi giornalieri'),
      h('p', { class: 'muted' }, 'Lascia vuoto ciò che non vuoi monitorare. Il diario mostra quanto manca.'),
      goalRow, saveGoals),
  );
}

// ---------------------------------------------------------------- catalogue
async function renderCatalog(main) {
  const all = (await db.all('catalog')).sort((a, b) => (b.useCount || 0) - (a.useCount || 0) || a.name.localeCompare(b.name));
  const q = h('input', { type: 'search', placeholder: 'Cerca nel catalogo', 'aria-label': 'Cerca nel catalogo' });
  const list = h('div', { class: 'cat-list' });
  const draw = () => {
    clear(list);
    const text = q.value.trim();
    const shown = text ? rank(text, all, (c) => `${c.brand || ''} ${c.name}`, { limit: 100, minScore: 0.3 }) : all;
    if (!shown.length) list.append(h('p', { class: 'empty' }, all.length ? 'Nessun risultato.' : 'Il catalogo si riempie da solo con i prodotti che confermi.'));
    for (const c of shown) {
      list.append(h('button', { class: 'entry', onclick: () => editCatalog(c) },
        h('span', { class: 'entry-name' }, c.name, c.brand ? h('small', {}, ` · ${c.brand}`) : null),
        h('span', { class: 'entry-g' }, c.servingG ? `${fmt(c.servingG)} g` : ''),
        h('span', { class: 'entry-kcal' }, `${fmt(c.per100?.kcal)} /100 g`)));
    }
  };
  q.addEventListener('input', draw);
  main.append(
    h('div', { class: 'title-row' }, h('h1', { class: 'view-title' }, 'Catalogo'), h('button', { class: 'btn', onclick: () => editCatalog(null) }, '+ Nuovo')),
    h('p', { class: 'muted' }, `${all.length} prodotti e piatti salvati.`),
    q, list);
  draw();
}

function editCatalog(c) {
  const isNew = !c;
  c = c || { id: db.uid(), kind: 'product', name: '', brand: '', barcode: '', per100: cleanPer100({}), servingG: null, servingLabel: '', packageG: null, source: 'manual', useCount: 0, createdAt: Date.now() };
  const name = h('input', { type: 'text', value: c.name });
  const brand = h('input', { type: 'text', value: c.brand || '' });
  const barcode = h('input', { type: 'text', inputmode: 'numeric', value: c.barcode || '' });
  const serving = h('input', { type: 'number', inputmode: 'decimal', value: c.servingG ?? '' });
  const servingLabel = h('input', { type: 'text', value: c.servingLabel || '', placeholder: 'es. vasetto, fetta' });
  const { grid, read } = per100Inputs(c.per100);
  const s = sheet(isNew ? 'Nuovo prodotto' : c.name, h('div', {},
    !isNew ? h('p', { class: 'muted' }, `Fonte: ${SOURCE_LABEL[c.source] || c.source} · usato ${c.useCount || 0} volte`) : null,
    c.components?.length ? h('ul', { class: 'components' }, ...c.components.map((x) => h('li', {}, `${x.name}: ${fmt(x.grams)} g`))) : null,
    h('div', { class: 'row' }, field('Nome', name), field('Marca', brand)),
    h('div', { class: 'row' }, field('Barcode', barcode), field('Porzione (g)', serving), field('Nome porzione', servingLabel)),
    h('p', { class: 'field-label' }, 'Valori per 100 g'), grid,
    h('div', { class: 'actions' },
      !isNew ? h('button', { class: 'btn danger', onclick: async () => { await db.del('catalog', c.id); s.close(); render(); } }, 'Elimina') : null,
      h('button', { class: 'btn primary', onclick: async () => {
        if (!name.value.trim()) return toast('Serve un nome.', 'error');
        const per100 = read();
        if (per100.kcal === null) return toast('Servono almeno le kcal.', 'error');
        await db.put('catalog', {
          ...c, name: name.value.trim(), brand: brand.value.trim(), barcode: barcode.value.replace(/\D/g, ''),
          servingG: Number(serving.value) || null, servingLabel: servingLabel.value.trim(), per100,
        });
        s.close(); render();
      } }, 'Salva'))));
}

// ---------------------------------------------------------------- settings
function renderSettings(main) {
  const key = h('input', { type: 'password', value: state.key, autocomplete: 'off', placeholder: 'AIza…', 'aria-label': 'Chiave API Gemini' });
  const show = h('button', { class: 'btn', type: 'button', onclick: () => { key.type = key.type === 'password' ? 'text' : 'password'; } }, 'Mostra');
  const model = h('select', { 'aria-label': 'Modello' }, state.model ? h('option', { value: state.model, selected: true }, state.model) : h('option', { value: '' }, '— verifica la chiave —'));
  const gStatus = h('p', { class: 'status' });
  const verify = h('button', { class: 'btn primary', onclick: async () => {
    gStatus.textContent = 'Verifico…';
    try {
      const k = key.value.trim();
      const names = await listModels(k);
      const def = state.model && names.includes(state.model) ? state.model : pickDefaultModel(names);
      clear(model);
      for (const n of names.filter((x) => x.includes('gemini'))) model.append(h('option', { value: n, selected: n === def }, n));
      state.key = k; state.model = def;
      await db.setSetting('geminiKey', k);
      await db.setSetting('geminiModel', def);
      gStatus.textContent = `Chiave valida. Modello: ${def}.`;
      gStatus.className = 'status ok';
    } catch (e) { gStatus.textContent = e.message; gStatus.className = 'status error'; }
  } }, 'Salva e verifica');
  model.addEventListener('change', async () => { state.model = model.value; await db.setSetting('geminiModel', model.value); toast(`Modello: ${model.value}`); });

  const offStatus = h('p', { class: 'status' });
  const offTest = h('button', { class: 'btn', onclick: async () => {
    offStatus.textContent = 'Provo…';
    try {
      const p = await getProduct('8076809513753');
      offStatus.textContent = p ? `Open Food Facts raggiungibile (${p.name}).` : 'Risposta vuota da Open Food Facts.';
      offStatus.className = p ? 'status ok' : 'status error';
    } catch (e) { offStatus.textContent = e.message; offStatus.className = 'status error'; }
  } }, 'Prova connessione');

  const importInput = h('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } });
  importInput.addEventListener('change', async () => {
    const f = importInput.files?.[0];
    importInput.value = '';
    if (!f) return;
    if (f.size > 25 * 1024 * 1024) return toast('File troppo grande per un export del diario.', 'error');
    try {
      const n = await db.importAll(JSON.parse(await f.text()));
      toast(`Importate ${n} righe.`, 'ok');
    } catch (e) { toast(`Import non riuscito: ${e.message}`, 'error'); }
  });

  const fsInput = h('input', { type: 'file', accept: '.csv,text/csv,text/comma-separated-values', style: { display: 'none' } });
  fsInput.addEventListener('change', async () => {
    const f = fsInput.files?.[0];
    fsInput.value = '';
    if (!f) return;
    if (f.size > 25 * 1024 * 1024) return toast('File troppo grande.', 'error');
    await importFatSecret(f);
  });

  main.append(
    h('h1', { class: 'view-title' }, 'Impostazioni'),
    h('section', { class: 'card' },
      h('h2', {}, 'Gemini'),
      h('p', { class: 'muted' }, 'Serve per capire le frasi e leggere le etichette. Crea una chiave gratuita su ',
        h('a', { href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noopener' }, 'aistudio.google.com/apikey'),
        ' senza collegare un account di fatturazione. La chiave resta solo su questo telefono e non finisce negli export.'),
      h('div', { class: 'row' }, key, show), verify, gStatus, field('Modello', model)),
    h('section', { class: 'card' },
      h('h2', {}, 'Open Food Facts'), offTest, offStatus,
      h('button', { class: 'btn', onclick: async () => { await db.clear('brandCache'); toast('Cache delle marche svuotata.'); } }, 'Svuota cache marche')),
    h('section', { class: 'card' },
      h('h2', {}, 'Dati'),
      h('p', { class: 'muted' }, 'Diario e catalogo stanno solo su questo telefono. Esporta ogni tanto un backup.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: exportData }, 'Esporta JSON'),
        h('button', { class: 'btn', onclick: () => importInput.click() }, 'Importa JSON')),
      importInput,
      h('p', { class: 'muted' }, 'Storico FatSecret: nell\'app FatSecret apri il Diario, tocca l\'icona di esportazione, scegli il report dettagliato in CSV e caricalo qui. Il file viene letto solo su questo telefono.'),
      h('button', { class: 'btn', onclick: () => fsInput.click() }, 'Importa da FatSecret (CSV)'),
      fsInput),
    h('section', { class: 'card credits' },
      h('h2', {}, 'Fonti e licenze'),
      h('p', {}, 'Prodotti di marca: ', h('a', { href: 'https://world.openfoodfacts.org', target: '_blank', rel: 'noopener' }, 'Open Food Facts'),
        ', dati dei contributori sotto licenza Open Database License (ODbL).'),
      h('p', {}, 'Alimenti generici: ', h('a', { href: 'https://ciqual.anses.fr', target: '_blank', rel: 'noopener' }, 'ANSES-CIQUAL'),
        ', Table de composition nutritionnelle des aliments Ciqual 2020, riuso secondo la Licence Ouverte.'),
      h('p', {}, 'Interpretazione del testo e lettura etichette: Gemini API di Google. Diario per uso personale, non è uno strumento medico.'),
      h('p', { class: 'muted' }, `Versione ${VERSION}`)),
  );
}

async function readText(file) {
  const buf = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(buf);
  // Some exports are saved in Windows-1252: accented letters then decode as U+FFFD.
  return utf8.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(buf) : utf8;
}

const longDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });

async function importFatSecret(file) {
  let parsed;
  try {
    parsed = parseFatSecret(await readText(file));
  } catch (e) {
    return toast(`File non leggibile: ${e.message}`, 'error');
  }
  const entries = parsed.entries.map(db.cleanEntry).filter(Boolean);
  if (!entries.length) return toast('Nel file non ho trovato voci del diario: serve il report dettagliato in CSV.', 'error');
  const existingCat = await db.all('catalog');
  const names = new Set(existingCat.filter((c) => c.source !== 'fatsecret').map((c) => normalize(c.name)));
  const catalog = catalogFromEntries(entries).map(db.cleanCatalog).filter((c) => c && !names.has(normalize(c.name)));
  const { from: rFrom, to: rTo } = parsed.replace;
  const inRange = await db.entriesBetween(rFrom, rTo);
  const toReplace = inRange.filter((e) => e.source === 'fatsecret').length;
  const manual = inRange.length - toReplace;
  const kcal = sumTotals(entries.map((e) => scale(e.per100, e.grams))).kcal;
  const withCat = h('input', { type: 'checkbox', checked: true });
  const s = sheet('Importa da FatSecret', h('div', {},
    h('p', {}, `${parsed.days} giorni, dal ${longDate(parsed.from)} al ${longDate(parsed.to)}: ${entries.length} voci, ${fmt(kcal)} kcal in totale.`),
    parsed.check ? (Object.values(parsed.check).every((c) => c.ok)
      ? h('p', { class: 'status ok' }, '✓ Kcal e macro coincidono con la riga "Totale" del file.')
      : h('p', { class: 'warn' }, `⚠ I totali non coincidono con la riga "Totale" del file: ${Object.entries(parsed.check).filter(([, c]) => !c.ok).map(([k, c]) => `${k === 'kcal' ? 'kcal' : LABELS[k]} ${fmt(c.computed, 1)} invece di ${fmt(c.file, 1)}`).join(', ')}.`)) : null,
    h('p', { class: 'muted' }, toReplace
      ? `I giorni dal ${longDate(rFrom)} al ${longDate(rTo)} vengono riscritti con il contenuto del file: le ${toReplace} voci FatSecret già presenti in quei giorni vengono sostituite, anche quelle che nel file non ci sono più.`
      : `Nessuna voce FatSecret già presente dal ${longDate(rFrom)} al ${longDate(rTo)}.`),
    manual ? h('p', { class: 'muted' }, `Le ${manual} voci inserite direttamente nell'app in quei giorni restano come sono.`) : null,
    ...parsed.warnings.slice(0, 5).map((w) => h('p', { class: 'warn' }, `⚠ ${w}`)),
    parsed.warnings.length > 5 ? h('p', { class: 'warn' }, `⚠ e altri ${parsed.warnings.length - 5} avvisi simili`) : null,
    h('label', { class: 'check' }, withCat, ` aggiungi i ${catalog.length} alimenti al catalogo (porzione abituale compresa)`),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: () => s.close() }, 'Annulla'),
      h('button', { class: 'btn primary', onclick: async () => {
        let removed;
        try {
          removed = await db.replaceSourceInRange('fatsecret', rFrom, rTo, entries);
        } catch (e) {
          return toast(`Importazione non riuscita, diario invariato: ${e.message}`, 'error');
        }
        if (withCat.checked) for (const c of catalog) await db.put('catalog', c);
        s.close();
        toast(`Importate ${entries.length} voci${removed ? ` (sostituite ${removed})` : ''}${withCat.checked ? `, ${catalog.length} alimenti nel catalogo` : ''}.`, 'ok');
        state.date = parsed.to;
        go('diario');
      } }, 'Importa')))); 
}

async function exportData() {
  const data = await db.exportAll();
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `diario-pasti-${dateStr()}.json` });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

boot();
