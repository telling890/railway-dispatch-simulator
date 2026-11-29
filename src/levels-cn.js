/* ============================================================
   levels-cn.js — 中国真实车站站场（缩比建模）
   ------------------------------------------------------------
   建模规则（贴近真实站场，而不是画个方格子）：
   · 大站按"场"建模：北京南 = 京沪场 + 京津城际场，虹桥 = 高速场 + 综合场，
     广州南 = 京广场 + 广深港场。每个场有自己的咽喉，场与场不连通。
   · 每个场中间是「正线」（直股通过线，列车可以不停站台直接通过），
     正线两侧是岛式站台：一座岛 = 两个站台面夹在两条到发线之间。
   · 每关按真实规模缩比，关卡说明里写明真实台/线数与本关取值。
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;

  var FACE_GAP = 100;       // 相邻到发线间距
  var FIELD_GAP = 150;      // 场与场之间的净空
  var PLAT_X = 1180, RECT_W = 210;
  var SIG_X = 500, EXIT_X = 1720, SLOPE = 0.42;

  /**
   * 多场真实车站
   * o.fields: [{ key, name, above, below, fromLabel, toLabel }]
   *   above/below = 正线上方 / 下方的站台面数（偶数，两两成岛式站台）
   */
  function fieldStation(o) {
    var layout = [];
    var cursorY = 130;

    o.fields.forEach(function (fd) {
      var above = fd.above || 0, below = fd.below || 0;
      var trunk = cursorY + above * FACE_GAP + FACE_GAP;
      var stIdEarly = o.id + '_' + fd.key;
      var plats = [], no = 0, i;
      // 真实编号：正线 I / II；上行侧 4、6、8…；下行侧 3、5、7…
      var upN = 0, dnN = 0;
      for (i = above; i >= 1; i--) {
        no++; upN++;
        plats.push({
          no: no, y: trunk - FACE_GAP * i,
          trackNo: String(4 + (upN - 1) * 2),
          isd: fd.key + '-u' + Math.floor((above - i) / 2)
        });
      }
      for (i = 1; i <= below; i++) {
        no++; dnN++;
        plats.push({
          no: no, y: trunk + FACE_GAP * i,
          trackNo: String(3 + (dnN - 1) * 2),
          isd: fd.key + '-d' + Math.floor((i - 1) / 2)
        });
      }
      // 站台号：同一座岛一个号
      var islMap = Object.create(null), islSeq = 0;
      plats.forEach(function (pl) {
        if (!(pl.isd in islMap)) islMap[pl.isd] = ++islSeq;
        pl.islNo = islMap[pl.isd];
      });
      layout.push({
        fd: fd, key: fd.key, trunk: trunk, plats: plats, stId: stIdEarly
      });
      cursorY = trunk + Math.max(1, below) * FACE_GAP + FIELD_GAP;
    });

    var yAll = [];
    layout.forEach(function (L) {
      yAll.push(L.trunk);
      L.plats.forEach(function (p) { yAll.push(p.y); });
    });
    var y0 = Math.min.apply(null, yAll) - 76;
    var y1 = Math.max.apply(null, yAll) + 76;

    var stations = [], throats = [], inbounds = [], exits = [], extraNodes = [], links = [], plan = [];
    var nn = { Com: 0, Reg: 0, IC: 0 };

    layout.forEach(function (L, fi) {
      var stId = o.id + '_' + L.key;
      var inNode = 'IN' + fi, exNode = 'EX' + fi, thruNode = 'TH' + fi;
      var ibId = 'in' + fi;

      inbounds.push({
        id: ibId, node: inNode, sigX: SIG_X, y: L.trunk,
        x0: SIG_X - 1080, label: L.fd.fromLabel || ('进站 ' + (fi + 1)), slotGap: 126
      });
      exits.push({
        id: 'ex' + fi, node: exNode, x: EXIT_X, y: L.trunk,
        x1: EXIT_X + 170, label: L.fd.toLabel || ('出站 ' + (fi + 1))
      });
      // 折返出口：终到车换端后从原方向返回
      var wNode = 'XW' + fi;
      extraNodes.push({ id: wNode, x: SIG_X - 2600, y: L.trunk, kind: 'buf', exit: 'w' + fi });
      links.push({ id: 'lk_w' + fi, a: wNode, b: inNode });
      exits.push({
        id: 'w' + fi, node: wNode, x: SIG_X - 2600, y: L.trunk,
        x1: SIG_X - 2680, label: '折返 返回'
      });

      stations.push({
        id: stId, name: o.name + ' · ' + L.fd.name, en: (o.en || '') + ' ' + (L.fd.en || ''),
        plate: o.plate || 'teal', platX: PLAT_X, rectW: RECT_W,
        plats: L.plats,
        bypass: { node: thruNode, y: L.trunk }
      });

      var targets = L.plats.map(function (p) { return p.no; });
      throats.push({
        p: L.key + 'W', st: stId, trunkY: L.trunk, startNode: inNode, dir: 1, slope: SLOPE,
        baseLandX: PLAT_X - RECT_W / 2 - 26 - (targets.length - 1) * 13,
        step: 13, targets: targets.slice().reverse(), straight: 0
      });
      throats.push({
        p: L.key + 'E', st: stId, trunkY: L.trunk, startNode: exNode, dir: -1, slope: SLOPE,
        baseLandX: PLAT_X + RECT_W / 2 + 26 + (targets.length - 1) * 13,
        step: -13, targets: targets, straight: 0
      });
    });

    /* 时刻表：各场交替接车，站台面轮转，少量直通车走正线 */
    var n = o.trains || 20, gap = o.gap || 12;
    for (var i = 0; i < n; i++) {
      var L = layout[i % layout.length];
      var stId = o.id + '_' + L.key;
      var face = L.plats[(Math.floor(i / layout.length) * 3) % L.plats.length];
      var cls = (i % 4 === 3) ? 'IC' : (i % 3 === 2 ? 'Reg' : 'Com');
      nn[cls]++;
      var thru = (i % 7 === 5);
      var turn = (i % 5 === 2);                      // 终到折返（始发车）
      var pre = cls === 'IC' ? 'G' : cls === 'Reg' ? 'D' : 'K';
      plan.push({
        at: 3 + i * gap, cls: cls, cars: cls === 'IC' ? 4 : 3,
        from: 'in' + (i % layout.length),
        id: pre + (cls === 'IC' ? 1 : cls === 'Reg' ? 2 : 3) + U.pad2(nn[cls] * 3 + 7),
        turn: turn && !thru,
        turnExit: turn ? 'w' + (i % layout.length) : null,
        stops: thru ? [{ st: stId, plat: 0 }] : [{ st: stId, plat: face.no }]
      });
    }

    var lv = TD.makeLevel({
      id: o.id, idx: o.idx, chapter: o.chapter,
      name: o.name, en: o.en, desc: o.desc, hint: o.hint,
      clock0: o.clock0, slack: o.slack || 17, extraOffers: o.extraOffers || 3,
      targets: o.targets,
      bounds: { x0: 280, y0: y0, x1: 2000, y1: y1 },
      inbounds: inbounds, exits: exits, extraNodes: extraNodes, links: links,
      stations: stations, throats: throats, plan: plan
    });
    lv.real = o.real;
    /* 一场一屏：每个场单独一屏的取景框 */
    lv.fields = layout.map(function (L) {
      var ys = L.plats.map(function (p) { return p.y; });
      return {
        key: L.key,
        label: L.fd.name,
        stationIds: [L.stId],
        bounds: {
          x0: SIG_X - 300, x1: EXIT_X + 260,
          y0: Math.min.apply(null, ys) - 110, y1: Math.max.apply(null, ys) + 110
        }
      };
    });
    return lv;
  }

  /* ============================================================
     北京南 —— 京沪场 / 京津城际场
     真实：13 座岛式站台、24 条到发线；本关缩比到 8 个站台面
     ============================================================ */
  function buildBeijingSouth() {
    return fieldStation({
      id: 'bjn', idx: 3, chapter: '第二章 · 枢纽',
      name: '北京南', en: 'BEIJING SOUTH', plate: 'teal',
      clock0: 7 * 3600 + 40 * 60, slack: 17, trains: 28, gap: 11, extraOffers: 3,
      targets: [6500, 9200, 10680],
      real: '真实：13 座站台（11 岛式 + 2 侧式）/ 24 股道；本关按场分屏：普速场 10 股道、高速场 14 股道',
      desc: '北京南按站台号分两个场：1–5 站台是普速场（京沪既有线），6–17 站台是高速场（京沪高铁、京津城际）。两场各有独立咽喉。',
      hint: '两场可以同时进车；直通车走正线，别让它去占站台。',
      fields: [
        { key: 'ps', name: '普速场', en: 'CONV', above: 5, below: 5, fromLabel: '京沪既有线 到达', toLabel: '普速场 出站' },
        { key: 'gs', name: '高速场', en: 'HSR', above: 7, below: 7, fromLabel: '京沪高铁 / 京津城际 到达', toLabel: '高速场 出站' }
      ]
    });
  }

  /* ============================================================
     上海虹桥 —— 高速场 / 综合场
     真实：16 站台、30 到发线；本关缩比到 8 个站台面
     ============================================================ */
  function buildHongqiao() {
    return fieldStation({
      id: 'hq', idx: 4, chapter: '第二章 · 枢纽',
      name: '上海虹桥', en: 'SHANGHAI HONGQIAO', plate: 'teal',
      clock0: 8 * 3600 + 10 * 60, slack: 16, trains: 30, gap: 10.5, extraOffers: 4,
      targets: [6900, 9800, 11340],
      real: '真实 16 站台 / 30 到发线，高速场 + 综合场；本关 8 个站台面',
      desc: '京沪与沪昆两条高铁在这里汇聚。上高速场跑动车组，下综合场接城际与普速，两场同时放行才不堵。',
      hint: '场与场互不连通：同一场里的进路才会互相锁死。',
      fields: [
        { key: 'gs', name: '高速场', en: 'HSR', above: 2, below: 2, fromLabel: '京沪高铁 到达', toLabel: '高速场 出站' },
        { key: 'zh', name: '综合场', en: 'MIXED', above: 2, below: 2, fromLabel: '沪昆高铁 到达', toLabel: '综合场 出站' }
      ]
    });
  }

  /* ============================================================
     广州南 —— 京广场 / 广深港场
     真实：15 站台、28 到发线；本关缩比到 8 个站台面
     ============================================================ */
  function buildGuangzhouSouth() {
    return fieldStation({
      id: 'gz', idx: 6, chapter: '第二章 · 枢纽',
      name: '广州南', en: 'GUANGZHOU SOUTH', plate: 'tan',
      clock0: 16 * 3600, slack: 15, trains: 32, gap: 10, extraOffers: 4,
      targets: [7500, 10600, 12290],
      real: '真实 15 站台 / 28 到发线，京广场 + 广深港场；本关 8 个站台面',
      desc: '华南最大的高铁枢纽。京广高铁从北面来、广深港从南面来，两场各走各的咽喉，正线是共用通道。',
      hint: '车流最密的一关：先放快车，慢车让一让。',
      fields: [
        { key: 'jg', name: '京广场', en: 'JINGGUANG', above: 2, below: 2, fromLabel: '京广高铁 到达', toLabel: '京广场 出站' },
        { key: 'gh', name: '广深港场', en: 'GSH', above: 2, below: 2, fromLabel: '广深港 到达', toLabel: '广深港场 出站' }
      ]
    });
  }

  TD.addLevel(3, buildBeijingSouth);
  TD.addLevel(4, buildHongqiao);
  TD.addLevel(6, buildGuangzhouSouth);
})(window);
