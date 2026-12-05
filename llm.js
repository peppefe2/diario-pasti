// Gemini API client (called straight from the phone with the user's own key).
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export class LLMError extends Error {
  constructor(message, kind = 'generic') { super(message); this.kind = kind; }
}

function explain(status, body) {
  const msg = body?.error?.message || '';
  if (status === 400 && /API key/i.test(msg)) return new LLMError('Chiave Gemini non valida.', 'auth');
  if (status === 401 || status === 403) return new LLMError('Chiave Gemini rifiutata o senza permessi.', 'auth');
  if (status === 429) return new LLMError('Quota gratuita di Gemini esaurita per ora: riprova tra qualche minuto.', 'quota');
  if (status === 404) return new LLMError('Modello Gemini non disponibile: scegline un altro nelle impostazioni.', 'model');
  if (status >= 500) return new LLMError('Gemini non risponde (errore del servizio): riprova.', 'server');
  return new LLMError(`Errore Gemini ${status}: ${msg.slice(0, 160)}`);
}

async function call(path, key, init = {}) {
  let res;
  try {
    res = await fetch(`${BASE}/${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, ...(init.headers || {}) },
    });
  } catch {
    throw new LLMError('Rete non disponibile: controlla la connessione.', 'network');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw explain(res.status, body);
  return body;
}

export async function listModels(key) {
  const body = await call('models?pageSize=200', key, { method: 'GET' });
  return (body.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''));
}

// Prefer the "latest flash" alias, then the newest stable Flash model.
export function pickDefaultModel(names) {
  if (names.includes('gemini-flash-latest')) return 'gemini-flash-latest';
  const flash = names.filter((n) => /^gemini-[\d.]+-flash/.test(n) && !/(image|tts|live|audio|embedding|lite|thinking)/.test(n));
  const version = (n) => parseFloat((n.match(/^gemini-([\d.]+)/) || [])[1] || '0');
  const stable = (n) => !/(preview|exp)/.test(n);
  flash.sort((a, b) => (stable(b) - stable(a)) || (version(b) - version(a)) || (a.length - b.length));
  return flash[0] || names.find((n) => n.includes('flash')) || names[0] || null;
}

// parts: [{text}] or [{inline_data:{mime_type,data}}]
export async function generateJSON({ key, model, system, parts, schema, temperature = 0.2 }) {
  if (!key) throw new LLMError('Manca la chiave Gemini: aggiungila nelle impostazioni.', 'auth');
  if (!model) throw new LLMError('Nessun modello Gemini selezionato: verifica la chiave nelle impostazioni.', 'model');
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature },
  };
  const out = await call(`models/${encodeURIComponent(model)}:generateContent`, key, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const cand = out.candidates?.[0];
  const text = (cand?.content?.parts || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
  if (!text) {
    const why = cand?.finishReason || out.promptFeedback?.blockReason || 'risposta vuota';
    throw new LLMError(`Gemini non ha restituito dati (${why}).`);
  }
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new LLMError('Risposta di Gemini non leggibile.');
  }
}
