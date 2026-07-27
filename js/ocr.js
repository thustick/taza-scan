// Tesseract.js OCR fallback: photo -> text -> E-additive matching.
// Asset URLs are pinned so the service worker can precache the exact files;
// MUST stay in sync with the CDN_ASSETS list in sw.js. Without explicit
// workerPath/corePath/langPath tesseract.js resolves assets dynamically and
// misses the offline cache.

export const TESSERACT_ASSETS = {
  workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
  corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core-simd.wasm.js',
  langPath: 'https://tessdata.projectnaptha.com/4.0.0',
};

let workerPromise = null;
let progressCb = null; // rebound on every recognizeImage() call

export function ocrAvailable() {
  return typeof Tesseract !== 'undefined';
}

const STATUS_RU = {
  'loading tesseract core': 'Загрузка модуля распознавания…',
  'initializing tesseract': 'Запуск модуля распознавания…',
  'loading language traineddata': 'Загрузка языковых данных…',
  'initializing api': 'Подготовка…',
  'recognizing text': 'Распознавание текста…',
};

function ensureWorker() {
  if (!workerPromise) {
    // rus+eng: labels in KZ stores are mostly Russian, imports often English.
    workerPromise = Tesseract.createWorker('rus+eng', 1, {
      ...TESSERACT_ASSETS,
      logger: (m) => {
        if (!progressCb || !m || !m.status) return;
        const label = STATUS_RU[m.status] || 'Обработка…';
        const pct = m.status === 'recognizing text' ? Math.round((m.progress || 0) * 100) : null;
        progressCb(label, pct);
      },
    }).catch((err) => {
      workerPromise = null; // allow a retry on the next attempt
      throw err;
    });
  }
  return workerPromise;
}

/**
 * Run OCR on an image File/Blob.
 * @param {File|Blob} file
 * @param {(label: string, pct: number|null) => void} [onProgress]
 * @returns {Promise<string>} recognized text
 */
export async function recognizeImage(file, onProgress) {
  if (!ocrAvailable()) {
    throw new Error('Tesseract library not loaded');
  }
  progressCb = onProgress || null;
  const worker = await ensureWorker();
  const { data } = await worker.recognize(file);
  progressCb = null;
  return data.text || '';
}

// E-number matcher, tolerant to Cyrillic/Latin "Е/E", case, dash and spacing:
// "Е621", "E 621", "е-330", "Е160а". Lookbehind keeps "более 100" from
// matching; wrapped in try/catch for engines without lookbehind support.
let E_CODE_RE;
try {
  E_CODE_RE = new RegExp(
    '(?<![0-9A-Za-zА-яЁё])[EЕeе]\\s?[-–—]?\\s?(\\d{3,4})([a-fiа-еі])?(?!\\d)',
    'gi'
  );
} catch {
  E_CODE_RE = /[EЕeе]\s?[-–—]?\s?(\d{3,4})([a-fiа-еі])?(?!\d)/gi;
}

// Cyrillic homoglyph suffixes -> Latin ("Е160а" -> "E160A")
const CYR_SUFFIX = { А: 'A', В: 'B', С: 'C', Д: 'D', Е: 'E', І: 'I' };

/**
 * Extract deduped, normalized E-codes ("E621", "E330", ...) from free text.
 */
export function findAdditiveCodes(text) {
  const found = [];
  const seen = new Set();
  for (const m of String(text).matchAll(E_CODE_RE)) {
    const num = parseInt(m[1], 10);
    if (num < 100 || num > 1599) continue; // real E-numbers live in 100..1599
    let suffix = (m[2] || '').toUpperCase();
    suffix = CYR_SUFFIX[suffix] || suffix;
    const code = `E${m[1]}${suffix}`;
    if (!seen.has(code)) {
      seen.add(code);
      found.push(code);
    }
  }
  return found;
}
