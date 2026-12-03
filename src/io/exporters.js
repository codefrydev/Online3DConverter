/**
 * 3D mesh exporters (STL, OBJ, PLY, OFF, DXF, 3MF, GLB, glTF).
 */

import { ROTATION_AXES } from '../config/constants.js';
import { makeGeometry } from '../viewer/viewer3d.js';

function transformParts(parts, settings, unit) {
  const rotation = new THREE.Matrix4();
  if (ROTATION_AXES[settings.axis]) {
    const [x, y, z, angle] = ROTATION_AXES[settings.axis];
    rotation.makeRotationAxis(new THREE.Vector3(x, y, z), angle);
  }

  const factor = settings.scale / unit;
  const bounds = new THREE.Box3();
  const v = new THREE.Vector3();

  const out = parts.map((p) => {
    const pos = new Float32Array(p.pos.length);
    for (let i = 0; i < pos.length; i += 3) {
      v.fromArray(p.pos, i).applyMatrix4(rotation).multiplyScalar(factor);
      if (
        !Number.isFinite(v.x) ||
        !Number.isFinite(v.y) ||
        !Number.isFinite(v.z) ||
        Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) > 3.4e38
      ) {
        throw new Error('Export coordinates exceed mesh range');
      }
      v.toArray(pos, i);
      bounds.expandByPoint(v);
    }
    return { ...p, pos, normal: null };
  });

  const shift = new THREE.Vector3();
  if (settings.center) bounds.getCenter(shift).negate();
  if (settings.bed) shift.z = -bounds.min.z;

  if (settings.center || settings.bed) {
    for (const p of out) {
      for (let i = 0; i < p.pos.length; i += 3) {
        p.pos[i] += shift.x;
        p.pos[i + 1] += shift.y;
        p.pos[i + 2] += shift.z;
      }
    }
  }

  return out;
}

function* trianglesOf(parts) {
  for (const p of parts) {
    const v = p.pos;
    const ix = p.indices;
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3;
      const b = ix[i + 1] * 3;
      const c = ix[i + 2] * 3;
      yield [
        v[a], v[a + 1], v[a + 2],
        v[b], v[b + 1], v[b + 2],
        v[c], v[c + 1], v[c + 2],
      ];
    }
  }
}

function faceNormal(t) {
  const [a, b, c, d, e, f, g, h, i] = t;
  const u = [d - a, e - b, f - c];
  const v = [g - a, h - b, i - c];
  const n = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const len = Math.hypot(...n);
  return len ? n.map((x) => x / len) : [0, 0, 0];
}

function toBlob(data, mime = 'application/octet-stream') {
  return new Blob(Array.isArray(data) ? data : [data], { type: mime });
}

function meshCounts(parts) {
  return {
    v: parts.reduce((sum, p) => sum + p.pos.length / 3, 0),
    f: parts.reduce((sum, p) => sum + p.indices.length / 3, 0),
  };
}

function exportSTL(parts, encoding) {
  const triCount = parts.reduce((sum, p) => sum + p.indices.length / 3, 0);

  if (encoding === 'ascii') {
    const chunks = ['solid mesh\n'];
    for (const t of trianglesOf(parts)) {
      chunks.push(
        `facet normal ${faceNormal(t).join(' ')}\n` +
          'outer loop\n' +
          `vertex ${t.slice(0, 3).join(' ')}\n` +
          `vertex ${t.slice(3, 6).join(' ')}\n` +
          `vertex ${t.slice(6, 9).join(' ')}\n` +
          'endloop\nendfacet\n'
      );
    }
    chunks.push('endsolid mesh\n');
    return toBlob(chunks, 'model/stl');
  }

  const buf = new ArrayBuffer(84 + 50 * triCount);
  const view = new DataView(buf);
  new Uint8Array(buf).set(new TextEncoder().encode('Online3D Converter binary STL'));
  view.setUint32(80, triCount, true);

  let offset = 84;
  for (const t of trianglesOf(parts)) {
    for (const val of [...faceNormal(t), ...t]) {
      view.setFloat32(offset, val, true);
      offset += 4;
    }
    offset += 2;
  }

  return toBlob(buf, 'model/stl');
}

function exportOBJ(parts) {
  const out = ['# Online3D Converter\n'];
  let offset = 1;

  for (const [idx, p] of parts.entries()) {
    out.push(`o part_${idx + 1}\n`);
    for (let i = 0; i < p.pos.length; i += 3) {
      out.push(`v ${p.pos[i]} ${p.pos[i + 1]} ${p.pos[i + 2]}\n`);
    }
    for (let i = 0; i < p.indices.length; i += 3) {
      out.push(
        `f ${offset + p.indices[i]} ${offset + p.indices[i + 1]} ${offset + p.indices[i + 2]}\n`
      );
    }
    offset += p.pos.length / 3;
  }

  return toBlob(out, 'text/plain');
}

function exportPLY(parts, encoding) {
  const { v, f } = meshCounts(parts);
  const header =
    'ply\n' +
    `format ${encoding === 'ascii' ? 'ascii' : 'binary_little_endian'} 1.0\n` +
    'comment Online3D Converter\n' +
    `element vertex ${v}\n` +
    'property float x\nproperty float y\nproperty float z\n' +
    `element face ${f}\n` +
    'property list uchar int vertex_indices\n' +
    'end_header\n';

  let offset = 0;

  if (encoding === 'ascii') {
    const out = [header];
    for (const p of parts) {
      for (let i = 0; i < p.pos.length; i += 3) {
        out.push(`${p.pos[i]} ${p.pos[i + 1]} ${p.pos[i + 2]}\n`);
      }
    }
    for (const p of parts) {
      for (let i = 0; i < p.indices.length; i += 3) {
        out.push(
          `3 ${offset + p.indices[i]} ${offset + p.indices[i + 1]} ${offset + p.indices[i + 2]}\n`
        );
      }
      offset += p.pos.length / 3;
    }
    return toBlob(out, 'application/octet-stream');
  }

  const buf = new ArrayBuffer(v * 12 + f * 13);
  const view = new DataView(buf);
  let at = 0;

  for (const p of parts) {
    for (const val of p.pos) {
      view.setFloat32(at, val, true);
      at += 4;
    }
  }

  for (const p of parts) {
    for (let i = 0; i < p.indices.length; i += 3) {
      view.setUint8(at++, 3);
      for (let j = 0; j < 3; j++) {
        view.setInt32(at, offset + p.indices[i + j], true);
        at += 4;
      }
    }
    offset += p.pos.length / 3;
  }

  return toBlob([header, buf]);
}

function exportOFF(parts) {
  const { v, f } = meshCounts(parts);
  const out = [`OFF\n${v} ${f} 0\n`];
  let offset = 0;

  for (const p of parts) {
    for (let i = 0; i < p.pos.length; i += 3) {
      out.push(`${p.pos[i]} ${p.pos[i + 1]} ${p.pos[i + 2]}\n`);
    }
  }

  for (const p of parts) {
    for (let i = 0; i < p.indices.length; i += 3) {
      out.push(
        `3 ${offset + p.indices[i]} ${offset + p.indices[i + 1]} ${offset + p.indices[i + 2]}\n`
      );
    }
    offset += p.pos.length / 3;
  }

  return toBlob(out, 'text/plain');
}

function exportDXF(parts) {
  const out = [
    '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n',
  ];

  for (const t of trianglesOf(parts)) {
    let face = '0\n3DFACE\n8\n0\n';
    for (let j = 0; j < 4; j++) {
      const k = Math.min(j, 2) * 3;
      face += `${10 + j}\n${t[k]}\n${20 + j}\n${t[k + 1]}\n${30 + j}\n${t[k + 2]}\n`;
    }
    out.push(face);
  }

  out.push('0\nENDSEC\n0\nEOF\n');
  return toBlob(out, 'application/dxf');
}

async function export3MF(parts) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'
  );

  const model = [
    '<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>',
  ];

  for (const [i, p] of parts.entries()) {
    model.push(`<object id="${i + 1}" type="model"><mesh><vertices>`);
    for (let j = 0; j < p.pos.length; j += 3) {
      model.push(
        `<vertex x="${p.pos[j]}" y="${p.pos[j + 1]}" z="${p.pos[j + 2]}"/>`
      );
    }
    model.push('</vertices><triangles>');
    for (let j = 0; j < p.indices.length; j += 3) {
      model.push(
        `<triangle v1="${p.indices[j]}" v2="${p.indices[j + 1]}" v3="${p.indices[j + 2]}"/>`
      );
    }
    model.push('</triangles></mesh></object>');
  }

  model.push('</resources><build>');
  for (let i = 0; i < parts.length; i++) {
    model.push(`<item objectid="${i + 1}"/>`);
  }
  model.push('</build></model>');

  zip.file('3D/3dmodel.model', model.join(''));
  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    mimeType: 'model/3mf',
  });
}

function exportGLTF(parts, binary) {
  const group = new THREE.Group();
  for (const p of parts) {
    const mesh = new THREE.Mesh(
      makeGeometry(p),
      new THREE.MeshStandardMaterial({
        color: p.color ? new THREE.Color(...p.color) : 0xa6b7c5,
        roughness: 0.65,
        metalness: 0,
        side: THREE.DoubleSide,
      })
    );
    mesh.name = p.name || 'Mesh';
    group.add(mesh);
  }

  return new Promise((resolve, reject) => {
    try {
      new THREE.GLTFExporter().parse(
        group,
        (result) => {
          group.traverse((node) => {
            node.geometry?.dispose();
            node.material?.dispose();
          });
          resolve(
            toBlob(
              binary ? result : JSON.stringify(result),
              binary ? 'model/gltf-binary' : 'model/gltf+json'
            )
          );
        },
        { binary, onlyVisible: false, embedImages: true }
      );
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Exports mesh parts into the requested output format.
 * @param {Array} parts
 * @param {string} format
 * @param {object} settings
 * @returns {Promise<Blob>}
 */
export async function exportFile(parts, format, settings) {
  const unit = ['glb', 'gltf'].includes(format)
    ? 1000
    : format === '3mf'
      ? 1
      : settings.outputUnit;

  const transformed = transformParts(parts, settings, unit);

  switch (format) {
    case 'stl':
      return exportSTL(transformed, settings.encoding);
    case 'obj':
      return exportOBJ(transformed);
    case 'ply':
      return exportPLY(transformed, settings.encoding);
    case 'off':
      return exportOFF(transformed);
    case 'dxf':
      return exportDXF(transformed);
    case '3mf':
      return export3MF(transformed);
    case 'glb':
      return exportGLTF(transformed, true);
    case 'gltf':
      return exportGLTF(transformed, false);
    default:
      throw new Error('Unknown output format');
  }
}
