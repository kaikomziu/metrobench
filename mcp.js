// MCP 接続: 手元で動く metrobench-mcp（ws://127.0.0.1:18765）とつなぎ、外部の AI からの操作を受け付ける
const KEY = 'metrobench.mcp';
const btn = document.querySelector('#btnMCP');
let enabled = localStorage.getItem(KEY) === '1', timer = null, warned = false;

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
  // 画面が裏に回っていると requestAnimationFrame が来ないので、待つのは最大 0.1 秒
  screenshot: async () => { await Promise.race([new Promise(r => requestAnimationFrame(r)), new Promise(r => setTimeout(r, 100))]); return MB.screenshot(); },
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

// サーバーは 18765〜18769 のどれかで待っている（AI を複数動かすと複数ある）ので全部につなぐ
const PORTS = [18765, 18766, 18767, 18768, 18769];
const socks = new Map(); // port → WebSocket（接続済み）
const repaint = () => paint(!enabled ? 'off' : socks.size ? 'on' : 'wait');
function connectPort(port) {
  if (!enabled || socks.has(port)) return;
  let s; try { s = new WebSocket(`ws://127.0.0.1:${port}`); } catch { return; }
  s.onopen = () => {
    const first = !socks.size; socks.set(port, s); warned = false; repaint();
    s.send(JSON.stringify({ hello: 'metrobench', version: document.querySelector('.ver')?.textContent }));
    if (first) toast('MCP に接続しました');
  };
  s.onmessage = async e => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (!m.id || !METHODS[m.method]) return s.send(JSON.stringify({ id: m.id, error: '不明な操作: ' + m.method }));
    try { s.send(JSON.stringify({ id: m.id, result: await METHODS[m.method](m.params || {}) })); }
    catch (err) { s.send(JSON.stringify({ id: m.id, error: String(err?.message || err) })); }
  };
  s.onclose = () => { if (socks.get(port) === s) socks.delete(port); repaint(); };
  s.onerror = () => {};
}
function connect() {
  clearTimeout(timer);
  repaint();
  if (!enabled) return;
  PORTS.forEach(connectPort);
  if (!socks.size && !warned) { warned = true; toast('MCP サーバーを待っています（AI 側で metrobench-mcp を起動してください）'); }
  timer = setTimeout(connect, 3000); // 新しく起動したサーバーも拾う
}
btn.onclick = () => {
  enabled = !enabled; localStorage.setItem(KEY, enabled ? '1' : '0');
  if (!enabled) { socks.forEach(s => s.close()); socks.clear(); clearTimeout(timer); paint('off'); toast('MCP 接続をやめました'); }
  else connect();
};
// window.MB の準備を待ってから
setTimeout(connect, 500);

// ---------- 接続のしかた（サイト内ガイド）----------
const REPO = 'https://github.com/kaikomziu/metrobench';
function showGuide() {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal guide">
    <h3>MCP 接続のしかた</h3>
    <p class="note">Claude などの AI から、このページの MetroBench を直接操作できるようにします。
    AI → <b>metrobench-mcp</b>（自分の PC で動くサーバー）→ このページ、の順につながります。通信は自分の PC の中だけです。</p>
    <ol>
      <li><b>Node.js 18 以上</b>を入れます（<a href="https://nodejs.org/ja" target="_blank" rel="noopener">nodejs.org</a>）。</li>
      <li>サーバーを取ってきて準備します。
        <pre>git clone ${REPO}
cd metrobench/mcp
npm install</pre>
        <span class="muted">git がない場合は <a href="${REPO}/archive/refs/heads/main.zip">ZIP でダウンロード</a> して展開し、<code>mcp</code> フォルダで <code>npm install</code>。</span></li>
      <li>AI に登録します（<code>&lt;フルパス&gt;</code> は取ってきた場所に置き換え）。
        <div class="tabs"><button class="active" data-g="cc">Claude Code</button><button data-g="cd">Claude Desktop など</button></div>
        <pre data-g="cc">claude mcp add -s user metrobench -- node &lt;フルパス&gt;/metrobench/mcp/index.js</pre>
        <pre data-g="cd" class="hidden">{
  "mcpServers": {
    "metrobench": {
      "command": "node",
      "args": ["&lt;フルパス&gt;/metrobench/mcp/index.js"]
    }
  }
}</pre>
        <span class="muted hidden" data-g="cd">Claude Desktop は 設定 → 開発者 → 構成を編集 で開くファイルに書き、アプリを再起動します。</span></li>
      <li>このページ右上の <b>「MCP」</b> ボタンを押します。ランプが<span style="color:#f5a623">黄色</span>＝サーバー待ち、<span style="color:#3ddc84">緑</span>＝接続中です。</li>
      <li>AI に頼みます。例:「MetroBench で青い帯の通勤電車を作って、スクショで確認して」</li>
    </ol>
    <h4>AI が使えるツール</h4>
    <table>
      <tr><td>mb_get_scene / mb_get_catalog</td><td>今のモデル・パーツの種類を見る</td></tr>
      <tr><td>mb_apply_ops</td><td>追加・変更・削除（1回で元に戻せる）</td></tr>
      <tr><td>mb_screenshot</td><td>画面を画像で確認</td></tr>
      <tr><td>mb_set_view / mb_select / mb_undo</td><td>視点・選択・元に戻す</td></tr>
      <tr><td>mb_save / mb_load</td><td>JSON に保存・開く</td></tr>
      <tr><td>mb_depart / mb_stop</td><td>駅メロを流して発車・停車</td></tr>
    </table>
    <h4>うまくいかないとき</h4>
    <ul>
      <li>ランプが黄色のまま → AI 側でサーバーが起動していません。AI を再起動するか、<code>node index.js</code> を直接動かして確かめてください。</li>
      <li>「ポートが使われている」 → 別の AI でも起動していないか確認してください（同時に使えるのは1つ）。</li>
      <li>Safari では接続できないことがあります。Chrome / Edge / Firefox を使ってください。</li>
    </ul>
    <div class="actions"><button id="gClose">閉じる</button><button id="gConnect" class="active">${enabled ? '接続中・待機中' : 'MCP 接続を始める'}</button></div>
  </div>`;
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.onclick = e => { if (e.target === bg) close(); };
  bg.querySelector('#gClose').onclick = close;
  bg.querySelector('#gConnect').onclick = () => { if (!enabled) btn.click(); close(); };
  bg.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
    bg.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x === b));
    bg.querySelectorAll('[data-g]:not(button)').forEach(el => el.classList.toggle('hidden', el.dataset.g !== b.dataset.g));
  });
  bg.querySelectorAll('pre').forEach(pre => pre.onclick = () => { navigator.clipboard?.writeText(pre.textContent); toast('コピーしました'); });
}
document.querySelector('#btnMCPHelp').onclick = showGuide;
// 初めて MCP を押したときはガイドを出す
btn.addEventListener('click', () => { if (enabled && !localStorage.getItem('metrobench.mcpGuide')) { localStorage.setItem('metrobench.mcpGuide', '1'); showGuide(); } });
window.MBShowMcpGuide = showGuide;
