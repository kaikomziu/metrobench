// MetroBench - オリジナル電車向け 3D モデラー
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { PLYExporter } from 'three/addons/exporters/PLYExporter.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { openExportDialog } from './compat.js';

const $ = s => document.querySelector(s);
const STORE_KEY = 'metrobench.autosave';

// ---------- シーン基盤 ----------
const vpEl = $('#viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.localClippingEnabled = true;
vpEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a2d32);
const persp = new THREE.PerspectiveCamera(45, 1, 0.05, 500);
persp.position.set(14, 8, 14);
const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -500, 500);
let camera = persp;

scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(10, 20, 8); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20 });
scene.add(sun);

const grid = new THREE.GridHelper(60, 120, 0x555a62, 0x3a3e44);
scene.add(grid);
const axes = new THREE.AxesHelper(2); axes.position.y = 0.001; scene.add(axes);
// 線路（目安）
const railGroup = new THREE.Group();
{
  const railMat = new THREE.MeshStandardMaterial({ color: 0x777777, metalness: .8, roughness: .3 });
  for (const z of [-0.5335, 0.5335]) {
    const r = new THREE.Mesh(new THREE.BoxGeometry(60, 0.15, 0.07), railMat);
    r.position.set(0, -0.075, z); r.receiveShadow = true; railGroup.add(r);
  }
  const tieMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2a });
  for (let x = -30; x <= 30; x += 0.6) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 2), tieMat);
    t.position.set(x, -0.2, 0); t.receiveShadow = true; railGroup.add(t);
  }
}
scene.add(railGroup);

const root = new THREE.Group(); root.name = 'model'; scene.add(root);

const orbit = new OrbitControls(persp, renderer.domElement);
orbit.enableDamping = true; orbit.target.set(0, 1.5, 0);
const tc = new TransformControls(persp, renderer.domElement);
tc.addEventListener('dragging-changed', e => {
  orbit.enabled = !e.value;
  if (e.value) beginEdit(); else { endEdit(); refreshProps(); }
});
tc.addEventListener('objectChange', () => refreshPropsValues());
scene.add(tc.getHelper());

// ---------- パーツ定義 ----------
const COLORS = ['#e8e8e8', '#c0c4c8', '#2b2b2b', '#1f6fd1', '#18a058', '#e8501f',
  '#f2c200', '#c8102e', '#7b3fa0', '#00a3af', '#8a6d3b', '#9fd3ff'];

// 断面表示用のクリップ面（モデルのマテリアルだけに効かせる）
const CLIP = [];
function mat(color, o = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: o.roughness ?? .5, metalness: o.metalness ?? .1,
    transparent: (o.opacity ?? 1) < 1, opacity: o.opacity ?? 1, side: THREE.DoubleSide,
    clippingPlanes: CLIP, clipShadows: true });
}
const COMPOSITE = new Set(['bogie', 'panto', 'longseat', 'crossseat', 'strap', 'pole', 'rack', 'cab',
  'thrudoor', 'antenna', 'mirror', 'jumper', 'tightcoupler', 'horn', 'wiper', 'skirt']);

// 各パーツは params から geometry を作る（シリアライズ可能に）
const PARTS = {
  box:      { cat: '基本', label: '箱',     color: '#c0c4c8', params: { w: 1, h: 1, d: 1 } },
  rbox:     { cat: '基本', label: '角丸箱', color: '#c0c4c8', params: { w: 1, h: 1, d: 1, r: .15 } },
  cylinder: { cat: '基本', label: '円柱',   color: '#c0c4c8', params: { r: .5, h: 1, seg: 24 } },
  sphere:   { cat: '基本', label: '球',     color: '#c0c4c8', params: { r: .5 } },
  wedge:    { cat: '基本', label: 'くさび', color: '#c0c4c8', params: { w: 1, h: 1, d: 1 } },
  body:     { cat: '電車', label: '車体',   color: '#e8e8e8', params: { w: 20, h: 3.2, d: 2.9, r: .35 } },
  nose:     { cat: '電車', label: '先頭部', color: '#e8e8e8', params: { w: 2.5, h: 3.2, d: 2.9, slant: .6 } },
  roof:     { cat: '電車', label: '屋根',   color: '#c0c4c8', params: { w: 20, d: 2.9, h: .35 } },
  window:   { cat: '電車', label: '窓',     color: '#9fd3ff', params: { w: 1.4, h: 1, d: .05 } },
  door:     { cat: '電車', label: 'ドア',   color: '#c0c4c8', params: { w: 1.3, h: 2, d: .05 } },
  stripe:   { cat: '電車', label: '帯',     color: '#1f6fd1', params: { w: 20, h: .25, d: 2.95 } },
  bogie:    { cat: '電車', label: '台車',   color: '#2b2b2b', params: { wb: 2.1, gauge: 1.067, wr: .43 } },
  wheel:    { cat: '電車', label: '車輪',   color: '#555555', params: { r: .43, t: .13 } },
  panto:    { cat: '電車', label: 'パンタ', color: '#555555', params: { h: .9, w: 1.6 } },
  light:    { cat: '電車', label: 'ライト', color: '#fff3b0', params: { r: .15, d: .08 } },
  aircon:   { cat: '電車', label: 'クーラー', color: '#c0c4c8', params: { w: 2.4, h: .4, d: 1.6 } },
  coupler:  { cat: '電車', label: '連結器', color: '#2b2b2b', params: { l: .6 } },
  // ---- 先頭車まわり ----
  streamnose: { cat: '先頭', label: '流線形ノーズ', color: '#e8e8e8', params: { l: 4, h: 2.6, d: 2.9 } },
  frontglass: { cat: '先頭', label: '曲面ガラス',   color: '#2a3b4f', params: { r: 1.6, h: 1.1, arc: 100 } },
  destsign:   { cat: '先頭', label: '行先表示',     color: '#111111', params: { w: .04, h: .32, d: 1.2 }, text: '回送', textColor: '#ff9a1f', emissive: true },
  typesign:   { cat: '先頭', label: '種別表示',     color: '#c8102e', params: { w: .04, h: .26, d: .55 }, text: '快速', textColor: '#ffffff', emissive: true },
  headmark:   { cat: '先頭', label: 'ヘッドマーク', color: '#1f6fd1', params: { r: .45, t: .06 }, text: 'MB', textColor: '#ffffff' },
  headlight2: { cat: '先頭', label: '角形ライト',   color: '#fff3b0', params: { w: .06, h: .14, d: .32 }, emissive: true },
  taillight:  { cat: '先頭', label: '尾灯',         color: '#ff2a2a', params: { w: .05, h: .1, d: .18 }, emissive: true },
  skirt:      { cat: '先頭', label: 'スカート',     color: '#3a3d42', params: { w: .5, h: .75, d: 2.6 } },
  thrudoor:   { cat: '先頭', label: '貫通扉',       color: '#c0c4c8', params: { w: .7, h: 1.85 } },
  wiper:      { cat: '先頭', label: 'ワイパー',     color: '#222222', params: { l: .7 } },
  fhandrail:  { cat: '先頭', label: '前面手すり',   color: '#c0c4c8', params: { w: .5, r: .015 } },
  horn:       { cat: '先頭', label: '汽笛',         color: '#888888', params: { l: .35 } },
  antenna:    { cat: '先頭', label: '無線アンテナ', color: '#555555', params: { h: .35 } },
  mirror:     { cat: '先頭', label: 'サイドミラー', color: '#2b2b2b', params: { l: .4 } },
  jumper:     { cat: '先頭', label: 'ジャンパ栓',   color: '#2b2b2b', params: { n: 3 } },
  tightcoupler: { cat: '先頭', label: '密着連結器', color: '#2b2b2b', params: { l: .8 } },
  floor:    { cat: '内装', label: '床',       color: '#8a8f96', params: { w: 19.5, h: .08, d: 2.7 } },
  longseat: { cat: '内装', label: 'ロングシート', color: '#3a6fb0', params: { w: 3, n: 7 } },
  crossseat:{ cat: '内装', label: 'クロスシート', color: '#b0453a', params: { w: .95, n: 2 } },
  strap:    { cat: '内装', label: 'つり革',   color: '#f2c200', params: { w: 3, n: 6 } },
  pole:     { cat: '内装', label: '手すり',   color: '#c0c4c8', params: { h: 2.2, r: .02 } },
  rack:     { cat: '内装', label: '荷物棚',   color: '#c0c4c8', params: { w: 3, d: .3 } },
  partition:{ cat: '内装', label: '仕切り',   color: '#d8d0c0', params: { w: .05, h: 2.2, d: 2.7 } },
  clight:   { cat: '内装', label: '室内灯',   color: '#ffffff', params: { w: 18, h: .04, d: .15 } },
  cab:      { cat: '内装', label: '運転台',   color: '#4a4f57', params: { w: 1, d: 2.6 } },
  imported: { cat: '-', label: '読み込みモデル', color: '#c0c4c8', params: {} },
  image:    { cat: '-', label: '画像', color: '#ffffff', params: { w: 4, h: 3 } },
};

function buildGeometry(type, p) {
  switch (type) {
    case 'box': case 'window': case 'door': case 'stripe': case 'aircon':
      return new THREE.BoxGeometry(p.w, p.h, p.d);
    case 'rbox': case 'body':
      return new RoundedBoxGeometry(p.w, p.h, p.d, 3, Math.min(p.r, p.w / 2, p.h / 2, p.d / 2) * .999);
    case 'cylinder': return new THREE.CylinderGeometry(p.r, p.r, p.h, p.seg);
    case 'sphere': return new THREE.SphereGeometry(p.r, 24, 16);
    case 'wedge': {
      const s = new THREE.Shape();
      s.moveTo(-p.w / 2, -p.h / 2); s.lineTo(p.w / 2, -p.h / 2); s.lineTo(-p.w / 2, p.h / 2); s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: p.d, bevelEnabled: false });
      g.translate(0, 0, -p.d / 2); return g;
    }
    case 'nose': {
      // 前面が傾いた先頭形状（側面から押し出し）
      const s = new THREE.Shape(), w = p.w, h = p.h, k = p.slant * w;
      s.moveTo(-w / 2, -h / 2); s.lineTo(w / 2, -h / 2); s.lineTo(w / 2, -h / 2 + h * .45);
      s.quadraticCurveTo(w / 2 - k * .1, h / 2 - h * .05, w / 2 - k, h / 2);
      s.lineTo(-w / 2, h / 2); s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: p.d - .1, bevelEnabled: true, bevelSize: .05,
        bevelThickness: .05, bevelSegments: 2, curveSegments: 12 });
      g.translate(0, 0, -(p.d - .1) / 2); return g;
    }
    case 'roof': {
      const g = new THREE.CylinderGeometry(p.d / 2, p.d / 2, p.w, 32, 1, false, -Math.PI / 2, Math.PI);
      g.rotateZ(Math.PI / 2); g.scale(1, (p.h * 2) / p.d, 1); return g;
    }
    case 'wheel': { const g = new THREE.CylinderGeometry(p.r, p.r, p.t, 24); g.rotateX(Math.PI / 2); return g; }
    case 'light': { const g = new THREE.CylinderGeometry(p.r, p.r, p.d, 20); g.rotateZ(Math.PI / 2); return g; }
    case 'coupler': return new THREE.BoxGeometry(p.l, .2, .25);
    case 'floor': case 'partition': case 'clight': return new THREE.BoxGeometry(p.w, p.h, p.d);
    case 'image': return new THREE.PlaneGeometry(p.w, p.h);
    case 'destsign': case 'typesign': case 'headlight2': case 'taillight':
      return new RoundedBoxGeometry(p.w, p.h, p.d, 2, Math.min(p.w, p.h, p.d) * .3);
    case 'headmark': { const g = new THREE.CylinderGeometry(p.r, p.r, p.t, 40); g.rotateZ(Math.PI / 2); return g; }
    case 'streamnose': {
      // 上半分の楕円体を -X 側へ（底面が原点）
      const g = new THREE.SphereGeometry(1, 40, 20, -Math.PI / 2, Math.PI, 0, Math.PI / 2);
      g.scale(p.l, p.h, p.d / 2); return g;
    }
    case 'frontglass': {
      // 縦軸の円柱の一部（-X 向きに膨らむ）
      const a = p.arc * Math.PI / 180;
      const g = new THREE.CylinderGeometry(p.r, p.r, p.h, 32, 1, true, -Math.PI / 2 - a / 2, a);
      g.translate(p.r, 0, 0); return g;
    }
    case 'fhandrail': {
      const c = new THREE.CatmullRomCurve3([new THREE.Vector3(.08, 0, -p.w / 2), new THREE.Vector3(0, 0, -p.w / 2 + .05),
        new THREE.Vector3(0, 0, p.w / 2 - .05), new THREE.Vector3(.08, 0, p.w / 2)], false, 'catmullrom', .1);
      return new THREE.TubeGeometry(c, 24, p.r, 8, false);
    }
  }
  return null;
}

// 複合パーツ（台車・パンタ）は Group として作る
function buildComposite(type, p, color) {
  const g = new THREE.Group();
  const m = mat(color, { metalness: .5, roughness: .4 });
  if (type === 'bogie') {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(p.wb + .9, .35, p.gauge + .5), m);
    frame.position.y = p.wr; g.add(frame);
    const wm = mat('#555555', { metalness: .8, roughness: .3 });
    for (const x of [-p.wb / 2, p.wb / 2]) {
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(.07, .07, p.gauge + .4, 10), wm);
      axle.rotation.x = Math.PI / 2; axle.position.set(x, p.wr, 0); g.add(axle);
      for (const z of [-p.gauge / 2, p.gauge / 2]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(p.wr, p.wr, .13, 24), wm);
        w.rotation.x = Math.PI / 2; w.position.set(x, p.wr, z); g.add(w);
      }
    }
  } else if (type === 'panto') {
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.2, .1, 1.2), m);
    base.position.y = .05; g.add(base);
    const arm = new THREE.CylinderGeometry(.025, .025, 1, 6);
    const a1 = new THREE.Mesh(arm, m); a1.scale.y = p.h * .75; a1.position.set(-.25, p.h * .35, 0);
    a1.rotation.z = -.6; g.add(a1);
    const a2 = new THREE.Mesh(arm, m); a2.scale.y = p.h * .75; a2.position.set(-.25, p.h * .72, 0);
    a2.rotation.z = .6; g.add(a2);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(.15, .05, p.w), m);
    shoe.position.set(0, p.h, 0); g.add(shoe);
  } else if (type === 'thrudoor') {
    const d = new THREE.Mesh(new THREE.BoxGeometry(.05, p.h, p.w), m); d.position.y = p.h / 2; g.add(d);
    const w = new THREE.Mesh(new THREE.BoxGeometry(.06, p.h * .35, p.w * .7), mat('#2a3b4f', { opacity: .75, roughness: .1 }));
    w.position.y = p.h * .72; g.add(w);
    const hd = new THREE.Mesh(new THREE.BoxGeometry(.08, .03, .12), mat('#888888', { metalness: .8 })); hd.position.set(-.04, p.h * .48, p.w * .35); g.add(hd);
  } else if (type === 'wiper') {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(.02, p.l, .025), m); arm.position.y = p.l / 2; arm.rotation.x = .35; g.add(arm);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(.015, p.l * .8, .02), m); blade.position.set(-.01, p.l * .62, -.1); arm.rotation.x = .35; blade.rotation.x = .35; g.add(blade);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, .04, 12), m); hub.rotation.z = Math.PI / 2; g.add(hub);
  } else if (type === 'skirt') {
    // 前から見て台形、横から見て前に傾いた排障器
    const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(p.w, 0); s.lineTo(p.w, p.h); s.lineTo(p.w * .25, p.h); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: p.d, bevelEnabled: false }); geo.translate(-p.w, 0, -p.d / 2);
    const sk = new THREE.Mesh(geo, m); g.add(sk);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(.04, .12, p.d * .9), mat('#555555', { metalness: .6 })); plate.position.set(-p.w + .02, .08, 0); g.add(plate);
  } else if (type === 'horn') {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, p.l * .6, 12), m); b.rotation.z = Math.PI / 2; b.position.x = p.l * .1; g.add(b);
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(.04, .09, p.l * .4, 16, 1, true), m); bell.rotation.z = Math.PI / 2; bell.position.x = -p.l * .4; g.add(bell);
  } else if (type === 'antenna') {
    const base = new THREE.Mesh(new THREE.BoxGeometry(.25, .05, .15), m); base.position.y = .025; g.add(base);
    for (const x of [-.08, .08]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(.008, .008, p.h, 6), m); r.position.set(x, p.h / 2, 0); g.add(r); }
    const top = new THREE.Mesh(new THREE.BoxGeometry(.3, .02, .02), m); top.position.y = p.h; g.add(top);
  } else if (type === 'mirror') {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(.04, .04, p.l), m); arm.position.z = p.l / 2; g.add(arm);
    const box = new THREE.Mesh(new RoundedBoxGeometry(.12, .2, .1, 2, .02), m); box.position.set(-.02, 0, p.l); g.add(box);
  } else if (type === 'jumper') {
    for (let i = 0; i < p.n; i++) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(.045, .045, .12, 12), m); c.rotation.z = Math.PI / 2; c.position.set(-.06, 0, (i - (p.n - 1) / 2) * .13); g.add(c);
      const hose = new THREE.Mesh(new THREE.TorusGeometry(.12, .015, 6, 16, Math.PI), m); hose.position.set(-.1, -.12, (i - (p.n - 1) / 2) * .13); hose.rotation.set(0, Math.PI / 2, Math.PI); g.add(hose);
    }
  } else if (type === 'tightcoupler') {
    const shank = new THREE.Mesh(new THREE.BoxGeometry(p.l, .14, .16), m); shank.position.x = -p.l / 2; g.add(shank);
    const head = new THREE.Mesh(new THREE.BoxGeometry(.18, .32, .36), m); head.position.x = -p.l; g.add(head);
    const pin = new THREE.Mesh(new THREE.ConeGeometry(.05, .12, 10), m); pin.rotation.z = Math.PI / 2; pin.position.set(-p.l - .14, 0, .08); g.add(pin);
    const elec = new THREE.Mesh(new THREE.BoxGeometry(.16, .14, .3), mat('#444444')); elec.position.set(-p.l + .02, -.26, 0); g.add(elec);
  } else if (type === 'longseat') {
    // 進行方向(X)に長い座席。背もたれは -Z 側
    const seat = new THREE.Mesh(new RoundedBoxGeometry(p.w, .12, .5, 2, .04), m); seat.position.set(0, .45, 0); g.add(seat);
    const back = new THREE.Mesh(new RoundedBoxGeometry(p.w, .5, .1, 2, .04), m); back.position.set(0, .75, -.22); g.add(back);
    const leg = mat('#888888', { metalness: .6 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(p.w, .38, .4), leg); base.position.set(0, .2, -.03); g.add(base);
    const step = p.w / Math.max(1, p.n);
    for (let i = 1; i < p.n; i++) {
      const sep = new THREE.Mesh(new THREE.BoxGeometry(.01, .121, .45), mat('#000000', { opacity: .25 }));
      sep.position.set(-p.w / 2 + i * step, .452, .02); g.add(sep);
    }
  } else if (type === 'crossseat') {
    // ボックス／転換クロスの1脚（横幅 w に n 人）
    const seat = new THREE.Mesh(new RoundedBoxGeometry(.5, .12, p.w, 2, .04), m); seat.position.set(0, .45, 0); g.add(seat);
    const back = new THREE.Mesh(new RoundedBoxGeometry(.1, .75, p.w, 2, .04), m); back.position.set(-.22, .85, 0); back.rotation.z = -.12; g.add(back);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(.06, .4, .06), mat('#888888', { metalness: .6 })); leg.position.set(0, .2, 0); g.add(leg);
    const head = new THREE.Mesh(new THREE.BoxGeometry(.11, .12, p.w), mat('#e8e8e8')); head.position.set(-.27, 1.25, 0); head.rotation.z = -.12; g.add(head);
  } else if (type === 'strap') {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(.015, .015, p.w, 8), mat('#c0c4c8', { metalness: .8 }));
    bar.rotation.z = Math.PI / 2; bar.position.y = 2.05; g.add(bar);
    for (let i = 0; i < p.n; i++) {
      const x = -p.w / 2 + (i + .5) * p.w / p.n;
      const belt = new THREE.Mesh(new THREE.BoxGeometry(.03, .25, .01), mat('#ffffff')); belt.position.set(x, 1.92, 0); g.add(belt);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(.07, .012, 6, 16), m); ring.position.set(x, 1.74, 0); g.add(ring);
    }
  } else if (type === 'pole') {
    const pl = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r, p.h, 10), mat(color, { metalness: .8, roughness: .2 }));
    pl.position.y = p.h / 2; g.add(pl);
  } else if (type === 'rack') {
    const bm = mat(color, { metalness: .7, roughness: .3 });
    for (const z of [0, p.d]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, p.w, 6), bm);
      bar.rotation.z = Math.PI / 2; bar.position.set(0, 1.85, z); g.add(bar);
    }
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(p.w, .01, p.d), mat('#c0c4c8', { opacity: .5 }));
    shelf.position.set(0, 1.85, p.d / 2); g.add(shelf);
  } else if (type === 'cab') {
    const desk = new THREE.Mesh(new THREE.BoxGeometry(.6, .9, p.d * .7), m); desk.position.set(0, .45, 0); g.add(desk);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(.5, .05, p.d * .7), mat('#22252a'));
    panel.position.set(-.05, .95, 0); panel.rotation.z = .35; g.add(panel);
    const lever = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .25, 6), mat('#cc2222'));
    lever.position.set(.05, 1.05, -.3); g.add(lever);
    const chair = new THREE.Mesh(new RoundedBoxGeometry(.45, .1, .45, 2, .04), mat('#3a6fb0')); chair.position.set(.65, .5, 0); g.add(chair);
    const cb = new THREE.Mesh(new RoundedBoxGeometry(.08, .55, .45, 2, .03), mat('#3a6fb0')); cb.position.set(.88, .8, 0); g.add(cb);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

let uid = 1;
function createObject(data) {
  const def = PARTS[data.type];
  const params = { ...def.params, ...(data.params || {}) };
  const color = data.color || def.color;
  let obj;
  if (COMPOSITE.has(data.type)) obj = buildComposite(data.type, params, color);
  else if (data.type === 'imported') {
    const geo = new THREE.BufferGeometryLoader().parse(data.geo);
    obj = new THREE.Mesh(geo, mat(color, { opacity: data.opacity, metalness: data.metalness, roughness: data.roughness }));
    obj.castShadow = obj.receiveShadow = true;
  } else {
    const isGlass = data.type === 'window';
    const isLight = data.type === 'light';
    const m = mat(color, { opacity: data.opacity ?? (isGlass ? .7 : 1), metalness: data.metalness ?? (isGlass ? .3 : .1),
      roughness: data.roughness ?? (isGlass ? .1 : .5) });
    if (isLight || data.type === 'clight' || def.emissive) { m.emissive = new THREE.Color(color); m.emissiveIntensity = def.text ? .25 : .8; }
    if (data.type === 'frontglass') { m.transparent = true; m.opacity = data.opacity ?? .75; m.metalness = data.metalness ?? .3; m.roughness = data.roughness ?? .1; }
    if (def.text) {
      // 文字入り表示: 地の色＝パーツの色、文字色は textColor
      const txt = data.text ?? def.text, tc = data.textColor || def.textColor;
      m.map = textTexture(txt, color, tc, data.type === 'headmark' ? 1 : params.d / params.h, data.type === 'headmark');
      m.color.set('#ffffff'); m.emissive.set(tc); m.emissiveMap = m.map; m.emissiveIntensity = def.emissive ? .9 : .15;
    }
    obj = new THREE.Mesh(buildGeometry(data.type, params), m);
    obj.castShadow = obj.receiveShadow = true;
  }
  obj.userData = { mb: true, id: data.id || uid++, type: data.type, params, color,
    text: def.text ? (data.text ?? def.text) : undefined, textColor: def.text ? (data.textColor || def.textColor) : undefined,
    opacity: data.opacity, metalness: data.metalness, roughness: data.roughness, geo: data.geo, tex: data.tex };
  if (data.tex && obj.isMesh) applyTexture(obj, data.tex);
  uid = Math.max(uid, obj.userData.id + 1);
  obj.name = data.name || def.label;
  if (data.pos) obj.position.fromArray(data.pos);
  if (data.rot) obj.rotation.set(...data.rot);
  if (data.scl) obj.scale.fromArray(data.scl);
  obj.visible = data.visible ?? true;
  return obj;
}

// 文字入りテクスチャ（行先・種別・ヘッドマーク）
function textTexture(text, bg, fg, aspect, round) {
  const H = 128, W = Math.round(Math.min(8, Math.max(1, aspect)) * H);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  if (round) { c.strokeStyle = fg; c.lineWidth = 8; c.beginPath(); c.arc(W / 2, H / 2, H / 2 - 8, 0, Math.PI * 2); c.stroke(); }
  c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle';
  let size = H * (round ? .42 : .72);
  c.font = `bold ${size}px "Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif`;
  const maxW = (round ? H * .8 : W * .92);
  while (c.measureText(text).width > maxW && size > 10) { size -= 2; c.font = `bold ${size}px "Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif`; }
  c.fillText(text, W / 2, H / 2 + 2);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
// 画像テクスチャ（dataURL）を貼る
function applyTexture(o, url) {
  const t = new THREE.TextureLoader().load(url);
  t.colorSpace = THREE.SRGBColorSpace;
  o.material.map = t; o.material.needsUpdate = true;
  o.userData.tex = url;
}
function serializeObj(o) {
  const u = o.userData;
  return { id: u.id, type: u.type, name: o.name, params: u.params, color: u.color,
    opacity: u.opacity, metalness: u.metalness, roughness: u.roughness,
    pos: o.position.toArray(), rot: [o.rotation.x, o.rotation.y, o.rotation.z],
    scl: o.scale.toArray(), visible: o.visible, geo: u.geo, tex: u.tex, text: u.text, textColor: u.textColor };
}
const serialize = () => ({ app: 'MetroBench', ver: 1, objects: root.children.map(serializeObj) });

function loadScene(data) {
  select(null);
  while (root.children.length) disposeObj(root.children[0]);
  for (const d of data.objects || []) root.add(createObject(d));
  refreshOutliner();
}
function disposeObj(o) {
  o.traverse(c => { if (c.isMesh) { c.geometry.dispose(); c.material.map?.dispose(); c.material.dispose(); } });
  o.removeFromParent();
}

// 形状パラメータを変えたら作り直す
function rebuild(o) {
  const d = serializeObj(o);
  const n = createObject(d);
  const idx = root.children.indexOf(o);
  disposeObj(o);
  root.add(n);
  root.children.splice(root.children.indexOf(n), 1);
  root.children.splice(idx, 0, n);
  return n;
}

// ---------- 履歴 ----------
const undoStack = [], redoStack = [];
let pending = null;
function snapshot() { return JSON.stringify({ s: serialize(), sel: selected?.userData.id ?? null }); }
function beginEdit() { pending = snapshot(); }
function endEdit() {
  if (pending == null) return;
  const now = snapshot();
  if (now !== pending) { undoStack.push(pending); if (undoStack.length > 100) undoStack.shift(); redoStack.length = 0; }
  pending = null; autosave();
}
function commit(fn) { beginEdit(); fn(); endEdit(); }
function restore(str) {
  const { s, sel } = JSON.parse(str);
  loadScene(s);
  select(root.children.find(o => o.userData.id === sel) || null);
  autosave();
}
function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); toast('元に戻しました'); }
function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); toast('やり直しました'); }

let saveTimer;
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(serialize())); }
    catch { toast('自動保存の容量を超えました。ファイルに保存してください'); }
  }, 300);
}

// ---------- 選択 ----------
let selected = null, mode = 'select';
function select(o) {
  selected = o;
  if (o && mode !== 'select' && o.visible) tc.attach(o); else tc.detach();
  refreshOutliner(); refreshProps();
}
function setMode(m) {
  mode = m;
  document.querySelectorAll('#toolbar [data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  if (m !== 'select') tc.setMode(m);
  select(selected);
}

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let downPos = null;
renderer.domElement.addEventListener('pointerdown', e => { downPos = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!downPos || Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]) > 6) return;
  if (tc.dragging || tc.axis) return;
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects(root.children.filter(o => o.visible), true)[0];
  let o = hit?.object;
  while (o && o.parent !== root) o = o.parent;
  select(o || null);
});

// ---------- 操作 ----------
function addPart(type) {
  commit(() => {
    const o = createObject({ type });
    // 視点の注視点付近に置く（地面より上）
    const t = orbit.target;
    const snap = v => Math.round(v * 10) / 10;
    o.position.set(snap(t.x), 0, snap(t.z));
    const box = new THREE.Box3().setFromObject(o);
    o.position.y = snap(Math.max(0, -box.min.y));
    root.add(o);
    if (mode === 'select') setMode('translate');
    select(o);
  });
  closeMobilePanels();
  toast(`${PARTS[type].label} を追加`);
}
function duplicate(mirror = false) {
  if (!selected) return;
  commit(() => {
    const d = serializeObj(selected); delete d.id;
    d.name = selected.name + (mirror ? ' (ミラー)' : ' のコピー');
    if (mirror) { d.pos[0] = -d.pos[0]; d.rot[1] = Math.PI - d.rot[1]; d.rot[2] = -d.rot[2]; }
    else d.pos[2] += 0; // 同じ位置に複製（Blender 風）
    if (!mirror) d.pos[0] += 1;
    const o = createObject(d); root.add(o); select(o);
  });
}
function removeSel() {
  if (!selected) return;
  commit(() => { const o = selected; select(null); disposeObj(o); refreshOutliner(); });
}

// ---------- 車両テンプレート ----------
function templateCar(lead) {
  const L = 20, H = 3.2, W = 2.9, base = 1.1, body = [];
  const color = '#e8e8e8', line = '#1f6fd1';
  const cx = lead ? 1.25 : 0, bodyL = lead ? L - 2.5 : L;
  body.push({ type: 'body', name: '車体', params: { w: bodyL, h: H, d: W, r: .3 }, color, pos: [cx, base + H / 2, 0] });
  if (lead) body.push({ type: 'nose', name: '先頭部', params: { w: 2.5, h: H, d: W, slant: .55 }, color,
    pos: [-L / 2 + 1.25, base + H / 2, 0], rot: [0, Math.PI, 0] });
  // 先頭車は先頭部にかからないよう屋根を短く
  body.push({ type: 'roof', name: '屋根', params: { w: lead ? L - 2.9 : L - .4, d: W - .1, h: .3 }, color: '#c0c4c8', pos: [lead ? 1.25 : 0, base + H, 0] });
  body.push({ type: 'stripe', name: '帯', params: { w: L - .1, h: .3, d: W + .04 }, color: line, pos: [0, base + 1.1, 0] });
  const doorsX = [-6.5, -2.2, 2.2, 6.5];
  for (const z of [1, -1]) {
    for (const x of doorsX) body.push({ type: 'door', name: 'ドア', params: { w: 1.3, h: 2.05, d: .06 }, color: '#b8bcc0',
      pos: [x, base + 1.12, z * (W / 2 + .01)] });
    for (const x of [-8.6, -4.35, 0, 4.35, 8.6]) {
      if (lead && x < -8) continue;
      body.push({ type: 'window', name: '窓', params: { w: x === 0 ? 2.6 : 2.2, h: .95, d: .06 }, color: '#2a3b4f',
        pos: [x, base + 2.05, z * (W / 2 + .015)] });
    }
  }
  for (const x of [-6.9, 6.9]) body.push({ type: 'bogie', name: '台車', pos: [x, 0, 0] });
  body.push({ type: 'aircon', name: 'クーラー', pos: [3, base + H + .25, 0] });
  body.push({ type: 'aircon', name: 'クーラー', pos: [-3, base + H + .25, 0] });
  if (lead) {
    // 先頭部の曲面に沿って配置（位置は先頭部の形から計算した値）
    body.push({ type: 'window', name: '前面窓', params: { w: .06, h: 1.0, d: 2.3 }, color: '#2a3b4f',
      pos: [-9.81, base + 2.4, 0], rot: [0, 0, -0.445] });
    const fx = -L / 2 - .06; // 前面の位置（先頭部の面取りより少し外）
    for (const z of [.95, -.95]) {
      body.push({ type: 'headlight2', name: '前照灯', pos: [fx - .01, base + 1.15, z] });
      body.push({ type: 'taillight', name: '尾灯', pos: [fx - .01, base + 1.15, z * 1.28] });
      body.push({ type: 'fhandrail', name: '前面手すり', params: { w: .45, r: .015 }, pos: [fx - .08, base + .75, z * .72] });
      body.push({ type: 'jumper', name: 'ジャンパ栓', params: { n: 2 }, pos: [fx - .02, .95, z * .75] });
    }
    body.push({ type: 'typesign', name: '種別表示', pos: [fx - .02, base + 1.15, 0] });
    body.push({ type: 'destsign', name: '行先表示', text: 'メトロ中央', pos: [-9.46, base + 2.86, 0], rot: [0, 0, -0.825] });
    for (const z of [.55, -.55]) body.push({ type: 'wiper', name: 'ワイパー', params: { l: .6 }, pos: [-9.94, base + 2.03, z], rot: [0, 0, -0.267] });
    body.push({ type: 'skirt', name: 'スカート', pos: [fx + .35, .3, 0] });
    body.push({ type: 'tightcoupler', name: '密着連結器', pos: [fx + .1, .85, 0] });
    body.push({ type: 'horn', name: '汽笛', pos: [fx + .6, .95, -.95] });
    body.push({ type: 'antenna', name: '無線アンテナ', pos: [-7.6, base + H + .02, 0] });
    for (const z of [1, -1]) body.push({ type: 'mirror', name: 'サイドミラー', params: { l: .25 }, pos: [fx + 1.6, base + 2.3, z * (W / 2)], rot: [0, z > 0 ? 0 : Math.PI, 0] });
  } else {
    body.push({ type: 'panto', name: 'パンタグラフ', pos: [6.9, base + H + .3, 0] });
  }
  return body;
}
function templateInterior() {
  const base = 1.1, fy = base + .12, W = 2.9, list = [];
  list.push({ type: 'floor', name: '床', pos: [0, base + .08, 0] });
  const seatX = [-8.55, -4.35, 0, 4.35, 8.55];
  for (const x of seatX) {
    const w = Math.abs(x) > 8 ? 2.2 : 3.2;
    list.push({ type: 'longseat', name: 'ロングシート', params: { w, n: w > 3 ? 7 : 3 }, pos: [x, fy, -W / 2 + .45] });
    list.push({ type: 'longseat', name: 'ロングシート', params: { w, n: w > 3 ? 7 : 3 }, pos: [x, fy, W / 2 - .45], rot: [0, Math.PI, 0] });
    list.push({ type: 'rack', name: '荷物棚', params: { w, d: .3 }, pos: [x, fy, -W / 2 + .12] });
    list.push({ type: 'rack', name: '荷物棚', params: { w, d: .3 }, pos: [x, fy, W / 2 - .12], rot: [0, Math.PI, 0] });
  }
  for (const z of [-.55, .55]) list.push({ type: 'strap', name: 'つり革', params: { w: 18, n: 36 }, pos: [0, fy, z] });
  for (const x of [-6.5, -2.2, 2.2, 6.5]) for (const z of [-.75, .75])
    list.push({ type: 'pole', name: '手すり', params: { h: 2.15, r: .02 }, pos: [x + (z > 0 ? .9 : -.9), fy, z * 1.2] });
  for (const z of [-.6, .6]) list.push({ type: 'clight', name: '室内灯', pos: [0, base + 3.0, z] });
  list.push({ type: 'partition', name: '仕切り', pos: [9.7, fy + 1.1, 0] });
  return list;
}
function insertTemplate(kind) {
  commit(() => {
    select(null);
    const list = kind === 'interior' ? templateInterior() : templateCar(kind === 'lead');
    for (const d of list) root.add(createObject(d));
  });
  refreshOutliner(); fitView(); toast({ lead: '先頭車を追加', mid: '中間車を追加', interior: '内装を追加（断面ボタンで中が見えます）' }[kind]);
  if (kind === 'interior' && clipMode === 0) setClip(1);
}

// ---------- UI: パレット ----------
{
  const pal = $('#palette'); let cat = '';
  for (const [k, d] of Object.entries(PARTS)) {
    if (d.cat === '-') continue;
    if (d.cat !== cat) { cat = d.cat; pal.insertAdjacentHTML('beforeend', `<div class="cat">${cat}</div>`); }
    const b = document.createElement('button'); b.textContent = d.label; b.onclick = () => addPart(k); pal.appendChild(b);
  }
  pal.insertAdjacentHTML('beforeend', '<div class="cat">テンプレート</div>');
  for (const [k, l] of [['lead', '先頭車'], ['mid', '中間車'], ['interior', '内装セット']]) {
    const b = document.createElement('button'); b.textContent = l;
    b.onclick = () => { insertTemplate(k); closeMobilePanels(); }; pal.appendChild(b);
  }
}

// ---------- UI: アウトライナー ----------
function refreshOutliner() {
  const ul = $('#outliner'); ul.innerHTML = '';
  if (!root.children.length) { ul.innerHTML = '<li class="muted">（空っぽ）</li>'; return; }
  for (const o of root.children) {
    const li = document.createElement('li');
    li.className = (o === selected ? 'sel ' : '') + (o.visible ? '' : 'off');
    li.innerHTML = `<span class="sw" style="background:${o.userData.color}"></span><span class="nm"></span><button class="eye">${o.visible ? '👁' : '—'}</button>`;
    li.querySelector('.nm').textContent = o.name;
    li.onclick = () => select(o);
    li.querySelector('.eye').onclick = e => { e.stopPropagation(); commit(() => { o.visible = !o.visible; }); select(selected); };
    ul.appendChild(li);
  }
  $('#status').textContent = `オブジェクト ${root.children.length}`;
}

// ---------- UI: プロパティ ----------
const PARAM_LABEL = { w: '長さ', h: '高さ', d: '幅', r: '半径/角', seg: '分割', slant: '傾斜', wb: '軸距',
  gauge: '軌間', wr: '車輪径', t: '厚み', l: '長さ', n: '数' };
const R2D = 180 / Math.PI;
const fmt = v => +v.toFixed(3);

function refreshProps() {
  const el = $('#props');
  if (!selected) { el.innerHTML = '<p class="muted">オブジェクトを選んでください</p>'; return; }
  const o = selected, u = o.userData;
  const xyz = (key) => `<div class="xyz">${[0, 1, 2].map(i => `<input type="number" step="0.1" data-t="${key}" data-i="${i}">`).join('')}</div>`;
  el.innerHTML = `
    <div class="prop-group"><h4>オブジェクト</h4>
      <div class="row"><label>名前</label><input id="pName"></div>
      <div class="row"><label>種類</label><span>${PARTS[u.type].label}</span></div>
      ${u.text !== undefined ? `<div class="row"><label>文字</label><input id="pText"></div>
      <div class="row"><label>文字色</label><input type="color" id="pTextColor" value="${u.textColor}"></div>` : ''}</div>
    <div class="prop-group"><h4>トランスフォーム</h4>
      <div class="row"><label>位置</label>${xyz('pos')}</div>
      <div class="row"><label>回転°</label>${xyz('rot')}</div>
      <div class="row"><label>拡大</label>${xyz('scl')}</div></div>
    <div class="prop-group"><h4>形状</h4>
      ${Object.keys(u.params).map(k => `<div class="row"><label>${PARAM_LABEL[k] || k}</label><input type="number" step="0.05" data-p="${k}" value="${u.params[k]}"></div>`).join('')}</div>
    <div class="prop-group"><h4>マテリアル</h4>
      <div class="row"><label>色</label><input type="color" id="pColor" value="${u.color}"></div>
      <div class="swatches">${COLORS.map(c => `<span style="background:${c}" data-c="${c}"></span>`).join('')}</div>
      ${o.isMesh ? `
      <div class="row" style="margin-top:6px"><label>金属感</label><input type="range" min="0" max="1" step="0.05" id="pMetal" value="${o.material.metalness}"></div>
      <div class="row"><label>粗さ</label><input type="range" min="0" max="1" step="0.05" id="pRough" value="${o.material.roughness}"></div>
      <div class="row"><label>不透明</label><input type="range" min="0.05" max="1" step="0.05" id="pOpac" value="${o.material.opacity}"></div>
      <div class="row"><label>画像</label><button id="pTex">画像を貼る</button>${u.tex ? '<button id="pTexDel">外す</button>' : ''}</div>` : ''}
    </div>`;
  refreshPropsValues();
  const nm = $('#pName'); nm.value = o.name;
  if ($('#pText')) {
    $('#pText').value = u.text;
    const reText = () => { commit(() => { selected = rebuild(selected); }); select(selected); };
    $('#pText').onchange = e => { u.text = e.target.value.slice(0, 30); reText(); };
    $('#pTextColor').onchange = e => { u.textColor = e.target.value; reText(); };
  }
  nm.onfocus = beginEdit; nm.oninput = () => { o.name = nm.value; }; nm.onchange = () => { endEdit(); refreshOutliner(); };
  el.querySelectorAll('[data-t]').forEach(inp => {
    inp.onfocus = beginEdit;
    inp.oninput = () => {
      const v = parseFloat(inp.value); if (isNaN(v)) return; const i = +inp.dataset.i;
      if (inp.dataset.t === 'pos') o.position.setComponent(i, v);
      else if (inp.dataset.t === 'scl') o.scale.setComponent(i, v);
      else o.rotation[['x', 'y', 'z'][i]] = v / R2D;
    };
    inp.onchange = endEdit;
  });
  el.querySelectorAll('[data-p]').forEach(inp => {
    inp.onchange = () => {
      const v = parseFloat(inp.value); if (isNaN(v) || v <= 0) return;
      commit(() => { selected.userData.params[inp.dataset.p] = (inp.dataset.p === 'seg' || inp.dataset.p === 'n') ? Math.round(v) : v;
        const n = rebuild(selected); selected = n; });
      select(selected);
    };
  });
  const setColor = c => commit(() => {
    u.color = c;
    if (u.text !== undefined) { selected = rebuild(selected); setTimeout(() => select(selected)); return; }
    o.traverse(m => { if (m.isMesh && (o.isMesh || m.material.color.getHexString() !== '555555')) {
      m.material.color.set(c); if (u.type === 'light') m.material.emissive.set(c); } });
    refreshOutliner(); $('#pColor').value = c;
  });
  $('#pColor').oninput = e => setColor(e.target.value);
  el.querySelectorAll('[data-c]').forEach(s => s.onclick = () => setColor(s.dataset.c));
  if (o.isMesh) {
    const bindRange = (id, key) => { const r = $(id); r.onpointerdown = beginEdit; r.onchange = endEdit;
      r.oninput = () => { const v = +r.value; o.material[key] = v; u[key] = v;
        if (key === 'opacity') { o.material.transparent = v < 1; o.material.needsUpdate = true; } }; };
    $('#pTex').onclick = () => openFile('texture');
    if ($('#pTexDel')) $('#pTexDel').onclick = () => commit(() => {
      o.material.map?.dispose(); o.material.map = null; o.material.needsUpdate = true; delete u.tex; refreshProps(); });
    bindRange('#pMetal', 'metalness'); bindRange('#pRough', 'roughness'); bindRange('#pOpac', 'opacity');
  }
}
function refreshPropsValues() {
  if (!selected) return;
  const o = selected;
  document.querySelectorAll('#props [data-t]').forEach(inp => {
    if (document.activeElement === inp) return;
    const i = +inp.dataset.i;
    inp.value = inp.dataset.t === 'pos' ? fmt(o.position.getComponent(i))
      : inp.dataset.t === 'scl' ? fmt(o.scale.getComponent(i)) : fmt(o.rotation[['x', 'y', 'z'][i]] * R2D);
  });
}

// ---------- メニュー ----------
const MENUS = {
  file: [['新規', () => { if (confirm('今のモデルを消して新規作成しますか？')) commit(() => loadScene({ objects: [] })); }],
    ['開く (.json)', () => openFile('open'), 'Ctrl+O'],
    ['保存 (.json)', saveFile, 'Ctrl+S'], '-',
    ['読み込み: 3Dモデル (obj/glb/gltf/stl)', () => openFile('import')],
    ['読み込み: 下絵画像 (png/jpg/webp)', () => openFile('image')],
    ['読み込み: 選択に画像を貼る', () => openFile('texture')], '-',
    ['互換書き出し（Unity / Blender…）', () => openExportDialog(root, download, toast), 'Ctrl+E'],
    ['書き出し: GLB', () => exportGLTF(true)], ['書き出し: glTF', () => exportGLTF(false)],
    ['書き出し: OBJ', exportOBJ], ['書き出し: STL', exportSTL], ['書き出し: PLY', exportPLY], '-',
    ['画像: PNG', () => screenshot('png')], ['画像: JPEG', () => screenshot('jpeg')], ['画像: WebP', () => screenshot('webp')],
    ['画像: PNG（背景透過）', () => screenshot('png', true)]],
  edit: [['元に戻す', undo, 'Ctrl+Z'], ['やり直し', redo, 'Ctrl+Y'], '-',
    ['複製', () => duplicate(), 'Ctrl+D'], ['ミラー複製 (X)', () => duplicate(true)], ['削除', removeSel, 'Del'], '-',
    ['原点に移動', () => selected && commit(() => { selected.position.set(0, selected.position.y, 0); refreshPropsValues(); })],
    ['回転をリセット', () => selected && commit(() => { selected.rotation.set(0, 0, 0); refreshPropsValues(); })]],
  add: [...Object.entries(PARTS).filter(([, d]) => d.cat !== '-').map(([k, d]) => [`${d.cat}: ${d.label}`, () => addPart(k)]), '-',
    ['テンプレート: 先頭車', () => insertTemplate('lead')], ['テンプレート: 中間車', () => insertTemplate('mid')],
    ['テンプレート: 内装セット', () => insertTemplate('interior')]],
  view: [['全体を表示', fitView, 'F'], ['選択を注視', focusSel, '.'], '-',
    ['断面: なし', () => setClip(0)], ['断面: 側面を切る', () => setClip(1)], ['断面: 屋根を切る', () => setClip(2)], '-',
    ['グリッド 表示切替', () => grid.visible = axes.visible = !grid.visible],
    ['線路 表示切替', () => railGroup.visible = !railGroup.visible],
    ['MCP 接続のしかた', () => window.MBShowMcpGuide?.()],
    ['背景 明/暗', () => scene.background.set(scene.background.getHex() === 0x2a2d32 ? 0xdfe3e8 : 0x2a2d32)]],
};
const dd = $('#dropdown');
document.querySelectorAll('[data-menu]').forEach(b => b.onclick = e => {
  e.stopPropagation();
  const r = b.getBoundingClientRect();
  dd.innerHTML = '';
  for (const it of MENUS[b.dataset.menu]) {
    if (it === '-') { dd.appendChild(document.createElement('hr')); continue; }
    const x = document.createElement('button');
    x.innerHTML = `<span>${it[0]}</span>${it[2] ? `<kbd>${it[2]}</kbd>` : ''}`;
    x.onclick = () => { dd.classList.add('hidden'); it[1](); };
    dd.appendChild(x);
  }
  dd.style.left = Math.min(r.left, innerWidth - 210) + 'px'; dd.style.top = r.bottom + 2 + 'px';
  dd.style.maxHeight = (innerHeight - r.bottom - 10) + 'px'; dd.style.overflowY = 'auto';
  dd.classList.remove('hidden');
});
addEventListener('click', () => dd.classList.add('hidden'));

// ---------- ファイル ----------
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function saveFile() { download(new Blob([JSON.stringify(serialize(), null, 1)], { type: 'application/json' }), 'train.mbench.json'); toast('保存しました'); }
// ファイル入力の用途: open / import / image / texture / any（拡張子で自動判定）
let fileMode = 'any';
const ACCEPT = { open: '.json,.mbench', import: '.obj,.mtl,.glb,.gltf,.stl,image/*', image: 'image/*', texture: 'image/*',
  any: '.json,.mbench,.obj,.mtl,.glb,.gltf,.stl,image/*' };
function openFile(m) {
  if (m === 'texture' && !selected?.isMesh) return toast('画像を貼る単体パーツを選んでください');
  fileMode = m; const fi = $('#fileInput'); fi.accept = ACCEPT[m]; fi.click();
}
const readURL = f => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
const isImage = f => /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name);
async function handleFile(f, m = 'any') {
  const ext = f.name.split('.').pop().toLowerCase();
  try {
    if (isImage(f)) {
      const url = await readURL(f);
      if (m === 'texture' && selected?.isMesh) { const o = selected; commit(() => { o.material.color.set('#ffffff'); o.userData.color = '#ffffff'; applyTexture(o, url); }); refreshProps(); refreshOutliner(); toast('画像を貼りました'); return; }
      await addImagePlane(url, f.name); return;
    }
    if (ext === 'json' || ext === 'mbench') { const d = JSON.parse(await f.text()); commit(() => loadScene(d)); fitView(); toast('開きました'); return; }
    let obj3d;
    if (ext === 'obj') obj3d = new OBJLoader().parse(await f.text());
    else if (ext === 'stl') obj3d = new THREE.Mesh(new STLLoader().parse(await f.arrayBuffer()));
    else if (ext === 'glb' || ext === 'gltf') obj3d = (await new GLTFLoader().parseAsync(ext === 'glb' ? await f.arrayBuffer() : await f.text(), '')).scene;
    else return toast('この形式には対応していません: .' + ext);
    importObject3D(obj3d, f.name.replace(/\.[^.]+$/, ''));
  } catch (err) { console.error(err); toast('読み込みに失敗しました'); }
}
// 複数ファイル: OBJ+MTL(+テクスチャ) の組は一緒に読む
async function handleFiles(list, m) {
  const files = [...list];
  const objs = files.filter(f => /\.obj$/i.test(f.name)), mtls = files.filter(f => /\.mtl$/i.test(f.name));
  if (objs.length && mtls.length) {
    for (const f of objs) await loadObjWithMtl(f, mtls, files);
    return;
  }
  for (const f of files) if (!/\.mtl$/i.test(f.name)) await handleFile(f, m);
}
async function loadObjWithMtl(objFile, mtls, all) {
  try {
    // テクスチャはファイル名で一緒に選んだ画像を参照させる
    const urls = new Map(all.map(f => [f.name.toLowerCase(), URL.createObjectURL(f)]));
    const mgr = new THREE.LoadingManager();
    mgr.setURLModifier(u => urls.get(decodeURIComponent(u).split(/[\\/]/).pop().toLowerCase()) || u);
    const text = await objFile.text();
    const want = (text.match(/^mtllib\s+(.+)$/m)?.[1] || '').trim().toLowerCase();
    const mf = mtls.find(f => f.name.toLowerCase() === want) || mtls[0];
    const mc = new MTLLoader(mgr).parse(await mf.text(), '');
    mc.preload();
    const obj3d = new OBJLoader(mgr).setMaterials(mc).parse(text);
    await new Promise(r => setTimeout(r, 300));
    importObject3D(obj3d, objFile.name.replace(/\.[^.]+$/, ''), true);
  } catch (err) { console.error(err); toast('OBJ+MTL の読み込みに失敗しました'); }
}
$('#fileInput').onchange = async e => {
  await handleFiles(e.target.files, fileMode);
  e.target.value = '';
};
// ドラッグ＆ドロップでも読み込み
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => { e.preventDefault(); await handleFiles(e.dataTransfer.files, 'any'); });

// 外部モデルをメッシュごとに imported パーツへ変換（位置・色を保つ）
function importObject3D(obj3d, baseName, keepTex = false) {
  obj3d.updateMatrixWorld(true);
  const meshes = []; obj3d.traverse(c => { if (c.isMesh) meshes.push(c); });
  if (!meshes.length) return toast('メッシュが見つかりませんでした');
  const added = [];
  commit(() => {
    for (const [i, m] of meshes.entries()) {
      const g = m.geometry.clone(); g.applyMatrix4(m.matrixWorld);
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.normal) g.computeVertexNormals();
      const mm = Array.isArray(m.material) ? m.material[0] : m.material;
      const color = mm?.color ? '#' + mm.color.getHexString() : '#c0c4c8';
      const nm = m.name && meshes.length > 1 ? m.name.split('/').pop() : (meshes.length > 1 ? `${baseName} ${i + 1}` : baseName);
      const o = createObject({ type: 'imported', name: nm, color, geo: g.toJSON(),
        metalness: mm?.metalness, roughness: mm?.roughness, opacity: mm?.opacity < 1 ? mm.opacity : undefined });
      // テクスチャは dataURL に変換して保存できる形にする
      const img = mm?.map?.image;
      if (img && (img.width || img.naturalWidth)) {
        try { const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
          cv.getContext('2d').drawImage(img, 0, 0); applyTexture(o, cv.toDataURL('image/png')); } catch {}
      }
      root.add(o); added.push(o);
    }
  });
  select(added[0]); refreshOutliner(); fitView(); toast(`${meshes.length} 個のメッシュを読み込みました`);
}
// 下絵（画像板）を追加。縦横比は画像に合わせる
async function addImagePlane(url, name) {
  const img = new Image(); img.src = url; await img.decode();
  const h = 3, w = +(h * img.width / img.height).toFixed(3);
  commit(() => {
    const o = createObject({ type: 'image', name: '下絵 ' + name, params: { w, h }, color: '#ffffff', tex: url, pos: [0, h / 2, -3] });
    root.add(o); select(o);
  });
  refreshOutliner(); toast('下絵を追加しました');
}
function exportGLTF(binary) {
  tc.detach();
  new GLTFExporter().parse(root, res => {
    download(binary ? new Blob([res], { type: 'model/gltf-binary' }) : new Blob([JSON.stringify(res)], { type: 'model/gltf+json' }),
      binary ? 'train.glb' : 'train.gltf');
    select(selected);
  }, err => toast('書き出し失敗: ' + err), { binary, onlyVisible: true });
}
function exportOBJ() { download(new Blob([new OBJExporter().parse(root)], { type: 'text/plain' }), 'train.obj'); }
function exportSTL() { download(new Blob([new STLExporter().parse(root, { binary: true })], { type: 'model/stl' }), 'train.stl'); }
function exportPLY() { new PLYExporter().parse(root, r => download(new Blob([r], { type: 'application/octet-stream' }), 'train.ply'), { binary: true }); }
function screenshot(fmt = 'png', transparent = false) {
  tc.detach();
  const bg = scene.background, gv = grid.visible, rv = railGroup.visible;
  if (transparent) { scene.background = null; grid.visible = axes.visible = railGroup.visible = false; renderer.setClearColor(0, 0); }
  renderer.render(scene, camera);
  renderer.domElement.toBlob(b => {
    download(b, 'train.' + (fmt === 'jpeg' ? 'jpg' : fmt));
    scene.background = bg; grid.visible = axes.visible = gv; railGroup.visible = rv; select(selected);
  }, 'image/' + fmt, .92);
}

// ---------- 断面表示 ----------
let clipMode = 0;
function setClip(m) {
  clipMode = m; CLIP.length = 0;
  if (m === 1) CLIP.push(new THREE.Plane(new THREE.Vector3(0, 0, -1), 0));        // 手前(+Z)側を切る
  if (m === 2) CLIP.push(new THREE.Plane(new THREE.Vector3(0, -1, 0), 3.6));      // 高さ3.6m より上を切る
  root.traverse(c => { if (c.isMesh) c.material.needsUpdate = true; });
  const b = $('#btnClip'); b.textContent = ['断面', '断面:側', '断面:上'][m]; b.classList.toggle('active', m > 0);
}

// ---------- 視点 ----------
function fitView() {
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) box.set(new THREE.Vector3(-3, 0, -3), new THREE.Vector3(3, 3, 3));
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()).length();
  orbit.target.copy(c);
  const dir = camera.position.clone().sub(c).normalize();
  camera.position.copy(c).addScaledVector(dir, s * 1.1);
  if (camera.isOrthographicCamera) { camera.zoom = 10 / s * 1.6; camera.updateProjectionMatrix(); }
}
function focusSel() {
  if (!selected) return fitView();
  const c = new THREE.Box3().setFromObject(selected).getCenter(new THREE.Vector3());
  camera.position.add(c.clone().sub(orbit.target)); orbit.target.copy(c);
}
function setView(v) {
  const t = orbit.target.clone();
  if (v === 'persp') { switchCam(persp); persp.position.copy(t).add(new THREE.Vector3(14, 8, 14)); }
  else {
    switchCam(ortho);
    const off = { front: [-50, 0, 0], side: [0, 0, 50], top: [0, 50, 0.001] }[v];
    ortho.position.copy(t).add(new THREE.Vector3(...off));
  }
  orbit.update();
}
function switchCam(c) {
  camera = c; orbit.object = c; tc.camera = c; resize();
}
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => setView(b.dataset.view));

// ---------- ツールバー ----------
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
let snapOn = false;
$('#btnSnap').onclick = e => {
  snapOn = !snapOn; e.target.classList.toggle('active', snapOn);
  tc.setTranslationSnap(snapOn ? .1 : null); tc.setRotationSnap(snapOn ? Math.PI / 12 : null); tc.setScaleSnap(snapOn ? .1 : null);
  toast(snapOn ? '吸着 ON（0.1 / 15°）' : '吸着 OFF');
};
$('#btnSpace').onclick = e => { tc.setSpace(tc.space === 'world' ? 'local' : 'world'); e.target.textContent = tc.space === 'world' ? 'World' : 'Local'; };
$('#btnDup').onclick = () => duplicate();
$('#btnMirror').onclick = () => duplicate(true);
$('#btnDel').onclick = removeSel;
$('#btnClip').onclick = () => setClip((clipMode + 1) % 3);
$('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo;

addEventListener('keydown', e => {
  if (e.target.matches('input')) return;
  const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  if (c && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (c && k === 'y') { e.preventDefault(); redo(); }
  else if (c && k === 'd') { e.preventDefault(); duplicate(); }
  else if (c && k === 's') { e.preventDefault(); saveFile(); }
  else if (c && k === 'e') { e.preventDefault(); openExportDialog(root, download, toast); }
  else if (c && k === 'o') { e.preventDefault(); openFile('open'); }
  else if (c) return;
  else if (k === 'delete' || k === 'backspace' || k === 'x') removeSel();
  else if (k === 'q') setMode('select');
  else if (k === 'g' || k === 'w') setMode('translate');
  else if (k === 'r' || k === 'e') setMode('rotate');
  else if (k === 's') setMode('scale');
  else if (k === 'f') fitView();
  else if (k === 'c') setClip((clipMode + 1) % 3);
  else if (k === '.') focusSel();
  else if (k === 'escape') select(null);
  else if (k === '1') setView('front'); else if (k === '3') setView('side');
  else if (k === '7') setView('top'); else if (k === '5') setView('persp');
});

// ---------- スマホのタブ ----------
function closeMobilePanels() {
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('open'));
  document.querySelectorAll('#mobileTabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === 'none'));
}
document.querySelectorAll('#mobileTabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('open', p.id === b.dataset.tab));
  document.querySelectorAll('#mobileTabs button').forEach(x => x.classList.toggle('active', x === b));
});

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1600); }

// ---------- 描画ループ ----------
function resize() {
  const w = vpEl.clientWidth, h = vpEl.clientHeight;
  renderer.setSize(w, h);
  persp.aspect = w / h; persp.updateProjectionMatrix();
  const a = w / h, s = 10; Object.assign(ortho, { left: -s * a, right: s * a, top: s, bottom: -s }); ortho.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(vpEl);
resize();
renderer.setAnimationLoop(() => { orbit.update(); renderer.render(scene, camera); });

// ---------- 起動 ----------
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY));
  if (saved?.objects?.length) loadScene(saved); else { for (const d of templateCar(true)) root.add(createObject(d)); refreshOutliner(); }
} catch { refreshOutliner(); }
fitView();
// ---------- AI 連携 ----------
// AI に渡すシーンの要約（数値は丸める・重いデータは除く）
function aiScene() {
  const r = v => Math.round(v * 100) / 100;
  return root.children.map(o => ({ id: o.userData.id, type: o.userData.type, name: o.name, params: o.userData.type === 'imported' ? undefined : o.userData.params,
    color: o.userData.color, pos: o.position.toArray().map(r), rot: [o.rotation.x, o.rotation.y, o.rotation.z].map(v => r(v * R2D)),
    scl: o.scale.toArray().map(r), visible: o.visible ? undefined : false }));
}
function aiCatalog() {
  return Object.fromEntries(Object.entries(PARTS).filter(([, d]) => d.cat !== '-').map(([k, d]) => [k, { label: d.label, params: d.params, ...(d.text ? { text: d.text, textColor: d.textColor } : {}) }]));
}
const num3 = a => Array.isArray(a) && a.length === 3 && a.every(v => Number.isFinite(+v)) ? a.map(Number) : null;
const hex = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : null;
const cleanParams = (type, p) => {
  if (!p || typeof p !== 'object') return {};
  const def = PARTS[type]?.params || {}, out = {};
  for (const k of Object.keys(def)) if (Number.isFinite(+p[k]) && +p[k] > 0) out[k] = +p[k];
  return out;
};
// AI の操作を1回の「元に戻す」単位で適用する
function applyAiOps(ops) {
  const st = { add: 0, update: 0, delete: 0 }; let last = null;
  commit(() => {
    select(null);
    for (const op of ops || []) {
      try {
        if (op.op === 'clear') { while (root.children.length) disposeObj(root.children[0]); st.delete++; }
        else if (op.op === 'add' && PARTS[op.type] && op.type !== 'imported') {
          const rot = num3(op.rot);
          const o = createObject({ type: op.type, name: typeof op.name === 'string' ? op.name.slice(0, 60) : undefined,
            params: cleanParams(op.type, op.params), color: hex(op.color) || undefined, pos: num3(op.pos) || [0, 0, 0],
            rot: rot ? rot.map(v => v / R2D) : undefined, scl: num3(op.scl) || undefined,
            text: typeof op.text === 'string' ? op.text.slice(0, 30) : undefined, textColor: hex(op.textColor) || undefined });
          root.add(o); last = o; st.add++;
        } else if (op.op === 'update' || op.op === 'delete') {
          let o = root.children.find(c => c.userData.id === +op.id); if (!o) continue;
          if (op.op === 'delete') { disposeObj(o); st.delete++; continue; }
          if (typeof op.name === 'string') o.name = op.name.slice(0, 60);
          const p = num3(op.pos), r = num3(op.rot), sc = num3(op.scl);
          if (p) o.position.fromArray(p); if (r) o.rotation.set(...r.map(v => v / R2D)); if (sc) o.scale.fromArray(sc);
          if (typeof op.visible === 'boolean') o.visible = op.visible;
          const u = o.userData; let rb = false;
          if (op.params && u.type !== 'imported') { Object.assign(u.params, cleanParams(u.type, op.params)); rb = true; }
          if (hex(op.color)) { u.color = hex(op.color); rb = true; }
          if (u.text !== undefined && typeof op.text === 'string') { u.text = op.text.slice(0, 30); rb = true; }
          if (u.text !== undefined && hex(op.textColor)) { u.textColor = hex(op.textColor); rb = true; }
          for (const k of ['metalness', 'roughness', 'opacity']) if (Number.isFinite(+op[k]) && op[k] !== undefined && op[k] !== null) { u[k] = Math.min(1, Math.max(0, +op[k])); rb = true; }
          if (rb) o = rebuild(o);
          last = o; st.update++;
        }
      } catch (e) { console.warn('AI 操作をスキップ', op, e); }
    }
  });
  if (last && root.children.includes(last)) select(last); else refreshOutliner();
  return st;
}
window.MB = { setView, selectById: id => select(root.children.find(o => o.userData.id === +id) || null),
  loadJson: d => { commit(() => loadScene(d)); fitView(); },
  screenshot: () => { tc.detach(); renderer.render(scene, camera); const u = renderer.domElement.toDataURL('image/png'); select(selected); return u; },
  railGroup, orbit, tc, getCamera: () => camera, deselect: () => select(null), scene, root, serialize, aiScene, aiCatalog, applyAiOps, undo, getSelectedId: () => selected?.userData.id ?? null, fitView };
