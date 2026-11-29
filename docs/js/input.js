(function () {
  const C = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);
  const FIELDS = ['households', ...C.GROUPS.map(g => g.key)];

  // 入力状態
  let state = U.emptyCats();

  // ---------- 基本情報 ----------
  const now = U.ym();
  const prev = U.shiftMonth(now, -1);
  $('month').innerHTML = [now, prev].map(m => `<option value="${m}">${U.monthLabel(m)}分</option>`).join('');
  $('shiku-list').innerHTML = C.SHIKU_LIST.map(s => `<option value="${s}">`).join('');
  $('shiku').value = localStorage.getItem('lastShiku') || '';
  $('reporter').value = localStorage.getItem('lastReporter') || '';
  $('shiku').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/[^0-9０-９]/g, '').replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)); });

  const codeClass = (c) => c.code[0] === 'B' ? 'b' : c.code[0] === 'C' ? 'c' : '';
  const numAttrs = (cat, f) => `type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" data-cat="${cat}" data-f="${f}" aria-label="${f}" autocomplete="off"`;

  // ---------- スマホ用カード ----------
  $('cats').innerHTML = C.CATEGORIES.map((c, i) => `
    <section class="card cat" data-cat="${c.key}">
      <button class="cat-head" type="button" aria-expanded="false">
        <span class="code ${codeClass(c)}">${c.code}</span>
        <span class="cat-name">${c.name}・${c.sub}${c.region ? `（${c.region}）` : ''}<small>${['①','②','③','④','⑤','⑥','⑦','⑧','⑨','⑩','⑪','⑫'][i]}</small></span>
        <span class="pill" data-pill="${c.key}">0人</span>
        <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      <div class="cat-body">
        <div class="num-grid">
          ${C.GROUPS.map(g => `<label class="num"><span>${g.name}</span><input ${numAttrs(c.key, g.key)} aria-label="${U.catLabel(c)} ${g.name}"></label>`).join('')}
        </div>
        <div class="cat-foot">
          <div class="total-box"><span>合計（人数）</span><b data-total="${c.key}">0</b></div>
          <label class="num households"><span>世帯数</span><input ${numAttrs(c.key, 'households')} aria-label="${U.catLabel(c)} 世帯数"></label>
        </div>
      </div>
    </section>`).join('');

  $('cats').addEventListener('click', (e) => {
    const head = e.target.closest('.cat-head');
    if (!head) return;
    const card = head.parentElement;
    card.classList.toggle('open');
    head.setAttribute('aria-expanded', card.classList.contains('open'));
    if (card.classList.contains('open')) card.querySelector('input').focus({ preventScroll: true });
  });

  // ---------- PC用 表（sample2 と同じ並び） ----------
  function buildMatrix() {
    // 同じコードを横に結合
    const groups = [];
    C.CATEGORIES.forEach(c => {
      const last = groups[groups.length - 1];
      if (last && last.code === c.code) last.items.push(c); else groups.push({ code: c.code, items: [c] });
    });
    const bl = (gi, ii) => (ii === 0 ? ' class="bl"' : '');
    let h = '<table class="matrix"><thead>';
    h += '<tr class="codes"><th rowspan="3" style="width:90px">項目</th>' + groups.map(g => `<th colspan="${g.items.length}" class="bl">${g.code}</th>`).join('') + '</tr>';
    h += '<tr>' + groups.map(g => `<th colspan="${g.items.length}" class="bl">${g.items[0].name}<br><small>${g.items[0].sub}</small></th>`).join('') + '</tr>';
    h += '<tr>' + groups.map(g => g.items.map((c, ii) => `<th${bl(0, ii)}>${c.region || '—'}</th>`).join('')).join('') + '</tr>';
    h += '</thead><tbody>';
    const cell = (c, f, ii) => `<td${bl(0, ii)}><input ${numAttrs(c.key, f)} aria-label="${U.catLabel(c)} ${f === 'households' ? '世帯数' : C.GROUPS.find(g => g.key === f).name}"></td>`;
    const rowCells = (f) => groups.map(g => g.items.map((c, ii) => cell(c, f, ii)).join('')).join('');
    h += `<tr><th>世帯数</th>${rowCells('households')}</tr>`;
    h += `<tr class="calc sep"><th>人数計</th>${groups.map(g => g.items.map((c, ii) => `<td${bl(0, ii)} data-total="${c.key}">0</td>`).join('')).join('')}</tr>`;
    C.GROUPS.forEach((g, i) => {
      h += `<tr${g.key === 'joshi' ? ' class="sep"' : ''}><th>${g.name}</th>${rowCells(g.key)}</tr>`;
    });
    h += '</tbody></table>';
    $('matrix-wrap').innerHTML = h;
  }
  buildMatrix();

  // ---------- 入力処理 ----------
  function normalizeNum(v) {
    v = String(v).replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)).replace(/[^0-9]/g, '');
    return v === '' ? '' : String(Math.min(9999, parseInt(v, 10)));
  }

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t.dataset || !t.dataset.cat) return;
    const v = normalizeNum(t.value);
    if (t.value !== v) t.value = v;
    state[t.dataset.cat][t.dataset.f] = v === '' ? 0 : Number(v);
    // もう一方のレイアウトの同じ入力欄を同期
    document.querySelectorAll(`input[data-cat="${t.dataset.cat}"][data-f="${t.dataset.f}"]`).forEach(el => {
      if (el !== t) el.value = v;
      el.classList.toggle('filled', v !== '' && v !== '0');
    });
    refreshTotals();
  });

  // Enter で次の入力欄へ
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.dataset?.cat) return;
    e.preventDefault();
    const scope = e.target.closest('.matrix-wrap, .cats');
    const all = [...scope.querySelectorAll('input[data-cat]')];
    const next = all[all.indexOf(e.target) + 1];
    if (next) next.focus();
  });
  document.addEventListener('focusin', (e) => { if (e.target.dataset?.cat) e.target.select(); });

  function totals() {
    let people = 0, hh = 0;
    C.CATEGORIES.forEach(c => { people += U.rowPeople(state[c.key]); hh += state[c.key].households; });
    return { people, hh };
  }

  function refreshTotals() {
    C.CATEGORIES.forEach(c => {
      const p = U.rowPeople(state[c.key]);
      document.querySelectorAll(`[data-total="${c.key}"]`).forEach(el => { el.textContent = p; });
      const pill = document.querySelector(`[data-pill="${c.key}"]`);
      const hh = state[c.key].households;
      pill.textContent = `${p}人${hh ? `・${hh}世帯` : ''}`;
      pill.classList.toggle('has', p > 0 || hh > 0);
    });
    const t = totals();
    $('grand-people').textContent = t.people;
    $('grand-hh').textContent = t.hh;
  }

  function resetForm() {
    state = U.emptyCats();
    document.querySelectorAll('input[data-cat]').forEach(el => { el.value = ''; el.classList.remove('filled'); });
    $('note').value = '';
    document.querySelectorAll('.cat.open').forEach(el => el.classList.remove('open'));
    refreshTotals();
  }

  $('reset').addEventListener('click', () => {
    if (confirm('入力した数値をすべてクリアしますか？')) resetForm();
  });

  // ---------- 確認・送信 ----------
  function validate() {
    const shiku = $('shiku').value.trim();
    if (!shiku) { U.toast('支区を入力してください', 'error'); $('shiku').focus(); return null; }
    const t = totals();
    if (t.people === 0 && t.hh === 0) { U.toast('人数または世帯数を1つ以上入力してください', 'error'); return null; }
    // 世帯数だけ・人数だけの項目を警告
    const warn = C.CATEGORIES.filter(c => (state[c.key].households > 0) !== (U.rowPeople(state[c.key]) > 0));
    return { shiku, warn };
  }

  $('confirm').addEventListener('click', () => {
    const v = validate();
    if (!v) return;
    const rows = C.CATEGORIES.filter(c => U.rowPeople(state[c.key]) || state[c.key].households).map(c => {
      const r = state[c.key];
      const detail = C.GROUPS.filter(g => r[g.key]).map(g => `${g.name}${r[g.key]}`).join('・');
      return `<tr><td><span class="code ${codeClass(c)}">${c.code}</span> ${c.name}・${c.sub}${c.region ? `（${c.region}）` : ''}<br><small class="muted">${detail || '—'}</small></td>
        <td class="n">${U.rowPeople(r)}人<br><small class="muted">${r.households}世帯</small></td></tr>`;
    }).join('');
    const t = totals();
    $('modal-body').innerHTML = `
      <dl class="kv">
        <dt>対象月</dt><dd>${U.monthLabel($('month').value)}分</dd>
        <dt>支区</dt><dd>${U.esc(v.shiku)}支区</dd>
        ${$('reporter').value ? `<dt>入力者</dt><dd>${U.esc($('reporter').value)}</dd>` : ''}
        ${$('note').value ? `<dt>備考</dt><dd>${U.esc($('note').value)}</dd>` : ''}
      </dl>
      <table class="confirm-table"><tbody>${rows}</tbody>
        <tfoot><tr><th>合計</th><td class="n"><b>${t.people}人</b><br><small>${t.hh}世帯</small></td></tr></tfoot></table>
      ${v.warn.length ? `<p class="muted" style="color:#a4520f">⚠ ${v.warn.map(c => c.code + (c.region ? c.region : '')).join('、')} は人数か世帯数の片方だけが入力されています。</p>` : ''}`;
    $('modal').classList.add('show');
    $('send').focus();
  });

  $('cancel').addEventListener('click', () => $('modal').classList.remove('show'));
  $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('modal').classList.remove('show'); });

  $('send').addEventListener('click', async () => {
    const btn = $('send');
    btn.disabled = true; btn.textContent = '送信中…';
    try {
      const payload = {
        report_month: $('month').value,
        shiku: $('shiku').value.trim(),
        reporter: $('reporter').value.trim(),
        note: $('note').value.trim(),
        data: state,
      };
      await U.api('/api/submissions', { method: 'POST', body: JSON.stringify(payload) });
      localStorage.setItem('lastShiku', payload.shiku);
      localStorage.setItem('lastReporter', payload.reporter);
      const t = totals();
      $('done-msg').textContent = `${U.monthLabel(payload.report_month)}分・${payload.shiku}支区：${t.people}人／${t.hh}世帯`;
      $('modal').classList.remove('show');
      $('form-view').hidden = true;
      $('submit-bar').hidden = true;
      $('done-view').hidden = false;
      resetForm();
      window.scrollTo(0, 0);
    } catch (e) {
      U.toast(e.message, 'error');
    } finally {
      btn.disabled = false; btn.textContent = 'この内容で送信';
    }
  });

  $('again').addEventListener('click', () => {
    $('done-view').hidden = true;
    $('form-view').hidden = false;
    $('submit-bar').hidden = false;
  });

  refreshTotals();
})();
