# 折伏成果 人数集計システム

第三者が支区ごとの人数・世帯数を入力し、管理者が月別に集計・絞り込み・前月比較・PDF出力（A4）できるシステムです。

```
shakubuku-tally/
├── backend/   … API（Node.js / Express / PostgreSQL）→ Railway
└── docs/      … 画面（HTML/CSS/JS）→ GitHub Pages
    ├── index.html   入力ページ（下部に小さく「管理者」リンク）
    ├── login.html   管理者パスワード入力
    ├── admin.html   管理者ページ（集計・グラフ・PDF/Excel/CSV出力）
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
| `EDIT_PASSWORD` | 編集権限パスワード（確定済みデータの編集用。管理者パスワードとは別にする） |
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
- 支区・入力者名（任意）・備考（任意）。送信された報告は「入力中（未集計）」として貯まります
- 12項目 × 区分（壮年〜乳幼児）＋世帯数。合計は自動計算（世帯数は合計に含まない）
- スマホ：項目ごとの折りたたみカード ／ PC：報告書と同じ表形式で入力（Enterで次の欄へ）
- 送信前に確認画面を表示

**管理者ページ**
- **集計ボタン**：入力中（未集計）の報告を、ボタンを押した日（日本時間）の**前月分**として確定し、入力中をリセット
  - 例：12/1 18:00 に集計 → 11月分として確定
  - 前月分がすでに確定済みのときは、編集権限があれば「追加で確定」できます
- **編集ロック**：確定済みの月は変更不可。🔒編集権限（`EDIT_PASSWORD`、30分有効）を入れると、編集・削除・確定の取り消しが可能。変更は `edit_logs` テーブルに記録
- 表示する期間の切り替え（入力中／確定済みの各月）
- **Excelアップロード（上書き）**：出力したExcelの「報告明細」シートを読み込み、表示中の期間のデータを丸ごと置き換え
  - 取り込む前に、件数・人数・世帯数・支区ごとの変化を確認画面に表示（ファイルにない支区は警告）
  - 実行前の状態を `uploads` テーブルに保存。「アップロード履歴」から**操作の前に戻す**ことができ、戻したこと自体も履歴に残る
  - 確定済みの月へのアップロード・戻すは編集権限が必要。取り込み後に「集計」や「確定の取り消し」をした場合は戻せない
- **数値の入力（増加・減少）**：報告一覧の「＋ 数値を入力」から、支区ごとに人数・世帯数を足す／減らす。表示中の期間（入力中または確定済みの月）に「管理者入力」として記録
  - 確定済みの月への入力は編集権限が必要（履歴に記録）
  - 支区の合計がマイナスになる減少はできません
- 絞り込み：支区・項目（A/B/C一括可）・区分
- 人数合計／世帯数／成果／報告件数と前月比（増減・%）
- グラフ：項目別・区分別・支区別（前月と並べて比較）
- 集計表（報告書の形式、当月／前月／増減の切り替え）、支区別前月比較表
- 報告一覧（内訳表示・誤入力の削除）
- 出力：**成果明細表 PDF**（sample1形式・支区別）、**折伏成果報告書 PDF**（sample2形式・支区の絞り込みを反映）、**Excel**（成果明細表・成果報告書・報告明細の3シート、合計は数式、A4印刷設定済み）、CSV

## 集計ルール・設定（`docs/js/config.js`）

- 集計は「集計ボタンで確定した月」単位。同じ支区から複数回報告があれば合算します
- 入力中の画面は「直近の確定月」と比較します。PDFは「未確定」の印付きで出力されます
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
| POST | `/api/submissions` | 報告の登録（誰でも可・未集計として保存） |
| POST | `/api/admin/login` | パスワード → トークン（12時間有効） |
| POST | `/api/admin/unlock` | 編集権限パスワード → 編集トークン（30分・`X-Edit-Token` ヘッダーで送信） |
| GET | `/api/admin/periods` | 未集計件数・確定済みの月一覧 |
| GET | `/api/admin/submissions?period=pending\|YYYY-MM` | 報告と比較月の報告 |
| POST | `/api/admin/close` | 集計（前月分として確定）。`{"append":true}`＋編集トークンで追加確定 |
| POST | `/api/admin/closings/:month/reopen` | 確定の取り消し（編集トークン必須） |
| POST | `/api/admin/submissions` | 管理者の増減入力 `{period, shiku, note, data}`（マイナス可） |
| PUT / DELETE | `/api/admin/submissions/:id` | 編集・削除（確定済みは編集トークン必須） |
| POST | `/api/admin/upload` | Excel取り込み `{period, filename, submissions}`（期間のデータを置き換え） |
| GET | `/api/admin/uploads?period=` | 取り込み履歴 |
| POST | `/api/admin/uploads/:id/restore` | 取り込み（または復元）の前の状態に戻す |
| GET | `/api/admin/edit-logs` | 編集履歴（直近200件） |

## 旧バージョンからの更新

API を更新して再起動すると、テーブルが自動で移行されます。旧バージョンで入力されたデータは
すべて「入力中（未集計）」に戻るので、必要に応じて「集計」で確定してください。
Railway の Variables に `EDIT_PASSWORD` を追加するのを忘れずに。
（日付判定のタイムゾーンは `APP_TIMEZONE`、既定は `Asia/Tokyo`）
