// PDF 出力（A4縦）: HTMLで帳票を組み立て → html2canvas で画像化 → jsPDF でA4に配置
(function () {
  const C = window.APP_CONFIG;
  const W = 794, H = 1123; // A4 @96dpi
  const blank = (v) => (v ? v : '');

  const BASE_CSS = `
    .sheet { width:${W}px; height:${H}px; background:#fff; color:#000; box-sizing:border-box;
      font-family: "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP","Hiragino Kaku Gothic ProN","Noto Sans JP","Meiryo",serif; position:relative; }
    .sheet table { border-collapse: collapse; table-layout: fixed; }
    .sheet th, .sheet td { border: 1px solid #000; text-align:center; vertical-align:middle; padding:0; }
    .sheet .pn { font-family: "Helvetica Neue", Arial, sans-serif; font-size:15px; text-align:right; padding-right:6px; }
  `;

  const DRAFT = '<div style="position:absolute;top:22px;right:40px;border:2px solid #c0392b;color:#c0392b;font:600 13px sans-serif;padding:2px 10px;letter-spacing:.1em">未確定（集計前）</div>';

  async function renderToPdf(html, filename) {
    const stage = document.getElementById('pdf-stage');
    stage.innerHTML = `<style>${BASE_CSS}</style>${html}`;
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const canvas = await html2canvas(stage.querySelector('.sheet'), { scale: 2.5, backgroundColor: '#ffffff', logging: false });
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
    pdf.save(filename);
    stage.innerHTML = '';
  }

  // ===== sample1: 成果明細表（支区別） =====
  async function meisai(month, curSubs, prevSubs, opts = {}) {
    const r = U.reiwa(month);
    const pm = U.reiwa(U.shiftMonth(month, -1));
    const cur = U.aggregate(curSubs);
    const prev = U.aggregate(prevSubs);
    const list = U.sortShiku([...C.SHIKU_LIST, ...Object.keys(cur.byShiku), ...Object.keys(prev.byShiku)]);

    const tot = { total: 0, domestic: 0, foreign: 0, A1D: 0, A1F: 0, A2D: 0, A2F: 0, B1: 0, B2: 0, B3: 0, prev: 0 };
    const rowH = Math.min(34, Math.floor((H - 70 - 60 - 52 - 40) / (list.length + 1)));
    const body = list.map(s => {
      const sc = cur.byShiku[s] ? U.seika(cur.byShiku[s].cats) : null;
      const sp = prev.byShiku[s] ? U.seika(prev.byShiku[s].cats).total : 0;
      if (sc) Object.keys(tot).forEach(k => { if (k !== 'prev') tot[k] += sc[k]; });
      tot.prev += sp;
      const v = (k) => blank(sc ? sc[k] : 0);
      const note = cur.byShiku[s] ? U.esc(cur.byShiku[s].notes.join('／')) : '';
      return `<tr style="height:${rowH}px"><th class="shiku">${U.esc(s)}支区</th>
        <td class="pn">${v('total')}</td><td class="pn">${v('domestic')}</td><td class="pn tl">${v('foreign')}</td>
        <td class="pn bl">${v('A1D')}</td><td class="pn">${v('A1F')}</td><td class="pn">${v('A2D')}</td><td class="pn">${v('A2F')}</td>
        <td class="pn bl">${v('B1')}</td><td class="pn">${v('B2')}</td><td class="pn">${v('B3')}</td>
        <td class="pn bl">${blank(sp)}</td><td class="note">${note}</td></tr>`;
    }).join('');

    const html = `
      <style>
        .m { padding: 48px 46px 40px 52px; }
        .m h1 { font-size: 22px; font-weight: 500; text-align:center; margin: 0 0 18px; letter-spacing: .08em; }
        .m table { width: 100%; border: 2px solid #000; }
        .m thead th { font-size: 13px; font-weight: 500; line-height: 1.2; }
        .m thead tr.h1 th { height: 24px; }
        .m thead tr.h2 th { height: 22px; font-size: 12px; }
        .m th.shiku { font-size: 15px; font-weight: 500; }
        .m .bl { border-left: 2px solid #000; }
        .m .tl { border-right: 2px solid #000; }
        .m td.note { font-size: 10px; text-align:left; padding: 0 4px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-family: sans-serif; }
        .m tr.total th, .m tr.total td { border-top: 2px solid #000; height: 44px; }
        .m tr.total th { font-size: 16px; font-weight: 600; }
        .m thead tr.h2 th { border-bottom: 2px solid #000; }
      </style>
      <div class="sheet m">${opts.draft ? DRAFT : ''}
        <h1>R ${r.year} 年 ${r.month} 月度〆報告分　　成果明細表</h1>
        <table>
          <colgroup><col style="width:84px">
            <col style="width:48px"><col style="width:48px"><col style="width:48px">
            <col style="width:40px"><col style="width:40px"><col style="width:40px"><col style="width:40px">
            <col style="width:46px"><col style="width:46px"><col style="width:46px">
            <col style="width:66px"><col></colgroup>
          <thead>
            <tr class="h1"><th rowspan="2">支区</th><th colspan="3" class="tl">成果</th>
              <th colspan="2" class="bl">A−1</th><th colspan="2">A−2</th>
              <th rowspan="2" class="bl">B−1</th><th rowspan="2">B−2</th><th rowspan="2">B−3</th>
              <th rowspan="2" class="bl">${pm.month}月度<br>成果</th><th rowspan="2">備考</th></tr>
            <tr class="h2"><th>合計</th><th>国内</th><th class="tl">外人</th>
              <th class="bl">国内</th><th>外人</th><th>国内</th><th>外人</th></tr>
          </thead>
          <tbody>${body}
            <tr class="total"><th>合計</th>
              <td class="pn">${tot.total}</td><td class="pn">${tot.domestic}</td><td class="pn tl">${tot.foreign}</td>
              <td class="pn bl">${tot.A1D}</td><td class="pn">${tot.A1F}</td><td class="pn">${tot.A2D}</td><td class="pn">${tot.A2F}</td>
              <td class="pn bl">${tot.B1}</td><td class="pn">${tot.B2}</td><td class="pn">${tot.B3}</td>
              <td class="pn bl">${tot.prev}</td><td></td></tr>
          </tbody>
        </table>
      </div>`;
    await renderToPdf(html, `成果明細表_${month}${opts.draft ? '_未確定' : ''}.pdf`);
  }

  // ===== sample2: 折伏成果報告書（区分別） =====
  async function report(month, subs, shikuFilter, opts = {}) {
    const r = U.reiwa(month);
    const agg = U.aggregate(subs);
    const groups = [];
    C.CATEGORIES.forEach(c => {
      const last = groups[groups.length - 1];
      if (last && last.code === c.code) last.items.push(c); else groups.push({ code: c.code, items: [c] });
    });
    // 太線: A|B, B|C の境目
    const thick = (c) => (c.key === 'B1' || c.key === 'C1D') ? ' bl' : '';
    const cells = (fn, extraCls = '') => C.CATEGORIES.map(c => `<td class="pn${thick(c)}${extraCls}">${fn(c)}</td>`).join('');

    const target = shikuFilter && shikuFilter.length ? `対象：${shikuFilter.map(s => s + '支区').join('・')}` : '';

    const html = `
      <style>
        .r { padding: 52px 40px 40px 46px; }
        .r .title { font-size: 25px; margin: 0 0 6px; letter-spacing: .04em; display:flex; gap: 46px; }
        .r .target { font-size: 13px; margin: 0 0 120px; min-height: 18px; font-family: sans-serif; }
        .r table { width: 100%; border: 2px solid #000; }
        .r thead th { font-weight: 400; }
        .r .rcode th { font-size: 15px; height: 24px; font-family: Arial, sans-serif; }
        .r .gan th { font-size: 15px; height: 40px; white-space: nowrap; border-bottom: 0; line-height: 1.1; }
        .r .gan th small { display:block; font-size: 11px; margin-top: 4px; }
        .r .reg th { font-size: 13px; height: 18px; border-top: 0; }
        .r .reg th.split { border-top: 1px solid #000; }
        .r tbody th { text-align:left; padding-left: 6px; font-size: 18px; font-weight: 400; }
        .r tbody tr { height: 66px; }
        .r tbody tr.hh td { position: relative; }
        .r tbody tr.hh td span.u { position:absolute; right:3px; bottom:2px; font-size: 11px; font-family: serif; }
        .r tbody tr.hh td span.v { position:absolute; right:6px; top: 14px; }
        .r tr.thick-b th, .r tr.thick-b td { border-bottom: 2px solid #000; }
        .r .bl { border-left: 2px solid #000; }
        .r .pn { font-size: 18px; }
      </style>
      <div class="sheet r">${opts.draft ? DRAFT : ''}
        <div class="title"><span>折伏成果報告書</span><span>令和 ${r.year} 年 ${r.month} 月度</span></div>
        <div class="target">${U.esc(target)}</div>
        <table>
          <colgroup><col style="width:92px">${C.CATEGORIES.map(() => '<col>').join('')}</colgroup>
          <thead>
            <tr class="rcode"><th>NO</th>${groups.map(g => `<th colspan="${g.items.length}" class="${thick(g.items[0]).trim()}">${g.code.replace('-', '−')}</th>`).join('')}</tr>
            <tr class="gan"><th rowspan="2" style="text-align:left;padding-left:6px;vertical-align:top;padding-top:8px;font-size:18px">願書</th>
              ${groups.map(g => `<th colspan="${g.items.length}" class="${thick(g.items[0]).trim()}">${g.items[0].name}<small>${g.items[0].sub}</small></th>`).join('')}</tr>
            <tr class="reg">${C.CATEGORIES.map(c => `<th class="${c.region ? 'split' : ''}${thick(c)}">${c.region}</th>`).join('')}</tr>
          </thead>
          <tbody>
            <tr class="hh" style="height:84px"><th>世帯数</th>${C.CATEGORIES.map(c => `<td class="pn${thick(c)}"><span class="v">${blank(agg.cats[c.key].households)}</span><span class="u">世帯</span></td>`).join('')}</tr>
            <tr class="thick-b"><th>人数計</th>${cells(c => blank(agg.cats[c.key].people))}</tr>
            ${C.GROUPS.map(g => `<tr class="${g.key === 'joshi' ? 'thick-b' : ''}"><th>${g.name}</th>${cells(c => blank(agg.cats[c.key][g.key]))}</tr>`).join('')}
          </tbody>
        </table>
      </div>`;
    await renderToPdf(html, `折伏成果報告書_${month}${opts.draft ? '_未確定' : ''}${shikuFilter && shikuFilter.length ? (shikuFilter.length <= 4 ? '_' + shikuFilter.join('-') + '支区' : '_絞込') : ''}.pdf`);
  }

  window.PDF = { meisai, report };
})();
