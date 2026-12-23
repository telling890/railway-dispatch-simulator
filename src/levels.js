/* ============================================================
   levels.js — 站场几何 + 行车计划
   ------------------------------------------------------------
   坐标约定：y 向下为正；干线水平；支线以 slope 斜出。
   ------------------------------------------------------------ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;

  /* ------------------------------------------------------------
     咽喉扇面：从干线向若干目标轨道展开
     o = {p, startNode, y, dir, slope, targets:[{node,ty,landX}], straightNode}
     ------------------------------------------------------------ */
  function fan(g, o) {
    var slope = o.slope === undefined ? 1 : o.slope;
    var gap = o.swGap || 34;      // 大场用更密的岔距

    /* 1) 每条支线先按设计坡度算出开关位置（swX） */
    var items = o.targets.map(function (t) {
      var dy = Math.abs(t.ty - o.y);
      return { t: t, dy: dy, swX: t.landX - o.dir * dy * slope };
    });
    items.sort(function (a, b) { return o.dir > 0 ? a.swX - b.swX : b.swX - a.swX; });

    /* 2) 干线上按最小间距依次排开 */
    var startX = g.nodes[o.startNode].x;
    var curX = startX;
    var i;
    for (i = 0; i < items.length; i++) {
      var it = items[i];
      if (o.dir > 0 && it.swX < curX + gap) it.swX = curX + gap;
      if (o.dir < 0 && it.swX > curX - gap) it.swX = curX - gap;
      curX = it.swX;
    }

    /* 3) 若排到最后越过了落脚点，就把整串开关整体往回平移，
          这样每条斜线都保持设计坡度，既不会退化成竖直支线，
          也不会横穿站台。 */
    // 斜线的最小横向跨度：dx >= 0.33*dy（约 72°），低于这个就会像竖直支线
    function needOf(itt) { return Math.max(20, itt.dy * 0.33); }
    var deficit = 0;
    for (i = 0; i < items.length; i++) {
      var a = items[i];
      var d = o.dir > 0
        ? (a.swX + needOf(a)) - a.t.landX
        : a.t.landX - (a.swX - needOf(a));
      if (d > deficit) deficit = d;
    }
    if (deficit > 0) {
      var lo = Infinity, hi = -Infinity;
      for (i = 0; i < items.length; i++) {
        lo = Math.min(lo, items[i].swX);
        hi = Math.max(hi, items[i].swX);
      }
      // 起点往左/右还有多少可用空间
      var room = o.dir > 0 ? Math.max(0, lo - startX - 30) : Math.max(0, startX - hi - 30);
      var shift = Math.min(deficit, room);
      if (shift > 0) {
        for (i = 0; i < items.length; i++) items[i].swX += (o.dir > 0 ? -shift : shift);
      }
      if (shift < deficit) {
        console.warn('[fan:空间不足]', o.p, 'deficit=' + deficit.toFixed(0) + ' shift=' + shift.toFixed(0));
      }
    }

    /* 4) 建节点与区段 */
    var cur = o.startNode;
    for (i = 0; i < items.length; i++) {
      var q = items[i];
      var swId = o.p + '_s' + i;
      g.addNode(swId, q.swX, o.y, 'sw');
      g.addEdge(o.p + '_k' + i, cur, swId);
      g.addEdge(o.p + '_d' + i, swId, q.t.node, [[q.t.landX, q.t.ty]]);
      if (Math.abs(q.t.landX - q.swX) < 10) {
        console.warn('[fan:太陡]', o.p, i, 'sw=' + q.swX.toFixed(0) + ' land=' + q.t.landX.toFixed(0));
      }
      cur = swId;
    }
    if (o.straightNode) g.addEdge(o.p + '_st', cur, o.straightNode);
    return cur;
  }

  /* ------------------------------------------------------------
     组装关卡
     ------------------------------------------------------------ */
  function makeLevel(cfg) {
    var g = TD.makeGraph();
    var lv = {
      id: cfg.id, idx: cfg.idx, name: cfg.name, en: cfg.en,
      chapter: cfg.chapter || '',
      desc: cfg.desc, hint: cfg.hint || '',
      clock0: cfg.clock0, g: g,
      stations: [], stMap: Object.create(null),
      inbounds: cfg.inbounds, exits: cfg.exits,
      bounds: cfg.bounds,
      maxStrikes: 3,
      slack: cfg.slack === undefined ? 20 : cfg.slack,
      targets: cfg.targets,
      incidents: (cfg.incidents || []).map(function (it, i) {
        return {
          key: it.key || ('inc' + (i + 1)),
          at: it.at, dur: it.dur,
          st: it.st,
          plats: (it.plats || []).map(Number),
          title: it.title || '设备故障',
          desc: it.desc || '',
          cost: it.cost || 0,
          lead: it.lead === undefined ? 8 : it.lead
        };
      }),
      dwell: cfg.dwell || { Com: 26, Reg: 21, IC: 16 },
      speed: cfg.speed || { Com: 92, Reg: 88, IC: 112 }
    };

    cfg.inbounds.forEach(function (ib) {
      g.addNode(ib.node, ib.sigX, ib.y, 'sig', { inbound: ib.id });
    });
    cfg.exits.forEach(function (ex) {
      g.addNode(ex.node, ex.x, ex.y, 'buf', { exit: ex.id });
    });
    (cfg.extraNodes || []).forEach(function (n) {
      g.addNode(n.id, n.x, n.y, n.kind || 'joint');
    });

    /* --- 站台 --- */
    cfg.stations.forEach(function (sd) {
      var st = {
        id: sd.id, name: sd.name, en: sd.en, plate: sd.plate || 'teal',
        x: sd.platX, platX: sd.platX, rectW: sd.rectW || 160,
        thruLabel: sd.thruLabel || null,
        platforms: [], bypassNode: null, bypassY: null, platsByNo: Object.create(null)
      };
      sd.plats.forEach(function (p) {
        var node = sd.id.toUpperCase() + 'P' + p.no;
        g.addNode(node, sd.platX, p.y, 'plat', { st: sd.id, no: p.no });
        var pl = {
          no: p.no, node: node, y: p.y, st: sd.id, x: sd.platX,
          x0: sd.platX - st.rectW / 2, x1: sd.platX + st.rectW / 2,
          // 真实编号体系：股道号 / 站台号 / 岛式分组
          trackNo: p.trackNo || String(p.no),
          islNo: p.islNo || 0,
          isd: p.isd || null
        };
        st.platforms.push(pl);
        st.platsByNo[p.no] = pl;
      });
      if (sd.bypass) {
        st.bypassNode = sd.bypass.node;
        st.bypassY = sd.bypass.y;
        g.addNode(sd.bypass.node, sd.platX, sd.bypass.y, 'thru', { st: sd.id, no: 0 });
      }
      lv.stations.push(st);
      lv.stMap[sd.id] = st;
    });

    (cfg.links || []).forEach(function (lk) {
      g.addEdge(lk.id, lk.a, lk.b, lk.via);
    });

    /* --- 咽喉 --- */
    var entrySigs = Object.create(null);
    cfg.throats.forEach(function (th) {
      var st = lv.stMap[th.st];
      if (th.dir > 0 && !entrySigs[th.st]) entrySigs[th.st] = th.startNode;
      var list = th.targets.map(function (no, i) {
        var landX = th.baseLandX + i * (th.step || 0);
        if (no === 0) {
          // 通过线：落脚点就是节点本身，避免多余的横向小折线
          var bx = g.nodes[st.bypassNode].x;
          return { no: 0, node: st.bypassNode, ty: st.bypassY, landX: bx, landMin: bx, landMax: bx };
        }
        var pl = st.platsByNo[no];
        var half = st.rectW / 2 - 12;
        var lo = st.platX - half, hi = st.platX + half;
        return {
          no: no, node: pl.node, ty: pl.y,
          landX: U.clamp(landX, lo, hi), landMin: lo, landMax: hi
        };
      });
      var straightNode = null;
      if (th.straight !== undefined && th.straight !== null) {
        straightNode = th.straight === 0 ? st.bypassNode : st.platsByNo[th.straight].node;
      }
      fan(g, {
        p: th.p, startNode: th.startNode, y: th.trunkY, dir: th.dir,
        slope: th.slope, targets: list, straightNode: straightNode
      });
    });

    /* --- 可达性 --- */
    lv.stations.forEach(function (st) { st.entrySig = entrySigs[st.id] || null; });
    lv.reach = Object.create(null);
    lv.inbounds.forEach(function (ib) {
      lv.reach[ib.id] = Object.create(null);
      lv.stations.forEach(function (st) {
        var list = [];
        st.platforms.forEach(function (pl) {
          var sq = g.path(ib.node, pl.node);
          if (!sq) return;
          var L = g.seqLen(sq);
          // 守卫：进路若明显绕行，说明咽喉之间被意外连通
          var span = (cfg.bounds ? (cfg.bounds.x1 - cfg.bounds.x0) : 1200);
          if (L > Math.max(1400, span * 0.92)) console.warn('[level] 进路疑似绕行', ib.id, '→P' + pl.no, L.toFixed(0));
          list.push(pl.no);
        });
        if (st.bypassNode && g.path(ib.node, st.bypassNode)) list.push(0);
        lv.reach[ib.id][st.id] = list;
      });
    });

    /* --- 出站 --- */
    lv.exitFor = function (fromNode, prefer) {
      var order = cfg.exits.slice();
      if (prefer) order.sort(function (a, b) { return (b.id === prefer) - (a.id === prefer); });
      for (var i = 0; i < order.length; i++) {
        var seq = g.path(fromNode, order[i].node);
        if (seq) return { seq: seq, exit: order[i] };
      }
      return null;
    };

    /* --- 行车计划 → 列车 --- */
    lv.trains = [];
    cfg.plan.forEach(function (it) {
      var ib = null;
      for (var i = 0; i < cfg.inbounds.length; i++) {
        if (cfg.inbounds[i].id === it.from) ib = cfg.inbounds[i];
      }
      var spd = lv.speed[it.cls] || 92;
      var arrive = (ib.sigX - ib.x0) / spd;
      var curNode = ib.node;
      var stops = [];
      it.stops.forEach(function (sp) {
        var st = lv.stMap[sp.st];
        var isThru = (sp.plat === 0 || sp.plat === 'T');
        var node = isThru ? st.bypassNode : st.platsByNo[sp.plat].node;
        var seq = g.path(curNode, node);
        if (!seq) { console.error('[level] 无法寻路', curNode, '→', node); seq = []; }
        arrive += g.seqLen(seq) / spd;
        stops.push({
          st: sp.st, plat: isThru ? 'T' : sp.plat, node: node, thru: isThru,
          due: lv.clock0 + it.at + arrive + lv.slack + (sp.pad || 0),
          // 直通（通过线）不停站：停站时间 0
          dwell: isThru ? 0 : (sp.dwell !== undefined ? sp.dwell : (lv.dwell[it.cls] || 26))
        });
        curNode = node;
      });
      lv.trains.push({
        name: it.id, cls: it.cls, cars: it.cars || (it.cls === 'IC' ? 4 : 3),
        from: it.from, at: it.at, speed: spd, stops: stops, tip: it.tip || null,
        turn: !!it.turn, turnExit: it.turnExit || null
      });
    });

    /* ---- 可接合同（额外列车，玩家自行决定接不接）---- */
    lv.offers = [];
    (function buildOffers() {
      var cnt = cfg.extraOffers || 0;
      if (!cnt) return;
      var dur = 220;
      for (var q = 0; q < lv.trains.length; q++) {
        var st0 = lv.trains[q].stops[lv.trains[q].stops.length - 1];
        dur = Math.max(dur, st0.due - cfg.clock0 - 20);
      }
      var reward = { Com: 380, Reg: 520, IC: 900 };
      var ib = cfg.inbounds[0];
      for (var i = 0; i < cnt; i++) {
        var cls = ['Com', 'Reg', 'IC', 'Com', 'Reg', 'IC'][i % 6];
        var at = 46 + i * Math.max(34, (dur - 60) / Math.max(1, cnt));
        // 选一个"该入口真正能到达"的站场（多场车站时不能随便挑最后一个）
        var st = null, cand = [];
        for (var si = lv.stations.length - 1; si >= 0; si--) {
          var nos = (lv.reach[ib.id] || {})[lv.stations[si].id] || [];
          var c0 = nos.filter(function (x) { return x > 0; });
          if (c0.length) { st = lv.stations[si]; cand = c0; break; }
        }
        if (!st || !cand.length) continue;
        var plat = cand[i % cand.length];
        var spd = lv.speed[cls] || 92;
        var seq = g.path(ib.node, st.platsByNo[plat].node) || [];
        var offset = (ib.sigX - ib.x0) / spd + g.seqLen(seq) / spd + lv.slack;
        var pre = cls === 'IC' ? 'X' : cls === 'Reg' ? 'R' : 'C';
        lv.offers.push({
          key: 'off' + (i + 1),
          at: at,
          offerAt: at - 70,
          cls: cls,
          cars: cls === 'IC' ? 4 : 3,
          reward: reward[cls] || 500,
          name: pre + (cls === 'IC' ? '4' : cls === 'Reg' ? '2' : '1') + (900 + i * 7),
          from: ib.id,
          stops: [{
            st: st.id, plat: plat, node: st.platsByNo[plat].node, thru: false,
            offset: offset, dwell: lv.dwell[cls] || 26
          }]
        });
      }
    })();

    return lv;
  }

  /* ============================================================
     L1 — 韦克菲尔德 (3 站台)
     ============================================================ */
  function buildL1() {
    return makeLevel({
      id: 'l1', idx: 2, chapter: '第一章 · 起步',
      name: '韦克菲尔德', en: 'WAKEFIELD',
      clock0: 8 * 3600, slack: 16, extraOffers: 2, targets: [2900, 3900, 4400],
      desc: '西端小站的午后车流。三道站台、一条咽喉，先从这里学会「选中列车 → 点站台放行」。',
      hint: '点击闪烁的站台即可放行。两列车不能同时占用同一条咽喉。',

      bounds: { x0: 118, y0: 168, x1: 1105, y1: 538 },
      inbounds: [{ id: 'w', node: 'I0', sigX: 220, y: 350, x0: -560, label: '西端方向', slotGap: 126 }],
      exits: [{ id: 'e', node: 'X0', x: 1010, y: 350, x1: 1090, label: '东行' }],

      stations: [{
        id: 'we', name: '韦克菲尔德', en: 'WAKEFIELD', plate: 'tan',
        platX: 620, rectW: 264,
        plats: [{ no: 1, y: 230 }, { no: 2, y: 350 }, { no: 3, y: 470 }]
      }],
      throats: [
        { p: 'W', st: 'we', trunkY: 350, startNode: 'I0', dir: 1, slope: 0.55, baseLandX: 430, step: 12, targets: [1, 3], straight: 2 },
        { p: 'E', st: 'we', trunkY: 350, startNode: 'X0', dir: -1, slope: 0.55, baseLandX: 820, step: -12, targets: [3, 1], straight: 2 }
      ],

      plan: (function () {
        // 站台成对出现：同一站台上的第二班必须等第一班发车，或改停别的站台
        var defs = [
          [4, 'Com', 3, 2], [22, 'Com', 3, 2], [40, 'Reg', 3, 1], [58, 'Com', 3, 1],
          [76, 'Com', 3, 3], [94, 'Reg', 3, 3], [112, 'Com', 3, 2], [130, 'IC', 4, 2],
          [148, 'Com', 3, 1], [166, 'Com', 3, 1], [184, 'Reg', 3, 3], [202, 'IC', 4, 3]
        ];
        var seq = { Com: 0, Reg: 0, IC: 0 };
        return defs.map(function (d) {
          seq[d[1]]++;
          var pre = d[1] === 'IC' ? '4' : d[1] === 'Reg' ? '2' : '1';
          var id = d[1] + pre + TD.U.pad2(seq[d[1]] * 7 + 21) + (d[1] === 'IC' ? '5' : '');
          return { at: d[0], cls: d[1], cars: d[2], from: 'w', id: id, stops: [{ st: 'we', plat: d[3] }] };
        });
      })()
    });
  }

  /* ============================================================
     L2 — 西端 · 中央 (3 + 6 站台, 含通过线)
     ============================================================ */
  function buildL2() {
    return makeLevel({
      id: 'l2', idx: 4, chapter: '第二章 · 进阶',
      name: '西端 · 中央', en: 'WEST END · CENTRAL',
      clock0: 17 * 3600 + 30 * 60, slack: 18, extraOffers: 3, targets: [7000, 8700, 9600],
      desc: '两座站场、九个站台，还有一条不靠站的通过线。城际要直通，通勤要停站。',
      hint: '「通过」列车不得进站台，必须排入中央站中间的通过线。',

      bounds: { x0: 26, y0: 42, x1: 1622, y1: 852 },
      inbounds: [{ id: 'w', node: 'I0', sigX: 70, y: 465, x0: -560, label: '西端方向', slotGap: 126 }],
      exits: [{ id: 'e', node: 'EX', x: 1520, y: 437, x1: 1615, label: '东行' }],
      extraNodes: [{ id: 'MW', x: 660, y: 465 }, { id: 'I1', x: 720, y: 465, kind: 'sig' }],
      links: [{ id: 'ln1', a: 'MW', b: 'I1' }],

      stations: [
        {
          id: 'we', name: '西端', en: 'WEST END', plate: 'teal',
          platX: 350, rectW: 200,
          plats: [{ no: 1, y: 350 }, { no: 2, y: 465 }, { no: 3, y: 580 }]
        },
        {
          id: 'ct', name: '中央', en: 'CENTRAL', plate: 'teal',
          platX: 1150, rectW: 200,
          plats: [{ no: 1, y: 100 }, { no: 2, y: 235 }, { no: 3, y: 370 },
                  { no: 4, y: 505 }, { no: 5, y: 640 }, { no: 6, y: 775 }],
          bypass: { node: 'CTT', y: 437 }
        }
      ],
      throats: [
        { p: 'WE_W', st: 'we', trunkY: 465, startNode: 'I0', dir: 1, slope: 0.6, baseLandX: 200, step: 12, targets: [1, 3], straight: 2 },
        { p: 'WE_E', st: 'we', trunkY: 465, startNode: 'MW', dir: -1, slope: 0.6, baseLandX: 500, step: -12, targets: [3, 1], straight: 2 },
        { p: 'CT_W', st: 'ct', trunkY: 437, startNode: 'I1', dir: 1, slope: 0.45, baseLandX: 1020, step: 6, targets: [6, 1, 5, 2, 4, 3], straight: 0 },
        { p: 'CT_E', st: 'ct', trunkY: 437, startNode: 'EX', dir: -1, slope: 0.45, baseLandX: 1280, step: -6, targets: [3, 4, 2, 5, 1, 6], straight: 0 }
      ],

      plan: (function () {
        var defs = [
          [2, 'Com', 3, 2, 3], [16, 'Com', 3, 2, 4], [30, 'Reg', 3, 1, 5],
          [44, 'IC', 4, 0, 0], [58, 'Com', 3, 1, 6], [72, 'Com', 3, 3, 1],
          [86, 'Reg', 3, 3, 2], [100, 'IC', 4, 0, 0], [114, 'Com', 3, 2, 3],
          [128, 'Com', 3, 2, 5], [142, 'Reg', 3, 1, 4], [156, 'Com', 3, 1, 6],
          [170, 'IC', 4, 0, 0], [184, 'Com', 3, 3, 2], [198, 'Reg', 3, 3, 1],
          [212, 'Com', 3, 2, 4], [226, 'Com', 3, 1, 3], [240, 'Reg', 3, 2, 6]
        ];
        return defs.map(function (d, i) {
          var stops = [];
          if (d[3] > 0) stops.push({ st: 'we', plat: d[3] });
          stops.push({ st: 'ct', plat: d[4] === 0 ? 'T' : d[4] });
          var pre = d[1] === 'IC' ? 'IC' : d[1] === 'Reg' ? 'Reg' : 'Com';
          var num = (pre === 'IC' ? '2' : pre === 'Reg' ? '8' : '3') + U.pad2(i + 1) + (pre === 'IC' ? '7' : '');
          return { at: d[0], cls: d[1], cars: d[2], from: 'w', id: pre + num, stops: stops };
        });
      })()
    });
  }

  /* ============================================================
     L3 — 北京站咽喉 (6 站台, 上下行双咽喉)
     ============================================================ */
  function buildL3() {
    return makeLevel({
      id: 'l3', idx: 5, chapter: '第三章 · 高难',
      name: '北京站咽喉', en: 'BEIJING THROAT',
      clock0: 6 * 3600 + 50 * 60, slack: 13, extraOffers: 3, targets: [6000, 7700, 8500],
      desc: '上下行两条咽喉同时作业，六条到发线连成一片。1:1 复原的站场图，也是最硬的一关。',
      hint: '上下行咽喉彼此独立，可以同时放行两列车——把两条干线都喂满。已经排好的进路不受后续故障影响。',
      incidents: [
        {
          key: 'bj-2', at: 50, dur: 52, st: 'bj', plats: [2],
          title: '2 股道信号机故障', desc: '北京站上行咽喉接车进路无法排向 2 股道。',
          cost: 260
        },
        {
          key: 'bj-3', at: 122, dur: 50, st: 'bj', plats: [3],
          title: '3 股道道岔卡阻', desc: '北京站上行咽喉接车进路无法排向 3 股道。',
          cost: 260
        },
        {
          key: 'bj-5', at: 204, dur: 50, st: 'bj', plats: [5],
          title: '5 股道道岔卡阻', desc: '北京站下行咽喉接车进路无法排向 5 股道。',
          cost: 280
        }
      ],

      bounds: { x0: 178, y0: 88, x1: 1205, y1: 968 },
      inbounds: [
        { id: 'a', node: 'IA', sigX: 250, y: 150, x0: -560, label: '上行到达', slotGap: 126 },
        { id: 'b', node: 'IB', sigX: 250, y: 900, x0: -560, label: '下行到达', slotGap: 126 }
      ],
      exits: [
        { id: 'ea', node: 'XA', x: 1110, y: 150, x1: 1200, label: '上行' },
        { id: 'eb', node: 'XB', x: 1110, y: 900, x1: 1200, label: '下行' }
      ],

      stations: [{
        id: 'bj', name: '北京站', en: 'BEIJING', plate: 'tan',
        platX: 720, rectW: 210,
        plats: [{ no: 1, y: 150 }, { no: 2, y: 300 }, { no: 3, y: 450 },
                { no: 4, y: 600 }, { no: 5, y: 750 }, { no: 6, y: 900 }]
      }],
      throats: [
        { p: 'UA', st: 'bj', trunkY: 150, startNode: 'IA', dir: 1, slope: 0.45, baseLandX: 590, step: 8, targets: [3, 2], straight: 1 },
        { p: 'UAE', st: 'bj', trunkY: 150, startNode: 'XA', dir: -1, slope: 0.45, baseLandX: 850, step: -8, targets: [3, 2], straight: 1 },
        { p: 'DA', st: 'bj', trunkY: 900, startNode: 'IB', dir: 1, slope: 0.45, baseLandX: 590, step: 8, targets: [4, 5], straight: 6 },
        { p: 'DAE', st: 'bj', trunkY: 900, startNode: 'XB', dir: -1, slope: 0.45, baseLandX: 850, step: -8, targets: [4, 5], straight: 6 }
      ],

      plan: (function () {
        var defs = [
          [2, 'a', 'Com', 3, 1], [12, 'b', 'Com', 3, 6], [26, 'a', 'Com', 3, 1],
          [36, 'b', 'Com', 3, 6], [50, 'a', 'Reg', 3, 2], [60, 'b', 'Reg', 3, 5],
          [74, 'a', 'Com', 3, 2], [84, 'b', 'Com', 3, 5], [98, 'a', 'IC', 4, 3],
          [108, 'b', 'IC', 4, 4], [122, 'a', 'Com', 3, 3], [132, 'b', 'Com', 3, 4],
          [146, 'a', 'Reg', 3, 1], [156, 'b', 'Reg', 3, 6], [170, 'a', 'Com', 3, 1],
          [180, 'b', 'Com', 3, 6], [194, 'a', 'Com', 3, 2], [204, 'b', 'Com', 3, 5],
          [218, 'a', 'IC', 4, 3], [228, 'b', 'IC', 4, 4], [242, 'a', 'Reg', 3, 2],
          [252, 'b', 'Reg', 3, 5], [266, 'a', 'Com', 3, 3], [276, 'b', 'Com', 3, 4]
        ];
        return defs.map(function (d, i) {
          var pre = d[2] === 'IC' ? 'IC' : d[2] === 'Reg' ? 'Reg' : 'Com';
          var num = (pre === 'IC' ? '1' : pre === 'Reg' ? '5' : '9') + U.pad2(i + 1) + (pre === 'IC' ? '3' : '');
          return {
            at: d[0], cls: d[2], cars: d[3], from: d[1], id: pre + num,
            stops: [{ st: 'bj', plat: d[4] }]
          };
        });
      })()
    });
  }

  TD.makeLevel = makeLevel;
  TD.LEVELS = [];
  /** 注册关卡：idx 决定排序（同时用于界面上的编号） */
  TD.addLevel = function (idx, fn) {
    fn._idx = idx;
    TD.LEVELS.push(fn);
    TD.LEVELS.sort(function (a, b) { return a._idx - b._idx; });
  };
  TD.buildLevel = function (i) { return TD.LEVELS[i](); };
  TD.levelCount = function () { return TD.LEVELS.length; };

  // 已下线（改用真实中国站场）：TD.addLevel(2, buildL1);
  // 已下线（改用真实中国站场）：TD.addLevel(4, buildL2);
  TD.addLevel(5, buildL3);

})(window);
