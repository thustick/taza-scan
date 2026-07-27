// Taza Scan — main application: screen routing, event wiring, rendering.

import * as store from './storage.js';
import { initSnapshot, lookup, getLocal } from './api.js';
import { computeVerdict } from './score.js';
import { startScan, stopScan, scannerAvailable } from './scanner.js';
import { recognizeImage, findAdditiveCodes, ocrAvailable } from './ocr.js';
import { riskOf } from './additives.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['screen-home', 'screen-loading', 'screen-result', 'screen-notfound', 'screen-help'];

const NOVA_LABELS = {
  1: 'необработанный',
  2: 'кулинарный ингредиент',
  3: 'переработанный',
  4: 'ультра-переработанный',
};
const LEVEL_LABELS = { fat: 'Жиры', 'saturated-fat': 'Насыщенные жиры', sugars: 'Сахар', salt: 'Соль' };
const LEVEL_WORDS = { low: 'низкое', moderate: 'среднее', high: 'высокое' };

let currentBarcode = null;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ---------------------------------------------------------------- screens

function show(id) {
  SCREENS.forEach((s) => $(s).classList.toggle('hidden', s !== id));
  if (id !== 'screen-result') setNotch(null);
  window.scrollTo(0, 0);
}

function setNotch(colorKey) {
  const n = $('notch');
  if (!colorKey) {
    n.classList.add('hidden');
  } else {
    n.classList.remove('hidden');
    n.style.background = `var(--${colorKey})`;
  }
}

// ---------------------------------------------------------------- lookup flow

async function handleBarcode(code) {
  currentBarcode = code;
  $('loadingCode').textContent = code;
  show('screen-loading');

  let res;
  try {
    res = await lookup(code);
  } catch (err) {
    console.warn('lookup failed:', err);
    res = { ok: false, offline: !navigator.onLine };
  }

  if (res.ok && res.product.ocr) {
    // Previously photo-analyzed product reopened from history/cache.
    store.addHistory(code, 'ocr');
    openNotFound(code, res.offline);
    renderOcrOutcome(res.product.additives || []);
  } else if (res.ok) {
    store.addHistory(code);
    renderResult(res.product, res);
  } else {
    openNotFound(code, res.offline);
  }
  renderHistory();
}

// ---------------------------------------------------------------- result (Screen C)

function verdictBannerHtml(verdict) {
  return `
    <div class="verdict-banner v-${verdict.colorKey}">
      <div class="verdict-word">${esc(verdict.label)}</div>
      <div class="verdict-reason">${esc(verdict.reason)}</div>
    </div>`;
}

function additiveChipsHtml(codes) {
  if (!codes || !codes.length) return '<span class="muted">не указаны</span>';
  return `<div class="chips">${codes
    .map(riskOf)
    .map((r) => `<button type="button" class="chip chip-${r.risk}" data-code="${esc(r.code)}">${esc(r.code)}</button>`)
    .join('')}</div>`;
}

function renderResult(p, { offline, source } = {}) {
  const verdict = computeVerdict(p);
  const name = p.name || 'Без названия';
  const showOffline = offline && (source === 'cache' || source === 'snapshot');

  const levelKeys = ['fat', 'saturated-fat', 'sugars', 'salt'].filter((k) => p.levels && p.levels[k]);
  const levelsHtml = levelKeys.length
    ? levelKeys.map((k) => `
        <div class="row">
          <span class="row-label">${LEVEL_LABELS[k]}</span>
          <span class="row-value level-word level-${p.levels[k]}">${LEVEL_WORDS[p.levels[k]]}</span>
        </div>`).join('')
    : `<div class="row"><span class="row-label">Питательные уровни</span><span class="row-value muted">нет данных</span></div>`;

  $('resultContent').innerHTML = `
    <div class="product-head">
      ${p.image ? `<img class="product-img" src="${esc(p.image)}" alt="" onerror="this.remove()">` : ''}
      <div>
        <h2>${esc(name)}</h2>
        ${p.brand ? `<p class="brand muted">${esc(p.brand)}</p>` : ''}
        ${showOffline ? '<span class="badge-offline">офлайн</span>' : ''}
      </div>
    </div>
    ${verdictBannerHtml(verdict)}
    <div class="rows">
      <div class="row">
        <span class="row-label">Nutri-Score</span>
        <span class="row-value">${p.nutriscore
          ? `<span class="ns-chip ns-${p.nutriscore}">${p.nutriscore.toUpperCase()}</span>`
          : '<span class="muted">нет данных</span>'}</span>
      </div>
      <div class="row">
        <span class="row-label">Переработка (NOVA)</span>
        <span class="row-value">${p.nova ? `${p.nova} — ${NOVA_LABELS[p.nova]}` : '<span class="muted">нет данных</span>'}</span>
      </div>
      <div class="row row-block">
        <span class="row-label">Добавки</span>
        ${additiveChipsHtml(p.additives)}
      </div>
      ${levelsHtml}
    </div>`;

  setNotch(verdict.colorKey);
  show('screen-result');
}

// ---------------------------------------------------------------- not found + OCR (Screen D)

function openNotFound(code, offline) {
  $('nfBarcode').textContent = code;
  $('nfOffline').classList.toggle('hidden', !offline);
  $('linkAddOff').href = `https://world.openfoodfacts.org/cgi/product.pl?type=add&code=${encodeURIComponent(code)}`;
  $('ocrProgress').classList.add('hidden');
  $('ocrResult').classList.add('hidden');
  $('ocrResult').innerHTML = '';
  $('ocrInput').value = '';
  show('screen-notfound');
}

function setOcrProgress(label, pct) {
  $('ocrProgress').classList.remove('hidden');
  $('ocrStatus').textContent = pct == null ? label : `${label} ${pct}%`;
  $('ocrBar').style.width = `${pct == null ? 5 : pct}%`;
}

function renderOcrOutcome(codes) {
  // Reduced result: verdict from additives only + chips + honest disclaimer.
  const pseudo = { additives: codes, nutriscore: null, nova: null, sugars100g: null };
  const verdict = computeVerdict(pseudo);
  $('ocrResult').innerHTML = `
    ${verdictBannerHtml(verdict)}
    <div class="row row-block">
      <span class="row-label">Найденные добавки</span>
      ${codes.length ? additiveChipsHtml(codes) : '<span class="muted">Е-добавки в тексте не найдены.</span>'}
    </div>
    <p class="disclaimer">Анализ по фото — примерный. Оценка Nutri-Score недоступна без базы данных.</p>`;
  $('ocrResult').classList.remove('hidden');
}

async function runOcrFlow(file) {
  if (!ocrAvailable()) {
    $('ocrResult').innerHTML = '<p class="error">Модуль распознавания не загрузился. Откройте приложение один раз с интернетом.</p>';
    $('ocrResult').classList.remove('hidden');
    return;
  }
  $('ocrResult').classList.add('hidden');
  setOcrProgress('Подготовка…', null);
  try {
    const text = await recognizeImage(file, setOcrProgress);
    const codes = findAdditiveCodes(text);
    $('ocrProgress').classList.add('hidden');

    store.saveProduct({
      barcode: currentBarcode,
      name: 'Продукт по фото',
      brand: '',
      image: null,
      nutriscore: null,
      nova: null,
      additives: codes,
      levels: {},
      sugars100g: null,
      ocr: true,
    });
    store.addHistory(currentBarcode, 'ocr');
    renderOcrOutcome(codes);
    renderHistory();
  } catch (err) {
    console.warn('OCR failed:', err);
    $('ocrProgress').classList.add('hidden');
    $('ocrResult').innerHTML = '<p class="error">Не удалось распознать фото. Попробуйте ещё раз при хорошем освещении, держите этикетку ровно.</p>';
    $('ocrResult').classList.remove('hidden');
  }
}

// ---------------------------------------------------------------- history

function renderHistory() {
  const history = store.getHistory();
  const list = $('historyList');
  $('historyEmpty').classList.toggle('hidden', history.length > 0);
  list.innerHTML = history
    .map((entry) => {
      const p = getLocal(entry.barcode);
      const name = p && p.name ? p.name : `Штрих-код ${entry.barcode}`;
      const verdict = p ? computeVerdict(p) : null;
      return `
        <li>
          <button type="button" class="history-item" data-barcode="${esc(entry.barcode)}">
            <span class="h-name">${esc(name)}</span>
            ${entry.via === 'ocr' || (p && p.ocr) ? '<span class="h-photo">фото</span>' : ''}
            ${verdict ? `<span class="h-badge v-${verdict.colorKey}">${esc(verdict.label)}</span>` : ''}
          </button>
        </li>`;
    })
    .join('');
}

// ---------------------------------------------------------------- scanner UI

function showScanError(err) {
  const el = $('scanError');
  let msg = 'Не удалось запустить камеру.';
  if (err && err.name === 'LibMissing') {
    msg = 'Модуль сканера не загрузился. Откройте приложение один раз с интернетом или введите штрих-код вручную.';
  } else if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
    msg = 'Нет доступа к камере. Разрешите доступ: Настройки → Safari → Камера → Разрешить.';
  } else if (err && err.name === 'NotFoundError') {
    msg = 'Камера не найдена. Введите штрих-код вручную.';
  } else if (location.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(location.hostname)) {
    msg = 'Камера работает только по HTTPS. Откройте приложение с GitHub Pages.';
  }
  el.textContent = msg;
  el.classList.remove('hidden');
}

async function openScanner() {
  $('scanError').classList.add('hidden');
  $('scannerBox').classList.remove('hidden');
  $('btnScan').classList.add('hidden');
  try {
    await startScan((code) => {
      closeScanner();
      handleBarcode(code);
    });
  } catch (err) {
    closeScanner();
    showScanError(err);
  }
}

function closeScanner() {
  stopScan();
  $('scannerBox').classList.add('hidden');
  $('btnScan').classList.remove('hidden');
}

// ---------------------------------------------------------------- offline pack banner

let packDone = false;
let packPollTimer = null;

function onPackStatus(data) {
  const banner = $('packBanner');
  if (data.done) {
    if (packDone) return; // already acknowledged this session
    packDone = true;
    clearInterval(packPollTimer);
    banner.textContent = '✓ Работает без интернета';
    banner.classList.add('ok');
    banner.classList.remove('hidden');
    setTimeout(() => banner.classList.add('hidden'), 5000);
  } else {
    const progress = data.total ? ` (${data.total - data.missing}/${data.total})` : '';
    banner.textContent = `Загружается офлайн-пакет…${progress}`;
    banner.classList.remove('ok');
    banner.classList.remove('hidden');
  }
}

function initServiceWorker() {
  // ?nosw=1 — dev/testing escape hatch to run without the service worker.
  if (!('serviceWorker' in navigator) || new URLSearchParams(location.search).has('nosw')) return;

  // First visit (no controller yet): show the download banner right away —
  // the SW can only message us once it has installed and claimed the page.
  if (!navigator.serviceWorker.controller) {
    onPackStatus({ done: false, total: 0, missing: 0 });
  }

  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW registration failed:', err));
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'PRECACHE_STATUS') onPackStatus(e.data);
  });

  const ask = () => {
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'CHECK_PRECACHE' });
    }
  };
  // Poll until complete: covers a controller that appears late (first visit)
  // and precache progress after install. The SW also broadcasts on its own.
  packPollTimer = setInterval(() => {
    if (packDone) return clearInterval(packPollTimer);
    ask();
  }, 4000);
  navigator.serviceWorker.ready.then(ask);
}

// ---------------------------------------------------------------- additive info sheet

function openChipSheet(code) {
  const info = riskOf(code);
  $('chipCode').textContent = info.code;
  $('chipName').textContent = info.name_ru || 'Название неизвестно';
  $('chipNote').textContent = info.note || '';
  $('chipSheet').classList.remove('hidden');
}

// ---------------------------------------------------------------- wiring

function wire() {
  $('btnScan').addEventListener('click', openScanner);
  $('btnCancelScan').addEventListener('click', closeScanner);

  $('btnManual').addEventListener('click', () => {
    $('manualForm').classList.toggle('hidden');
    $('manualInput').focus();
  });
  $('manualForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('manualInput').value.replace(/\D/g, '');
    if (!/^\d{8,14}$/.test(code)) {
      $('manualInput').setCustomValidity('Введите 8–14 цифр');
      $('manualInput').reportValidity();
      return;
    }
    $('manualInput').setCustomValidity('');
    $('manualInput').value = '';
    $('manualForm').classList.add('hidden');
    handleBarcode(code);
  });
  $('manualInput').addEventListener('input', () => $('manualInput').setCustomValidity(''));

  $('btnScanAgain').addEventListener('click', () => { show('screen-home'); openScanner(); });
  $('btnNfScanAgain').addEventListener('click', () => { show('screen-home'); openScanner(); });
  $('btnBackHistory').addEventListener('click', () => {
    show('screen-home');
    $('historyBlock').scrollIntoView();
  });
  $('btnNfHome').addEventListener('click', () => show('screen-home'));

  $('linkHelp').addEventListener('click', (e) => { e.preventDefault(); show('screen-help'); });
  $('btnHelpBack').addEventListener('click', () => show('screen-home'));

  $('ocrInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) runOcrFlow(file);
  });

  // Delegated: additive chips (result screen + OCR outcome) and history items.
  document.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip[data-code]');
    if (chip) return openChipSheet(chip.dataset.code);
    const item = e.target.closest('.history-item[data-barcode]');
    if (item) return handleBarcode(item.dataset.barcode);
  });
  $('chipClose').addEventListener('click', () => $('chipSheet').classList.add('hidden'));
  $('chipSheet').addEventListener('click', (e) => {
    if (e.target === $('chipSheet')) $('chipSheet').classList.add('hidden');
  });

  if (!scannerAvailable()) {
    // CDN script missing (rare: first visit crashed mid-download) — degrade to manual entry.
    console.warn('html5-qrcode not loaded');
  }
}

// ---------------------------------------------------------------- boot

async function main() {
  wire();
  initServiceWorker();
  renderHistory();
  await initSnapshot();
  renderHistory(); // re-render: snapshot names/verdicts may now be resolvable
}

main();
