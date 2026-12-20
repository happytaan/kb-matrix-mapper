/* KB Matrix Mapper – QMK のサブモジュール (lib/lufa などの部品) を調べるための関数 */
'use strict';
const fs = require('fs');
const path = require('path');

const exists = (p) => { try { fs.accessSync(p); return true; } catch (e) { return false; } };

// ビルドに使わないサブモジュール (テスト用、画面表示用)。無くてもダウンロードし直さない
const OPTIONAL_SUBMODULES = ['lib/googletest', 'lib/lvgl'];

/** .gitmodules に書かれたサブモジュールの一覧 ({ name, path }) */
function listSubmodules(home) {
  let text;
  try { text = fs.readFileSync(path.join(home, '.gitmodules'), 'utf8'); } catch (e) { return []; }
  const list = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    let m = /^\s*\[submodule\s+"(.+)"\s*\]\s*$/.exec(line);
    if (m) { cur = { name: m[1], path: '' }; list.push(cur); continue; }
    m = /^\s*path\s*=\s*(.+?)\s*$/.exec(line);
    if (m && cur) cur.path = m[1].replace(/\\/g, '/');
  }
  return list.filter((s) => s.path);
}

/**
 * 部品のファイルが無い: フォルダが無い、または中身が ".git" (git の管理用ファイル) と、
 * 入れ子になった別の部品のフォルダ (lib/chibios-contrib/ext/mcux-sdk など) だけ。
 */
function isEmptyDir(dir, depth) {
  depth = depth || 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return true; }
  for (const d of entries) {
    if (d.name === '.git') continue;
    if (!d.isDirectory()) return false;
    const sub = path.join(dir, d.name);
    if (exists(path.join(sub, '.git'))) continue;          // 入れ子の部品 (それ自体は別に数える)
    if (depth >= 6 || !isEmptyDir(sub, depth + 1)) return false;
  }
  return true;
}

/**
 * qmk_firmware のサブモジュール (lib/lufa、lib/chibios など。別のリポジトリから取得する部品) のうち、
 * 中身がないもの。git clone で --recursive を付けなかった、取得が途中で止まった、などで起こる。
 * 足りないと "lib/lufa/LUFA/makefile: No such file or directory" でビルドが失敗する。
 */
function missingSubmodules(home, only) {
  return listSubmodules(home)
    .filter((s) => (only ? only.indexOf(s.path) >= 0 : OPTIONAL_SUBMODULES.indexOf(s.path) < 0) && isEmptyDir(path.join(home, s.path)))
    .map((s) => s.path);
}

/**
 * ビルドに使うサブモジュール。arch: 'avr' (Pro Micro など ATmega32U4) か 'arm' (RP2040 など)。
 * AVR は LUFA (USB) と printf だけ。ARM は ChibiOS と RP2040 用の部品も使う (USB の定義に LUFA も使う)。
 */
function requiredSubmodules(home, arch) {
  const need = arch === 'avr'
    ? ['lib/lufa', 'lib/printf']
    : ['lib/chibios', 'lib/chibios-contrib', 'lib/pico-sdk', 'lib/lufa', 'lib/printf'];
  const listed = listSubmodules(home).map((s) => s.path);
  return need.filter((p) => listed.indexOf(p) >= 0);
}

/** QMK のフォルダ (qmk_firmware や vial-qmk) か */
function isQmkTree(dir) {
  return !!dir && exists(path.join(dir, 'keyboards')) && exists(path.join(dir, 'quantum'));
}

/** Vial 用の QMK (vial-qmk) か */
function isVialQmk(dir) {
  return isQmkTree(dir) && exists(path.join(dir, 'quantum', 'vial.c'));
}

/** git で一部だけダウンロードした (履歴を省いた) フォルダか */
function isShallow(dir) {
  return exists(path.join(dir, '.git', 'shallow'));
}

/**
 * 部品のダウンロード中のログを読みやすくする:
 * git の進み具合 (何度も書き換わる行) は "done" の行だけ残し、QMK MSYS の毎回のあいさつ文は省く。
 */
function submoduleLogFilter() {
  let rest = '';
  let cr = false;     // 前の塊が "\r" で終わった (続く "\n" は同じ改行)
  let banner = 0;
  const keep = (l) => {
    if (banner) {
      banner = /to hide this message/.test(l) || banner > 12 ? 0 : banner + 1;
      return false;
    }
    if (/^Welcome to QMK MSYS!/.test(l)) { banner = 1; return false; }
    return !/\d+%/.test(l) || /done/.test(l);
  };
  const lines = (parts) => parts.filter(keep).map((l) => l + '\n').join('');
  const f = (t) => {
    t = String(t || '');
    if (cr && t[0] === '\n') t = t.slice(1);
    if (t) cr = t[t.length - 1] === '\r';
    const parts = (rest + t).split(/\r\n|\r|\n/);
    rest = parts.pop();
    return lines(parts);
  };
  f.flush = () => { const r = rest; rest = ''; return r ? lines([r]) : ''; };
  return f;
}

/** git の管理用フォルダ (.git/modules/<部品>) の場所。qmk_firmware/.git がフォルダの場合だけ */
function moduleGitDir(home, name) {
  const base = path.join(home, '.git', 'modules');
  try { if (!fs.statSync(path.join(home, '.git')).isDirectory()) return ''; } catch (e) { return ''; }
  const dir = path.resolve(base, name);
  return dir.startsWith(path.resolve(base) + path.sep) ? dir : '';
}

module.exports = {
  OPTIONAL_SUBMODULES, listSubmodules, isEmptyDir, missingSubmodules, requiredSubmodules, isQmkTree, isVialQmk, isShallow,
  submoduleLogFilter, moduleGitDir,
};
