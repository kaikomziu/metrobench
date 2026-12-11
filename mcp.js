// MCP 接続: 手元で動く metrobench-mcp（ws://127.0.0.1:18765）とつなぎ、外部の AI からの操作を受け付ける
const PORT = 18765, KEY = 'metrobench.mcp';
const btn = document.querySelector('#btnMCP');
let ws = null, enabled = localStorage.getItem(KEY) === '1', timer = null, warned = false;

const toast = msg => { const t = document.querySelector('#toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2200); };
function paint(state) {
  btn.classList.toggle('on', state === 'on'); btn.classList.toggle('wait', state === 'wait');
  btn.title = { on: 'MCP 接続中（クリックで切断）', wait: 'MCP サーバーを待っています…（クリックでやめる）', off: 'MCP（外部の AI）と接続' }[state];
}

// AI から呼べる操作
const METHODS = {
  getScene: () => ({ objects: MB.aiScene(), selected: MB.getSelectedId() }),
  getCatalog: () => MB.aiCatalog(),
  applyOps: ({ ops }) => MB.applyAiOps(ops),
  undo: () => { MB.undo(); return true; },
  select: ({ id }) => { MB.selectById(id); return true; },
  fitView: () => { MB.fitView(); return true; },
  setView: ({ view }) => { MB.setView(view); return true; },
  screenshot: async () => { await new Promise(r => requestAnimationFrame(r)); return MB.screenshot(); },
  exportJson: () => MB.serialize(),
  loadJson: ({ data }) => { MB.loadJson(data); return true; },
  depart: async ({ melody, speed, length, voice }) => {
    const D = window.MBDepart; if (!D) throw new Error('発車モードがありません');
    if (melody) D.st.melody = melody; if (speed) D.st.speed = speed; if (length !== undefined) D.st.len = length; if (voice !== undefined) D.st.voice = voice;
    document.querySelector('#departPanel').classList.remove('hidden');
    D.depart(); return true;
  },
  stop: () => { window.MBDepart?.stop(); return true; },
};

function connect() {
  clearTimeout(timer);
  if (!enabled) return paint('off');
  paint('wait');
  try { ws = new WebSocket(`ws://127.0.0.1:${PORT}`); } catch { return retry(); }
  ws.onopen = () => { paint('on'); warned = false; ws.send(JSON.stringify({ hello: 'metrobench', version: document.querySelector('.ver')?.textContent })); toast('MCP に接続しました'); };
  ws.onmessage = async e => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (!m.id || !METHODS[m.method]) return ws.send(JSON.stringify({ id: m.id, error: '不明な操作: ' + m.method }));
    try { ws.send(JSON.stringify({ id: m.id, result: await METHODS[m.method](m.params || {}) })); }
    catch (err) { ws.send(JSON.stringify({ id: m.id, error: String(err?.message || err) })); }
  };
  ws.onclose = () => { ws = null; if (enabled) retry(); else paint('off'); };
  ws.onerror = () => {};
}
function retry() {
  paint('wait');
  if (!warned) { warned = true; toast('MCP サーバーを待っています（AI 側で metrobench-mcp を起動してください）'); }
  timer = setTimeout(connect, 3000);
}
btn.onclick = () => {
  enabled = !enabled; localStorage.setItem(KEY, enabled ? '1' : '0');
  if (!enabled) { ws?.close(); clearTimeout(timer); paint('off'); toast('MCP 接続をやめました'); }
  else connect();
};
// window.MB の準備を待ってから
setTimeout(connect, 500);
