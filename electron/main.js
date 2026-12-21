/* KB Matrix Mapper – デスクトップ版 (Electron) のメインプロセス */
'use strict';

const { app, BrowserWindow, ipcMain, Menu, dialog, shell } = require('electron');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_URL = 'https://github.com/happytaan/kb-matrix-mapper';
const ROOT = path.join(__dirname, '..');
const UsbIds = require(path.join(ROOT, 'app', 'js', 'usbids.js'));
const { findDefinitions } = require('./qmkdefs');
const {
  listSubmodules, isEmptyDir, missingSubmodules, requiredSubmodules, isQmkTree, isVialQmk, isShallow, submoduleLogFilter, moduleGitDir,
} = require('./submodules');

let win = null;
let pendingPortCallback = null;
let lastPortList = [];
// 書き込み時: ブートローダーのポートが現れたら自動で選ぶ
let autoBoot = null;        // { opts: {exclude, known}, until, chosen }
let pendingAuto = null;     // { callback, timer }
let autoCancelled = false;
let listMode = null;        // ポート一覧の取得中: { list }
let lastAutoList = '';
let pendingHidCallback = null;   // navigator.hid.requestDevice() の選択待ち
let hidList = [];
let unloadReason = null;    // 'close' | 'reload' (保存の確認で使う)
let lastSaveDir = null;     // プロジェクトを最後に保存したフォルダ

function portInfo(p) {
  return {
    portId: p.portId,
    portName: p.portName || '',
    displayName: p.displayName || '',
    vendorId: p.vendorId || '',
    productId: p.productId || '',
    serialNumber: p.serialNumber || '',
  };
}

/** 書き込み先のブートローダーを一覧から選ぶ (なければ null) */
function pickAutoBoot(list) {
  if (!autoBoot) return null;
  if (process.env.KBMM_TEST_ANYPORT) return list[0] || null;   // テスト用 (実機のブートローダーがない環境)
  return UsbIds.pickBootPort(list, autoBoot.opts);
}

function autoLog(text) { send('serial:log', text); }

function finishAuto(portId) {
  if (!pendingAuto) return;
  clearTimeout(pendingAuto.timer);
  const cb = pendingAuto.callback;
  pendingAuto = null;
  cb(portId || '');
}

function chooseAuto(port, callback) {
  autoBoot.chosen = portInfo(port);
  autoLog('ブートローダーを選びました: ' + UsbIds.describe(port));
  callback(port.portId);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function firmwareDir() {
  return app.isPackaged ? path.join(process.resourcesPath, 'firmware') : path.join(ROOT, 'firmware');
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// ------------------------------------------------------------ ウィンドウ
function createWindow() {
  win = new BrowserWindow({
    width: 1520,
    height: 960,
    minWidth: 1180,
    minHeight: 720,
    title: 'KB Matrix Mapper',
    icon: path.join(ROOT, 'build', 'icon.png'),
    backgroundColor: '#0b0f17',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,   // スペルチェック辞書のダウンロード (外部通信) をしない
    },
  });

  const ses = win.webContents.session;

  // navigator.serial.requestPort() が呼ばれたとき: 画面側のポート選択ダイアログに一覧を渡す
  ses.on('select-serial-port', (event, portList, webContents, callback) => {
    event.preventDefault();
    if (listMode) {
      // ポートの一覧だけを取得する (何も選ばない)
      listMode.list = portList.map(portInfo);
      callback('');
      return;
    }
    if (autoBoot) {
      // 書き込み中: ブートローダーのポートを待って自動で選ぶ (画面には一覧を出さない)
      finishAuto('');
      const desc = portList.map(UsbIds.describe).join(', ') || 'なし';
      if (desc !== lastAutoList) { lastAutoList = desc; autoLog('ポート: ' + desc); }
      const found = pickAutoBoot(portList);
      if (found) { chooseAuto(found, callback); return; }
      const left = Math.max(0, autoBoot.until - Date.now());
      pendingAuto = { callback: callback, timer: setTimeout(() => finishAuto(''), left) };
      return;
    }
    if (pendingPortCallback) pendingPortCallback('');
    pendingPortCallback = callback;
    lastPortList = portList.map(portInfo);
    webContents.send('serial:ports', lastPortList);
  });
  ses.on('serial-port-added', (event, port) => {
    if (pendingAuto && autoBoot) {
      autoLog('ポートが現れました: ' + UsbIds.describe(port));
      if (pickAutoBoot([port])) {
        const cb = pendingAuto.callback;
        clearTimeout(pendingAuto.timer);
        pendingAuto = null;
        chooseAuto(port, cb);
      }
      return;
    }
    if (!pendingPortCallback) return;
    lastPortList = lastPortList.filter((p) => p.portId !== port.portId).concat([portInfo(port)]);
    send('serial:ports', lastPortList);
  });
  ses.on('serial-port-removed', (event, port) => {
    if (pendingAuto && autoBoot) autoLog('ポートが消えました: ' + UsbIds.describe(port));
    if (!pendingPortCallback) return;
    lastPortList = lastPortList.filter((p) => p.portId !== port.portId);
    send('serial:ports', lastPortList);
  });

  // navigator.hid.requestDevice() (VIA 対応の QMK キーボードの接続): 一覧を画面に渡して選んでもらう
  const hidInfo = (d) => ({ deviceId: d.deviceId, name: d.name || '', vendorId: d.vendorId, productId: d.productId, serialNumber: d.serialNumber || '' });
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    if (pendingHidCallback) pendingHidCallback('');
    pendingHidCallback = callback;
    hidList = (details.deviceList || []).map(hidInfo);
    send('hid:devices', hidList);
  });
  ses.on('hid-device-added', (event, details) => {
    if (!pendingHidCallback || !details.device) return;
    hidList = hidList.filter((d) => d.deviceId !== details.device.deviceId).concat([hidInfo(details.device)]);
    send('hid:devices', hidList);
  });
  ses.on('hid-device-removed', (event, details) => {
    if (!pendingHidCallback || !details.device) return;
    hidList = hidList.filter((d) => d.deviceId !== details.device.deviceId);
    send('hid:devices', hidList);
  });

  const allowed = new Set(['serial', 'hid', 'clipboard-sanitized-write', 'fileSystem']);
  ses.setPermissionCheckHandler((wc, permission) => allowed.has(permission));
  ses.setPermissionRequestHandler((wc, permission, cb) => cb(allowed.has(permission)));
  // シリアルポートの使用許可。この画面 (アプリ同梱の file://) にだけ許可する。
  // ※ ここで false を返すと、ポート選択ダイアログで選んだポートでも開けなくなる
  //   (Windows では選んだポートの情報に VID/PID が含まれないため、以前は判定に失敗していた)。
  //   どのポートに自動接続するかは画面側で KBProbe と通信できたボードだけに絞っている。
  ses.setDevicePermissionHandler((details) =>
    (details.deviceType === 'serial' || details.deviceType === 'hid') && String(details.origin || '').startsWith('file://'));

  // 外部リンクは既定のブラウザで開く
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); }
  });

  // 閉じる / 再読み込みの前: 保存していない作業があれば確認する (画面側の beforeunload が知らせてくる)
  win.on('close', () => {
    unloadReason = 'close';
    ses.flushStorageData();   // 自動保存 (localStorage) を確実にディスクへ書く
  });
  win.webContents.on('will-prevent-unload', (event) => {
    const reload = unloadReason === 'reload';
    unloadReason = null;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: 'KB Matrix Mapper',
      message: '保存していない作業があります',
      detail: 'キーの配置・ピン・キーコードの変更を、まだプロジェクトのファイル (.kbmm.json) に保存していません。\n' +
        (reload ? '再読み込み' : '閉じる') + '前に保存しますか？\n\n' +
        '保存しなくても、次に開いたときに「ファイル → 前回の作業を開く」で戻せます。',
      buttons: ['保存する', reload ? '保存せずに再読み込み' : '保存せずに閉じる', 'キャンセル'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (choice === 1) { event.preventDefault(); return; }          // そのまま閉じる
    if (choice === 0) send('app:save-request', reload ? 'reload' : 'close');
    // キャンセル: 何もしない (閉じない)
  });

  win.loadFile(path.join(ROOT, 'app', 'index.html'));
  win.on('closed', () => { win = null; });
}

// プロジェクトの保存 (保存できたかどうかを画面に返す)
ipcMain.handle('file:save', async (event, { name, content }) => {
  const safe = path.basename(String(name || 'keyboard.kbmm.json'));
  const r = await dialog.showSaveDialog(win, {
    title: 'プロジェクトを保存',
    defaultPath: path.join(lastSaveDir || app.getPath('documents'), safe),
    filters: [{ name: 'KB Matrix Mapper プロジェクト', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return { saved: false };
  fs.writeFileSync(r.filePath, String(content));
  lastSaveDir = path.dirname(r.filePath);
  return { saved: true, path: r.filePath };
});

ipcMain.on('hid:choose', (event, deviceId) => {
  if (!pendingHidCallback) return;
  const chosen = hidList.find((d) => d.deviceId === deviceId);
  pendingHidCallback(chosen ? chosen.deviceId : '');
  pendingHidCallback = null;
});

// VIA の JSON から Vial を作るとき: qmk_firmware / vial-qmk から VID / PID が合うキーボードの定義を探す
ipcMain.handle('qmk:find-defs', async (event, { vid, pid }) => {
  const info = await qmkInfo({});
  if (!info.found && !fs.existsSync(path.join(os.homedir(), 'vial-qmk'))) return { ok: false, error: 'QMK CLI が見つかりません', list: [] };
  const homes = [];
  if (info.qmkHome) homes.push({ home: info.qmkHome, label: info.vial ? 'vial-qmk' : 'qmk_firmware' });
  const vh = info.vialHome || (fs.existsSync(path.join(os.homedir(), 'vial-qmk', 'keyboards')) ? path.join(os.homedir(), 'vial-qmk') : '');
  if (vh && vh !== info.qmkHome) homes.push({ home: vh, label: 'vial-qmk' });
  if (!homes.length) return { ok: false, error: 'qmk_firmware の場所が分かりません ("qmk setup" を実行してください)', list: [] };
  try {
    return { ok: true, homes: homes.map((h) => h.home), list: await findDefinitions(homes, vid, pid) };
  } catch (e) {
    return { ok: false, error: e.message, list: [] };
  }
});

ipcMain.on('serial:choose', (event, portId) => {
  if (!pendingPortCallback) return;
  const chosen = lastPortList.find((p) => p.portId === portId);
  pendingPortCallback(chosen ? chosen.portId : '');
  pendingPortCallback = null;
});

// requestPort() はユーザー操作の中でしか呼べないため、userGesture 付きで画面側の関数を呼び出す
function requestPortInPage() {
  return win.webContents.executeJavaScript('window.__kbmmRequestBootPort ? window.__kbmmRequestBootPort() : false', true)
    .then((r) => !!r, () => false);
}

// 今あるシリアルポートの一覧 (書き込み前の記録とログ用)
ipcMain.handle('serial:list', async (event) => {
  if (!win || event.sender !== win.webContents || autoBoot || listMode) return [];
  listMode = { list: [] };
  try {
    await requestPortInPage();
    return listMode.list;
  } finally {
    listMode = null;
  }
});

// ブートローダーのポートが現れたら自動で選んで navigator.serial.requestPort() を完了させる。
// 取りこぼしがないよう、数秒ごとに一覧を取り直す (そのたびに select-serial-port で全ポートが渡される)。
ipcMain.handle('serial:request-bootloader', async (event, opts) => {
  if (!win || event.sender !== win.webContents) return { ok: false };
  opts = opts || {};
  finishAuto('');
  autoCancelled = false;
  lastAutoList = '';
  const deadline = Date.now() + Math.min(Math.max(opts.timeoutMs || 30000, 1000), 180000);
  const pickOpts = {
    exclude: (opts.exclude || []).map(String),
    known: (opts.known || []).map(String),
  };
  try {
    while (!autoCancelled && Date.now() < deadline) {
      autoBoot = { opts: pickOpts, until: Math.min(deadline, Date.now() + 3000), chosen: null };
      const ok = await requestPortInPage();
      const chosen = autoBoot && autoBoot.chosen;
      autoBoot = null;
      finishAuto('');
      if (ok) return { ok: true, port: chosen };
      if (chosen) return { ok: false, error: 'ポートを選びましたが requestPort が完了しませんでした', port: chosen };
      await sleep(150);
    }
    return { ok: false, cancelled: autoCancelled };
  } finally {
    autoBoot = null;
    finishAuto('');
  }
});
ipcMain.on('serial:cancel-bootloader', () => { autoCancelled = true; finishAuto(''); });

ipcMain.handle('app:open-firmware', async () => (await shell.openPath(firmwareDir())) || '');
ipcMain.handle('app:info', () => ({ version: app.getVersion(), repoUrl: REPO_URL, platform: process.platform }));

// ------------------------------------------------------------ 同梱の KBProbe
const PREBUILT = () => path.join(firmwareDir(), 'prebuilt');

ipcMain.handle('fw:bundled', () => {
  try {
    return fs.readdirSync(PREBUILT()).filter((n) => /\.(hex|uf2)$/i.test(n));
  } catch (e) { return []; }
});

ipcMain.handle('fw:read', (event, name) => {
  if (!/^[\w.-]+\.(hex|uf2)$/i.test(name)) throw new Error('不正なファイル名です');
  return new Uint8Array(fs.readFileSync(path.join(PREBUILT(), name)));
});

// ------------------------------------------------------------ RP2040 (UF2) の書き込み
function uf2Roots() {
  const roots = [];
  const user = os.userInfo().username;
  if (process.platform === 'win32') {
    for (let c = 68; c <= 90; c++) roots.push(String.fromCharCode(c) + ':\\');   // D:〜Z:
  } else {
    const dirs = process.platform === 'darwin'
      ? ['/Volumes']
      : ['/media/' + user, '/run/media/' + user, '/media', '/mnt'];
    for (const d of dirs) {
      try { fs.readdirSync(d).forEach((n) => roots.push(path.join(d, n))); } catch (e) { /* なし */ }
    }
  }
  return roots;
}

function findUf2Drives() {
  const found = [];
  for (const r of uf2Roots()) {
    try {
      const info = fs.readFileSync(path.join(r, 'INFO_UF2.TXT'), 'utf8');
      found.push({ path: r, info: info.slice(0, 300) });
    } catch (e) { /* UF2 ドライブではない */ }
  }
  return found;
}

ipcMain.handle('uf2:drives', () => findUf2Drives());

let uf2Cancel = false;
ipcMain.on('uf2:cancel', () => { uf2Cancel = true; });

ipcMain.handle('uf2:write', async (event, { data, timeoutMs }) => {
  const until = Date.now() + (timeoutMs || 30000);
  uf2Cancel = false;
  while (Date.now() < until) {
    if (uf2Cancel) return { ok: false, error: 'cancel' };
    const drives = findUf2Drives();
    if (drives.length) {
      const drive = drives[0];
      const file = path.join(drive.path, 'firmware.uf2');
      try {
        fs.writeFileSync(file, Buffer.from(data));
      } catch (e) {
        // 書き込み直後にボードが再起動してドライブが消えると、エラーになることがある
        if (fs.existsSync(drive.path)) return { ok: false, error: e.message, drive: drive.path };
      }
      return { ok: true, drive: drive.path };
    }
    await sleep(500);
  }
  return { ok: false, error: 'timeout' };
});

// ------------------------------------------------------------ QMK CLI でのビルド
const exists = (p) => { try { fs.accessSync(p); return true; } catch (e) { return false; } };

function extraPath() {
  const home = os.homedir();
  return ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local', 'bin'), '/usr/bin', '/bin'];
}

function findQmk() {
  if (process.platform === 'win32') {
    for (const root of ['C:\\QMK_MSYS', path.join(os.homedir(), 'QMK_MSYS')]) {
      const bash = path.join(root, 'usr', 'bin', 'bash.exe');
      if (exists(bash)) return { kind: 'msys', bash: bash, label: root };
    }
    for (const d of (process.env.PATH || '').split(';')) {
      const p = path.join(d, 'qmk.exe');
      if (d && exists(p)) return { kind: 'exe', cmd: p, label: p };
    }
    return null;
  }
  const dirs = (process.env.PATH || '').split(':').concat(extraPath());
  for (const d of dirs) {
    const p = path.join(d, 'qmk');
    if (d && exists(p)) return { kind: 'exe', cmd: p, label: p };
  }
  return null;
}

function quote(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

/**
 * qmk や git を、QMK CLI と同じ環境で実行する (Windows の QMK MSYS では bash 経由)。
 * argv[0] は 'qmk' か 'git'。
 */
function runCmd(q, argv, cwd, onData) {
  return new Promise((resolve) => {
    let child;
    const env = Object.assign({}, process.env);
    if (process.platform !== 'win32') env.PATH = [env.PATH || ''].concat(extraPath()).join(':');
    env.GIT_TERMINAL_PROMPT = '0';     // パスワードの入力待ちで止まらないように
    if (q.kind === 'msys') {
      env.MSYSTEM = 'MINGW64';
      env.CHERE_INVOKING = '1';
      child = spawn(q.bash, ['-lc', argv.map(quote).join(' ')], { cwd: cwd, env: env, windowsHide: true });
    } else {
      child = spawn(argv[0] === 'qmk' ? q.cmd : argv[0], argv.slice(1), { cwd: cwd, env: env, windowsHide: true });
    }
    let out = '';
    // 色付けの制御文字を取り除いて渡す (途中で切れた制御文字や、途中で切れた日本語の文字は次と合わせる)
    const reader = () => {
      const dec = new StringDecoder('utf8');
      let carry = '';
      return (b) => {
        let t = carry + dec.write(b);
        const m = /\x1b(\[[0-9;]*)?$/.exec(t);
        carry = m ? m[0] : '';
        if (m) t = t.slice(0, m.index);
        t = stripAnsi(t);
        out += t;
        if (onData && t) onData(t);
      };
    };
    child.stdout.on('data', reader());
    child.stderr.on('data', reader());
    child.on('error', (e) => resolve({ code: -1, out: out + '\n' + argv[0] + ': ' + e.message }));
    child.on('close', (code) => resolve({ code: code, out: out }));
  });
}

const runQmk = (q, args, cwd, onData) => runCmd(q, ['qmk'].concat(args), cwd, onData);

function toNativePath(p) {
  p = String(p || '').trim();
  const m = /^\/([a-zA-Z])\/(.*)$/.exec(p);           // MSYS 形式 /c/Users/... → C:/Users/...
  if (process.platform === 'win32' && m) return m[1].toUpperCase() + ':/' + m[2];
  return p;
}

const stripAnsi = (t) => String(t || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

/** qmk_firmware の場所 ("qmk env" の QMK_HOME、古い CLI は "qmk config user.qmk_home") */
async function findQmkHome(q) {
  const env = stripAnsi((await runQmk(q, ['env'], os.homedir())).out);
  let m = /^QMK_HOME="?([^"\r\n]*)"?\s*$/m.exec(env);
  if (m && m[1].trim()) return toNativePath(m[1]);
  const conf = stripAnsi((await runQmk(q, ['config', 'user.qmk_home'], os.homedir())).out);
  // 例: user.qmk_home=/home/me/qmk_firmware (config)
  m = /user\.qmk_home\s*=\s*(.*?)\s*(?:\((?:config|default|env|cli|arg)[^)]*\))?\s*$/m.exec(conf);
  return m && m[1] && m[1] !== 'None' ? toNativePath(m[1]) : '';
}

const VIAL_QMK_URL = 'https://github.com/vial-kb/vial-qmk.git';

/** vial-qmk を探す場所 (ホームフォルダと、qmk_firmware の隣) */
function vialCandidates(qmkHome) {
  const list = [path.join(os.homedir(), 'vial-qmk')];
  if (qmkHome) list.push(path.join(path.dirname(qmkHome), 'vial-qmk'));
  return list;
}

/** opts.arch ('avr' / 'arm') を渡すと、そのマイコンのビルドに使う部品だけを調べる */
async function qmkInfo(opts) {
  const arch = opts && (opts.arch === 'avr' || opts.arch === 'arm') ? opts.arch : '';
  const q = findQmk();
  if (!q) return { found: false };
  const home = await findQmkHome(q);
  const ok = isQmkTree(home);
  const vialIsHome = ok && isVialQmk(home);
  const vialHome = vialIsHome ? home : ok ? (vialCandidates(home).find(isVialQmk) || '') : '';
  const need = (h) => (arch ? requiredSubmodules(h, arch) : undefined);
  return {
    found: true,
    label: q.label,
    qmkHome: ok ? home : '',
    vial: vialIsHome,
    vialHome: vialHome,
    vialDest: path.join(os.homedir(), 'vial-qmk'),
    missing: ok ? missingSubmodules(home, need(home)) : [],
    vialMissing: vialHome && !vialIsHome ? missingSubmodules(vialHome, need(vialHome)) : [],
    error: ok ? '' : 'qmk_firmware の場所が設定されていません。ターミナルで "qmk setup" を実行してください。',
  };
}

/** コマンドを実行して、出力を読みやすくしてログに出す。outs に出力を集める */
async function runLogged(q, argv, cwd, outs) {
  send('qmk:log', '$ ' + argv.join(' ') + '\n');
  const filter = submoduleLogFilter();
  const r = await runCmd(q, argv, cwd, (t) => { const f = filter(t); if (f) send('qmk:log', f); });
  const f = filter.flush();
  if (f) send('qmk:log', f);
  if (outs) outs.push(r.out);
  return r;
}

const gitArgs = (args) => ['git', '-c', 'core.longpaths=true'].concat(args);

/**
 * Vial 用の QMK (vial-qmk) を dest にダウンロードする。
 * 履歴を省いて (--depth 1) 取得し、部品 (サブモジュール) はビルドの前に必要なものだけ取得する。
 */
async function setupVial(q, dest) {
  send('qmk:status', 'vial');
  send('qmk:log', 'Vial 用の QMK (vial-qmk) をダウンロードします (初回だけ、数分かかります)。\n場所: ' + dest + '\n');
  let entries = null;
  try { entries = fs.readdirSync(dest); } catch (e) { /* まだ無い */ }
  if (entries && entries.length) {
    return {
      ok: false,
      error: dest + ' に別のフォルダがあるため、vial-qmk をダウンロードできません。',
      reasons: ['フォルダの名前を変えるか、vial-qmk を別の場所に用意して "qmk config user.qmk_home=<vial-qmk の場所>" を実行してください。'],
    };
  }
  const outs = [];
  await runLogged(q, gitArgs(['clone', '--depth', '1', '--progress', VIAL_QMK_URL, path.basename(dest)]), path.dirname(dest), outs);
  if (!isVialQmk(dest)) {
    // 途中で止まったときは、次にやり直せるように、ここで作ったフォルダを消しておく
    try { fs.rmSync(dest, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { outs.push('error: ' + dest + ' を消せません: ' + e.message); }
    return {
      ok: false,
      error: 'vial-qmk をダウンロードできませんでした。',
      reasons: qmkErrors(outs.join('\n')).concat([
        'インターネットにつながっているか確認してください。',
        'ターミナル (Windows は QMK MSYS) でホームフォルダに移動して "git clone --depth 1 ' + VIAL_QMK_URL + '" を実行してから、もう一度ビルドしてください。',
      ]),
    };
  }
  send('qmk:log', 'vial-qmk をダウンロードしました。\n');
  return { ok: true, home: dest };
}

/**
 * 足りないサブモジュールを取得する。
 *  1. "qmk git-submodule" (qmk setup と同じ処理)
 *  2. それでも空なら、部品のファイルを取り出し直す (git submodule update --force)。
 *     部品の中身だけが消えていると、git は「取得済み」と判断して 1. では何もしないため。
 *  3. それでも空なら、その部品のダウンロード済みのデータを消して、取り直す。
 */
async function fetchSubmodules(q, home, missing) {
  send('qmk:status', 'submodule');
  send('qmk:log', 'QMK の部品が足りません: ' + missing.join(', ') + '\n' +
    '自動でダウンロードします (初回は数分かかります)。\n');
  if (!exists(path.join(home, '.git'))) {
    return {
      ok: false,
      error: 'QMK の部品 (' + missing.join(', ') + ') が足りません。qmk_firmware が git で取得されていないため、自動でダウンロードできません。',
      reasons: ['ターミナルで "qmk setup" を実行して qmk_firmware を取得し直してください (ZIP でダウンロードした qmk_firmware は使えません)。'],
    };
  }
  const outs = [];
  const step = (argv) => runLogged(q, argv, home, outs);
  const git = gitArgs;
  // 履歴を省いて取得したフォルダ (このアプリがダウンロードした vial-qmk など) は、部品も履歴を省いて取得する
  const shallow = isShallow(home);
  const depth = shallow ? ['--depth', '1'] : ['--recursive'];
  const left = () => missingSubmodules(home, missing);

  await step(git(['submodule', 'status', '--'].concat(missing)));    // 調査用に状態を残す
  if (shallow) await step(git(['submodule', 'update', '--init', '--progress'].concat(depth, ['--'], missing)));
  else await step(['qmk', 'git-submodule']);
  let still = left();

  if (still.length) {
    send('qmk:log', '\n部品のフォルダが空のままです (' + still.join(', ') + ')。部品のファイルを取り出し直します。\n');
    await step(git(['submodule', 'update', '--init', '--force', '--progress'].concat(depth, ['--'], still)));
    still = left();
  }

  if (still.length) {
    send('qmk:log', '\nまだ空のままです (' + still.join(', ') + ')。この部品のダウンロード済みのデータを消して、取り直します。\n');
    const names = {};
    for (const s of listSubmodules(home)) names[s.path] = s.name;
    for (const p of still) {
      await step(git(['submodule', 'deinit', '-f', '--', p]));
      const dir = path.join(home, p);
      if (isEmptyDir(dir)) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { outs.push('error: ' + p + ' を消せません: ' + e.message); } }
      const gd = moduleGitDir(home, names[p] || p);
      if (gd && exists(gd)) {
        send('qmk:log', '(.git/modules/' + (names[p] || p) + ' を消します)\n');
        try { fs.rmSync(gd, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { outs.push('error: ' + gd + ' を消せません: ' + e.message); }
      }
    }
    await step(git(['submodule', 'update', '--init', '--progress'].concat(depth, ['--'], still)));
    still = left();
  }

  if (still.length) {
    return {
      ok: false,
      error: 'QMK の部品 (' + still.join(', ') + ') をダウンロードできませんでした。',
      reasons: qmkErrors(outs.join('\n')).concat([
        'インターネットにつながっているか確認してください。',
        'ターミナル (Windows は QMK MSYS) で qmk_firmware のフォルダに移動して "git submodule update --init --force --recursive" を実行してから、もう一度ビルドしてください。',
      ]),
    };
  }
  send('qmk:log', 'QMK の部品をダウンロードしました。\n');
  return { ok: true };
}

ipcMain.handle('qmk:info', (event, opts) => qmkInfo(opts));

/** ビルドの出力からエラーの行を取り出す (画面に理由として出す) */
function qmkErrors(out) {
  const lines = stripAnsi(out).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const picked = [];
  for (const l of lines) {
    if (!(/^☒/.test(l) || /\*\*\*|error:|^fatal:|\[ERRORS\]|No such file or directory/i.test(l))) continue;
    const t = l.replace(/^☒\s*/, '').replace(/\s*\[ERRORS\]\s*$/i, '').trim();
    if (t && picked.indexOf(t) < 0) picked.push(t);
    if (picked.length >= 8) break;
  }
  return picked;
}

ipcMain.handle('qmk:build', async (event, { kb, keymap, files, arch }) => {
  if (!/^[a-z0-9_]+$/.test(kb)) return { ok: false, error: 'キーボード名が不正です' };
  if (!/^[a-z0-9_]+$/.test(keymap)) return { ok: false, error: 'キーマップ名が不正です' };
  const info = await qmkInfo({ arch: arch });
  if (!info.found) return { ok: false, error: 'QMK CLI が見つかりません' };
  if (!info.qmkHome) return { ok: false, error: info.error };
  const q = findQmk();
  // Vial は vial-qmk でビルドする (qmk_home が vial-qmk でなければ、別に用意した vial-qmk を使う)
  let home = info.qmkHome;
  if (keymap === 'vial' && !info.vial) {
    home = info.vialHome;
    if (!home) {
      const v = await setupVial(q, info.vialDest);
      if (!v.ok) return v;
      home = v.home;
    }
  }
  const missing = missingSubmodules(home, arch === 'avr' || arch === 'arm' ? requiredSubmodules(home, arch) : undefined);
  if (missing.length) {
    const f = await fetchSubmodules(q, home, missing);
    if (!f.ok) return f;
  }
  send('qmk:status', 'compile');
  const base = path.join(home, 'keyboards', 'kbmm');
  const kbDir = path.join(base, kb);
  fs.rmSync(kbDir, { recursive: true, force: true });
  for (const f of files) {
    const target = path.join(base, f.name);
    if (!target.startsWith(kbDir + path.sep)) return { ok: false, error: '不正なファイルパス: ' + f.name };
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.content);
  }
  // 前回のビルド結果 (別のボード向けの .uf2 など) を取り違えないよう、先に消しておく
  const stem = 'kbmm_' + kb + '_' + keymap;
  const outputs = ['.uf2', '.hex', '.bin'].map((e) => path.join(home, stem + e));
  for (const f of outputs) { try { fs.rmSync(f, { force: true }); } catch (e) { /* noop */ } }
  send('qmk:log', '$ qmk compile -kb kbmm/' + kb + ' -km ' + keymap + (home !== info.qmkHome ? '   (' + home + ')' : '') + '\n');
  const jobs = String(Math.max(1, Math.min(8, os.cpus().length)));
  // QMK CLI は、今いるフォルダが QMK のフォルダならそこを使う (qmk_home の設定は変えない)
  const r = await runQmk(q, ['compile', '-kb', 'kbmm/' + kb, '-km', keymap, '-j', jobs], home, (t) => send('qmk:log', t));
  const out = outputs.find(exists);
  if (r.code !== 0 || !out) {
    const reasons = qmkErrors(r.out);
    if (/lib\/[\w.-]+\/\S*: No such file or directory/.test(stripAnsi(r.out))) {
      reasons.push('QMK の部品 (サブモジュール) が足りないか古い可能性があります。ターミナルで qmk_firmware のフォルダに移動して "qmk git-submodule" を実行してから、もう一度ビルドしてください。');
    }
    return { ok: false, error: 'QMK のビルドに失敗しました。', reasons: reasons, log: r.out };
  }
  return { ok: true, name: path.basename(out), path: out, data: new Uint8Array(fs.readFileSync(out)) };
});

// ------------------------------------------------------------ メニュー
function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [];
  if (isMac) template.push({ role: 'appMenu' });
  template.push(
    {
      label: 'ファイル',
      submenu: [
        { label: 'KBProbe ファームウェアのフォルダを開く', click: () => shell.openPath(firmwareDir()) },
        { type: 'separator' },
        isMac ? { role: 'close', label: '閉じる' } : { role: 'quit', label: '終了' },
      ],
    },
    {
      label: '編集',
      submenu: [
        { role: 'cut', label: '切り取り' },
        { role: 'copy', label: 'コピー' },
        { role: 'paste', label: '貼り付け' },
        { role: 'selectAll', label: 'すべて選択' },
      ],
    },
    {
      label: '表示',
      submenu: [
        { label: '再読み込み', accelerator: 'CmdOrCtrl+R', click: () => { if (win) { unloadReason = 'reload'; win.webContents.reload(); } } },
        { role: 'toggleDevTools', label: '開発者ツール' },
        { type: 'separator' },
        { role: 'resetZoom', label: '実際のサイズ' },
        { role: 'zoomIn', label: '拡大' },
        { role: 'zoomOut', label: '縮小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全画面表示' },
      ],
    },
    {
      label: 'ヘルプ',
      submenu: [
        { label: '使い方 (GitHub)', click: () => shell.openExternal(REPO_URL + '#readme') },
        { label: '最新版をダウンロード', click: () => shell.openExternal(REPO_URL + '/releases/latest') },
        { label: '不具合を報告', click: () => shell.openExternal(REPO_URL + '/issues') },
        { type: 'separator' },
        { label: 'バージョン ' + app.getVersion(), enabled: false },
      ],
    },
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// シリアルポートを奪い合わないよう、起動は 1 つだけにする
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    buildMenu();
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
