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
  assert.deepStrictEqual(inf.cols, [3, 5]);
  assert.deepStrictEqual(inf.pos[1], [0, 1]);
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

console.log('\n' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));
