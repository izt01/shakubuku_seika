// 折伏成果 人数集計システム - API サーバー (Railway)
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 管理者トークン有効期限: 12時間
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean);

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL が設定されていません');
  process.exit(1);
}
if (!ADMIN_PASSWORD) console.warn('⚠ ADMIN_PASSWORD が未設定のため、管理者ログインはできません');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'disable' ? false : (process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false }),
});

// 入力項目（フロントの js/config.js と同じキー）
const CATEGORY_KEYS = ['A1D', 'A1F', 'A2D', 'A2F', 'B1', 'B2', 'B3', 'C1D', 'C1F', 'C2', 'C3', 'C4'];
const GROUP_KEYS = ['souen', 'fujin', 'danshi', 'joshi', 'daigaku', 'koukou', 'chugaku', 'shogaku', 'nyuyoji'];
const MAX_VALUE = 9999;

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS submissions (
      id SERIAL PRIMARY KEY,
      report_month CHAR(7) NOT NULL,          -- 'YYYY-MM'
      shiku VARCHAR(20) NOT NULL,             -- 支区
      reporter VARCHAR(50) DEFAULT '',        -- 入力者（任意）
      note VARCHAR(200) DEFAULT '',           -- 備考（任意）
      data JSONB NOT NULL,                    -- { A1D: { households, souen, ... }, ... }
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_submissions_month ON submissions(report_month);
  `);
}

// ---- 入力値の検証・正規化 ----
function toInt(v) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > MAX_VALUE) throw new Error('人数・世帯数は0〜9999の整数で入力してください');
  return n;
}

function normalizeData(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('入力データが不正です');
  const out = {};
  let total = 0;
  for (const c of CATEGORY_KEYS) {
    const src = raw[c] || {};
    const row = { households: toInt(src.households) };
    for (const g of GROUP_KEYS) {
      row[g] = toInt(src[g]);
      total += row[g];
    }
    total += row.households;
    out[c] = row;
  }
  if (total === 0) throw new Error('1つ以上の項目に数値を入力してください');
  return out;
}

function isValidMonth(m) {
  return typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
}

function prevMonth(m) {
  let [y, mo] = m.split('-').map(Number);
  mo -= 1;
  if (mo === 0) { mo = 12; y -= 1; }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

// ---- 管理者トークン（署名付き・ステートレス） ----
function sign(payload) {
  return crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
}
function issueToken() {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}
function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return typeof exp === 'number' && exp > Date.now();
  } catch { return false; }
}
function requireAdmin(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!verifyToken(token)) return res.status(401).json({ error: '認証が必要です。再ログインしてください' });
  next();
}

// ログイン試行の簡易レート制限（IPごと 15分で10回まで）
const loginAttempts = new Map();
function loginRateLimited(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip) || { count: 0, start: now };
  if (now - rec.start > 15 * 60 * 1000) { rec.count = 0; rec.start = now; }
  rec.count += 1;
  loginAttempts.set(ip, rec);
  return rec.count > 10;
}

// ---- アプリ ----
const app = express();
app.set('trust proxy', 1);
app.use(cors({
  origin: ALLOWED_ORIGINS.includes('*') ? true : ALLOWED_ORIGINS,
  methods: ['GET', 'POST', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json({ limit: '50kb' }));

app.get('/api/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true }); }
  catch { res.status(500).json({ ok: false }); }
});

// 第三者からの入力
app.post('/api/submissions', async (req, res) => {
  try {
    const { report_month, shiku, reporter = '', note = '', data } = req.body || {};
    if (!isValidMonth(report_month)) throw new Error('対象月が不正です');
    const s = String(shiku ?? '').trim();
    if (!/^\d{1,6}$/.test(s)) throw new Error('支区は数字で入力してください');
    const normalized = normalizeData(data);
    const { rows } = await pool.query(
      `INSERT INTO submissions (report_month, shiku, reporter, note, data)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`,
      [report_month, String(Number(s)), String(reporter).slice(0, 50), String(note).slice(0, 200), normalized]
    );
    res.status(201).json({ ok: true, id: rows[0].id, created_at: rows[0].created_at });
  } catch (e) {
    res.status(400).json({ error: e.message || '送信に失敗しました' });
  }
});

// 管理者ログイン
app.post('/api/admin/login', (req, res) => {
  if (loginRateLimited(req.ip)) return res.status(429).json({ error: '試行回数が多すぎます。しばらくしてから再度お試しください' });
  const pw = String((req.body || {}).password || '');
  const a = crypto.createHash('sha256').update(pw).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  if (!ADMIN_PASSWORD || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'パスワードが違います' });
  }
  loginAttempts.delete(req.ip);
  res.json({ token: issueToken(), expires_in: TOKEN_TTL_MS / 1000 });
});

// 指定月と前月の報告を取得
app.get('/api/admin/submissions', requireAdmin, async (req, res) => {
  const month = req.query.month;
  if (!isValidMonth(month)) return res.status(400).json({ error: 'month=YYYY-MM を指定してください' });
  const prev = prevMonth(month);
  const { rows } = await pool.query(
    `SELECT id, report_month, shiku, reporter, note, data, created_at
       FROM submissions WHERE report_month = ANY($1) ORDER BY created_at DESC`,
    [[month, prev]]
  );
  res.json({
    month, prev_month: prev,
    current: rows.filter(r => r.report_month === month),
    previous: rows.filter(r => r.report_month === prev),
  });
});

// 誤入力の削除
app.delete('/api/admin/submissions/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'IDが不正です' });
  const { rowCount } = await pool.query('DELETE FROM submissions WHERE id = $1', [id]);
  if (!rowCount) return res.status(404).json({ error: '対象が見つかりません' });
  res.json({ ok: true });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'サーバーエラーが発生しました' });
});

initDb()
  .then(() => app.listen(PORT, () => console.log(`API listening on :${PORT}`)))
  .catch(e => { console.error('DB初期化に失敗しました', e); process.exit(1); });
