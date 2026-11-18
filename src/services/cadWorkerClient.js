/**
 * Client wrapper for the CAD tessellation Web Worker.
 */

let worker = null;
let workerId = 0;
let engineReady = false;
let statusListener = null;
const pending = new Map();

export function onCadEngineStatus(listener) {
  statusListener = listener;
}

export function isCadEngineReady() {
  return engineReady;
}

function getCadWorker() {
  if (worker) return worker;

  worker = new Worker(new URL('../workers/cad.worker.js', import.meta.url));
  worker.onmessage = (event) => {
    const data = event.data;

    if (data.type === 'status') {
      statusListener?.({ state: 'loading', ...data });
      return;
    }
    if (data.type === 'ready') {
      engineReady = true;
      statusListener?.({ state: 'ready' });
      return;
    }
    if (data.type === 'status-error') {
      statusListener?.({ state: 'error', error: data.error });
      return;
    }

    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);

    if (data.error) {
      request.reject(new Error(data.error));
    } else {
      request.resolve(data.parts);
    }
  };

  worker.onerror = (event) => {
    const err = new Error(`CAD engine failed: ${event.message || 'worker error'}`);
    statusListener?.({ state: 'error', error: err.message });
    for (const request of pending.values()) {
      request.reject(err);
    }
    pending.clear();
    worker.terminate();
    worker = null;
    engineReady = false;
  };

  return worker;
}

/**
 * Pre-warms the OpenCascade WASM worker in the background.
 */
export function warmupCadEngine() {
  if (engineReady) return;
  try {
    getCadWorker().postMessage({ type: 'warmup' });
  } catch {
    // Ignore warmup failures until an actual CAD import is attempted.
  }
}

/**
 * Tessellates a CAD buffer (STEP, IGES, BREP) in the background worker.
 * @param {ArrayBuffer} buffer
 * @param {string} ext
 * @param {object} params
 * @returns {Promise<Array>}
 */
export function readCad(buffer, ext, params) {
  return new Promise((resolve, reject) => {
    try {
      const w = getCadWorker();
      const id = ++workerId;
      pending.set(id, { resolve, reject });
      w.postMessage({ id, buffer, ext, params }, [buffer]);
    } catch (err) {
      reject(err);
    }
  });
}
