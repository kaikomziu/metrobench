#!/usr/bin/env node
// metrobench-mcp: ブラウザで開いた MetroBench を AI から操作する MCP サーバー（stdio）
// ページとは ws://127.0.0.1:18765 でつながる（ページ右上の「MCP」ボタンを ON にする）
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import { writeFile, readFile } from 'node:fs/promises';

// AI を複数同時に動かしても大丈夫なように、空いているポートを 18765〜18769 から選ぶ
const PORTS = process.env.METROBENCH_PORT ? [+process.env.METROBENCH_PORT] : [18765, 18766, 18767, 18768, 18769];
const SITE = 'https://kaikomziu.github.io/metrobench/';
const ALLOW = [/^https:\/\/kaikomziu\.github\.io$/, /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const log = (...a) => console.error('[metrobench-mcp]', ...a); // stdout は MCP 用なので stderr に

// ---------- ページとの橋渡し ----------
let page = null, seq = 0;
const waiting = new Map();
function listen(i = 0) {
  if (i >= PORTS.length) return log('空いているポートがありません（18765〜18769 がすべて使用中）');
  const wss = new WebSocketServer({ host: '127.0.0.1', port: PORTS[i],
    verifyClient: ({ origin }) => ALLOW.some(r => r.test(origin || '')) });
  wss.on('listening', () => log(`ページの接続を待っています ws://127.0.0.1:${PORTS[i]}`));
  wss.on('error', e => { if (e.code === 'EADDRINUSE') { wss.close(); listen(i + 1); } else log('WebSocket エラー:', e.message); });
  wss.on('connection', onPage);
}
listen();
function onPage(ws) {
  page?.close(); page = ws; log('ページが接続しました');
  ws.on('message', buf => {
    let m; try { m = JSON.parse(buf); } catch { return; }
    const w = waiting.get(m.id); if (!w) return;
    waiting.delete(m.id); clearTimeout(w.t);
    m.error ? w.rej(new Error(m.error)) : w.res(m.result);
  });
  ws.on('close', () => { if (page === ws) page = null; log('ページが切断しました'); });
}
function call(method, params = {}, timeout = 20000) {
  if (!page || page.readyState !== 1) return Promise.reject(new Error(
    `MetroBench のページにつながっていません。ブラウザで ${SITE} を開き、右上の「MCP」ボタンを押して緑にしてください。`));
  const id = ++seq;
  return new Promise((res, rej) => {
    const t = setTimeout(() => { waiting.delete(id); rej(new Error('ページの応答がありません')); }, timeout);
    waiting.set(id, { res, rej, t });
    page.send(JSON.stringify({ id, method, params }));
  });
}
const text = v => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }] });
const wrap = fn => async a => { try { return await fn(a); } catch (e) { return { ...text('エラー: ' + e.message), isError: true }; } };

// ---------- ツール ----------
const server = new McpServer({ name: 'metrobench', version: '0.6.0' }, {
  instructions: `MetroBench（オリジナル電車の3Dモデラー）を操作します。
座標: 単位メートル。X=車両の長さ方向（-X が先頭側）、Y=上、Z=幅方向。地面 Y=0、標準の車体は床下 Y=1.1〜屋根 Y=4.3、長さ20m・幅2.9m。
回転は度数法。まず mb_get_catalog と mb_get_scene で状態を見てから mb_apply_ops で編集し、mb_screenshot で見た目を確かめてください。
左右対称なもの（窓・ドアなど）は Z+ と Z- の両側に作ります。`,
});

const vec3 = z.array(z.number()).length(3);
const op = z.object({
  op: z.enum(['add', 'update', 'delete', 'clear']).describe('add=追加 / update=変更 / delete=削除 / clear=全部消す'),
  id: z.number().optional().describe('update・delete の対象 id（mb_get_scene の id）'),
  type: z.string().optional().describe('add のときのパーツ種類（mb_get_catalog のキー）'),
  name: z.string().optional(), params: z.record(z.number()).optional().describe('形状。w=長さ(X) h=高さ(Y) d=幅(Z) など'),
  color: z.string().optional().describe('#rrggbb'), pos: vec3.optional(), rot: vec3.optional().describe('度'), scl: vec3.optional(),
  text: z.string().optional().describe('行先表示・種別表示・ヘッドマークの文字'), textColor: z.string().optional(),
  visible: z.boolean().optional(), metalness: z.number().optional(), roughness: z.number().optional(), opacity: z.number().optional(),
});

server.tool('mb_status', 'ページと接続できているか確認します', {}, wrap(async () =>
  text(page ? 'MetroBench のページと接続中です' : `未接続です。${SITE} を開いて右上の「MCP」を押してください`)));

server.tool('mb_get_catalog', '使えるパーツの種類と params の既定値を返します', {}, wrap(async () => text(await call('getCatalog'))));

server.tool('mb_get_scene', '今のシーンのオブジェクト一覧（id・種類・名前・形状・色・位置・回転・拡大）を返します', {},
  wrap(async () => text(await call('getScene'))));

server.tool('mb_apply_ops', 'オブジェクトの追加・変更・削除をまとめて行います（ページ上で1回の「元に戻す」単位）',
  { ops: z.array(op).max(500) }, wrap(async ({ ops }) => {
    const r = await call('applyOps', { ops });
    return text(`追加 ${r.add}・変更 ${r.update}・削除 ${r.delete}`);
  }));

server.tool('mb_undo', '直前の操作を元に戻します', {}, wrap(async () => { await call('undo'); return text('元に戻しました'); }));

server.tool('mb_select', 'オブジェクトを選択します（ページ上でハイライト）', { id: z.number() },
  wrap(async ({ id }) => { await call('select', { id }); return text('選択しました'); }));

server.tool('mb_set_view', '視点を切り替えます', { view: z.enum(['persp', 'front', 'side', 'top', 'fit']) },
  wrap(async ({ view }) => { await call(view === 'fit' ? 'fitView' : 'setView', { view }); return text('視点を変えました'); }));

server.tool('mb_screenshot', '今の画面を画像で返します（見た目の確認用）', { view: z.enum(['keep', 'persp', 'front', 'side', 'top']).optional() },
  wrap(async ({ view }) => {
    if (view && view !== 'keep') await call('setView', { view });
    const url = await call('screenshot');
    return { content: [{ type: 'image', data: url.split(',')[1], mimeType: 'image/png' }] };
  }));

server.tool('mb_save', 'モデルを MetroBench 形式の JSON ファイルに保存します', { path: z.string().describe('保存先の絶対パス') },
  wrap(async ({ path }) => { await writeFile(path, JSON.stringify(await call('exportJson'), null, 1)); return text('保存しました: ' + path); }));

server.tool('mb_load', 'MetroBench 形式の JSON ファイルを開きます（今のモデルは置き換え。元に戻すで戻せます）', { path: z.string() },
  wrap(async ({ path }) => { await call('loadJson', { data: JSON.parse(await readFile(path, 'utf8')) }); return text('開きました'); }));

server.tool('mb_depart', '駅メロを流して発車させます', {
  melody: z.enum(['asa', 'soyo', 'kira', 'yuu', 'kiteki', 'mint', 'bell']).optional().describe('asa=朝のホーム soyo=そよかぜ kira=きらめき yuu=夕やけ通り kiteki=ちいさな汽笛 mint=ミントの駅 bell=発車ベル'),
  speed: z.number().min(20).max(320).optional().describe('最高速度 km/h'),
  length: z.number().min(0).max(20).optional().describe('駅メロの長さ（秒、0=1回）'),
  voice: z.boolean().optional().describe('「ドアが閉まります」放送'),
}, wrap(async a => { await call('depart', a); return text('発車します'); }));

server.tool('mb_stop', '走行を止めて停車位置に戻します', {}, wrap(async () => { await call('stop'); return text('停車しました'); }));

await server.connect(new StdioServerTransport());
log('MCP サーバーを起動しました');
