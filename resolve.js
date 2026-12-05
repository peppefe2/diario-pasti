// From free text to confirmed diary items:
// 1) Gemini parses the text (foods + quantities, never nutrition values)
// 2) each food gets candidates from: personal catalogue, Open Food Facts (brand), CIQUAL (generic)
// 3) one more Gemini call picks the best candidate for every food (or a flagged estimate)
import { generateJSON } from './llm.js';
import { PARSE_SYSTEM, PARSE_SCHEMA, PICK_SYSTEM, PICK_SCHEMA, parseUserMessage, pickUserMessage } from './prompts.js';
import { findBranded, productToCandidate } from './off.js';
import { searchFoods, foodToCandidate } from './foods.js';
import { rank } from './match.js';
import { atwaterCheck, cleanPer100, clampGrams, combinePer100, gramsFor, scale } from './nutrition.js';
import { uid } from './db.js';

export function catalogToCandidate(c) {
  return {
    source: 'catalog',
    origSource: c.source,
    ref: { ...(c.ref || {}), catalog: c.id },
    catalogId: c.id,
    name: c.name,
    brand: c.brand || '',
    detail: ['dal tuo catalogo', c.brand].filter(Boolean).join(' · '),
    per100: c.per100,
    servingG: c.servingG ?? null,
    packageG: c.packageG ?? null,
    servingLabel: c.servingLabel || '',
    barcode: c.barcode || '',
    components: c.components || null,
  };
}

function catalogMatches(query, catalog, limit = 2) {
  return rank(query, catalog, (c) => `${c.brand || ''} ${c.name}`, { limit, minScore: 0.6 }).map(catalogToCandidate);
}

// ---- item helpers -------------------------------------------------------

export function currentCandidate(item) {
  return item.chosen >= 0 ? item.candidates[item.chosen] : null;
}

export function itemPer100(item) {
  if (item.kind === 'dish' && item.components?.length) {
    return combinePer100(item.components.map((c) => ({ grams: c.grams, per100: itemPer100(c) }))).per100;
  }
  const cand = currentCandidate(item);
  if (cand) return cand.per100;
  return item.estimate || cleanPer100({});
}

export function itemGrams(item) {
  if (item.kind === 'dish' && item.components?.length) {
    return item.components.reduce((s, c) => s + (Number(c.grams) || 0), 0);
  }
  return Number(item.grams) || 0;
}

export function itemTotals(item) {
  return scale(itemPer100(item), itemGrams(item));
}

export function refreshFlags(item) {
  const flags = [];
  const cand = currentCandidate(item);
  if (item.kind === 'dish' && item.components?.length) {
    for (const c of item.components) refreshFlags(c);
    if (item.components.some((c) => c.chosen < 0)) flags.push('alcuni ingredienti sono stimati dall\'LLM');
  } else if (!cand) {
    flags.push(item.estimate ? 'valori stimati dall\'LLM: nessuna fonte trovata' : 'nessun dato nutrizionale: scegli una voce o inseriscilo a mano');
  } else {
    const check = atwaterCheck(cand.per100);
    if (!check.ok) flags.push(`dati poco coerenti (${check.reason})`);
  }
  item.flags = flags;
  return item;
}

// Re-derive grams from the chosen product when the user spoke in pieces/portions/packages.
export function applyCandidateGrams(item) {
  if (item.gramsEdited || item.kind === 'dish') return item;
  const cand = currentCandidate(item);
  item.grams = Math.round(clampGrams(gramsFor({
    quantity: item.quantity,
    unit: item.unit,
    llmGrams: item.llmGrams,
    servingG: cand?.servingG,
    packageG: cand?.packageG,
  })));
  return item;
}

export function chooseCandidate(item, index) {
  item.chosen = index;
  applyCandidateGrams(item);
  refreshFlags(item);
  return item;
}

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// Branded/catalogue items keep the product name; generic CIQUAL matches keep the user's Italian words.
export function displayName(item) {
  const cand = currentCandidate(item);
  if (item.kind === 'dish') return cap(item.name);
  if (cand && cand.source !== 'ciqual') return cand.name;
  if (cand && item.product && item.kind !== 'manual') return cap(item.product);
  return cand ? cand.name : cap(item.name);
}

function baseItem(p, overrides = {}) {
  return {
    key: '',
    said: p.text || '',
    kind: p.kind,
    name: p.kind === 'brand' ? [p.product, p.brand].filter(Boolean).join(' · ') : (p.product || p.generic_en || p.text),
    brand: p.brand || '',
    product: p.product || '',
    genericEn: p.generic_en || '',
    state: p.state || 'non_detto',
    quantity: p.quantity,
    unit: p.unit || 'g',
    portionLabel: p.portion_label || '',
    llmGrams: clampGrams(p.grams),
    grams: Math.round(clampGrams(p.grams)),
    gramsEdited: false,
    candidates: [],
    chosen: -1,
    estimate: null,
    components: null,
    saveToCatalog: false,
    flags: [],
    errors: [],
    ...overrides,
  };
}

// ---- main pipeline ------------------------------------------------------

export async function interpret(text, { key, model, catalog = [], now = new Date(), onStep = () => {} }) {
  onStep('Interpreto la frase…');
  const parsed = await generateJSON({
    key, model,
    system: PARSE_SYSTEM,
    schema: PARSE_SCHEMA,
    parts: [{ text: parseUserMessage(text, now, catalog) }],
  });

  const byId = new Map(catalog.map((c) => [c.id, c]));
  const items = [];
  const requests = [];

  onStep('Cerco gli alimenti nei database…');
  let i = 0;
  for (const p of parsed.items || []) {
    const key = `i${i++}`;

    if (p.kind === 'catalog' && byId.has(p.catalog_id)) {
      const c = byId.get(p.catalog_id);
      const item = baseItem(p, { key, kind: c.kind === 'dish' ? 'catalog-dish' : 'catalog', name: c.name, brand: c.brand || '' });
      item.candidates = [catalogToCandidate(c)];
      chooseCandidate(item, 0);
      items.push(item);
      continue;
    }

    if (p.kind === 'dish' && p.components?.length) {
      const item = baseItem(p, { key, kind: 'dish', name: p.product || p.text });
      item.components = [];
      let j = 0;
      for (const comp of p.components) {
        const ck = `${key}c${j++}`;
        const ci = baseItem({ text: comp.name_it, kind: 'generic', product: comp.name_it, generic_en: comp.generic_en, quantity: clampGrams(comp.grams), unit: 'g', grams: comp.grams }, { key: ck });
        ci.name = comp.name_it;
        const foods = await searchFoods([comp.generic_en, comp.fallback_en], 6);
        ci.candidates = foods.map(foodToCandidate);
        item.components.push(ci);
        requests.push({ key: ck, item: ci, description: `${comp.name_it} (${comp.generic_en}), ingrediente di "${item.name}"` });
      }
      items.push(item);
      continue;
    }

    // A catalogue id that doesn't exist, or a dish without ingredients, is handled as a generic food.
    const item = baseItem(p, { key, kind: p.kind === 'brand' ? 'brand' : 'generic' });
    const query = item.kind === 'brand' ? `${p.brand} ${p.product}` : (p.product || p.generic_en);
    const fromCatalog = catalogMatches(query, catalog);
    let candidates = [...fromCatalog];

    if (item.kind === 'brand') {
      const { candidates: offC, errors } = await findBranded(p.brand, p.product, 8);
      item.errors.push(...errors);
      candidates.push(...offC.map(productToCandidate));
      // CIQUAL as a fallback in case the product is not on Open Food Facts.
      const foods = await searchFoods([p.generic_en, p.fallback_en], 2);
      candidates.push(...foods.map(foodToCandidate));
      item.saveToCatalog = true;
    } else {
      const foods = await searchFoods([p.generic_en, p.fallback_en], 7);
      candidates.push(...foods.map(foodToCandidate));
    }
    item.candidates = candidates;
    items.push(item);
    const state = p.state && p.state !== 'non_detto' ? `, ${p.state}` : '';
    requests.push({
      key,
      item,
      description: item.kind === 'brand'
        ? `prodotto di marca "${p.brand}" – "${p.product}"${state} (detto: "${p.text}")`
        : `${p.product || p.text} (${p.generic_en}${state}) (detto: "${p.text}")`,
    });
  }

  if (requests.length) {
    onStep('Scelgo le voci più adatte…');
    let picks = [];
    try {
      const out = await generateJSON({
        key, model,
        system: PICK_SYSTEM,
        schema: PICK_SCHEMA,
        parts: [{ text: pickUserMessage(requests.map((r) => ({ key: r.key, description: r.description, candidates: r.item.candidates }))) }],
        temperature: 0,
      });
      picks = out.choices || [];
    } catch (e) {
      for (const r of requests) r.item.errors.push(`scelta automatica non riuscita (${e.message}): controlla la voce`);
    }
    const pickMap = new Map(picks.map((p) => [p.key, p]));
    for (const r of requests) {
      const p = pickMap.get(r.key);
      const n = r.item.candidates.length;
      let choice = p && Number.isInteger(p.choice) ? p.choice : (n ? 0 : -1);
      if (choice >= n) choice = n ? 0 : -1;
      if (choice < 0 && p?.estimate && p.estimate.kcal > 0) {
        r.item.estimate = cleanPer100({ ...p.estimate, fib: null, sug: null, sat: null, salt: null });
      }
      chooseCandidate(r.item, choice);
    }
  }

  for (const it of items) refreshFlags(it);
  return {
    meal: parsed.meal && parsed.meal !== 'non_detto' ? parsed.meal : null,
    dayOffset: Number.isInteger(parsed.day_offset) ? parsed.day_offset : 0,
    items,
  };
}

// Items built without the LLM (barcode, label photo, manual search).
export function itemFromCandidate(cand, { grams, said = '', kind = 'manual', saveToCatalog = false } = {}) {
  const g = grams ?? cand.servingG ?? 100;
  const item = baseItem({ text: said, kind, product: cand.name, brand: cand.brand, generic_en: '', quantity: g, unit: 'g', grams: g }, {
    key: `m${uid().slice(0, 8)}`,
    name: cand.name,
    candidates: [cand],
    chosen: 0,
    saveToCatalog,
  });
  if (cand.components?.length) {
    item.kind = 'catalog-dish';
  }
  return refreshFlags(item);
}

// ---- persistence helpers ------------------------------------------------

export function itemToEntry(item, { date, meal }) {
  const cand = currentCandidate(item);
  const per100 = itemPer100(item);
  const grams = itemGrams(item);
  const source = item.kind === 'dish' ? 'piatto' : (cand ? (cand.source === 'catalog' ? cand.origSource || 'catalog' : cand.source) : 'stima');
  return {
    id: uid(),
    date,
    meal,
    name: displayName(item),
    brand: cand?.brand || item.brand || '',
    grams,
    per100,
    source,
    ref: cand?.ref || null,
    said: item.said || '',
    components: item.kind === 'dish'
      ? item.components.map((c) => ({ name: displayName(c), grams: itemGrams(c), per100: itemPer100(c), source: currentCandidate(c)?.source || 'stima' }))
      : (cand?.components || null),
    flags: item.flags || [],
    createdAt: Date.now(),
  };
}

export function itemToCatalog(item) {
  const cand = currentCandidate(item);
  const per100 = itemPer100(item);
  const isDish = item.kind === 'dish';
  return {
    id: uid(),
    kind: isDish ? 'dish' : 'product',
    name: isDish ? item.name : (cand?.name || item.name),
    brand: isDish ? '' : (cand?.brand || item.brand || ''),
    barcode: cand?.barcode || '',
    per100,
    servingG: isDish ? itemGrams(item) : (cand?.servingG ?? (item.unit !== 'g' && item.unit !== 'ml' ? itemGrams(item) / (item.quantity || 1) : null)),
    servingLabel: isDish ? 'porzione' : (cand?.servingLabel || item.portionLabel || ''),
    packageG: cand?.packageG ?? null,
    source: isDish ? 'piatto' : (cand?.source || 'stima'),
    ref: cand?.ref || null,
    components: isDish ? item.components.map((c) => ({ name: displayName(c), grams: itemGrams(c), per100: itemPer100(c) })) : null,
    useCount: 1,
    lastUsed: Date.now(),
    createdAt: Date.now(),
  };
}
