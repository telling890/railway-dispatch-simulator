/* ============================================================
   sim.js — 行车仿真：列车状态机 / 进路联锁 / 时刻表 / 计分
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;

  var ENTRY_LEN = 1400;
  var CAR_LEN = 26, CAR_GAP = 1.4;
  TD.CAR_H = 16;

  /** 每关在办合同上限 */
  function cfgOfMaxContracts(lv) {
    var n = (lv && lv.trains && lv.trains.length) || 12;
    return Math.max(2, Math.min(4, Math.round(n / 6)));
  }

  var CLASS_INFO = {
    Com: { label: '通勤', color: '#5fd8f5', base: 220 },
    Reg: { label: '地区', color: '#7ee08f', base: 300 },
    IC: { label: '城际', color: '#ff7288', base: 520 }
  };
  TD.CLASS_INFO = CLASS_INFO;
  TD.CAR_LEN = CAR_LEN;
  TD.CAR_GAP = CAR_GAP;
  TD.bodyLen = function (t) { return t.cars * (CAR_LEN + CAR_GAP) - CAR_GAP; };

  /* ============================================================ */
  function Sim(level) {
    this.lv = level;
    this.g = level.g;
    this.reset();
  }
  var P = Sim.prototype;

  P.reset = function () {
    var lv = this.lv;
    this.clock = lv.clock0;
    this.speedMul = 1;
    this.paused = true;
    this.t = 0;
    this.trains = [];
    this.pending = lv.trains.slice();
    this.money = 0;
    this.onTime = 0;
    this.served = 0;
    this.arrivals = 0;
    this.lateCount = 0;
    this.altCount = 0;
    this.strikes = 0;
    this.state = 'running';
    this.autoAssist = false;
    this.sel = null;
    this.blink = 0;
    this.locksE = Object.create(null);
    this.locksN = Object.create(null);
    this.occ = Object.create(null);
    lv.stations.forEach(function (st) { this.occ[st.id] = Object.create(null); }, this);
    this.uid = 0;
    this.preCount = 0;
    this.rules = [];          // 自动进路规则
    this.offers = [];         // 可接合同
    this._offerSeq = 0;
    this._offeredKeys = Object.create(null);
    this.contractsDone = 0;
    this.contractMoney = 0;
    this.contractBreach = 0;
    this.maxContracts = cfgOfMaxContracts(lv);
    this._autoId = 0;
    this.spent = 0;           // 用于统计本关投入
    this.incidents = (lv.incidents || []).map(function (it, i) {
      return {
        key: it.key || ('inc' + (i + 1)),
        at: it.at, dur: it.dur, st: it.st,
        plats: (it.plats || []).map(Number),
        title: it.title || '设备故障', desc: it.desc || '',
        cost: it.cost || 0, lead: it.lead === undefined ? 8 : it.lead,
        state: 'pending', left: it.dur, repaired: false
      };
    });
    this.incidentCount = 0;   // 已发生的故障数
    this.repairCount = 0;     // 已抢修次数
    this.repairSpent = 0;     // 抢修支出

    this.lanes = Object.create(null);
    lv.inbounds.forEach(function (ib) {
      this.lanes[ib.id] = {
        ib: ib,
        poly: U.makePoly([{ x: ib.sigX - ENTRY_LEN, y: ib.y }, { x: ib.sigX, y: ib.y }]),
        list: [],
        spawnS: (ib.x0 - ib.sigX) + ENTRY_LEN,
        sigS: ENTRY_LEN
      };
    }, this);
  };

  /* ---------------------------- 查询 ---------------------------- */
  P.station = function (id) { return this.lv.stMap[id]; };
  P.currentMove = function (tr) { return tr.itin[tr.mi] || null; };
  P.occupant = function (stId, platNo) {
    var o = this.occ[stId];
    return o ? (o[platNo] || null) : null;
  };

  /* ---------------------------- 设备故障 ---------------------------- */
  P.findIncident = function (key) {
    for (var i = 0; i < this.incidents.length; i++) {
      if (this.incidents[i].key === key) return this.incidents[i];
    }
    return null;
  };

  /** 该股道当前是否被故障封锁（返回故障对象，否则 null） */
  P.closureOf = function (stId, platNo) {
    var pn = Number(platNo);
    for (var i = 0; i < this.incidents.length; i++) {
      var inc = this.incidents[i];
      if (inc.state !== 'active' || inc.st !== stId) continue;
      if (inc.plats.indexOf(pn) >= 0) return inc;
    }
    return null;
  };

  P.activeIncidents = function () {
    var out = [];
    for (var i = 0; i < this.incidents.length; i++) {
      if (this.incidents[i].state === 'active') out.push(this.incidents[i]);
    }
    return out;
  };

  /** 即将发生、值得在 HUD 里预警的故障 */
  P.upcomingIncidents = function () {
    var out = [];
    for (var i = 0; i < this.incidents.length; i++) {
      var inc = this.incidents[i];
      if (inc.state !== 'pending') continue;
      if (this.t >= inc.at - inc.lead && this.t < inc.at) out.push(inc);
    }
    out.sort(function (a, b) { return a.at - b.at; });
    return out;
  };

  /* ---------------------------- 生成 ---------------------------- */
  P.spawnAt = function (lvTrain) {
    var lane = this.lanes[lvTrain.from];
    if (!lane) { console.error('未知入口', lvTrain.from); return null; }
    var tr = {
      uid: ++this.uid,
      name: lvTrain.name,
      cls: lvTrain.cls,
      clsLabel: (CLASS_INFO[lvTrain.cls] || CLASS_INFO.Com).label,
      color: (CLASS_INFO[lvTrain.cls] || CLASS_INFO.Com).color,
      cars: lvTrain.cars,
      speed: lvTrain.speed,
      bodyLen: 0,
      st: 'lane',
      corridor: lane.poly,
      s: lane.spawnS,
      lane: lvTrain.from,
      from: lvTrain.from,
      node: this.lanes[lvTrain.from].ib.node,
      mi: 0,
      itin: null,
      dwellT: 0,
      dwellMax: 0,
      waitT: 0,
      dueNow: 0,
      spawnT: this.t,
      arrived: null,
      activeRoute: null,
      releaseAt: null,
      alt: false,
      flash: 0,
      glow: 0,
      warned60: false,
      warned240: false,
      plat: null,
      station: null
    };
    tr.bodyLen = TD.bodyLen(tr);
    if (lvTrain.turn) { tr.turn = true; tr.turnExit = lvTrain.turnExit; }
    tr.itin = this.buildItinerary(lvTrain);
    lane.list.push(tr);
    this.trains.push(tr);
    this.emit('spawn', tr);
    return tr;
  };

  P.buildItinerary = function (t) {
    var lv = this.lv, moves = [], prev = this.lanes[t.from].ib.node;
    for (var i = 0; i < t.stops.length; i++) {
      var sp = t.stops[i];
      if (i > 0) {
        var st = lv.stMap[sp.st];
        var entry = st.entrySig || prev;
        moves.push({ kind: 'transit', from: prev, to: entry, node: entry, stopIdx: -1 });
        prev = entry;
      }
      moves.push({
        kind: 'stop', from: prev, to: sp.node, node: sp.node, turnStop: !!t.turn,
        stopIdx: i, st: sp.st, plat: sp.plat, due: sp.due,
        dwell: sp.dwell, thru: !!sp.thru
      });
      prev = sp.node;
    }
    // 折返车（始发终到）：从原方向返回，走另一侧的出口
    var ex = lv.exitFor(prev, t.turn ? t.turnExit : null);
    if (ex) {
      moves.push({
        kind: 'transit', from: prev, to: ex.exit.node, node: ex.exit.node,
        exit: true, exId: ex.exit.id, turn: !!t.turn
      });
    }
    return moves;
  };

  /* ---------------------------- 进路 ---------------------------- */
  P.conflict = function (seq, fromNode, train) {
    var g = this.g, i;
    for (i = 0; i < seq.length; i++) {
      var own = this.locksE[seq[i].e];
      if (own && own !== train) return own;
    }
    var nodes = g.seqNodes(seq, fromNode);
    for (i = 0; i < nodes.length; i++) {
      var o = this.locksN[nodes[i]];
      if (o && o !== train) return o;
    }
    return null;
  };

  P.lockRoute = function (train, seq, fromNode, baseD, extraEnd) {
    var g = this.g, cur = fromNode, dist = 0;
    var edges = [], nodes = [{ id: fromNode, at: baseD }];
    for (var i = 0; i < seq.length; i++) {
      dist += g.edges[seq[i].e].len;
      edges.push({ id: seq[i].e, at: baseD + dist });
      cur = g.other(seq[i].e, cur);
      nodes.push({ id: cur, at: baseD + dist });
    }
    for (var k = 0; k < edges.length; k++) this.locksE[edges[k].id] = train;
    for (var m = 0; m < nodes.length; m++) this.locksN[nodes[m].id] = train;
    train.activeRoute = {
      seq: seq, from: fromNode, base: baseD, total: dist,
      edges: edges, nodes: nodes, endS: baseD + dist + (extraEnd || 0)
    };
    return train.activeRoute;
  };

  P.releaseLocks = function () {
    var le = this.locksE, ln = this.locksN, k, n, i;
    for (k in le) {
      var tr = le[k], r = tr.activeRoute;
      if (!r) { delete le[k]; continue; }
      var found = false;
      for (i = 0; i < r.edges.length; i++) {
        if (r.edges[i].id === k) {
          found = true;
          if (tr.s - tr.bodyLen >= r.edges[i].at) delete le[k];
          break;
        }
      }
      if (!found) delete le[k];
    }
    for (n in ln) {
      var t2 = ln[n], r2 = t2.activeRoute;
      if (!r2) { delete ln[n]; continue; }
      var ok = false;
      for (i = 0; i < r2.nodes.length; i++) {
        if (r2.nodes[i].id === n) {
          ok = true;
          if (t2.s - t2.bodyLen >= r2.nodes[i].at) delete ln[n];
          break;
        }
      }
      if (!ok) delete ln[n];
    }
  };

  /* ---------------------------- 玩家操作 ---------------------------- */
  P.routeTo = function (train, stId, platNo) {
    if (this.state !== 'running') return { ok: false, msg: '调度已结束' };
    if (!train) return { ok: false, msg: '未选中列车' };
    if (train.st !== 'lane' && train.st !== 'hold') {
      if (train.st === 'run') return { ok: false, msg: train.name + ' 已在运行' };
      if (train.st === 'dwell') return { ok: false, msg: train.name + ' 正在停站' };
      if (train.st === 'blocked') return { ok: false, msg: train.name + ' 等待出站' };
      return { ok: false, msg: '该列车状态不允许' };
    }
    if (train.st === 'lane' && this.lanes[train.lane].list[0] !== train) {
      return { ok: false, msg: '前方列车尚未放行' };
    }
    var mv = this.currentMove(train);
    if (!mv || mv.kind !== 'stop') return { ok: false, msg: '该列车无需进路' };

    var st = this.lv.stMap[stId];
    if (!st) return { ok: false, msg: '未知车站' };
    var wantThru = (platNo === 0 || platNo === 'T');
    var destNode = wantThru ? st.bypassNode : (st.platsByNo[platNo] && st.platsByNo[platNo].node);
    if (!destNode) return { ok: false, msg: '该站没有这个站台' };

    if (mv.thru && !wantThru) return { ok: false, msg: train.name + ' 是直通列车，必须走通过线' };
    if (!mv.thru && wantThru) return { ok: false, msg: train.name + ' 需要停站，不能走通过线' };

    var planned = mv.thru ? wantThru : (mv.plat === platNo);

    var closed = this.closureOf(stId, wantThru ? 0 : platNo);
    if (closed) {
      return {
        ok: false,
        msg: (wantThru ? '通过线' : platNo + ' 股道') + '故障封锁中（还剩 ' + Math.ceil(closed.left) + 's）'
      };
    }

    if (!wantThru) {
      var who = this.occupant(stId, platNo);
      if (who && who !== train) return { ok: false, msg: platNo + ' 站台被 ' + who.name + ' 占用' };
    }

    var fromNode = train.node;
    var seq = this.g.path(fromNode, destNode);
    if (!seq) return { ok: false, msg: '无法排通至 ' + (wantThru ? '通过线' : platNo + ' 站台') };

    var blocker = this.conflict(seq, fromNode, train);
    if (blocker) return { ok: false, msg: '进路与 ' + blocker.name + ' 冲突' };

    this.commitRoute(train, seq, fromNode, mv, planned, destNode, wantThru ? 0 : platNo);
    return {
      ok: true, alt: !planned,
      msg: planned ? (train.name + ' 进路已开放') : (train.name + ' 改停 ' + platNo + ' 站台')
    };
  };

  P.commitRoute = function (train, seq, fromNode, mv, planned, destNode, actualPlat) {
    var baseD;
    if (train.st === 'lane') {
      var lane = this.lanes[train.lane];
      var i0 = lane.list.indexOf(train);
      if (i0 >= 0) lane.list.splice(i0, 1);
      baseD = lane.sigS;
    } else {
      baseD = train.corridor.len;
    }

    var pts = train.corridor.pts.slice();
    var add = this.g.seqPoints(seq, fromNode);
    for (var i = 1; i < add.length; i++) pts.push(add[i]);
    if (mv.exit) {
      var last = pts[pts.length - 1];
      pts.push({ x: last.x + 460, y: last.y });
    }
    train.corridor = U.makePoly(pts);

    // 停车时让整列车落在站台正中（否则车尾会甩到咽喉斜线上）
    var stopPad = (mv.kind === 'stop') ? TD.bodyLen(train) / 2 : 0;
    this.lockRoute(train, seq, fromNode, baseD, stopPad);
    // 出站进路一直跑到走廊尽头（驶出画面）
    if (mv.exit) train.activeRoute.endS = train.corridor.len;
    // 记录"实际"到达节点（改站台时与图定不同）
    mv._node = destNode;
    mv._plat = actualPlat;
    mv._thru = (actualPlat === 0 || actualPlat === 'T');
    train.node = destNode;
    train.st = 'run';
    train.mvExit = !!mv.exit;
    train.alt = !planned;
    train.waitT = 0;
    train.warned60 = false;
    train.warned240 = false;
    this.emit('route', { train: train, alt: !planned });
    if (planned) TD.Sound.sigOpen(); else TD.Sound.click();
  };

  P.releaseAll = function (train) {
    var le = this.locksE, ln = this.locksN, k;
    for (k in le) if (le[k] === train) delete le[k];
    for (k in ln) if (ln[k] === train) delete ln[k];
    train.activeRoute = null;
  };

  P.tryAuto = function (train) {
    var mv = this.currentMove(train);
    if (!mv || mv.kind === 'stop') return false;
    var fromNode = train.node;
    var seq = this.g.path(fromNode, mv.to);
    if (!seq) return false;
    if (this.conflict(seq, fromNode, train)) return false;
    this.commitRoute(train, seq, fromNode, mv, true, mv.to, null);
    return true;
  };

  /* ---------------------------- 主循环 ---------------------------- */
  P.update = function (dtReal) {
    if (this.state !== 'running') { this.tickFx(dtReal); return; }
    if (this.paused || this.speedMul <= 0) { this.tickFx(dtReal); return; }
    var total = Math.min(dtReal, 0.25) * this.speedMul;
    var guard = 0;
    while (total > 1e-6 && guard++ < 400) {
      var h = Math.min(0.045, total);
      this.substep(h);
      total -= h;
      if (this.state !== 'running') break;
    }
    this.tickFx(dtReal);
  };

  P.tickFx = function (dt) {
    this.blink += dt;
    for (var i = 0; i < this.trains.length; i++) {
      var t = this.trains[i];
      if (t.flash > 0) t.flash = Math.max(0, t.flash - dt * 1.6);
      if (t.glow > 0) t.glow = Math.max(0, t.glow - dt * 0.9);
    }
  };

  P.substep = function (h) {
    this.clock += h;
    this.t += h;
    this.spawnDue();
    this.updateIncidents(h);
    this.pumpOffers(h);
    this.applyPreRoutes();
    this.updateLanes(h);
    this.updateTrains(h);
    this.applyAutomation(h);
    this.retryAuto(h);
    this.releaseLocks();
    this.checkEnd();
  };

  P.spawnDue = function () {
    while (this.pending.length && this.pending[0].at <= this.t) {
      this.spawnAt(this.pending.shift());
    }
  };

  P.updateLanes = function (h) {
    // 已放行、但车尾仍在入口线上的列车会限制后车推进
    var limitX = Object.create(null);
    for (var i = 0; i < this.trains.length; i++) {
      var t0 = this.trains[i];
      if (!t0.lane || t0.st === 'lane' || t0.st === 'done') continue;
      var lane0 = this.lanes[t0.lane];
      if (!lane0) continue;
      var rearS = t0.s - t0.bodyLen;
      if (rearS < lane0.sigS) {
        var rx = U.polyAt(t0.corridor, Math.max(0, rearS)).x;
        if (limitX[t0.lane] === undefined || rx < limitX[t0.lane]) limitX[t0.lane] = rx;
      }
    }

    for (var id in this.lanes) {
      var lane = this.lanes[id], list = lane.list;
      var frontS = lane.sigS;
      if (limitX[id] !== undefined) {
        frontS = Math.min(frontS, lane.sigS + (limitX[id] - lane.ib.sigX) - 18);
      }
      for (var k = 0; k < list.length; k++) {
        var t = list[k];
        if (t.st !== 'lane') continue;
        var targetS = frontS - k * lane.ib.slotGap;
        if (t.s < targetS) {
          var gap = targetS - t.s;
          var v = t.speed * Math.min(1, 0.30 + gap / 44);
          t.s = Math.min(targetS, t.s + v * h);
          if (t.waitT > 0) t.waitT = Math.max(0, t.waitT - h);
        } else {
          t.waitT += h;
          this.checkLate(t);
        }
      }
    }
  };

  P.updateTrains = function (h) {
    for (var i = 0; i < this.trains.length; i++) {
      var t = this.trains[i];
      // 站台释放
      if (t.releaseAt && t.s - t.bodyLen >= t.releaseAt.d) {
        if (this.occ[t.releaseAt.st]) delete this.occ[t.releaseAt.st][t.releaseAt.plat];
        t.releaseAt = null;
      }
      if (t.st === 'run') {
        var r = t.activeRoute;
        var end = r ? r.endS : t.corridor.len;
        var ns = t.s + t.speed * h;
        if (ns >= end) { t.s = end; this.completeMove(t); }
        else t.s = ns;
      } else if (t.st === 'dwell') {
        t.dwellT += h;
        if (t.dwellT >= t.dwellMax) this.finishDwell(t);
      } else if (t.st === 'hold') {
        t.waitT += h;
        this.checkLate(t);
      } else if (t.st === 'blocked') {
        t.waitT += h;
        this.checkLate(t);
      }
    }
  };

  /** 列车离场 */
  P.finish = function (t) {
    if (t.st === 'done') return;
    t.pre = null;
    t.st = 'done';
    t.doneT = this.t;
    this.served++;
    this.releaseAll(t);
    var lane0 = t.lane && this.lanes[t.lane];
    if (lane0) {
      var i0 = lane0.list.indexOf(t);
      if (i0 >= 0) lane0.list.splice(i0, 1);
    }
    if (t.releaseAt) {
      if (this.occ[t.releaseAt.st]) delete this.occ[t.releaseAt.st][t.releaseAt.plat];
      t.releaseAt = null;
    }
    this.emit('exit', t);
  };

  P.completeMove = function (t) {
    if (t.activeRoute && t.activeRoute.isShunt) {
      var n = this.g.nodes[t.node];
      if (n && n.st) t.plat = n.no;
      t.activeRoute = null;
      t.st = 'dwell';
      t.dwellT = 0;
      t.dwellMax = 5;
      this.emit('shuntDone', t);
      return;
    }

    var mv = this.currentMove(t);
    if (!mv) { this.finish(t); return; }

    if (mv.exit) { this.finish(t); return; }

    if (mv.kind === 'stop') {
      var actPlat = (mv._plat !== undefined && mv._plat !== null) ? mv._plat : mv.plat;
      var actThru = (mv._thru !== undefined) ? mv._thru : mv.thru;
      t.station = mv.st;
      t.plat = actPlat;
      t.st = 'dwell';
      t.dwellT = 0;
      t.dwellMax = actThru ? 0.06 : mv.dwell;
      if (!actThru) {
        t.releaseAt = { st: mv.st, plat: actPlat, d: t.activeRoute ? t.activeRoute.endS : t.s };
        this.occ[mv.st][actPlat] = t;
      }
      this.scoreArrival(t, mv);
      if (!actThru) TD.Sound.arrive();
      this.emit('arrive', t);
      return;
    }

    // transit 完成 → 在信号处等待
    t.mi++;
    if (t.mi >= t.itin.length) { this.finish(t); return; }
    var nx = this.currentMove(t);
    if (nx.kind === 'transit') {
      if (this.tryAuto(t)) { TD.Sound.depart(); this.emit('depart', t); }
      else { t.st = 'blocked'; t.waitT = 0; this.emit('blocked', t); }
    } else {
      t.st = 'hold';
      t.waitT = 0;
      t.warned60 = false;
      t.warned240 = false;
    }
  };

  P.finishDwell = function (t) {
    t.mi++;
    t.alt = false;
    if (t.mi >= t.itin.length) { this.finish(t); return; }
    var nx = this.currentMove(t);
    if (nx.kind === 'stop') { t.st = 'hold'; t.waitT = 0; return; }

    /* 出站：必须有发车进路。买了"自动发车"规则才自动开放，否则等调度员排 */
    var autoDep = this.autoDepart || (global.TD && TD.App && TD.App.TEST_AUTO_DEPART);
    if (nx.exit && !this.hasDepRule(t) && !autoDep) {
      t.st = 'blocked';
      t.waitT = 0;
      t.needDepart = true;
      this.emit('needDepart', t);
      return;
    }
    t.needDepart = false;
    t.depCleared = true;                   // 已获发车授权，区间一空就自动放
    if (this.tryAuto(t)) {
      TD.Sound.depart();
      this.emit('depart', t);
    } else {
      t.st = 'blocked';
      t.waitT = 0;
      this.emit('needDepart', t);
      this.emit('depWait', t);
    }
  };

  /** 该车所在站场是否买了"自动发车" */
  P.hasDepRule = function (t) {
    if (!this.rules || !this.rules.length) return false;
    var node = this.g.nodes[t.node];
    var stId = node && node.st;
    for (var i = 0; i < this.rules.length; i++) {
      var r = this.rules[i];
      if (r.kind === 'dep' && r.on && (!stId || r.st === stId)) return true;
    }
    return false;
  };

  /** 玩家排发车进路 */
  P.depart = function (train) {
    if (!train) return { ok: false, msg: '未选中列车' };
    if (this.state !== 'running') return { ok: false, msg: '调度已结束' };
    if (train.st !== 'blocked') {
      return { ok: false, msg: train.name + ' 当前不在待发车状态' };
    }
    var mv = this.currentMove(train);
    if (!mv || !mv.exit) return { ok: false, msg: '该列车不需要发车进路' };
    train.needDepart = false;
    train.depCleared = true;
    var res = this.tryAuto(train);
    if (!res) {
      return { ok: true, msg: train.name + ' 发车已授权，等区间空闲后自动开放' };
    }
    TD.Sound.depart();
    this.emit('depart', train);
    return { ok: true, msg: train.name + ' 发车进路已开放' };
  };

  /* ---------------------------- 站内转线作业 ---------------------------- */
  P.shunt = function (train, stId, platNo) {
    if (!train) return { ok: false, msg: '未选中列车' };
    if (this.state !== 'running') return { ok: false, msg: '调度已结束' };
    if (train.st !== 'dwell') return { ok: false, msg: '只有在站台停稳的车才能转线' };
    var st = this.lv.stMap[stId];
    if (!st) return { ok: false, msg: '未知车站' };
    var dest = st.platsByNo[platNo];
    if (!dest) return { ok: false, msg: '没有这个股道' };
    var from = this.g.nodes[train.node];
    if (!from || from.st !== stId) return { ok: false, msg: '该车不在这座车站' };
    if (train.node === dest.node) return { ok: false, msg: '已经在这个股道上了' };
    if (this.occ[stId] && this.occ[stId][platNo]) return { ok: false, msg: platNo + ' 股道被占用' };
    var closed = this.closureOf(stId, platNo);
    if (closed) return { ok: false, msg: platNo + ' 股道故障封锁中（还剩 ' + Math.ceil(closed.left) + 's）' };

    // from 已经是节点对象，寻路要用 id
    var seq = this.g.path(train.node, dest.node);
    if (!seq || !seq.length) return { ok: false, msg: '转线进路排不出来' };
    if (this.conflict(seq, train.node, train)) return { ok: false, msg: '转线进路与现有进路冲突' };

    var oldPlat = from.no;
    var mv = this.currentMove(train);
    this.commitRoute(train, seq, train.node, {
      kind: 'shunt', st: stId, plat: platNo, thru: false,
      node: dest.node, due: mv ? mv.due : null, dwell: 0
    }, true, dest.node, platNo);

    // 占用跟着搬到新股道（旧股道立刻释放）
    if (!this.occ[stId]) this.occ[stId] = Object.create(null);
    delete this.occ[stId][oldPlat];
    this.occ[stId][platNo] = train;
    if (train.activeRoute) train.releaseAt = { st: stId, plat: platNo, d: train.activeRoute.endS };
    if (train.activeRoute) train.activeRoute.isShunt = true;
    train.shunts = (train.shunts || 0) + 1;
    train.st = 'run';
    train.targetPlat = platNo;
    this.emit('shunt', { train: train, st: stId, plat: platNo });
    return { ok: true, msg: train.name + ' 转线至 ' + platNo + ' 股道' };
  };

  /* ---------------------------- 预排接车进路 ---------------------------- */
  /** 给还没到站的车预先排好接车股道：到接近区段时自动排进路，信号一开列车就不停车 */
  P.preRoute = function (train, stId, platNo) {
    if (!train) return { ok: false, msg: '未选中列车' };
    if (this.state !== 'running') return { ok: false, msg: '调度已结束' };
    if (train.st !== 'lane' && train.st !== 'hold') {
      return { ok: false, msg: train.name + ' 已在运行，不能再预排' };
    }
    var mv = this.currentMove(train);
    if (!mv || mv.kind !== 'stop') return { ok: false, msg: '该列车无需接车进路' };
    var st = this.lv.stMap[stId];
    if (!st) return { ok: false, msg: '未知车站' };
    var want = (platNo === 0 || platNo === 'T') ? 0 : platNo;
    var closed = this.closureOf(stId, want);
    if (closed) {
      return { ok: false, msg: (want === 0 ? '通过线' : want + ' 股道') + '故障封锁中（还剩 ' + Math.ceil(closed.left) + 's）' };
    }
    var reach = (this.lv.reach[train.lane] || {})[stId] || [];
    if (want !== 0 && reach.indexOf(want) < 0) return { ok: false, msg: '该股道从这端进不去' };
    if (train.pre && train.pre.st === stId && train.pre.plat === want) {
      return { ok: false, msg: '已经预排过了' };
    }
    train.pre = { st: stId, plat: want };
    this.emit('preRoute', { train: train, st: stId, plat: want, stName: st.name });
    return {
      ok: true,
      msg: '已预排：' + train.name + ' → ' + st.name + (want === 0 ? ' 正线' : ' ' + want + ' 股道')
    };
  };

  P.clearPre = function (train) {
    if (train && train.pre) { train.pre = null; return true; }
    return false;
  };

  /** 接近区段自动兑现预排进路 */
  P.applyPreRoutes = function () {
    for (var i = 0; i < this.trains.length; i++) {
      var t = this.trains[i];
      if (!t.pre) continue;
      if (t.st !== 'lane' && t.st !== 'hold') { t.pre = null; continue; }
      var lane0 = this.lanes[t.lane];
      if (!lane0) { t.pre = null; continue; }
      if (t.st === 'lane' && lane0.list[0] !== t) continue;      // 只有队首能锁进路
      if (lane0.sigS - t.s > 300) continue;                       // 还没进接近区段
      var res = this.routeTo(t, t.pre.st, t.pre.plat);
      if (res.ok) {
        this.preCount++;
        this.emit('preApplied', { train: t, st: t.pre.st, plat: t.pre.plat });
        t.pre = null;
      }
      // 排不进就保持预排，信号保持红灯，等股道空出来自动再试
    }
  };

  /* ---------------------------- 可接合同 ---------------------------- */
  P.updateIncidents = function (h) {
    for (var i = 0; i < this.incidents.length; i++) {
      var inc = this.incidents[i];
      if (inc.state === 'pending' && this.t >= inc.at) {
        inc.state = 'active';
        inc.left = inc.dur;
        inc.startedAt = this.t;
        this.incidentCount++;
        this.emit('incident', inc);
      }
      if (inc.state === 'active') {
        inc.left -= h;
        if (inc.left <= 0) {
          inc.left = 0;
          inc.state = 'done';
          inc.endedAt = this.t;
          this.emit('incidentEnd', inc);
        }
      }
    }
  };

  /** 紧急抢修：付费立即恢复（收益不足则无法抢修） */
  P.repairIncident = function (key) {
    var inc = this.findIncident(key);
    if (!inc || inc.state !== 'active') return { ok: false, msg: '该故障已经恢复' };
    if (this.money < inc.cost) {
      return { ok: false, msg: '运营收益不足：抢修需要 ¥' + U.fmtNum(inc.cost) };
    }
    this.money -= inc.cost;
    this.repairSpent += inc.cost;
    this.repairCount++;
    inc.state = 'done';
    inc.left = 0;
    inc.repaired = true;
    inc.endedAt = this.t;
    this.emit('incidentRepair', inc);
    return { ok: true, msg: '抢修完成：' + inc.title + '　¥-' + U.fmtNum(inc.cost) };
  };

  P.pumpOffers = function (h) {
    var defs = this.lv.offers || [];
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i];
      if (this._offeredKeys[d.key]) continue;
      if (this.t >= d.offerAt) {
        this._offeredKeys[d.key] = true;
        this.offers.push({
          id: ++this._offerSeq, key: d.key, def: d,
          ttl: 60, state: 'open'
        });
        this.emit('offer', d);
      }
    }
    for (var k = this.offers.length - 1; k >= 0; k--) {
      var o = this.offers[k];
      if (o.state !== 'open') continue;
      o.ttl -= h;
      if (o.ttl <= 0) {
        o.state = 'expired';
        this.offers.splice(k, 1);
        this.emit('offerExpire', o.def);
      }
    }
  };

  P.openOffers = function () {
    var out = [];
    for (var i = 0; i < this.offers.length; i++) {
      if (this.offers[i].state === 'open') out.push(this.offers[i]);
    }
    return out;
  };

  /** 在办合同（已接但还没送到） */
  P.activeContracts = function () {
    var n = 0;
    for (var i = 0; i < this.trains.length; i++) {
      var t = this.trains[i];
      if (t.contract && !t.contract.done && t.st !== 'done') n++;
    }
    return n;
  };

  P.acceptOffer = function (id) {
    if (this.activeContracts() >= this.maxContracts) {
      this.emit('contractFull', null);
      return null;
    }
    for (var i = 0; i < this.offers.length; i++) {
      var o = this.offers[i];
      if (o.id !== id || o.state !== 'open') continue;
      o.state = 'taken';
      this.offers.splice(i, 1);
      var tr = this.spawnOffer(o.def);
      this.emit('accept', { def: o.def, train: tr });
      return tr;
    }
    return null;
  };

  P.declineOffer = function (id) {
    for (var i = 0; i < this.offers.length; i++) {
      if (this.offers[i].id !== id) continue;
      var o = this.offers[i];
      o.state = 'declined';
      this.offers.splice(i, 1);
      this.emit('decline', o.def);
      return true;
    }
    return false;
  };

  /** 按"现在"重排时刻 → 生成列车 */
  P.spawnOffer = function (def) {
    var self = this;
    var train = {
      name: def.name, cls: def.cls, cars: def.cars, from: def.from,
      speed: (this.lv.speed[def.cls] || 92),
      at: this.t,
      stops: def.stops.map(function (sc) {
        return {
          st: sc.st, plat: sc.plat, node: sc.node, thru: !!sc.thru,
          due: self.clock + sc.offset, dwell: sc.dwell
        };
      })
    };
    var tr = this.spawnAt(train);
    if (tr) tr.contract = { reward: def.reward, key: def.key };
    return tr;
  };

  /* ---------------------------- 自动进路 ---------------------------- */
  var RULE_COST = { route: 450, alt: 700, dep: 420 };
  TD.RULE_COST = RULE_COST;

  /** 购买规则（扣钱在 UI 层判断，这里只负责记录） */
  P.addRule = function (stId, platNo, kind) {
    kind = kind || 'route';
    for (var i = 0; i < this.rules.length; i++) {
      var r = this.rules[i];
      if (r.st === stId && r.plat === platNo && r.kind === kind) {
        r.on = true;
        this.emit('rule', r);
        return r;
      }
    }
    var rule = { id: ++this._autoId, st: stId, plat: platNo, kind: kind, on: true };
    this.rules.push(rule);
    this.emit('rule', rule);
    return rule;
  };

  P.findRule = function (stId, platNo, kind) {
    for (var i = 0; i < this.rules.length; i++) {
      var r = this.rules[i];
      if (r.st === stId && r.plat === platNo && r.kind === kind) return r;
    }
    return null;
  };

  P.removeRule = function (id) {
    for (var i = 0; i < this.rules.length; i++) {
      if (this.rules[i].id === id) { this.rules.splice(i, 1); return true; }
    }
    return false;
  };

  P.toggleRule = function (id) {
    var r = null;
    for (var i = 0; i < this.rules.length; i++) if (this.rules[i].id === id) r = this.rules[i];
    if (!r) return null;
    r.on = !r.on;
    return r;
  };

  /** 有规则命的站台（渲染用） */
  P.ruledPlatforms = function (stId) {
    var out = Object.create(null);
    for (var i = 0; i < this.rules.length; i++) {
      var r = this.rules[i];
      if (r.st === stId && r.on && r.kind === 'route') out[r.plat] = true;
    }
    return out;
  };

  P.autoOn = function (stId) {
    for (var i = 0; i < this.rules.length; i++) {
      if (this.rules[i].st === stId && this.rules[i].on) return true;
    }
    return false;
  };

  P.applyAutomation = function (h) {
    if (!this.rules.length) return;
    for (var i = 0; i < this.trains.length; i++) {
      var t = this.trains[i];
      if (t.st !== 'lane' && t.st !== 'hold') continue;
      if (t.st === 'lane' && this.lanes[t.lane].list[0] !== t) continue;
      var mv = this.currentMove(t);
      if (!mv || mv.kind !== 'stop') continue;
      var need = mv.thru ? 0 : mv.plat;

      var routeRule = null, altRule = null;
      for (var k = 0; k < this.rules.length; k++) {
        var r = this.rules[k];
        if (!r.on || r.st !== mv.st) continue;
        if (r.kind === 'route' && r.plat === need) routeRule = r;
        if (r.kind === 'alt') altRule = r;
      }
      if (!routeRule && !altRule) { t._autoT = 0; continue; }

      // 留一点点"反应时间"，让玩家看得见系统在工作
      t._autoT = (t._autoT || 0) + h;
      if (t._autoT < 0.7) continue;
      t._autoT = 0;

      /* 1) 先按图定股道排；买过自动进站、或买过"被占/故障时改停"都可以走这一步 */
      var res = this.routeTo(t, mv.st, need);
      if (res.ok) {
        this.emit('auto', { train: t, rule: routeRule || altRule });
        continue;
      }

      /* 2) 自动进站规则只认图定股道；改停规则可以兜底找同站其它空闲股道 */
      if (altRule) {
        var reach = (this.lv.reach[t.lane] || {})[mv.st] || [];
        for (var q = 0; q < reach.length; q++) {
          if (!reach[q] || reach[q] === need) continue;
          var res3 = this.routeTo(t, mv.st, reach[q]);
          if (res3.ok) { this.emit('auto', { train: t, rule: altRule }); break; }
        }
      }
    }
  };

  P.retryAuto = function (h) {
    /* 直通列车：走正线通过，不需要玩家排进路，条件一就绪就放走 */
    for (var k = 0; k < this.trains.length; k++) {
      var th = this.trains[k];
      if (th.st !== 'lane' && th.st !== 'hold') continue;
      if (th.st === 'lane' && this.lanes[th.lane].list[0] !== th) continue;
      var mvT = this.currentMove(th);
      if (!mvT || mvT.kind !== 'stop' || !mvT.thru) continue;
      if (th.pre) continue;                 // 已经预排了就交给 applyPreRoutes
      if (this.routeTo(th, mvT.st, 0).ok) {
        this.thruCount = (this.thruCount || 0) + 1;
        this.emit('thru', th);
      }
    }
    for (var i = 0; i < this.trains.length; i++) {
      var t = this.trains[i];
      if (t.st !== 'blocked') continue;
      if (t.needDepart) continue;          // 等调度员排发车进路，不能被自动放行
      if (this.tryAuto(t)) {
        TD.Sound.depart();
        this.emit('depart', t);
      }
    }
    if (this.autoAssist) this.autoRouteWaiters();
  };

  P.autoRouteWaiters = function () {
    for (var i = 0; i < this.trains.length; i++) {
      var t = this.trains[i];
      if (t.st !== 'lane' && t.st !== 'hold') continue;
      if (t.st === 'lane' && this.lanes[t.lane].list[0] !== t) continue;
      var mv = this.currentMove(t);
      if (!mv || mv.kind !== 'stop') continue;
      var opts = [];
      if (mv.thru) opts.push(0);
      else {
        opts.push(mv.plat);
        var reach = (this.lv.reach[t.lane] || {})[mv.st] || [];
        for (var r = 0; r < reach.length; r++) if (reach[r] !== mv.plat && reach[r] !== 0) opts.push(reach[r]);
      }
      for (var j = 0; j < opts.length; j++) {
        if (this.routeTo(t, mv.st, opts[j]).ok) break;
      }
    }
  };

  P.checkLate = function (t) {
    var mv = this.currentMove(t);
    if (!mv || mv.kind !== 'stop') return;
    var late = this.clock - mv.due;
    if (t.waitT > 300 && !t.abandoned) {
      t.abandoned = true;
      this.emit('abandon', t);
      this.addStrike(t, '列车滞留超时');
      this.finish(t);
      return;
    }
    if (late > 240 && !t.warned240) {
      t.warned240 = true; this.emit('severe', t);
    } else if (late > 60 && !t.warned60) {
      t.warned60 = true; this.emit('late', t);
    }
  };

  /* ---------------------------- 计分 ---------------------------- */
  P.scoreArrival = function (t, mv) {
    this.arrivals++;
    var info = CLASS_INFO[t.cls] || CLASS_INFO.Com;
    var base = info.base;
    var late = this.clock - mv.due;
    var res = { late: late, money: 0, tag: '', kind: '' };

    if (mv.thru) {
      if (late <= 30) { res.money = Math.round(base * 0.85); res.tag = '正点通过'; res.kind = 'ok'; this.onTime++; }
      else if (late <= 150) { res.money = Math.round(base * 0.3); res.tag = '通过晚点'; res.kind = 'late'; this.lateCount++; }
      else { res.money = -Math.round(base * 0.5); res.tag = '通过严重晚点'; res.kind = 'severe'; this.addStrike(t, '通过列车晚点'); }
    } else if (t.alt) {
      res.money = Math.round(base * 0.8) - 25;
      res.tag = '站台变更';
      res.kind = 'alt';
      this.altCount++;
      this.emit('alt', t);
    } else {
      if (late <= 12) { res.money = Math.round(base * 1.35); res.tag = '正点到达'; res.kind = 'ok'; this.onTime++; t.flash = 1; }
      else if (late <= 40) { res.money = base; res.tag = '准点到达'; res.kind = 'ok'; this.onTime++; t.flash = 0.8; }
      else if (late <= 150) { res.money = Math.round(base * 0.4); res.tag = '晚点 ' + U.fmtDurCN(late); res.kind = 'late'; this.lateCount++; }
      else { res.money = -Math.round(base * 0.7); res.tag = '严重晚点 ' + U.fmtDurCN(late); res.kind = 'severe'; this.addStrike(t, '严重晚点'); }
    }

    if (t.contract && !t.contract.done) {
      var bonus = 0;
      if (res.kind === 'ok') bonus = t.contract.reward;
      else if (res.kind === 'late' || res.kind === 'alt') bonus = Math.round(t.contract.reward * 0.45);
      if (bonus > 0) {
        res.money += bonus;
        res.tag += ' · 合同 +' + bonus;
        this.contractMoney += bonus;
      }
      if (res.kind === 'severe') {
        var pen = Math.round(t.contract.reward * 0.55);
        res.money -= pen;
        this.contractBreach += pen;
        res.tag += ' · 违约 -' + pen;
      }
      t.contract.done = true;
      this.contractsDone++;
    }
    if (this.autoAssist && res.money > 0) res.money = Math.round(res.money * 0.6);
    this.money += res.money;
    t.arrived = res;
    t.glow = 1;
    if (res.kind === 'severe') TD.Sound.bad();
    else if (res.kind === 'late' || res.kind === 'alt') TD.Sound.late();
    this.emit('score', { train: t, res: res });
  };

  P.addStrike = function (t, why) {
    this.strikes++;
    this.emit('strike', { train: t, why: why });
    if (this.strikes >= this.lv.maxStrikes) {
      this.state = 'lost';
      this.emit('lose', null);
    }
  };

  P.checkEnd = function () {
    if (this.state !== 'running') return;
    if (this.strikes >= this.lv.maxStrikes) { this.state = 'lost'; this.emit('lose', null); return; }
    if (this.pending.length) return;
    for (var i = 0; i < this.trains.length; i++) {
      if (this.trains[i].st !== 'done') return;
    }
    this.state = 'won';
    this.emit('win', null);
  };

  /* ---------------------------- 工具 ---------------------------- */
  P.emit = function (type, data) {
    if (!this._ev) this._ev = [];
    this._ev.push({ type: type, data: data });
    if (this._ev.length > 300) this._ev.shift();
  };
  P.drainEvents = function () { var e = this._ev || []; this._ev = []; return e; };

  P.targetOf = function (t) {
    var mv = this.currentMove(t);
    if (!mv || mv.kind !== 'stop') return null;
    return { st: mv.st, plat: mv.plat, due: mv.due, thru: mv.thru };
  };

  P.posOf = function (t) { return U.polyAt(t.corridor, t.s); };

  P.carPos = function (t) {
    var out = [], step = CAR_LEN + CAR_GAP, half = CAR_LEN / 2, poly = t.corridor;
    for (var i = 0; i < t.cars; i++) {
      var dc = t.s - i * step - half;
      if (dc < 0) {                       // 还没完全进场
        var p0 = U.polyAt(poly, 0);
        out.push({ x: p0.x, y: p0.y, ang: p0.ang, hidden: true });
        continue;
      }
      var rear = U.polyAt(poly, Math.max(0, dc - half));
      var front = U.polyAt(poly, Math.max(0, dc + half));
      var mid = U.polyAt(poly, dc);
      // 用首尾连线定方向：拐角处车厢是"斜着过弯"，而不是横着支出来
      var ang = Math.atan2(front.y - rear.y, front.x - rear.x);
      if (Math.abs(front.x - rear.x) < 0.01 && Math.abs(front.y - rear.y) < 0.01) ang = mid.ang;
      out.push({ x: mid.x, y: mid.y, ang: ang });
    }
    return out;
  };

  P.preview = function (train, stId, platNo) {
    if (!train) return null;
    var mv = this.currentMove(train);
    if (!mv || mv.kind !== 'stop') return null;
    var st = this.lv.stMap[stId];
    if (!st) return null;
    var wantThru = (platNo === 0 || platNo === 'T');
    var destNode = wantThru ? st.bypassNode : (st.platsByNo[platNo] && st.platsByNo[platNo].node);
    if (!destNode) return null;
    var fromNode = train.node;
    var seq = this.g.path(fromNode, destNode);
    if (!seq) return { ok: false, pts: null, reason: '无进路' };
    var closed = this.closureOf(stId, wantThru ? 0 : platNo);
    return {
      ok: !closed, pts: this.g.seqPoints(seq, fromNode), len: this.g.seqLen(seq),
      blocker: this.conflict(seq, fromNode, train), closed: closed || null
    };
  };

  /** 到站去向文案（供 UI/渲染共用，正确处理通过线） */
  P.routeText = function (mv) {
    var actP = (mv._plat !== undefined && mv._plat !== null) ? mv._plat : mv.plat;
    var isThru = (actP === 0 || actP === 'T');
    var plannedThru = (mv.plat === 0 || mv.plat === 'T');
    var changed = (isThru !== plannedThru) || (!isThru && actP !== mv.plat);
    return { text: isThru ? '通过' : (actP + ' 站台'), changed: changed, actP: actP, thru: isThru };
  };

  P.stars = function () {
    var m = this.money, tg = this.lv.targets || [0, 0, 0], s = 0;
    if (m >= tg[0]) s = 1;
    if (m >= tg[1]) s = 2;
    if (m >= tg[2]) s = 3;
    if (this.state === 'lost') s = Math.min(s, 1);
    return s;
  };

  TD.Sim = Sim;

})(window);
