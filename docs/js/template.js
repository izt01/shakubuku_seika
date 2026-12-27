// アップロード用テンプレート（Excel）のダウンロード
//  - 「⬆ Excelをアップロード」ボタンの隣に「⬇ アップロード用テンプレート」ボタンを自動で追加します
//    （admin.js を書き換えなくても動くように、画面の描き直しを監視して追加しています）
//  - 表示中の期間（入力中／確定済みの月）に合わせた「対象月」で作ります
//  - その期間に今入っているデータを、支区×項目ごとに合計して入力済みの状態にします
//    （そのままアップロードしても、今のデータは消えません）
//  - 支区の行は config.js の TEMPLATE_SHIKU_LIST（なければ 0支区 + SHIKU_LIST）
(function () {
  const C = window.APP_CONFIG;
  const FONT = 'Yu Gothic';
  const thin = { style: 'thin', color: { argb: 'FFC9C6BD' } };
  const BORDER = { top: thin, bottom: thin, left: thin, right: thin };
  const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const HEAD_FILL = fill('FFF0EFEA'), ALT_FILL = fill('FFF6F9FD'), WHITE = fill('FFFFFFFF'), LOCK_FILL = fill('FFF7F6F2'), SUM_FILL = fill('FFEFEDE6');
  const colL = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

  const baseShikuList = () => (C.TEMPLATE_SHIKU_LIST || ['0', ...C.SHIKU_LIST]).map(String);

  // 今のデータを支区ごとにまとめる → { '11': { cats, reporter, note } }
  function prefillFrom(subs) {
    const by = {};
    subs.forEach(s => {
      const b = by[s.shiku] || (by[s.shiku] = { cats: U.emptyCats(), reporters: [], notes: [] });
      C.CATEGORIES.forEach(c => {
        const src = s.data[c.key] || {};
        ['households', ...C.GROUPS.map(g => g.key)].forEach(f => { b.cats[c.key][f] += Number(src[f]) || 0; });
      });
      if (s.reporter && !b.reporters.includes(s.reporter)) b.reporters.push(s.reporter);
      if (s.note && !b.notes.includes(s.note)) b.notes.push(s.note);
    });
    Object.values(by).forEach(b => {
      b.reporter = b.reporters.join('・').slice(0, 50);
      b.note = b.notes.join('／').slice(0, 200);
    });
    return by;
  }
  const catCode = (c) => `${c.code}${c.region ? ' ' + c.region : ''}`;

  function sheetHowTo(wb, periodLabel, monthCell, filled) {
    const ws = wb.addWorksheet('使い方', { views: [{ showGridLines: false }] });
    ws.getColumn(1).width = 120;
    const lines = [
      [`アップロード用テンプレート（${periodLabel}）`, 'title'],
      [`作成日時：${new Date().toLocaleString('ja-JP')}　／　入力済みのデータ：${filled.count}件（${filled.shiku}支区）`, null],
      ['', null],
      ['使い方', 'h'],
      ['1. 「報告明細」シートには、作成した時点のデータが支区×項目ごとに合計して入っています。数字を直したり、空欄に入力したりします。', null],
      ['2. 該当がない欄は空欄のままで大丈夫です。全部が空欄の支区は取り込まれません。', null],
      [`3. 管理者ページで「${periodLabel}」を表示し、「⬆ Excelをアップロード（上書き）」からこのファイルを選びます。`, null],
      [`4. 確認画面で件数・人数・世帯数を確かめて「上書きする」を押します。${periodLabel}のデータが、このファイルの内容に丸ごと置き換わります。`, null],
      ['   ※ 置き換える前の状態は「アップロード履歴」に残るので、元に戻せます。', null],
      ['', null],
      ['入力のルール', 'h'],
      ['・ID：空欄のままにします。同じ支区（入力者・備考・種別も同じ）の行は、1つの報告にまとまります。', null],
      ['・アップロードすると、同じ支区の報告は1件にまとまります（入力者・備考はつなげて入っています。登録日時はアップロードした日時になります）。', null],
      ['・このファイルを作ったあとに入力された報告は入っていません。アップロードの確認画面で、件数・人数・世帯数の変化を確かめてください。', null],
      ['・種別：通常は「報告」。マイナスの数（減らす調整）を入れる行だけ「管理者入力」にします。', null],
      [`・対象月：「${monthCell}」のまま変えないでください（違う期間のファイルは取り込めません）。`, null],
      ['・支区：数字だけ（支区外は 0）。行が足りない支区は、行をコピーして支区の番号を変えてください。', null],
      ['・項目コード：一覧から選びます（A-1 国内／A-1 外人／A-2 国内／A-2 外人／B-1／B-2／B-3／C-1 国内／C-1 外人／C-2／C-3／C-4）。', null],
      ['・世帯数：人数合計には含まれません。', null],
      ['・人数合計（灰色）：自動計算。アップロード時は読み込まず、区分の人数から計算し直します。', null],
      ['・数字は 0〜9999 の整数（種別が「管理者入力」の行だけマイナス可）。', null],
      ['', null],
      ['注意', 'h'],
      ['・見出し行（1行目）とシート名「報告明細」は変えないでください。', null],
      ['・報告を1件ずつ（入力者・登録日時を残したまま）直したいときは、このテンプレートではなく「📊 Excel」で出力したファイルの「報告明細」シートを直してアップロードしてください。', null],
    ];
    lines.forEach(([t, k], i) => {
      const c = ws.getCell(i + 1, 1);
      c.value = t;
      c.font = { name: FONT, size: k === 'title' ? 14 : k === 'h' ? 12 : 11, bold: !!k, color: k === 'h' ? { argb: 'FF1F5FAE' } : undefined };
      c.alignment = { wrapText: true, vertical: 'top' };
    });
  }

  function sheetDetail(wb, monthCell, pre) {
    const ws = wb.addWorksheet('報告明細', { views: [{ state: 'frozen', xSplit: 9, ySplit: 1 }] });
    const head = ['ID', '種別', '対象月', '支区', '入力者', '備考', '登録日時', '項目コード', '項目', '世帯数', ...C.GROUPS.map(g => g.name), '人数合計'];
    const widths = [6, 11, 9, 6, 10, 18, 16, 11, 24, 8, ...C.GROUPS.map(() => 7), 9];
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    const sumCol = head.length, g1 = colL(11), g2 = colL(10 + C.GROUPS.length);

    head.forEach((h, i) => {
      const c = ws.getCell(1, i + 1);
      c.value = h; c.font = { name: FONT, size: 10, bold: true }; c.fill = HEAD_FILL; c.border = BORDER;
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
    ws.getRow(1).height = 30;

    let r = 2;
    const fields = ['households', ...C.GROUPS.map(g => g.key)];
    U.sortShiku([...baseShikuList(), ...Object.keys(pre)]).forEach((sh, si) => {
      const p = pre[sh];
      const bg = si % 2 ? ALT_FILL : WHITE;
      C.CATEGORIES.forEach((cat, ci) => {
        const row = ws.getRow(r);
        const vals = [null, '報告', monthCell, Number(sh), p ? p.reporter || null : null, p ? p.note || null : null, null, catCode(cat), U.catLabel(cat)];
        vals.forEach((v, i) => { row.getCell(i + 1).value = v; });
        if (p) fields.forEach((f, j) => { const v = p.cats[cat.key][f]; row.getCell(10 + j).value = v ? v : null; });
        for (let c = 1; c <= sumCol; c++) {
          const cell = row.getCell(c);
          cell.font = { name: FONT, size: c >= 10 ? 11 : 10 };
          cell.border = ci === C.CATEGORIES.length - 1 ? { ...BORDER, bottom: { style: 'medium', color: { argb: 'FF8B887F' } } } : BORDER;
          cell.fill = bg;
          if (c >= 10) cell.numFmt = '0;-0;""';
        }
        row.getCell(4).alignment = { horizontal: 'center' };
        row.getCell(9).fill = LOCK_FILL;
        row.getCell(9).font = { name: FONT, size: 10, color: { argb: 'FF5D5B55' } };
        const s = row.getCell(sumCol);
        s.value = { formula: `SUM(${g1}${r}:${g2}${r})`, result: p ? U.rowPeople(p.cats[cat.key]) : 0 };
        s.fill = SUM_FILL; s.font = { name: FONT, size: 11, bold: true };
        r++;
      });
    });
    const last = r - 1, vEnd = last + 500;
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: sumCol } };

    // 入力規則（一覧から選ぶ・整数だけ）
    ws.dataValidations.add(`B2:B${vEnd}`, { type: 'list', allowBlank: false, formulae: ['"報告,管理者入力"'] });
    ws.dataValidations.add(`H2:H${vEnd}`, {
      type: 'list', allowBlank: false, formulae: [`"${C.CATEGORIES.map(catCode).join(',')}"`],
      showErrorMessage: true, errorTitle: '項目コード', error: '一覧から選んでください',
    });
    ws.dataValidations.add(`D2:D${vEnd}`, {
      type: 'whole', operator: 'between', allowBlank: false, formulae: [0, 999999],
      showErrorMessage: true, errorTitle: '支区', error: '支区は数字で入力してください',
    });
    ws.dataValidations.add(`J2:${g2}${vEnd}`, {
      type: 'whole', operator: 'between', allowBlank: true, formulae: [-9999, 9999],
      showErrorMessage: true, errorTitle: '数値', error: '-9999〜9999の整数を入力してください（マイナスは種別「管理者入力」の行だけ）',
    });
    ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' };
    return { last, vEnd, sumCol, shikus: U.sortShiku([...baseShikuList(), ...Object.keys(pre)]) };
  }

  function sheetCheck(wb, info) {
    const ws = wb.addWorksheet('支区別の確認', { views: [{ showGridLines: false }] });
    const hdr = ['支区', '人数合計', '世帯数合計', '成果（A-1+A-2）'];
    [10, 16, 16, 16].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    hdr.forEach((h, i) => {
      const c = ws.getCell(1, i + 1);
      c.value = h; c.font = { name: FONT, size: 10, bold: true }; c.fill = HEAD_FILL; c.border = BORDER; c.alignment = { horizontal: 'center' };
    });
    const e = info.vEnd, S = colL(info.sumCol);
    const shRange = `報告明細!$D$2:$D$${e}`;
    const list = info.shikus;
    list.forEach((sh, i) => {
      const r = i + 2;
      const cells = [Number(sh),
        { formula: `SUMIF(${shRange},A${r},報告明細!$${S}$2:$${S}$${e})`, result: 0 },
        { formula: `SUMIF(${shRange},A${r},報告明細!$J$2:$J$${e})`, result: 0 },
        { formula: `SUMIFS(報告明細!$${S}$2:$${S}$${e},${shRange},A${r},報告明細!$H$2:$H$${e},"A-*")`, result: 0 }];
      cells.forEach((v, j) => { const c = ws.getCell(r, j + 1); c.value = v; c.border = BORDER; c.font = { name: FONT, size: 10 }; });
    });
    const t = list.length + 2;
    ws.getCell(t, 1).value = '合計';
    ['B', 'C', 'D'].forEach((col, j) => { ws.getCell(t, j + 2).value = { formula: `SUM(${col}2:${col}${t - 1})`, result: 0 }; });
    for (let c = 1; c <= 4; c++) { const cell = ws.getCell(t, c); cell.font = { name: FONT, size: 10, bold: true }; cell.fill = SUM_FILL; cell.border = BORDER; }
    ws.getCell(t + 2, 1).value = '※ このシートは確認用です（アップロードでは読み込みません）。';
    ws.getCell(t + 2, 1).font = { name: FONT, size: 9, color: { argb: 'FF5D5B55' } };
  }

  async function download(period) {
    const pending = period === 'pending';
    // 表示中の期間の、今のデータを取得
    const res = await U.api(`/api/admin/submissions?period=${period}`);
    const pre = prefillFrom(res.current || []);
    const periodLabel = pending ? '入力中（未集計）' : `${U.monthLabel(period)}分（確定済み）`;
    const monthCell = pending ? '未集計' : period;
    const wb = new ExcelJS.Workbook();
    wb.creator = '折伏成果 集計システム';
    wb.calcProperties.fullCalcOnLoad = true;
    sheetHowTo(wb, periodLabel, monthCell, { count: (res.current || []).length, shiku: Object.keys(pre).length });
    const info = sheetDetail(wb, monthCell, pre);
    sheetCheck(wb, info);
    wb.views = [{ activeTab: 1 }];
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `アップロード用テンプレート_${pending ? '入力中' : period}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---- ボタンを「アップロード」の隣に追加 ----
  function currentPeriod() {
    const sel = document.getElementById('period');
    return (sel && sel.value) || new URLSearchParams(location.search).get('period') || 'pending';
  }
  function injectButton() {
    const up = document.querySelector('[data-act="upload"]');
    if (!up || document.getElementById('tpl-download')) return;
    const b = document.createElement('button');
    b.id = 'tpl-download';
    b.type = 'button';
    b.className = 'btn btn-upload';
    b.textContent = '⬇ アップロード用テンプレート';
    b.title = '表示中の期間の今のデータが入った、記入用Excelをダウンロードします';
    b.style.marginRight = '6px';
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await download(currentPeriod()); U.toast('今のデータが入ったテンプレートをダウンロードしました', 'success'); }
      catch (e) { console.error(e); U.toast('テンプレートの作成に失敗しました', 'error'); }
      finally { b.disabled = false; }
    });
    up.parentNode.insertBefore(b, up);
  }
  document.addEventListener('DOMContentLoaded', () => {
    const target = document.getElementById('content') || document.body;
    new MutationObserver(injectButton).observe(target, { childList: true, subtree: true });
    injectButton();
  });

  window.UPLOAD_TEMPLATE = { download };
})();
