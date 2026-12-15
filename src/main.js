/**
 * Online3D Converter — Application entry point.
 * Coordinates file management, 3D inspection, and batch export workflows.
 */

import { ACCEPTED_EXTENSIONS, CAD_EXTENSIONS } from './config/constants.js';
import { fmt, extOf, safeStem, downloadBlob } from './utils/format.js';
import { loadModel, geometryPart } from './io/importers.js';
import { exportFile } from './io/exporters.js';
import { onCadEngineStatus, warmupCadEngine } from './services/cadWorkerClient.js';
import {
  clearMeasure,
  disposeModel,
  fitModel,
  setRenderMode,
  showModel,
  toggleGrid,
  toggleMeasure,
  toggleSection,
  updateSection,
} from './viewer/viewer3d.js';
import {
  $,
  clearStats,
  dismissBootOverlay,
  getSelectedFormats,
  getSettings,
  initFormatCheckboxes,
  renderFileList,
  setEmpty,
  setStatus,
  showStats,
  showToast,
  updateControls,
  updateEngineStatus,
} from './ui/dom.js';

let records = [];
let current = null;
let nextId = 1;
let busy = false;
let cancelRequested = false;
let previewSeq = 0;
let licensesLoaded = false;

initFormatCheckboxes();
dismissBootOverlay();

onCadEngineStatus((evt) => {
  updateEngineStatus(evt);
  if (
    evt.state === 'loading' &&
    current &&
    CAD_EXTENSIONS.has(current.ext) &&
    current.status === 'Loading'
  ) {
    const pct =
      evt.total > 0
        ? ` ${Math.min(100, Math.round((evt.loaded / evt.total) * 100))}%`
        : '';
    $('emptyText').textContent = `${evt.stage || 'Loading CAD engine…'}${pct}`;
  }
});

// Pre-warm the 7.3 MB OpenCascade WASM engine in the background after initial paint.
setTimeout(() => warmupCadEngine(), 150);

function refreshList() {
  renderFileList({
    records,
    current,
    busy,
    onSelect: selectModel,
    onRemove: removeRecord,
    onToggle: () => updateControls({ records, current, busy }),
  });
}

function clearViewer() {
  disposeModel();
  $('modelTitle').textContent = '3D preview';
  $('modelSubtitle').textContent = 'No model loaded';
  setEmpty(
    'Your models, in 3D.',
    'Add a CAD or mesh file and click it in the library to inspect its geometry before converting.',
    true
  );
  clearStats();
  $('viewerInfo').textContent = 'Orbit · Scroll to zoom · Right drag to pan';
  updateControls({ records, current, busy });
}

function removeRecord(record) {
  if (busy) return;
  records = records.filter((x) => x !== record);
  if (current === record) {
    current = null;
    ++previewSeq;
    clearViewer();
    if (records.length) selectModel(records[0]);
  }
  refreshList();
}

function addFiles(fileList) {
  if (busy) return;
  const added = [];
  const skipped = [];

  for (const file of fileList) {
    const ext = extOf(file.name);
    if (!ACCEPTED_EXTENSIONS.has(ext)) {
      skipped.push(file.name);
      continue;
    }
    const record = {
      id: nextId++,
      name: file.name,
      ext,
      file,
      checked: true,
      status: 'Ready',
      data: null,
      key: null,
    };
    records.push(record);
    added.push(record);
  }

  refreshList();

  if (skipped.length) {
    showToast(`Unsupported files skipped: ${skipped.length}`);
  }

  if (added.length) {
    setStatus(`${added.length} model(s) added.`);
    selectModel(added[0]);
  } else if (!skipped.length) {
    setStatus('No files added.');
  }
}

async function selectModel(record) {
  if (!records.includes(record)) return;
  current = record;
  const seq = ++previewSeq;

  refreshList();
  disposeModel();
  clearStats();

  $('modelTitle').textContent = record.name;
  $('modelSubtitle').textContent = 'Loading geometry';
  setEmpty(
    'Opening model…',
    'Preparing geometry for inspection. Large CAD files may take a moment.',
    false,
    true
  );
  record.status = 'Loading';
  refreshList();

  try {
    const data = await loadModel(record, getSettings());
    const triCount = data.reduce((sum, p) => sum + p.indices.length / 3, 0);
    record.status = `Ready · ${fmt(triCount)} tris`;
    refreshList();

    if (seq !== previewSeq || current !== record) return;
    const stats = showStats(data);
    $('modelSubtitle').textContent = `${record.ext.toUpperCase()} · ${fmt(stats.t)} triangles`;
    showModel(data, stats.box);

    if (!busy) {
      setStatus('Model ready. Select output formats to convert.');
    }
  } catch (err) {
    record.status = `Error: ${err.message}`;
    refreshList();
    if (seq !== previewSeq || current !== record) return;

    setEmpty('Unable to open model', err.message);
    $('modelSubtitle').textContent = 'Import failed';
    if (!busy) setStatus(err.message, true);
  }
}

async function convertBatch(list) {
  const formats = getSelectedFormats();
  if (busy || !list.length || !formats.length) return;

  let settings;
  try {
    settings = getSettings();
  } catch (err) {
    setStatus(err.message, true);
    return;
  }

  const total = list.length * formats.length;
  let done = 0;
  const outputs = [];
  const errors = [];
  const seen = new Set();

  busy = true;
  cancelRequested = false;
  refreshList();
  $('progress').style.width = '0%';

  try {
    for (const record of list) {
      if (cancelRequested) break;
      record.status = 'Converting';
      refreshList();
      setStatus(`Opening ${record.name}…`);

      let data;
      try {
        data = await loadModel(record, settings);
      } catch (err) {
        errors.push(`${record.name}: ${err.message}`);
        record.status = `Error: ${err.message}`;
        done += formats.length;
        $('progress').style.width = `${(100 * done) / total}%`;
        refreshList();
        continue;
      }

      let good = 0;
      let fail = 0;

      for (const format of formats) {
        if (cancelRequested) break;
        setStatus(
          `Exporting ${record.name} → ${format.toUpperCase()} (${done + 1}/${total})`
        );
        await new Promise((resolve) => setTimeout(resolve, 20));

        try {
          const blob = await exportFile(data, format, settings);
          const stem = safeStem(record.name);
          let filename = `${stem}.${format}`;
          let idx = 2;
          while (seen.has(filename.toLowerCase())) {
            filename = `${stem}-${idx++}.${format}`;
          }
          seen.add(filename.toLowerCase());
          outputs.push({ name: filename, blob });
          good++;
        } catch (err) {
          fail++;
          errors.push(`${record.name} → ${format}: ${err.message}`);
        }

        done++;
        $('progress').style.width = `${(100 * done) / total}%`;
      }

      record.status =
        (good ? `Exported ${good}` : 'No output') +
        (fail ? ` · ${fail} failed` : '') +
        (cancelRequested ? ' · cancelled' : '');
      refreshList();
    }

    if (outputs.length) {
      if (outputs.length === 1 && total === 1) {
        downloadBlob(outputs[0].blob, outputs[0].name);
      } else {
        setStatus('Preparing ZIP…');
        const zip = new JSZip();
        for (const out of outputs) {
          zip.file(out.name, out.blob);
        }
        if (errors.length) {
          zip.file('conversion-errors.txt', errors.join('\n'));
        }
        const zipBlob = await zip.generateAsync({
          type: 'blob',
          compression: 'DEFLATE',
          compressionOptions: { level: 3 },
        });
        downloadBlob(zipBlob, 'online3d-converter-export.zip');
      }
    }

    setStatus(
      `${cancelRequested ? 'Cancelled · ' : ''}${outputs.length} output file(s) exported${
        errors.length ? ` · ${errors.length} error(s). ${errors[0]}` : '.'
      }`,
      Boolean(errors.length)
    );

    if (outputs.length) {
      showToast(`Export ready · ${outputs.length} output file(s)`);
    }
  } catch (err) {
    setStatus(`Export failed: ${err.message}`, true);
  } finally {
    busy = false;
    refreshList();
    if (!cancelRequested) $('progress').style.width = '100%';
  }
}

// File picker & drag-and-drop wiring
$('topAdd').onclick = $('drop').onclick = () => {
  if (!busy) $('picker').click();
};
$('drop').onkeydown = (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    $('drop').click();
  }
};
$('picker').onchange = (e) => {
  addFiles(e.target.files);
  e.target.value = '';
};
$('drop').ondragover = (e) => {
  e.preventDefault();
  $('drop').classList.add('over');
};
$('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = (e) => {
  e.preventDefault();
  $('drop').classList.remove('over');
  addFiles(e.dataTransfer.files);
};

document.addEventListener('dragover', (e) => {
  if (e.dataTransfer.types.includes('Files')) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  if (e.dataTransfer.files.length) {
    e.preventDefault();
    if (!e.target.closest('#drop')) addFiles(e.dataTransfer.files);
  }
});

// Library & Inspector controls
$('clear').onclick = () => {
  if (busy) return;
  records = [];
  current = null;
  ++previewSeq;
  clearViewer();
  refreshList();
  setStatus('Add models to get started.');
};

$('allChecked').onchange = () => {
  const checked = $('allChecked').checked;
  records.forEach((r) => {
    r.checked = checked;
  });
  refreshList();
};

$('formats').onchange = () => updateControls({ records, current, busy });
$('remesh').onclick = () => {
  if (current) selectModel(current);
};

$('quality').onchange = () => {
  $('customQuality').hidden = $('quality').value !== 'custom';
  if (current && CAD_EXTENSIONS.has(current.ext)) {
    setStatus('Quality changed. Refresh preview to apply, or export directly.');
  }
};

// Help & Licenses dialog
$('about').onclick = async () => {
  if (!licensesLoaded) {
    try {
      const res = await fetch('vendor/LICENSES.txt');
      $('licenseText').textContent = res.ok
        ? await res.text()
        : 'Unable to load license notices.';
      licensesLoaded = true;
    } catch {
      $('licenseText').textContent = 'Unable to load license notices.';
    }
  }
  $('help').showModal();
};
$('closeHelp').onclick = () => $('help').close();

// Sample demo model
$('demo').onclick = () => {
  if (busy) return;
  const geom = new THREE.TorusKnotGeometry(17, 5, 100, 18);
  const data = geometryPart(geom);
  const record = {
    id: nextId++,
    name: 'Sample knot',
    ext: 'demo',
    checked: true,
    status: 'Ready',
    demo: true,
    data,
  };
  records.push(record);
  refreshList();
  selectModel(record);
};

// Viewer controls
$('view').onchange = () => fitModel();
$('fit').onclick = () => fitModel();
$('solid').onclick = () => setRenderMode('solid');
$('wire').onclick = () => setRenderMode('wire');
$('edges').onclick = () => setRenderMode('edges');
$('grid').onclick = toggleGrid;
$('section').onclick = toggleSection;
$('sectionRange').oninput = updateSection;
$('measure').onclick = toggleMeasure;
$('clearMeasure').onclick = clearMeasure;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') clearMeasure();
});

$('fullScreen').onclick = async () => {
  try {
    const el = $('viewport').closest('.viewer');
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await el.requestFullscreen();
    }
  } catch {
    showToast('Fullscreen is unavailable in this browser.');
  }
};

// Conversion actions
$('convert').onclick = () => convertBatch(records.filter((x) => x.checked));
$('singleExport').onclick = () => {
  if (current) convertBatch([current]);
};
$('cancel').onclick = () => {
  cancelRequested = true;
  setStatus('Cancelling after the current operation…');
};

refreshList();
