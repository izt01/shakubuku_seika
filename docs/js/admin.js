(function () {
  const C = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);

  if (!sessionStorage.getItem('adminToken')) { location.replace('login.html'); return; }

  let period = new URLSearchParams(location.search).get('period') || 'pending';
  let periods = { pending_count: 0, closings: [], target_month: '', target_closed: false };
  let raw = { current: [], previous: [], compare_month: null, closing: null };
  const excludedShiku = new Set();             // 除外した支区（新しい支区は自動で選択状態）
  const selCats = new Set(C.CATEGORIES.map(c => c.key));
  const selGroups = new Set(C.GROUPS.map(g => g.key));
  const charts = {};
  let matrixMode = 'cur';

  const isPending = () => period === 'pending';
  const curLabel = () => (isPending() ? '入力中' : U.monthLabel(period));
  const prevLabel = () => (raw.compare_month ? U.monthLabel(raw.compare_month) : '比較なし');
  const monthNum = (m) => Number(m.slice(5));

  // ---------- ヘッダー ----------
  $('period').addEventListener('change', (e) => setPeriod(e.target.value));
  $('logout').addEventListener('click', () => {
    ['adminToken', 'editToken', 'editExp'].forEach(k => sessionStorage.removeItem(k));
    location.replace('login.html');
  });
  $('filter-toggle').addEventListener('click', () => $('filters').classList.toggle('collapsed'));
  $('close-btn').addEventListener('click', openCloseDialog);
  $('lock-btn').addEventListener('click', () => (U.editToken() ? lockEdit() : openUnlockDialog()));

  function setPeriod(p) {
    period = p;
    history.replaceState(null, '', `?period=${p}`);
    load();
  }

  function renderPeriodSelect() {
    const opts = [`<option value="pending">入力中（未集計 ${periods.pending_count}件）</option>`]
      .concat(periods.closings.map(c => `<option value="${c.month}">${U.monthLabel(c.month)}分（確定）</option>`));
    $('period').innerHTML = opts.join('');
    if (period !== 'pending' && !periods.closings.some(c => c.month === period)) period = 'pending';
    $('period').value = period;
  }

  function renderLockBtn() {
    const min = U.editRemainingMin();
    const b = $('lock-btn');
    b.classList.toggle('unlocked', !!min);
    b.textContent = min ? `🔓 編集可（残り${min}分）` : '🔒 編集権限';
    b.title = min ? 'クリックで編集権限を終了' : '確定済みデータを編集するにはパスワードが必要です';
  }
  setInterval(() => {
    const before = $('lock-btn').classList.contains('unlocked');
    renderLockBtn();
    if (before && !U.editToken()) { U.toast('編集権限の有効期限が切れました'); render(); }
  }, 30000);

  // ---------- フィルター ----------
  const chip = (group, value, label, checked) =>
    `<label class="chip"><input type="checkbox" data-g="${group}" value="${U.esc(value)}" ${checked ? 'checked' : ''}><span>${label}</span></label>`;

  $('f-cat').innerHTML = C.CATEGORIES.map(c => chip('cat', c.key, U.catShort(c), true)).join('');
  $('f-group').innerHTML = C.GROUPS.map(g => chip('group', g.key, g.name, true)).join('');

  function renderShikuChips() {
    const list = U.sortShiku([...raw.current, ...raw.previous].map(s => s.shiku));
    $('f-shiku').innerHTML = list.length
      ? list.map(s => chip('shiku', s, `${s}支区`, !excludedShiku.has(s))).join('')
      : '<span class="muted">報告がありません</span>';
  }

  document.querySelector('.filters').addEventListener('change', (e) => {
    const t = e.target;
    if (!t.dataset.g) return;
    if (t.dataset.g === 'shiku') t.checked ? excludedShiku.delete(t.value) : excludedShiku.add(t.value);
    if (t.dataset.g === 'cat') t.checked ? selCats.add(t.value) : selCats.delete(t.value);
    if (t.dataset.g === 'group') t.checked ? selGroups.add(t.value) : selGroups.delete(t.value);
    render();
  });
  document.querySelector('.filters').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const box = b.dataset.all || b.dataset.none;
    if (box) {
      $(box).querySelectorAll('input').forEach(i => { i.checked = !!b.dataset.all; i.dispatchEvent(new Event('change', { bubbles: true })); });
    }
    if (b.dataset.prefix) {
      $('f-cat').querySelectorAll('input').forEach(i => { i.checked = i.value.startsWith(b.dataset.prefix); i.dispatchEvent(new Event('change', { bubbles: true })); });
    }
  });

  let uploads = [];

  // ---------- データ取得 ----------
  async function load() {
    $('content').innerHTML = '<div class="loading">読み込み中…</div>';
    try {
      periods = await U.api('/api/admin/periods');
      renderPeriodSelect();
      renderLockBtn();
      [raw, { uploads }] = await Promise.all([
        U.api(`/api/admin/submissions?period=${period}`),
        // API が古いバージョンのままでも画面全体は表示できるようにする
        U.api(`/api/admin/uploads?period=${period}`).catch((e) => {
          if (e.status === 404) { console.warn('アップロード履歴のAPIがありません。backend を更新してください'); return { uploads: [] }; }
          throw e;
        }),
      ]);
      renderShikuChips();
      render();
    } catch (e) {
      if (e.status === 401) { sessionStorage.removeItem('adminToken'); location.replace('login.html'); return; }
      $('content').innerHTML = `<div class="card card-pad" style="margin-top:16px">${U.esc(e.message)} <button class="btn btn-sm" onclick="location.reload()">再読み込み</button></div>`;
    }
  }

  // ---------- 集計 ----------
  const filterShiku = (subs) => subs.filter(s => !excludedShiku.has(s.shiku));
  const peopleOf = (row) => [...selGroups].reduce((s, g) => s + (row[g] || 0), 0);

  function summarize(agg) {
    const cats = C.CATEGORIES.filter(c => selCats.has(c.key));
    let people = 0, hh = 0;
    cats.forEach(c => { people += peopleOf(agg.cats[c.key]); hh += agg.cats[c.key].households; });
    const seika = ['A1D', 'A1F', 'A2D', 'A2F', ...(C.SEIKA_INCLUDES_B ? ['B1', 'B2', 'B3'] : [])]
      .reduce((s, k) => s + peopleOf(agg.cats[k]), 0);
    return { people, hh, seika };
  }

  function deltaHtml(cur, prev, unit = '') {
    const d = cur - prev;
    const cls = d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
    const sign = d > 0 ? '▲ +' : d < 0 ? '▼ −' : '±';
    const pct = prev > 0 ? `（${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d / prev * 100))}%）` : '';
    if (!raw.compare_month) return '<span class="delta flat">比較できる確定月がありません</span>';
    return `<span class="delta ${cls}">${prevLabel()} ${prev}${unit} → ${sign}${Math.abs(d)}${unit}${pct}</span>`;
  }

  // ---------- 描画 ----------
  function render() {
    const curSubs = filterShiku(raw.current);
    const prevSubs = filterShiku(raw.previous);
    const cur = U.aggregate(curSubs);
    const prev = U.aggregate(prevSubs);
    const sc = summarize(cur), sp = summarize(prev);
    const filtered = excludedShiku.size || selCats.size < C.CATEGORIES.length || selGroups.size < C.GROUPS.length;

    const shikuList = U.sortShiku([...Object.keys(cur.byShiku), ...Object.keys(prev.byShiku)]);

    $('content').innerHTML = `
      ${bannerHtml()}
      <div class="kpis">
        <div class="card kpi"><div class="label">人数合計</div><div class="value">${sc.people}<small>人</small></div>${deltaHtml(sc.people, sp.people, '人')}</div>
        <div class="card kpi"><div class="label">世帯数合計</div><div class="value">${sc.hh}<small>世帯</small></div>${deltaHtml(sc.hh, sp.hh, '世帯')}</div>
        <div class="card kpi"><div class="label">成果（御授戒${C.SEIKA_INCLUDES_B ? '＋勧誡' : ''}）</div><div class="value">${sc.seika}<small>人</small></div>${deltaHtml(sc.seika, sp.seika, '人')}</div>
        <div class="card kpi"><div class="label">報告件数</div><div class="value">${cur.count}<small>件</small></div><span class="delta flat">${cur.shikuCount}支区から報告</span></div>
      </div>
      ${filtered ? '<p class="muted" style="margin:-6px 0 12px">※ 絞り込み条件が適用されています（世帯数は区分の絞り込み対象外）</p>' : ''}

      <div class="charts">
        <section class="card card-pad">
          <div class="toolbar"><h2 class="section-title" style="margin:0">項目別 人数</h2><div class="spacer"></div>${legend()}</div>
          <div class="chart-box"><canvas id="ch-cat" aria-label="項目別人数の前月比較グラフ" role="img"></canvas></div>
        </section>
        <section class="card card-pad">
          <div class="toolbar"><h2 class="section-title" style="margin:0">区分別 人数</h2><div class="spacer"></div>${legend()}</div>
          <div class="chart-box"><canvas id="ch-group" aria-label="区分別人数の前月比較グラフ" role="img"></canvas></div>
        </section>
        <section class="card card-pad full">
          <div class="toolbar"><h2 class="section-title" style="margin:0">支区別 人数</h2><div class="spacer"></div>${legend()}</div>
          <div class="chart-box"><canvas id="ch-shiku" aria-label="支区別人数の前月比較グラフ" role="img"></canvas></div>
        </section>
      </div>

      <section class="card card-pad" style="margin-top:12px">
        <div class="toolbar" style="margin-bottom:10px">
          <h2 class="section-title" style="margin:0">集計表 <span class="hint">（報告書の形式）</span></h2>
          <div class="spacer"></div>
          <div class="tabs" id="mx-tabs">
            <button data-m="cur" class="${matrixMode === 'cur' ? 'on' : ''}">${curLabel()}</button>
            <button data-m="prev" class="${matrixMode === 'prev' ? 'on' : ''}" ${raw.compare_month ? '' : 'disabled'}>${prevLabel()}</button>
            <button data-m="diff" class="${matrixMode === 'diff' ? 'on' : ''}">増減</button>
          </div>
        </div>
        <div class="table-scroll">${matrixTable(cur, prev)}</div>
      </section>

      <section class="card card-pad" style="margin-top:12px">
        <h2 class="section-title">支区別 前月比較</h2>
        <div class="table-scroll">${shikuTable(cur, prev, shikuList)}</div>
      </section>

      <section class="card card-pad" style="margin-top:12px">
        <div class="toolbar" style="margin-bottom:10px">
          <h2 class="section-title" style="margin:0">出力・取り込み</h2>
          <div class="spacer"></div>
          <button class="btn btn-upload" data-act="upload">⬆ Excelをアップロード（上書き）${!isPending() && !U.editToken() ? ' 🔒' : ''}</button>
        </div>
        <div class="toolbar">
          <button class="btn btn-primary" id="pdf-meisai">📄 成果明細表 PDF（講中報告用）</button>
          <button class="btn btn-primary" id="pdf-report">📄 成果報告書 PDF（宗務院報告用）</button>
          <button class="btn btn-excel" id="xlsx">📊 Excel（帳票2種＋明細）</button>
          <button class="btn" id="csv">CSV ダウンロード</button>
        </div>
        <p class="muted" style="margin:8px 0 0">成果報告書・Excelの報告書シート・明細シートは「支区」の絞り込みが反映されます。項目・区分の絞り込みは帳票には反映されません（全項目を出力）。Excelは合計・成果の欄が数式なので、Excel上で数字を直すと合計も変わります。<br>
          「アップロード」は、出力したExcelの「報告明細」シートを読み込み、表示中の期間（${isPending() ? '入力中' : U.monthLabel(period) + '分'}）のデータを<b>すべて置き換えます</b>。置き換える前の状態は履歴に残り、元に戻せます。</p>
      </section>
      ${uploadHistoryHtml()}

      <section class="card card-pad" style="margin-top:12px">
        <div class="toolbar" style="margin-bottom:10px">
          <h2 class="section-title" style="margin:0">報告一覧 <span class="hint">${isPending() ? '入力中（未集計）' : U.monthLabel(period) + '分'}・${curSubs.length}件</span></h2>
          <div class="spacer"></div>
          <button class="btn btn-sm btn-primary" data-act="adjust">＋ 数値を入力（増加・減少）${!isPending() && !U.editToken() ? ' 🔒' : ''}</button>
        </div>
        <div class="subs-list">${curSubs.length ? curSubs.map(subItem).join('') : `<p class="muted">${isPending() ? '未集計の報告はありません（集計後はリセットされます）' : 'この月の報告はありません'}</p>`}</div>
      </section>`;

    drawCharts(cur, prev, shikuList);

    $('mx-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      matrixMode = b.dataset.m; render();
    });
    $('pdf-meisai').addEventListener('click', () => runPdf(() => PDF.meisai(pdfMonth(), raw.current, raw.previous, { draft: isPending(), compareMonth: raw.compare_month })));
    $('pdf-report').addEventListener('click', () => runPdf(() => PDF.report(pdfMonth(), curSubs, excludedShiku.size ? U.sortShiku(curSubs.map(s => s.shiku)) : null, { draft: isPending() })));
    $('csv').addEventListener('click', () => downloadCsv(curSubs));
    $('xlsx').addEventListener('click', () => runPdf(() => XLSX_EXPORT.download({
      month: pdfMonth(), curSubs: raw.current, prevSubs: raw.previous, reportSubs: curSubs,
      shikuFilter: excludedShiku.size ? U.sortShiku(curSubs.map(s => s.shiku)) : null, draft: isPending(),
    }), 'Excel'));
    document.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => del(b.dataset.del, b.dataset.label)));
    document.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openEditDialog(Number(b.dataset.edit))));
    document.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => ({ close: openCloseDialog, unlock: openUnlockDialog, reopen: openReopenDialog, adjust: openAdjustDialog, upload: openUploadDialog }[b.dataset.act])()));
    document.querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', () => openRestoreDialog(Number(b.dataset.restore))));
  }

  function legend() {
    return `<div class="legend"><span><i style="background:var(--series-prev)"></i>${prevLabel()}</span><span><i style="background:var(--series-cur)"></i>${curLabel()}</span></div>`;
  }

  function matrixTable(cur, prev) {
    const val = (k, f) => {
      const a = f === 'people' ? peopleOfAll(cur.cats[k]) : cur.cats[k][f];
      const b = f === 'people' ? peopleOfAll(prev.cats[k]) : prev.cats[k][f];
      return matrixMode === 'cur' ? a : matrixMode === 'prev' ? b : a - b;
    };
    const fmt = (v) => matrixMode === 'diff' ? (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0') : v;
    const cls = (v, dim) => [v === 0 ? 'zero' : '', matrixMode === 'diff' && v > 0 ? 'up' : '', matrixMode === 'diff' && v < 0 ? 'down' : '', dim ? 'dim' : ''].join(' ');
    const cats = C.CATEGORIES;
    const rowTotal = (f) => cats.filter(c => selCats.has(c.key)).reduce((s, c) => s + val(c.key, f), 0);
    const tr = (label, f, extra = '', dimRow = false) =>
      `<tr class="${extra}"><th>${label}</th>${cats.map(c => { const v = val(c.key, f); return `<td class="${cls(v, dimRow || !selCats.has(c.key))}">${fmt(v)}</td>`; }).join('')}<td class="${cls(rowTotal(f), dimRow)}"><b>${fmt(rowTotal(f))}</b></td></tr>`;
    return `<table class="data"><thead>
      <tr><th rowspan="2">区分</th>${cats.map(c => `<th>${c.code}<br><small>${c.sub}</small></th>`).join('')}<th rowspan="2">合計<br><small>(選択項目)</small></th></tr>
      <tr>${cats.map(c => `<th><small>${c.region || '—'}</small></th>`).join('')}</tr></thead><tbody>
      ${tr('世帯数', 'households')}
      ${tr('人数計', 'people', 'total sep')}
      ${C.GROUPS.map(g => tr(g.name, g.key, g.key === 'joshi' ? 'sep' : '', !selGroups.has(g.key))).join('')}
      </tbody></table>`;
  }
  // 集計表の「人数計」は区分の絞り込みを反映
  function peopleOfAll(row) { return peopleOf(row); }

  function shikuTable(cur, prev, list) {
    if (!list.length) return '<p class="muted">データがありません</p>';
    const sum = (agg, s) => {
      const b = agg.byShiku[s];
      if (!b) return { people: 0, hh: 0 };
      return summarize({ cats: b.cats });
    };
    let tc = { people: 0, hh: 0 }, tp = { people: 0, hh: 0 };
    const d = (a, b) => { const v = a - b; return `<td class="${v > 0 ? 'up' : v < 0 ? 'down' : 'zero'}">${v > 0 ? '+' + v : v < 0 ? '−' + (-v) : '0'}</td>`; };
    const rows = list.map(s => {
      const c = sum(cur, s), p = sum(prev, s);
      tc.people += c.people; tc.hh += c.hh; tp.people += p.people; tp.hh += p.hh;
      return `<tr><th>${U.esc(s)}支区</th><td>${c.people}</td><td>${p.people}</td>${d(c.people, p.people)}<td>${c.hh}</td><td>${p.hh}</td>${d(c.hh, p.hh)}</tr>`;
    }).join('');
    return `<table class="data"><thead>
      <tr><th rowspan="2">支区</th><th colspan="3">人数</th><th colspan="3">世帯数</th></tr>
      <tr><th>${curLabel()}</th><th>${prevLabel()}</th><th>増減</th><th>${curLabel()}</th><th>${prevLabel()}</th><th>増減</th></tr></thead>
      <tbody>${rows}<tr class="total"><th>合計</th><td>${tc.people}</td><td>${tp.people}</td>${d(tc.people, tp.people)}<td>${tc.hh}</td><td>${tp.hh}</td>${d(tc.hh, tp.hh)}</tr></tbody></table>`;
  }

  const canChange = (s) => s.status !== 'closed' || !!U.editToken();
  const fmtTime = (iso) => {
    const t = new Date(iso);
    return `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  };

  const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');

  function subItem(s) {
    const agg = U.aggregate([s]);
    let people = 0, hh = 0;
    C.CATEGORIES.forEach(c => { people += agg.cats[c.key].people; hh += agg.cats[c.key].households; });
    const lines = C.CATEGORIES.filter(c => agg.cats[c.key].people || agg.cats[c.key].households).map(c => {
      const r = agg.cats[c.key];
      return `<div>${c.code}${c.region ? ' ' + c.region : ''} ${c.name}・${c.sub}：${r.people}人／${r.households}世帯 <span class="muted">（${C.GROUPS.filter(g => r[g.key]).map(g => g.name + r[g.key]).join('・')}）</span></div>`;
    }).join('');
    const when = fmtTime(s.created_at);
    const actions = canChange(s)
      ? `<div class="sub-actions"><button class="btn btn-sm" data-edit="${s.id}">編集</button>
         <button class="btn btn-sm btn-danger" data-del="${s.id}" data-label="${U.esc(s.shiku)}支区 ${when} の報告">削除</button></div>`
      : '<span class="tag lock" title="編集権限で解除すると変更できます">🔒 確定済み</span>';
    return `<div class="sub-item">
      <div><div class="main">${U.esc(s.shiku)}支区　${s.source === 'admin' ? `${signed(people)}人／${signed(hh)}世帯 <span class="tag ${people < 0 || hh < 0 ? 'minus' : 'plus'}">管理者入力</span>` : `${people}人／${hh}世帯`} ${s.updated_at ? `<span class="tag edited" title="${fmtTime(s.updated_at)} に編集">編集済み</span>` : ''}</div>
      <div class="meta">${when}${s.reporter ? '・' + U.esc(s.reporter) : ''}${s.note ? '・備考：' + U.esc(s.note) : ''}</div></div>
      ${actions}
      <details><summary>内訳</summary>${lines}</details></div>`;
  }

  async function del(id, label) {
    const locked = raw.current.find(x => x.id === Number(id))?.status === 'closed';
    if (!confirm(`${label}を削除しますか？${locked ? '\n※ 確定済みのデータです。集計結果が変わります。' : ''}\nこの操作は取り消せません。`)) return;
    try {
      await U.api(`/api/admin/submissions/${id}`, { method: 'DELETE' });
      U.toast('削除しました', 'success');
      load();
    } catch (e) { handleError(e); }
  }

  function handleError(e) {
    if (e.status === 401) { sessionStorage.removeItem('adminToken'); location.replace('login.html'); return; }
    if (e.status === 403) { sessionStorage.removeItem('editToken'); renderLockBtn(); render(); }
    U.toast(e.message, 'error');
  }

  // PDFのタイトルに使う月（未集計は「集計したら確定する月」）
  // 未集計: 直近の確定月の翌月（確定月がなければ「今集計した場合の月」）を仮の月とする
  const pdfMonth = () => {
    if (!isPending()) return period;
    return raw.compare_month ? U.shiftMonth(raw.compare_month, 1) : periods.target_month;
  };

  // ---------- 状態バナー ----------
  function bannerHtml() {
    const tm = periods.target_month;
    if (isPending()) {
      const note = periods.target_closed
        ? `${monthNum(tm)}月分はすでに確定済みです。今「集計」すると、編集権限で${monthNum(tm)}月分に追加できます`
        : `「集計」を押すと、この時点の入力が <b>${U.monthLabel(tm)}分</b> として確定し、入力中のデータはリセットされます`;
      return `<div class="banner pending"><div class="grow"><b>入力中（未集計）</b>　${raw.current.length}件<br><span class="muted">${note}</span></div>
        <button class="btn btn-close" data-act="close" ${raw.current.length ? '' : 'disabled'}>集計する</button></div>`;
    }
    const unlocked = !!U.editToken();
    const closedAt = raw.closing ? `${fmtTime(raw.closing.closed_at)} に集計` : '';
    return `<div class="banner closed ${unlocked ? 'unlocked' : ''}"><div class="grow">
        <b>${unlocked ? '🔓' : '🔒'} ${U.monthLabel(period)}分　確定済み</b>　<span class="muted">${closedAt}</span><br>
        <span class="muted">${unlocked ? '編集権限が有効です。編集・削除・確定の取り消しができます' : '確定済みのデータは変更できません。変更が必要な場合は編集権限を有効にしてください'}</span></div>
        ${unlocked ? '<button class="btn btn-sm btn-danger" data-act="reopen">確定を取り消す</button>' : '<button class="btn btn-sm" data-act="unlock">🔒 編集権限を有効にする</button>'}
      </div>`;
  }

  // ---------- モーダル ----------
  function modal(title, body, actions, wide = false) {
    $('modal-title').textContent = title;
    $('modal-body').innerHTML = body;
    $('modal-actions').innerHTML = '';
    $('modal').querySelector('.modal').classList.toggle('wide', wide);
    actions.forEach(a => {
      const b = document.createElement('button');
      b.className = `btn ${a.cls || ''}`; b.textContent = a.label; b.type = 'button';
      b.addEventListener('click', async () => {
        if (!a.onClick) return closeModal();
        b.disabled = true;
        try { await a.onClick(b); } finally { b.disabled = false; }
      });
      $('modal-actions').appendChild(b);
    });
    $('modal').classList.add('show');
    const first = $('modal-body').querySelector('input, select');
    (first || $('modal-actions').lastChild).focus();
  }
  function closeModal() { $('modal').classList.remove('show'); }
  $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  // ---------- 集計（確定） ----------
  async function openCloseDialog() {
    try { periods = await U.api('/api/admin/periods'); } catch (e) { return handleError(e); }
    const tm = periods.target_month, n = periods.pending_count;
    if (!n) { U.toast('未集計のデータがありません'); return; }
    if (!periods.target_closed) {
      modal('集計（確定）', `
        <p class="big-month">${U.monthLabel(tm)}分として確定</p>
        <p>入力中（未集計）の <b>${n}件</b> を <b>${U.monthLabel(tm)}分</b> として保存し、入力中のデータをリセットします。</p>
        <div class="notice">集計した日の前月分として保存されます（例：12/1に集計 → 11月分）。<br>確定したデータは、編集権限がないと変更できません。</div>`,
        [{ label: 'キャンセル' }, { label: `${monthNum(tm)}月分として確定する`, cls: 'btn-close', onClick: () => doClose(false) }]);
      return;
    }
    // 前月分がすでに確定済み → 追加確定（編集権限が必要）
    const unlocked = !!U.editToken();
    modal('集計（追加で確定）', `
      <p><b>${U.monthLabel(tm)}分はすでに確定済み</b>です。</p>
      <p>入力中の <b>${n}件</b> を ${U.monthLabel(tm)}分に<b>追加</b>して確定できます（確定済みデータの変更になるため編集権限が必要です）。</p>
      <div class="notice warn">翌月分として残したい場合は、来月の集計まで待ってください。</div>`,
      unlocked
        ? [{ label: 'キャンセル' }, { label: `${monthNum(tm)}月分に追加する`, cls: 'btn-close', onClick: () => doClose(true) }]
        : [{ label: 'キャンセル' }, { label: '編集権限を有効にする', cls: 'btn-primary', onClick: () => openUnlockDialog(() => openCloseDialog()) }]);
  }

  async function doClose(append) {
    try {
      const r = await U.api('/api/admin/close', { method: 'POST', body: JSON.stringify({ append }) });
      closeModal();
      U.toast(`${U.monthLabel(r.month)}分として${r.count}件を${append ? '追加' : ''}確定しました`, 'success');
      setPeriod(r.month);
    } catch (e) {
      if (e.status === 409) { openCloseDialog(); return; }
      closeModal(); handleError(e);
    }
  }

  // ---------- 編集権限 ----------
  function openUnlockDialog(after) {
    modal('編集権限', `
      <p class="muted" style="margin-top:0">確定済みデータを編集するための特別パスワードを入力してください。有効時間は30分です。</p>
      <form id="unlock-form" class="field"><label for="edit-pw">編集権限パスワード</label>
        <input id="edit-pw" class="input" type="password" autocomplete="off" required></form>
      <p class="err" id="unlock-err" role="alert"></p>`,
      [{ label: 'キャンセル' }, { label: '有効にする', cls: 'btn-primary', onClick: () => doUnlock(after) }]);
    $('unlock-form').addEventListener('submit', (e) => { e.preventDefault(); doUnlock(after); });
  }
  async function doUnlock(after) {
    try {
      const r = await U.api('/api/admin/unlock', { method: 'POST', body: JSON.stringify({ password: $('edit-pw').value }) });
      sessionStorage.setItem('editToken', r.token);
      sessionStorage.setItem('editExp', String(r.expires_at));
      closeModal();
      U.toast('編集権限を有効にしました（30分）', 'success');
      renderLockBtn(); render();
      if (typeof after === 'function') after();
    } catch (e) {
      if (e.status === 401 && !/再ログイン/.test(e.message)) { $('unlock-err').textContent = e.message; $('edit-pw').select(); return; }
      closeModal(); handleError(e);
    }
  }
  function lockEdit() {
    sessionStorage.removeItem('editToken'); sessionStorage.removeItem('editExp');
    renderLockBtn(); render();
    U.toast('編集権限を終了しました');
  }

  // ---------- 確定の取り消し ----------
  function openReopenDialog() {
    modal('確定の取り消し', `
      <p><b>${U.monthLabel(period)}分</b>の確定を取り消し、${raw.current.length}件の報告を「入力中（未集計）」に戻します。</p>
      <div class="notice warn">入力中のデータと合わせて、次の「集計」でまとめて確定されます。</div>`,
      [{ label: 'キャンセル' }, { label: '確定を取り消す', cls: 'btn-danger', onClick: async () => {
        try {
          const r = await U.api(`/api/admin/closings/${period}/reopen`, { method: 'POST', body: '{}' });
          closeModal();
          U.toast(`${U.monthLabel(r.month)}分の確定を取り消しました（${r.count}件を未集計に戻しました）`, 'success');
          setPeriod('pending');
        } catch (e) { closeModal(); handleError(e); }
      } }]);
  }

  // ---------- 報告の編集 ----------
  // 入力表（報告書と同じ並び）。values: { A1D: {households, souen, ...}, ... }
  function inputMatrix(values = {}) {
    const groups = [];
    C.CATEGORIES.forEach(c => {
      const last = groups[groups.length - 1];
      if (last && last.code === c.code) last.items.push(c); else groups.push({ code: c.code, items: [c] });
    });
    const first = new Set(groups.map(g => g.items[0].key));
    const inp = (c, f) => `<td${first.has(c.key) ? ' class="bl"' : ''}><input inputmode="numeric" maxlength="5" data-ec="${c.key}" data-ef="${f}" value="${(values[c.key] || {})[f] || ''}" aria-label="${U.catLabel(c)} ${f === 'households' ? '世帯数' : C.GROUPS.find(g => g.key === f).name}"></td>`;
    const row = (label, f, cls = '') => `<tr class="${cls}"><th>${label}</th>${C.CATEGORIES.map(c => inp(c, f)).join('')}</tr>`;
    return `<table class="matrix"><thead>
      <tr><th rowspan="2">項目</th>${groups.map(g => `<th colspan="${g.items.length}" class="bl">${g.code}<br><small>${g.items[0].name}・${g.items[0].sub}</small></th>`).join('')}</tr>
      <tr>${groups.map(g => g.items.map((c, i) => `<th${i === 0 ? ' class="bl"' : ''}>${c.region || '—'}</th>`).join('')).join('')}</tr></thead>
      <tbody>${row('世帯数', 'households', 'sep')}${C.GROUPS.map(g => row(g.name, g.key, g.key === 'joshi' ? 'sep' : '')).join('')}</tbody></table>`;
  }

  // 入力表の値を読み取る（signed=true でマイナス可）。不正な値があれば null
  function readMatrix(signed) {
    const data = U.emptyCats();
    let bad = false, any = false;
    document.querySelectorAll('#modal [data-ec]').forEach(i => {
      const v = i.value.trim().replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)).replace(/[−ー－]/g, '-');
      if (v !== '' && !(signed ? /^-?\d{1,4}$/ : /^\d{1,4}$/).test(v)) bad = true;
      const n = v === '' ? 0 : Number(v);
      if (n) any = true;
      data[i.dataset.ec][i.dataset.ef] = n;
    });
    C.CATEGORIES.forEach(c => { delete data[c.key].people; });
    if (bad) { U.toast(signed ? '数値は−9999〜9999の整数で入力してください' : '数値は0〜9999の整数で入力してください', 'error'); return null; }
    if (!any) { U.toast('1つ以上の数値を入力してください', 'error'); return null; }
    return data;
  }

  // ---------- 管理者による数値の入力（増加・減少） ----------
  function openAdjustDialog() {
    if (!isPending() && !U.editToken()) { openUnlockDialog(() => openAdjustDialog()); return; }
    const target = isPending() ? '入力中（未集計）' : `${U.monthLabel(period)}分（確定済み）`;
    const shikuOpts = U.sortShiku([...C.SHIKU_LIST, ...raw.current.map(s => s.shiku)]).map(s => `<option value="${s}">`).join('');
    modal('数値の入力（増加・減少）', `
      <div class="adjust-mode tabs" role="radiogroup" aria-label="増加か減少か">
        <button type="button" data-mode="plus" class="on" role="radio" aria-checked="true">＋ 増加</button>
        <button type="button" data-mode="minus" role="radio" aria-checked="false">− 減少</button>
      </div>
      <p class="muted" style="margin:8px 0 12px">入力先：<b>${target}</b>　入力した数を、選んだ支区の集計に${'<span id="adj-verb">足します</span>'}。</p>
      <div class="grid-basic">
        <div class="field"><label for="e-shiku">支区</label><input id="e-shiku" class="input" inputmode="numeric" list="adj-shiku" autocomplete="off"><datalist id="adj-shiku">${shikuOpts}</datalist></div>
        <div class="field wide" style="grid-column: span 2"><label for="e-note">理由・メモ（任意）</label><input id="e-note" class="input" maxlength="200" placeholder="例：報告漏れの追加、二重報告の取り消し"></div>
      </div>
      <div class="adj-now muted" id="adj-now"></div>
      <div class="matrix-wrap" id="adj-matrix">${inputMatrix()}</div>
      ${isPending() ? '' : '<p class="muted">※ 確定済みの月への入力は編集履歴に記録されます</p>'}`,
      [{ label: 'キャンセル' }, { label: '追加する', cls: 'btn-primary', onClick: () => saveAdjust() }], true);

    let mode = 'plus';
    const modeBox = document.querySelector('#modal .adjust-mode');
    modeBox.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      mode = b.dataset.mode;
      modeBox.querySelectorAll('button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
      $('adj-matrix').classList.toggle('minus', mode === 'minus');
      $('adj-verb').textContent = mode === 'minus' ? '減らします' : '足します';
      $('modal-actions').lastChild.textContent = mode === 'minus' ? '減らす' : '追加する';
      $('modal-actions').lastChild.classList.toggle('btn-minus', mode === 'minus');
      $('modal-actions').lastChild.classList.toggle('btn-primary', mode !== 'minus');
    });
    modeBox.getMode = () => mode;

    // 選んだ支区の現在の合計を表示
    const showNow = () => {
      const sh = String(Number($('e-shiku').value.replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0))) || '');
      const subs = raw.current.filter(x => x.shiku === sh);
      if (!sh || sh === '0') { $('adj-now').textContent = ''; return; }
      const agg = U.aggregate(subs);
      let p = 0, h = 0;
      C.CATEGORIES.forEach(c => { p += agg.cats[c.key].people; h += agg.cats[c.key].households; });
      $('adj-now').textContent = `${sh}支区の現在の合計：${p}人／${h}世帯（${subs.length}件）`;
    };
    $('e-shiku').addEventListener('input', showNow);
  }

  async function saveAdjust() {
    const mode = document.querySelector('#modal .adjust-mode').getMode();
    const data = readMatrix(false);
    if (!data) return;
    if (!$('e-shiku').value.trim()) { U.toast('支区を入力してください', 'error'); $('e-shiku').focus(); return; }
    if (mode === 'minus') C.CATEGORIES.forEach(c => Object.keys(data[c.key]).forEach(f => { data[c.key][f] = -data[c.key][f]; }));
    try {
      await U.api('/api/admin/submissions', { method: 'POST', body: JSON.stringify({
        period, shiku: $('e-shiku').value.trim().replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)), note: $('e-note').value, data }) });
      closeModal();
      U.toast(mode === 'minus' ? '減少を反映しました' : '増加を反映しました', 'success');
      load();
    } catch (e) {
      if (e.status === 400) { U.toast(e.message, 'error'); return; }
      closeModal(); handleError(e);
    }
  }

  // ---------- 報告の編集 ----------
  function openEditDialog(id) {
    const s = raw.current.find(x => x.id === id);
    if (!s) return;
    const signed = s.source === 'admin';
    modal(`${signed ? '増減入力' : '報告'}の編集（${s.status === 'closed' ? U.monthLabel(s.report_month) + '分・確定済み' : '未集計'}）`, `
      <div class="grid-basic">
        <div class="field"><label for="e-shiku">支区</label><input id="e-shiku" class="input" inputmode="numeric" value="${U.esc(s.shiku)}"></div>
        <div class="field"><label for="e-reporter">入力者名</label><input id="e-reporter" class="input" maxlength="50" value="${U.esc(s.reporter)}"></div>
        <div class="field wide"><label for="e-note">備考</label><input id="e-note" class="input" maxlength="200" value="${U.esc(s.note)}"></div>
      </div>
      ${signed ? '<p class="muted" style="margin:10px 0 0">減少はマイナス（例：-2）で入力します</p>' : ''}
      <div class="matrix-wrap">${inputMatrix(s.data)}</div>
      ${s.status === 'closed' ? '<p class="muted">※ 確定済みデータの変更は編集履歴に記録されます</p>' : ''}`,
      [{ label: 'キャンセル' }, { label: '保存する', cls: 'btn-primary', onClick: () => saveEdit(s) }], true);
  }

  async function saveEdit(s) {
    const data = readMatrix(s.source === 'admin');
    if (!data) return;
    try {
      await U.api(`/api/admin/submissions/${s.id}`, { method: 'PUT', body: JSON.stringify({
        shiku: $('e-shiku').value, reporter: $('e-reporter').value, note: $('e-note').value, data }) });
      closeModal();
      U.toast('保存しました', 'success');
      load();
    } catch (e) {
      if (e.status === 400) { U.toast(e.message, 'error'); return; }
      closeModal(); handleError(e);
    }
  }

  // ---------- Excel アップロード（上書き） ----------
  const periodName = () => (isPending() ? '入力中（未集計）' : `${U.monthLabel(period)}分（確定済み）`);
  function totalsOf(subs) {
    const agg = U.aggregate(subs);
    let people = 0, hh = 0;
    C.CATEGORIES.forEach(c => { people += agg.cats[c.key].people; hh += agg.cats[c.key].households; });
    const by = {};
    Object.entries(agg.byShiku).forEach(([sh, b]) => {
      let p = 0, h = 0;
      C.CATEGORIES.forEach(c => { p += b.cats[c.key].people; h += b.cats[c.key].households; });
      by[sh] = { people: p, hh: h, count: subs.filter(x => x.shiku === sh).length };
    });
    return { count: subs.length, people, hh, by };
  }

  function openUploadDialog() {
    if (!isPending() && !U.editToken()) { openUnlockDialog(() => openUploadDialog()); return; }
    let parsed = null;
    modal('Excelをアップロード（上書き）', `
      <div class="notice warn"><b>${periodName()}</b> のデータを、ファイルの内容で<b>すべて置き換えます</b>。<br>
        今あるデータ（${raw.current.length}件）は削除されますが、置き換える前の状態は履歴に残り、あとから戻せます。</div>
      <p class="muted" style="margin:10px 0 6px">管理者ページの「📊 Excel」で出力したファイルの<b>「報告明細」シート</b>を読み込みます。合計の列は読み込まずに計算し直します。行を追加するときは、ID欄を空にしてください。</p>
      <label class="file-drop" id="file-drop">
        <input type="file" id="up-file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
        <span id="file-label">ここをクリックしてファイルを選ぶ（.xlsx）</span>
      </label>
      <div id="up-preview"></div>`,
      [{ label: 'キャンセル' }, { label: '上書きする', cls: 'btn-minus', onClick: () => doUpload(parsed) }], true);
    const btn = $('modal-actions').lastChild;
    btn.disabled = true;
    $('up-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      $('file-label').textContent = file.name;
      $('up-preview').innerHTML = '<p class="muted">読み込み中…</p>';
      btn.disabled = true;
      try {
        const r = await UPLOAD.parse(file);
        r.filename = file.name;
        const others = [...r.months].filter(m => m !== period);
        if (others.length) {
          const lbl = (m) => (m === 'pending' ? '入力中（未集計）' : `${U.monthLabel(m)}分`);
          r.errors.unshift(`このファイルは「${others.map(lbl).join('・')}」のデータです。表示中の「${periodName()}」には取り込めません（期間を切り替えてからアップロードしてください）`);
        }
        if (!r.submissions.length && !r.errors.length) r.errors.push('取り込めるデータがありません');
        $('up-preview').innerHTML = previewHtml(r);
        parsed = r.errors.length ? null : r;
        btn.disabled = !parsed;
      } catch (err) {
        console.error(err);
        $('up-preview').innerHTML = `<div class="notice warn">${U.esc(err.message || 'ファイルを読み込めませんでした')}</div>`;
      }
    });
  }

  function previewHtml(r) {
    if (r.errors.length) {
      return `<div class="notice warn"><b>取り込めません（${r.errors.length}件の問題）</b><ul class="err-list">${r.errors.slice(0, 15).map(e => `<li>${U.esc(e)}</li>`).join('')}${r.errors.length > 15 ? `<li>ほか${r.errors.length - 15}件</li>` : ''}</ul>ファイルを直してから、もう一度選んでください。</div>`;
    }
    const before = totalsOf(raw.current), after = totalsOf(r.submissions);
    const d = (a, b) => { const v = b - a; return v ? `<span class="${v > 0 ? 'up' : 'down'}">${v > 0 ? '+' : '−'}${Math.abs(v)}</span>` : '<span class="muted">±0</span>'; };
    const shikus = U.sortShiku([...Object.keys(before.by), ...Object.keys(after.by)]);
    const changed = shikus.filter(sh => { const a = before.by[sh] || {}, b = after.by[sh] || {}; return a.people !== b.people || a.hh !== b.hh || a.count !== b.count; });
    const gone = shikus.filter(sh => before.by[sh] && !after.by[sh]);
    return `
      <table class="data" style="margin-top:12px"><thead><tr><th></th><th>今のデータ</th><th>アップロード後</th><th>増減</th></tr></thead><tbody>
        <tr><th>報告件数</th><td>${before.count}</td><td>${after.count}</td><td>${d(before.count, after.count)}</td></tr>
        <tr><th>人数合計</th><td>${before.people}</td><td>${after.people}</td><td>${d(before.people, after.people)}</td></tr>
        <tr><th>世帯数合計</th><td>${before.hh}</td><td>${after.hh}</td><td>${d(before.hh, after.hh)}</td></tr>
      </tbody></table>
      ${gone.length ? `<div class="notice warn" style="margin-top:10px">⚠ ファイルに含まれていない支区があります：<b>${gone.map(s => s + '支区').join('・')}</b><br>これらの支区のデータは削除されます（支区で絞り込んで出力したファイルではないか確認してください）。</div>` : ''}
      ${r.warnings.length ? `<div class="notice" style="margin-top:10px">${r.warnings.slice(0, 5).map(U.esc).join('<br>')}</div>` : ''}
      <h3 class="mini">変わる支区 <span class="muted">（${changed.length}支区）</span></h3>
      ${changed.length ? `<div class="table-scroll" style="max-height:220px;overflow:auto"><table class="data"><thead><tr><th>支区</th><th>件数</th><th>人数</th><th>世帯数</th></tr></thead><tbody>
        ${changed.map(sh => { const a = before.by[sh] || { count: 0, people: 0, hh: 0 }, b = after.by[sh] || { count: 0, people: 0, hh: 0 };
          return `<tr><th>${U.esc(sh)}支区</th><td>${a.count} → ${b.count}</td><td>${a.people} → ${b.people}（${d(a.people, b.people)}）</td><td>${a.hh} → ${b.hh}（${d(a.hh, b.hh)}）</td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="muted">支区ごとの数字に変化はありません。</p>'}`;
  }

  async function doUpload(parsed) {
    if (!parsed) return;
    try {
      const r = await U.api('/api/admin/upload', { method: 'POST', body: JSON.stringify({ period, filename: parsed.filename, submissions: parsed.submissions }) });
      closeModal();
      U.toast(`アップロードしました（${r.before_count}件 → ${r.after_count}件）。元に戻す場合は「アップロード履歴」から`, 'success');
      load();
    } catch (e) {
      if (e.status === 400) { U.toast(e.message, 'error'); return; }
      closeModal(); handleError(e);
    }
  }

  function uploadHistoryHtml() {
    if (!uploads.length) return '';
    const latestId = uploads[0].id;
    return `<section class="card card-pad" style="margin-top:12px">
      <h2 class="section-title">アップロード履歴 <span class="hint">${periodName()}</span></h2>
      <div class="subs-list">${uploads.map(u => `
        <div class="sub-item">
          <div><div class="main">${u.action === 'restore' ? '↩ 元に戻した' : '⬆ アップロード'}　${u.before_count}件 → ${u.after_count}件
            ${u.id === latestId ? '<span class="tag plus">最新</span>' : ''}</div>
            <div class="meta">${fmtTime(u.created_at)}・${U.esc(u.filename || '')}${u.action === 'restore' ? `（履歴 #${u.restored_from} の前の状態に戻した）` : ''}・履歴 #${u.id}</div></div>
          <button class="btn btn-sm" data-restore="${u.id}">この操作の前に戻す${!isPending() && !U.editToken() ? ' 🔒' : ''}</button>
        </div>`).join('')}</div>
      <p class="muted" style="margin:8px 0 0">「この操作の前に戻す」を押すと、その操作をする直前のデータに置き換わります。戻す直前の状態も履歴に残るので、戻したこと自体も取り消せます。</p>
    </section>`;
  }

  function openRestoreDialog(id) {
    if (!isPending() && !U.editToken()) { openUnlockDialog(() => openRestoreDialog(id)); return; }
    const u = uploads.find(x => x.id === id);
    if (!u) return;
    const later = uploads.filter(x => x.id > id).length;
    modal('アップロード前に戻す', `
      <p>履歴 #${u.id}（${fmtTime(u.created_at)}・${U.esc(u.filename || '')}）を行う<b>直前の状態（${u.before_count}件）</b>に戻します。</p>
      <div class="notice warn">今の${periodName()}のデータ（${raw.current.length}件）は置き換えられます。${later ? `この操作のあとに行った${later}回のアップロード・戻す操作の結果や、` : ''}そのあとに入力・編集された報告も消えます。<br>今の状態は新しい履歴として残るので、必要ならまた戻せます。</div>`,
      [{ label: 'キャンセル' }, { label: '元に戻す', cls: 'btn-minus', onClick: async () => {
        try {
          const r = await U.api(`/api/admin/uploads/${id}/restore`, { method: 'POST', body: '{}' });
          closeModal();
          U.toast(`元に戻しました（${r.before_count}件 → ${r.after_count}件）`, 'success');
          load();
        } catch (e) {
          if (e.status === 409) { closeModal(); U.toast(e.message, 'error'); return; }
          closeModal(); handleError(e);
        }
      } }]);
  }

  // ---------- グラフ ----------
  function barChart(id, labels, curData, prevData) {
    if (charts[id]) charts[id].destroy();
    const ctx = document.getElementById(id);
    charts[id] = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: prevLabel(), data: prevData, backgroundColor: '#b9b7b0', borderRadius: 4, borderSkipped: 'bottom', maxBarThickness: 28 },
          { label: curLabel(), data: curData, backgroundColor: '#257de0', borderRadius: 4, borderSkipped: 'bottom', maxBarThickness: 28 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        animation: { duration: 250 },
        interaction: { mode: 'index', intersect: false },
        datasets: { bar: { categoryPercentage: 0.7, barPercentage: 0.9 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (c) => ` ${c.dataset.label}：${c.parsed.y}人`,
              footer: (items) => {
                if (items.length < 2) return '';
                const d = items[1].parsed.y - items[0].parsed.y;
                return `増減：${d > 0 ? '+' : ''}${d}人`;
              },
            },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#64625c', font: { size: 11 }, autoSkip: false, maxRotation: 50 } },
          y: { beginAtZero: true, ticks: { precision: 0, color: '#64625c' }, grid: { color: '#ecebe6' }, border: { display: false } },
        },
      },
    });
  }

  function drawCharts(cur, prev, shikuList) {
    const cats = C.CATEGORIES.filter(c => selCats.has(c.key));
    barChart('ch-cat', cats.map(U.catShort), cats.map(c => peopleOf(cur.cats[c.key])), cats.map(c => peopleOf(prev.cats[c.key])));

    const groups = C.GROUPS.filter(g => selGroups.has(g.key));
    const gsum = (agg, g) => cats.reduce((s, c) => s + agg.cats[c.key][g.key], 0);
    barChart('ch-group', groups.map(g => g.name), groups.map(g => gsum(cur, g)), groups.map(g => gsum(prev, g)));

    const sv = (agg, s) => agg.byShiku[s] ? summarize({ cats: agg.byShiku[s].cats }).people : 0;
    barChart('ch-shiku', shikuList.map(s => `${s}支区`), shikuList.map(s => sv(cur, s)), shikuList.map(s => sv(prev, s)));
  }

  // ---------- 出力 ----------
  async function runPdf(fn, kind = 'PDF') {
    const btns = document.querySelectorAll('#pdf-meisai, #pdf-report, #xlsx');
    btns.forEach(b => { b.disabled = true; });
    U.toast(`${kind}を作成しています…`);
    try { await fn(); } catch (e) { console.error(e); U.toast(`${kind}の作成に失敗しました`, 'error'); }
    finally { btns.forEach(b => { b.disabled = false; }); }
  }

  function downloadCsv(subs) {
    const head = ['ID', '種別', '対象月', '支区', '入力者', '備考', '登録日時', '項目コード', '項目', '世帯数', ...C.GROUPS.map(g => g.name), '人数合計'];
    const rows = [head];
    [...subs].reverse().forEach(s => {
      C.CATEGORIES.forEach(c => {
        const r = s.data[c.key] || {};
        const people = U.rowPeople(r);
        if (!people && !r.households && !C.GROUPS.some(g => r[g.key])) return;
        rows.push([s.id, s.source === 'admin' ? '管理者入力' : '報告', s.report_month || '未集計', s.shiku, s.reporter, s.note, new Date(s.created_at).toLocaleString('ja-JP'),
          `${c.code}${c.region ? ' ' + c.region : ''}`, U.catLabel(c), r.households || 0, ...C.GROUPS.map(g => r[g.key] || 0), people]);
      });
    });
    const csv = '﻿' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `折伏成果_${isPending() ? '未集計' : period}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  load();
})();
