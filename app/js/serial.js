/* プローブファームウェアとの通信 (Web Serial) と、実機なしで試せるデモ用の仮想デバイス */
(function (root) {
  'use strict';

  class SerialDevice {
    constructor(port, onLine, onClose) {
      this.port = port;
      this.onLine = onLine;
      this.onClose = onClose;
      this.reader = null;
      this.kind = 'serial';
    }

    async open() {
      await this.port.open({ baudRate: 115200 });
      try { await this.port.setSignals({ dataTerminalReady: true, requestToSend: true }); } catch (e) { /* 未対応なら無視 */ }
      this.info = this.port.getInfo ? this.port.getInfo() : {};
      this._readLoop();
    }

    async _readLoop() {
      const decoder = new TextDecoderStream();
      this.pipe = this.port.readable.pipeTo(decoder.writable).catch(function () {});
      this.reader = decoder.readable.getReader();
      let buf = '';
      try {
        for (;;) {
          const r = await this.reader.read();
          if (r.done) break;
          buf += r.value;
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).replace(/\r$/, '');
            buf = buf.slice(i + 1);
            if (line.trim()) this.onLine(line.trim());
          }
        }
      } catch (e) {
        /* 切断 */
      } finally {
        try { this.reader.releaseLock(); } catch (e) { /* noop */ }
      }
      if (!this.closing) this.onClose();
    }

    async write(text) {
      if (!this.port.writable) return;
      const w = this.port.writable.getWriter();
      try { await w.write(new TextEncoder().encode(text)); } finally { w.releaseLock(); }
    }

    async close() {
      this.closing = true;
      const wait = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
      try { if (this.reader) await wait(this.reader.cancel(), 1000); } catch (e) { /* noop */ }
      try { await wait(this.pipe, 1000); } catch (e) { /* noop */ }
      try { await wait(this.port.close(), 1500); } catch (e) { /* noop */ }
      this.onClose();
    }
  }

  /* Pro Micro のピン表 (ファームウェアと同じ順番) */
  const PROMICRO_PINS = [
    ['D3', 'TX'], ['D2', 'RX'], ['D1', '2'], ['D0', '3'], ['D4', '4'], ['C6', '5'], ['D7', '6'],
    ['E6', '7'], ['B4', '8'], ['B5', '9'], ['B6', '10'], ['B2', '16'], ['B3', '14'], ['B1', '15'],
    ['F7', 'A0'], ['F6', 'A1'], ['F5', 'A2'], ['F4', 'A3'],
  ];

  /**
   * デモ用の仮想キーボード: 4 行 × 12 列、行ピン = idx 0..3、列ピン = idx 4..15
   * (COL2ROW 配線なので行ピンを駆動して列ピンで検出される)
   */
  class DemoDevice {
    constructor(onLine, onClose) {
      this.onLine = onLine;
      this.onClose = onClose;
      this.kind = 'demo';
      this.rows = 4;
      this.cols = 12;
      this.noDiode = false;
      this.info = { usbVendorId: 0x1B4F, usbProductId: 0x9206 };
    }
    async open() { setTimeout(() => this.write('?'), 50); }
    async write(text) {
      if (text.indexOf('?') < 0) return;
      const lines = ['HELLO KBPROBE 1 ATMEGA32U4'];
      PROMICRO_PINS.forEach(function (p, i) { lines.push('PIN ' + i + ' ' + p[0] + ' ' + p[1]); });
      lines.push('READY');
      lines.forEach((l) => this.onLine(l));
    }
    press(r, c, down) {
      const t = down ? 'D' : 'U';
      const rowPin = r, colPin = this.rows + c;
      this.onLine(t + ' ' + rowPin + ' ' + colPin);
      if (this.noDiode) this.onLine(t + ' ' + colPin + ' ' + rowPin);
    }
    async close() { this.onClose(); }
  }

  const api = { SerialDevice: SerialDevice, DemoDevice: DemoDevice, supported: typeof navigator !== 'undefined' && 'serial' in navigator };
  root.Devices = api;
})(typeof window !== 'undefined' ? window : globalThis);
