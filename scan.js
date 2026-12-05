// Barcode scanning with the camera (BarcodeDetector is built into Chrome on Android).

export function scannerSupported() {
  return 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;
}

// Opens the camera in `video`, resolves with the first EAN/UPC read. Call stop() to abort.
export function startScanner(video) {
  let stream = null;
  let stopped = false;
  let timer = null;

  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };

  const result = (async () => {
    const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    if (stopped) { stop(); return null; }
    video.srcObject = stream;
    await video.play();
    return new Promise((resolve) => {
      const tick = async () => {
        if (stopped) return resolve(null);
        try {
          const codes = await detector.detect(video);
          const hit = codes.find((c) => /^\d{8,14}$/.test(c.rawValue));
          if (hit) { stop(); return resolve(hit.rawValue); }
        } catch { /* frame not ready */ }
        timer = setTimeout(tick, 180);
      };
      tick();
    });
  })();

  return { result, stop };
}

// Shrinks a photo before sending it to Gemini (smaller upload, same legibility).
export async function photoToBase64(file, maxSide = 1600) {
  const bitmap = await createImageBitmap(file);
  const ratio = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * ratio);
  canvas.height = Math.round(bitmap.height * ratio);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
