// AI アシスタント（Gemini をサーバー経由で呼ぶ。キーはサーバーの Vault にだけある）
const ENDPOINT = 'https://kifnzvktwbomxthzvvgy.supabase.co/functions/v1/mb-ai';
const $ = s => document.querySelector(s);
const panel = $('#aiPanel'), log = $('#aiLog'), input = $('#aiInput');
const history = [];
let busy = false;

const EXAMPLES = ['赤い帯の先頭車を作って', '窓を全部濃い青にして', '中をクロスシートにして', '車体を銀色の金属っぽく', '中間車をもう1両つなげて'];
for (const t of EXAMPLES) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = t;
  b.onclick = () => { input.value = t; input.focus(); };
  $('.ai-chips').appendChild(b);
}

function toggle(show = panel.classList.contains('hidden')) {
  panel.classList.toggle('hidden', !show);
  $('#btnAI').classList.toggle('active', show);
  if (show) setTimeout(() => input.focus(), 50);
}
$('#btnAI').onclick = () => toggle();
$('#aiClose').onclick = () => { toggle(false); document.querySelector('#mobileTabs [data-tab="none"]')?.click(); };
// スマホのタブ
document.querySelector('#mobileTabs [data-tab="ai"]')?.addEventListener('click', () => toggle(true));
document.querySelectorAll('#mobileTabs button:not([data-tab="ai"])').forEach(b => b.addEventListener('click', () => {
  if (innerWidth <= 800) toggle(false);
}));

function addMsg(role, text, cls = '') {
  const d = document.createElement('div'); d.className = `ai-msg ${role} ${cls}`; d.textContent = text;
  log.appendChild(d); log.scrollTop = log.scrollHeight; return d;
}

async function send() {
  const prompt = input.value.trim();
  if (!prompt || busy) return;
  busy = true; $('#aiSend').disabled = true; input.value = '';
  addMsg('user', prompt);
  const wait = addMsg('model', ''); wait.classList.add('ai-dots');
  try {
    const MB = window.MB;
    const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, history, scene: MB.aiScene(), catalog: MB.aiCatalog(), selected: MB.getSelectedId() }) });
    const j = await r.json().catch(() => ({ error: 'サーバーの応答が読めませんでした' }));
    wait.remove();
    if (!r.ok || j.error) { addMsg('model', j.error || `エラー (${r.status})`, 'err'); return; }
    const st = j.ops?.length ? MB.applyAiOps(j.ops) : null;
    const m = addMsg('model', j.reply || '完了しました');
    if (st && (st.add || st.update || st.delete)) {
      const s = document.createElement('span'); s.className = 'ops';
      s.textContent = `追加 ${st.add}・変更 ${st.update}・削除 ${st.delete}`; m.appendChild(s);
      const u = document.createElement('button'); u.className = 'undo'; u.textContent = '↶ この変更を戻す';
      u.onclick = () => { MB.undo(); u.disabled = true; u.textContent = '戻しました'; }; m.appendChild(u);
      if (st.add > 5) MB.fitView();
    }
    history.push({ role: 'user', text: prompt }, { role: 'model', text: j.reply || '' });
    if (history.length > 12) history.splice(0, history.length - 12);
  } catch (e) {
    wait.remove(); addMsg('model', '通信に失敗しました。ネットにつながっているか確認してください', 'err');
  } finally { busy = false; $('#aiSend').disabled = false; }
}
$('#aiForm').onsubmit = e => { e.preventDefault(); send(); };
input.addEventListener('keydown', e => {
  e.stopPropagation(); // エディタのショートカットを奪わない
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
