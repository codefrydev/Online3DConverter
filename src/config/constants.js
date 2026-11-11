/**
 * Application-wide constants and format definitions.
 */

export const FORMAT_DEFS = [
  ['stl', 'STL', 'Print'],
  ['obj', 'OBJ', 'Mesh'],
  ['ply', 'PLY', 'Mesh'],
  ['glb', 'GLB', '3D'],
  ['gltf', 'glTF', '3D'],
  ['3mf', '3MF', 'Print'],
  ['off', 'OFF', 'Mesh'],
  ['dxf', 'DXF', '3D face'],
];

export const ACCEPTED_EXTENSIONS = new Set([
  'step', 'stp', 'iges', 'igs', 'brep', 'brp',
  'stl', 'obj', 'ply', 'glb', 'gltf', '3mf', 'off',
]);

export const CAD_EXTENSIONS = new Set([
  'step', 'stp', 'iges', 'igs', 'brep', 'brp',
]);

export const QUALITY_PRESETS = {
  draft: [0.01, 0.55],
  standard: [0.001, 0.3],
  fine: [0.0002, 0.15],
  ultra: [0.00005, 0.08],
};

export const THREEMF_UNITS = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};

export const ROTATION_AXES = {
  x90: [1, 0, 0, Math.PI / 2],
  xm90: [1, 0, 0, -Math.PI / 2],
  y90: [0, 1, 0, Math.PI / 2],
  ym90: [0, 1, 0, -Math.PI / 2],
  z90: [0, 0, 1, Math.PI / 2],
};
