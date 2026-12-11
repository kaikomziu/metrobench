// Unity / Blender などとの互換書き出し
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { PLYExporter } from 'three/addons/exporters/PLYExporter.js';

// 種類 → 英語名（他ツールで文字化けしにくい名前用）
const EN = { box: 'Box', rbox: 'RoundBox', cylinder: 'Cylinder', sphere: 'Sphere', wedge: 'Wedge', body: 'Body',
  nose: 'Nose', roof: 'Roof', window: 'Window', door: 'Door', stripe: 'Stripe', bogie: 'Bogie', wheel: 'Wheel',
  panto: 'Pantograph', light: 'Headlight', aircon: 'AirConditioner', coupler: 'Coupler', floor: 'Floor',
  longseat: 'LongSeat', crossseat: 'CrossSeat', strap: 'Strap', pole: 'Pole', rack: 'Rack', partition: 'Partition',
  clight: 'CeilingLight', cab: 'Cab', imported: 'Imported', image: 'ImagePlane' };
// 階層グループ
const GROUP = { body: 'Exterior', nose: 'Exterior', roof: 'Exterior', window: 'Exterior', door: 'Exterior',
  stripe: 'Exterior', light: 'Exterior', aircon: 'Roof', panto: 'Roof', bogie: 'Underfloor', wheel: 'Underfloor',
  coupler: 'Underfloor', floor: 'Interior', longseat: 'Interior', crossseat: 'Interior', strap: 'Interior',
  pole: 'Interior', rack: 'Interior', partition: 'Interior', clight: 'Interior', cab: 'Interior', image: 'Reference' };
const GROUP_JA = { Exterior: '外装', Roof: '屋上', Underfloor: '床下', Interior: '内装', Reference: '下絵', Other: 'その他' };

export const PRESETS = {
  unity:   { label: 'Unity', format: 'objzip', scale: 1, up: 'y', names: 'en', groups: true, merge: false, note: 'OBJ+MTL+テクスチャの zip。Assets にドラッグするだけで色付きで入ります（glTFast を入れているなら GLB も可）。1単位=1m。' },
  blender: { label: 'Blender', format: 'glb', scale: 1, up: 'y', names: 'ja', groups: true, merge: false, note: 'GLB。ファイル→インポート→glTF 2.0。軸は自動で Z-up に変換され、マテリアル・階層・名前がそのまま入ります。' },
  unreal:  { label: 'Unreal', format: 'glb', scale: 1, up: 'y', names: 'en', groups: true, merge: false, note: 'GLB（UE5 は glTF を標準で読めます）。名前は英語。' },
  print:   { label: '3Dプリント', format: 'stl', scale: 1000, up: 'z', names: 'en', groups: false, merge: true, note: 'STL（mm 単位・Z-up）。スケールは模型サイズに合わせて変えてください（例 1/150 なら 6.667）。' },
  custom:  { label: 'カスタム', format: 'glb', scale: 1, up: 'y', names: 'ja', groups: true, merge: false, note: '自由に設定できます。' },
};
const FORMATS = { glb: 'GLB（glTF バイナリ）', gltf: 'glTF（JSON）', objzip: 'OBJ + MTL + テクスチャ（zip）', obj: 'OBJ のみ',
  stl: 'STL', ply: 'PLY' };

// ---------- 書き出し用シーンを組み立てる ----------
function matKey(m) {
  return [m.color.getHexString(), m.metalness.toFixed(2), m.roughness.toFixed(2), m.opacity.toFixed(2),
    m.emissive.getHexString(), m.map?.image?.src?.length ?? 0, m.map?.image?.src?.slice(-40) ?? ''].join('|');
}
export function buildExportScene(root, o) {
  const out = new THREE.Group(); out.name = 'MetroBench_Train';
  const mats = new Map(); const used = {}; let mi = 0;
  const shared = m => {
    const k = matKey(m);
    if (!mats.has(k)) {
      const n = m.clone(); n.clippingPlanes = null; n.side = THREE.DoubleSide;
      n.name = `MB_${m.map ? 'Tex' : m.color.getHexString().toUpperCase()}_${mi++}`;
      mats.set(k, n);
    }
    return mats.get(k);
  };
  const groups = {};
  const parentFor = type => {
    if (!o.groups) return out;
    const g = GROUP[type] || 'Other';
    if (!groups[g]) { groups[g] = new THREE.Group(); groups[g].name = o.names === 'en' ? g : GROUP_JA[g]; out.add(groups[g]); }
    return groups[g];
  };
  for (const src of root.children) {
    if (!src.visible && !o.hidden) continue;
    const u = src.userData;
    const base = o.names === 'en' ? (EN[u.type] || 'Part') : src.name;
    used[base] = (used[base] || 0) + 1;
    const name = used[base] > 1 || o.names === 'en' ? `${base}_${String(used[base]).padStart(2, '0')}` : base;
    const c = src.clone(true);
    c.name = name;
    c.traverse(n => {
      if (n.isMesh) { n.material = shared(n.material); n.geometry = n.geometry.clone(); }
      if (n !== c && !n.name) n.name = name + '_part';
    });
    parentFor(u.type).add(c);
  }
  // 全部を1つに結合（3Dプリント向け）
  let result = out;
  if (o.merge) result = mergeAll(out);
  // 単位と軸の変換（ラッパーで焼き込む）
  const wrap = new THREE.Group(); wrap.name = 'Root';
  wrap.add(result);
  if (o.up === 'z') wrap.rotation.x = Math.PI / 2;
  wrap.scale.setScalar(o.scale);
  wrap.updateMatrixWorld(true);
  // glTF 用：変換をメッシュに焼き込んで Root を素の状態にする
  if (o.scale !== 1 || o.up === 'z') bake(wrap);
  return { scene: wrap, materials: [...mats.values()] };
}
function bake(wrap) {
  const m = wrap.matrix.clone();
  for (const ch of [...wrap.children]) {
    ch.applyMatrix4(m);
  }
  wrap.position.set(0, 0, 0); wrap.rotation.set(0, 0, 0); wrap.scale.set(1, 1, 1);
  wrap.updateMatrixWorld(true);
}
function mergeAll(group) {
  group.updateMatrixWorld(true);
  const pos = [], nor = [];
  group.traverse(n => {
    if (!n.isMesh) return;
    const g = n.geometry.index ? n.geometry.toNonIndexed() : n.geometry.clone();
    g.applyMatrix4(n.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ name: 'MB_Merged' })); m.name = 'Train';
  return m;
}

// ---------- OBJ + MTL ----------
function safe(s) { return s.replace(/[\s#]/g, '_'); }
export function writeOBJ(scene, mtlName) {
  scene.updateMatrixWorld(true);
  const L = ['# MetroBench export', '# units: meters (scale applied), Y-up unless converted'];
  if (mtlName) L.push(`mtllib ${mtlName}`);
  let vo = 1, to = 1, no = 1;
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  scene.traverse(n => {
    if (!n.isMesh) return;
    const g = n.geometry, p = g.attributes.position, nr = g.attributes.normal, uv = g.attributes.uv;
    nm.getNormalMatrix(n.matrixWorld);
    // 親の名前をつなげて Unity/Blender 側で分かるように
    const path = []; let q = n; while (q && q !== scene) { path.unshift(q.name); q = q.parent; }
    L.push(`o ${safe(path.filter(Boolean).join('/'))}`);
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(n.matrixWorld); L.push(`v ${v.x.toFixed(5)} ${v.y.toFixed(5)} ${v.z.toFixed(5)}`); }
    if (uv) for (let i = 0; i < uv.count; i++) L.push(`vt ${uv.getX(i).toFixed(5)} ${uv.getY(i).toFixed(5)}`);
    if (nr) for (let i = 0; i < nr.count; i++) { v.fromBufferAttribute(nr, i).applyMatrix3(nm).normalize(); L.push(`vn ${v.x.toFixed(4)} ${v.y.toFixed(4)} ${v.z.toFixed(4)}`); }
    if (mtlName) L.push(`usemtl ${safe(n.material.name)}`);
    const idx = g.index ? g.index.array : null, cnt = idx ? idx.length : p.count;
    const f = i => { const k = (idx ? idx[i] : i); return `${vo + k}/${uv ? to + k : ''}/${nr ? no + k : ''}`; };
    for (let i = 0; i < cnt; i += 3) L.push(`f ${f(i)} ${f(i + 1)} ${f(i + 2)}`);
    vo += p.count; if (uv) to += uv.count; if (nr) no += nr.count;
  });
  return L.join('\n');
}
export function writeMTL(materials) {
  const L = ['# MetroBench materials'], files = [];
  for (const m of materials) {
    const c = m.color, n = safe(m.name);
    L.push('', `newmtl ${n}`, `Kd ${c.r.toFixed(4)} ${c.g.toFixed(4)} ${c.b.toFixed(4)}`,
      `Ka 0 0 0`, `Ks ${(m.metalness * .5).toFixed(3)} ${(m.metalness * .5).toFixed(3)} ${(m.metalness * .5).toFixed(3)}`,
      `Ns ${Math.round((1 - m.roughness) * 500)}`, `d ${m.opacity.toFixed(3)}`, `illum 2`);
    if (m.emissive.getHex()) L.push(`Ke ${m.emissive.r.toFixed(3)} ${m.emissive.g.toFixed(3)} ${m.emissive.b.toFixed(3)}`);
    // PBR 拡張（Blender 4 は読める）
    L.push(`Pm ${m.metalness.toFixed(3)}`, `Pr ${m.roughness.toFixed(3)}`);
    const src = m.map?.image?.src;
    if (src?.startsWith('data:')) {
      const ext = src.slice(11, src.indexOf(';')).replace('jpeg', 'jpg');
      const file = `${n}.${ext}`; L.push(`map_Kd ${file}`); files.push({ name: file, data: dataURLBytes(src) });
    }
  }
  return { text: L.join('\n'), files };
}
function dataURLBytes(u) { const b = atob(u.split(',')[1]); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }

// ---------- 最小 ZIP（無圧縮）----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = d => { let c = ~0; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
export function makeZip(entries) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  for (const e of entries) {
    const name = enc.encode(e.name), data = typeof e.data === 'string' ? enc.encode(e.data) : e.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(h, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(c, name);
    off += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, x) => s + x.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

// ---------- 書き出し本体 ----------
export async function runExport(root, o, download) {
  const { scene, materials } = buildExportScene(root, o);
  const base = (o.filename || 'train').replace(/[\\/:*?"<>|]/g, '_');
  if (o.format === 'glb' || o.format === 'gltf') {
    const res = await new GLTFExporter().parseAsync(scene, { binary: o.format === 'glb', onlyVisible: !o.hidden });
    download(o.format === 'glb' ? new Blob([res], { type: 'model/gltf-binary' }) : new Blob([JSON.stringify(res, null, 1)], { type: 'model/gltf+json' }), `${base}.${o.format}`);
  } else if (o.format === 'objzip') {
    const mtl = writeMTL(materials);
    download(makeZip([{ name: `${base}.obj`, data: writeOBJ(scene, `${base}.mtl`) }, { name: `${base}.mtl`, data: mtl.text }, ...mtl.files,
      { name: 'README.txt', data: README(o) }]), `${base}.zip`);
  } else if (o.format === 'obj') {
    download(new Blob([writeOBJ(scene, null)], { type: 'text/plain' }), `${base}.obj`);
  } else if (o.format === 'stl') {
    download(new Blob([new STLExporter().parse(scene, { binary: true })], { type: 'model/stl' }), `${base}.stl`);
  } else if (o.format === 'ply') {
    await new Promise(r => new PLYExporter().parse(scene, d => { download(new Blob([d]), `${base}.ply`); r(); }, { binary: true }));
  }
}
const README = o => `MetroBench で書き出したモデルです。
単位: 1 = ${o.scale === 1 ? '1 m' : (1 / o.scale) + ' m'}　上方向: ${o.up.toUpperCase()}

[Unity]
  zip を展開してフォルダごと Assets にドラッグ → .obj をシーンに置く。
  色が出ないときは .obj を選び Inspector の Materials → Material Creation Mode を "Import via MaterialDescription" に。
[Blender]
  ファイル → インポート → Wavefront (.obj)。前方 -Z / 上 Y（既定のまま）で OK。
`;

// ---------- ダイアログ ----------
export function openExportDialog(root, download, toast) {
  const saved = JSON.parse(localStorage.getItem('metrobench.export') || 'null');
  let o = { ...PRESETS.unity, preset: 'unity', hidden: false, filename: 'train', ...(saved || {}) };
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">
    <h3>互換書き出し</h3>
    <div class="presets">${Object.entries(PRESETS).map(([k, p]) => `<button data-p="${k}">${p.label}</button>`).join('')}</div>
    <p class="note" id="exNote"></p>
    <div class="row"><label>形式</label><select id="exFmt">${Object.entries(FORMATS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
    <div class="row"><label>ファイル名</label><input id="exName"></div>
    <div class="row"><label>スケール</label><input id="exScale" type="number" step="any"><span class="muted" style="white-space:nowrap">倍（1=m）</span></div>
    <div class="row"><label>上方向</label><select id="exUp"><option value="y">Y-up（Unity / glTF）</option><option value="z">Z-up（3Dプリント・CAD）</option></select></div>
    <div class="row"><label>名前</label><select id="exNames"><option value="ja">日本語（そのまま）</option><option value="en">英語（Body_01 など）</option></select></div>
    <div class="row"><label>階層</label><label class="chk"><input type="checkbox" id="exGroups"> 外装/内装/床下…でまとめる</label></div>
    <div class="row"><label>結合</label><label class="chk"><input type="checkbox" id="exMerge"> 1つのメッシュに結合</label></div>
    <div class="row"><label>非表示</label><label class="chk"><input type="checkbox" id="exHidden"> 非表示のパーツも含める</label></div>
    <div class="actions"><button id="exCancel">キャンセル</button><button id="exGo" class="active">書き出す</button></div>
  </div>`;
  document.body.appendChild(bg);
  const q = s => bg.querySelector(s);
  const paint = () => {
    bg.querySelectorAll('[data-p]').forEach(b => b.classList.toggle('active', b.dataset.p === o.preset));
    q('#exNote').textContent = PRESETS[o.preset].note;
    q('#exFmt').value = o.format; q('#exName').value = o.filename; q('#exScale').value = o.scale; q('#exUp').value = o.up;
    q('#exNames').value = o.names; q('#exGroups').checked = o.groups; q('#exMerge').checked = o.merge; q('#exHidden').checked = o.hidden;
  };
  bg.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { const { label, note, ...p } = PRESETS[b.dataset.p]; o = { ...o, ...p, preset: b.dataset.p }; paint(); });
  const read = () => Object.assign(o, { format: q('#exFmt').value, filename: q('#exName').value || 'train', scale: +q('#exScale').value || 1,
    up: q('#exUp').value, names: q('#exNames').value, groups: q('#exGroups').checked, merge: q('#exMerge').checked, hidden: q('#exHidden').checked });
  bg.querySelectorAll('select,input').forEach(el => el.onchange = () => { read(); if (o.preset !== 'custom') { o.preset = 'custom'; paint(); } });
  const close = () => bg.remove();
  q('#exCancel').onclick = close;
  bg.onclick = e => { if (e.target === bg) close(); };
  q('#exGo').onclick = async () => {
    read(); localStorage.setItem('metrobench.export', JSON.stringify(o));
    try { await runExport(root, o, download); toast('書き出しました'); close(); }
    catch (err) { console.error(err); toast('書き出しに失敗しました'); }
  };
  paint();
}
