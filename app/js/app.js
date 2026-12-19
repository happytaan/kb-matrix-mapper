/* KB Matrix Mapper – 画面とエディタ */
(function () {
  'use strict';

  const U = 54;                 // 1u のピクセル数 (ズーム 100%)
  const PAD = 0.5;              // 盤面の余白 (u)
  const STORAGE_KEY = 'kbmm.project.v1';
  const WIDTHS = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.75, 6.25];

  const $ = (s) => document.querySelector(s);
  const KC = window.Keycodes, KLE = window.KLE, Matrix = window.Matrix, Ex = window.Exporters;

  // ---------------------------------------------------------------- 状態
  let project = loadStored() || newProject();
  let inference = Matrix.infer([], {});
  let selection = new Set();
  const pressed = new Map();    // "p:q" → 押下中の方向数
  let undoStack = [], redoStack = [];
  let learnMode = false;
  let zoom = 1;
  let device = null;
  let pendingHello = null;
  let helloTimer = null;
  let drag = null;

  function randomUid() {
    const a = new Uint8Array(8);
    crypto.getRandomValues(a);
    return Array.from(a);
  }

  function randomPid() {
    const a = new Uint16Array(1);
    crypto.getRandomValues(a);
    return '0x' + (a[0] | 0x1000).toString(16).toUpperCase().padStart(4, '0');
  }

  function newProject() {
    return {
      app: 'kb-matrix-mapper', version: 1,
      meta: {
        name: 'My Keyboard', manufacturer: 'Handwired', maintainer: '', vid: '0xFEED', pid: randomPid(),
        target: 'promicro', swap: false, vialUid: randomUid(),
      },
      mcu: null,
      pins: [],
      keys: [],
      cursor: { x: 0, y: 0 },
      nextId: 1,
    };
  }

  function loadStored() {
    try {
      const s = localStorage.getItem(STORAGE_KEY);
      return s ? normalizeProject(JSON.parse(s)) : null;
    } catch (e) { return null; }
  }

  function normalizeProject(p) {
    const base = newProject();
    p.meta = Object.assign(base.meta, p.meta || {});
    p.pins = p.pins || [];
    p.keys = (p.keys || []).map((k) => Object.assign({ w: 1, h: 1, r: 0, rx: 0, ry: 0, kc: 'KC_NO', pins: null, dirs: {} }, k));
    p.cursor = p.cursor || { x: 0, y: 0 };
    p.nextId = Math.max(p.nextId || 1, ...p.keys.map((k) => k.id + 1), 1);
    p.app = 'kb-matrix-mapper';
    return p;
  }

  let saveTimer = null;
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(project)); } catch (e) { /* 容量超過など */ }
    }, 300);
  }

  // ---------------------------------------------------------------- 元に戻す
  function snapshot() {
    return JSON.stringify({ keys: project.keys, cursor: project.cursor, nextId: project.nextId });
  }
  function pushUndo() {
    undoStack.push(snapshot());
    if (undoStack.length > 200) undoStack.shift();
    redoStack = [];
  }
  function restore(s) {
    const o = JSON.parse(s);
    project.keys = o.keys; project.cursor = o.cursor; project.nextId = o.nextId;
    const ids = new Set(project.keys.map((k) => k.id));
    selection = new Set([...selection].filter((id) => ids.has(id)));
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    restore(undoStack.pop());
    refresh();
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    restore(redoStack.pop());
    refresh();
  }

  // ---------------------------------------------------------------- ヘルパー
  function rnd(v) { return Math.round(v * 1000) / 1000; }
  function pinOf(idx) { return project.pins.find((p) => p.idx === idx); }
  function pinText(idx) {
    if (idx === -1) return 'GND';
    const p = pinOf(idx);
    return p ? p.qmk : '#' + idx;
  }
  function pinLongText(idx) {
    if (idx === -1) return 'GND';
    const p = pinOf(idx);
    return p ? p.qmk + (p.label && p.label !== p.qmk ? ' (' + p.label + ')' : '') : 'ピン#' + idx;
  }
  function pairKey(pins) { return pins[0] + ':' + pins[1]; }
  function keyById(id) { return project.keys.find((k) => k.id === id); }
  function selectedKeys() { return project.keys.filter((k) => selection.has(k.id)); }
  function orderedKeys() { return KLE.sortKeys(project.keys); }
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function makeKey(x, y, extra) {
    const k = Object.assign({ id: project.nextId++, x: rnd(x), y: rnd(y), w: 1, h: 1, r: 0, rx: 0, ry: 0, kc: 'KC_NO', pins: null, dirs: {} }, extra || {});
    project.keys.push(k);
    return k;
  }

  function toast(text, ms) {
    const t = $('#toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, ms || 2600);
  }

  function log(line, cls) {
    const el = $('#log');
    const at = new Date().toTimeString().slice(0, 8);
    el.textContent += at + ' ' + line + '\n';
    if (el.textContent.length > 20000) el.textContent = el.textContent.slice(-15000);
    el.scrollTop = el.scrollHeight;
    if (cls) { /* 予約 */ }
  }

  function setStatus(text, cls) {
    const el = $('#connStatus');
    el.textContent = text;
    el.className = 'status' + (cls ? ' ' + cls : '');
  }

  function setLastEvent(html) {
    const el = $('#lastEvent');
    el.innerHTML = html;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  // ---------------------------------------------------------------- デバイス
  let connectQueue = Promise.resolve();

  /** 接続処理は 1 つずつ行う (USB を挿した直後の自動接続と、手動の接続が重なって同じポートを 2 回開かないように) */
  function connectSerial(port) {
    const run = connectQueue.then(() => connectSerialNow(port));
    connectQueue = run.catch(() => {});
    return run;
  }

  async function connectSerialNow(port) {
    if (!port) {
      try {
        port = await navigator.serial.requestPort();
      } catch (e) {
        return; // ユーザーがキャンセル (今の接続はそのまま)
      }
    }
    if (device) await device.close();
    const info = port.getInfo ? port.getInfo() : {};
    if (isBootloader(info.usbVendorId, info.usbProductId)) {
      setStatus('選んだのはブートローダー (書き込み待ち) のポートです。数秒で消えるため接続できません。' +
        'KBProbe を書き込んだあと USB を挿し直し、「KBProbe の候補」と表示されるポートを選んでください。', 'err');
      log('ブートローダーのポートが選ばれたため接続しませんでした (USB ' + hexId(info.usbVendorId) + ':' + hexId(info.usbProductId) + ')');
      return;
    }
    const dev = new window.Devices.SerialDevice(port, onDeviceLine, () => onDeviceClosed(dev));
    try {
      await dev.open();
    } catch (e) {
      setStatus(openErrorMessage(e), 'err');
      log('ポートを開けませんでした: ' + (e && e.name) + ': ' + (e && e.message));
      return;
    }
    attachDevice(dev);
  }

  function openErrorMessage(e) {
    const name = (e && e.name) || 'Error';
    const isLinux = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
    let msg;
    if (name === 'InvalidStateError') {
      msg = 'このポートは既に開かれています。「切断」を押してから、もう一度接続してください。';
    } else if (name === 'NetworkError') {
      msg = 'ポートを開けませんでした。他のアプリがこのポートを使っている可能性があります。' +
        'Arduino IDE のシリアルモニタや、別のタブ・ウィンドウで開いているこのアプリ (ブラウザ版とデスクトップ版の同時使用を含む) を閉じ、' +
        'USB を挿し直してからもう一度接続してください。';
      if (isLinux) msg += ' Linux では、ユーザーが dialout グループに入っている必要があります (sudo usermod -aG dialout $USER を実行して再ログイン)。';
    } else if (name === 'SecurityError' || name === 'NotAllowedError') {
      msg = 'このポートを使う許可がありません。もう一度「接続」からポートを選び直してください。';
    } else {
      msg = 'ポートを開けませんでした。USB を挿し直してから、もう一度接続してください。';
    }
    return msg + ' [' + name + ': ' + ((e && e.message) || '') + ']';
  }

  async function connectDemo() {
    if (device) await device.close();
    const dev = new window.Devices.DemoDevice(onDeviceLine, () => onDeviceClosed(dev));
    attachDevice(dev);
    await dev.open();
    buildDemoGrid(dev);
  }

  function attachDevice(dev) {
    device = dev;
    pressed.clear();
    const i = dev.info || {};
    const ids = i.usbVendorId != null
      ? ' (USB ' + Ex.hex4(i.usbVendorId) + ':' + Ex.hex4(i.usbProductId) + ')' : '';
    setStatus((dev.kind === 'demo' ? 'デモデバイス' : 'シリアルポート') + 'に接続しました' + ids + '。応答を待っています…');
    $('#btnDisconnect').hidden = false;
    $('#demoPanel').hidden = dev.kind !== 'demo';
    log('--- 接続 ' + (dev.kind === 'demo' ? '(デモ)' : ids));
    let tries = 0;
    clearInterval(helloTimer);
    if (dev.kind === 'serial') {
      dev.write('?\n');
      helloTimer = setInterval(() => {
        if (device !== dev) { clearInterval(helloTimer); return; }
        if (dev.ready) { clearInterval(helloTimer); return; }
        tries++;
        if (tries >= 4) {
          clearInterval(helloTimer);
          setStatus('応答がありません。KBProbe ファームウェアが書き込まれているか、正しいポートを選んだか確認してください。', 'err');
          return;
        }
        dev.write('?\n');
      }, 1200);
    }
  }

  function onDeviceClosed(dev) {
    if (device !== dev) return;
    device = null;
    pressed.clear();
    clearInterval(helloTimer);
    $('#btnDisconnect').hidden = true;
    $('#demoPanel').hidden = true;
    setStatus('切断されました');
    log('--- 切断');
    refresh();
  }

  function onDeviceLine(line) {
    const parts = line.split(/\s+/);
    const cmd = parts[0];
    if (cmd !== 'D' && cmd !== 'U') log('< ' + line);
    switch (cmd) {
      case 'HELLO':
        pendingHello = { mcu: parts[3] || 'UNKNOWN', pins: [], ignored: [] };
        break;
      case 'PIN':
        if (pendingHello) pendingHello.pins.push({ idx: +parts[1], qmk: parts[2], label: parts.slice(3).join(' ') || parts[2] });
        break;
      case 'IGNORED':
        if (pendingHello) pendingHello.ignored.push(+parts[1]);
        break;
      case 'READY':
        if (pendingHello) applyHello(pendingHello);
        pendingHello = null;
        break;
      case 'D':
      case 'U': {
        if (!device || !device.ready) return;
        const out = parts[1] === 'G' ? -1 : +parts[1];
        const inp = +parts[2];
        if (!isFinite(inp) || !isFinite(out)) return;
        log((cmd === 'D' ? '押 ' : '離 ') + pinText(out) + ' → ' + pinText(inp));
        handleSwitch(cmd === 'D', out, inp);
        break;
      }
      default:
        break;
    }
  }

  function applyHello(h) {
    device.ready = true;
    const samePins = project.pins.length === h.pins.length &&
      project.pins.every((p, i) => p.qmk === h.pins[i].qmk && p.idx === h.pins[i].idx);
    if (!samePins) {
      const assigned = project.keys.some((k) => k.pins);
      if (assigned && project.pins.length) {
        toast('接続したボードのピン構成がプロジェクトと異なります。新規プロジェクトで始めることをおすすめします。', 5000);
      }
      const old = new Map(project.pins.map((p) => [p.qmk, p]));
      project.pins = h.pins.map((p) => Object.assign({}, p, { disabled: old.has(p.qmk) ? !!old.get(p.qmk).disabled : false }));
    }
    project.mcu = h.mcu;
    if (h.mcu === 'RP2040' && project.meta.target !== 'rp2040') project.meta.target = 'rp2040';
    if (h.mcu === 'ATMEGA32U4' && project.meta.target === 'rp2040') project.meta.target = 'promicro';
    h.ignored.forEach((i) => log('ピン ' + pinText(i) + ' は起動時から LOW のため除外されています'));
    setStatus('接続中: KBProbe (' + h.mcu + ', ピン ' + h.pins.length + ' 本)。スイッチを押してください。', 'ok');
    fillMetaForm();
    refresh();
  }

  function handleSwitch(down, out, inp) {
    if ((out !== -1 && pinOf(out) && pinOf(out).disabled) || (pinOf(inp) && pinOf(inp).disabled)) return;
    let pins, dir;
    if (out === -1) { pins = [-1, inp]; dir = 'fwd'; }
    else if (out < inp) { pins = [out, inp]; dir = 'fwd'; }
    else { pins = [inp, out]; dir = 'rev'; }
    const pk = pairKey(pins);

    if (!down) {
      const n = (pressed.get(pk) || 1) - 1;
      if (n <= 0) pressed.delete(pk); else pressed.set(pk, n);
      refreshLight();
      return;
    }
    pressed.set(pk, (pressed.get(pk) || 0) + 1);

    const desc = pins[0] === -1 ? 'GND ─ ' + pinLongText(inp) : pinLongText(out) + ' → ' + pinLongText(inp);
    let key = project.keys.find((k) => k.pins && k.pins[0] === pins[0] && k.pins[1] === pins[1]);
    if (key) {
      const already = key.dirs[dir];
      if (!already) { pushUndo(); key.dirs[dir] = true; }
      const target = singleSelected();
      if (already && target && !target.pins && target.id !== key.id) {
        toast('このスイッチは既に別のキーに割り当て済みです。割り当て直すには、そのキーで「割当解除」してください。', 4000);
        selection = new Set([key.id]);
      }
      setLastEvent('既存のキー: ' + esc(KC.display(key.kc) || '(未設定)') + '<br>' + esc(desc));
      refresh();
      return;
    }

    const target = singleSelected();
    if (target && !target.pins) {
      pushUndo();
      target.pins = pins;
      target.dirs = { [dir]: true };
      const next = nextKey(target, (k) => !k.pins);
      selection = new Set(next ? [next.id] : []);
      setLastEvent('割り当てました<br>' + esc(desc));
    } else if ($('#optAutoAdd').checked) {
      pushUndo();
      const c = project.cursor;
      key = makeKey(c.x, c.y, { pins: pins, dirs: { [dir]: true } });
      c.x = rnd(c.x + key.w);
      selection = new Set();
      setLastEvent('新しいキーを追加 (' + project.keys.filter((k) => k.pins).length + ' 個目)<br>' + esc(desc));
      scrollIntoView(key);
    } else {
      setLastEvent('未割り当てのスイッチ<br>' + esc(desc) + '<br><span class="muted">キーを選択してから押すと割り当てられます</span>');
    }
    refresh();
  }

  function singleSelected() {
    if (selection.size !== 1) return null;
    return keyById([...selection][0]) || null;
  }

  function nextKey(from, pred) {
    const list = orderedKeys();
    const i = list.findIndex((k) => k.id === from.id);
    for (let j = 1; j <= list.length; j++) {
      const k = list[(i + j) % list.length];
      if (k.id !== from.id && (!pred || pred(k))) return k;
    }
    return null;
  }

  // ---------------------------------------------------------------- デモ
  function buildDemoGrid(dev) {
    const grid = $('#demoGrid');
    grid.innerHTML = '';
    for (let r = 0; r < dev.rows; r++) {
      for (let c = 0; c < dev.cols; c++) {
        const b = document.createElement('button');
        b.textContent = r + ',' + c;
        const up = () => {
          if (!b.classList.contains('down')) return;
          b.classList.remove('down');
          dev.press(r, c, false);
        };
        b.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          b.classList.add('down');
          dev.press(r, c, true);
        });
        b.addEventListener('pointerup', up);
        b.addEventListener('pointerleave', up);
        grid.appendChild(b);
      }
    }
    $('#optDemoNoDiode').checked = dev.noDiode;
  }

  // ---------------------------------------------------------------- 描画
  function refresh() {
    inference = Matrix.infer(project.keys, { swap: project.meta.swap });
    renderBoard();
    renderProps();
    renderMatrix();
    renderPins();
    renderStatus();
    scheduleSave();
  }

  /** 押下状態だけが変わったときの軽い更新 */
  function refreshLight() {
    renderBoard();
    renderMatrix();
    renderPins();
  }

  function bounds() {
    let x2 = 16, y2 = 6;
    project.keys.forEach((k) => {
      const pts = corners(k);
      pts.forEach((p) => { x2 = Math.max(x2, p[0]); y2 = Math.max(y2, p[1]); });
    });
    x2 = Math.max(x2, project.cursor.x + 2);
    y2 = Math.max(y2, project.cursor.y + 2);
    return { w: x2 + 3, h: y2 + 3 };
  }

  function corners(k) {
    const pts = [[k.x, k.y], [k.x + k.w, k.y], [k.x, k.y + k.h], [k.x + k.w, k.y + k.h]];
    if (!k.r) return pts;
    const a = k.r * Math.PI / 180;
    return pts.map((p) => {
      const dx = p[0] - k.rx, dy = p[1] - k.ry;
      return [k.rx + dx * Math.cos(a) - dy * Math.sin(a), k.ry + dx * Math.sin(a) + dy * Math.cos(a)];
    });
  }

  function svgEl(name, attrs, parent) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const a in attrs) el.setAttribute(a, attrs[a]);
    if (parent) parent.appendChild(el);
    return el;
  }

  function renderBoard() {
    const svg = $('#board');
    const b = bounds();
    const s = U * zoom;
    svg.setAttribute('width', (b.w + PAD) * s);
    svg.setAttribute('height', (b.h + PAD) * s);
    svg.setAttribute('viewBox', [-PAD * U, -PAD * U, (b.w + PAD) * U, (b.h + PAD) * U].join(' '));
    svg.innerHTML = '';

    // 方眼
    const defs = svgEl('defs', {}, svg);
    const pat = svgEl('pattern', { id: 'grid', width: U, height: U, patternUnits: 'userSpaceOnUse' }, defs);
    svgEl('path', { d: 'M ' + U + ' 0 L 0 0 0 ' + U, fill: 'none', stroke: '#e5e7eb', 'stroke-width': 1 }, pat);
    svgEl('rect', { x: -PAD * U, y: -PAD * U, width: (b.w + PAD) * U, height: (b.h + PAD) * U, fill: 'url(#grid)' }, svg);

    if (!project.keys.length) {
      const t = svgEl('text', { x: 0.2 * U, y: 2.2 * U, class: 'empty-text' }, svg);
      t.textContent = device && device.ready
        ? 'キーボードのスイッチを 1 つずつ押してください。押した順にキーが並びます。'
        : '左の「接続」からキーボードに接続するか、「デモで試す」を押してください。';
    }

    const reversed = new Set(inference.reversedKeys || []);
    project.keys.forEach((k) => {
      const cls = ['key'];
      if (!k.pins) cls.push('unassigned');
      if (k.pins && pressed.has(pairKey(k.pins))) cls.push('pressed');
      if (selection.has(k.id)) cls.push('selected');
      if (reversed.has(k.id)) cls.push('reversed');
      const g = svgEl('g', { class: cls.join(' '), 'data-id': k.id }, svg);
      if (k.r) g.setAttribute('transform', 'rotate(' + k.r + ' ' + k.rx * U + ' ' + k.ry * U + ')');
      const x = k.x * U, y = k.y * U, w = k.w * U, h = k.h * U;
      svgEl('rect', { class: 'cap', x: x + 1, y: y + 1, width: w - 2, height: h - 2, rx: 5 }, g);
      svgEl('rect', { class: 'top', x: x + 6, y: y + 4, width: w - 12, height: h - 12, rx: 4 }, g);
      const main = svgEl('text', { class: 'kc', x: x + 9, y: y + 21 }, g);
      main.textContent = KC.display(k.kc) || (k.label ? k.label.split('\n').filter(Boolean).pop() : '');
      const sub = svgEl('text', { class: 'sub', x: x + 9, y: y + h - 12 }, g);
      const pos = inference.pos[k.id];
      if (!k.pins) sub.textContent = '未割当';
      else if (pos) sub.textContent = inference.mode === 'direct' ? 'D' + pos[1] : pos[0] + ',' + pos[1];
      else sub.textContent = pinText(k.pins[0]) + '-' + pinText(k.pins[1]);
      const title = svgEl('title', {}, g);
      title.textContent = k.pins
        ? pinLongText(k.pins[0]) + ' ─ ' + pinLongText(k.pins[1]) + (pos ? '  [行 ' + pos[0] + ', 列 ' + pos[1] + ']' : '')
        : 'スイッチ未割り当て';
    });

    // 次のキーの追加位置
    if ($('#optAutoAdd').checked && !(singleSelected() && !singleSelected().pins)) {
      const c = project.cursor;
      svgEl('rect', { class: 'cursor-mark', x: c.x * U + 2, y: c.y * U + 2, width: U - 4, height: U - 4, rx: 5 }, svg);
      const t = svgEl('text', { class: 'cursor-text', x: c.x * U + 8, y: c.y * U + U / 2 + 4 }, svg);
      t.textContent = '次';
    }

    if (drag && drag.type === 'marquee' && drag.moved) {
      const x1 = Math.min(drag.start.x, drag.cur.x), y1 = Math.min(drag.start.y, drag.cur.y);
      svgEl('rect', {
        class: 'marquee', x: x1 * U, y: y1 * U,
        width: Math.abs(drag.cur.x - drag.start.x) * U, height: Math.abs(drag.cur.y - drag.start.y) * U,
      }, svg);
    }
    $('#cursorInfo').textContent = '次の位置: x=' + project.cursor.x + ', y=' + project.cursor.y;
  }

  function scrollIntoView(k) {
    const wrap = $('#canvasWrap');
    const s = U * zoom;
    const px = (k.x + PAD) * s, py = (k.y + PAD) * s;
    if (px < wrap.scrollLeft || px + s > wrap.scrollLeft + wrap.clientWidth) wrap.scrollLeft = px - wrap.clientWidth / 2;
    if (py < wrap.scrollTop || py + s > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = py - wrap.clientHeight / 2;
  }

  function renderProps() {
    const el = $('#props');
    const keys = selectedKeys();
    if (!keys.length) {
      el.innerHTML = '<p class="hint">キーをクリックで選択 (Shift+クリック / ドラッグで複数選択)。<br>' +
        'ドラッグで移動、矢印キーで 0.25u ずつ移動 (Shift で 1u)。Alt を押しながらドラッグで細かく移動。</p>';
      return;
    }
    if (keys.length > 1) {
      el.innerHTML = '<p>' + keys.length + ' 個のキーを選択中</p>' +
        '<div class="props-grid"><label>幅 W<input data-multi="w" type="number" step="0.25" min="0.25"></label>' +
        '<label>高さ H<input data-multi="h" type="number" step="0.25" min="0.25"></label></div>' +
        '<p class="hint">ツールバーの幅ボタン・回転ボタンもまとめて適用できます。</p>';
      el.querySelectorAll('input[data-multi]').forEach((inp) => {
        inp.addEventListener('change', () => {
          const v = parseFloat(inp.value);
          if (!(v > 0)) return;
          pushUndo();
          keys.forEach((k) => { k[inp.dataset.multi] = v; });
          refresh();
        });
      });
      return;
    }
    const k = keys[0];
    const pos = inference.pos[k.id];
    const dirText = !k.pins ? '' : k.pins[0] === -1 ? 'GND 直結'
      : k.dirs.fwd && k.dirs.rev ? '両方向 (ダイオードなし)'
        : pinText(k.dirs.fwd ? k.pins[0] : k.pins[1]) + ' を LOW にして検出';
    const field = (name, label, step) =>
      '<label>' + label + '<input data-prop="' + name + '" type="number" step="' + step + '" value="' + rnd(k[name]) + '"></label>';
    el.innerHTML =
      '<div class="props-grid">' +
      field('x', 'X', 0.25) + field('y', 'Y', 0.25) + field('w', '幅 W', 0.25) + field('h', '高さ H', 0.25) +
      field('r', '回転°', 5) + field('rx', '中心 RX', 0.25) + field('ry', '中心 RY', 0.25) +
      '</div>' +
      '<label class="props-kc">キーコード<input data-prop="kc" list="kcList" value="' + esc(k.kc || '') + '" placeholder="KC_A"></label>' +
      '<dl class="kv">' +
      '<dt>配線</dt><dd>' + (k.pins ? esc(pinLongText(k.pins[0])) + ' ─ ' + esc(pinLongText(k.pins[1])) : '<span class="muted">未割り当て (選択したままスイッチを押す)</span>') + '</dd>' +
      (k.pins ? '<dt>検出</dt><dd>' + esc(dirText) + '</dd>' : '') +
      (pos ? '<dt>マトリクス</dt><dd>行 ' + pos[0] + ' / 列 ' + pos[1] + '</dd>' : '') +
      (k.label ? '<dt>KLE 刻印</dt><dd>' + esc(k.label.replace(/\n/g, ' ')) + '</dd>' : '') +
      '</dl>';
    el.querySelectorAll('input[data-prop]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const name = inp.dataset.prop;
        pushUndo();
        if (name === 'kc') k.kc = inp.value.trim() || 'KC_NO';
        else {
          const v = parseFloat(inp.value);
          if (!isFinite(v) || ((name === 'w' || name === 'h') && v <= 0)) { refresh(); return; }
          if (name === 'r' && v && !k.r && !k.rx && !k.ry) { k.rx = k.x; k.ry = k.y; }
          k[name] = v;
        }
        refresh();
      });
    });
  }

  function renderMatrix() {
    const el = $('#matrixInfo');
    const inf = inference;
    let html = '';
    inf.errors.forEach((e) => { html += '<div class="msg err">' + esc(e) + '</div>'; });
    if (inf.mode === 'empty') {
      el.innerHTML = html + '<p class="hint">スイッチを押すと、行ピン・列ピン・ダイオードの向きを自動で判定します。</p>';
      return;
    }
    if (inf.mode === 'direct') {
      html += '<dl class="matrix-summary"><dt>配線方式</dt><dd>直結 (各スイッチ ─ GND)</dd>' +
        '<dt>マトリクス</dt><dd>1 × ' + inf.cols.length + '</dd>' +
        '<dt>ピン</dt><dd>' + inf.cols.map((p) => '<span class="pinchip">' + esc(pinText(p)) + '</span>').join('') + '</dd></dl>';
    } else if (inf.mode === 'matrix') {
      const diodeText = inf.hasDiodes === false ? 'なし' : inf.diode + (inf.hasDiodes === 'mixed' ? ' (一部なし)' : '');
      html += '<dl class="matrix-summary">' +
        '<dt>マトリクス</dt><dd><b>' + inf.rows.length + ' 行 × ' + inf.cols.length + ' 列</b></dd>' +
        '<dt>ダイオード</dt><dd>' + esc(diodeText) + '</dd>' +
        '<dt>行ピン</dt><dd>' + inf.rows.map((p) => '<span class="pinchip role-row">' + esc(pinText(p)) + '</span>').join('') + '</dd>' +
        '<dt>列ピン</dt><dd>' + inf.cols.map((p) => '<span class="pinchip role-col">' + esc(pinText(p)) + '</span>').join('') + '</dd>' +
        '</dl>';
      // 表
      const cell = {};
      project.keys.forEach((k) => { const p = inf.pos[k.id]; if (p) cell[p[0] + ',' + p[1]] = k; });
      html += '<div class="mtable-wrap"><table class="mtable"><tr><th></th>' +
        inf.cols.map((p, c) => '<th title="' + esc(pinLongText(p)) + '">' + c + '<br>' + esc(pinText(p)) + '</th>').join('') + '</tr>';
      inf.rows.forEach((rp, r) => {
        html += '<tr><th title="' + esc(pinLongText(rp)) + '">' + r + ' ' + esc(pinText(rp)) + '</th>';
        inf.cols.forEach((cp, c) => {
          const k = cell[r + ',' + c];
          const isDown = k && pressed.has(pairKey(k.pins));
          html += '<td class="' + (k ? 'has' : '') + (isDown ? ' pressed' : '') + '">' + (k ? esc(KC.display(k.kc) || '●') : '') + '</td>';
        });
        html += '</tr>';
      });
      html += '</table></div>';
      html += '<label class="check"><input type="checkbox" id="optSwap"' + (project.meta.swap ? ' checked' : '') + '> 行と列を入れ替える</label>' +
        '<p class="hint">行・列はキーの位置から自動で判断しています。逆になっている場合はチェックしてください (ダイオード方向も入れ替わります)。</p>';
    }
    inf.warnings.forEach((w) => { html += '<div class="msg warn">' + esc(w) + '</div>'; });
    el.innerHTML = html;
    const sw = $('#optSwap');
    if (sw) sw.addEventListener('change', () => { project.meta.swap = sw.checked; refresh(); });
  }

  function renderPins() {
    const el = $('#pinList');
    if (!project.pins.length) { el.innerHTML = '<span class="muted">接続するとピンの一覧が表示されます</span>'; return; }
    const active = new Set();
    pressed.forEach((_, pk) => pk.split(':').forEach((p) => active.add(+p)));
    const used = new Set();
    project.keys.forEach((k) => { if (k.pins) k.pins.forEach((p) => used.add(p)); });
    let html = '<table><tr><th>使用</th><th>シルク</th><th>QMK</th><th>役割</th><th>キー数</th></tr>';
    project.pins.forEach((p) => {
      let role = '';
      if (p.idx in inference.rowOfPin) role = '<span class="role-row">行 ' + inference.rowOfPin[p.idx] + '</span>';
      else if (p.idx in inference.colOfPin) role = '<span class="role-col">' + (inference.mode === 'direct' ? '直結 ' : '列 ') + inference.colOfPin[p.idx] + '</span>';
      const n = project.keys.filter((k) => k.pins && k.pins.includes(p.idx)).length;
      html += '<tr class="' + (active.has(p.idx) ? 'active ' : '') + (p.disabled ? 'disabled' : '') + '">' +
        '<td><input type="checkbox" data-pin="' + p.idx + '"' + (p.disabled ? '' : ' checked') + '></td>' +
        '<td>' + esc(p.label) + '</td><td>' + esc(p.qmk) + '</td><td>' + role + '</td><td>' + (n || '') + '</td></tr>';
    });
    html += '</table>';
    el.innerHTML = html;
    el.querySelectorAll('input[data-pin]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const p = pinOf(+cb.dataset.pin);
        p.disabled = !cb.checked;
        if (p.disabled && used.has(p.idx)) toast('このピンを使うキーが既にあります。不要なら削除してください。');
        refresh();
      });
    });
  }

  function renderStatus() {
    const total = project.keys.length;
    const assigned = project.keys.filter((k) => k.pins).length;
    const withKc = project.keys.filter((k) => k.kc && k.kc !== 'KC_NO').length;
    let s = 'キー ' + total + ' 個 / スイッチ割り当て済み ' + assigned + ' / キーコード設定済み ' + withKc;
    if (inference.mode === 'matrix') s += ' / マトリクス ' + inference.rows.length + '×' + inference.cols.length + ' ' + inference.diode;
    if (inference.mode === 'direct') s += ' / 直結 ' + inference.cols.length + ' ピン';
    $('#statusbar').textContent = s;
    $('#btnUndo').disabled = !undoStack.length;
    $('#btnRedo').disabled = !redoStack.length;
    $('#zoomLabel').textContent = Math.round(zoom * 100) + '%';
  }

  // ---------------------------------------------------------------- マウス操作
  function toUnits(e) {
    const svg = $('#board');
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return { x: p.x / U, y: p.y / U };
  }

  function snap(v, step) { return Math.round(v / step) * step; }

  function initBoardEvents() {
    const svg = $('#board');
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      $('#canvasWrap').focus({ preventScroll: true });
      const pt = toUnits(e);
      const g = e.target.closest('.key');
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      if (g) {
        const id = +g.dataset.id;
        let toggledOff = false;
        if (additive) {
          if (selection.has(id)) { selection.delete(id); toggledOff = true; } else selection.add(id);
        } else if (!selection.has(id)) selection = new Set([id]);
        drag = toggledOff ? null : {
          type: 'move', start: pt, id: id, additive: additive, moved: false,
          orig: new Map(selectedKeys().map((k) => [k.id, { x: k.x, y: k.y, rx: k.rx, ry: k.ry }])),
        };
      } else {
        drag = { type: 'marquee', start: pt, cur: pt, moved: false, additive: additive, base: new Set(additive ? selection : []) };
        if (!additive) selection = new Set();
      }
      svg.setPointerCapture(e.pointerId);
      renderBoard();
      renderProps();
    });

    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const pt = toUnits(e);
      if (drag.type === 'move') {
        const step = e.altKey ? 0.05 : 0.25;
        const dx = snap(pt.x - drag.start.x, step), dy = snap(pt.y - drag.start.y, step);
        if (!drag.moved) {
          if (Math.abs(pt.x - drag.start.x) < 0.15 && Math.abs(pt.y - drag.start.y) < 0.15) return;
          pushUndo();
          drag.moved = true;
        }
        drag.orig.forEach((o, id) => {
          const k = keyById(id);
          if (!k) return;
          k.x = rnd(o.x + dx); k.y = rnd(o.y + dy);
          if (k.r) { k.rx = rnd(o.rx + dx); k.ry = rnd(o.ry + dy); }
        });
        renderBoard();
      } else {
        drag.cur = pt;
        if (!drag.moved && Math.abs(pt.x - drag.start.x) + Math.abs(pt.y - drag.start.y) > 0.1) drag.moved = true;
        if (drag.moved) {
          const x1 = Math.min(drag.start.x, pt.x), x2 = Math.max(drag.start.x, pt.x);
          const y1 = Math.min(drag.start.y, pt.y), y2 = Math.max(drag.start.y, pt.y);
          selection = new Set(drag.base);
          project.keys.forEach((k) => {
            const c = Matrix.center(k);
            if (c[0] >= x1 && c[0] <= x2 && c[1] >= y1 && c[1] <= y2) selection.add(k.id);
          });
        }
        renderBoard();
      }
    });

    const end = (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.type === 'move') {
        if (!d.moved && !d.additive) selection = new Set([d.id]);
        if (d.moved) { refresh(); return; }
      } else if (!d.moved) {
        // 空白をクリック → 次のキーの追加位置
        project.cursor = { x: Math.max(0, Math.floor(d.start.x * 4) / 4), y: Math.max(0, Math.floor(d.start.y * 4) / 4) };
      }
      try { $('#board').releasePointerCapture(e.pointerId); } catch (err) { /* noop */ }
      refresh();
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    svg.addEventListener('dblclick', (e) => {
      if (e.target.closest('.key')) {
        const inp = document.querySelector('#props input[data-prop="kc"]');
        if (inp) { inp.focus(); inp.select(); }
      }
    });
  }

  // ---------------------------------------------------------------- キーボード操作
  function isTyping(e) {
    const t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }

  function initKeyboard() {
    document.addEventListener('keydown', (e) => {
      if (!$('#portModal').hidden) return;
      if (!$('#modal').hidden) { if (e.key === 'Escape') closeModal(); return; }
      if (isTyping(e)) return;

      if (learnMode) {
        const kc = KC.CODE_TO_KC[e.code];
        e.preventDefault();
        const k = singleSelected();
        if (!k) { toast('キーコードを設定するキーをクリックで選んでください'); return; }
        if (!kc) { toast('このキー (' + e.code + ') には対応していません。右のパネルで直接入力してください'); return; }
        pushUndo();
        k.kc = kc;
        const next = nextKey(k);
        selection = new Set(next ? [next.id] : []);
        if (next) scrollIntoView(next);
        refresh();
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); selection = new Set(project.keys.map((k) => k.id)); refresh(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(); return; }

      const keys = selectedKeys();
      const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (arrows[e.key]) {
        e.preventDefault();
        const step = e.shiftKey ? 1 : e.altKey ? 0.05 : 0.25;
        const d = arrows[e.key];
        if (keys.length) {
          pushUndo();
          keys.forEach((k) => {
            k.x = rnd(k.x + d[0] * step); k.y = rnd(k.y + d[1] * step);
            if (k.r) { k.rx = rnd(k.rx + d[0] * step); k.ry = rnd(k.ry + d[1] * step); }
          });
        } else {
          project.cursor = { x: Math.max(0, rnd(project.cursor.x + d[0] * step)), y: Math.max(0, rnd(project.cursor.y + d[1] * step)) };
        }
        refresh();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
      if (e.key === 'Escape') { selection = new Set(); refresh(); return; }
      if (e.key === 'Enter') { e.preventDefault(); newRow(); return; }
    });
  }

  // ---------------------------------------------------------------- 編集コマンド
  function deleteSelected() {
    const keys = selectedKeys();
    if (!keys.length) return;
    pushUndo();
    project.keys = project.keys.filter((k) => !selection.has(k.id));
    selection = new Set();
    refresh();
  }

  function duplicate() {
    const keys = selectedKeys();
    if (!keys.length) return;
    pushUndo();
    const ys = keys.map((k) => k.y + k.h);
    const dy = Math.max(...ys) - Math.min(...keys.map((k) => k.y));
    selection = new Set();
    keys.forEach((k) => {
      const c = makeKey(k.x, k.y + dy, { w: k.w, h: k.h, r: k.r, rx: k.rx, ry: k.r ? k.ry + dy : 0, kc: k.kc });
      selection.add(c.id);
    });
    refresh();
  }

  function newRow() {
    const last = project.keys.filter((k) => k.pins).slice(-1)[0];
    const y = last && project.cursor.x > 0 ? Math.max(project.cursor.y, last.y) : project.cursor.y;
    project.cursor = { x: 0, y: rnd(Math.floor(y) + 1) };
    refresh();
    toast('次のキーは ' + (project.cursor.y + 1) + ' 行目の左端に追加されます', 1500);
  }

  function setWidth(w) {
    const keys = selectedKeys();
    if (!keys.length) { toast('先にキーを選択してください'); return; }
    pushUndo();
    // 同じ行で右側にあるキーを、幅の増減分だけずらして重ならないようにする
    keys.slice().sort((a, b) => a.x - b.x).forEach((k) => {
      const delta = w - k.w;
      if (!delta) return;
      const edge = k.x + k.w - 0.01;
      if (!k.r) {
        project.keys.forEach((o) => {
          if (o !== k && !o.r && Math.abs(o.y - k.y) < 0.01 && o.x >= edge) o.x = rnd(o.x + delta);
        });
      }
      k.w = w;
    });
    refresh();
  }

  function rotate(delta) {
    const keys = selectedKeys();
    if (!keys.length) { toast('先にキーを選択してください'); return; }
    pushUndo();
    // 選択したキー全体の左上を回転中心にする (既に回転していればその中心を使う)
    const base = keys.find((k) => k.r) || null;
    const rx = base ? base.rx : Math.min(...keys.map((k) => k.x));
    const ry = base ? base.ry : Math.min(...keys.map((k) => k.y));
    keys.forEach((k) => {
      if (!k.r) { k.rx = rx; k.ry = ry; }
      k.r = ((k.r || 0) + delta + 540) % 360 - 180;
      if (k.r === 0) { k.rx = 0; k.ry = 0; }
    });
    refresh();
  }

  function guessKeycodes() {
    const keys = selectedKeys().length ? selectedKeys() : project.keys;
    const xs = project.keys.map((k) => Matrix.center(k)[0]);
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    pushUndo();
    let n = 0;
    keys.forEach((k) => {
      if (k.kc && k.kc !== 'KC_NO') return;
      const g = KC.guessFromLegend(k.label || '', k.w, Matrix.center(k)[0] > mid);
      if (g !== 'KC_NO') { k.kc = g; n++; }
    });
    toast(n + ' 個のキーにキーコードを設定しました' + (n ? '' : ' (KLE の刻印があるキーのみ推測できます)'));
    refresh();
  }

  // ---------------------------------------------------------------- ファイル
  function download(name, content, type) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: type || 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function saveProject() {
    download(Ex.folderName(project.meta.name) + '.kbmm.json', JSON.stringify(project, null, 2));
  }

  let fileMode = 'open';
  function openFile(mode) {
    fileMode = mode;
    const fi = $('#fileInput');
    fi.value = '';
    fi.click();
  }

  function importKleText(text) {
    let parsed;
    try { parsed = KLE.deserialize(KLE.parseLenient(text)); } catch (e) {
      alert('KLE データを読み込めませんでした: ' + e.message);
      return;
    }
    if (!parsed.keys.length) { alert('キーが見つかりませんでした'); return; }
    let replace = true;
    if (project.keys.length) {
      replace = confirm('今あるキー (' + project.keys.length + ' 個) を削除して、読み込んだ配列に置き換えますか？\n\n' +
        '[OK] 置き換える / [キャンセル] 今のキーの下に追加する');
    }
    pushUndo();
    let offY = 0;
    if (replace) project.keys = [];
    else offY = Math.ceil(bounds().h - 3) + 1;
    const xs = parsed.keys.map((k) => k.x + k.w / 2);
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    const added = parsed.keys.map((k) => makeKey(k.x, k.y + offY, {
      w: k.w, h: k.h, r: k.r, rx: k.rx, ry: k.r || k.ry ? k.ry + offY : 0, label: k.label,
      kc: KC.guessFromLegend(k.label, k.w, k.x + k.w / 2 > mid),
    }));
    if (parsed.meta && parsed.meta.name && (project.meta.name === 'My Keyboard' || replace)) project.meta.name = parsed.meta.name;
    project.cursor = { x: 0, y: Math.ceil(Math.max(...project.keys.map((k) => k.y + k.h))) + 1 };
    const first = KLE.sortKeys(added)[0];
    selection = new Set(first ? [first.id] : []);
    fillMetaForm();
    refresh();
    toast(added.length + ' 個のキーを読み込みました。選択中のキーに対応するスイッチを押すと、順に割り当てられます。', 5000);
  }

  function initFiles() {
    $('#fileInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const text = await f.text();
      let obj = null;
      try { obj = JSON.parse(text); } catch (err) { /* KLE の Raw data かもしれない */ }
      if (obj && obj.app === 'kb-matrix-mapper') {
        if (project.keys.length && !confirm('現在の作業内容を破棄して開きますか？')) return;
        pushUndo();
        project = normalizeProject(obj);
        selection = new Set();
        fillMetaForm();
        refresh();
        toast('プロジェクトを開きました');
        return;
      }
      importKleText(text);
    });
  }

  // ---------------------------------------------------------------- 書き出し
  let modalPayload = null;

  function openModal(title, text, filename, notes) {
    $('#modalTitle').textContent = title;
    $('#modalBody').textContent = text;
    $('#modalNotes').innerHTML = (notes || []).map((n) => '<div class="msg warn">' + esc(n) + '</div>').join('');
    modalPayload = { text: text, filename: filename };
    $('#modal').hidden = false;
  }

  function closeModal() { $('#modal').hidden = true; }

  function doExport(kind) {
    readMetaForm();
    if (kind === 'kle') {
      openModal('KLE JSON (keyboard-layout-editor.com で読み込めます)', JSON.stringify(Ex.kleJson(project), null, 2),
        Ex.folderName(project.meta.name) + '.kle.json');
      return;
    }
    const prep = Ex.prepare(project, inference);
    if (prep.problems.length) { alert('書き出せません:\n\n' + prep.problems.join('\n')); return; }
    try {
      const name = Ex.folderName(project.meta.name);
      const json = (o) => JSON.stringify(o, null, 2) + '\n';
      if (kind === 'via') {
        openModal('VIA 用 JSON', json(Ex.viaJson(project, inference, prep)), name + '.via.json',
          prep.notes.concat(['VIA (usevia.app) の Settings で「Show Design tab」を有効にし、Design タブからこのファイルを読み込みます。']));
      } else if (kind === 'vial') {
        openModal('Vial 用 vial.json', json(Ex.vialJson(project, inference, prep)), 'vial.json',
          prep.notes.concat(['vial.json は vial-qmk の keyboards/<名前>/keymaps/vial/ に置いてビルドします。ZIP 一式にはすべて含まれています。']));
      } else if (kind === 'keyboard') {
        openModal('QMK keyboard.json', json(Ex.keyboardJson(project, inference, prep)), 'keyboard.json', prep.notes);
      } else if (kind === 'keymap') {
        openModal('keymap.c', Ex.keymapC(prep), 'keymap.c', prep.notes);
      } else if (kind === 'zip') {
        const files = Ex.qmkFiles(project, inference, prep);
        download(name + '_qmk.zip', new Blob([window.Zip.makeZip(files)], { type: 'application/zip' }));
        const msg = files.length + ' 個のファイルを ZIP で書き出しました。';
        toast(prep.notes.length ? msg + ' ' + prep.notes[0] : msg, 5000);
      }
    } catch (e) {
      alert('書き出しに失敗しました: ' + e.message);
    }
  }

  function fillMetaForm() {
    const m = project.meta;
    $('#metaName').value = m.name;
    $('#metaManufacturer').value = m.manufacturer;
    $('#metaMaintainer').value = m.maintainer;
    $('#metaVid').value = m.vid;
    $('#metaPid').value = m.pid;
    $('#metaTarget').value = m.target;
  }

  function readMetaForm() {
    const m = project.meta;
    m.name = $('#metaName').value.trim() || 'My Keyboard';
    m.manufacturer = $('#metaManufacturer').value.trim();
    m.maintainer = $('#metaMaintainer').value.trim();
    m.vid = $('#metaVid').value.trim() || '0xFEED';
    m.pid = $('#metaPid').value.trim() || '0x0000';
    m.target = $('#metaTarget').value;
    scheduleSave();
  }

  // ---------------------------------------------------------------- USB デバイスの判別 / デスクトップ版
  const REPO_URL = 'https://github.com/happytaan/kb-matrix-mapper';
  const VENDORS = {
    0x2341: 'Arduino', 0x2A03: 'Arduino', 0x1B4F: 'SparkFun', 0x2E8A: 'Raspberry Pi (RP2040)', 0x239A: 'Adafruit',
    0x1A86: 'CH340 USB シリアル', 0x0403: 'FTDI USB シリアル', 0x10C4: 'CP210x USB シリアル',
  };
  const PROBE_VIDS = new Set([0x2341, 0x2A03, 0x1B4F, 0x2E8A, 0x239A]);
  // Pro Micro 等の書き込み待ち (Caterina ブートローダー)。書き込みの邪魔をしないよう自動接続しない
  const BOOTLOADERS = new Set(['2341:0036', '2341:0037', '2A03:0036', '1B4F:9203', '1B4F:9205']);

  function usbId(v) {
    if (typeof v === 'number') return v;
    if (v == null || v === '') return null;
    const s = String(v).trim();
    const n = /^0x/i.test(s) ? parseInt(s, 16) : parseInt(s, 10);
    return isFinite(n) ? n : null;
  }
  function hexId(n) { return n == null ? '????' : n.toString(16).toUpperCase().padStart(4, '0'); }
  function isBootloader(vid, pid) { return vid != null && BOOTLOADERS.has(hexId(vid) + ':' + hexId(pid)); }

  let portChoice = null;

  function choosePort(id) {
    $('#portModal').hidden = true;
    window.kbmmDesktop.choosePort(id || '');
    portChoice = null;
  }

  function showPortPicker(ports) {
    const list = ports.map((p) => {
      const vid = usbId(p.vendorId), pid = usbId(p.productId);
      const boot = isBootloader(vid, pid);
      return Object.assign({}, p, { vid: vid, pid: pid, boot: boot, likely: vid != null && PROBE_VIDS.has(vid) && !boot });
    }).sort((a, b) => (b.likely - a.likely) || String(a.portName).localeCompare(String(b.portName)));
    if (!list.some((p) => p.portId === portChoice)) portChoice = null;
    if (!portChoice) {
      const likely = list.filter((p) => p.likely);
      if (likely.length === 1) portChoice = likely[0].portId;
    }
    const el = $('#portList');
    if (!list.length) {
      el.innerHTML = '<div class="port-empty">シリアルポートが見つかりません。<br>キーボードを USB で接続してください。</div>';
    } else {
      el.innerHTML = list.map((p) => {
        const badges = (p.likely ? '<span class="badge good">KBProbe の候補</span>' : '') +
          (p.boot ? '<span class="badge boot">ブートローダー (書き込み待ち)</span>' : '');
        const vendor = p.vid != null && VENDORS[p.vid] ? VENDORS[p.vid] + ' / ' : '';
        const meta = esc(p.portName) + (p.vid != null ? ' / ' + esc(vendor) + 'USB ' + hexId(p.vid) + ':' + hexId(p.pid) : '') +
          (p.serialNumber ? ' / S/N ' + esc(p.serialNumber) : '');
        return '<button class="port-item' + (p.portId === portChoice ? ' chosen' : '') + '" data-id="' + esc(p.portId) + '">' +
          '<span class="port-name">' + esc(p.displayName || p.portName || '不明なデバイス') + badges + '</span>' +
          '<span class="port-meta">' + meta + '</span></button>';
      }).join('');
      el.querySelectorAll('.port-item').forEach((b) => {
        b.addEventListener('click', () => { portChoice = b.dataset.id; showPortPicker(ports); });
        b.addEventListener('dblclick', () => choosePort(b.dataset.id));
      });
    }
    $('#portOk').disabled = !portChoice;
    $('#portModal').hidden = false;
  }

  function initDesktop() {
    const d = window.kbmmDesktop;
    const fw = $('#fwLinks');
    if (!d) {
      fw.innerHTML = '<a href="' + REPO_URL + '/releases/latest" target="_blank" rel="noopener">ファームウェア・アプリを入手</a>' +
        '<a href="' + REPO_URL + '#readme" target="_blank" rel="noopener">使い方</a>';
      return;
    }
    document.body.classList.add('desktop');
    fw.innerHTML = '<button id="btnFwFolder">ファームウェアのフォルダを開く</button>';
    $('#btnFwFolder').addEventListener('click', async () => {
      const err = await d.openFirmwareFolder();
      if (err) toast('フォルダを開けませんでした: ' + err);
    });
    d.onSerialPorts(showPortPicker);
    $('#portOk').addEventListener('click', () => { if (portChoice) choosePort(portChoice); });
    $('#portCancel').addEventListener('click', () => choosePort(''));
    $('#portClose').addEventListener('click', () => choosePort(''));
    document.addEventListener('keydown', (e) => {
      if ($('#portModal').hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); choosePort(''); }
      if (e.key === 'Enter' && portChoice) { e.preventDefault(); e.stopImmediatePropagation(); choosePort(portChoice); }
    }, true);
  }

  // ---------------------------------------------------------------- 初期化
  function init() {
    const sel = $('#metaTarget');
    Object.keys(Ex.TARGETS).forEach((k) => {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = Ex.TARGETS[k].label;
      sel.appendChild(o);
    });
    $('#kcList').innerHTML = KC.ALL.map((k) => '<option value="' + esc(k) + '">').join('');
    const wb = $('#widthBtns');
    WIDTHS.forEach((w) => {
      const b = document.createElement('button');
      b.textContent = w;
      b.title = '幅を ' + w + 'u にする';
      b.addEventListener('click', () => setWidth(w));
      wb.appendChild(b);
    });

    if (!window.Devices.supported) {
      $('#serialUnsupported').hidden = false;
      $('#btnConnect').disabled = true;
    } else {
      navigator.serial.addEventListener('connect', (e) => {
        const port = e.target && e.target.open ? e.target : e.port;
        if (device || !port) return;
        const i = port.getInfo ? port.getInfo() : {};
        if (isBootloader(i.usbVendorId, i.usbProductId)) { log('--- ブートローダーが接続されました (書き込み中のため自動接続しません)'); return; }
        log('--- USB デバイスが接続されました');
        setTimeout(() => { if (!device) connectSerial(port); }, 600);
      });
      navigator.serial.addEventListener('disconnect', (e) => {
        const port = e.target && e.target.open ? e.target : e.port;
        if (device && device.port === port) device.close();
      });
      // 以前に許可したポートが 1 つだけ繋がっていれば自動で接続
      navigator.serial.getPorts().then((ports) => {
        ports = ports.filter((p) => { const i = p.getInfo ? p.getInfo() : {}; return !isBootloader(i.usbVendorId, i.usbProductId); });
        if (ports.length === 1 && !device) connectSerial(ports[0]);
      });
    }

    $('#btnConnect').addEventListener('click', () => connectSerial());
    $('#btnDemo').addEventListener('click', connectDemo);
    $('#btnDisconnect').addEventListener('click', () => { if (device) device.close(); });
    $('#optDemoNoDiode').addEventListener('change', (e) => { if (device && device.kind === 'demo') device.noDiode = e.target.checked; });
    $('#optAutoAdd').addEventListener('change', () => renderBoard());
    $('#btnNewRow').addEventListener('click', newRow);
    $('#btnAddKey').addEventListener('click', () => {
      pushUndo();
      const c = project.cursor;
      const k = makeKey(c.x, c.y);
      c.x = rnd(c.x + 1);
      selection = new Set([k.id]);
      refresh();
    });
    $('#btnDelete').addEventListener('click', deleteSelected);
    $('#btnUnassign').addEventListener('click', () => {
      const keys = selectedKeys().filter((k) => k.pins);
      if (!keys.length) { toast('スイッチが割り当てられたキーを選択してください'); return; }
      pushUndo();
      keys.forEach((k) => { k.pins = null; k.dirs = {}; });
      refresh();
      toast('割り当てを解除しました。選択したままスイッチを押すと再割り当てできます。');
    });
    $('#btnTall').addEventListener('click', () => {
      const keys = selectedKeys();
      if (!keys.length) { toast('先にキーを選択してください'); return; }
      pushUndo();
      keys.forEach((k) => { k.h = k.h === 2 ? 1 : 2; });
      refresh();
    });
    $('#btnRotL').addEventListener('click', () => rotate(-15));
    $('#btnRotR').addEventListener('click', () => rotate(15));
    $('#btnUndo').addEventListener('click', undo);
    $('#btnRedo').addEventListener('click', redo);
    $('#btnLearn').addEventListener('click', () => {
      learnMode = !learnMode;
      $('#btnLearn').classList.toggle('on', learnMode);
      $('#learnBanner').hidden = !learnMode;
      if (learnMode && !singleSelected()) {
        const first = orderedKeys()[0];
        if (first) selection = new Set([first.id]);
        refresh();
      }
      $('#canvasWrap').focus({ preventScroll: true });
    });
    $('#btnGuessKc').addEventListener('click', guessKeycodes);
    $('#btnZoomIn').addEventListener('click', () => { zoom = Math.min(2, rnd(zoom + 0.1)); refresh(); });
    $('#btnZoomOut').addEventListener('click', () => { zoom = Math.max(0.4, rnd(zoom - 0.1)); refresh(); });

    $('#btnNew').addEventListener('click', () => {
      if (project.keys.length && !confirm('現在の作業内容を破棄して新規作成しますか？ (必要なら先に「保存」してください)')) return;
      const pins = project.pins, mcu = project.mcu;
      project = newProject();
      project.pins = pins.map((p) => Object.assign({}, p, { disabled: false }));
      project.mcu = mcu;
      if (mcu === 'RP2040') project.meta.target = 'rp2040';
      undoStack = []; redoStack = [];
      selection = new Set();
      fillMetaForm();
      refresh();
    });
    $('#btnOpen').addEventListener('click', () => openFile('open'));
    $('#btnSave').addEventListener('click', saveProject);
    $('#btnImportKle').addEventListener('click', () => openFile('kle'));

    ['#metaName', '#metaManufacturer', '#metaMaintainer', '#metaVid', '#metaPid', '#metaTarget'].forEach((s) => {
      $(s).addEventListener('change', readMetaForm);
    });
    document.querySelectorAll('[data-export]').forEach((b) => b.addEventListener('click', () => doExport(b.dataset.export)));

    $('#modalClose').addEventListener('click', closeModal);
    $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
    $('#modalCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(modalPayload.text); toast('コピーしました'); } catch (e) { toast('コピーできませんでした'); }
    });
    $('#modalDownload').addEventListener('click', () => download(modalPayload.filename, modalPayload.text,
      modalPayload.filename.endsWith('.c') ? 'text/plain' : 'application/json'));

    initDesktop();
    initBoardEvents();
    initKeyboard();
    initFiles();
    fillMetaForm();
    refresh();
  }

  // テスト用に一部を公開
  window.KBMM = {
    get project() { return project; },
    get inference() { return inference; },
    importKleText: importKleText,
    handleLine: onDeviceLine,
  };

  init();
})();
