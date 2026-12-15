/**
 * DOM helpers, UI state rendering, and form settings extraction.
 */

import { FORMAT_DEFS, QUALITY_PRESETS } from '../config/constants.js';
import { fmt, sizeText } from '../utils/format.js';

let toastTimer = null;

export const $ = (id) => document.getElementById(id);

export function initFormatCheckboxes() {
  $('formats').innerHTML = FORMAT_DEFS.map(
    ([id, name, tag]) =>
      `<label class="format"><input type="checkbox" value="${id}" ${id === 'stl' ? 'checked' : ''}>${name}<small>${tag}</small></label>`
  ).join('');
}

export function getSelectedFormats() {
  return [...$('formats').querySelectorAll('input:checked')].map((x) => x.value);
}

export function setStatus(msg, isError = false) {
  $('status').textContent = msg;
  $('status').classList.toggle('error', isError);
}

export function showToast(msg) {
  clearTimeout(toastTimer);
  $('toast').textContent = msg;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => {
    $('toast').hidden = true;
  }, 3200);
}

export function setEmpty(title, text, showDemo = false, loading = false) {
  $('empty').hidden = false;
  $('emptyTitle').textContent = title;
  $('emptyText').textContent = text;
  $('demo').hidden = !showDemo;
  $('emptyCube').hidden = loading;
  $('emptySpinner').hidden = !loading;
  $('tools').hidden = true;
  $('overlay').hidden = true;
}

export function dismissBootOverlay() {
  const overlay = $('bootOverlay');
  if (!overlay) return;
  overlay.classList.add('is-done');
  setTimeout(() => {
    overlay.hidden = true;
  }, 280);
}

export function updateEngineStatus(evt) {
  const pill = $('enginePill');
  const text = $('engineText');
  if (!pill || !text) return;

  pill.classList.remove('is-loading', 'is-error');

  if (evt.state === 'loading') {
    pill.classList.add('is-loading');
    if (evt.total > 0) {
      const pct = Math.min(100, Math.round((evt.loaded / evt.total) * 100));
      text.textContent = `Loading CAD engine… ${pct}%`;
    } else {
      text.textContent = evt.stage || 'Loading CAD engine…';
    }
  } else if (evt.state === 'ready') {
    text.textContent = 'Offline · CAD ready';
  } else if (evt.state === 'error') {
    pill.classList.add('is-error');
    text.textContent = 'CAD engine error';
  }
}

export function clearStats() {
  for (const id of ['triangles', 'vertices', 'parts', 'area', 'dimX', 'dimY', 'dimZ']) {
    $(id).textContent = '—';
  }
}

export function computeMeshStats(parts) {
  const box = new THREE.Box3();
  let triangles = 0;
  let vertices = 0;
  let area = 0;

  for (const p of parts) {
    const a = p.pos;
    const ix = p.indices;
    vertices += a.length / 3;
    triangles += ix.length / 3;

    for (let i = 0; i < a.length; i += 3) {
      box.expandByPoint(new THREE.Vector3(a[i], a[i + 1], a[i + 2]));
    }

    for (let i = 0; i < ix.length; i += 3) {
      const ai = ix[i] * 3;
      const bi = ix[i + 1] * 3;
      const ci = ix[i + 2] * 3;

      const ux = a[bi] - a[ai];
      const uy = a[bi + 1] - a[ai + 1];
      const uz = a[bi + 2] - a[ai + 2];

      const vx = a[ci] - a[ai];
      const vy = a[ci + 1] - a[ai + 1];
      const vz = a[ci + 2] - a[ai + 2];

      area +=
        Math.hypot(
          uy * vz - uz * vy,
          uz * vx - ux * vz,
          ux * vy - uy * vx
        ) / 2;
    }
  }

  return { box, t: triangles, v: vertices, area };
}

export function showStats(parts) {
  const data = computeMeshStats(parts);
  const size = data.box.getSize(new THREE.Vector3());

  $('triangles').textContent = fmt(data.t);
  $('vertices').textContent = fmt(data.v);
  $('parts').textContent = fmt(parts.length);
  $('area').textContent = `${fmt(data.area)} mm²`;

  ['X', 'Y', 'Z'].forEach((axis, i) => {
    $(`dim${axis}`).textContent = fmt(size.getComponent(i));
  });

  return data;
}

export function updateControls({ records, current, busy }) {
  const selected = records.filter((r) => r.checked).length;
  const formatCount = getSelectedFormats().length;

  $('fileCount').textContent = `${records.length} ${records.length === 1 ? 'file' : 'files'}`;
  $('allChecked').checked = records.length > 0 && selected === records.length;
  $('allChecked').indeterminate = selected > 0 && selected < records.length;

  $('convert').disabled = busy || !selected || !formatCount;
  $('convert').textContent = busy
    ? 'Converting…'
    : `Convert ${selected ? `${selected} selected` : 'selected'}`;

  $('clear').disabled = busy || !records.length;
  $('singleExport').disabled = busy || !current || !formatCount;
  $('remesh').disabled = busy || !current;
  $('cancel').hidden = !busy;
  $('topAdd').disabled = busy;
  $('allChecked').disabled = busy;

  for (const el of document.querySelectorAll('.right input, .right select')) {
    el.disabled = busy;
  }
}

export function renderFileList({
  records,
  current,
  busy,
  onSelect,
  onRemove,
  onToggle,
}) {
  const list = $('list');
  list.replaceChildren();

  if (!records.length) {
    const emptyNote = document.createElement('div');
    emptyNote.className = 'no-files';
    emptyNote.textContent = 'Add files to start a batch.';
    list.append(emptyNote);
  }

  for (const r of records) {
    const row = document.createElement('div');
    row.className = `file${r === current ? ' selected' : ''}`;
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-label', `Inspect ${r.name}`);
    row.onclick = () => onSelect(r);
    row.onkeydown = (e) => {
      if (e.target === row && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        onSelect(r);
      }
    };

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = r.checked;
    check.disabled = busy;
    check.setAttribute('aria-label', `Include ${r.name} in export`);
    check.onclick = (e) => e.stopPropagation();
    check.onchange = () => {
      r.checked = check.checked;
      onToggle();
    };

    const type = document.createElement('div');
    type.className = 'type';
    type.textContent = r.ext.toUpperCase();

    const detail = document.createElement('div');
    detail.className = 'details';

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = r.name;
    name.title = r.name;

    const state = document.createElement('span');
    state.className = 'state';
    state.textContent = `${r.file ? `${sizeText(r.file.size)} · ` : ''}${r.status || 'Ready'}`;
    state.title = r.status || '';
    detail.append(name, state);

    const remove = document.createElement('button');
    remove.className = 'ghost remove';
    remove.textContent = '×';
    remove.disabled = busy;
    remove.setAttribute('aria-label', `Remove ${r.name}`);
    remove.onclick = (e) => {
      e.stopPropagation();
      onRemove(r);
    };

    row.append(check, type, detail, remove);
    list.append(row);
  }

  updateControls({ records, current, busy });
}

export function getSettings() {
  const preset = QUALITY_PRESETS[$('quality').value];
  const linear = preset ? preset[0] : Number($('deflection').value);
  const angular = preset ? preset[1] : Number($('angular').value);
  const scale = Number($('scale').value);

  if (
    !Number.isFinite(linear) ||
    linear <= 0 ||
    !Number.isFinite(angular) ||
    angular <= 0 ||
    angular > Math.PI ||
    !Number.isFinite(scale) ||
    scale <= 0
  ) {
    throw new Error(
      'Enter valid positive tolerances and scale. Angular tolerance must be at most π.'
    );
  }

  return {
    params: {
      linearUnit: 'millimeter',
      linearDeflectionType: preset
        ? 'bounding_box_ratio'
        : $('deflectionType').value,
      linearDeflection: linear,
      angularDeflection: angular,
    },
    inputUnit: Number($('inputUnit').value),
    outputUnit: Number($('outputUnit').value),
    encoding: $('encoding').value,
    scale,
    axis: $('axis').value,
    center: $('centerExport').checked,
    bed: $('dropToBed').checked,
  };
}
