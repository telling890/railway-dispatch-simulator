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
  var SIG_X = 300, EXIT_X = 1940, SLOPE = 0.42;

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
      var FG = fd.gap || FACE_GAP;
      var trunk = cursorY + above * FG + FG;
      var stIdEarly = o.id + '_' + fd.key;
      var plats = [], no = 0, i;
      /* 真实编号：股道从最外侧往中间 1、2、3…，正线在中间（不占号），
         中间以下继续 正线上数+2 起。站台两两成岛，最外侧是侧式站台。 */
      for (i = above; i >= 1; i--) {
        no++;
        var outer = (i === above);                       // 最外一条 = 侧式站台
        plats.push({
          no: no, y: trunk - FG * i,
          trackNo: String(above - i + 1),                // 上侧：1..above
          isd: outer ? (fd.key + '-su') : (fd.key + '-u' + Math.floor((above - i - 1) / 2)),
          side: outer
        });
      }
      for (i = 1; i <= below; i++) {
        no++;
        var outer2 = (i === below);
        plats.push({
          no: no, y: trunk + FG * i,
          trackNo: String(above + 1 + i),                // 下侧：above+2..
          isd: outer2 ? (fd.key + '-sd') : (fd.key + '-d' + Math.floor((i - 1) / 2)),
          side: outer2
        });
      }
      // 站台号：岛式两两一个号，侧式单独一个号
      var islMap = Object.create(null), islSeq = 0;
      plats.forEach(function (pl) {
        if (!(pl.isd in islMap)) islMap[pl.isd] = ++islSeq;
        pl.islNo = islMap[pl.isd];
      });
      layout.push({
        fd: fd, key: fd.key, trunk: trunk, plats: plats, stId: stIdEarly
      });
      cursorY = trunk + Math.max(1, below) * FG + FIELD_GAP;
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
        thruLabel: ((L.fd.above || 0) + 1) + ' / ' + ((L.fd.above || 0) + 2),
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
      targets: o.targets, incidents: o.incidents || [],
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
      targets: [6400, 9000, 10500],
      real: '真实：13 座站台（11 岛式 + 2 侧式）/ 24 股道；本关按场分屏：普速场 10 股道、高速场 14 股道',
      desc: '北京南按站台号分两个场：1–5 站台是普速场（京沪既有线），6–17 站台是高速场（京沪高铁、京津城际）。两场各有独立咽喉。',
      hint: '两场可以同时进车；直通车走正线，别让它去占站台。左上有故障倒计时时，先决定改停还是抢修。',
      incidents: [
        {
          key: 'bjn-gs-1', at: 124, dur: 54, st: 'bjn_gs', plats: [2, 3],
          title: '2、3 股道道岔卡阻', desc: '高速场接车进路无法排向 2、3 股道。',
          cost: 280
        },
        {
          key: 'bjn-ps-1', at: 179, dur: 54, st: 'bjn_ps', plats: [5, 6],
          title: '5、6 股道道岔卡阻', desc: '普速场接车进路无法排向 5、6 股道。',
          cost: 280
        },
        {
          key: 'bjn-gs-2', at: 278, dur: 54, st: 'bjn_gs', plats: [8, 9],
          title: '8、9 股道信号机故障', desc: '高速场接车进路无法排向 8、9 股道。',
          cost: 300
        }
      ],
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
      real: '真实 16 站台 / 30 股道：高速场 10 台 19 线（9、10 道为正线）、综合场 6 台 11 线',
      desc: '京沪、沪昆两条高铁在这里汇聚。高速场 19 股道跑动车组，综合场 11 股道接城际与沪苏湖，两场各走各的咽喉。',
      hint: '场与场互不连通：同一场里的进路才会互相锁死。故障封锁时优先用同场其它股道。',
      incidents: [
        {
          key: 'hq-zh-1', at: 98, dur: 54, st: 'hq_zh', plats: [3, 4],
          title: '3、4 股道道岔卡阻', desc: '综合场接车进路无法排向 3、4 股道。',
          cost: 280
        },
        {
          key: 'hq-gs-1', at: 171, dur: 52, st: 'hq_gs', plats: [7],
          title: '7 股道信号机故障', desc: '高速场接车进路无法排向 7 股道。',
          cost: 260
        },
        {
          key: 'hq-zh-2', at: 224, dur: 54, st: 'hq_zh', plats: [1, 2],
          title: '1、2 股道道岔卡阻', desc: '综合场接车进路无法排向 1、2 股道。',
          cost: 280
        }
      ],
      fields: [
        { key: 'gs', name: '高速场', en: 'HSR', above: 9, below: 9, gap: 78, swGap: 26,
          fromLabel: '京沪 / 沪昆高铁 到达', toLabel: '高速场 出站' },
        { key: 'zh', name: '综合场', en: 'MIXED', above: 5, below: 5, gap: 92, swGap: 30,
          fromLabel: '沪宁城际 / 沪苏湖 到达', toLabel: '综合场 出站' }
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
      targets: [7400, 10400, 12100],
      real: '真实 15 站台 / 28 股道：京广场 16 股道、广深港场 12 股道',
      desc: '华南最大的高铁枢纽。京广高铁从北面来、广深港从南面来，两场各走各的咽喉，正线是共用通道。',
      hint: '车流最密的一关：先放快车，慢车让一让。故障封锁时别死等一条股道。',
      incidents: [
        {
          key: 'gz-gh-1', at: 113, dur: 48, st: 'gz_gh', plats: [5, 6],
          title: '5、6 股道道岔卡阻', desc: '广深港场接车进路无法排向 5、6 股道。',
          cost: 280
        },
        {
          key: 'gz-jg-1', at: 163, dur: 50, st: 'gz_jg', plats: [10, 11],
          title: '10、11 股道信号机故障', desc: '京广场接车进路无法排向 10、11 股道。',
          cost: 300
        },
        {
          key: 'gz-gh-2', at: 233, dur: 50, st: 'gz_gh', plats: [1, 2],
          title: '1、2 股道信号机故障', desc: '广深港场接车进路无法排向 1、2 股道。',
          cost: 260
        }
      ],
      fields: [
        { key: 'jg', name: '京广场', en: 'JINGGUANG', above: 8, below: 7, gap: 84, swGap: 27,
          fromLabel: '京广高铁 到达', toLabel: '京广场 出站' },
        { key: 'gh', name: '广深港场', en: 'GSH', above: 6, below: 5, gap: 92, swGap: 32,
          fromLabel: '广深港 到达', toLabel: '广深港场 出站' }
      ]
    });
  }


  /* ============================================================
     昆明南 —— 16 站台 / 30 股道（沪昆场 16 + 云桂场 14）
     ============================================================ */
  function buildKunmingSouthNew() {
    return fieldStation({
      id: 'kms', idx: 7, chapter: '第三章 · 高难',
      name: '昆明南', en: 'KUNMING SOUTH', plate: 'teal',
      clock0: 10 * 3600 + 40 * 60, slack: 15, trains: 30, gap: 10, extraOffers: 4,
      targets: [7600, 10800, 12600],
      real: '真实 16 站台 / 30 股道：沪昆场 16 股道、云桂场 14 股道',
      desc: '沪昆高铁与云桂铁路在这里分场作业。沪昆场 16 股道、云桂场 14 股道，两组咽喉完全独立。',
      hint: '两组咽喉互不干扰，两边同时放行才不会堵。故障会临时关掉部分股道，改停或抢修。',
      incidents: [
        {
          key: 'kms-yg-1', at: 113, dur: 50, st: 'kms_yg', plats: [3, 6],
          title: '3、6 股道道岔卡阻', desc: '云桂场接车进路无法排向 3、6 股道。',
          cost: 280
        },
        {
          key: 'kms-hk-1', at: 163, dur: 52, st: 'kms_hk', plats: [10, 11],
          title: '10、11 股道信号机故障', desc: '沪昆场接车进路无法排向 10、11 股道。',
          cost: 280
        },
        {
          key: 'kms-yg-2', at: 233, dur: 50, st: 'kms_yg', plats: [5, 8],
          title: '5、8 股道道岔卡阻', desc: '云桂场接车进路无法排向 5、8 股道。',
          cost: 300
        }
      ],
      fields: [
        { key: 'hk', name: '沪昆场', en: 'HUKUN', above: 8, below: 7, gap: 84, swGap: 27,
          fromLabel: '沪昆高铁 到达', toLabel: '沪昆场 出站' },
        { key: 'yg', name: '云桂场', en: 'YUNGUI', above: 7, below: 6, gap: 88, swGap: 29,
          fromLabel: '云桂铁路 到达', toLabel: '云桂场 出站' }
      ]
    });
  }

  TD.addLevel(3, buildBeijingSouth);
  TD.addLevel(7, buildKunmingSouthNew);
  TD.addLevel(4, buildHongqiao);
  TD.addLevel(6, buildGuangzhouSouth);
})(window);
