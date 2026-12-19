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
    KC_QUOT: "'", KC_GRV: '`', KC_COMM: ',', KC_DOT: '.', KC_SLSH: '/', KC_NUBS: '\\|',
    KC_INT1: 'ろ', KC_INT2: 'かな', KC_INT3: '¥', KC_INT4: '変換', KC_INT5: '無変換',
    KC_LNG1: 'かな', KC_LNG2: '英数', KC_MUTE: 'Mute', KC_VOLU: 'Vol+', KC_VOLD: 'Vol-',
    QK_BOOT: 'Boot', KC_MPLY: '⏯', KC_MNXT: '⏭', KC_MPRV: '⏮', KC_PSCR: 'PrtSc', KC_SCRL: 'ScrLk',
    KC_PAUS: 'Pause', KC_HOME: 'Home', KC_END: 'End', KC_NUM: 'Num',
  };

  function display(kc) {
    if (!kc) return '';
    if (kc in DISPLAY) return DISPLAY[kc];
    return kc.replace(/^KC_/, '');
  }

  const EXTRA = [
    'KC_NO', 'KC_TRNS', 'QK_BOOT', 'MO(1)', 'MO(2)', 'MO(3)', 'TG(1)', 'LT(1, KC_SPC)',
    'KC_MUTE', 'KC_VOLU', 'KC_VOLD', 'KC_MPLY', 'KC_MNXT', 'KC_MPRV',
    'KC_MS_U', 'KC_MS_D', 'KC_MS_L', 'KC_MS_R', 'KC_BTN1', 'KC_BTN2',
  ];
  const ALL = Array.from(new Set(Object.values(CODE_TO_KC).concat(EXTRA))).sort();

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

  const api = { CODE_TO_KC: CODE_TO_KC, ALL: ALL, display: display, guessFromLegend: guessFromLegend };
  root.Keycodes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
