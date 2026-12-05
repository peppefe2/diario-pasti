// Speech-to-text with the browser's recogniser (Chrome on Android uses Google's).

export function voiceSupported() {
  return 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window;
}

// onText(text, isFinal) receives the whole transcript so far.
export function listen({ onText, onEnd, onError, lang = 'it-IT' }) {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const rec = new Rec();
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = true;
  rec.maxAlternatives = 1;
  let finalText = '';
  rec.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) finalText += `${r[0].transcript} `;
      else interim += r[0].transcript;
    }
    onText((finalText + interim).trim(), !interim);
  };
  rec.onerror = (ev) => onError?.(ev.error === 'not-allowed' ? 'Permesso microfono negato.' : `Riconoscimento vocale: ${ev.error}`);
  rec.onend = () => onEnd?.(finalText.trim());
  rec.start();
  return { stop: () => rec.stop() };
}
