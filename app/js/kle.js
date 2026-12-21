/* Keyboard Layout Editor (KLE) 形式の読み書き。VIA / Vial の layouts.keymap もこの形式 */
(function (root) {
  'use strict';

  function rnd(v) { return Math.round(v * 1e6) / 1e6; }

  /** KLE と同じ並び順: 回転角, 回転中心, y, x */
  function sortKeys(keys) {
    return keys.slice().sort(function (a, b) {
      return (((a.r || 0) + 360) % 360) - (((b.r || 0) + 360) % 360) ||
        (a.rx || 0) - (b.rx || 0) || (a.ry || 0) - (b.ry || 0) ||
        a.y - b.y || a.x - b.x;
    });
  }

  /**
   * キー配列を KLE の行配列にする。
   * keys: {x, y, w, h, r, rx, ry} (x,y は回転前の左上座標, 単位 u)
   * labelFn: キー → 刻印文字列
   */
  function serialize(keys, labelFn) {
    const rows = [];
    let row = [];
    const cur = { x: 0, y: -1, r: 0, rx: 0, ry: 0 };
    const cluster = { r: 0, rx: 0, ry: 0 };
    let newRow = true;
    for (const k of sortKeys(keys)) {
      const kr = k.r || 0, krx = k.rx || 0, kry = k.ry || 0;
      const w = k.w || 1, h = k.h || 1;
      const props = {};
      const clusterChanged = kr !== cluster.r || krx !== cluster.rx || kry !== cluster.ry;
      const rowChanged = rnd(k.y) !== rnd(cur.y);
      if (row.length && (rowChanged || clusterChanged)) {
        rows.push(row);
        row = [];
        newRow = true;
      }
      if (newRow) {
        cur.y++;
        if (kry !== cluster.ry || krx !== cluster.rx) cur.y = kry;
        cur.x = krx;
        cluster.r = kr; cluster.rx = krx; cluster.ry = kry;
        newRow = false;
      }
      if (kr !== cur.r) { props.r = kr; cur.r = kr; }
      if (krx !== cur.rx) { props.rx = krx; cur.rx = krx; }
      if (kry !== cur.ry) { props.ry = kry; cur.ry = kry; }
      const dy = rnd(k.y - cur.y);
      if (dy) props.y = dy;
      cur.y = k.y;
      const dx = rnd(k.x - cur.x);
      if (dx) props.x = dx;
      cur.x = k.x + w;
      if (w !== 1) props.w = w;
      if (h !== 1) props.h = h;
      if (Object.keys(props).length) row.push(props);
      row.push(labelFn ? labelFn(k) : '');
    }
    if (row.length) rows.push(row);
    return rows;
  }

  /** KLE の行配列 → キー配列 */
  function deserialize(rows) {
    const keys = [];
    const cur = { x: 0, y: 0, w: 1, h: 1, r: 0, rx: 0, ry: 0 };
    const cluster = { x: 0, y: 0 };
    let meta = null;
    rows.forEach(function (row, i) {
      if (!Array.isArray(row)) {
        if (i === 0 && row && typeof row === 'object') { meta = row; return; }
        throw new Error('KLE データの形式が正しくありません (' + (i + 1) + ' 行目)');
      }
      row.forEach(function (item) {
        if (typeof item === 'string') {
          const key = { x: rnd(cur.x), y: rnd(cur.y), w: cur.w, h: cur.h, r: cur.r, rx: cur.rx, ry: cur.ry, label: item };
          if (cur.d) key.decal = true;
          keys.push(key);
          cur.x += cur.w;
          cur.w = 1; cur.h = 1; cur.d = false;
        } else if (item && typeof item === 'object') {
          if (item.d) cur.d = true;     // 飾り (キーではない)。次の 1 つだけ
          if (item.r != null) cur.r = item.r;
          if (item.rx != null) { cur.rx = cluster.x = item.rx; cur.x = cluster.x; cur.y = cluster.y; }
          if (item.ry != null) { cur.ry = cluster.y = item.ry; cur.x = cluster.x; cur.y = cluster.y; }
          if (item.x) cur.x += item.x;
          if (item.y) cur.y += item.y;
          if (item.w) cur.w = item.w;
          if (item.h) cur.h = item.h;
        }
      });
      cur.y++;
      cur.x = cur.rx;
    });
    return { meta: meta, keys: keys };
  }

  /**
   * KLE の "Raw data" (キー名がクォートされていない JS 風の書式) や、
   * ダウンロードした JSON、VIA の JSON を受け付けて行配列を返す。
   */
  function parseLenient(text) {
    text = String(text).trim();
    let out = '';
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === '"') {
        let j = i + 1;
        while (j < text.length && text[j] !== '"') { if (text[j] === '\\') j++; j++; }
        out += text.slice(i, j + 1);
        i = j + 1;
        continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j++;
        const word = text.slice(i, j);
        let k = j;
        while (k < text.length && /\s/.test(text[k])) k++;
        out += text[k] === ':' ? '"' + word + '"' : word;
        i = j;
        continue;
      }
      out += c;
      i++;
    }
    let data;
    try { data = JSON.parse(out); } catch (e) { data = JSON.parse('[' + out + ']'); }
    if (data && !Array.isArray(data) && data.layouts && Array.isArray(data.layouts.keymap)) {
      data = data.layouts.keymap;
    }
    if (!Array.isArray(data)) throw new Error('KLE / VIA のレイアウトとして読み込めませんでした');
    if (data.length && !data.some(Array.isArray)) data = [data];
    return data;
  }

  /** VIA の JSON の定義か (配列の各キーに "行,列" が書かれている) */
  function isVia(obj) {
    return !!(obj && typeof obj === 'object' && !Array.isArray(obj) && obj.matrix && obj.layouts && Array.isArray(obj.layouts.keymap));
  }

  /**
   * VIA の JSON → キーボード名・USB ID・マトリクスの大きさと、行・列の番号付きのキー。
   *   刻印の 1 番目が "行,列"、4 番目が "選択肢のグループ,選択肢" (レイアウトの選択肢)、10 番目が "e" ならロータリーエンコーダー。
   *   選択肢は既定 (0) のものだけを使う。飾り (d) とエンコーダーは使わない。
   */
  function parseVia(obj) {
    if (!isVia(obj)) throw new Error('VIA の JSON ではありません (matrix と layouts.keymap がありません)');
    const rows = +obj.matrix.rows, cols = +obj.matrix.cols;
    if (!(rows > 0 && cols > 0)) throw new Error('matrix の rows / cols が正しくありません');
    const parsed = deserialize(obj.layouts.keymap);
    const skipped = { options: 0, decals: 0, encoders: 0, noPos: 0, outside: 0 };
    const keys = [];
    const seen = {};
    parsed.keys.forEach(function (k) {
      if (k.decal) { skipped.decals++; return; }
      const legends = String(k.label || '').split('\n');
      if ((legends[9] || '').trim() === 'e') { skipped.encoders++; return; }
      const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(legends[0] || '');
      if (!m) { skipped.noPos++; return; }
      const opt = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(legends[3] || '');
      if (opt && +opt[2] !== 0) { skipped.options++; return; }
      const r = +m[1], c = +m[2];
      if (r >= rows || c >= cols) { skipped.outside++; return; }
      if (seen[r + ',' + c]) { skipped.options++; return; }   // 同じ位置のキーは 1 つだけ
      seen[r + ',' + c] = true;
      keys.push({ x: k.x, y: k.y, w: k.w, h: k.h, r: k.r, rx: k.rx, ry: k.ry, m: [r, c] });
    });
    const hex = function (v) {
      const n = typeof v === 'number' ? v : parseInt(String(v || '').trim(), 16);
      return isFinite(n) && n >= 0 && n <= 0xFFFF ? '0x' + n.toString(16).toUpperCase().padStart(4, '0') : '';
    };
    return {
      name: typeof obj.name === 'string' ? obj.name : '',
      vid: hex(obj.vendorId), pid: hex(obj.productId),
      rows: rows, cols: cols, keys: keys, skipped: skipped,
      hasOptions: !!(obj.layouts.labels && obj.layouts.labels.length),
    };
  }

  const api = { sortKeys: sortKeys, serialize: serialize, deserialize: deserialize, parseLenient: parseLenient, isVia: isVia, parseVia: parseVia };
  root.KLE = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
