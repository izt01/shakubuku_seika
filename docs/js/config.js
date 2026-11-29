// ===== 設定 =====
// Railway にデプロイした API の URL（末尾スラッシュなし）
// 例: 'https://shakubukuseika-production.up.railway.app'
window.APP_CONFIG = {
  API_BASE: (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
    ? 'http://localhost:3000'
    : 'https://shakubukuseika-production.up.railway.app',

  // 入力項目（sample2「折伏成果報告書」の列順）
  CATEGORIES: [
    { key: 'A1D', code: 'A-1', name: '御授戒', sub: '折伏用', region: '国内' },
    { key: 'A1F', code: 'A-1', name: '御授戒', sub: '折伏用', region: '外人' },
    { key: 'A2D', code: 'A-2', name: '御授戒', sub: '家族用', region: '国内' },
    { key: 'A2F', code: 'A-2', name: '御授戒', sub: '家族用', region: '外人' },
    { key: 'B1',  code: 'B-1', name: '勧誡',   sub: '本尊有', region: '' },
    { key: 'B2',  code: 'B-2', name: '勧誡',   sub: '本尊無', region: '' },
    { key: 'B3',  code: 'B-3', name: '勧誡',   sub: '家族用', region: '' },
    { key: 'C1D', code: 'C-1', name: '御本尊', sub: '新規',   region: '国内' },
    { key: 'C1F', code: 'C-1', name: '御本尊', sub: '新規',   region: '外人' },
    { key: 'C2',  code: 'C-2', name: '御本尊', sub: '分世帯', region: '' },
    { key: 'C3',  code: 'C-3', name: '御本尊', sub: '再下付', region: '' },
    { key: 'C4',  code: 'C-4', name: '御本尊', sub: '一時下付', region: '' },
  ],

  // 区分（人数の内訳）
  GROUPS: [
    { key: 'souen',   name: '壮年' },
    { key: 'fujin',   name: '婦人' },
    { key: 'danshi',  name: '男子' },
    { key: 'joshi',   name: '女子' },
    { key: 'daigaku', name: '大学生' },
    { key: 'koukou',  name: '高校生' },
    { key: 'chugaku', name: '中学生' },
    { key: 'shogaku', name: '小学生' },
    { key: 'nyuyoji', name: '乳幼児' },
  ],

  // 成果明細表(PDF)の支区の行（入力があった他の支区は自動で追加されます）
  SHIKU_LIST: ['11', '12', '13', '14', '21', '22', '23', '31', '32', '33', '34', '35',
    '41', '42', '43', '44', '51', '52', '53', '54', '61', '62', '63', '64', '71', '72', '73', '74', '75'],

  // 成果明細表の「成果」の計算方法
  //  false: 成果 = A-1 + A-2（国内/外人別）
  //  true : 成果 = A-1 + A-2 + B-1〜B-3（B は国内として計上）
  SEIKA_INCLUDES_B: false,
};
