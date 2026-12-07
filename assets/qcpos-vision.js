/* ═══════════════════════════════════════════════════════════════════════════════════════════
   QC POS — VISION ENGINE                                              file: assets/qcpos-vision.js
   Runs entirely on the cashier's phone/computer (no camera frame is ever uploaded). No model download needed.

   Pipeline per camera frame:
     1. frame quality gate  – skip blurred or unchanged frames (battery, CPU)
     2. detect              – find individual physical objects: background-colour model (shadow-suppressed) → mask → morphology →
                              connected components → projection-valley splitting of touching items
     3. describe            – 230-dim appearance vector per object: spatial colour histogram (Hellinger) + HOG-lite edge layout + aspect ratio
     4. match               – cosine similarity against the merchant's own product profiles (max over each product's reference samples)
     5. decide              – confidence policy (auto / confirm / manual) from similarity + margin to the runner-up, stricter when the
                              runner-up is a VARIANT of the same product family (e.g. 50cl vs 1L vs Zero)
     6. track               – every physical object gets a tracking id; one add per object, not per frame; short-term re-identification

   What this is NOT: a deep-learning detector. It assumes products are separable from a fairly uniform counter/background and that
   the merchant registered reference images. A neural embedder/detector can be plugged in with setEmbedder()/setDetector() (see bottom);
   none is bundled because none can be downloaded/verified here. Similarity values are NOT probabilities and are never shown as accuracy.
   ═══════════════════════════════════════════════════════════════════════════════════════════ */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.QCVision = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var V = { version: '1.0.0' };
  var clamp = function (x, a, b) { return x < a ? a : (x > b ? b : x); };

  /* ───────────────────────── image helpers (frame = {w,h,data:RGBA}) ───────────────────────── */
  V.resize = function (f, nw, nh) {
    var out = new Uint8ClampedArray(nw * nh * 4), sx = f.w / nw, sy = f.h / nh;
    for (var y = 0; y < nh; y++) {
      var y0 = Math.min(f.h - 1, Math.floor(y * sy)), y1 = Math.max(y0 + 1, Math.min(f.h, Math.floor((y + 1) * sy))), stY = Math.max(1, Math.floor((y1 - y0) / 3));
      for (var x = 0; x < nw; x++) {
        var x0 = Math.min(f.w - 1, Math.floor(x * sx)), x1 = Math.max(x0 + 1, Math.min(f.w, Math.floor((x + 1) * sx))), stX = Math.max(1, Math.floor((x1 - x0) / 3)), r = 0, g = 0, b = 0, n = 0;
        for (var yy = y0; yy < y1; yy += stY) for (var xx = x0; xx < x1; xx += stX) { var i = (yy * f.w + xx) * 4; r += f.data[i]; g += f.data[i + 1]; b += f.data[i + 2]; n++; }
        var o = (y * nw + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
      }
    }
    return { w: nw, h: nh, data: out };
  };
  V.crop = function (f, x, y, w, h) {
    x = clamp(Math.round(x), 0, f.w - 1); y = clamp(Math.round(y), 0, f.h - 1); w = clamp(Math.round(w), 1, f.w - x); h = clamp(Math.round(h), 1, f.h - y);
    var out = new Uint8ClampedArray(w * h * 4);
    for (var j = 0; j < h; j++) for (var i = 0; i < w; i++) { var s = ((y + j) * f.w + x + i) * 4, d = (j * w + i) * 4; out[d] = f.data[s]; out[d + 1] = f.data[s + 1]; out[d + 2] = f.data[s + 2]; out[d + 3] = 255; }
    return { w: w, h: h, data: out };
  };
  /* rotate/scale/light-change a frame (used to synthesise extra reference samples from one photo) */
  V.transform = function (f, o, bg) {
    o = o || {}; var rot = (o.rot || 0) * Math.PI / 180, sc = o.scale || 1, br = o.bright || 1, ct = o.contrast || 1, cast = o.cast || [1, 1, 1];
    var out = new Uint8ClampedArray(f.w * f.h * 4), cx = f.w / 2, cy = f.h / 2, c = Math.cos(rot), s = Math.sin(rot), fill = bg || { r: 255, g: 255, b: 255 };
    for (var y = 0; y < f.h; y++) for (var x = 0; x < f.w; x++) {
      var dx = (x - cx) / sc, dy = (y - cy) / sc, sx = Math.round(c * dx + s * dy + cx), sy = Math.round(-s * dx + c * dy + cy), d = (y * f.w + x) * 4, r, g, b;
      if (sx < 0 || sy < 0 || sx >= f.w || sy >= f.h) { r = fill.r; g = fill.g; b = fill.b; } else { var i = (sy * f.w + sx) * 4; r = f.data[i]; g = f.data[i + 1]; b = f.data[i + 2]; }
      out[d] = ((r - 128) * ct + 128) * br * cast[0]; out[d + 1] = ((g - 128) * ct + 128) * br * cast[1]; out[d + 2] = ((b - 128) * ct + 128) * br * cast[2]; out[d + 3] = 255;
    }
    return { w: f.w, h: f.h, data: out };
  };
  /* sharpness = variance of the Laplacian on a small grey copy. Low = motion blur / out of focus. */
  V.blurScore = function (f) {
    var g = new Float32Array(f.w * f.h); for (var i = 0, n = f.w * f.h; i < n; i++) g[i] = 0.299 * f.data[i * 4] + 0.587 * f.data[i * 4 + 1] + 0.114 * f.data[i * 4 + 2];
    var sum = 0, sum2 = 0, cnt = 0;
    for (var y = 1; y < f.h - 1; y++) for (var x = 1; x < f.w - 1; x++) { var k = y * f.w + x, l = 4 * g[k] - g[k - 1] - g[k + 1] - g[k - f.w] - g[k + f.w]; sum += l; sum2 += l * l; cnt++; }
    var m = sum / cnt; return sum2 / cnt - m * m;
  };
  /* mean absolute difference between two small frames of the same size (0..255): identical/unchanged frame detection */
  V.frameDiff = function (a, b) { if (!a || !b || a.w !== b.w || a.h !== b.h) return 255; var s = 0, n = a.w * a.h; for (var i = 0; i < n; i++) s += Math.abs(a.data[i * 4] - b.data[i * 4]) + Math.abs(a.data[i * 4 + 1] - b.data[i * 4 + 1]) + Math.abs(a.data[i * 4 + 2] - b.data[i * 4 + 2]); return s / (n * 3); };

  /* ───────────────────────────── 1. DETECTION ───────────────────────────── */
  V.estimateBackground = function (f) {
    var hist = new Uint32Array(4096), n = f.w * f.h, i;
    for (i = 0; i < n; i++) hist[((f.data[i * 4] >> 4) << 8) | ((f.data[i * 4 + 1] >> 4) << 4) | (f.data[i * 4 + 2] >> 4)]++;
    var best = -1, bs = -1;
    for (var q = 0; q < 4096; q++) { if (!hist[q]) continue; var r0 = q >> 8, g0 = (q >> 4) & 15, b0 = q & 15, s = 0;
      for (var a = -1; a <= 1; a++) for (var b = -1; b <= 1; b++) for (var c = -1; c <= 1; c++) { var rr = r0 + a, gg = g0 + b, bb = b0 + c; if (rr < 0 || gg < 0 || bb < 0 || rr > 15 || gg > 15 || bb > 15) continue; s += hist[(rr << 8) | (gg << 4) | bb]; }
      if (s > bs) { bs = s; best = q; } }
    var br = (best >> 8) * 16 + 8, bg = ((best >> 4) & 15) * 16 + 8, bb2 = (best & 15) * 16 + 8, sr = 0, sg = 0, sb = 0, cn = 0;
    for (i = 0; i < n; i++) { var r = f.data[i * 4], g = f.data[i * 4 + 1], b = f.data[i * 4 + 2]; if (Math.abs(r - br) < 28 && Math.abs(g - bg) < 28 && Math.abs(b - bb2) < 28) { sr += r; sg += g; sb += b; cn++; } }
    return cn ? { r: sr / cn, g: sg / cn, b: sb / cn, share: cn / n } : { r: br, g: bg, b: bb2, share: 0 };
  };
  function distMap(f, bg) {
    var n = f.w * f.h, d = new Float32Array(n), bl = (bg.r + bg.g + bg.b) / 3, bsum = bg.r + bg.g + bg.b + 1;
    for (var i = 0; i < n; i++) {
      var r = f.data[i * 4], g = f.data[i * 4 + 1], b = f.data[i * 4 + 2], dr = r - bg.r, dg = g - bg.g, db = b - bg.b, dist = Math.sqrt(dr * dr + dg * dg + db * db), l = (r + g + b) / 3;
      if (l < bl && l > 0.35 * bl) { var s = r + g + b + 1; if (Math.abs(r / s - bg.r / bsum) + Math.abs(g / s - bg.g / bsum) < 0.05) dist *= 0.25; }   // a shadow of an object is not the object
      d[i] = dist;
    }
    return d;
  }
  function otsu(d) {
    var h = new Float64Array(256), n = d.length, i; for (i = 0; i < n; i++) h[Math.min(255, d[i] | 0)]++;
    var sum = 0; for (i = 0; i < 256; i++) sum += i * h[i];
    var wB = 0, sB = 0, mx = 0, th = 40;
    for (i = 0; i < 256; i++) { wB += h[i]; if (!wB) continue; var wF = n - wB; if (!wF) break; sB += i * h[i]; var mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > mx) { mx = v; th = i; } }
    return th;
  }
  function morph(m, w, h, erode) {
    var o = new Uint8Array(m.length);
    for (var y = 1; y < h - 1; y++) for (var x = 1; x < w - 1; x++) {
      var k = y * w + x, s = m[k] + m[k - 1] + m[k + 1] + m[k - w] + m[k + w] + m[k - w - 1] + m[k - w + 1] + m[k + w - 1] + m[k + w + 1];
      o[k] = erode ? (s === 9 ? 1 : 0) : (s > 0 ? 1 : 0);
    }
    return o;
  }
  function components(m, w, h) {
    var lab = new Int32Array(m.length), comps = [], id = 0, st = new Int32Array(m.length);
    for (var s0 = 0; s0 < m.length; s0++) {
      if (!m[s0] || lab[s0]) continue; id++; var sp = 0, minx = w, miny = h, maxx = 0, maxy = 0, area = 0; st[sp++] = s0; lab[s0] = id;
      while (sp) { var k = st[--sp], x = k % w, y = (k / w) | 0; area++; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
        if (x > 0 && m[k - 1] && !lab[k - 1]) { lab[k - 1] = id; st[sp++] = k - 1; } if (x < w - 1 && m[k + 1] && !lab[k + 1]) { lab[k + 1] = id; st[sp++] = k + 1; }
        if (y > 0 && m[k - w] && !lab[k - w]) { lab[k - w] = id; st[sp++] = k - w; } if (y < h - 1 && m[k + w] && !lab[k + w]) { lab[k + w] = id; st[sp++] = k + w; } }
      comps.push({ minx: minx, miny: miny, maxx: maxx, maxy: maxy, area: area });
    }
    return comps;
  }
  function tight(m, w, b) { var minx = 1e9, miny = 1e9, maxx = -1, maxy = -1, a = 0; for (var y = b.miny; y <= b.maxy; y++) for (var x = b.minx; x <= b.maxx; x++) if (m[y * w + x]) { a++; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; } return a ? { minx: minx, miny: miny, maxx: maxx, maxy: maxy, area: a } : null; }
  /* touching products form one blob: split where the mask profile has a deep valley between two substantial peaks */
  function split(m, w, b, depth) {
    if (depth > 2) return [b]; var bw = b.maxx - b.minx + 1, bh = b.maxy - b.miny + 1, best = null;
    [0, 1].forEach(function (dir) {
      var len = dir ? bh : bw, prof = new Float32Array(len), x, y;
      for (y = b.miny; y <= b.maxy; y++) for (x = b.minx; x <= b.maxx; x++) if (m[y * w + x]) prof[dir ? y - b.miny : x - b.minx]++;
      var sm = new Float32Array(len); for (var i = 0; i < len; i++) sm[i] = ((prof[i - 1] || prof[i]) + prof[i] + (prof[i + 1] || prof[i])) / 3;
      var lo = Math.max(3, Math.floor(len * 0.2)), hi = len - lo, mx = Math.max.apply(null, sm);
      for (var k = lo; k < hi; k++) { var pl = 0, pr = 0, j; for (j = 0; j < k; j++) if (sm[j] > pl) pl = sm[j]; for (j = k + 1; j < len; j++) if (sm[j] > pr) pr = sm[j];
        var peak = Math.min(pl, pr); if (peak < 0.3 * mx || peak < 4) continue; var ratio = sm[k] / peak; if (ratio < 0.4 && (!best || ratio < best.ratio)) best = { dir: dir, at: k, ratio: ratio }; }
    });
    if (!best) return [b];
    var A = best.dir ? { minx: b.minx, maxx: b.maxx, miny: b.miny, maxy: b.miny + best.at - 1 } : { minx: b.minx, maxx: b.minx + best.at - 1, miny: b.miny, maxy: b.maxy };
    var B = best.dir ? { minx: b.minx, maxx: b.maxx, miny: b.miny + best.at + 1, maxy: b.maxy } : { minx: b.minx + best.at + 1, maxx: b.maxx, miny: b.miny, maxy: b.maxy };
    var out = []; [A, B].forEach(function (p) { var t = tight(m, w, p); if (t) out = out.concat(split(m, w, t, depth + 1)); }); return out.length ? out : [b];
  }
  /* detect(frame) → { boxes:[{x,y,w,h (0..1), area, fill}], bg } ; frame should be small (≈160×120) */
  V.detect = function (f, opt) {
    opt = opt || {}; var bg = opt.bg || V.estimateBackground(f), d = distMap(f, bg), thr = clamp(opt.thr || otsu(d) * 0.5, 24, 44)   /* Otsu is pulled up by the strongest objects; half of it keeps pale/low-contrast items (white milk on a light counter) */, w = f.w, h = f.h, m = new Uint8Array(w * h);
    for (var i = 0; i < m.length; i++) m[i] = d[i] > thr ? 1 : 0;
    m = morph(morph(m, w, h, true), w, h, false);            // open: remove speckle
    m = morph(morph(m, w, h, false), w, h, true);            // close: fill label holes
    var minA = (opt.minArea || 0.005) * w * h, maxA = (opt.maxArea || 0.85) * w * h, out = [], comps = components(m, w, h).filter(function (c) { return c.area >= minA * 0.15; });
    comps.forEach(function (c) { c.w0 = c.maxx - c.minx + 1; c.h0 = c.maxy - c.miny + 1; });
    /* A label (or lid) the colour of the counter cuts one product into two blobs. Merge blobs that sit end-to-end with a small gap and overlap
       strongly across the other axis, and fill the gap in the mask so the touching-products splitter does not cut them apart again.
       Gaps are judged against the ORIGINAL pieces' sizes (never a merged blob's, or a row of neighbours chains into one), and side-by-side
       merges are much stricter than top/bottom ones because labels wrap horizontally. */
    for (var pass = 0; pass < 3; pass++) { var merged = false;
      outer: for (var a = 0; a < comps.length; a++) for (var b = a + 1; b < comps.length; b++) { var A = comps[a], B = comps[b], aw = A.maxx - A.minx + 1, bw2 = B.maxx - B.minx + 1, ah = A.maxy - A.miny + 1, bh2 = B.maxy - B.miny + 1;
        var ox = Math.min(A.maxx, B.maxx) - Math.max(A.minx, B.minx) + 1, oy = Math.min(A.maxy, B.maxy) - Math.max(A.miny, B.miny) + 1, vgap = Math.max(A.miny, B.miny) - Math.min(A.maxy, B.maxy) - 1, hgap = Math.max(A.minx, B.minx) - Math.min(A.maxx, B.maxx) - 1, fx0, fx1, fy0, fy1, ok = false;
        if (ox > 0.7 * Math.min(aw, bw2) && vgap >= 0 && vgap <= 0.45 * Math.max(A.h0, B.h0) && Math.abs(aw - bw2) <= 0.5 * Math.max(aw, bw2)) { ok = true; fx0 = Math.max(A.minx, B.minx); fx1 = Math.min(A.maxx, B.maxx); fy0 = Math.min(A.maxy, B.maxy) + 1; fy1 = Math.max(A.miny, B.miny) - 1; }
        else if (oy > 0.8 * Math.min(ah, bh2) && hgap >= 0 && hgap <= 0.12 * Math.max(A.w0, B.w0) && Math.min(A.w0, B.w0) < 0.5 * Math.max(A.w0, B.w0)) { ok = true; fy0 = Math.max(A.miny, B.miny); fy1 = Math.min(A.maxy, B.maxy); fx0 = Math.min(A.maxx, B.maxx) + 1; fx1 = Math.max(A.minx, B.minx) - 1; }
        if (!ok) continue;
        for (var yy = fy0; yy <= fy1; yy++) for (var xx = fx0; xx <= fx1; xx++) m[yy * w + xx] = 1;
        comps[a] = { minx: Math.min(A.minx, B.minx), miny: Math.min(A.miny, B.miny), maxx: Math.max(A.maxx, B.maxx), maxy: Math.max(A.maxy, B.maxy), area: A.area + B.area + Math.max(0, (fx1 - fx0 + 1) * (fy1 - fy0 + 1)), w0: Math.max(A.w0, B.w0), h0: Math.max(A.h0, B.h0) };
        comps.splice(b, 1); merged = true; break outer; }
      if (!merged) break; }
    comps.forEach(function (c) {
      if (c.area < minA * 0.5) return; var bs = (c.area > minA * 4) ? split(m, w, c, 0) : [c];
      bs.forEach(function (b) { var bw = b.maxx - b.minx + 1, bh = b.maxy - b.miny + 1, ar = bw * bh; if (b.area < minA || b.area > maxA) return; var asp = bh / bw; if (asp < 0.12 || asp > 8) return;
        out.push({ x: b.minx / w, y: b.miny / h, w: bw / w, h: bh / h, area: b.area / (w * h), fill: b.area / ar }); });
    });
    return { boxes: out, bg: bg, thr: thr };
  };

  /* ───────────────────────────── 2. DESCRIPTOR ───────────────────────────── */
  var WC = Math.sqrt(0.5), WH = Math.sqrt(0.35), WS = Math.sqrt(0.15);
  function l2(v) { var s = 0, i; for (i = 0; i < v.length; i++) s += v[i] * v[i]; s = Math.sqrt(s) || 1; for (i = 0; i < v.length; i++) v[i] /= s; return v; }
  function hsv(r, g, b) { r /= 255; g /= 255; b /= 255; var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0; if (d) { if (mx === r) h = ((g - b) / d + 6) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h /= 6; } return [h, mx ? d / mx : 0, mx]; }
  V.describe = function (f, box, bg) {
    var px = box.x * f.w, py = box.y * f.h, pw = Math.max(8, box.w * f.w), ph = Math.max(8, box.h * f.h), c = V.crop(f, px, py, pw, ph), S = V.resize(c, 40, 40), G = V.resize(c, 32, 32), i, x, y;
    var fgw = function (img, k) { if (!bg) return 1; var dr = img.data[k] - bg.r, dg = img.data[k + 1] - bg.g, db = img.data[k + 2] - bg.b; return Math.sqrt(dr * dr + dg * dg + db * db) > 34 ? 1 : 0.12; };
    // colour: 2×2 spatial cells + global, 19 bins each (12 hue | 4 value-of-grey | 3 saturation), Hellinger-normalised
    var cell = [new Float32Array(19), new Float32Array(19), new Float32Array(19), new Float32Array(19)], glob = new Float32Array(19);
    for (y = 0; y < 40; y++) for (x = 0; x < 40; x++) { var k = (y * 40 + x) * 4, w = fgw(S, k), hv = hsv(S.data[k], S.data[k + 1], S.data[k + 2]), ci = (y >= 20 ? 2 : 0) + (x >= 20 ? 1 : 0), cv = cell[ci];
      if (hv[1] < 0.22) { var vb = 12 + Math.min(3, (hv[2] * 4) | 0); cv[vb] += w; glob[vb] += w; } else { var hb = Math.min(11, (hv[0] * 12) | 0); cv[hb] += w; glob[hb] += w; }
      var sb = 16 + Math.min(2, (hv[1] * 3) | 0); cv[sb] += w; glob[sb] += w; }
    var col = []; [cell[0], cell[1], cell[2], cell[3], glob].forEach(function (v) { var s = 0, j; for (j = 0; j < 19; j++) s += v[j]; s = s || 1; for (j = 0; j < 19; j++) col.push(Math.sqrt(v[j] / s)); });
    l2(col);
    // edge layout: 4×4 cells × 8 unsigned orientations
    var gr = new Float32Array(32 * 32); for (i = 0; i < 1024; i++) gr[i] = 0.299 * G.data[i * 4] + 0.587 * G.data[i * 4 + 1] + 0.114 * G.data[i * 4 + 2];
    var hog = new Float32Array(128);
    for (y = 1; y < 31; y++) for (x = 1; x < 31; x++) { var gx = gr[y * 32 + x + 1] - gr[y * 32 + x - 1], gy = gr[(y + 1) * 32 + x] - gr[(y - 1) * 32 + x], mg = Math.sqrt(gx * gx + gy * gy); if (mg < 1) continue; var an = Math.atan2(gy, gx); if (an < 0) an += Math.PI; if (an >= Math.PI) an -= Math.PI; var ob = Math.min(7, (an / Math.PI * 8) | 0), cy = (y >> 3), cx = (x >> 3), wgt = fgw(G, (y * 32 + x) * 4); hog[(cy * 4 + cx) * 8 + ob] += mg * wgt; }
    for (var cc = 0; cc < 16; cc++) { var s2 = 0, j2; for (j2 = 0; j2 < 8; j2++) s2 += hog[cc * 8 + j2] * hog[cc * 8 + j2]; s2 = Math.sqrt(s2) || 1; for (j2 = 0; j2 < 8; j2++) hog[cc * 8 + j2] /= s2; }
    var hg = l2(Array.prototype.slice.call(hog));
    // shape: soft-binned log aspect ratio (height/width of the object in pixels)
    var la = Math.log(ph / pw), cs = [-1.4, -0.9, -0.45, 0, 0.45, 0.9, 1.4], sh = cs.map(function (c0) { return Math.exp(-(la - c0) * (la - c0) / (2 * 0.3 * 0.3)); }); l2(sh);
    var out = new Float32Array(col.length + hg.length + sh.length), o = 0; col.forEach(function (v) { out[o++] = v * WC; }); hg.forEach(function (v) { out[o++] = v * WH; }); sh.forEach(function (v) { out[o++] = v * WS; });
    return out;
  };
  V.dot = function (a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  V.pack = function (vec) { var s = '', i; for (i = 0; i < vec.length; i++) s += String.fromCharCode((Math.round(clamp(vec[i], -1, 1) * 127) + 128) & 255); return (typeof btoa === 'function') ? btoa(s) : Buffer.from(s, 'binary').toString('base64'); };
  V.unpack = function (b64) { var s = (typeof atob === 'function') ? atob(b64) : Buffer.from(b64, 'base64').toString('binary'), v = new Float32Array(s.length); for (var i = 0; i < s.length; i++) v[i] = (s.charCodeAt(i) - 128) / 127; return v; };

  /* ───────────────────────────── 3. PRODUCT NAMES → FAMILY / VARIANT ───────────────────────────── */
  var VARW = ['zero', 'diet', 'light', 'lite', 'sugar free', 'vanilla', 'chocolate', 'choco', 'strawberry', 'orange', 'original', 'mini', 'family', 'large', 'small', 'classic', 'lemon', 'mango', 'pineapple'];
  V.family = function (name) {
    var n = String(name || '').toLowerCase().replace(/[()\[\],]/g, ' '), size = '';
    n = n.replace(/(\d+(?:\.\d+)?)\s*(cl|ml|ltrs?|litres?|liters?|l|kg|gm|g|oz)\b/g, function (m, a, u) { u = u.replace(/^(ltrs?|litres?|liters?)$/, 'l').replace('gm', 'g'); if (!size) size = a + u; return ' '; });
    var variant = []; VARW.forEach(function (w) { var re = new RegExp('\\b' + w + '\\b', 'g'); if (re.test(n)) { variant.push(w); n = n.replace(re, ' '); } });
    n = n.replace(/\bx\s*\d+\b|\b\d+\s*(pack|pcs|pieces)\b/g, ' ').replace(/\s+/g, ' ').trim();
    return { family: n || String(name || '').toLowerCase(), size: size, variant: variant.join(' ') };
  };

  /* ───────────────────────────── 4. MATCH + DECIDE ───────────────────────────── */
  /* profiles: [{id, samples:[Float32Array]}] → ranked products. score = best sample similarity (any registered view may match). */
  V.match = function (vec, profiles) {
    var rows = [];
    for (var p = 0; p < profiles.length; p++) { var best = -1, sm = profiles[p].samples; for (var s = 0; s < sm.length; s++) { var d = V.dot(vec, sm[s]); if (d > best) best = d; } if (best > -1) rows.push({ id: profiles[p].id, score: best }); }
    rows.sort(function (a, b) { return b.score - a.score; });
    return { ranked: rows, best: rows[0] || null, second: rows[1] || null, margin: rows.length > 1 ? rows[0].score - rows[1].score : (rows[0] ? rows[0].score : 0) };
  };
  /* Subtract the catalogue's average appearance before comparing (all packs share colours/edges; centring removes that shared part, so
     "same product" and "just another pack" separate much more clearly). prepare() is computed once when profiles load. */
  V.prepare = function (profiles) {
    var n = 0, mu = null, i, j; profiles.forEach(function (p) { p.samples.forEach(function (v) { if (!mu) mu = new Float32Array(v.length); for (i = 0; i < v.length; i++) mu[i] += v[i]; n++; }); });
    if (!n) return { center: null, profiles: profiles }; for (i = 0; i < mu.length; i++) mu[i] /= n;
    var cen = function (v) { var o = new Float32Array(v.length); for (var k = 0; k < v.length; k++) o[k] = v[k] - mu[k]; return l2(o); };
    return { center: mu, centerVec: cen, profiles: profiles.map(function (p) { return { id: p.id, samples: p.samples.map(cen) }; }) };
  };
  V.matchPrepared = function (vec, prep) { return V.match(prep.centerVec ? prep.centerVec(vec) : vec, prep.profiles); };
  V.DEFAULT_POLICY = { high: 0.70, margin: 0.10, variantMargin: 0.20, low: 0.45 };   // starting point only: calibrate on your own catalogue
  /* auto: strong similarity AND clearly ahead of the runner-up (further ahead if the runner-up is a variant of the same product);
     confirm: plausible but not safe to add silently; manual: nothing in the catalogue resembles it. */
  V.decide = function (m, th, famOf) {
    th = th || V.DEFAULT_POLICY; if (!m || !m.best) return { action: 'manual', reason: 'no-profile' };
    var sameFam = !!(m.second && famOf && famOf(m.best.id) && famOf(m.best.id) === famOf(m.second.id)), need = sameFam ? th.variantMargin : th.margin;
    if (m.best.score >= th.high && m.margin >= need) return { action: 'auto', variantConflict: sameFam };
    if (m.best.score >= th.low) return { action: 'confirm', variantConflict: sameFam, reason: m.best.score < th.high ? 'similarity-below-auto' : 'too-close-to-runner-up' };
    return { action: 'manual', reason: 'low-similarity' };
  };
  /* Optional label evidence: tokens read from the package (OCR) nudge candidates that share size/variant words and demote variants that contradict them.
     Only used when an OCR source exists (Chrome Android TextDetector, or a plugged-in engine). */
  V.ocrAdjust = function (ranked, tokens, nameOf) {
    if (!tokens || !tokens.length) return ranked; var T = tokens.map(function (t) { return String(t).toLowerCase().replace(/\s+/g, ''); }).join(' ');
    var out = ranked.map(function (r) { var f = V.family(nameOf(r.id)), adj = 0; if (f.size && T.indexOf(f.size.replace(/\s+/g, '')) > -1) adj += 0.06; if (f.variant) { f.variant.split(' ').forEach(function (w) { if (T.indexOf(w) > -1) adj += 0.06; }); }
      ranked.forEach(function (o) { if (o.id !== r.id) { var fo = V.family(nameOf(o.id)); if (fo.family === f.family && fo.variant && fo.variant !== f.variant) fo.variant.split(' ').forEach(function (w) { if (T.indexOf(w) > -1 && f.variant.indexOf(w) < 0) adj -= 0.08; }); } });
      return { id: r.id, score: r.score + adj }; });
    out.sort(function (a, b) { return b.score - a.score; }); return out;
  };
  /* Choose thresholds from labelled validation rows [{score, margin, sameFam, correct}] so that AUTO additions reach the target precision
     with as much coverage as possible. Returns the policy plus what it achieved ON THAT DATA (not a promise for live trading). */
  /* Wilson score lower bound (95%): "how bad could the true auto-precision plausibly be given only n examples?" */
  function wilsonLB(ok, n) { if (!n) return 0; var z = 1.96, p = ok / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)); return (c - m) / d; }
  V.wilsonLB = wilsonLB;
  /* Choose thresholds from labelled validation rows [{score, margin, sameFam, correct}]. A candidate must have at least 30 auto rows and its
     Wilson LOWER BOUND on auto-precision must reach `target` (so a lucky small sample cannot pass); among those, most coverage wins.
     The winner is then padded (+0.02 score, ×1.25 margins) because thresholds tuned on one sample are always a little optimistic.
     The returned numbers describe what happened ON THAT DATA — not a promise for live trading. */
  V.calibrate = function (rows, target) {
    target = target || 0.95; if (!rows || rows.length < 40) return null; var best = null, i, hs = [];
    for (i = 0.3; i <= 0.95; i += 0.01) hs.push(+i.toFixed(2));
    var ms = [0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.12, 0.15, 0.2], vms = [0.04, 0.08, 0.12, 0.16, 0.2, 0.25, 0.3, 0.4];
    hs.forEach(function (h) { ms.forEach(function (m) { vms.forEach(function (vm) { if (vm < m) return; var auto = 0, ok = 0; rows.forEach(function (r) { if (r.score >= h && r.margin >= (r.sameFam ? vm : m)) { auto++; if (r.correct) ok++; } });
      if (auto < 30) return; var lb = wilsonLB(ok, auto), cov = auto / rows.length; if (lb >= target && (!best || cov > best.cov)) best = { high: h, margin: m, variantMargin: vm, prec: ok / auto, lb: lb, cov: cov, auto: auto }; }); }); });
    if (!best) return null;
    var cs = rows.filter(function (r) { return r.correct; }).map(function (r) { return r.score; }).sort(function (a, b) { return a - b; }), low = cs.length ? cs[Math.floor(cs.length * 0.05)] : 0.4;
    var pol = { high: +(best.high + 0.02).toFixed(2), margin: +(best.margin * 1.25).toFixed(3), variantMargin: +(best.variantMargin * 1.25).toFixed(3) }; pol.low = +Math.min(low, pol.high - 0.1).toFixed(2);
    pol.observedAutoPrecision = best.prec; pol.autoPrecisionLowerBound = best.lb; pol.autoCoverage = best.cov; pol.autoRows = best.auto; pol.n = rows.length; pol.target = target; return pol;
  };

  /* ───────────────────────────── 5. INDEXING (reference photo → samples) ───────────────────────────── */
  /* One reference photo becomes several samples (small rotations, lighting changes) so a single photo already tolerates a tilted pack or a
     dim shop. New products are just added to the profile list: nothing is retrained. */
  V.indexImage = function (frame) {
    var small = frame.w > 320 ? V.resize(frame, 320, Math.round(frame.h * 320 / frame.w)) : frame, bg = V.estimateBackground(small), samples = [];
    var pick = function (fr, b) { var det = V.detect(fr, { bg: b, minArea: 0.01 }).boxes; if (!det.length) return { x: 0.04, y: 0.04, w: 0.92, h: 0.92 }; var x0 = 1, y0 = 1, x1 = 0, y1 = 0, a = 0; det.forEach(function (q) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x + q.w); y1 = Math.max(y1, q.y + q.h); a += q.area; }); return a >= 0.03 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0, area: a } : { x: 0.04, y: 0.04, w: 0.92, h: 0.92 }; };
    var box = pick(small, bg); samples.push(V.describe(small, box, bg));
    [{ rot: -10 }, { rot: 10 }, { bright: 0.8 }, { bright: 1.2, contrast: 0.9 }, { scale: 0.9, rot: 6 }, { cast: [1.08, 1, 0.9] }, { cast: [0.92, 1, 1.1] }].forEach(function (o) {
      var t = V.transform(small, o, bg), tb = pick(t, bg); samples.push(V.describe(t, tb, bg)); });
    return { samples: samples, box: box };
  };

  /* ───────────────────────────── 6. TRACKER (one add per physical object) ───────────────────────────── */
  function iou(a, b) { var x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h), i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1); return i / (a.w * a.h + b.w * b.h - i || 1); }
  var cen = function (b) { return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
  /* Tracker options: minFrames (frames before a decision), maxMiss (frames an object may vanish and still be the same track),
     reidMs (how long a vanished, already-counted object is remembered), reidSim (appearance needed to treat a reappearance as the same item),
     reidDist (max jump, in frame fractions, to relink silently; larger jumps ask the cashier). */
  V.Tracker = function (cfg) {
    var C = Object.assign({ minFrames: 3, maxFrames: 12, maxMiss: 6, reidMs: 6000, reidSim: 0.86, reidDist: 0.3, gate: 0.22, appGate: 0.7 }, cfg || {});
    var tracks = [], grave = [], nextId = 1, th = V.DEFAULT_POLICY, famOf = null;
    this.configure = function (policy, fam) { if (policy) th = policy; if (fam) famOf = fam; };
    this.cfg = C;
    this.reset = function () { tracks = []; grave = []; nextId = 1; };
    /* Scanning paused / interrupted: everything already counted is remembered as 'recently seen' (so it relinks to itself on resume instead of being added again) and live tracks are dropped. */
    this.suspend = function (t) { tracks.forEach(function (tr) { if (tr.counted && tr.pid) grave.push({ id: tr.id, pid: tr.pid, vec: tr.vec, box: tr.box, t: t, used: false }); }); tracks = []; };
    this.forget = function (pid) { grave = grave.filter(function (e) { return e.pid !== pid; }); tracks.forEach(function (t) { if (t.pid === pid) { t.counted = false; t.decided = null; t.hits = Math.min(t.hits, 1); t.hist = []; } }); };
    this.pendingLike = function (vec, minSim) { if (!vec) return []; return tracks.filter(function (x) { return !x.counted && x.decided && x.decided !== 'resolved' && x.decided !== 'relinked' && V.dot(x.vec, vec) >= minSim; }); };
    this.tracks = function () { return tracks; };
    /* dets: [{box, vec, ranked?}] ; profiles for matching are supplied by the caller through dets[i].match (already matched) */
    this.update = function (dets, t) {
      var events = [], used = {}, assign = {}, pairs = [], ti, di;
      for (ti = 0; ti < tracks.length; ti++) for (di = 0; di < dets.length; di++) {
        var tr = tracks[ti], d = dets[di], io = iou(tr.box, d.box), c1 = cen(tr.box), c2 = cen(d.box), cd = Math.hypot(c1.x - c2.x, c1.y - c2.y), app = tr.vec ? V.dot(d.vec, tr.vec) : 1;
        if ((io > 0.05 || cd < C.gate) && app >= C.appGate) pairs.push({ ti: ti, di: di, cost: (1 - io) * 0.4 + cd * 0.8 + (1 - app) * 1.0 });
      }
      pairs.sort(function (a, b) { return a.cost - b.cost; });
      pairs.forEach(function (p) { if (used['t' + p.ti] || used['d' + p.di]) return; used['t' + p.ti] = used['d' + p.di] = 1; assign[p.di] = p.ti; });
      tracks.forEach(function (tr, i) { if (!used['t' + i]) { tr.missed++; } });
      dets.forEach(function (d, i) {
        if (assign[i] !== undefined) { var tr = tracks[assign[i]], c0 = cen(tr.box), c1 = cen(d.box); tr.vx = c1.x - c0.x; tr.vy = c1.y - c0.y; tr.box = d.box; tr.missed = 0; tr.lastT = t; tr.frames++;
          /* position is always followed; appearance is only learned from GOOD views: not cut by the frame edge, not motion-blurred */
          if (d.sharp != null) tr.sharpMax = Math.max((tr.sharpMax || 0) * 0.98, d.sharp);
          var good = !d.partial && !(d.sharp != null && tr.sharpMax && d.sharp < 0.4 * tr.sharpMax);
          if (good) { tr.hits++; var nv = new Float32Array(tr.vec.length); for (var k = 0; k < nv.length; k++) nv[k] = (tr.hits <= 2 ? 0.3 : 0.7) * tr.vec[k] + (tr.hits <= 2 ? 0.7 : 0.3) * d.vec[k]; tr.vec = l2(nv); tr.hist.push(d.match && d.match.best ? d.match.best.id : null); if (tr.hist.length > 10) tr.hist.shift(); tr.last = d; }
          return; }
        for (var q = 0; q < tracks.length; q++) if (iou(tracks[q].box, d.box) > 0.5) return;   // second box on the same object: ignore
        tracks.push({ id: nextId++, box: d.box, vec: d.vec, hits: d.partial ? 0 : 1, frames: 1, sharpMax: d.sharp || 0, missed: 0, born: t, lastT: t, vx: 0, vy: 0, hist: d.partial ? [] : [d.match && d.match.best ? d.match.best.id : null], decided: null, pid: null, counted: false, last: d });
      });
      // decisions
      tracks.forEach(function (tr) {
        if (!tr.decided && !tr.partialWarned && tr.hits === 0 && tr.frames >= 20) { tr.partialWarned = true; events.push({ type: 'partial', trackId: tr.id, box: tr.box }); }   // cut off by the frame edge for ~1.5 s: ask to move it fully into view
        if (tr.decided || tr.missed > 0 || !tr.last) return; if (tr.hits < C.minFrames && !(tr.frames >= C.maxFrames * 2 && tr.hits >= 1)) return;
        var mode = {}, n = 0, mp = null, mc = 0; tr.hist.forEach(function (p) { if (p) { mode[p] = (mode[p] || 0) + 1; n++; if (mode[p] > mc) { mc = mode[p]; mp = p; } } });
        var stable = n >= Math.min(tr.hist.length, 3) && mc / Math.max(1, tr.hist.length) >= 0.6;
        if (!stable && tr.hits < C.maxFrames && tr.frames < C.maxFrames * 2) return;
        var m = tr.last.matchFn ? tr.last.matchFn(tr.vec) : tr.last.match, dc = V.decide(m, th, famOf);
        if (!stable && dc.action === 'auto') dc = { action: 'confirm', reason: 'unstable-label', variantConflict: dc.variantConflict };
        tr.decided = dc.action; tr.pid = m && m.best ? m.best.id : null; tr.m = m; tr.dc = dc;
        var cands = m && m.ranked ? m.ranked.slice(0, 3) : [];
        /* Was this very object (or an identical-looking one) counted a moment ago and then left the view? */
        var g = null; grave.forEach(function (e) { if (!e.used && t - e.t <= C.reidMs) { var sm = V.dot(e.vec, tr.vec); if (sm >= C.reidSim && (!g || sm > g.s)) g = { e: e, s: sm }; } });
        if (g) { var cc = cen(tr.box), gc = cen(g.e.box), jump = Math.hypot(cc.x - gc.x, cc.y - gc.y);
          if (jump <= C.reidDist) { g.e.used = true; tr.counted = true; tr.pid = g.e.pid; tr.relinked = g.e.id; tr.decided = 'relinked'; events.push({ type: 'reid', trackId: tr.id, pid: g.e.pid, from: g.e.id }); return; }
          tr.decided = 'reid-ask'; tr.graveRef = g.e; events.push({ type: 'reid-ask', trackId: tr.id, pid: g.e.pid, candidates: cands, box: tr.box }); return; }
        if (dc.action === 'auto') { tr.counted = true; events.push({ type: 'add', trackId: tr.id, pid: tr.pid, decision: dc, candidates: cands, box: tr.box, score: m.best.score, margin: m.margin }); }
        else if (dc.action === 'confirm') events.push({ type: 'confirm', trackId: tr.id, pid: tr.pid, candidates: cands, box: tr.box, decision: dc });
        else events.push({ type: 'manual', trackId: tr.id, box: tr.box, candidates: cands, decision: dc });
      });
      // retire tracks that have been missing too long; counted ones are remembered for re-identification
      tracks = tracks.filter(function (tr) { if (tr.missed > C.maxMiss) { if (tr.counted && tr.pid) grave.push({ id: tr.id, pid: tr.pid, vec: tr.vec, box: tr.box, t: tr.lastT, used: false }); return false; } return true; });
      grave = grave.filter(function (e) { return !e.used && t - e.t <= C.reidMs; });
      return events;
    };
    /* the cashier answered a prompt: counts that object (pid) or discards it (null) */
    this.resolve = function (trackId, pid, same) { var tr = tracks.filter(function (x) { return x.id === trackId; })[0]; if (!tr) return; tr.counted = true; if (same && tr.graveRef) tr.graveRef.used = true; tr.decided = 'resolved'; if (pid) tr.pid = pid; };
  };


  /* ───────────────────────────── 7. ENGINE: the per-frame pipeline used by the app AND the benchmarks ───────────────────────────── */
  V.Engine = function (opts) {
    opts = opts || {}; var self = this, lastThumb = null, lastOut = null, bg = null;
    this.profiles = []; this.nameOf = function (id) { return id; }; this.policy = Object.assign({}, V.DEFAULT_POLICY, opts.policy || {});
    this.detW = opts.detW || 160; this.minBlur = opts.minBlur == null ? 6 : opts.minBlur; this.sameDiff = opts.sameDiff == null ? 0.6 : opts.sameDiff; this.maxObjects = opts.maxObjects || 12;
    this.tracker = new V.Tracker(opts.tracker); this.stats = { frames: 0, skippedBlur: 0, skippedSame: 0, detections: 0 };
    var famCache = {}; this.famOf = function (id) { if (!(id in famCache)) famCache[id] = V.family(self.nameOf(id)).family; return famCache[id]; };
    var prep = null;
    this.setProfiles = function (list, nameOf) { this.profiles = list; prep = V.prepare(list); if (nameOf) this.nameOf = nameOf; famCache = {}; this.tracker.configure(this.policy, this.famOf); };
    this.setPolicy = function (p) { this.policy = Object.assign({}, this.policy, p); this.tracker.configure(this.policy, this.famOf); };
    /* Session memory: once the cashier has VERIFIED which product an object is, later identical-looking objects in this sale are matched against that exact view
       (this is what lets a second '50cl' bottle be told apart from the '1L'). Not persisted, never used to retrain the catalogue. */
    this.addSessionSample = function (pid, vec) { if (!prep) return; var cv = prep.centerVec ? prep.centerVec(vec) : vec, pr = null; prep.profiles.forEach(function (p) { if (p.id === pid) pr = p; }); if (!pr) { pr = { id: pid, samples: [] }; prep.profiles.push(pr); } pr.samples.push(cv); };
    this.suspend = function (t) { this.tracker.suspend(t); lastThumb = null; lastOut = null; };
    this.reset = function () { this.tracker.reset(); lastThumb = null; lastOut = null; bg = null; if (this.profiles.length) prep = V.prepare(this.profiles); };
    this.tracker.configure(this.policy, this.famOf);
    /* full = {w,h,data} camera frame; t = ms. Returns {events, tracks, boxes, skipped?} */
    this.process = function (full, t) {
      this.stats.frames++; var small = V.resize(full, this.detW, Math.max(8, Math.round(full.h * this.detW / full.w)));
      var th = V.resize(small, 32, 24); if (lastOut && lastOut.boxes.length && V.frameDiff(th, lastThumb) < this.sameDiff) { this.stats.skippedSame++; return { events: [], tracks: this.tracker.tracks(), boxes: lastOut.boxes, skipped: 'same' }; } lastThumb = th;
      var det = V.detect(small, { bg: null }); bg = det.bg; this.stats.detections += det.boxes.length;
      var hk = V.hooks, dets = det.boxes.sort(function (a, b) { return b.area - a.area; }).slice(0, this.maxObjects).map(function (b) {
        var vec = hk.embedder ? hk.embedder(full, b) : V.describe(full, b, det.bg), m = V.matchPrepared(vec, prep);
        var edge = 0.03, partial = b.x < edge || b.y < edge || b.x + b.w > 1 - edge || b.y + b.h > 1 - edge, cw = Math.round(b.w * full.w), ch = Math.round(b.h * full.h), sc = Math.max(1, Math.max(cw, ch) / 160), cr = V.crop(full, b.x * full.w, b.y * full.h, cw, ch), sharp = V.blurScore(sc > 1.2 ? V.resize(cr, Math.max(8, Math.round(cr.w / sc)), Math.max(8, Math.round(cr.h / sc))) : cr);
        return { box: b, vec: vec, match: m, partial: partial, sharp: sharp, matchFn: function (v) { return V.matchPrepared(v, prep); } }; });
      var events = this.tracker.update(dets, t); lastOut = { boxes: det.boxes };
      return { events: events, tracks: this.tracker.tracks(), boxes: det.boxes, dets: dets, bg: det.bg };
    };
  };

  /* ───────────────────────── optional neural plug-ins (not bundled, not tested here) ───────────────────────── */
  V.hooks = { embedder: null, detector: null };
  V.setEmbedder = function (fn) { V.hooks.embedder = fn; };   // fn(frame, box) → Float32Array (L2-normalised); REPLACE profiles after switching
  V.setDetector = function (fn) { V.hooks.detector = fn; };   // fn(frame) → [{x,y,w,h}] normalised
  return V;
});
