/*
 * 検出したスイッチ（ピンの組）から行・列・ダイオード方向を推定する。
 *
 * キーの表現:
 *   key.pins = [p, q]  (p < q のピン番号) / 直結スイッチは [-1, q]
 *   key.dirs = { fwd: p を駆動して q で検出, rev: q を駆動して p で検出 }
 *
 * プローブは「駆動ピン(LOW) ← 読取ピン」の方向に電流が流れたときに検出する。
 *   COL2ROW (QMK 既定): 行を駆動・列を読む → 駆動側 = 行
 *   ROW2COL           : 列を駆動・行を読む → 駆動側 = 列
 */
(function (root) {
  'use strict';

  function center(k) {
    const w = k.w || 1, h = k.h || 1;
    const cx = k.x + w / 2, cy = k.y + h / 2;
    const r = (k.r || 0) * Math.PI / 180;
    if (!r) return [cx, cy];
    const rx = k.rx || 0, ry = k.ry || 0;
    const dx = cx - rx, dy = cy - ry;
    return [rx + dx * Math.cos(r) - dy * Math.sin(r), ry + dx * Math.sin(r) + dy * Math.cos(r)];
  }

  function mean(a) { return a.reduce(function (s, v) { return s + v; }, 0) / a.length; }

  /** キーが検出された順番 (detect)。古いデータにはないので id で代用する */
  function detectOrder(k) { return k.detect != null ? k.detect : 1e6 + (k.id || 0); }

  /** 各ピンが最初に反応した順位 */
  function pinRanks(keys) {
    const rank = new Map();
    keys.slice().sort(function (a, b) { return detectOrder(a) - detectOrder(b); }).forEach(function (k, i) {
      k.pins.forEach(function (p) { if (p >= 0 && !rank.has(p)) rank.set(p, i); });
    });
    return rank;
  }

  /**
   * 行 / 列の番号の付け方
   *   detect   : ピンが最初に反応した順 (既定)
   *   pin      : マイコンのピンの並び順
   *   position : キーの位置 (行は上から、列は左から)
   *   manual   : opts.manualRows / opts.manualCols の順 (含まれないピンは反応した順で後ろに)
   */
  function sortPins(list, keys, rank, opts, kind) {
    const order = opts.order || 'detect';
    const byRank = function (a, b) { return (rank.has(a) ? rank.get(a) : 1e9) - (rank.has(b) ? rank.get(b) : 1e9) || a - b; };
    if (order === 'pin') { list.sort(function (a, b) { return a - b; }); return; }
    if (order === 'position') {
      const acc = new Map();
      keys.forEach(function (k) {
        const c = center(k);
        k.pins.forEach(function (p) {
          if (!acc.has(p)) acc.set(p, []);
          acc.get(p).push(kind === 'rows' ? c[1] : c[0]);
        });
      });
      list.sort(function (a, b) { return mean(acc.get(a)) - mean(acc.get(b)) || byRank(a, b); });
      return;
    }
    if (order === 'manual') {
      const manual = (kind === 'rows' ? opts.manualRows : opts.manualCols) || [];
      const at = function (p) { const i = manual.indexOf(p); return i < 0 ? 1e6 : i; };
      list.sort(function (a, b) { return at(a) - at(b) || byRank(a, b); });
      return;
    }
    list.sort(byRank);
  }

  function infer(keys, opts) {
    opts = opts || {};
    const res = {
      mode: 'empty', rows: [], cols: [], diode: 'COL2ROW', pos: {}, rowOfPin: {}, colOfPin: {},
      hasDiodes: null, errors: [], warnings: [], reversedKeys: [],
    };
    const assigned = keys.filter(function (k) { return k.pins; });
    if (!assigned.length) return res;

    const direct = assigned.filter(function (k) { return k.pins[0] === -1; });
    const mat = assigned.filter(function (k) { return k.pins[0] !== -1; });

    if (direct.length && mat.length) {
      res.errors.push('GND 直結のスイッチ (' + direct.length + ' 個) とマトリクスのスイッチが混在しています。この構成には対応していません。');
      return res;
    }

    if (direct.length) {
      res.mode = 'direct';
      const pinsD = direct.map(function (k) { return k.pins[1]; });
      sortPins(pinsD, direct, pinRanks(direct), opts, 'cols');
      res.rows = [-1];
      res.cols = pinsD;
      pinsD.forEach(function (p, i) { res.colOfPin[p] = i; });
      direct.forEach(function (k) { res.pos[k.id] = [0, res.colOfPin[k.pins[1]]]; });
      return res;
    }

    // ピンをノード、スイッチを辺としたグラフを 2 色に塗り分ける (行側 / 列側)
    const adj = new Map();
    function link(a, b) {
      if (!adj.has(a)) adj.set(a, []);
      adj.get(a).push(b);
    }
    mat.forEach(function (k) { link(k.pins[0], k.pins[1]); link(k.pins[1], k.pins[0]); });

    const color = new Map();
    const compOf = new Map();
    const comps = [];
    for (const start of adj.keys()) {
      if (color.has(start)) continue;
      const comp = { pins: [], keys: [] };
      const ci = comps.length;
      comps.push(comp);
      color.set(start, 0);
      const queue = [start];
      while (queue.length) {
        const p = queue.shift();
        comp.pins.push(p);
        compOf.set(p, ci);
        for (const q of adj.get(p)) {
          if (!color.has(q)) { color.set(q, 1 - color.get(p)); queue.push(q); }
          else if (color.get(q) === color.get(p)) {
            res.errors.push('ピンの組み合わせを行と列に分けられません (三角形の配線があります)。' +
              'デュプレックスマトリクスなど、通常の行×列ではない配線の可能性があります。');
            return res;
          }
        }
      }
    }
    mat.forEach(function (k) { comps[compOf.get(k.pins[0])].keys.push(k); });

    // ダイオードの向き: 片方向だけ検出されたスイッチの駆動側
    let noDiode = 0, withDiode = 0;
    comps.forEach(function (comp) {
      let votes0 = 0, votes1 = 0;
      comp.keys.forEach(function (k) {
        const d = k.dirs || {};
        if (d.fwd && d.rev) { noDiode++; k._driven = null; return; }
        if (!d.fwd && !d.rev) { k._driven = null; return; }
        withDiode++;
        k._driven = d.fwd ? k.pins[0] : k.pins[1];
        if (color.get(k._driven) === 0) votes0++; else votes1++;
      });
      comp.outSide = votes0 + votes1 ? (votes0 >= votes1 ? 0 : 1) : null;
      if (comp.outSide !== null) {
        comp.keys.forEach(function (k) {
          if (k._driven != null && color.get(k._driven) !== comp.outSide) res.reversedKeys.push(k.id);
        });
      }
    });

    // ---- 行と列の向き: キーの位置ではなく、ピンの反応 (ダイオードの向きとピンの本数) で決める
    //   ・ピンが少ない側を「行」にする (一般的なキーボードは行より列が多い)
    //   ・同数なら、ダイオードがあれば LOW に駆動した側 (= QMK 既定の COL2ROW)、
    //     なければ最初に反応したピンがある側を「行」にする
    const rank = pinRanks(mat);
    const sideCount = (comp, side) => comp.pins.filter((p) => color.get(p) === side).length;
    const dirComps = comps.filter(function (c) { return c.outSide !== null; });
    let rowsAreOut = true;
    if (dirComps.length) {
      let nOut = 0, nIn = 0;
      dirComps.forEach(function (c) { nOut += sideCount(c, c.outSide); nIn += sideCount(c, 1 - c.outSide); });
      rowsAreOut = nOut <= nIn;
    }
    if (opts.swap) rowsAreOut = !rowsAreOut;

    const rowPins = [], colPins = [];
    comps.forEach(function (comp) {
      let rowSide;
      if (comp.outSide !== null) rowSide = rowsAreOut ? comp.outSide : 1 - comp.outSide;
      else {
        const n0 = sideCount(comp, 0), n1 = sideCount(comp, 1);
        if (n0 !== n1) rowSide = n0 < n1 ? 0 : 1;
        else {
          const first = comp.pins.slice().sort(function (a, b) { return rank.get(a) - rank.get(b); })[0];
          rowSide = color.get(first);
        }
        if (opts.swap) rowSide = 1 - rowSide;
      }
      comp.pins.forEach(function (p) { (color.get(p) === rowSide ? rowPins : colPins).push(p); });
    });

    sortPins(rowPins, mat, rank, opts, 'rows');
    sortPins(colPins, mat, rank, opts, 'cols');

    res.mode = 'matrix';
    res.rows = rowPins;
    res.cols = colPins;
    rowPins.forEach(function (p, i) { res.rowOfPin[p] = i; });
    colPins.forEach(function (p, i) { res.colOfPin[p] = i; });
    mat.forEach(function (k) {
      const r = k.pins[0] in res.rowOfPin ? k.pins[0] : k.pins[1];
      const c = r === k.pins[0] ? k.pins[1] : k.pins[0];
      res.pos[k.id] = [res.rowOfPin[r], res.colOfPin[c]];
      delete k._driven;
    });

    if (withDiode && !noDiode) {
      res.hasDiodes = true;
      res.diode = rowsAreOut ? 'COL2ROW' : 'ROW2COL';
    } else if (!withDiode) {
      res.hasDiodes = false;
      res.diode = 'COL2ROW';
      res.warnings.push('ダイオードが検出されませんでした。複数キーの同時押しでゴースト(誤入力)が起きる可能性があります。');
    } else {
      res.hasDiodes = 'mixed';
      res.diode = rowsAreOut ? 'COL2ROW' : 'ROW2COL';
      res.warnings.push('ダイオードが無い (または短絡している) スイッチが ' + noDiode + ' 個あります。');
    }
    if (res.reversedKeys.length) {
      res.warnings.push('ダイオードが逆向きに付いている可能性のあるスイッチが ' + res.reversedKeys.length +
        ' 個あります (赤枠)。このままでは QMK で反応しません。');
    }
    return res;
  }

  const api = { infer: infer, center: center };
  root.Matrix = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
