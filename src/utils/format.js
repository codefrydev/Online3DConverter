/**
 * Formatting, filename sanitization, and download utilities.
 */

export function fmt(n) {
  return Number.isFinite(n)
    ? n.toLocaleString(undefined, { maximumFractionDigits: 3 })
    : '—';
}

export function extOf(filename) {
  return filename.split('.').pop().toLowerCase();
}

export function sizeText(bytes) {
  return bytes > 1048576
    ? `${(bytes / 1048576).toFixed(1)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

export function safeStem(filename) {
  const cleaned = filename
    .replace(/\.[^.]+$/, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  return (cleaned || 'model').slice(0, 140);
}

export function downloadBlob(blob, filename) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
