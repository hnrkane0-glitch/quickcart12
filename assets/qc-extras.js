/* qc-extras.js — merged from qc-idle.js (auto-lock) and qc-money-link.js (Money Hub / QC POS menu entries) to keep the repository under 100 files. */
/* ════════════════════════════════════════════════════════════════════════════
   QUICKCART — AUTO-LOCK                                        file: assets/qc-idle.js
   Shared tills and phones get left open. After a period with no touches/keys the screen locks and the
   password is needed to continue. Nothing is lost: the POS cart / open forms stay exactly as they were.
   • Staff: locks after 15 min by default.  Owners: off by default (turn it on in Settings → Auto-lock).
   • Stored per device in localStorage 'qc_idle_min' (0 = off).
   • Never locks while the device is offline (the offline POS must keep working) – it checks again when back online.
   • Password is checked by the server (rate-limited). Too many wrong tries → wait, or sign out.
   ════════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.QCIdle) return;
  var L = localStorage, last = Date.now(), locked = false, box = null;
  var tok = function () { return L.getItem('qc_token') || ''; };
  var isStaff = function () { return L.getItem('qc_is_staff') === '1'; };
  function minutes() { var v = L.getItem('qc_idle_min'); if (v === null || v === '') return isStaff() ? 15 : 0; var n = +v; return n > 0 ? n : 0; }

  ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'].forEach(function (ev) {
    window.addEventListener(ev, function () { if (!locked) last = Date.now(); }, { passive: true, capture: true });
  });

  function check() {
    var m = minutes();
    if (locked || !m || !tok() || navigator.onLine === false) return;
    if (Date.now() - last >= m * 60000) lock();
  }
  setInterval(check, 10000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
  window.addEventListener('online', check);

  function el(tag, css, txt) { var n = document.createElement(tag); if (css) n.style.cssText = css; if (txt != null) n.textContent = txt; return n; }
  function lock() {
    if (locked) return; locked = true;
    box = el('div', 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center;padding:20px;font-family:system-ui,-apple-system,Segoe UI,sans-serif');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Screen locked');
    var card = el('div', 'background:#fff;color:#111;border-radius:16px;padding:24px;width:100%;max-width:340px;text-align:center');
    card.appendChild(el('div', 'font-size:34px', '\uD83D\uDD12'));
    card.appendChild(el('h2', 'margin:6px 0 4px;font-size:20px', 'Screen locked'));
    card.appendChild(el('p', 'margin:0 0 14px;color:#555;font-size:14px', 'You were away for a while. Enter your password to continue \u2014 your work is exactly where you left it.'));
    var pw = el('input', 'width:100%;padding:12px;border:1px solid #ccc;border-radius:10px;font-size:16px;min-height:44px;box-sizing:border-box'); pw.type = 'password'; pw.placeholder = 'Password'; pw.autocomplete = 'current-password'; pw.id = 'qc-idle-pw';
    var msg = el('div', 'color:#c62828;font-size:13px;font-weight:600;min-height:18px;margin:8px 0 0');
    var go = el('button', 'width:100%;margin-top:8px;padding:13px;border:0;border-radius:10px;background:#111;color:#fff;font-weight:700;font-size:15px;min-height:44px;cursor:pointer', 'Unlock'); go.type = 'button';
    var out = el('button', 'width:100%;margin-top:8px;padding:12px;border:1px solid #ddd;border-radius:10px;background:#fff;color:#111;font-size:14px;min-height:44px;cursor:pointer', 'Sign out instead'); out.type = 'button';
    card.appendChild(pw); card.appendChild(msg); card.appendChild(go); card.appendChild(out); box.appendChild(card); document.body.appendChild(box);
    setTimeout(function () { try { pw.focus(); } catch (e) { } }, 50);
    async function unlock() {
      if (!pw.value) { msg.textContent = 'Enter your password.'; return; }
      go.disabled = true; go.textContent = 'Checking\u2026'; msg.textContent = '';
      try {
        var r = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok() }, body: JSON.stringify({ action: 'verify-password', pass: pw.value }) });
        var j = {}; try { j = await r.json(); } catch (e) { }
        if (r.status === 401 && j.code === 'NO_SESSION') { if (window.QCDB && QCDB.auth) QCDB.auth.expired(j.error); return; }
        if (r.status === 429) msg.textContent = 'Too many tries. Wait a few minutes, or sign out.';
        else if (j.ok) { locked = false; last = Date.now(); box.remove(); box = null; return; }
        else msg.textContent = 'Wrong password.';
      } catch (e) { msg.textContent = 'No connection \u2014 reconnect to unlock.'; }
      go.disabled = false; go.textContent = 'Unlock'; pw.value = ''; try { pw.focus(); } catch (e) { }
    }
    go.onclick = unlock; pw.addEventListener('keydown', function (e) { if (e.key === 'Enter') unlock(); });
    out.onclick = function () { if (window.QCDB && QCDB.auth) QCDB.auth.expired('You were signed out.'); else { L.removeItem('qc_token'); location.href = '/'; } };
  }

  /* Settings → Auto-lock selector (appears in the dashboard's Settings page) */
  function mount() {
    var p = document.getElementById('p-settings'); if (!p || document.getElementById('qc-idle-card')) return;
    var card = el('div', 'margin:0 0 16px;max-width:880px;border:1px solid #e5e5e5;border-radius:12px;padding:14px 16px;background:#fff;color:#111'); card.id = 'qc-idle-card';
    card.appendChild(el('b', 'font-size:14px', '\uD83D\uDD12 Auto-lock'));
    card.appendChild(el('p', 'margin:4px 0 8px;font-size:13px;color:#555', 'Lock this device after it has been idle, so nobody can use a screen you walked away from. Applies to this phone/computer only.'));
    var sel = el('select', 'padding:10px;border:1px solid #ccc;border-radius:8px;font-size:14px;min-height:40px'); sel.id = 'qc-idle-sel';
    [['0', 'Off'], ['5', 'After 5 minutes'], ['10', 'After 10 minutes'], ['15', 'After 15 minutes'], ['30', 'After 30 minutes'], ['60', 'After 1 hour']].forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; sel.appendChild(op); });
    sel.value = String(minutes()); if (sel.value !== String(minutes())) sel.value = '0';
    sel.onchange = function () { L.setItem('qc_idle_min', sel.value); last = Date.now(); };
    card.appendChild(sel);
    var sec = document.getElementById('qs-sec-card'); p.insertBefore(card, sec ? sec.nextSibling : p.firstChild);
  }
  setInterval(mount, 2000);

  window.QCIdle = { lockNow: lock, minutes: minutes, set: function (m) { L.setItem('qc_idle_min', String(+m || 0)); last = Date.now(); } };
})();

/* ── menu entries (dashboard page only) ── */
if (/admin\.html$/.test(location.pathname)) {
/* Adds "Money Hub" to the dashboard menu (desktop sidebar and the phone's Menu sheet use the same list). Safe to run repeatedly. */
(function () {
  'use strict';
  function add() {
    var side = document.querySelector('aside.sidebar'); if (!side || side.querySelector('[data-qc-money]')) return;
    var anchor = null; side.querySelectorAll('.sb').forEach(function (n) { if (/^\s*Invoices\s*$/.test(n.textContent)) anchor = n; });
    if (!anchor) { var all = side.querySelectorAll('.sb'); anchor = all[all.length - 1]; }
    if (!anchor) return;
    var d = document.createElement('div'); d.className = 'sb'; d.setAttribute('data-qc-money', '1'); d.setAttribute('role', 'link'); d.tabIndex = 0;
    d.innerHTML = '<svg viewBox="0 0 24 24" class="qci" aria-hidden="true"><path d="M3 7h18v12H3zM3 11h18M7 15h3"></path></svg> Money Hub <span style="margin-left:6px;font-size:9px;font-weight:800;background:#0a7d33;color:#fff;border-radius:99px;padding:1px 6px;vertical-align:middle">NEW</span>';
    var go = function () { try { (window.qcGo || function (p) { location.href = p; })('/money'); } catch (e) { location.href = '/money'; } };
    d.addEventListener('click', go); d.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    anchor.parentNode.insertBefore(d, anchor.nextSibling);
  }
  function addQC() {
    var side = document.querySelector('aside.sidebar'); if (!side || side.querySelector('[data-qc-qcpos]')) return; var anchor = null;
    side.querySelectorAll('.sb').forEach(function (n) { if (/^\s*POS Terminal/.test(n.textContent)) anchor = n; }); if (!anchor) return;
    var d = document.createElement('div'); d.className = 'sb'; d.setAttribute('data-qc-qcpos', '1'); d.setAttribute('role', 'link'); d.tabIndex = 0;
    d.innerHTML = '<svg viewBox="0 0 24 24" class="qci" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"></path></svg> QC POS <span style="margin-left:6px;font-size:9px;font-weight:800;background:#0a7d33;color:#fff;border-radius:99px;padding:1px 6px;vertical-align:middle">CAMERA</span>';
    var go = function () { try { (window.qcGo || function (p) { location.href = p; })('/qcpos'); } catch (e) { location.href = '/qcpos'; } };
    d.addEventListener('click', go); d.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    anchor.parentNode.insertBefore(d, anchor.nextSibling);
  }
  add(); addQC(); setInterval(function () { add(); addQC(); }, 1500);
})();
}
