# metrobench-mcp

[MetroBench](https://kaikomziu.github.io/metrobench/)（電車の3Dモデラー）を、Claude などの AI から MCP で操作するためのサーバーです。

## しくみ
AI ──(MCP / stdio)── metrobench-mcp ──(ws://127.0.0.1:18765)── ブラウザの MetroBench

通信は自分の PC の中だけです。ほかのサイトからは接続できません。

## つかいかた
1. Node.js 18 以上を入れる
2. このリポジトリを取ってきて、依存を入れる
   ```
   git clone https://github.com/kaikomziu/metrobench
   cd metrobench/mcp
   npm install
   ```
3. AI に登録する
   - Claude Code: `claude mcp add metrobench -- node <フルパス>/metrobench/mcp/index.js`
   - Claude Desktop など（設定 JSON）:
     ```json
     { "mcpServers": { "metrobench": { "command": "node", "args": ["<フルパス>/metrobench/mcp/index.js"] } } }
     ```
4. ブラウザで MetroBench を開き、右上の「MCP」ボタンを押す（緑になれば接続中）
5. AI に「MetroBench で青い帯の通勤電車を作って」などと頼む

## ツール
| 名前 | できること |
|---|---|
| mb_status | 接続の確認 |
| mb_get_catalog | パーツの種類と形状の既定値 |
| mb_get_scene | 今のオブジェクト一覧 |
| mb_apply_ops | 追加・変更・削除をまとめて実行（1回で元に戻せる） |
| mb_undo | 元に戻す |
| mb_select | オブジェクトを選ぶ |
| mb_set_view | 視点の切り替え（3D・前・横・上・全体） |
| mb_screenshot | 画面を画像で取得 |
| mb_save / mb_load | JSON ファイルに保存・開く |
| mb_depart / mb_stop | 駅メロを流して発車・停車 |

ポートは 18765〜18769 の空いているものを自動で使います（AI を複数同時に動かしても大丈夫）。環境変数 `METROBENCH_PORT` で固定もできます。
