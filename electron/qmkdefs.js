/* デスクトップ版: qmk_firmware / vial-qmk の keyboards から、USB の VID / PID が合うキーボードの定義を探す */
'use strict';

const fs = require('fs');
const path = require('path');

const DEF_FILES = ['info.json', 'keyboard.json', 'config.h', 'rules.mk'];

function normHex(v) {
  if (v == null || v === '') return '';
  const n = typeof v === 'number' ? v : parseInt(String(v), 16);
  return isFinite(n) && n >= 0 && n <= 0xFFFF ? '0x' + n.toString(16).toUpperCase().padStart(4, '0') : '';
}

async function readJson(file) {
  try { return JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch (e) { return null; }
}

/** keyboards の下の info.json / keyboard.json を全部たどる (keymaps は見ない) */
async function walk(dir, out, depth) {
  let ents;
  try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'keymaps' || depth > 6) continue;
      await walk(p, out, depth + 1);
    } else if (e.name === 'info.json' || e.name === 'keyboard.json') {
      out.push(p);
    }
  }
}

function isKeyboardDir(dir) {
  return fs.existsSync(path.join(dir, 'keyboard.json')) || fs.existsSync(path.join(dir, 'rules.mk'));
}

/** VID / PID が書かれたフォルダから、ビルドできるキーボード (リビジョンを含む) を選ぶ */
function keyboardsUnder(dir) {
  if (fs.existsSync(path.join(dir, 'keyboard.json'))) return [dir];
  const found = [];
  const scan = (d, depth) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    ents.forEach((e) => {
      if (!e.isDirectory() || e.name === 'keymaps' || e.name.startsWith('.')) return;
      const p = path.join(d, e.name);
      if (fs.existsSync(path.join(p, 'keyboard.json'))) found.push(p);
      else if (depth < 2) scan(p, depth + 1);
    });
  };
  scan(dir, 0);
  if (found.length) return found;
  return isKeyboardDir(dir) ? [dir] : [];
}

/** keyboards/a から keyboards/a/b/c までの定義ファイル (浅い順) */
function definitionFiles(kbRoot, dir) {
  const rel = path.relative(kbRoot, dir).split(path.sep);
  const files = [];
  for (let i = 1; i <= rel.length; i++) {
    const d = path.join(kbRoot, ...rel.slice(0, i));
    DEF_FILES.forEach((n) => {
      const p = path.join(d, n);
      try { files.push({ name: n, path: rel.slice(0, i).concat(n).join('/'), text: fs.readFileSync(p, 'utf8') }); } catch (e) { /* なし */ }
    });
  }
  return files;
}

/** キーマップ (via → vial → default の順。キーボードのフォルダから上へ探す) */
function keymapFile(kbRoot, dir) {
  const rel = path.relative(kbRoot, dir).split(path.sep);
  for (const km of ['via', 'vial', 'default']) {
    for (let i = rel.length; i >= 1; i--) {
      const d = path.join(kbRoot, ...rel.slice(0, i), 'keymaps', km);
      for (const f of ['keymap.c', 'keymap.json']) {
        const p = path.join(d, f);
        try { return { keymap: km, name: f, text: fs.readFileSync(p, 'utf8') }; } catch (e) { /* なし */ }
      }
    }
  }
  return null;
}

/**
 * homes: [{ home, label }] (qmk_firmware や vial-qmk のフォルダ)。vid / pid: '0x4B42' など
 * 結果: [{ kb, label, home, files, keymap, own }] (own = このアプリで作ったもの: keyboards/kbmm/...)
 */
// keyboards の VID / PID の一覧 (フォルダごと。2 回目からはこれを使う。このアプリで作ったもの (kbmm) は毎回読み直す)
const indexCache = new Map();

async function usbIndex(kbRoot) {
  let idx = indexCache.get(kbRoot);
  if (!idx) {
    const list = [];
    await walk(kbRoot, list, 0);
    idx = [];
    for (const f of list) {
      if (f.startsWith(path.join(kbRoot, 'kbmm') + path.sep)) continue;
      const j = await readJson(f);
      const usb = j && j.usb;
      if (usb && usb.vid && usb.pid) idx.push({ dir: path.dirname(f), vid: normHex(usb.vid), pid: normHex(usb.pid) });
    }
    indexCache.set(kbRoot, idx);
  }
  const own = [];
  await walk(path.join(kbRoot, 'kbmm'), own, 0);
  const ownIdx = [];
  for (const f of own) {
    const j = await readJson(f);
    const usb = j && j.usb;
    if (usb) ownIdx.push({ dir: path.dirname(f), vid: normHex(usb.vid), pid: normHex(usb.pid) });
  }
  return ownIdx.concat(idx);
}

async function findDefinitions(homes, vid, pid, limit) {
  vid = normHex(vid); pid = normHex(pid);
  const out = [];
  const seen = new Set();
  for (const h of homes) {
    if (!h || !h.home) continue;
    const kbRoot = path.join(h.home, 'keyboards');
    if (!fs.existsSync(kbRoot)) continue;
    const dirs = new Set();
    (await usbIndex(kbRoot)).forEach((e) => { if (e.vid === vid && e.pid === pid) dirs.add(e.dir); });
    for (const d of dirs) {
      for (const kbDir of keyboardsUnder(d)) {
        const kb = path.relative(kbRoot, kbDir).split(path.sep).join('/');
        const key = h.label + ':' + kb;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          kb: kb, label: h.label, home: h.home, own: kb.startsWith('kbmm/'),
          files: definitionFiles(kbRoot, kbDir), keymap: keymapFile(kbRoot, kbDir),
          mtime: (() => { try { return fs.statSync(kbDir).mtimeMs; } catch (e) { return 0; } })(),
        });
      }
    }
  }
  // このアプリで作ったもの → 新しいもの の順
  out.sort((a, b) => (b.own - a.own) || (b.mtime - a.mtime));
  return out.slice(0, limit || 60);
}

module.exports = { findDefinitions, normHex };
