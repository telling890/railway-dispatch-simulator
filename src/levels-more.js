/* ============================================================
   levels-more.js — 更多真实站场
   ------------------------------------------------------------
   教程 / 昆明北 / 昆明 / 昆明南 / 柏林中央 / 东京
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;
  var makeLevel = TD.makeLevel;

  /* ============================================================
     TUTORIAL —— 调度练习场（3 站台）
     ============================================================ */
  function buildTut() {
    return makeLevel({
      id: 'tut', idx: 0, chapter: '第一章 · 起步',
      name: '调度入门', en: 'TUTORIAL',
      clock0: 9 * 3600, slack: 26, targets: [500, 750, 950],
      desc: '一座小站、三趟列车。跟着底部的引导卡片点几下，你就学会怎么调度了。',
      hint: '跟着底部引导卡片操作即可。',

      bounds: { x0: 150, y0: 170, x1: 985, y1: 530 },
      inbounds: [{ id: 'w', node: 'I0', sigX: 230, y: 350, x0: -140, label: '西端方向', slotGap: 126 }],
      exits: [{ id: 'e', node: 'X0', x: 880, y: 350, x1: 975, label: '东行' }],

      stations: [{
        id: 'demo', name: '调度练习场', en: 'PRACTICE YARD', plate: 'teal',
        platX: 560, rectW: 230,
        plats: [{ no: 1, y: 250 }, { no: 2, y: 350 }, { no: 3, y: 450 }]
      }],
      throats: [
        { p: 'W', st: 'demo', trunkY: 350, startNode: 'I0', dir: 1, slope: 0.6, baseLandX: 400, step: 12, targets: [1, 3], straight: 2 },
        { p: 'E', st: 'demo', trunkY: 350, startNode: 'X0', dir: -1, slope: 0.6, baseLandX: 720, step: -12, targets: [3, 1], straight: 2 }
      ],
      dwell: { Com: 17, Reg: 14, IC: 12 },

      plan: [
        { at: 0, cls: 'Com', from: 'w', id: 'Com1001', stops: [{ st: 'demo', plat: 2 }] },
        { at: 13, cls: 'Com', from: 'w', id: 'Com1002', stops: [{ st: 'demo', plat: 2 }] },
        { at: 34, cls: 'Reg', from: 'w', id: 'Reg2801', stops: [{ st: 'demo', plat: 1 }] }
      ]
    });
  }

  /* ============================================================
     昆明北 —— 米轨小站（3 站台 + 通过线）
     ============================================================ */
  function buildKunmingNorth() {
    return makeLevel({
      id: 'kmn', idx: 1, chapter: '第一章 · 起步',
      name: '昆明北', en: 'KUNMING NORTH',
      clock0: 7 * 3600 + 20 * 60, slack: 26, extraOffers: 2, targets: [1900, 2700, 3400],
      desc: '米轨正线上的老站。三股到发线、一条咽喉，中间还有一条不靠站的通过线。',
      hint: '直通列车必须走中间的通过线，不能进站台。',

      bounds: { x0: 180, y0: 185, x1: 1000, y1: 545 },
      inbounds: [{ id: 'w', node: 'I0', sigX: 250, y: 425, x0: -560, label: '昆明方向', slotGap: 126 }],
      exits: [{ id: 'e', node: 'X0', x: 900, y: 425, x1: 992, label: '河口方向' }],

      stations: [{
        id: 'kmn', name: '昆明北', en: 'KUNMING NORTH', plate: 'tan',
        platX: 570, rectW: 220,
        plats: [{ no: 1, y: 260 }, { no: 2, y: 370 }, { no: 3, y: 480 }],
        bypass: { node: 'KMNT', y: 425 }
      }],
      throats: [
        { p: 'W', st: 'kmn', trunkY: 425, startNode: 'I0', dir: 1, slope: 0.55, baseLandX: 410, step: 10, targets: [1, 2, 3], straight: 0 },
        { p: 'E', st: 'kmn', trunkY: 425, startNode: 'X0', dir: -1, slope: 0.55, baseLandX: 730, step: -10, targets: [1, 3, 2], straight: 0 }
      ],

      plan: (function () {
        var defs = [
          [4, 'Com', 3, 2], [26, 'Reg', 3, 2], [48, 'IC', 4, 0], [70, 'Com', 3, 3],
          [92, 'Com', 3, 3], [114, 'IC', 4, 0], [136, 'Reg', 3, 1], [158, 'Com', 3, 1],
          [180, 'Com', 3, 2], [202, 'Reg', 3, 2]
        ];
        var n = { Com: 0, Reg: 0, IC: 0 };
        return defs.map(function (d) {
          n[d[1]]++;
          var pre = d[1] === 'IC' ? '2' : d[1] === 'Reg' ? '1' : '7';
          return {
            at: d[0], cls: d[1], cars: d[2], from: 'w',
            id: d[1] + pre + U.pad2(n[d[1]] * 3 + 4),
            stops: [{ st: 'kmn', plat: d[3] === 0 ? 'T' : d[3] }]
          };
        });
      })()
    });
  }

  /* ============================================================
     昆明站 —— 6 站台 + 通过线，两条正线汇入
     ============================================================ */
  function buildKunming() {
    return makeLevel({
      id: 'km', idx: 3, chapter: '第二章 · 进阶',
      name: '昆明', en: 'KUNMING',
      clock0: 16 * 3600 + 10 * 60, slack: 17, extraOffers: 3, targets: [3000, 5000, 6600],
      desc: '成昆线与沪昆线在站外合流，六条到发线加一条通过线。两条线抢同一条正线，先来后到。',
      hint: '两条线共用一条正线：一侧的进路没出清，另一侧就排不进去。',

      bounds: { x0: 60, y0: 40, x1: 1700, y1: 830 },
      inbounds: [
        { id: 'a', node: 'IA', sigX: 120, y: 430, x0: -560, label: '成昆线', slotGap: 126 },
        { id: 'b', node: 'IB', sigX: 120, y: 250, x0: -560, label: '沪昆线', slotGap: 126 }
      ],
      exits: [{ id: 'e', node: 'X0', x: 1560, y: 430, x1: 1690, label: '贵阳方向' }],
      extraNodes: [
        { id: 'KM', x: 360, y: 430, kind: 'sw' }
      ],
      links: [
        { id: 'ln_a', a: 'IA', b: 'KM' },
        { id: 'ln_b', a: 'IB', b: 'KM', via: [[210, 250]] }
      ],

      stations: [{
        id: 'km', name: '昆明', en: 'KUNMING', plate: 'tan',
        platX: 1120, rectW: 200,
        plats: [{ no: 1, y: 130 }, { no: 2, y: 250 }, { no: 3, y: 370 },
                { no: 4, y: 490 }, { no: 5, y: 610 }, { no: 6, y: 730 }],
        bypass: { node: 'KMT', y: 430 }
      }],
      throats: [
        { p: 'KW', st: 'km', trunkY: 430, startNode: 'KM', dir: 1, slope: 0.45, baseLandX: 1020, step: 8, targets: [6, 1, 5, 2, 4, 3], straight: 0 },
        { p: 'KE', st: 'km', trunkY: 430, startNode: 'X0', dir: -1, slope: 0.45, baseLandX: 1300, step: -8, targets: [3, 4, 2, 5, 1, 6], straight: 0 }
      ],

      plan: (function () {
        // 两条线按同一站台序列交替到达 —— 同台冲突每 14 秒出现一次
        var seq = [3, 1, 4, 6, 2, 5, 3, 1, 4, 6];
        var defs = [];
        for (var i = 0; i < seq.length; i++) {
          var isIC = (i === 2 || i === 5 || i === 8);
          defs.push([2 + i * 28, 'a', isIC ? 'IC' : (i % 3 === 0 ? 'Reg' : 'Com'), isIC ? 4 : 3, isIC ? 0 : seq[i]]);
          defs.push([16 + i * 28, 'b', isIC ? 'Reg' : 'Com', isIC ? 3 : 3, isIC ? seq[i] + 1 : seq[i]]);
        }
        var n = { Com: 0, Reg: 0, IC: 0 };
        return defs.map(function (d) {
          n[d[2]]++;
          var pre = d[2] === 'IC' ? '1' : d[2] === 'Reg' ? '4' : '8';
          return {
            at: d[0], cls: d[2], cars: d[3], from: d[1],
            id: d[2] + pre + U.pad2(n[d[2]] * 5 + 12),
            stops: [{ st: 'km', plat: d[4] === 0 ? 'T' : d[4] }]
          };
        });
      })()
    });
  }

  /* ============================================================
     昆明南 —— 8 站台，上下行双咽喉 + 两条通过线
     ============================================================ */
  function buildKunmingSouth() {
    return makeLevel({
      id: 'kms', idx: 5, chapter: '第三章 · 高难',
      name: '昆明南', en: 'KUNMING SOUTH',
      clock0: 10 * 3600 + 40 * 60, slack: 15, extraOffers: 4, targets: [4800, 7200, 9500],
      desc: '高铁枢纽：八条到发线分上下两组，两组咽喉完全独立，互不干扰。',
      hint: '上下两组咽喉彼此独立——两边同时放行才不会堵。',

      bounds: { x0: 180, y0: 40, x1: 1165, y1: 1040 },
      inbounds: [
        { id: 'a', node: 'IA', sigX: 250, y: 120, x0: -560, label: '上行到达', slotGap: 126 },
        { id: 'b', node: 'IB', sigX: 250, y: 960, x0: -560, label: '下行到达', slotGap: 126 }
      ],
      exits: [
        { id: 'ea', node: 'XA', x: 1110, y: 120, x1: 1160, label: '上行' },
        { id: 'eb', node: 'XB', x: 1110, y: 960, x1: 1160, label: '下行' }
      ],

      stations: [{
        id: 'kms', name: '昆明南', en: 'KUNMING SOUTH', plate: 'teal',
        platX: 720, rectW: 200,
        plats: [{ no: 1, y: 120 }, { no: 2, y: 240 }, { no: 3, y: 360 }, { no: 4, y: 480 },
                { no: 5, y: 600 }, { no: 6, y: 720 }, { no: 7, y: 840 }, { no: 8, y: 960 }]
      }],
      throats: [
        { p: 'UA', st: 'kms', trunkY: 120, startNode: 'IA', dir: 1, slope: 0.4, baseLandX: 590, step: 8, targets: [4, 3, 2], straight: 1 },
        { p: 'UAE', st: 'kms', trunkY: 120, startNode: 'XA', dir: -1, slope: 0.4, baseLandX: 850, step: -8, targets: [4, 3, 2], straight: 1 },
        { p: 'DA', st: 'kms', trunkY: 960, startNode: 'IB', dir: 1, slope: 0.4, baseLandX: 590, step: 8, targets: [5, 6, 7], straight: 8 },
        { p: 'DAE', st: 'kms', trunkY: 960, startNode: 'XB', dir: -1, slope: 0.4, baseLandX: 850, step: -8, targets: [5, 6, 7], straight: 8 }
      ],

      plan: (function () {
        // 每侧 4 条到发线，同台成对出现（相隔 20 秒 < 停站时间）
        var sa = [1, 1, 2, 2, 3, 3, 4, 4, 1, 2, 3, 4, 2];
        var sb = [8, 8, 7, 7, 6, 6, 5, 5, 8, 7, 6, 5, 7];
        var defs = [];
        for (var i = 0; i < sa.length; i++) {
          var ic = (i === 6 || i === 10);
          defs.push([2 + i * 21, 'a', ic ? 'IC' : (i % 4 === 1 ? 'Reg' : 'Com'), ic ? 4 : 3, sa[i]]);
          defs.push([12 + i * 21, 'b', ic ? 'IC' : (i % 4 === 3 ? 'Reg' : 'Com'), ic ? 4 : 3, sb[i]]);
        }
        var n = { Com: 0, Reg: 0, IC: 0 };
        return defs.map(function (d) {
          n[d[2]]++;
          var pre = d[2] === 'IC' ? '3' : d[2] === 'Reg' ? '6' : '2';
          return {
            at: d[0], cls: d[2], cars: d[3], from: d[1],
            id: d[2] + pre + U.pad2(n[d[2]] * 4 + 7),
            stops: [{ st: 'kms', plat: d[4] === 0 ? 'T' : d[4] }]
          };
        });
      })()
    });
  }

  /* ============================================================
     柏林中央 —— 6 站台，四条线汇入两组咽喉
     ============================================================ */
  function buildBerlin() {
    return makeLevel({
      id: 'ber', idx: 7, chapter: '第四章 · 国际',
      name: '柏林中央', en: 'BERLIN HAUPTBAHNHOF',
      clock0: 8 * 3600 + 5 * 60, slack: 15, extraOffers: 4, targets: [6200, 9200, 11400],
      desc: 'Berlin Hbf：南北向与东西向四条线在此交汇，上下两组咽喉各由两条线喂车。',
      hint: '同一组咽喉的两条线会互相堵；上下两组可以并行。',

      bounds: { x0: 180, y0: 26, x1: 1165, y1: 1040 },
      inbounds: [
        { id: 'a', node: 'IA', sigX: 240, y: 150, x0: -560, label: '汉堡方向', slotGap: 126 },
        { id: 'b', node: 'IB', sigX: 240, y: 60, x0: -560, label: '汉诺威方向', slotGap: 126 },
        { id: 'c', node: 'IC', sigX: 240, y: 900, x0: -560, label: '慕尼黑方向', slotGap: 126 },
        { id: 'd', node: 'ID', sigX: 240, y: 990, x0: -560, label: '莱比锡方向', slotGap: 126 }
      ],
      exits: [
        { id: 'ea', node: 'XA', x: 1110, y: 150, x1: 1160, label: '东行' },
        { id: 'eb', node: 'XB', x: 1110, y: 900, x1: 1160, label: '南行' }
      ],
      extraNodes: [
        { id: 'BM1', x: 400, y: 150, kind: 'sw' },
        { id: 'BM2', x: 400, y: 900, kind: 'sw' }
      ],
      links: [
        { id: 'bn_a', a: 'IA', b: 'BM1' },
        { id: 'bn_b', a: 'IB', b: 'BM1', via: [[310, 60]] },
        { id: 'bn_c', a: 'IC', b: 'BM2' },
        { id: 'bn_d', a: 'ID', b: 'BM2', via: [[310, 990]] }
      ],

      stations: [{
        id: 'ber', name: '柏林中央', en: 'BERLIN HBF', plate: 'teal',
        platX: 740, rectW: 210,
        plats: [{ no: 1, y: 150 }, { no: 2, y: 300 }, { no: 3, y: 450 },
                { no: 4, y: 600 }, { no: 5, y: 750 }, { no: 6, y: 900 }]
      }],
      throats: [
        { p: 'UB', st: 'ber', trunkY: 150, startNode: 'BM1', dir: 1, slope: 0.45, baseLandX: 600, step: 8, targets: [3, 2], straight: 1 },
        { p: 'UBE', st: 'ber', trunkY: 150, startNode: 'XA', dir: -1, slope: 0.45, baseLandX: 870, step: -8, targets: [3, 2], straight: 1 },
        { p: 'LB', st: 'ber', trunkY: 900, startNode: 'BM2', dir: 1, slope: 0.45, baseLandX: 600, step: 8, targets: [4, 5], straight: 6 },
        { p: 'LBE', st: 'ber', trunkY: 900, startNode: 'XB', dir: -1, slope: 0.45, baseLandX: 870, step: -8, targets: [4, 5], straight: 6 }
      ],

      plan: (function () {
        // [at, from, cls, cars, plat]
        var defs = [
          [2, 'a', 'Com', 3, 1], [11, 'b', 'Reg', 3, 2], [20, 'c', 'Com', 3, 6],
          [29, 'd', 'Reg', 3, 5], [38, 'a', 'Reg', 3, 1], [47, 'b', 'Com', 3, 3],
          [56, 'c', 'Com', 3, 6], [65, 'd', 'IC', 4, 4], [74, 'a', 'IC', 4, 2],
          [83, 'b', 'Com', 3, 1], [92, 'c', 'Reg', 3, 5], [101, 'd', 'Com', 3, 6],
          [110, 'a', 'Com', 3, 3], [119, 'b', 'Reg', 3, 2], [128, 'c', 'IC', 4, 4],
          [137, 'd', 'Com', 3, 5], [146, 'a', 'Reg', 3, 1], [155, 'b', 'Com', 3, 3],
          [164, 'c', 'Com', 3, 6], [173, 'd', 'Reg', 3, 4], [182, 'a', 'IC', 4, 2],
          [191, 'b', 'Com', 3, 1], [200, 'c', 'Com', 3, 5], [209, 'd', 'Reg', 3, 6],
          [218, 'a', 'Com', 3, 3], [227, 'b', 'Reg', 3, 2], [236, 'c', 'Com', 3, 4],
          [245, 'd', 'Com', 3, 5], [254, 'a', 'Reg', 3, 1], [263, 'b', 'IC', 4, 3]
        ];
        var n = { Com: 0, Reg: 0, IC: 0 };
        return defs.map(function (d) {
          n[d[2]]++;
          var pre = d[2] === 'IC' ? 'EC' : d[2] === 'Reg' ? 'RE' : 'S';
          return {
            at: d[0], cls: d[2], cars: d[3], from: d[1],
            id: pre + (n[d[2]] * 11 + 3),
            stops: [{ st: 'ber', plat: d[4] }]
          };
        });
      })()
    });
  }

  /* ============================================================
     东京 —— 8 站台，新干线 3 台 + 在来线 5 台
     ============================================================ */
  function buildTokyo() {
    return makeLevel({
      id: 'tyo', idx: 8, chapter: '第四章 · 国际',
      name: '东京', en: 'TOKYO',
      clock0: 7 * 3600 + 30 * 60, slack: 14, extraOffers: 5, targets: [7800, 11000, 14600],
      desc: '新干线三台、在来线五台，两组咽喉各管一头。车流密到几乎没有喘息——这是最后一关。',
      hint: '上半组只有三条到发线，很容易占满；该改站台就改。',

      bounds: { x0: 180, y0: 40, x1: 1165, y1: 1070 },
      inbounds: [
        { id: 'a', node: 'IA', sigX: 250, y: 130, x0: -560, label: '新干线 到达', slotGap: 126 },
        { id: 'b', node: 'IB', sigX: 250, y: 970, x0: -560, label: '在来线 到达', slotGap: 126 }
      ],
      exits: [
        { id: 'ea', node: 'XA', x: 1110, y: 130, x1: 1160, label: '新干线' },
        { id: 'eb', node: 'XB', x: 1110, y: 970, x1: 1160, label: '在来线' }
      ],

      stations: [{
        id: 'tyo', name: '东京', en: 'TOKYO', plate: 'tan',
        platX: 730, rectW: 200,
        plats: [{ no: 1, y: 130 }, { no: 2, y: 250 }, { no: 3, y: 370 },
                { no: 4, y: 490 }, { no: 5, y: 610 }, { no: 6, y: 730 },
                { no: 7, y: 850 }, { no: 8, y: 970 }]
      }],
      throats: [
        { p: 'SA', st: 'tyo', trunkY: 130, startNode: 'IA', dir: 1, slope: 0.45, baseLandX: 600, step: 8, targets: [3, 2], straight: 1 },
        { p: 'SAE', st: 'tyo', trunkY: 130, startNode: 'XA', dir: -1, slope: 0.45, baseLandX: 860, step: -8, targets: [3, 2], straight: 1 },
        { p: 'CA', st: 'tyo', trunkY: 970, startNode: 'IB', dir: 1, slope: 0.4, baseLandX: 600, step: 8, targets: [4, 5, 6, 7], straight: 8 },
        { p: 'CAE', st: 'tyo', trunkY: 970, startNode: 'XB', dir: -1, slope: 0.4, baseLandX: 860, step: -8, targets: [4, 5, 6, 7], straight: 8 }
      ],

      plan: (function () {
        // [at, from, cls, cars, plat]
        // 上半组只有 3 条到发线 —— 每两班抢一个站台；下半组 5 台
        var sa = [1, 1, 2, 2, 3, 3, 1, 1, 2, 2, 3, 3, 1, 2, 3];
        var sb = [8, 8, 7, 7, 6, 6, 5, 5, 4, 4, 8, 7, 6, 5, 4];
        var defs = [];
        for (var i = 0; i < sa.length; i++) {
          defs.push([2 + i * 16, 'a', 'IC', 4, sa[i]]);
          defs.push([10 + i * 16, 'b', (i % 3 === 0 ? 'Reg' : 'Com'), 3, sb[i]]);
        }
        var n = { Com: 0, Reg: 0, IC: 0 };
        return defs.map(function (d) {
          n[d[2]]++;
          var pre = d[2] === 'IC' ? 'Nozomi ' : d[2] === 'Reg' ? 'Rapid ' : 'Chuo ';
          return {
            at: d[0], cls: d[2], cars: d[3], from: d[1],
            id: pre + (n[d[2]] * 3 + 1),
            stops: [{ st: 'tyo', plat: d[4] }]
          };
        });
      })()
    });
  }

  TD.addLevel(0, buildTut);
  TD.addLevel(1, buildKunmingNorth);
  TD.addLevel(3, buildKunming);
  TD.addLevel(5, buildKunmingSouth);
  TD.addLevel(7, buildBerlin);
  TD.addLevel(8, buildTokyo);

})(window);
