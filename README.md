# 折伏成果 人数集計システム

第三者が支区ごとの人数・世帯数を入力し、管理者が月別に集計・絞り込み・前月比較・PDF出力（A4）できるシステムです。

```
shakubuku-tally/
├── backend/   … API（Node.js / Express / PostgreSQL）→ Railway
└── docs/      … 画面（HTML/CSS/JS）→ GitHub Pages
    ├── index.html   入力ページ（下部に小さく「管理者」リンク）
    ├── login.html   管理者パスワード入力
    ├── admin.html   管理者ページ（集計・グラフ・PDF/CSV出力）
    └── js/config.js ★API の URL・項目・支区一覧の設定
```

## 1. GitHub にリポジトリを作成

```bash
cd shakubuku-tally
git init && git add . && git commit -m "init"
git branch -M main
git remote add origin https://github.com/<ユーザー名>/shakubuku-tally.git
git push -u origin main
```

## 2. Railway（API + DB）

1. Railway で **New Project → Deploy from GitHub repo** → このリポジトリを選択
2. サービスの **Settings → Root Directory** を `backend` に設定
3. 同じプロジェクトに **+ New → Database → PostgreSQL** を追加
4. API サービスの **Variables** に以下を設定

| 変数 | 値 |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}`（参照で設定） |
| `ADMIN_PASSWORD` | 管理者パスワード（推測されにくいもの） |
| `TOKEN_SECRET` | 長いランダム文字列（例: `openssl rand -hex 32` の結果） |
| `ALLOWED_ORIGINS` | `https://<ユーザー名>.github.io`（GitHub Pages のURL。複数はカンマ区切り） |

5. **Settings → Networking → Generate Domain** で URL を発行
6. `https://<発行されたURL>/api/health` が `{"ok":true}` になれば OK
   （テーブルは起動時に自動作成されます）

## 3. GitHub Pages（画面）

1. `docs/js/config.js` の `API_BASE` を Railway の URL に書き換えて push
2. GitHub の **Settings → Pages → Source: Deploy from a branch → main / docs** を選択
3. `https://<ユーザー名>.github.io/shakubuku-tally/` が入力ページになります
   （このURLを入力者に共有してください）

## 機能

**入力ページ（PC・スマホ対応）**
- 対象月（今月／先月）・支区・入力者名（任意）・備考（任意）
- 12項目 × 区分（壮年〜乳幼児）＋世帯数。合計は自動計算（世帯数は合計に含まない）
- スマホ：項目ごとの折りたたみカード ／ PC：報告書と同じ表形式で入力（Enterで次の欄へ）
- 送信前に確認画面を表示

**管理者ページ**
- 月の切り替え（‹ ›／カレンダー）
- 絞り込み：支区・項目（A/B/C一括可）・区分
- 人数合計／世帯数／成果／報告件数と前月比（増減・%）
- グラフ：項目別・区分別・支区別（前月と並べて比較）
- 集計表（報告書の形式、当月／前月／増減の切り替え）、支区別前月比較表
- 報告一覧（内訳表示・誤入力の削除）
- 出力：**成果明細表 PDF**（sample1形式・支区別）、**折伏成果報告書 PDF**（sample2形式・支区の絞り込みを反映）、CSV

## 集計ルール・設定（`docs/js/config.js`）

- 集計は「対象月」単位。同じ支区から同じ月に複数回報告があれば合算します
- 成果明細表の「成果」= A-1 + A-2 の人数（国内／外人別）。B-1〜B-3 も含める場合は `SEIKA_INCLUDES_B: true`
- 成果明細表に並ぶ支区は `SHIKU_LIST`（sample1 の11〜75支区）。それ以外の支区も報告があれば自動で行が追加されます
- 前月欄は「前月の成果合計」です

## ローカルで動かす

```bash
cd backend && npm install
DATABASE_URL=postgres://user:pass@localhost:5432/tally ADMIN_PASSWORD=test TOKEN_SECRET=dev npm start
# 別ターミナル
cd docs && python3 -m http.server 8080   # → http://localhost:8080
```
（localhost で開くと自動的に `http://localhost:3000` の API を使います）

## API

| メソッド | パス | 説明 |
|---|---|---|
| POST | `/api/submissions` | 報告の登録（誰でも可） |
| POST | `/api/admin/login` | パスワード → トークン（12時間有効） |
| GET | `/api/admin/submissions?month=YYYY-MM` | 当月＋前月の報告（要トークン） |
| DELETE | `/api/admin/submissions/:id` | 報告の削除（要トークン） |
