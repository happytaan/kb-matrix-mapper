/* VIA の JSON から Vial を作る: 配線 (QMK の定義など) とキーマップ (接続したキーボードなど) の読み取りと組み立て。
 * 画面に依存しない部分だけ (テストできるように)。 */
(function (root) {
  'use strict';
  const req = (n) => (typeof require !== 'undefined' ? require('./' + n) : null);
  const Q = root.QmkCodes || req('qmkcodes.js');
  const Codes = Q.codes;
  const Ex = root.Exporters || req('exporters.js');
  const KC = root.Keycodes || req('keycodes.js');

  // ------------------------------------------------------------ キーコード (番号 → 名前)
  const MODS = ['CTL', 'SFT', 'ALT', 'GUI'];

  function modName(bits, prefix) {
    // bits: 下位 4 ビット = Ctrl / Shift / Alt / GUI、0x10 = 右側
    const side = bits & 0x10 ? 'R' : 'L';
    const out = [];
    MODS.forEach(function (m, i) { if (bits & (1 << i)) out.push(prefix + side + m); });
    return out;
  }

  function wrapMods(bits, inner) {
    const ms = modName(bits, '');
    if (!ms.length) return inner;
    return ms.reduceRight(function (acc, m) { return m + '(' + acc + ')'; }, inner);
  }

  function modMask(bits) {
    const ms = modName(bits, 'MOD_');
    return ms.length ? ms.join(' | ') : '0';
  }

  /** 新しい QMK (0.19 以降、VIA プロトコル 12 以上 / Vial プロトコル 6 以上) のキーコード */
  function decodeNew(c) {
    if (Codes[c]) return Codes[c];
    const basic = function (k) { return Codes[k] || null; };
    if (c >= 0x0100 && c <= 0x1FFF) { const b = basic(c & 0xFF); return b ? wrapMods((c >> 8) & 0x1F, b) : null; }
    if (c >= 0x2000 && c <= 0x3FFF) { const b = basic(c & 0xFF); return b ? 'MT(' + modMask((c >> 8) & 0x1F) + ', ' + b + ')' : null; }
    if (c >= 0x4000 && c <= 0x4FFF) { const b = basic(c & 0xFF); return b ? 'LT(' + ((c >> 8) & 0xF) + ', ' + b + ')' : null; }
    if (c >= 0x5000 && c <= 0x51FF) return 'LM(' + ((c >> 5) & 0xF) + ', ' + modMask(c & 0x1F) + ')';
    const layerFns = [[0x5200, 'TO'], [0x5220, 'MO'], [0x5240, 'DF'], [0x5260, 'TG'], [0x5280, 'OSL'], [0x52C0, 'TT'], [0x52E0, 'PDF']];
    for (let i = 0; i < layerFns.length; i++) {
      if (c >= layerFns[i][0] && c < layerFns[i][0] + 0x20) return layerFns[i][1] + '(' + (c & 0x1F) + ')';
    }
    if (c >= 0x52A0 && c <= 0x52BF) return 'OSM(' + modMask(c & 0x1F) + ')';
    return null;
  }

  /** 古い QMK (0.18 以前、VIA プロトコル 11 以下) のキーコード。よく使うものだけ */
  const OLD_MOUSE = ['MS_UP', 'MS_DOWN', 'MS_LEFT', 'MS_RGHT', 'MS_BTN1', 'MS_BTN2', 'MS_BTN3', 'MS_BTN4', 'MS_BTN5',
    'MS_WHLU', 'MS_WHLD', 'MS_WHLL', 'MS_WHLR', 'MS_ACL0', 'MS_ACL1', 'MS_ACL2'];
  function decodeOld(c) {
    const basic = function (k) {
      if (k <= 0xB9) return Codes[k] || null;           // 文字・数字・記号・ファンクション・メディア (新旧で同じ)
      if (k >= 0xF0 && k <= 0xFF) return OLD_MOUSE[k - 0xF0];
      if (k >= 0xE0 && k <= 0xE7) return Codes[k] || null;   // 修飾キー
      return null;
    };
    if (c <= 0xFF) return basic(c);
    if (c >= 0x0100 && c <= 0x1FFF) { const b = basic(c & 0xFF); return b ? wrapMods((c >> 8) & 0x1F, b) : null; }
    if (c >= 0x4000 && c <= 0x4FFF) { const b = basic(c & 0xFF); return b ? 'LT(' + ((c >> 8) & 0xF) + ', ' + b + ')' : null; }
    if (c >= 0x6000 && c <= 0x7FFF) { const b = basic(c & 0xFF); return b ? 'MT(' + modMask((c >> 8) & 0x1F) + ', ' + b + ')' : null; }
    if (c >= 0x5010 && c <= 0x501F) return 'TO(' + (c & 0xF) + ')';
    if (c >= 0x5100 && c <= 0x511F) return 'MO(' + (c & 0x1F) + ')';
    if (c >= 0x5200 && c <= 0x521F) return 'DF(' + (c & 0x1F) + ')';
    if (c >= 0x5300 && c <= 0x531F) return 'TG(' + (c & 0x1F) + ')';
    if (c >= 0x5400 && c <= 0x541F) return 'OSL(' + (c & 0x1F) + ')';
    if (c >= 0x5800 && c <= 0x581F) return 'TT(' + (c & 0x1F) + ')';
    if (c === 0x5C00) return 'QK_BOOT';
    return null;
  }

  /** 番号 → QMK のキーコード名。分からなければ null */
  function decodeKeycode(code, legacy) {
    const c = code & 0xFFFF;
    const n = legacy ? decodeOld(c) : decodeNew(c);
    return n && KC ? KC.normalize(n) : n;
  }

  /** キーボードのファームウェアが新しいキーコードを使うか (VIA / Vial のプロトコルの版から) */
  function usesLegacyKeycodes(viaProtocol, vialProtocol) {
    if (vialProtocol != null) return vialProtocol < 6;
    return !(viaProtocol >= 12);
  }

  // ------------------------------------------------------------ VIA の通信 (Raw HID, 32 バイト)
  const VIA = {
    GET_PROTOCOL_VERSION: 0x01,
    GET_LAYER_COUNT: 0x11,
    GET_BUFFER: 0x12,
    VIAL_PREFIX: 0xFE,
    UNHANDLED: 0xFF,
    USAGE_PAGE: 0xFF60,
    USAGE: 0x61,
    REPORT: 32,
  };

  function viaMessage(bytes) {
    const a = new Uint8Array(VIA.REPORT);
    bytes.forEach(function (b, i) { a[i] = b & 0xFF; });
    return a;
  }

  /** キーマップ全体 (get_buffer で読んだバイト列) → レイヤーごとの {"行,列": キーコード名} */
  function parseKeymapBuffer(bytes, layers, rows, cols, legacy) {
    const out = [];
    let unknown = 0;
    const unknownCodes = {};
    for (let l = 0; l < layers; l++) {
      const map = {};
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = ((l * rows + r) * cols + c) * 2;
          const code = (bytes[i] << 8) | bytes[i + 1];
          let name = decodeKeycode(code, legacy);
          if (name == null) { unknown++; unknownCodes['0x' + code.toString(16).toUpperCase().padStart(4, '0')] = true; name = 'KC_NO'; }
          map[r + ',' + c] = name;
        }
      }
      out.push(map);
    }
    return { layers: out, unknown: unknown, unknownCodes: Object.keys(unknownCodes) };
  }

  /** キーマップの中の QK_BOOT の位置 (書き込みのときの案内に使う) */
  function findBootKey(layers) {
    for (let l = 0; l < layers.length; l++) {
      const ks = Object.keys(layers[l]);
      for (let i = 0; i < ks.length; i++) if (/^QK_BOOT$|^QK_BOOTLOADER$|^RESET$/.test(layers[l][ks[i]])) return { layer: l, pos: ks[i] };
    }
    return null;
  }

  // ------------------------------------------------------------ QMK の定義 (配線) を読む
  const AVR_BOARDS = { promicro: 'caterina', elite_c: 'atmel-dfu' };
  const RP2040_BOARDS = ['promicro_rp2040', 'elite_pi', 'helios', 'kb2040', 'sparkfun_pm2040', 'blok', 'liatris', 'imera',
    'michi', 'svlinky', 'bit_c_pro', 'rp2040_ce', 'sea_picro', 'stemcell'];

  function deepMerge(a, b) {
    if (Array.isArray(b) || typeof b !== 'object' || b === null) return b;
    const out = Object.assign({}, a && typeof a === 'object' && !Array.isArray(a) ? a : {});
    Object.keys(b).forEach(function (k) { out[k] = deepMerge(out[k], b[k]); });
    return out;
  }

  function parseConfigH(text) {
    const out = {};
    const src = String(text).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/\\\r?\n/g, ' ');
    const def = function (name) {
      const m = new RegExp('^\\s*#\\s*define\\s+' + name + '\\s+(.+)$', 'm').exec(src);
      return m ? m[1].trim() : null;
    };
    const list = function (v) { return v ? v.replace(/[{}]/g, '').split(',').map(function (s) { return s.trim(); }).filter(Boolean) : null; };
    const rows = list(def('MATRIX_ROW_PINS')), cols = list(def('MATRIX_COL_PINS'));
    if (rows || cols) out.matrix_pins = { rows: rows || [], cols: cols || [] };
    if (def('DIRECT_PINS')) out.matrix_pins = Object.assign(out.matrix_pins || {}, { direct: [['(direct)']] });
    const d = def('DIODE_DIRECTION');
    if (d) out.diode_direction = d.replace(/\s/g, '');
    const vid = def('VENDOR_ID'), pid = def('PRODUCT_ID');
    if (vid || pid) out.usb = { vid: vid || undefined, pid: pid || undefined };
    const r = def('MATRIX_ROWS'), c = def('MATRIX_COLS');
    if (r && c && /^\d+$/.test(r) && /^\d+$/.test(c)) out.matrix_size = { rows: +r, cols: +c };
    if (def('SPLIT_KEYBOARD') != null || /#\s*define\s+SPLIT_KEYBOARD\b/.test(src)) out.split = { enabled: true };
    return out;
  }

  function parseRulesMk(text) {
    const out = {};
    String(text).split(/\r?\n/).forEach(function (line) {
      const m = /^\s*([A-Z_]+)\s*[:+?]?=\s*(\S+)/.exec(line.replace(/#.*$/, ''));
      if (!m) return;
      const v = m[2].toLowerCase();
      if (m[1] === 'MCU') out.processor = m[2];
      else if (m[1] === 'BOOTLOADER') out.bootloader = v;
      else if (m[1] === 'SPLIT_KEYBOARD' && v === 'yes') out.split = { enabled: true };
      else if (m[1] === 'CUSTOM_MATRIX' && v !== 'no') out.matrix_pins = { custom: true };
      else if (m[1] === 'CONVERT_TO') out.convert_to = v;
    });
    return out;
  }

  /** マイコンと書き込み方 → このアプリの書き込み先 (promicro / elitec / rp2040)。対応していなければ null */
  function targetFor(processor, bootloader, board) {
    const b = String(board || '').toLowerCase();
    if (AVR_BOARDS[b]) { processor = processor || 'atmega32u4'; bootloader = bootloader || AVR_BOARDS[b]; }
    if (RP2040_BOARDS.indexOf(b) >= 0) processor = processor || 'RP2040';
    const p = String(processor || '').toLowerCase(), bl = String(bootloader || '').toLowerCase();
    if (p === 'atmega32u4') {
      if (bl === 'caterina' || bl === '') return 'promicro';
      if (bl === 'atmel-dfu' || bl === 'qmk-dfu') return 'elitec';
      return null;
    }
    if (p === 'rp2040') return 'rp2040';
    return null;
  }

  function pinOk(target, pin) {
    if (pin === 'NO_PIN') return true;
    if (target === 'rp2040') return /^GP([0-9]|[12][0-9])$/.test(pin);
    return /^[B-F][0-7]$/.test(pin);
  }

  /** 入力した (または読み込んだ) ピン名を整える: 空白・カンマ区切り、小文字も可 */
  function splitPins(text) {
    return String(text || '').split(/[\s,、]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean)
      .map(function (s) { return /^NO_?PIN$/.test(s) ? 'NO_PIN' : s.replace(/^GPIO/, 'GP'); });
  }

  /**
   * 配線を確かめる。wiring: { target, rows: [ピン名], cols: [ピン名], diode }
   * 結果: 問題 (書き出せない) の一覧
   */
  function checkWiring(w, via) {
    const problems = [];
    if (!w) return ['ピン (配線) がまだ決まっていません。'];
    if (!Ex.TARGETS[w.target]) problems.push('マイコンの種類を選んでください。');
    if (!w.rows.length) problems.push('行のピンがありません。');
    if (!w.cols.length) problems.push('列のピンがありません。');
    if (w.diode !== 'COL2ROW' && w.diode !== 'ROW2COL') problems.push('ダイオードの向き (COL2ROW / ROW2COL) を選んでください。');
    const bad = w.rows.concat(w.cols).filter(function (p) { return !pinOk(w.target, p); });
    if (bad.length) problems.push('このマイコンにないピン名があります: ' + bad.join(', ') + (w.target === 'rp2040' ? ' (RP2040 は GP0〜GP29)' : ' (ATmega32U4 は B0〜F7 のような名前)'));
    const used = w.rows.concat(w.cols).filter(function (p) { return p !== 'NO_PIN'; });
    const dup = used.filter(function (p, i) { return used.indexOf(p) !== i; });
    if (dup.length) problems.push('同じピンが 2 回使われています: ' + dup.filter(function (p, i) { return dup.indexOf(p) === i; }).join(', '));
    if (via) {
      let maxR = -1, maxC = -1;
      via.keys.forEach(function (k) { maxR = Math.max(maxR, k.m[0]); maxC = Math.max(maxC, k.m[1]); });
      if (maxR >= w.rows.length) problems.push('VIA の JSON には行 ' + maxR + ' のキーがありますが、行のピンは ' + w.rows.length + ' 本です。');
      if (maxC >= w.cols.length) problems.push('VIA の JSON には列 ' + maxC + ' のキーがありますが、列のピンは ' + w.cols.length + ' 本です。');
      via.keys.forEach(function (k) {
        if (w.rows[k.m[0]] === 'NO_PIN' || w.cols[k.m[1]] === 'NO_PIN') problems.push('キー ' + k.m.join(',') + ' の行か列のピンが NO_PIN です。');
      });
    }
    return problems.filter(function (p, i) { return problems.indexOf(p) === i; }).slice(0, 8);
  }

  /** 配線の注意 (書き出せるが気をつけること) */
  function wiringNotes(w, via) {
    const notes = [];
    if (w && via && (w.rows.length !== via.rows || w.cols.length !== via.cols)) {
      notes.push('VIA の JSON のマトリクス (' + via.rows + ' 行 × ' + via.cols + ' 列) と、ピンの数 (' + w.rows.length + ' 行 × ' + w.cols.length +
        ' 列) が違います。Vial ではピンの数のマトリクスになります。');
    }
    return notes;
  }

  /**
   * QMK の定義ファイルを読む。files: [{ name, text }] (浅い階層から順に。keyboard.json / info.json / config.h / rules.mk)
   * 結果: { wiring, name, vid, pid, layouts, problems, notes, processor, bootloader }
   */
  function parseQmkDefinition(files) {
    let info = {};
    const problems = [], notes = [];
    const order = function (f) {
      const depth = (String(f.path || f.name).match(/\//g) || []).length;
      const base = String(f.name).split('/').pop();
      const kind = { 'info.json': 0, 'keyboard.json': 1, 'config.h': 2, 'rules.mk': 3 }[base];
      return depth * 10 + (kind == null ? 9 : kind);
    };
    files.slice().sort(function (a, b) { return order(a) - order(b); }).forEach(function (f) {
      const base = String(f.name).split('/').pop().toLowerCase();
      try {
        if (/\.json$/.test(base)) info = deepMerge(info, JSON.parse(f.text));
        else if (base === 'config.h') info = deepMerge(info, parseConfigH(f.text));
        else if (base === 'rules.mk') info = deepMerge(info, parseRulesMk(f.text));
      } catch (e) { problems.push(f.name + ' を読めませんでした: ' + e.message); }
    });
    const mp = info.matrix_pins || {};
    const target = targetFor(info.processor, info.bootloader, info.development_board);
    if (info.split && info.split.enabled) problems.push('分割キーボード (左右にマイコン) は変換できません。');
    if (mp.custom || mp.custom_lite) problems.push('独自のマトリクス (custom matrix) のキーボードは変換できません。');
    if (mp.direct) problems.push('直結 (direct pins) のキーボードは変換できません。');
    if (mp.io_expander || mp.ghost) problems.push('この配線 (' + Object.keys(mp).join(', ') + ') は変換できません。');
    if (!target) {
      problems.push('このマイコン (' + [info.processor || info.development_board || '不明', info.bootloader].filter(Boolean).join(' / ') +
        ') はこのアプリでは書き込めません。対応: ATmega32U4 (Pro Micro / Elite-C)、RP2040。');
    }
    // QMK の JSON では、使わないピンは null (NO_PIN)
    const pin = function (x) { return x == null ? 'NO_PIN' : String(x); };
    const rows = (mp.rows || []).map(pin), cols = (mp.cols || []).map(pin);
    if (!mp.direct && !mp.custom && (!rows.length || !cols.length)) problems.push('行と列のピン (matrix_pins) が見つかりませんでした。');
    const usb = info.usb || {};
    const wiring = { target: target, rows: rows, cols: cols, diode: String(info.diode_direction || 'COL2ROW').toUpperCase() };
    if (info.convert_to) notes.push('元のファームウェアは CONVERT_TO=' + info.convert_to + ' でビルドされています。マイコンの種類を確かめてください。');
    return {
      wiring: wiring, problems: problems, notes: notes,
      name: info.keyboard_name || '', manufacturer: info.manufacturer || '',
      vid: normHex(usb.vid), pid: normHex(usb.pid),
      processor: info.processor || '', bootloader: info.bootloader || '', board: info.development_board || '',
      layouts: info.layouts || {}, layoutAliases: info.layout_aliases || {},
    };
  }

  function normHex(v) {
    if (v == null || v === '') return '';
    const n = typeof v === 'number' ? v : parseInt(String(v), 16);
    return isFinite(n) && n >= 0 && n <= 0xFFFF ? '0x' + n.toString(16).toUpperCase().padStart(4, '0') : '';
  }

  // ------------------------------------------------------------ QMK のキーマップ (keymap.c / keymap.json) を読む
  let knownNames = null;
  /** vial-qmk でそのまま使える名前か (キーコード・LT などのマクロ・MOD_ の定数) */
  function isKnownName(n) {
    if (!knownNames) {
      knownNames = {};
      Object.keys(Codes).forEach(function (k) { knownNames[Codes[k]] = true; });
      Q.fns.concat(Q.consts).forEach(function (k) { knownNames[k] = true; });
    }
    return !!knownNames[n];
  }

  /** キーコードの式の名前が全部分かるか (分からないものは自作のキーコードなど → KC_NO にする) */
  function cleanKeycode(expr, layerNames, defines) {
    let s = String(expr).trim();
    for (let i = 0; i < 3; i++) {
      s = s.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, function (w) {
        if (defines[w] != null) return defines[w];
        if (layerNames[w] != null) return String(layerNames[w]);
        return w;
      });
    }
    s = KC ? KC.normalize(s) : s;
    s = s.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, function (w) { return Q.aliases[w] || w; });
    const bad = (s.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) || []).filter(function (w) { return !isKnownName(w); });
    return bad.length ? null : s.replace(/\s+/g, ' ');
  }

  function splitArgs(s) {
    const out = [];
    let depth = 0, cur = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur);
    return out.map(function (x) { return x.trim(); }).filter(function (x) { return x.length; });
  }

  function layoutFor(def, macro) {
    const ls = def.layouts || {};
    const name = (def.layoutAliases || {})[macro] || macro;
    if (ls[name]) return ls[name].layout;
    const names = Object.keys(ls);
    if (name === 'LAYOUT' && names.length === 1) return ls[names[0]].layout;
    return null;
  }

  /** keymap.c → { layers: [{"行,列": キーコード}], unknown } (def: parseQmkDefinition の結果) */
  function parseKeymapC(text, def) {
    let src = String(text).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/\\\r?\n/g, ' ');
    const layerNames = {};
    const en = /enum\s+\w*\s*\{([^}]*)\}/g;
    let m;
    while ((m = en.exec(src))) {
      let idx = 0;
      const items = m[1].split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      if (!items.some(function (x) { return /SAFE_RANGE|QK_USER|QK_KB/.test(x); })) {
        items.forEach(function (it) {
          const mm = /^(\w+)\s*(?:=\s*(\d+))?$/.exec(it);
          if (!mm) return;
          if (mm[2] != null) idx = +mm[2];
          layerNames[mm[1]] = idx++;
        });
      }
    }
    const defines = {};
    src.replace(/^\s*#\s*define\s+(\w+)\s+([^\n]+)$/gm, function (all, n, v) { if (!/\(/.test(n)) defines[n] = v.trim(); return ''; });
    const start = src.search(/keymaps\s*\[\s*\]\s*\[\s*MATRIX_ROWS\s*\]\s*\[\s*MATRIX_COLS\s*\]\s*=\s*\{/);
    if (start < 0) return { layers: [], unknown: 0, error: 'keymaps[] が見つかりません' };
    src = src.slice(start);
    const layers = [];
    let unknown = 0;
    const re = /(?:\[\s*([\w\s+]+?)\s*\]\s*=\s*)?(LAYOUT\w*)\s*\(/g;
    let next = 0;
    while ((m = re.exec(src))) {
      let depth = 1, i = re.lastIndex;
      for (; i < src.length && depth; i++) { if (src[i] === '(') depth++; else if (src[i] === ')') depth--; }
      const args = splitArgs(src.slice(re.lastIndex, i - 1));
      re.lastIndex = i;
      let li = next;
      if (m[1] != null) {
        const key = m[1].trim();
        li = /^\d+$/.test(key) ? +key : layerNames[key] != null ? layerNames[key] : next;
      }
      next = li + 1;
      const layout = layoutFor(def, m[2]);
      if (!layout || layout.length !== args.length) continue;
      const map = {};
      args.forEach(function (a, k) {
        const kc = cleanKeycode(a, layerNames, defines);
        if (kc == null) unknown++;
        map[layout[k].matrix.join(',')] = kc || 'KC_NO';
      });
      layers[li] = map;
    }
    for (let i = 0; i < layers.length; i++) if (!layers[i]) layers[i] = {};
    return { layers: layers, unknown: unknown };
  }

  /** keymap.json (QMK Configurator 形式) → { layers, unknown } */
  function parseKeymapJson(obj, def) {
    const layout = layoutFor(def, obj.layout || 'LAYOUT');
    if (!layout) return { layers: [], unknown: 0, error: 'レイアウト ' + obj.layout + ' が定義にありません' };
    let unknown = 0;
    const layers = (obj.layers || []).map(function (l) {
      const map = {};
      l.forEach(function (a, k) {
        if (!layout[k]) return;
        const kc = cleanKeycode(a, {}, {});
        if (kc == null) unknown++;
        map[layout[k].matrix.join(',')] = kc || 'KC_NO';
      });
      return map;
    });
    return { layers: layers, unknown: unknown };
  }

  // ------------------------------------------------------------ 組み立て
  /**
   * VIA の JSON (KLE.parseVia の結果) と配線とキーマップから、書き出し用のプロジェクトを作る。
   * layers: [{"行,列": キーコード}] (0 番が基本のレイヤー)。結果: { project, inf }
   */
  function buildProject(via, w, layers, meta) {
    layers = layers || [];
    const names = [];
    w.rows.concat(w.cols).forEach(function (p) { if (p !== 'NO_PIN' && names.indexOf(p) < 0) names.push(p); });
    const pins = names.map(function (n, i) { return { idx: i, qmk: n, label: n }; });
    const idx = function (n) { const i = names.indexOf(n); return i < 0 ? null : i; };
    const inf = {
      mode: 'matrix', diode: w.diode, hasDiodes: true,
      rows: w.rows.map(idx), cols: w.cols.map(idx),
      pos: {}, rowOfPin: {}, colOfPin: {}, errors: [], warnings: [], unsure: [], mismatchKeys: [], reversedKeys: [],
    };
    inf.rows.forEach(function (p, i) { if (p != null) inf.rowOfPin[p] = i; });
    inf.cols.forEach(function (p, i) { if (p != null) inf.colOfPin[p] = i; });
    const base = layers[0] || {};
    const keys = via.keys.map(function (k, i) {
      const id = i + 1;
      const r = inf.rows[k.m[0]], c = inf.cols[k.m[1]];
      inf.pos[id] = [k.m[0], k.m[1]];
      return {
        id: id, x: k.x, y: k.y, w: k.w || 1, h: k.h || 1, r: k.r || 0, rx: k.rx || 0, ry: k.ry || 0, m: k.m.slice(),
        kc: base[k.m.join(',')] || 'KC_NO', pins: r != null && c != null ? [Math.min(r, c), Math.max(r, c)] : null, dirs: {},
      };
    });
    const project = {
      app: 'kb-matrix-mapper', version: 2,
      meta: Object.assign({
        name: via.name || 'Keyboard', manufacturer: '', maintainer: '', vid: via.vid || '0xFEED', pid: via.pid || '0x0000',
        target: w.target, swap: false, order: 'fixed', manualRows: null, manualCols: null,
      }, meta || {}),
      mcu: w.target === 'rp2040' ? 'RP2040' : 'ATmega32U4',
      pins: pins, keys: keys, cursor: { x: 0, y: 0 }, nextId: keys.length + 1, detectSeq: 0,
      extraLayers: layers.slice(1).map(function (l) { return Object.assign({}, l); }),
    };
    project.meta.target = w.target;
    return { project: project, inf: inf };
  }

  /** 使うレイヤーの数 (後ろの空のレイヤー (全部 KC_TRNS / KC_NO) は入れない) */
  function trimLayers(layers) {
    let n = layers.length;
    while (n > 1) {
      const l = layers[n - 1] || {};
      if (Object.keys(l).some(function (k) { return l[k] !== 'KC_TRNS' && l[k] !== 'KC_NO'; })) break;
      n--;
    }
    return layers.slice(0, n);
  }

  const api = {
    decodeKeycode: decodeKeycode, usesLegacyKeycodes: usesLegacyKeycodes, VIA: VIA, viaMessage: viaMessage,
    parseKeymapBuffer: parseKeymapBuffer, findBootKey: findBootKey,
    parseQmkDefinition: parseQmkDefinition, parseConfigH: parseConfigH, parseRulesMk: parseRulesMk, targetFor: targetFor,
    pinOk: pinOk, splitPins: splitPins, checkWiring: checkWiring, wiringNotes: wiringNotes,
    parseKeymapC: parseKeymapC, parseKeymapJson: parseKeymapJson, buildProject: buildProject, trimLayers: trimLayers,
  };
  root.Converter = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
