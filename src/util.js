/* ============================================================
   util.js — 数学 / 折线 / 时间 / 音效
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD = global.TD || {};
  var U = TD.U = {};

  /* ------------------------------ 数学 ------------------------------ */
  U.clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
  U.lerp = function (a, b, t) { return a + (b - a) * t; };
  U.smooth = function (t) { return t * t * (3 - 2 * t); };
  U.sign = function (v) { return v < 0 ? -1 : v > 0 ? 1 : 0; };
  U.dist = function (ax, ay, bx, by) { var dx = bx - ax, dy = by - ay; return Math.sqrt(dx * dx + dy * dy); };
  U.dist2 = function (ax, ay, bx, by) { var dx = bx - ax, dy = by - ay; return dx * dx + dy * dy; };
  U.angle = function (ax, ay, bx, by) { return Math.atan2(by - ay, bx - ax); };

  /** 角度插值（处理 ±π 回绕） */
  U.angleLerp = function (a, b, t) {
    var d = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    return a + d * t;
  };

  /** 带种子的伪随机 */
  U.mulberry32 = function (seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  U.pick = function (arr, rnd) { return arr[Math.floor((rnd ? rnd() : Math.random()) * arr.length)]; };

  /* ------------------------------ 时间 ------------------------------ */
  /** 秒数(自 0 点) → {h,m,s} */
  U.splitClock = function (sec) {
    sec = Math.max(0, Math.floor(sec));
    var h = Math.floor(sec / 3600) % 24;
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    return { h: h, m: m, s: s };
  };
  U.pad2 = function (n) { return n < 10 ? '0' + n : '' + n; };
  /** 08:00:00 */
  U.fmtClock = function (sec) {
    var c = U.splitClock(sec);
    return U.pad2(c.h) + ':' + U.pad2(c.m) + ':' + U.pad2(c.s);
  };
  /** 08:00 */
  U.fmtHM = function (sec) {
    var c = U.splitClock(sec);
    return U.pad2(c.h) + ':' + U.pad2(c.m);
  };
  /** +1:23 / -0:08 */
  U.fmtDelta = function (d) {
    var sign = d < 0 ? '-' : '+';
    var a = Math.abs(Math.round(d));
    return sign + Math.floor(a / 60) + ':' + U.pad2(a % 60);
  };
  /** 秒 → "2分13秒" */
  U.fmtDurCN = function (sec) {
    var a = Math.abs(Math.round(sec));
    if (a < 60) return a + '秒';
    return Math.floor(a / 60) + '分' + U.pad2(a % 60) + '秒';
  };
  /** 数字千分位 */
  U.fmtNum = function (n) {
    var s = String(Math.round(n));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  };

  /* ------------------------------ 折线 ------------------------------ */
  /**
   * 由点数组构建带累计长度的折线对象
   * @param {Array<{x,y}>} pts
   */
  U.makePoly = function (pts) {
    var n = pts.length;
    var cum = new Float64Array(n);
    var total = 0;
    for (var i = 1; i < n; i++) {
      total += U.dist(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
      cum[i] = total;
    }
    return { pts: pts, cum: cum, len: total };
  };

  /**
   * 折线上距起点 d 处的位置与朝向
   * @returns {{x,y,ang}}
   */
  U.polyAt = function (poly, d) {
    var pts = poly.pts, cum = poly.cum, n = pts.length;
    if (n === 1) return { x: pts[0].x, y: pts[0].y, ang: 0 };
    if (d <= 0) {
      var a0 = U.angle(pts[0].x, pts[0].y, pts[1].x, pts[1].y);
      return { x: pts[0].x, y: pts[0].y, ang: a0 };
    }
    if (d >= poly.len) {
      var aN = U.angle(pts[n - 2].x, pts[n - 2].y, pts[n - 1].x, pts[n - 1].y);
      return { x: pts[n - 1].x, y: pts[n - 1].y, ang: aN };
    }
    // 二分查找
    var lo = 0, hi = n - 1;
    while (lo + 1 < hi) {
      var mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid; else hi = mid;
    }
    var segLen = cum[hi] - cum[lo];
    var t = segLen > 1e-9 ? (d - cum[lo]) / segLen : 0;
    var p0 = pts[lo], p1 = pts[hi];
    return {
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
      ang: U.angle(p0.x, p0.y, p1.x, p1.y)
    };
  };

  /** 折线 [d0,d1] 段落采样为点数组（用于绘制部分线路） */
  U.polySlice = function (poly, d0, d1) {
    var out = [];
    var a = Math.max(0, Math.min(d0, d1)), b = Math.min(poly.len, Math.max(d0, d1));
    if (b - a < 0.01) return out;
    out.push(U.polyAt(poly, a));
    for (var i = 1; i < poly.pts.length - 1; i++) {
      var c = poly.cum[i];
      if (c > a && c < b) out.push({ x: poly.pts[i].x, y: poly.pts[i].y, ang: 0 });
    }
    out.push(U.polyAt(poly, b));
    return out;
  };

  /** 两点距离到折线最近点 → {d, dist} */
  U.polyNearest = function (poly, x, y) {
    var best = { d: 0, dist: Infinity };
    var pts = poly.pts;
    for (var i = 1; i < pts.length; i++) {
      var ax = pts[i - 1].x, ay = pts[i - 1].y, bx = pts[i].x, by = pts[i].y;
      var dx = bx - ax, dy = by - ay;
      var L2 = dx * dx + dy * dy;
      var t = L2 > 1e-9 ? U.clamp(((x - ax) * dx + (y - ay) * dy) / L2, 0, 1) : 0;
      var px = ax + dx * t, py = ay + dy * t;
      var dd = U.dist2(x, y, px, py);
      if (dd < best.dist) {
        best.dist = dd;
        best.d = poly.cum[i - 1] + Math.sqrt(L2) * t;
      }
    }
    best.dist = Math.sqrt(best.dist);
    return best;
  };

  /* ------------------------------ 绘图小工具 ------------------------------ */
  U.roundRect = function (ctx, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  };

  U.polyPath = function (ctx, poly, d0, d1) {
    var pts = (d0 === undefined) ? poly.pts : U.polySlice(poly, d0, d1);
    if (!pts.length) return false;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    return true;
  };

  U.rgba = function (hex, a) {
    if (hex[0] === '#') {
      var h = hex.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var n = parseInt(h, 16);
      return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
    }
    return hex;
  };

  /* ------------------------------ 音效 ------------------------------ */
  var Sound = TD.Sound = {
    enabled: true,
    ctx: null,
    master: null,
    _init: function () {
      if (this.ctx) return;
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) { this.enabled = false; return; }
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.16;
        this.master.connect(this.ctx.destination);
      } catch (e) { this.enabled = false; }
    },
    resume: function () {
      this._init();
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    },
    /** 单音 */
    tone: function (freq, dur, type, vol, slideTo) {
      if (!this.enabled) return;
      this._init();
      if (!this.ctx) return;
      var t0 = this.ctx.currentTime;
      var o = this.ctx.createOscillator();
      var g = this.ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
      var v = (vol === undefined ? 1 : vol);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(v, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(this.master);
      o.start(t0); o.stop(t0 + dur + 0.02);
    },
    /** 噪声（沙沙声） */
    noise: function (dur, vol, filterFreq) {
      if (!this.enabled) return;
      this._init();
      if (!this.ctx) return;
      var sr = this.ctx.sampleRate, len = Math.floor(sr * dur);
      var buf = this.ctx.createBuffer(1, len, sr);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      var src = this.ctx.createBufferSource(); src.buffer = buf;
      var f = this.ctx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = filterFreq || 900;
      var g = this.ctx.createGain(); g.gain.value = vol === undefined ? 0.5 : vol;
      src.connect(f); f.connect(g); g.connect(this.master);
      src.start();
    },
    /* --- 语义化事件 --- */
    sigOpen: function () { this.tone(880, 0.055, 'square', 0.20); this.tone(1320, 0.07, 'square', 0.12); },
    sigDeny: function () { this.tone(180, 0.10, 'sawtooth', 0.22, 120); },
    arrive: function () {
      var s = this; s.tone(988, 0.11, 'sine', 0.26);
      setTimeout(function () { s.tone(1319, 0.20, 'sine', 0.20); }, 105);
    },
    dwell: function () { this.tone(660, 0.06, 'triangle', 0.13); },
    depart: function () { this.tone(392, 0.16, 'triangle', 0.16, 523); },
    late: function () { this.tone(311, 0.13, 'square', 0.16, 262); },
    alarm: function () {
      var s = this;
      s.tone(740, 0.10, 'square', 0.15);
      setTimeout(function () { s.tone(740, 0.10, 'square', 0.15); }, 150);
      setTimeout(function () { s.tone(560, 0.18, 'square', 0.14); }, 300);
    },
    bad: function () {
      var s = this; s.tone(150, 0.24, 'sawtooth', 0.24, 90);
      setTimeout(function () { s.tone(110, 0.30, 'sawtooth', 0.20, 70); }, 130);
    },
    click: function () { this.tone(1600, 0.022, 'square', 0.07); },
    sell: function () { this.tone(1046, 0.05, 'sine', 0.16); },
    win: function () {
      var s = this, n = [523, 659, 784, 1046];
      n.forEach(function (f, i) { setTimeout(function () { s.tone(f, 0.34, 'sine', 0.22); }, i * 120); });
    },
    lose: function () {
      var s = this, n = [392, 330, 262, 196];
      n.forEach(function (f, i) { setTimeout(function () { s.tone(f, 0.42, 'triangle', 0.20); }, i * 175); });
    }
  };

  /* ------------------------------ 其它 ------------------------------ */
  U.esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  U.now = function () { return (global.performance && performance.now) ? performance.now() : Date.now(); };

})(window);
