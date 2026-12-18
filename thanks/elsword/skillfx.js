/* Skill effects for the Elsword page.
   Contract (the page relies on nothing else):
     window.SkillFX.play(name, opts) -> Promise
       name: 'sonic' | 'shockwave' | 'berserker' | 'luna' | 'phoenix' | 'splash' | 'shelling' | 'field' | 'tiger' | 'wrath' | 'eun'
       opts: { host: HTMLElement, rect: DOMRect of host, origin: { x, y } viewport px (the character side), dir: 1 | -1,
               reduced: boolean, color: optional '#rrggbb' }
     play() makes and removes its own canvas, resolves when done (about 1.6 s at most), never throws, and resolves at once
     when reduced is true or the name is unknown.
   This file is the fallback set, drawn with a 2D canvas. A better set can replace this file as long as it keeps the contract. */
(function () {
  'use strict';
  var COLOR = { sonic: '#E23B2E', shockwave: '#2F9BFF', berserker: '#2F9BFF', luna: '#9A4DFF', phoenix: '#FF5A2A', splash: '#9A4DFF',
    shelling: '#7CC6FF', field: '#7CC6FF', tiger: '#FFB23D', wrath: '#FFD27A', eun: '#CFE6FF' };
  var DUR = { sonic: 1.4, shockwave: 1.5, berserker: 1.3, luna: 1.6, phoenix: 1.6, splash: 1.6, shelling: 1.6, field: 1.6, tiger: 1.1, wrath: 1.6, eun: 1.6 };

  var clamp = function (v, a, b) { a = a == null ? 0 : a; b = b == null ? 1 : b; return v < a ? a : v > b ? b : v; };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var seg = function (p, a, b) { return clamp((p - a) / (b - a)); };
  var smooth = function (t) { return t * t * (3 - 2 * t); };
  var outCubic = function (t) { return 1 - Math.pow(1 - t, 3); };
  var inOutCubic = function (t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  var hexRgb = function (h) { var n = parseInt(String(h || '#ffffff').slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  var rgba = function (c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(a).toFixed(3) + ')'; };
  function rng(seed) { return function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
  function stroke2(x, w, colA, a) { x.strokeStyle = colA; x.lineWidth = w; x.stroke(); x.strokeStyle = 'rgba(255,255,255,' + clamp(a).toFixed(3) + ')'; x.lineWidth = Math.max(1.2, w * 0.22); x.stroke(); }

  /* a rune circle, drawn once per colour */
  var runeCache = {};
  function rune(c) {
    var key = c.join(','); if (runeCache[key]) return runeCache[key];
    var s = 512, cv = document.createElement('canvas'); cv.width = cv.height = s; var x = cv.getContext('2d'), R = rng(11);
    x.translate(s / 2, s / 2); x.strokeStyle = rgba(c, 1); x.lineCap = 'round';
    var ring = function (r, w, dash) { x.setLineDash(dash || []); x.lineWidth = w; x.beginPath(); x.arc(0, 0, r, 0, Math.PI * 2); x.stroke(); };
    ring(250, 3); ring(236, 1.2, [2, 7]); ring(178, 2.2); ring(164, 1); ring(84, 1.8); x.setLineDash([]);
    for (var i = 0; i < 96; i++) { var a = i / 96 * Math.PI * 2, r0 = i % 8 ? 242 : 226; x.lineWidth = i % 8 ? 1 : 2.2; x.beginPath(); x.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); x.lineTo(Math.cos(a) * 250, Math.sin(a) * 250); x.stroke(); }
    for (var j = 0; j < 28; j++) { x.save(); x.rotate(j / 28 * Math.PI * 2); x.translate(0, -205); x.lineWidth = 2; x.beginPath(); for (var k = 0; k < 3; k++) { x.moveTo((R() * 2 - 1) * 10, (R() * 2 - 1) * 13); x.lineTo((R() * 2 - 1) * 10, (R() * 2 - 1) * 13); } x.stroke(); x.restore(); }
    x.lineWidth = 1.6; x.beginPath(); for (var q = 0; q <= 7; q++) { var b = q * 3 / 7 * Math.PI * 2 - Math.PI / 2; if (q) x.lineTo(Math.cos(b) * 164, Math.sin(b) * 164); else x.moveTo(Math.cos(b) * 164, Math.sin(b) * 164); } x.stroke();
    return (runeCache[key] = cv);
  }
  /* a soft dot for embers and fox-fire */
  var dotCache = {};
  function dot(c) {
    var key = c.join(','); if (dotCache[key]) return dotCache[key];
    var cv = document.createElement('canvas'); cv.width = cv.height = 64; var x = cv.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.25, rgba(c, .7)); g.addColorStop(1, rgba(c, 0)); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    return (dotCache[key] = cv);
  }

  /* one frame of one effect. q: seconds since start; S: state (colour, seeds, particles) */
  function draw(x, S, q, W, H) {
    var c = S.c, r = S.r, dur = S.dur, i, k, a, cx = S.cx, cy = S.cy, M = Math.min(W, H), D = Math.hypot(W, H);
    var fade = 1 - smooth(seg(q, dur * 0.6, dur));
    if (S.k === 'sonic') {
      k = outCubic(seg(q, 0, 0.32));
      x.beginPath(); x.arc(cx, cy, M * 0.22, -Math.PI * 0.9, -Math.PI * 0.9 + Math.PI * 2 * k); stroke2(x, 16 * fade, rgba(c, 0.7 * fade), fade);
      for (i = 0; i < 3; i++) { var t = seg(q, 0.25 + i * 0.13, 1.2 + i * 0.13); if (t <= 0 || t >= 1) continue; a = (1 - t) * fade;
        x.beginPath(); x.arc(cx, cy, M * 0.22 + outCubic(t) * D * 0.6, 0, Math.PI * 2); stroke2(x, 22 * (1 - t) + 2, rgba(c, 0.45 * a), 0.8 * a); }
    } else if (S.k === 'shockwave') {
      var ang = S.dir > 0 ? Math.PI * 0.25 : Math.PI * 0.75, ux = Math.cos(ang), uy = Math.sin(ang);
      for (i = 0; i < 2; i++) { var tw = seg(q, i * 0.28, i * 0.28 + 1.1); if (tw <= 0 || tw >= 1) continue;
        var d = -D * 0.15 + tw * D * 1.1, px = S.ox + ux * d, py = S.oy - H * 0.45 + uy * d, rr = M * (0.3 - 0.05 * i);
        for (var g = 3; g >= 0; g--) { var gx = px - ux * g * 34, gy = py - uy * g * 34, ga = (g ? 0.25 / g : 1) * smooth(seg(tw, 0, 0.12)) * (1 - smooth(seg(tw, 0.75, 1)));
          x.beginPath(); x.arc(gx, gy, rr, ang - 1.05, ang + 1.05); stroke2(x, (g ? 8 : 18), rgba(c, 0.6 * ga), ga); } }
    } else if (S.k === 'berserker') {
      var drop = outCubic(seg(q, 0, 0.28)), bx = cx + (r[0] - 0.5) * W * 0.2, bw = Math.max(46, W * 0.07), bl = H * 0.95, tip = -bl + drop * (cy + bl * 0.55);
      a = 1 - smooth(seg(q, 0.55, 1.1));
      if (a > 0) { x.globalAlpha = a; var gr = x.createLinearGradient(bx - bw, 0, bx + bw, 0); gr.addColorStop(0, rgba(c, 0)); gr.addColorStop(0.5, 'rgba(255,255,255,.9)'); gr.addColorStop(1, rgba(c, 0));
        x.fillStyle = gr; x.beginPath(); x.moveTo(bx, tip + bl); x.lineTo(bx - bw / 2, tip + bl * 0.82); x.lineTo(bx - bw / 2, tip); x.lineTo(bx + bw / 2, tip); x.lineTo(bx + bw / 2, tip + bl * 0.82); x.closePath(); x.fill();
        x.fillStyle = rgba(c, 0.35); x.fillRect(bx - bw * 1.6, tip - 10, bw * 3.2, 20); x.globalAlpha = 1; }
      var im = seg(q, 0.26, 1.2); if (im > 0 && im < 1) { a = (1 - im) * fade; x.beginPath(); x.moveTo(cx - outCubic(im) * W * 0.6, cy + H * 0.17); x.lineTo(cx + outCubic(im) * W * 0.6, cy + H * 0.17); stroke2(x, 10 * (1 - im) + 2, rgba(c, 0.7 * a), a); }
    } else if (S.k === 'luna') {
      var mx = cx + W * 0.18, my = H * 0.18, mr = M * 0.1, mo = smooth(seg(q, 0, 0.3)) * fade;
      x.fillStyle = rgba([210, 225, 255], 0.75 * mo); x.beginPath(); x.arc(mx, my, mr, 0, Math.PI * 2); x.moveTo(mx + mr * 1.3, my - mr * 0.2); x.arc(mx + mr * 0.42, my - mr * 0.2, mr * 0.88, 0, Math.PI * 2, true); x.fill('evenodd');
      var gl = x.createRadialGradient(mx, my, 0, mx, my, mr * 3); gl.addColorStop(0, rgba(c, 0.35 * mo)); gl.addColorStop(1, rgba(c, 0)); x.fillStyle = gl; x.fillRect(mx - mr * 3, my - mr * 3, mr * 6, mr * 6);
      var sf = inOutCubic(seg(q, 0.3, 0.62)), tx0 = cx - W * 0.05, ty0 = cy + H * 0.12, sx2 = lerp(mx, tx0, sf), sy3 = lerp(my, ty0, sf), sl = M * 0.32;
      if (q > 0.3) { a = 1 - smooth(seg(q, 0.9, 1.5)); var dx = tx0 - mx, dy = ty0 - my, dl = Math.hypot(dx, dy), vx = dx / dl, vy = dy / dl;
        x.beginPath(); x.moveTo(sx2 - vx * sl, sy3 - vy * sl); x.lineTo(sx2, sy3); stroke2(x, 12, rgba(c, 0.8 * a), a);
        x.beginPath(); x.moveTo(sx2 - vx * sl * 0.72 - vy * 22, sy3 - vy * sl * 0.72 + vx * 22); x.lineTo(sx2 - vx * sl * 0.72 + vy * 22, sy3 - vy * sl * 0.72 - vx * 22); stroke2(x, 7, rgba(c, 0.7 * a), a); }
      var li = seg(q, 0.62, 1.5); if (li > 0 && li < 1) { a = (1 - li) * fade; x.beginPath(); x.ellipse(tx0, ty0, outCubic(li) * M * 0.5, outCubic(li) * M * 0.14, 0, 0, Math.PI * 2); stroke2(x, 14 * (1 - li) + 2, rgba(c, 0.6 * a), a); }
    } else if (S.k === 'phoenix') {
      var op = outCubic(seg(q, 0, 0.6)), py2 = cy + H * 0.1 - smooth(seg(q, 0.4, 1.6)) * H * 0.18, fl = [255, 120, 40], vi = [190, 90, 255];
      a = fade;
      for (var side = -1; side <= 1; side += 2) for (i = 0; i < 9; i++) {
        var f = i / 8, angW = (-0.15 - f * 1.05) * op, len = M * (0.26 + 0.26 * Math.sin(f * Math.PI * 0.9)) * (0.4 + 0.6 * op);
        var ex = cx + side * Math.cos(angW) * len, ey = py2 + Math.sin(angW) * len * 0.9;
        x.beginPath(); x.moveTo(cx, py2); x.quadraticCurveTo(cx + side * len * 0.5, py2 + M * 0.05, ex, ey); stroke2(x, 9 - f * 4, rgba(i % 2 ? fl : vi, 0.5 * a), 0.55 * a); }
      x.beginPath(); x.moveTo(cx, py2 - M * 0.08); x.lineTo(cx, py2 + M * 0.12 * op); stroke2(x, 12, rgba(fl, 0.7 * a), a);
      if (!S.emb && q > 0.15) { S.emb = []; for (i = 0; i < 26; i++) S.emb.push({ x: cx + (Math.random() * 2 - 1) * M * 0.4, y: cy + H * 0.1, vx: (Math.random() * 2 - 1) * 60, vy: -160 - Math.random() * 260, t0: q, life: 0.8 + Math.random() * 0.7, s: 6 + Math.random() * 10 }); }
      if (S.emb) S.emb.forEach(function (e) { var t = q - e.t0; if (t > e.life) return; var ea = 1 - t / e.life; x.globalAlpha = ea; var s = e.s * (0.6 + 0.4 * ea); x.drawImage(dot(fl), e.x + e.vx * t - s, e.y + e.vy * t - s, s * 2, s * 2); x.globalAlpha = 1; });
    } else if (S.k === 'splash') {
      var ci = outCubic(seg(q, 0, 0.5)), bur = seg(q, 0.55, 1.5), img = rune(c), RR = M * 0.42 * (0.4 + 0.6 * ci) * (1 + 0.5 * outCubic(bur));
      x.save(); x.translate(cx, cy); x.rotate(q * 1.2); x.globalAlpha = (0.65 * ci) * (1 - bur); x.drawImage(img, -RR, -RR, RR * 2, RR * 2); x.restore(); x.globalAlpha = 1;
      if (bur > 0 && bur < 1) { var bg = x.createRadialGradient(cx, cy, 0, cx, cy, RR * 1.2); bg.addColorStop(0, 'rgba(255,255,255,' + (0.5 * (1 - bur)).toFixed(3) + ')'); bg.addColorStop(0.4, rgba(c, 0.35 * (1 - bur))); bg.addColorStop(1, rgba(c, 0)); x.fillStyle = bg; x.fillRect(cx - RR * 1.2, cy - RR * 1.2, RR * 2.4, RR * 2.4); }
    } else if (S.k === 'shelling') {
      for (i = 0; i < 6; i++) { var t0 = i * 0.12, tf = seg(q, t0, t0 + 0.4), tx = W * (0.14 + 0.72 * r[i]), ty = H * (0.56 + 0.3 * r[i + 6]), sx0 = tx - W * 0.18 * S.dir, sy0 = -40;
        if (tf > 0 && tf < 1) { var hx = lerp(sx0, tx, tf), hy = lerp(sy0, ty, tf * tf), tb = Math.max(0, tf - 0.18); x.beginPath(); x.moveTo(lerp(sx0, tx, tb), lerp(sy0, ty, tb * tb)); x.lineTo(hx, hy); stroke2(x, 7, rgba(c, 0.6), 0.9); }
        var bt = seg(q, t0 + 0.4, t0 + 1.05); if (bt > 0 && bt < 1) { a = 1 - bt; var br = 20 + outCubic(bt) * M * 0.16, bg2 = x.createRadialGradient(tx, ty, 0, tx, ty, br);
          bg2.addColorStop(0, 'rgba(255,255,255,' + (0.8 * a * a).toFixed(3) + ')'); bg2.addColorStop(0.35, rgba([255, 190, 90], 0.5 * a)); bg2.addColorStop(1, rgba(c, 0)); x.fillStyle = bg2; x.fillRect(tx - br, ty - br, br * 2, br * 2);
          x.beginPath(); x.arc(tx, ty, br, 0, Math.PI * 2); stroke2(x, 4 * a + 1, rgba(c, 0.5 * a), 0.6 * a); } }
    } else if (S.k === 'field') {
      var fo = outCubic(seg(q, 0, 0.55)), fy = H * 0.8, fr = W * 0.42 * fo, fh = H * 0.1 * fo;
      a = fade;
      for (i = 0; i < 3; i++) { x.beginPath(); x.ellipse(cx, fy, fr * (1 - i * 0.22), fh * (1 - i * 0.22), 0, 0, Math.PI * 2); stroke2(x, i ? 3 : 7, rgba(c, 0.6 * a), 0.7 * a); }
      x.beginPath(); for (i = 0; i < 6; i++) { var ha = i / 6 * Math.PI * 2 + q * 0.6, hx2 = cx + Math.cos(ha) * fr * 0.55, hy2 = fy + Math.sin(ha) * fh * 0.55; if (i) x.lineTo(hx2, hy2); else x.moveTo(hx2, hy2); } x.closePath(); stroke2(x, 3, rgba(c, 0.5 * a), 0.5 * a);
      for (i = 0; i < 14; i++) { var ca = i / 14 * Math.PI * 2, colx = cx + Math.cos(ca) * fr, coly = fy + Math.sin(ca) * fh, ch = H * 0.35 * smooth(seg(q, 0.3 + (i % 4) * 0.06, 1.1)) * (0.6 + 0.4 * r[i % 12]);
        if (ch < 1) continue; var cg = x.createLinearGradient(0, coly, 0, coly - ch); cg.addColorStop(0, rgba(c, 0.4 * a)); cg.addColorStop(1, rgba(c, 0)); x.fillStyle = cg; x.fillRect(colx - 3, coly - ch, 6, ch); }
    } else if (S.k === 'tiger') {
      for (i = 0; i < 3; i++) { var ts = seg(q, i * 0.07, i * 0.07 + 0.16), tfade = 1 - smooth(seg(q, 0.45 + i * 0.07, 1.05)); if (ts <= 0 || tfade <= 0) continue;
        var ox = (i - 1) * M * 0.12, x0 = cx - M * 0.32 * S.dir + ox, y0 = cy - M * 0.36, x1 = cx + M * 0.22 * S.dir + ox, y1 = cy + M * 0.36, ex2 = lerp(x0, x1, ts), ey2 = lerp(y0, y1, ts);
        x.beginPath(); x.moveTo(x0, y0); x.quadraticCurveTo(lerp(x0, x1, 0.5) - M * 0.08 * S.dir, lerp(y0, y1, 0.5), ex2, ey2); stroke2(x, 22 * tfade, rgba(c, 0.6 * tfade), tfade); }
    } else if (S.k === 'wrath') {
      for (i = 0; i < 5; i++) { var pt = seg(q, i * 0.1, i * 0.1 + 0.9), pxw = W * (0.12 + 0.76 * (i / 4)) + (r[i] - 0.5) * W * 0.08; if (pt <= 0 || pt >= 1) continue;
        var down = outCubic(seg(pt, 0, 0.25)), pa = (1 - smooth(seg(pt, 0.35, 1))) * fade, pw = Math.max(24, W * 0.035) * (1 + 0.6 * (1 - pa));
        var pg = x.createLinearGradient(pxw - pw, 0, pxw + pw, 0); pg.addColorStop(0, 'rgba(255,200,90,0)'); pg.addColorStop(0.5, 'rgba(255,240,200,' + (0.8 * pa).toFixed(3) + ')'); pg.addColorStop(1, 'rgba(255,200,90,0)');
        x.fillStyle = pg; x.fillRect(pxw - pw, 0, pw * 2, H * 0.92 * down);
        if (down >= 1) { x.beginPath(); x.ellipse(pxw, H * 0.92, pw * 2.4 * (1.4 - pa), 10, 0, 0, Math.PI * 2); stroke2(x, 4, 'rgba(255,190,80,' + (0.6 * pa).toFixed(3) + ')', pa); } }
    } else if (S.k === 'eun') {
      /* the fox spirit: nine pale tails fan out behind the scene, white fox-fire wisps rise */
      var open = outCubic(seg(q, 0, 0.55)), ta = fade, base = [cx, cy + H * 0.22];
      for (i = 0; i < 9; i++) { var ang2 = -Math.PI / 2 + (i - 4) * 0.27 * open, tl = M * (0.42 + 0.06 * Math.sin(i * 1.7)) * (0.3 + 0.7 * open), sway = Math.sin(q * 5 + i) * 0.05;
        var tx2 = base[0] + Math.cos(ang2 + sway) * tl, ty2 = base[1] + Math.sin(ang2 + sway) * tl;
        x.beginPath(); x.moveTo(base[0], base[1]); x.quadraticCurveTo(base[0] + Math.cos(ang2 - 0.5) * tl * 0.6, base[1] + Math.sin(ang2 - 0.5) * tl * 0.6, tx2, ty2);
        stroke2(x, 26 * (0.5 + 0.5 * open), rgba(c, 0.22 * ta), 0.35 * ta); }
      if (!S.emb) { S.emb = []; for (i = 0; i < 34; i++) S.emb.push({ x: cx + (Math.random() * 2 - 1) * W * 0.35, y: cy + H * (0.1 + Math.random() * 0.3), vx: (Math.random() * 2 - 1) * 30, vy: -60 - Math.random() * 160, t0: Math.random() * 0.5, life: 0.8 + Math.random() * 0.6, s: 8 + Math.random() * 14 }); }
      S.emb.forEach(function (e) { var t = q - e.t0; if (t < 0 || t > e.life) return; var ea = Math.sin(Math.PI * t / e.life) * ta; x.globalAlpha = ea; var s = e.s; x.drawImage(dot(c), e.x + e.vx * t + Math.sin(t * 6 + e.s) * 10 - s, e.y + e.vy * t - s, s * 2, s * 2); x.globalAlpha = 1; });
    }
  }

  function play(name, opts) {
    return new Promise(function (resolve) {
      try {
        opts = opts || {};
        if (opts.reduced || !DUR[name] || !document.body) { resolve(); return; }
        var W = innerWidth, H = innerHeight, dpr = Math.min(window.devicePixelRatio || 1, W >= 760 ? 2 : 1.5);
        var cv = document.createElement('canvas'); cv.setAttribute('aria-hidden', 'true');
        cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:35;';
        cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); document.body.appendChild(cv);
        var x = cv.getContext('2d'), rect = opts.rect || { left: 0, top: 0, width: W, height: H };
        var R = rng((Date.now() & 0xffff) + name.length * 97), seeds = []; for (var i = 0; i < 12; i++) seeds.push(R());
        var S = { k: name, c: hexRgb(opts.color || COLOR[name]), r: seeds, dur: DUR[name], dir: opts.dir < 0 ? -1 : 1,
          cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2, ox: opts.origin ? opts.origin.x : rect.left + rect.width * 0.2, oy: opts.origin ? opts.origin.y : rect.top + rect.height / 2 };
        var t0 = performance.now(), done = false;
        var finish = function () { if (done) return; done = true; if (cv.parentNode) cv.parentNode.removeChild(cv); resolve(); };
        var tick = function (now) {
          if (done) return;
          var q = (now - t0) / 1000;
          if (q > S.dur) { finish(); return; }
          try {
            x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cv.width, cv.height);
            x.setTransform(dpr, 0, 0, dpr, 0, 0); x.globalCompositeOperation = 'lighter'; x.lineCap = 'round'; x.lineJoin = 'round'; x.globalAlpha = 1;
            draw(x, S, q, W, H);
          } catch (e) { finish(); return; }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        setTimeout(finish, (S.dur + 0.4) * 1000);   /* a hidden tab stops frames; never leave the canvas behind */
      } catch (e) { resolve(); }
    });
  }
  window.SkillFX = { play: play, names: Object.keys(DUR) };
})();
