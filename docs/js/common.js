// 共通ユーティリティ
(function () {
  const C = window.APP_CONFIG;

  const catLabel = (c) => `${c.name}・${c.sub}${c.region ? `（${c.region}）` : ''}`;
  const catShort = (c) => `${c.code}${c.region ? ` ${c.region}` : ''}`;

  function ym(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }
  function shiftMonth(m, diff) {
    let [y, mo] = m.split('-').map(Number);
    mo += diff;
    while (mo < 1) { mo += 12; y -= 1; }
    while (mo > 12) { mo -= 12; y += 1; }
    return `${y}-${String(mo).padStart(2, '0')}`;
  }
  function monthLabel(m) {
    const [y, mo] = m.split('-').map(Number);
    return `${y}年${mo}月`;
  }
  function reiwa(m) {
    const [y, mo] = m.split('-').map(Number);
    return { year: y - 2018, month: mo };
  }

  function emptyRow() {
    const r = { households: 0, people: 0 };
    C.GROUPS.forEach(g => { r[g.key] = 0; });
    return r;
  }
  function emptyCats() {
    const o = {};
    C.CATEGORIES.forEach(c => { o[c.key] = emptyRow(); });
    return o;
  }
  function rowPeople(row) {
    return C.GROUPS.reduce((s, g) => s + (Number(row?.[g.key]) || 0), 0);
  }

  // 報告配列を集計 → { cats: {A1D: row,...}, byShiku: { '11': {cats} } , count, shikuCount }
  function aggregate(subs) {
    const cats = emptyCats();
    const byShiku = {};
    for (const s of subs) {
      if (!byShiku[s.shiku]) byShiku[s.shiku] = { cats: emptyCats(), notes: [] };
      if (s.note) byShiku[s.shiku].notes.push(s.note);
      for (const c of C.CATEGORIES) {
        const src = s.data?.[c.key] || {};
        for (const target of [cats[c.key], byShiku[s.shiku].cats[c.key]]) {
          target.households += Number(src.households) || 0;
          C.GROUPS.forEach(g => { target[g.key] += Number(src[g.key]) || 0; });
          target.people = rowPeople(target);
        }
      }
    }
    return { cats, byShiku, count: subs.length, shikuCount: Object.keys(byShiku).length };
  }

  // 成果明細表用：支区1つ分の成果
  function seika(cats) {
    const p = (k) => cats[k].people;
    const r = {
      A1D: p('A1D'), A1F: p('A1F'), A2D: p('A2D'), A2F: p('A2F'),
      B1: p('B1'), B2: p('B2'), B3: p('B3'),
    };
    r.domestic = r.A1D + r.A2D + (C.SEIKA_INCLUDES_B ? r.B1 + r.B2 + r.B3 : 0);
    r.foreign = r.A1F + r.A2F;
    r.total = r.domestic + r.foreign;
    return r;
  }

  function sortShiku(list) {
    return [...new Set(list)].sort((a, b) => Number(a) - Number(b) || String(a).localeCompare(String(b)));
  }

  async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    const token = sessionStorage.getItem('adminToken');
    if (token && path.startsWith('/api/admin/')) headers.Authorization = `Bearer ${token}`;
    const edit = editToken();
    if (edit && path.startsWith('/api/admin/')) headers['X-Edit-Token'] = edit;
    let res;
    try {
      res = await fetch(C.API_BASE + path, { ...opts, headers });
    } catch {
      throw new Error('サーバーに接続できませんでした。通信環境を確認してください');
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(body.error || `エラーが発生しました (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return body;
  }

  // 編集権限トークン（期限切れなら破棄）
  function editToken() {
    const t = sessionStorage.getItem('editToken');
    const exp = Number(sessionStorage.getItem('editExp') || 0);
    if (t && exp > Date.now()) return t;
    sessionStorage.removeItem('editToken'); sessionStorage.removeItem('editExp');
    return null;
  }
  function editRemainingMin() {
    return editToken() ? Math.max(1, Math.ceil((Number(sessionStorage.getItem('editExp')) - Date.now()) / 60000)) : 0;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function toast(msg, type = 'info') {
    let el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
    el.textContent = msg;
    el.className = `toast show ${type}`;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.className = 'toast'; }, 3200);
  }

  window.U = { catLabel, catShort, ym, shiftMonth, monthLabel, reiwa, emptyRow, emptyCats, rowPeople, aggregate, seika, sortShiku, api, esc, toast, editToken, editRemainingMin };
})();
