// 3D表示：人体の層、経穴の点、経脈の線、タップでの選択、カメラの移動
// 座標は mm、+x=体の左、+y=上、+z=前（Acu361 / Z-Anatomy と同じ）。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

const BODY_CENTER = new THREE.Vector3(0, 880, 0);
const LINE_FADE = new THREE.Color('#f3e6da');
const LAYER_STYLE = {
  skin: { color: '#e9d7c3', roughness: 0.8 },
  muscle: { color: '#b0584a', roughness: 0.6 },
  bone: { color: '#ece3cf', roughness: 0.7 },
  garment: { color: '#9a8f86', roughness: 0.95 },
  eyes: { color: '#f3eee6', roughness: 0.3 },
};
// 下着の下の外性器にあたる皮膚の三角形は描かない（Acu361 の表示と同じ範囲）
const COVERED = { x: [-35, 35], y: [720, 840], z: [-3, 115] };
// 眼球（data/display/eyes.glb）の色：白目・虹彩・瞳（水晶体）
const EYE_COLOR = { Sclera: ['#f3eee6', 0.3], Iris: ['#5a3b28', 0.5], Lens: ['#120d0b', 0.2] };
// 筋肉の層で表示しないもの：筋を覆う筋膜・筋間中隔と、奥にある滑液包・腱鞘（筋の形が見えるように）
const HIDE_IN_MUSCLE = /fascia(?!e latae)|intermuscular septum|bursa|bursae|tendon sheath|synovial sheath|common flexor tendon sheath/i;
export const VIEWS = {
  front: [0, 0.08, 1], back: [0, 0.08, -1], left: [1, 0.05, 0], right: [-1, 0.05, 0],
};

// ---------------------------------------------------------------- 経穴の点（画面の向きの円盤）
const POINT_VERT = /* glsl */ `
attribute vec3 iPos;
attribute vec3 iColor;
attribute float iState;
attribute vec3 iPick;
attribute vec3 iNormal;
uniform float uScale;
uniform float uWorld;
uniform float uMinPx;
uniform float uMaxPx;
uniform vec2 uPxToNdc;
uniform float uPick;
uniform float uGrow;
varying vec2 vUv;
varying vec3 vColor;
varying float vState;
void main() {
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  float dist = -mv.z;
  float px = clamp(uWorld * uScale / dist, uMinPx, uMaxPx);
  if (iState > 0.5 && iState < 1.5) px = max(px * 1.7, uMinPx * 2.0);
  if (iState > 1.5 && iState < 2.5) px *= 0.75;
  if (iState > 2.5) px = 0.0;
  // 体の裏側を向いている点は描かない（体を透かして裏の点が見えないように）
  bool hasN = dot(iNormal, iNormal) > 0.25;
  if (hasN && dot(normalize(cameraPosition - iPos), iNormal) < -0.02) px = 0.0;
  if (uPick > 0.5 && uGrow > 0.5 && px > 0.0) px = max(px * 1.5, 26.0);
  // 円盤が皮膚にめり込まないよう、皮膚の外向きに少しだけ出す（多く出すと縁で裏の点がはみ出す）
  float wr = px * dist / uScale * 0.5;
  if (hasN) {
    mv = modelViewMatrix * vec4(iPos + iNormal * clamp(wr * 0.6, 1.0, 6.0), 1.0);
    mv.xyz += normalize(-mv.xyz) * 0.5;
  } else {
    mv.xyz += normalize(-mv.xyz) * (wr * 0.55 + 1.5);
  }
  vec4 clip = projectionMatrix * mv;
  clip.xy += position.xy * px * uPxToNdc * clip.w;
  gl_Position = clip;
  vUv = position.xy * 2.0;
  vColor = uPick > 0.5 ? iPick : iColor;
  vState = iState;
}`;
const POINT_FRAG = /* glsl */ `
uniform float uPick;
varying vec2 vUv;
varying vec3 vColor;
varying float vState;
void main() {
  float d = length(vUv);
  if (d > 1.0) discard;
  if (uPick > 0.5) { gl_FragColor = vec4(vColor, 1.0); return; }
  vec3 col = vColor;
  if (vState > 0.5 && vState < 1.5) {
    // 選んだ点：白い縁とオレンジの輪
    col = d < 0.42 ? vColor : d < 0.62 ? vec3(1.0) : d < 0.86 ? vec3(0.95, 0.42, 0.11) : vec3(1.0);
  } else {
    col = d < 0.66 ? vColor * (1.06 - 0.25 * d * d) : d < 0.86 ? vec3(1.0) : vColor * 0.55;
  }
  if (vState > 1.5) col = mix(col, vec3(0.93, 0.9, 0.86), 0.55);
  gl_FragColor = vec4(col, 1.0);
}`;

export class Viewer {
  constructor(canvas, atlas, { onSelect, onProgress, onCamera, version = 'dev' }) {
    this.version = version;
    this.atlas = atlas;
    this.onSelect = onSelect;
    this.onProgress = onProgress;
    this.onCamera = onCamera;
    this.onSurface = null;   // 監修モードで皮膚をタップしたとき
    this.placeMode = false;
    this.editMode = false;
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 5, 20000);
    this.scene.add(this.camera);
    this.scene.add(new THREE.HemisphereLight(0xfff6ee, 0x8a7f78, 1.25));
    const head = new THREE.DirectionalLight(0xffffff, 1.6);
    head.position.set(0.35, 0.6, 1);
    this.camera.add(head);

    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, {
      enableDamping: true, dampingFactor: 0.12, rotateSpeed: 0.75, zoomSpeed: 1.1, panSpeed: 0.9,
      minDistance: 90, maxDistance: 5200, minPolarAngle: 0.04, maxPolarAngle: Math.PI - 0.04, screenSpacePanning: true,
    });
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener('change', () => { this.dirty = true; });
    this.controls.addEventListener('start', () => { this.anim = null; });

    this.layers = {};          // id -> { group, state }
    this.layerMode = 'skin';
    this.ghostSkin = false;
    this.filter = null;        // null = すべての経脈、'LU' など = その経脈だけ
    this.showLines = true;
    this.selected = null;      // site id
    this.dirty = true;
    this.anim = null;

    this.buildPoints();
    this.buildLines();
    this.buildRulers();
    this.resize();
    this.setView('front', false);
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.bindTap();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---------------------------------------------------------------- 人体の層
  loader() {
    if (!this._loader) { this._loader = new GLTFLoader(); this._loader.setMeshoptDecoder(MeshoptDecoder); }
    return this._loader;
  }

  async loadLayer(id) {
    if (this.layers[id]) return this.layers[id].promise;
    const st = LAYER_STYLE[id];
    const mat = new THREE.MeshStandardMaterial({ color: st.color, roughness: st.roughness, metalness: 0, side: THREE.DoubleSide });
    const L = { group: new THREE.Group(), material: mat, state: 'loading' };
    L.group.visible = false;
    L.group.userData.layerId = id;
    this.scene.add(L.group);
    this.layers[id] = L;
    L.promise = new Promise((resolve, reject) => {
      this.loader().load(`body/${id}.glb?v=${this.version}`, (gltf) => {
        gltf.scene.traverse((o) => {
          if (!o.isMesh) return;
          o.material = mat;
          // Z-Anatomy の名前（GLTFLoader が名前の記号を消すので、元の名前を持っておく）
          for (let q = o; q && !o.userData.zname; q = q.parent) {
            const idx = gltf.parser.associations.get(q)?.nodes;
            if (idx != null) o.userData.zname = gltf.parser.json.nodes[idx].name;
          }
          o.userData.layer = id;
          if (id === 'eyes') {
            const part = (o.userData.zname || '').split('.')[0];
            const [c, rough] = EYE_COLOR[part] || EYE_COLOR.Sclera;
            o.material = new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: 0 });
            if (!o.geometry.getAttribute('normal')) o.geometry.computeVertexNormals();
          }
          if (id === 'muscle' && HIDE_IN_MUSCLE.test(o.userData.zname || '')) o.visible = false;
          if (id === 'skin') { this.trimSkin(o); this.skinMesh = o; }
          if (id === 'garment') this.garmentMesh = o;
        });
        L.group.add(gltf.scene);
        L.state = 'ready';
        this.applyLayers();
        this.onProgress?.(id, 1);
        resolve();
      }, (e) => { if (e.total) this.onProgress?.(id, e.loaded / e.total); },
      (err) => { L.state = 'error'; this.onProgress?.(id, -1); reject(err); });
    });
    return L.promise;
  }

  trimSkin(mesh) {
    mesh.updateMatrixWorld(true);
    const g = mesh.geometry;
    const P = g.getAttribute('position');
    const v = new THREE.Vector3();
    const inside = new Uint8Array(P.count);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld);
      inside[i] = +(v.x > COVERED.x[0] && v.x < COVERED.x[1] && v.y > COVERED.y[0] && v.y < COVERED.y[1] && v.z > COVERED.z[0] && v.z < COVERED.z[1]);
    }
    const idx = g.getIndex();
    const keep = [];
    for (let t = 0; t < idx.count; t += 3) {
      const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2);
      if (!inside[a] && !inside[b] && !inside[c]) keep.push(a, b, c);
    }
    g.setIndex(keep);
  }

  // mode: 'skin' | 'muscle' | 'bone'
  async setLayerMode(mode) {
    this.layerMode = mode;
    this.applyLayers();
    const need = mode === 'skin' ? ['skin', 'garment', 'eyes'] : mode === 'muscle' ? ['muscle', 'bone', 'eyes'] : ['bone', 'eyes'];
    if (this.ghostSkin || mode === 'skin') need.push('skin');
    await Promise.all([...new Set(need)].map((id) => this.loadLayer(id)));
    this.applyLayers();
  }

  setGhostSkin(on) {
    this.ghostSkin = on;
    if (on) this.loadLayer('skin');
    this.applyLayers();
  }

  applyLayers() {
    const m = this.layerMode;
    const vis = {
      skin: m === 'skin' || this.ghostSkin,
      garment: m === 'skin' && !this.editMode,
      eyes: true,   // 目のくぼみが怖く見えないよう、どの層でも眼球を出す
      muscle: m === 'muscle',
      bone: m === 'muscle' || m === 'bone',
    };
    for (const [id, L] of Object.entries(this.layers)) L.group.visible = !!vis[id] && L.state === 'ready';
    const skin = this.layers.skin;
    if (skin) {
      const ghost = m !== 'skin';
      Object.assign(skin.material, { transparent: ghost, opacity: ghost ? 0.22 : 1, depthWrite: !ghost });
      skin.material.needsUpdate = true;
      skin.group.renderOrder = ghost ? 3 : 0;
    }
    this.dirty = true;
  }

  // ---------------------------------------------------------------- 経穴の点
  buildPoints() {
    const sites = [];
    const color = Object.fromEntries(this.atlas.meridians.map((m) => [m.id, new THREE.Color(m.color)]));
    for (const p of this.atlas.points) for (const s of p.sites) sites.push({ ...s, p0: s.p.slice(), q: (s.q || s.p).slice(), point: p, color: color[p.m] });
    this.sites = sites;
    this.siteById = new Map(sites.map((s, i) => [s.id, i]));
    const n = sites.length;
    const geo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), pick = new Float32Array(n * 3);
    this.state = new Float32Array(n);
    sites.forEach((s, i) => {
      pos.set(s.p, i * 3);
      col.set([s.color.r, s.color.g, s.color.b], i * 3);
      const id = i + 1;
      pick.set([(id & 255) / 255, ((id >> 8) & 255) / 255, ((id >> 16) & 255) / 255], i * 3);
    });
    this.posAttr = new THREE.InstancedBufferAttribute(pos, 3);
    geo.setAttribute('iPos', this.posAttr);
    this.colorAttr = new THREE.InstancedBufferAttribute(col, 3);
    geo.setAttribute('iColor', this.colorAttr);
    geo.setAttribute('iPick', new THREE.InstancedBufferAttribute(pick, 3));
    const nrm = new Float32Array(n * 3);
    sites.forEach((s, i) => nrm.set(s.n, i * 3));
    geo.setAttribute('iNormal', new THREE.InstancedBufferAttribute(nrm, 3));
    this.stateAttr = new THREE.InstancedBufferAttribute(this.state, 1);
    geo.setAttribute('iState', this.stateAttr);
    geo.instanceCount = n;
    const uniforms = () => ({
      uScale: { value: 1 }, uWorld: { value: 6 }, uMinPx: { value: 7 }, uMaxPx: { value: 30 },
      uPxToNdc: { value: new THREE.Vector2() }, uPick: { value: 0 }, uGrow: { value: 1 },
    });
    this.pointMat = new THREE.ShaderMaterial({ vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, uniforms: uniforms() });
    this.pickMat = new THREE.ShaderMaterial({ vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, uniforms: uniforms() });
    this.pickMat.uniforms.uPick.value = 1;
    this.points = new THREE.Mesh(geo, this.pointMat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    this.scene.add(this.points);
    this.pickPoints = new THREE.Mesh(geo, this.pickMat);
    this.pickPoints.frustumCulled = false;
    this.pickScene = new THREE.Scene();
    this.pickScene.add(this.pickPoints);
    this.refreshStates();
    this.buildMarkers(geo, uniforms);
  }

  // 監修モードの印：新しい位置の候補（オレンジの輪）と、元の位置（灰色）
  buildMarkers(pointGeo, uniforms) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = pointGeo.index;
    geo.setAttribute('position', pointGeo.getAttribute('position'));
    this.markPos = new THREE.InstancedBufferAttribute(new Float32Array(6), 3);
    this.markState = new THREE.InstancedBufferAttribute(new Float32Array([3, 3]), 1);
    geo.setAttribute('iPos', this.markPos);
    geo.setAttribute('iColor', new THREE.InstancedBufferAttribute(new Float32Array([0.95, 0.42, 0.11, 0.55, 0.55, 0.55]), 3));
    geo.setAttribute('iPick', new THREE.InstancedBufferAttribute(new Float32Array(6), 3));
    geo.setAttribute('iNormal', new THREE.InstancedBufferAttribute(new Float32Array(6), 3));
    geo.setAttribute('iState', this.markState);
    geo.instanceCount = 2;
    this.markers = new THREE.Mesh(geo, this.pointMat);
    this.markers.frustumCulled = false;
    this.markers.renderOrder = 5;
    this.scene.add(this.markers);
  }

  // cand: 新しい位置の候補、orig: 元の位置（どちらも [x,y,z] か null）
  setMarkers(cand, orig) {
    const a = this.markPos.array, st = this.markState.array;
    if (cand) { a.set(cand, 0); st[0] = 1; } else st[0] = 3;
    if (orig) { a.set(orig, 3); st[1] = 2; } else st[1] = 3;
    this.markPos.needsUpdate = true;
    this.markState.needsUpdate = true;
    this.dirty = true;
  }

  // 監修モード：下着を外し、点をデータの位置（皮膚の上）に出す。drafts: site id → 直した位置
  setEditMode(on, drafts = new Map()) {
    this.editMode = on;
    this.sites.forEach((s, i) => {
      s.p = on ? (drafts.get(s.id) || s.q).slice() : s.p0.slice();
      this.posAttr.array.set(s.p, i * 3);
    });
    this.posAttr.needsUpdate = true;
    this.applyLayers();
  }

  // 皮膚の上の点（画面の x, y）。なければ null
  pickSurface(x, y) {
    if (!this.skinMesh) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x / this.width * 2 - 1, 1 - y / this.height * 2), this.camera);
    const hit = ray.intersectObject(this.skinMesh, false)[0];
    return hit ? hit.point.toArray().map((v) => Math.round(v * 100) / 100) : null;
  }

  // 画面の向きで dx, dy mm 動かして、皮膚の上に戻す
  nudge(pos, dx, dy) {
    if (!this.skinMesh) return pos;
    const m = this.camera.matrixWorld.elements;
    const right = new THREE.Vector3(m[0], m[1], m[2]).normalize(), up = new THREE.Vector3(m[4], m[5], m[6]).normalize();
    const target = new THREE.Vector3(...pos).addScaledVector(right, dx).addScaledVector(up, dy);
    const cam = this.camera.position;
    const dir = target.clone().sub(cam).normalize();
    const ray = new THREE.Raycaster(cam.clone(), dir);
    const hits = ray.intersectObject(this.skinMesh, false);
    if (!hits.length) return pos;
    hits.sort((a, b) => a.point.distanceTo(target) - b.point.distanceTo(target));
    return hits[0].point.toArray().map((v) => Math.round(v * 100) / 100);
  }

  sitePos(id) { return this.sites[this.siteById.get(id)]?.p; }

  visibleMeridian(m) { return this.filter == null || this.filter === m; }

  refreshStates() {
    const cat = this.category;
    this.sites.forEach((s, i) => {
      let st = this.visibleMeridian(s.point.m) ? 0 : 3;
      if (st === 0 && cat && !cat.codes.has(s.point.code)) st = 2;
      if (s.id === this.selected) st = 1;
      this.state[i] = st;
      const c = (cat && cat.colors?.get(s.point.code)) || s.color;
      this.colorAttr.array.set([c.r, c.g, c.b], i * 3);
    });
    this.stateAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    if (this.lineItems) {
      for (const [m, it] of this.lineItems) {
        const on = this.showLines && this.visibleMeridian(m);
        for (const p of it.parts) {
          p.line.visible = on;
          // 要穴でしぼっているときは、経脈の線を薄くして点を目立たせる
          p.mat.color.copy(it.base);
          if (cat) p.mat.color.lerp(LINE_FADE, 0.72);
          p.mat.linewidth = (this.filter === m ? 3.2 : cat ? 1.6 : 2.0) * p.scale * this.renderer.getPixelRatio();
        }
      }
    }
    this.dirty = true;
  }

  // 要穴でしぼる。codes: 穴のコードの Set、colors: コード → 色（なければ経脈の色）。null で解除
  setCategory(cat) {
    this.category = cat && { codes: cat.codes, colors: cat.colors && new Map([...cat.colors].map(([k, v]) => [k, new THREE.Color(v)])) };
    this.refreshStates();
  }

  // しぼった穴がよく見える向き（前か後ろ）
  bestSideFor(codes) {
    let z = 0;
    for (const s of this.sites) if (codes.has(s.point.code) && this.visibleMeridian(s.point.m)) z += s.n[2];
    return z < 0 ? 'back' : 'front';
  }

  setFilter(m) { this.filter = m; this.refreshStates(); }
  setShowLines(on) { this.showLines = on; this.refreshStates(); }
  // 経穴の点と線をまとめて隠す（筋肉クイズのとき）
  setAcuHidden(on) {
    this.acuHidden = on;
    for (const o of [this.points, this.lineGroup, this.markers]) if (o) o.visible = !on;
    this.dirty = true;
  }

  // ---------------------------------------------------------------- 経脈の線
  buildLines() {
    this.lineItems = new Map();
    this.lineGroup = new THREE.Group();
    const make = (pos, color, dashed) => {
      const geo = new LineSegmentsGeometry();
      geo.setPositions(pos);
      // 線は皮膚から 1.2 mm 浮いているので、手前に描く補正は付けない（付けると縁で裏の線がにじむ）
      // 点線（体の内側を通る流れ）は細く、少し薄く
      const mat = new LineMaterial({ color: color.clone(), linewidth: 2, worldUnits: false, dashed, dashSize: 6, gapSize: 6,
                                     transparent: dashed, opacity: dashed ? 0.7 : 1 });
      const line = new LineSegments2(geo, mat);
      if (dashed) line.computeLineDistances();
      line.frustumCulled = false;
      line.renderOrder = 2;
      this.lineGroup.add(line);
      return { line, mat, scale: dashed ? 0.7 : 1 };
    };
    for (const m of this.atlas.meridians) {
      const segs = this.atlas.lines[m.id] || [];
      const solid = [], dash = [];
      for (const s of segs) {
        const a = s.xyz, out = s.dash ? dash : solid;
        for (let k = 0; k + 5 < a.length; k += 3) out.push(a[k], a[k + 1], a[k + 2], a[k + 3], a[k + 4], a[k + 5]);
      }
      const base = new THREE.Color(m.color);
      // 実線（体表の流れ）と点線（体の内側を通る流れ）
      const parts = [make(solid, base, false)];
      if (dash.length) parts.push(make(dash, base, true));
      this.lineItems.set(m.id, { parts, base });
    }
    this.scene.add(this.lineGroup);
  }

  // ---------------------------------------------------------------- 骨度の物差し（両端を結ぶ直線と1寸ごとの目盛り。体の手前に重ねて描く）
  buildRulers() {
    this.rulerRegion = null;   // null＝出さない、'all'、'head' など
    this.rulerItems = [];
    this.rulerGroup = new THREE.Group();
    this.rulerMat = new LineMaterial({ color: new THREE.Color('#3A2418'), linewidth: 2, worldUnits: false, depthTest: false, transparent: true, opacity: 0.9 });
    for (const r of this.atlas.rulers || []) {
      for (const inst of r.inst) {
        const a = new THREE.Vector3(...inst.a), b = new THREE.Vector3(...inst.b);
        const dir = b.clone().sub(a).normalize();
        const m = new THREE.Vector3(...inst.na).add(new THREE.Vector3(...inst.nb));
        // 両端の皮膚の向きが打ち消し合う物差し（足指〜踵など）は、横から見えるようにする
        if (m.lengthSq() < 0.25) m.set(Math.sign(inst.a[0] + inst.b[0]) || 1, 0, 0);
        m.normalize();
        let t = new THREE.Vector3().crossVectors(dir, m);
        if (t.lengthSq() < 1e-6) t.set(1, 0, 0);
        t.normalize();
        const pos = [...a.toArray(), ...b.toArray()];
        // 1寸ごとの目盛り（8寸5分なら 0〜8寸と端）
        const ticks = [...Array(Math.floor(r.cun) + 1).keys()];
        if (r.cun % 1) ticks.push(r.cun);
        for (const k of ticks) {
          const p = a.clone().lerp(b, k / r.cun);
          const len = k === 0 || k === r.cun ? 9 : 4.5;
          pos.push(...p.clone().addScaledVector(t, -len).toArray(), ...p.clone().addScaledVector(t, len).toArray());
        }
        const geo = new LineSegmentsGeometry();
        geo.setPositions(pos);
        const line = new LineSegments2(geo, this.rulerMat);
        line.frustumCulled = false;
        line.renderOrder = 6;
        line.visible = false;
        this.rulerGroup.add(line);
        this.rulerItems.push({ r, inst, line, mid: a.clone().lerp(b, 0.5), m, shown: false });
      }
    }
    this.scene.add(this.rulerGroup);
  }

  setRulerRegion(region) { this.rulerRegion = region; this.dirty = true; }

  updateRulers() {
    const cam = this.camera.position;
    for (const it of this.rulerItems) {
      const on = this.rulerRegion && (this.rulerRegion === 'all' || this.rulerRegion === it.r.region);
      // 見ている側にある物差しだけ（体の向こう側のものは出さない）
      it.shown = !!on && cam.clone().sub(it.mid).dot(it.m) > 0;
      it.line.visible = it.shown;
    }
  }

  // 物差しの範囲が収まるように寄る
  frameRulers(region) {
    const items = this.rulerItems.filter((it) => region === 'all' || it.r.region === region);
    if (!items.length) return;
    const box = new THREE.Box3();
    items.forEach((it) => { box.expandByPoint(new THREE.Vector3(...it.inst.a)); box.expandByPoint(new THREE.Vector3(...it.inst.b)); });
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const back = region === 'back';
    const vf = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const hf = Math.atan(Math.tan(vf) * this.camera.aspect);
    const d = Math.max(size.y / 2 / Math.tan(vf), Math.max(size.x, 120) / 2 / Math.tan(hf)) * 1.25 + size.z / 2 + 150;
    this.flyTo(c, c.clone().add(new THREE.Vector3(0, 0.08, back ? -1 : 1).normalize().multiplyScalar(Math.min(d, this.fitDistance()))));
  }

  // ---------------------------------------------------------------- 大きさ
  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.width = w; this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const dpr = this.renderer.getPixelRatio();
    for (const it of this.lineItems?.values() || []) for (const p of it.parts) p.mat.resolution.set(w * dpr, h * dpr);
    if (this.rulerMat) { this.rulerMat.resolution.set(w * dpr, h * dpr); this.rulerMat.linewidth = 2 * dpr; }
    this.refreshStates();
    this.dirty = true;
  }

  fitDistance() {
    // 全身（高さ約1.8m、幅約0.8m）が画面に収まる距離
    const vf = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const hf = Math.atan(Math.tan(vf) * this.camera.aspect);
    return Math.max(950 / Math.tan(vf), 420 / Math.tan(hf));
  }

  setView(name, animate = true) {
    const dir = new THREE.Vector3(...VIEWS[name]).normalize();
    this.flyTo(BODY_CENTER.clone(), BODY_CENTER.clone().addScaledVector(dir, this.fitDistance()), animate);
  }

  flyTo(target, position, animate = true) {
    if (!animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.controls.target.copy(target);
      this.camera.position.copy(position);
      this.controls.update();
      this.anim = null;
      this.dirty = true;
      return;
    }
    this.anim = { t0: performance.now(), dur: 750, fromT: this.controls.target.clone(), fromP: this.camera.position.clone(), toT: target, toP: position };
  }

  // 選んだ点へ寄る。皮膚の向きから見て、ほかの体の部分にさえぎられない向きを探す
  focusSite(id, distance = 330) {
    const s = this.sites[this.siteById.get(id)];
    if (!s) return;
    const p = new THREE.Vector3(...s.p);
    const n = new THREE.Vector3(...s.n).normalize();
    const blockers = [this.layers.skin, this.layers.garment].filter((L) => L?.state === 'ready').map((L) => L.group);
    const ray = new THREE.Raycaster();
    const tries = [];
    for (const tilt of [0, 0.35, -0.35, 0.7, -0.7]) for (const yaw of [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5]) tries.push([yaw, tilt]);
    let best = null;
    for (const [yaw, tilt] of tries) {
      const d = n.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      d.y += tilt; d.normalize();
      // 真上・真下からは見ない
      const pol = Math.acos(THREE.MathUtils.clamp(d.y, -1, 1));
      if (pol < 0.25 || pol > Math.PI - 0.25) { const h = Math.hypot(d.x, d.z) || 1; const yy = Math.cos(THREE.MathUtils.clamp(pol, 0.25, Math.PI - 0.25)); const k = Math.sqrt(1 - yy * yy) / h; d.set(d.x * k || 0, yy, d.z * k || Math.sqrt(1 - yy * yy)); }
      if (!blockers.length) { best = d; break; }
      ray.set(p.clone().addScaledVector(d, 4), d);
      ray.far = distance;
      const hit = ray.intersectObjects(blockers, true);
      if (!hit.length) { best = d; break; }
    }
    best ||= n;
    this.flyTo(p.clone(), p.clone().addScaledVector(best, distance));
  }

  select(id, { fly = true } = {}) {
    this.selected = id;
    this.refreshStates();
    if (id && fly) this.focusSite(id);
  }

  // カメラにより近い向きの側（左右）を返す
  facingSite(point) {
    if (point.sites.length === 1) return point.sites[0].id;
    const cam = this.camera.position;
    let best = null, bd = -Infinity;
    for (const s of point.sites) {
      const v = new THREE.Vector3(...s.p);
      const toCam = cam.clone().sub(v).normalize();
      const score = toCam.dot(new THREE.Vector3(...s.n)) - v.distanceTo(cam) / 5000;
      if (score > bd) { bd = score; best = s.id; }
    }
    return best;
  }

  // ---------------------------------------------------------------- タップで選ぶ（色で番号を描いて読む）
  bindTap() {
    let down = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary) { down = null; return; }
      down = { x: e.clientX, y: e.clientY, t: performance.now(), n: 1 };
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (down && !e.isPrimary) down = null;
    });
    window.addEventListener('pointerdown', (e) => { if (!e.isPrimary && down) down = null; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!down || !e.isPrimary) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < 450;
      down = null;
      if (moved > 9 || !quick) return;
      const r = this.canvas.getBoundingClientRect();
      if (this.placeMode) { this.onSurface?.(this.pickSurface(e.clientX - r.left, e.clientY - r.top)); return; }
      const i = this.pick(e.clientX - r.left, e.clientY - r.top);
      // 点に当たらず、筋肉・骨を見ているときは、その部位を選ぶ
      if (i == null && this.layerMode !== 'skin' && this.onAnatomy) {
        const an = this.pickAnatomy(e.clientX - r.left, e.clientY - r.top);
        this.highlight(an?.object || null);
        if (an) { this.onAnatomy(an); return; }
      }
      this.onSelect?.(i == null ? null : this.sites[i].id, 'tap');
    });
  }

  // 色で番号を描いた画像を rt に作り、画素を buf に読む。offset があれば画面の一部だけ（タップの近く）
  renderIds(rt, buf, w, h, offset, grow) {
    if (!this.blackMat) this.blackMat = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
    this.updatePointUniforms(this.pickMat, offset ? w : this.width, offset ? h : this.height);
    this.pickMat.uniforms.uGrow.value = grow ? 1 : 0;
    const cam = this.camera;
    if (offset) cam.setViewOffset(this.width, this.height, offset[0], offset[1], w, h);
    const r = this.renderer;
    const oldClear = r.getClearColor(new THREE.Color()), oldAlpha = r.getClearAlpha();
    r.setRenderTarget(rt);
    r.setClearColor(0x000000, 0);
    r.clear();
    const hide = [this.points, this.lineGroup, this.markers, this.rulerGroup].filter(Boolean);
    const was = hide.map((o) => o.visible);
    hide.forEach((o) => { o.visible = false; });
    // 半透明の皮膚は点をさえぎらない
    const skinGhost = this.layers.skin && this.layerMode !== 'skin' ? this.layers.skin.group : null;
    const sg = skinGhost?.visible; if (skinGhost) skinGhost.visible = false;
    this.scene.overrideMaterial = this.blackMat;
    r.render(this.scene, cam);
    this.scene.overrideMaterial = null;
    if (skinGhost) skinGhost.visible = sg;
    hide.forEach((o, k) => { o.visible = was[k]; });
    const ac = r.autoClear; r.autoClear = false;
    r.render(this.pickScene, cam);
    r.autoClear = ac;
    r.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, buf);
    r.setRenderTarget(null);
    r.setClearColor(oldClear, oldAlpha);
    if (offset) cam.clearViewOffset();
    // 画面（canvas）には描いていないので、描き直しは要らない
  }

  pick(x, y) {
    const R = 24, S = R * 2;
    if (!this.pickRT) { this.pickRT = new THREE.WebGLRenderTarget(S, S); this.pickBuf = new Uint8Array(S * S * 4); }
    this.renderIds(this.pickRT, this.pickBuf, S, S, [x - R, y - R], true);
    let best = null, bd = Infinity;
    for (let yy = 0; yy < S; yy++) for (let xx = 0; xx < S; xx++) {
      const o = (yy * S + xx) * 4;
      const id = this.pickBuf[o] + (this.pickBuf[o + 1] << 8) + (this.pickBuf[o + 2] << 16);
      if (!id) continue;
      const d = (xx - R + 0.5) ** 2 + (yy - R + 0.5) ** 2;
      if (d < bd) { bd = d; best = id - 1; }
    }
    return best;
  }

  // ほかの体の部分に隠れずに見えている点（番号の Set）。名前のラベルに使う。カメラが止まってから調べる
  // div：画面の何分の1の大きさで調べるか（動いている間は 3 で軽く、止まったら 2 でていねいに）
  computeVisible(div = 2) {
    const W = Math.max(1, Math.round(this.width / div)), H = Math.max(1, Math.round(this.height / div));
    this.visRTs ||= {};
    let t = this.visRTs[div];
    if (!t || t.rt.width !== W || t.rt.height !== H) {
      t?.rt.dispose();
      t = this.visRTs[div] = { rt: new THREE.WebGLRenderTarget(W, H), buf: new Uint8Array(W * H * 4) };
    }
    this.visRT = t.rt;
    this.visBuf = t.buf;
    this.renderIds(this.visRT, this.visBuf, W, H, null, false);
    const seen = new Set();
    const b = this.visBuf;
    for (let o = 0; o < b.length; o += 4) {
      const id = b[o] + (b[o + 1] << 8) + (b[o + 2] << 16);
      if (id) seen.add(id - 1);
    }
    this.visibleIds = seen;
  }

  // 筋肉・骨（見えている層）のうち、タップした所の部位
  pickAnatomy(x, y) {
    const groups = ['muscle', 'bone'].map((id) => this.layers[id]).filter((L) => L?.group.visible).map((L) => L.group);
    if (!groups.length) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x / this.width * 2 - 1, 1 - y / this.height * 2), this.camera);
    const hit = ray.intersectObjects(groups, true).find((h) => h.object.visible && h.object.userData.zname);
    return hit ? { layer: hit.object.userData.layer, name: hit.object.userData.zname, object: hit.object } : null;
  }

  // 選んだ部位をオレンジに光らせる（null で消す）。部品が分かれた筋のために、配列でも受ける
  // isolate：同じ層のほかの部品を半透明にして、深いところの筋も見えるようにする
  highlight(mesh, { isolate = false } = {}) {
    if (this.hl) { for (const h of this.hl) h.mesh.material = h.mat; this.hl = null; }
    if (this.faded) { for (const h of this.faded) h.mesh.material = h.mat; this.faded = null; }
    const list = (Array.isArray(mesh) ? mesh : [mesh]).filter(Boolean);
    if (list.length) {
      this.hlMat ||= new THREE.MeshStandardMaterial({ color: '#F58A3C', emissive: '#7A2E00', emissiveIntensity: 0.35, roughness: 0.55, side: THREE.DoubleSide });
      this.hl = list.map((m) => ({ mesh: m, mat: m.material }));
      for (const m of list) m.material = this.hlMat;
      if (isolate) {
        this.fadeMat ||= new THREE.MeshStandardMaterial({ color: '#B8746A', roughness: 0.8, transparent: true, opacity: 0.13, depthWrite: false });
        const keep = new Set(list), layers = new Set();
        list.forEach((m) => { let o = m; while (o && !o.userData.layerId) o = o.parent; if (o) layers.add(o); });
        this.faded = [];
        for (const g of layers) g.traverse((o) => { if (o.isMesh && !keep.has(o)) { this.faded.push({ mesh: o, mat: o.material }); o.material = this.fadeMat; } });
      }
    }
    this.dirty = true;
  }

  // 層（'muscle' など）の中から、人体モデルの英語名（左右の .l .r を除いた名前）が names に入る部品
  meshesNamed(layer, names) {
    const set = new Set(names), out = [];
    this.layers[layer]?.group.traverse((o) => {
      if (o.isMesh && o.visible && set.has((o.userData.zname || '').replace(/\.(l|r)$/, ''))) out.push(o);
    });
    return out;
  }

  // 部品が画面に収まるように寄る。左右にある筋は左側（体の左）に寄る
  // lift：画面の下をカードが覆うとき、筋を上へずらす割合（画面の高さに対して）
  frameMeshes(meshes, { lift = 0 } = {}) {
    if (!meshes.length) return;
    const left = meshes.filter((m) => /\.l$/.test(m.userData.zname || ''));
    const box = new THREE.Box3();
    for (const m of left.length ? left : meshes) box.expandByObject(m);
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 40);
    // 体の中心の軸から外へ向かう向きで見る。中心に近い筋は、前にあれば前から、後ろなら後ろから
    const dir = new THREE.Vector3(c.x, 0, c.z - 20);
    if (dir.length() < 30) dir.set(0, 0, c.z >= 20 ? 1 : -1);
    dir.normalize();
    dir.y = 0.12;
    dir.normalize();
    const vf = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    // カードが下を覆うときは、筋の高さが画面の半分に収まる距離まで下がる
    const dist = THREE.MathUtils.clamp(Math.max(r / Math.sin(vf) * 1.15, lift ? r / Math.tan(vf) * 2 : 0), 220, 2600);
    const eye = c.clone().addScaledVector(dir, dist);
    if (lift) {
      // 見る点を画面の下へずらすと、筋は画面の上に来る
      const h = 2 * dist * Math.tan(vf);
      const up = new THREE.Vector3(0, 1, 0).sub(dir.clone().multiplyScalar(dir.y)).normalize();
      c.addScaledVector(up, -h * lift);
      eye.addScaledVector(up, -h * lift);
    }
    this.flyTo(c, eye);
  }

  updatePointUniforms(mat, w, h) {
    const u = mat.uniforms;
    u.uScale.value = this.camera.projectionMatrix.elements[5] * this.height / 2;
    u.uPxToNdc.value.set(2 / w, 2 / h);
  }

  // ---------------------------------------------------------------- 画面上の位置（名前のラベル用）
  project(site, out) {
    const v = out || new THREE.Vector3();
    v.set(site.p[0], site.p[1], site.p[2]).project(this.camera);
    return { x: (v.x + 1) / 2 * this.width, y: (1 - v.y) / 2 * this.height, z: v.z };
  }

  isFacing(site) {
    const c = this.camera.position;
    return (c.x - site.p[0]) * site.n[0] + (c.y - site.p[1]) * site.n[1] + (c.z - site.p[2]) * site.n[2] > 0;
  }

  // 点の見かけの直径（px）
  pointPx(site) {
    const d = this.camera.position.distanceTo(new THREE.Vector3(...site.p));
    return 6 * this.camera.projectionMatrix.elements[5] * this.height / 2 / d;
  }

  // ---------------------------------------------------------------- 描画
  loop(now) {
    requestAnimationFrame(this.loop);
    if (this.anim) {
      const a = this.anim;
      let t = Math.min(1, (now - a.t0) / a.dur);
      const k = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      this.controls.target.lerpVectors(a.fromT, a.toT, k);
      this.camera.position.lerpVectors(a.fromP, a.toP, k);
      if (t >= 1) this.anim = null;
      this.dirty = true;
    }
    this.controls.update();
    if (!this.dirty) return;
    this.dirty = false;
    // カメラが動いたら、見えている点の情報は古くなる（止まってから調べ直すまで名前を出さない）
    const e = this.camera.matrixWorld.elements, pe = this.camera.projectionMatrix.elements;
    const key = `${e.map((v) => v.toFixed(3)).join()}|${pe[0].toFixed(4)}|${pe[5].toFixed(4)}`;
    const moved = key !== this.camKey;
    this.camKey = key;
    this.updatePointUniforms(this.pointMat, this.width, this.height);
    this.updateRulers();
    this.renderer.render(this.scene, this.camera);
    // 動いている間も、0.12 秒ごとに見えている点を調べ直す（名前を出したまま、裏に回った穴の名前を外すため）
    if (moved && now - (this.lastVis || 0) > 120) { this.computeVisible(3); this.lastVis = now; }
    this.onCamera?.();
    // 動きが止まってから、隠れていない点を調べ直す
    clearTimeout(this.visTimer);
    this.visTimer = setTimeout(() => { this.computeVisible(); this.onCamera?.(); }, 180);
  }
}
