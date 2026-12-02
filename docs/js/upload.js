// Excel 取り込み: 出力したExcelの「報告明細」シートを読み込んで、報告の配列に戻す
(function () {
  const C = window.APP_CONFIG;

  const norm = (s) => String(s ?? '')
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[‐−ー－―]/g, '-')
    .replace(/[\s　]/g, '');

  // 項目コード（例: "A-1 国内"）や項目名から項目キーを探す
  const CAT_INDEX = {};
  C.CATEGORIES.forEach(c => {
    CAT_INDEX[norm(`${c.code}${c.region}`)] = c.key;
    CAT_INDEX[norm(U.catLabel(c))] = c.key;
    CAT_INDEX[norm(c.key)] = c.key;
  });

  // セルの値を素の値に（数式は計算結果、リッチテキストは文字列）
  function cellValue(v) {
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return v;
    if (typeof v === 'object') {
      if ('result' in v) return cellValue(v.result);
      if (v.richText) return v.richText.map(t => t.text).join('');
      if ('text' in v) return v.text;
      if ('error' in v) return null;
    }
    return v;
  }
  // Excel の日時（タイムゾーンなし）を、この端末の時刻として解釈する
  function toIso(v) {
    if (!v) return null;
    if (v instanceof Date) return new Date(v.getTime() + v.getTimezoneOffset() * 60000).toISOString();
    const d = new Date(String(v).replace(/\//g, '-').replace(' ', 'T'));
    return isNaN(d) ? null : d.toISOString();
  }
  function toNum(v) {
    v = cellValue(v);
    if (v === null || v === '') return 0;
    const n = Number(norm(v));
    return Number.isFinite(n) ? n : NaN;
  }

  /**
   * @returns {{ submissions, errors: string[], warnings: string[], rowCount, months: Set }}
   */
  async function parse(file) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());

    // 「報告明細」シート（なければ「支区」「項目コード」の見出しがあるシート）
    let ws = wb.getWorksheet('報告明細');
    const findHeader = (sheet) => {
      for (let r = 1; r <= Math.min(10, sheet.rowCount); r++) {
        const vals = [];
        sheet.getRow(r).eachCell({ includeEmpty: true }, (cell, col) => { vals[col] = norm(cellValue(cell.value)); });
        if (vals.includes('支区') && (vals.includes('項目コード') || vals.includes('項目'))) return { row: r, vals };
      }
      return null;
    };
    let hdr = ws ? findHeader(ws) : null;
    if (!hdr) {
      for (const sheet of wb.worksheets) { const h = findHeader(sheet); if (h) { ws = sheet; hdr = h; break; } }
    }
    if (!hdr) throw new Error('「報告明細」シートが見つかりません。管理者ページの「Excel」ボタンで出力したファイルを使ってください');

    const col = (name) => hdr.vals.indexOf(norm(name));
    const cols = {
      id: col('ID'), type: col('種別'), month: col('対象月'), shiku: col('支区'), reporter: col('入力者'),
      note: col('備考'), created: col('登録日時'), code: col('項目コード'), name: col('項目'), hh: col('世帯数'),
    };
    const gcols = C.GROUPS.map(g => ({ key: g.key, col: col(g.name) }));
    const missing = [['支区', cols.shiku], ['世帯数', cols.hh], ...C.GROUPS.map((g, i) => [g.name, gcols[i].col])].filter(([, c]) => c < 1).map(([n]) => n);
    if (cols.code < 1 && cols.name < 1) missing.push('項目コード');
    if (missing.length) throw new Error(`見出しが見つかりません：${missing.join('、')}`);

    const errors = [], warnings = [];
    const months = new Set();
    const groups = new Map(); // ID ごと（IDが空の行は 支区・入力者・備考・種別 ごと）にまとめる
    let rowCount = 0;

    for (let r = hdr.row + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (c) => (c > 0 ? cellValue(row.getCell(c).value) : null);
      const shikuRaw = get(cols.shiku);
      const codeRaw = cols.code > 0 ? get(cols.code) : null;
      const nameRaw = cols.name > 0 ? get(cols.name) : null;
      const nums = [get(cols.hh), ...gcols.map(g => get(g.col))];
      if ((shikuRaw === null || shikuRaw === '') && !codeRaw && !nameRaw && nums.every(v => v === null || v === '')) continue; // 空行
      rowCount++;

      const shiku = norm(shikuRaw);
      if (!/^\d{1,6}$/.test(shiku)) { errors.push(`${r}行目：支区「${shikuRaw ?? ''}」が数字ではありません`); continue; }
      // 項目コードがあればコードで、なければ項目名で判定
      const key = codeRaw ? CAT_INDEX[norm(codeRaw)] : CAT_INDEX[norm(nameRaw)];
      if (!key) { errors.push(`${r}行目：項目${codeRaw ? 'コード' : ''}「${codeRaw || nameRaw || ''}」が分かりません（例：A-1 国内、B-2）`); continue; }

      const type = norm(get(cols.type));
      const source = type === '管理者入力' ? 'admin' : 'input';
      const values = { households: toNum(get(cols.hh)) };
      gcols.forEach(g => { values[g.key] = toNum(get(g.col)); });
      const bad = Object.entries(values).find(([, v]) => !Number.isInteger(v) || Math.abs(v) > 9999);
      if (bad) { errors.push(`${r}行目：数値が正しくありません（整数で入力してください）`); continue; }
      if (source === 'input' && Object.values(values).some(v => v < 0)) {
        errors.push(`${r}行目：マイナスの数値は「種別」が「管理者入力」の行でしか使えません`); continue;
      }

      const m = norm(get(cols.month));
      if (m) months.add(m === '未集計' ? 'pending' : m);

      const id = norm(get(cols.id));
      const reporter = String(get(cols.reporter) ?? '').trim();
      const note = String(get(cols.note) ?? '').trim();
      const gk = id ? `id:${id}` : `new:${shiku}|${reporter}|${note}|${source}`;
      if (!groups.has(gk)) {
        groups.set(gk, { shiku: String(Number(shiku)), reporter, note, source, created_at: toIso(get(cols.created)), data: U.emptyCats() });
      }
      const sub = groups.get(gk);
      if (sub.shiku !== String(Number(shiku))) warnings.push(`${r}行目：ID ${id} の支区が他の行と違います（最初の行の支区を使います）`);
      Object.entries(values).forEach(([f, v]) => { sub.data[key][f] += v; });
    }

    const submissions = [...groups.values()].map(s => {
      C.CATEGORIES.forEach(c => { delete s.data[c.key].people; });
      return s;
    }).filter(s => C.CATEGORIES.some(c => Object.values(s.data[c.key]).some(v => v)));

    return { submissions, errors, warnings, rowCount, months };
  }

  window.UPLOAD = { parse };
})();
