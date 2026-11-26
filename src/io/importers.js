/**
 * 3D CAD and polygon mesh importers.
 * Normalizes all supported formats into validated triangle mesh parts.
 */

import { CAD_EXTENSIONS, THREEMF_UNITS } from '../config/constants.js';
import { readCad } from '../services/cadWorkerClient.js';

function colorOf(material) {
  return material?.color
    ? [material.color.r, material.color.g, material.color.b]
    : null;
}

export function partsFromObject(obj, scale = 1) {
  const parts = [];
  obj.updateMatrixWorld(true);

  obj.traverse((node) => {
    if (!node.isMesh || !node.geometry?.attributes?.position) return;

    const geom = node.geometry.clone();
    geom.applyMatrix4(node.matrixWorld);
    if (scale !== 1) geom.scale(scale, scale, scale);

    const posAttr = geom.attributes.position;
    const count = posAttr.count;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = posAttr.getX(i);
      pos[i * 3 + 1] = posAttr.getY(i);
      pos[i * 3 + 2] = posAttr.getZ(i);
    }

    const indices = geom.index
      ? new Uint32Array(geom.index.array)
      : Uint32Array.from({ length: count }, (_, i) => i);

    let normal = null;
    if (geom.attributes.normal) {
      const normAttr = geom.attributes.normal;
      normal = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        normal[i * 3] = normAttr.getX(i);
        normal[i * 3 + 1] = normAttr.getY(i);
        normal[i * 3 + 2] = normAttr.getZ(i);
      }
    }

    const mat = Array.isArray(node.material) ? node.material[0] : node.material;
    parts.push({
      name: node.name || '',
      pos,
      indices,
      normal,
      color: colorOf(mat),
    });

    geom.dispose();
  });

  return parts;
}

export function geometryPart(geometry, scale = 1) {
  const material = new THREE.MeshStandardMaterial({ color: 0xa6b7c5 });
  const mesh = new THREE.Mesh(geometry, material);
  const result = partsFromObject(mesh, scale);
  geometry.dispose();
  material.dispose();
  return result;
}

function readOFF(text, scale) {
  const tokens = text.replace(/#[^\n]*/g, '').trim().split(/\s+/);
  let k = 0;

  if (tokens[k++] !== 'OFF') {
    throw new Error('Only standard OFF geometry is supported.');
  }

  const nv = Number(tokens[k++]);
  const nf = Number(tokens[k++]);
  k++; // edge count (unused)

  if (
    !Number.isInteger(nv) ||
    !Number.isInteger(nf) ||
    nv < 1 ||
    nf < 1 ||
    tokens.length - k < nv * 3
  ) {
    throw new Error('Invalid OFF header');
  }

  const pos = new Float32Array(nv * 3);
  for (let i = 0; i < pos.length; i++) {
    pos[i] = Number(tokens[k++]) * scale;
  }

  const ix = [];
  for (let i = 0; i < nf; i++) {
    const n = Number(tokens[k++]);
    if (!Number.isInteger(n) || n < 3 || tokens.length - k < n) {
      throw new Error('Invalid OFF face');
    }

    const ids = [];
    for (let j = 0; j < n; j++) {
      const id = Number(tokens[k++]);
      if (!Number.isInteger(id) || id < 0 || id >= nv) {
        throw new Error('Invalid OFF vertex index');
      }
      ids.push(id);
    }

    for (let j = 1; j < n - 1; j++) {
      ix.push(ids[0], ids[j], ids[j + 1]);
    }
  }

  return [
    {
      name: 'OFF mesh',
      pos,
      indices: new Uint32Array(ix),
      normal: null,
      color: null,
    },
  ];
}

function xmlElements(el, tag) {
  return [...el.getElementsByTagNameNS('*', tag)];
}

function transform3mf(str) {
  if (!str) return new THREE.Matrix4();
  const n = str.trim().split(/\s+/).map(Number);
  if (n.length !== 12 || n.some((x) => !Number.isFinite(x))) {
    throw new Error('Invalid 3MF transform');
  }
  return new THREE.Matrix4().set(
    n[0], n[3], n[6], n[9],
    n[1], n[4], n[7], n[10],
    n[2], n[5], n[8], n[11],
    0, 0, 0, 1
  );
}

async function read3MF(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const entry =
    zip.file('3D/3dmodel.model') ||
    Object.values(zip.files).find((f) => !f.dir && /\.model$/i.test(f.name));

  if (!entry) throw new Error('No model resource in 3MF');

  const doc = new DOMParser().parseFromString(
    await entry.async('string'),
    'application/xml'
  );
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid 3MF XML');
  }

  const root = doc.documentElement;
  const unit = THREEMF_UNITS[root.getAttribute('unit') || 'millimeter'];
  if (!unit) throw new Error('Unsupported 3MF unit');

  const objects = new Map(
    xmlElements(root, 'object').map((o) => [o.getAttribute('id'), o])
  );
  const parts = [];

  function expand(id, matrix, seen) {
    if (seen.has(id) || seen.size > 64) {
      throw new Error('Cyclic or too deeply nested 3MF components');
    }

    const obj = objects.get(id);
    if (!obj) throw new Error(`Missing 3MF object ${id}`);

    const mesh = xmlElements(obj, 'mesh')[0];
    if (mesh) {
      const vertices = xmlElements(mesh, 'vertex');
      const triangles = xmlElements(mesh, 'triangle');
      const pos = new Float32Array(vertices.length * 3);
      const ix = new Uint32Array(triangles.length * 3);
      const v = new THREE.Vector3();

      vertices.forEach((vert, i) => {
        v.set(
          Number(vert.getAttribute('x')),
          Number(vert.getAttribute('y')),
          Number(vert.getAttribute('z'))
        )
          .applyMatrix4(matrix)
          .multiplyScalar(unit);
        v.toArray(pos, i * 3);
      });

      triangles.forEach((tri, i) => {
        ix.set(
          ['v1', 'v2', 'v3'].map((attr) => Number(tri.getAttribute(attr))),
          i * 3
        );
      });

      if (matrix.determinant() < 0) {
        for (let i = 0; i < ix.length; i += 3) {
          [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
        }
      }

      parts.push({
        name: obj.getAttribute('name') || `Object ${id}`,
        pos,
        indices: ix,
        normal: null,
        color: null,
      });
    }

    const nextSeen = new Set(seen).add(id);
    for (const comp of xmlElements(obj, 'component')) {
      expand(
        comp.getAttribute('objectid'),
        matrix.clone().multiply(transform3mf(comp.getAttribute('transform'))),
        nextSeen
      );
    }
  }

  const builds = xmlElements(root, 'build');
  const items = builds.length ? xmlElements(builds[0], 'item') : [];
  if (!items.length) throw new Error('3MF contains no build items');

  for (const item of items) {
    expand(
      item.getAttribute('objectid'),
      transform3mf(item.getAttribute('transform')),
      new Set()
    );
  }

  return parts;
}

async function readGLTF(buffer, ext) {
  let data = buffer;
  let json;

  if (ext === 'gltf') {
    data = new TextDecoder().decode(buffer);
    json = JSON.parse(data);
  } else {
    const dv = new DataView(buffer);
    if (buffer.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) {
      throw new Error('Invalid GLB');
    }
    const length = dv.getUint32(12, true);
    json = JSON.parse(
      new TextDecoder().decode(new Uint8Array(buffer, 20, length)).trim()
    );
  }

  for (const item of [...(json.buffers || []), ...(json.images || [])]) {
    if (item.uri && !item.uri.startsWith('data:')) {
      throw new Error(
        'External glTF resources are unsupported; use a self-contained GLB.'
      );
    }
  }

  if (json.extensionsRequired?.some((x) => /draco|meshopt/i.test(x))) {
    throw new Error(
      'Compressed glTF geometry is unsupported. Export an uncompressed GLB.'
    );
  }

  const gltf = await new Promise((resolve, reject) => {
    new THREE.GLTFLoader().parse(data, '', resolve, reject);
  });

  return partsFromObject(gltf.scene, 1000);
}

function validateParts(parts) {
  const out = [];
  for (const p of parts) {
    if (!p.pos?.length || !p.indices?.length) continue;
    if (p.pos.length % 3 || p.indices.length % 3) {
      throw new Error('Invalid triangle mesh');
    }
    for (const x of p.pos) {
      if (!Number.isFinite(x)) throw new Error('Mesh has invalid coordinates');
    }
    const vertexCount = p.pos.length / 3;
    for (const idx of p.indices) {
      if (idx >= vertexCount) throw new Error('Mesh index out of bounds');
    }
    if (p.normal && p.normal.length !== p.pos.length) {
      p.normal = null;
    }
    out.push(p);
  }

  if (!out.length) throw new Error('No triangle geometry found');
  return out;
}

/**
 * Loads and caches parsed mesh parts for a file record under the given settings.
 * @param {object} record
 * @param {object} settings
 * @returns {Promise<Array>}
 */
export async function loadModel(record, settings) {
  if (record.demo) return record.data;

  const key = CAD_EXTENSIONS.has(record.ext)
    ? JSON.stringify([
        settings.params,
        record.ext === 'brep' || record.ext === 'brp' ? settings.inputUnit : 1,
      ])
    : ['glb', 'gltf', '3mf'].includes(record.ext)
      ? record.ext
      : String(settings.inputUnit);

  if (record.data && record.key === key) return record.data;
  if (record.promise && record.promiseKey === key) return record.promise;

  const promise = (async () => {
    const buffer = await record.file.arrayBuffer();
    let parts;

    if (CAD_EXTENSIONS.has(record.ext)) {
      parts = await readCad(buffer, record.ext, settings.params);
      if (
        (record.ext === 'brep' || record.ext === 'brp') &&
        settings.inputUnit !== 1
      ) {
        for (const p of parts) {
          for (let i = 0; i < p.pos.length; i++) {
            p.pos[i] *= settings.inputUnit;
          }
        }
      }
    } else if (record.ext === 'stl') {
      parts = geometryPart(
        new THREE.STLLoader().parse(buffer),
        settings.inputUnit
      );
    } else if (record.ext === 'ply') {
      parts = geometryPart(
        new THREE.PLYLoader().parse(buffer),
        settings.inputUnit
      );
    } else if (record.ext === 'obj') {
      parts = partsFromObject(
        new THREE.OBJLoader().parse(new TextDecoder().decode(buffer)),
        settings.inputUnit
      );
    } else if (record.ext === 'off') {
      parts = readOFF(new TextDecoder().decode(buffer), settings.inputUnit);
    } else if (record.ext === '3mf') {
      parts = await read3MF(buffer);
    } else if (record.ext === 'glb' || record.ext === 'gltf') {
      parts = await readGLTF(buffer, record.ext);
    } else {
      throw new Error('Unsupported input');
    }

    return validateParts(parts);
  })();

  record.promise = promise;
  record.promiseKey = key;

  try {
    const parts = await promise;
    if (record.promise === promise) {
      record.data = parts;
      record.key = key;
    }
    return parts;
  } finally {
    if (record.promise === promise) {
      record.promise = null;
    }
  }
}
