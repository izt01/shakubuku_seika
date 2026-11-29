(function () {
  const C = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);

  if (!sessionStorage.getItem('adminToken')) { location.replace('login.html'); return; }

  let month = new URLSearchParams(location.search).get('month') || U.ym();
  let raw = { current: [], previous: [], prev_month: U.shiftMonth(month, -1) };
  const excludedShiku = new Set();             // 除外した支区（新しい支区は自動で選択状態）
  const selCats = new Set(C.CATEGORIES.map(c => c.key));
  const selGroups = new Set(C.GROUPS.map(g => g.key));
  const charts = {};
  let matrixMode = 'cur';

  // ---------- ヘッダー ----------
  function setMonth(m) {
    month = m;
    $('m-pick').value = m;
    history.replaceState(null, '', `?month=${m}`);
    load();
  }
  $('m-pick').value = month;
  $('m-pick').addEventListener('change', (e) => { if (e.target.value) setMonth(e.target.value); });
  $('m-prev').addEventListener('click', () => setMonth(U.shiftMonth(month, -1)));
  $('m-next').addEventListener('click', () => setMonth(U.shiftMonth(month, 1)));
  $('logout').addEventListener('click', () => { sessionStorage.removeItem('adminToken'); location.replace('login.html'); });
  $('filter-toggle').addEventListener('click', () => $('filters').classList.toggle('collapsed'));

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

  // ---------- データ取得 ----------
  async function load() {
    $('content').innerHTML = '<div class="loading">読み込み中…</div>';
    try {
      raw = await U.api(`/api/admin/submissions?month=${month}`);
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
    return `<span class="delta ${cls}">前月 ${prev}${unit} → ${sign}${Math.abs(d)}${unit}${pct}</span>`;
  }

  // ---------- 描画 ----------
  function render() {
    const curSubs = filterShiku(raw.current);
    const prevSubs = filterShiku(raw.previous);
    const cur = U.aggregate(curSubs);
    const prev = U.aggregate(prevSubs);
    const sc = summarize(cur), sp = summarize(prev);
    const pm = raw.prev_month;
    const filtered = excludedShiku.size || selCats.size < C.CATEGORIES.length || selGroups.size < C.GROUPS.length;

    const shikuList = U.sortShiku([...Object.keys(cur.byShiku), ...Object.keys(prev.byShiku)]);

    $('content').innerHTML = `
      <div class="kpis">
        <div class="card kpi"><div class="label">人数合計</div><div class="value">${sc.people}<small>人</small></div>${deltaHtml(sc.people, sp.people, '人')}</div>
        <div class="card kpi"><div class="label">世帯数合計</div><div class="value">${sc.hh}<small>世帯</small></div>${deltaHtml(sc.hh, sp.hh, '世帯')}</div>
        <div class="card kpi"><div class="label">成果（御授戒${C.SEIKA_INCLUDES_B ? '＋勧誡' : ''}）</div><div class="value">${sc.seika}<small>人</small></div>${deltaHtml(sc.seika, sp.seika, '人')}</div>
        <div class="card kpi"><div class="label">報告件数</div><div class="value">${cur.count}<small>件</small></div><span class="delta flat">${cur.shikuCount}支区から報告</span></div>
      </div>
      ${filtered ? '<p class="muted" style="margin:-6px 0 12px">※ 絞り込み条件が適用されています（世帯数は区分の絞り込み対象外）</p>' : ''}

      <div class="charts">
        <section class="card card-pad">
          <div class="toolbar"><h2 class="section-title" style="margin:0">項目別 人数</h2><div class="spacer"></div>${legend(pm)}</div>
          <div class="chart-box"><canvas id="ch-cat" aria-label="項目別人数の前月比較グラフ" role="img"></canvas></div>
        </section>
        <section class="card card-pad">
          <div class="toolbar"><h2 class="section-title" style="margin:0">区分別 人数</h2><div class="spacer"></div>${legend(pm)}</div>
          <div class="chart-box"><canvas id="ch-group" aria-label="区分別人数の前月比較グラフ" role="img"></canvas></div>
        </section>
        <section class="card card-pad full">
          <div class="toolbar"><h2 class="section-title" style="margin:0">支区別 人数</h2><div class="spacer"></div>${legend(pm)}</div>
          <div class="chart-box"><canvas id="ch-shiku" aria-label="支区別人数の前月比較グラフ" role="img"></canvas></div>
        </section>
      </div>

      <section class="card card-pad" style="margin-top:12px">
        <div class="toolbar" style="margin-bottom:10px">
          <h2 class="section-title" style="margin:0">集計表 <span class="hint">（報告書の形式）</span></h2>
          <div class="spacer"></div>
          <div class="tabs" id="mx-tabs">
            <button data-m="cur" class="${matrixMode === 'cur' ? 'on' : ''}">${U.monthLabel(month)}</button>
            <button data-m="prev" class="${matrixMode === 'prev' ? 'on' : ''}">${U.monthLabel(pm)}</button>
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
          <h2 class="section-title" style="margin:0">出力</h2>
        </div>
        <div class="toolbar">
          <button class="btn btn-primary" id="pdf-meisai">📄 成果明細表 PDF（支区別）</button>
          <button class="btn btn-primary" id="pdf-report">📄 成果報告書 PDF（区分別）</button>
          <button class="btn" id="csv">CSV ダウンロード</button>
        </div>
        <p class="muted" style="margin:8px 0 0">成果報告書は「支区」の絞り込みが反映されます。項目・区分の絞り込みはPDFには反映されません（帳票は全項目を出力）。</p>
      </section>

      <section class="card card-pad" style="margin-top:12px">
        <h2 class="section-title">報告一覧 <span class="hint">${U.monthLabel(month)}分・${curSubs.length}件</span></h2>
        <div class="subs-list">${curSubs.length ? curSubs.map(subItem).join('') : '<p class="muted">この月の報告はまだありません</p>'}</div>
      </section>`;

    drawCharts(cur, prev, shikuList, pm);

    $('mx-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      matrixMode = b.dataset.m; render();
    });
    $('pdf-meisai').addEventListener('click', () => runPdf(() => PDF.meisai(month, raw.current, raw.previous)));
    $('pdf-report').addEventListener('click', () => runPdf(() => PDF.report(month, curSubs, excludedShiku.size ? U.sortShiku(curSubs.map(s => s.shiku)) : null)));
    $('csv').addEventListener('click', () => downloadCsv(curSubs));
    document.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => del(b.dataset.del, b.dataset.label)));
  }

  function legend(pm) {
    return `<div class="legend"><span><i style="background:var(--series-prev)"></i>${U.monthLabel(pm)}</span><span><i style="background:var(--series-cur)"></i>${U.monthLabel(month)}</span></div>`;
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
      <tr><th>当月</th><th>前月</th><th>増減</th><th>当月</th><th>前月</th><th>増減</th></tr></thead>
      <tbody>${rows}<tr class="total"><th>合計</th><td>${tc.people}</td><td>${tp.people}</td>${d(tc.people, tp.people)}<td>${tc.hh}</td><td>${tp.hh}</td>${d(tc.hh, tp.hh)}</tr></tbody></table>`;
  }

  function subItem(s) {
    const agg = U.aggregate([s]);
    let people = 0, hh = 0;
    C.CATEGORIES.forEach(c => { people += agg.cats[c.key].people; hh += agg.cats[c.key].households; });
    const lines = C.CATEGORIES.filter(c => agg.cats[c.key].people || agg.cats[c.key].households).map(c => {
      const r = agg.cats[c.key];
      return `<div>${c.code}${c.region ? ' ' + c.region : ''} ${c.name}・${c.sub}：${r.people}人／${r.households}世帯 <span class="muted">（${C.GROUPS.filter(g => r[g.key]).map(g => g.name + r[g.key]).join('・')}）</span></div>`;
    }).join('');
    const t = new Date(s.created_at);
    const when = `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    return `<div class="sub-item">
      <div><div class="main">${U.esc(s.shiku)}支区　${people}人／${hh}世帯</div>
      <div class="meta">${when}${s.reporter ? '・' + U.esc(s.reporter) : ''}${s.note ? '・備考：' + U.esc(s.note) : ''}</div></div>
      <button class="btn btn-sm btn-danger" data-del="${s.id}" data-label="${U.esc(s.shiku)}支区 ${when} の報告">削除</button>
      <details><summary>内訳</summary>${lines}</details></div>`;
  }

  async function del(id, label) {
    if (!confirm(`${label}（${id}）を削除しますか？\nこの操作は取り消せません。`)) return;
    try {
      await U.api(`/api/admin/submissions/${id}`, { method: 'DELETE' });
      U.toast('削除しました', 'success');
      load();
    } catch (e) { U.toast(e.message, 'error'); }
  }

  // ---------- グラフ ----------
  function barChart(id, labels, curData, prevData, pm) {
    if (charts[id]) charts[id].destroy();
    const ctx = document.getElementById(id);
    charts[id] = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: U.monthLabel(pm), data: prevData, backgroundColor: '#b9b7b0', borderRadius: 4, borderSkipped: 'bottom', maxBarThickness: 28 },
          { label: U.monthLabel(month), data: curData, backgroundColor: '#257de0', borderRadius: 4, borderSkipped: 'bottom', maxBarThickness: 28 },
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

  function drawCharts(cur, prev, shikuList, pm) {
    const cats = C.CATEGORIES.filter(c => selCats.has(c.key));
    barChart('ch-cat', cats.map(U.catShort), cats.map(c => peopleOf(cur.cats[c.key])), cats.map(c => peopleOf(prev.cats[c.key])), pm);

    const groups = C.GROUPS.filter(g => selGroups.has(g.key));
    const gsum = (agg, g) => cats.reduce((s, c) => s + agg.cats[c.key][g.key], 0);
    barChart('ch-group', groups.map(g => g.name), groups.map(g => gsum(cur, g)), groups.map(g => gsum(prev, g)), pm);

    const sv = (agg, s) => agg.byShiku[s] ? summarize({ cats: agg.byShiku[s].cats }).people : 0;
    barChart('ch-shiku', shikuList.map(s => `${s}支区`), shikuList.map(s => sv(cur, s)), shikuList.map(s => sv(prev, s)), pm);
  }

  // ---------- 出力 ----------
  async function runPdf(fn) {
    const btns = document.querySelectorAll('#pdf-meisai, #pdf-report');
    btns.forEach(b => { b.disabled = true; });
    U.toast('PDFを作成しています…');
    try { await fn(); } catch (e) { console.error(e); U.toast('PDFの作成に失敗しました', 'error'); }
    finally { btns.forEach(b => { b.disabled = false; }); }
  }

  function downloadCsv(subs) {
    const head = ['ID', '対象月', '支区', '入力者', '備考', '登録日時', '項目コード', '項目', '世帯数', ...C.GROUPS.map(g => g.name), '人数合計'];
    const rows = [head];
    [...subs].reverse().forEach(s => {
      C.CATEGORIES.forEach(c => {
        const r = s.data[c.key] || {};
        const people = U.rowPeople(r);
        if (!people && !r.households) return;
        rows.push([s.id, s.report_month, s.shiku, s.reporter, s.note, new Date(s.created_at).toLocaleString('ja-JP'),
          `${c.code}${c.region ? ' ' + c.region : ''}`, U.catLabel(c), r.households || 0, ...C.GROUPS.map(g => r[g.key] || 0), people]);
      });
    });
    const csv = '﻿' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `折伏成果_${month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  load();
})();
