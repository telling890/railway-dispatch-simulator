/* ============================================================
   tutorial.js — 分步新手引导
   ------------------------------------------------------------
   每一步：
     { text, sub, mode:'pause'|'run', btn, target(sim)->{x,y,r,label},
       wait(sim)->bool, enter(sim) }
   mode='pause' 时暂停仿真，等玩家点“继续”；
   mode='run'   时仿真照常跑，满足 wait 条件自动进入下一步。
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;

  var T = TD.Tutorial = {
    steps: null,
    idx: -1,
    active: false,
    spot: null,
    onFinish: null,
    _forcedPause: false,
    _prevSpeed: 1,

    init: function () {
      this.el = document.getElementById('tutCard');
      this.elTitle = document.getElementById('tutTitle');
      this.elText = document.getElementById('tutText');
      this.elSub = document.getElementById('tutSub');
      this.elBtn = document.getElementById('tutBtn');
      this.elProg = document.getElementById('tutProg');
      this.elSkip = document.getElementById('tutSkip');
      var self = this;
      this.elBtn.addEventListener('click', function () { self.advance(); });
      this.elSkip.addEventListener('click', function () { self.finish(true); });
    },

    /* ---------------------------- 生命周期 ---------------------------- */
    start: function (steps, onFinish) {
      this.steps = steps;
      this.idx = -1;
      this.active = true;
      this.spot = null;
      this.onFinish = onFinish || null;
      this.el.classList.add('on');
      this.advance();
    },

    advance: function () {
      if (!this.active) return;
      this.idx++;
      if (this.idx >= this.steps.length) { this.finish(false); return; }
      var st = this.steps[this.idx];
      var sim = TD.App && TD.App.sim;

      this._stepT = 0;
      // 进度
      this.elProg.textContent = (this.idx + 1) + ' / ' + this.steps.length;
      this.elTitle.textContent = st.title || '';
      this.elText.textContent = st.text || '';
      this.elSub.textContent = st.sub || '';
      this.elSub.style.display = st.sub ? '' : 'none';
      this.elBtn.textContent = st.btn || '继续';
      this.elBtn.classList.toggle('waiting', st.mode === 'run');
      this.elBtn.disabled = (st.mode === 'run');
      this.el.classList.toggle('running', st.mode === 'run');

      // 暂停或运行
      if (sim) {
        if (st.mode === 'run') {
          sim.paused = false;
          if (TD.App) TD.App.paused = false;
          TD.UI.setSpeed(TD.App ? (TD.App.speed || 1) : 1, false);
        } else {
          sim.paused = true;
          if (TD.App) TD.App.paused = true;
          TD.UI.setSpeed(0, true);
        }
      }
      if (st.enter) st.enter(sim);
    },

    finish: function (skipped) {
      if (!this.active) return;
      this.active = false;
      this.spot = null;
      this.el.classList.remove('on', 'running');
      var sim = TD.App && TD.App.sim;
      if (sim) sim.paused = false;
      if (this.onFinish) this.onFinish(skipped);
      this.onFinish = null;
    },

    /* ---------------------------- 每帧 ---------------------------- */
    update: function (sim) {
      if (!this.active || !sim) return;
      var st = this.steps[this.idx];
      if (!st) return;

      // 高亮目标
      this.spot = st.target ? st.target(sim) : null;

      // 兜底：等待类步骤最多 28 秒，超时也放行，避免任何情况下卡住
      this._stepT = (this._stepT || 0) + 1 / 60;
      if (st.mode === 'run' && st.wait && this._stepT > 28) {
        st.wait = null;
        this.elBtn.disabled = false;
        this.elBtn.classList.remove('waiting');
        this.el.classList.remove('running');
        this.elSub.textContent = '（这一步等太久了，先往下走）';
        this.elSub.style.display = '';
        return;
      }

      // 等待玩家完成动作
      if (st.mode === 'run' && st.wait) {
        var ok = false;
        try { ok = !!st.wait(sim); } catch (e) { ok = false; }
        if (ok) {
          st._done = true;
          // 动作完成给一点反馈，再进入下一步
          var self = this;
          setTimeout(function () { if (self.active && self.steps[self.idx] === st) self.advance(); }, 700);
          st.wait = null;
          this.elBtn.classList.remove('waiting');
          this.el.classList.remove('running');
          this.elText.textContent = st.text + ' ✓';
        }
      }
    },

    /* ---------------------------- 工具 ---------------------------- */
    /** 找到某车 */
    train: function (sim, name) {
      for (var i = 0; i < sim.trains.length; i++) {
        if (sim.trains[i].name === name) return sim.trains[i];
      }
      return null;
    },
    /** 该车已被放行（或已到站/离场） */
    routed: function (sim, name) {
      var t = this.train(sim, name);
      if (!t) return false;
      return t.st === 'run' || t.st === 'dwell' || t.st === 'blocked' || t.st === 'done' || t.st === 'hold';
    },
    /** 已到过站 */
    arrived: function (sim, name) {
      var t = this.train(sim, name);
      return !!(t && t.arrived);
    },
    /** 在某入口的队首待放行列车 */
    frontWaiter: function (sim) {
      for (var i = 0; i < sim.trains.length; i++) {
        var t = sim.trains[i];
        if (t.st === 'hold') return t;
        if (t.st === 'lane' && sim.lanes[t.lane] && sim.lanes[t.lane].list[0] === t) return t;
      }
      return null;
    },
    /** 车头世界坐标 */
    trainPos: function (sim, t) {
      if (!t) return null;
      var p = sim.posOf(t);
      return { x: p.x, y: p.y, r: 54 };
    },

    /** 站台世界坐标 */
    platPos: function (sim, stId, no) {
      var st = sim.lv.stMap[stId];
      if (!st) return null;
      var pl = no === 0 ? null : st.platsByNo[no];
      if (!pl) return null;
      return { x: pl.x, y: pl.y, rx: st.rectW / 2 + 26, ry: 40, label: '点这里放行' };
    },

    /** 中断（切关时用，不触发回调） */
    cancel: function () {
      this.active = false;
      this.spot = null;
      if (this.el) this.el.classList.remove('on', 'running');
      this.onFinish = null;
    }
  };

  /* ============================================================
     教程脚本
     ============================================================ */
  TD.TUTORIAL_STEPS = [
    {
      title: '欢迎来到调度台',
      text: '你是这座小站唯一的调度员。工作只有一件：把每一趟列车，准时送进它该去的站台。',
      sub: '跟着我走一遍，你就会了。',
      btn: '开始', mode: 'pause'
    },
    {
      title: '列车正在接近',
      mode: 'run',
      text: '左边开进来一列车。看它下面的标签 —— 车次、要去哪个站台、图定几点到。',
      sub: '这一趟要去 2 站台。',
      wait: function (sim) {
        var t = T.frontWaiter(sim);
        return !!(t && t.waitT > 0.45);
      },
      target: function (sim) {
        var t = T.frontWaiter(sim);
        return t ? T.trainPos(sim, t) : null;
      }
    },
    {
      title: '点站台，放行它',
      mode: 'run',
      text: '直接点地图上闪琥珀色的 2 站台。联锁会自动把道岔排到正确位置。',
      sub: '不用管道岔 —— 那是信号楼的活，你只决定"让它进哪条线"。',
      wait: function (sim) { return T.routed(sim, 'Com1001'); },
      target: function (sim) { return T.platPos(sim, 'demo', 2); }
    },
    {
      title: '绿色的就是"进路"',
      text: '刚才点下去，系统排出了一条绿色进路：它锁住了沿途所有区段和道岔。',
      sub: '别的列车想走同一段，就排不进来 —— 这就是"联锁"。两车抢一条咽喉，只能一个一个来。',
      btn: '明白了', mode: 'pause'
    },
    {
      title: '进站、停站、发车',
      mode: 'run',
      text: '列车进站了。站台下面的蓝条走完就停稳了——出站要你排发车进路。',
      sub: '停稳后它会亮「待发车」，点一下这辆车就是开放发车信号。停站期间这条股道一直被占。',
      wait: function (sim) { return T.arrived(sim, 'Com1001'); },
      target: function (sim) { return T.platPos(sim, 'demo', 2); }
    },
    {
      title: '问题来了：站台只有一个',
      text: '下一趟车同样要去 2 站台，可它还被上一趟占着。',
      sub: '你有两个选择。',
      btn: '我该怎么做？', mode: 'pause',
      target: function (sim) { return T.platPos(sim, 'demo', 2); }
    },
    {
      title: '等一等，还是改停？',
      mode: 'run',
      text: '① 等它发车再放行 —— 最省事，只丢一点准点奖励；② 点 1 或 3 站台让它改停 —— 收益约八折，但不用等。',
      sub: '前车马上要走的时候，"等"通常更划算。现在随便选一个，把车放进来。',
      wait: function (sim) { return T.routed(sim, 'Com1002'); },
      target: function (sim) { return T.platPos(sim, 'demo', 2); }
    },
    {
      title: '想让它自己跑？',
      text: '手动点每一趟很累。正式关卡里可以花运营收益买「自动进路」：买下某个站台后，去这个站台的列车会自动排进进路。',
      sub: '顶栏的机器人按钮就是它。规则要花钱，所以别把所有站台都买满——留点利润。',
      btn: '明白', mode: 'pause'
    },
    {
      title: '时间由你掌控',
      text: '底部是时钟和倍速：暂停、1×、3×、10×、25×。车少的时候可以加速，车多就切回 1× 慢慢来。',
      sub: '空格 = 暂停 · 逗号/句号 = 减速/加速 · 滚轮缩放 · F 复位视角',
      btn: '知道了', mode: 'pause'
    },
    {
      title: '学会了，出发吧',
      text: '记住三件事：点站台放行、注意站台占用、进路会互相锁。',
      sub: '接下来是第一关「昆明北」—— 一座米轨小站。',
      btn: '开始正式调度', mode: 'pause'
    }
  ];

})(window);
