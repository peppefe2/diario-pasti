// Italian → CIQUAL English words, so manual search works offline without Gemini.
// Single words only; unknown words are kept as typed.
const IT_EN = {
  mela: 'apple', mele: 'apple', pera: 'pear', pere: 'pear', banana: 'banana', banane: 'banana', arancia: 'orange', arance: 'orange',
  mandarino: 'mandarin', clementina: 'clementine', limone: 'lemon', fragola: 'strawberry', fragole: 'strawberry', uva: 'grape',
  pesca: 'peach', pesche: 'peach', albicocca: 'apricot', albicocche: 'apricot', ciliegie: 'cherry', ciliegia: 'cherry',
  anguria: 'watermelon', cocomero: 'watermelon', melone: 'melon', ananas: 'pineapple', kiwi: 'kiwi', prugna: 'plum', prugne: 'plum',
  fichi: 'fig', fico: 'fig', mirtilli: 'blueberry', lamponi: 'raspberry', avocado: 'avocado', cocco: 'coconut', datteri: 'date',
  pane: 'bread', panino: 'bread', pasta: 'pasta', riso: 'rice', farina: 'flour', integrale: 'wholemeal', integrali: 'wholemeal',
  cereali: 'cereal', avena: 'oat', fiocchi: 'flakes', orzo: 'barley', farro: 'spelt', mais: 'maize', polenta: 'polenta',
  couscous: 'couscous', quinoa: 'quinoa', gnocchi: 'gnocchi', fette: 'rusk', biscottate: 'rusk', biscotti: 'biscuit', biscotto: 'biscuit',
  cracker: 'crackers', crackers: 'crackers', grissini: 'grissini', cornetto: 'croissant', brioche: 'croissant', torta: 'cake',
  pizza: 'pizza', piadina: 'flatbread', focaccia: 'focaccia',
  pollo: 'chicken', tacchino: 'turkey', manzo: 'beef', vitello: 'veal', maiale: 'pork', agnello: 'lamb', coniglio: 'rabbit',
  bistecca: 'steak', petto: 'breast', coscia: 'leg', hamburger: 'hamburger', salsiccia: 'sausage', wurstel: 'frankfurter',
  prosciutto: 'ham', bresaola: 'bresaola', salame: 'salami', mortadella: 'mortadella', speck: 'ham', guanciale: 'jowl', pancetta: 'belly',
  uovo: 'egg', uova: 'egg', albume: 'white', tuorlo: 'yolk',
  tonno: 'tuna', salmone: 'salmon', merluzzo: 'cod', sgombro: 'mackerel', sardine: 'sardine', acciughe: 'anchovy', alici: 'anchovy',
  gamberi: 'shrimp', gamberetti: 'shrimp', calamari: 'squid', polpo: 'octopus', cozze: 'mussel', orata: 'bream', branzino: 'bass',
  latte: 'milk', yogurt: 'yogurt', formaggio: 'cheese', mozzarella: 'mozzarella', parmigiano: 'parmesan', grana: 'grana',
  ricotta: 'ricotta', pecorino: 'parmesan', stracchino: 'cheese', burro: 'butter', panna: 'cream', scremato: 'skimmed',
  parzialmente: 'semi', intero: 'whole', greco: 'greek',
  pomodoro: 'tomato', pomodori: 'tomato', insalata: 'lettuce', lattuga: 'lettuce', rucola: 'rocket', spinaci: 'spinach',
  zucchina: 'courgette', zucchine: 'courgette', melanzana: 'eggplant', melanzane: 'eggplant', peperone: 'pepper', peperoni: 'pepper',
  carota: 'carrot', carote: 'carrot', cipolla: 'onion', aglio: 'garlic', patata: 'potato', patate: 'potato', broccoli: 'broccoli',
  cavolfiore: 'cauliflower', cavolo: 'cabbage', funghi: 'mushroom', fungo: 'mushroom', finocchio: 'fennel', sedano: 'celery',
  cetriolo: 'cucumber', cetrioli: 'cucumber', fagiolini: 'green bean', piselli: 'pea', fagioli: 'bean', lenticchie: 'lentil',
  ceci: 'chick pea', legumi: 'pulses', olive: 'olive', oliva: 'olive', asparagi: 'asparagus', carciofi: 'artichoke', zucca: 'pumpkin',
  olio: 'oil', extravergine: 'extra virgin', zucchero: 'sugar', miele: 'honey', marmellata: 'jam', cioccolato: 'chocolate',
  noci: 'walnut', mandorle: 'almond', nocciole: 'hazelnut', arachidi: 'peanut', pistacchi: 'pistachio', semi: 'seed',
  maionese: 'mayonnaise', ketchup: 'ketchup', aceto: 'vinegar', sale: 'salt', pesto: 'pesto', sugo: 'sauce', salsa: 'sauce',
  caffe: 'coffee', espresso: 'espresso', te: 'tea', tisana: 'infusion', acqua: 'water', succo: 'juice', vino: 'wine', birra: 'beer',
  gelato: 'ice cream', crudo: 'raw', cruda: 'raw', crudi: 'raw', cotto: 'cooked', cotta: 'cooked', cotti: 'cooked',
  bollito: 'boiled', lesso: 'boiled', grigliato: 'grilled', griglia: 'grilled', fritto: 'fried', forno: 'baked', secca: 'dried', secco: 'dried',
  rosso: 'red', bianco: 'white', nero: 'dark', fresco: 'fresh', fresca: 'fresh',
};

export function italianToCiqual(query) {
  return String(query || '')
    .normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .split(/[^a-z0-9%]+/)
    .filter(Boolean)
    .map((w) => IT_EN[w] || w)
    .join(' ');
}
