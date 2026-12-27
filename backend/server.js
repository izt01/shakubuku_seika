// 折伏成果 人数集計システム - API サーバー (Railway)
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Tokyo';
const ADMIN_TTL_MS = 12 * 60 * 60 * 1000; // 管理者トークン: 12時間
const EDIT_TTL_MS = 30 * 60 * 1000;       // 編集モードの有効時間: 30分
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
const CATEGORY_LABELS = { A1D: 'A-1国内', A1F: 'A-1外人', A2D: 'A-2国内', A2F: 'A-2外人', B1: 'B-1', B2: 'B-2', B3: 'B-3', C1D: 'C-1国内', C1F: 'C-1外人', C2: 'C-2', C3: 'C-3', C4: 'C-4' };

// ---- DB ----
async function initDb() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS closings (
        id SERIAL PRIMARY KEY,
        month CHAR(7) NOT NULL UNIQUE,          -- 確定した月 'YYYY-MM'
        closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS submissions (
        id SERIAL PRIMARY KEY,
        status VARCHAR(10) NOT NULL DEFAULT 'pending',  -- pending=未集計 / closed=確定済み
        report_month CHAR(7),                   -- 確定時に設定 'YYYY-MM'
        closing_id INTEGER REFERENCES closings(id),
        shiku VARCHAR(20) NOT NULL,
        reporter VARCHAR(50) DEFAULT '',
        note VARCHAR(200) DEFAULT '',
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ,
        source VARCHAR(10) NOT NULL DEFAULT 'input'     -- input=入力ページ / admin=管理者の増減入力
      );
      CREATE TABLE IF NOT EXISTS edit_logs (
        id SERIAL PRIMARY KEY,
        submission_id INTEGER NOT NULL,
        action VARCHAR(10) NOT NULL,            -- update / delete / reopen
        before JSONB,
        after JSONB,
        at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS uploads (
        id SERIAL PRIMARY KEY,
        period VARCHAR(7) NOT NULL,             -- 'pending' または 'YYYY-MM'
        action VARCHAR(10) NOT NULL,            -- upload=Excel取り込み / restore=取り込み前に戻す
        filename VARCHAR(200) DEFAULT '',
        restored_from INTEGER,                  -- restore のとき、戻した元の履歴ID
        before_rows JSONB NOT NULL,             -- 実行前のその期間の全報告（戻すときに使う）
        before_count INTEGER NOT NULL,
        after_count INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 旧バージョン（入力時に対象月を選ぶ方式）からの移行
    const { rows: cols } = await client.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'submissions'`
    );
    const names = cols.map(c => c.column_name);
    if (!names.includes('status')) {
      console.log('旧形式のテーブルを移行します');
      await client.query(`
        ALTER TABLE submissions ADD COLUMN status VARCHAR(10) NOT NULL DEFAULT 'pending';
        ALTER TABLE submissions ADD COLUMN closing_id INTEGER REFERENCES closings(id);
        ALTER TABLE submissions ADD COLUMN updated_at TIMESTAMPTZ;
        ALTER TABLE submissions ALTER COLUMN report_month DROP NOT NULL;
        UPDATE submissions SET report_month = NULL;   -- 旧データはすべて「未集計」に戻す
      `);
    }
    await client.query(`ALTER TABLE submissions ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'input'`);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_submissions_status ON submissions(status);
      CREATE INDEX IF NOT EXISTS idx_submissions_month ON submissions(report_month);
    `);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// ---- 日付（日本時間で判定） ----
function currentYm(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE, year: 'numeric', month: '2-digit' }).formatToParts(date);
  const y = parts.find(p => p.type === 'year').value;
  const m = parts.find(p => p.type === 'month').value;
  return `${y}-${m}`;
}
function prevMonth(m) {
  let [y, mo] = m.split('-').map(Number);
  mo -= 1;
  if (mo === 0) { mo = 12; y -= 1; }
  return `${y}-${String(mo).padStart(2, '0')}`;
}
// 「集計」ボタンを押した時点の前月 = 確定先の月
const closeTargetMonth = (date = new Date()) => prevMonth(currentYm(date));

function isValidMonth(m) {
  return typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
}

// ---- 入力値の検証・正規化 ----
function toInt(v, signed = false) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(v);
  const min = signed ? -MAX_VALUE : 0;
  if (!Number.isInteger(n) || n < min || n > MAX_VALUE) {
    throw new Error(signed ? '数値は−9999〜9999の整数で入力してください' : '人数・世帯数は0〜9999の整数で入力してください');
  }
  return n;
}
function normalizeData(raw, signed = false) {
  if (!raw || typeof raw !== 'object') throw new Error('入力データが不正です');
  const out = {};
  let total = 0;
  for (const c of CATEGORY_KEYS) {
    const src = raw[c] || {};
    const row = { households: toInt(src.households, signed) };
    for (const g of GROUP_KEYS) { row[g] = toInt(src[g], signed); total += Math.abs(row[g]); }
    total += Math.abs(row.households);
    out[c] = row;
  }
  if (total === 0) throw new Error('1つ以上の項目に数値を入力してください');
  return out;
}
function normalizeBody(body, signed = false) {
  const { shiku, reporter = '', note = '', data } = body || {};
  const s = String(shiku ?? '').trim();
  if (!/^\d{1,6}$/.test(s)) throw new Error('支区は数字で入力してください');
  return {
    shiku: String(Number(s)),
    reporter: String(reporter).slice(0, 50),
    note: String(note).slice(0, 200),
    data: normalizeData(data, signed),
  };
}

// ---- トークン（署名付き・ステートレス） ----
const sign = (payload) => crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
function issueToken(role, ttl) {
  const exp = Date.now() + ttl;
  const payload = Buffer.from(JSON.stringify({ role, exp })).toString('base64url');
  return { token: `${payload}.${sign(payload)}`, exp };
}
function verifyToken(token, role) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const expected = sign(payload);
  if (!sig || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return p.role === role && typeof p.exp === 'number' && p.exp > Date.now();
  } catch { return false; }
}
function requireAdmin(req, res, next) {
  const h = req.headers.authorization || '';
  if (!verifyToken(h.startsWith('Bearer ') ? h.slice(7) : '', 'admin')) {
    return res.status(401).json({ error: '認証が必要です。再ログインしてください' });
  }
  req.canEdit = verifyToken(req.headers['x-edit-token'], 'edit');
  next();
}
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// パスワード試行の簡易レート制限（IP×種類ごと 15分で10回まで）
const attempts = new Map();
function rateLimited(key) {
  const now = Date.now();
  const rec = attempts.get(key) || { count: 0, start: now };
  if (now - rec.start > 15 * 60 * 1000) { rec.count = 0; rec.start = now; }
  rec.count += 1;
  attempts.set(key, rec);
  return rec.count > 10;
}

const LOCKED_MSG = '確定済みのデータです。変更するには「編集モード」を有効にしてください';

// ---- アプリ ----
const app = express();
app.set('trust proxy', 1);
app.use(cors({
  origin: ALLOWED_ORIGINS.includes('*') ? true : ALLOWED_ORIGINS,
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Edit-Token'],
}));
const jsonSmall = express.json({ limit: '50kb' });
const jsonLarge = express.json({ limit: '5mb' });   // Excel 取り込み用
app.use((req, res, next) => (req.path === '/api/admin/upload' ? jsonLarge : jsonSmall)(req, res, next));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ===== 入力ページ用の公開情報（ログイン不要・名前や備考は返さない） =====
function nextMonth(m) {
  let [y, mo] = m.split('-').map(Number);
  mo += 1;
  if (mo === 13) { mo = 1; y += 1; }
  return `${y}-${String(mo).padStart(2, '0')}`;
}
// 今の入力が加算される月 = 直近に確定した月の翌月（確定がまだなければ、今日の属する月）
async function currentPeriodInfo() {
  const { rows: [last] } = await pool.query('SELECT month, closed_at FROM closings ORDER BY month DESC LIMIT 1');
  return {
    month: last ? nextMonth(last.month.trim()) : currentYm(),
    since: last ? last.closed_at : null,          // この時刻以降の入力が対象（前回の集計日時）
    last_closed_month: last ? last.month.trim() : null,
  };
}

app.get('/api/public/status', wrap(async (req, res) => {
  const period = await currentPeriodInfo();
  const out = { period };
  const raw = String(req.query.shiku ?? '').trim();
  if (raw) {
    if (!/^\d{1,6}$/.test(raw)) return res.status(400).json({ error: '支区は数字で指定してください' });
    const shiku = String(Number(raw));
    const { rows } = await pool.query(
      `SELECT data, source, created_at FROM submissions WHERE status = 'pending' AND shiku = $1 ORDER BY created_at`, [shiku]);
    const fields = ['households', ...GROUP_KEYS];
    const totals = Object.fromEntries(CATEGORY_KEYS.map(c => [c, Object.fromEntries(fields.map(f => [f, 0]))]));
    const list = rows.map(r => {
      let people = 0, households = 0;
      for (const c of CATEGORY_KEYS) for (const f of fields) {
        const v = Number(r.data?.[c]?.[f]) || 0;
        totals[c][f] += v;
        if (f === 'households') households += v; else people += v;
      }
      return { created_at: r.created_at, people, households, admin: r.source === 'admin' };
    });
    out.shiku = { shiku, count: rows.length, totals, submissions: list };
  }
  res.set('Cache-Control', 'no-store');
  res.json(out);
}));

app.get('/api/health', wrap(async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
}));

// 第三者からの入力（常に「未集計」として保存）
app.post('/api/submissions', wrap(async (req, res) => {
  let b;
  try { b = normalizeBody(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
  const { rows } = await pool.query(
    `INSERT INTO submissions (status, shiku, reporter, note, data)
     VALUES ('pending', $1, $2, $3, $4) RETURNING id, created_at`,
    [b.shiku, b.reporter, b.note, b.data]
  );
  res.status(201).json({ ok: true, id: rows[0].id, created_at: rows[0].created_at });
}));

// 管理者ログイン
app.post('/api/admin/login', (req, res) => {
  if (rateLimited(`login:${req.ip}`)) return res.status(429).json({ error: '試行回数が多すぎます。しばらくしてから再度お試しください' });
  const pw = String((req.body || {}).password || '');
  if (!ADMIN_PASSWORD || !safeEqual(pw, ADMIN_PASSWORD)) return res.status(401).json({ error: 'パスワードが違います' });
  attempts.delete(`login:${req.ip}`);
  const t = issueToken('admin', ADMIN_TTL_MS);
  res.json({ token: t.token, expires_at: t.exp });
});

// 編集モードを有効にする（管理者ログイン中なら、パスワードなしで30分間）
app.post('/api/admin/unlock', requireAdmin, (req, res) => {
  const t = issueToken('edit', EDIT_TTL_MS);
  res.json({ token: t.token, expires_at: t.exp });
});

// 期間の一覧（未集計の件数・確定済みの月）
app.get('/api/admin/periods', requireAdmin, wrap(async (req, res) => {
  const [{ rows: p }, { rows: closings }] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS count FROM submissions WHERE status = 'pending'`),
    pool.query(`SELECT c.month, c.closed_at, COUNT(s.id)::int AS count
                  FROM closings c LEFT JOIN submissions s ON s.closing_id = c.id
                 GROUP BY c.id ORDER BY c.month DESC`),
  ]);
  const target = closeTargetMonth();
  res.json({
    pending_count: p[0].count,
    target_month: target,
    target_closed: closings.some(c => c.month === target),
    closings,
    can_edit: req.canEdit,
  });
}));

// 報告の取得: period=pending（未集計）または YYYY-MM（確定済みの月）
app.get('/api/admin/submissions', requireAdmin, wrap(async (req, res) => {
  const period = req.query.period;
  const cols = 'id, status, report_month, shiku, reporter, note, data, created_at, updated_at, source';
  let current, compareMonth, closing = null;

  if (period === 'pending') {
    ({ rows: current } = await pool.query(`SELECT ${cols} FROM submissions WHERE status = 'pending' ORDER BY created_at DESC`));
    // 比較対象 = 直近に確定した月
    const { rows } = await pool.query('SELECT month FROM closings ORDER BY month DESC LIMIT 1');
    compareMonth = rows[0]?.month || null;
  } else if (isValidMonth(period)) {
    ({ rows: current } = await pool.query(`SELECT ${cols} FROM submissions WHERE status = 'closed' AND report_month = $1 ORDER BY created_at DESC`, [period]));
    const { rows } = await pool.query('SELECT month, closed_at FROM closings WHERE month = $1', [period]);
    closing = rows[0] || null;
    compareMonth = prevMonth(period);
  } else {
    return res.status(400).json({ error: 'period=pending または YYYY-MM を指定してください' });
  }

  let previous = [];
  if (compareMonth) {
    ({ rows: previous } = await pool.query(`SELECT ${cols} FROM submissions WHERE status = 'closed' AND report_month = $1`, [compareMonth]));
  }
  res.json({ period, closing, compare_month: compareMonth, current, previous, target_month: closeTargetMonth() });
}));

// 「集計」: 未集計の報告を前月分として確定し、未集計をリセット
//  - 前月分が確定済みの場合は、編集モードがあり append=true のときだけ追加で確定できる
app.post('/api/admin/close', requireAdmin, wrap(async (req, res) => {
  const target = closeTargetMonth();
  const append = !!(req.body || {}).append;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE closings IN EXCLUSIVE MODE');
    const { rows: pend } = await client.query(`SELECT id FROM submissions WHERE status = 'pending' FOR UPDATE`);
    if (!pend.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: '未集計のデータがありません' });
    }
    let { rows: [closing] } = await client.query('SELECT id FROM closings WHERE month = $1', [target]);
    if (closing && !append) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `${Number(target.slice(5))}月分はすでに集計済みです`, code: 'ALREADY_CLOSED', month: target });
    }
    if (closing && !req.canEdit) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: LOCKED_MSG, code: 'EDIT_REQUIRED' });
    }
    if (!closing) {
      ({ rows: [closing] } = await client.query('INSERT INTO closings (month) VALUES ($1) RETURNING id', [target]));
    }
    const { rows: moved } = await client.query(
      `UPDATE submissions SET status = 'closed', report_month = $1, closing_id = $2 WHERE status = 'pending' RETURNING id`,
      [target, closing.id]
    );
    if (append) {  // 確定済みの月への追加は履歴に残す
      for (const r of moved) {
        await client.query(`INSERT INTO edit_logs (submission_id, action, after) VALUES ($1, 'append', $2)`, [r.id, { report_month: target }]);
      }
    }
    await client.query('COMMIT');
    res.json({ ok: true, month: target, count: moved.length, appended: append });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}));

// 確定の取り消し（編集モードが必要）: 該当月の報告を未集計に戻す
app.post('/api/admin/closings/:month/reopen', requireAdmin, wrap(async (req, res) => {
  if (!req.canEdit) return res.status(403).json({ error: LOCKED_MSG, code: 'EDIT_REQUIRED' });
  const month = req.params.month;
  if (!isValidMonth(month)) return res.status(400).json({ error: '月の指定が不正です' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [closing] } = await client.query('SELECT id FROM closings WHERE month = $1 FOR UPDATE', [month]);
    if (!closing) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'その月は確定されていません' }); }
    const { rows } = await client.query(
      `UPDATE submissions SET status = 'pending', report_month = NULL, closing_id = NULL
        WHERE closing_id = $1 RETURNING id`, [closing.id]);
    await client.query('DELETE FROM closings WHERE id = $1', [closing.id]);
    for (const r of rows) {
      await client.query(`INSERT INTO edit_logs (submission_id, action, before) VALUES ($1, 'reopen', $2)`, [r.id, { report_month: month }]);
    }
    await client.query('COMMIT');
    res.json({ ok: true, month, count: rows.length });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}));

// 支区ごとの合計がマイナスにならないか確認（period: 'pending' or 'YYYY-MM'）
async function assertNonNegative(db, period, shiku, newData, excludeId = null) {
  const where = period === 'pending' ? `status = 'pending'` : `status = 'closed' AND report_month = $3`;
  const params = [shiku, excludeId ?? -1];
  if (period !== 'pending') params.push(period);
  const { rows } = await db.query(`SELECT data FROM submissions WHERE shiku = $1 AND id <> $2 AND ${where}`, params);
  const fields = ['households', ...GROUP_KEYS];
  const labels = { households: '世帯数', souen: '壮年', fujin: '婦人', danshi: '男子', joshi: '女子', daigaku: '大学生', koukou: '高校生', chugaku: '中学生', shogaku: '小学生', nyuyoji: '乳幼児' };
  for (const c of CATEGORY_KEYS) {
    for (const f of fields) {
      const sum = rows.reduce((a, r) => a + (Number(r.data?.[c]?.[f]) || 0), 0) + (newData[c][f] || 0);
      if (sum < 0) {
        const e = new Error(`${shiku}支区の ${CATEGORY_LABELS[c]}・${labels[f]} が ${sum} になります。減らせるのは現在の合計までです`);
        e.status = 400; throw e;
      }
    }
  }
}

async function loadForChange(id, req, res) {
  if (!Number.isInteger(id)) { res.status(400).json({ error: 'IDが不正です' }); return null; }
  const { rows: [row] } = await pool.query('SELECT * FROM submissions WHERE id = $1', [id]);
  if (!row) { res.status(404).json({ error: '対象が見つかりません' }); return null; }
  if (row.status === 'closed' && !req.canEdit) { res.status(403).json({ error: LOCKED_MSG, code: 'EDIT_REQUIRED' }); return null; }
  return row;
}
const snapshot = (r) => ({ shiku: r.shiku, reporter: r.reporter, note: r.note, data: r.data, status: r.status, report_month: r.report_month });

// 管理者による数値の入力（増加・減少）
//  period=pending → 入力中に追加 / period=YYYY-MM → 確定済みの月に追加（編集モードが必要）
app.post('/api/admin/submissions', requireAdmin, wrap(async (req, res) => {
  const period = (req.body || {}).period;
  let b;
  try { b = normalizeBody({ ...req.body, reporter: '管理者' }, true); } catch (e) { return res.status(400).json({ error: e.message }); }
  let closing = null;
  if (period !== 'pending') {
    if (!isValidMonth(period)) return res.status(400).json({ error: '期間の指定が不正です' });
    ({ rows: [closing] } = await pool.query('SELECT id FROM closings WHERE month = $1', [period]));
    if (!closing) return res.status(404).json({ error: 'その月は確定されていません' });
    if (!req.canEdit) return res.status(403).json({ error: LOCKED_MSG, code: 'EDIT_REQUIRED' });
  }
  try { await assertNonNegative(pool, period, b.shiku, b.data); }
  catch (e) { if (e.status === 400) return res.status(400).json({ error: e.message }); throw e; }
  const { rows: [row] } = await pool.query(
    `INSERT INTO submissions (status, report_month, closing_id, shiku, reporter, note, data, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'admin') RETURNING *`,
    [closing ? 'closed' : 'pending', closing ? period : null, closing ? closing.id : null, b.shiku, b.reporter, b.note, b.data]
  );
  if (closing) {
    await pool.query(`INSERT INTO edit_logs (submission_id, action, after) VALUES ($1, 'insert', $2)`, [row.id, snapshot(row)]);
  }
  res.status(201).json({ ok: true, id: row.id });
}));

// 報告の編集（未集計=管理者 / 確定済み=編集モード）
app.put('/api/admin/submissions/:id', requireAdmin, wrap(async (req, res) => {
  const row = await loadForChange(Number(req.params.id), req, res);
  if (!row) return;
  let b;
  try { b = normalizeBody(req.body, row.source === 'admin'); } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    const per = row.status === 'closed' ? row.report_month.trim() : 'pending';
    await assertNonNegative(pool, per, b.shiku, b.data, row.id);
    if (b.shiku !== row.shiku) await assertNonNegative(pool, per, row.shiku, Object.fromEntries(CATEGORY_KEYS.map(c => [c, {}])), row.id);
  } catch (e) { if (e.status === 400) return res.status(400).json({ error: e.message }); throw e; }
  const { rows: [updated] } = await pool.query(
    `UPDATE submissions SET shiku = $1, reporter = $2, note = $3, data = $4, updated_at = NOW()
      WHERE id = $5 RETURNING *`, [b.shiku, b.reporter, b.note, b.data, row.id]);
  await pool.query(`INSERT INTO edit_logs (submission_id, action, before, after) VALUES ($1, 'update', $2, $3)`,
    [row.id, snapshot(row), snapshot(updated)]);
  res.json({ ok: true });
}));

// 報告の削除（未集計=管理者 / 確定済み=編集モード）
app.delete('/api/admin/submissions/:id', requireAdmin, wrap(async (req, res) => {
  const row = await loadForChange(Number(req.params.id), req, res);
  if (!row) return;
  // 削除後に（管理者の減少入力によって）マイナスにならないか確認
  const zero = Object.fromEntries(CATEGORY_KEYS.map(c => [c, {}]));
  try { await assertNonNegative(pool, row.status === 'closed' ? row.report_month.trim() : 'pending', row.shiku, zero, row.id); }
  catch (e) { if (e.status === 400) return res.status(400).json({ error: `削除すると${e.message.replace('。減らせるのは現在の合計までです', '')}。先に減少の入力を修正してください` }); throw e; }
  await pool.query('DELETE FROM submissions WHERE id = $1', [row.id]);
  await pool.query(`INSERT INTO edit_logs (submission_id, action, before) VALUES ($1, 'delete', $2)`, [row.id, snapshot(row)]);
  res.json({ ok: true });
}));

// ===== Excel 取り込み（期間のデータを丸ごと置き換え）と、取り込み前に戻す =====
const MAX_UPLOAD_ROWS = 5000;
const periodWhere = (period) => (period === 'pending'
  ? { sql: `status = 'pending'`, params: [] }
  : { sql: `status = 'closed' AND report_month = $1`, params: [period] });

// 対象期間の確認と権限チェック。確定済みの月なら closing を返す
async function resolvePeriod(db, period, req) {
  if (period === 'pending') return { ok: true, closing: null };
  if (!isValidMonth(period)) return { status: 400, error: '期間の指定が不正です' };
  const { rows: [closing] } = await db.query('SELECT id, closed_at FROM closings WHERE month = $1', [period]);
  if (!closing) return { status: 404, error: 'その月は確定されていません' };
  if (!req.canEdit) return { status: 403, error: LOCKED_MSG, code: 'EDIT_REQUIRED' };
  return { ok: true, closing };
}

// 期間のデータを rows で置き換える（実行前の状態を uploads に保存）
async function replacePeriod(client, { period, closing, rows, action, filename = '', restoredFrom = null }) {
  const w = periodWhere(period);
  const { rows: before } = await client.query(
    `SELECT id, shiku, reporter, note, data, source, created_at, updated_at FROM submissions WHERE ${w.sql} ORDER BY id FOR UPDATE`, w.params);
  const { rows: [hist] } = await client.query(
    `INSERT INTO uploads (period, action, filename, restored_from, before_rows, before_count, after_count)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, created_at`,
    [period, action, String(filename).slice(0, 200), restoredFrom, JSON.stringify(before), before.length, rows.length]);
  await client.query(`DELETE FROM submissions WHERE ${w.sql}`, w.params);
  for (const r of rows) {
    await client.query(
      `INSERT INTO submissions (status, report_month, closing_id, shiku, reporter, note, data, source, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [closing ? 'closed' : 'pending', closing ? period : null, closing ? closing.id : null,
        r.shiku, r.reporter || '', r.note || '', r.data, r.source === 'admin' ? 'admin' : 'input', r.created_at || new Date(), r.updated_at || null]);
  }
  return { history_id: hist.id, before_count: before.length, after_count: rows.length };
}

// Excel 取り込み: { period, filename, submissions: [{ shiku, reporter, note, source, created_at, data }] }
app.post('/api/admin/upload', requireAdmin, wrap(async (req, res) => {
  const { period, filename = '', submissions } = req.body || {};
  const target = await resolvePeriod(pool, period, req);
  if (!target.ok) return res.status(target.status).json({ error: target.error, code: target.code });
  if (!Array.isArray(submissions) || !submissions.length) return res.status(400).json({ error: '取り込むデータがありません' });
  if (submissions.length > MAX_UPLOAD_ROWS) return res.status(400).json({ error: `一度に取り込めるのは${MAX_UPLOAD_ROWS}件までです` });

  // 検証・正規化
  const rows = [];
  for (let i = 0; i < submissions.length; i++) {
    const s = submissions[i] || {};
    const source = s.source === 'admin' ? 'admin' : 'input';
    try {
      const b = normalizeBody(s, source === 'admin');
      const created = s.created_at ? new Date(s.created_at) : new Date();
      rows.push({ ...b, source, created_at: isNaN(created) ? new Date() : created });
    } catch (e) {
      return res.status(400).json({ error: `${i + 1}件目（${s.shiku ?? '?'}支区）：${e.message}` });
    }
  }
  // 支区ごとの合計がマイナスにならないか
  const totals = {};
  for (const r of rows) {
    totals[r.shiku] = totals[r.shiku] || {};
    for (const c of CATEGORY_KEYS) for (const f of ['households', ...GROUP_KEYS]) {
      const k = `${c}.${f}`;
      totals[r.shiku][k] = (totals[r.shiku][k] || 0) + (r.data[c][f] || 0);
    }
  }
  for (const [shiku, t] of Object.entries(totals)) {
    const neg = Object.entries(t).find(([, v]) => v < 0);
    if (neg) {
      const [c] = neg[0].split('.');
      return res.status(400).json({ error: `${shiku}支区の ${CATEGORY_LABELS[c]} の合計がマイナス（${neg[1]}）になります` });
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await replacePeriod(client, { period, closing: target.closing, rows, action: 'upload', filename });
    await client.query('COMMIT');
    res.json({ ok: true, ...result });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}));

// 取り込み履歴（period ごと）
app.get('/api/admin/uploads', requireAdmin, wrap(async (req, res) => {
  const period = req.query.period;
  if (period !== 'pending' && !isValidMonth(period)) return res.status(400).json({ error: '期間の指定が不正です' });
  const { rows } = await pool.query(
    `SELECT id, period, action, filename, restored_from, before_count, after_count, created_at
       FROM uploads WHERE period = $1 ORDER BY id DESC LIMIT 50`, [period]);
  res.json({ uploads: rows });
}));

// 取り込み（または復元）の直前の状態に戻す。今の状態も履歴に残すので、戻したこと自体も取り消せる
app.post('/api/admin/uploads/:id/restore', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'IDが不正です' });
  const { rows: [h] } = await pool.query('SELECT * FROM uploads WHERE id = $1', [id]);
  if (!h) return res.status(404).json({ error: '履歴が見つかりません' });
  const target = await resolvePeriod(pool, h.period, req);
  if (!target.ok) return res.status(target.status).json({ error: target.error, code: target.code });

  // 取り込みのあとに「集計」や「確定の取り消し」があった場合は、データの範囲が変わっているので戻さない
  if (h.period === 'pending') {
    const { rows: [c] } = await pool.query('SELECT COUNT(*)::int AS n FROM closings WHERE closed_at > $1', [h.created_at]);
    const { rows: [r] } = await pool.query(`SELECT COUNT(*)::int AS n FROM edit_logs WHERE action = 'reopen' AND at > $1`, [h.created_at]);
    if (c.n || r.n) return res.status(409).json({ error: 'この取り込みのあとに「集計」または「確定の取り消し」が行われたため、戻せません' });
  } else if (new Date(target.closing.closed_at) > new Date(h.created_at)) {
    return res.status(409).json({ error: 'この取り込みのあとに、この月の確定がやり直されたため、戻せません' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await replacePeriod(client, {
      period: h.period, closing: target.closing, rows: h.before_rows, action: 'restore',
      filename: h.filename, restoredFrom: h.id,
    });
    await client.query('COMMIT');
    res.json({ ok: true, ...result });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}));

// 編集履歴
app.get('/api/admin/edit-logs', requireAdmin, wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM edit_logs ORDER BY at DESC LIMIT 200');
  res.json({ logs: rows });
}));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'サーバーエラーが発生しました' });
});

if (require.main === module) {
  initDb()
    .then(() => app.listen(PORT, () => console.log(`API listening on :${PORT}（集計先: ${closeTargetMonth()}）`)))
    .catch(e => { console.error('DB初期化に失敗しました', e); process.exit(1); });
}

module.exports = { closeTargetMonth, currentYm };
