// html5-qrcode wrapper: start/stop the camera, emit a validated barcode.
// The library is loaded globally from the CDN <script> tag (precached by sw.js).

let instance = null;

export function scannerAvailable() {
  return typeof Html5Qrcode !== 'undefined';
}

/**
 * Start the camera inside #reader. Calls onCode(barcode) once after a valid
 * product barcode is detected; the camera is stopped first (battery).
 * Throws on camera/permission errors — caller translates them for the UI.
 */
export async function startScan(onCode) {
  if (!scannerAvailable()) {
    const err = new Error('scanner library not loaded');
    err.name = 'LibMissing';
    throw err;
  }
  await stopScan();

  const formats = [
    Html5QrcodeSupportedFormats.EAN_13,
    Html5QrcodeSupportedFormats.EAN_8,
    Html5QrcodeSupportedFormats.UPC_A,
    Html5QrcodeSupportedFormats.UPC_E,
    Html5QrcodeSupportedFormats.CODE_128,
  ];
  instance = new Html5Qrcode('reader', { formatsToSupport: formats, verbose: false });

  let done = false;
  await instance.start(
    { facingMode: 'environment' },
    { fps: 10, qrbox: { width: 260, height: 140 } },
    (decodedText) => {
      const code = String(decodedText).replace(/\D/g, '');
      if (done || !/^\d{8,14}$/.test(code)) return; // keep scanning on junk reads
      done = true;
      stopScan().finally(() => onCode(code));
    },
    () => {} // per-frame decode misses — ignore
  );
}

export async function stopScan() {
  const inst = instance;
  instance = null;
  if (!inst) return;
  try {
    await inst.stop();
  } catch {
    /* already stopped */
  }
  try {
    inst.clear();
  } catch {
    /* container already gone */
  }
}
