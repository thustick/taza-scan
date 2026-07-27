// localStorage cache & history.
// ts_products: object keyed by barcode (normalized products), capped at 200,
//              oldest-saved evicted first.
// ts_history:  ordered array of { barcode, ts, via? }, newest first, capped at 100.

const PRODUCTS_KEY = 'ts_products';
const HISTORY_KEY = 'ts_history';
const PRODUCTS_CAP = 200;
const HISTORY_CAP = 100;

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const val = JSON.parse(raw);
    return val == null ? fallback : val;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    // Quota exceeded or private mode — degrade silently, app still works.
    console.warn('localStorage write failed:', err);
  }
}

export function getProduct(barcode) {
  const all = read(PRODUCTS_KEY, {});
  return all[barcode] || null;
}

export function saveProduct(product) {
  if (!product || !product.barcode) return;
  const all = read(PRODUCTS_KEY, {});
  all[product.barcode] = { ...product, savedAt: Date.now() };
  const codes = Object.keys(all);
  if (codes.length > PRODUCTS_CAP) {
    codes
      .sort((a, b) => (all[a].savedAt || 0) - (all[b].savedAt || 0))
      .slice(0, codes.length - PRODUCTS_CAP)
      .forEach((c) => delete all[c]);
  }
  write(PRODUCTS_KEY, all);
}

export function getHistory() {
  const h = read(HISTORY_KEY, []);
  return Array.isArray(h) ? h : [];
}

export function addHistory(barcode, via) {
  if (!barcode) return;
  let h = getHistory().filter((e) => e && e.barcode !== barcode);
  const entry = { barcode, ts: Date.now() };
  if (via) entry.via = via;
  h.unshift(entry);
  if (h.length > HISTORY_CAP) h = h.slice(0, HISTORY_CAP);
  write(HISTORY_KEY, h);
}
