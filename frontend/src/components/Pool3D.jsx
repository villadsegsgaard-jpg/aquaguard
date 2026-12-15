import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { scanlineIntervals } from "../utils/homography.js";

// Interactive 3D model of the calibrated pool. Scene units are meters:
// x runs along the pool's length (shallow end at -L/2), z across its width
// (pool v = 0, the camera's side, at +W/2),
// y up, the water surface just below the deck. The water surface carries the
// rectified camera photo (or plain water) with the alarm heat layer baked in,
// so what you orbit around is the real pool seen from any angle.

const WATER_Y = -0.12;
const DECK_WIDTH = 2.5;
const MAX_MARKERS = 400;

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function tileTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#bfe3ef";
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = "#8fc3d6";
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function textSprite(text, { size = 0.6, color = "#e8e8e8" } = {}) {
  const pad = 16;
  const font = "600 44px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  const probe = document.createElement("canvas").getContext("2d");
  probe.font = font;
  const w = Math.ceil(probe.measureText(text).width) + pad * 2;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = 64;
  const ctx = c.getContext("2d");
  ctx.font = font;
  ctx.fillStyle = "rgba(10,10,10,0.72)";
  ctx.beginPath();
  ctx.roundRect(0, 0, w, 64, 14);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, pad, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true })
  );
  sprite.scale.set((size * w) / 64, size, 1);
  sprite.renderOrder = 10;
  return sprite;
}

// Pool-space (u, v in meters) -> 2D shape coordinates. Shapes are built in
// the XY plane and rotated onto the ground with rotateX(-PI/2), which sends
// shape (sx, sy) to world (sx, 0, -sy); so sy = v - W/2 puts pool v = 0 at
// world z = +W/2, the side the default camera looks from.
function shapeFrom(outline, L, W) {
  const shape = new THREE.Shape();
  outline.forEach(([u, v], i) =>
    i ? shape.lineTo(u - L / 2, v - W / 2) : shape.moveTo(u - L / 2, v - W / 2)
  );
  shape.closePath();
  return shape;
}

// Water surface in the outline's shape; UVs span the bounding box so the
// pool-space texture (rectified photo + heat) lands at the right spot.
function waterGeometry(outline, L, W) {
  const geo = new THREE.ShapeGeometry(shapeFrom(outline, L, W));
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = (p.getX(i) + L / 2) / L;
    uv[i * 2 + 1] = (W / 2 - p.getZ(i)) / W;
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.translate(0, WATER_Y, 0);
  return geo;
}

function buildPool(dims, laneCount, tileTex) {
  const { length: L, width: W, depthShallow: ds, depthDeep: dd, outline } = dims;
  const group = new THREE.Group();
  const top = WATER_Y;
  const TILE = 0.5; // meters per tile
  // the floor slopes linearly from the shallow (u = 0) to the deep end (u = L)
  const depthAt = (u) => ds + ((dd - ds) * Math.min(L, Math.max(0, u))) / L;
  const tileMat = new THREE.MeshStandardMaterial({ map: tileTex, side: THREE.DoubleSide, roughness: 0.6 });

  // floor
  const floor = new THREE.ShapeGeometry(shapeFrom(outline, L, W));
  floor.rotateX(-Math.PI / 2);
  const fp = floor.attributes.position;
  const fuv = new Float32Array(fp.count * 2);
  for (let i = 0; i < fp.count; i++) {
    const u = fp.getX(i) + L / 2;
    const v = W / 2 - fp.getZ(i);
    fp.setY(i, top - depthAt(u));
    fuv[i * 2] = u / TILE;
    fuv[i * 2 + 1] = v / TILE;
  }
  floor.setAttribute("uv", new THREE.BufferAttribute(fuv, 2));
  floor.computeVertexNormals();
  group.add(new THREE.Mesh(floor, tileMat));

  // walls: one quad per outline edge, from the deck down to the floor
  const pos = [];
  const uv = [];
  let along = 0;
  const X = (u) => u - L / 2;
  const Z = (v) => W / 2 - v;
  for (let i = 0; i < outline.length; i++) {
    const [ua, va] = outline[i];
    const [ub, vb] = outline[(i + 1) % outline.length];
    const len = Math.hypot(ub - ua, vb - va);
    const da = depthAt(ua);
    const db = depthAt(ub);
    pos.push(
      X(ua),
      0,
      Z(va),
      X(ua),
      top - da,
      Z(va),
      X(ub),
      top - db,
      Z(vb),
      X(ua),
      0,
      Z(va),
      X(ub),
      top - db,
      Z(vb),
      X(ub),
      0,
      Z(vb)
    );
    const a0 = along / TILE;
    const a1 = (along + len) / TILE;
    uv.push(a0, 0, a0, da / TILE, a1, db / TILE, a0, 0, a1, db / TILE, a1, 0);
    along += len;
  }
  const walls = new THREE.BufferGeometry();
  walls.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  walls.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  walls.computeVertexNormals();
  group.add(new THREE.Mesh(walls, tileMat));

  // lane markings on the floor, clipped to the outline
  const lanes = Math.max(1, laneCount || 1);
  const laneMat = new THREE.MeshBasicMaterial({ color: 0x1f3c88, side: THREE.DoubleSide });
  const half = 0.125;
  for (let k = 0; k < lanes; k++) {
    const v = ((k + 0.5) / lanes) * W;
    for (const [u0, u1] of scanlineIntervals(outline, v)) {
      if (u1 - u0 < 3) continue;
      const a = u0 + 1;
      const b = u1 - 1;
      const ya = top - depthAt(a) + 0.01;
      const yb = top - depthAt(b) + 0.01;
      const g = new THREE.BufferGeometry();
      g.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(
          [
            X(a),
            ya,
            Z(v - half),
            X(b),
            yb,
            Z(v - half),
            X(b),
            yb,
            Z(v + half),
            X(a),
            ya,
            Z(v - half),
            X(b),
            yb,
            Z(v + half),
            X(a),
            ya,
            Z(v + half),
          ],
          3
        )
      );
      group.add(new THREE.Mesh(g, laneMat));
    }
  }

  // deck: a slab around the bounding box with the pool cut out
  const D = DECK_WIDTH;
  const deckShape = new THREE.Shape();
  deckShape.moveTo(-L / 2 - D, -W / 2 - D);
  deckShape.lineTo(L / 2 + D, -W / 2 - D);
  deckShape.lineTo(L / 2 + D, W / 2 + D);
  deckShape.lineTo(-L / 2 - D, W / 2 + D);
  deckShape.closePath();
  deckShape.holes.push(shapeFrom(outline, L, W));
  const deck = new THREE.ExtrudeGeometry(deckShape, { depth: 0.3, bevelEnabled: false });
  deck.rotateX(-Math.PI / 2);
  deck.translate(0, -0.3, 0);
  // pushed back in depth so its cut-out faces never z-fight with the walls
  const deckMat = new THREE.MeshStandardMaterial({
    color: 0x30353d,
    roughness: 0.9,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  group.add(new THREE.Mesh(deck, deckMat));

  // labels
  const fmt = (m) => `${m.toFixed(m % 1 ? 2 : 1)} m`;
  const labelSize = Math.min(1.1, Math.max(0.3, Math.max(L, W) * 0.028));
  const shallow = textSprite(`Shallow · ${fmt(ds)}`, { size: labelSize });
  shallow.position.set(-L / 2 - D / 2, labelSize, 0);
  const deep = textSprite(`Deep · ${fmt(dd)}`, { size: labelSize });
  deep.position.set(L / 2 + D / 2, labelSize, 0);
  const sizeLabel = textSprite(`${fmt(L)} × ${fmt(W)}`, { size: labelSize * 0.9, color: "#9aa5b1" });
  sizeLabel.position.set(0, labelSize * 0.6, W / 2 + D / 2);
  group.add(shallow, deep, sizeLabel);

  return group;
}

function disposeTree(obj) {
  obj.traverse((o) => {
    o.geometry?.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.map && m.map.userData?.shared !== true) m.map.dispose();
      m.dispose();
    }
  });
}

function presetPosition(name, dims) {
  // include part of the deck, so labels on small pools stay in view
  const span = Math.max(dims.length, dims.width) + DECK_WIDTH * 1.2;
  if (name === "top") return new THREE.Vector3(0, span * 1.15, 0.01);
  if (name === "side") return new THREE.Vector3(0, span * 0.18, dims.width / 2 + span * 0.75);
  return new THREE.Vector3(-dims.length * 0.6, span * 0.62, dims.width / 2 + span * 0.72);
}

export default function Pool3D({
  dims,
  laneCount,
  textureCanvas,
  textureVersion,
  markers,
  showMarkers,
  view,
}) {
  const mountRef = useRef(null);
  const stateRef = useRef(null);
  const outlineKey = dims?.outline?.map((p) => p.map((n) => n.toFixed(3)).join(",")).join(";");

  // scene, renderer, controls: once
  useEffect(() => {
    const mount = mountRef.current;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x0d0f12);
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xdbe9ff, 0x1a1a1a, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-10, 25, 12);
    scene.add(sun);

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 500);
    const controls = new OrbitControls(camera, renderer.domElement);
    const reduced = prefersReducedMotion();
    controls.enableDamping = !reduced;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.14; // stay above the deck
    controls.target.set(0, WATER_Y, 0);

    const tileTex = tileTexture();
    tileTex.userData.shared = true;

    const waterTex = new THREE.CanvasTexture(document.createElement("canvas"));
    waterTex.colorSpace = THREE.SRGBColorSpace;
    waterTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    waterTex.userData.shared = true;
    const water = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({
        map: waterTex,
        transparent: true,
        opacity: 0.93,
        roughness: 0.25,
        metalness: 0.05,
      })
    );
    scene.add(water);

    const markerGroup = new THREE.Group();
    scene.add(markerGroup);

    const st = {
      renderer,
      scene,
      camera,
      controls,
      tileTex,
      waterTex,
      water,
      markerGroup,
      pool: null,
      tween: null,
      reduced,
      frame: 0,
      dims: null,
    };
    stateRef.current = st;

    const resize = () => {
      const w = mount.clientWidth || 1;
      const h = mount.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    resize();

    const loop = () => {
      st.frame = requestAnimationFrame(loop);
      if (st.tween) {
        const t = Math.min(1, (performance.now() - st.tween.start) / st.tween.duration);
        const e = 1 - Math.pow(1 - t, 3);
        camera.position.lerpVectors(st.tween.from, st.tween.to, e);
        controls.target.lerpVectors(st.tween.fromTarget, st.tween.toTarget, e);
        if (t >= 1) st.tween = null;
      }
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      cancelAnimationFrame(st.frame);
      ro.disconnect();
      controls.dispose();
      if (st.pool) disposeTree(st.pool);
      disposeTree(markerGroup);
      water.geometry.dispose();
      water.material.dispose();
      st.waterTex?.dispose();
      tileTex.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, []);

  // pool geometry: whenever the dimensions or lane count change
  useEffect(() => {
    const st = stateRef.current;
    if (!st || !dims) return;
    if (st.pool) {
      st.scene.remove(st.pool);
      disposeTree(st.pool);
    }
    st.pool = buildPool(dims, laneCount, st.tileTex);
    st.scene.add(st.pool);
    st.water.geometry.dispose();
    st.water.geometry = waterGeometry(dims.outline, dims.length, dims.width);
    const span = Math.max(dims.length, dims.width);
    st.controls.minDistance = Math.max(3, span * 0.25);
    st.controls.maxDistance = span * 3;
    const firstLayout = !st.dims;
    st.dims = dims;
    if (firstLayout) {
      st.camera.position.copy(presetPosition(view?.name || "overview", dims));
      st.controls.update();
    }
  }, [dims?.length, dims?.width, dims?.depthShallow, dims?.depthDeep, outlineKey, laneCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // water texture
  useEffect(() => {
    const st = stateRef.current;
    if (!st || !textureCanvas) return;
    // A new texture each time: the GPU texture's size is fixed once it has
    // been uploaded, and the canvas size changes with the pool dimensions.
    const tex = new THREE.CanvasTexture(textureCanvas);
    // Canvas row 0 is pool v = 0 (the corner 1 -> 2 side, nearest the
    // camera); unflipped it lands on +z, the side the default view looks from.
    tex.flipY = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = st.renderer.capabilities.getMaxAnisotropy();
    tex.userData.shared = true;
    const old = st.water.material.map;
    st.water.material.map = tex;
    st.water.material.needsUpdate = true;
    st.waterTex = tex;
    old?.dispose();
  }, [textureCanvas, textureVersion]);

  // alarm markers
  useEffect(() => {
    const st = stateRef.current;
    if (!st || !dims) return;
    const g = st.markerGroup;
    disposeTree(g);
    g.clear();
    if (!showMarkers) return;
    const list = markers.slice(-MAX_MARKERS);
    const stemGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.7, 6);
    const headGeo = new THREE.SphereGeometry(0.14, 16, 12);
    const ringGeo = new THREE.RingGeometry(0.18, 0.26, 24);
    const red = new THREE.MeshStandardMaterial({
      color: 0xff4444,
      emissive: 0xff2222,
      emissiveIntensity: 0.8,
    });
    const stemMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 });
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff6666,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
    });
    for (const m of list) {
      const x = m.u - dims.length / 2;
      const z = dims.width / 2 - m.v;
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.position.set(x, WATER_Y + 0.35, z);
      const head = new THREE.Mesh(headGeo, red);
      head.position.set(x, WATER_Y + 0.75, z);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, WATER_Y + 0.01, z);
      g.add(stem, head, ring);
    }
  }, [markers, showMarkers, dims?.length, dims?.width]); // eslint-disable-line react-hooks/exhaustive-deps

  // camera presets
  useEffect(() => {
    const st = stateRef.current;
    if (!st || !st.dims || !view) return;
    const to = presetPosition(view.name, st.dims);
    const toTarget = new THREE.Vector3(0, WATER_Y, 0);
    if (st.reduced) {
      st.camera.position.copy(to);
      st.controls.target.copy(toTarget);
      return;
    }
    st.tween = {
      start: performance.now(),
      duration: 650,
      from: st.camera.position.clone(),
      to,
      fromTarget: st.controls.target.clone(),
      toTarget,
    };
  }, [view]);

  return <div ref={mountRef} style={{ position: "absolute", inset: 0, cursor: "grab" }} />;
}
