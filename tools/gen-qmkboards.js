#!/usr/bin/env node
/*
 * QMK のキーボードの配線の一覧 (app/js/qmkboards.js) を作る。
 * VIA → Vial 変換の画面で、USB ID や名前からピンを探すのに使う (ブラウザ版・QMK が無い PC でも使えるように内蔵)。
 *
 *   node tools/gen-qmkboards.js <qmk_firmware> [<vial-qmk>] > app/js/qmkboards.js
 *
 * このアプリで変換できるキーボード (ATmega32U4 / RP2040、行×列のマトリクス、分割でない) だけを入れる。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Conv = require('../app/js/converter.js');

const DEF_FILES = ['info.json', 'keyboard.json', 'config.h', 'rules.mk'];

function read(p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } }

/** ビルドできるキーボードのフォルダ: keyboard.json があるか、下にキーボードが無い rules.mk のフォルダ */
function keyboardDirs(dir, out) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return false; }
  let below = false;
  for (const e of ents) {
    if (!e.isDirectory() || e.name === 'keymaps' || e.name.startsWith('.') || e.name === 'kbmm') continue;
    if (keyboardDirs(path.join(dir, e.name), out)) below = true;
  }
  const names = ents.map((e) => e.name);
  if (names.includes('keyboard.json') || (!below && names.includes('rules.mk'))) { out.push(dir); return true; }
  return below;
}

function definitionFiles(kbRoot, dir) {
  const rel = path.relative(kbRoot, dir).split(path.sep);
  const files = [];
  for (let i = 1; i <= rel.length; i++) {
    const d = path.join(kbRoot, ...rel.slice(0, i));
    DEF_FILES.forEach((n) => {
      const t = read(path.join(d, n));
      if (t != null) files.push({ name: n, path: rel.slice(0, i).concat(n).join('/'), text: t });
    });
  }
  return files;
}

const hex = (v) => {
  const n = typeof v === 'number' ? v : parseInt(String(v || ''), 16);
  return isFinite(n) && n >= 0 && n <= 0xFFFF ? n.toString(16).toUpperCase().padStart(4, '0') : '';
};

const homes = process.argv.slice(2);
if (!homes.length) { console.error('usage: gen-qmkboards.js <qmk_firmware> [<vial-qmk>]'); process.exit(1); }
const byKey = new Map();
let total = 0, ok = 0;
homes.forEach((home) => {
  const kbRoot = path.join(home, 'keyboards');
  const dirs = [];
  fs.readdirSync(kbRoot, { withFileTypes: true }).forEach((e) => {
    if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'kbmm') keyboardDirs(path.join(kbRoot, e.name), dirs);
  });
  dirs.forEach((dir) => {
    total++;
    const kb = path.relative(kbRoot, dir).split(path.sep).join('/');
    let p;
    try { p = Conv.parseQmkDefinition(definitionFiles(kbRoot, dir)); } catch (e) { return; }
    if (p.problems.length) return;
    const w = p.wiring;
    // 同じピンを行と列の両方で使うものなど、このアプリでビルドできないものは入れない
    if (Conv.checkWiring(w, { rows: w.rows.length, cols: w.cols.length, keys: [] }).length) return;
    const e = { k: kb, n: String(p.name || '').trim(), m: String(p.manufacturer || '').trim(), v: hex(p.vid), p: hex(p.pid), t: w.target, r: w.rows.join(' '), c: w.cols.join(' ') };
    if (w.diode === 'ROW2COL') e.d = 'R';
    const key = kb + '|' + e.r + '|' + e.c + '|' + (e.d || '') + '|' + e.t;
    if (byKey.has(key)) return;           // 先に読んだ (qmk_firmware の) ものを使う
    ok++;
    byKey.set(key, e);
  });
});
const list = Array.from(byKey.values()).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
const fields = ['k', 'n', 'm', 'v', 'p', 't', 'r', 'c', 'd'];
// 配列の配列にして小さくする (フィールドの順は fields)
const rows = list.map((e) => fields.map((f) => e[f] || ''));
rows.forEach((r) => { while (r.length && r[r.length - 1] === '') r.pop(); });
process.stdout.write('/* QMK Firmware (https://github.com/qmk/qmk_firmware) と vial-qmk の keyboards から生成した、\n' +
  ' * このアプリで変換できるキーボードの配線の一覧 (tools/gen-qmkboards.js で作る。手で編集しない)。\n' +
  ' * k: keyboards のフォルダ, n: 名前, m: メーカー, v / p: USB の VID / PID, t: マイコン, r / c: 行 / 列のピン, d: R = ROW2COL */\n' +
  '(function (root) {\n  root.QmkBoards = { fields: ' + JSON.stringify(fields) + ', list: [\n' +
  rows.map((r) => '    ' + JSON.stringify(r)).join(',\n') + '\n  ] };\n' +
  "  if (typeof module !== 'undefined' && module.exports) module.exports = root.QmkBoards;\n" +
  "})(typeof window !== 'undefined' ? window : globalThis);\n");
console.error('keyboards: ' + total + ', usable: ' + ok + ', written: ' + list.length);
