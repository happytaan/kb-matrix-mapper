/* キーコード関連: PC のキー入力 → QMK キーコード、表示用ラベル、KLE の刻印からの推測 */
(function (root) {
  'use strict';

  const CODE_TO_KC = {
    Escape: 'KC_ESC', Tab: 'KC_TAB', CapsLock: 'KC_CAPS', Space: 'KC_SPC', Enter: 'KC_ENT',
    Backspace: 'KC_BSPC', Delete: 'KC_DEL', Insert: 'KC_INS', Home: 'KC_HOME', End: 'KC_END',
    PageUp: 'KC_PGUP', PageDown: 'KC_PGDN', ArrowUp: 'KC_UP', ArrowDown: 'KC_DOWN',
    ArrowLeft: 'KC_LEFT', ArrowRight: 'KC_RGHT',
    ShiftLeft: 'KC_LSFT', ShiftRight: 'KC_RSFT', ControlLeft: 'KC_LCTL', ControlRight: 'KC_RCTL',
    AltLeft: 'KC_LALT', AltRight: 'KC_RALT', MetaLeft: 'KC_LGUI', MetaRight: 'KC_RGUI',
    OSLeft: 'KC_LGUI', OSRight: 'KC_RGUI', ContextMenu: 'KC_APP',
    Minus: 'KC_MINS', Equal: 'KC_EQL', BracketLeft: 'KC_LBRC', BracketRight: 'KC_RBRC',
    Backslash: 'KC_BSLS', Semicolon: 'KC_SCLN', Quote: 'KC_QUOT', Backquote: 'KC_GRV',
    Comma: 'KC_COMM', Period: 'KC_DOT', Slash: 'KC_SLSH', IntlBackslash: 'KC_NUBS',
    IntlRo: 'KC_INT1', KanaMode: 'KC_INT2', IntlYen: 'KC_INT3', Convert: 'KC_INT4',
    NonConvert: 'KC_INT5', Lang1: 'KC_LNG1', Lang2: 'KC_LNG2',
    PrintScreen: 'KC_PSCR', ScrollLock: 'KC_SCRL', Pause: 'KC_PAUS', NumLock: 'KC_NUM',
    NumpadAdd: 'KC_PPLS', NumpadSubtract: 'KC_PMNS', NumpadMultiply: 'KC_PAST',
    NumpadDivide: 'KC_PSLS', NumpadEnter: 'KC_PENT', NumpadDecimal: 'KC_PDOT', NumpadEqual: 'KC_PEQL',
    AudioVolumeMute: 'KC_MUTE', AudioVolumeUp: 'KC_VOLU', AudioVolumeDown: 'KC_VOLD',
    VolumeMute: 'KC_MUTE', VolumeUp: 'KC_VOLU', VolumeDown: 'KC_VOLD',
    MediaPlayPause: 'KC_MPLY', MediaTrackNext: 'KC_MNXT', MediaTrackPrevious: 'KC_MPRV',
  };
  for (let i = 0; i < 26; i++) {
    const c = String.fromCharCode(65 + i);
    CODE_TO_KC['Key' + c] = 'KC_' + c;
  }
  for (let i = 0; i < 10; i++) {
    CODE_TO_KC['Digit' + i] = 'KC_' + i;
    CODE_TO_KC['Numpad' + i] = 'KC_P' + i;
  }
  for (let i = 1; i <= 24; i++) CODE_TO_KC['F' + i] = 'KC_F' + i;

  const DISPLAY = {
    KC_NO: '', KC_TRNS: '▽', KC_ESC: 'Esc', KC_TAB: 'Tab', KC_CAPS: 'Caps', KC_SPC: 'Space',
    KC_ENT: 'Enter', KC_BSPC: 'BS', KC_DEL: 'Del', KC_INS: 'Ins', KC_PGUP: 'PgUp', KC_PGDN: 'PgDn',
    KC_UP: '↑', KC_DOWN: '↓', KC_LEFT: '←', KC_RGHT: '→',
    KC_LSFT: 'Shift', KC_RSFT: 'Shift', KC_LCTL: 'Ctrl', KC_RCTL: 'Ctrl', KC_LALT: 'Alt',
    KC_RALT: 'Alt', KC_LGUI: 'Win', KC_RGUI: 'Win', KC_APP: 'Menu',
    KC_MINS: '-', KC_EQL: '=', KC_LBRC: '[', KC_RBRC: ']', KC_BSLS: '\\', KC_SCLN: ';',
    KC_QUOT: "'", KC_GRV: '`', KC_COMM: ',', KC_DOT: '.', KC_SLSH: '/', KC_NUBS: '\\|', KC_NUHS: '#~',
    KC_INT1: 'ろ', KC_INT2: 'かな', KC_INT3: '¥', KC_INT4: '変換', KC_INT5: '無変換',
    KC_LNG1: 'かな', KC_LNG2: '英数', KC_MUTE: 'Mute', KC_VOLU: 'Vol+', KC_VOLD: 'Vol-',
    QK_BOOT: 'Boot', KC_MPLY: '⏯', KC_MNXT: '⏭', KC_MPRV: '⏮', KC_MSTP: '⏹', KC_PSCR: 'PrtSc', KC_SCRL: 'ScrLk',
    KC_PAUS: 'Pause', KC_HOME: 'Home', KC_END: 'End', KC_NUM: 'Num',
    KC_BRIU: 'Bri+', KC_BRID: 'Bri-', KC_CALC: 'Calc', KC_MYCM: 'PC', KC_MAIL: 'Mail', KC_WSCH: 'Search',
    KC_WHOM: 'Home', KC_WBAK: 'Back', KC_WFWD: 'Fwd', KC_WREF: 'Reload', KC_PWR: 'Power', KC_SLEP: 'Sleep', KC_WAKE: 'Wake',
    KC_PSLS: '/', KC_PAST: '*', KC_PMNS: '-', KC_PPLS: '+', KC_PENT: 'Enter', KC_PDOT: '.', KC_PEQL: '=', KC_PCMM: ',',
    MS_UP: 'M↑', MS_DOWN: 'M↓', MS_LEFT: 'M←', MS_RGHT: 'M→', MS_BTN1: 'Click', MS_BTN2: 'R-Click', MS_BTN3: 'M-Click',
    MS_BTN4: 'Btn4', MS_BTN5: 'Btn5', MS_WHLU: 'Wh↑', MS_WHLD: 'Wh↓', MS_WHLL: 'Wh←', MS_WHLR: 'Wh→',
    MS_ACL0: 'Acl0', MS_ACL1: 'Acl1', MS_ACL2: 'Acl2',
    QK_RBT: 'Reboot', EE_CLR: 'EEClr', QK_GESC: 'GEsc', CW_TOGG: 'CapsW',
  };
  for (let i = 0; i < 10; i++) DISPLAY['KC_P' + i] = 'P' + i;

  // 古い QMK の名前 → 今の名前 (新しい QMK では古いマウスキーの名前はビルドできない。vial-qmk はどちらも使える)
  const LEGACY = {
    KC_MS_U: 'MS_UP', KC_MS_D: 'MS_DOWN', KC_MS_L: 'MS_LEFT', KC_MS_R: 'MS_RGHT',
    KC_WH_U: 'MS_WHLU', KC_WH_D: 'MS_WHLD', KC_WH_L: 'MS_WHLL', KC_WH_R: 'MS_WHLR',
    KC_BTN1: 'MS_BTN1', KC_BTN2: 'MS_BTN2', KC_BTN3: 'MS_BTN3', KC_BTN4: 'MS_BTN4', KC_BTN5: 'MS_BTN5',
    KC_ACL0: 'MS_ACL0', KC_ACL1: 'MS_ACL1', KC_ACL2: 'MS_ACL2', RESET: 'QK_BOOT', KC_RESET: 'QK_BOOT',
  };

  /** キーコードを今の QMK の名前に揃える (前後の空白も取る) */
  function normalize(kc) {
    const s = String(kc || '').trim();
    if (!s) return 'KC_NO';
    return s.replace(/\b[A-Z_][A-Z0-9_]*\b/g, function (w) { return LEGACY[w] || w; });
  }

  const MOD_NAMES = { CTL: 'Ctrl', SFT: 'Sft', ALT: 'Alt', GUI: 'Win' };

  function display(kc) {
    if (!kc) return '';
    kc = normalize(kc);
    if (kc in DISPLAY) return DISPLAY[kc];
    let m = /^(MO|TG|TO|TT|OSL|DF)\((\d+)\)$/.exec(kc);
    if (m) return m[1] + m[2];
    m = /^LT\((\d+),\s*(\w+)\)$/.exec(kc);
    if (m) return display(m[2]) + '/L' + m[1];
    // 修飾キーと一緒に送るキー: LCTL(KC_C) → Ctrl+C
    m = /^([LR])(CTL|SFT|ALT|GUI)\((\w+)\)$/.exec(kc);
    if (m) return MOD_NAMES[m[2]] + '+' + display(m[3]);
    return kc.replace(/^KC_/, '');
  }

  const range = function (n, f) { const a = []; for (let i = 0; i < n; i++) a.push(f(i)); return a; };

  /**
   * 種類別のキーコード一覧 (キーコードの選択に使う)。
   * 各項目: [キーコード, 説明 (省略可)]。表示名は display() で作る。
   */
  const CATEGORIES = [
    { id: 'basic', name: '文字・数字', keys: range(26, function (i) { return ['KC_' + String.fromCharCode(65 + i)]; })
      .concat(range(10, function (i) { return ['KC_' + ((i + 1) % 10)]; })) },
    { id: 'edit', name: '入力・編集', keys: [
      ['KC_ESC', 'Escape'], ['KC_TAB', 'Tab'], ['KC_SPC', 'スペース'], ['KC_ENT', 'Enter'], ['KC_BSPC', 'Backspace'],
      ['KC_DEL', 'Delete'], ['KC_INS', 'Insert'], ['KC_CAPS', 'Caps Lock'], ['KC_APP', 'メニュー (アプリケーション) キー'],
      ['QK_GESC', 'Esc (Shift / Win と一緒なら `)'] ] },
    { id: 'symbol', name: '記号', keys: [
      ['KC_MINS', '-'], ['KC_EQL', '='], ['KC_LBRC', '['], ['KC_RBRC', ']'], ['KC_BSLS', '\\'], ['KC_SCLN', ';'],
      ['KC_QUOT', "'"], ['KC_GRV', '` (日本語配列では 半角/全角)'], ['KC_COMM', ','], ['KC_DOT', '.'], ['KC_SLSH', '/'],
      ['KC_NUBS', 'ISO の \\| キー'], ['KC_NUHS', 'ISO の #~ キー'] ] },
    { id: 'mod', name: '修飾キー', keys: [
      ['KC_LSFT', '左 Shift'], ['KC_LCTL', '左 Ctrl'], ['KC_LALT', '左 Alt (Option)'], ['KC_LGUI', '左 Win (Command)'],
      ['KC_RSFT', '右 Shift'], ['KC_RCTL', '右 Ctrl'], ['KC_RALT', '右 Alt (Option)'], ['KC_RGUI', '右 Win (Command)'] ] },
    { id: 'nav', name: 'カーソル移動', keys: [
      ['KC_UP', '↑'], ['KC_DOWN', '↓'], ['KC_LEFT', '←'], ['KC_RGHT', '→'],
      ['KC_HOME', 'Home'], ['KC_END', 'End'], ['KC_PGUP', 'Page Up'], ['KC_PGDN', 'Page Down'] ] },
    { id: 'fn', name: 'ファンクション', keys: range(24, function (i) { return ['KC_F' + (i + 1)]; })
      .concat([['KC_PSCR', 'Print Screen'], ['KC_SCRL', 'Scroll Lock'], ['KC_PAUS', 'Pause / Break']]) },
    { id: 'jis', name: '日本語配列', keys: [
      ['KC_GRV', '半角/全角 (JIS)'], ['KC_INT1', 'ろ (\\ _)'], ['KC_INT3', '¥ (|)'], ['KC_INT4', '変換'],
      ['KC_INT5', '無変換'], ['KC_INT2', 'カタカナ/ひらがな'], ['KC_LNG1', 'かな (Mac)'], ['KC_LNG2', '英数 (Mac)'] ] },
    { id: 'numpad', name: 'テンキー', keys: [['KC_NUM', 'Num Lock']]
      .concat(range(10, function (i) { return ['KC_P' + ((i + 1) % 10), 'テンキーの ' + ((i + 1) % 10)]; }))
      .concat([['KC_PSLS', 'テンキーの /'], ['KC_PAST', 'テンキーの *'], ['KC_PMNS', 'テンキーの -'], ['KC_PPLS', 'テンキーの +'],
        ['KC_PENT', 'テンキーの Enter'], ['KC_PDOT', 'テンキーの .'], ['KC_PEQL', 'テンキーの ='], ['KC_PCMM', 'テンキーの ,']]) },
    { id: 'media', name: 'メディア・音量', keys: [
      ['KC_MUTE', 'ミュート'], ['KC_VOLD', '音量 -'], ['KC_VOLU', '音量 +'], ['KC_MPLY', '再生 / 一時停止'],
      ['KC_MSTP', '停止'], ['KC_MPRV', '前の曲'], ['KC_MNXT', '次の曲'], ['KC_BRID', '画面の明るさ -'], ['KC_BRIU', '画面の明るさ +'],
      ['KC_CALC', '電卓'], ['KC_MYCM', 'エクスプローラー (PC)'], ['KC_MAIL', 'メール'], ['KC_WSCH', 'ブラウザ: 検索'],
      ['KC_WHOM', 'ブラウザ: ホーム'], ['KC_WBAK', 'ブラウザ: 戻る'], ['KC_WFWD', 'ブラウザ: 進む'], ['KC_WREF', 'ブラウザ: 再読み込み'],
      ['KC_PWR', '電源'], ['KC_SLEP', 'スリープ'], ['KC_WAKE', 'スリープ解除'] ] },
    { id: 'mouse', name: 'マウス', keys: [
      ['MS_UP', 'カーソル ↑'], ['MS_DOWN', 'カーソル ↓'], ['MS_LEFT', 'カーソル ←'], ['MS_RGHT', 'カーソル →'],
      ['MS_BTN1', '左クリック'], ['MS_BTN2', '右クリック'], ['MS_BTN3', '中クリック'], ['MS_BTN4', '戻るボタン'], ['MS_BTN5', '進むボタン'],
      ['MS_WHLU', 'ホイール ↑'], ['MS_WHLD', 'ホイール ↓'], ['MS_WHLL', 'ホイール ←'], ['MS_WHLR', 'ホイール →'],
      ['MS_ACL0', 'カーソル速度: 遅い'], ['MS_ACL1', 'カーソル速度: 普通'], ['MS_ACL2', 'カーソル速度: 速い'] ] },
    { id: 'layer', name: 'レイヤー', keys: [
      ['MO(1)', '押している間だけレイヤー 1'], ['MO(2)', '押している間だけレイヤー 2'], ['MO(3)', '押している間だけレイヤー 3'],
      ['TG(1)', '押すたびにレイヤー 1 を切り替え'], ['TG(2)', '押すたびにレイヤー 2 を切り替え'], ['TG(3)', '押すたびにレイヤー 3 を切り替え'],
      ['TO(0)', 'レイヤー 0 に移動'], ['TO(1)', 'レイヤー 1 に移動'], ['TT(1)', '押している間 / 連打で固定: レイヤー 1'],
      ['OSL(1)', '次の 1 キーだけレイヤー 1'], ['LT(1, KC_SPC)', '長押しでレイヤー 1、短く押すと Space'],
      ['LT(2, KC_ENT)', '長押しでレイヤー 2、短く押すと Enter'], ['KC_TRNS', '透過 (下のレイヤーのキーを使う)'] ] },
    { id: 'special', name: '特殊', keys: [
      ['KC_NO', 'なし (何もしない)'], ['KC_TRNS', '透過 (下のレイヤーのキーを使う)'], ['QK_BOOT', '書き込みモード (ブートローダー) に入る'],
      ['QK_RBT', 'キーボードを再起動'], ['EE_CLR', '設定 (EEPROM) を初期化'], ['CW_TOGG', 'Caps Word (次の単語だけ大文字)'] ] },
  ];

  const DESC = {};
  CATEGORIES.forEach(function (c) { c.keys.forEach(function (e) { if (e[1] && !DESC[e[0]]) DESC[e[0]] = e[1]; }); });

  /** キーコードの説明 (一覧にあれば) */
  function describe(kc) { return DESC[normalize(kc)] || ''; }

  /** 一覧から探す (キーコード名・表示名・説明のどれかに含まれるもの) */
  function search(text) {
    const q = String(text || '').trim().toLowerCase();
    const seen = {};
    const out = [];
    if (!q) return out;
    CATEGORIES.forEach(function (c) {
      c.keys.forEach(function (e) {
        const kc = e[0];
        if (seen[kc]) return;
        const hay = (kc + ' ' + display(kc) + ' ' + (e[1] || '') + ' ' + kc.replace(/^KC_/, '')).toLowerCase();
        if (hay.indexOf(q) >= 0) { seen[kc] = true; out.push(e); }
      });
    });
    return out;
  }

  const ALL = Array.from(new Set(Object.values(CODE_TO_KC).concat(
    [].concat.apply([], CATEGORIES.map(function (c) { return c.keys.map(function (e) { return e[0]; }); }))))).sort();

  const LEGEND = {
    esc: 'KC_ESC', escape: 'KC_ESC', tab: 'KC_TAB', caps: 'KC_CAPS', 'caps lock': 'KC_CAPS',
    capslock: 'KC_CAPS', enter: 'KC_ENT', return: 'KC_ENT', backspace: 'KC_BSPC',
    'back space': 'KC_BSPC', bksp: 'KC_BSPC', bs: 'KC_BSPC', delete: 'KC_DEL', del: 'KC_DEL',
    insert: 'KC_INS', ins: 'KC_INS', home: 'KC_HOME', end: 'KC_END', 'page up': 'KC_PGUP',
    pgup: 'KC_PGUP', 'pg up': 'KC_PGUP', 'page down': 'KC_PGDN', pgdn: 'KC_PGDN', 'pg dn': 'KC_PGDN',
    space: 'KC_SPC', spacebar: 'KC_SPC', menu: 'KC_APP', app: 'KC_APP',
    'print screen': 'KC_PSCR', prtsc: 'KC_PSCR', 'prt sc': 'KC_PSCR', 'scroll lock': 'KC_SCRL',
    pause: 'KC_PAUS', 'num lock': 'KC_NUM', fn: 'MO(1)',
    '-': 'KC_MINS', '=': 'KC_EQL', '[': 'KC_LBRC', ']': 'KC_RBRC', '\\': 'KC_BSLS',
    ';': 'KC_SCLN', "'": 'KC_QUOT', '`': 'KC_GRV', ',': 'KC_COMM', '.': 'KC_DOT', '/': 'KC_SLSH',
    '↑': 'KC_UP', '↓': 'KC_DOWN', '←': 'KC_LEFT', '→': 'KC_RGHT',
    up: 'KC_UP', down: 'KC_DOWN', left: 'KC_LEFT', right: 'KC_RGHT',
  };
  const SIDED = {
    shift: ['KC_LSFT', 'KC_RSFT'], ctrl: ['KC_LCTL', 'KC_RCTL'], control: ['KC_LCTL', 'KC_RCTL'],
    alt: ['KC_LALT', 'KC_RALT'], option: ['KC_LALT', 'KC_RALT'], win: ['KC_LGUI', 'KC_RGUI'],
    cmd: ['KC_LGUI', 'KC_RGUI'], command: ['KC_LGUI', 'KC_RGUI'], gui: ['KC_LGUI', 'KC_RGUI'],
    super: ['KC_LGUI', 'KC_RGUI'], meta: ['KC_LGUI', 'KC_RGUI'],
  };

  /** KLE の刻印文字列からキーコードを推測する。isRight: キーボードの右半分にあるか */
  function guessFromLegend(legend, width, isRight) {
    const parts = String(legend || '').split('\n').map(function (s) {
      return s.replace(/<[^>]*>/g, '').trim();
    });
    const order = [1, 0, 2, 3];
    for (let i = 4; i < parts.length; i++) order.push(i);
    for (const i of order) {
      const raw = parts[i];
      if (!raw) continue;
      const p = raw.toLowerCase();
      if (/^[a-z]$/.test(p)) return 'KC_' + p.toUpperCase();
      if (/^[0-9]$/.test(p)) return 'KC_' + p;
      if (/^f([1-9]|1[0-9]|2[0-4])$/.test(p)) return 'KC_' + p.toUpperCase();
      if (LEGEND[p]) return LEGEND[p];
      if (SIDED[p]) return SIDED[p][isRight ? 1 : 0];
    }
    if (parts.every(function (s) { return !s; }) && width >= 4) return 'KC_SPC';
    return 'KC_NO';
  }

  const api = {
    CODE_TO_KC: CODE_TO_KC, ALL: ALL, CATEGORIES: CATEGORIES, display: display, describe: describe, search: search,
    normalize: normalize, guessFromLegend: guessFromLegend,
  };
  root.Keycodes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
