// Product lookup, offline-first. Resolution order on every scan:
//   1. localStorage cache (ts_products)      — instant, offline
//   2. bundled KZ snapshot (in-memory Map)   — instant, offline
//   3. live Open Food Facts API              — only when navigator.onLine
//   4. nothing found -> caller shows the OCR fallback screen
// A network failure in step 3 is never surfaced as an app error.

import * as store from './storage.js';

const API_BASE = 'https://world.openfoodfacts.org/api/v2/product/';
const FIELDS = 'product_name,brands,image_front_small_url,nutriscore_grade,nova_group,additives_tags,nutrient_levels,ingredients_text,nutriments';
const LIVE_TIMEOUT_MS = 8000;

let SNAPSHOT = new Map();
let snapshotReady = Promise.resolve(0);

/** Load data/kz-products.json (served from the SW cache when offline). */
export function initSnapshot() {
  snapshotReady = (async () => {
    try {
      const r = await fetch('data/kz-products.json');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const obj = await r.json();
      SNAPSHOT = new Map(Object.entries(obj).map(([code, e]) => [code, fromSnapshot(code, e)]));
    } catch (err) {
      console.warn('KZ snapshot unavailable:', err);
    }
    return SNAPSHOT.size;
  })();
  return snapshotReady;
}

export function snapshotSize() {
  return SNAPSHOT.size;
}

/** Synchronous local resolution (for history rendering). */
export function getLocal(barcode) {
  return store.getProduct(barcode) || SNAPSHOT.get(barcode) || null;
}

// Snapshot entries omit empty fields to stay small — expand to the full shape.
function fromSnapshot(code, e) {
  return {
    barcode: code,
    name: e.name || '',
    brand: e.brand || '',
    image: null,
    nutriscore: e.nutriscore || null,
    nova: e.nova || null,
    additives: e.additives || [],
    levels: e.levels || {},
    sugars100g: typeof e.sugars100g === 'number' ? e.sugars100g : null,
  };
}

function normalizeOff(barcode, p) {
  const additives = (p.additives_tags || [])
    .map((t) => String(t).split(':').pop().toUpperCase()) // "en:e330" -> "E330"
    .filter((a) => /^E\d/.test(a));
  const lv = p.nutrient_levels || {};
  const levels = {};
  for (const k of ['fat', 'saturated-fat', 'sugars', 'salt']) {
    if (['low', 'moderate', 'high'].includes(lv[k])) levels[k] = lv[k];
  }
  const ns = String(p.nutriscore_grade || '').toLowerCase();
  const novaNum = Number(p.nova_group);
  const sugarsRaw = p.nutriments ? parseFloat(p.nutriments.sugars_100g) : NaN;
  return {
    barcode,
    name: (p.product_name || '').trim(),
    brand: (p.brands || '').trim(),
    image: p.image_front_small_url || null,
    nutriscore: ['a', 'b', 'c', 'd', 'e'].includes(ns) ? ns : null,
    nova: [1, 2, 3, 4].includes(novaNum) ? novaNum : null,
    additives,
    levels,
    sugars100g: Number.isFinite(sugarsRaw) ? sugarsRaw : null,
  };
}

/** Live OFF fetch. Resolves to a normalized product, or null (not found / any network problem). */
async function fetchLive(barcode) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LIVE_TIMEOUT_MS);
  try {
    const r = await fetch(`${API_BASE}${encodeURIComponent(barcode)}.json?fields=${FIELDS}`, { signal: ctrl.signal });
    const data = await r.json().catch(() => null);
    if (!data || data.status !== 1 || !data.product) return null; // status 0 -> not found
    return normalizeOff(barcode, data.product);
  } catch {
    return null; // network error / timeout — degrade silently
  } finally {
    clearTimeout(timer);
  }
}

// Live result wins field-by-field; snapshot fills whatever live lacks.
function mergeRicher(base, live) {
  const richer = { ...base };
  for (const [k, v] of Object.entries(live)) {
    const empty =
      v == null ||
      v === '' ||
      (Array.isArray(v) && v.length === 0) ||
      (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);
    if (!empty) richer[k] = v;
  }
  return richer;
}

/**
 * Resolve a barcode. Never throws for network reasons.
 * @returns {Promise<{ok: boolean, product?: object, source?: 'cache'|'snapshot'|'live', offline: boolean}>}
 */
export async function lookup(barcode) {
  await snapshotReady;
  const offline = !navigator.onLine;

  // 1. localStorage cache
  const cached = store.getProduct(barcode);
  if (cached) {
    // An OCR-only record can be upgraded if the product has since been added to OFF.
    if (cached.ocr && !offline) {
      const live = await fetchLive(barcode);
      if (live) {
        store.saveProduct(live);
        return { ok: true, product: live, source: 'live', offline: false };
      }
    }
    return { ok: true, product: cached, source: 'cache', offline };
  }

  // 2. bundled KZ snapshot
  const snap = SNAPSHOT.get(barcode);
  if (snap) {
    if (!offline) {
      const live = await fetchLive(barcode);
      if (live) {
        const merged = mergeRicher(snap, live);
        store.saveProduct(merged);
        return { ok: true, product: merged, source: 'live', offline: false };
      }
    }
    store.saveProduct(snap); // single entry only — never the whole snapshot
    return { ok: true, product: snap, source: 'snapshot', offline };
  }

  // 3. live API
  if (!offline) {
    const live = await fetchLive(barcode);
    if (live) {
      store.saveProduct(live);
      return { ok: true, product: live, source: 'live', offline: false };
    }
  }

  // 4. not found anywhere
  return { ok: false, offline };
}
