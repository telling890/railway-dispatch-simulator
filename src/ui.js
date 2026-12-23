/* ============================================================
   ui.js — HUD / 面板 / 菜单 / 结算
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;

  var $ = function (id) { return document.getElementById(id); };

  var UI = TD.UI = {
    hooks: {},
    rows: Object.create(null),
    lastListSig: '',
    lastUpdate: 0,
    best: {},

    init: function (hooks) {
      this.hooks = hooks || {};
      this.el = {
        lvName: $('lvName'), money: $('valMoney'), stars: $('valStars'),
        served: $('valServed'), strike: $('valStrike'),
        statMoney: $('statMoney'), statStars: $('statStars'),
        statStrike: $('statStrike'), statServed: $('statServed'),
        clkHM: $('clkHM'), clkS: $('clkS'),
        tpBody: $('tpBody'), tpSub: $('tpSub'), panel: $('trainpanel'),
        toasts: $('toasts'), hover: $('hovercard'),
        incidentbar: $('incidentbar'),
        chkAuto: $('chkAuto')
      };
      this.loadBest();

      // 倍速
      var btns = document.querySelectorAll('.spbtn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].addEventListener('click', (function (b) {
          return function () {
            var s = Number(b.getAttribute('data-speed'));
            if (this.hooks.onSpeed) this.hooks.onSpeed(s);
          }.bind(this);
        }.bind(this))(btns[i]));
      }

      if (this.el.chkAuto) {
        this.bind('chkAuto', function () {
          if (this.hooks.onAuto) this.hooks.onAuto(this.el.chkAuto.checked);
        });
      }
    },

    bind: function (id, fn) {
      var e = $(id);
      if (e) e.addEventListener('click', fn.bind(this));
    },

    /* ---------------------------- 存档 ---------------------------- */
    loadBest: function () {
      try {
        var s = localStorage.getItem('raildispatch.best');
        if (s) this.best = JSON.parse(s) || {};
      } catch (e) { this.best = {}; }
    },
    saveBest: function () {
      try { localStorage.setItem('raildispatch.best', JSON.stringify(this.best)); } catch (e) { }
    },
    record: function (levelId, stars) {
      if ((this.best[levelId] || 0) < stars) {
        this.best[levelId] = stars;
        this.saveBest();
      }
    },

    /* ---------------------------- 屏幕 ---------------------------- */
    showScreen: function (id) {
      var all = document.querySelectorAll('.screen');
      for (var i = 0; i < all.length; i++) all[i].classList.remove('show');
      if (id) $(id).classList.add('show');
      this.screen = id;
      var hideHud = (id === 'screen-menu' || id === 'screen-levels' || id === 'screen-help');
      document.body.classList.toggle('menu-mode', hideHud);
    },
    hideScreens: function () { this.showScreen(null); },

    /* ---------------------------- HUD ---------------------------- */
    setLevel: function (lv) {
      this.el.lvName.textContent = lv.name;
      this.el.panel.classList.remove('hidden');
    },

    update: function (sim, now, force) {
      if (!force && now - this.lastUpdate < 90) return;
      this.lastUpdate = now;
      var lv = sim.lv;

      // 时钟
      var hm = U.fmtHM(sim.clock), s = U.splitClock(sim.clock);
      if (this.el.clkHM.textContent !== hm) this.el.clkHM.textContent = hm;
      var ss = U.pad2(s.s);
      if (this.el.clkS.textContent !== ss) this.el.clkS.textContent = ss;

      // 统计
      this.setVal('money', U.fmtNum(sim.money));
      this.setVal('stars', String(sim.onTime));
      this.setVal('served', sim.arrivals + '/' + lv.trains.length);
      this.setVal('strike', sim.strikes + '/' + lv.maxStrikes);
      this.el.statStrike.classList.toggle('hot', sim.strikes >= lv.maxStrikes - 1);

      this.el.tpSub.textContent = sim.trains.filter(function (t) { return t.st !== 'done'; }).length + ' 列在途';

      this.updateRows(sim);
      this.renderTracks(sim);
      this.renderOffers(sim);
      this.renderIncidents(sim);
      if (TD && TD.App && $('ttpanel') && !$('ttpanel').classList.contains('hidden')) this.renderTimetable(sim);
      if (this.screen !== undefined && !$('autopanel').classList.contains('hidden')) this.renderAuto(sim);
    },

    setVal: function (k, v) {
      var el = this.el[k];
      if (el && el.textContent !== v) el.textContent = v;
    },

    bump: function (k) {
      var el = this.el[k];
      if (!el) return;
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    },

    setSpeed: function (s, paused) {
      var btns = document.querySelectorAll('.spbtn');
      for (var i = 0; i < btns.length; i++) {
        var v = Number(btns[i].getAttribute('data-speed'));
        var on = paused ? v === 0 : (v === s && v !== 0);
        btns[i].classList.toggle('on', on);
      }
    },

    setSound: function (on) {
      var b = $('btnSound');
      if (b) b.classList.toggle('muted', !on);
    },

    togglePanel: function () {
      var p = this.el.panel;
      p.classList.toggle('hidden');
      $('btnList').classList.toggle('on', !p.classList.contains('hidden'));
    },

    /* ---------------------------- 列车列表 ---------------------------- */
    /* ---------------------------- 场切换器 ---------------------------- */
    renderFields: function (lv, focus) {
      var box = $('fieldswitch');
      if (!box) return;
      if (!lv || !lv.fields || lv.fields.length < 2) { box.classList.add('hidden'); return; }
      box.classList.remove('hidden');
      var tabs = $('fsTabs');
      tabs.innerHTML = '';
      lv.fields.forEach(function (f, i) {
        var b = document.createElement('button');
        b.className = 'fs-tab' + (i === focus ? ' on' : '');
        b.textContent = f.label;
        b.addEventListener('click', function () { TD.App.setFocus(i); });
        tabs.appendChild(b);
      });
    },

    /* ---------------------------- 股道运用表 ---------------------------- */
    renderTracks: function (sim) {
      var box = $('trackTable');
      if (!box) return;
      var html = '<div class="tt2-head"><span>股道</span><span>站台</span><span>占用</span><span>状态</span></div>';
      for (var si = 0; si < sim.lv.stations.length; si++) {
        var st = sim.lv.stations[si];
        for (var k = 0; k < st.platforms.length; k++) {
          var pl = st.platforms[k];
          var occ = sim.occupant(st.id, pl.no);
          var closed = sim.closureOf(st.id, pl.no);
          var rowCls = closed ? 'closed' : (occ ? (occ.st === 'dwell' ? 'occ' : 'run') : 'free');
          var stTxt = closed ? ('故障 ' + Math.ceil(closed.left) + 's')
            : (occ ? (occ.st === 'dwell' ? '停站' : '占用') : '空闲');
          html += '<div class="tt2-row ' + rowCls + '">' +
            '<span class="g">' + U.esc(pl.trackNo || pl.no) + '</span>' +
            '<span class="p">' + (pl.islNo || '') + '</span>' +
            '<span class="n">' + (occ ? U.esc(occ.name) : '—') + '</span>' +
            '<span class="s">' + stTxt + '</span></div>';
        }
      }
      box.innerHTML = html;
    },

    updateRows: function (sim) {
      var list = sim.trains.filter(function (t) { return t.st !== 'done'; });
      // 排序：待进路 → 待发车 → 运行 → 停站，再按到点时间
      var rank = { lane: 0, hold: 0, blocked: 1, run: 2, dwell: 3 };
      list.sort(function (a, b) {
        var ra = rank[a.st] === undefined ? 9 : rank[a.st];
        var rb = rank[b.st] === undefined ? 9 : rank[b.st];
        if (ra !== rb) return ra - rb;
        var ma = sim.currentMove(a), mb = sim.currentMove(b);
        return (ma && ma.due || 0) - (mb && mb.due || 0);
      });

      var body = this.el.tpBody;
      var seen = Object.create(null);

      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        seen[t.uid] = true;
        var row = this.rows[t.uid];
        if (!row) {
          row = this.makeRow(t);
          this.rows[t.uid] = row;
          body.appendChild(row.el);
        }
        this.fillRow(row, t, sim);
      }
      // 移除
      for (var k in this.rows) {
        if (!seen[k]) {
          if (this.rows[k].el.parentNode) this.rows[k].el.parentNode.removeChild(this.rows[k].el);
          delete this.rows[k];
        }
      }
      // 顺序
      for (var j = 0; j < list.length; j++) {
        var r = this.rows[list[j].uid];
        if (r && body.children[j] !== r.el) body.insertBefore(r.el, body.children[j] || null);
      }
    },

    makeRow: function (t) {
      var el = document.createElement('div');
      el.className = 'trow';
      el.innerHTML = '<span class="dot"></span>' +
        '<div class="mid"><div class="tid"></div><div class="dest"></div></div>' +
        '<div class="right"><div class="eta"></div><div class="st"></div></div>';
      el.addEventListener('click', (function (tr) {
        return function () { if (this.hooks.onSelect) this.hooks.onSelect(tr); };
      }.bind(this))(t));
      el.addEventListener('mouseenter', (function (tr) {
        return function () { if (this.hooks.onHoverTrain) this.hooks.onHoverTrain(tr); };
      }.bind(this))(t));
      el.addEventListener('mouseleave', function () {
        if (this.hooks.onHoverTrain) this.hooks.onHoverTrain(null);
      }.bind(this));
      return {
        el: el,
        dot: el.querySelector('.dot'),
        tid: el.querySelector('.tid'),
        dest: el.querySelector('.dest'),
        eta: el.querySelector('.eta'),
        st: el.querySelector('.st'),
        lastSt: ''
      };
    },

    fillRow: function (row, t, sim) {
      row.el.classList.toggle('sel', sim.sel === t);
      var mv = sim.currentMove(t);
      var late = mv && mv.due ? sim.clock - mv.due : 0;

      var danger = (t.st !== 'dwell' && t.st !== 'run' && late > 90) || late > 240;
      row.el.classList.toggle('danger', danger);

      row.dot.style.color = t.color;
      row.dot.style.background = t.color;

      var sig = t.name + '|' + t.cls;
      if (row.lastSig !== sig) {
        row.lastSig = sig;
        row.tid.innerHTML = '<span class="cls ' + t.cls.toLowerCase() + '">' + t.clsLabel + '</span>' + t.name;
      }

      var dest = '—';
      if (mv && mv.kind === 'stop') {
        var st = sim.lv.stMap[mv.st];
        var rt = sim.routeText(mv);
        dest = (st ? st.name : mv.st) + ' · ' + rt.text + (rt.changed ? '(改)' : '');
      } else if (mv && mv.exit) dest = '驶离线路';
      else if (mv) dest = '中转';
      if (row.dest.textContent !== dest) row.dest.textContent = dest;

      var etaTxt, etaCls = '';
      if (mv && mv.due) {
        var d = sim.clock - mv.due;
        etaTxt = d >= 0 ? ('+' + Math.round(d) + 's') : ('余' + Math.round(-d) + 's');
        etaCls = d > 60 ? 'late' : (d > -1e9 && d <= 15 ? 'ontime' : '');
        if (t.st === 'dwell' || t.st === 'run') {
          if (d > 60) etaCls = 'late'; else etaCls = 'ontime';
        }
      } else etaTxt = '';
      if (row.eta.textContent !== etaTxt) row.eta.textContent = etaTxt;
      row.eta.className = 'eta ' + etaCls;

      var stTxt = '';
      switch (t.st) {
        case 'lane': stTxt = row.el === undefined ? '' : '排队中'; break;
        case 'hold': stTxt = '待进路'; break;
        case 'blocked': stTxt = '待发车'; break;
        case 'run': stTxt = '运行中'; break;
        case 'dwell': stTxt = '停站中'; break;
      }
      if (t.st === 'lane' && sim.lanes[t.lane] && sim.lanes[t.lane].list[0] === t) stTxt = '待进路';
      if (row.st.textContent !== stTxt) row.st.textContent = stTxt;
    },

    /* ---------------------------- Toast ---------------------------- */
    toast: function (msg, kind, key) {
      var wrap = this.el.toasts;
      var d = document.createElement('div');
      d.className = 'toast' + (kind ? ' ' + kind : '');
      d.innerHTML = (key ? '<span class="k">' + U.esc(key) + '</span>' : '') + '<span>' + U.esc(msg) + '</span>';
      wrap.appendChild(d);
      while (wrap.children.length > 4) wrap.removeChild(wrap.firstChild);
      setTimeout(function () {
        d.classList.add('out');
        setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 300);
      }, 2600);
    },

    /* ---------------------------- 悬停卡片 ---------------------------- */
    showHover: function (html, sx, sy) {
      var h = this.el.hover;
      if (!html) { h.classList.remove('on'); return; }
      h.innerHTML = html;
      h.classList.add('on');
      var w = h.offsetWidth, ht = h.offsetHeight;
      var x = sx + 16, y = sy + 16;
      if (x + w > global.innerWidth - 12) x = sx - w - 16;
      if (y + ht > global.innerHeight - 12) y = sy - ht - 16;
      h.style.left = Math.max(8, x) + 'px';
      h.style.top = Math.max(8, y) + 'px';
    },

    /* ---------------------------- 列车时刻表 ---------------------------- */
    toggleTimetable: function () {
      var p = $('ttpanel');
      p.classList.toggle('hidden');
      var on = !p.classList.contains('hidden');
      $('btnTt').classList.toggle('on', on);
      if (on && TD.App && TD.App.sim) this.renderTimetable(TD.App.sim);
      return on;
    },

    renderTimetable: function (sim) {
      var list = $('ttList');
      if (!list) return;
      var rows = [];
      // 未出场的车（按图定）
      (sim.pending || []).forEach(function (t) {
        rows.push({ name: t.name, cls: t.cls, due: (t.stops[0] || {}).due || 0, state: '未到场', plat: (t.stops[0] || {}).plat, st: (t.stops[0] || {}).st, k: 2 });
      });
      sim.trains.forEach(function (t) {
        if (t.st === 'done') return;
        var mv = sim.currentMove(t);
        var due = mv && mv.due ? mv.due : 0;
        var txt = '运行中', k = 1;
        if (t.st === 'dwell') { txt = '停站 ' + Math.ceil(Math.max(0, t.dwellMax - t.dwellT)) + 's'; k = 1; }
        else if (t.st === 'blocked') { txt = t.needDepart ? '待发车' : '待发车进路'; k = 0; }
        else if (t.st === 'hold') { txt = '待接车'; k = 0; }
        else if (t.st === 'lane') { txt = '进站中'; k = 1; }
        rows.push({
          name: t.name, cls: t.cls, due: due,
          state: txt, k: k,
          plat: mv && mv.kind === 'stop' ? sim.routeText(mv).text : '驶离',
          st: mv && mv.st ? ((sim.lv.stMap[mv.st] || {}).name || '') : ''
        });
      });
      rows.sort(function (a, b) { return (a.due || 1e9) - (b.due || 1e9); });
      var late = rows.filter(function (r) { return r.k === 0; }).length;
      $('ttSub').textContent = rows.length + ' 趟 · ' + late + ' 趟待处理';

      var html = '<div class="tt-row tt-head"><span>车次</span><span>计划</span><span>股道</span><span>状态</span></div>';
      rows.slice(0, 40).forEach(function (r) {
        html += '<div class="tt-row k' + r.k + '">' +
          '<span class="n">' + U.esc(r.name) + '</span>' +
          '<span class="d">' + (r.due ? U.fmtHM(r.due) : '--:--') + '</span>' +
          '<span class="p">' + U.esc(String(r.plat === 0 ? '正线' : r.plat)) + '</span>' +
          '<span class="s">' + U.esc(r.state) + '</span></div>';
      });
      list.innerHTML = html;
    },

    /* ---------------------------- 自建站场 ---------------------------- */
    enterBuild: function (B) {
      $('buildbar').classList.remove('hidden');
      document.body.classList.add('build-mode');
      this.setBuildTool(B.tool);
      this.updateBuild(B);
      this.buildMsg(B);
    },

    exitBuild: function () {
      $('buildbar').classList.add('hidden');
      document.body.classList.remove('build-mode');
    },

    setBuildTool: function (tool) {
      var bs = document.querySelectorAll('.bb-tool');
      for (var i = 0; i < bs.length; i++) {
        bs[i].classList.toggle('on', bs[i].getAttribute('data-tool') === tool);
      }
    },

    updateBuild: function (B) {
      if (!B) return;
      $('bbMoney').textContent = U.fmtNum(B.money);
      $('bbPlats').textContent = String(B.platforms().length);
    },

    buildMsg: function (B) {
      var el = $('bbMsg');
      if (!el) return;
      var v = B.validate();
      el.textContent = (B.msg ? B.msg + '　·　' : '') + (v.ok ? '可以开工' : v.msg);
      el.className = 'bb-msg' + (v.ok ? ' ok' : ' bad');
      TD.UI.updateBuild(B);
    },

    /* ---------------------------- 可接合同 ---------------------------- */
    renderOffers: function (sim) {
      var box = $('offerBox'), list = $('offerList');
      if (!box || !list) return;
      var offs = sim.openOffers();
      if (!offs.length) {
        box.classList.add('hidden');
        this._offSig = '';
        return;
      }
      box.classList.remove('hidden');
      var sig = offs.map(function (o) {
        return o.id + ':' + Math.ceil(o.ttl) + ':' + o.state;
      }).join(',');
      if (sig === this._offSig) return;
      this._offSig = sig;

      var act = sim.activeContracts ? sim.activeContracts() : 0;
      var cap = sim.maxContracts || 3;
      var sub = $('ofSub');
      if (sub) {
        sub.textContent = '在办 ' + act + '/' + cap + (act >= cap ? '（已满）' : '');
        sub.style.color = act >= cap ? 'var(--bad)' : '';
      }
      var full = act >= cap;

      list.innerHTML = '';
      offs.forEach(function (o) {
        var d = o.def;
        var st = sim.lv.stMap[d.stops[0].st];
        var cls = TD.CLASS_INFO[d.cls] || { label: '通勤', color: '#5fd8f5' };
        var row = document.createElement('div');
        row.className = 'ofrow';
        row.innerHTML =
          '<div class="oi">' +
            '<div class="on-n"><span style="color:' + cls.color + '">●</span>' + U.esc(d.name) +
              '<span style="font-size:9px;color:#a9946a;font-weight:600">' + cls.label + '</span></div>' +
            '<div class="on-d">' + U.esc(st ? st.name : '') + ' · ' + (d.stops[0].plat) + ' 站台</div>' +
            '<div class="ttl' + (o.ttl < 12 ? ' urgent' : '') + '">' + Math.ceil(o.ttl) + 's 后失效</div>' +
          '</div>' +
          '<div style="text-align:right">' +
            '<div class="on-m">¥' + U.fmtNum(d.reward) + '</div>' +
          '</div>' +
          '<button class="yes"' + (full ? ' disabled style="opacity:.4;cursor:not-allowed"' : '') + '>接</button><button class="no">拒</button>';
        row.querySelector('.yes').addEventListener('click', function () {
          TD.UI.hooks.onOfferAccept && TD.UI.hooks.onOfferAccept(o.id);
        });
        row.querySelector('.no').addEventListener('click', function () {
          TD.UI.hooks.onOfferDecline && TD.UI.hooks.onOfferDecline(o.id);
        });
        list.appendChild(row);
      });
    },

    /* ---------------------------- 设备故障 / 抢修 ---------------------------- */
    hideIncidents: function () {
      var box = this.el && this.el.incidentbar;
      if (!box) return;
      box.classList.add('hidden');
      box.innerHTML = '';
      if (document.body) document.body.classList.remove('has-incident');
      this._incSig = '';
    },

    renderIncidents: function (sim) {
      var box = this.el.incidentbar;
      if (!box) return;
      var app = TD.App || {};
      if (!sim || sim.state !== 'running' || app.screen !== 'playing') {
        if (!box.classList.contains('hidden')) this.hideIncidents();
        return;
      }
      var active = sim.activeIncidents ? sim.activeIncidents() : [];
      var upcoming = sim.upcomingIncidents ? sim.upcomingIncidents() : [];
      if (!active.length && !upcoming.length) {
        if (!box.classList.contains('hidden')) this.hideIncidents();
        return;
      }

      var sig = active.map(function (it) {
        return 'a:' + it.key + ':' + Math.ceil(it.left) + ':' + (sim.money >= it.cost ? 1 : 0);
      }).join(',') + '|' + upcoming.map(function (it) {
        return 'u:' + it.key + ':' + Math.ceil(it.at - sim.t);
      }).join(',');
      if (sig === this._incSig) return;
      this._incSig = sig;

      var html = '';
      active.forEach(function (it) {
        var st = sim.lv.stMap[it.st];
        var afford = sim.money >= it.cost;
        html += '<div class="ib-card">' +
          '<div class="ib-mark">!</div>' +
          '<div class="ib-main">' +
            '<div class="ib-where">' + U.esc(st ? st.name : it.st) + '<span class="ib-tag">设备故障</span></div>' +
            '<div class="ib-title">' + U.esc(it.title) + '</div>' +
            '<div class="ib-desc">' + U.esc(it.desc) + '</div>' +
          '</div>' +
          '<div class="ib-side">' +
            '<div class="ib-timer"><b>' + Math.ceil(it.left) + '</b><span>s</span></div>' +
            '<button class="ib-repair' + (afford ? '' : ' poor') + '" data-inc="' + U.esc(it.key) + '"' +
              (afford ? '' : ' disabled') + ' title="付费立即恢复这条股道">紧急抢修 ¥' + U.fmtNum(it.cost) + '</button>' +
          '</div></div>';
      });
      upcoming.slice(0, 2).forEach(function (it) {
        var st = sim.lv.stMap[it.st];
        html += '<div class="ib-card warn">' +
          '<div class="ib-mark">△</div>' +
          '<div class="ib-main">' +
            '<div class="ib-where">' + U.esc(st ? st.name : it.st) + '<span class="ib-tag warn">预警</span></div>' +
            '<div class="ib-title">' + U.esc(it.title) + '</div>' +
          '</div>' +
          '<div class="ib-side"><div class="ib-in">' + Math.ceil(it.at - sim.t) + 's 后</div></div>' +
        '</div>';
      });

      box.innerHTML = html;
      box.classList.remove('hidden');
      if (document.body) {
        document.body.classList.add('has-incident');
        document.body.style.setProperty('--ib-height', box.offsetHeight + 'px');
      }
      var btns = box.querySelectorAll('.ib-repair');
      for (var i = 0; i < btns.length; i++) {
        btns[i].addEventListener('click', function () {
          if (this.disabled) return;
          var key = this.getAttribute('data-inc');
          if (TD.UI.hooks.onIncidentRepair) TD.UI.hooks.onIncidentRepair(key);
        });
      }
    },

    /* ---------------------------- 自动进路面板 ---------------------------- */
    toggleAuto: function () {
      var p = $('autopanel');
      p.classList.toggle('hidden');
      var on = !p.classList.contains('hidden');
      $('btnAuto').classList.toggle('on', on);
      if (on && TD.App && TD.App.sim) this.renderAuto(TD.App.sim);
      return on;
    },

    renderAuto: function (sim) {
      var list = $('apList');
      if (!list) return;
      var rules = sim.rules || [];
      $('apCount').textContent = rules.length + ' 条';

      list.innerHTML = '';
      if (!rules.length) {
        list.innerHTML = '<div class="ap-empty">还没有规则。买一条后，对应站台的列车会自动排进进路——你只需要偶尔处理冲突。</div>';
      } else {
        rules.forEach(function (r) {
          var st = sim.lv.stMap[r.st];
          var name = (st ? st.name : r.st) +
            (r.kind === 'dep' ? ' · 自动发车'
              : r.kind === 'alt' ? ' · 被占时改停'
              : (r.plat === 0 ? ' · 通过线' : ' · ' + r.plat + ' 台'));
          var row = document.createElement('div');
          row.className = 'arow' + (r.on ? '' : ' off');
          row.innerHTML = '<span class="an"><b>' + U.esc(name) + '</b></span>' +
            '<span class="ak' + (r.kind === 'alt' ? ' alt' : r.kind === 'dep' ? ' dep' : '') + '">' +
              (r.kind === 'alt' ? '改停' : r.kind === 'dep' ? '发车' : '进站') + '</span>' +
            '<button class="tg" title="启用/停用">' + (r.on ? '❙❙' : '▶') + '</button>' +
            '<button class="rm" title="删除">×</button>';
          row.querySelector('.tg').addEventListener('click', function () {
            TD.UI.hooks.onRuleToggle && TD.UI.hooks.onRuleToggle(r.id);
          });
          row.querySelector('.rm').addEventListener('click', function () {
            TD.UI.hooks.onRuleRemove && TD.UI.hooks.onRuleRemove(r.id);
          });
          list.appendChild(row);
        });
      }

      // 购买按钮：每个(车站,站台)一个
      var grid = $('apGrid'), alt = $('apAlt');
      grid.innerHTML = ''; alt.innerHTML = '';
      var cost = TD.RULE_COST || { route: 450, alt: 700 };
      sim.lv.stations.forEach(function (st) {
        var targets = st.platforms.slice();
        if (st.bypassNode) targets.push({ no: 0, name: '通过线' });
        targets.forEach(function (pl) {
          var no = pl.no;
          var owned = !!sim.findRule(st.id, no, 'route');
          var b = document.createElement('button');
          if (owned) b.className = 'owned';
          b.innerHTML = U.esc(st.name) + (no === 0 ? ' 通过' : ' ' + no) +
            '<span class="c">' + (owned ? '已买' : cost.route) + '</span>';
          b.addEventListener('click', function () {
            TD.UI.hooks.onRuleBuy && TD.UI.hooks.onRuleBuy(st.id, no, 'route');
          });
          grid.appendChild(b);
        });

        var ownedDep = !!sim.findRule(st.id, -1, 'dep');
        var bd = document.createElement('button');
        if (ownedDep) bd.className = 'owned';
        bd.innerHTML = U.esc(st.name) + ' 发车<span class="c">' + (ownedDep ? '已买' : cost.dep) + '</span>';
        bd.addEventListener('click', function () {
          TD.UI.hooks.onRuleBuy && TD.UI.hooks.onRuleBuy(st.id, -1, 'dep');
        });
        alt.appendChild(bd);

        var ownedAlt = !!sim.findRule(st.id, -1, 'alt');
        var b2 = document.createElement('button');
        if (ownedAlt) b2.className = 'owned';
        b2.innerHTML = U.esc(st.name) + ' 改停<span class="c">' + (ownedAlt ? '已买' : cost.alt) + '</span>';
        b2.addEventListener('click', function () {
          TD.UI.hooks.onRuleBuy && TD.UI.hooks.onRuleBuy(st.id, -1, 'alt');
        });
        alt.appendChild(b2);
      });
    },

    /* ---------------------------- 选关 ---------------------------- */
    buildLevels: function (metas) {
      var grid = $('levelgrid');
      grid.innerHTML = '';
      var lastChapter = null;
      metas.forEach(function (m, i) {
        if (m.chapter && m.chapter !== lastChapter) {
          lastChapter = m.chapter;
          var ch = document.createElement('div');
          ch.className = 'chapter';
          ch.innerHTML = '<span>' + U.esc(m.chapter) + '</span>';
          grid.appendChild(ch);
        }
        var best = TD.UI.best[m.id] || 0;
        var card = document.createElement('div');
        card.className = 'lcard' + (m.tut ? ' tut' : '');
        var stars = '';
        for (var s = 0; s < 3; s++) stars += '<span style="opacity:' + (s < best ? 1 : .2) + '">★</span>';
        card.innerHTML =
          '<div class="ln">' + (m.tut ? 'TUTORIAL' : 'LINE ' + U.pad2(m.idx)) + '</div>' +
          '<div class="lt">' + U.esc(m.name) + '</div>' +
          '<div class="le">' + U.esc(m.en) + '</div>' +
          '<div class="ld">' + U.esc(m.desc) + '</div>' +
          '<div class="lmeta"><span>列车 <b>' + m.count + '</b></span>' +
          '<span>站台 <b>' + m.plats + '</b></span>' +
          '<span>时长 <b>' + Math.round(m.dur / 60) + '′</b></span>' +
          (m.events ? '<span>故障 <b>' + m.events + '</b></span>' : '') + '</div>' +
          '<div class="lbest">' + (m.tut
            ? '<span style="color:var(--acc);opacity:.85">分步引导 · 约 2 分钟</span>'
            : stars) + '</div>';
        card.addEventListener('click', function () {
          if (TD.UI.hooks.onPick) TD.UI.hooks.onPick(i);
        });
        grid.appendChild(card);
      });
    },

    /* ---------------------------- 简介 ---------------------------- */
    showIntro: function (lv, meta) {
      var evs = (lv.incidents || []).length;
      $('introLv').textContent = 'LINE ' + U.pad2(lv.idx);
      $('introName').textContent = lv.name;
      $('introEn').textContent = lv.en;
      $('introDesc').textContent = lv.desc;
      $('introHint').innerHTML = '<b>要点</b>' + U.esc(lv.hint || '');
      var stats = $('introStats');
      stats.classList.toggle('has-events', evs > 0);
      stats.innerHTML =
        '<div class="rrow"><span class="rk">列车</span><span class="rv">' + lv.trains.length + '</span></div>' +
        '<div class="rrow"><span class="rk">站台</span><span class="rv">' + meta.plats + '</span></div>' +
        '<div class="rrow"><span class="rk">首班</span><span class="rv">' + U.fmtHM(lv.clock0 + lv.trains[0].at) + '</span></div>' +
        '<div class="rrow"><span class="rk">三星目标</span><span class="rv good">' + U.fmtNum(lv.targets[2]) + '</span></div>' +
        (evs ? '<div class="rrow"><span class="rk">设备故障</span><span class="rv warn">' + evs + '</span></div>' : '');
      this.showScreen('screen-intro');
    },

    /* ---------------------------- 结算 ---------------------------- */
    showResult: function (sim, meta) {
      var won = sim.state === 'won';
      var stars = sim.stars();
      $('resTitle').textContent = won ? (stars >= 3 ? '完美调度' : '调度完成') : '调度失败';
      $('resTitle').style.color = won ? '#eef5ff' : '#ff9aa6';
      var box = $('resStars');
      box.innerHTML = '';
      for (var i = 0; i < 3; i++) {
        var d = document.createElement('div');
        d.className = 'starbig' + (i < stars ? ' on' : '');
        d.style.animationDelay = (i * 0.12) + 's';
        d.innerHTML = '<svg viewBox="0 0 24 24"><path d="m12 2.6 2.9 6 6.6.9-4.8 4.6 1.2 6.5-5.9-3.2-5.9 3.2 1.2-6.5L2.5 9.5l6.6-.9Z"/></svg>';
        box.appendChild(d);
      }
      $('resRows').innerHTML =
        '<div class="rrow"><span class="rk">运营收益</span><span class="rv ' + (sim.money >= 0 ? 'good' : 'bad') + '">' + U.fmtNum(sim.money) + '</span></div>' +
        '<div class="rrow"><span class="rk">准点服务</span><span class="rv good">' + sim.onTime + '</span></div>' +
        '<div class="rrow"><span class="rk">晚点</span><span class="rv ' + (sim.lateCount ? 'bad' : '') + '">' + sim.lateCount + '</span></div>' +
        '<div class="rrow"><span class="rk">完成合同</span><span class="rv ' + (sim.contractsDone ? 'good' : '') + '">' + sim.contractsDone + '</span></div>' +
        '<div class="rrow"><span class="rk">合同违约金</span><span class="rv ' + (sim.contractBreach ? 'bad' : '') + '">' + (sim.contractBreach ? '-' + U.fmtNum(sim.contractBreach) : '0') + '</span></div>' +
        '<div class="rrow"><span class="rk">站台变更</span><span class="rv">' + sim.altCount + '</span></div>' +
        ((sim.lv.incidents && sim.lv.incidents.length)
          ? '<div class="rrow"><span class="rk">设备故障</span><span class="rv' + (sim.incidentCount ? ' warn' : '') + '">' + sim.incidentCount + ' 起</span></div>' +
            '<div class="rrow"><span class="rk">抢修支出</span><span class="rv ' + (sim.repairSpent ? 'bad' : 'good') + '">' +
            (sim.repairSpent ? '-' + U.fmtNum(sim.repairSpent) : '0') + '</span></div>'
          : '') +
        '<div class="rrow"><span class="rk">调度失误</span><span class="rv ' + (sim.strikes ? 'bad' : '') + '">' + sim.strikes + '</span></div>' +
        '<div class="rrow"><span class="rk">三星目标</span><span class="rv">' + U.fmtNum(sim.lv.targets[2]) + '</span></div>';

      var next = $('btnResNext');
      var isLast = sim.lv.idx >= TD.LEVELS.length;
      next.textContent = isLast ? '完成本次值班' : '进入下一线路';
      next.style.display = (won && !isLast) ? '' : 'none';

      if (won) this.record(sim.lv.id, stars);
      this.showScreen('screen-result');
    },

    /* ---------------------------- 帮助 ---------------------------- */
    toggleHelp: function () {
      if (this.screen === 'screen-help') {
        this.showScreen(this._helpBack || null);
      } else {
        this._helpBack = this.screen;
        this.showScreen('screen-help');
      }
    }
  };

})(window);
