/* KB Matrix Mapper – VIA → Vial 変換の画面
 * VIA の JSON と、ピンの配線 (このアプリで作ったときの記録 / QMK の定義 / 手で入力) と、キーマップ
 * (接続したキーボード / QMK の定義 / このアプリの記録) から Vial のファームウェアを作って書き込む。
 * ピンやマトリクスを調べる機能 (KBProbe でスイッチを押す) はこの画面には置かない。 */
(function () {
  'use strict';
  const A = window.KBMMApp;
  const $ = A.$, esc = A.esc, icon = A.icon, info = A.info, toast = A.toast, desktop = A.desktop;
  const KLE = window.KLE, Ex = window.Exporters, KC = window.Keycodes, Conv = window.Converter;
  const U = A.U;
  const hex = (n) => (n == null ? '' : '0x' + Number(n).toString(16).toUpperCase().padStart(4, '0'));

  const st = {
    via: null,          // KLE.parseVia の結果 + { raw, file }
    kb: null,           // 接続した QMK キーボード (WebHID)
    src: null,          // 配線: 'memory' | 'qmk' | 'manual'
    memory: null,       // このアプリで作ったときの記録
    search: null,       // QMK の定義を探した結果 { busy, list, error, ids }
    srcUser: false,     // 配線の選び方をユーザーが選んだ (自動で切り替えない)
    query: '',          // 名前で探す
    shown: [],          // いま一覧に出している候補 (def-pick の番号)
    def: null,          // 選んだ QMK の定義 { label, parsed, keymap }
    manual: { target: 'promicro', rows: '', cols: '', diode: 'COL2ROW' },
    kmSrc: null,        // キーマップ: 'kb' | 'memory' | 'def' | 'empty' (null = 自動)
    layer: 0,           // プレビューのレイヤー
    uid: null,
    qmk: null,          // デスクトップ版: QMK CLI の状態
    qmkArch: null,
  };

  // ------------------------------------------------------------ 計算
  function memoryWiring(m) {
    const name = (i) => { const p = m.pins.find((x) => x.idx === i); return p ? p.qmk : 'NO_PIN'; };
    return { target: m.target, rows: m.rows.map(name), cols: m.cols.map(name), diode: m.diode || 'COL2ROW' };
  }

  function wiring() {
    if (st.src === 'memory' && st.memory) return memoryWiring(st.memory);
    if (st.src === 'qmk' && st.def && !st.def.parsed.problems.length) return st.def.parsed.wiring;
    if (st.src === 'manual') {
      const m = st.manual;
      const rows = Conv.splitPins(m.rows), cols = Conv.splitPins(m.cols);
      return rows.length || cols.length ? { target: m.target, rows: rows, cols: cols, diode: m.diode } : null;
    }
    return null;
  }

  function kmOptions() {
    const o = [];
    if (st.kb && st.kb.layers) o.push('kb');
    if (st.memory && Object.keys(st.memory.keymap || {}).length) o.push('memory');
    if (st.def && st.def.keymap && st.def.keymap.layers.length) o.push('def');
    o.push('empty');
    return o;
  }

  function kmSource() {
    const o = kmOptions();
    return st.kmSrc && o.indexOf(st.kmSrc) >= 0 ? st.kmSrc : o[0];
  }

  function layers() {
    const s = kmSource();
    if (s === 'kb') return st.kb.layers;
    if (s === 'memory') return [st.memory.keymap];
    if (s === 'def') return Conv.trimLayers(st.def.keymap.layers);
    return [{}];
  }

  function compute() {
    if (!st.via) return null;
    const w = wiring();
    const problems = w ? Conv.checkWiring(w, st.via) : ['ピン (配線) がまだ決まっていません。'];
    const notes = w ? Conv.wiringNotes(w, st.via) : [];
    let built = null, prep = null;
    if (!st.via.vid || !st.via.pid) problems.push('VIA の JSON に vendorId / productId がありません。');
    if (!problems.length) {
      built = Conv.buildProject(st.via, w, layers(), { vialUid: st.uid });
      prep = Ex.prepare(built.project, built.inf);
      problems.push.apply(problems, prep.problems);
      if (!prep.problems.length) {
        try { problems.push.apply(problems, Ex.checkKeyboardJson(Ex.keyboardJson(built.project, built.inf, prep)).slice(0, 5)); } catch (e) { problems.push(e.message); }
      }
    }
    return { w: w, problems: problems, notes: notes, built: built, prep: prep };
  }

  function sameUsb() { return st.kb && st.via && st.kb.vid === st.via.vid && st.kb.pid === st.via.pid; }

  /** ピンを探す USB ID: VIA の JSON のものと、接続したキーボードのもの (違うときは両方で探す) */
  function usbIds() {
    const ids = [];
    const add = (vid, pid, from) => {
      if (!vid || !pid) return;
      const x = ids.find((i) => i.vid === vid && i.pid === pid);
      if (x) x.from = 'both';
      else ids.push({ vid: vid, pid: pid, from: from });
    };
    if (st.via) add(st.via.vid, st.via.pid, 'json');
    if (st.kb) add(st.kb.vid, st.kb.pid, 'kb');
    return ids;
  }
  const FROM_LABEL = { json: 'VIA の JSON', kb: 'キーボード', both: 'JSON・キーボード' };

  /** このアプリで作ったキーボードの記録 (どちらかの USB ID が同じもの。行と列の数が JSON と同じものを優先) */
  function findMemory() {
    const v = st.via;
    let all = [];
    usbIds().forEach((id) => { all = all.concat(A.boardsFor(id.vid, id.pid)); });
    return all.find((m) => m.rows.length === v.rows && m.cols.length === v.cols) || all[0] || null;
  }

  /** 配線の選び方 (ユーザーが選んでいなければ、前に作ったとき → QMK の定義) */
  function autoSource() {
    if (!st.srcUser) st.src = st.memory ? 'memory' : 'qmk';
  }

  function randomUid() { const a = new Uint8Array(8); crypto.getRandomValues(a); return Array.from(a); }

  // ------------------------------------------------------------ VIA の JSON
  function loadVia(obj, file) {
    let v;
    try { v = KLE.parseVia(obj); } catch (e) { alert('VIA の JSON を読み込めませんでした: ' + e.message); return; }
    if (!v.keys.length) { alert('VIA の JSON にキーが見つかりませんでした'); return; }
    st.via = Object.assign(v, { raw: obj, file: file || '' });
    st.uid = randomUid();
    st.layer = 0;
    st.kmSrc = null;
    st.def = null;
    st.search = null;
    st.srcUser = false;
    st.query = '';
    st.memory = findMemory();
    autoSource();
    if (!st.memory && !st.manual.rows) st.manual.target = A.probe() && /2040/.test(A.probe().mcu) ? 'rp2040' : st.manual.target;
    render();
    if (st.src === 'qmk') search();
    if (st.kb && st.kb.client && sameUsb()) readKeymap();
    const sk = v.skipped;
    const skipped = [sk.options && '選択式レイアウトの別の選択肢 ' + sk.options + ' 個', sk.encoders && 'エンコーダー ' + sk.encoders + ' 個', sk.decals && '飾り ' + sk.decals + ' 個']
      .filter(Boolean);
    toast('「' + (v.name || file) + '」を読み込みました (' + v.keys.length + ' キー)' + (skipped.length ? '。' + skipped.join('、') + 'は使いません' : ''), 4500);
  }

  async function readFileText(f) { return await f.text(); }

  async function onViaFile(f) {
    if (!f) return;
    let obj;
    try { obj = JSON.parse(await readFileText(f)); } catch (e) { alert('JSON として読めませんでした: ' + e.message); return; }
    if (!KLE.isVia(obj)) {
      alert('VIA の JSON ではありません (matrix と layouts.keymap がありません)。\nusevia.app の Design タブで読み込む JSON (via.json など) を選んでください。');
      return;
    }
    loadVia(obj, f.name);
  }

  // ------------------------------------------------------------ QMK の定義
  // 内蔵の一覧 (QMK のキーボードの配線。js/qmkboards.js、使うときに読み込む)
  let boardsPromise = null;
  function loadBoards() {
    if (window.QmkBoards) return Promise.resolve(window.QmkBoards);
    if (!boardsPromise) {
      boardsPromise = new Promise((resolve) => {
        const el = document.createElement('script');
        el.src = 'js/qmkboards.js';
        el.onload = () => resolve(window.QmkBoards || null);
        el.onerror = () => { boardsPromise = null; resolve(null); };
        document.head.appendChild(el);
      });
    }
    return boardsPromise;
  }

  /** 内蔵の一覧の 1 行を候補にする */
  function boardCand(row, from) {
    const e = {};
    window.QmkBoards.fields.forEach((f, i) => { e[f] = row[i] || ''; });
    const split = (x) => (x ? x.split(' ') : []);
    const w = { target: e.t, rows: split(e.r), cols: split(e.c), diode: e.d === 'R' ? 'ROW2COL' : 'COL2ROW' };
    return {
      kb: e.k, label: '内蔵の一覧', builtin: true, from: from,
      parsed: { wiring: w, problems: [], notes: [], name: e.n, manufacturer: e.m, vid: e.v ? '0x' + e.v : '', pid: e.p ? '0x' + e.p : '' },
    };
  }

  function candKey(c) { return (c.builtin ? 'builtin' : c.label) + ':' + c.kb; }
  function wiringKey(w) { return [w.target, w.rows.join(' '), w.cols.join(' '), w.diode].join('|'); }

  function withFit(c) {
    const w = c.parsed.wiring;
    c.fit = c.parsed.problems.length ? 0 : (w.rows.length === st.via.rows && w.cols.length === st.via.cols ? 2 : 1);
    return c;
  }

  function sortCands(list) {
    return list.sort((a, b) => (b.fit - a.fit) || ((b.own ? 1 : 0) - (a.own ? 1 : 0)) || ((a.builtin ? 1 : 0) - (b.builtin ? 1 : 0)) ||
      (a.kb < b.kb ? -1 : a.kb > b.kb ? 1 : 0));
  }

  /** USB ID が同じキーボードの定義を探す (JSON とキーボードの USB ID の両方で) */
  async function search() {
    if (!st.via) return;
    const ids = usbIds();
    const token = {};
    st.searchToken = token;
    st.search = { busy: true, list: [], ids: ids, error: '' };
    renderSearch();
    const local = [], builtin = [];
    let error = '';
    if (desktop && desktop.findQmkDefinitions) {
      for (const id of ids) {
        let r;
        try { r = await desktop.findQmkDefinitions(id.vid, id.pid); } catch (e) { r = { ok: false, error: e.message, list: [] }; }
        if (!r.ok && r.error) error = r.error;
        (r.list || []).forEach((c) => local.push(Object.assign({}, c, { parsed: Conv.parseQmkDefinition(c.files), from: id.from })));
      }
    }
    const boards = await loadBoards();
    if (boards) {
      ids.forEach((id) => {
        const v = id.vid.slice(2), p = id.pid.slice(2);
        boards.list.forEach((row) => { if (row[3] === v && row[4] === p) builtin.push(boardCand(row, id.from)); });
      });
    } else if (!local.length) error = error || '内蔵の一覧 (qmkboards.js) を読み込めませんでした。';
    if (st.searchToken !== token) return;          // あとから探し直した
    // この PC の定義 (キーマップも使える) を優先し、同じ配線の内蔵の一覧は省く
    const seen = new Set();
    const list = [];
    local.concat(builtin).forEach((c) => {
      const k = c.kb + '|' + wiringKey(c.parsed.wiring);
      if (seen.has(k)) return;
      seen.add(k);
      list.push(withFit(c));
    });
    sortCands(list);
    st.search = { busy: false, list: list, error: error, ids: ids };
    // 自動で選ぶ: このアプリで作ったもの、または JSON と同じ大きさの候補が (配線として) 1 つだけのとき
    const best = list.filter((c) => c.fit === 2);
    if (!st.def && best.length && (best[0].own || best.every((c) => wiringKey(c.parsed.wiring) === wiringKey(best[0].parsed.wiring)))) {
      chooseDef(best[0], true);
    }
    render();
  }

  /** 名前で探す (内蔵の一覧から。フォルダ名・名前・メーカー) */
  function nameMatches(q) {
    const boards = window.QmkBoards;
    const words = q.toLowerCase().split(/[\s/_-]+/).filter(Boolean);
    if (!boards || !words.length) return [];
    const out = [];
    for (const row of boards.list) {
      const hay = (row[0] + ' ' + (row[1] || '') + ' ' + (row[2] || '')).toLowerCase().replace(/[/_-]+/g, ' ');
      if (words.every((w) => hay.indexOf(w) >= 0)) {
        out.push(withFit(boardCand(row, 'name')));
        if (out.length >= 200) break;
      }
    }
    return sortCands(out).slice(0, 40);
  }

  function parseKeymapFile(name, text, parsed) {
    try {
      const km = /\.json$/i.test(name) ? Conv.parseKeymapJson(JSON.parse(text), parsed) : Conv.parseKeymapC(text, parsed);
      return km.layers.length ? km : null;
    } catch (e) { return null; }
  }

  function chooseDef(c, auto) {
    st.def = { key: candKey(c), label: (c.builtin ? '内蔵の一覧 (QMK)' : c.label) + ' / keyboards/' + c.kb, own: c.own, parsed: c.parsed, keymap: null };
    if (c.keymap) {
      const km = parseKeymapFile(c.keymap.name, c.keymap.text, c.parsed);
      if (km) st.def.keymap = Object.assign(km, { from: 'keymaps/' + c.keymap.keymap + '/' + c.keymap.name });
    }
    if (!auto || !st.srcUser) st.src = 'qmk';
  }

  async function onDefFiles(files) {
    if (!files.length) return;
    const defs = [], kms = [];
    for (const f of files) {
      const text = await readFileText(f);
      const n = f.name.toLowerCase();
      if (/^keymap\.(c|json)$/.test(n)) { kms.push({ name: f.name, text: text }); continue; }
      if (/\.json$/.test(n)) {
        let j = null;
        try { j = JSON.parse(text); } catch (e) { /* 下でエラーになる */ }
        if (j && Array.isArray(j.layers) && j.layout) { kms.push({ name: 'keymap.json', text: text }); continue; }
        if (j && KLE.isVia(j)) { toast(f.name + ' は VIA の JSON なので、定義としては使いません'); continue; }
      }
      if (/\.(json|h|mk)$/.test(n)) defs.push({ name: f.name, text: text });
    }
    if (!defs.length) { alert('QMK の定義ファイル (keyboard.json / info.json / config.h / rules.mk) を選んでください。'); return; }
    const parsed = Conv.parseQmkDefinition(defs);
    st.def = { key: 'file', label: 'ファイル: ' + defs.map((d) => d.name).join(', '), parsed: parsed, keymap: null };
    if (kms.length) {
      const km = parseKeymapFile(kms[0].name, kms[0].text, parsed);
      if (km) st.def.keymap = Object.assign(km, { from: kms[0].name });
    }
    st.src = 'qmk';
    render();
  }

  // ------------------------------------------------------------ 接続 (QMK のキーボード: WebHID / VIA のプロトコル)
  class ViaHid {
    constructor(dev) {
      this.dev = dev;
      this.queue = Promise.resolve();
      this.waiter = null;
      this.onReport = (e) => {
        if (!this.waiter) return;
        const w = this.waiter;
        this.waiter = null;
        w(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
      };
      dev.addEventListener('inputreport', this.onReport);
    }
    cmd(bytes, timeout) {
      const run = this.queue.then(() => new Promise((resolve, reject) => {
        const t = setTimeout(() => { this.waiter = null; reject(new Error('キーボードから応答がありません')); }, timeout || 1500);
        this.waiter = (d) => { clearTimeout(t); resolve(d); };
        this.dev.sendReport(0, Conv.viaMessage(bytes)).catch((e) => { clearTimeout(t); this.waiter = null; reject(e); });
      }));
      this.queue = run.catch(() => {});
      return run;
    }
    detach() { this.dev.removeEventListener('inputreport', this.onReport); }
  }

  async function hidConnect() {
    if (!navigator.hid) {
      alert('このブラウザは USB HID (WebHID) に対応していません。Chrome / Edge のブラウザ版か、デスクトップ版を使ってください。');
      return;
    }
    let devs;
    try {
      devs = await navigator.hid.requestDevice({ filters: [{ usagePage: Conv.VIA.USAGE_PAGE, usage: Conv.VIA.USAGE }] });
    } catch (e) { return; }
    const dev = devs && devs[0];
    if (dev) await hidAttach(dev);
  }

  async function hidDisconnect() {
    const kb = st.kb;
    if (!kb) return;
    if (kb.client) kb.client.detach();
    try { if (kb.dev && kb.dev.opened) await kb.dev.close(); } catch (e) { /* noop */ }
    if (kb.layers) { kb.connected = false; kb.client = null; } else st.kb = null;
    render();
  }

  async function hidAttach(dev) {
    if (st.kb && st.kb.dev !== dev) await hidDisconnect();
    const kb = { dev: dev, name: dev.productName || 'キーボード', vid: hex(dev.vendorId), pid: hex(dev.productId), connected: true, busy: '接続しています…' };
    st.kb = kb;
    render();
    try {
      if (!dev.opened) await dev.open();
      kb.client = new ViaHid(dev);
      const p = await kb.client.cmd([Conv.VIA.GET_PROTOCOL_VERSION]);
      if (p[0] !== Conv.VIA.GET_PROTOCOL_VERSION) throw new Error('VIA の応答がありません (VIA / Vial に対応したファームウェアではないかもしれません)');
      kb.viaProto = (p[1] << 8) | p[2];
      try {
        const v = await kb.client.cmd([Conv.VIA.VIAL_PREFIX, 0x00], 700);
        if (v[0] !== Conv.VIA.UNHANDLED) kb.vialProto = (v[0] | (v[1] << 8) | (v[2] << 16) | (v[3] << 24)) >>> 0;
      } catch (e) { /* Vial ではない */ }
      kb.legacy = Conv.usesLegacyKeycodes(kb.viaProto, kb.vialProto);
      kb.layerCount = (await kb.client.cmd([Conv.VIA.GET_LAYER_COUNT]))[1];
      if (!kb.layerCount) throw new Error('キーマップのレイヤー数を読めませんでした');
      kb.busy = '';
      if (st.via && sameUsb()) await readKeymap();
      else if (st.via) refreshForKb();
    } catch (e) {
      kb.busy = '';
      kb.error = e.message || String(e);
    }
    render();
  }

  /** JSON と USB ID が違うキーボードを接続したとき: キーボードの USB ID でも記録と定義を探し直す */
  function refreshForKb() {
    const mem = findMemory();
    if (mem && !st.memory) { st.memory = mem; autoSource(); }
    if (!st.def && st.src !== 'memory') search();
    else render();
  }

  async function readKeymap() {
    const kb = st.kb, v = st.via;
    if (!kb || !kb.client || !v) return;
    kb.busy = 'キーマップを読んでいます…';
    kb.error = '';
    render();
    try {
      const total = kb.layerCount * v.rows * v.cols * 2;
      const bytes = new Uint8Array(total);
      for (let off = 0; off < total; off += 28) {
        const size = Math.min(28, total - off);
        const r = await kb.client.cmd([Conv.VIA.GET_BUFFER, off >> 8, off & 0xFF, size]);
        bytes.set(r.slice(4, 4 + size), off);
      }
      const res = Conv.parseKeymapBuffer(bytes, kb.layerCount, v.rows, v.cols, kb.legacy);
      kb.layers = Conv.trimLayers(res.layers);
      kb.unknown = res.unknown;
      kb.unknownCodes = res.unknownCodes;
      kb.boot = Conv.findBootKey(res.layers);
      kb.readFor = v.vid + ':' + v.pid;
      st.kmSrc = 'kb';
      toast('今のキーマップを読み込みました (' + kb.layers.length + ' レイヤー)');
    } catch (e) {
      kb.error = 'キーマップを読めませんでした: ' + (e.message || e);
    }
    kb.busy = '';
    render();
  }

  if (navigator.hid) {
    navigator.hid.addEventListener('disconnect', (e) => {
      if (st.kb && st.kb.dev === e.device) {
        if (st.kb.client) st.kb.client.detach();
        st.kb.connected = false;
        st.kb.client = null;
        if (!st.kb.layers) st.kb = null;
        if (A.mode === 'convert') render();
      }
    });
  }

  // デスクトップ版: HID デバイスの選択 (Electron はブラウザの選択画面がないので、ここで選ぶ)
  let hidChoice = null;
  function showHidPicker(list) {
    const el = $('#hidList');
    const match = (d) => st.via && hex(d.vendorId) === st.via.vid && hex(d.productId) === st.via.pid;
    list = list.slice().sort((a, b) => match(b) - match(a));
    if (!list.some((d) => d.deviceId === hidChoice)) hidChoice = list.length && match(list[0]) ? list[0].deviceId : null;
    el.innerHTML = list.length ? list.map((d) =>
      '<button class="port-item' + (d.deviceId === hidChoice ? ' chosen' : '') + '" data-id="' + esc(d.deviceId) + '">' +
      '<span class="port-name">' + esc(d.name || '不明なキーボード') + (match(d) ? '<span class="badge good">VIA の JSON と同じ</span>' : '') + '</span>' +
      '<span class="port-meta">USB ' + hex(d.vendorId) + ':' + hex(d.productId) + (d.serialNumber ? ' / S/N ' + esc(d.serialNumber) : '') + '</span></button>').join('')
      : '<div class="port-empty">VIA / Vial に対応したキーボードが見つかりません。<br>キーボードを USB で接続してください。</div>';
    el.querySelectorAll('.port-item').forEach((b) => {
      b.addEventListener('click', () => { hidChoice = b.dataset.id; showHidPicker(list); });
      b.addEventListener('dblclick', () => chooseHid(b.dataset.id));
    });
    $('#hidOk').disabled = !hidChoice;
    $('#hidModal').hidden = false;
  }
  function chooseHid(id) {
    $('#hidModal').hidden = true;
    desktop.chooseHid(id || '');
    hidChoice = null;
  }
  if (desktop && desktop.onHidDevices) {
    desktop.onHidDevices(showHidPicker);
    $('#hidOk').addEventListener('click', () => { if (hidChoice) chooseHid(hidChoice); });
    $('#hidCancel').addEventListener('click', () => chooseHid(''));
    $('#hidClose').addEventListener('click', () => chooseHid(''));
  }

  // ------------------------------------------------------------ 変換して書き込む / 書き出す
  async function refreshQmk(force) {
    if (!desktop || !st.via) return;
    const w = wiring();
    const arch = w && Ex.TARGETS[w.target] && !Ex.TARGETS[w.target].avr ? 'arm' : 'avr';
    if (st.qmk && !force && st.qmkArch === arch) return;
    st.qmkArch = arch;
    st.qmk = { checking: true };
    renderCard('go');
    try { st.qmk = await desktop.qmkInfo({ arch: arch }); } catch (e) { st.qmk = { found: false, error: e.message }; }
    renderCard('go');
  }

  function bootHint() {
    const b = st.kb && st.kb.boot;
    if (!b || kmSource() !== 'kb') return '';
    const base = st.kb.layers[0] && st.kb.layers[0][b.pos];
    const where = '行 ' + b.pos.replace(',', ' / 列 ') + (base ? ' (いつもは ' + esc(KC.display(base)) + ')' : '');
    return '<span class="muted">今のキーボードでは、' + (b.layer ? '<b>レイヤー ' + b.layer + '</b> の ' : '') + where +
      ' のキーが QK_BOOT です。' + (b.layer ? 'そのレイヤーに切り替えて押しても' : '押しても') + '書き込みモードに入ります。</span>';
  }

  /** 作ったキーボードを覚えておく (次からは「前に作ったとき」で選べる) */
  function remember(c) {
    A.rememberBoard(c.built.project, c.built.inf);
    const mems = A.boardsFor(st.via.vid, st.via.pid);
    st.memory = mems.find((m) => m.rows.length === st.via.rows && m.cols.length === st.via.cols) || st.memory;
    renderCard('pins');
  }

  function doBuild() {
    const c = compute();
    if (!c || c.problems.length) { alert('まだ変換できません:\n\n' + (c ? c.problems.join('\n') : 'VIA の JSON を選んでください')); return; }
    if (A.isFlashing()) { toast('書き込み中です'); return; }
    remember(c);
    A.buildAndFlash({ project: c.built.project, inf: c.built.inf, prep: c.prep, keymap: 'vial', bootHint: bootHint() });
  }

  function doExport(kind) {
    const c = compute();
    if (!c || c.problems.length) { alert('まだ書き出せません:\n\n' + (c ? c.problems.join('\n') : 'VIA の JSON を選んでください')); return; }
    const name = Ex.folderName(c.built.project.meta.name);
    remember(c);
    if (kind === 'vial') {
      A.download('vial.json', JSON.stringify(Ex.vialJson(c.built.project, c.built.inf, c.prep), null, 2) + '\n');
      return;
    }
    const files = Ex.qmkFiles(c.built.project, c.built.inf, c.prep);
    A.download(name + '_vial.zip', new Blob([window.Zip.makeZip(files)], { type: 'application/zip' }));
    toast('Vial 用のファイル一式 (' + files.length + ' 個) を ZIP で書き出しました。vial-qmk の keyboards/' + name + ' に置いて make ' + name + ':vial でビルドします。', 6000);
  }

  // ------------------------------------------------------------ 表示
  const TARGET_LABEL = (t) => (Ex.TARGETS[t] ? Ex.TARGETS[t].label : '不明');

  function card(id, num, title, state, sum, body, tip) {
    const head = '<div class="cv-head"><span class="cv-num">' + (state === 'done' ? icon('check') : num) + '</span>' +
      '<span class="cv-title">' + title + (tip ? info(tip) : '') + '</span>' +
      (sum ? '<span class="cv-sum" title="' + esc(sum.replace(/<[^>]+>/g, '')) + '">' + sum + '</span>' : '') + '</div>';
    return { state: state, html: head + (body ? '<div class="cv-body">' + body + '</div>' : '') };
  }

  function kv(rows) {
    return '<dl class="cv-kv">' + rows.filter(Boolean).map((r) => '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>').join('') + '</dl>';
  }

  function msgs(list, cls) { return (list || []).map((m) => '<div class="msg ' + cls + '">' + esc(m) + '</div>').join(''); }

  function viaCard() {
    const v = st.via;
    if (!v) {
      return card('via', 1, 'VIA の JSON', 'active', '',
        '<button class="cv-drop" data-act="pick-via">' + icon('upload') + '<b>VIA の JSON を選ぶ</b><small>usevia.app の Design タブで読み込む JSON (via.json など)。ここにドロップしても OK</small></button>',
        'キーボードの配列・行と列の番号・名前・USB の ID (VID / PID) は、この JSON のまま使います。');
    }
    const sk = v.skipped;
    const skipped = [sk.options && '選択式レイアウトの別の選択肢 ' + sk.options, sk.encoders && 'エンコーダー ' + sk.encoders, sk.decals && '飾り ' + sk.decals,
      sk.outside && 'マトリクスの外 ' + sk.outside].filter(Boolean);
    return card('via', 1, 'VIA の JSON', 'done', esc(v.name || v.file),
      kv([['名前', esc(v.name || '(なし)')], ['USB ID', '<code>' + esc(v.vid + ':' + v.pid) + '</code>'],
        ['マトリクス', v.rows + ' 行 × ' + v.cols + ' 列'], ['キー', v.keys.length + ' 個'],
        skipped.length ? ['使わない', '<span class="muted">' + esc(skipped.join('、')) + '</span>'] : null]) +
      '<div class="row-btns small-links"><button class="link" data-act="pick-via">別の JSON を選ぶ</button></div>');
  }

  const KB_TIP = '・QMK のキーボード: 今 QMK (VIA / Vial 対応) が入っているキーボードを、そのまま USB HID で接続します (KBProbe は不要)。今のキーマップ (全レイヤー) を読んで、Vial に引き継げます。\n' +
        '・KBProbe のボード: KBProbe を書き込んだボード。書き込むときに自動でリセットできます。\n' +
        '接続しなくても変換できます。書き込むときにリセットボタン (または QK_BOOT キー) で書き込みモードにします。';

  function kbCard() {
    const kb = st.kb, probe = A.probe();
    let body = '';
    if (kb) {
      const fw = kb.vialProto != null ? 'Vial v' + kb.vialProto : kb.viaProto != null ? 'QMK (VIA v' + kb.viaProto + ')' : '';
      const usbOk = !st.via || sameUsb();
      body += '<div class="cv-dev' + (kb.connected ? ' on' : '') + '">' + icon('keyboard') + '<div><b>' + esc(kb.name) + '</b>' +
        '<span class="muted">USB <code>' + esc(kb.vid + ':' + kb.pid) + '</code>' + (fw ? ' · ' + esc(fw) : '') + (kb.connected ? '' : ' · 切断済み') + '</span></div>' +
        (kb.connected ? '<button class="btn small ghost" data-act="hid-disconnect">切断</button>' : '') + '</div>';
      if (kb.busy) body += '<div class="msg info">' + esc(kb.busy) + '</div>';
      if (kb.error) body += '<div class="msg warn">' + esc(kb.error) + '</div>';
      if (st.via && !usbOk) {
        body += '<div class="msg warn"><b>USB ID が VIA の JSON (' + esc(st.via.vid + ':' + st.via.pid) + ') と違います。</b>' +
          '今のファームウェアと JSON が別のもの (別のリビジョンや、別の人が作ったファームウェア) かもしれません。' +
          '<ul class="cv-ul"><li>ピンは、キーボードと JSON の両方の USB ID で探します。見つからなければ「ピン」で名前で探せます</li>' +
          '<li>Vial は配列をファームウェアに入れるので、USB ID が違っても使えます (書き込むファームウェアは JSON の USB ID にします)</li>' +
          '<li>今のキーマップは、キーボードの行と列の数が JSON と同じなら読み込めます' +
          (kb.client && !kb.busy && !kb.layers ? ' → <button class="link" data-act="hid-read">キーマップを読む</button>' : '') + '</li></ul></div>';
      }
      if (kb.layers) {
        body += '<div class="msg ok">今のキーマップを読み込みました (' + kb.layers.length + ' レイヤー)。' +
          (kb.unknown ? ' 変換できないキー ' + kb.unknown + ' 個は KC_NO にします。' : '') + '</div>';
      }
    }
    if (probe) {
      body += '<div class="cv-dev on">' + icon('cpu') + '<div><b>KBProbe のボード</b><span class="muted">' + esc(probe.mcu || '') +
        ' · 書き込むときに自動でリセットします</span></div><button class="btn small ghost" data-act="probe-disconnect">切断</button></div>';
    }
    body += '<div class="row-btns">' +
      '<button class="btn' + (kb && kb.connected ? '' : ' primary') + '" data-act="hid-connect">' + icon('keyboard') + (kb && kb.connected ? '別のキーボード' : 'QMK のキーボードを接続') + '</button>' +
      (probe ? '' : '<button class="btn" data-act="probe-connect">' + icon('plug') + 'KBProbe のボード</button>') +
      '</div>';
    if (!navigator.hid) body += '<div class="msg warn">このブラウザは USB HID に対応していません (Chrome / Edge / デスクトップ版で使えます)。</div>';
    const done = (kb && (kb.layers || kb.connected)) || probe;
    const sum = kb ? esc(kb.name) + (kb.layers ? ' · キーマップ読込済み' : '') : probe ? 'KBProbe' : '任意';
    return card('kb', 2, 'キーボードを接続', done ? 'done' : 'optional', sum, body, KB_TIP);
  }

  function pinsCard(c) {
    const has = { memory: !!st.memory, qmk: true, manual: true };
    const seg = (id, label) => '<button data-act="src" data-v="' + id + '"' + (st.src === id ? ' class="on"' : '') + (has[id] ? '' : ' disabled') + '>' + label + '</button>';
    let body = '<div class="seg cv-seg">' + seg('memory', '前に作ったとき') + seg('qmk', 'QMK の定義') + seg('manual', '手で入力') + '</div>';
    if (st.src === 'memory' && st.memory) {
      const d = new Date(st.memory.savedAt || Date.now());
      body += '<p class="cv-note">' + icon('history') + '<span>このアプリで ' + (d.getMonth() + 1) + '/' + d.getDate() + ' に作った「' + esc(st.memory.name || '') +
        '」の配線を使います (USB ID ' + esc(st.memory.vid + ':' + st.memory.pid) + ')。</span></p>';
    } else if (st.src === 'qmk') {
      st.shown = currentList();
      body += '<div class="row-btns">' +
        '<button class="btn small" data-act="search"' + (st.search && st.search.busy ? ' disabled' : '') + '>' + icon('search') + 'USB ID で探す</button>' +
        '<button class="btn small" data-act="def-files">' + icon('folder') + '定義ファイルを読み込む…</button>' + info(DEF_TIP) + '</div>' +
        '<label class="cv-search">' + icon('search') + '<input data-q placeholder="名前で探す (例: reviung41、kbd67)" value="' + esc(st.query) + '" spellcheck="false" autocomplete="off"></label>' +
        '<div id="cvSearchMsg">' + searchMsg() + '</div><div id="cvDefList" class="cv-list">' + defListHtml(st.shown) + '</div>';
      if (st.def) {
        const P = st.def.parsed;
        const who = [P.name, P.manufacturer, P.vid && P.pid ? 'USB ' + P.vid + ':' + P.pid : ''].filter(Boolean).join(' · ');
        body += '<p class="cv-note">' + icon('file') + '<span><b>' + esc(st.def.label) + '</b>' + (who ? '<br>' + esc(who) : '') + '</span></p>' +
          msgs(P.problems, 'err') + msgs(P.notes, 'warn');
      }
    } else if (st.src === 'manual') {
      const m = st.manual;
      const opts = Object.keys(Ex.TARGETS).map((k) => '<option value="' + k + '"' + (m.target === k ? ' selected' : '') + '>' + esc(Ex.TARGETS[k].label) + '</option>').join('');
      body += '<div class="cv-form">' +
        '<label>マイコン<select data-m="target">' + opts + '</select></label>' +
        '<label>行のピン (行 0 から順に)<input data-m="rows" placeholder="例: D3, D2, D1, D0" value="' + esc(m.rows) + '" spellcheck="false"></label>' +
        '<label>列のピン (列 0 から順に)<input data-m="cols" placeholder="例: D4, C6, D7, E6, B4" value="' + esc(m.cols) + '" spellcheck="false"></label>' +
        '<label><span>ダイオードの向き ' + info('COL2ROW: ダイオードの線 (カソード) が行の側 (いちばん多い作り方)。\nROW2COL: 線が列の側。') + '</span>' +
        '<select data-m="diode"><option' + (m.diode === 'COL2ROW' ? ' selected' : '') + '>COL2ROW</option><option' + (m.diode === 'ROW2COL' ? ' selected' : '') + '>ROW2COL</option></select></label>' +
        '</div>';
    }
    body += '<div id="cvWiring">' + wiringBlock(c) + '</div>';
    body += '<div class="row-btns small-links"><button class="link" data-act="to-editor">ピンが分からないときは KBProbe で調べる</button>' +
      info('「キーボードを作る」の画面で、この VIA の JSON を読み込みます。KBProbe を書き込んだボードで、各行・各列のスイッチを押してピンを調べます。') + '</div>';
    const ok = c && c.w && !c.problems.some((p) => /ピン|行|列|マイコン|ダイオード/.test(p));
    const sum = c && c.w ? esc(TARGET_LABEL(c.w.target).split(' (')[0] + ' · ' + c.w.rows.length + '×' + c.w.cols.length) : '未設定';
    return card('pins', 3, 'ピン (配線)', !st.via ? 'todo' : ok ? 'done' : 'active', sum, st.via ? body : '<p class="muted cv-wait">VIA の JSON を選ぶと設定できます</p>');
  }

  const DEF_TIP = 'QMK のキーボードの定義から、行と列のピン・ダイオードの向き・マイコンを読みます。\n' +
    '・USB ID で探す: VIA の JSON と、接続したキーボードの USB ID で探します\n' +
    '・名前で探す: キーボードの名前やフォルダ名 (QMK の keyboards の下の名前) で探します\n' +
    '探すのは、内蔵の一覧 (QMK にある、このアプリで変換できるキーボード 約 1,800 種類)' +
    (desktop ? 'と、この PC の qmk_firmware / vial-qmk (このアプリで前にビルドしたものも) です。' : 'です。') + '\n' +
    '・定義ファイルを読み込む: keyboard.json / info.json (古いものは config.h と rules.mk)。keymap.c / keymap.json も一緒に選ぶと、キーマップも使えます。';

  /** いま一覧に出す候補 (名前を入れていれば名前で、なければ USB ID で探した結果) */
  function currentList() {
    if (st.query.trim().length >= 2) return nameMatches(st.query.trim());
    return st.search && !st.search.busy ? st.search.list.slice(0, 12) : [];
  }

  function searchMsg() {
    const s = st.search;
    if (st.query.trim().length >= 2) {
      if (!window.QmkBoards) return '<div class="msg info">一覧を読み込んでいます…</div>';
      return st.shown.length ? '' : '<div class="msg warn">「' + esc(st.query.trim()) + '」に合うキーボードは見つかりませんでした。</div>';
    }
    if (!s) return '';
    if (s.busy) return '<div class="msg info">' + (desktop && desktop.findQmkDefinitions ? '内蔵の一覧と、この PC の qmk_firmware / vial-qmk から' : '内蔵の一覧から') + '探しています…</div>';
    const ids = s.ids.map((i) => i.vid + ':' + i.pid + ' (' + FROM_LABEL[i.from] + ')').join('、');
    if (!s.list.length) {
      return '<div class="msg warn">USB ID ' + esc(ids) + ' のキーボードは見つかりませんでした。上の欄に名前を入れて探すか、定義ファイルを読み込むか、「手で入力」してください。' +
        (s.error ? '<br><span class="muted">' + esc(s.error) + '</span>' : '') + '</div>';
    }
    return '<div class="cv-found">USB ID ' + esc(ids) + ' で ' + s.list.length + ' 件</div>';
  }

  function defListHtml(list) {
    return list.map((c, i) => {
      const on = st.def && st.def.key === candKey(c);
      const P = c.parsed, w = P.wiring;
      const desc = P.problems.length ? P.problems[0] : TARGET_LABEL(w.target).split(' (')[0] + ' · ' + w.rows.length + ' 行 × ' + w.cols.length + ' 列' +
        (c.fit === 1 ? ' (JSON は ' + st.via.rows + ' × ' + st.via.cols + ')' : '');
      const meta = [P.name, P.vid && P.pid ? 'USB ' + P.vid + ':' + P.pid : '', c.builtin ? '内蔵の一覧' : c.label].filter(Boolean).join(' · ');
      const badges = (c.own ? '<span class="badge good">このアプリで作成</span>' : '') +
        (c.from === 'kb' ? '<span class="badge boot">キーボードと同じ USB ID</span>' : '') +
        (c.from === 'json' && usbIds().length > 1 ? '<span class="badge">JSON と同じ USB ID</span>' : '');
      return '<button class="cv-opt' + (on ? ' on' : '') + (c.fit ? '' : ' bad') + '" data-act="def-pick" data-i="' + i + '"' + (c.fit ? '' : ' disabled') + '>' +
        '<b>' + esc(c.kb) + badges + '</b><small>' + esc(meta) + '</small><small class="cv-desc">' + esc(desc) + '</small></button>';
    }).join('');
  }

  /** 候補の一覧だけを描き直す (名前の欄に入力中でもフォーカスが外れないように) */
  function renderSearch() {
    const list = document.getElementById('cvDefList'), msg = document.getElementById('cvSearchMsg');
    if (!list || !msg) return;
    st.shown = currentList();
    list.innerHTML = defListHtml(st.shown);
    msg.innerHTML = searchMsg();
    const b = document.querySelector('#cv-pins [data-act="search"]');
    if (b) b.disabled = !!(st.search && st.search.busy);
  }

  function wiringBlock(c) {
    if (!c || !c.w) return '';
    const wp = c.problems.filter((p) => !/キーマップ/.test(p));
    return msgs(wp.slice(0, 4), 'err') + msgs(c.notes, 'warn');
  }

  function kmCard() {
    if (!st.via) return card('keymap', 4, 'キーマップ', 'todo', '', '<p class="muted cv-wait">VIA の JSON を選ぶと設定できます</p>');
    const o = kmOptions(), cur = kmSource();
    const label = {
      kb: ['接続したキーボードから', st.kb && st.kb.layers ? st.kb.layers.length + ' レイヤー (今のキーマップ)' : ''],
      memory: ['前に作ったときのキーコード', 'このアプリで設定したもの (1 レイヤー)'],
      def: ['QMK の定義のキーマップ', st.def && st.def.keymap ? (st.def.keymap.from || '') + ' · ' + Conv.trimLayers(st.def.keymap.layers).length + ' レイヤー' : ''],
      empty: ['空 (Vial アプリで設定する)', '書き込んだあと、Vial アプリでキーを設定します'],
    };
    let body = '<div class="cv-list">' + ['kb', 'memory', 'def', 'empty'].filter((k) => o.indexOf(k) >= 0).map((k) =>
      '<button class="cv-opt' + (cur === k ? ' on' : '') + '" data-act="km" data-v="' + k + '"><b>' + label[k][0] + '</b><small>' + esc(label[k][1]) + '</small></button>').join('') + '</div>';
    if (o.indexOf('kb') < 0) body += '<p class="cv-note">' + icon('info') + '<span>QMK のキーボードを接続すると、今のキーマップを引き継げます。</span></p>';
    const ls = layers();
    const set = Object.keys(ls[0] || {}).filter((k) => ls[0][k] && ls[0][k] !== 'KC_NO').length;
    if (cur === 'def' && st.def.keymap.unknown) body += msgs(['このアプリで使えないキーコード ' + st.def.keymap.unknown + ' 個は KC_NO にします (自作のキーコードなど)。'], 'warn');
    const sum = cur === 'empty' ? '空' : ls.length + ' レイヤー · ' + set + ' キー';
    return card('keymap', 4, 'キーマップ', cur === 'empty' ? 'optional' : 'done', sum, body,
      'Vial のファームウェアに入れる最初のキーマップです。書き込んだあとは Vial アプリで自由に変えられます。');
  }

  function goCard(c) {
    if (!st.via) return card('go', 5, 'Vial に変換して書き込む', 'todo', '', '<p class="muted cv-wait">VIA の JSON を選ぶと変換できます</p>');
    const blocked = !c || c.problems.length > 0;
    let body = '';
    if (blocked) body += msgs(c.problems.slice(0, 5), 'err');
    else if (kmSource() === 'empty') body += msgs(['キーマップが空です。書き込んだあと Vial アプリでキーを設定してください (キーが反応しないままになります)。'], 'warn');
    if (desktop) {
      const q = st.qmk;
      if (!q || q.checking) body += '<div class="qmk-line muted">QMK CLI を確認しています…</div>';
      else if (!q.found || !q.qmkHome) {
        body += '<div class="msg warn">' + (q.found && q.error ? esc(q.error) : 'QMK CLI が見つかりません。インストールして <code>qmk setup</code> を実行すると、ここでビルドできます。') + ' ' +
          '<button class="link" data-act="qmk-recheck">もう一度確認</button></div>';
      } else if (!q.vial && !q.vialHome) {
        body += '<div class="msg info">初回のビルドで Vial 用の QMK (vial-qmk) を自動でダウンロードします ' +
          info('ディスクを約 300 MB (RP2040 は約 750 MB) 使い、数分かかることがあります。\nダウンロード先: ' + (q.vialDest || '~/vial-qmk')) + '</div>';
      }
      const can = !blocked && q && q.found && q.qmkHome;
      body += '<button class="btn primary big wide" data-act="build"' + (can ? '' : ' disabled') + '>' + icon('bolt') + 'Vial をビルドして書き込む</button>';
    } else {
      body += '<div class="msg info">ブラウザ版ではビルドできません。下の ZIP を vial-qmk でビルドし、できたファイルを書き込みます ' +
        info('ZIP の中身を vial-qmk/keyboards/<名前> に置き、make <名前>:vial でビルドします。\nデスクトップ版なら、ビルドから書き込みまで自動です。') + '</div>';
    }
    body += '<div class="row-btns">' +
      '<button class="btn small" data-act="zip"' + (blocked ? ' disabled' : '') + '>' + icon('download') + 'Vial 用ファイル一式 (ZIP)</button>' +
      '<button class="btn small" data-act="vialjson"' + (blocked ? ' disabled' : '') + '>' + icon('download') + 'vial.json</button>' +
      (desktop ? '' : '<button class="btn small" data-act="flash-file"' + (blocked ? ' disabled' : '') + '>' + icon('upload') + 'ファイルを書き込む…</button>') + '</div>';
    const w = c && c.w;
    if (w) {
      const how = w.target === 'rp2040' ? 'BOOT (BOOTSEL) ボタンを押しながら USB を挿し直す' : w.target === 'elitec' ? 'リセットボタンを押す (Elite-C などは QMK Toolbox で書き込みます)' : 'リセットボタンを素早く 2 回押す';
      body += '<p class="cv-note">' + icon('info') + '<span>書き込みの途中で、キーボードを書き込みモードにします: ' + esc(how) + (A.probe() ? ' (KBProbe なら自動)' : '') + '。</span></p>';
      const bh = bootHint();
      if (bh) body += '<p class="cv-note">' + icon('key') + bh + '</p>';
    }
    return card('go', 5, 'Vial に変換して書き込む', blocked ? 'todo' : 'active', blocked ? '' : '準備 OK', body);
  }

  const CARDS = ['via', 'kb', 'pins', 'keymap', 'go'];
  let lastC = null;

  function renderCard(id, c) {
    c = c || lastC || compute();
    const el = document.getElementById('cv-' + id);
    if (!el) return;
    const r = id === 'via' ? viaCard() : id === 'kb' ? kbCard() : id === 'pins' ? pinsCard(c) : id === 'keymap' ? kmCard() : goCard(c);
    el.className = 'cv-card ' + r.state;
    el.innerHTML = r.html;
  }

  function render(opts) {
    const root = $('#convSteps');
    if (!root.firstChild) {
      root.innerHTML = '<div class="conv-head"><h2>' + icon('layers') + 'VIA → Vial 変換</h2>' +
        '<p class="muted">VIA 用の JSON から Vial のファームウェアを作って書き込みます。ピンやマトリクスを調べる機能はありません (配線は前の記録・QMK の定義・手入力から)。</p></div>' +
        CARDS.map((id) => '<div class="cv-card" id="cv-' + id + '"></div>').join('');
    }
    lastC = compute();
    CARDS.forEach((id) => { if (!(opts && opts.keepPins && id === 'pins')) renderCard(id, lastC); });
    if (opts && opts.keepPins) {
      // 入力中の欄 (フォーカス) はそのままにして、見出し (状態) と問題の表示だけ替える
      const el = document.getElementById('cv-pins'), r = pinsCard(lastC), tmp = document.createElement('div');
      tmp.innerHTML = r.html;
      el.className = 'cv-card ' + r.state;
      el.querySelector('.cv-head').replaceWith(tmp.querySelector('.cv-head'));
      el.querySelector('#cvWiring').innerHTML = wiringBlock(lastC);
    }
    renderPreview(lastC);
    if (desktop && st.via && (!st.qmk || st.qmkArch !== archOf(lastC))) refreshQmk();
  }

  function archOf(c) { const w = c && c.w; return w && Ex.TARGETS[w.target] && !Ex.TARGETS[w.target].avr ? 'arm' : 'avr'; }

  function renderPreview(c) {
    const head = $('#convPrevHead'), svg = $('#convBoard'), empty = $('#convEmpty'), pins = $('#convPins');
    const v = st.via;
    if (!v) {
      head.innerHTML = '';
      svg.innerHTML = '';
      svg.style.display = 'none';
      pins.innerHTML = '';
      empty.hidden = false;
      empty.innerHTML = '<div class="big-ico">' + icon('layers') + '</div><b>VIA の JSON を選んでください</b><span>配列がここに表示されます</span>' +
        '<button class="btn primary" data-act="pick-via">' + icon('upload') + 'VIA の JSON を選ぶ</button>';
      return;
    }
    empty.hidden = true;
    svg.style.display = '';
    const ls = layers();
    if (st.layer >= ls.length) st.layer = 0;
    const tabs = ls.length > 1 ? '<div class="seg cv-layers">' + ls.map((l, i) => '<button data-act="layer" data-v="' + i + '"' + (st.layer === i ? ' class="on"' : '') + '>' + (i === 0 ? '基本' : 'レイヤー ' + i) + '</button>').join('') + '</div>' : '';
    head.innerHTML = '<div class="cv-name"><b>' + esc(v.name || v.file) + '</b><span class="muted">USB <code>' + esc(v.vid + ':' + v.pid) + '</code> · ' +
      v.rows + ' 行 × ' + v.cols + ' 列 · ' + v.keys.length + ' キー</span></div>' + tabs;

    // 配列 (キーコードと行・列の番号)
    const map = ls[st.layer] || {};
    const w = c && c.w;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    v.keys.forEach((k) => {
      x1 = Math.min(x1, k.x); y1 = Math.min(y1, k.y);
      x2 = Math.max(x2, k.x + (k.w || 1)); y2 = Math.max(y2, k.y + (k.h || 1));
    });
    const pad = 0.3;
    svg.setAttribute('viewBox', [(x1 - pad) * U, (y1 - pad) * U, (x2 - x1 + pad * 2) * U, (y2 - y1 + pad * 2) * U].join(' '));
    svg.innerHTML = '';
    const defs = A.svgEl('defs', {}, svg);
    A.gradient(defs, 'cvSide', '#c9d0dc', '#8e98aa');
    A.gradient(defs, 'cvTop', '#ffffff', '#e2e7ef');
    v.keys.forEach((k) => {
      const pos = k.m.join(',');
      const kc = map[pos];
      const bad = w && (k.m[0] >= w.rows.length || k.m[1] >= w.cols.length || w.rows[k.m[0]] === 'NO_PIN' || w.cols[k.m[1]] === 'NO_PIN');
      const cls = ['cv-key'];
      if (!kc || kc === 'KC_NO') cls.push('none');
      if (kc === 'KC_TRNS') cls.push('trns');
      if (bad) cls.push('bad');
      const g = A.svgEl('g', { class: cls.join(' ') }, svg);
      if (k.r) g.setAttribute('transform', 'rotate(' + k.r + ' ' + (k.rx || 0) * U + ' ' + (k.ry || 0) * U + ')');
      const x = k.x * U, y = k.y * U, ww = (k.w || 1) * U, hh = (k.h || 1) * U;
      A.svgEl('rect', { class: 'cap', x: x + 1.5, y: y + 1.5, width: ww - 3, height: hh - 3, rx: 7 }, g);
      A.svgEl('rect', { class: 'top', x: x + 6, y: y + 4, width: ww - 12, height: hh - 13, rx: 5 }, g);
      const t = A.svgEl('text', { class: 'kc', x: x + 11, y: y + 21 }, g);
      t.textContent = kc && kc !== 'KC_NO' ? (kc === 'KC_TRNS' ? '▽' : KC.display(kc)) : '';
      const s = A.svgEl('text', { class: 'sub', x: x + 11, y: y + hh - 15 }, g);
      s.textContent = pos;
      const title = A.svgEl('title', {}, g);
      title.textContent = '行 ' + k.m[0] + ' / 列 ' + k.m[1] + (w ? ' (' + (w.rows[k.m[0]] || '?') + ' - ' + (w.cols[k.m[1]] || '?') + ')' : '') + (kc ? '\n' + kc : '');
    });

    // ピンの一覧
    if (w) {
      const chips = (list, kind) => list.map((p, i) => '<span class="pin-chip ' + kind + (p === 'NO_PIN' ? ' none' : '') + '"><i>' + i + '</i>' + esc(p) + '</span>').join('');
      pins.innerHTML = '<div class="cv-pin-row"><span class="lbl row">行</span><span class="pin-chips">' + chips(w.rows, 'row') + '</span></div>' +
        '<div class="cv-pin-row"><span class="lbl col">列</span><span class="pin-chips">' + chips(w.cols, 'col') + '</span></div>' +
        '<div class="cv-pin-row muted">' + esc(TARGET_LABEL(w.target)) + ' · ダイオード ' + esc(w.diode) + '</div>';
    } else {
      pins.innerHTML = '<div class="cv-pin-row muted">ピン (配線) はまだ決まっていません</div>';
    }
  }

  // ------------------------------------------------------------ 操作
  function onAction(act, el) {
    switch (act) {
      case 'pick-via': { const fi = $('#convViaInput'); fi.value = ''; fi.click(); break; }
      case 'hid-connect': hidConnect(); break;
      case 'hid-disconnect': hidDisconnect(); break;
      case 'hid-read': readKeymap(); break;
      case 'probe-connect': A.connectProbe(); break;
      case 'probe-disconnect': A.disconnectProbe(); break;
      case 'src':
        st.src = el.dataset.v;
        st.srcUser = true;
        render();
        if (st.src === 'qmk' && !st.search && !st.def) search();
        break;
      case 'search': search(); break;
      case 'def-pick': { const c = st.shown[+el.dataset.i]; if (c) { chooseDef(c); render(); } break; }
      case 'def-files': { const fi = $('#convDefInput'); fi.value = ''; fi.click(); break; }
      case 'km': st.kmSrc = el.dataset.v; st.layer = 0; render(); break;
      case 'layer': st.layer = +el.dataset.v; renderPreview(lastC); break;
      case 'build': doBuild(); break;
      case 'zip': doExport('zip'); break;
      case 'vialjson': doExport('vial'); break;
      case 'flash-file': { const c = compute(); A.pickFirmwareFile(c && c.w ? c.w.target : undefined); break; }
      case 'to-editor': {
        if (!st.via) break;
        // 読み込んだキーマップ (接続したキーボード・QMK の定義・前に作ったとき) は引き継ぐ
        const carry = kmSource() === 'empty' ? null : layers();
        const msg = '「キーボードを作る」の画面で、この VIA の JSON を読み込み、KBProbe でピンを調べますか？' +
          (carry ? '\n\n今のキーマップ (' + carry.length + ' レイヤー) も引き継ぎます。' : '') +
          (st.kb && st.kb.connected ? '\n\n※ KBProbe を書き込むと、キーボードの今のファームウェアは消えます (キーマップは読み込み済みです)。' : '');
        if (confirm(msg)) A.openViaInEditor(st.via.raw, carry);
        break;
      }
      case 'qmk-recheck': refreshQmk(true); break;
      default: break;
    }
  }

  function init() {
    const view = $('#convView');
    view.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el || el.disabled) return;
      onAction(el.dataset.act, el);
    });
    view.addEventListener('input', (e) => {
      if (e.target.dataset && e.target.dataset.q != null) {
        st.query = e.target.value;
        if (st.query.trim().length >= 2 && !window.QmkBoards) loadBoards().then(renderSearch);
        renderSearch();
        return;
      }
      const k = e.target.dataset && e.target.dataset.m;
      if (!k) return;
      st.manual[k] = e.target.value;
      render({ keepPins: true });
    });
    $('#convViaInput').addEventListener('change', (e) => onViaFile(e.target.files[0]));
    $('#convDefInput').addEventListener('change', (e) => onDefFiles(Array.from(e.target.files || [])));
    view.addEventListener('dragover', (e) => { e.preventDefault(); view.classList.add('drop'); });
    view.addEventListener('dragleave', (e) => { if (e.target === view) view.classList.remove('drop'); });
    view.addEventListener('drop', (e) => {
      e.preventDefault();
      view.classList.remove('drop');
      const files = Array.from(e.dataTransfer.files || []);
      if (files.length === 1 && /\.json$/i.test(files[0].name) && !(st.via && st.src === 'qmk')) onViaFile(files[0]);
      else if (files.length && st.via) onDefFiles(files);
      else if (files.length) onViaFile(files[0]);
    });
    A.onConn(() => { if (A.mode === 'convert') { renderCard('kb'); renderCard('go'); } });
  }

  window.Convert = {
    show(opts) {
      render();
      if (opts && opts.pick && !st.via) { const fi = $('#convViaInput'); fi.value = ''; fi.click(); }
    },
    // テスト用
    get state() { return st; },
    compute: compute,
    loadVia: loadVia,
  };

  init();
})();
