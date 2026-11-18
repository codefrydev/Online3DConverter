/**
 * Web Worker for OpenCascade (occt-import-js) CAD tessellation.
 * Supports STEP, IGES, and BREP inputs off the main thread, with streaming WASM progress.
 */

importScripts('../../vendor/occt/occt-import-js.js');

let enginePromise = null;

async function fetchWasmWithProgress() {
  const response = await fetch('../../vendor/occt/occt-import-js.wasm');
  if (!response.ok) {
    throw new Error(`Failed to load CAD WASM module (${response.status})`);
  }

  const total = Number(response.headers.get('content-length')) || 0;
  if (!response.body) {
    self.postMessage({ type: 'status', stage: 'Downloading CAD engine…', loaded: 0, total });
    return new Uint8Array(await response.arrayBuffer());
  }

  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    self.postMessage({
      type: 'status',
      stage: 'Downloading CAD engine…',
      loaded,
      total,
    });
  }

  const wasmBinary = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    wasmBinary.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return wasmBinary;
}

async function getEngine() {
  if (!enginePromise) {
    enginePromise = (async () => {
      const wasmBinary = await fetchWasmWithProgress();
      self.postMessage({ type: 'status', stage: 'Initializing OpenCascade…' });
      const engine = await occtimportjs({ wasmBinary });
      self.postMessage({ type: 'ready' });
      return engine;
    })();
  }
  return enginePromise;
}

self.onmessage = async (event) => {
  const { id, type, buffer, ext, params } = event.data;

  if (type === 'warmup') {
    try {
      await getEngine();
    } catch (error) {
      self.postMessage({
        type: 'status-error',
        error: String(error?.message || error),
      });
    }
    return;
  }

  try {
    const engine = await getEngine();
    const fn =
      ext === 'step' || ext === 'stp'
        ? 'ReadStepFile'
        : ext === 'iges' || ext === 'igs'
          ? 'ReadIgesFile'
          : 'ReadBrepFile';

    const result = engine[fn](new Uint8Array(buffer), params);
    if (!result.success || !result.meshes?.length) {
      throw new Error(
        'No CAD surface geometry was imported. The file may be invalid or unsupported.'
      );
    }

    const transfers = [];
    const parts = result.meshes.map((mesh) => {
      const pos = new Float32Array(mesh.attributes.position.array);
      const indices = new Uint32Array(mesh.index.array);
      const normal = mesh.attributes.normal?.array
        ? new Float32Array(mesh.attributes.normal.array)
        : null;

      transfers.push(pos.buffer, indices.buffer);
      if (normal) {
        transfers.push(normal.buffer);
      }

      return {
        name: mesh.name || '',
        pos,
        indices,
        normal,
        color: mesh.color || null,
      };
    });

    self.postMessage({ id, parts }, transfers);
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) });
  }
};
