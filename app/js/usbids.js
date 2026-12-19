/* USB の VID:PID でボードの状態を見分ける (画面とデスクトップ版のメインプロセスで共用) */
(function (root) {
  'use strict';

  // Caterina ブートローダー (書き込み待ち) の VID:PID
  const BOOTLOADERS = [
    '2341:0036', '2341:0037',               // Arduino Leonardo / Micro (多くの Pro Micro 互換ボード)
    '2A03:0036', '2A03:0037',               // Arduino (dog hunter)
    '1B4F:9203', '1B4F:9205', '1B4F:9207',  // SparkFun Pro Micro 3.3V / 5V, LilyPad USB
    '239A:000C', '239A:000D', '239A:000E',  // Adafruit Feather / ItsyBitsy 32u4
    '1FFB:0101',                            // Pololu A-Star 32U4
  ];
  // Caterina を使うボードのメーカー (一覧にない PID のブートローダーもこのメーカーなら候補にする)
  const BOOT_VENDORS = [0x2341, 0x2A03, 0x1B4F, 0x239A, 0x1FFB];
  // 同じメーカーのスケッチ側 (KBProbe など) の VID:PID。ブートローダーと取り違えないように除外する
  const APP_IDS = [
    '2341:8036', '2341:8037', '2A03:8036', '2A03:8037',
    '1B4F:9204', '1B4F:9206', '1B4F:9208',
    '239A:800C', '239A:800D', '239A:800E', '1FFB:2300',
  ];

  /** 数値、10 進の文字列 (Electron)、0x 付きの 16 進文字列 → 数値 */
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v == null || v === '') return null;
    const s = String(v).trim();
    const n = /^0x/i.test(s) ? parseInt(s, 16) : parseInt(s, 10);
    return isFinite(n) ? n : null;
  }
  function hex4(n) { return n == null ? '????' : n.toString(16).toUpperCase().padStart(4, '0'); }
  function key(vid, pid) {
    vid = num(vid); pid = num(pid);
    return vid == null || pid == null ? '' : hex4(vid) + ':' + hex4(pid);
  }
  function isBootloader(vid, pid) { return BOOTLOADERS.indexOf(key(vid, pid)) >= 0; }

  /**
   * ブートローダーらしさ: 2 = 既知のブートローダー、1 = Caterina を使うメーカーの見知らぬ ID、0 = 違う
   * exclude: 除外する 'VVVV:PPPP' (接続していた KBProbe など)
   */
  function bootScore(vid, pid, exclude) {
    const k = key(vid, pid);
    if (!k) return 0;
    if (BOOTLOADERS.indexOf(k) >= 0) return 2;
    if (APP_IDS.indexOf(k) >= 0 || (exclude && exclude.indexOf(k) >= 0)) return 0;
    return BOOT_VENDORS.indexOf(num(vid)) >= 0 ? 1 : 0;
  }

  /**
   * ポートの一覧から書き込み先のブートローダーを選ぶ
   * list: [{ portId, vendorId, productId }] (Electron の一覧: vendorId / productId は 10 進の文字列)
   * opts.exclude: 除外する VID:PID、opts.known: 待ち始める前からあったポートの portId
   *   (見知らぬ ID のものは、待ち始めてから現れたポートだけを選ぶ)
   */
  function pickBootPort(list, opts) {
    opts = opts || {};
    const known = opts.known || [];
    let best = null;
    let bestScore = 0;
    (list || []).forEach((p) => {
      let s = bootScore(p.vendorId, p.productId, opts.exclude);
      if (s === 1 && known.indexOf(p.portId) >= 0) s = 0;
      if (s > bestScore) { best = p; bestScore = s; }
    });
    return best;
  }

  /** ログ用: 'COM5 2341:0036' のような短い表記 */
  function describe(p) {
    const k = key(p.vendorId, p.productId);
    return (p.portName || p.displayName || '?') + (k ? ' ' + k : '');
  }

  const api = {
    BOOTLOADERS: BOOTLOADERS, BOOT_VENDORS: BOOT_VENDORS, APP_IDS: APP_IDS,
    num: num, hex4: hex4, key: key, isBootloader: isBootloader, bootScore: bootScore, pickBootPort: pickBootPort, describe: describe,
  };
  root.UsbIds = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
