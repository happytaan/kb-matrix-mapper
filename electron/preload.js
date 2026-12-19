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
  /** 書き込み用: ブートローダーのポート (ids: ['2341:0036', ...]) が現れたら自動で選ぶ。
   *  画面側の window.__kbmmRequestBootPort() 経由で requestPort() が完了する */
  requestBootloaderPort: (ids, timeoutMs) => ipcRenderer.invoke('serial:request-bootloader', { ids: ids, timeoutMs: timeoutMs }),
  cancelBootloaderPort: () => ipcRenderer.send('serial:cancel-bootloader'),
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
  qmkInfo: () => ipcRenderer.invoke('qmk:info'),
  qmkBuild: (opts) => ipcRenderer.invoke('qmk:build', opts),
  onQmkLog(cb) {
    ipcRenderer.on('qmk:log', (event, text) => cb(text));
  },
});
