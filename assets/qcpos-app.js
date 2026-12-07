/* ═══════════════════════════════════════════════════════════════════════════════════════
   QC POS — application                                                   file: assets/qcpos-app.js
   Camera → QCVision.Engine → cart → hand-off to the EXISTING POS checkout (pos.html).
   Data lives under the owner's own namespace  users/<owner>/qcpos/…  (settings, profiles, refimages, refmeta, sessions, events, feedback).
   Products, prices, stock and sales are the existing ones: nothing is copied, no second catalogue, inventory or payment system.
   ═══════════════════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var V = QCVision, $ = function (i) { return document.getElementById(i); };
  var NAIRA = function (n) { return '\u20A6' + Math.round(Number(n) || 0).toLocaleString('en-NG'); };
  var NS = QCDB.base(), WHO = QCDB.owner() || 'shop', STAFF = !!(QCDB.isStaff && QCDB.isStaff()), CAN_POS = (QCDB.can ? QCDB.can('POS') : true);
  var DEF = { enabled: true, autoAdd: true, high: V.DEFAULT_POLICY.high, margin: V.DEFAULT_POLICY.margin, variantMargin: V.DEFAULT_POLICY.variantMargin, low: V.DEFAULT_POLICY.low, fps: 5, facing: 'environment', minFrames: 3, reidMs: 6, showSim: false, calibration: null };
  var S = { prods: {}, list: [], profilesRaw: {}, refMeta: {}, settings: Object.assign({}, DEF), engine: null, cart: [], undo: [], recent: [], prompts: [], active: null, sid: null, counts: null, events: [], running: false, paused: false, stream: null, track: null, camCount: 0,
    torch: false, last: 0, lastFrame: null, lastBoxes: [], perf: { n: 0, ms: 0 }, idleFrames: 0, screen: 'dash', offlineProds: false, indexed: 0, cap: null };
  function h(tag, a, kids) { var e = document.createElement(tag); for (var k in (a || {})) { if (k === 'text') e.textContent = a[k]; else if (k === 'on') { for (var ev in a.on) e.addEventListener(ev, a.on[ev]); } else if (a[k] !== false && a[k] != null) e.setAttribute(k, a[k]); } (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }); return e; }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  var lsGet = function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  var lsSet = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  var skey = function (k) { return (window.QCSess && QCSess.key) ? QCSess.key(k) : k; };
  function go(p) { try { if (window.parent && window.parent !== window && window.parent.qcNavigate) return window.parent.qcNavigate(p); } catch (e) { } location.href = p; }
  var tt; function toast(m, ms) { var t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(function () { t.classList.remove('on'); }, ms || 2200); }
  function vib(n) { try { navigator.vibrate && navigator.vibrate(n); } catch (e) { } }

  /* ───────── data access (same Firebase REST as the rest of the app; QCDB attaches tokens) ───────── */
  async function jget(p) { var r = await fetch(NS + p + '.json'); if (!r.ok) throw new Error('read ' + r.status); return r.json(); }
  async function jwrite(m, p, b) { var r = await fetch(NS + p + '.json', { method: m, headers: { 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) }); if (!r.ok) throw new Error('write ' + r.status); return r.json(); }
  /* logs (sessions / events / feedback) are queued on the device when offline and sent later; the cart is never blocked by them */
  function qwrite(m, p, b) { return jwrite(m, p, b).catch(function () { var q = lsGet('qcpos_q', []); q.push({ m: m, p: p, b: b }); if (q.length > 300) q.shift(); lsSet('qcpos_q', q); }); }
  async function flushQ() { var q = lsGet('qcpos_q', []); if (!q.length || navigator.onLine === false) return; var keep = []; for (var i = 0; i < q.length; i++) { try { await jwrite(q[i].m, q[i].p, q[i].b); } catch (e) { keep.push(q[i]); } } lsSet('qcpos_q', keep); }
  window.addEventListener('online', function () { flushQ(); toast('Back online'); setStatus(S.running ? 'Scanning…' : 'Ready.'); });
  window.addEventListener('offline', function () { toast('Offline — scanning continues; the cart is kept on this device', 3500); });

  var imgOf = function (p) { return p.image || p.img || (p.images && (Array.isArray(p.images) ? p.images[0] : Object.values(p.images)[0])) || p.photo || p.thumbnail || ''; };
  async function loadProducts() {
    var d = null; try { d = await jget('/products'); var slim = {}; Object.keys(d || {}).forEach(function (k) { var p = d[k]; if (p && p.name) slim[k] = { name: p.name, price: p.price, quantity: p.quantity, barcode: p.barcode, sku: p.sku }; }); lsSet('qcpos_prods_' + WHO, slim); S.offlineProds = false; }
    catch (e) { d = lsGet('qcpos_prods_' + WHO, null); S.offlineProds = !!d; }
    S.prods = {}; S.list = []; Object.keys(d || {}).forEach(function (k) { var p = d[k]; if (!p || typeof p !== 'object' || !p.name) return; var o = { id: k, name: String(p.name), price: Number(p.price) || 0, qty: typeof p.quantity === 'number' ? p.quantity : null, img: imgOf(p), barcode: String(p.barcode || ''), sku: String(p.sku || '') }; S.prods[k] = o; S.list.push(o); });
    S.list.sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  var policyOf = function () { var s = S.settings; return { high: +s.high, margin: +s.margin, variantMargin: +s.variantMargin, low: +s.low }; };
  async function loadSettings() { try { var d = await jget('/qcpos/settings'); S.settings = Object.assign({}, DEF, d || {}); } catch (e) { S.settings = Object.assign({}, DEF, lsGet('qcpos_settings_' + WHO, {})); } lsSet('qcpos_settings_' + WHO, S.settings); }
  async function saveSettings() { lsSet('qcpos_settings_' + WHO, S.settings); try { await jwrite('PUT', '/qcpos/settings', S.settings); return true; } catch (e) { return false; } }
  async function loadProfiles() {
    try { S.profilesRaw = (await jget('/qcpos/profiles')) || {}; } catch (e) { S.profilesRaw = {}; }
    try { S.refMeta = (await jget('/qcpos/refmeta')) || {}; } catch (e) { S.refMeta = {}; }
    rebuildEngine();
  }
  function rebuildEngine() {
    var list = []; Object.keys(S.profilesRaw).forEach(function (pid) { var pr = S.profilesRaw[pid]; if (!S.prods[pid] || !pr || !pr.samples || pr.v !== 1) return; var arr = []; Object.keys(pr.samples).forEach(function (k) { try { arr.push(V.unpack(pr.samples[k].q)); } catch (e) { } }); if (arr.length) list.push({ id: pid, samples: arr }); });
    S.engine = new V.Engine({ policy: policyOf(), tracker: { minFrames: +S.settings.minFrames, reidMs: S.settings.reidMs * 1000 } });
    S.engine.setProfiles(list, function (id) { return S.prods[id] ? S.prods[id].name : id; }); S.indexed = list.length;
  }

  /* ───────── recognition readiness / indexing (product images → recognition profile) ───────── */
  function fnv(s) { var h32 = 2166136261; for (var i = 0; i < s.length; i++) { h32 ^= s.charCodeAt(i); h32 = Math.imul(h32, 16777619); } return (h32 >>> 0).toString(36); }
  function refsOf(pid) { var m = S.refMeta[pid] || {}; return Object.keys(m).map(function (k) { return { id: k, angle: m[k].angle, len: m[k].len }; }); }
  function imgSig(pid) { var p = S.prods[pid], im = p.img || ''; return fnv(im.length + ':' + im.slice(0, 60) + im.slice(-60) + '|' + refsOf(pid).map(function (r) { return r.id + r.len; }).join(',')); }
  function statusOf(pid) {
    var p = S.prods[pid], pr = S.profilesRaw[pid], n = (p.img ? 1 : 0) + refsOf(pid).length;
    if (!n) return { k: 'noimg', t: 'No image', cls: 'bad', need: true };
    if (!pr || !pr.samples) return { k: 'idx', t: 'Needs indexing', cls: 'warn', need: true };
    if (pr.sig !== imgSig(pid)) return { k: 'stale', t: 'Images changed — re-index', cls: 'warn', need: true };
    if (n < 3) return { k: 'few', t: 'Indexed · add more photos', cls: 'warn', need: true, indexed: true };
    return { k: 'ok', t: 'Indexed', cls: 'ok', indexed: true };
  }
  function loadImg(src) { return new Promise(function (res, rej) { var im = new Image(); im.crossOrigin = 'anonymous'; im.onload = function () { res(im); }; im.onerror = function () { rej(new Error('image')); }; im.src = src; }); }
  function imgToFrame(im, maxW) { var sc = Math.min(1, maxW / im.naturalWidth), c = document.createElement('canvas'); c.width = Math.max(8, Math.round(im.naturalWidth * sc)); c.height = Math.max(8, Math.round(im.naturalHeight * sc)); var x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); var d = x.getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, data: d.data }; }
  async function indexProduct(pid) {
    var p = S.prods[pid], srcs = []; if (p.img) srcs.push({ s: 'cat', src: p.img, a: 'catalog' });
    var refs = await jget('/qcpos/refimages/' + pid).catch(function () { return null; }); Object.keys(refs || {}).forEach(function (k) { if (refs[k] && refs[k].img) srcs.push({ s: 'ref', src: refs[k].img, a: refs[k].angle || 'other', id: k }); });
    if (!srcs.length) throw new Error('This product has no image to learn from.');
    var samples = {}, n = 0, bad = 0;
    for (var i = 0; i < srcs.length; i++) { try { var im = await loadImg(srcs[i].src), r = V.indexImage(imgToFrame(im, 320)); r.samples.forEach(function (v, j) { samples['s' + i + '_' + j] = { s: srcs[i].s, a: srcs[i].a, i: i, b: j === 0 ? 1 : 0, q: V.pack(v) }; n++; }); } catch (e) { bad++; } }
    if (!n) throw new Error('The image could not be read (it may be hosted elsewhere). Upload it as a reference photo instead.');
    var old = S.profilesRaw[pid]; if (old && old.samples) Object.keys(old.samples).forEach(function (k) { if (old.samples[k].s === 'fb') samples[k] = old.samples[k]; });   // keep admin-approved corrections
    var rec = { v: 1, sig: imgSig(pid), updatedAt: Date.now(), n: n, images: srcs.length - bad, samples: samples };
    await jwrite('PUT', '/qcpos/profiles/' + pid, rec); S.profilesRaw[pid] = rec; return rec;
  }
  /* Calibration may only make the policy STRICTER than the safe defaults. Leave-one-out on the merchant's own reference photos is an optimistic test
     (same photo style as the profile; no unknown products), so it must never be allowed to loosen the thresholds. */
  function calibrateLOO() {
    var ids = Object.keys(S.profilesRaw).filter(function (id) { return S.prods[id] && S.profilesRaw[id].samples && S.profilesRaw[id].v === 1; }), all = {}, famOf = function (id) { return V.family(S.prods[id].name).family; }, rows = [];
    ids.forEach(function (id) { var g = {}; Object.keys(S.profilesRaw[id].samples).forEach(function (k) { var s = S.profilesRaw[id].samples[k]; (g[s.i] = g[s.i] || []).push(s); }); all[id] = g; });
    ids.forEach(function (id) { Object.keys(all[id]).forEach(function (gi) { var base = all[id][gi].filter(function (s) { return s.b; })[0]; if (!base || Object.keys(all[id]).length < 2) return;
      var plist = ids.map(function (o) { var arr = []; Object.keys(all[o]).forEach(function (g2) { if (o === id && g2 === gi) return; all[o][g2].forEach(function (s) { arr.push(V.unpack(s.q)); }); }); return { id: o, samples: arr }; }).filter(function (p) { return p.samples.length; });
      var m = V.matchPrepared(V.unpack(base.q), V.prepare(plist)); if (!m.best) return; rows.push({ score: m.best.score, margin: m.margin, sameFam: !!(m.second && famOf(m.best.id) === famOf(m.second.id)), correct: m.best.id === id }); }); });
    var cal = V.calibrate(rows, 0.98); return { rows: rows.length, cal: cal };
  }

  /* ───────── cart ───────── */
  var saveCart = function () { lsSet(skey('qcpos_cart'), S.cart); };
  var cartCount = function () { return S.cart.reduce(function (s, l) { return s + l.qty; }, 0); };
  var cartTotal = function () { return S.cart.reduce(function (s, l) { var p = S.prods[l.pid]; return s + (p ? p.price * l.qty : 0); }, 0); };
  function logEv(type, d) { S.events.push(Object.assign({ t: Date.now(), type: type }, d || {})); if (S.events.length > 300) S.events.shift(); }
  function cnt(k, pid) { if (!S.counts) return; S.counts[k] = (S.counts[k] || 0) + 1; if (pid && (k === 'auto' || k === 'confirm' || k === 'manual')) { S.counts.perPid[pid] = (S.counts.perPid[pid] || 0) + 1; } }
  function addToCart(pid, o) {
    o = o || {}; var p = S.prods[pid]; if (!p) return false; ensureSession();
    var line = S.cart.filter(function (l) { return l.pid === pid; })[0]; if (line) line.qty += 1; else S.cart.push({ pid: pid, qty: 1, src: o.src || 'manual' });
    S.undo.push({ pid: pid, src: o.src || 'manual', vec: o.vec || null, t: Date.now() }); S.recent.unshift({ pid: pid, t: Date.now() }); if (S.recent.length > 8) S.recent.pop();
    cnt(o.src === 'auto' ? 'auto' : (o.src === 'confirm' ? 'confirm' : 'manual'), pid); logEv('add', { pid: pid, src: o.src, score: o.score }); saveCart(); renderCart(); renderRecent(); vib(25);
    if (o.toast !== false) toast('Added ' + p.name + (o.src === 'auto' ? ' ✓' : '')); return true;
  }
  function setQty(pid, q, why) { var l = S.cart.filter(function (x) { return x.pid === pid; })[0]; if (!l) return; var was = l.qty; if (q <= 0) S.cart = S.cart.filter(function (x) { return x.pid !== pid; }); else l.qty = q;
    if (q < was) { cnt('corrections'); logEv('qty-down', { pid: pid, from: was, to: q }); fb(q <= 0 ? 'removed-product' : 'incorrect-quantity', { pid: pid }); } saveCart(); renderCart(); }
  function undoLast() { var u = S.undo.pop(); if (!u) return toast('Nothing to undo'); var l = S.cart.filter(function (x) { return x.pid === u.pid; })[0]; if (l) { l.qty -= 1; if (l.qty <= 0) S.cart = S.cart.filter(function (x) { return x !== l; }); } cnt('corrections'); logEv('undo', { pid: u.pid, src: u.src }); if (u.src === 'auto' || u.src === 'confirm') fb('undo-recognition', { pid: u.pid, vec: u.vec }); saveCart(); renderCart(); renderRecent(); toast('Undid ' + (S.prods[u.pid] ? S.prods[u.pid].name : 'last item')); }
  function renderCart() {
    var n = cartCount(); $('hcn').textContent = n; $('cb-n').textContent = n + (n === 1 ? ' item' : ' items'); $('cb-t').textContent = NAIRA(cartTotal()); $('cart-n').textContent = n; $('k-sub').textContent = NAIRA(cartTotal());
    var L = clear($('cart-list')); if (!S.cart.length) { L.appendChild(h('div', { class: 'sm', text: 'The cart is empty. Scan or search for items.' })); return; }
    S.cart.forEach(function (l) { var p = S.prods[l.pid]; if (!p) return; var f = V.family(p.name), variant = [f.variant, f.size].filter(Boolean).join(' · ');
      var low = p.qty != null && l.qty > p.qty;
      L.appendChild(h('div', { class: 'item' }, [p.img ? h('img', { src: p.img, alt: '' }) : h('div', { class: 'timg' }), h('div', {}, [h('b', { text: p.name }), variant ? h('div', { class: 'sm', text: 'Variant: ' + variant }) : null, h('div', { class: 'sm', text: NAIRA(p.price) + ' each · line ' + NAIRA(p.price * l.qty) + (l.src === 'auto' ? ' · auto' : '') }), low ? h('div', { class: 'chip warn', text: 'Only ' + p.qty + ' in stock' }) : null,
        h('div', { class: 'row', style: 'margin-top:4px' }, [h('button', { class: 'b alt sm', text: '＋ Add another', 'aria-label': 'Add another ' + p.name, on: { click: function () { addToCart(l.pid, { src: 'manual', toast: false }); } } }), h('button', { class: 'b alt sm', text: '↻ Rescan', on: { click: function () { rescan(l.pid); } } })])]),
        h('div', { class: 'qty' }, [h('button', { text: '−', 'aria-label': 'Decrease ' + p.name, on: { click: function () { setQty(l.pid, l.qty - 1); } } }), h('b', { text: String(l.qty) }), h('button', { text: '+', 'aria-label': 'Increase ' + p.name, on: { click: function () { addToCart(l.pid, { src: 'manual', toast: false }); } } }), h('button', { text: '🗑', 'aria-label': 'Remove ' + p.name, on: { click: function () { setQty(l.pid, 0); } } })])]));
    });
  }
  function rescan(pid) { S.cart = S.cart.filter(function (l) { return l.pid !== pid; }); saveCart(); renderCart(); if (S.engine) S.engine.tracker.forget(pid); logEv('rescan', { pid: pid }); show('scan'); toast('Show the ' + (S.prods[pid] || {}).name + ' to the camera again'); }
  function renderRecent() { var R = clear($('recent')); if (!S.recent.length) return R.appendChild(h('span', { class: 'sm', text: 'Nothing yet.' })); S.recent.forEach(function (r) { var p = S.prods[r.pid]; if (p) R.appendChild(h('span', { class: 'chip ok', title: 'Tap to add another', text: p.name + ' +1', on: { click: function () { addToCart(r.pid, { src: 'manual', toast: false }); } } })); }); }

  /* ───────── feedback (never trains on its own: an administrator approves it) ───────── */
  function fb(type, d) { d = d || {}; ensureSession(); qwrite('POST', '/qcpos/feedback', { at: Date.now(), sid: S.sid, by: WHO + (STAFF ? ':staff' : ''), type: type, pid: d.pid || null, correct: d.correct || null, vec: d.vec ? V.pack(d.vec) : null, status: 'pending' }); }
  function ensureSession() { if (S.sid) return; S.sid = 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); S.counts = { auto: 0, confirm: 0, manual: 0, corrections: 0, prompts: 0, reid: 0, frames: 0, perPid: {} }; S.events = []; S.perf = { n: 0, ms: 0 }; S.sessStart = Date.now(); qwrite('PUT', '/qcpos/sessions/' + S.sid, { at: S.sessStart, by: WHO + (STAFF ? ':staff' : ''), status: 'open', outlet: localStorage.getItem('qc_outlet') || '' }); }
  function endSession(status, extra) { if (!S.sid) return; var st = S.engine ? S.engine.stats : {}; var rec = Object.assign({ at: S.sessStart, end: Date.now(), by: WHO, status: status, counts: S.counts, frames: st.frames || 0, skippedUnchanged: st.skippedSame || 0, avgMs: S.perf.n ? Math.round(S.perf.ms / S.perf.n * 10) / 10 : null, cartItems: cartCount(), cartTotal: cartTotal() }, extra || {});
    qwrite('PUT', '/qcpos/sessions/' + S.sid, rec); if (S.events.length) qwrite('PUT', '/qcpos/events/' + S.sid, S.events.slice(-300)); var sid = S.sid; S.sid = null; return sid; }

  /* ───────── camera ───────── */
  function setStatus(t) { $('c-status').textContent = t; }
  function setPill(mode, t) { var p = $('pill'); p.className = 'pill' + (mode ? ' ' + mode : ''); $('pill-t').textContent = t; }
  function hint(t) { var e = $('hint'); if (!t) { e.style.display = 'none'; return; } e.textContent = t; e.style.display = 'block'; }
  function showPerm(name) {
    var B = clear($('perm-body')), P = function (t) { B.appendChild(h('p', { text: t })); };
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') { P('Camera access was blocked. To use QC POS, allow the camera:'); [['Android (Chrome)', 'Tap the lock icon in the address bar → Permissions → Camera → Allow, then reload.'], ['iPhone (Safari)', 'Settings → Safari → Camera → Allow (or tap “AA” in the address bar → Website Settings → Camera → Allow), then reload.'], ['Computer', 'Click the camera icon at the right of the address bar → Always allow → Done, then reload.']].forEach(function (x) { B.appendChild(h('p', { class: 'sm' }, [h('b', { text: x[0] + ': ' }), x[1]])); }); }
    else if (name === 'NotFoundError' || name === 'OverconstrainedError') P('No camera was found on this device.');
    else if (name === 'NotReadableError') P('The camera is being used by another app. Close it (or end the call) and try again.');
    else if (name === 'unsupported' || name === 'SecurityError' || name === 'NotSupportedError') P('This browser cannot open the camera here. QC POS needs a modern browser and a secure (https) connection.');
    else P('The camera could not be started (' + name + '). You can still add items with Search.');
    $('m-perm').classList.add('on'); setPill('', 'Camera off'); setStatus('Camera unavailable — you can still add items with Search.');
  }
  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { showPerm('unsupported'); return false; }
    try { S.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: S.settings.facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); } catch (e) { showPerm(e && e.name || 'Error'); return false; }
    var v = $('vid'); v.srcObject = S.stream; try { await v.play(); } catch (e) { }
    S.track = S.stream.getVideoTracks()[0]; S.track.onended = function () { if (S.running) cameraLost('The camera was interrupted (another app or a call may be using it).'); };
    var caps = S.track.getCapabilities ? S.track.getCapabilities() : {}; S.torchOK = !!caps.torch; try { var devs = await navigator.mediaDevices.enumerateDevices(); S.camCount = devs.filter(function (d) { return d.kind === 'videoinput'; }).length; } catch (e) { S.camCount = 1; }
    $('c-torch').disabled = !S.torchOK; $('c-torch').title = S.torchOK ? 'Flashlight' : 'Flashlight is not supported by this camera'; $('c-switch').disabled = S.camCount < 2; $('c-switch').title = S.camCount < 2 ? 'Only one camera found' : 'Switch camera'; $('cam-ph').style.display = 'none'; return true;
  }
  function stopCamera() { if (S.stream) S.stream.getTracks().forEach(function (t) { t.onended = null; try { t.stop(); } catch (e) { } }); S.stream = null; S.track = null; S.torch = false; var v = $('vid'); try { v.pause(); } catch (e) { } v.srcObject = null; $('cam-ph').style.display = 'grid'; clearOverlay(); }
  function cameraLost(msg) { S.running = false; S.paused = false; stopCamera(); dropPrompts(); ctrlUI(); setPill('', 'Camera off'); setStatus(msg + ' Tap Start scanning to try again. Your cart is safe.'); toast(msg, 4000); }
  function ctrlUI() { var on = S.running; $('c-start').hidden = on; $('c-pause').hidden = !(on && !S.paused); $('c-resume').hidden = !(on && S.paused); $('c-stop').hidden = !on; $('cnt').hidden = !on; }
  async function startScan() {
    if (!S.settings.enabled) return toast('QC POS is switched off in Settings');
    if (!CAN_POS) return toast('You do not have permission to use POS');
    ensureSession(); var ok = await startCamera(); if (!ok) return;
    S.running = true; S.paused = false; S.idleFrames = 0; S.last = 0; ctrlUI(); setPill('live', 'Camera on · scanning'); setStatus(S.indexed ? 'Scanning… move the camera across the items.' : 'No products are indexed yet — add product photos in Product images. You can still use Search.'); loop();
  }
  function pauseScan() { if (!S.running) return; S.paused = true; if (S.engine) S.engine.suspend(performance.now()); dropPrompts(); ctrlUI(); setPill('paused', 'Paused'); setStatus('Paused. The camera stays on for the preview; nothing is being recognised.'); }
  function resumeScan() { if (!S.running) return; S.paused = false; S.last = 0; ctrlUI(); setPill('live', 'Camera on · scanning'); setStatus('Scanning…'); loop(); }
  function dropPrompts() { S.prompts = []; S.active = null; $('m-prompt').classList.remove('on'); $('sp').hidden = true; }   // questions about objects that are no longer in view are meaningless
  function stopScan(reason) { S.running = false; S.paused = false; stopCamera(); dropPrompts(); if (S.engine) S.engine.reset(); ctrlUI(); setPill('', 'Camera off'); setStatus(reason || 'Stopped. The camera is off.'); hint(''); renderLive([]); }
  async function switchCamera() { if (S.camCount < 2) return toast('Only one camera on this device'); S.settings.facing = S.settings.facing === 'environment' ? 'user' : 'environment'; var was = S.running, wasPaused = S.paused; stopCamera(); var ok = await startCamera(); if (!ok) { S.running = false; ctrlUI(); return; } if (S.engine) S.engine.reset(); if (was && !wasPaused) loop(); toast(S.settings.facing === 'environment' ? 'Back camera' : 'Front camera'); }
  async function toggleTorch() { if (!S.track || !S.torchOK) return toast('Flashlight is not supported on this camera'); try { S.torch = !S.torch; await S.track.applyConstraints({ advanced: [{ torch: S.torch }] }); $('c-torch').textContent = S.torch ? '🔦 Light on' : '🔦 Light'; } catch (e) { S.torch = false; toast('Could not switch the flashlight'); } }
  /* background: release the camera and tell the cashier; foreground: they restart it (the cart stays) */
  document.addEventListener('visibilitychange', function () { if (document.hidden && S.running) { stopScan('The camera was switched off because the app went to the background. Tap Start scanning to continue. Your cart is safe.'); } });
  window.addEventListener('pagehide', function () { stopCamera(); });

  /* ───────── the scan loop ───────── */
  var capCv = null, capCtx = null;
  function loop() { if (!S.running || S.paused) return; var now = performance.now(), fps = S.idleFrames > 25 ? 2 : (+S.settings.fps || 5); if (now - S.last >= 1000 / fps) { S.last = now; try { step(now); } catch (e) { console.error(e); } } requestAnimationFrame(loop); }
  function step(now) {
    var v = $('vid'); if (!v.videoWidth || !S.engine) return; var W = 640, H = Math.round(640 * v.videoHeight / v.videoWidth);
    if (!capCv) { capCv = document.createElement('canvas'); capCtx = capCv.getContext('2d', { willReadFrequently: true }); } if (capCv.width !== W || capCv.height !== H) { capCv.width = W; capCv.height = H; }
    capCtx.drawImage(v, 0, 0, W, H); var d = capCtx.getImageData(0, 0, W, H), fr = { w: W, h: H, data: d.data }; S.lastFrame = fr;
    var t0 = performance.now(), out = S.engine.process(fr, now); S.perf.n++; S.perf.ms += performance.now() - t0; if (S.counts) S.counts.frames++;
    S.lastBoxes = out.boxes || []; S.idleFrames = (out.boxes && out.boxes.length) ? 0 : S.idleFrames + 1; $('cnt').textContent = (out.boxes ? out.boxes.length : 0) + ' in view';
    (out.events || []).forEach(onEvent); renderLive(out.tracks || []); drawOverlay(out.tracks || [], out.boxes || []);
  }
  function cropThumb(box) { var f = S.lastFrame; if (!f) return ''; var c = V.crop(f, box.x * f.w, box.y * f.h, box.w * f.w, box.h * f.h), cv = document.createElement('canvas'); cv.width = c.w; cv.height = c.h; cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(c.data), c.w, c.h), 0, 0); var sc = Math.min(1, 160 / Math.max(c.w, c.h)); if (sc < 1) { var c2 = document.createElement('canvas'); c2.width = Math.round(c.w * sc); c2.height = Math.round(c.h * sc); c2.getContext('2d').drawImage(cv, 0, 0, c2.width, c2.height); cv = c2; } return cv.toDataURL('image/jpeg', 0.7); }
  function trackOf(id) { return S.engine.tracker.tracks().filter(function (t) { return t.id === id; })[0]; }
  function onEvent(e) {
    if (e.type === 'partial') { hint('Move the item fully into view'); setTimeout(function () { hint(''); }, 2500); return; }
    if (e.type === 'reid') { logEv('reid', { pid: e.pid }); cnt('reid'); toast('Still the same ' + (S.prods[e.pid] || {}).name); return; }
    if (!S.indexed) return;
    var tr = trackOf(e.trackId);
    if (e.type === 'add') { if (!S.settings.autoAdd) { S.prompts.push(Object.assign({ type: 'confirm', thumb: cropThumb(e.box), vec: tr && tr.vec }, e, { type: 'confirm' })); showNext(); return; } addToCart(e.pid, { src: 'auto', vec: tr && tr.vec, score: e.score }); if (tr && S.engine) S.engine.addSessionSample(e.pid, tr.vec); return; }
    S.prompts.push(Object.assign({}, e, { thumb: cropThumb(e.box), vec: tr && tr.vec })); cnt('prompts'); showNext();
  }
  function bandOf(score) { var p = S.settings; return score >= p.high ? 'Strong match' : (score >= p.low ? 'Possible match' : 'Weak match'); }
  function renderLive(tracks) {
    var L = clear($('live')); if (!tracks.length) return L.appendChild(h('div', { class: 'sm', text: S.running ? 'Nothing in view.' : 'Camera is off.' }));
    tracks.slice(0, 6).forEach(function (t) { var best = t.last && t.last.match && t.last.match.best, pid = t.pid || (best && best.id), p = pid && S.prods[pid]; var st = t.counted ? ['Counted', '#0a7d33'] : (t.decided ? ['Needs your answer', '#9a6700'] : (t.hits >= 1 ? ['Identifying…', '#888'] : ['Move into view', '#888']));
      L.appendChild(h('div', {}, [h('span', { class: 'dot', style: 'background:' + st[1] }), h('div', { class: 'grow', style: 'flex:1;min-width:0' }, [h('b', { text: t.counted && p ? p.name : (p && best ? p.name + '?' : 'Unknown item') }), h('div', { class: 'sm', text: st[0] + (best && S.settings.showSim ? ' · visual similarity ' + best.score.toFixed(2) + ' (' + bandOf(best.score) + ')' : (best ? ' · ' + bandOf(best.score) : '')) })])]));
    });
  }
  function clearOverlay() { var c = $('ov'), x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height); }
  function drawOverlay(tracks, boxes) {
    var c = $('ov'), v = $('vid'), dpr = window.devicePixelRatio || 1, cw = c.clientWidth, ch = c.clientHeight; if (c.width !== Math.round(cw * dpr)) { c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); } var x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, cw, ch);
    var vw = v.videoWidth, vh = v.videoHeight; if (!vw) return; var sc = Math.max(cw / vw, ch / vh), dw = vw * sc, dh = vh * sc, ox = (cw - dw) / 2, oy = (ch - dh) / 2; x.lineWidth = 3; x.font = '600 12px system-ui';
    tracks.forEach(function (t) { var b = t.box, X = ox + b.x * dw, Y = oy + b.y * dh, Wd = b.w * dw, Ht = b.h * dh, col = t.counted ? '#34c759' : (t.decided ? '#ffcc00' : '#9aa0a6'); x.strokeStyle = col; x.strokeRect(X, Y, Wd, Ht); var best = t.last && t.last.match && t.last.match.best, pid = t.pid || (best && best.id), nm = pid && S.prods[pid] ? S.prods[pid].name : 'Identifying…', label = '#' + t.id + ' ' + nm; var tw = x.measureText(label).width + 8; x.fillStyle = col; x.fillRect(X, Math.max(0, Y - 18), tw, 18); x.fillStyle = '#000'; x.fillText(label, X + 4, Math.max(12, Y - 5)); });
  }

  /* ───────── prompts (medium / low confidence, re-appearance) ───────── */
  function showNext() {
    if (S.active || !S.prompts.length) return; var e = S.prompts.shift(); if (!trackOf(e.trackId) && e.type !== 'x') { return showNext(); } S.active = e;
    var inline = S.screen === 'scan', I = clear(inline ? $('sp-in') : $('m-prompt-in')), open = function () { if (inline) { $('sp').hidden = false; try { $('sp').scrollIntoView({ block: 'nearest' }); } catch (x) { } } else $('m-prompt').classList.add('on'); }, done = function () { S.active = null; $('m-prompt').classList.remove('on'); $('sp').hidden = true; setTimeout(showNext, 150); };   /* while scanning, questions are an inline card so Stop/Pause are never covered */
    var cands = (e.candidates || []).filter(function (c) { return S.prods[c.id]; }), sim = function (c) { return h('div', { class: 'sm', text: bandOf(c.score) + (S.settings.showSim ? ' · visual similarity ' + c.score.toFixed(2) : '') }); };
    if (e.type === 'reid-ask') { var pr = S.prods[e.pid] || { name: 'this item' };
      I.appendChild(h('h2', { text: 'Same ' + pr.name + ' as before?' })); I.appendChild(h('p', { class: 'sm', text: 'It left the camera view and came back. Identical items cannot be told apart reliably, so please say.' })); if (e.thumb) I.appendChild(h('img', { src: e.thumb, class: 'timg', alt: '', style: 'width:90px;height:90px' }));
      I.appendChild(h('div', { class: 'row', style: 'margin-top:10px' }, [h('button', { class: 'b grow', text: 'Same item — don’t add', on: { click: function () { S.engine.tracker.resolve(e.trackId, e.pid, true); logEv('reid-same', { pid: e.pid }); done(); } } }), h('button', { class: 'b alt grow', text: 'Another one — add', on: { click: function () { addToCart(e.pid, { src: 'confirm', vec: e.vec }); S.engine.tracker.resolve(e.trackId, e.pid, false); done(); } } })]));
      I.appendChild(h('button', { class: 'b alt', style: 'width:100%;margin-top:8px', text: 'It is a different product — search', on: { click: function () { S.engine.tracker.resolve(e.trackId, null); done(); openSearch(function (pid) { addToCart(pid, { src: 'manual' }); fb('wrong-product', { pid: e.pid, correct: pid, vec: e.vec }); }); } } })); open(); return; }
    var manual = e.type === 'manual' || !cands.length;
    I.appendChild(h('h2', { text: manual ? 'Couldn’t recognise this item' : 'Which product is this?' })); if (e.thumb) I.appendChild(h('div', { class: 'row' }, [h('img', { src: e.thumb, alt: 'What the camera saw', style: 'max-height:96px;border-radius:10px' }), h('p', { class: 'sm grow', text: manual ? 'It does not look like any registered product closely enough. Search for it.' : (e.decision && e.decision.variantConflict ? 'Looks like more than one variant of the same product. Please choose the right one.' : 'Possible matches, best first. Pick one to add it.') })]));
    if (!manual) cands.slice(0, 3).forEach(function (c) { var p = S.prods[c.id]; I.appendChild(h('button', { class: 'cand', on: { click: function () { choose(e, c.id); done(); } } }, [p.img ? h('img', { src: p.img, class: 'timg', alt: '' }) : h('div', { class: 'timg' }), h('div', {}, [h('b', { text: p.name }), sim(c)]), h('b', { text: NAIRA(p.price) })])); });
    I.appendChild(h('div', { class: 'row', style: 'margin-top:8px' }, [h('button', { class: 'b alt grow', text: '🔎 None of these — search', on: { click: function () { S.engine.tracker.resolve(e.trackId, null); done(); openSearch(function (pid) { choose(e, pid, true); }); } } }), h('button', { class: 'b alt', text: 'Not a product', on: { click: function () { S.engine.tracker.resolve(e.trackId, null); logEv('ignored', {}); done(); } } })])); open();
  }
  /* the cashier verified which product it is */
  function choose(e, pid, searched) {
    var tr = trackOf(e.trackId), vec = (tr && tr.vec) || e.vec; addToCart(pid, { src: 'confirm', vec: vec }); if (S.engine) { S.engine.tracker.resolve(e.trackId, pid); if (vec) S.engine.addSessionSample(pid, vec);
      if (tr) S.engine.tracker.pendingLike(tr.vec, 0.93).forEach(function (o) { if (o.id !== e.trackId) { addToCart(pid, { src: 'confirm', vec: o.vec, toast: false }); S.engine.tracker.resolve(o.id, pid); S.prompts = S.prompts.filter(function (q) { return q.trackId !== o.id; }); } }); }
    if (e.pid && e.pid !== pid) { var same = V.family((S.prods[e.pid] || {}).name || '').family === V.family(S.prods[pid].name).family; cnt('corrections'); fb(same ? 'wrong-variant' : 'wrong-product', { pid: e.pid, correct: pid, vec: vec }); }
    else if (e.type === 'manual' || searched) fb('not-recognized', { correct: pid, vec: vec });
  }

  /* ───────── manual search (feeds the same cart) ───────── */
  var searchCb = null;
  function openSearch(cb) { searchCb = cb || function (pid) { addToCart(pid, { src: 'manual' }); }; $('q-in').value = ''; renderSearch(''); $('m-search').classList.add('on'); setTimeout(function () { $('q-in').focus(); }, 60); }
  function renderSearch(q) {
    var R = clear($('q-res')), t = q.toLowerCase().split(/\s+/).filter(Boolean), res = S.list.filter(function (p) { var s = (p.name + ' ' + p.sku + ' ' + p.barcode).toLowerCase(); return t.every(function (w) { return s.indexOf(w) > -1; }); }).slice(0, 30);
    if (!res.length) return R.appendChild(h('p', { class: 'sm', text: S.list.length ? 'No match.' : 'No products loaded.' }));
    res.forEach(function (p) { var out = p.qty != null && p.qty <= 0; R.appendChild(h('button', { class: 'cand', on: { click: function () { $('m-search').classList.remove('on'); var cb = searchCb; searchCb = null; if (cb) cb(p.id); } } }, [p.img ? h('img', { src: p.img, class: 'timg', alt: '' }) : h('div', { class: 'timg' }), h('div', {}, [h('b', { text: p.name }), h('div', { class: 'sm', text: p.qty != null ? (out ? 'Out of stock' : p.qty + ' in stock') : '' })]), h('b', { text: NAIRA(p.price) })])); });
  }
  $('q-in').addEventListener('input', function () { renderSearch(this.value); }); $('q-close').onclick = function () { $('m-search').classList.remove('on'); searchCb = null; };

  /* ───────── checkout: hand the cart to the EXISTING POS (pos.html) ───────── */
  function renderCheckout() { var L = clear($('co-list')); S.cart.forEach(function (l) { var p = S.prods[l.pid]; if (p) L.appendChild(h('div', { class: 'row', style: 'padding:6px 0;border-bottom:1px solid var(--line)' }, [h('span', { class: 'grow', text: l.qty + ' × ' + p.name }), h('b', { text: NAIRA(p.price * l.qty) })])); }); $('co-sub').textContent = NAIRA(cartTotal()); }
  function handoff() {
    var er = $('co-err'); er.hidden = true; if (!S.cart.length) { er.textContent = 'The cart is empty.'; er.hidden = false; return; }
    if (!CAN_POS) { er.textContent = 'You do not have permission to take payment.'; er.hidden = false; return; }
    ensureSession(); var sid = endSession('handoff', { handedOff: true }), items = S.cart.map(function (l) { return { k: l.pid, qty: l.qty }; });
    lsSet(skey('qcpos_handoff'), { items: items, sid: sid, at: Date.now(), go: true }); lsSet(skey('qcpos_pending'), { sid: sid, at: Date.now() }); stopScan(); go('/pos');
  }
  async function reconcile() {   // did the last hand-off actually get paid? then the cart is done
    var pend = lsGet(skey('qcpos_pending'), null); if (!pend) return null; var orders = null;
    try { orders = await jget('/orders'); } catch (e) { return pend; }
    var hit = Object.keys(orders || {}).filter(function (k) { return orders[k] && orders[k].qcposSession === pend.sid; })[0];
    if (hit) { S.cart = []; saveCart(); renderCart(); localStorage.removeItem(skey('qcpos_pending')); toast('Sale completed ✓'); qwrite('PATCH', '/qcpos/sessions/' + pend.sid, { status: 'sold', orderRef: orders[hit].ref || hit }); return null; }
    return pend;
  }

  /* ───────── held (paused) sales ───────── */
  function holdSale() { if (!S.cart.length) return toast('Nothing to pause'); var held = lsGet(skey('qcpos_held'), []); held.push({ id: Date.now(), at: Date.now(), cart: S.cart }); lsSet(skey('qcpos_held'), held); S.cart = []; S.undo = []; saveCart(); renderCart(); toast('Sale paused'); show('dash'); }
  function heldList() { var L = clear($('held-list')), held = lsGet(skey('qcpos_held'), []); if (!held.length) L.appendChild(h('p', { class: 'sm', text: 'No paused sales.' })); held.forEach(function (x) { var n = x.cart.reduce(function (s, l) { return s + l.qty; }, 0); L.appendChild(h('div', { class: 'row', style: 'padding:8px 0;border-bottom:1px solid var(--line)' }, [h('span', { class: 'grow', text: n + ' items · ' + new Date(x.at).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' }) }), h('button', { class: 'b sm', text: 'Resume', on: { click: function () { if (S.cart.length && !confirm('Replace the current cart?')) return; S.cart = x.cart; lsSet(skey('qcpos_held'), held.filter(function (y) { return y.id !== x.id; })); saveCart(); renderCart(); $('m-held').classList.remove('on'); show('cart'); } } }), h('button', { class: 'b alt sm', text: 'Delete', on: { click: function () { lsSet(skey('qcpos_held'), held.filter(function (y) { return y.id !== x.id; })); heldList(); dash(); } } })])); }); }

  /* ───────── screens ───────── */
  function show(name) {
    if (S.screen === 'scan' && name !== 'scan' && S.running) stopScan('Camera off.');   // leaving the camera screen always releases the camera
    S.screen = name; ['dash', 'scan', 'cart', 'checkout', 'settings', 'admin'].forEach(function (n) { $('s-' + n).classList.toggle('on', n === name); });
    if (name === 'dash') dash(); if (name === 'cart') renderCart(); if (name === 'checkout') renderCheckout(); if (name === 'settings') fillSettings(); if (name === 'admin') adminTab(adminCur);
    window.scrollTo(0, 0);
  }
  async function dash() {
    $('d-off').hidden = S.settings.enabled; var held = lsGet(skey('qcpos_held'), []); $('d-resume').hidden = !held.length; $('d-resume').textContent = 'Resume paused sale (' + held.length + ')';
    var total = S.list.length, need = S.list.filter(function (p) { return statusOf(p.id).need; }).length, idx = S.indexed;
    var G = clear($('d-stats')); [['Products', total], ['Ready to recognise', idx], ['Need photos / indexing', need], ['In cart', cartCount() + ' · ' + NAIRA(cartTotal())]].forEach(function (x) { G.appendChild(h('div', { class: 'stat' }, [h('small', { text: x[0] }), h('b', { text: String(x[1]) })])); });
    $('d-ready').textContent = total ? idx + ' of ' + total + ' products can be recognised by camera.' + (idx < total ? ' Add reference photos and index the rest in “Product images & indexing”.' : ' All set.') : (S.offlineProds ? 'Offline: using the last saved product list.' : 'No products yet. Add products in your dashboard first.');
    var w = []; if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) w.push('This browser cannot use the camera. You can still search for products.'); else if (!window.isSecureContext) w.push('The camera needs a secure (https) connection.'); if (S.offlineProds) w.push('Offline — using saved product list.');
    var pend = await reconcile(); if (pend && cartCount()) w.push('Your last cart was handed to POS but not paid yet. It is still here.'); $('d-warn').textContent = w.join(' '); $('d-warn').hidden = !w.length;
    var R = clear($('d-recent')); try { var os = await jget('/orders'); var mine = Object.keys(os || {}).map(function (k) { return os[k]; }).filter(function (o) { return o && o.channel === 'qcpos'; }).sort(function (a, b) { return Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0); }).slice(0, 4); if (!mine.length) R.textContent = 'Nothing yet.'; mine.forEach(function (o) { R.appendChild(h('div', { class: 'row', style: 'padding:5px 0' }, [h('span', { class: 'grow', text: new Date(o.createdAt || 0).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) }), h('b', { text: NAIRA(o.total) })])); }); } catch (e) { R.textContent = 'Could not load.'; }
  }
  function fillSettings() { var s = S.settings; $('st-en').checked = !!s.enabled; $('st-auto').checked = !!s.autoAdd; $('st-high').value = s.high; $('st-margin').value = s.margin; $('st-vmargin').value = s.variantMargin; $('st-low').value = s.low; $('st-fps').value = String(s.fps); $('st-face').value = s.facing; $('st-frames').value = String(s.minFrames); $('st-reid').value = String(s.reidMs); $('st-sim').checked = !!s.showSim;
    var c = s.calibration; $('st-cal-info').textContent = c ? 'Last calibration (' + new Date(c.at).toLocaleDateString('en-NG') + ', leave-one-out on ' + c.rows + ' of your reference photos): it can only make the policy stricter. Result on that data: auto-add precision ≥ ' + (c.autoPrecisionLowerBound * 100).toFixed(1) + '% (95% lower bound), covering ' + (c.autoCoverage * 100).toFixed(0) + '% of items. This is a lab check on your photos, not live accuracy.' : 'Not calibrated: the safe defaults are in use.'; $('st-cal').disabled = STAFF; $('st-save').disabled = STAFF; $('st-def').disabled = STAFF; if (STAFF) $('st-msg').textContent = 'Only the owner can change recognition settings.'; }
  function readSettings() { var s = S.settings; s.enabled = $('st-en').checked; s.autoAdd = $('st-auto').checked; s.high = +$('st-high').value; s.margin = +$('st-margin').value; s.variantMargin = +$('st-vmargin').value; s.low = +$('st-low').value; s.fps = +$('st-fps').value; s.facing = $('st-face').value; s.minFrames = +$('st-frames').value; s.reidMs = +$('st-reid').value; s.showSim = $('st-sim').checked; if (s.low >= s.high) s.low = Math.max(0.1, s.high - 0.1); }

  /* ───────── administration ───────── */
  var adminCur = 'prod';
  function adminTab(t) { adminCur = t; document.querySelectorAll('.tab').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.t === t)); }); ['prod', 'rep', 'fb', 'ses', 'sales'].forEach(function (k) { $('a-' + k).hidden = k !== t; });
    if (STAFF && t !== 'sales') { var el = clear($('a-' + t)); el.appendChild(h('div', { class: 'card' }, [h('p', { text: 'Only the owner can manage recognition. Ask the owner.' })])); return; }
    ({ prod: adminProducts, rep: adminReport, fb: adminFeedback, ses: adminSessions, sales: adminSales })[t](); }
  async function adminProducts() {
    var A = clear($('a-prod')); try { await loadProfiles(); } catch (e) { }
    var need = S.list.filter(function (p) { return statusOf(p.id).need; });
    var head = h('div', { class: 'card' }, [h('h2', { text: 'Recognition status' }), h('p', { class: 'sm', text: S.indexed + ' of ' + S.list.length + ' products indexed. Products with 1–2 photos work, but 3+ photos (front, back, side, different light) recognise much better — especially look-alike variants.' }), h('div', { class: 'row' }, [h('button', { class: 'b', id: 'a-idxall', text: 'Index all that need it (' + need.filter(function (p) { return statusOf(p.id).k !== 'noimg'; }).length + ')', on: { click: indexAll } })]), h('div', { class: 'msg', id: 'a-msg' })]);
    A.appendChild(head); var T = h('div', { class: 'card tw' }), tb = h('table', {}, [h('thead', {}, [h('tr', {}, ['Product', 'Photos', 'Samples', 'Status', ''].map(function (x) { return h('th', { text: x }); }))])]), body = h('tbody'); tb.appendChild(body); T.appendChild(tb); A.appendChild(T);
    S.list.forEach(function (p) { var st = statusOf(p.id), pr = S.profilesRaw[p.id], refs = refsOf(p.id), fileIn = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: 'multiple', capture: 'environment', style: 'display:none', 'aria-label': 'Add reference photos for ' + p.name }), ang = h('select', { 'aria-label': 'Angle', style: 'min-height:38px;width:auto' }, ['front', 'back', 'left', 'right', 'top', 'packaging variant', 'low light', 'other'].map(function (a) { return h('option', { value: a, text: a }); }));
      fileIn.addEventListener('change', function () { var picked = Array.prototype.slice.call(fileIn.files); fileIn.value = ''; addRefs(p.id, picked, ang.value); });   /* copy first: clearing the input empties the live FileList */
      var row = h('tr', {}, [h('td', {}, [h('div', { class: 'row' }, [p.img ? h('img', { src: p.img, class: 'timg', style: 'width:38px;height:38px', alt: '' }) : h('div', { class: 'timg', style: 'width:38px;height:38px' }), h('span', { text: p.name })])]), h('td', { text: ((p.img ? 1 : 0) + refs.length) + (refs.length ? ' (' + refs.length + ' ref)' : '') }), h('td', { text: pr && pr.n ? String(pr.n) : '—' }), h('td', {}, [h('span', { class: 'chip ' + st.cls, text: st.t })]),
        h('td', {}, [h('div', { class: 'row' }, [ang, h('button', { class: 'b alt sm', text: '＋ Photos', on: { click: function () { fileIn.click(); } } }), fileIn, h('button', { class: 'b sm', text: 'Index', disabled: st.k === 'noimg' ? 'disabled' : false, on: { click: function () { indexOne(p.id); } } }), refs.length ? h('button', { class: 'b alt sm', text: 'Photos…', on: { click: function () { showRefs(p.id); } } }) : null])])]); body.appendChild(row); });
    if (!S.list.length) A.appendChild(h('p', { class: 'sm', text: 'No products found.' }));
  }
  function amsg(t, cls) { var m = $('a-msg'); if (m) { m.textContent = t; m.className = 'msg ' + (cls || ''); } }
  async function indexOne(pid) { amsg('Indexing ' + S.prods[pid].name + '…'); var m = ['', '']; try { await indexProduct(pid); rebuildEngine(); m = ['Indexed ' + S.prods[pid].name + ' ✓', 'ok']; } catch (e) { m = [e.message || 'Could not index', 'err']; } await adminProducts(); amsg(m[0], m[1]); }
  async function indexAll() { var todo = S.list.filter(function (p) { var s = statusOf(p.id); return s.need && s.k !== 'noimg' && s.k !== 'few'; }).concat(S.list.filter(function (p) { return statusOf(p.id).k === 'few' && S.profilesRaw[p.id].sig !== imgSig(p.id); })), ok = 0, bad = 0; for (var i = 0; i < todo.length; i++) { amsg('Indexing ' + (i + 1) + ' / ' + todo.length + ' — ' + todo[i].name); try { await indexProduct(todo[i].id); ok++; } catch (e) { bad++; } } rebuildEngine(); await adminProducts(); amsg('Done: ' + ok + ' indexed' + (bad ? ', ' + bad + ' failed (no readable image)' : '') + '.', bad ? 'err' : 'ok'); }
  /* upload validation: images only, ≤ 8 MB, recompressed to ≤ 480 px JPEG so it stays small in the database (same approach as product photos) */
  async function addRefs(pid, files, angle) {
    var n = 0, last = null, say = function (t, c) { last = [t, c]; amsg(t, c); }; for (var i = 0; i < files.length; i++) { var f = files[i];
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { say(f.name + ': only JPG, PNG or WebP images are allowed.', 'err'); continue; } if (f.size > 8 * 1024 * 1024) { say(f.name + ' is larger than 8 MB.', 'err'); continue; }
      try { var url = URL.createObjectURL(f), im = await loadImg(url); URL.revokeObjectURL(url); var sc = Math.min(1, 480 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * sc); c.height = Math.round(im.naturalHeight * sc); var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); var data = c.toDataURL('image/jpeg', 0.72), rid = 'r' + Date.now().toString(36) + i;
        await jwrite('PUT', '/qcpos/refimages/' + pid + '/' + rid, { img: data, angle: angle, at: Date.now(), by: WHO }); await jwrite('PUT', '/qcpos/refmeta/' + pid + '/' + rid, { angle: angle, len: data.length, at: Date.now() }); (S.refMeta[pid] = S.refMeta[pid] || {})[rid] = { angle: angle, len: data.length }; n++; } catch (e) { say('Could not save ' + f.name, 'err'); } }
    var m = last || ['', '']; if (n) { try { await indexProduct(pid); rebuildEngine(); m = [n + ' photo(s) added and ' + S.prods[pid].name + ' re-indexed ✓', 'ok']; } catch (e) { m = [n + ' photo(s) saved but indexing failed: ' + e.message, 'err']; } } await adminProducts(); if (m[0]) amsg(m[0], m[1]);
  }
  async function showRefs(pid) { var d = await jget('/qcpos/refimages/' + pid).catch(function () { return {}; }), I = clear($('m-prompt-in')); I.appendChild(h('h2', { text: 'Reference photos — ' + S.prods[pid].name })); var g = h('div', { class: 'grid' }); Object.keys(d || {}).forEach(function (k) { g.appendChild(h('div', { class: 'stat' }, [h('img', { src: d[k].img, alt: d[k].angle, style: 'width:100%;border-radius:8px' }), h('div', { class: 'sm', text: d[k].angle }), h('button', { class: 'b alt sm', text: 'Delete', on: { click: async function () { await jwrite('DELETE', '/qcpos/refimages/' + pid + '/' + k); await jwrite('DELETE', '/qcpos/refmeta/' + pid + '/' + k); delete (S.refMeta[pid] || {})[k]; try { await indexProduct(pid); rebuildEngine(); } catch (e) { } $('m-prompt').classList.remove('on'); adminProducts(); } } })])); }); I.appendChild(g); I.appendChild(h('button', { class: 'b alt', style: 'width:100%;margin-top:8px', text: 'Close', on: { click: function () { $('m-prompt').classList.remove('on'); } } })); $('m-prompt').classList.add('on'); }
  async function lastN(path, n) { try { return (await (await fetch(NS + path + '.json?orderBy="$key"&limitToLast=' + n)).json()) || {}; } catch (e) { return {}; } }
  async function adminReport() {
    var A = clear($('a-rep')); A.appendChild(h('p', { class: 'sm', text: 'Loading…' })); var ses = await lastN('/qcpos/sessions', 200), fbs = await lastN('/qcpos/feedback', 400); clear(A);
    var S2 = Object.keys(ses).map(function (k) { return ses[k]; }), tot = { sessions: S2.length, auto: 0, confirm: 0, manual: 0, corrections: 0, prompts: 0, frames: 0, ms: [], sold: 0 }, perPid = {};
    S2.forEach(function (s) { var c = s.counts || {}; tot.auto += c.auto || 0; tot.confirm += c.confirm || 0; tot.manual += c.manual || 0; tot.corrections += c.corrections || 0; tot.prompts += c.prompts || 0; tot.frames += s.frames || 0; if (s.avgMs != null) tot.ms.push(s.avgMs); if (s.status === 'sold') tot.sold++; Object.keys(c.perPid || {}).forEach(function (p) { perPid[p] = (perPid[p] || 0) + c.perPid[p]; }); });
    var F = Object.keys(fbs).map(function (k) { return fbs[k]; }), byType = {}, byPid = {}; F.forEach(function (f) { byType[f.type] = (byType[f.type] || 0) + 1; var p = f.pid || f.correct; if (p) byPid[p] = (byPid[p] || 0) + 1; });
    var G = h('div', { class: 'grid' }); [['Sessions', tot.sessions], ['Completed sales', tot.sold], ['Auto-added', tot.auto], ['Confirmed by cashier', tot.confirm], ['Added by search', tot.manual], ['Corrections', tot.corrections], ['Questions asked', tot.prompts], ['Avg ms / frame', tot.ms.length ? (tot.ms.reduce(function (a, b) { return a + b; }, 0) / tot.ms.length).toFixed(1) : '—']].forEach(function (x) { G.appendChild(h('div', { class: 'stat' }, [h('small', { text: x[0] }), h('b', { text: String(x[1]) })])); }); A.appendChild(G);
    var added = tot.auto + tot.confirm + tot.manual; A.appendChild(h('div', { class: 'card', style: 'margin-top:12px' }, [h('h2', { text: 'How it is going in your shop' }), h('p', { class: 'sm', text: added ? 'Of ' + added + ' items added: ' + Math.round(tot.auto / added * 100) + '% automatically, ' + Math.round(tot.confirm / added * 100) + '% after the cashier chose, ' + Math.round(tot.manual / added * 100) + '% by search. Corrections: ' + tot.corrections + ' (' + Math.round(tot.corrections / added * 100) + '% of additions). These are real counts from your cashiers — but a correction is only recorded when the cashier notices a problem, so true accuracy can be lower.' : 'No scanning sessions recorded yet.' })]));
    A.appendChild(h('div', { class: 'card' }, [h('h2', { text: 'Corrections by type' }), Object.keys(byType).length ? h('div', {}, Object.keys(byType).map(function (k) { return h('div', { class: 'row', style: 'padding:4px 0' }, [h('span', { class: 'grow', text: k }), h('b', { text: String(byType[k]) })]); })) : h('p', { class: 'sm', text: 'None recorded.' })]));
    var prob = S.list.map(function (p) { var st = statusOf(p.id), issues = byPid[p.id] || 0; var why = []; if (st.k === 'noimg') why.push('no image'); else if (st.k === 'few') why.push('fewer than 3 photos'); else if (st.k === 'idx' || st.k === 'stale') why.push('not indexed'); if (issues >= 2) why.push(issues + ' corrections'); return { p: p, why: why }; }).filter(function (x) { return x.why.length; });
    A.appendChild(h('div', { class: 'card tw' }, [h('h2', { text: 'Products that need more reference images' }), prob.length ? h('table', {}, [h('thead', {}, [h('tr', {}, ['Product', 'Why'].map(function (x) { return h('th', { text: x }); }))]), h('tbody', {}, prob.slice(0, 60).map(function (x) { return h('tr', {}, [h('td', { text: x.p.name }), h('td', { text: x.why.join(', ') })]); }))]) : h('p', { class: 'sm', text: 'All products look well covered.' })]));
  }
  async function adminFeedback() {
    var A = clear($('a-fb')); A.appendChild(h('p', { class: 'sm', text: 'Loading…' })); var d = await lastN('/qcpos/feedback', 200); clear(A);
    A.appendChild(h('div', { class: 'card' }, [h('h2', { text: 'Cashier corrections' }), h('p', { class: 'sm', text: 'Nothing is learned automatically. Approve a correction only if you have checked it; an approved one adds a verified example to that product’s profile. Rejected or ignored ones never change recognition.' })]));
    var keys = Object.keys(d).reverse(); if (!keys.length) return A.appendChild(h('p', { class: 'sm', text: 'No corrections yet.' }));
    keys.slice(0, 80).forEach(function (k) { var f = d[k], pp = S.prods[f.pid], pc = S.prods[f.correct], canLearn = f.vec && f.correct && f.status === 'pending'; A.appendChild(h('div', { class: 'card' }, [h('div', { class: 'row' }, [h('b', { class: 'grow', text: f.type }), h('span', { class: 'chip ' + (f.status === 'approved' ? 'ok' : f.status === 'rejected' ? 'bad' : 'warn'), text: f.status }), h('span', { class: 'sm', text: new Date(f.at).toLocaleString('en-NG', { dateStyle: 'short', timeStyle: 'short' }) })]), h('p', { class: 'sm', text: (pp ? 'System said: ' + pp.name : '') + (pc ? ' · Cashier chose: ' + pc.name : '') + ' · by ' + (f.by || '') }),
      f.status === 'pending' ? h('div', { class: 'row' }, [canLearn ? h('button', { class: 'b ok sm', text: 'Approve & learn', on: { click: async function () { var pr = S.profilesRaw[f.correct] || (await jget('/qcpos/profiles/' + f.correct).catch(function () { return null; })); if (!pr) return alert('Index ' + (pc ? pc.name : 'that product') + ' first.'); await jwrite('PUT', '/qcpos/profiles/' + f.correct + '/samples/fb_' + k.replace(/[^A-Za-z0-9_]/g, ''), { s: 'fb', a: 'verified', i: 99, b: 0, q: f.vec }); await jwrite('PATCH', '/qcpos/feedback/' + k, { status: 'approved', reviewedBy: WHO, reviewedAt: Date.now() }); await loadProfiles(); adminFeedback(); } } }) : null, h('button', { class: 'b alt sm', text: canLearn ? 'Reject' : 'Mark reviewed', on: { click: async function () { await jwrite('PATCH', '/qcpos/feedback/' + k, { status: canLearn ? 'rejected' : 'approved', reviewedBy: WHO, reviewedAt: Date.now() }); adminFeedback(); } } })]) : null])); });
  }
  async function adminSessions() {
    var A = clear($('a-ses')); A.appendChild(h('p', { class: 'sm', text: 'Loading…' })); var d = await lastN('/qcpos/sessions', 60); clear(A); var keys = Object.keys(d).reverse(); if (!keys.length) return A.appendChild(h('div', { class: 'card' }, [h('p', { class: 'sm', text: 'No recognition sessions yet.' })]));
    var T = h('div', { class: 'card tw' }), tb = h('tbody'); T.appendChild(h('table', {}, [h('thead', {}, [h('tr', {}, ['When', 'By', 'Status', 'Auto', 'Chosen', 'Search', 'Fixes', 'ms/frame', ''].map(function (x) { return h('th', { text: x }); }))]), tb]));
    keys.forEach(function (k) { var s = d[k], c = s.counts || {}; var detail = h('tr', { hidden: 'hidden' }, [h('td', { colspan: '9' })]); tb.appendChild(h('tr', {}, [h('td', { text: new Date(s.at).toLocaleString('en-NG', { dateStyle: 'short', timeStyle: 'short' }) }), h('td', { text: s.by || '' }), h('td', { text: s.status || '' }), h('td', { text: String(c.auto || 0) }), h('td', { text: String(c.confirm || 0) }), h('td', { text: String(c.manual || 0) }), h('td', { text: String(c.corrections || 0) }), h('td', { text: s.avgMs != null ? String(s.avgMs) : '—' }), h('td', {}, [h('button', { class: 'b alt sm', text: 'Events', on: { click: async function () { if (!detail.hidden) { detail.hidden = true; return; } var ev = await jget('/qcpos/events/' + k).catch(function () { return null; }), box = clear(detail.firstChild); box.appendChild(h('div', { class: 'sm', text: (ev && ev.length ? ev : []).map(function (e) { return new Date(e.t).toLocaleTimeString('en-NG') + ' ' + e.type + (e.pid && S.prods[e.pid] ? ' ' + S.prods[e.pid].name : '') + (e.src ? ' (' + e.src + ')' : ''); }).join('  ·  ') || 'No events saved.' })); detail.hidden = false; } } })])])); tb.appendChild(detail); });
    A.appendChild(T);
  }
  async function adminSales() {
    var A = clear($('a-sales')); A.appendChild(h('p', { class: 'sm', text: 'Loading…' })); var os = null;
    try { var r = await fetch(NS + '/orders.json?orderBy="channel"&equalTo="qcpos"'); if (r.ok) os = await r.json(); } catch (e) { } if (os == null) { try { var all = await jget('/orders'); os = {}; Object.keys(all || {}).forEach(function (k) { if (all[k] && all[k].channel === 'qcpos') os[k] = all[k]; }); } catch (e) { os = {}; } }
    clear(A); var keys = Object.keys(os || {}).sort(function (a, b) { return Date.parse(os[b].createdAt || 0) - Date.parse(os[a].createdAt || 0); }); if (!keys.length) return A.appendChild(h('div', { class: 'card' }, [h('p', { class: 'sm', text: 'No QC POS sales yet. Sales appear here after checkout in POS.' })]));
    var T = h('div', { class: 'card tw' }), tb = h('tbody'); T.appendChild(h('table', {}, [h('thead', {}, [h('tr', {}, ['Date', 'Ref', 'Items', 'Total', 'Payment', ''].map(function (x) { return h('th', { text: x }); }))]), tb]));
    keys.slice(0, 80).forEach(function (k) { var o = os[k], n = (o.items || []).reduce(function (s, i) { return s + (i.qty || i.q || 1); }, 0); tb.appendChild(h('tr', {}, [h('td', { text: new Date(o.createdAt || 0).toLocaleString('en-NG', { dateStyle: 'short', timeStyle: 'short' }) }), h('td', { text: o.ref || k }), h('td', { text: String(n) }), h('td', { text: NAIRA(o.total) }), h('td', { text: o.method || o.payMethod || '' }), h('td', {}, [h('button', { class: 'b alt sm', text: 'Receipt', on: { click: function () { receipt(o, k); } } })])])); }); A.appendChild(T);
  }
  function receipt(o, k) { var I = clear($('m-prompt-in')); I.appendChild(h('h2', { text: 'Receipt' })); I.appendChild(h('p', { class: 'sm', text: (o.ref || k) + ' · ' + new Date(o.createdAt || 0).toLocaleString('en-NG') + (o.cashier ? ' · ' + o.cashier : '') })); (o.items || []).forEach(function (i) { var q = i.qty || i.q || 1; I.appendChild(h('div', { class: 'row', style: 'padding:4px 0' }, [h('span', { class: 'grow', text: q + ' × ' + (i.name || 'Item') }), h('span', { text: NAIRA((Number(i.price) || 0) * q) })])); }); if (o.discount) I.appendChild(h('div', { class: 'row' }, [h('span', { class: 'grow', text: 'Discount' }), h('span', { text: '−' + NAIRA(o.discount) })])); I.appendChild(h('div', { class: 'row', style: 'border-top:1px solid var(--line);padding-top:6px;margin-top:6px' }, [h('b', { class: 'grow', text: 'Total' }), h('b', { text: NAIRA(o.total) })])); I.appendChild(h('p', { class: 'sm', text: 'Paid by ' + (o.method || o.payMethod || '—') + ' · recorded by POS' })); I.appendChild(h('div', { class: 'row', style: 'margin-top:8px' }, [h('button', { class: 'b grow', text: 'Print', on: { click: function () { window.print(); } } }), h('button', { class: 'b alt grow', text: 'Close', on: { click: function () { $('m-prompt').classList.remove('on'); } } })])); $('m-prompt').classList.add('on'); }

  /* ───────── wiring ───────── */
  $('hb').onclick = function () { if (S.screen === 'dash') go('/dashboard'); else show(S.screen === 'checkout' ? 'cart' : 'dash'); }; $('hc').onclick = function () { show('cart'); };
  $('d-start').onclick = function () { show('scan'); startScan(); }; $('d-resume').onclick = function () { heldList(); $('m-held').classList.add('on'); }; $('d-admin').onclick = function () { adminCur = 'prod'; show('admin'); }; $('d-hist').onclick = function () { adminCur = 'rep'; show('admin'); }; $('d-set').onclick = function () { show('settings'); };
  $('c-start').onclick = startScan; $('c-pause').onclick = pauseScan; $('c-resume').onclick = resumeScan; $('c-stop').onclick = function () { stopScan(); }; $('c-switch').onclick = switchCamera; $('c-torch').onclick = toggleTorch; $('c-search').onclick = function () { openSearch(); }; $('c-undo').onclick = undoLast; $('cb-view').onclick = function () { show('cart'); };
  $('c-bar').onclick = async function () { try { var det = new BarcodeDetector(), r = await det.detect($('vid')); if (!r.length) return toast('No barcode seen'); var code = r[0].rawValue, p = S.list.filter(function (x) { return x.barcode === code; })[0]; if (p) addToCart(p.id, { src: 'manual' }); else toast('Barcode not in your products'); } catch (e) { toast('Barcode scan failed'); } };
  $('k-scan').onclick = function () { show('scan'); }; $('k-search').onclick = function () { openSearch(); }; $('k-undo').onclick = undoLast; $('k-hold').onclick = holdSale; $('k-clear').onclick = function () { if (!S.cart.length) return; if (confirm('Clear the whole cart?')) { cnt('corrections'); logEv('clear', { items: cartCount() }); S.cart = []; S.undo = []; saveCart(); renderCart(); renderRecent(); if (S.engine) S.engine.tracker.reset(); } }; $('k-pay').onclick = function () { if (!S.cart.length) return toast('The cart is empty'); show('checkout'); };
  $('co-back').onclick = function () { show('cart'); }; $('co-go').onclick = handoff;
  $('st-save').onclick = async function () { readSettings(); var ok = await saveSettings(); rebuildEngine(); $('st-msg').textContent = ok ? 'Saved.' : 'Saved on this device; could not reach the server.'; $('st-msg').className = 'msg ' + (ok ? 'ok' : 'err'); };
  $('st-def').onclick = async function () { S.settings = Object.assign({}, DEF, { enabled: S.settings.enabled }); await saveSettings(); rebuildEngine(); fillSettings(); $('st-msg').textContent = 'Reset to safe defaults.'; };
  $('st-cal').onclick = function () { $('st-msg').textContent = 'Calibrating…'; setTimeout(function () { var r = calibrateLOO(); if (!r.cal) { $('st-msg').textContent = 'Not enough data to prove a 98% auto-add precision (' + r.rows + ' usable photos). Keeping the safe defaults — add more reference photos (3+ per product) and try again.'; $('st-msg').className = 'msg err'; return; }
    var c = r.cal, D = V.DEFAULT_POLICY; S.settings.high = Math.max(c.high, D.high); S.settings.margin = Math.max(c.margin, D.margin); S.settings.variantMargin = Math.max(c.variantMargin, D.variantMargin); S.settings.low = Math.max(c.low, D.low); S.settings.calibration = { at: Date.now(), rows: r.rows, autoPrecisionLowerBound: c.autoPrecisionLowerBound, autoCoverage: c.autoCoverage };
    saveSettings(); rebuildEngine(); fillSettings(); $('st-msg').textContent = 'Calibrated (never looser than the safe defaults).'; $('st-msg').className = 'msg ok'; }, 30); };
  document.querySelectorAll('.tab').forEach(function (b) { b.onclick = function () { adminTab(b.dataset.t); }; });
  $('perm-close').onclick = function () { $('m-perm').classList.remove('on'); }; $('held-close').onclick = function () { $('m-held').classList.remove('on'); };
  ['m-prompt', 'm-search', 'm-perm', 'm-held'].forEach(function (id) { $(id).addEventListener('click', function (e) { if (e.target === $(id) && id !== 'm-prompt') $(id).classList.remove('on'); }); });
  if ('BarcodeDetector' in window) $('c-bar').hidden = false;

  async function init() {
    S.cart = lsGet(skey('qcpos_cart'), []); renderCart(); renderRecent(); ctrlUI();
    await loadProducts(); S.cart = S.cart.filter(function (l) { return S.prods[l.pid]; }); await loadSettings(); await loadProfiles(); flushQ(); renderCart(); dash();
    $('d-start').disabled = !S.settings.enabled || !CAN_POS; if (!CAN_POS) { $('d-warn').textContent = 'You do not have permission to use POS.'; $('d-warn').hidden = false; }
    /* STAFF may not see owner administration entry points */ $('d-admin').hidden = STAFF; $('st-save').disabled = STAFF;
    var q = new URLSearchParams(location.search); if (q.get('screen') === 'admin' && !STAFF) show('admin');
  }
  window.QCPOS = { S: S, addToCart: addToCart, show: show, startScan: startScan, stopScan: stopScan, indexProduct: indexProduct, statusOf: statusOf, calibrateLOO: calibrateLOO, rebuildEngine: rebuildEngine };   // exposed for the test-suite only
  init();
})();
