/* ============================================================
   build.js — 自由铺轨 / 建站
   ------------------------------------------------------------
   网格上铺轨：格子=节点，相邻有轨=区段，度数≥3 自动成为道岔。
   玩家花预算铺轨、建站台；开工后按自建站场生成时刻表开始调度。
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;

  var COST = { track: 90, plat: 650 };
  var REFUND = 0.5;

  var B = TD.Build = {
    active: false,
    spec: null,
    cells: null,
    money: 0,
    tool: 'track',
    hover: null,
    nextNo: 1,
    lv: null,
    onDone: null,
    msg: '',

    /* ---------------------------- 生命周期 ---------------------------- */
    start: function (lv, onDone) {
      var spec = lv.build;
      this.lv = lv;
      this.spec = spec;
      this.onDone = onDone || null;
      this.cells = Object.create(null);
      this.money = spec.budget;
      this.tool = 'track';
      this.hover = null;
      this.nextNo = 1;
      this.active = true;
      this.msg = '先铺轨，再在轨上建站台';

      var c = spec.cell;
      // 预置：两个入口格 + 一个出口格
      this.cells[this.key(0, spec.inCy[0])] = { cx: 0, cy: spec.inCy[0], kind: 'track', fixed: true };
      this.cells[this.key(0, spec.inCy[1])] = { cx: 0, cy: spec.inCy[1], kind: 'track', fixed: true };
      this.cells[this.key(spec.cols - 1, spec.outCy)] = { cx: spec.cols - 1, cy: spec.outCy, kind: 'track', fixed: true };

      TD.UI.enterBuild(this);
      return this;
    },

    stop: function () {
      this.active = false;
      this.cells = null;
      this.hover = null;
      TD.UI.exitBuild();
    },

    /* ---------------------------- 网格 ---------------------------- */
    key: function (cx, cy) { return cx + ',' + cy; },
    get: function (cx, cy) { return this.cells[this.key(cx, cy)] || null; },
    world: function (cx, cy) {
      var s = this.spec;
      return { x: cx * s.cell, y: cy * s.cell };
    },
    cellAt: function (wx, wy) {
      var s = this.spec;
      var cx = Math.round(wx / s.cell), cy = Math.round(wy / s.cell);
      if (cx < 0 || cy < 0 || cx >= s.cols || cy >= s.rows) return null;
      return { cx: cx, cy: cy };
    },
    neighborBuilt: function (cx, cy) {
      var d = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var i = 0; i < 4; i++) {
        if (this.get(cx + d[i][0], cy + d[i][1])) return true;
      }
      return false;
    },
    platforms: function () {
      var out = [];
      for (var k in this.cells) if (this.cells[k].kind === 'plat') out.push(this.cells[k]);
      out.sort(function (a, b) { return a.no - b.no; });
      return out;
    },

    /* ---------------------------- 操作 ---------------------------- */
    canPlace: function (cx, cy) {
      if (this.spec.inCy.indexOf(cy) >= 0 && cx === 0) return false; // 入口格已占
      if (cx === this.spec.cols - 1 && cy === this.spec.outCy) return false;
      if (this.get(cx, cy)) return false;
      return this.neighborBuilt(cx, cy);
    },

    place: function (cx, cy) {
      var s = this.spec;
      if (!this.canPlace(cx, cy)) { this.flash('这里不能铺轨：要挨着已有轨道'); return false; }
      if (this.money < COST.track) { this.flash('预算不够铺轨'); return false; }
      this.money -= COST.track;
      this.cells[this.key(cx, cy)] = { cx: cx, cy: cy, kind: 'track' };
      this.msg = '已铺轨 -¥' + COST.track;
      return true;
    },

    makePlatform: function (cx, cy) {
      var c = this.get(cx, cy);
      if (!c) { this.flash('先在这格铺轨，再建站台'); return false; }
      if (c.kind === 'plat') { this.flash('这格已经是站台了'); return false; }
      if (this.money < COST.plat) { this.flash('预算不够建站台'); return false; }
      this.money -= COST.plat;
      c.kind = 'plat';
      c.no = this.nextNo++;
      this.msg = '站台 ' + c.no + ' 建成 -¥' + COST.plat;
      return true;
    },

    erase: function (cx, cy) {
      var c = this.get(cx, cy);
      if (!c) return false;
      if (c.fixed) { this.flash('入口/出口不能拆'); return false; }
      // 拆掉会让其他格子失去连接则拒绝
      var key = this.key(cx, cy);
      var backup = c;
      delete this.cells[key];
      var reach = this.reachable();
      var okAll = true;
      for (var k in this.cells) {
        if (!reach[k]) { okAll = false; break; }
      }
      if (!okAll) {
        this.cells[key] = backup;
        this.flash('拆了会让轨道断开');
        return false;
      }
      var back = (c.kind === 'plat') ? Math.round(COST.plat * REFUND) : Math.round(COST.track * REFUND);
      this.money += back;
      if (c.kind === 'plat') this.renumber();
      this.msg = '已拆除 +¥' + back;
      return true;
    },

    renumber: function () {
      var ps = this.platforms();
      this.nextNo = 1;
      ps.sort(function (a, b) { return (a.cy - b.cy) || (a.cx - b.cx); });
      ps.forEach(function (p) { p.no = this.nextNo++; }, this);
    },

    /** 从入口出发能走到的格子 */
    reachable: function () {
      var seen = Object.create(null);
      var q = [];
      var keys = Object.keys(this.cells);
      for (var i = 0; i < keys.length; i++) {
        var c = this.cells[keys[i]];
        if (c.cx === 0 && this.spec.inCy.indexOf(c.cy) >= 0) { seen[keys[i]] = true; q.push(c); }
      }
      var d = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      while (q.length) {
        var cur = q.pop();
        for (var j = 0; j < 4; j++) {
          var nx = cur.cx + d[j][0], ny = cur.cy + d[j][1];
          var k = this.key(nx, ny);
          if (this.cells[k] && !seen[k]) { seen[k] = true; q.push(this.cells[k]); }
        }
      }
      return seen;
    },

    /** 出口格是否可达 */
    exitReachable: function () {
      var seen = this.reachable();
      return !!seen[this.key(this.spec.cols - 1, this.spec.outCy)];
    },

    validate: function () {
      var ps = this.platforms();
      if (ps.length < 2) return { ok: false, msg: '至少要建 2 个站台' };
      var seen = this.reachable();
      for (var i = 0; i < ps.length; i++) {
        if (!seen[this.key(ps[i].cx, ps[i].cy)]) {
          return { ok: false, msg: '站台 ' + ps[i].no + ' 没有和入口连通' };
        }
      }
      if (!this.exitReachable()) return { ok: false, msg: '线路没有通到出口' };
      return { ok: true, msg: '可以开工' };
    },

    apply: function (cx, cy) {
      if (this.tool === 'track') this.place(cx, cy);
      else if (this.tool === 'plat') this.makePlatform(cx, cy);
      else if (this.tool === 'erase') this.erase(cx, cy);
      if (TD.UI && TD.UI.buildMsg) TD.UI.buildMsg(this);
      TD.Sound.click();
    },

    flash: function (m) {
      this.msg = m;
      TD.Sound.sigDeny();
      if (TD.UI && TD.UI.buildMsg) TD.UI.buildMsg(this);
    },

    /* ---------------------------- 开工 → 生成关卡 ---------------------------- */
    confirm: function () {
      var v = this.validate();
      if (!v.ok) { this.flash(v.msg); return null; }
      var lv = this.build();
      this.active = false;
      TD.UI.exitBuild();
      if (this.onDone) this.onDone(lv);
      return lv;
    },

    build: function () {
      var spec = this.spec, cells = this.cells, me = this;
      var g = TD.makeGraph();
      var cell = spec.cell;

      function nid(c) { return 'G' + c.cx + '_' + c.cy; }

      // 站台站场
      var st = {
        id: 'yard', name: '自建站场', en: 'CUSTOM YARD', plate: 'teal',
        x: 0, platX: 0, rectW: spec.cell * 1.7,
        platforms: [], platsByNo: Object.create(null),
        bypassNode: null, bypassY: null, entrySig: null
      };

      // 入口 / 出口节点
      var inbounds = [], exits = [];
      spec.inCy.forEach(function (cy, i) {
        var id = 'BIN' + i, n = 'IB' + i;
        var sigX = -cell;
        var y = cy * cell;
        g.addNode(n, sigX, y, 'sig', { inbound: id });
        inbounds.push({ id: id, node: n, sigX: sigX, y: y, x0: -cell * 6, label: '入口 ' + (i + 1), slotGap: 126 });
      });
      var outY = spec.outCy * cell;
      g.addNode('BOUT', spec.cols * cell, outY, 'buf', { exit: 'e' });
      exits.push({ id: 'e', node: 'BOUT', x: spec.cols * cell, y: outY, x1: spec.cols * cell + 220, label: '出口' });

      // 格子节点
      for (var k in cells) {
        var c = cells[k];
        var w = me.world(c.cx, c.cy);
        var deg = 0;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          if (cells[me.key(c.cx + d[0], c.cy + d[1])]) deg++;
        });
        var kind = c.kind === 'plat' ? 'plat' : (deg >= 3 ? 'sw' : 'joint');
        g.addNode(nid(c), w.x, w.y, kind, c.kind === 'plat' ? { st: 'yard', no: c.no } : null);
      }

      // 区段（四邻接）
      var done = Object.create(null);
      for (var k2 in cells) {
        var c2 = cells[k2];
        [[1, 0], [0, 1]].forEach(function (d) {
          var nb = cells[me.key(c2.cx + d[0], c2.cy + d[1])];
          if (!nb) return;
          var id = 'E' + c2.cx + '_' + c2.cy + '_' + d[0] + '_' + d[1];
          if (done[id]) return;
          done[id] = true;
          g.addEdge(id, nid(c2), nid(nb));
        });
      }

      // 入口/出口连线
      spec.inCy.forEach(function (cy, i) {
        var c = cells[me.key(0, cy)];
        if (c) g.addEdge('EI' + i, 'IB' + i, nid(c));
      });
      var oc = cells[me.key(spec.cols - 1, spec.outCy)];
      if (oc) g.addEdge('EO', nid(oc), 'BOUT');

      // 站台
      var ps = this.platforms();
      ps.forEach(function (p) {
        var w = me.world(p.cx, p.cy);
        st.platforms.push({
          no: p.no, node: nid(p), y: w.y, st: 'yard', x: w.x,
          x0: w.x - cell * 0.85, x1: w.x + cell * 0.85
        });
        st.platsByNo[p.no] = st.platforms[st.platforms.length - 1];
      });
      st.platX = st.platforms.length ? st.platforms[0].x : 0;
      st.x = st.platX;

      // 可达性
      var reach = Object.create(null);
      inbounds.forEach(function (ib) {
        reach[ib.id] = { yard: [] };
        st.platforms.forEach(function (pl) {
          if (g.path(ib.node, pl.node)) reach[ib.id].yard.push(pl.no);
        });
      });

      // 时刻表
      var speed = { Com: 92, Reg: 88, IC: 112 };
      var dwell = { Com: 24, Reg: 20, IC: 16 };
      var slack = 18;
      var clock0 = 8 * 3600;
      var n = spec.trains || 12;
      var trains = [];
      var plats = st.platforms;
      for (var i = 0; i < n; i++) {
        var ib = inbounds[i % inbounds.length];
        var pl = plats[(i * 3) % plats.length];
        if (!pl) break;
        var cls = (i % 4 === 3) ? 'IC' : (i % 3 === 2 ? 'Reg' : 'Com');
        var spd = speed[cls];
        var seq = g.path(ib.node, pl.node) || [];
        var travel = (ib.sigX - ib.x0) / spd + g.seqLen(seq) / spd;
        var at = 8 + i * 17;
        trains.push({
          name: cls + (cls === 'IC' ? '7' : cls === 'Reg' ? '4' : '2') + U.pad2(11 + i * 3),
          cls: cls, cars: cls === 'IC' ? 4 : 3, from: ib.id, speed: spd, at: at,
          stops: [{
            st: 'yard', plat: pl.no, node: pl.node, thru: false,
            due: clock0 + at + travel + slack, dwell: dwell[cls]
          }]
        });
      }

      // 通关目标：按理想收益折算
      var base = { Com: 220, Reg: 300, IC: 520 };
      var max = 0;
      trains.forEach(function (t) { max += Math.round((base[t.cls] || 220) * 1.35); });
      var targets = [Math.round(max * 0.45), Math.round(max * 0.70), Math.round(max * 0.86)];

      // 省下来的预算折算成启动资金（一半）
      var carry = Math.floor(this.money * 0.5);

      var bounds = { x0: -cell * 1.6, y0: -cell * 0.8, x1: spec.cols * cell + cell * 1.6, y1: (spec.rows - 1) * cell + cell * 0.8 };

      var level = {
        id: 'sand', idx: spec.idx, chapter: '第五章 · 自建',
        name: '自建站场', en: 'CUSTOM YARD',
        clock0: clock0, slack: slack, targets: targets,
        dwell: dwell, speed: speed, maxStrikes: 3,
        g: g, stations: [st], stMap: { yard: st },
        inbounds: inbounds, exits: exits, bounds: bounds,
        trains: trains, offers: [],
        reach: reach,
        startMoney: carry,
        desc: '自己铺轨、自己建站台，然后按自建站场跑车。',
        hint: '站台够多才不堵；省下来的预算有一半会变成启动资金。',
        exitFor: function (fromNode) {
          for (var i = 0; i < exits.length; i++) {
            var sq = g.path(fromNode, exits[i].node);
            if (sq) return { seq: sq, exit: exits[i] };
          }
          return null;
        }
      };
      return level;
    },

    /* ---------------------------- 渲染 ---------------------------- */
    draw: function (ctx, R) {
      var spec = this.spec, cam = R.cam, lw = 1 / cam.scale;
      var cell = spec.cell;
      var t = R.time;

      // 网格
      ctx.strokeStyle = 'rgba(110,150,200,.10)';
      ctx.lineWidth = 1 * lw;
      ctx.beginPath();
      for (var x = 0; x < spec.cols; x++) {
        for (var y = 0; y < spec.rows; y++) {
          var w = this.world(x, y);
          ctx.moveTo(w.x + 2.4 * lw, w.y);
          ctx.arc(w.x, w.y, 2.4 * lw, 0, Math.PI * 2);
        }
      }
      ctx.fillStyle = 'rgba(120,160,210,.18)';
      ctx.fill();

      // 入口 / 出口
      spec.inCy.forEach(function (cy, i) {
        var a = { x: -cell, y: cy * cell }, b = { x: 0, y: cy * cell };
        ctx.strokeStyle = 'rgba(53,230,161,.8)';
        ctx.lineWidth = 5 * lw;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      });
      var ea = { x: (spec.cols - 1) * cell, y: spec.outCy * cell }, eb = { x: spec.cols * cell, y: spec.outCy * cell };
      ctx.strokeStyle = 'rgba(76,201,240,.8)';
      ctx.beginPath(); ctx.moveTo(ea.x, ea.y); ctx.lineTo(eb.x, eb.y); ctx.stroke();

      // 已铺轨
      var me = this;
      var drawn = Object.create(null);
      for (var k in this.cells) {
        var c = this.cells[k];
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          var nb = me.get(c.cx + d[0], c.cy + d[1]);
          if (!nb) return;
          var idA = me.key(c.cx, c.cy), idB = me.key(nb.cx, nb.cy);
          var ek = idA < idB ? idA + '|' + idB : idB + '|' + idA;
          if (drawn[ek]) return;
          drawn[ek] = true;
          var p1 = me.world(c.cx, c.cy), p2 = me.world(nb.cx, nb.cy);
          ctx.strokeStyle = 'rgba(20,30,44,.9)';
          ctx.lineWidth = 8 * lw;
          ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
          ctx.strokeStyle = 'rgba(206,224,244,.95)';
          ctx.lineWidth = 2 * lw;
          ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        });
      }

      // 站台
      var ps = this.platforms();
      ps.forEach(function (p) {
        var w = me.world(p.cx, p.cy);
        var wd = cell * 1.7, ht = 20 * lw;
        U.roundRect(ctx, w.x - wd / 2, w.y - ht / 2, wd, ht, 3 * lw);
        ctx.fillStyle = 'rgba(86,120,168,.14)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(126,164,214,.5)';
        ctx.lineWidth = 1.1 * lw;
        ctx.stroke();
      });

      // 悬停预览
      if (this.hover) {
        var hv = this.hover;
        var w2 = this.world(hv.cx, hv.cy);
        var exist = this.get(hv.cx, hv.cy);
        var ok = exist ? (this.tool === 'erase' && !exist.fixed)
                       : (this.tool === 'plat' ? false : this.canPlace(hv.cx, hv.cy));
        if (this.tool === 'plat' && exist && exist.kind === 'track') ok = true;
        ctx.strokeStyle = ok ? 'rgba(53,230,161,.9)' : 'rgba(255,90,106,.85)';
        ctx.lineWidth = 1.8 * lw;
        ctx.setLineDash([7 * lw, 5 * lw]);
        ctx.strokeRect(w2.x - cell / 2, w2.y - cell / 2, cell, cell);
        ctx.setLineDash([]);
      }
    },

    /* ---------------------------- 文本（屏幕空间，由 UI 负责） ---------------------------- */
    labelInfo: function () {
      var v = this.validate();
      return { money: this.money, msg: this.msg, ok: v.ok, why: v.msg, plats: this.platforms().length };
    }
  };

  TD.BUILD_COST = COST;
})(window);
