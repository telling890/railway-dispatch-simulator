/* 设备故障 / 紧急抢修：发生、封锁、自动改停、抢修、自然恢复 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
global.window = global;
for (const f of ['src/util.js', 'src/graph.js', 'src/levels.js', 'src/levels-more.js', 'src/levels-cn.js', 'src/sim.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
}
const TD = global.TD;

let bad = 0;
const ok = (cond, label, detail) => {
  console.log((cond ? '  ✓ ' : '  ✗ ') + label + (detail ? '  ' + detail : ''));
  if (!cond) bad++;
};

function stepTo(sim, target) {
  let guard = 0;
  while (sim.state === 'running' && sim.t < target && guard++ < 20000) sim.update(0.1);
}

/* 1) 配置自检：有故障的关卡必须引用真实的站场 / 股道 */
console.log('== 故障配置 ==');
for (let i = 0; i < TD.LEVELS.length; i++) {
  const lv = TD.buildLevel(i);
  if (!lv.incidents || !lv.incidents.length) continue;
  const sim = new TD.Sim(lv);
  ok(sim.incidents.length === lv.incidents.length && sim.incidents.every(it => it.state === 'pending'),
    `${lv.name} 载入 ${lv.incidents.length} 起故障，初始均为待发生`);
}

/* 2) 预警 → 发生 → 封锁进路 → 抢修 → 恢复 */
console.log('\n== 北京站：故障封锁与抢修 ==');
{
  const lv = TD.buildLevel(5);
  const sim = new TD.Sim(lv);
  sim.paused = false;
  sim.speedMul = 1;
  sim.autoDepart = true;

  stepTo(sim, 43.2);
  const upcoming = sim.upcomingIncidents().map(it => it.key);
  ok(upcoming.indexOf('bj-2') >= 0, '故障前 8 秒进入预警', JSON.stringify(upcoming));

  stepTo(sim, 50.3);
  const inc = sim.closureOf('bj', 2);
  ok(!!inc && inc.key === 'bj-2', '故障开始后 2 股道被封锁');

  let tr = null;
  for (const t of sim.trains) {
    if (t.st !== 'lane' && t.st !== 'hold') continue;
    const mv = sim.currentMove(t);
    if (mv && mv.kind === 'stop' && mv.st === 'bj' && mv.plat === 2) { tr = t; break; }
  }
  ok(!!tr, '找到一列计划进 2 股道的等待列车', tr ? tr.name : '');
  if (tr) {
    // 测试用：把目标车放到入口队列最前
    const lane = sim.lanes[tr.lane];
    const at = lane.list.indexOf(tr);
    if (at >= 0) { lane.list.splice(at, 1); lane.list.unshift(tr); }
    const r1 = sim.routeTo(tr, 'bj', 2);
    ok(!r1.ok && /故障/.test(r1.msg), '封锁期间无法排向 2 股道', r1.msg);

    sim.money = 0;
    const r2 = sim.repairIncident('bj-2');
    ok(!r2.ok, '收益不足时不能抢修', r2.msg);

    sim.money = 1000;
    const r3 = sim.repairIncident('bj-2');
    ok(r3.ok && sim.money === 1000 - inc.cost, '付费抢修立即恢复并扣款', '¥' + sim.money);
    ok(!sim.closureOf('bj', 2), '抢修后 2 股道解除封锁');

    const r4 = sim.routeTo(tr, 'bj', 2);
    ok(r4.ok, '解除封锁后可以正常排向 2 股道', r4.msg);
  }
}

/* 3) 买了「自动进站」+「被占时改停」时，故障也要能自动改停 */
console.log('\n== 自动改停兜底 ==');
{
  const lv = TD.buildLevel(5);
  const targetPlan = lv.trains.find(t => t.at === 50 && t.stops[0].st === 'bj' && t.stops[0].plat === 2);
  const sim = new TD.Sim(lv);
  sim.paused = false;
  sim.speedMul = 1;
  sim.autoDepart = true;
  for (const no of [1, 2, 3, 4, 5, 6]) sim.addRule('bj', no, 'route');
  sim.addRule('bj', -1, 'alt');
  sim.addRule('bj', -1, 'dep');
  stepTo(sim, 96);
  const tr = targetPlan && sim.trains.find(t => t.name === targetPlan.name);
  ok(!!tr && !!tr.arrived && tr.arrived.kind === 'alt',
    '图定股道故障时，自动进路会改停其它股道',
    tr && tr.arrived ? tr.arrived.tag : '未到达');
  ok(sim.altCount >= 1, '改停计入统计');
}

/* 4) 预警、自然恢复；不改线路故障配置 */
console.log('\n== 自然恢复（不抢修） ==');
{
  const lv = TD.buildLevel(5);
  lv.incidents = [{
    key: 'test-expire', at: 10, dur: 4, st: 'bj', plats: [1],
    title: '测试故障', desc: '', cost: 50, lead: 6
  }];
  const sim = new TD.Sim(lv);
  sim.paused = false;
  sim.autoDepart = true;
  stepTo(sim, 5.0);
  ok(sim.upcomingIncidents().some(it => it.key === 'test-expire'), '提前 6 秒出现预警');
  stepTo(sim, 10.2);
  ok(!!sim.closureOf('bj', 1), '到时进入封锁');
  stepTo(sim, 14.2);
  ok(!sim.closureOf('bj', 1), '持续时间结束后自动恢复');
  const ev = (sim._ev || []).some(e => e.type === 'incidentEnd');
  ok(ev, '发出恢复事件');
}

/* 5) 通过线也能被封锁（配置/数据结构验证） */
console.log('\n== 通过线封锁 ==');
{
  const lv = TD.buildLevel(1);
  lv.incidents = [{
    key: 'test-thru', at: 0, dur: 30, st: 'kmn', plats: [0],
    title: '通过线信号机故障', desc: '', cost: 60, lead: 0
  }];
  const sim = new TD.Sim(lv);
  sim.paused = false;
  stepTo(sim, 0.2);
  ok(!!sim.closureOf('kmn', 0), '0 号股道 = 通过线封锁');
}

console.log(bad === 0 ? '\n✓ 设备故障测试通过' : `\n✗ ${bad} 项未通过`);
process.exitCode = bad === 0 ? 0 : 1;
