/* VIA / Vial / QMK 用ファイルの生成 */
(function (root) {
  'use strict';
  const KLE = root.KLE || (typeof require !== 'undefined' ? require('./kle.js') : null);
  const KC = root.Keycodes || (typeof require !== 'undefined' ? require('./keycodes.js') : null);
  const kcName = function (kc) { return KC ? KC.normalize(kc) : (String(kc || '').trim() || 'KC_NO'); };

  const TARGETS = {
    promicro: { label: 'Pro Micro (ATmega32U4 / Caterina)', processor: 'atmega32u4', bootloader: 'caterina', avr: true },
    elitec: { label: 'Elite-C 等 (ATmega32U4 / Atmel DFU)', processor: 'atmega32u4', bootloader: 'atmel-dfu', avr: true },
    rp2040: { label: 'RP2040 (Pico / Pro Micro RP2040 など)', processor: 'RP2040', bootloader: 'rp2040', avr: false },
  };

  function hex4(v) {
    const n = typeof v === 'number' ? v : parseInt(String(v).trim(), 16);
    if (!isFinite(n) || n < 0 || n > 0xFFFF) throw new Error('VID / PID は 0x0000〜0xFFFF の 16 進数で入力してください: ' + v);
    return '0x' + n.toString(16).toUpperCase().padStart(4, '0');
  }

  function folderName(name) {
    const s = String(name || 'my_keyboard').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    return s || 'my_keyboard';
  }

  function rnd(v) { return Math.round(v * 1e4) / 1e4; }

  /** 書き出し対象のキー (マトリクス位置が決まっているもの) と検証結果 */
  function prepare(project, inf) {
    const problems = [], notes = [];
    if (inf.errors.length) problems.push.apply(problems, inf.errors);
    if (inf.mode === 'empty') problems.push('スイッチがまだ 1 つも割り当てられていません。');
    // VIA の JSON の番号を使うとき: キーがある行 / 列のピンが全部分かっていること (キーの無い行 / 列は NO_PIN になる)
    if (project.meta && project.meta.order === 'fixed' && inf.mode === 'matrix') {
      const miss = function (list, at) {
        const out = [];
        list.forEach(function (p, i) { if (p == null && project.keys.some(function (k) { return k.m && k.m[at] === i; })) out.push(i); });
        return out;
      };
      const mr = miss(inf.rows, 0), mc = miss(inf.cols, 1);
      if (mr.length) problems.push('行 ' + mr.join(', ') + ' のピンがまだ分かりません。その行のキーのスイッチを押してください (使わないキーなら削除してください)。');
      if (mc.length) problems.push('列 ' + mc.join(', ') + ' のピンがまだ分かりません。その列のキーのスイッチを押してください (使わないキーなら削除してください)。');
      if (inf.unsure && inf.unsure.length) problems.push('どのピンが行でどのピンが列か、まだ決まっていません。同じ行か同じ列のキーをもう 1 つ押してください。');
    }
    const keys = KLE.sortKeys(project.keys.filter(function (k) { return k.pins && inf.pos[k.id]; }));
    const unassigned = project.keys.filter(function (k) { return !k.pins; }).length;
    if (unassigned) notes.push('スイッチ未割り当てのキー ' + unassigned + ' 個は書き出しから除外しました。');
    const noKc = keys.filter(function (k) { return !k.kc || k.kc === 'KC_NO'; }).length;
    if (noKc) notes.push('キーコード未設定 (KC_NO) のキーが ' + noKc + ' 個あります。VIA / Vial で後から設定できます。');
    if (inf.reversedKeys && inf.reversedKeys.length) notes.push('ダイオードが逆向きの可能性があるキーがあります。');
    return { keys: normalizePositions(keys), problems: problems, notes: notes };
  }

  /**
   * 書き出す座標を、いちばん左上が (0, 0) になるようにずらす (キーの並びは変わらない)。
   * 画面ではキーを左や上にはみ出して置けるが、QMK の keyboard.json は x / y / rx / ry に
   * 負の値を受け付けず、ファイル全体が読み込まれなくなる (ビルドが失敗する)。
   * 回転したキーは回転の中心 (rx, ry) も一緒にずらす。回転していないキーの rx / ry は使わないので 0 にする。
   */
  function normalizePositions(keys) {
    if (!keys.length) return keys;
    let minX = Infinity, minY = Infinity;
    keys.forEach(function (k) {
      minX = Math.min(minX, k.x);
      minY = Math.min(minY, k.y);
      if (k.r) {
        minX = Math.min(minX, k.rx || 0);
        minY = Math.min(minY, k.ry || 0);
      }
    });
    const dx = -minX, dy = -minY;
    const at = function (v) { return Math.max(0, rnd(v)); };
    return keys.map(function (k) {
      const c = Object.assign({}, k, { x: at(k.x + dx), y: at(k.y + dy) });
      if (k.r) { c.rx = at((k.rx || 0) + dx); c.ry = at((k.ry || 0) + dy); } else { c.rx = 0; c.ry = 0; }
      return c;
    });
  }

  /** keyboard.json が QMK の決まりに合っているか (QMK は合わないファイルを丸ごと無視するため、ビルド前に確かめる) */
  function checkKeyboardJson(kb) {
    const problems = [];
    const layout = kb && kb.layouts && kb.layouts.LAYOUT && kb.layouts.LAYOUT.layout;
    if (!layout || !layout.length) return ['レイアウトにキーがありません'];
    const rows = kb.matrix_pins ? (kb.matrix_pins.direct ? 1 : (kb.matrix_pins.rows || []).length) : 0;
    const cols = kb.matrix_pins ? (kb.matrix_pins.direct ? kb.matrix_pins.direct[0].length : (kb.matrix_pins.cols || []).length) : 0;
    const seen = {};
    layout.forEach(function (e, i) {
      ['x', 'y', 'w', 'h', 'rx', 'ry'].forEach(function (f) {
        if (e[f] != null && !(typeof e[f] === 'number' && isFinite(e[f]) && e[f] >= 0)) problems.push('キー ' + i + ' の ' + f + ' が不正です (' + e[f] + ')');
      });
      if (e.w === 0 || e.h === 0) problems.push('キー ' + i + ' の大きさが 0 です');
      const m = e.matrix;
      if (!m || m.length !== 2 || !(m[0] >= 0 && m[0] < rows && m[1] >= 0 && m[1] < cols)) {
        problems.push('キー ' + i + ' のマトリクス位置が範囲外です (' + JSON.stringify(m) + ')');
      } else {
        const key = m.join(',');
        if (seen[key] != null) problems.push('キー ' + seen[key] + ' と ' + i + ' のマトリクス位置が同じです (' + key + ')');
        seen[key] = i;
      }
    });
    return problems;
  }

  function matrixLabel(inf) { return function (k) { return inf.pos[k.id].join(','); }; }

  function viaJson(project, inf, prep) {
    const m = project.meta;
    return {
      name: m.name,
      vendorId: hex4(m.vid),
      productId: hex4(m.pid),
      matrix: { rows: inf.rows.length, cols: inf.cols.length },
      layouts: { keymap: KLE.serialize(prep.keys, matrixLabel(inf)) },
    };
  }

  function vialJson(project, inf, prep) {
    const m = project.meta;
    return {
      name: m.name,
      vendorId: hex4(m.vid),
      productId: hex4(m.pid),
      lighting: 'none',
      matrix: { rows: inf.rows.length, cols: inf.cols.length },
      layouts: { keymap: KLE.serialize(prep.keys, matrixLabel(inf)) },
    };
  }

  function pinName(project, idx) {
    const p = project.pins.find(function (x) { return x.idx === idx; });
    return p ? p.qmk : 'NO_PIN';
  }

  function usesMouse(keys) {
    return keys.some(function (k) { return /\bMS_/.test(kcName(k.kc)); });
  }

  function keyboardJson(project, inf, prep) {
    const m = project.meta;
    const t = TARGETS[m.target] || TARGETS.promicro;
    const out = {
      manufacturer: m.manufacturer || 'Unknown',
      keyboard_name: m.name,
      maintainer: m.maintainer || 'qmk',
      processor: t.processor,
      bootloader: t.bootloader,
      usb: { vid: hex4(m.vid), pid: hex4(m.pid), device_version: '1.0.0' },
      // マウスキーは容量を使うので、ATmega32U4 ではマウスのキーコードを使うときだけ有効にする
      features: { bootmagic: true, extrakey: true, mousekey: !t.avr || usesMouse(prep.keys), nkro: true },
    };
    if (t.avr) out.build = { lto: true };
    if (inf.mode === 'direct') {
      out.matrix_pins = { direct: [inf.cols.map(function (p) { return pinName(project, p); })] };
    } else {
      out.diode_direction = inf.diode;
      out.matrix_pins = {
        rows: inf.rows.map(function (p) { return pinName(project, p); }),
        cols: inf.cols.map(function (p) { return pinName(project, p); }),
      };
    }
    out.layouts = {
      LAYOUT: {
        layout: prep.keys.map(function (k) {
          const e = { matrix: inf.pos[k.id], x: rnd(k.x), y: rnd(k.y) };
          if (k.w && k.w !== 1) e.w = k.w;
          if (k.h && k.h !== 1) e.h = k.h;
          if (k.r) { e.r = k.r; e.rx = k.rx || 0; e.ry = k.ry || 0; }
          return e;
        }),
      },
    };
    return out;
  }

  /** LAYOUT(...) の中身をキーボードの行ごとに改行して並べる */
  function layoutArgs(keys, fn) {
    const lines = [];
    let line = [], prev = null;
    keys.forEach(function (k) {
      if (prev && (rnd(prev.y) !== rnd(k.y) || (prev.r || 0) !== (k.r || 0) ||
          (prev.rx || 0) !== (k.rx || 0) || (prev.ry || 0) !== (k.ry || 0))) {
        lines.push(line);
        line = [];
      }
      line.push(fn(k));
      prev = k;
    });
    if (line.length) lines.push(line);
    return lines.map(function (l) { return '        ' + l.join(', '); }).join(',\n');
  }

  /**
   * keymap.c。extra: 2 枚目以降のレイヤー [{"行,列": キーコード}] (VIA の JSON から作るとき、元のキーボードから読んだもの)。
   * 無いキーは KC_TRNS (下のレイヤーと同じ)
   */
  function keymapC(prep, inf, extra) {
    const layers = [function (k) { return kcName(k.kc); }];
    (extra || []).forEach(function (l) {
      layers.push(function (k) { return kcName(l[inf.pos[k.id].join(',')] || 'KC_TRNS'); });
    });
    const body = layers.map(function (fn, i) {
      return '    [' + i + '] = LAYOUT(\n' + layoutArgs(prep.keys, fn) + '\n    )';
    }).join(',\n');
    return '// Copyright ' + new Date().getFullYear() + '\n// SPDX-License-Identifier: GPL-2.0-or-later\n\n' +
      '#include QMK_KEYBOARD_H\n\n' +
      'const uint16_t PROGMEM keymaps[][MATRIX_ROWS][MATRIX_COLS] = {\n' + body + '\n};\n';
  }

  /** レイヤーの数 (VIA / Vial で使える数。既定は 4) */
  function layerCount(project) { return 1 + ((project && project.extraLayers) || []).length; }

  function vialConfigH(project, inf, prep) {
    const uid = (project.meta.vialUid || []).map(function (b) { return '0x' + b.toString(16).toUpperCase().padStart(2, '0'); });
    const a = inf.pos[prep.keys[0].id];
    const b = inf.pos[(prep.keys[1] || prep.keys[0]).id];
    const n = layerCount(project);
    return '#pragma once\n\n' +
      '#define VIAL_KEYBOARD_UID {' + uid.join(', ') + '}\n\n' +
      '// Vial のロック解除に使うキー (この 2 つを同時に押す)\n' +
      '#define VIAL_UNLOCK_COMBO_ROWS { ' + a[0] + ', ' + b[0] + ' }\n' +
      '#define VIAL_UNLOCK_COMBO_COLS { ' + a[1] + ', ' + b[1] + ' }\n' +
      (n > 4 ? '\n// 元のキーボードのレイヤーの数\n#define DYNAMIC_KEYMAP_LAYER_COUNT ' + n + '\n' : '');
  }

  function readme(project, inf, prep) {
    const m = project.meta;
    const t = TARGETS[m.target] || TARGETS.promicro;
    const kb = folderName(m.name);
    const pins = function (list) { return list.map(function (p) { return pinName(project, p); }).join(', '); };
    let s = '# ' + m.name + '\n\n' +
      'KB Matrix Mapper で生成したキーボード定義です。\n\n' +
      '* MCU: ' + t.label + '\n' +
      '* マトリクス: ' + inf.rows.length + ' 行 × ' + inf.cols.length + ' 列 (キー ' + prep.keys.length + ' 個)\n';
    if (inf.mode === 'direct') s += '* 直結ピン: ' + pins(inf.cols) + '\n';
    else s += '* 行ピン: ' + pins(inf.rows) + '\n* 列ピン: ' + pins(inf.cols) + '\n* ダイオード方向: ' + inf.diode + '\n';
    s += '\n## VIA で使う\n\n' +
      '1. このフォルダを `qmk_firmware/keyboards/' + kb + '` に置く\n' +
      '2. `qmk compile -kb ' + kb + ' -km via`\n' +
      '3. 書き込み: `qmk flash -kb ' + kb + ' -km via` (Pro Micro はリセットを 2 回押してブートローダーに入る)\n' +
      '4. https://usevia.app の Settings で "Show Design tab" を有効にし、Design タブで `via.json` を読み込む\n\n' +
      '## Vial で使う\n\n' +
      '1. このフォルダを `vial-qmk/keyboards/' + kb + '` に置く\n' +
      '2. `make ' + kb + ':vial` (または `qmk compile -kb ' + kb + ' -km vial`)\n' +
      '3. 書き込み後、Vial アプリを起動すると自動で認識されます (vial.json はファームウェアに内蔵)\n\n' +
      '## ブートローダーに入る方法\n\n' +
      '* 左上のキー (matrix [0,0]) を押しながら USB を接続 (Bootmagic)\n' +
      '* Pro Micro: RST と GND を素早く 2 回ショート / RP2040: BOOT を押しながら接続\n';
    return s;
  }

  function qmkFiles(project, inf, prep) {
    const t = TARGETS[project.meta.target] || TARGETS.promicro;
    const kb = folderName(project.meta.name);
    const keymap = keymapC(prep, inf, project.extraLayers);
    const json = function (o) { return JSON.stringify(o, null, 4) + '\n'; };
    let vialRules = 'VIA_ENABLE = yes\nVIAL_ENABLE = yes\n';
    if (t.avr) {
      vialRules += '\n# ATmega32U4 は容量が小さいため、Vial の機能を一部無効にしています\n' +
        'QMK_SETTINGS = no\nTAP_DANCE_ENABLE = no\nCOMBO_ENABLE = no\nKEY_OVERRIDE_ENABLE = no\n';
    }
    return [
      { name: kb + '/keyboard.json', content: json(keyboardJson(project, inf, prep)) },
      { name: kb + '/readme.md', content: readme(project, inf, prep) },
      { name: kb + '/via.json', content: json(viaJson(project, inf, prep)) },
      { name: kb + '/keymaps/default/keymap.c', content: keymap },
      { name: kb + '/keymaps/via/keymap.c', content: keymap },
      { name: kb + '/keymaps/via/rules.mk', content: 'VIA_ENABLE = yes\n' },
      { name: kb + '/keymaps/vial/keymap.c', content: keymap },
      { name: kb + '/keymaps/vial/rules.mk', content: vialRules },
      { name: kb + '/keymaps/vial/config.h', content: vialConfigH(project, inf, prep) },
      { name: kb + '/keymaps/vial/vial.json', content: json(vialJson(project, inf, prep)) },
    ];
  }

  function kleJson(project) {
    const KC = root.Keycodes;
    const rows = KLE.serialize(project.keys, function (k) {
      return k.label || (KC ? KC.display(k.kc) : k.kc || '');
    });
    return [{ name: project.meta.name, author: project.meta.maintainer || '' }].concat(rows);
  }

  const api = {
    TARGETS: TARGETS, hex4: hex4, folderName: folderName, prepare: prepare,
    viaJson: viaJson, vialJson: vialJson, keyboardJson: keyboardJson, keymapC: keymapC,
    vialConfigH: vialConfigH, qmkFiles: qmkFiles, kleJson: kleJson,
    normalizePositions: normalizePositions, checkKeyboardJson: checkKeyboardJson,
  };
  root.Exporters = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
