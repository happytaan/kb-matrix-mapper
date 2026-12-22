/* KB Matrix Mapper – 画面とエディタ */
(function () {
  'use strict';

  const U = 54;                 // 1u のピクセル数 (ズーム 100%)
  // 配列の表示: キーボード全体が画面の中央に収まるように自動で拡大・縮小する
  const VIEW = { top: 70, bottom: 84, side: 32, min: 0.3, max: 1.6 };   // 上下は案内バナーとツールバーの分を空ける
  const STORAGE_KEY = 'kbmm.project.v1';
  const WIDTHS = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.75, 3, 6.25, 7];
  const REPO_URL = 'https://github.com/happytaan/kb-matrix-mapper';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const KC = window.Keycodes, KLE = window.KLE, Matrix = window.Matrix, Ex = window.Exporters, Flash = window.Flash;
  const icon = window.Icons.icon;
  const desktop = window.kbmmDesktop || null;
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* noop */ } },
  };

  // ---------------------------------------------------------------- 状態
  // 起動するたびに新しいプロジェクトで STEP 1 (接続) から始める。
  // 前回の作業 (自動保存) は「前回の作業」として取っておき、ファイル → 前回の作業を開く で戻せる
  const PREV_KEY = 'kbmm.prev.v1';
  const stored = loadStored();
  if (stored && stored.keys.length) ls.set(PREV_KEY, { project: stored, step: ls.get('kbmm.step', 0), at: Date.now() });
  let project = newProject();
  if (stored) project.meta.target = stored.meta.target;
  let inference = Matrix.infer([], {});
  let selection = new Set();
  const pressed = new Map();    // "p:q" → 押下中の方向数
  let undoStack = [], redoStack = [];
  let learnMode = false;
  let userZoom = 1;              // 1 = 画面に合わせる (拡大・縮小ボタンでこの倍率を掛ける)
  let lastView = null;           // 最後に描いたときの表示範囲 (ドラッグ中はこれを使って画面を動かさない)
  let device = null;
  let pendingHello = null;
  let helloTimer = null;
  let drag = null;
  let step = 1;
  let maxStep = 1;
  let savedState = stateKey();   // 最後に保存した (開いた) ときの内容。違えば「保存していない作業」がある
  let tab = 'km';               // 右のパネル: 'km' = キー・マトリクス, 'pl' = ピン・ログ
  let mode = 'make';            // 'make' = キーボードを作る (6 つの手順), 'convert' = VIA → Vial 変換 (別の画面)
  let highlight = null;         // マトリクス表示で行 / 列にマウスを乗せたとき {kind, index}
  let flashBusy = false;
  let expectProbeUntil = 0;     // KBProbe を書き込んだ直後: 現れたボードに自動接続する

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
      app: 'kb-matrix-mapper', version: 2,
      meta: {
        name: 'My Keyboard', manufacturer: 'Handwired', maintainer: '', vid: '0xFEED', pid: randomPid(),
        target: 'promicro', swap: false, vialUid: randomUid(), order: 'detect', manualRows: null, manualCols: null,
      },
      mcu: null,
      pins: [],
      keys: [],
      cursor: { x: 0, y: 0 },
      nextId: 1,
      detectSeq: 0,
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
    p.detectSeq = Math.max(p.detectSeq || 0, ...p.keys.map((k) => k.detect || 0), 0);
    p.app = 'kb-matrix-mapper';
    return p;
  }

  let saveTimer = null;
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(storeNow, 300);
  }
  function storeNow() {
    clearTimeout(saveTimer);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(project)); } catch (e) { /* 容量超過など */ }
  }

  // ---------------------------------------------------------------- 保存していない作業
  function stateKey() { return JSON.stringify({ meta: project.meta, keys: project.keys }); }
  function isDirty() { return project.keys.length > 0 && stateKey() !== savedState; }
  function markSaved() { savedState = stateKey(); renderDirty(); }
  function renderDirty() {
    const b = $('#btnFileMenu');
    if (!b) return;
    const d = isDirty();
    b.classList.toggle('dirty', d);
    b.title = d ? '保存していない作業があります' : '';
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
    if (idx == null) return '?';
    if (idx === -1) return 'GND';
    const p = pinOf(idx);
    return p ? p.qmk : '#' + idx;
  }
  function pinLongText(idx) {
    if (idx == null) return 'まだ分かりません (この行 / 列のキーを押してください)';
    if (idx === -1) return 'GND';
    const p = pinOf(idx);
    return p ? p.qmk + (p.label && p.label !== p.qmk ? ' (' + p.label + ')' : '') : 'ピン#' + idx;
  }
  function pairKey(pins) { return pins[0] + ':' + pins[1]; }
  function keyById(id) { return project.keys.find((k) => k.id === id); }
  function selectedKeys() { return project.keys.filter((k) => selection.has(k.id)); }
  function orderedKeys() { return KLE.sortKeys(project.keys); }
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  /** ⓘ アイコン (カーソルを合わせると説明が出る)。text の改行はそのまま表示される */
  function info(text) { return '<span class="tip-i" tabindex="0" role="note" aria-label="説明" data-tip="' + esc(text) + '"></span>'; }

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
    toast._t = setTimeout(() => { t.hidden = true; }, ms || 2800);
  }

  function log(line) {
    const el = $('#log');
    const at = new Date().toTimeString().slice(0, 8);
    el.textContent += at + ' ' + line + '\n';
    if (el.textContent.length > 20000) el.textContent = el.textContent.slice(-15000);
    el.scrollTop = el.scrollHeight;
  }

  function setLastEvent(html) {
    const el = $('#lastEvent');
    el.innerHTML = html;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  // ---------------------------------------------------------------- 手順 (ステップ)
  const STEP_TAB = { 3: 'km', 4: 'km', 5: 'km' };

  function goStep(n) {
    n = Math.max(1, Math.min(6, n));
    const prev = step;
    step = n;
    maxStep = Math.max(maxStep, n);
    ls.set('kbmm.step', step);
    ls.set('kbmm.maxStep', maxStep);
    $$('.pane').forEach((p) => p.classList.toggle('active', +p.dataset.step === n));
    if (STEP_TAB[n] && prev !== n) setTab(STEP_TAB[n]);
    if (n === 5 && prev !== 5) setLearn(true);
    if (n !== 5 && learnMode) setLearn(false);
    if (n === 6) { fillMetaForm(); renderQmkBox(); }
    renderStepper();
    renderGuide();
    renderBanner();
    renderDirty();
    renderBoard();
  }

  function stepDone(n) {
    const assigned = project.keys.filter((k) => k.pins);
    if (n === 1) return project.pins.length > 0 || !!(device && device.ready);
    if (n === 2) return !!(device && device.ready);
    if (n === 3) return assigned.length > 0;
    if (n === 4) return assigned.length > 0 && maxStep >= 5;
    if (n === 5) return assigned.length > 0 && assigned.every((k) => k.kc && k.kc !== 'KC_NO');
    return false;
  }

  function renderStepper() {
    $$('.st').forEach((b) => {
      const n = +b.dataset.step;
      const done = n !== step && stepDone(n);
      b.classList.toggle('active', n === step);
      b.classList.toggle('done', done);
      b.querySelector('.st-num').innerHTML = done ? icon('check') : String(n);
    });
  }

  function setTab(t) {
    tab = t;
    $$('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    $$('.tab-body').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  }

  function renderBanner() {
    const el = $('#banner');
    let ic = 'info', text = '', cls = '';
    const ready = device && device.ready;
    const n = project.keys.filter((k) => k.pins).length;
    if (learnMode) {
      const k = singleSelected();
      cls = 'learn'; ic = 'keyboard';
      text = k ? '選択中のキーに設定するキーを、PC のキーボードで押してください' : '設定するキーをクリックで選んでください';
    } else if (step === 1) { ic = 'bolt'; text = 'マイコンに KBProbe を書き込みます (左のパネル)'; }
    else if (step === 2) { ic = 'usb'; text = ready ? '接続しました。スイッチを押してみましょう' : 'キーボードを USB でつないで「接続」を押してください'; }
    else if (step === 3) {
      ic = 'keyboard';
      const leftFixed = isFixed() ? project.keys.filter((k) => k.m && !k.pins).length : 0;
      if (!ready) text = 'キーボードが接続されていません (STEP 2)';
      else if (leftFixed) text = '青いキーのスイッチを押してください (あと ' + leftFixed + ' 個。行と列が分かれば残りは自動で埋まります)';
      else if (singleSelected() && !singleSelected().pins) text = '選択中の点線のキーに割り当てるスイッチを押してください';
      else text = n ? n + ' 個のキーを記録しました。続けて押してください' : 'スイッチを左上から順に 1 つずつ押してください';
    } else if (step === 4) { ic = 'pointer'; text = 'キーをドラッグして、実際の位置・大きさに合わせます'; }
    else if (step === 5) { ic = 'keyboard'; text = 'キーを選んで、左の一覧か右の「キーコード」から設定します'; }
    else if (step === 6) { ic = 'sparkles'; text = 'キーボード名などを入力して書き出します'; }
    el.className = 'banner' + (cls ? ' ' + cls : '');
    el.innerHTML = icon(ic) + '<span>' + esc(text) + '</span>';
  }

  function renderGuide() {
    const inf = inference;
    const assigned = project.keys.filter((k) => k.pins);
    $('#statKeys').textContent = assigned.length;
    $('#statMatrix').textContent = inf.mode === 'matrix' ? inf.rows.length + '×' + inf.cols.length : inf.mode === 'direct' ? '直結' : '—';
    $('#statDiode').textContent = inf.mode !== 'matrix' ? '—' : inf.hasDiodes === false ? 'なし' : inf.diode === 'COL2ROW' ? 'C→R' : 'R→C';
    $('#statDiode').title = inf.mode === 'matrix' ? inf.diode : '';
    const withKc = assigned.filter((k) => k.kc && k.kc !== 'KC_NO').length;
    $('#kcCount').textContent = withKc + ' / ' + assigned.length;
    $('#kcBar').style.width = assigned.length ? (withKc / assigned.length * 100) + '%' : '0';
    const mm = $('#miniMatrix');
    if (inf.mode === 'matrix' || inf.mode === 'direct') {
      mm.innerHTML = '<div class="mm-chip">' + icon('grid') +
        (inf.mode === 'matrix'
          ? '<b>' + inf.rows.length + ' × ' + inf.cols.length + '</b><span>マトリクス (' + esc(inf.diode) + ')</span>'
          : '<b>' + inf.cols.length + '</b><span>ピン (直結)</span>') +
        info('行・列の番号は、ピンが反応した順に付けています。\n変えるときは、右の「マトリクス」の「行・列の番号の付け方」で。') + '</div>';
    } else mm.innerHTML = '';
    $('#demoPanel').hidden = !(device && device.kind === 'demo');
    $$('[data-free-only]').forEach((el) => { el.hidden = isFixed(); });
    const vn = viaNoteHtml();
    $$('[data-via-note]').forEach((el) => { if (el.innerHTML !== vn) el.innerHTML = vn; el.hidden = !vn; });
  }

  // ---------------------------------------------------------------- 接続の表示
  function setConn(state, title, detail) {
    const pill = $('#connPill');
    pill.className = 'pill' + (state && state !== 'none' ? ' ' + state : '');
    pill.querySelector('span').textContent = title;
    pill.title = detail || title;
    const card = $('#connCard');
    card.className = 'conn-card' + (state && state !== 'none' ? ' ' + state : '');
    $('#connTitle').textContent = title;
    $('#connStatus').textContent = detail || '';
    $('#btnDisconnect').hidden = !device;
    $('#btnConnect').innerHTML = icon('plug') + (device ? '別のキーボードに接続' : '接続');
    $('#btnConnect').classList.toggle('primary', !device);
    connListeners.forEach((fn) => { try { fn(); } catch (e) { /* noop */ } });
  }
  const connListeners = [];

  // ---------------------------------------------------------------- USB デバイスの判別
  const VENDORS = {
    0x2341: 'Arduino', 0x2A03: 'Arduino', 0x1B4F: 'SparkFun', 0x2E8A: 'Raspberry Pi (RP2040)', 0x239A: 'Adafruit',
    0x1A86: 'CH340 USB シリアル', 0x0403: 'FTDI USB シリアル', 0x10C4: 'CP210x USB シリアル',
  };
  const PROBE_VIDS = new Set([0x2341, 0x2A03, 0x1B4F, 0x2E8A, 0x239A]);
  // Pro Micro 等の書き込み待ち (Caterina ブートローダー) の VID:PID は usbids.js で管理する
  const Usb = window.UsbIds;
  const usbId = Usb.num;
  const hexId = Usb.hex4;
  const isBootloader = Usb.isBootloader;
  // ブラウザ版のポート選択で、既知のブートローダーだけを一覧に出す条件
  const BOOT_FILTERS = Usb.BOOTLOADERS.map((k) => ({ usbVendorId: parseInt(k.slice(0, 4), 16), usbProductId: parseInt(k.slice(5), 16) }));
  function portIds(port) { const i = port && port.getInfo ? port.getInfo() : {}; return { vid: i.usbVendorId, pid: i.usbProductId }; }
  function probeKey(vid, pid) { return vid == null ? '' : hexId(vid) + ':' + hexId(pid); }
  function knownProbes() { return ls.get('kbmm.knownProbes', []); }
  function rememberProbe(info) {
    const k = probeKey(info.usbVendorId, info.usbProductId);
    if (!k) return;
    const list = knownProbes();
    if (!list.includes(k)) { list.push(k); ls.set('kbmm.knownProbes', list.slice(-10)); }
  }
  function isKnownProbe(port) { const i = portIds(port); return knownProbes().includes(probeKey(i.vid, i.pid)); }
  function isLikelyProbe(port) { const i = portIds(port); return i.vid != null && PROBE_VIDS.has(i.vid) && !isBootloader(i.vid, i.pid); }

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
    if (device && device.port === port && device.ready) return;
    if (device) await device.close();
    const i = portIds(port);
    if (isBootloader(i.vid, i.pid)) {
      setConn('err', 'ブートローダーです', '選んだのは書き込み待ち (ブートローダー) のポートです。数秒で消えるため接続できません。' +
        'KBProbe を書き込んだあと USB を挿し直し、「KBProbe の候補」と表示されるポートを選んでください。');
      log('ブートローダーのポートが選ばれたため接続しませんでした (USB ' + hexId(i.vid) + ':' + hexId(i.pid) + ')');
      return;
    }
    const dev = new window.Devices.SerialDevice(port, onDeviceLine, () => onDeviceClosed(dev));
    setConn('wait', '接続しています…', '');
    try {
      await dev.open();
    } catch (e) {
      setConn('err', 'ポートを開けませんでした', openErrorMessage(e));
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
      msg = '他のアプリがこのポートを使っている可能性があります。Arduino IDE のシリアルモニタや、別のウィンドウで開いているこのアプリ ' +
        '(ブラウザ版とデスクトップ版の同時使用を含む) を閉じ、USB を挿し直してからもう一度接続してください。';
      if (isLinux) msg += ' Linux では dialout グループへの追加 (sudo usermod -aG dialout $USER → 再ログイン) が必要です。';
    } else if (name === 'SecurityError' || name === 'NotAllowedError') {
      msg = 'このポートを使う許可がありません。もう一度「接続」からポートを選び直してください。';
    } else {
      msg = 'USB を挿し直してから、もう一度接続してください。';
    }
    return msg + ' [' + name + ': ' + ((e && e.message) || '') + ']';
  }

  async function connectDemo() {
    if (device) await device.close();
    const dev = new window.Devices.DemoDevice(onDeviceLine, () => onDeviceClosed(dev));
    attachDevice(dev);
    await dev.open();
    buildDemoGrid(dev);
    renderGuide();
  }

  function attachDevice(dev) {
    device = dev;
    pressed.clear();
    const i = dev.info || {};
    const ids = i.usbVendorId != null ? 'USB ' + hexId(i.usbVendorId) + ':' + hexId(i.usbProductId) : '';
    setConn('wait', dev.kind === 'demo' ? 'デモ' : '応答を待っています…', (dev.kind === 'demo' ? 'デモデバイス' : 'シリアルポート' + (ids ? ' (' + ids + ')' : '')) + 'を開きました。KBProbe の応答を待っています…');
    log('--- 接続 ' + (dev.kind === 'demo' ? '(デモ)' : ids));
    let tries = 0;
    clearInterval(helloTimer);
    if (dev.kind === 'serial') {
      dev.write('?\n');
      helloTimer = setInterval(() => {
        if (device !== dev || dev.ready) { clearInterval(helloTimer); return; }
        tries++;
        if (tries >= 4) {
          clearInterval(helloTimer);
          setConn('err', '応答がありません', 'ポートは開けましたが KBProbe から応答がありません。KBProbe が書き込まれているか、正しいポートを選んだか確認してください (STEP 1 で書き込めます)。');
          return;
        }
        dev.write('?\n');
      }, 1200);
    }
    renderGuide();
  }

  function onDeviceClosed(dev) {
    if (device !== dev) return;
    device = null;
    pressed.clear();
    clearInterval(helloTimer);
    setConn('none', '未接続', flashBusy ? '書き込みのため切断しました' : '切断されました。キーボードを USB でつないで「接続」を押してください。');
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
        if (pendingHello && device) applyHello(pendingHello);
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
    const first = !device.ready;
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
    if (device.kind === 'serial') rememberProbe(device.info || {});
    const mcuName = h.mcu === 'ATMEGA32U4' ? 'ATmega32U4' : h.mcu;
    setConn('ok', device.kind === 'demo' ? 'デモに接続中' : 'KBProbe に接続中',
      (device.kind === 'demo' ? 'デモ (仮想キーボード 4×12)' : mcuName) + ' / 使えるピン ' + h.pins.length + ' 本');
    fillMetaForm();
    refresh();
    if (first && step <= 2) {
      setTimeout(() => { if (step <= 2) goStep(3); }, 700);
    }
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
        if (isFixed() && inference.pos[key.id]) {
          toast('このスイッチは 行 ' + inference.pos[key.id][0] + ' / 列 ' + inference.pos[key.id][1] + ' のキーです (割り当て済み)。青いキーのスイッチを押してください。', 4000);
        } else {
          toast('このスイッチは既に別のキーに割り当て済みです。割り当て直すには、そのキーで「割当解除」してください。', 4000);
          selection = new Set([key.id]);
        }
      }
      setLastEvent('登録済みのキー <b>' + esc(KC.display(key.kc) || '') + '</b><br><span class="muted">' + esc(desc) + '</span>');
      refresh();
      return;
    }

    const target = singleSelected();
    if (target && !target.pins) {
      const bad = fixedMismatch(target, pins);
      if (bad) {
        setLastEvent('<b>位置が合いません</b><br><span class="muted">' + esc(desc) + ' — ' + esc(bad) + '</span>');
        toast(bad, 5000);
        refresh();
        return;
      }
      pushUndo();
      target.pins = pins;
      target.dirs = { [dir]: true };
      target.detect = ++project.detectSeq;
      const filled = autoFillFixed();
      const next = nextKey(target, (k) => !k.pins);
      selection = new Set(next ? [next.id] : []);
      setLastEvent('<b>割り当てました</b>' + (filled ? ' (ほかに ' + filled + ' 個を自動で割り当て)' : '') +
        '<br><span class="muted">' + esc(desc) + '</span>');
      if (isFixed() && !project.keys.some((k) => k.m && !k.pins)) {
        toast('すべてのキーのピンが分かりました。「次へ」で進んでください。', 5000);
      }
    } else if (isFixed()) {
      setLastEvent('VIA の JSON にないスイッチ<br><span class="muted">' + esc(desc) + ' — 青いキーを選んでから押してください</span>');
    } else if ($('#optAutoAdd').checked) {
      pushUndo();
      const c = project.cursor;
      key = makeKey(c.x, c.y, { pins: pins, dirs: { [dir]: true }, detect: ++project.detectSeq });
      c.x = rnd(c.x + key.w);
      selection = new Set();
      setLastEvent('<b>' + project.keys.filter((k) => k.pins).length + ' 個目</b> のキーを追加<br><span class="muted">' + esc(desc) + '</span>');
      scrollIntoView(key);
    } else {
      setLastEvent('未割り当てのスイッチ<br><span class="muted">' + esc(desc) + ' — キーを選択してから押すと割り当てられます</span>');
    }
    refresh();
  }

  // ---------------------------------------------------------------- VIA の JSON の行・列の番号を使うとき (fixed)
  function isFixed() { return project.meta.order === 'fixed' && project.keys.some((k) => k.m); }

  /** 選択中のキー (VIA の JSON の位置) と、押したスイッチのピンが合わなければ理由を返す */
  function fixedMismatch(k, pins) {
    if (!isFixed() || !k.m || pins[0] === -1) return '';
    const inf = inference;
    if (inf.mode !== 'matrix') return '';
    const sure = (p) => p != null && !inf.unsure.includes(p);
    const rp = inf.rows[k.m[0]], cp = inf.cols[k.m[1]];
    if (sure(rp) && !pins.includes(rp)) {
      return '選択中のキー (行 ' + k.m[0] + ' / 列 ' + k.m[1] + ') の行のピンは ' + pinText(rp) + ' のはずですが、押したスイッチは違うピンです。青いキーのスイッチを押してください。';
    }
    if (sure(cp) && !pins.includes(cp)) {
      return '選択中のキー (行 ' + k.m[0] + ' / 列 ' + k.m[1] + ') の列のピンは ' + pinText(cp) + ' のはずですが、押したスイッチは違うピンです。青いキーのスイッチを押してください。';
    }
    return '';
  }

  /**
   * 行のピンと列のピンが両方分かったキーに、スイッチを押さなくてもピンを割り当てる
   * (行×列のマトリクスなら、行 r と列 c の交点のスイッチは必ず「行 r のピン ─ 列 c のピン」)。
   * 戻り値: 割り当てた数
   */
  function autoFillFixed() {
    if (!isFixed()) return 0;
    let total = 0;
    for (let round = 0; round < 3; round++) {
      const inf = Matrix.infer(project.keys, inferOpts());
      if (inf.mode !== 'matrix' || inf.errors.length || inf.hasDiodes == null) break;
      const sure = (p) => p != null && !inf.unsure.includes(p);
      const used = new Set(project.keys.filter((k) => k.pins).map((k) => pairKey(k.pins)));
      let n = 0;
      project.keys.forEach((k) => {
        if (k.pins || !k.m) return;
        const rp = inf.rows[k.m[0]], cp = inf.cols[k.m[1]];
        if (!sure(rp) || !sure(cp)) return;
        const pins = rp < cp ? [rp, cp] : [cp, rp];
        if (used.has(pairKey(pins))) return;
        const driven = inf.diode === 'COL2ROW' ? rp : cp;
        k.pins = pins;
        k.dirs = inf.hasDiodes === false ? { fwd: true, rev: true } : (driven === pins[0] ? { fwd: true } : { rev: true });
        k.auto = true;
        used.add(pairKey(pins));
        n++;
      });
      total += n;
      if (!n) break;
    }
    return total;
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
  function inferOpts() {
    const m = project.meta;
    return { swap: m.swap, order: m.order || 'detect', manualRows: m.manualRows || [], manualCols: m.manualCols || [] };
  }

  function refresh() {
    inference = Matrix.infer(project.keys, inferOpts());
    renderBoard();
    renderProps();
    renderMatrix();
    renderPins();
    renderStatus();
    renderGuide();
    renderStepper();
    renderBanner();
    renderDirty();
    renderPrev();
    scheduleSave();
  }

  /** 押下状態だけが変わったときの軽い更新 */
  function refreshLight() {
    renderBoard();
    renderMatrix();
    renderPins();
  }

  function bounds() {
    let x2 = 15, y2 = 5;
    project.keys.forEach((k) => {
      corners(k).forEach((p) => { x2 = Math.max(x2, p[0]); y2 = Math.max(y2, p[1]); });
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

  /** 「次」の枠 (次のキーを置く場所) を出すか */
  function showCursor() {
    const sel = singleSelected();
    return $('#optAutoAdd').checked && step <= 3 && !(sel && !sel.pins) && !isFixed();
  }

  /** 表示するもの (キーと「次」の枠) の範囲 (u) */
  function contentBox() {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    const add = (x, y) => { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); };
    project.keys.forEach((k) => corners(k).forEach((p) => add(p[0], p[1])));
    // キーがまだ無いときは、普通のキーボードくらいの範囲 (左上に「次」の枠) を表示する
    if (!isFinite(x1)) return { x1: 0, y1: 0, x2: 15, y2: 5 };
    if (showCursor()) { add(project.cursor.x, project.cursor.y); add(project.cursor.x + 1, project.cursor.y + 1); }
    return { x1: x1, y1: y1, x2: x2, y2: y2 };
  }

  /**
   * 表示範囲を決める: キーボード全体が画面に収まる倍率 (最大 160%) にして、中央に置く。
   * 拡大ボタンで userZoom を上げると、はみ出した分はスクロールで見る。
   * 戻り値: s = 倍率, W / H = SVG の大きさ (px), vx / vy / vw / vh = viewBox
   */
  function computeView() {
    const wrap = $('#canvasWrap');
    const cw = Math.max(240, wrap.clientWidth || 800), ch = Math.max(240, wrap.clientHeight || 600);
    const b = contentBox();
    const bw = Math.max(1, b.x2 - b.x1) * U, bh = Math.max(1, b.y2 - b.y1) * U;
    const fit = Math.min((cw - 2 * VIEW.side) / bw, (ch - VIEW.top - VIEW.bottom) / bh);
    const s = Math.max(VIEW.min, Math.min(VIEW.max, fit)) * userZoom;
    const W = Math.floor(Math.max(cw, bw * s + 2 * VIEW.side)), H = Math.floor(Math.max(ch, bh * s + VIEW.top + VIEW.bottom));
    const cx = (b.x1 + b.x2) / 2 * U, cy = (b.y1 + b.y2) / 2 * U;
    const vx = cx - (W / 2) / s;
    const vy = cy - (VIEW.top + (H - VIEW.top - VIEW.bottom) / 2) / s;
    return { s: s, W: W, H: H, vx: vx, vy: vy, vw: W / s, vh: H / s };
  }

  function setZoom(z) {
    userZoom = Math.max(0.5, Math.min(4, z));
    renderBoard();
    const wrap = $('#canvasWrap');
    wrap.scrollLeft = (wrap.scrollWidth - wrap.clientWidth) / 2;
    wrap.scrollTop = (wrap.scrollHeight - wrap.clientHeight) / 2;
  }

  function svgEl(name, attrs, parent) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const a in attrs) el.setAttribute(a, attrs[a]);
    if (parent) parent.appendChild(el);
    return el;
  }

  function gradient(defs, id, c1, c2) {
    const g = svgEl('linearGradient', { id: id, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    svgEl('stop', { offset: 0, 'stop-color': c1 }, g);
    svgEl('stop', { offset: 1, 'stop-color': c2 }, g);
  }

  function renderBoard() {
    const svg = $('#board');
    // ドラッグ中は表示範囲を変えない (キーがマウスの下から逃げないように)。離したら合わせ直す
    const v = drag && drag.moved && lastView ? lastView : computeView();
    lastView = v;
    svg.setAttribute('width', v.W);
    svg.setAttribute('height', v.H);
    svg.setAttribute('viewBox', [v.vx, v.vy, v.vw, v.vh].map((n) => rnd(n)).join(' '));
    svg.innerHTML = '';
    $('#zoomLabel').textContent = Math.round(v.s * 100) + '%';

    const defs = svgEl('defs', {}, svg);
    const pat = svgEl('pattern', { id: 'grid', width: U / 4, height: U / 4, patternUnits: 'userSpaceOnUse' }, defs);
    svgEl('circle', { cx: 0, cy: 0, r: 0.7, class: 'grid-dot', opacity: 0.5 }, pat);
    const pat2 = svgEl('pattern', { id: 'grid1', width: U, height: U, patternUnits: 'userSpaceOnUse' }, defs);
    svgEl('circle', { cx: 0, cy: 0, r: 1.6, class: 'grid-dot' }, pat2);
    gradient(defs, 'capSide', '#c9d0dc', '#8e98aa');
    gradient(defs, 'capTop', '#ffffff', '#e2e7ef');
    gradient(defs, 'capHot', '#fff8dc', '#fcd34d');
    svgEl('rect', { x: v.vx, y: v.vy, width: v.vw, height: v.vh, fill: 'url(#grid)' }, svg);
    svgEl('rect', { x: v.vx, y: v.vy, width: v.vw, height: v.vh, fill: 'url(#grid1)' }, svg);

    const reversed = new Set((inference.reversedKeys || []).concat(inference.mismatchKeys || []));
    project.keys.forEach((k) => {
      const pos = inference.pos[k.id];
      const cls = ['key'];
      if (!k.pins) cls.push('unassigned');
      if (k.pins && pressed.has(pairKey(k.pins))) cls.push('pressed');
      if (selection.has(k.id)) cls.push('selected');
      if (reversed.has(k.id)) cls.push('reversed');
      if (highlight && pos) {
        if (highlight.kind === 'row' && pos[0] === highlight.index) cls.push('hl-row');
        if (highlight.kind === 'col' && pos[1] === highlight.index) cls.push('hl-col');
      }
      const g = svgEl('g', { class: cls.join(' '), 'data-id': k.id }, svg);
      if (k.r) g.setAttribute('transform', 'rotate(' + k.r + ' ' + k.rx * U + ' ' + k.ry * U + ')');
      const x = k.x * U, y = k.y * U, w = k.w * U, h = k.h * U;
      svgEl('rect', { class: 'cap', x: x + 1.5, y: y + 1.5, width: w - 3, height: h - 3, rx: 7 }, g);
      svgEl('rect', { class: 'top', x: x + 6, y: y + 4, width: w - 12, height: h - 13, rx: 5 }, g);
      const main = svgEl('text', { class: 'kc', x: x + 11, y: y + 21 }, g);
      main.textContent = KC.display(k.kc) || (k.label ? k.label.split('\n').filter(Boolean).pop() : '');
      const sub = svgEl('text', { class: 'sub', x: x + 11, y: y + h - 15 }, g);
      if (!k.pins) sub.textContent = '未割当';
      else if (pos) sub.textContent = inference.mode === 'direct' ? 'D' + pos[1] : pos[0] + ',' + pos[1];
      else sub.textContent = pinText(k.pins[0]) + '-' + pinText(k.pins[1]);
      if (reversed.has(k.id)) svgEl('circle', { class: 'rev-dot', cx: x + w - 12, cy: y + 11, r: 3.5 }, g);
      const title = svgEl('title', {}, g);
      title.textContent = k.pins
        ? pinLongText(k.pins[0]) + ' ─ ' + pinLongText(k.pins[1]) + (pos ? '  [行 ' + pos[0] + ', 列 ' + pos[1] + ']' : '') +
          (reversed.has(k.id) ? '\nダイオードが逆向きの可能性があります' : '')
        : 'スイッチ未割り当て (選択してからスイッチを押すと割り当てられます)';
    });

    // 次のキーの追加位置
    if (showCursor()) {
      const c = project.cursor;
      svgEl('rect', { class: 'cursor-mark', x: c.x * U + 2, y: c.y * U + 2, width: U - 4, height: U - 4, rx: 7 }, svg);
      const t = svgEl('text', { class: 'cursor-text', x: c.x * U + U / 2, y: c.y * U + U / 2 + 4, 'text-anchor': 'middle' }, svg);
      t.textContent = '次';
    }

    if (drag && drag.type === 'marquee' && drag.moved) {
      const x1 = Math.min(drag.start.x, drag.cur.x), y1 = Math.min(drag.start.y, drag.cur.y);
      svgEl('rect', {
        class: 'marquee', x: x1 * U, y: y1 * U,
        width: Math.abs(drag.cur.x - drag.start.x) * U, height: Math.abs(drag.cur.y - drag.start.y) * U,
      }, svg);
    }
    renderEmpty();
  }

  function renderEmpty() {
    const el = $('#emptyState');
    if (project.keys.length) { el.hidden = true; return; }
    el.hidden = false;
    const ready = device && device.ready;
    el.innerHTML = ready
      ? '<div class="big-ico">' + icon('keyboard') + '</div><b>スイッチを押してください</b><span>左上のキーから順に押すと、ここに並びます</span>'
      : '<div class="big-ico">' + icon('usb') + '</div><b>キーボードが接続されていません</b><span>左の手順で接続するか、デモで試せます</span>';
  }

  /** 拡大して画面からはみ出しているとき、キーが見える位置までスクロールする */
  function scrollIntoView(k) {
    const wrap = $('#canvasWrap');
    const v = lastView;
    if (!v) return;
    const s = U * v.s;
    const px = (k.x * U - v.vx) * v.s, py = (k.y * U - v.vy) * v.s;
    if (px < wrap.scrollLeft || px + s > wrap.scrollLeft + wrap.clientWidth) wrap.scrollLeft = px - wrap.clientWidth / 2;
    if (py < wrap.scrollTop || py + s > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = py - wrap.clientHeight / 2;
  }

  function renderProps() {
    const el = $('#props');
    const keys = selectedKeys();
    renderPaletteState();
    if (!keys.length) {
      el.innerHTML = '<div class="empty-note">' + icon('pointer') + '<span>配列のキーをクリックで選択</span>' +
        info('・Shift+クリック / 空いている所からドラッグ: 複数選択\n・ドラッグ: 移動\n・矢印キー: 0.25u ずつ移動 (Shift を押しながらで 1u)\n・ダブルクリック: キーコードを選ぶ') + '</div>';
      return;
    }
    if (keys.length > 1) {
      const kcs = Array.from(new Set(keys.map((k) => KC.normalize(k.kc))));
      el.innerHTML = '<div class="sel-head"><div class="sel-key">' + keys.length + '</div><div><b>' + keys.length + ' 個のキーを選択中</b><span>まとめて変更できます</span></div></div>' +
        kcFieldHtml(kcs.length === 1 ? kcs[0] : '', 'キーコード (まとめて設定)') +
        '<div class="props-grid" style="grid-template-columns:1fr 1fr"><label>幅 W<input data-multi="w" type="number" step="0.25" min="0.25"></label>' +
        '<label>高さ H<input data-multi="h" type="number" step="0.25" min="0.25"></label></div>' +
        '<div class="row-btns"><button class="btn small danger" id="propDelete">' + icon('trash') + '削除</button></div>';
      bindKcField(kcs.length === 1 ? kcs[0] : '', (kc) => { pushUndo(); keys.forEach((k) => { k.kc = kc; }); refresh(); });
      el.querySelectorAll('input[data-multi]').forEach((inp) => {
        inp.addEventListener('change', () => {
          const v = parseFloat(inp.value);
          if (!(v > 0)) return;
          pushUndo();
          keys.forEach((k) => { k[inp.dataset.multi] = v; });
          refresh();
        });
      });
      $('#propDelete').addEventListener('click', deleteSelected);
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
      '<div class="sel-head"><div class="sel-key">' + esc(KC.display(k.kc) || '') + '</div><div><b>' +
      (pos ? (inference.mode === 'direct' ? '直結 ' + pos[1] : '行 ' + pos[0] + ' / 列 ' + pos[1]) : k.pins ? 'キー' : '未割り当てのキー') +
      '</b><span>' + (k.pins ? esc(pinText(k.pins[0])) + ' ─ ' + esc(pinText(k.pins[1])) : '選択したままスイッチを押すと割り当て') + '</span></div>' +
      '<div class="sel-acts">' + (k.pins ? '<button class="btn small icon-only" id="propUnassign" title="割り当て解除" aria-label="割り当て解除">' + icon('unlink') + '</button>' : '') +
      '<button class="btn small icon-only danger" id="propDelete" title="キーを削除" aria-label="キーを削除">' + icon('trash') + '</button></div></div>' +
      kcFieldHtml(k.kc, 'キーコード') +
      '<h4>位置と大きさ (u)</h4>' +
      '<div class="props-grid">' +
      field('x', 'X', 0.25) + field('y', 'Y', 0.25) + field('w', '幅', 0.25) + field('h', '高さ', 0.25) +
      '</div>' +
      '<details class="props-more"' + (k.r ? ' open' : '') + '><summary>回転' + (k.r ? ' (' + rnd(k.r) + '°)' : '') + '</summary>' +
      '<div class="props-grid">' + field('r', '角度°', 5) + field('rx', '中心X', 0.25) + field('ry', '中心Y', 0.25) + '</div></details>' +
      '<h4>配線</h4>' +
      '<dl class="kv">' +
      '<dt>ピン</dt><dd>' + (k.pins ? esc(pinLongText(k.pins[0])) + ' ─ ' + esc(pinLongText(k.pins[1])) : '<span class="muted">未割り当て</span>') + '</dd>' +
      (k.pins ? '<dt>検出</dt><dd>' + esc(dirText) + '</dd>' : '') +
      (k.detect ? '<dt>押した順</dt><dd>' + k.detect + ' 番目</dd>' : '') +
      (k.label ? '<dt>KLE 刻印</dt><dd>' + esc(k.label.replace(/\n/g, ' ')) + '</dd>' : '') +
      '</dl>';
    bindKcField(k.kc, (kc) => { pushUndo(); k.kc = kc; refresh(); });
    el.querySelectorAll('input[data-prop]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const name = inp.dataset.prop;
        const v = parseFloat(inp.value);
        if (!isFinite(v) || ((name === 'w' || name === 'h') && v <= 0)) { refresh(); return; }
        pushUndo();
        if (name === 'r' && v && !k.r && !k.rx && !k.ry) { k.rx = k.x; k.ry = k.y; }
        k[name] = v;
        refresh();
      });
    });
    const un = $('#propUnassign');
    if (un) un.addEventListener('click', unassignSelected);
    $('#propDelete').addEventListener('click', deleteSelected);
  }

  const ORDER_LABELS = {
    detect: 'ピンが反応した順 (おすすめ)',
    position: 'キーの位置順 (上から / 左から)',
    pin: 'マイコンのピンの並び順',
    manual: '手動で並べる',
    fixed: 'VIA の JSON の番号',
  };

  function chip(p, role, index) {
    return '<span class="pinchip role-' + role + '" data-hl="' + role + ':' + index + '" title="' + esc(pinLongText(p)) + '">' +
      '<small>' + index + '</small>' + esc(pinText(p)) + '</span>';
  }

  function renderMatrix() {
    const el = $('#matrixInfo');
    const inf = inference;
    let html = '';
    inf.errors.forEach((e) => { html += '<div class="msg err">' + esc(e) + '</div>'; });
    if (inf.mode === 'empty') {
      el.innerHTML = html + '<div class="empty-note">' + icon('keyboard') + '<span>スイッチを押すと自動で判定します</span></div>';
      return;
    }
    const m = project.meta;
    if (inf.mode === 'direct') {
      html += '<dl class="matrix-summary"><dt>配線方式</dt><dd>直結 (各スイッチ ─ GND)</dd>' +
        '<dt>ピン数</dt><dd><span class="big-dim">' + inf.cols.length + '</span></dd>' +
        '<dt>ピン</dt><dd>' + inf.cols.map((p, i) => chip(p, 'col', i)).join('') + '</dd></dl>';
    } else if (inf.mode === 'matrix') {
      const diodeText = inf.hasDiodes === false ? 'なし' : inf.diode + (inf.hasDiodes === 'mixed' ? ' (一部なし)' : '');
      html += '<dl class="matrix-summary">' +
        '<dt>大きさ</dt><dd><span class="big-dim">' + inf.rows.length + ' × ' + inf.cols.length + '</span><span class="muted">&nbsp;行 × 列</span></dd>' +
        '<dt>ダイオード</dt><dd>' + esc(diodeText) + '</dd>' +
        '<dt>行ピン</dt><dd>' + inf.rows.map((p, i) => chip(p, 'row', i)).join('') + '</dd>' +
        '<dt>列ピン</dt><dd>' + inf.cols.map((p, i) => chip(p, 'col', i)).join('') + '</dd>' +
        '</dl>';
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
    }

    html += '<h4>行・列の番号の付け方 ' + info('・ピンが反応した順: ピンが最初に反応した順に 0, 1, 2… と番号を付けます。キーを動かしても番号は変わりません。\n・キーの位置順: 上の行・左の列から順に番号を付けます。\n・マイコンのピンの並び順: ピンの番号の順です。\n・手動: 矢印で並べ替えます。\n・VIA の JSON の番号: 読み込んだ VIA の JSON と同じ番号にします (VIA の JSON から Vial を作るとき)。') + '</h4><select id="optOrder">' +
      Object.keys(ORDER_LABELS).filter((o) => o !== 'fixed' || project.keys.some((k) => k.m))
        .map((o) => '<option value="' + o + '"' + ((m.order || 'detect') === o ? ' selected' : '') + '>' + ORDER_LABELS[o] + '</option>').join('') +
      '</select>';
    if (m.order === 'manual') {
      const list = (pins, role) => '<div class="order-list' + (role === 'col' ? ' cols' : '') + '">' + pins.map((p, i) =>
        '<span class="order-item"><b>' + i + '</b>' + esc(pinText(p)) +
        '<button data-move="' + role + ':' + i + ':-1"' + (i === 0 ? ' disabled' : '') + '>' + (role === 'col' ? '◀' : '▲') + '</button>' +
        '<button data-move="' + role + ':' + i + ':1"' + (i === pins.length - 1 ? ' disabled' : '') + '>' + (role === 'col' ? '▶' : '▼') + '</button></span>').join('') + '</div>';
      if (inf.mode === 'matrix') html += '<p class="hint">行</p>' + list(inf.rows, 'row');
      html += '<p class="hint">' + (inf.mode === 'direct' ? 'ピン' : '列') + '</p>' + list(inf.cols, 'col');
    }
    if (inf.mode === 'matrix' && m.order !== 'fixed') {
      html += '<div class="with-info" style="margin-top:12px"><label class="switch small"><input type="checkbox" id="optSwap"' + (m.swap ? ' checked' : '') + '><i></i> 行と列を入れ替える</label>' +
        info('ピンの数が少ない方を行にしています。逆の場合はオンにしてください (ダイオードの向きも入れ替わります)。') + '</div>';
    }
    inf.warnings.forEach((w) => { html += '<div class="msg warn">' + esc(w) + '</div>'; });
    el.innerHTML = html;

    const sw = $('#optSwap');
    if (sw) sw.addEventListener('change', () => {
      m.swap = sw.checked;
      if (m.order === 'manual') { m.manualRows = null; m.manualCols = null; refresh(); m.manualRows = inference.rows.slice(); m.manualCols = inference.cols.slice(); }
      refresh();
    });
    $('#optOrder').addEventListener('change', (e) => {
      if (e.target.value === 'manual') { m.manualRows = inference.rows.slice(); m.manualCols = inference.cols.slice(); }
      m.order = e.target.value;
      refresh();
    });
    el.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => {
      const [role, i, d] = b.dataset.move.split(':');
      const arr = (role === 'row' ? inference.rows : inference.cols).slice();
      const a = +i, c = a + (+d);
      [arr[a], arr[c]] = [arr[c], arr[a]];
      if (role === 'row') m.manualRows = arr; else m.manualCols = arr;
      refresh();
    }));
    el.querySelectorAll('[data-hl]').forEach((c) => {
      c.addEventListener('mouseenter', () => { const [kind, i] = c.dataset.hl.split(':'); highlight = { kind: kind, index: +i }; renderBoard(); });
      c.addEventListener('mouseleave', () => { highlight = null; renderBoard(); });
    });
  }

  function renderPins() {
    const el = $('#pinList');
    if (!project.pins.length) { el.innerHTML = '<div class="msg info">接続するとピンの一覧が表示されます</div>'; return; }
    const active = new Set();
    pressed.forEach((_, pk) => pk.split(':').forEach((p) => active.add(+p)));
    const used = new Set();
    project.keys.forEach((k) => { if (k.pins) k.pins.forEach((p) => used.add(p)); });
    let html = '<table><tr><th></th><th>シルク</th><th>QMK</th><th>役割</th><th>キー</th></tr>';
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
    const sep = '<i class="sep"></i>';
    let s = '<span>キー <b>' + total + '</b></span>' + sep + '<span>割り当て済み <b>' + assigned + '</b></span>' + sep +
      '<span>キーコード <b>' + withKc + '</b></span>';
    if (inference.mode === 'matrix') s += sep + '<span>マトリクス <b>' + inference.rows.length + '×' + inference.cols.length + '</b> ' + inference.diode + '</span>';
    if (inference.mode === 'direct') s += sep + '<span>直結 <b>' + inference.cols.length + '</b> ピン</span>';
    if (step <= 3 && !isFixed()) s += sep + '<span>次の位置 <b>' + project.cursor.x + ', ' + project.cursor.y + '</b></span>';
    $('#statusbar').innerHTML = s;
    $('#btnUndo').disabled = !undoStack.length;
    $('#btnRedo').disabled = !redoStack.length;
    const sel = selectedKeys();
    const ws = Array.from(new Set(sel.map((k) => k.w)));
    $('#widthLabel').textContent = ws.length === 1 ? ws[0] + 'u' : '幅';
  }

  // ---------------------------------------------------------------- マウス操作
  function toUnits(e) {
    const svg = $('#board');
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return { x: p.x / U, y: p.y / U };
  }

  function snap(v, s) { return Math.round(v / s) * s; }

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
      renderBanner();
    });

    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const pt = toUnits(e);
      if (drag.type === 'move') {
        const st = e.altKey ? 0.05 : 0.25;
        const dx = snap(pt.x - drag.start.x, st), dy = snap(pt.y - drag.start.y, st);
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
        setTab('km');
        const f = $('#kcField');
        if (f) f.click();
      }
    });
    window.addEventListener('resize', () => renderBoard());
  }

  // ---------------------------------------------------------------- キーボード操作
  function isTyping(e) {
    const t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }

  function anyOverlay() {
    return ['#portModal', '#modal', '#flashModal', '#welcome'].some((s) => !$(s).hidden);
  }

  function setLearn(on) {
    learnMode = !!on;
    $('#optLearn').checked = learnMode;
    if (learnMode && !singleSelected()) {
      const first = orderedKeys().find((k) => !k.kc || k.kc === 'KC_NO') || orderedKeys()[0];
      if (first) selection = new Set([first.id]);
      renderBoard();
      renderProps();
    }
    if (learnMode) $('#canvasWrap').focus({ preventScroll: true });
    renderBanner();
  }

  function initKeyboard() {
    document.addEventListener('keydown', (e) => {
      if (!$('#portModal').hidden || !$('#hidModal').hidden) return;
      if (!$('#modal').hidden) { if (e.key === 'Escape') closeModal(); return; }
      if (!$('#flashModal').hidden) { if (e.key === 'Escape') closeFlash(); return; }
      if (!$('#welcome').hidden) { if (e.key === 'Escape') closeWelcome(); return; }
      if (mode === 'convert') return;
      if (isTyping(e)) return;

      if (learnMode) {
        const kc = KC.CODE_TO_KC[e.code];
        e.preventDefault();
        const k = singleSelected();
        if (!k) { toast('キーコードを設定するキーをクリックで選んでください'); return; }
        if (!kc) { toast('このキー (' + e.code + ') には対応していません。右のパネルか左のボタンで設定してください'); return; }
        setKeycode(k, kc);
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
        const st = e.shiftKey ? 1 : e.altKey ? 0.05 : 0.25;
        const d = arrows[e.key];
        if (keys.length) {
          pushUndo();
          keys.forEach((k) => {
            k.x = rnd(k.x + d[0] * st); k.y = rnd(k.y + d[1] * st);
            if (k.r) { k.rx = rnd(k.rx + d[0] * st); k.ry = rnd(k.ry + d[1] * st); }
          });
        } else {
          project.cursor = { x: Math.max(0, rnd(project.cursor.x + d[0] * st)), y: Math.max(0, rnd(project.cursor.y + d[1] * st)) };
        }
        refresh();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
      if (e.key === 'Escape') { selection = new Set(); refresh(); return; }
      if (e.key === 'Enter') { e.preventDefault(); newRow(); return; }
    });
  }

  function setKeycode(k, kc) {
    pushUndo();
    k.kc = kc;
    const next = nextKey(k);
    selection = new Set(next ? [next.id] : []);
    if (next) scrollIntoView(next);
    refresh();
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

  function unassignSelected() {
    const keys = selectedKeys().filter((k) => k.pins);
    if (!keys.length) { toast('スイッチが割り当てられたキーを選択してください'); return; }
    pushUndo();
    keys.forEach((k) => { k.pins = null; k.dirs = {}; delete k.detect; });
    refresh();
    toast('割り当てを解除しました。選択したままスイッチを押すと再割り当てできます。');
  }

  function duplicate() {
    const keys = selectedKeys();
    if (!keys.length) return;
    pushUndo();
    const dy = Math.max(...keys.map((k) => k.y + k.h)) - Math.min(...keys.map((k) => k.y));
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
    toast('次のキーは ' + (project.cursor.y + 1) + ' 行目の左端に並びます', 1500);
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
    if (!project.keys.length) return;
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

  /** プロジェクトを保存する。保存できたら true (キャンセルなら false) */
  async function saveProject() {
    readMetaForm();
    rememberBoard();
    const name = Ex.folderName(project.meta.name) + '.kbmm.json';
    const text = JSON.stringify(project, null, 2);
    if (desktop && desktop.saveFile) {
      let r;
      try { r = await desktop.saveFile(name, text); } catch (e) { alert('保存できませんでした: ' + e.message); return false; }
      if (!r || !r.saved) return false;
      markSaved();
      toast('保存しました: ' + r.path, 4000);
      return true;
    }
    download(name, text);
    markSaved();
    toast('保存しました (ダウンロード: ' + name + ')', 4000);
    return true;
  }

  /** 開いたプロジェクトを今のプロジェクトにする */
  function setProject(p, toStep) {
    project = p;
    undoStack = []; redoStack = [];
    selection = new Set();
    fillMetaForm();
    refresh();
    markSaved();
    goStep(toStep);
  }

  function prevSession() {
    const prev = ls.get(PREV_KEY, null);
    return prev && prev.project && prev.project.keys && prev.project.keys.length ? prev : null;
  }

  function openPrev() {
    const prev = prevSession();
    if (!prev) { toast('前回の作業はありません'); return; }
    if (isDirty() && !confirm('保存していない今の作業内容を破棄して、前回の作業を開きますか？')) return;
    const p = normalizeProject(prev.project);
    // 接続がいる STEP 3 の途中だったなら、つなぎ直してから続ける
    setProject(p, prev.step >= 4 ? prev.step : (device && device.ready ? 3 : 1));
    toast('前回の作業を開きました (' + p.keys.length + ' キー)');
  }

  function renderPrev() {
    const prev = prevSession();
    const card = $('#btnResume');
    if (card) {
      const show = !!prev && !project.keys.length;
      card.hidden = !show;
      if (show) {
        const d = new Date(prev.at || Date.now());
        card.querySelector('small').textContent = (prev.project.meta && prev.project.meta.name || '無題') + ' · ' +
          prev.project.keys.length + ' キー · ' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' +
          String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      }
    }
    const item = $('#btnOpenPrev');
    if (item) item.disabled = !prev;
  }

  function openFile(keepVia) {
    if (keepVia !== true) fileWantsVial = false;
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
    if (step < 3) goStep(3);
    refresh();
    toast(added.length + ' 個のキーを読み込みました。選択中 (青) のキーに対応するスイッチを押すと、順に割り当てられます。', 5000);
  }

  // ---------------------------------------------------------------- 作ったキーボードを覚えておく
  // VIA の JSON から Vial を作るときに、同じ USB ID (VID / PID) のキーボードのピンとキーコードを使う
  const BOARDS_KEY = 'kbmm.boards.v1';

  function boardEntry(p, inf) {
    if (!p || inf.mode !== 'matrix' || inf.errors.length || inf.unsure.length) return null;
    if (inf.rows.some((x) => x == null) || inf.cols.some((x) => x == null)) return null;
    let vid, pid;
    try { vid = Ex.hex4(p.meta.vid); pid = Ex.hex4(p.meta.pid); } catch (e) { return null; }
    const keymap = {};
    p.keys.forEach((k) => {
      const pos = inf.pos[k.id];
      if (pos && k.kc && k.kc !== 'KC_NO') keymap[pos[0] + ',' + pos[1]] = KC.normalize(k.kc);
    });
    return {
      vid: vid, pid: pid, name: p.meta.name, target: p.meta.target, mcu: p.mcu,
      pins: p.pins.map((x) => ({ idx: x.idx, qmk: x.qmk, label: x.label })),
      rows: inf.rows.slice(), cols: inf.cols.slice(), diode: inf.diode, hasDiodes: inf.hasDiodes,
      keymap: keymap, savedAt: Date.now(),
    };
  }

  function rememberBoard(p, inf) {
    const e = boardEntry(p || project, inf || inference);
    if (!e) return;
    const list = ls.get(BOARDS_KEY, []).filter((x) => !(x.vid === e.vid && x.pid === e.pid));
    list.unshift(e);
    ls.set(BOARDS_KEY, list.slice(0, 30));
  }

  function findBoard(vid, pid, rows, cols) {
    return ls.get(BOARDS_KEY, []).find((x) => x.vid === vid && x.pid === pid &&
      x.rows.length === rows && x.cols.length === cols) || null;
  }

  /** 覚えていたピン (とキーコード) を、VIA の JSON から読み込んだキーに当てはめる */
  function applyBoard(mem) {
    project.pins = mem.pins.map((x) => Object.assign({}, x, { disabled: false }));
    if (mem.mcu) project.mcu = mem.mcu;
    if (mem.target) project.meta.target = mem.target;
    let n = 0, kc = 0;
    project.keys.forEach((k) => {
      if (!k.m) return;
      const rp = mem.rows[k.m[0]], cp = mem.cols[k.m[1]];
      if (rp == null || cp == null) return;
      const pins = rp < cp ? [rp, cp] : [cp, rp];
      const driven = mem.diode === 'ROW2COL' ? cp : rp;
      k.pins = pins;
      k.dirs = mem.hasDiodes === false ? { fwd: true, rev: true } : (driven === pins[0] ? { fwd: true } : { rev: true });
      const code = mem.keymap && mem.keymap[k.m[0] + ',' + k.m[1]];
      if (code) { k.kc = code; kc++; }
      n++;
    });
    return { keys: n, keycodes: kc };
  }

  // ---------------------------------------------------------------- VIA の JSON から Vial を作る
  let fileWantsVial = false;

  /**
   * VIA の JSON を読み込む。行・列の番号は JSON のまま使い (fixed)、ピンは
   *  ・このアプリで作ったキーボード (同じ VID / PID) なら、覚えていたものを使う
   *  ・そうでなければ KBProbe で調べる (各行・各列のスイッチを 1 回ずつ押せば、残りは自動で埋まる)
   * wantVial: 書き込むキーマップを Vial にする
   */
  /** layers: 変換画面で読み込んだキーマップ (全レイヤー。キーは "行,列") があれば、キーコードに使う */
  function importVia(obj, wantVial, layers) {
    let v;
    try { v = KLE.parseVia(obj); } catch (e) { alert('VIA の JSON を読み込めませんでした: ' + e.message); return; }
    if (!v.keys.length) { alert('VIA の JSON にキーが見つかりませんでした'); return; }
    if (isDirty() && !confirm('保存していない今の作業内容を破棄して、VIA の JSON' + (v.name ? '「' + v.name + '」' : '') + 'を読み込みますか？')) return;
    const keep = { pins: project.pins, mcu: project.mcu, target: project.meta.target };
    project = newProject();
    project.pins = keep.pins.map((p) => Object.assign({}, p, { disabled: false }));
    project.mcu = keep.mcu;
    project.meta.target = keep.target;
    const m = project.meta;
    if (v.name) m.name = v.name;
    if (v.vid) m.vid = v.vid;
    if (v.pid) m.pid = v.pid;
    m.order = 'fixed';
    v.keys.forEach((k) => makeKey(k.x, k.y, { w: k.w, h: k.h, r: k.r, rx: k.rx, ry: k.ry, m: k.m }));
    undoStack = []; redoStack = [];
    const mem = v.vid && v.pid ? findBoard(v.vid, v.pid, v.rows, v.cols) : null;
    const used = mem ? applyBoard(mem) : null;
    const notes = [];
    if (layers && layers.length) {
      project.keys.forEach((k) => { const kc = layers[0][k.m.join(',')]; if (kc) k.kc = kc; });
      project.extraLayers = layers.slice(1).map((l) => Object.assign({}, l));
      notes.push('キーマップは変換の画面で読み込んだもの (' + layers.length + ' レイヤー) を使います。');
    }
    if (v.skipped.options) notes.push('レイアウトの選択肢は既定のものだけを使います (' + v.skipped.options + ' 個のキーを省きました)。');
    if (v.skipped.encoders) notes.push('ロータリーエンコーダー (' + v.skipped.encoders + ' 個) には対応していないため省きました。');
    m.via = { name: v.name || '', keys: v.keys.length, remembered: !!(used && used.keys), notes: notes };
    if (wantVial) { qmkKeymap = 'vial'; ls.set('kbmm.keymap', 'vial'); }
    const first = KLE.sortKeys(project.keys.filter((k) => !k.pins))[0];
    selection = new Set(first ? [first.id] : []);
    fillMetaForm();
    refresh();
    if (used && used.keys === project.keys.length) {
      goStep(used.keycodes ? 6 : 5);
      toast('ピン' + (used.keycodes ? 'とキーコード' : '') + 'は、以前このアプリで作ったときのものを使いました。', 6000);
    } else {
      goStep(device && device.ready ? 3 : 1);
      toast('VIA の JSON にはピンの情報がないため、KBProbe で調べます。青いキーのスイッチを押していきます。' +
        (layers && layers.length ? ' キーマップ (' + layers.length + ' レイヤー) は引き継いでいます。' : ''), 6000);
    }
  }

  /** VIA の JSON から作っているときの案内 (左のパネル) */
  function viaNoteHtml() {
    const v = project.meta.via;
    if (!v || !isFixed()) return '';
    const left = project.keys.filter((k) => k.m && !k.pins).length;
    let body;
    if (!left) {
      body = v.remembered ? 'ピンは、以前このアプリで作ったときのものを使っています。' : 'すべてのキーのピンが分かりました。';
      if (step === 6) body += desktop ? ' 「Vial」を選んで「ビルドして書き込む」を押すと、このキーボードに書き込みます。' : ' ビルドと書き込みはデスクトップ版で行えます。';
    } else {
      body = step >= 3 ? '青いキーのスイッチを押してください (あと ' + left + ' 個)。' : 'ピンを調べるため、KBProbe を書き込みます。';
    }
    const tip = 'VIA の JSON の行・列の番号はそのまま使います。\n' +
      'ピンは VIA の JSON に入っていないため、KBProbe で調べます。各行・各列のスイッチが 1 回ずつ分かれば、残りのキーは自動で割り当てます。\n' +
      'このアプリで作ったキーボード (同じ Vendor ID / Product ID) なら、覚えていたピンとキーコードを使います。' +
      (v.notes && v.notes.length ? '\n\n' + v.notes.join('\n') : '');
    return '<div class="via-note">' + icon('layers') + '<div><b>VIA の JSON から作成中' + (v.name ? ': ' + esc(v.name) : '') + '</b>' +
      '<span>' + esc(body) + '</span></div>' + info(tip) + '</div>';
  }

  function initFiles() {
    $('#fileInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      const wantVial = fileWantsVial;
      fileWantsVial = false;
      if (!f) return;
      const text = await f.text();
      let obj = null;
      try { obj = JSON.parse(text); } catch (err) { /* KLE の Raw data かもしれない */ }
      if (KLE.isVia(obj)) { importVia(obj, wantVial); return; }
      if (wantVial) { alert('VIA の JSON ではありません (matrix と layouts.keymap がありません)'); return; }
      if (obj && obj.app === 'kb-matrix-mapper') {
        if (isDirty() && !confirm('保存していない今の作業内容を破棄して開きますか？')) return;
        setProject(normalizeProject(obj), 4);
        toast('プロジェクトを開きました');
        return;
      }
      importKleText(text);
    });
    $('#fwInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const bytes = new Uint8Array(await f.arrayBuffer());
      const purpose = $('#fwInput').dataset.purpose || 'qmk';
      flashFirmware({ name: f.name, bytes: bytes, purpose: purpose, boot: purpose === 'probe' ? currentBoard().boot : null,
        target: $('#fwInput').dataset.target || undefined });
    });
  }

  /** target: 書き込み先 (省略時は今のプロジェクト。VIA → Vial 変換の画面からは、変換するキーボードのもの) */
  function pickFirmwareFile(purpose, target) {
    const fi = $('#fwInput');
    fi.dataset.purpose = purpose;
    fi.dataset.target = target || '';
    fi.value = '';
    fi.click();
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

  function prepareExport() {
    readMetaForm();
    const prep = Ex.prepare(project, inference);
    if (prep.problems.length) { alert('書き出せません:\n\n' + prep.problems.join('\n')); return null; }
    try { Ex.hex4(project.meta.vid); Ex.hex4(project.meta.pid); } catch (e) { alert(e.message); return null; }
    const bad = Ex.checkKeyboardJson(Ex.keyboardJson(project, inference, prep));
    if (bad.length) {
      alert('書き出せません (QMK の keyboard.json の決まりに合いません):\n\n' + bad.slice(0, 10).join('\n'));
      return null;
    }
    rememberBoard();
    return prep;
  }

  function doExport(kind) {
    $('#fileMenu').hidden = true;
    if (kind === 'kle') {
      readMetaForm();
      openModal('KLE JSON (keyboard-layout-editor.com で読み込めます)', JSON.stringify(Ex.kleJson(project), null, 2),
        Ex.folderName(project.meta.name) + '.kle.json');
      return;
    }
    const prep = prepareExport();
    if (!prep) return;
    try {
      const name = Ex.folderName(project.meta.name);
      const json = (o) => JSON.stringify(o, null, 2) + '\n';
      if (kind === 'via') {
        openModal('VIA 用 JSON', json(Ex.viaJson(project, inference, prep)), name + '.via.json',
          prep.notes.concat(['usevia.app の Settings で「Show Design tab」を有効にし、Design タブからこのファイルを読み込みます。キーボードには、この JSON と同じ設定の QMK (VIA 対応) ファームウェアが必要です。']));
      } else if (kind === 'vial') {
        openModal('Vial 用 vial.json', json(Ex.vialJson(project, inference, prep)), 'vial.json',
          prep.notes.concat(['vial.json は vial-qmk の keyboards/<名前>/keymaps/vial/ に置いてビルドします (「QMK 一式」の ZIP にすべて含まれています)。']));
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

  // ---------------------------------------------------------------- STEP 1: マイコンの種類
  const BOARDS = {
    promicro: { file: 'kbprobe-promicro-atmega32u4.hex', boot: 'caterina', target: 'promicro',
      hint: '書き込みの途中で求められたら、リセットボタンを素早く 2 回押します (ボタンがない場合は RST と GND のピンを 2 回ショート)。' },
    'rp2040-generic': { file: 'kbprobe-rp2040-generic.uf2', boot: 'uf2', target: 'rp2040',
      hint: 'BOOT (BOOTSEL) ボタンを押しながら USB を挿すと書き込みモードになります。' },
    'rp2040-pico': { file: 'kbprobe-rp2040-pico.uf2', boot: 'uf2', target: 'rp2040',
      hint: 'BOOTSEL ボタンを押しながら USB を挿すと書き込みモードになります。' },
    elitec: { file: 'kbprobe-promicro-atmega32u4.hex', boot: 'dfu', target: 'elitec',
      hint: 'Atmel DFU のボードはこのアプリから書き込めないため、QMK Toolbox を使います (ボタンを押すと手順を表示します)。' },
  };

  function currentBoard() {
    const id = ls.get('kbmm.board', project.mcu === 'RP2040' ? 'rp2040-generic' : project.meta.target === 'elitec' ? 'elitec' : 'promicro');
    return Object.assign({ id: id }, BOARDS[id] || BOARDS.promicro);
  }

  function renderBoardCards() {
    const b = currentBoard();
    $$('.mcu').forEach((el) => el.classList.toggle('on', el.dataset.mcu === b.id));
    $('#probeHint').dataset.tip = b.hint;
  }

  async function loadProbeFirmware(name) {
    try {
      if (desktop) {
        const list = await desktop.bundledFirmware();
        if (!list.includes(name)) return null;
        return new Uint8Array(await desktop.readBundledFirmware(name));
      }
      if (location.protocol === 'file:') return null;
      const r = await fetch('firmware/' + name, { cache: 'no-cache' });
      if (!r.ok) return null;
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) { return null; }
  }

  async function flashProbe() {
    const b = currentBoard();
    const bytes = await loadProbeFirmware(b.file);
    if (!bytes) {
      W.open('KBProbe を書き込む', ['boot', 'write', 'done']);
      W.fail('アプリに同梱の KBProbe が見つかりませんでした。GitHub の Releases から <b>' + esc(b.file) + '</b> をダウンロードし、「ファイルを選ぶ」から書き込んでください。', [
        { label: 'Releases を開く', href: REPO_URL + '/releases/latest' },
        { label: 'ファイルを選ぶ', primary: true, onClick: () => { closeFlash(); pickFirmwareFile('probe'); } },
      ]);
      return;
    }
    flashFirmware({ name: b.file, bytes: bytes, boot: b.boot, purpose: 'probe' });
  }

  // ---------------------------------------------------------------- 書き込みウィザード
  class Cancelled extends Error {}
  let job = null;

  const W = {
    open(title, steps) {
      $('#flashTitle').textContent = title;
      $$('#flashSteps li').forEach((li) => { li.hidden = steps.indexOf(li.dataset.fs) < 0; li.className = ''; });
      $('#flashLog').textContent = '';
      $('#flashLog').parentElement.open = false;
      W.msg('');
      W.bar(0);
      W.actions([]);
      W.closable(true);
      W.t0 = Date.now();
      $('#flashModal').hidden = false;
    },
    step(id, state) {
      const li = document.querySelector('#flashSteps li[data-fs="' + id + '"]');
      if (li) li.className = state || '';
    },
    failActive() { $$('#flashSteps li.active').forEach((li) => { li.className = 'fail'; }); },
    msg(html) { $('#flashMsg').innerHTML = html; },
    bar(pct, cls) {
      $('#flashBar').style.width = Math.max(0, Math.min(100, pct)) + '%';
      $('#flashBar').parentElement.className = 'bar' + (cls ? ' ' + cls : '');
    },
    actions(list) {
      const el = $('#flashActions');
      el.innerHTML = '';
      list.forEach((a) => {
        const b = document.createElement(a.href ? 'a' : 'button');
        b.className = 'btn' + (a.primary ? ' primary' : '') + (a.ghost ? ' ghost' : '');
        b.innerHTML = (a.icon ? icon(a.icon) : '') + esc(a.label);
        if (a.href) { b.href = a.href; b.target = '_blank'; b.rel = 'noopener'; }
        if (a.onClick) b.addEventListener('click', a.onClick);
        el.appendChild(b);
      });
    },
    /** 経過時間付きでログに書く (書き込みの各段階。時間切れの原因を調べるため) */
    ev(text) { W.log('[+' + ((Date.now() - W.t0) / 1000).toFixed(1) + 's] ' + text); },
    log(text) {
      const el = $('#flashLog');
      el.textContent += text.endsWith('\n') ? text : text + '\n';
      if (el.textContent.length > 60000) el.textContent = el.textContent.slice(-50000);
      el.scrollTop = el.scrollHeight;
    },
    closable(on) { $('#flashClose').disabled = !on; W.canClose = on; },
    fail(html, actions) {
      W.failActive();
      W.bar(100, 'err');
      W.msg('<div class="msg err">' + html + '</div><div class="hint">うまくいかないときは「ログをコピー」で詳しいログをコピーし、' +
        '<a href="' + REPO_URL + '/issues" target="_blank" rel="noopener">Issues</a> などに貼り付けて相談してください。</div>');
      W.actions((actions || []).concat([{ label: 'ログをコピー', icon: 'copy', onClick: copyFlashLog }, { label: '閉じる', onClick: closeFlash }]));
      W.closable(true);
      $('#flashLog').parentElement.open = true;
    },
    t0: Date.now(),
    canClose: true,
  };

  function newJob() {
    if (job) job.cancel();
    const j = { cancelled: false, hooks: [], cancel() { if (this.cancelled) return; this.cancelled = true; this.hooks.forEach((f) => { try { f(); } catch (e) { /* noop */ } }); } };
    job = j;
    return j;
  }
  function check(j) { if (j.cancelled) throw new Cancelled(); }

  async function copyFlashLog() {
    const text = $('#flashLog').textContent;
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e2) { /* noop */ }
      ta.remove();
    }
    toast('ログをコピーしました');
  }

  function closeFlash() {
    if (!W.canClose) { toast('書き込み中は閉じられません。終わるまでお待ちください (USB を抜かないでください)'); return; }
    if (job) job.cancel();
    job = null;
    flashBusy = false;
    $('#flashModal').hidden = true;
    // 書き込みをやめた・失敗したあと KBProbe に戻っていれば、つなぎ直す
    if (!device && window.Devices.supported) {
      setTimeout(() => {
        if (device || flashBusy) return;
        navigator.serial.getPorts().then((ports) => {
          ports = ports.filter(autoConnectable);
          if (ports.length === 1 && !device && !flashBusy) connectSerial(ports[0]);
        }).catch(() => {});
      }, 600);
    }
  }

  const RESET_HELP = '<b>キーボードのリセットボタンを素早く 2 回</b>押してください。' +
    '<br><span class="muted">リセットボタンがない Pro Micro は、RST と GND のピンをピンセットなどで素早く 2 回ショートします。QMK が入っていて QK_BOOT キーがあれば、それを押しても OK です。</span>';
  const BOOTSEL_HELP = '<b>BOOT (BOOTSEL) ボタンを押しながら、USB を挿し直してください。</b>' +
    '<br><span class="muted">QMK が入っている場合は、リセットを素早く 2 回押すか QK_BOOT キーでも切り替わります。PC に「RPI-RP2」というドライブが現れれば OK です。</span>';
  let bootExtra = '';   // 書き込み中だけ: ブートローダーに入れる方法の補足 (VIA の JSON から変換するとき、今のキーマップの QK_BOOT の位置)
  function resetHelp() { return RESET_HELP + bootExtra; }
  function bootselHelp() { return BOOTSEL_HELP + bootExtra; }

  /**
   * ファームウェアを書き込む
   * fw: { name, bytes, purpose: 'probe' | 'qmk', boot?: 'caterina' | 'uf2' | 'dfu', keymap?, keepOpen?, target?, bootHint? }
   * target: 書き込み先 (省略時は今のプロジェクトの設定)。bootHint: ブートローダーに入れる方法の補足 (HTML)
   */
  async function flashFirmware(fw) {
    const j = newJob();
    flashBusy = true;
    const target = fw.target || project.meta.target;
    bootExtra = fw.bootHint ? '<br>' + fw.bootHint : '';
    if (!fw.keepOpen) W.open(fw.purpose === 'probe' ? 'KBProbe を書き込む' : 'ファームウェアを書き込む: ' + fw.name, ['boot', 'write', 'done']);
    W.t0 = Date.now();
    W.log('--- KB Matrix Mapper ' + $('#appVersion').textContent + (desktop ? ' (デスクトップ版)' : ' (ブラウザ版)') +
      ' / 書き込み先: ' + target + ' / ' + navigator.userAgent);
    W.log('ファイル: ' + fw.name + ' (' + fw.bytes.length + ' バイト)');
    let det;
    try {
      det = Flash.detectFirmware(fw.name, fw.bytes);
    } catch (e) {
      W.fail(esc(e.message));
      return;
    }
    let boot = fw.boot || (det.kind === 'uf2' ? 'uf2' : target === 'elitec' ? 'dfu' : 'caterina');
    if (det.kind === 'uf2' && boot !== 'uf2') {
      W.fail('.uf2 は RP2040 用のファイルです。ATmega32U4 (Pro Micro など) には .hex を使います。');
      return;
    }
    if (det.kind === 'hex' && boot === 'uf2') {
      W.fail('.hex は ATmega32U4 (Pro Micro など) 用のファイルです。RP2040 には .uf2 を使います。');
      return;
    }
    try {
      if (boot === 'dfu') flashDfu(fw);
      else if (boot === 'uf2') await flashUf2(fw, det, j);
      else await flashAvr(fw, det, j);
    } catch (e) {
      if (e instanceof Cancelled) return;
      W.log('エラー: ' + (e && e.stack || e));
      W.fail(esc(e.message || String(e)), [{ label: 'もう一度', primary: true, icon: 'refresh', onClick: () => flashFirmware(Object.assign({}, fw, { keepOpen: false })) }]);
    }
  }

  function flashDfu(fw) {
    W.step('boot', 'fail');
    W.bar(0);
    W.msg('Elite-C などの <b>Atmel DFU</b> ブートローダーには、このアプリからは書き込めません。<ol>' +
      '<li>下の「ファイルを保存」で <b>' + esc(fw.name) + '</b> を保存します。</li>' +
      '<li><a href="https://github.com/qmk/qmk_toolbox/releases" target="_blank" rel="noopener">QMK Toolbox</a> を起動し、保存したファイルを選びます。</li>' +
      '<li>キーボードのリセットを押してブートローダーに入れ、「Flash」を押します。</li></ol>');
    W.actions([
      { label: 'QMK Toolbox を入手', href: 'https://github.com/qmk/qmk_toolbox/releases' },
      { label: 'ファイルを保存', primary: true, icon: 'download', onClick: () => download(fw.name, new Blob([fw.bytes])) },
      { label: '閉じる', onClick: closeFlash },
    ]);
    flashBusy = false;
  }

  /**
   * 1200bps のリセットを送るポート: 接続中の KBProbe。
   * なければ、使用許可のあるポートのうち KBProbe らしいもの (1 つに決まるときだけ)。
   * (書き込みに失敗して「もう一度」を押したとき、KBProbe に戻ったボードにもう一度リセットを送れるように)
   */
  async function findTouchPort() {
    if (device && device.kind === 'serial') return device.port;
    let ports = [];
    try { ports = await navigator.serial.getPorts(); } catch (e) { /* noop */ }
    const cands = ports.filter((p) => { const i = portIds(p); return !isBootloader(i.vid, i.pid) && (isKnownProbe(p) || isLikelyProbe(p)); });
    const known = cands.filter(isKnownProbe);
    const list = known.length ? known : cands;
    return list.length === 1 ? list[0] : null;
  }

  const withTimeout = (p, ms) => Promise.race([p, Flash.sleep(ms)]);

  /** KBProbe を 1200bps のリセットで書き込みモード (ブートローダー) に切り替える */
  async function touchPort(j, port) {
    const i = portIds(port);
    if (device && device.kind === 'serial') {
      W.ev('KBProbe との接続を閉じます');
      await withTimeout(device.close(), 3000);
    }
    check(j);
    await Flash.sleep(100);
    for (let n = 1; n <= 3; n++) {
      check(j);
      try {
        await Flash.touch1200(port);
        W.ev('1200bps リセットを送りました (USB ' + (probeKey(i.vid, i.pid) || 'ID なし') + ')');
        return true;
      } catch (e) {
        W.ev('1200bps リセットに失敗 (' + n + ' 回目): ' + e.name + ': ' + e.message);
        await Flash.sleep(400);
      }
    }
    return false;
  }

  let bootPortResult = null;
  // デスクトップ版のメインプロセスから (ユーザー操作の扱いで) 呼ばれる。選ぶポートはメインプロセスが決める
  window.__kbmmRequestBootPort = async () => {
    try { bootPortResult = await navigator.serial.requestPort(); return true; } catch (e) { bootPortResult = null; return false; }
  };

  /** デスクトップ版: リセットを送り、ブートローダーのポートが現れたら自動で選ぶ */
  async function desktopBootPort(j) {
    W.msg('ポートを確認しています…');
    let before = [];
    try { before = (await desktop.listPorts()) || []; } catch (e) { W.ev('ポートの一覧を取得できません: ' + e.message); }
    check(j);
    W.ev('今あるポート: ' + (before.length ? before.map(Usb.describe).join(', ') : 'なし'));
    const target = await findTouchPort();
    const exclude = knownProbes().slice();
    if (target) {
      const i = portIds(target);
      const k = probeKey(i.vid, i.pid);
      if (k && exclude.indexOf(k) < 0) exclude.push(k);
    } else {
      W.ev('リセットを送れる KBProbe がありません (リセットボタンで書き込みモードに入れてもらいます)');
    }
    const touched = target ? await touchPort(j, target) : false;
    check(j);
    const waitMsg = (late) => W.msg(
      (touched && !late ? 'キーボードを書き込みモード (ブートローダー) に切り替えています…<br><span class="muted">数秒たっても進まない場合は、</span>' : '') +
      resetHelp() + '<br>ブートローダーが見つかると、自動で書き込みが始まります。' +
      (late ? '<br><span class="muted">Windows で初めて書き込むときは、ドライバーの準備に時間がかかって書き込みモード (約 8 秒) に間に合わないことがあります。' +
        'その場合も、もう一度リセットを素早く 2 回押せば今度は間に合います。</span>' : ''));
    waitMsg(false);
    W.actions([{ label: 'キャンセル', onClick: () => { j.cancel(); closeFlash(); } }]);
    j.hooks.push(() => desktop.cancelBootloaderPort());
    const late = setTimeout(() => { if (!j.cancelled) waitMsg(true); }, 12000);
    bootPortResult = null;
    let r = null;
    try {
      r = await desktop.requestBootloaderPort({ exclude: exclude, known: before.map((p) => p.portId), timeoutMs: 120000 });
    } finally {
      clearTimeout(late);
    }
    check(j);
    const port = r && r.ok ? bootPortResult : null;
    bootPortResult = null;
    if (r && r.port) W.ev('ブートローダーを検出: ' + Usb.describe(r.port));
    if (!port) {
      throw new Error('ブートローダーが見つかりませんでした。USB ケーブル (充電専用でないもの) を確認し、リセットを素早く 2 回押してから「もう一度」を押してください。');
    }
    return port;
  }

  /**
   * ブラウザ版: 「書き込み開始」を押したときに、ポートの一覧 (requestPort) を開くのと同時にリセットを送る。
   * 一覧は開いたまま更新されるので、現れたブートローダーをすぐに選べる。
   * (以前は リセット → 3 秒待つ → ボタンを押す → 一覧から選ぶ の順で、Caterina の書き込み待ち
   *  (起動から約 8 秒) に間に合わないことが多かった)
   */
  function browserBootPort(j) {
    return new Promise((resolve, reject) => {
      j.hooks.push(() => reject(new Cancelled()));
      let target = null;
      let retried = false;
      const cancel = { label: 'キャンセル', ghost: true, onClick: () => { j.cancel(); closeFlash(); } };

      const ready = async (note) => {
        target = await findTouchPort();
        if (j.cancelled) return;
        W.msg((note ? '<div class="msg warn">' + note + '</div>' : '') +
          (target
            ? '「書き込み開始」を押すとポートの一覧が開き、キーボードが自動で<b>書き込みモード (ブートローダー)</b> に切り替わります。' +
              '<br>一覧に現れたポート (Arduino Leonardo、Pro Micro などの名前) を<b>すぐに</b>選んでください。'
            : '「書き込み開始」を押してポートの一覧を開いてから、' + resetHelp() + '<br>一覧に現れたポートを<b>すぐに</b>選んでください。') +
          '<br><span class="muted">書き込みモードは約 8 秒で終わります。間に合わなかったときは、もう一度「書き込み開始」を押します。</span>');
        const acts = [cancel];
        if (retried) acts.push({ label: 'すべてのポートから選ぶ', icon: 'usb', onClick: () => start(true) });
        acts.push({ label: '書き込み開始', primary: true, icon: 'bolt', onClick: () => start(false) });
        W.actions(acts);
      };

      const start = async (all) => {
        // requestPort はクリックの処理の中で、await より前に呼ぶ (ユーザー操作の扱いが切れないように)
        let picking;
        try {
          picking = navigator.serial.requestPort(all ? {} : { filters: BOOT_FILTERS });
        } catch (e) {
          picking = Promise.reject(e);
        }
        W.ev('ポートの一覧を開きました' + (all ? ' (すべてのポート)' : ' (ブートローダーのみ)'));
        W.actions([cancel]);
        // リセットを送るポートは押した時点で探し直す (案内を表示したあとに KBProbe に戻っていることがある)
        const t = (await findTouchPort()) || target;
        if (j.cancelled) return;
        W.msg(t
          ? '書き込みモードに切り替えています… <b>一覧に現れたポートを選んでください。</b>'
          : resetHelp() + '<br><b>一覧に現れたポートを選んでください。</b>');
        const touching = t ? touchPort(j, t) : Promise.resolve(false);
        Promise.all([
          picking.then((p) => p, (e) => { W.ev('ポートが選ばれませんでした (' + e.name + ')'); return null; }),
          touching,
        ]).then((res) => {
          if (j.cancelled) return;
          const p = res[0];
          retried = true;
          if (!p) {
            ready('ポートが選ばれませんでした。一覧にブートローダーが出なかったときは「すべてのポートから選ぶ」も試せます。');
            return;
          }
          const i = portIds(p);
          const k = probeKey(i.vid, i.pid);
          if (!isBootloader(i.vid, i.pid) && (Usb.APP_IDS.indexOf(k) >= 0 || knownProbes().indexOf(k) >= 0)) {
            W.ev('選ばれたのは KBProbe のポートでした (USB ' + k + ')');
            ready('選んだのは書き込みモードではないポート (KBProbe, USB ' + k + ') でした。書き込みモードが時間切れで終わった可能性があります。もう一度「書き込み開始」を押してください。');
            return;
          }
          resolve(p);
        }).catch((e) => {
          if (!(e instanceof Cancelled)) reject(e);
        });
      };

      ready('');
    });
  }

  /** ブートローダーのポートを開く (現れた直後は開けないことがあるので少し再試行する) */
  async function openBootPort(port, j) {
    let last = null;
    for (let n = 1; n <= 8; n++) {
      check(j);
      const io = new Flash.PortIO(port);
      try {
        await io.open();
        if (n > 1) W.ev('ポートを開きました (' + n + ' 回目)');
        return io;
      } catch (e) {
        last = e;
        W.ev('ポートを開けません (' + n + ' 回目): ' + e.name + ': ' + e.message);
        try { await port.close(); } catch (e2) { /* 開いていない */ }
        await Flash.sleep(250);
      }
    }
    throw new Error('ブートローダーのポートを開けませんでした (' + ((last && last.name) || 'Error') + ')。' +
      '書き込みモードの時間切れか、他のアプリ (Arduino IDE、QMK Toolbox など) がポートを使っている可能性があります。他のアプリを閉じてから「もう一度」を押してください。');
  }

  async function flashAvr(fw, det, j) {
    W.step('boot', 'active');
    W.bar(0);
    const port = desktop ? await desktopBootPort(j) : await browserBootPort(j);
    check(j);
    const i = portIds(port);
    W.ev('ブートローダーのポートを開きます (USB ' + (probeKey(i.vid, i.pid) || 'ID なし') + ')');
    W.step('boot', 'done');
    W.step('write', 'active');
    W.msg('書き込んでいます… <b>USB を抜かないでください。</b>');
    W.actions([]);
    W.closable(false);
    let io;
    try {
      io = await openBootPort(port, j);
    } catch (e) {
      W.closable(true);
      throw e;
    }
    let result;
    try {
      result = await Flash.flashCaterina(io, det.image, {
        log: W.ev,
        onProgress: (phase, d, t) => {
          const pct = phase === 'connect' ? 2 : phase === 'erase' ? 5 : phase === 'write' ? 5 + 65 * d / t : phase === 'verify' ? 70 + 30 * d / t : 100;
          W.bar(pct);
          if (phase === 'erase' && !d) W.ev('消去します');
          if (phase === 'write' && d === 1) W.ev('書き込みます (' + t + ' ページ)');
          if (phase === 'verify' && d === 1) W.ev('確認します');
          if (phase === 'erase') W.msg('消去しています… <b>USB を抜かないでください。</b>');
          if (phase === 'write') W.msg('書き込んでいます… ' + d + ' / ' + t + ' ページ <b>USB を抜かないでください。</b>');
          if (phase === 'verify') W.msg('確認しています… ' + d + ' / ' + t + ' ページ');
        },
      });
    } catch (e) {
      W.ev('失敗: ' + e.message);
      if (e instanceof Flash.Timeout || /接続が切れました/.test(e.message)) {
        throw new Error('ブートローダーから応答がありません。書き込みモード (約 8 秒) の時間切れの可能性があります。' +
          '「もう一度」を押してください (KBProbe に戻っていなければ、リセットを素早く 2 回押します)。');
      }
      throw e;
    } finally {
      await io.close();
      W.closable(true);
    }
    W.ev('完了: ' + result.bytes + ' バイト (' + result.chip + ')');
    flashDone(fw, result.bytes + ' バイトを書き込み、内容を確認しました。');
  }

  async function flashUf2(fw, det, j) {
    W.step('boot', 'active');
    W.bar(0);
    if (det.info && det.info.family && det.info.familyName !== 'RP2040' && !/RP2040/.test(det.info.familyName)) {
      W.log('UF2 のファミリー: ' + det.info.familyName);
    }
    const target = await findTouchPort();
    const touched = target ? await touchPort(j, target) : false;
    check(j);
    if (desktop) {
      W.msg((touched ? '書き込みモードに切り替えています…<br><span class="muted">しばらく待っても進まない場合は、</span>' : '') + bootselHelp() +
        '<br>ドライブが見つかると、自動で書き込みます。');
      W.actions([{ label: 'キャンセル', onClick: () => { j.cancel(); closeFlash(); } }]);
      j.hooks.push(() => desktop.cancelUf2());
      const r = await desktop.writeUf2(fw.bytes, 90000);
      check(j);
      if (!r.ok) {
        throw new Error(r.error === 'timeout'
          ? 'RPI-RP2 ドライブが見つかりませんでした。BOOT ボタンを押しながら USB を挿し直してから「もう一度」を押してください。'
          : '書き込めませんでした: ' + r.error);
      }
      W.log('書き込み先: ' + r.drive);
      W.step('boot', 'done');
      W.step('write', 'done');
      flashDone(fw, 'RPI-RP2 ドライブ (' + r.drive + ') に書き込みました。ボードは自動で再起動します。');
      return;
    }
    // ブラウザ: ドライブ (フォルダ) を選んで書き込む / ダウンロードして手動でコピー
    await new Promise((resolve, reject) => {
      j.hooks.push(() => reject(new Cancelled()));
      W.msg((touched ? 'ボードを書き込みモードに切り替えました。PC に「RPI-RP2」ドライブが現れるまで待ってください。<br><span class="muted">現れない場合は、</span>' : '') +
        bootselHelp() + '<br>ドライブが現れたら、下のボタンで書き込みます。');
      const acts = [{ label: 'キャンセル', ghost: true, onClick: () => { j.cancel(); closeFlash(); } }];
      acts.push({
        label: 'ダウンロードして手動でコピー', icon: 'download', onClick: () => {
          download(fw.name, new Blob([fw.bytes]));
          W.step('boot', 'done');
          W.step('write', 'active');
          W.msg('ダウンロードした <b>' + esc(fw.name) + '</b> を、<b>RPI-RP2 ドライブにドラッグ＆ドロップ</b>してください。コピーが終わるとボードが自動で再起動し、ドライブが消えます。');
          W.actions([{ label: 'コピーしました', primary: true, icon: 'check', onClick: () => { W.step('write', 'done'); flashDone(fw, ''); resolve(); } }]);
        },
      });
      if (window.showDirectoryPicker) {
        acts.push({
          label: 'RPI-RP2 ドライブに書き込む', primary: true, icon: 'bolt', onClick: async () => {
            let dir;
            try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { return; }
            try {
              await dir.getFileHandle('INFO_UF2.TXT');
            } catch (e) {
              if (!confirm('選んだ場所に INFO_UF2.TXT がありません。RPI-RP2 ドライブではない可能性があります。それでも書き込みますか？')) return;
            }
            W.step('boot', 'done');
            W.step('write', 'active');
            W.msg('書き込んでいます…');
            try {
              const fh = await dir.getFileHandle('firmware.uf2', { create: true });
              const w = await fh.createWritable();
              await w.write(fw.bytes);
              try { await w.close(); } catch (e) { W.log('close: ' + e.message + ' (書き込み後にボードが再起動した可能性があります)'); }
            } catch (e) {
              W.fail('書き込めませんでした (' + esc(e.message) + ')。「ダウンロードして手動でコピー」を試してください。');
              return;
            }
            W.step('write', 'done');
            flashDone(fw, 'RPI-RP2 ドライブに書き込みました。ボードは自動で再起動します。');
            resolve();
          },
        });
      }
      W.actions(acts);
    });
  }

  function flashDone(fw, detail) {
    $$('#flashSteps li.active').forEach((li) => { li.className = 'done'; });
    W.step('done', 'done');
    W.bar(100, 'ok');
    flashBusy = false;
    job = null;
    if (fw.purpose === 'probe') {
      expectProbeUntil = Date.now() + 25000;
      W.msg('<div class="big-ok">' + icon('check') + 'KBProbe を書き込みました</div>' + esc(detail) +
        '<br>数秒で KBProbe が起動します。' + (desktop ? '起動すると自動で接続します。' : '「次へ: 接続」で接続してください。'));
      W.actions([{ label: '次へ: 接続', primary: true, icon: 'chevR', onClick: () => { closeFlash(); goStep(2); } }]);
    } else {
      const km = fw.keymap || '';
      W.msg('<div class="big-ok">' + icon('check') + 'ファームウェアを書き込みました</div>' + esc(detail) + '<ol>' +
        (km !== 'vial' ? '<li><b>VIA</b>: <a href="https://usevia.app" target="_blank" rel="noopener">usevia.app</a> → Settings で「Show Design tab」をオン → Design タブで via.json を読み込む</li>' : '') +
        (km !== 'via' ? '<li><b>Vial</b>: Vial アプリを起動すると自動で認識されます</li>' : '') +
        '</ol><span class="muted">もう一度配線を調べるときは、KBProbe を書き込み直してください。</span>');
      W.actions([
        { label: 'via.json を保存', icon: 'download', onClick: () => doExport('via') },
        { label: '閉じる', primary: true, onClick: closeFlash },
      ]);
    }
  }

  // ---------------------------------------------------------------- QMK でビルド (デスクトップ版)
  let qmk = null;              // qmkInfo() の結果
  let qmkStageMsg = null;      // ビルド中の段階の表示 (QMK の部品のダウンロード中など)
  let qmkKeymap = ls.get('kbmm.keymap', 'via');

  /** ビルドするマイコンの種類 ('avr' = Pro Micro など, 'arm' = RP2040 など) */
  function currentArch() {
    const t = Ex.TARGETS[project.meta.target] || Ex.TARGETS.promicro;
    return t.avr ? 'avr' : 'arm';
  }

  const KEYMAP_INFO = {
    via: 'VIA 対応のファームウェアを作ります。usevia.app (ブラウザ) でキー配置を変えられます。',
    vial: 'Vial 対応のファームウェアを作ります。Vial アプリでキー配置を変えられます (配列はファームウェアに入るので、JSON の読み込みは不要です)。',
    default: 'いま決めたキーコードで固定したファームウェアを作ります (VIA / Vial は使いません)。',
  };

  async function renderQmkBox(force) {
    const el = $('#qmkBox');
    if (!desktop) {
      el.innerHTML = '<div class="qmk-line"><b>ブラウザ版ではビルドできません</b>' +
        info('デスクトップ版なら、QMK CLI を使ってビルドから書き込みまでできます。\nブラウザ版では「QMK 一式」の ZIP を自分でビルドし、下のボタンでできたファイルを書き込みます。') + '</div>' +
        '<a href="' + REPO_URL + '/releases/latest" target="_blank" rel="noopener">デスクトップ版をダウンロード</a>';
      return;
    }
    if (!qmk || force) {
      el.innerHTML = '<span class="muted">QMK CLI を確認しています…</span>';
      try { qmk = await desktop.qmkInfo({ arch: currentArch() }); } catch (e) { qmk = { found: false, error: e.message }; }
    }
    if (!qmk.found || !qmk.qmkHome) {
      el.innerHTML = (qmk.found ? '<div class="msg warn">' + esc(qmk.error || '') + '</div>' : '<div class="qmk-line"><b>QMK CLI が見つかりません</b>' +
        info('QMK CLI をインストールすると、ここでビルドから書き込みまでできます。') + '</div>') +
        '<ul class="qmk-install">' +
        '<li>Windows: <a href="https://msys.qmk.fm" target="_blank" rel="noopener">QMK MSYS</a> をインストール</li>' +
        '<li>macOS: <code>brew install qmk/qmk/qmk</code></li>' +
        '<li>Linux: <code>python3 -m pip install --user qmk</code></li>' +
        '<li>そのあと <code>qmk setup</code> を実行</li></ul>' +
        '<button class="btn small" id="btnQmkRecheck">' + icon('refresh') + 'もう一度確認</button>';
      $('#btnQmkRecheck').addEventListener('click', () => renderQmkBox(true));
      return;
    }
    const seg = (id, label) => '<button data-km="' + id + '"' + (qmkKeymap === id ? ' class="on"' : '') + '>' + label + '</button>';
    const vial = qmkKeymap === 'vial';
    const vialHome = qmk.vial ? qmk.qmkHome : qmk.vialHome;
    const home = vial ? vialHome : qmk.qmkHome;
    const missing = vial ? (qmk.vial ? qmk.missing : qmk.vialMissing) || [] : qmk.missing || [];
    let note = '';
    if (vial && !vialHome) {
      note = '<div class="msg info">初回のビルドで Vial 用の QMK を自動でダウンロードします ' +
        info('vial-qmk をダウンロードします。ディスクを約 300 MB (RP2040 は約 750 MB) 使い、数分かかることがあります。\nダウンロード先: ' +
          (qmk.vialDest || '~/vial-qmk') + '\nいつもの qmk_firmware はそのまま使えます。') + '</div>';
    } else if (missing.length) {
      note = '<div class="msg warn">足りない部品 (' + esc(missing.join(', ')) + ') をビルドの前にダウンロードします。' +
        info('QMK の部品 (サブモジュール) です。初回だけ、数分かかります。') + '</div>';
    }
    el.innerHTML = '<div class="seg">' + seg('via', 'VIA') + seg('vial', 'Vial') + seg('default', '標準') + '</div>' +
      '<div class="qmk-line muted">' + esc(qmkKeymap === 'via' ? 'usevia.app で配列を変える' : vial ? 'Vial アプリで配列を変える' : 'キーマップを固定') + info(KEYMAP_INFO[qmkKeymap] || '') + '</div>' +
      note +
      '<div class="path" title="ビルドに使う QMK のフォルダ">' + icon('folder') + esc(home || qmk.vialDest || '') + '</div>' +
      '<button class="btn primary wide" id="btnBuildFlash" style="margin-top:10px">' + icon('bolt') + 'ビルドして書き込む</button>';
    el.querySelectorAll('[data-km]').forEach((b) => b.addEventListener('click', () => {
      qmkKeymap = b.dataset.km;
      ls.set('kbmm.keymap', qmkKeymap);
      renderQmkBox();
    }));
    $('#btnBuildFlash').addEventListener('click', buildAndFlash);
  }

  async function buildAndFlash() {
    const prep = prepareExport();
    if (!prep) return;
    buildAndFlashWith({ project: project, inf: inference, prep: prep, keymap: qmkKeymap });
  }

  /** ctx: { project, inf, prep, keymap, bootHint? } (VIA の JSON から変換するときは、変換画面のプロジェクトを渡す) */
  async function buildAndFlashWith(ctx) {
    const files = Ex.qmkFiles(ctx.project, ctx.inf, ctx.prep).map((f) => ({ name: f.name, content: f.content }));
    const kb = Ex.folderName(ctx.project.meta.name);
    const keymap = ctx.keymap;
    const t = Ex.TARGETS[ctx.project.meta.target] || Ex.TARGETS.promicro;
    const j = newJob();
    flashBusy = true;
    W.open('QMK ファームウェアをビルドして書き込む', ['build', 'boot', 'write', 'done']);
    W.step('build', 'active');
    const buildMsg = 'QMK でビルドしています (kbmm/' + esc(kb) + ', ' + esc(keymap) + ')…<br><span class="muted">初めてのビルドは数分かかることがあります。</span>';
    W.msg(buildMsg);
    qmkStageMsg = (stage) => {
      if (stage === 'vial') {
        W.msg('Vial 用の QMK (vial-qmk) をダウンロードしています…<br><span class="muted">初回だけ、数分かかります。進み具合は「詳しいログ」で見られます。</span>');
      } else if (stage === 'submodule') {
        W.msg('QMK の部品 (lib/lufa など) をダウンロードしています…<br><span class="muted">QMK に足りない部品があったため、自動で取得しています (初回だけ、数分かかります)。進み具合は「詳しいログ」で見られます。</span>');
      } else if (stage === 'compile') {
        W.msg(buildMsg);
      }
    };
    W.bar(3);
    W.closable(false);
    let r;
    try {
      r = await desktop.qmkBuild({ kb: kb, keymap: keymap, files: files, arch: t.avr ? 'avr' : 'arm' });
    } catch (e) {
      r = { ok: false, error: e.message };
    }
    qmkStageMsg = null;
    W.closable(true);
    qmk = null;                 // vial-qmk や部品をダウンロードしたかもしれないので、次に表示するときに確認し直す
    if (step === 6) renderQmkBox(true);
    if (j.cancelled) return;
    if (!r.ok) {
      const reasons = (r.reasons || []).length
        ? '<ul class="reasons">' + r.reasons.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '';
      W.fail(esc(r.error) + reasons + '<br><span class="muted">「詳しいログ」にビルドの出力があります。</span>');
      $('#flashLog').parentElement.open = true;
      flashBusy = false;
      return;
    }
    W.step('build', 'done');
    W.log('→ ' + r.path);
    flashFirmware({ name: r.name, bytes: new Uint8Array(r.data), purpose: 'qmk', keymap: keymap, keepOpen: true,
      target: ctx.project.meta.target, bootHint: ctx.bootHint });
  }

  // ---------------------------------------------------------------- デスクトップ版: ポート選択
  let portChoice = null;

  function choosePort(id) {
    $('#portModal').hidden = true;
    desktop.choosePort(id || '');
    portChoice = null;
  }

  function showPortPicker(ports) {
    const list = ports.map((p) => {
      const vid = usbId(p.vendorId), pid = usbId(p.productId);
      const boot = isBootloader(vid, pid);
      const known = knownProbes().includes(probeKey(vid, pid));
      return Object.assign({}, p, { vid: vid, pid: pid, boot: boot, known: known, likely: vid != null && PROBE_VIDS.has(vid) && !boot });
    }).sort((a, b) => (b.known - a.known) || (b.likely - a.likely) || String(a.portName).localeCompare(String(b.portName)));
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
        const badges = (p.known ? '<span class="badge good">KBProbe</span>' : p.likely ? '<span class="badge good">KBProbe の候補</span>' : '') +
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

  async function initDesktop() {
    if (!desktop) {
      $('#appVersion').textContent = 'Web 版';
      return;
    }
    document.body.classList.add('desktop');
    try {
      const info = await desktop.info();
      $('#appVersion').textContent = 'v' + info.version;
    } catch (e) { /* noop */ }
    desktop.onSerialPorts(showPortPicker);
    desktop.onQmkLog((t) => W.log(t));
    if (desktop.onSerialLog) desktop.onSerialLog((t) => W.ev(t));
    if (desktop.onQmkStatus) desktop.onQmkStatus((stage) => { if (qmkStageMsg) qmkStageMsg(stage); });
    $('#portOk').addEventListener('click', () => { if (portChoice) choosePort(portChoice); });
    $('#portCancel').addEventListener('click', () => choosePort(''));
    $('#portClose').addEventListener('click', () => choosePort(''));
    document.addEventListener('keydown', (e) => {
      if ($('#portModal').hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); choosePort(''); }
      if (e.key === 'Enter' && portChoice) { e.preventDefault(); e.stopImmediatePropagation(); choosePort(portChoice); }
    }, true);
  }

  // ---------------------------------------------------------------- 自動接続
  /** 自動で接続してよいポートか (デスクトップ版は全ポートが見えるため、KBProbe と通信できたことがあるボードだけ) */
  function autoConnectable(port) {
    const i = portIds(port);
    if (isBootloader(i.vid, i.pid)) return false;
    if (Date.now() < expectProbeUntil && isLikelyProbe(port)) return true;
    if (desktop) return isKnownProbe(port);
    return true;
  }

  function initSerial() {
    if (!window.Devices.supported) {
      $('#serialUnsupported').hidden = false;
      $('#btnConnect').disabled = true;
      return;
    }
    navigator.serial.addEventListener('connect', (e) => {
      const port = e.target && e.target.open ? e.target : e.port;
      if (device || !port || flashBusy) return;
      const i = portIds(port);
      if (isBootloader(i.vid, i.pid)) { log('--- ブートローダーが接続されました'); return; }
      if (!autoConnectable(port)) return;
      log('--- KBProbe が接続されました (USB ' + hexId(i.vid) + ':' + hexId(i.pid) + ')');
      setTimeout(() => { if (!device && !flashBusy) connectSerial(port); }, 700);
    });
    navigator.serial.addEventListener('disconnect', (e) => {
      const port = e.target && e.target.open ? e.target : e.port;
      if (device && device.port === port) device.close();
    });
    navigator.serial.getPorts().then((ports) => {
      ports = ports.filter(autoConnectable);
      if (ports.length === 1 && !device) connectSerial(ports[0]);
    });
  }

  // ---------------------------------------------------------------- ようこそ
  function openWelcome() { $('#welcome').hidden = false; }
  function closeWelcome() { $('#welcome').hidden = true; ls.set('kbmm.welcomed', true); }

  // ---------------------------------------------------------------- キーコードの選択 (種類別)
  let kcCat = ls.get('kbmm.kcCat', 'basic');
  let palQuery = '';

  function catOf(kc) {
    const n = KC.normalize(kc);
    const c = KC.CATEGORIES.find((x) => x.keys.some((e) => e[0] === n));
    return c ? c.id : null;
  }

  /** キーコードのボタン (表示名を大きく、名前が違うときは QMK の名前を小さく) */
  function kcButton(e, current) {
    const kc = e[0];
    const label = KC.display(kc) || (kc === 'KC_NO' ? '—' : kc);
    const code = kc.replace(/^KC_/, '');
    const on = current && KC.normalize(current) === kc;
    return '<button class="kc-btn' + (on ? ' on' : '') + '" data-kc="' + esc(kc) + '" title="' + esc(kc + (e[1] ? '\n' + e[1] : '')) + '">' +
      '<b>' + esc(label) + '</b>' + (code !== label ? '<small>' + esc(code) + '</small>' : '') + '</button>';
  }

  function kcList(cat, q) {
    if (q) return KC.search(q);
    const c = KC.CATEGORIES.find((x) => x.id === cat) || KC.CATEGORIES[0];
    return c.keys;
  }

  /** 選択中のキーにキーコードを設定する (1 つなら次のキーへ進む) */
  function applyKeycode(kc) {
    const keys = selectedKeys();
    if (!keys.length) { toast('先に配列のキーを選択してください'); return; }
    if (keys.length === 1) { setKeycode(keys[0], kc); return; }
    pushUndo();
    keys.forEach((k) => { k.kc = kc; });
    refresh();
  }

  // STEP 5 の一覧: 種類をドロップダウンで選び、その種類のキーコードを並べる
  function buildPalette() {
    $('#kcPalette').innerHTML =
      '<div class="kc-toolbar"><select id="kcCat" aria-label="キーコードの種類">' +
      KC.CATEGORIES.map((c) => '<option value="' + c.id + '">' + esc(c.name) + ' (' + c.keys.length + ')</option>').join('') + '</select>' +
      '<div class="kc-search">' + icon('search') + '<input id="kcSearch" placeholder="検索" spellcheck="false" aria-label="キーコードを検索"></div></div>' +
      '<div class="kc-grid" id="kcGrid"></div>';
    $('#kcCat').value = kcCat;
    $('#kcCat').addEventListener('change', (e) => {
      kcCat = e.target.value; ls.set('kbmm.kcCat', kcCat);
      palQuery = ''; $('#kcSearch').value = '';
      renderPaletteState();
    });
    $('#kcSearch').addEventListener('input', (e) => { palQuery = e.target.value; renderPaletteState(); });
    $('#kcGrid').addEventListener('click', (e) => {
      const b = e.target.closest('[data-kc]');
      if (b) applyKeycode(b.dataset.kc);
    });
    renderPaletteState();
  }

  function renderPaletteState() {
    const grid = $('#kcGrid');
    if (!grid) return;
    const sel = singleSelected();
    const list = kcList(kcCat, palQuery);
    grid.innerHTML = list.map((e) => kcButton(e, sel && sel.kc)).join('') || '<span class="muted">見つかりません</span>';
    $('#kcCat').value = kcCat;
    $('#kcCat').disabled = !!palQuery;
  }

  // 右のパネルのキーコード: 押すと種類別の一覧 (ドロップダウン) が開く
  function kcFieldHtml(kc, label) {
    const n = kc ? KC.normalize(kc) : '';
    const desc = n ? KC.describe(n) : '';
    return '<div class="props-kc"><span class="lbl">' + esc(label) + '</span>' +
      '<button class="kc-field" id="kcField" aria-haspopup="listbox">' +
      '<span class="kc-cap">' + esc(n ? (KC.display(n) || '—') : '…') + '</span>' +
      '<span class="kc-name"><b>' + esc(n || '(いろいろ)') + '</b><small>' + esc(desc || (n === 'KC_NO' ? 'なし' : n ? '' : '選んだキーのキーコードが違います')) + '</small></span>' +
      icon('chevD') + '</button></div>';
  }

  function bindKcField(current, onPick) {
    const f = $('#kcField');
    if (!f) return;
    f.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!$('#kcPop').hidden && kcPop.anchor === f) { closeKcPop(); return; }
      openKcPop(f, current, onPick);
    });
  }

  const kcPop = { anchor: null, onPick: null, current: '', cat: null, q: '' };

  function openKcPop(anchor, current, onPick) {
    const el = $('#kcPop');
    kcPop.anchor = anchor; kcPop.onPick = onPick; kcPop.current = current || ''; kcPop.q = '';
    kcPop.cat = catOf(current) || kcCat;
    el.innerHTML =
      '<div class="kp-head"><div class="kc-search">' + icon('search') +
      '<input id="kpSearch" placeholder="検索 (例: enter、音量、F5)" spellcheck="false" aria-label="キーコードを検索"></div></div>' +
      '<div class="kp-main"><div class="kp-cats" role="tablist">' +
      KC.CATEGORIES.map((c) => '<button data-cat="' + c.id + '" role="tab">' + esc(c.name) + '</button>').join('') +
      '</div><div class="kc-grid kp-grid" id="kpGrid"></div></div>' +
      '<div class="kp-foot"><label for="kpCustom">直接入力</label><input id="kpCustom" spellcheck="false" placeholder="例: LCTL(KC_C)" value="' + esc(current || '') + '">' +
      '<button class="btn small primary" id="kpApply">設定</button>' +
      info('一覧にないキーコードは QMK の書き方で入力します。\n例: LCTL(KC_C) = Ctrl+C、LSFT(KC_1) = !、LT(2, KC_A) = 長押しでレイヤー 2') + '</div>';
    el.hidden = false;
    anchor.setAttribute('aria-expanded', 'true');
    renderKcPop();
    positionKcPop();
    const pick = (kc) => { const cb = kcPop.onPick; closeKcPop(); if (cb) cb(KC.normalize(kc)); };
    el.querySelector('.kp-cats').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      kcPop.cat = b.dataset.cat; kcPop.q = ''; $('#kpSearch').value = '';
      kcCat = kcPop.cat; ls.set('kbmm.kcCat', kcCat);
      renderKcPop();
      renderPaletteState();
    });
    $('#kpGrid').addEventListener('click', (e) => { const b = e.target.closest('[data-kc]'); if (b) pick(b.dataset.kc); });
    $('#kpSearch').addEventListener('input', (e) => { kcPop.q = e.target.value; renderKcPop(); });
    $('#kpSearch').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { const first = $('#kpGrid [data-kc]'); if (first) pick(first.dataset.kc); }
    });
    const custom = () => { const v = $('#kpCustom').value.trim(); if (v) pick(v); };
    $('#kpApply').addEventListener('click', custom);
    $('#kpCustom').addEventListener('keydown', (e) => { if (e.key === 'Enter') custom(); });
    $('#kpSearch').focus();
  }

  function renderKcPop() {
    $$('#kcPop .kp-cats button').forEach((b) => b.classList.toggle('on', !kcPop.q && b.dataset.cat === kcPop.cat));
    const list = kcList(kcPop.cat, kcPop.q);
    $('#kpGrid').innerHTML = list.map((e) => kcButton(e, kcPop.current)).join('') || '<span class="muted">見つかりません。下の「直接入力」も使えます</span>';
  }

  function positionKcPop() {
    const el = $('#kcPop');
    const r = kcPop.anchor.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    el.style.maxHeight = '';
    const w = el.offsetWidth, h = el.offsetHeight;
    const below = vh - r.bottom - 14, above = r.top - 14;
    let left = Math.max(8, Math.min(r.right, vw - 8) - w), top;
    if (h <= below) top = r.bottom + 6;                      // 下に開く
    else if (h <= above) top = r.top - h - 6;                // 上に開く
    else if (r.left - w - 14 >= 8) {                         // 上下に入らなければ、欄を隠さないように左に開く
      left = r.left - w - 8;
      if (h > vh - 16) el.style.maxHeight = (vh - 16) + 'px';
      top = Math.max(8, Math.min(r.top - 40, vh - el.offsetHeight - 8));
    } else if (below >= above) { el.style.maxHeight = below + 'px'; top = r.bottom + 6; }
    else { el.style.maxHeight = above + 'px'; top = r.top - el.offsetHeight - 6; }
    el.style.left = left + 'px';
    el.style.top = top + 'px';
  }

  function closeKcPop() {
    if (kcPop.anchor) kcPop.anchor.setAttribute('aria-expanded', 'false');
    $('#kcPop').hidden = true;
    $('#kcPop').innerHTML = '';
    kcPop.anchor = null; kcPop.onPick = null;
  }

  // ---------------------------------------------------------------- ⓘ の説明 (ツールチップ)
  function initTips() {
    const tip = $('#tip');
    let cur = null;
    const show = (el) => {
      const text = el.dataset.tip;
      if (!text) return;
      cur = el;
      tip.textContent = text;
      tip.hidden = false;
      const r = el.getBoundingClientRect();
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      const x = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
      let y = r.bottom + 9;
      const above = y + th > window.innerHeight - 8;
      if (above) y = Math.max(8, r.top - th - 9);
      tip.style.left = x + 'px';
      tip.style.top = y + 'px';
      tip.classList.toggle('above', above);
      tip.style.setProperty('--ax', Math.round(r.left + r.width / 2 - x) + 'px');
    };
    const hide = () => { cur = null; tip.hidden = true; };
    document.addEventListener('mouseover', (e) => {
      const el = e.target.closest && e.target.closest('.tip-i');
      if (el) { if (el !== cur) show(el); } else if (cur && cur !== document.activeElement) hide();
    });
    document.addEventListener('focusin', (e) => { const el = e.target.closest && e.target.closest('.tip-i'); if (el) show(el); });
    document.addEventListener('focusout', (e) => { if (e.target === cur) hide(); });
    // クリック (タッチ) でも開閉する。ラベルの中にあってもチェックボックスは切り替えない
    document.addEventListener('click', (e) => {
      const el = e.target.closest && e.target.closest('.tip-i');
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      if (cur === el && !tip.hidden) hide(); else show(el);
    }, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    $$('.tip-i').forEach((el) => { el.tabIndex = 0; el.setAttribute('role', 'note'); el.setAttribute('aria-label', '説明'); });
  }

  function init() {
    window.Icons.hydrate();
    const sel = $('#metaTarget');
    Object.keys(Ex.TARGETS).forEach((k) => {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = Ex.TARGETS[k].label;
      sel.appendChild(o);
    });
    $('#lnkRepo').href = REPO_URL;
    buildPalette();
    initTips();
    $('#btnClearLog').addEventListener('click', () => { $('#log').textContent = ''; });
    // キーコードの一覧: 外をクリック / Esc で閉じる、画面の大きさが変わったら閉じる
    document.addEventListener('mousedown', (e) => {
      if ($('#kcPop').hidden) return;
      if (e.target.closest('#kcPop') || (kcPop.anchor && kcPop.anchor.contains(e.target)) || e.target.closest('#tip')) return;
      closeKcPop();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('#kcPop').hidden) { e.preventDefault(); e.stopImmediatePropagation(); closeKcPop(); }
    }, true);
    window.addEventListener('resize', () => { if (!$('#kcPop').hidden) closeKcPop(); });

    // 幅メニュー
    const wm = $('#widthMenu');
    WIDTHS.forEach((w) => {
      const b = document.createElement('button');
      b.textContent = w;
      b.title = '幅を ' + w + 'u にする';
      b.addEventListener('click', () => { setWidth(w); wm.hidden = true; });
      wm.appendChild(b);
    });
    $('#btnWidth').addEventListener('click', (e) => {
      e.stopPropagation();
      const ws = new Set(selectedKeys().map((k) => k.w));
      wm.querySelectorAll('button').forEach((b) => b.classList.toggle('on', ws.size === 1 && ws.has(+b.textContent)));
      wm.hidden = !wm.hidden;
    });
    $('#btnFileMenu').addEventListener('click', (e) => { e.stopPropagation(); $('#fileMenu').hidden = !$('#fileMenu').hidden; });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#widthMenu')) wm.hidden = true;
      if (!e.target.closest('#fileMenu')) $('#fileMenu').hidden = true;
    });

    // 手順
    $$('.st').forEach((b) => b.addEventListener('click', () => goStep(+b.dataset.step)));
    $$('.pane .next').forEach((b) => b.addEventListener('click', () => goStep(step + 1)));
    $$('.pane .prev').forEach((b) => b.addEventListener('click', () => goStep(step - 1)));
    document.addEventListener('click', (e) => {
      const g = e.target.closest('[data-goto]');
      if (g) goStep(+g.dataset.goto);
      const t = e.target.closest('[data-tabgo]');
      if (t) setTab(t.dataset.tabgo);
    });
    $$('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
    $('#connPill').addEventListener('click', () => goStep(2));

    // STEP 1
    $$('.mcu').forEach((b) => b.addEventListener('click', () => {
      ls.set('kbmm.board', b.dataset.mcu);
      project.meta.target = BOARDS[b.dataset.mcu].target;
      fillMetaForm();
      scheduleSave();
      renderBoardCards();
    }));
    $('#btnFlashProbe').addEventListener('click', flashProbe);
    $('#btnDemo1').addEventListener('click', () => { connectDemo(); goStep(3); });
    // VIA の JSON から Vial: 専用の変換画面へ (JSON を選ぶ画面も開く)
    $('#btnViaToVial').addEventListener('click', () => setMode('convert', { pick: true }));
    $('#btnViaVial').addEventListener('click', () => setMode('convert', { pick: true }));

    // STEP 2
    $('#btnConnect').addEventListener('click', () => connectSerial());
    $('#btnDemo').addEventListener('click', () => { connectDemo(); goStep(3); });
    $('#btnDisconnect').addEventListener('click', () => { if (device) device.close(); });

    // STEP 3
    $('#optDemoNoDiode').addEventListener('change', (e) => { if (device && device.kind === 'demo') device.noDiode = e.target.checked; });
    $('#optAutoAdd').addEventListener('change', () => renderBoard());
    $('#btnNewRow').addEventListener('click', newRow);
    $('#btnImportKle2').addEventListener('click', openFile);

    // STEP 5
    $('#optLearn').addEventListener('change', (e) => setLearn(e.target.checked));
    $('#btnGuessKc').addEventListener('click', guessKeycodes);

    // STEP 6
    ['#metaName', '#metaManufacturer', '#metaMaintainer', '#metaVid', '#metaPid', '#metaTarget'].forEach((s) => {
      $(s).addEventListener('change', readMetaForm);
    });
    $('#metaTarget').addEventListener('change', () => { if (desktop) renderQmkBox(true); });
    $$('[data-export]').forEach((b) => b.addEventListener('click', () => doExport(b.dataset.export)));
    $('#btnFlashFile').addEventListener('click', () => pickFirmwareFile('qmk'));
    $('#btnSaveProject').addEventListener('click', () => saveProject());

    // ツールバー
    $('#btnAddKey').addEventListener('click', () => {
      pushUndo();
      const c = project.cursor;
      const k = makeKey(c.x, c.y);
      c.x = rnd(c.x + 1);
      selection = new Set([k.id]);
      refresh();
    });
    $('#btnDelete').addEventListener('click', deleteSelected);
    $('#btnUnassign').addEventListener('click', unassignSelected);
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
    $('#btnZoomIn').addEventListener('click', () => setZoom(userZoom * 1.25));
    $('#btnZoomOut').addEventListener('click', () => setZoom(userZoom / 1.25));
    $('#btnZoomFit').addEventListener('click', () => setZoom(1));
    // Ctrl (Mac は ⌘) + ホイールで拡大・縮小
    $('#canvasWrap').addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setZoom(userZoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false });

    // ファイル
    $('#btnNew').addEventListener('click', () => {
      $('#fileMenu').hidden = true;
      if (isDirty() && !confirm('保存していない今の作業内容を破棄して新規作成しますか？ (必要なら先に「保存」してください)')) return;
      const pins = project.pins, mcu = project.mcu, target = project.meta.target;
      project = newProject();
      project.pins = pins.map((p) => Object.assign({}, p, { disabled: false }));
      project.mcu = mcu;
      project.meta.target = target;
      undoStack = []; redoStack = [];
      selection = new Set();
      fillMetaForm();
      refresh();
      goStep(device && device.ready ? 3 : 1);
    });
    $('#btnOpen').addEventListener('click', () => { $('#fileMenu').hidden = true; openFile(); });
    $('#btnSave').addEventListener('click', () => { $('#fileMenu').hidden = true; saveProject(); });
    $('#btnImportKle').addEventListener('click', () => { $('#fileMenu').hidden = true; openFile(); });
    $('#btnOpenPrev').addEventListener('click', () => { $('#fileMenu').hidden = true; openPrev(); });
    $$('#modeSwitch [data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
    $('#btnResume').addEventListener('click', openPrev);

    // モーダル
    $('#modalClose').addEventListener('click', closeModal);
    $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
    $('#modalCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(modalPayload.text); toast('コピーしました'); } catch (e) { toast('コピーできませんでした'); }
    });
    $('#modalDownload').addEventListener('click', () => download(modalPayload.filename, modalPayload.text,
      modalPayload.filename.endsWith('.c') ? 'text/plain' : 'application/json'));
    $('#flashClose').addEventListener('click', closeFlash);

    // ようこそ
    $('#btnHelp').addEventListener('click', openWelcome);
    $('#btnWelcomeStart').addEventListener('click', () => { closeWelcome(); goStep(project.keys.length ? step : 1); });
    $('#btnWelcomeDemo').addEventListener('click', () => { closeWelcome(); connectDemo(); goStep(3); });
    $('#welcome').addEventListener('click', (e) => { if (e.target.id === 'welcome') closeWelcome(); });

    setConn('none', '未接続', 'キーボードを USB でつないでください');
    initDesktop();
    initSerial();
    initBoardEvents();
    initKeyboard();
    initFiles();
    initUnload();
    rememberPrev();
    fillMetaForm();
    renderBoardCards();
    setTab(tab);
    refresh();
    markSaved();
    goStep(step);
    if (!ls.get('kbmm.welcomed', false)) openWelcome();
  }

  /** 前回の作業のキーボードも覚えておく (VIA の JSON から Vial を作るときに使う) */
  function rememberPrev() {
    if (!stored || !stored.keys.length) return;
    try {
      const m = stored.meta;
      const inf = Matrix.infer(stored.keys, { swap: m.swap, order: m.order || 'detect', manualRows: m.manualRows || [], manualCols: m.manualCols || [] });
      if (!findBoard(Ex.hex4(m.vid), Ex.hex4(m.pid), inf.rows.length, inf.cols.length)) rememberBoard(stored, inf);
    } catch (e) { /* 覚えられない (ピン未確定など) */ }
  }

  // ---------------------------------------------------------------- 画面の切り替え (キーボードを作る / VIA → Vial 変換)
  function setMode(m, opts) {
    mode = m === 'convert' ? 'convert' : 'make';
    const conv = mode === 'convert';
    document.body.classList.toggle('mode-convert', conv);
    $$('#modeSwitch [data-mode]').forEach((b) => {
      b.classList.toggle('on', b.dataset.mode === mode);
      b.setAttribute('aria-selected', String(b.dataset.mode === mode));
    });
    $('#stepper').hidden = conv;
    $('#mainLayout').hidden = conv;
    $('#convView').hidden = !conv;
    $('#fileMenu').hidden = true;
    if (conv) { if (window.Convert) window.Convert.show(opts || {}); }
    else refresh();
  }

  /** 変換画面 (convert.js) から使う機能 */
  window.KBMMApp = {
    $: $, $$: $$, esc: esc, icon: icon, info: info, toast: toast, ls: ls, desktop: desktop, download: download, hexId: hexId,
    svgEl: svgEl, gradient: gradient, U: U,
    get device() { return device; },
    connectProbe: () => connectSerial(),
    disconnectProbe: () => (device ? device.close() : null),
    onConn: (fn) => connListeners.push(fn),
    buildAndFlash: (ctx) => buildAndFlashWith(ctx),
    pickFirmwareFile: (target) => pickFirmwareFile('qmk', target),
    /** KBProbe のボードが接続されていれば { mcu } */
    probe: () => (device && device.ready && device.kind === 'serial' ? { mcu: project.mcu || '' } : null),
    isFlashing: () => flashBusy,
    boardsFor: (vid, pid) => ls.get(BOARDS_KEY, []).filter((x) => x.vid === vid && x.pid === pid),
    rememberBoard: (p, inf) => rememberBoard(p, inf),
    openViaInEditor: (obj, layers) => { setMode('make'); importVia(obj, true, layers); },
    setMode: setMode,
    get mode() { return mode; },
  };

  // ---------------------------------------------------------------- 閉じるとき
  // 保存していない作業があれば警告する。
  // ブラウザ版はブラウザの確認画面、デスクトップ版は「保存する / 保存せずに閉じる / キャンセル」を出す (electron/main.js)
  function initUnload() {
    window.addEventListener('beforeunload', (e) => {
      storeNow();
      if (!isDirty()) return;
      e.preventDefault();
      e.returnValue = '';
    });
    window.addEventListener('pagehide', storeNow);
    if (desktop && desktop.onSaveRequest) {
      // デスクトップ版の確認画面で「保存する」: 保存できたら閉じる (再読み込みなら再読み込み)
      desktop.onSaveRequest(async (then) => {
        const ok = await saveProject();
        if (!ok) { toast('保存しなかったので、閉じるのをやめました'); return; }
        if (then === 'reload') location.reload();
        else window.close();
      });
    }
  }

  // テスト用に一部を公開
  window.KBMM = {
    get project() { return project; },
    get inference() { return inference; },
    get step() { return step; },
    importKleText: importKleText,
    handleLine: onDeviceLine,
    goStep: goStep,
    flashFirmware: flashFirmware,
    isDirty: isDirty,
  };

  init();
})();
