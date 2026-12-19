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
  openFirmwareFolder() {
    return ipcRenderer.invoke('app:open-firmware');
  },
  info() {
    return ipcRenderer.invoke('app:info');
  },
});
