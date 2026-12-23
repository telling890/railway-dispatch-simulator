/* ============================================================
   main.js — 启动 / 输入 / 相机 / 主循环
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;
  var $ = function (id) { return document.getElementById(id); };

  var App = TD.App = {
    renderer: null, sim: null, lv: null,
    screen: 'menu', playing: false,
    speed: 1, paused: true,
    last: 0, levelIdx: 0,
    metas: [], cache: {},
    mouse: { x: 0, y: 0, down: false, panning: false, sx: 0, sy: 0, moved: 0 },
    hoverPick: null,
    endTimer: 0
  };

  /* ============================================================
     初始化
     ============================================================ */
  function init() {
    var cv = $('cv');
    App.renderer = new TD.Renderer(cv);

    TD.UI.init({
      onSpeed: function (s) { setSpeed(s); },
      onSound: function () {
        TD.Sound.enabled = !TD.Sound.enabled;
        TD.UI.setSound(TD.Sound.enabled);
        if (TD.Sound.enabled) TD.Sound.click();
      },
      onMenu: function () { pauseGame(); },
      onSelect: function (t) { selectTrain(t); },
      onHoverTrain: function (t) { App.rowHover = t; },
      onAuto: function () {},
      onRuleBuy: function (stId, platNo, kind) { buyRule(stId, platNo, kind); },
      onOfferAccept: function (id) { acceptOffer(id); },
      onOfferDecline: function (id) { declineOffer(id); },
      onIncidentRepair: function (key) { repairIncident(key); },
      onRuleToggle: function (id) {
        if (!App.sim) return;
        var r = App.sim.toggleRule(id);
        if (r) TD.Sound.click();
        TD.UI.renderAuto(App.sim);
      },
      onRuleRemove: function (id) {
        if (!App.sim) return;
        App.sim.removeRule(id);
        TD.Sound.click();
        TD.UI.renderAuto(App.sim);
      },
      onPick: function (i) { loadLevel(i); }
    });

    TD.UI.setSound(true);
    buildMetas();
    showMenuBg();
    TD.Tutorial.init();

    // 由 hooks.onPick 触发
    TD.UI.hooks.onPick = function (i) { loadLevel(i); };

    bindUI();
    bindInput();
    TD.UI.showScreen('screen-menu');
    App.last = U.now();
    requestAnimationFrame(loop);
  }

  function buildMetas() {
    App.metas = [];
    for (var i = 0; i < TD.LEVELS.length; i++) {
      var lv = getLevel(i);
      if (lv.build) {
        App.metas.push({
          id: lv.id, idx: lv.idx, name: lv.name, en: lv.en, desc: lv.desc,
          chapter: lv.chapter || '', tut: false, build: true,
          count: lv.build.trains, plats: '自选',
          dur: lv.build.trains * 17 + 60
        });
        continue;
      }
      var plats = 0;
      lv.stations.forEach(function (s) { plats += s.platforms.length; });
      var lastDue = 0;
      lv.trains.forEach(function (t) {
        t.stops.forEach(function (s) { lastDue = Math.max(lastDue, s.due); });
      });
      App.metas.push({
        id: lv.id, idx: lv.idx, name: lv.name, en: lv.en, desc: lv.desc,
        chapter: lv.chapter || '', tut: lv.id === 'tut',
        count: lv.trains.length, plats: plats,
        dur: lastDue - lv.clock0 + 60,
        events: (lv.incidents || []).length
      });
    }
    var totTrains = 0, totSt = 0;
    App.metas.forEach(function (m) { totTrains += m.count; });
    for (var k = 0; k < TD.LEVELS.length; k++) totSt += getLevel(k).stations.length;
    var foot = document.getElementById('menuFoot');
    if (foot) {
      foot.textContent = App.metas.length + ' 条线路 · ' + totSt + ' 座站场 · ' + totTrains + ' 趟列车';
    }
    TD.UI.buildLevels(App.metas);
  }

  function getLevel(i) {
    if (!App.cache[i]) App.cache[i] = TD.buildLevel(i);
    return App.cache[i];
  }

  /** 菜单背景：一张静态站场图 */
  function showMenuBg() {
    if (!App.menuSim) {
      // 菜单背景用最后一张"固定站场"图（跳过自建关，它没有图）
      var idx = TD.LEVELS.length - 1;
      while (idx > 0 && getLevel(idx).build) idx--;
      App.menuSim = new TD.Sim(getLevel(idx));
      App.menuSim.paused = true;
    }
    App.renderer.setLevel(App.menuSim.lv);
  }

  /* ============================================================
     界面绑定
     ============================================================ */
  function bindUI() {
    on('btnStart', function () { TD.UI.showScreen('screen-levels'); TD.UI.buildLevels(App.metas); });
    on('btnHelp2', function () { TD.UI.showScreen('screen-help'); });
    on('btnHelp', function () {
      if (App.screen === 'screen-help') TD.UI.showScreen(null);
      else { App.helpBack = TD.UI.screen; TD.UI.showScreen('screen-help'); }
    });
    on('btnHelpBack', function () { TD.UI.showScreen(App.helpBack || null); });
    on('btnBackMenu', function () { TD.UI.showScreen('screen-menu'); });
    on('btnGo', function () { startPlay(); });
    on('btnResume', function () { resumeGame(); });
    on('btnPauseHelp', function () { TD.UI.showScreen('screen-help'); App.helpBack = 'screen-pause'; });
    on('btnPauseRestart', function () { restart(); });
    on('btnPauseQuit', function () { quitToLevels(); });
    on('btnResRetry', function () { restart(); });
    on('btnResMenu', function () { quitToLevels(); });
    on('btnResNext', function () {
      var n = App.lv.idx;
      if (n >= TD.LEVELS.length) { quitToLevels(); return; }
      loadLevel(n);
    });
    on('btnList', function () { TD.UI.togglePanel(); });
    on('btnAuto', function () { if (TD.App.sim) TD.UI.toggleAuto(); });
    on('btnTt', function () { TD.UI.toggleTimetable(); });

    // 自建站场工具条
    var tools = document.querySelectorAll('.bb-tool');
    for (var ti = 0; ti < tools.length; ti++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          if (!TD.Build.active) return;
          TD.Build.tool = btn.getAttribute('data-tool');
          TD.UI.setBuildTool(TD.Build.tool);
          TD.Sound.click();
        });
      })(tools[ti]);
    }
    on('bbStart', function () { if (TD.Build.active) TD.Build.confirm(); });
    on('bbExit', function () { if (TD.Build.active) { TD.Build.stop(); quitToLevels(); } });
  }

  function on(id, fn) { var e = $(id); if (e) e.addEventListener('click', fn); }

  /* ============================================================
     关卡流程
     ============================================================ */
  function loadLevel(i) {
    if (TD.Tutorial) TD.Tutorial.cancel();
    var ap = $('autopanel'); if (ap) ap.classList.add('hidden');
    var ba = $('btnAuto'); if (ba) ba.classList.remove('on');
    if (TD.UI && TD.UI.hideIncidents) TD.UI.hideIncidents();
    App.levelIdx = i;
    App.lv = getLevel(i);
    App.focus = 0;
    App.renderer.preview = null;
    App.renderer.hover = null;
    App.playing = false;

    // 自建关：直接进建造模式（还没有轨道图，不能先建 Sim）
    if (App.lv.build) {
      TD.UI.hideScreens();
      App.sim = null;
      App.screen = 'build';
      var sp = App.lv.build;
      var cell = sp.cell;
      App.renderer.setLevel({
        bounds: {
          x0: -cell * 1.8, y0: -cell * 0.9,
          x1: sp.cols * cell + cell * 1.8, y1: (sp.rows - 1) * cell + cell * 0.9
        },
        g: TD.makeGraph(), stations: [], inbounds: [], exits: []
      });
      TD.UI.el.lvName.textContent = App.lv.name;
      TD.Build.start(App.lv, function (built) { onBuildDone(built); });
      return;
    }

    App.sim = new TD.Sim(App.lv);
    App.sim.paused = true;
    App.renderer.setLevel(App.lv);
    App.screen = 'intro';
    TD.UI.setLevel(App.lv);
    TD.UI.renderFields(App.lv, 0);
    var go = $('btnGo');
    if (go) go.textContent = App.lv.id === 'tut' ? '开 始 教 程' : '开 始 调 度';
    TD.UI.showIntro(App.lv, App.metas[i]);
    TD.UI.update(App.sim, U.now(), true);
    TD.UI.setSpeed(1, true);
  }

  /** 自建完成 → 按自建站场开局 */
  function onBuildDone(lv) {
    App.lv = lv;
    App.sim = new TD.Sim(lv);
    App.sim.money = lv.startMoney || 0;
    App.renderer.setLevel(lv);
    TD.UI.setLevel(lv);
    App.sim.paused = true;
    startPlay();
    if (lv.startMoney) TD.UI.toast('省下的预算折算启动资金 +¥' + U.fmtNum(lv.startMoney), 'gold', '开工');
  }

  function setFocus(i) {
    var lv = App.lv;
    if (!lv || !lv.fields || !lv.fields.length) return;
    var n = lv.fields.length;
    i = ((i % n) + n) % n;                 // 循环切换
    if (i === App.focus && App.sim) { /* 同一场也允许重取景 */ }
    App.focus = i;
    if (App.renderer) App.renderer.fit();
    TD.UI.renderFields(lv, i);
    TD.Sound.click();
    // 视角复位时顺手清掉悬停/预览，避免指向上一场的东西
    if (App.renderer) { App.renderer.hover = null; App.renderer.preview = null; }
    TD.UI.toast('切到 ' + lv.fields[i].label, 'warn');
  }
  App.setFocus = setFocus;

  function startPlay() {
    TD.UI.hideScreens();
    App.screen = 'playing';
    App.playing = true;
    App.paused = false;
    App.sim.paused = false;
    setSpeed(1);
    TD.Sound.resume();
    TD.Sound.click();
    if (App.lv.id === 'tut') {
      TD.Tutorial.start(TD.TUTORIAL_STEPS, function (skipped) {
        if (skipped) { quitToLevels(); return; }
        TD.UI.toast('教程完成 · 开始第一关', 'gold', '✓');
        setTimeout(function () { loadLevel(1); startPlay(); }, 420);
      });
      return;
    }
    if (App.lv.hint) TD.UI.toast(App.lv.hint, 'gold', '要点');
  }

  function setSpeed(s) {
    if (!App.sim) return;
    if (s === 0) {
      App.paused = true;
      App.sim.paused = true;
    } else {
      App.paused = false;
      App.sim.paused = false;
      App.simspeedSet(s);
    }
    TD.UI.setSpeed(s, s === 0);
  }

  // 兼容命名
  App.simspeedSet = function (s) { App.speed = s; App.sim.speedMul = s; };

  function pauseGame() {
    if (!App.sim || !App.playing) {
      if (App.screen !== 'menu' && App.screen !== 'screen-levels') TD.UI.showScreen('screen-menu');
      return;
    }
    App.paused = true;
    App.sim.paused = true;
    TD.UI.setSpeed(0, true);
    App.prevScreen = App.screen;
    App.screen = 'paused';
    TD.UI.showScreen('screen-pause');
  }

  function resumeGame() {
    TD.UI.hideScreens();
    App.screen = 'playing';
    App.playing = true;
    App.paused = false;
    App.sim.paused = false;
    setSpeed(App.speed || 1);
    TD.Sound.resume();
  }

  function restart() {
    var i = App.levelIdx;
    loadLevel(i);
    startPlay();
  }

  function quitToLevels() {
    if (TD.Tutorial) TD.Tutorial.cancel();
    App.playing = false;
    App.sim = null;
    showMenuBg();
    App.screen = 'levels';
    TD.UI.buildLevels(App.metas);
    TD.UI.showScreen('screen-levels');
  }

  function onEnd() {
    App.playing = false;
    App.sim.paused = true;
    TD.UI.setSpeed(0, true);
    setTimeout(function () {
      App.screen = 'result';
      TD.UI.showResult(App.sim, App.metas[App.levelIdx]);
      if (App.sim.state === 'won') TD.Sound.win(); else TD.Sound.lose();
    }, 900);
  }

  /* ============================================================
     选中 / 进路
     ============================================================ */
  function selectTrain(t) {
    if (!App.sim) return;
    if (t && t.st === 'done') return;
    App.sim.sel = (App.sim.sel === t) ? null : t;
    if (t && t.name) {
      var mv = App.sim.currentMove(t);
      if (mv && mv.due) {
        var late = App.sim.clock - mv.due;
        if (late > 60) TD.UI.toast(t.name + ' 已晚点 ' + U.fmtDurCN(late), 'warn');
      }
    }
    TD.UI.update(App.sim, U.now(), true);
  }

  /** 接单 */
  function acceptOffer(id) {
    var sim = App.sim;
    if (!sim) return;
    var tr = sim.acceptOffer(id);
    if (!tr) return;
    TD.Sound.sell();
    TD.UI.toast('已接单：' + tr.name + '　¥' + U.fmtNum(tr.contract.reward), 'gold', '合同');
    TD.UI.update(sim, U.now(), true);
  }

  /** 拒单 */
  function declineOffer(id) {
    var sim = App.sim;
    if (!sim) return;
    if (sim.declineOffer(id)) {
      TD.Sound.click();
      TD.UI.update(sim, U.now(), true);
    }
  }

  /** 付费抢修当前故障 */
  function repairIncident(key) {
    var sim = App.sim;
    if (!sim) return;
    var r = sim.repairIncident(key);
    if (!r.ok) {
      TD.Sound.sigDeny();
      TD.UI.toast(r.msg, 'warn');
    }
    TD.UI.update(sim, U.now(), true);
  }

  /** 购买自动进路规则 */
  function buyRule(stId, platNo, kind) {
    var sim = App.sim;
    if (!sim) return;
    var cost = (TD.RULE_COST || { route: 450, alt: 700 })[kind] || 450;
    if (sim.findRule(stId, platNo, kind)) {
      TD.UI.toast('这条规则已经买过了', 'warn');
      return;
    }
    if (sim.money < cost) {
      TD.Sound.sigDeny();
      TD.UI.toast('收益不够：需要 ¥' + cost + '，当前 ¥' + U.fmtNum(sim.money), 'bad');
      return;
    }
    sim.money -= cost;
    sim.spent += cost;
    sim.addRule(stId, platNo, kind);
    TD.Sound.sell();
    var st = sim.lv.stMap[stId];
    var nm = (st ? st.name : stId) + (platNo === 0 ? ' 通过线' : platNo > 0 ? ' ' + platNo + ' 台' : '');
    TD.UI.toast('已购买自动进路：' + nm + (kind === 'alt' ? '（被占自动改停）' : '') + '　¥-' + cost, 'gold');
    TD.UI.renderAuto(sim);
    TD.UI.update(sim, U.now(), true);
  }

  /** 选中某车给它排接车进路：未进站的车一律走"预排"，由接近区段自动兑现 */
  function dispatchSel(stId, platNo) {
    var sim = App.sim, sel = sim && sim.sel;
    if (!sel) return false;
    if (sel.st === 'dwell') {
      var rs = sim.shunt(sel, stId, platNo);
      if (rs.ok) { TD.Sound.depart(); TD.UI.toast(rs.msg, 'gold', '转线作业'); sim.sel = null; }
      else { TD.Sound.sigDeny(); TD.UI.toast(rs.msg, 'warn'); }
      TD.UI.update(sim, U.now(), true);
      return true;
    }
    if (sel.st === 'lane' || sel.st === 'hold') {
      var r = sim.preRoute(sel, stId, platNo);
      if (r.ok) { TD.Sound.sigOpen(); TD.UI.toast(r.msg, 'gold', '预排进路'); sim.sel = null; }
      else { TD.Sound.sigDeny(); TD.UI.toast(r.msg, 'warn'); }
      TD.UI.update(sim, U.now(), true);
      return true;
    }
    tryRoute(sel, stId, platNo);
    return true;
  }

  function tryRoute(train, stId, platNo) {
    var r = App.sim.routeTo(train, stId, platNo);
    if (r.ok) {
      if (r.alt) TD.UI.toast(r.msg, 'warn');
      App.sim.sel = null;
    } else {
      TD.Sound.sigDeny();
      TD.UI.toast(r.msg, 'bad');
    }
    TD.UI.update(App.sim, U.now(), true);
  }

  /* 裸点站台：找图定要进这里的列车 */
  function routeByPlatform(stId, platNo) {
    var sim = App.sim;

    /* 股道上停着"待发车"的车 → 点它所在股道 = 排发车进路 */
    var depT = null;
    sim.trains.forEach(function (t) {
      if (t.st !== 'blocked' || !t.needDepart) return;
      var n = sim.g.nodes[t.node];
      if (n && n.st === stId && n.no === platNo) depT = t;
    });
    if (depT) {
      var rd = sim.depart(depT);
      if (rd.ok) { TD.Sound.sigOpen(); TD.UI.toast(rd.msg, 'gold', '发车进路'); sim.sel = null; }
      else { TD.Sound.sigDeny(); TD.UI.toast(rd.msg, 'bad'); }
      TD.UI.update(sim, U.now(), true);
      return;
    }

    /* 选中了还没进站的车 → 预排接车进路（真实调度就是先排进路、信号开放后不停车） */
    var sel = sim.sel;
    if (sel && (sel.st === 'lane' || sel.st === 'hold')) {
      var r0 = sim.preRoute(sel, stId, platNo);
      if (r0.ok) {
        TD.Sound.sigOpen();
        TD.UI.toast(r0.msg, 'gold', '预排进路');
        sim.sel = null;
      } else {
        TD.Sound.sigDeny();
        TD.UI.toast(r0.msg, 'warn');
      }
      TD.UI.update(sim, U.now(), true);
      return;
    }

    var cands = sim.trains.filter(function (t) {
      if (t.st !== 'lane' && t.st !== 'hold') return false;
      if (t.st === 'lane' && sim.lanes[t.lane].list[0] !== t) return false;
      var mv = sim.currentMove(t);
      if (!mv || mv.kind !== 'stop' || mv.st !== stId) return false;
      return mv.thru ? (platNo === 0) : (mv.plat === platNo);
    });
    if (!cands.length) {
      // 是否有等待列车（可供变更站台）
      var any = sim.trains.filter(function (t) {
        if (t.st !== 'lane' && t.st !== 'hold') return false;
        if (t.st === 'lane' && sim.lanes[t.lane].list[0] !== t) return false;
        var mv = sim.currentMove(t);
        return mv && mv.kind === 'stop' && mv.st === stId;
      });
      if (any.length) {
        TD.UI.toast('该站台没有图定列车；先选中列车再点站台可办理变更', 'warn');
        selectTrain(any[0]);
      } else {
        TD.Sound.sigDeny();
        TD.UI.toast('没有需要进入此站台的列车', 'bad');
      }
      return;
    }
    cands.sort(function (a, b) {
      var ma = sim.currentMove(a), mb = sim.currentMove(b);
      return (ma && ma.due || 0) - (mb && mb.due || 0);
    });
    tryRoute(cands[0], stId, platNo);
  }

  /* ============================================================
     拾取
     ============================================================ */
  function pick(sx, sy) {
    var cam = App.renderer.cam;
    var w = cam.toWorld(sx, sy);
    var inv = 1 / cam.scale;

    // 列车
    var sim = App.sim, bestT = null, bestD = Infinity;
    var hitR = TD.CAR_LEN * 0.62 + 5 / cam.scale;
    for (var i = 0; i < sim.trains.length; i++) {
      var tr = sim.trains[i];
      if (tr.st === 'done') continue;
      var cars = sim.carPos(tr);
      for (var c = 0; c < cars.length; c++) {
        var d = U.dist(w.x, w.y, cars[c].x, cars[c].y);
        if (d < hitR && d < bestD) { bestD = d; bestT = tr; }
      }
    }
    if (bestT) return { type: 'train', train: bestT };

    // 站台 / 通过线
    for (var s = 0; s < App.lv.stations.length; s++) {
      var st = App.lv.stations[s];
      for (var k = 0; k < st.platforms.length; k++) {
        var pl = st.platforms[k];
        if (w.x > pl.x0 - 34 && w.x < pl.x1 + 26 && Math.abs(w.y - pl.y) < 24) {
          return { type: 'plat', st: st, plat: pl, platNo: pl.no };
        }
      }
      if (st.bypassNode) {
        var bn = App.lv.g.nodes[st.bypassNode];
        if (Math.abs(w.x - bn.x) < st.rectW / 2 + 20 && Math.abs(w.y - bn.y) < 20) {
          return { type: 'bypass', st: st, platNo: 0 };
        }
      }
    }
    // 出口（发车方向）：点出口 = 排发车进路
    var exs = App.sim.lv.exits;
    for (var ei = 0; ei < exs.length; ei++) {
      var ex = exs[ei];
      var exn = App.sim.lv.g.nodes[ex.node];
      if (!exn) continue;
      var ep = cam.toScreen(exn.x, exn.y);
      if (Math.abs(ep.x - sx) < 34 && Math.abs(ep.y - sy) < 26) {
        return { type: 'exit', ex: ex };
      }
    }

    return null;
  }

  /* ============================================================
     输入
     ============================================================ */
  function bindInput() {
    var cv = $('cv');

    function pos(e) {
      var r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    cv.addEventListener('mousemove', function (e) {
      var p = pos(e);
      App.mouse.x = p.x; App.mouse.y = p.y;
      if (App.mouse.down && App.mouse.mode) {
        var cam = App.renderer.cam;
        if (App.mouse.panning) {
          cam.x -= (p.x - App.mouse.sx) / cam.scale;
          cam.y -= (p.y - App.mouse.sy) / cam.scale;
          App.mouse.sx = p.x; App.mouse.sy = p.y;
          App.mouse.moved = 99;
        }
      }
      updateHover(p.x, p.y);
    });

    cv.addEventListener('mousedown', function (e) {
      if (e.button === 2) { if (App.sim) App.sim.sel = null; return; }
      var p = pos(e);
      App.mouse.down = true;
      App.mouse.sx = p.x; App.mouse.sy = p.y;
      App.mouse.moved = 0;
      var pk = App.sim ? pick(p.x, p.y) : null;
      App.mouse.clickPick = pk;
      App.mouse.panning = !pk;
    });

    global.addEventListener('mousemove', function (e) {
      if (!App.mouse.down) return;
      var p = pos(e);
      App.mouse.moved = Math.max(App.mouse.moved, Math.abs(p.x - App.mouse.sx) + Math.abs(p.y - App.mouse.sy));
      if (App.mouse.moved > 6 && App.mouse.panning) {
        var cam = App.renderer.cam;
        cam.x -= (p.x - App.mouse.sx) / cam.scale;
        cam.y -= (p.y - App.mouse.sy) / cam.scale;
        App.mouse.sx = p.x; App.mouse.sy = p.y;
      }
    });

    global.addEventListener('mouseup', function (e) {
      if (!App.mouse.down) return;
      App.mouse.down = false;
      var wasPan = App.mouse.moved > 6 && App.mouse.panning;
      App.mouse.panning = false;
      if (wasPan) return;
      if (App.mouse.moved > 6) return;
      var p = pos(e);
      handleClick(p.x, p.y, App.mouse.clickPick);
      App.mouse.clickPick = null;
    });

    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      var p = pos(e);
      App.renderer.cam.zoomAt(p.x, p.y, e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });

    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    // 触屏
    var pinch = null;
    cv.addEventListener('touchstart', function (e) {
      if (e.touches.length === 1) {
        var t = e.touches[0], p = pos(t);
        App.mouse.down = true; App.mouse.sx = p.x; App.mouse.sy = p.y; App.mouse.moved = 0;
        App.mouse.panning = false;
        App.mouse.clickPick = App.sim ? pick(p.x, p.y) : null;
        App.mouse.panning = !App.mouse.clickPick;
      } else if (e.touches.length === 2) {
        App.mouse.down = false;
        pinch = { d: tdist(e), s: App.renderer.cam.scale };
      }
    }, { passive: true });

    cv.addEventListener('touchmove', function (e) {
      if (e.touches.length === 2 && pinch) {
        var s = pinch.s * (tdist(e) / pinch.d);
        var cam = App.renderer.cam;
        cam.scale = U.clamp(s, cam.fitScale * 0.72, cam.fitScale * 3.6);
        e.preventDefault();
        return;
      }
      if (e.touches.length === 1 && App.mouse.down) {
        var t = e.touches[0], p = pos(t);
        App.mouse.moved = Math.max(App.mouse.moved, Math.abs(p.x - App.mouse.sx) + Math.abs(p.y - App.mouse.sy));
        if (App.mouse.moved > 8 && App.mouse.panning) {
          var c2 = App.renderer.cam;
          c2.x -= (p.x - App.mouse.sx) / c2.scale;
          c2.y -= (p.y - App.mouse.sy) / c2.scale;
          App.mouse.sx = p.x; App.mouse.sy = p.y;
        }
        e.preventDefault();
      }
    }, { passive: false });

    cv.addEventListener('touchend', function (e) {
      pinch = null;
      if (!App.mouse.down) return;
      var wasPan = App.mouse.moved > 8 && App.mouse.panning;
      App.mouse.down = false;
      App.mouse.panning = false;
      if (wasPan || App.mouse.moved > 8) return;
      handleClick(App.mouse.sx, App.mouse.sy, App.mouse.clickPick);
      App.mouse.clickPick = null;
    }, { passive: true });

    function tdist(e) {
      var a = e.touches[0], b = e.touches[1];
      return Math.sqrt(Math.pow(a.clientX - b.clientX, 2) + Math.pow(a.clientY - b.clientY, 2));
    }

    global.addEventListener('keydown', function (e) {
      var k = e.key;
      if (k === 'Escape') {
        if (App.screen === 'paused') resumeGame();
        else if (App.screen === 'screen-help') TD.UI.showScreen(App.helpBack || null);
        else if (App.screen === 'playing') pauseGame();
        else if (App.screen === 'levels') TD.UI.showScreen('screen-menu');
        return;
      }
      if (App.screen === 'screen-help') return;
      if (k === ' ') {
        e.preventDefault();
        if (App.screen === 'playing') setSpeed(App.paused ? (App.speed || 1) : 0);
        return;
      }
      if (k === 'h' || k === 'H') { TD.UI.showScreen(TD.UI.screen === 'screen-help' ? null : 'screen-help'); App.helpBack = null; return; }
      if (k === 'm' || k === 'M') { TD.Sound.enabled = !TD.Sound.enabled; TD.UI.setSound(TD.Sound.enabled); return; }
      if (k === 'l' || k === 'L') { TD.UI.togglePanel(); return; }
      if (k === 'a' || k === 'A') { if (App.sim) TD.UI.toggleAuto(); return; }
      if (e.key === '[' || e.key === ']') { setFocus((App.focus || 0) + (e.key === ']' ? 1 : -1)); return; }
      if (k === 'f' || k === 'F') { App.renderer.fit(); return; }
      if (k === ',' || k === '<') { var sp = [1, 3, 10, 25]; var i0 = sp.indexOf(App.speed); setSpeed(sp[Math.max(0, i0 - 1)]); return; }
      if (k === '.' || k === '>') { var sp2 = [1, 3, 10, 25]; var i1 = sp2.indexOf(App.speed); setSpeed(sp2[Math.min(sp2.length - 1, i1 + 1)]); return; }

      if (App.screen !== 'playing' || !App.sim) return;
      if (k >= '1' && k <= '9') {
        var no = Number(k);
        if (!App.sim.sel) { TD.UI.toast('先选中一列车', 'warn'); return; }
        var mv = App.sim.currentMove(App.sim.sel);
        if (!mv || mv.kind !== 'stop') { TD.UI.toast('该列车无需进路', 'warn'); return; }
        dispatchSel(mv.st, no);
      }
    });

    global.addEventListener('resize', function () { App.renderer.resize(); });
  }

  function handleClick(sx, sy, pk) {
    if (TD.Build && TD.Build.active) {
      var wb = App.renderer.cam.toWorld(sx, sy);
      var cb = TD.Build.cellAt(wb.x, wb.y);
      if (cb) TD.Build.apply(cb.cx, cb.cy);
      return;
    }
    if (!App.sim || App.screen !== 'playing') return;
    if (!pk) pk = pick(sx, sy);
    if (!pk) { App.sim.sel = null; return; }

    if (pk.type === 'train') {
      // 点一辆"待发车"的车 = 直接给它排发车进路
      if (pk.train.needDepart && pk.train.st === 'blocked') {
        var rdd = App.sim.depart(pk.train);
        if (rdd.ok) { TD.Sound.sigOpen(); TD.UI.toast(rdd.msg, 'gold', '发车进路'); App.sim.sel = null; }
        else { TD.Sound.sigDeny(); TD.UI.toast(rdd.msg, 'bad'); }
        TD.UI.update(App.sim, U.now(), true);
        return;
      }
      selectTrain(pk.train);
      return;
    }

    if (pk.type === 'exit') {
      var sim2 = App.sim;
      var cand = null;
      if (sim2.sel && sim2.sel.needDepart) cand = sim2.sel;
      if (!cand) {
        cand = sim2.trains.filter(function (t) { return t.needDepart && t.st === 'blocked'; })[0];
      }
      if (!cand) { TD.UI.toast('没有等待发车的列车', 'warn'); return; }
      var rd = sim2.depart(cand);
      if (rd.ok) { TD.Sound.sigOpen(); TD.UI.toast(rd.msg, 'gold', '发车进路'); sim2.sel = null; }
      else { TD.Sound.sigDeny(); TD.UI.toast(rd.msg, 'bad'); }
      TD.UI.update(sim2, U.now(), true);
      return;
    }

    if (pk.type === 'plat') {
      if (App.sim.sel) { dispatchSel(pk.st.id, pk.platNo); return; }
      else routeByPlatform(pk.st.id, pk.platNo);
      return;
    }
    if (pk.type === 'bypass') {
      if (App.sim.sel) { dispatchSel(pk.st.id, 0); return; }
      else routeByPlatform(pk.st.id, 0);
      return;
    }
  }

  /* ============================================================
     悬停
     ============================================================ */
  function updateHover(sx, sy) {
    if (TD.Build && TD.Build.active) {
      var wb = App.renderer.cam.toWorld(sx, sy);
      TD.Build.hover = TD.Build.cellAt(wb.x, wb.y);
      $('cv').style.cursor = TD.Build.hover ? 'pointer' : 'crosshair';
      return;
    }
    if (!App.sim || App.screen !== 'playing') {
      App.renderer.hover = null;
      TD.UI.showHover(null);
      return;
    }
    var pk = pick(sx, sy);
    App.hoverPick = pk;

    if (!pk) {
      App.renderer.hover = null;
      TD.UI.showHover(null);
      $('cv').style.cursor = 'grab';
      return;
    }
    $('cv').style.cursor = 'pointer';

    if (pk.type === 'train') {
      App.renderer.hover = { type: 'train', train: pk.train };
      TD.UI.showHover(trainCard(pk.train), sx, sy);
    } else if (pk.type === 'exit') {
      App.renderer.hover = null;
      TD.UI.showHover('<div class="hc-t">出口 · ' + U.esc(pk.ex.label || '出站方向') + '</div>' +
        '<div class="hc-r">点击出口，给等待发车的列车排发车进路</div>', sx, sy);
    } else if (pk.type === 'bypass') {
      var bn = App.lv.g.nodes[pk.st.bypassNode];
      App.renderer.hover = {
        type: 'plat',
        plat: { x0: pk.st.platX - pk.st.rectW / 2, x1: pk.st.platX + pk.st.rectW / 2, y: bn.y }
      };
      TD.UI.showHover(platCard(pk), sx, sy);
    } else {
      App.renderer.hover = { type: 'plat', plat: pk.plat };
      TD.UI.showHover(platCard(pk), sx, sy);
    }
  }

  function trainCard(t) {
    var sim = App.sim, mv = sim.currentMove(t);
    var st = mv && mv.kind === 'stop' ? sim.lv.stMap[mv.st] : null;
    var late = mv && mv.due ? sim.clock - mv.due : 0;
    var h = '<div class="hc-t" style="color:' + t.color + '">' + t.name +
      ' <span style="font-size:10px;color:#8fa6bf">' + t.clsLabel + '</span></div>';
    var rt = (mv && mv.kind === 'stop') ? sim.routeText(mv) : null;
    h += '<div class="hc-r">去向 <b>' + (st ? st.name : '—') + '</b>　' +
      (rt ? (rt.thru ? '通过线' : 'P' + rt.actP) +
        (rt.changed ? '<span class="hc-warn"> (改)</span>' : '') : '') + '</div>';
    if (mv && mv.due) {
      h += '<div class="hc-r">图定 <b>' + U.fmtHM(mv.due) + '</b>　' +
        (late > 0 ? '<span class="' + (late > 60 ? 'hc-bad' : 'hc-warn') + '">晚 ' + U.fmtDurCN(late) + '</span>'
          : '<span style="color:#35e6a1">剩余 ' + U.fmtDurCN(-late) + '</span>') + '</div>';
    }
    if (mv && mv.kind === 'stop') {
      var targetClosed = sim.closureOf(mv.st, mv.thru ? 0 : mv.plat);
      if (targetClosed && (t.st === 'lane' || t.st === 'hold')) {
        h += '<div class="hc-r"><span class="hc-bad">目标股道故障：' +
          Math.ceil(targetClosed.left) + 's 后恢复</span></div>';
      }
    }
    var stTxt = { lane: '排队中', hold: '等待进路', blocked: '等待出站', run: '运行中', dwell: '站台停站' }[t.st] || t.st;
    h += '<div class="hc-r">状态 <b>' + stTxt + '</b>' + (t.st === 'dwell' ? ' ' + Math.ceil(Math.max(0, t.dwellMax - t.dwellT)) + 's' : '') + '</div>';
    if (t.arrived) h += '<div class="hc-r">上一站 <b>' + t.arrived.tag + '</b></div>';
    return h;
  }

  function platCard(pk) {
    var st = pk.st, no = pk.platNo;
    var sim = App.sim;
    var occ = sim.occupant(st.id, no);
    var closed = sim.closureOf(st.id, no);
    var h = '<div class="hc-t">' + st.name + ' · ' + (no === 0 ? '通过线' : no + ' 站台') + '</div>';
    h += '<div class="hc-r">状态 <b style="color:' + (occ ? '#ffb340' : '#35e6a1') + '">' +
      (occ ? '占用 · ' + occ.name : '空闲') + '</b></div>';
    if (closed) {
      h += '<div class="hc-r">故障 <b class="hc-bad">' + U.esc(closed.title) + '</b>　剩 ' +
        Math.ceil(closed.left) + 's（可抢修）</div>';
    }
    if (no !== 0) {
      var want = sim.trains.filter(function (t) {
        if (t.st !== 'lane' && t.st !== 'hold') return false;
        if (t.st === 'lane' && sim.lanes[t.lane].list[0] !== t) return false;
        var mv = sim.currentMove(t);
        return mv && mv.kind === 'stop' && mv.st === st.id && mv.plat === no;
      });
      if (want.length) {
        h += '<div class="hc-r">待进路 <b>' + want.map(function (t) { return t.name; }).join('、') + '</b></div>';
      }
    }
    h += '<div class="hc-r" style="color:#5b6d85">点击放行</div>';
    return h;
  }

  /* ============================================================
     事件反馈
     ============================================================ */
  function handleEvents() {
    var evs = App.sim.drainEvents();
    for (var i = 0; i < evs.length; i++) {
      var e = evs[i], d = e.data;
      switch (e.type) {
        case 'score':
          var r = d.res;
          if (r.kind === 'ok') {
            TD.UI.toast(d.train.name + ' ' + r.tag + '　¥ +' + U.fmtNum(r.money), 'gold', '★');
            TD.UI.bump('money'); TD.UI.bump('stars');
          } else if (r.kind === 'late') {
            TD.UI.toast(d.train.name + ' ' + r.tag + '　¥ ' + r.money, 'warn');
          } else if (r.kind === 'alt') {
            TD.UI.toast(d.train.name + ' 站台变更　¥ ' + r.money, 'warn');
            TD.UI.bump('money');
          } else if (r.kind === 'severe') {
            TD.UI.toast(d.train.name + ' ' + r.tag + '　¥ ' + r.money, 'bad');
            TD.UI.bump('strike');
          }
          break;
        case 'strike':
          TD.UI.toast('调度失误 +1　' + (d.why || ''), 'bad', '!');
          TD.Sound.bad();
          break;
        case 'late':
          TD.UI.toast(d.name + ' 已晚点', 'warn');
          break;
        case 'severe':
          TD.UI.toast(d.name + ' 严重晚点！', 'bad');
          break;
        case 'win':
          onEnd();
          break;
        case 'lose':
          onEnd();
          TD.UI.toast('失误过多，调度中止', 'bad');
          break;
        case 'blocked':
          TD.UI.toast(d.name + ' 等待出站进路', 'warn');
          break;
        case 'offer':
          TD.Sound.dwell();
          TD.UI.toast('新合同：' + d.name + '　¥' + U.fmtNum(d.reward) + '　（右侧「可接合同」）', 'gold', '报价');
          TD.UI.el.panel.classList.remove('hidden');
          if (TD.UI.el.btnList) $('btnList').classList.add('on');
          break;
        case 'offerExpire':
          TD.UI.toast('合同过期：' + d.name, 'warn');
          break;
        case 'contractFull':
          TD.UI.toast('在办合同已达上限，先把手上的跑完', 'warn');
          break;
        case 'incident':
          TD.Sound.alarm();
          var incSt = App.sim && App.sim.lv.stMap[d.st];
          TD.UI.toast('设备故障：' + (incSt ? incSt.name + ' · ' : '') + d.title, 'bad', '故障');
          break;
        case 'incidentEnd':
          TD.Sound.sigOpen();
          TD.UI.toast('设备恢复：' + d.title, 'warn', '恢复');
          break;
        case 'incidentRepair':
          TD.Sound.sell();
          TD.UI.toast('抢修完成：' + d.title + '　¥-' + U.fmtNum(d.cost), 'gold', '抢修');
          break;
      }
    }
  }

  /* ============================================================
     主循环
     ============================================================ */
  var loopErrors = 0;
  function loop(now) {
    try {
      frame(now);
    } catch (e) {
      // 一帧出错不应该让整个游戏停死
      loopErrors++;
      if (loopErrors <= 3) {
        console.error('[loop] 帧异常:', e);
        try { TD.UI.toast('运行异常，已跳过该帧：' + e.message, 'bad'); } catch (_) {}
      }
    }
    requestAnimationFrame(loop);
  }

  function frame(now) {
    var dt = Math.min(0.06, (now - App.last) / 1000);
    App.last = now;
    if (dt < 0) dt = 0;

    if (App.sim && App.screen === 'playing') {
      App.sim.update(dt);
      handleEvents();
      if (TD.Tutorial && TD.Tutorial.active) TD.Tutorial.update(App.sim);
    } else if (App.sim && App.screen === 'result') {
      App.sim.tickFx(dt);
    }
    if (App.renderer) {
      App.renderer.spot = (TD.Tutorial && TD.Tutorial.active) ? TD.Tutorial.spot : null;
      App.renderer.hint = (TD.Tutorial && TD.Tutorial.active) ? null : buildHint();
    }

    updatePreview();

    if (App.renderer) App.renderer.draw(App.sim || App.menuSim, dt);
    if (App.sim) TD.UI.update(App.sim, now);
  }

  function updatePreview() {
    var sim = App.sim, r = App.renderer;
    if (!sim || App.screen !== 'playing') { r.preview = null; return; }

    // 悬停在站台上 → 预览该进路
    if (App.hoverPick && (App.hoverPick.type === 'plat' || App.hoverPick.type === 'bypass')) {
      var pk = App.hoverPick;
      var tr = sim.sel || firstWaiterFor(sim, pk.st.id, pk.platNo);
      if (tr) { r.preview = sim.preview(tr, pk.st.id, pk.platNo); return; }
    }
    // 选中列车 → 预览图定进路
    if (sim.sel) {
      var mv = sim.currentMove(sim.sel);
      if (mv && mv.kind === 'stop') {
        r.preview = sim.preview(sim.sel, mv.st, mv.thru ? 0 : mv.plat);
        return;
      }
    }
    r.preview = null;
  }

  /** 长时间没人理会的待进路列车 → 给出指向提示 */
  function buildHint() {
    var sim = App.sim;
    if (!sim || App.screen !== 'playing') return null;
    var best = null;
    for (var i = 0; i < sim.trains.length; i++) {
      var t = sim.trains[i];
      if (t.st !== 'lane' && t.st !== 'hold') continue;
      if (t.st === 'lane' && sim.lanes[t.lane].list[0] !== t) continue;
      if (t.waitT < 3.2) continue;
      var mv = sim.currentMove(t);
      if (!mv || mv.kind !== 'stop') continue;
      // 已有自动进路接管的话就不用提示
      if (sim.findRule(mv.st, mv.thru ? 0 : mv.plat, 'route') || sim.findRule(mv.st, -1, 'alt')) continue;
      if (!best || t.waitT > best.waitT) best = t;
    }
    if (!best) return null;
    var mv2 = sim.currentMove(best);
    var st = sim.lv.stMap[mv2.st];
    var no = mv2.thru ? 0 : mv2.plat;
    if (no === 0 || !st || !st.platsByNo[no]) return null;
    var pl = st.platsByNo[no];
    return {
      x: pl.x, y: pl.y, rx: st.rectW / 2 + 26, ry: 40,
      label: '点这里放行 ' + best.name, hint: true
    };
  }

  function firstWaiterFor(sim, stId, platNo) {
    for (var i = 0; i < sim.trains.length; i++) {
      var t = sim.trains[i];
      if (t.st !== 'lane' && t.st !== 'hold') continue;
      if (t.st === 'lane' && sim.lanes[t.lane].list[0] !== t) continue;
      var mv = sim.currentMove(t);
      if (!mv || mv.kind !== 'stop' || mv.st !== stId) continue;
      if (mv.thru ? platNo === 0 : mv.plat === platNo) return t;
    }
    return null;
  }

  /* ============================================================ */
  function devBoot() {
    var qs = {};
    (location.search || '').replace(/^\?/, '').split('&').forEach(function (kv) {
      if (!kv) return;
      var p = kv.split('=');
      qs[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || '');
    });
    if (qs.shot) { App.renderer.noVignette = true; }
    if (qs.level === undefined) return;
    var li = Math.max(0, Math.min(TD.LEVELS.length - 1, parseInt(qs.level, 10) || 0));
    loadLevel(li);
    if (qs.intro === '1') return;
    startPlay();
    if (qs.auto === '1') {
      App.sim.autoAssist = true;
      var chk = $('chkAuto'); if (chk) chk.checked = true;
    }
    var ff = parseFloat(qs.t || '0');
    if (ff > 0) {
      App.sim.speedMul = 25;
      var guard = 0;
      while (App.sim.t < ff && App.sim.state === 'running' && guard++ < 400) {
        App.sim.update(0.25);
      }
      App.sim.speedMul = 1;
      App.sim.paused = true;
      TD.UI.update(App.sim, U.now(), true);
    }
    if (qs.sel) {
      var sn = qs.sel;
      var tr = App.sim.trains.filter(function (t) { return t.name === sn; })[0];
      if (tr) App.sim.sel = tr;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { init(); devBoot(); });
  } else {
    init();
    devBoot();
  }

})(window);
