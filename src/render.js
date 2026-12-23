/* ============================================================
   render.js — 蓝图风格渲染（Canvas 2D）
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;

  var C = {
    bg0: '#05080f',
    bg1: '#0a1120',
    dot: 'rgba(120,158,205,',        // + alpha + ')'
    bed: 'rgba(18,28,44,.80)',
    rail: '#b9cee4',
    railDim: 'rgba(150,180,215,.55)',
    green: '#35e6a1',
    cyan: '#4cc9f0',
    amber: '#ffb340',
    red: '#ff5a6a',
    gold: '#ffcf5c',
    plat: 'rgba(86,120,168,.09)',
    platLine: 'rgba(126,164,214,.30)',
    platOcc: 'rgba(255,179,64,.13)',
    txt: '#dce6f4',
    dim: '#7f93ad',
    dim2: '#54677f'
  };
  TD.COLORS = C;

  /* ---------------------------- 相机 ---------------------------- */
  function Camera() {
    this.x = 0; this.y = 0; this.scale = 1;
    this.w = 1; this.h = 1;
    this.fitScale = 1;
  }
  Camera.prototype.toScreen = function (x, y) {
    return { x: (x - this.x) * this.scale + this.w / 2, y: (y - this.y) * this.scale + this.h / 2 };
  };
  Camera.prototype.toWorld = function (sx, sy) {
    return { x: (sx - this.w / 2) / this.scale + this.x, y: (sy - this.h / 2) / this.scale + this.y };
  };
  Camera.prototype.fit = function (b, w, h, pad) {
    this.w = w; this.h = h;
    var padT = pad === undefined ? 44 : pad;
    var bw = Math.max(1, b.x1 - b.x0), bh = Math.max(1, b.y1 - b.y0);
    var availW = w - padT * 2;
    var availH = h - 128;          // 上下 HUD
    var s = Math.min(availW / bw, availH / bh);
    this.scale = s; this.fitScale = s;
    this.x = (b.x0 + b.x1) / 2;
    this.y = (b.y0 + b.y1) / 2 + 6 / s;
  };
  Camera.prototype.zoomAt = function (sx, sy, f) {
    var before = this.toWorld(sx, sy);
    this.scale = U.clamp(this.scale * f, this.fitScale * 0.70, this.fitScale * 3.0);
    var after = this.toWorld(sx, sy);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
  };
  TD.Camera = Camera;

  /* ---------------------------- 渲染器 ---------------------------- */
  function Renderer(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = new Camera();
    this.dpr = 1;
    this.lv = null;
    this.hover = null;
    this.time = 0;
    this.resize();
  }
  var R = Renderer.prototype;

  R.resize = function () {
    var dpr = Math.min(global.devicePixelRatio || 1, 2.5);
    var w = this.cv.clientWidth || global.innerWidth;
    var h = this.cv.clientHeight || global.innerHeight;
    this.dpr = dpr;
    this.cv.width = Math.round(w * dpr);
    this.cv.height = Math.round(h * dpr);
    this.w = w; this.h = h;
    this.cam.w = w; this.cam.h = h;
    if (this.lv) this.fit();
  };

  R.setLevel = function (lv) {
    this.lv = lv;
    this.buildSleepers();
    this.viewBox = this.computeViewBox(lv);
    this.fit();
  };

  /** 取景框：只框住站场本体（咽喉 + 站台），让进站线自然延伸出画面 */
  R.computeViewBox = function (lv) {
    var b = lv.bounds;
    if (!lv.g || !lv.stations || !lv.stations.length) return b;
    var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (var id in lv.g.nodes) {
      var n = lv.g.nodes[id];
      if (n.kind === 'sig' || n.kind === 'buf') continue;   // 进站信号 / 出口端点不算
      x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x);
      y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y);
    }
    for (var i = 0; i < lv.stations.length; i++) {
      var st = lv.stations[i];
      for (var k = 0; k < st.platforms.length; k++) {
        var pl = st.platforms[k];
        x0 = Math.min(x0, pl.x0); x1 = Math.max(x1, pl.x1);
      }
    }
    if (!isFinite(x0) || x1 - x0 < 1 || y1 - y0 < 1) return b;
    var padX = 120, padY = 96;
    var vb = {
      x0: Math.max(b.x0, x0 - padX), x1: Math.min(b.x1, x1 + padX),
      y0: Math.max(b.y0, y0 - padY), y1: Math.min(b.y1, y1 + padY)
    };
    // 站名牌 + 顶部 HUD 需要留头
    vb.y0 -= 34;
    return vb;
  };

  /** 预计算轨枕刻度（增加轨道质感） */
  R.buildSleepers = function () {
    this.sleepers = [];
    if (!this.lv) return;
    var g = this.lv.g, step = 15;
    for (var id in g.edges) {
      var poly = g.edges[id].poly;
      var n = Math.floor(poly.len / step);
      for (var i = 1; i < n; i++) {
        var p = U.polyAt(poly, i * step);
        this.sleepers.push(p);
      }
    }
  };

  R.fit = function () {
    if (!this.lv) return;
    var box = this.viewBox || this.lv.bounds;
    // 一场一屏：优先取当前场的取景框
    var fi = (TD.App && TD.App.focus) || 0;
    if (this.lv.fields && this.lv.fields[fi]) box = this.lv.fields[fi].bounds;
    this.cam.fit(box, this.w, this.h, 40);
  };

  /* ---------------------------- 主绘制 ---------------------------- */
  R.draw = function (sim, dt) {
    this.time += dt;
    var ctx = this.ctx, cam = this.cam;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);

    this.drawBackground(ctx);

    if (TD.Build && TD.Build.active) {
      var cam2 = this.cam;
      ctx.save();
      ctx.translate(this.w / 2, this.h / 2);
      ctx.scale(cam2.scale, cam2.scale);
      ctx.translate(-cam2.x, -cam2.y);
      TD.Build.draw(ctx, this);
      ctx.restore();
      this.drawVignette(ctx);
      return;
    }

    if (!this.lv || !sim) return;

    // 世界变换
    ctx.save();
    ctx.translate(this.w / 2, this.h / 2);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-cam.x, -cam.y);

    this.drawApproaches(ctx, sim);
    this.drawStationHall(ctx);
    this.drawTracks(ctx, sim);
    this.drawBlocks(ctx, sim);
    this.drawRoutes(ctx, sim);
    this.drawJoints(ctx);
    this.drawPlatforms(ctx, sim);
    this.drawStations(ctx);
    this.drawSignals(ctx, sim);
    this.drawPreview(ctx, sim);
    this.drawTrains(ctx, sim);
    this.drawHoverWorld(ctx, sim);

    ctx.restore();

    this.drawLabels(ctx, sim);
    this.drawSpot(ctx, this.spot, true);
    this.drawSpot(ctx, this.hint, false);
    this.drawVignette(ctx);
  };

  /* ---------------------------- 背景 ---------------------------- */
  R.drawBackground = function (ctx) {
    var g = ctx.createLinearGradient(0, 0, 0, this.h);
    g.addColorStop(0, '#070b14');
    g.addColorStop(0.5, '#050810');
    g.addColorStop(1, '#03060c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);

    // 网格点
    var cam = this.cam;
    var step = 44;
    while (step * cam.scale < 26) step *= 2;
    var x0 = cam.toWorld(0, 0), x1 = cam.toWorld(this.w, this.h);
    var sx = Math.floor(x0.x / step) * step, sy = Math.floor(x0.y / step) * step;
    ctx.fillStyle = 'rgba(110,150,200,.13)';
    var r = Math.max(0.6, cam.scale * 0.9);
    var major = step * 5;
    for (var wx = sx; wx < x1.x + step; wx += step) {
      for (var wy = sy; wy < x1.y + step; wy += step) {
        var p = cam.toScreen(wx, wy);
        var isMajor = (Math.round(wx / step) % 5 === 0) && (Math.round(wy / step) % 5 === 0);
        ctx.globalAlpha = isMajor ? 0.30 : 0.13;
        ctx.fillRect(p.x - r / 2, p.y - r / 2, r, r);
      }
    }
    ctx.globalAlpha = 1;

    // 顶部/底部渐隐
    var g2 = ctx.createLinearGradient(0, 0, 0, this.h);
    g2.addColorStop(0, 'rgba(4,7,13,.72)');
    g2.addColorStop(0.16, 'rgba(4,7,13,0)');
    g2.addColorStop(0.86, 'rgba(4,7,13,0)');
    g2.addColorStop(1, 'rgba(4,7,13,.78)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, this.w, this.h);
  };

  R.drawVignette = function (ctx) {
    var g = ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.28,
      this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.78);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,.55)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  };

  /* ---------------------------- 入口/出口 ---------------------------- */
  R.drawApproaches = function (ctx, sim) {
    var lv = this.lv, cam = this.cam;
    var lw = 1 / cam.scale;

    var lineW = 7 * lw;
    lv.inbounds.forEach(function (ib) {
      var x0 = ib.sigX - 1150;
      ctx.strokeStyle = 'rgba(24,36,56,.85)';
      ctx.lineWidth = lineW;
      ctx.beginPath(); ctx.moveTo(x0, ib.y); ctx.lineTo(ib.sigX, ib.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(150,180,215,.42)';
      ctx.lineWidth = 1.7 * lw;
      ctx.beginPath(); ctx.moveTo(x0, ib.y); ctx.lineTo(ib.sigX, ib.y); ctx.stroke();
      // 闭塞分区标记
      ctx.strokeStyle = 'rgba(110,150,200,.28)';
      ctx.lineWidth = 1 * lw;
      for (var x = ib.sigX - ib.slotGap; x > x0; x -= ib.slotGap) {
        ctx.beginPath();
        ctx.moveTo(x, ib.y - 9 * lw); ctx.lineTo(x, ib.y + 9 * lw); ctx.stroke();
      }
    });

    lv.exits.forEach(function (ex) {
      var x1 = ex.x1;
      ctx.strokeStyle = 'rgba(24,36,56,.85)';
      ctx.lineWidth = lineW;
      ctx.beginPath(); ctx.moveTo(ex.x, ex.y); ctx.lineTo(x1, ex.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(150,180,215,.30)';
      ctx.lineWidth = 1.7 * lw;
      ctx.beginPath(); ctx.moveTo(ex.x, ex.y); ctx.lineTo(x1, ex.y); ctx.stroke();
    });
  };

  /* ---------------------------- 轨道 ---------------------------- */
  R.drawTracks = function (ctx, sim) {
    var g = this.lv.g, cam = this.cam, lw = 1 / cam.scale;
    var edges = g.edges;
    ctx.lineCap = 'round';

    // 道床
    ctx.strokeStyle = C.bed;
    ctx.lineWidth = 8.2 * lw;
    for (var id in edges) {
      if (!U.polyPath(ctx, edges[id].poly)) continue;
      ctx.stroke();
    }

    // 轨枕
    if (this.sleepers && this.sleepers.length && cam.scale > 0.45) {
      var half = 3.1 * lw;
      ctx.strokeStyle = 'rgba(126,158,196,.22)';
      ctx.lineWidth = 1.5 * lw;
      ctx.beginPath();
      for (var s = 0; s < this.sleepers.length; s++) {
        var p = this.sleepers[s];
        var nx = -Math.sin(p.ang) * half, ny = Math.cos(p.ang) * half;
        ctx.moveTo(p.x - nx, p.y - ny);
        ctx.lineTo(p.x + nx, p.y + ny);
      }
      ctx.stroke();
    }

    // 轨面
    ctx.strokeStyle = 'rgba(196,216,238,.92)';
    ctx.lineWidth = 2.1 * lw;
    for (var id2 in edges) {
      if (!U.polyPath(ctx, edges[id2].poly)) continue;
      ctx.stroke();
    }
  };

  /* ---------------------------- 展开的进路 ---------------------------- */
  R.drawRoutes = function (ctx, sim) {
    var cam = this.cam, lw = 1 / cam.scale;
    var t = this.time;
    ctx.lineCap = 'round';
    for (var i = 0; i < sim.trains.length; i++) {
      var tr = sim.trains[i];
      var r = tr.activeRoute;
      if (!r) continue;
      var col = r.exitMode ? C.cyan : (tr.alt ? C.amber : C.green);
      if (tr.mvExit) col = C.cyan;
      var pts = r.seqPts || null;
      if (!pts) {
        pts = this.lv.g.seqPoints(r.seq, r.from);
        r.seqPts = pts;
      }
      // 外发光
      ctx.strokeStyle = U.rgba(col, 0.13);
      ctx.lineWidth = 11 * lw;
      if (U.polyPath(ctx, { pts: pts })) ctx.stroke();
      // 主线
      ctx.strokeStyle = U.rgba(col, 0.92);
      ctx.lineWidth = 2.2 * lw;
      if (U.polyPath(ctx, { pts: pts })) ctx.stroke();
      // 流动虚线
      ctx.save();
      ctx.strokeStyle = U.rgba('#ffffff', 0.30);
      ctx.lineWidth = 1.5 * lw;
      ctx.setLineDash([7 * lw, 30 * lw]);
      ctx.lineDashOffset = -t * 120 * lw;
      if (U.polyPath(ctx, { pts: pts })) ctx.stroke();
      ctx.restore();
    }
  };

  /* ---------------------------- 道岔 / 节点 ---------------------------- */
  R.drawJoints = function (ctx) {
    var g = this.lv.g, cam = this.cam, lw = 1 / cam.scale;
    ctx.strokeStyle = 'rgba(140,175,215,.5)';
    ctx.lineWidth = 1.2 * lw;
    for (var i = 0; i < g.switches.length; i++) {
      var n = g.nodes[g.switches[i]];
      var a = 4.4 * lw;
      ctx.beginPath();
      ctx.moveTo(n.x - a, n.y - a); ctx.lineTo(n.x + a, n.y + a);
      ctx.moveTo(n.x + a, n.y - a); ctx.lineTo(n.x - a, n.y + a);
      ctx.stroke();
    }
  };

  /* ---------------------------- 接近区段闭塞分区 ---------------------------- */
  R.drawBlocks = function (ctx, sim) {
    var lw = 1 / this.cam.scale;
    var SEG = 170, N = 6;
    for (var i = 0; i < this.lv.inbounds.length; i++) {
      var ib = this.lv.inbounds[i];
      var lane = sim.lanes[ib.id];
      if (!lane) continue;
      var xEnd = ib.sigX, xStart = xEnd - SEG * N;
      // 每辆车占用的 x 区间
      var busy = [];
      for (var j = 0; j < sim.trains.length; j++) {
        var t = sim.trains[j];
        if (t.st !== 'lane' || t.lane !== ib.id) continue;
        var p = sim.posOf(t);
        busy.push([p.x - t.bodyLen, p.x]);
      }
      for (var k = 0; k < N; k++) {
        var bx0 = xStart + k * SEG, bx1 = bx0 + SEG;
        var occ = false;
        for (var q = 0; q < busy.length; q++) {
          if (busy[q][1] > bx0 && busy[q][0] < bx1) { occ = true; break; }
        }
        var y = ib.y + 14 * lw;
        ctx.strokeStyle = occ ? 'rgba(255,178,64,.75)' : 'rgba(96,128,170,.30)';
        ctx.lineWidth = occ ? 2.4 * lw : 1.4 * lw;
        ctx.beginPath();
        ctx.moveTo(bx0 + 3 * lw, y);
        ctx.lineTo(bx1 - 3 * lw, y);
        ctx.stroke();
        // 分区界标
        ctx.strokeStyle = 'rgba(120,156,200,.45)';
        ctx.lineWidth = 1 * lw;
        ctx.beginPath();
        ctx.moveTo(bx1, ib.y + 10 * lw);
        ctx.lineTo(bx1, ib.y + 20 * lw);
        ctx.stroke();
      }
    }
  };

  /* ---------------------------- 站房轮廓 ---------------------------- */
  R.drawStationHall = function (ctx) {
    var lw = 1 / this.cam.scale;
    for (var i = 0; i < this.lv.stations.length; i++) {
      var st = this.lv.stations[i];
      if (!st.platforms.length) continue;
      var minY = Infinity, maxY = -Infinity;
      for (var k = 0; k < st.platforms.length; k++) {
        minY = Math.min(minY, st.platforms[k].y);
        maxY = Math.max(maxY, st.platforms[k].y);
      }
      var pad = 52 * lw;
      var x = st.platX - st.rectW / 2 - 34;
      var y = minY - pad, w = st.rectW + 68, h = (maxY - minY) + pad * 2 + 6 * lw;
      var hall = ctx.createLinearGradient(0, y, 0, y + h);
      hall.addColorStop(0, 'rgba(30,48,72,.52)');
      hall.addColorStop(0.55, 'rgba(18,28,44,.42)');
      hall.addColorStop(1, 'rgba(12,20,32,.30)');
      U.roundRect(ctx, x, y, w, h, 9 * lw);
      ctx.fillStyle = hall;
      ctx.fill();
      ctx.strokeStyle = 'rgba(104,142,190,.30)';
      ctx.lineWidth = 1 * lw;
      ctx.stroke();
      // 顶部一道亮边，把"站台区"托起来
      ctx.strokeStyle = 'rgba(140,180,224,.30)';
      ctx.lineWidth = 1.4 * lw;
      ctx.beginPath();
      ctx.moveTo(x + 10 * lw, y + 0.9 * lw);
      ctx.lineTo(x + w - 10 * lw, y + 0.9 * lw);
      ctx.stroke();
    }
  };

  /* ---------------------------- 站台 ---------------------------- */
  /** 故障封锁：斜向警示带 */
  R.hazardBand = function (ctx, x, y, w, h, lw, color, alpha) {
    var a = alpha === undefined ? 1 : alpha;
    ctx.save();
    U.roundRect(ctx, x, y, w, h, 3 * lw);
    ctx.fillStyle = 'rgba(34,12,17,.74)';
    ctx.fill();
    ctx.save();
    U.roundRect(ctx, x, y, w, h, 3 * lw);
    ctx.clip();
    ctx.strokeStyle = U.rgba(color || C.red, 0.32 * a);
    ctx.lineWidth = 4.4 * lw;
    for (var sx = x - h; sx < x + w + h; sx += 13 * lw) {
      ctx.beginPath();
      ctx.moveTo(sx, y + h);
      ctx.lineTo(sx + h, y);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = U.rgba(color || C.red, 0.45 + 0.45 * a);
    ctx.lineWidth = 1.3 * lw;
    U.roundRect(ctx, x, y, w, h, 3 * lw);
    ctx.stroke();
    ctx.restore();
  };

  R.hazardTag = function (ctx, text, x, y, lw, color, bg) {
    ctx.save();
    ctx.font = '700 ' + (8 * lw) + 'px ui-monospace,Consolas,monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var tw = ctx.measureText(text).width;
    var bw = tw + 8 * lw, bh = 11 * lw;
    U.roundRect(ctx, x - bw / 2, y - bh / 2, bw, bh, 2 * lw);
    ctx.fillStyle = bg || 'rgba(34,12,17,.94)';
    ctx.fill();
    ctx.strokeStyle = U.rgba(color || C.red, 0.8);
    ctx.lineWidth = 0.9 * lw;
    ctx.stroke();
    ctx.fillStyle = color || C.red;
    ctx.fillText(text, x, y + 0.4 * lw);
    ctx.restore();
  };

  R.drawPlatforms = function (ctx, sim) {
    var lw = 1 / this.cam.scale;
    var pulse = 0.5 + 0.5 * Math.sin(this.time * 4.2);

    var selTarget = null;
    if (sim.sel) {
      var mv0 = sim.currentMove(sim.sel);
      if (mv0 && mv0.kind === 'stop') selTarget = { st: mv0.st, plat: mv0.plat };
    }
    var want = Object.create(null);
    for (var wi = 0; wi < sim.trains.length; wi++) {
      var wt = sim.trains[wi];
      if (wt.st !== 'lane' && wt.st !== 'hold') continue;
      if (wt.st === 'lane' && sim.lanes[wt.lane].list[0] !== wt) continue;
      var wmv = sim.currentMove(wt);
      if (wmv && wmv.kind === 'stop') want[wmv.st + '#' + (wmv.thru ? 0 : wmv.plat)] = true;
    }
    var warns = Object.create(null);
    var upcoming = sim.upcomingIncidents ? sim.upcomingIncidents() : [];
    for (var up = 0; up < upcoming.length; up++) {
      for (var upk = 0; upk < upcoming[up].plats.length; upk++) {
        warns[upcoming[up].st + '#' + upcoming[up].plats[upk]] = upcoming[up];
      }
    }

    for (var s = 0; s < this.lv.stations.length; s++) {
      var st = this.lv.stations[s];
      var faces = st.platforms.slice().sort(function (a, b) { return a.y - b.y; });
      if (!faces.length) continue;

      /* ---- 1. 先画岛式站台的台面 ---- */
      var groups = [];
      var bypassY = st.bypassNode ? this.lv.g.nodes[st.bypassNode].y : null;
      for (var i = 0; i < faces.length;) {
        var a = faces[i], b = faces[i + 1];
        var explicit = a.isd && b && a.isd === b.isd;
        var auto = !a.isd && b && !b.isd &&
          !(bypassY !== null && bypassY > a.y && bypassY < b.y) &&
          (b.y - a.y) < 150;
        if (b && (explicit || auto)) { groups.push([a, b]); i += 2; }
        else { groups.push([a]); i += 1; }
      }

      for (var gi = 0; gi < groups.length; gi++) {
        var g = groups[gi];
        var gx0 = g[0].x0, gx1 = g[0].x1;
        var bw = gx1 - gx0;
        var by, bh;
        if (g.length === 2) {
          by = (g[0].y + g[1].y) / 2;
          bh = Math.min(34 * lw, (g[1].y - g[0].y) * 0.34);
        } else {
          // 单面站台：贴在股道一侧
          by = g[0].y - 20 * lw;
          bh = 15 * lw;
        }
        var fill = ctx.createLinearGradient(0, by - bh / 2, 0, by + bh / 2);
        fill.addColorStop(0, 'rgba(74,98,128,.97)');
        fill.addColorStop(0.45, 'rgba(46,64,86,.97)');
        fill.addColorStop(1, 'rgba(28,40,56,.97)');
        U.roundRect(ctx, gx0, by - bh / 2, bw, bh, 3 * lw);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = 'rgba(12,20,32,.75)';
        ctx.lineWidth = 1 * lw;
        ctx.stroke();
        // 台面上下两条亮边（这就是站台边缘）
        ctx.strokeStyle = 'rgba(150,188,230,.30)';
        ctx.lineWidth = 1.2 * lw;
        ctx.beginPath();
        ctx.moveTo(gx0 + 2 * lw, by - bh / 2 + 1 * lw);
        ctx.lineTo(gx1 - 2 * lw, by - bh / 2 + 1 * lw);
        ctx.moveTo(gx0 + 2 * lw, by + bh / 2 - 1 * lw);
        ctx.lineTo(gx1 - 2 * lw, by + bh / 2 - 1 * lw);
        ctx.stroke();
        g[0]._island = { y: by, h: bh };
        if (g[0].islNo) {
          // 站台号：居中淡写在台面上，像真实的站台牌
          this.drawText(ctx, g[0].islNo + ' 站台', (gx0 + gx1) / 2, by, {
            size: 9 * U.clamp(this.cam.scale, 0.6, 1.2), weight: 700,
            color: 'rgba(178,204,232,.42)', spacing: 2
          });
        }
      }

      /* ---- 2. 每个站台面：编号牌 + 占用台缘 + 高亮 ---- */
      for (var k = 0; k < st.platforms.length; k++) {
        var pl = st.platforms[k];
        var occ = sim.occupant(st.id, pl.no);
        var closed = sim.closureOf(st.id, pl.no);
        var pre = warns[st.id + '#' + pl.no];
        var isSel = !!(selTarget && selTarget.st === st.id && selTarget.plat === pl.no);
        var isWant = !!want[st.id + '#' + pl.no];
        var chipW = 24 * lw, chipH = 14 * lw;
        var chipY = pl.y;

        if (closed) {
          this.hazardBand(ctx, pl.x0 - 5 * lw, pl.y - 12 * lw,
            pl.x1 - pl.x0 + 10 * lw, 24 * lw, lw, C.red, 0.75 + 0.25 * pulse);
          this.hazardTag(ctx, '故障 ' + Math.ceil(closed.left) + 's',
            pl.x1 - 24 * lw, pl.y, lw, C.red);
        } else if (pre) {
          this.hazardBand(ctx, pl.x0 - 5 * lw, pl.y - 12 * lw,
            pl.x1 - pl.x0 + 10 * lw, 24 * lw, lw, C.amber, 0.48);
          this.hazardTag(ctx, '预警 ' + Math.ceil(pre.at - sim.t) + 's',
            pl.x1 - 27 * lw, pl.y, lw, C.amber, 'rgba(38,28,12,.92)');
        }

        // 编号牌（贴在股道左端）
        U.roundRect(ctx, pl.x0 - chipW - 3 * lw, chipY - chipH / 2, chipW, chipH, 2.5 * lw);
        ctx.fillStyle = closed ? 'rgba(46,16,22,.97)' : (occ ? 'rgba(38,34,26,.97)' : 'rgba(15,25,38,.94)');
        ctx.fill();
        ctx.strokeStyle = closed ? 'rgba(255,90,106,.88)' : (occ ? 'rgba(255,190,88,.8)' : 'rgba(112,148,190,.55)');
        ctx.lineWidth = 1.1 * lw;
        ctx.stroke();
        pl._chip = { cx: pl.x0 - 3 * lw - chipW / 2, cy: chipY, chw: chipW, chh: chipH };

        // 台缘：朝岛式站台那一侧发光
        var edgeY = (pl._island && pl.y < pl._island.y) ? (pl.y + 5 * lw) : (pl.y - 5 * lw);
        if (pl._island) {
          ctx.strokeStyle = occ ? 'rgba(255,190,88,.95)' : 'rgba(120,158,200,.28)';
          ctx.lineWidth = occ ? 2.4 * lw : 1.4 * lw;
          ctx.beginPath();
          ctx.moveTo(pl.x0 + 3 * lw, edgeY);
          ctx.lineTo(pl.x1 - 3 * lw, edgeY);
          ctx.stroke();
        }

        // 停站进度
        if (occ && occ.st === 'dwell' && occ.dwellMax > 0.5) {
          var f = U.clamp(occ.dwellT / occ.dwellMax, 0, 1);
          ctx.fillStyle = 'rgba(120,226,255,.85)';
          ctx.fillRect(pl.x0 + 3 * lw, edgeY - 1.2 * lw, (pl.x1 - pl.x0 - 6 * lw) * f, 2.4 * lw);
        }

        // 高亮
        if (isSel) {
          ctx.strokeStyle = U.rgba(C.green, 0.45 + 0.55 * pulse);
          ctx.lineWidth = 1.9 * lw;
          U.roundRect(ctx, pl.x0 - 2 * lw, pl.y - 11 * lw, (pl.x1 - pl.x0) + 4 * lw, 22 * lw, 4 * lw);
          ctx.stroke();
        } else if (isWant) {
          ctx.strokeStyle = U.rgba(C.amber, 0.22 + 0.32 * pulse);
          ctx.lineWidth = 1.4 * lw;
          U.roundRect(ctx, pl.x0 - 2 * lw, pl.y - 11 * lw, (pl.x1 - pl.x0) + 4 * lw, 22 * lw, 4 * lw);
          ctx.stroke();
        }
      }

      // 通过线
      if (st.bypassNode) {
        var bn = this.lv.g.nodes[st.bypassNode];
        var h2 = 9 * lw, w2 = st.rectW * 0.92;
        var closedT = sim.closureOf(st.id, 0);
        var preT = warns[st.id + '#0'];
        U.roundRect(ctx, bn.x - w2 / 2, bn.y - h2 / 2, w2, h2, 4 * lw);
        ctx.fillStyle = 'rgba(36,58,82,.85)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(96,196,222,.45)';
        ctx.lineWidth = 1.1 * lw;
        ctx.setLineDash([6 * lw, 6 * lw]);
        ctx.stroke();
        ctx.setLineDash([]);
        if (closedT || preT) {
          this.hazardBand(ctx, bn.x - w2 / 2 - 5 * lw, bn.y - 13 * lw,
            w2 + 10 * lw, 26 * lw, lw, closedT ? C.red : C.amber, closedT ? 0.85 : 0.48);
          this.hazardTag(ctx,
            closedT ? '故障 ' + Math.ceil(closedT.left) + 's'
              : '预警 ' + Math.ceil(preT.at - sim.t) + 's',
            bn.x + w2 / 2 - 26 * lw, bn.y, lw, closedT ? C.red : C.amber,
            closedT ? 'rgba(34,12,17,.94)' : 'rgba(38,28,12,.92)');
        }
      }
    }
  };

  /* ---------------------------- 站名牌（只画牌子，文字在标签层） ---------------------------- */
  R.drawStations = function (ctx) {
    var cam = this.cam;
    for (var i = 0; i < this.lv.stations.length; i++) {
      var st = this.lv.stations[i];
      if (!st.platforms.length) continue;
      var minY = Infinity;
      for (var k = 0; k < st.platforms.length; k++) minY = Math.min(minY, st.platforms[k].y);
      var px = st.platX, py = minY - 62;
      var tan = st.plate === 'tan';
      var bw = Math.max(108, st.name.length * 19 + 34), bh = 28;
      var x = px - bw / 2, y = py - bh / 2;
      st._plate = { x: px, y: py, w: bw, h: bh, tan: tan };

      ctx.save();
      ctx.shadowColor = tan ? 'rgba(220,190,120,.55)' : 'rgba(76,201,240,.55)';
      ctx.shadowBlur = 18 * cam.scale;
      U.roundRect(ctx, x, y, bw, bh, 3);
      ctx.fillStyle = tan ? 'rgba(96,80,44,.96)' : 'rgba(10,62,68,.96)';
      ctx.fill();
      ctx.restore();

      U.roundRect(ctx, x, y, bw, bh, 2);
      ctx.strokeStyle = tan ? 'rgba(238,214,158,.9)' : 'rgba(102,226,236,.8)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.fillStyle = tan ? '#f0e2b4' : '#6ee6f0';
      ctx.roundRect ? 0 : 0;
      U.roundRect(ctx, x + 5, y + 6, 3.4, bh - 12, 1.7);
      ctx.fill();

      // 指向站台的小三角
      ctx.beginPath();
      ctx.moveTo(px, y + bh + 1);
      ctx.lineTo(px - 5.5, y + bh + 10);
      ctx.lineTo(px + 5.5, y + bh + 10);
      ctx.closePath();
      ctx.fillStyle = tan ? 'rgba(230,206,150,.45)' : 'rgba(90,220,230,.45)';
      ctx.fill();
    }
  };

  /* ---------------------------- 信号机 ---------------------------- */
  R.drawSignals = function (ctx, sim) {
    var lw = 1 / this.cam.scale;
    var openIn = Object.create(null);    // 目标节点 → 占用(true)
    var openOut = Object.create(null);
    for (var i = 0; i < sim.trains.length; i++) {
      var tr = sim.trains[i], r = tr.activeRoute;
      if (!r) continue;
      var dest = r.nodes[r.nodes.length - 1].id;
      if (tr.mvExit) openOut[dest] = true; else openIn[dest] = true;
    }
    var blink = 0.55 + 0.45 * Math.sin(this.time * 6);

    for (var s = 0; s < this.lv.stations.length; s++) {
      var st = this.lv.stations[s];
      for (var k = 0; k < st.platforms.length; k++) {
        var pl = st.platforms[k];
        var occ = sim.occupant(st.id, pl.no);
        var inOpen = !!openIn[pl.node];
        var outOpen = !!openOut[pl.node];
        // 到达信号（左）
        this.signal(ctx, pl.x0 - 20 * lw, pl.y, 1, inOpen ? C.green : C.red,
          lw, inOpen ? (0.85 + 0.15 * blink) : (occ ? 0.62 : 0.42));
        // 出发信号（右）
        this.signal(ctx, pl.x1 + 20 * lw, pl.y, -1, outOpen ? C.green : C.red,
          lw, outOpen ? (0.85 + 0.15 * blink) : 0.34);
      }
    }

    // 自动进路标识（已购买的规则）
    if (sim.rules && sim.rules.length) {
      for (var ss = 0; ss < this.lv.stations.length; ss++) {
        var stx = this.lv.stations[ss];
        var ruled = sim.ruledPlatforms(stx.id);
        for (var pk in ruled) {
          var pn = Number(pk);
          var pl2 = stx.platsByNo[pn];
          if (pl2) this.autoBadge(ctx, pl2.x0 + 15 * lw, pl2.y, lw, 'A');
        }
      }
    }

    // 入口信号机
    for (var ib = 0; ib < this.lv.inbounds.length; ib++) {
      var inb = this.lv.inbounds[ib];
      var busy = false;
      for (var j = 0; j < sim.trains.length; j++) {
        var t2 = sim.trains[j];
        if (t2.st === 'lane' && t2.lane === inb.id) continue;
        var r2 = t2.activeRoute;
        if (!r2) continue;
        if (r2.nodes[0] && r2.nodes[0].id === inb.node) { busy = true; break; }
      }
      this.signal(ctx, inb.sigX - 14 * lw, inb.y, 1, busy ? C.red : C.green, lw, busy ? 1 : blink * 0.8);
    }
  };

  /** 自动进路小标 */
  R.autoBadge = function (ctx, x, y, lw, text) {
    ctx.save();
    ctx.font = '700 ' + (8.2 * lw) + 'px ui-monospace,Consolas,monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var tw = ctx.measureText(text).width;
    var w = tw + 8 * lw, h = 11 * lw;
    U.roundRect(ctx, x - w / 2, y - h / 2, w, h, 2 * lw);
    ctx.fillStyle = 'rgba(10,40,32,.92)';
    ctx.fill();
    ctx.strokeStyle = U.rgba(C.green, 0.75);
    ctx.lineWidth = 1 * lw;
    ctx.stroke();
    ctx.fillStyle = '#8ff3cd';
    ctx.fillText(text, x, y + 0.3 * lw);
    ctx.restore();
  };

  R.signal = function (ctx, x, y, dir, color, lw, alpha) {
    ctx.save();
    ctx.globalAlpha = U.clamp(alpha, 0, 1);
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 2.3 * lw, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.moveTo(x + dir * 3.2 * lw, y - 5.2 * lw);
    ctx.lineTo(x + dir * 11 * lw, y - 3.4 * lw);
    ctx.lineTo(x + dir * 11 * lw, y + 3.4 * lw);
    ctx.lineTo(x + dir * 3.2 * lw, y + 5.2 * lw);
    ctx.closePath();
    ctx.fillStyle = U.rgba(color, 0.22);
    ctx.fill();
    ctx.strokeStyle = U.rgba(color, 0.9);
    ctx.lineWidth = 0.95 * lw;
    ctx.stroke();
    ctx.restore();
  };

  /* ---------------------------- 进路预览 ---------------------------- */
  R.drawPreview = function (ctx, sim) {
    var pv = this.preview;
    if (!pv || !pv.pts) return;
    var lw = 1 / this.cam.scale;
    var ok = pv.ok && !pv.blocker;
    var col = ok ? C.green : C.red;
    ctx.save();
    ctx.strokeStyle = U.rgba(col, 0.75);
    ctx.lineWidth = 2 * lw;
    ctx.setLineDash([9 * lw, 7 * lw]);
    ctx.lineDashOffset = -this.time * 60 * lw;
    if (U.polyPath(ctx, { pts: pv.pts })) ctx.stroke();
    ctx.restore();
    // 终点标记
    var last = pv.pts[pv.pts.length - 1];
    ctx.strokeStyle = U.rgba(col, 0.9);
    ctx.lineWidth = 1.5 * lw;
    ctx.beginPath();
    ctx.arc(last.x, last.y, 11 * lw, 0, Math.PI * 2);
    ctx.stroke();
  };

  /* ---------------------------- 列车 ---------------------------- */
  R.drawTrains = function (ctx, sim) {
    var lw = 1 / this.cam.scale;
    var CH = TD.CAR_H;
    var step = TD.CAR_LEN + 1.4;

    for (var i = 0; i < sim.trains.length; i++) {
      var tr = sim.trains[i];
      if (tr.st === 'done') continue;
      var poly = tr.corridor;
      if (!poly) continue;
      var sF = Math.min(tr.s, poly.len);
      var sR = Math.max(0, tr.s - tr.bodyLen);
      if (sF - sR < 2) continue;
      var selected = sim.sel === tr;
      var pF = U.polyAt(poly, sF);
      var pR = U.polyAt(poly, sR);

      // 车头方向的光晕
      ctx.save();
      var lg = ctx.createRadialGradient(pF.x, pF.y, 0, pF.x, pF.y, 30 * lw);
      lg.addColorStop(0, U.rgba(tr.color, 0.12));
      lg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = lg;
      ctx.beginPath(); ctx.arc(pF.x, pF.y, 30 * lw, 0, Math.PI * 2); ctx.fill();
      ctx.restore();

      // 轮廓
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      var BW = CH * 0.90;                  // 车身画得比占位略窄一点，看起来更轻
      ctx.strokeStyle = 'rgba(12,22,36,.92)';
      ctx.lineWidth = BW + 2.4 * lw;
      if (U.polyPath(ctx, poly, sR, sF)) ctx.stroke();

      // 车体
      ctx.strokeStyle = '#e4edf7';
      ctx.lineWidth = BW;
      if (U.polyPath(ctx, poly, sR, sF)) ctx.stroke();

      // 窗带（窄，留在车身中间偏上）
      ctx.save();
      ctx.translate(0, -1.0 * lw);
      ctx.strokeStyle = 'rgba(30,46,66,.88)';
      ctx.lineWidth = BW * 0.34;
      if (U.polyPath(ctx, poly, sR, sF)) ctx.stroke();
      ctx.restore();

      // 车种色带（贴在下缘内侧）
      ctx.save();
      ctx.translate(0, BW * 0.31);
      ctx.strokeStyle = U.rgba(tr.color, 0.9);
      ctx.lineWidth = 1.8 * lw;
      if (U.polyPath(ctx, poly, sR, sF)) ctx.stroke();
      ctx.restore();

      // 分节线
      ctx.strokeStyle = 'rgba(74,100,128,.85)';
      ctx.lineWidth = 1.7 * lw;
      ctx.beginPath();
      for (var k = 1; k < tr.cars; k++) {
        var d = tr.s - k * step;
        if (d <= 0.5 || d >= poly.len - 0.5) continue;
        var pc = U.polyAt(poly, d);
        var nx = -Math.sin(pc.ang) * (BW / 2 - 1.2 * lw);
        var ny = Math.cos(pc.ang) * (BW / 2 - 1.2 * lw);
        ctx.moveTo(pc.x - nx, pc.y - ny);
        ctx.lineTo(pc.x + nx, pc.y + ny);
      }
      ctx.stroke();

      // 车头：车种色鼻锥 + 头灯
      ctx.save();
      ctx.translate(pF.x, pF.y);
      ctx.rotate(pF.ang);
      ctx.fillStyle = U.rgba(tr.color, 0.96);
      ctx.beginPath();
      ctx.moveTo(BW * 0.38, 0);
      ctx.lineTo(-1.5 * lw, -BW * 0.36);
      ctx.lineTo(-1.5 * lw, BW * 0.36);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,251,232,.95)';
      ctx.beginPath(); ctx.arc(BW * 0.19, 0, 2.0 * lw, 0, Math.PI * 2); ctx.fill();
      ctx.restore();

      // 尾灯
      ctx.save();
      ctx.fillStyle = 'rgba(255,92,108,.9)';
      ctx.beginPath(); ctx.arc(pR.x, pR.y, 1.8 * lw, 0, Math.PI * 2); ctx.fill();
      ctx.restore();

      // 预排进路（虚线）
      if (tr.pre) {
        var pst = sim.lv.stMap[tr.pre.st];
        var ppl = null;
        if (pst) {
          ppl = (tr.pre.plat === 0) ? (pst.bypassNode ? sim.lv.g.nodes[pst.bypassNode] : null)
                                    : pst.platsByNo[tr.pre.plat];
        }
        if (ppl) {
          ctx.save();
          ctx.strokeStyle = 'rgba(120,226,255,.55)';
          ctx.lineWidth = 1.6 * lw;
          ctx.setLineDash([6 * lw, 7 * lw]);
          ctx.lineDashOffset = -this.time * 40 * lw;
          ctx.beginPath();
          ctx.moveTo(pF.x, pF.y);
          ctx.lineTo(ppl.x, ppl.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(120,226,255,.9)';
          ctx.beginPath(); ctx.arc(ppl.x, ppl.y, 3 * lw, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
      }

      // 选中光圈
      if (selected) {
        ctx.save();
        ctx.strokeStyle = U.rgba(C.green, 0.45 + 0.55 * Math.sin(this.time * 5));
        ctx.lineWidth = 1.6 * lw;
        ctx.beginPath(); ctx.arc(pF.x, pF.y, 26 * lw, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }

      // 到站闪光
      if (tr.flash > 0) {
        ctx.save();
        ctx.globalAlpha = tr.flash * 0.55;
        ctx.strokeStyle = tr.arrived && tr.arrived.kind === 'ok' ? C.green : C.amber;
        ctx.lineWidth = 2.2 * lw;
        var rr = (1 - tr.flash) * 46 * lw + 14 * lw;
        ctx.beginPath(); ctx.arc(pF.x, pF.y, rr, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }

      // 等待中的指示点
      if (tr.st === 'hold' || tr.st === 'blocked') {
        ctx.save();
        ctx.globalAlpha = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(this.time * 6));
        ctx.fillStyle = tr.waitT > 60 ? C.red : C.amber;
        ctx.beginPath(); ctx.arc(pF.x, pF.y - 15 * lw, 3 * lw, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }
  };

  /* ---------------------------- 悬停 ---------------------------- */
  R.drawHoverWorld = function (ctx, sim) {
    if (!this.hover) return;
    var lw = 1 / this.cam.scale;
    var hv = this.hover;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.5)';
    ctx.lineWidth = 1.2 * lw;
    if (hv.type === 'plat') {
      var pl = hv.plat;
      U.roundRect(ctx, pl.x0 - 3 * lw, pl.y - 18 * lw, (pl.x1 - pl.x0) + 6 * lw, 36 * lw, 4 * lw);
      ctx.stroke();
    } else if (hv.type === 'train') {
      var p = sim.posOf(hv.train);
      ctx.beginPath(); ctx.arc(p.x, p.y, 22 * lw, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  };

  /* ---------------------------- 文字（屏幕空间） ---------------------------- */
  R.drawText = function (ctx, str, x, y, o) {
    o = o || {};
    var cam = this.cam;
    var p = cam.toScreen(x, y);
    var size = o.size || 12;
    ctx.save();
    ctx.font = (o.weight || 600) + ' ' + size + 'px ' + (o.mono ? 'ui-monospace,Consolas,monospace' : '"PingFang SC","Microsoft YaHei",system-ui,sans-serif');
    ctx.textAlign = o.align || 'center';
    ctx.textBaseline = o.baseline || 'middle';
    if (o.spacing) ctx.letterSpacing = o.spacing + 'px';
    if (o.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,.85)';
      ctx.shadowBlur = 6;
    }
    ctx.fillStyle = o.color || '#fff';
    ctx.fillText(str, p.x, p.y);
    ctx.restore();
  };

  /* ---------------------------- 标签层 ---------------------------- */
  R.drawLabels = function (ctx, sim) {
    var cam = this.cam;
    var placed = [];
    var me = this;

    function hits(b) {
      for (var i = 0; i < placed.length; i++) {
        var q = placed[i];
        if (b.x < q.x + q.w && b.x + b.w > q.x && b.y < q.y + q.h && b.y + b.h > q.y) return true;
      }
      return false;
    }

    var scale = U.clamp(cam.scale, 0.55, 1.2);

    // 站名牌文字
    for (var si = 0; si < this.lv.stations.length; si++) {
      var stt = this.lv.stations[si];
      if (!stt._plate) continue;
      var pl0 = stt._plate;
      var sp0 = cam.toScreen(pl0.x, pl0.y);
      me.drawText(ctx, stt.name, pl0.x + 3 / cam.scale, pl0.y, {
        size: 14, weight: 800, color: pl0.tan ? '#fff8e2' : '#dcfeff',
        align: 'center', baseline: 'middle', spacing: 1.5
      });
      if (stt.en) {
        me.drawText(ctx, stt.en, pl0.x, pl0.y - 20, {
          size: 8, weight: 700, color: pl0.tan ? 'rgba(230,206,150,.7)' : 'rgba(120,225,235,.7)',
          align: 'center', baseline: 'middle', spacing: 2.6
        });
      }
    }

    // 入口方向说明
    for (var i = 0; i < this.lv.inbounds.length; i++) {
      var ib = this.lv.inbounds[i];
      var p = cam.toScreen(ib.sigX - 250, ib.y - 24);
      if (p.x > -100 && p.x < this.w + 100) {
        me.drawText(ctx, ib.label, ib.sigX - 250, ib.y - 24, {
          size: 10, weight: 600, color: 'rgba(120,150,185,.6)', align: 'center', spacing: 2
        });
      }
    }
    for (var e = 0; e < this.lv.exits.length; e++) {
      var ex = this.lv.exits[e];
      var exp0 = cam.toScreen(ex.x, ex.y);
      if (exp0.x < -80 || exp0.x > this.w + 80) continue;
      me.drawText(ctx, ex.label, ex.x + 130, ex.y - 24, {
        size: 10, weight: 600, color: 'rgba(120,150,185,.6)', align: 'center', spacing: 2
      });
    }

    // 站台号
    for (var s = 0; s < this.lv.stations.length; s++) {
      var st = this.lv.stations[s];
      for (var k = 0; k < st.platforms.length; k++) {
        var pl = st.platforms[k];
        var pp = cam.toScreen(pl.x, pl.y);
        var occ = sim.occupant(st.id, pl.no);
        var chip = pl._chip;
        if (!chip) continue;
        me.drawText(ctx, (pl.trackNo || String(pl.no)), chip.cx, chip.cy, {
          size: 10.5 * scale, weight: 800, mono: true,
          color: occ ? 'rgba(255,214,130,1)' : 'rgba(198,222,246,.92)'
        });

      }
      // 通过线
      if (st.bypassNode) {
        var bn = this.lv.g.nodes[st.bypassNode];
        me.drawText(ctx, '正线 ' + (st.bypassY !== null && st.thruLabel ? st.thruLabel : 'I / II'), bn.x, bn.y, {
          size: 10 * scale, weight: 700, color: 'rgba(110,220,240,.55)', spacing: 2
        });
      }
    }

    // 列车标签
    for (var t = 0; t < sim.trains.length; t++) {
      var tr = sim.trains[t];
      if (tr.st === 'done') continue;
      var pos = sim.posOf(tr);
      var sp = cam.toScreen(pos.x, pos.y);
      if (sp.x < -260 || sp.x > this.w + 260 || sp.y < -120 || sp.y > this.h + 120) continue;

      var mv = sim.currentMove(tr);
      var dueTxt = mv && mv.due ? U.fmtHM(mv.due) : '';
      var destTxt = '';
      if (mv && mv.kind === 'stop') {
        var stt = this.lv.stMap[mv.st];
        var rt = sim.routeText(mv);
        destTxt = rt.text + (rt.changed ? '(改)' : '');
        if (stt) destTxt = stt.name + ' · ' + destTxt;
      } else if (mv && mv.exit) {
        destTxt = '驶离';
      } else {
        destTxt = '中转';
      }

      var late = mv && mv.due ? sim.clock - mv.due : 0;
      var statusCol = tr.color;
      var statusTxt = '';
      if (tr.st === 'dwell') {
        var left = Math.max(0, tr.dwellMax - tr.dwellT);
        statusTxt = '停站 ' + Math.ceil(left) + 's';
        statusCol = C.cyan;
      } else if (tr.st === 'hold' || tr.st === 'lane') {
        statusTxt = '待进路';
        statusCol = C.amber;
      } else if (tr.st === 'blocked') {
        statusTxt = '待发车';
        statusCol = C.amber;
      } else if (tr.st === 'run') {
        statusTxt = '运行';
        statusCol = C.green;
      }

      var lines = [];
      var head = tr.name;
      var sub = destTxt + (tr.turn ? ' · 折返' : '') + (dueTxt ? '  ' + dueTxt : '');
      var size1 = 13, size2 = 10.5;
      var w1 = head.length * 8.1 + 18;
      var w2 = sub.length * 6.9 + 14;
      var bw = Math.max(w1, w2) + 54;
      var bh = 38;

      var bx = U.clamp(sp.x - bw / 2, 6, this.w - bw - 6);
      // 靠近顶部的车，标签放到上方，免得盖住站台
      // 只有在"站名牌和车之间确实有地方"时才把标签放到上方
      var above = (sp.y - bh - 34) > 156;
      var by = U.clamp(above ? sp.y - bh - 30 : sp.y + 26, 72, this.h - bh - 62);
      var box = { x: bx, y: by, w: bw, h: bh, prio: tr.st === 'hold' || tr.st === 'lane' };
      if (tr.st === 'dwell' || tr.st === 'run') {
        if (hits(box) && !(sim.sel === tr)) continue;
      }
      placed.push(box);

      // 引线：从车顶连到标签，避免看不出标签属于谁
      ctx.save();
      var anchorX = U.clamp(sp.x, bx + 10, bx + bw - 10);
      ctx.strokeStyle = U.rgba(tr.color, 0.42);
      ctx.lineWidth = 1;
      ctx.beginPath();
      var leadY = above ? (by + bh + 1) : (by - 1);
      var dotY = above ? (sp.y - 11) : (sp.y + 11);
      ctx.moveTo(sp.x, dotY);
      ctx.lineTo(anchorX, leadY);
      ctx.stroke();
      ctx.fillStyle = U.rgba(tr.color, 0.85);
      ctx.beginPath(); ctx.arc(sp.x, dotY, 2.1, 0, Math.PI * 2); ctx.fill();
      ctx.restore();

      // 背板
      ctx.save();
      U.roundRect(ctx, bx, by, bw, bh, 4);
      ctx.fillStyle = sim.sel === tr ? 'rgba(14,44,36,.97)' : 'rgba(7,12,20,.93)';
      ctx.fill();
      ctx.strokeStyle = sim.sel === tr ? U.rgba(C.green, 0.8) : U.rgba(tr.color, 0.30);
      ctx.lineWidth = 1;
      ctx.stroke();
      // 左侧色条
      ctx.fillStyle = U.rgba(tr.color, 0.9);
      U.roundRect(ctx, bx + 3, by + 5, 3.4, bh - 10, 1.7);
      ctx.fill();
      ctx.restore();

      // 车次
      ctx.save();
      ctx.font = '700 ' + size1 + 'px ui-monospace,Consolas,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#eaf3ff';
      ctx.fillText(tr.name, bx + 12, by + 14);
      ctx.restore();

      // 状态
      ctx.save();
      ctx.font = '700 ' + size2 + 'px ui-monospace,Consolas,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillStyle = statusCol;
      ctx.fillText(statusTxt, bx + bw - 10, by + 14);
      ctx.restore();

      // 目的地
      ctx.save();
      ctx.font = '600 ' + size2 + 'px "PingFang SC","Microsoft YaHei",sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(150,175,205,.95)';
      ctx.fillText(sub.slice(0, 30), bx + 12, by + 27);
      ctx.restore();

      // 晚点角标
      if (late > 60 && mv && mv.kind === 'stop') {
        ctx.save();
        ctx.font = '700 9px ui-monospace,Consolas,monospace';
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillStyle = C.red;
        ctx.fillText('+' + Math.floor(late / 60) + ':' + U.pad2(Math.floor(late % 60)), bx + bw - 10, by + 27);
        ctx.restore();
      }
    }
  };

  /* ---------------------------- 新手引导聚光灯 ---------------------------- */
  R.drawSpot = function (ctx, spot, dim) {
    var s = spot || this.spot;
    if (!s) return;
    var cam = this.cam;
    var p = cam.toScreen(s.x, s.y);
    var t = this.time;
    var pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
    var rx = Math.max(38, (s.rx || s.r || 70) * cam.scale) * (0.95 + 0.06 * pulse);
    var ry = Math.max(38, (s.ry || s.r || 70) * cam.scale) * (0.95 + 0.06 * pulse);
    var r = Math.max(rx, ry);

    // 聚焦暗角（提示模式不压暗，避免反复遮挡）
    if (dim !== false) {
      var g = ctx.createRadialGradient(p.x, p.y, r * 0.5, p.x, p.y, Math.max(this.w, this.h) * 0.62);
      g.addColorStop(0, 'rgba(2,5,10,0)');
      g.addColorStop(0.30, 'rgba(2,5,10,.30)');
      g.addColorStop(1, 'rgba(2,5,10,.62)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.w, this.h);
    }

    // 脉冲圆环
    ctx.save();
    ctx.strokeStyle = U.rgba(C.green, 0.55 + 0.35 * pulse);
    ctx.lineWidth = 2.4;
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -t * 42;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // 内圈柔光
    var rg = ctx.createRadialGradient(p.x, p.y, r * 0.55, p.x, p.y, r);
    rg.addColorStop(0, U.rgba(C.green, 0));
    rg.addColorStop(1, U.rgba(C.green, 0.10 + 0.06 * pulse));
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 指示三角（放在靶心下方）
    var ty = p.y + ry + 10 + 4 * pulse;
    ctx.fillStyle = U.rgba(C.green, 0.9);
    ctx.beginPath();
    ctx.moveTo(p.x, ty);
    ctx.lineTo(p.x - 8, ty + 12);
    ctx.lineTo(p.x + 8, ty + 12);
    ctx.closePath();
    ctx.fill();

    // 文案
    if (s.label) {
      ctx.save();
      ctx.font = '700 11.5px "PingFang SC","Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      var tw = ctx.measureText(s.label).width;
      var bx = p.x - tw / 2 - 9, by = ty + 18;
      U.roundRect(ctx, bx, by, tw + 18, 22, 3);
      ctx.fillStyle = 'rgba(8,20,16,.92)';
      ctx.fill();
      ctx.strokeStyle = U.rgba(C.green, 0.5);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#d6ffee';
      ctx.fillText(s.label, p.x, by + 16);
      ctx.restore();
    }
  };

  TD.Renderer = Renderer;

})(window);
