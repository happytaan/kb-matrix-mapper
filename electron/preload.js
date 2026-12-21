/* 画面 (app/) に渡すデスクトップ版専用の機能 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kbmmDesktop', {
  isDesktop: true,
  /** requestPort() のときに呼ばれる。ports: [{portId, portName, displayName, vendorId, productId, serialNumber}] */
  onSerialPorts(cb) {
    ipcRenderer.on('serial:ports', (event, ports) => cb(ports));
  },
  /** ポートを選ぶ。空文字ならキャンセル */
  choosePort(portId) {
    ipcRenderer.send('serial:choose', portId || '');
  },
  /** 今あるシリアルポートの一覧 [{portId, portName, vendorId, productId, ...}] */
  listPorts: () => ipcRenderer.invoke('serial:list'),
  /** 書き込み用: ブートローダーのポートが現れたら自動で選ぶ。
   *  opts: { exclude: ['2341:8036', ...], known: [書き込み前からあった portId], timeoutMs }
   *  画面側の window.__kbmmRequestBootPort() 経由で requestPort() が完了する。結果: { ok, port } */
  requestBootloaderPort: (opts) => ipcRenderer.invoke('serial:request-bootloader', opts),
  cancelBootloaderPort: () => ipcRenderer.send('serial:cancel-bootloader'),
  /** 書き込み中に見えたポートのログ */
  onSerialLog(cb) {
    ipcRenderer.on('serial:log', (event, text) => cb(text));
  },
  /** navigator.hid.requestDevice() のときに呼ばれる。devices: [{deviceId, name, vendorId, productId, serialNumber}] */
  onHidDevices(cb) {
    ipcRenderer.on('hid:devices', (event, list) => cb(list));
  },
  /** HID デバイスを選ぶ。空文字ならキャンセル */
  chooseHid(deviceId) {
    ipcRenderer.send('hid:choose', deviceId || '');
  },
  /** qmk_firmware / vial-qmk から VID / PID が合うキーボードの定義を探す。結果: { ok, list: [{kb, label, files, keymap, own}], error } */
  findQmkDefinitions: (vid, pid) => ipcRenderer.invoke('qmk:find-defs', { vid: vid, pid: pid }),
  /** プロジェクトを保存する (保存ダイアログ)。結果: { saved, path } */
  saveFile: (name, content) => ipcRenderer.invoke('file:save', { name: name, content: content }),
  /** 閉じるときの確認で「保存する」が選ばれた。then: 'close' | 'reload' */
  onSaveRequest(cb) {
    ipcRenderer.on('app:save-request', (event, then) => cb(then));
  },
  openFirmwareFolder: () => ipcRenderer.invoke('app:open-firmware'),
  info: () => ipcRenderer.invoke('app:info'),

  /** 同梱の KBProbe (ビルド済み) */
  bundledFirmware: () => ipcRenderer.invoke('fw:bundled'),
  readBundledFirmware: (name) => ipcRenderer.invoke('fw:read', name),

  /** RP2040: RPI-RP2 ドライブを待って UF2 を書き込む */
  uf2Drives: () => ipcRenderer.invoke('uf2:drives'),
  writeUf2: (data, timeoutMs) => ipcRenderer.invoke('uf2:write', { data: data, timeoutMs: timeoutMs }),
  cancelUf2: () => ipcRenderer.send('uf2:cancel'),

  /** QMK CLI */
  /** opts: { arch: 'avr' | 'arm' } そのマイコンのビルドに使う部品だけを調べる */
  qmkInfo: (opts) => ipcRenderer.invoke('qmk:info', opts || {}),
  /** opts: { kb, keymap, files, arch }。keymap が 'vial' なら vial-qmk でビルドする (無ければダウンロード) */
  qmkBuild: (opts) => ipcRenderer.invoke('qmk:build', opts),
  onQmkLog(cb) {
    ipcRenderer.on('qmk:log', (event, text) => cb(text));
  },
  /** ビルドの段階 ('vial' = vial-qmk をダウンロード中, 'submodule' = QMK の部品をダウンロード中, 'compile' = ビルド中) */
  onQmkStatus(cb) {
    ipcRenderer.on('qmk:status', (event, stage) => cb(stage));
  },
});
