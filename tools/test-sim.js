/* 开发期自检：无头跑完一关，验证状态机 / 联锁 / 计分 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
global.window = global;
for (const f of ['src/util.js', 'src/graph.js', 'src/levels.js', 'src/levels-more.js', 'src/levels-cn.js', 'src/sim.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
}
const TD = global.TD;

function playLevel(idx, opts = {}) {
  const lv = TD.buildLevel(idx);
  if (lv.build) return null;
  const sim = new TD.Sim(lv);
  sim.autoDepart = true;   // 测试脚本代替玩家排发车进路
  sim.paused = false;
  sim.speedMul = 1;

  const maxSim = opts.maxSim || 900;
  let step = 0.1;              // 每次推进的仿真秒数
  let playerEvery = 0.4;       // 玩家反应间隔
  let acc = 0;
  let log = [];
  let maxWait = 0;
  let routesMade = 0, denies = 0;

  const t0 = Date.now();
  while (sim.state === 'running' && sim.t < maxSim) {
    sim.update(step / 1);      // speedMul=1 → step 仿真秒
    acc += step;

    if (acc >= playerEvery) {
      acc = 0;
      // 简易调度员：按到点时间优先放行
      const waiters = sim.trains.filter(t => {
        if (t.st === 'hold') return true;
        if (t.st === 'lane') return sim.lanes[t.lane].list[0] === t;
        return false;
      });
      waiters.sort((a, b) => {
        const ma = sim.currentMove(a), mb = sim.currentMove(b);
        return (ma ? ma.due : 0) - (mb ? mb.due : 0);
      });
      for (const t of waiters) {
        const mv = sim.currentMove(t);
        if (!mv || mv.kind !== 'stop') continue;
        const st = lv.stMap[mv.st];
        let tried = [];
        if (mv.thru) tried = [0];
        else {
          tried = [mv.plat];
          // 图定股道占着、或者正赶上设备故障 → 立即改停其它可达股道
          const occ = sim.occupant(mv.st, mv.plat);
          const late = sim.clock - mv.due;
          const closed = sim.closureOf(mv.st, mv.plat);
          if (closed || (occ && late > 25)) {
            const reach = (lv.reach[t.from] || {})[mv.st] || [];
            for (const p of reach) if (p !== 0 && p !== mv.plat) tried.push(p);
          }
        }
        let ok = false;
        for (const p of tried) {
          const r = sim.routeTo(t, mv.st, p);
          if (r.ok) { ok = true; routesMade++; break; }
          else denies++;
        }
        if (!ok && waitsOf(t) > 400) log.push(`  长时间无法放行 ${t.name} → P${mv.plat}：${sim.routeTo(t, mv.st, mv.plat).msg}`);
      }
      // 统计最长等待
      for (const t of sim.trains) {
        if (t.st === 'hold' || t.st === 'lane') maxWait = Math.max(maxWait, t.waitT);
      }
      if (sim.trains.filter(t => t.st !== 'done').length === 0 && sim.pending.length === 0) break;
    }
  }
  function waitsOf(t) { return t.waitT; }

  const dur = ((Date.now() - t0) / 1000).toFixed(2);
  const done = sim.trains.filter(t => t.st === 'done').length;
  console.log(`\n=== L${lv.idx} ${lv.name} ===`);
  console.log(`  状态 ${sim.state}  仿真 ${sim.t.toFixed(0)}s (计算 ${dur}s)`);
  console.log(`  收益 ${sim.money}  准点 ${sim.onTime}  晚点 ${sim.lateCount}  改站台 ${sim.altCount}  失误 ${sim.strikes}`);
  console.log(`  设备故障 ${sim.incidentCount} 起  抢修 ${sim.repairCount} 次  故障支出 ${sim.repairSpent}`);
  console.log(`  已完成 ${done}/${sim.trains.length}  投入 ${routesMade} 次  拒绝 ${denies} 次  最长等待 ${maxWait.toFixed(0)}s`);
  if (log.length) console.log(log.slice(0, 6).join('\n'));

  // 卡死检查
  const stuck = sim.trains.filter(t => t.st === 'hold' || t.st === 'blocked' || t.st === 'lane');
  if (sim.state === 'running') {
    console.log('  ⚠ 未结束。仍在途：');
    stuck.slice(0, 8).forEach(t => {
      const mv = sim.currentMove(t);
      console.log(`     ${t.name} st=${t.st} mi=${t.mi} mv=${mv && mv.kind} from=${mv && mv.from} s=${t.s.toFixed(0)}/${t.corridor.len.toFixed(0)} wait=${t.waitT.toFixed(0)}`);
    });
  }
  return sim;
}

const which = process.argv[2] === undefined ? Array.from({length: TD.LEVELS.length}, (_, i) => i) : [Number(process.argv[2])];
for (const i of which) playLevel(i);
