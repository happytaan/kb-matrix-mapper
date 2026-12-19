/* KB Matrix Mapper – デスクトップ版 (Electron) のメインプロセス */
'use strict';

const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const REPO_URL = 'https://github.com/happytaan/kb-matrix-mapper';
const ROOT = path.join(__dirname, '..');

let win = null;
let pendingPortCallback = null;

// ------------------------------------------------------------ 信頼済みデバイス
// ブラウザ版と同じく、一度選んだデバイスは次回から自動接続できるように覚えておく
const trustedFile = () => path.join(app.getPath('userData'), 'trusted-serial-devices.json');

function loadTrusted() {
  try { return JSON.parse(fs.readFileSync(trustedFile(), 'utf8')); } catch (e) { return []; }
}

function saveTrusted(list) {
  try { fs.writeFileSync(trustedFile(), JSON.stringify(list, null, 2)); } catch (e) { /* 書き込めなくても動作は続ける */ }
}

function deviceKey(d) {
  return [d.vendorId || '', d.productId || '', d.serialNumber || ''].join(':');
}

function isTrusted(d) {
  if (!d || !d.vendorId) return false;
  return loadTrusted().includes(deviceKey(d));
}

function trust(d) {
  if (!d || !d.vendorId) return;
  const list = loadTrusted();
  const k = deviceKey(d);
  if (!list.includes(k)) { list.push(k); saveTrusted(list); }
}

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

let lastPortList = [];

function firmwareDir() {
  return app.isPackaged ? path.join(process.resourcesPath, 'firmware') : path.join(ROOT, 'firmware');
}

// ------------------------------------------------------------ ウィンドウ
function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1100,
    minHeight: 680,
    title: 'KB Matrix Mapper',
    icon: path.join(ROOT, 'build', 'icon.png'),
    backgroundColor: '#f4f5f7',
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
    if (pendingPortCallback) pendingPortCallback('');
    pendingPortCallback = callback;
    lastPortList = portList.map(portInfo);
    webContents.send('serial:ports', lastPortList);
  });
  ses.on('serial-port-added', (event, port) => {
    if (!pendingPortCallback) return;
    lastPortList = lastPortList.filter((p) => p.portId !== port.portId).concat([portInfo(port)]);
    win.webContents.send('serial:ports', lastPortList);
  });
  ses.on('serial-port-removed', (event, port) => {
    if (!pendingPortCallback) return;
    lastPortList = lastPortList.filter((p) => p.portId !== port.portId);
    win.webContents.send('serial:ports', lastPortList);
  });

  const allowed = new Set(['serial', 'clipboard-sanitized-write']);
  ses.setPermissionCheckHandler((wc, permission) => allowed.has(permission));
  ses.setPermissionRequestHandler((wc, permission, cb) => cb(allowed.has(permission)));
  // getPorts() と USB 抜き差しの通知: 以前に選んだデバイスだけ許可する
  ses.setDevicePermissionHandler((details) => details.deviceType === 'serial' && isTrusted(details.device));

  // 外部リンクは既定のブラウザで開く
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); }
  });

  win.loadFile(path.join(ROOT, 'app', 'index.html'));
  win.on('closed', () => { win = null; });
}

ipcMain.on('serial:choose', (event, portId) => {
  if (!pendingPortCallback) return;
  const chosen = lastPortList.find((p) => p.portId === portId);
  if (chosen) trust(chosen);
  pendingPortCallback(chosen ? chosen.portId : '');
  pendingPortCallback = null;
});

ipcMain.handle('app:open-firmware', async () => {
  const err = await shell.openPath(firmwareDir());
  return err || '';
});

ipcMain.handle('app:info', () => ({ version: app.getVersion(), repoUrl: REPO_URL, platform: process.platform }));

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
        { role: 'reload', label: '再読み込み' },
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
