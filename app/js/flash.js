/*
 * ファームウェアの書き込み
 *   - Intel HEX の読み込み
 *   - Caterina ブートローダー (Pro Micro など ATmega32U4) への書き込み (AVR109 / butterfly プロトコル)
 *   - UF2 (RP2040) の判別
 * 通信部分 (io) は差し替えられるようにしてあり、テストでは仮想のブートローダーを使う。
 */
(function (root) {
  'use strict';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ------------------------------------------------------------ Intel HEX
  /**
   * @returns {{data: Uint8Array, size: number}} 0 番地からの連続イメージ (空きは 0xFF)
   */
  function parseIntelHex(text) {
    const chunks = [];
    let base = 0, end = 0, sawEof = false;
    const lines = String(text).split(/\r?\n/);
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n].trim();
      if (!line) continue;
      if (line[0] !== ':' || line.length < 11 || (line.length - 1) % 2) throw new Error('HEX ファイルの ' + (n + 1) + ' 行目が不正です');
      const bytes = [];
      for (let i = 1; i < line.length; i += 2) {
        const b = parseInt(line.substr(i, 2), 16);
        if (isNaN(b)) throw new Error('HEX ファイルの ' + (n + 1) + ' 行目に 16 進数以外の文字があります');
        bytes.push(b);
      }
      const len = bytes[0];
      if (bytes.length !== len + 5) throw new Error('HEX ファイルの ' + (n + 1) + ' 行目の長さが不正です');
      const sum = bytes.reduce((s, b) => s + b, 0) & 0xFF;
      if (sum !== 0) throw new Error('HEX ファイルの ' + (n + 1) + ' 行目のチェックサムが一致しません');
      const addr = (bytes[1] << 8) | bytes[2];
      const type = bytes[3];
      const data = bytes.slice(4, 4 + len);
      if (type === 0x00) {
        const at = base + addr;
        chunks.push({ at: at, data: data });
        end = Math.max(end, at + len);
      } else if (type === 0x01) {
        sawEof = true;
        break;
      } else if (type === 0x02) {
        base = ((data[0] << 8) | data[1]) * 16;
      } else if (type === 0x04) {
        base = ((data[0] << 8) | data[1]) * 65536;
      }
      // 0x03 / 0x05 (開始アドレス) は不要
    }
    if (!sawEof) throw new Error('HEX ファイルの終わり (EOF レコード) がありません。ファイルが壊れている可能性があります');
    if (end > 1024 * 1024) throw new Error('HEX ファイルのアドレスが大きすぎます');
    const out = new Uint8Array(end).fill(0xFF);
    chunks.forEach((c) => out.set(c.data, c.at));
    return { data: out, size: end };
  }

  // ------------------------------------------------------------ UF2
  const UF2_FAMILIES = {
    0xE48BFF56: 'RP2040',
    0xE48BFF57: 'RP2350 / RP2040 (共通)',
    0xE48BFF59: 'RP2350 (ARM)',
    0xE48BFF5A: 'RP2350 (RISC-V)',
    0xE48BFF5B: 'RP2350 (ARM)',
  };

  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  function isUf2(bytes) {
    return bytes && bytes.length >= 512 && bytes.length % 512 === 0 &&
      u32(bytes, 0) === 0x0A324655 && u32(bytes, 4) === 0x9E5D5157 && u32(bytes, 508) === 0x0AB16F30;
  }

  function uf2Info(bytes) {
    if (!isUf2(bytes)) return null;
    const flags = u32(bytes, 8);
    const family = flags & 0x2000 ? u32(bytes, 28) : 0;
    return { blocks: u32(bytes, 24), family: family, familyName: UF2_FAMILIES[family] || (family ? '0x' + family.toString(16) : '不明') };
  }

  /** ファイルの中身から種類を判定する */
  function detectFirmware(name, bytes) {
    if (isUf2(bytes)) return { kind: 'uf2', info: uf2Info(bytes) };
    const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 64))).trim();
    if (head[0] === ':') {
      const hex = parseIntelHex(new TextDecoder().decode(bytes));
      return { kind: 'hex', image: hex.data, size: hex.size };
    }
    if (/\.bin$/i.test(name || '')) throw new Error('.bin ファイルには対応していません。.hex (ATmega32U4) か .uf2 (RP2040) を選んでください');
    throw new Error('ファームウェアのファイルとして読み込めませんでした (.hex か .uf2 を選んでください)');
  }

  // ------------------------------------------------------------ Caterina (AVR109)
  const SIGNATURES = {
    '1E9587': { name: 'ATmega32U4', flash: 28672 },
    '1E958A': { name: 'ATmega32U2', flash: 28672 },
    '1E9782': { name: 'AT90USB1286', flash: 122880 },
  };

  class Timeout extends Error {}

  /**
   * Caterina ブートローダーに書き込む
   * @param io {write(Uint8Array): Promise, read(n, timeoutMs): Promise<Uint8Array>}
   * @param image Uint8Array (0 番地から)
   * @param opts { onProgress(phase, done, total), log(text), maxSize, verify }
   */
  async function flashCaterina(io, image, opts) {
    opts = opts || {};
    const progress = opts.onProgress || function () {};
    const log = opts.log || function () {};
    const enc = (s) => Uint8Array.from(String(s), (c) => c.charCodeAt(0));
    const cmd = async (bytes, n, timeout) => {
      await io.write(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes));
      return n ? io.read(n, timeout || 1500) : null;
    };
    const expectCR = async (bytes, what, timeout) => {
      const r = await cmd(bytes, 1, timeout);
      if (r[0] !== 0x0D) throw new Error(what + ' に失敗しました (応答 0x' + r[0].toString(16) + ')');
    };

    progress('connect', 0, 1);
    const id = String.fromCharCode.apply(null, await cmd(enc('S'), 7));
    log('ブートローダー: ' + id);
    if (!/^[\x20-\x7e]{7}$/.test(id)) throw new Error('ブートローダーから正しい応答がありません');
    await cmd(enc('V'), 2);
    const b = await cmd(enc('b'), 3);
    const block = b[0] === 0x59 ? ((b[1] << 8) | b[2]) : 128;
    if (!block || block > 1024) throw new Error('ブロックサイズが不正です: ' + block);
    const sig = Array.from(await cmd(enc('s'), 3)).reverse().map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
    const chip = SIGNATURES[sig];
    log('チップ: ' + (chip ? chip.name : '不明') + ' (シグネチャ ' + sig + ')');
    const maxSize = opts.maxSize || (chip ? chip.flash : 28672);
    let size = image.length;
    while (size > 0 && image[size - 1] === 0xFF) size--;
    if (size > maxSize) {
      throw new Error('ファームウェアが大きすぎます (' + size + ' バイト / 書き込める大きさ ' + maxSize + ' バイト)');
    }
    if (!size) throw new Error('ファームウェアが空です');
    await expectCR(enc('P'), 'プログラムモードへの切り替え');

    progress('erase', 0, 1);
    await expectCR(enc('e'), '消去', 20000);
    progress('erase', 1, 1);

    const pages = [];
    for (let at = 0; at < size; at += block) {
      const page = new Uint8Array(block).fill(0xFF);
      page.set(image.subarray(at, Math.min(at + block, size)));
      if (page.some((x) => x !== 0xFF)) pages.push({ at: at, data: page });
    }
    const setAddr = (at) => expectCR([0x41, (at >> 9) & 0xFF, (at >> 1) & 0xFF], 'アドレス設定');
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      await setAddr(p.at);
      const head = Uint8Array.from([0x42, (block >> 8) & 0xFF, block & 0xFF, 0x46]);
      const pkt = new Uint8Array(head.length + block);
      pkt.set(head);
      pkt.set(p.data, head.length);
      await expectCR(pkt, '書き込み (0x' + p.at.toString(16) + ')', 3000);
      progress('write', i + 1, pages.length);
    }

    if (opts.verify !== false) {
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        await setAddr(p.at);
        const got = await cmd([0x67, (block >> 8) & 0xFF, block & 0xFF, 0x46], block, 3000);
        for (let j = 0; j < block; j++) {
          if (got[j] !== p.data[j]) throw new Error('検証に失敗しました (0x' + (p.at + j).toString(16) + ' 番地)。もう一度書き込んでください');
        }
        progress('verify', i + 1, pages.length);
      }
    }

    await expectCR(enc('L'), 'プログラムモードの終了');
    try { await cmd(enc('E'), 1, 800); } catch (e) { /* 直後に再起動して応答が返らないことがある */ }
    progress('done', 1, 1);
    return { bytes: size, pages: pages.length, chip: chip ? chip.name : sig, bootloader: id };
  }

  // ------------------------------------------------------------ Web Serial 用の io
  class PortIO {
    constructor(port) {
      this.port = port;
      this.buf = [];
      this.waiters = [];
      this.closed = false;
    }
    async open() {
      await this.port.open({ baudRate: 57600, bufferSize: 4096 });
      this.reader = this.port.readable.getReader();
      this._loop();
    }
    async _loop() {
      try {
        for (;;) {
          const r = await this.reader.read();
          if (r.done) break;
          for (let i = 0; i < r.value.length; i++) this.buf.push(r.value[i]);
          this._wake();
        }
      } catch (e) { /* 切断 */ }
      this.closed = true;
      this._wake();
    }
    _wake() { const w = this.waiters; this.waiters = []; w.forEach((f) => f()); }
    async write(bytes) {
      const w = this.port.writable.getWriter();
      try { await w.write(bytes); } finally { w.releaseLock(); }
    }
    async read(n, timeoutMs) {
      const until = Date.now() + timeoutMs;
      while (this.buf.length < n) {
        if (this.closed) throw new Error('ブートローダーとの接続が切れました');
        const left = until - Date.now();
        if (left <= 0) throw new Timeout('ブートローダーから応答がありません (タイムアウト)');
        await new Promise((res) => {
          const t = setTimeout(res, left);
          this.waiters.push(() => { clearTimeout(t); res(); });
        });
      }
      return Uint8Array.from(this.buf.splice(0, n));
    }
    async close() {
      try { await Promise.race([this.reader.cancel(), sleep(1000)]); } catch (e) { /* noop */ }
      try { this.reader.releaseLock(); } catch (e) { /* noop */ }
      try { await Promise.race([this.port.close(), sleep(1500)]); } catch (e) { /* noop */ }
    }
  }

  /**
   * 1200bps で開いて閉じる → Arduino 系のファームウェア (KBProbe など) がブートローダーに切り替わる
   * (ATmega32U4: Caterina / RP2040: BOOTSEL の USB ドライブ)
   */
  async function touch1200(port) {
    await port.open({ baudRate: 1200 });
    try { await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch (e) { /* noop */ }
    await sleep(150);
    // 既に再起動して消えていると失敗する (環境によっては返ってこないので待ちすぎない)
    try { await Promise.race([port.close(), sleep(1500)]); } catch (e) { /* noop */ }
  }

  const api = {
    parseIntelHex: parseIntelHex, isUf2: isUf2, uf2Info: uf2Info, detectFirmware: detectFirmware,
    flashCaterina: flashCaterina, PortIO: PortIO, touch1200: touch1200, Timeout: Timeout, SIGNATURES: SIGNATURES,
    sleep: sleep,
  };
  root.Flash = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
