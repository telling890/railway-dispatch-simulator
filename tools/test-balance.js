/* 平衡性测试：不同反应速度的玩家能拿到什么成绩 */
const fs = require('fs'), path = require('path'), vm = require('vm');
global.window = global;
for (const f of ['src/util.js', 'src/graph.js', 'src/levels.js', 'src/levels-more.js', 'src/levels-cn.js', 'src/sim.js'])
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), { filename: f });
const TD = global.TD;

function play(li, react, sloppy, smart) {
  const lv = TD.buildLevel(li);
  if (lv.build) return null;
  const sim = new TD.Sim(lv);
  sim.autoDepart = true;   // 测试脚本代替玩家排发车进路
  sim.paused = false; sim.speedMul = 1;
  let acc = 0, maxSim = 1200;
  const rnd = TD.U.mulberry32(1234 + li * 7);
  while (sim.state === 'running' && sim.t < maxSim) {
    sim.update(0.1);
    acc += 0.1;
    if (acc < react) continue;
    acc = 0;
    const waiters = sim.trains.filter(t =>
      t.st === 'hold' || (t.st === 'lane' && sim.lanes[t.lane].list[0] === t));
    waiters.sort((a, b) => (sim.currentMove(a) || {}).due - (sim.currentMove(b) || {}).due);
    for (const t of waiters) {
      const mv = sim.currentMove(t);
      if (!mv || mv.kind !== 'stop') continue;
      // 模拟"手滑/犹豫"：有一定概率这一轮不动
      if (sloppy && rnd() < sloppy) continue;
      let opts;
      if (mv.thru) opts = [0];
      else {
        // 会玩的调度员：图定站台只是被短暂占用（前车快发车了）就等一等
        const occ = sim.occupant(mv.st, mv.plat);
        const closed = sim.closureOf(mv.st, mv.plat);
        const left = occ ? Math.max(0, occ.dwellMax - occ.dwellT) : 0;
        const wait = smart && !closed && (!occ || left < 34);
        opts = [mv.plat];
        if (!wait) {
          const reach = (lv.reach[t.lane] || {})[mv.st] || [];
          for (const p of reach) if (p && p !== mv.plat) opts.push(p);
        }
      }
      for (const p of opts) if (sim.routeTo(t, mv.st, p).ok) break;
    }
  }
  return {
    state: sim.state, money: sim.money, arrivals: sim.arrivals,
    total: lv.trains.length, strikes: sim.strikes,
    late: sim.lateCount, alt: sim.altCount, stars: sim.stars(), t: sim.t
  };
}

const rows = [];
for (let li = 0; li < TD.LEVELS.length; li++) {
  const lv = TD.buildLevel(li);
  for (const [label, react, sloppy, smart] of [
    ['高手 0.5s', 0.5, 0.00, 1], ['普通 1.5s', 1.5, 0.15, 1], ['新手 2.6s', 2.6, 0.30, 0]
  ]) {
    const r = play(li, react, sloppy, smart);
    if (!r) continue;
    rows.push({ lv: li + 1, label, ...r, tg: lv.targets });
  }
}
console.log('关卡  玩家        状态  收益    目标(3★)  星  准点/总  晚点 改台 失误  耗时');
for (const r of rows) {
  console.log(
    `L${r.lv}   ${r.label.padEnd(11)} ${r.state.padEnd(5)} ${String(r.money).padStart(6)}  ` +
    `${String(r.tg[2]).padStart(7)}  ${r.stars}★  ${String(r.arrivals).padStart(2)}/${r.total}     ` +
    `${String(r.late).padStart(2)}   ${String(r.alt).padStart(2)}   ${r.strikes}   ${r.t.toFixed(0)}s`
  );
}
