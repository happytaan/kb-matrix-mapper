// node tests/run-tests.js
'use strict';
const assert = require('assert');
const path = require('path');
const js = (f) => path.join(__dirname, '..', 'app', 'js', f);
const KLE = require(js('kle.js'));
const Matrix = require(js('matrix.js'));
const Keycodes = require(js('keycodes.js'));
const Ex = require(js('exporters.js'));
const Zip = require(js('zip.js'));
const Flash = require(js('flash.js'));
const UsbIds = require(js('usbids.js'));
const Conv = require(js('converter.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok   ' + name); }
  catch (e) { console.log('FAIL ' + name + '\n     ' + (e.stack || e)); process.exitCode = 1; }
}

const strip = (keys) => keys.map((k) => ({ x: k.x, y: k.y, w: k.w || 1, h: k.h || 1, r: k.r || 0, rx: k.rx || 0, ry: k.ry || 0 }));

test('KLE: 往復変換で位置が保たれる (回転なし)', () => {
  const keys = [
    { x: 0, y: 0, w: 1, h: 1 }, { x: 1, y: 0, w: 1.5, h: 1 }, { x: 3, y: 0, w: 1, h: 2 },
    { x: 0.25, y: 1, w: 1, h: 1 }, { x: 0, y: 2.5, w: 6.25, h: 1 },
  ];
  const back = KLE.deserialize(KLE.serialize(keys, () => '')).keys;
  assert.deepStrictEqual(strip(KLE.sortKeys(back)), strip(KLE.sortKeys(keys)));
});

test('KLE: 往復変換で位置が保たれる (回転あり)', () => {
  const keys = [
    { x: 0, y: 0 }, { x: 1, y: 0 },
    { x: 5, y: 3, r: 15, rx: 5, ry: 3 }, { x: 6, y: 3, r: 15, rx: 5, ry: 3 }, { x: 5, y: 4, r: 15, rx: 5, ry: 3 },
    { x: 9, y: 3, r: -20, rx: 9, ry: 3, w: 1.5 },
    { x: 2, y: 1 },
  ];
  const back = KLE.deserialize(KLE.serialize(keys, () => '')).keys;
  assert.deepStrictEqual(strip(KLE.sortKeys(back)), strip(KLE.sortKeys(keys)));
});

test('KLE: Raw data (キー名クォートなし) を読める', () => {
  const raw = '["Esc","!\\n1",{w:1.5},"Tab"],\n[{x:0.25,w:1.75},"Caps","A"]';
  const parsed = KLE.deserialize(KLE.parseLenient(raw));
  assert.strictEqual(parsed.keys.length, 5);
  assert.deepStrictEqual([parsed.keys[2].x, parsed.keys[2].w], [2, 1.5]);
  assert.deepStrictEqual([parsed.keys[3].x, parsed.keys[3].y, parsed.keys[3].w], [0.25, 1, 1.75]);
  assert.strictEqual(parsed.keys[4].x, 2);
});

test('KLE: VIA の JSON から配列を読める', () => {
  const via = { name: 'x', layouts: { keymap: [['0,0', '0,1'], ['1,0']] } };
  const parsed = KLE.deserialize(KLE.parseLenient(JSON.stringify(via)));
  assert.strictEqual(parsed.keys.length, 3);
});

// 3 行 × 4 列、行ピン 10,11,12 / 列ピン 0..3、COL2ROW (行を駆動)
function grid(opts) {
  opts = opts || {};
  const keys = [];
  let id = 1;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      const rowPin = 10 + r, colPin = c;
      const driven = opts.row2col ? colPin : rowPin;
      const read = opts.row2col ? rowPin : colPin;
      const pins = [Math.min(driven, read), Math.max(driven, read)];
      const dirs = opts.noDiode ? { fwd: true, rev: true } : (driven < read ? { fwd: true } : { rev: true });
      keys.push({ id: id++, x: c, y: r, w: 1, h: 1, pins: pins, dirs: dirs, kc: 'KC_A', want: [r, c], rowPin, colPin });
    }
  }
  return keys;
}

function checkGrid(keys, inf, diode) {
  assert.deepStrictEqual(inf.errors, []);
  assert.strictEqual(inf.mode, 'matrix');
  assert.deepStrictEqual(inf.rows, [10, 11, 12]);
  assert.deepStrictEqual(inf.cols, [0, 1, 2, 3]);
  if (diode) assert.strictEqual(inf.diode, diode);
  keys.forEach((k) => assert.deepStrictEqual(inf.pos[k.id], k.want));
}

test('マトリクス: COL2ROW を判定', () => {
  const keys = grid();
  const inf = Matrix.infer(keys);
  checkGrid(keys, inf, 'COL2ROW');
  assert.strictEqual(inf.hasDiodes, true);
});

test('マトリクス: ROW2COL を判定', () => {
  const keys = grid({ row2col: true });
  checkGrid(keys, Matrix.infer(keys), 'ROW2COL');
});

test('マトリクス: ダイオードなしでも行列を判定', () => {
  const keys = grid({ noDiode: true });
  const inf = Matrix.infer(keys);
  checkGrid(keys, inf);
  assert.strictEqual(inf.hasDiodes, false);
  assert.ok(inf.warnings.length);
});

test('マトリクス: 行列の入れ替え', () => {
  const keys = grid();
  const inf = Matrix.infer(keys, { swap: true });
  assert.deepStrictEqual(inf.rows, [0, 1, 2, 3]);
  assert.strictEqual(inf.diode, 'ROW2COL');
});

test('マトリクス: 逆向きダイオードを検出', () => {
  const keys = grid();
  const k = keys[5];
  k.dirs = k.dirs.fwd ? { rev: true } : { fwd: true };
  const inf = Matrix.infer(keys);
  checkGrid(keys, inf, 'COL2ROW');
  assert.deepStrictEqual(inf.reversedKeys, [k.id]);
});

test('マトリクス: 三角形の配線はエラー', () => {
  const keys = [
    { id: 1, x: 0, y: 0, w: 1, h: 1, pins: [0, 1], dirs: { fwd: true } },
    { id: 2, x: 1, y: 0, w: 1, h: 1, pins: [1, 2], dirs: { fwd: true } },
    { id: 3, x: 2, y: 0, w: 1, h: 1, pins: [0, 2], dirs: { fwd: true } },
  ];
  assert.ok(Matrix.infer(keys).errors.length);
});

test('マトリクス: GND 直結', () => {
  const keys = [
    { id: 1, x: 1, y: 0, w: 1, h: 1, pins: [-1, 5], dirs: { fwd: true } },
    { id: 2, x: 0, y: 0, w: 1, h: 1, pins: [-1, 3], dirs: { fwd: true } },
  ];
  const inf = Matrix.infer(keys);
  assert.strictEqual(inf.mode, 'direct');
  assert.deepStrictEqual(inf.cols, [5, 3], '既定は反応した順');
  assert.deepStrictEqual(inf.pos[1], [0, 0]);
  assert.deepStrictEqual(Matrix.infer(keys, { order: 'position' }).cols, [3, 5]);
  assert.deepStrictEqual(Matrix.infer(keys, { order: 'pin' }).cols, [3, 5]);
});

test('マトリクス: キーを動かしても行・列の番号は変わらない (反応した順)', () => {
  const keys = grid();
  keys.forEach((k, i) => { k.detect = i + 1; });
  const before = Matrix.infer(keys);
  // キーをばらばらに動かす
  keys.forEach((k, i) => { k.x = (i * 7) % 13; k.y = (i * 5) % 11; });
  const after = Matrix.infer(keys);
  assert.deepStrictEqual(after.rows, before.rows);
  assert.deepStrictEqual(after.cols, before.cols);
  keys.forEach((k) => assert.deepStrictEqual(after.pos[k.id], before.pos[k.id]));
  assert.strictEqual(after.diode, 'COL2ROW');
});

test('マトリクス: 反応した順で番号を付ける', () => {
  const keys = grid();
  // 右下から逆順に押した場合
  keys.slice().reverse().forEach((k, i) => { k.detect = i + 1; });
  const inf = Matrix.infer(keys);
  assert.deepStrictEqual(inf.rows, [12, 11, 10]);
  assert.deepStrictEqual(inf.cols, [3, 2, 1, 0]);
  // ピン順 / 位置順
  assert.deepStrictEqual(Matrix.infer(keys, { order: 'pin' }).rows, [10, 11, 12]);
  assert.deepStrictEqual(Matrix.infer(keys, { order: 'position' }).cols, [0, 1, 2, 3]);
});

test('マトリクス: 手動の並び順', () => {
  const keys = grid();
  const inf = Matrix.infer(keys, { order: 'manual', manualRows: [12, 10], manualCols: [2] });
  assert.deepStrictEqual(inf.rows, [12, 10, 11]);
  assert.deepStrictEqual(inf.cols, [2, 0, 1, 3]);
});

test('マトリクス: 行と列はピンの本数で決める (位置は使わない)', () => {
  // 列を縦に、行を横に並べてしまっても、ピンが少ない側 (3 本) が行になる
  const keys = grid();
  keys.forEach((k) => { const x = k.x; k.x = k.y; k.y = x; });
  const inf = Matrix.infer(keys);
  assert.deepStrictEqual(inf.rows, [10, 11, 12]);
  assert.strictEqual(inf.diode, 'COL2ROW');
});

function project(keys) {
  const pins = [];
  for (let i = 0; i < 16; i++) pins.push({ idx: i, qmk: 'P' + i, label: String(i) });
  return {
    meta: { name: 'Test Board!', manufacturer: 'Me', maintainer: 'me', vid: '0xfeed', pid: '1234', target: 'promicro', vialUid: [1, 2, 3, 4, 5, 6, 7, 8] },
    pins, keys,
  };
}

test('書き出し: VIA / Vial / keyboard.json', () => {
  const keys = grid();
  keys.push({ id: 99, x: 0, y: 4, w: 1, h: 1, pins: null, dirs: {} });
  const p = project(keys);
  const inf = Matrix.infer(keys);
  const prep = Ex.prepare(p, inf);
  assert.deepStrictEqual(prep.problems, []);
  assert.strictEqual(prep.keys.length, 12);
  assert.ok(prep.notes.some((n) => n.includes('未割り当て')));
  const via = Ex.viaJson(p, inf, prep);
  assert.strictEqual(via.vendorId, '0xFEED');
  assert.strictEqual(via.productId, '0x1234');
  assert.deepStrictEqual(via.matrix, { rows: 3, cols: 4 });
  assert.deepStrictEqual(via.layouts.keymap[0], ['0,0', '0,1', '0,2', '0,3']);
  assert.deepStrictEqual(via.layouts.keymap[2], ['2,0', '2,1', '2,2', '2,3']);
  const vial = Ex.vialJson(p, inf, prep);
  assert.strictEqual(vial.lighting, 'none');
  const kb = Ex.keyboardJson(p, inf, prep);
  assert.deepStrictEqual(kb.matrix_pins, { rows: ['P10', 'P11', 'P12'], cols: ['P0', 'P1', 'P2', 'P3'] });
  assert.strictEqual(kb.diode_direction, 'COL2ROW');
  assert.strictEqual(kb.layouts.LAYOUT.layout.length, 12);
  assert.deepStrictEqual(kb.layouts.LAYOUT.layout[5], { matrix: [1, 1], x: 1, y: 1 });
  const km = Ex.keymapC(prep);
  assert.ok(km.includes('[0] = LAYOUT(\n        KC_A, KC_A, KC_A, KC_A,\n'));
  const cfg = Ex.vialConfigH(p, inf, prep);
  assert.ok(cfg.includes('{0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08}'));
  assert.ok(cfg.includes('VIAL_UNLOCK_COMBO_ROWS { 0, 0 }'));
  assert.ok(cfg.includes('VIAL_UNLOCK_COMBO_COLS { 0, 1 }'));
  const files = Ex.qmkFiles(p, inf, prep);
  assert.ok(files.every((f) => f.name.startsWith('test_board/')));
});

test('書き出し: 左や上にはみ出したキーは (0, 0) 基準にずらす (QMK は負の座標を受け付けない)', () => {
  const keys = grid();
  keys[0].x = -0.25; keys[0].w = 1.25;          // 左上のキーを左にずらした
  keys[5].y = 0.75;
  const p = project(keys);
  const inf = Matrix.infer(keys);
  const prep = Ex.prepare(p, inf);
  const kb = Ex.keyboardJson(p, inf, prep);
  const l = kb.layouts.LAYOUT.layout;
  assert.ok(l.every((e) => e.x >= 0 && e.y >= 0), JSON.stringify(l));
  assert.deepStrictEqual(Ex.checkKeyboardJson(kb), []);
  // 並び (キー同士の距離) は変わらない
  const orig = new Map(keys.map((k) => [k.id, k]));
  prep.keys.forEach((k) => {
    assert.strictEqual(Math.round((k.x - orig.get(k.id).x) * 1e4) / 1e4, 0.25);
    assert.strictEqual(k.y - orig.get(k.id).y, 0);
  });
  // 元のプロジェクトは書き換えない
  assert.strictEqual(keys[0].x, -0.25);
  // VIA の JSON も同じ座標で書き出す (左上のキーが左端)
  const via = Ex.viaJson(p, inf, prep);
  assert.deepStrictEqual(via.layouts.keymap[0].slice(0, 2), [{ w: 1.25 }, '0,0']);
});

test('書き出し: 回転したキーは回転の中心も一緒にずらす', () => {
  const keys = grid();
  keys.forEach((k) => { k.x += 2; k.y += 1; });
  Object.assign(keys[11], { x: -1, y: 3.5, r: 15, rx: -0.5, ry: 3 });
  const p = project(keys);
  const inf = Matrix.infer(keys);
  const prep = Ex.prepare(p, inf);
  const kb = Ex.keyboardJson(p, inf, prep);
  assert.deepStrictEqual(Ex.checkKeyboardJson(kb), []);
  const rot = kb.layouts.LAYOUT.layout.find((e) => e.r);
  assert.deepStrictEqual({ x: rot.x, y: rot.y, rx: rot.rx, ry: rot.ry, r: rot.r }, { x: 0, y: 2.5, rx: 0.5, ry: 2, r: 15 });
  const rest = kb.layouts.LAYOUT.layout.filter((e) => !e.r);
  assert.strictEqual(Math.min(...rest.map((e) => e.y)), 0);
  assert.strictEqual(Math.min(...rest.map((e) => e.x)), 3);
});

test('書き出し: keyboard.json の検査', () => {
  const base = { matrix_pins: { rows: ['B1', 'B2'], cols: ['D1', 'D2'] } };
  const kb = (layout) => Object.assign({ layouts: { LAYOUT: { layout: layout } } }, base);
  assert.deepStrictEqual(Ex.checkKeyboardJson(kb([{ matrix: [0, 0], x: 0, y: 0 }, { matrix: [1, 1], x: 1, y: 0, r: -10, rx: 1, ry: 0 }])), []);
  assert.ok(/x が不正/.test(Ex.checkKeyboardJson(kb([{ matrix: [0, 0], x: -0.25, y: 0 }])).join()));
  assert.ok(/rx が不正/.test(Ex.checkKeyboardJson(kb([{ matrix: [0, 0], x: 0, y: 0, r: 5, rx: -1, ry: 0 }])).join()));
  assert.ok(/範囲外/.test(Ex.checkKeyboardJson(kb([{ matrix: [2, 0], x: 0, y: 0 }])).join()));
  assert.ok(/同じ/.test(Ex.checkKeyboardJson(kb([{ matrix: [0, 0], x: 0, y: 0 }, { matrix: [0, 0], x: 1, y: 0 }])).join()));
  assert.ok(Ex.checkKeyboardJson(kb([])).length);
});

test('書き出し: 不正な VID はエラー', () => {
  assert.throws(() => Ex.hex4('0x1FFFF'));
  assert.throws(() => Ex.hex4('xyz'));
});

test('キーコード: 刻印からの推測', () => {
  assert.strictEqual(Keycodes.guessFromLegend('!\n1', 1), 'KC_1');
  assert.strictEqual(Keycodes.guessFromLegend('Q', 1), 'KC_Q');
  assert.strictEqual(Keycodes.guessFromLegend('Shift', 2.25, false), 'KC_LSFT');
  assert.strictEqual(Keycodes.guessFromLegend('Shift', 2.75, true), 'KC_RSFT');
  assert.strictEqual(Keycodes.guessFromLegend('', 6.25), 'KC_SPC');
  assert.strictEqual(Keycodes.guessFromLegend('<\n,', 1), 'KC_COMM');
});

test('キーコード: 古い名前を今の QMK の名前に直す', () => {
  assert.strictEqual(Keycodes.normalize('KC_BTN1'), 'MS_BTN1');
  assert.strictEqual(Keycodes.normalize('KC_MS_U'), 'MS_UP');
  assert.strictEqual(Keycodes.normalize('KC_WH_D'), 'MS_WHLD');
  assert.strictEqual(Keycodes.normalize('RESET'), 'QK_BOOT');
  assert.strictEqual(Keycodes.normalize('LT(1, KC_BTN2)'), 'LT(1, MS_BTN2)');
  assert.strictEqual(Keycodes.normalize(' KC_A '), 'KC_A');
  assert.strictEqual(Keycodes.normalize(''), 'KC_NO');
  assert.strictEqual(Keycodes.normalize('KC_BTN10'), 'KC_BTN10'); // 名前の一部は変えない
  assert.strictEqual(Keycodes.display('KC_BTN1'), Keycodes.display('MS_BTN1'));
  assert.strictEqual(Keycodes.display('MO(2)'), 'MO2');
  assert.strictEqual(Keycodes.display('LCTL(KC_C)'), 'Ctrl+C');
  assert.strictEqual(Keycodes.display('LT(1, KC_SPC)'), Keycodes.display('KC_SPC') + '/L1');
});

test('キーコード: 種類別の一覧と検索', () => {
  const ids = Keycodes.CATEGORIES.map((c) => c.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  ['basic', 'mod', 'media', 'mouse', 'layer', 'jis'].forEach((id) => assert.ok(ids.includes(id), id));
  const all = [];
  Keycodes.CATEGORIES.forEach((c) => {
    assert.ok(c.name && c.keys.length > 0, c.id);
    c.keys.forEach((e) => { assert.strictEqual(Keycodes.normalize(e[0]), e[0], e[0] + ' は今の名前'); all.push(e[0]); });
  });
  // 2 つの種類に入れているのは、わざと置いたもの (JIS の半角/全角、レイヤーの「透過」) だけ
  const twice = all.filter((kc, i) => all.indexOf(kc) !== i).sort();
  assert.deepStrictEqual(twice, ['KC_GRV', 'KC_TRNS']);
  assert.ok(Keycodes.CATEGORIES.find((c) => c.id === 'mouse').keys.some((e) => e[0] === 'MS_BTN1'));
  assert.ok(Keycodes.search('音量').some((e) => e[0] === 'KC_VOLU'));
  assert.ok(Keycodes.search('enter').some((e) => e[0] === 'KC_ENT'));
  assert.ok(Keycodes.search('f5').some((e) => e[0] === 'KC_F5'));
  assert.ok(Keycodes.describe('KC_VOLU'));
});

test('書き出し: 古いマウスキー名は今の名前で書き、AVR でも mousekey を有効にする', () => {
  const keys = grid();
  keys[0].kc = 'KC_BTN1';
  keys[1].kc = 'KC_MS_U';
  const p = project(keys);
  p.meta.target = 'promicro';
  const inf = Matrix.infer(keys);
  const prep = Ex.prepare(p, inf);
  const km = Ex.keymapC(prep);
  assert.ok(km.includes('MS_BTN1, MS_UP,'), km);
  assert.ok(!/KC_BTN1|KC_MS_U/.test(km));
  assert.strictEqual(Ex.keyboardJson(p, inf, prep).features.mousekey, true);
  keys[0].kc = 'KC_A'; keys[1].kc = 'KC_A';
  const prep2 = Ex.prepare(p, inf);
  assert.strictEqual(Ex.keyboardJson(p, inf, prep2).features.mousekey, false, 'AVR は容量が小さいので使わないなら無効');
});

test('USB: Electron の 10 進の VID/PID でブートローダーを見分ける', () => {
  assert.strictEqual(UsbIds.key('9025', '54'), '2341:0036');
  assert.strictEqual(UsbIds.key(0x1B4F, 0x9205), '1B4F:9205');
  assert.strictEqual(UsbIds.key('0x2341', '0x8036'), '2341:8036');
  assert.ok(UsbIds.isBootloader('9025', '54'));
  assert.ok(!UsbIds.isBootloader('9025', String(0x8036)));
  assert.strictEqual(UsbIds.key('', '54'), '');
});

test('USB: 書き込み先のブートローダーを選ぶ', () => {
  const P = (id, vid, pid) => ({ portId: id, portName: id, vendorId: vid == null ? '' : String(vid), productId: pid == null ? '' : String(pid) });
  const probe = P('kbprobe', 0x2341, 0x8036);
  const uno = P('uno', 0x2341, 0x0043);          // 前からつながっている別の Arduino
  const com1 = P('com1');
  // 既知のブートローダー
  assert.strictEqual(UsbIds.pickBootPort([probe, com1, P('boot', 0x2341, 0x0036)]).portId, 'boot');
  // KBProbe 自身は選ばない
  assert.strictEqual(UsbIds.pickBootPort([probe, com1], { exclude: ['2341:8036'] }), null);
  // 見知らぬ PID (同じメーカー) は、待ち始めてから現れたものだけ
  assert.strictEqual(UsbIds.pickBootPort([uno, com1], { known: ['uno', 'com1'] }), null);
  assert.strictEqual(UsbIds.pickBootPort([uno, P('new', 0x1B4F, 0x9210)], { known: ['uno'] }).portId, 'new');
  // 既知のブートローダーが優先
  assert.strictEqual(UsbIds.pickBootPort([P('new', 0x1B4F, 0x9210), P('sf', 0x1B4F, 0x9205)], { known: [] }).portId, 'sf');
  // スケッチ側の ID (SparkFun 9206 など) は選ばない
  assert.strictEqual(UsbIds.pickBootPort([P('sfapp', 0x1B4F, 0x9206)], { known: [] }), null);
  // 他メーカー (CH340 など) は選ばない
  assert.strictEqual(UsbIds.pickBootPort([P('ch340', 0x1A86, 0x7523)], { known: [] }), null);
});

const Sub = require(path.join(__dirname, '..', 'electron', 'submodules.js'));

test('QMK の部品: 中身の無いサブモジュールを見つける', () => {
  const fs = require('fs');
  const os = require('os');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kbmm-sub-'));
  const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }); fs.writeFileSync(path.join(home, f), t); };
  try {
    put('.gitmodules', ['lufa', 'chibios', 'chibios-contrib', 'printf', 'googletest'].map((n) =>
      '[submodule "lib/' + n + '"]\r\n\tpath = lib/' + n + '\r\n\turl = https://example.invalid/' + n + '\r\n').join('') +
      '[submodule "odd-name"]\n\tpath = lib/odd\n');
    put('lib/lufa/.git', 'gitdir: ../../.git/modules/lib/lufa\n');                  // 中身だけ消えた
    // lib/chibios はフォルダごと無い
    put('lib/chibios-contrib/.git', 'gitdir: x\n');                                // 入れ子の部品だけ残った
    put('lib/chibios-contrib/ext/mcux-sdk/.git', 'gitdir: y\n');
    put('lib/chibios-contrib/ext/mcux-sdk/README.md', 'x');
    put('lib/printf/.git', 'gitdir: z\n');
    put('lib/printf/src/printf/printf.c', 'x');
    put('lib/odd/README', 'x');
    // lib/googletest はビルドに使わないので数えない
    assert.deepStrictEqual(Sub.listSubmodules(home).slice(-1), [{ name: 'odd-name', path: 'lib/odd' }]);
    assert.deepStrictEqual(Sub.missingSubmodules(home), ['lib/lufa', 'lib/chibios', 'lib/chibios-contrib']);
    assert.strictEqual(Sub.isEmptyDir(path.join(home, 'lib/chibios-contrib/ext/mcux-sdk')), false);
    assert.deepStrictEqual(Sub.missingSubmodules(path.join(home, 'nothing')), []);
    // .git/modules/<名前> の場所 (外に出る名前は使わない、.git がファイルなら使わない)
    fs.mkdirSync(path.join(home, '.git'));
    assert.strictEqual(Sub.moduleGitDir(home, 'lib/lufa'), path.join(home, '.git', 'modules', 'lib', 'lufa'));
    assert.strictEqual(Sub.moduleGitDir(home, '../../x'), '');
    assert.strictEqual(Sub.moduleGitDir(home, '.'), '');
    put('wt/.git', 'gitdir: elsewhere\n');
    assert.strictEqual(Sub.moduleGitDir(path.join(home, 'wt'), 'lib/lufa'), '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('QMK の部品: マイコンの種類ごとに必要なものだけ数える', () => {
  const fs = require('fs');
  const os = require('os');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kbmm-sub-'));
  const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }); fs.writeFileSync(path.join(home, f), t); };
  try {
    put('.gitmodules', ['lufa', 'chibios', 'chibios-contrib', 'pico-sdk', 'printf', 'googletest', 'lvgl'].map((n) =>
      '[submodule "lib/' + n + '"]\n\tpath = lib/' + n + '\n').join(''));
    assert.deepStrictEqual(Sub.requiredSubmodules(home, 'avr'), ['lib/lufa', 'lib/printf']);
    assert.deepStrictEqual(Sub.requiredSubmodules(home, 'arm'), ['lib/chibios', 'lib/chibios-contrib', 'lib/pico-sdk', 'lib/lufa', 'lib/printf']);
    put('lib/lufa/LUFA/makefile', 'x');
    assert.deepStrictEqual(Sub.missingSubmodules(home, Sub.requiredSubmodules(home, 'avr')), ['lib/printf']);
    assert.deepStrictEqual(Sub.missingSubmodules(home), ['lib/chibios', 'lib/chibios-contrib', 'lib/pico-sdk', 'lib/printf']);
    // QMK / vial-qmk / 履歴を省いた clone の見分け
    assert.strictEqual(Sub.isQmkTree(home), false);
    put('keyboards/README.md', 'x'); put('quantum/quantum.c', 'x');
    assert.strictEqual(Sub.isQmkTree(home), true);
    assert.strictEqual(Sub.isVialQmk(home), false);
    put('quantum/vial.c', 'x');
    assert.strictEqual(Sub.isVialQmk(home), true);
    assert.strictEqual(Sub.isShallow(home), false);
    put('.git/shallow', 'abc\n');
    assert.strictEqual(Sub.isShallow(home), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('QMK の部品: ダウンロード中のログ (進み具合と QMK MSYS のあいさつ文を省く)', () => {
  const banner = 'Welcome to QMK MSYS!\n  * Documentation:    https://docs.qmk.fm\n  * Support:          https://discord.gg/qmk\n\n' +
    'If you have not already done so,\n  run qmk setup to get started.\n  run qmk compile -kb <keyboard> -km default to start building.\n' +
    '  run qmk config user.hide_welcome=True to hide this message.\n';
  const text = banner + 'Synchronizing submodule url for \'lib/lufa\'\r\n' +
    'Receiving objects:  10% (1/10)\rReceiving objects:  50% (5/10)\rReceiving objects: 100% (10/10), done.\n' +
    banner + 'Submodule path \'lib/lufa\': checked out \'549b973\'\r\nfatal: last line without newline';
  // 好きな位置で区切って渡しても結果は同じ
  for (const size of [1, 2, 3, 7, 64, text.length]) {
    const f = Sub.submoduleLogFilter();
    let out = '';
    for (let i = 0; i < text.length; i += size) out += f(text.slice(i, i + size));
    out += f.flush();
    assert.strictEqual(out, 'Synchronizing submodule url for \'lib/lufa\'\nReceiving objects: 100% (10/10), done.\n' +
      'Submodule path \'lib/lufa\': checked out \'549b973\'\nfatal: last line without newline\n', 'size ' + size);
  }
});

// ---- VIA の JSON から作る (行 / 列の番号は JSON のまま)
test('VIA: 読み込み (飾り・選択式レイアウト・エンコーダーを除く)', () => {
  const via = {
    name: 'Via Board', vendorId: '0x4b42', productId: 4097,
    matrix: { rows: 2, cols: 3 },
    layouts: { labels: [['Right', 'A', 'B']], keymap: [
      [{ d: true }, 'deco', '0,0', '0,1', '0,2\n\n\n0,0', '0,2\n\n\n0,1'],
      [{ w: 2 }, '1,0', '1,2', '9,9', '1,1\n\n\n\n\n\n\n\n\ne', 'x'],
    ] },
  };
  assert.ok(KLE.isVia(via));
  assert.ok(!KLE.isVia({ layouts: { keymap: [] } }));
  const v = KLE.parseVia(via);
  assert.strictEqual(v.name, 'Via Board');
  assert.strictEqual(v.vid, '0x4B42');
  assert.strictEqual(v.pid, '0x1001');
  assert.deepStrictEqual([v.rows, v.cols], [2, 3]);
  assert.deepStrictEqual(v.keys.map((k) => k.m.join(',')), ['0,0', '0,1', '0,2', '1,0', '1,2']);
  assert.strictEqual(v.keys[0].x, 1, '飾りの次のキーは普通に置かれる');
  assert.strictEqual(v.keys[3].w, 2);
  assert.strictEqual(v.skipped.decals, 1);
  assert.strictEqual(v.skipped.options, 1);
  assert.strictEqual(v.skipped.encoders, 1);
  assert.strictEqual(v.skipped.outside, 1);
  assert.strictEqual(v.skipped.noPos, 1);
  assert.ok(v.hasOptions);
});

// grid() のキーに VIA の位置 (m) を付ける。JSON の行 / 列の番号は配線の順番と関係なくてよい
function fixedGrid(opts) {
  const keys = grid(opts);
  keys.forEach((k) => { k.m = [2 - k.want[0], (k.want[1] + 1) % 4]; });
  return keys;
}

test('マトリクス (VIA の番号): 押した順に関係なく JSON の行 / 列になる', () => {
  [{}, { row2col: true }].forEach((o) => {
    const keys = fixedGrid(o).reverse();
    keys.forEach((k, i) => { k.id = i + 1; });
    const inf = Matrix.infer(keys, { order: 'fixed' });
    assert.deepStrictEqual(inf.errors, []);
    assert.deepStrictEqual(inf.rows, [12, 11, 10]);
    assert.deepStrictEqual(inf.cols, [3, 0, 1, 2]);
    assert.strictEqual(inf.diode, o.row2col ? 'ROW2COL' : 'COL2ROW');
    assert.deepStrictEqual(inf.unsure, []);
    assert.deepStrictEqual(inf.mismatchKeys, []);
    keys.forEach((k) => assert.deepStrictEqual(inf.pos[k.id], k.m));
  });
});

test('マトリクス (VIA の番号): 列より行が多くても JSON に合わせる', () => {
  // 普通はピンが少ない側を行にするが、JSON が 4 行 × 3 列なら 4 本の側が行
  const keys = grid();
  keys.forEach((k) => { k.m = [k.want[1], k.want[0]]; });
  const inf = Matrix.infer(keys, { order: 'fixed' });
  assert.deepStrictEqual(inf.errors, []);
  assert.deepStrictEqual(inf.rows, [0, 1, 2, 3]);
  assert.deepStrictEqual(inf.cols, [10, 11, 12]);
  assert.strictEqual(inf.diode, 'ROW2COL');
  keys.forEach((k) => assert.deepStrictEqual(inf.pos[k.id], k.m));
});

test('マトリクス (VIA の番号): まだ押していない行は null、向きが決まらないピンは unsure', () => {
  const all = fixedGrid();
  // JSON の行 1 (= 行ピン 11) を押していない
  const keys = all.filter((k) => k.m[0] !== 1);
  let inf = Matrix.infer(keys, { order: 'fixed' });
  assert.deepStrictEqual(inf.errors, []);
  assert.deepStrictEqual(inf.rows, [12, null, 10]);
  assert.deepStrictEqual(inf.unsure, []);
  // 書き出し: その行にキーがあるので書き出せない
  const p = project(all.map((k) => (k.m[0] === 1 ? Object.assign({}, k, { pins: null, dirs: {} }) : k)));
  p.meta.order = 'fixed';
  let prep = Ex.prepare(p, inf);
  assert.ok(prep.problems.some((s) => s.includes('行 1')), prep.problems.join('\n'));
  // その行のキーを削除すれば書き出せる (ピンは NO_PIN)
  p.keys = keys;
  prep = Ex.prepare(p, inf);
  assert.deepStrictEqual(prep.problems, []);
  const kb = Ex.keyboardJson(p, inf, prep);
  assert.deepStrictEqual(kb.matrix_pins.rows, ['P12', 'NO_PIN', 'P10']);

  // キーを 1 つしか押していない: どちらが行か決まらない
  inf = Matrix.infer([all[0]], { order: 'fixed' });
  assert.deepStrictEqual(inf.unsure.sort(), [0, 10]);
  p.keys = [all[0]];
  assert.ok(Ex.prepare(p, inf).problems.some((s) => s.includes('まだ決まっていません')));
  // 別の部分で向きが決まれば、ダイオードの向きから決まる
  inf = Matrix.infer([all[0], all[5], all[6]], { order: 'fixed' });
  assert.deepStrictEqual(inf.unsure, []);
  [all[0], all[5], all[6]].forEach((k) => assert.deepStrictEqual(inf.pos[k.id], k.m));
});

test('マトリクス (VIA の番号): JSON の位置と合わないスイッチ', () => {
  const keys = fixedGrid();
  // 2 つのキーのスイッチを取り違えた
  const a = keys[1], b = keys[6];
  const t = a.pins; a.pins = b.pins; b.pins = t;
  const td = a.dirs; a.dirs = b.dirs; b.dirs = td;
  const inf = Matrix.infer(keys, { order: 'fixed' });
  assert.ok(inf.errors.length || inf.mismatchKeys.length);
});

// ---- VIA → Vial 変換 (探索なし)
const LAYOUT6 = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]].map((m, i) => ({ matrix: m, x: i % 3, y: Math.floor(i / 3) }));
const VIA6 = { name: 'Six', vid: '0x4B42', pid: '0x1001', rows: 2, cols: 3,
  keys: LAYOUT6.map((l) => ({ x: l.x, y: l.y, w: 1, h: 1, r: 0, rx: 0, ry: 0, m: l.matrix })) };

test('変換: キーコードの番号を名前にする (新旧の QMK)', () => {
  const d = (c, old) => Conv.decodeKeycode(c, old);
  assert.strictEqual(d(0x0004), 'KC_A');
  assert.strictEqual(d(0x0001), 'KC_TRNS');
  assert.strictEqual(d(0x0104), 'LCTL(KC_A)');
  assert.strictEqual(d(0x1204), 'RSFT(KC_A)');
  assert.strictEqual(d(0x2304), 'MT(MOD_LCTL | MOD_LSFT, KC_A)');
  assert.strictEqual(d(0x412C), 'LT(1, KC_SPC)');
  assert.strictEqual(d(0x5221), 'MO(1)');
  assert.strictEqual(d(0x52A2), 'OSM(MOD_LSFT)');
  assert.strictEqual(d(0x7C00), 'QK_BOOT');
  assert.strictEqual(d(0x00CD), 'MS_UP');
  assert.strictEqual(d(0x5700), null, 'タップダンスは分からない扱い');
  // 古い QMK (VIA プロトコル 11 以下)
  assert.strictEqual(d(0x5101, true), 'MO(1)');
  assert.strictEqual(d(0x5C00, true), 'QK_BOOT');
  assert.strictEqual(d(0x00F4, true), 'MS_BTN1');
  assert.strictEqual(d(0x6204, true), 'MT(MOD_LSFT, KC_A)');
  assert.strictEqual(Conv.usesLegacyKeycodes(13, null), false);
  assert.strictEqual(Conv.usesLegacyKeycodes(9, null), true);
  assert.strictEqual(Conv.usesLegacyKeycodes(9, 6), false, 'Vial はプロトコル 6 から新しいキーコード');
});

test('変換: VIA で読んだキーマップ (バイト列) をレイヤーごとにする', () => {
  const codes = [0x0029, 0x0014, 0x5221, 0x7C00, 0x0001, 0x5700, /* 2 枚目 */ 0x003A, 0x0001, 0x0001, 0x0001, 0x0001, 0x0001];
  const bytes = [];
  codes.forEach((c) => bytes.push(c >> 8, c & 0xFF));
  const r = Conv.parseKeymapBuffer(bytes, 2, 2, 3, false);
  assert.deepStrictEqual(r.layers[0], { '0,0': 'KC_ESC', '0,1': 'KC_Q', '0,2': 'MO(1)', '1,0': 'QK_BOOT', '1,1': 'KC_TRNS', '1,2': 'KC_NO' });
  assert.strictEqual(r.layers[1]['0,0'], 'KC_F1');
  assert.strictEqual(r.unknown, 1);
  assert.deepStrictEqual(r.unknownCodes, ['0x5700']);
  assert.deepStrictEqual(Conv.findBootKey(r.layers), { layer: 0, pos: '1,0' });
  assert.strictEqual(Conv.trimLayers([r.layers[0], r.layers[1], { '0,0': 'KC_TRNS' }]).length, 2);
  const msg = Conv.viaMessage([Conv.VIA.GET_BUFFER, 0, 28, 28]);
  assert.strictEqual(msg.length, 32);
  assert.deepStrictEqual(Array.from(msg.slice(0, 5)), [0x12, 0, 28, 28, 0]);
});

test('変換: QMK の keyboard.json から配線を読む', () => {
  const kb = { keyboard_name: 'Six', manufacturer: 'Me', usb: { vid: '0x4b42', pid: '0x1001' }, development_board: 'promicro',
    diode_direction: 'COL2ROW', matrix_pins: { rows: ['D3', 'D2'], cols: ['D4', 'C6', 'D7'] }, layouts: { LAYOUT: { layout: LAYOUT6 } } };
  const d = Conv.parseQmkDefinition([{ name: 'keyboard.json', text: JSON.stringify(kb) }]);
  assert.deepStrictEqual(d.problems, []);
  assert.deepStrictEqual(d.wiring, { target: 'promicro', rows: ['D3', 'D2'], cols: ['D4', 'C6', 'D7'], diode: 'COL2ROW' });
  assert.deepStrictEqual([d.name, d.vid, d.pid], ['Six', '0x4B42', '0x1001']);
  assert.deepStrictEqual(Conv.checkWiring(d.wiring, VIA6), []);
  // RP2040 のボード
  const rp = Conv.parseQmkDefinition([{ name: 'keyboard.json', text: JSON.stringify(Object.assign({}, kb, { development_board: 'promicro_rp2040', matrix_pins: { rows: ['GP1', 'GP2'], cols: ['GP3', 'GP4', 'GP5'] } })) }]);
  assert.strictEqual(rp.wiring.target, 'rp2040');
  assert.deepStrictEqual(Conv.checkWiring(rp.wiring, VIA6), []);
});

test('変換: 古い形式 (info.json + config.h + rules.mk) と対応していない配線', () => {
  const files = [
    { name: 'rules.mk', path: 'kb/rules.mk', text: 'MCU = atmega32u4\nBOOTLOADER = atmel-dfu # Elite-C\nVIA_ENABLE = yes\n' },
    { name: 'config.h', path: 'kb/config.h', text: '#pragma once\n#define MATRIX_ROW_PINS { B4, \\\n B5 }\n#define MATRIX_COL_PINS { F4, F5, F6 } // cols\n#define DIODE_DIRECTION ROW2COL\n' },
    { name: 'info.json', path: 'kb/info.json', text: JSON.stringify({ keyboard_name: 'Old', usb: { vid: '0xFEED', pid: '0x6060' }, layouts: { LAYOUT: { layout: LAYOUT6 } } }) },
  ];
  const d = Conv.parseQmkDefinition(files);
  assert.deepStrictEqual(d.problems, []);
  assert.deepStrictEqual(d.wiring, { target: 'elitec', rows: ['B4', 'B5'], cols: ['F4', 'F5', 'F6'], diode: 'ROW2COL' });
  const split = Conv.parseQmkDefinition([{ name: 'keyboard.json', text: JSON.stringify({ processor: 'atmega32u4', bootloader: 'caterina', split: { enabled: true }, matrix_pins: { rows: ['D3'], cols: ['D4'] } }) }]);
  assert.ok(split.problems.some((p) => p.includes('分割')));
  const stm = Conv.parseQmkDefinition([{ name: 'keyboard.json', text: JSON.stringify({ processor: 'STM32F072', bootloader: 'stm32-dfu', matrix_pins: { rows: ['A1'], cols: ['A2'] } }) }]);
  assert.ok(stm.problems.some((p) => p.includes('STM32F072')));
});

test('変換: 配線の確認', () => {
  const ok = { target: 'promicro', rows: ['D3', 'D2'], cols: ['D4', 'C6', 'D7'], diode: 'COL2ROW' };
  assert.deepStrictEqual(Conv.checkWiring(ok, VIA6), []);
  assert.ok(Conv.checkWiring(Object.assign({}, ok, { rows: ['D3', 'GP2'] }), VIA6).some((p) => p.includes('GP2')));
  assert.ok(Conv.checkWiring(Object.assign({}, ok, { cols: ['D4', 'D4', 'D7'] }), VIA6).some((p) => p.includes('2 回')));
  assert.ok(Conv.checkWiring(Object.assign({}, ok, { cols: ['D4', 'C6'] }), VIA6).some((p) => p.includes('列 2')));
  assert.ok(Conv.checkWiring(Object.assign({}, ok, { rows: ['D3', 'NO_PIN'] }), VIA6).some((p) => p.includes('NO_PIN')));
  assert.deepStrictEqual(Conv.splitPins('d3, d2 gpio4 no_pin'), ['D3', 'D2', 'GP4', 'NO_PIN']);
  assert.strictEqual(Conv.wiringNotes(Object.assign({}, ok, { rows: ['D3', 'D2', 'D1'] }), VIA6).length, 1);
});

test('変換: QMK の keymap.c を読む (レイヤー名・#define・自作キーコード)', () => {
  const def = { layouts: { LAYOUT: { layout: LAYOUT6 } } };
  const c = '#include QMK_KEYBOARD_H\n' +
    'enum layers { _BASE, _FN };\n' +
    'enum custom_keycodes { MY_KEY = SAFE_RANGE };\n' +
    '#define SPC_FN LT(_FN, KC_SPC)\n' +
    '/* コメント LAYOUT(x) */\n' +
    'const uint16_t PROGMEM keymaps[][MATRIX_ROWS][MATRIX_COLS] = {\n' +
    '  [_BASE] = LAYOUT(KC_ESC, KC_Q, MO(_FN),\n    SPC_FN, LCTL(KC_C), MY_KEY),\n' +
    '  [_FN] = LAYOUT(QK_BOOT, _______, XXXXXXX, KC_BTN1, KC_VOLU, KC_F1)\n};\n';
  const r = Conv.parseKeymapC(c, def);
  assert.strictEqual(r.layers.length, 2);
  assert.deepStrictEqual(r.layers[0], { '0,0': 'KC_ESC', '0,1': 'KC_Q', '0,2': 'MO(1)', '1,0': 'LT(1, KC_SPC)', '1,1': 'LCTL(KC_C)', '1,2': 'KC_NO' });
  assert.strictEqual(r.unknown, 1);
  assert.strictEqual(r.layers[1]['0,0'], 'QK_BOOT');
  assert.strictEqual(r.layers[1]['0,1'], 'KC_TRNS');
  assert.strictEqual(r.layers[1]['1,0'], 'MS_BTN1');
  const j = Conv.parseKeymapJson({ layout: 'LAYOUT', layers: [['KC_A', 'KC_B', 'KC_C', 'KC_D', 'KC_E', 'FOO_BAR']] }, def);
  assert.strictEqual(j.layers[0]['1,1'], 'KC_E');
  assert.strictEqual(j.unknown, 1);
});

test('変換: VIA の JSON + 配線 + キーマップ → Vial 一式 (複数レイヤー)', () => {
  const w = { target: 'rp2040', rows: ['GP1', 'GP2', 'NO_PIN'], cols: ['GP3', 'GP4', 'GP5'], diode: 'ROW2COL' };
  const layers = [
    { '0,0': 'KC_ESC', '0,1': 'KC_Q', '0,2': 'MO(1)', '1,0': 'KC_A', '1,1': 'KC_B', '1,2': 'KC_C' },
    { '0,0': 'QK_BOOT', '0,1': 'KC_TRNS', '0,2': 'KC_TRNS', '1,0': 'KC_1', '1,1': 'KC_2', '1,2': 'KC_3' },
  ];
  const b = Conv.buildProject(VIA6, w, layers);
  const prep = Ex.prepare(b.project, b.inf);
  assert.deepStrictEqual(prep.problems, []);
  const files = Ex.qmkFiles(b.project, b.inf, prep);
  const get = (n) => files.find((f) => f.name.endsWith(n)).content;
  const kb = JSON.parse(get('/keyboard.json'));
  assert.deepStrictEqual(kb.matrix_pins, { rows: ['GP1', 'GP2', 'NO_PIN'], cols: ['GP3', 'GP4', 'GP5'] });
  assert.strictEqual(kb.diode_direction, 'ROW2COL');
  assert.strictEqual(kb.processor, 'RP2040');
  assert.deepStrictEqual(kb.usb.vid, '0x4B42');
  assert.deepStrictEqual(Ex.checkKeyboardJson(kb), []);
  const km = get('/keymaps/vial/keymap.c');
  assert.ok(/\[0\] = LAYOUT\(\s*KC_ESC, KC_Q, MO\(1\),\s*KC_A, KC_B, KC_C\s*\)/.test(km), km);
  assert.ok(/\[1\] = LAYOUT\(\s*QK_BOOT, KC_TRNS, KC_TRNS,\s*KC_1, KC_2, KC_3\s*\)/.test(km), km);
  const vial = JSON.parse(get('/keymaps/vial/vial.json'));
  assert.deepStrictEqual(vial.matrix, { rows: 3, cols: 3 });
  assert.deepStrictEqual(vial.layouts.keymap[0], ['0,0', '0,1', '0,2']);
  assert.ok(!/DYNAMIC_KEYMAP_LAYER_COUNT/.test(get('/keymaps/vial/config.h')));
  // 5 レイヤーなら数を書く
  const b5 = Conv.buildProject(VIA6, w, [layers[0], layers[1], {}, {}, { '0,0': 'KC_A' }]);
  assert.ok(/DYNAMIC_KEYMAP_LAYER_COUNT 5/.test(Ex.vialConfigH(b5.project, b5.inf, Ex.prepare(b5.project, b5.inf))));
});

test('ZIP: 作成したファイルを展開できる', () => {
  const fs = require('fs');
  const os = require('os');
  const { execFileSync } = require('child_process');
  const data = Zip.makeZip([{ name: 'a/b.txt', content: 'hello' }, { name: 'a/日本語.json', content: '{"x":1}' }]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kbmm-'));
  const file = path.join(dir, 't.zip');
  fs.writeFileSync(file, data);
  try {
    const out = execFileSync('python3', ['-I', '-c',
      'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(z.read("a/b.txt").decode())', file]).toString();
    assert.strictEqual(out.trim(), 'hello');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ------------------------------------------------------------ 書き込み (仮想の Caterina ブートローダー)
const asyncTests = [];
function atest(name, fn) { asyncTests.push([name, fn]); }

/** Caterina.c の AVR109 処理を真似た仮想ブートローダー */
class FakeCaterina {
  constructor(opts) {
    opts = opts || {};
    this.flash = new Uint8Array(32768).fill(0xFF);
    this.flash.set(Uint8Array.from({ length: 100 }, (_, i) => i), 0);   // 古いファームウェアの残り
    this.bootStart = 28672;
    this.addr = 0;
    this.inq = [];
    this.out = [];
    this.log = [];
    this.corrupt = opts.corrupt;
  }
  async write(bytes) { bytes.forEach((b) => this.inq.push(b)); this.run(); }
  async read(n) {
    if (this.out.length < n) throw new Flash.Timeout('timeout (want ' + n + ', have ' + this.out.length + ')');
    return Uint8Array.from(this.out.splice(0, n));
  }
  need(n) { return this.inq.length >= n; }
  run() {
    for (;;) {
      if (!this.inq.length) return;
      const c = String.fromCharCode(this.inq[0]);
      const r = (...b) => b.forEach((x) => this.out.push(typeof x === 'string' ? x.charCodeAt(0) : x));
      if (c === 'S') { this.inq.shift(); 'CATERIN'.split('').forEach((ch) => r(ch)); }
      else if (c === 'V') { this.inq.shift(); r('1', '0'); }
      else if (c === 'b') { this.inq.shift(); r('Y', 0x00, 0x80); }
      else if (c === 's') { this.inq.shift(); r(0x87, 0x95, 0x1E); }
      else if (c === 'P' || c === 'L' || c === 'E') { this.inq.shift(); this.log.push(c); r(0x0D); }
      else if (c === 'e') {
        this.inq.shift();
        for (let a = 0; a < this.bootStart; a++) this.flash[a] = 0xFF;
        this.log.push('e'); r(0x0D);
      } else if (c === 'A') {
        if (!this.need(3)) return;
        const [, hi, lo] = this.inq.splice(0, 3);
        this.addr = (hi << 9) | (lo << 1);
        r(0x0D);
      } else if (c === 'B' || c === 'g') {
        if (!this.need(4)) return;
        const size = (this.inq[1] << 8) | this.inq[2];
        const mem = String.fromCharCode(this.inq[3]);
        if (mem !== 'F') throw new Error('memtype ' + mem);
        if (c === 'g') {
          this.inq.splice(0, 4);
          for (let i = 0; i < size; i++) r(this.flash[this.addr + i] ^ (this.corrupt && this.addr + i === this.corrupt ? 1 : 0));
          this.addr += size;
        } else {
          if (!this.need(4 + size)) return;
          const data = this.inq.splice(0, 4 + size).slice(4);
          const pageStart = this.addr & ~127;
          if (this.addr % 128) throw new Error('page not aligned');
          if (pageStart >= this.bootStart) throw new Error('write into bootloader');
          for (let i = 0; i < 128; i++) this.flash[pageStart + i] = 0xFF;   // boot_page_erase
          data.forEach((d, i) => { this.flash[this.addr + i] = d; });
          this.addr += size;
          this.log.push('B' + pageStart);
          r(0x0D);
        }
      } else {
        this.inq.shift(); r('?');
      }
    }
  }
}

function toHex(image) {
  const lines = [];
  const rec = (addr, type, data) => {
    const b = [data.length, (addr >> 8) & 0xFF, addr & 0xFF, type].concat(Array.from(data));
    const sum = (0x100 - (b.reduce((s, x) => s + x, 0) & 0xFF)) & 0xFF;
    lines.push(':' + b.concat([sum]).map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(''));
  };
  for (let a = 0; a < image.length; a += 16) rec(a, 0, image.subarray(a, Math.min(a + 16, image.length)));
  rec(0, 1, []);
  return lines.join('\n') + '\n';
}

test('HEX: 読み込みとチェックサム', () => {
  const img = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) & 0xFF);
  const hex = Flash.parseIntelHex(toHex(img));
  assert.strictEqual(hex.size, 300);
  assert.deepStrictEqual(Array.from(hex.data), Array.from(img));
  assert.throws(() => Flash.parseIntelHex(toHex(img).replace(':10000000', ':10000001')), /チェックサム/);
  assert.throws(() => Flash.parseIntelHex(':0400000001020304F2\n'), /EOF/);
  // 拡張リニアアドレス
  const ext = Flash.parseIntelHex(':020000040000FA\n:02001000AABB89\n:00000001FF\n');
  assert.strictEqual(ext.size, 0x12);
  assert.strictEqual(ext.data[0x10], 0xAA);
  assert.strictEqual(ext.data[0], 0xFF);
});

test('UF2: 判別', () => {
  const blk = new Uint8Array(512);
  const dv = new DataView(blk.buffer);
  dv.setUint32(0, 0x0A324655, true); dv.setUint32(4, 0x9E5D5157, true); dv.setUint32(508, 0x0AB16F30, true);
  dv.setUint32(8, 0x2000, true); dv.setUint32(24, 1, true); dv.setUint32(28, 0xE48BFF56, true);
  assert.ok(Flash.isUf2(blk));
  assert.strictEqual(Flash.detectFirmware('x.uf2', blk).info.familyName, 'RP2040');
  assert.strictEqual(Flash.detectFirmware('x.hex', new TextEncoder().encode(':00000001FF\n')).kind, 'hex');
  assert.throws(() => Flash.detectFirmware('x.bin', new Uint8Array(10)), /\.bin/);
});

atest('Caterina: 書き込みと検証', async () => {
  const img = Uint8Array.from({ length: 1000 }, (_, i) => (i * 13 + 5) & 0xFF);
  img.fill(0xFF, 256, 512);                       // 空きページは書き込まない
  const dev = new FakeCaterina();
  const phases = [];
  const r = await Flash.flashCaterina(dev, img, { onProgress: (p, d, t) => phases.push(p + d + '/' + t) });
  assert.deepStrictEqual(Array.from(dev.flash.subarray(0, 1000)), Array.from(img));
  assert.ok(dev.flash.subarray(1000, 28672).every((b) => b === 0xFF));
  assert.strictEqual(r.chip, 'ATmega32U4');
  assert.strictEqual(r.pages, 6);
  assert.deepStrictEqual(dev.log.filter((x) => x[0] === 'B'), ['B0', 'B128', 'B512', 'B640', 'B768', 'B896']);
  assert.deepStrictEqual(dev.log.filter((x) => x.length === 1), ['P', 'e', 'L', 'E']);
  assert.ok(phases.includes('write6/6') && phases.includes('verify6/6') && phases.includes('done1/1'));
});

atest('Caterina: 大きすぎるファームウェアは書き込まない', async () => {
  const dev = new FakeCaterina();
  await assert.rejects(Flash.flashCaterina(dev, new Uint8Array(28673).fill(1)), /大きすぎ/);
  assert.ok(!dev.log.includes('e'));
});

atest('Caterina: 検証の失敗を検出する', async () => {
  const dev = new FakeCaterina({ corrupt: 200 });
  await assert.rejects(Flash.flashCaterina(dev, new Uint8Array(400).fill(0x42)), /検証に失敗/);
});

test('変換: QMK の matrix_pins の null は NO_PIN', () => {
  const p = Conv.parseQmkDefinition([{ name: 'keyboard.json', text: JSON.stringify({
    processor: 'atmega32u4', bootloader: 'caterina', usb: { vid: '0xFEED', pid: '0x0001' },
    matrix_pins: { rows: [null, 'D1'], cols: ['B1', null, 'B3'] },
  }) }]);
  assert.deepStrictEqual(p.problems, []);
  assert.deepStrictEqual(p.wiring.rows, ['NO_PIN', 'D1']);
  assert.deepStrictEqual(p.wiring.cols, ['B1', 'NO_PIN', 'B3']);
});

test('変換: 内蔵の QMK キーボード一覧 (qmkboards.js) は変換できる配線だけ', () => {
  const Q = require(js('qmkboards.js'));
  assert.deepStrictEqual(Q.fields, ['k', 'n', 'm', 'v', 'p', 't', 'r', 'c', 'd']);
  assert.ok(Q.list.length > 1000, 'entries: ' + Q.list.length);
  const seen = new Set();
  Q.list.forEach((r) => {
    assert.ok(['promicro', 'elitec', 'rp2040'].includes(r[5]), r[0] + ' target ' + r[5]);
    assert.ok(!r[3] || /^[0-9A-F]{4}$/.test(r[3]), r[0] + ' vid ' + r[3]);
    const w = { target: r[5], rows: r[6].split(' '), cols: r[7].split(' '), diode: r[8] === 'R' ? 'ROW2COL' : 'COL2ROW' };
    assert.deepStrictEqual(Conv.checkWiring(w, { rows: w.rows.length, cols: w.cols.length, keys: [] }), [], r[0]);
    const key = r.join('|');
    assert.ok(!seen.has(key), 'duplicate ' + r[0]);
    seen.add(key);
  });
  const rv = Q.list.find((r) => r[0] === 'reviung/reviung41');
  assert.ok(rv && rv[3] === '7807' && rv[5] === 'promicro', JSON.stringify(rv));
});

atest('Caterina: 実際の QMK ファームウェア (あれば)', async () => {
  const fs = require('fs');
  const f = process.env.KBMM_TEST_HEX;
  if (!f || !fs.existsSync(f)) return;
  const hex = Flash.parseIntelHex(fs.readFileSync(f, 'utf8'));
  const dev = new FakeCaterina();
  const r = await Flash.flashCaterina(dev, hex.data);
  assert.deepStrictEqual(Array.from(dev.flash.subarray(0, hex.size)), Array.from(hex.data));
  console.log('     (' + f.split('/').pop() + ': ' + r.bytes + ' バイト, ' + r.pages + ' ページ)');
});

(async () => {
  for (const [name, fn] of asyncTests) {
    try { await fn(); passed++; console.log('ok   ' + name); }
    catch (e) { console.log('FAIL ' + name + '\n     ' + (e.stack || e)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));
})();
