// Excel 出力（ExcelJS）
//  シート1: 成果明細表（支区別・sample1形式）
//  シート2: 成果報告書（区分別・sample2形式）
//  シート3: 報告明細（1報告×項目ごと）
// 合計・成果の欄は Excel の数式で入れるので、Excel 上で数字を直しても合計が自動で変わります。
(function () {
  const C = window.APP_CONFIG;
  const FONT = 'Yu Gothic';
  const thin = { style: 'thin', color: { argb: 'FF000000' } };
  const medium = { style: 'medium', color: { argb: 'FF000000' } };
  const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0EFEA' } };
  const TOTAL_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7F6F2' } };
  const nz = (v) => (v ? v : null); // 0 は空欄（PDFと同じ）

  const colL = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

  function styleRange(ws, r1, c1, r2, c2, fn) {
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) fn(ws.getCell(r, c), r, c);
  }
  function grid(ws, r1, c1, r2, c2) {
    styleRange(ws, r1, c1, r2, c2, (cell, r, c) => {
      cell.border = {
        top: r === r1 ? medium : thin, bottom: r === r2 ? medium : thin,
        left: c === c1 ? medium : thin, right: c === c2 ? medium : thin,
      };
      if (!cell.font || !cell.font.name) cell.font = { name: FONT, size: 11 };
    });
  }
  function vline(ws, r1, r2, col) { // 指定列の左側を太線に
    for (let r = r1; r <= r2; r++) { const cell = ws.getCell(r, col); cell.border = { ...cell.border, left: medium }; }
  }
  function hline(ws, row, c1, c2) { // 指定行の下側を太線に
    for (let c = c1; c <= c2; c++) { const cell = ws.getCell(row, c); cell.border = { ...cell.border, bottom: medium }; }
  }
  function head(cell, text, size = 10) {
    cell.value = text;
    cell.font = { name: FONT, size, bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = HEAD_FILL;
  }
  function a4(ws, lastCol, lastRow) {
    ws.pageSetup = {
      paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1,
      horizontalCentered: true, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
      printArea: `A1:${colL(lastCol)}${lastRow}`,
    };
  }
  function draftMark(ws, cellRef) {
    const c = ws.getCell(cellRef);
    c.value = '未確定（集計前）';
    c.font = { name: FONT, size: 10, bold: true, color: { argb: 'FFC0392B' } };
    c.alignment = { horizontal: 'right', vertical: 'middle' };
  }

  // ===== シート1: 成果明細表 =====
  function sheetMeisai(wb, month, curSubs, prevSubs, opts) {
    const ws = wb.addWorksheet('成果明細表', { views: [{ state: 'frozen', ySplit: 3, showGridLines: false }] });
    const r = U.reiwa(month);
    const pm = U.reiwa(U.shiftMonth(month, -1));
    const cur = U.aggregate(curSubs);
    const prev = U.aggregate(prevSubs);
    const list = U.sortShiku([...C.SHIKU_LIST, ...Object.keys(cur.byShiku), ...Object.keys(prev.byShiku)]);

    ws.columns = [12, 8, 8, 8, 7, 7, 7, 7, 7, 7, 7, 9, 26].map(w => ({ width: w }));
    ws.mergeCells('A1:K1');
    const t = ws.getCell('A1');
    t.value = `R ${r.year} 年 ${r.month} 月度〆報告分　成果明細表`;
    t.font = { name: FONT, size: 16, bold: true };
    t.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 32;
    if (opts.draft) { ws.mergeCells('L1:M1'); draftMark(ws, 'L1'); }

    // 見出し（2段）
    ws.mergeCells('A2:A3'); head(ws.getCell('A2'), '支区', 11);
    ws.mergeCells('B2:D2'); head(ws.getCell('B2'), '成果');
    ws.mergeCells('E2:F2'); head(ws.getCell('E2'), 'A-1');
    ws.mergeCells('G2:H2'); head(ws.getCell('G2'), 'A-2');
    ws.mergeCells('I2:I3'); head(ws.getCell('I2'), 'B-1');
    ws.mergeCells('J2:J3'); head(ws.getCell('J2'), 'B-2');
    ws.mergeCells('K2:K3'); head(ws.getCell('K2'), 'B-3');
    ws.mergeCells('L2:L3'); head(ws.getCell('L2'), `${pm.month}月度\n成果`);
    ws.mergeCells('M2:M3'); head(ws.getCell('M2'), '備考');
    ['合計', '国内', '外人', '国内', '外人', '国内', '外人'].forEach((h, i) => head(ws.getCell(3, 2 + i), h));
    ws.getRow(2).height = 20; ws.getRow(3).height = 20;

    const first = 4;
    list.forEach((s, i) => {
      const row = first + i;
      const sc = cur.byShiku[s] ? U.seika(cur.byShiku[s].cats) : null;
      const sp = prev.byShiku[s] ? U.seika(prev.byShiku[s].cats).total : 0;
      const v = (k) => nz(sc ? sc[k] : 0);
      const R = ws.getRow(row);
      R.height = 22;
      R.getCell(1).value = `${s}支区`;
      R.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
      // 成果（数式）
      const domF = `E${row}+G${row}` + (C.SEIKA_INCLUDES_B ? `+I${row}+J${row}+K${row}` : '');
      R.getCell(3).value = { formula: domF, result: sc ? sc.domestic : 0 };
      R.getCell(4).value = { formula: `F${row}+H${row}`, result: sc ? sc.foreign : 0 };
      R.getCell(2).value = { formula: `C${row}+D${row}`, result: sc ? sc.total : 0 };
      ['A1D', 'A1F', 'A2D', 'A2F', 'B1', 'B2', 'B3'].forEach((k, j) => { R.getCell(5 + j).value = v(k); });
      R.getCell(12).value = nz(sp);
      R.getCell(13).value = cur.byShiku[s] ? cur.byShiku[s].notes.join('／') : null;
      R.getCell(13).alignment = { vertical: 'middle', wrapText: true, shrinkToFit: false };
      R.getCell(13).font = { name: FONT, size: 9 };
    });
    const last = first + list.length - 1;
    const tot = last + 1;
    const T = ws.getRow(tot);
    T.height = 28;
    T.getCell(1).value = '合計';
    T.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    for (let c = 2; c <= 12; c++) {
      const L = colL(c);
      // 結果のキャッシュ値（Excelを開くと再計算されます）
      let res = 0;
      for (let rr = first; rr <= last; rr++) {
        const val = ws.getCell(rr, c).value;
        res += typeof val === 'number' ? val : (val && typeof val.result === 'number' ? val.result : 0);
      }
      T.getCell(c).value = { formula: `SUM(${L}${first}:${L}${last})`, result: res };
    }

    grid(ws, 2, 1, tot, 13);
    styleRange(ws, first, 2, tot, 12, (cell) => {
      cell.numFmt = '0;-0;""'; // 0 は表示しない
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
    });
    styleRange(ws, first, 2, tot, 4, (cell) => { cell.fill = TOTAL_FILL; });
    styleRange(ws, tot, 1, tot, 13, (cell) => { cell.font = { name: FONT, size: 11, bold: true }; cell.fill = HEAD_FILL; cell.numFmt = '0'; });
    T.getCell(1).numFmt = 'General';
    [5, 9, 12].forEach(c => vline(ws, 2, tot, c));
    hline(ws, 3, 1, 13);
    for (let c = 1; c <= 13; c++) { const cell = ws.getCell(tot, c); cell.border = { ...cell.border, top: medium }; }
    a4(ws, 13, tot);
  }

  // ===== シート2: 成果報告書 =====
  function sheetReport(wb, month, subs, shikuFilter, opts) {
    const ws = wb.addWorksheet('成果報告書', { views: [{ showGridLines: false }] });
    const r = U.reiwa(month);
    const agg = U.aggregate(subs);
    const cats = C.CATEGORIES;
    const groups = [];
    cats.forEach((c, i) => {
      const last = groups[groups.length - 1];
      if (last && last.code === c.code) last.items.push({ c, col: i + 2 }); else groups.push({ code: c.code, items: [{ c, col: i + 2 }] });
    });
    const lastCol = cats.length + 1;

    ws.columns = [{ width: 11 }, ...cats.map(() => ({ width: 8.5 }))];
    ws.mergeCells(1, 1, 1, 9);
    const t = ws.getCell('A1');
    t.value = `折伏成果報告書　　令和 ${r.year} 年 ${r.month} 月度`;
    t.font = { name: FONT, size: 16, bold: true };
    t.alignment = { vertical: 'middle' };
    ws.getRow(1).height = 32;
    if (opts.draft) { ws.mergeCells(1, 10, 1, lastCol); draftMark(ws, `${colL(10)}1`); }
    if (shikuFilter && shikuFilter.length) {
      ws.mergeCells(2, 1, 2, lastCol);
      ws.getCell('A2').value = `対象：${shikuFilter.map(s => s + '支区').join('・')}`;
      ws.getCell('A2').font = { name: FONT, size: 10 };
    }

    const R0 = 4; // 見出し開始行
    head(ws.getCell(R0, 1), 'NO');
    ws.mergeCells(R0 + 1, 1, R0 + 2, 1); head(ws.getCell(R0 + 1, 1), '願書', 11);
    groups.forEach(g => {
      const c1 = g.items[0].col, c2 = g.items[g.items.length - 1].col;
      if (c2 > c1) ws.mergeCells(R0, c1, R0, c2);
      head(ws.getCell(R0, c1), g.code, 11);
      const name = `${g.items[0].c.name}\n${g.items[0].c.sub}`;
      if (g.items.length > 1) {
        ws.mergeCells(R0 + 1, c1, R0 + 1, c2);
        head(ws.getCell(R0 + 1, c1), name, 10);
        g.items.forEach(it => head(ws.getCell(R0 + 2, it.col), it.c.region, 9));
      } else {
        ws.mergeCells(R0 + 1, c1, R0 + 2, c1);
        head(ws.getCell(R0 + 1, c1), name, 10);
      }
    });
    ws.getRow(R0).height = 20; ws.getRow(R0 + 1).height = 34; ws.getRow(R0 + 2).height = 16;

    const hhRow = R0 + 3, pplRow = R0 + 4, g1 = R0 + 5, g2 = g1 + C.GROUPS.length - 1;
    const label = (row, text) => { const c = ws.getCell(row, 1); c.value = text; c.font = { name: FONT, size: 11, bold: true }; c.alignment = { vertical: 'middle' }; c.fill = HEAD_FILL; };
    label(hhRow, '世帯数'); label(pplRow, '人数計');
    C.GROUPS.forEach((g, i) => label(g1 + i, g.name));
    cats.forEach((c, i) => {
      const col = i + 2, L = colL(col);
      const a = agg.cats[c.key];
      ws.getCell(hhRow, col).value = nz(a.households);
      ws.getCell(pplRow, col).value = { formula: `SUM(${L}${g1}:${L}${g2})`, result: a.people };
      C.GROUPS.forEach((g, j) => { ws.getCell(g1 + j, col).value = nz(a[g.key]); });
    });
    for (let row = hhRow; row <= g2; row++) ws.getRow(row).height = row === hhRow ? 44 : 38;

    grid(ws, R0, 1, g2, lastCol);
    styleRange(ws, hhRow, 2, g2, lastCol, (cell) => {
      cell.numFmt = '0;-0;""';
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.font = { name: FONT, size: 12 };
    });
    styleRange(ws, hhRow, 2, hhRow, lastCol, (cell) => { cell.numFmt = '0"世帯";-0"世帯";""'; cell.alignment = { horizontal: 'right', vertical: 'bottom' }; });
    styleRange(ws, pplRow, 2, pplRow, lastCol, (cell) => { cell.font = { name: FONT, size: 12, bold: true }; cell.fill = TOTAL_FILL; });
    hline(ws, R0 + 2, 1, lastCol);
    hline(ws, pplRow, 1, lastCol);
    hline(ws, g1 + C.GROUPS.findIndex(g => g.key === 'joshi'), 1, lastCol);
    // A|B、B|C の境目を太線に
    cats.forEach((c, i) => { if (c.key === 'B1' || c.key === 'C1D') vline(ws, R0, g2, i + 2); });
    vline(ws, R0, g2, 2);
    a4(ws, lastCol, g2);
  }

  // Excel の日時はタイムゾーンを持たないので、表示中の現地時刻に合わせる
  const localDate = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000); };

  // ===== シート3: 報告明細 =====
  function sheetDetail(wb, subs) {
    const ws = wb.addWorksheet('報告明細', { views: [{ state: 'frozen', ySplit: 1 }] });
    const headers = ['ID', '種別', '対象月', '支区', '入力者', '備考', '登録日時', '項目コード', '項目', '世帯数', ...C.GROUPS.map(g => g.name), '人数合計'];
    ws.addRow(headers);
    [...subs].reverse().forEach(s => {
      C.CATEGORIES.forEach(c => {
        const r = s.data[c.key] || {};
        const people = U.rowPeople(r);
        if (!people && !r.households && !C.GROUPS.some(g => r[g.key])) return;
        const row = ws.addRow([s.id, s.source === 'admin' ? '管理者入力' : '報告', s.report_month || '未集計', Number(s.shiku), s.reporter || '', s.note || '',
          localDate(s.created_at), `${c.code}${c.region ? ' ' + c.region : ''}`, U.catLabel(c), r.households || 0, ...C.GROUPS.map(g => r[g.key] || 0), null]);
        const n = row.number, a = colL(11), b = colL(10 + C.GROUPS.length);
        row.getCell(headers.length).value = { formula: `SUM(${a}${n}:${b}${n})`, result: people };
      });
    });
    const widths = [6, 10, 9, 6, 10, 22, 16, 10, 24, 7, ...C.GROUPS.map(() => 7), 9];
    ws.columns.forEach((col, i) => { col.width = widths[i]; col.font = { name: FONT, size: 10 }; });
    ws.getColumn(7).numFmt = 'yyyy/m/d h:mm';
    ws.getRow(1).eachCell(cell => { head(cell, cell.value, 10); cell.border = { bottom: thin }; });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, ws.rowCount), column: headers.length } };
    ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1',
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } };
  }

  async function download({ month, curSubs, prevSubs, reportSubs, shikuFilter, draft }) {
    const wb = new ExcelJS.Workbook();
    wb.creator = '折伏成果 集計システム';
    wb.created = new Date();
    wb.calcProperties.fullCalcOnLoad = true;
    sheetMeisai(wb, month, curSubs, prevSubs, { draft });
    sheetReport(wb, month, reportSubs, shikuFilter, { draft });
    sheetDetail(wb, reportSubs);
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `折伏成果_${month}${draft ? '_未確定' : ''}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  window.XLSX_EXPORT = { download };
})();
