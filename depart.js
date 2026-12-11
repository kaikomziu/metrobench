// 発車モード: 駅メロ → 放送 → ドアチャイム → 加速して走り出す
import * as THREE from 'three';

const $ = s => document.querySelector(s);
const MB = () => window.MB;
const SETTINGS_KEY = 'metrobench.depart';
let ac = null;
const audio = () => (ac ||= new (window.AudioContext || window.webkitAudioContext)());

// ---------- オリジナル駅メロ（このサイトのための自作フレーズ）----------
const N = n => { // 'C5' 'F#4' → 周波数
  const m = n.match(/^([A-G])(#?)(\d)$/); const i = 'C D EF G A B'.indexOf(m[1]) + (m[2] ? 1 : 0);
  return 440 * 2 ** ((i - 9) / 12 + (+m[3] - 4));
};
const MELODIES = [
  { id: 'asa', name: '朝のホーム', bpm: 132, notes: 'C5 E5 G5 C6 B5 G5 E5 G5 A5 F5 D5 B4 C5 - - -' },
  { id: 'soyo', name: 'そよかぜ', bpm: 120, notes: 'G5 A5 B5 D6 B5 A5 G5 E5 D5 E5 G5 A5 G5 - - -' },
  { id: 'kira', name: 'きらめき', bpm: 150, notes: 'E6 B5 G#5 E5 F#5 B5 E6 F#6 G#6 F#6 E6 B5 E6 - - -' },
  { id: 'yuu', name: '夕やけ通り', bpm: 104, notes: 'A4 C5 E5 A5 G5 E5 D5 C5 D5 E5 C5 A4 - - - -' },
  { id: 'kiteki', name: 'ちいさな汽笛', bpm: 140, notes: 'F5 A5 C6 A5 F5 C6 F6 - E6 C6 G5 C6 F5 - - -' },
  { id: 'mint', name: 'ミントの駅', bpm: 126, notes: 'D5 F#5 A5 D6 C#6 A5 F#5 A5 B5 G5 E5 C#5 D5 - - -' },
  { id: 'bell', name: '発車ベル（電子音）', bell: true },
];

function bellNote(t, f, dur, vol = .25) {
  const a = audio(), g = a.createGain(); g.connect(a.destination);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .005); g.gain.exponentialRampToValueAtTime(.0008, t + dur);
  // 鐘っぽい倍音
  for (const [mul, v] of [[1, 1], [2.0, .35], [3.01, .12], [4.2, .06]]) {
    const o = a.createOscillator(), og = a.createGain(); o.type = 'sine'; o.frequency.value = f * mul; og.gain.value = v;
    o.connect(og).connect(g); o.start(t); o.stop(t + dur + .05);
  }
}
// フレーズを1回分予約して長さ(秒)を返す
function scheduleMelody(m, t0) {
  const step = 60 / m.bpm / 2, notes = m.notes.split(' ');
  notes.forEach((n, i) => { if (n !== '-') bellNote(t0 + i * step, N(n), 1.4); });
  return notes.length * step;
}
function scheduleBell(t0, len) {
  const a = audio(), o = a.createOscillator(), g = a.createGain(), lfo = a.createOscillator(), lg = a.createGain();
  o.type = 'square'; o.frequency.value = 1050; lfo.frequency.value = 22; lg.gain.value = .06;
  g.gain.value = .07; lfo.connect(lg).connect(g.gain); o.connect(g).connect(a.destination);
  o.start(t0); lfo.start(t0); o.stop(t0 + len); lfo.stop(t0 + len);
  return len;
}

// ---------- 自分の音（IndexedDB に保存）----------
const idb = () => new Promise((res, rej) => {
  const r = indexedDB.open('metrobench', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('sounds', { keyPath: 'id' });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function dbAll() { const d = await idb(); return new Promise(r => { const q = d.transaction('sounds').objectStore('sounds').getAll(); q.onsuccess = () => r(q.result); }); }
async function dbPut(v) { const d = await idb(); return new Promise(r => { const t = d.transaction('sounds', 'readwrite'); t.objectStore('sounds').put(v); t.oncomplete = r; }); }
async function dbDel(id) { const d = await idb(); return new Promise(r => { const t = d.transaction('sounds', 'readwrite'); t.objectStore('sounds').delete(id); t.oncomplete = r; }); }
let userSounds = [];
const buffers = new Map();
async function userBuffer(s) {
  if (!buffers.has(s.id)) buffers.set(s.id, await audio().decodeAudioData(await s.blob.arrayBuffer()));
  return buffers.get(s.id);
}

// ---------- 設定 ----------
const st = { melody: 'asa', len: 8, voice: true, speed: 120, acc: 3, cam: 'follow',
  ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
const saveSt = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(st));

async function fillMelodies() {
  userSounds = await dbAll().catch(() => []);
  const sel = $('#dpMelody');
  sel.innerHTML = `<optgroup label="オリジナル">${MELODIES.map(m => `<option value="${m.id}">${m.name}</option>`).join('')}</optgroup>` +
    (userSounds.length ? `<optgroup label="自分の音">${userSounds.map(s => `<option value="${s.id}"></option>`).join('')}</optgroup>` : '');
  userSounds.forEach(s => { sel.querySelector(`option[value="${s.id}"]`).textContent = s.name; });
  if (![...sel.options].some(o => o.value === st.melody)) st.melody = 'asa';
  sel.value = st.melody;
  $('#dpRemove').classList.toggle('hidden', !st.melody.startsWith('u_'));
}

// 駅メロを鳴らす。終わる時刻(AudioContext 時間)を返す
let playing = [];
async function playMelody(lenSec) {
  const a = audio(); await a.resume();
  const t0 = a.currentTime + .05;
  if (st.melody.startsWith('u_')) {
    const s = userSounds.find(x => x.id === st.melody); if (!s) return t0;
    const buf = await userBuffer(s), src = a.createBufferSource(), g = a.createGain();
    src.buffer = buf; src.connect(g).connect(a.destination);
    const len = lenSec ? Math.min(lenSec, buf.duration) : buf.duration;
    g.gain.setValueAtTime(1, t0 + Math.max(0, len - .4)); g.gain.linearRampToValueAtTime(0, t0 + len);
    src.start(t0); src.stop(t0 + len); playing.push(src);
    return t0 + len;
  }
  const m = MELODIES.find(x => x.id === st.melody);
  if (m.bell) return t0 + scheduleBell(t0, lenSec || 4);
  let t = t0; do { t += scheduleMelody(m, t); } while (lenSec && t - t0 + .5 < lenSec);
  return t + .8;
}
function stopAudio() { playing.forEach(s => { try { s.stop(); } catch {} }); playing = []; if (ac) { ac.close(); ac = null; } }

function doorChime(t) { bellNote(t, N('B5'), 1.0, .3); bellNote(t + .45, N('G5'), 1.4, .3); return t + 1.6; }

// ---------- 走行 ----------
let env = null, run = null;
function buildEnv() {
  const { scene, root } = MB();
  const g = new THREE.Group(); g.name = 'departEnv';
  const box = new THREE.Box3().setFromObject(root);
  const halfW = Math.max(1.6, (box.isEmpty() ? 1.5 : Math.max(-box.min.z, box.max.z)) + .15);
  // ホーム（進行方向の後ろへ流れていく）
  const plat = new THREE.Mesh(new THREE.BoxGeometry(80, 1.1, 4), new THREE.MeshStandardMaterial({ color: 0x9a9a96 }));
  plat.position.set(0, .55, halfW + 2); plat.receiveShadow = true; g.add(plat);
  const line = new THREE.Mesh(new THREE.BoxGeometry(80, .01, .25), new THREE.MeshStandardMaterial({ color: 0xf2c200 }));
  line.position.set(0, 1.106, halfW + .8); g.add(line);
  // 架線柱
  const poles = [];
  const pm = new THREE.MeshStandardMaterial({ color: 0x777b80, metalness: .5 });
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Group();
    const a = new THREE.Mesh(new THREE.BoxGeometry(.25, 7, .25), pm); a.position.set(0, 3.5, -halfW - 1.2); p.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(.15, .15, halfW * 2 + 1.6), pm); b.position.set(0, 6.5, -.4); p.add(b);
    g.add(p); poles.push(p);
  }
  scene.add(g);
  return { g, plat, line, poles };
}
function wheels() {
  const list = [];
  MB().root.traverse(o => {
    if (!o.isMesh) return;
    const top = (() => { let q = o; while (q.parent && q.parent !== MB().root) q = q.parent; return q; })();
    const t = top.userData.type;
    if (t === 'wheel' || (t === 'bogie' && o.geometry.type === 'CylinderGeometry' && o.geometry.parameters.radiusTop > .2))
      list.push({ o, r: o.geometry.parameters.radiusTop, rot: o.rotation.clone(), local: t === 'bogie' });
  });
  return list;
}
// モーター音（速度で音程が上がる）
function motor() {
  const a = audio(), o = a.createOscillator(), o2 = a.createOscillator(), f = a.createBiquadFilter(), g = a.createGain();
  o.type = 'sawtooth'; o2.type = 'square'; f.type = 'bandpass'; f.Q.value = 3; g.gain.value = 0;
  o.connect(f); o2.connect(f); f.connect(g).connect(a.destination); o.start(); o2.start();
  return { set(v) { const kmh = v * 3.6;
      const step = kmh < 15 ? 300 + kmh * 40 : kmh < 50 ? 500 + (kmh - 15) * 25 : 1100 + (kmh - 50) * 8; // 段階的に変わる
      o.frequency.value = step; o2.frequency.value = step * .5 + 40; f.frequency.value = step * 1.2;
      g.gain.value = Math.min(.05, .012 + kmh / 2500) * (run?.phase === 'run' ? 1 : 0); },
    stop() { try { o.stop(); o2.stop(); } catch {} } };
}

const setState = t => { $('#dpState').textContent = t; };
async function depart() {
  if (run) return;
  saveSt();
  const { tc, orbit, deselect } = MB(); deselect(); tc.detach();
  env = buildEnv();
  const cam = MB().getCamera();
  run = { phase: 'melody', v: 0, d: 0, last: performance.now(), wheels: wheels(),
    camPos: cam.position.clone(), target: orbit.target.clone() };
  setState('駅メロ');
  $('#dpGo').disabled = true;
  let t = await playMelody(st.len);
  const a = audio();
  if (st.voice && 'speechSynthesis' in window) {
    const wait = (t - a.currentTime) * 1000;
    setTimeout(() => {
      if (!run) return; setState('放送');
      const u = new SpeechSynthesisUtterance('ドアが閉まります。ご注意ください。'); u.lang = 'ja-JP'; u.rate = 1.05;
      speechSynthesis.speak(u);
    }, Math.max(0, wait));
    t += 3.2;
  }
  setTimeout(() => { if (run) setState('ドア閉'); }, Math.max(0, (t - a.currentTime) * 1000));
  t = doorChime(t) + .8;
  run.goAt = t; run.motor = motor();
  requestAnimationFrame(tick);
}
function tick(now) {
  if (!run) return;
  const dt = Math.min(.25, (now - run.last) / 1000); run.last = now;
  const { railGroup, orbit } = MB(), cam = MB().getCamera();
  if (run.phase !== 'run' && ac && ac.currentTime >= run.goAt) { run.phase = 'run'; setState('走行中'); }
  if (run.phase === 'run') {
    const vmax = st.speed / 3.6, acc = st.acc / 3.6;
    run.v = Math.min(vmax, run.v + acc * dt * (run.v > 25 ? .7 : 1));
    const dx = run.v * dt; run.d += dx;
    // 列車は止めたまま、周りを後ろ(+X)へ流す
    railGroup.children.forEach(c => { if (c.geometry.parameters.width < 1) c.position.x = ((c.position.x + dx + 30) % 60 + 60) % 60 - 30; });
    env.plat.position.x = run.d; env.line.position.x = run.d;
    env.poles.forEach((p, i) => { p.position.x = ((i * 50 + run.d) % 400) - 200; });
    for (const w of run.wheels) { const da = dx / w.r; if (w.local) w.o.rotateY(da); else w.o.rotateZ(da); }
    if (st.cam === 'follow') { cam.position.x += dx; orbit.target.x += dx; }
    run.motor.set(run.v);
    $('#dpMeter').textContent = `${Math.round(run.v * 3.6)} km/h`;
  }
  requestAnimationFrame(tick);
}
function stop() {
  stopAudio(); if ('speechSynthesis' in window) speechSynthesis.cancel();
  if (!run) return;
  run.motor?.stop();
  const { railGroup, orbit } = MB(), cam = MB().getCamera();
  // 枕木を元の並びに戻す
  let x = -30; railGroup.children.forEach(c => { if (c.geometry.parameters.width < 1) { c.position.x = x; x += .6; } });
  for (const w of run.wheels) w.o.rotation.copy(w.rot);
  cam.position.copy(run.camPos); orbit.target.copy(run.target);
  env.g.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  env.g.removeFromParent(); env = null; run = null;
  setState('停車中'); $('#dpMeter').textContent = '0 km/h'; $('#dpGo').disabled = false;
}

// ---------- UI ----------
function bind() {
  const sync = () => {
    $('#dpLenV').textContent = st.len ? `${st.len} 秒` : '1回だけ';
    $('#dpSpeedV').textContent = `${st.speed} km/h`; $('#dpAccV').textContent = `${st.acc} km/h/s`;
  };
  $('#dpLen').value = st.len; $('#dpVoice').checked = st.voice; $('#dpSpeed').value = st.speed; $('#dpAcc').value = st.acc; $('#dpCam').value = st.cam;
  $('#dpLen').oninput = e => { st.len = +e.target.value; sync(); };
  $('#dpSpeed').oninput = e => { st.speed = +e.target.value; sync(); };
  $('#dpAcc').oninput = e => { st.acc = +e.target.value; sync(); };
  $('#dpVoice').onchange = e => { st.voice = e.target.checked; };
  $('#dpCam').onchange = e => { st.cam = e.target.value; };
  $('#dpMelody').onchange = e => { st.melody = e.target.value; saveSt(); $('#dpRemove').classList.toggle('hidden', !st.melody.startsWith('u_')); };
  $('#dpPreview').onclick = async () => { if (run) return; stopAudio(); await playMelody(Math.min(st.len || 0, 8) || 0); };
  $('#dpUpload').onclick = () => $('#dpFile').click();
  $('#dpFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    if (f.size > 15e6) return alert('15MB までの音声ファイルにしてください');
    try { await audio().decodeAudioData(await f.arrayBuffer()); } catch { return alert('この音声ファイルは読めませんでした'); }
    const id = 'u_' + Date.now();
    await dbPut({ id, name: f.name.replace(/\.[^.]+$/, '').slice(0, 40), blob: f });
    st.melody = id; saveSt(); await fillMelodies();
  };
  $('#dpRemove').onclick = async () => {
    if (!confirm('この音を削除しますか？')) return;
    await dbDel(st.melody); buffers.delete(st.melody); st.melody = 'asa'; saveSt(); await fillMelodies();
  };
  $('#dpGo').onclick = depart;
  $('#dpStop').onclick = stop;
  const toggle = (show = $('#departPanel').classList.contains('hidden')) => {
    $('#departPanel').classList.toggle('hidden', !show); $('#btnDepart').classList.toggle('active', show);
  };
  $('#btnDepart').onclick = () => toggle();
  $('#dpClose').onclick = () => { stop(); toggle(false); };
  sync(); fillMelodies();
}
bind();
window.MBDepart = { depart, stop, st };
