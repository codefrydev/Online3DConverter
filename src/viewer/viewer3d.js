/**
 * Three.js 3D viewport, camera presets, render modes, section plane, and measurement tool.
 */

import { fmt } from '../utils/format.js';
import { $, setEmpty } from '../ui/dom.js';

let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let modelGroup = null;
let grid = null;
let edgesGroup = null;
let measureGroup = null;
let box = null;
let sectionOn = false;
let measureOn = false;
let points = [];
let dragStart = null;
let mode = 'solid';

const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);

const VIEW_DIRECTIONS = {
  iso: [1, -1, 0.8],
  front: [0, -1, 0],
  back: [0, 1, 0],
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
};

export function makeGeometry(part) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(part.pos, 3));
  geom.setIndex(new THREE.BufferAttribute(part.indices, 1));
  if (part.normal) {
    geom.setAttribute('normal', new THREE.BufferAttribute(part.normal, 3));
  } else {
    geom.computeVertexNormals();
  }
  return geom;
}

function disposeGroup(group) {
  if (!group) return;
  group.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
    if (node.material) {
      const materials = Array.isArray(node.material)
        ? node.material
        : [node.material];
      for (const m of materials) m.dispose();
    }
  });
  scene?.remove(group);
}

export function clearMeasure() {
  points = [];
  if (measureGroup) {
    while (measureGroup.children.length) {
      const obj = measureGroup.children[0];
      measureGroup.remove(obj);
      obj.geometry?.dispose();
      obj.material?.dispose();
    }
  }
  $('measureText').textContent = 'Pick first point';
}

export function disposeModel() {
  if (!scene) return;
  clearMeasure();
  disposeGroup(modelGroup);
  disposeGroup(edgesGroup);
  disposeGroup(grid);
  modelGroup = null;
  edgesGroup = null;
  grid = null;
  box = null;

  sectionOn = false;
  $('section').classList.remove('active');
  $('sectionPanel').hidden = true;

  measureOn = false;
  if (renderer) renderer.domElement.style.cursor = '';
  $('measure').classList.remove('active');
  $('measurePanel').hidden = true;
}

function drawAxes() {
  const canvas = $('axes');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 156, 156);

  const inv = camera.quaternion.clone().invert();
  const axes = [
    ['X', [1, 0, 0], '#f58282'],
    ['Y', [0, 1, 0], '#baf477'],
    ['Z', [0, 0, 1], '#82b8ff'],
  ];

  for (const [label, vec, color] of axes) {
    const p = new THREE.Vector3(...vec).applyQuaternion(inv);
    const x = 78 + p.x * 45;
    const y = 78 - p.y * 45;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(78, 78);
    ctx.lineTo(x, y);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.font = 'bold 19px sans-serif';
    ctx.fillText(label, x + 3, y - 3);
  }
}

function pickPoint(event) {
  if (!modelGroup) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );

  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(modelGroup.children, true);
  const hit = hits.find((h) => !sectionOn || plane.distanceToPoint(h.point) >= 0);
  if (!hit) return;

  if (points.length === 2) clearMeasure();
  const p = hit.point.clone();
  points.push(p);

  const radius = Math.max(box.getSize(new THREE.Vector3()).length() * 0.006, 0.00001);
  const sphere = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xb6f36b, depthTest: false })
  );
  sphere.position.copy(p);
  sphere.renderOrder = 10;
  measureGroup.add(sphere);

  if (points.length === 1) {
    $('measureText').textContent = 'Pick second point';
  } else {
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: 0xb6f36b, depthTest: false })
    );
    line.renderOrder = 11;
    measureGroup.add(line);
    $('measureText').textContent = `${fmt(points[0].distanceTo(points[1]))} mm`;
  }
}

function setupViewer() {
  if (renderer) return true;

  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: false,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x111719);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.85;
    renderer.localClippingEnabled = true;

    $('canvasHost').append(renderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(43, 1, 0.01, 100000);
    camera.up.set(0, 0, 1);
    camera.position.set(50, -65, 45);

    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.13;

    scene.add(new THREE.HemisphereLight(0xf5f9ff, 0x65716f, 0.65));
    scene.add(new THREE.AmbientLight(0xffffff, 0.14));

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(2, -1, 3);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xa9c9e6, 0.48);
    fillLight.position.set(-1, 1, 0.4);
    scene.add(fillLight);

    measureGroup = new THREE.Group();
    scene.add(measureGroup);

    const resize = () => {
      const host = $('canvasHost');
      if (host.clientWidth && host.clientHeight) {
        renderer.setSize(host.clientWidth, host.clientHeight, false);
        camera.aspect = host.clientWidth / host.clientHeight;
        camera.updateProjectionMatrix();
      }
    };
    new ResizeObserver(resize).observe($('canvasHost'));
    resize();

    renderer.domElement.addEventListener('pointerdown', (e) => {
      dragStart = [e.clientX, e.clientY];
    });
    renderer.domElement.addEventListener('pointerup', (e) => {
      if (
        measureOn &&
        dragStart &&
        e.button === 0 &&
        Math.hypot(e.clientX - dragStart[0], e.clientY - dragStart[1]) < 5
      ) {
        pickPoint(e);
      }
      dragStart = null;
    });

    const animate = () => {
      if (!renderer) return;
      requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
      if (!$('overlay').hidden) drawAxes();
    };
    animate();

    return true;
  } catch {
    renderer = null;
    return false;
  }
}

export function fitModel(view = $('view').value) {
  if (!box || !camera) return;

  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 0.0001);

  const dir = new THREE.Vector3(...(VIEW_DIRECTIONS[view] || VIEW_DIRECTIONS.iso)).normalize();
  if (view === 'top' || view === 'bottom') dir.y = -0.0001;

  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
  const distance = (radius / Math.sin(Math.min(hFov, vFov) / 2)) * 1.15;

  camera.near = Math.max(distance / 100000, 0.000001);
  camera.far = distance * 1000;
  camera.updateProjectionMatrix();
  camera.position.copy(center).addScaledVector(dir, distance);

  controls.target.copy(center);
  controls.minDistance = radius * 0.005;
  controls.maxDistance = radius * 100;
  controls.update();
}

export function setRenderMode(nextMode) {
  mode = nextMode;
  for (const id of ['solid', 'wire', 'edges']) {
    $(id).classList.toggle('active', id === mode);
  }
  if (!modelGroup) return;

  modelGroup.traverse((node) => {
    if (node.isMesh) node.material.wireframe = mode === 'wire';
  });

  if (mode === 'edges' && !edgesGroup.children.length) {
    for (const item of modelGroup.children) {
      const geo = new THREE.EdgesGeometry(item.geometry, 20);
      edgesGroup.add(
        new THREE.LineSegments(
          geo,
          new THREE.LineBasicMaterial({
            color: 0x344331,
            clippingPlanes: sectionOn ? [plane] : [],
          })
        )
      );
    }
  }
  edgesGroup.visible = mode === 'edges';
}

export function toggleGrid() {
  const on = $('grid').classList.toggle('active');
  if (grid) grid.visible = on;
}

export function updateSection() {
  if (!modelGroup || !box) return;
  const t = Number($('sectionRange').value) / 100;
  const z = box.min.z + (box.max.z - box.min.z) * t;
  plane.constant = z;
  $('sectionValue').textContent = `${fmt(z)} mm`;

  for (const group of [modelGroup, edgesGroup]) {
    group.traverse((node) => {
      if (node.material) {
        node.material.clippingPlanes = sectionOn ? [plane] : [];
        node.material.needsUpdate = true;
      }
    });
  }
}

export function toggleSection() {
  sectionOn = !sectionOn;
  $('section').classList.toggle('active', sectionOn);
  $('sectionPanel').hidden = !sectionOn;
  updateSection();
}

export function toggleMeasure() {
  measureOn = !measureOn;
  $('measure').classList.toggle('active', measureOn);
  $('measurePanel').hidden = !measureOn;
  clearMeasure();
  if (renderer) renderer.domElement.style.cursor = measureOn ? 'crosshair' : '';
}

export function showModel(parts, bounds) {
  if (!setupViewer()) {
    setEmpty(
      '3D preview unavailable',
      'WebGL is disabled or unsupported in this browser. Conversion can still proceed.'
    );
    $('viewerInfo').textContent = 'WebGL unavailable';
    return;
  }

  disposeModel();
  box = bounds.clone();
  modelGroup = new THREE.Group();
  edgesGroup = new THREE.Group();

  for (const p of parts) {
    const geom = makeGeometry(p);
    const mat = new THREE.MeshStandardMaterial({
      color:
        p.color && Math.max(...p.color) > 0.12
          ? new THREE.Color(...p.color)
          : 0xafc2cc,
      metalness: 0.03,
      roughness: 0.66,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = p.name;
    modelGroup.add(mesh);
  }

  scene.add(modelGroup);
  scene.add(edgesGroup);

  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);

  grid = new THREE.GridHelper(maxDim * 2.6, 20, 0x48644b, 0x2c3b35);
  grid.rotation.x = Math.PI / 2;
  grid.position.set(center.x, center.y, box.min.z - maxDim * 0.003);
  scene.add(grid);
  grid.visible = $('grid').classList.contains('active');

  $('empty').hidden = true;
  $('tools').hidden = false;
  $('overlay').hidden = false;

  setRenderMode('solid');
  $('view').value = 'iso';
  fitModel('iso');
  $('viewerInfo').textContent = 'Orbit · Scroll to zoom · Right drag to pan';
}
