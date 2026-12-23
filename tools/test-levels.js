/* 开发期自检：在 Node 里加载关卡并验证拓扑/寻路 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
global.window = global;
for (const f of ['src/util.js', 'src/graph.js', 'src/levels.js', 'src/levels-more.js', 'src/levels-cn.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
}

const TD = global.TD;
let bad = 0;
function fail(msg) { console.log('  ✗ ' + msg); bad++; }

for (let i = 0; i < TD.LEVELS.length; i++) {
  const lv = TD.buildLevel(i);
  if (lv.build) { console.log(`\n=== L${lv.idx} ${lv.name} (${lv.id}) — 自建关，跳过拓扑检查 ===`); continue; }
  console.log(`\n=== L${lv.idx} ${lv.name} (${lv.id}) ===`);
  console.log(`节点 ${Object.keys(lv.g.nodes).length}  区段 ${Object.keys(lv.g.edges).length}  列车 ${lv.trains.length}`);

  // 设备故障配置：站场/股道必须存在，时间/抢修费必须有效
  if (lv.incidents && lv.incidents.length) {
    const keys = new Set();
    lv.incidents.forEach(it => {
      const st = lv.stMap[it.st];
      if (!st) { fail(`故障 ${it.key} 指向未知站场 ${it.st}`); return; }
      it.plats.forEach(p => {
        if (p === 0) { if (!st.bypassNode) fail(`故障 ${it.key} 指向不存在的通过线`); }
        else if (!st.platsByNo[p]) fail(`故障 ${it.key} 指向 ${it.st} 不存在的 ${p} 股道`);
      });
      if (!(it.at >= 0)) fail(`故障 ${it.key} 发生时刻无效`);
      if (!(it.dur > 0)) fail(`故障 ${it.key} 持续时间无效`);
      if (!(it.cost >= 0)) fail(`故障 ${it.key} 抢修费用无效`);
      if (keys.has(it.key)) fail(`故障 key 重复：${it.key}`);
      keys.add(it.key);
    });
    console.log(`  设备故障 ${lv.incidents.length} 起：` + lv.incidents.map(it =>
      `${it.key}@${it.at}s+${it.dur}s ${it.st}[${it.plats.join(',')}] ¥${it.cost}`).join(' | '));
  }

  // 0) 几何守卫：不能有近乎竖直的连接（会让车厢"立起来"、看起来像断线）
  const steep = [];
  for (const id in lv.g.edges) {
    const pts = lv.g.edges[id].poly.pts;
    for (let k = 1; k < pts.length; k++) {
      const dx = Math.abs(pts[k].x - pts[k - 1].x), dy = Math.abs(pts[k].y - pts[k - 1].y);
      if (dy > 18 && dx < dy * 0.30) steep.push(`${id}(${Math.round(dx)}x${Math.round(dy)})`);
    }
  }
  if (steep.length) {
    fail(`L${lv.id} 有 ${steep.length} 处近乎竖直的连接: ${steep.slice(0, 3).join(', ')}`);
  }

  // 1) 每列车每一段都能寻路
  lv.trains.forEach(t => {
    let cur = lv.inbounds.find(b => b.id === t.from).node;
    t.stops.forEach(s => {
      if (!lv.g.path(cur, s.node)) { console.log(`  ✗ ${t.name} 无法 ${cur}→${s.node}`); bad++; }
      cur = s.node;
    });
    if (!lv.exitFor(cur)) { console.log(`  ✗ ${t.name} 无法离开 ${cur}`); bad++; }
  });

  // 2) 站台可达性
  Object.keys(lv.reach).forEach(ib => {
    console.log(`  入口 ${ib}: ` + Object.keys(lv.reach[ib]).map(st => `${st}[${lv.reach[ib][st].join(',')}]`).join(' '));
  });

  // 3) 进路长度（每个入口 → 其可达站台）
  lv.inbounds.forEach(ib => {
    const st0 = lv.stations[0];
    const nos = (lv.reach[ib.id] || {})[st0.id] || [];
    const parts = nos.map(no => {
      const node = no === 0 ? st0.bypassNode : st0.platsByNo[no].node;
      if (!node) return `${no}:?`;
      const seq = lv.g.path(ib.node, node);
      if (!seq) { console.log(`  ✗ ${ib.id} 无进路 → P${no}`); bad++; return `${no}:?`; }
      return `${no === 0 ? 'T' : 'P' + no}:${lv.g.seqLen(seq).toFixed(0)}`;
    });
    console.log(`  进路 ${ib.id}: ` + parts.join('  '));
  });

  // 4) 时刻表
  const c0 = lv.clock0;
  const t0 = lv.trains[0];
  console.log(`  首车 ${t0.name}: 生成 +${t0.at}s, 到点 ${fmt(t0.stops[0].due - c0)}s (+${(t0.stops[0].due - c0 - t0.at)}s 预算)`);
  const last = lv.trains[lv.trains.length - 1];
  console.log(`  末车 ${last.name}: 生成 +${last.at}s, 到点 ${(last.stops[last.stops.length - 1].due - c0).toFixed(0)}s`);
}

function fmt(s) { return s.toFixed(0) + ':' + ('0' + Math.round(s % 60)).slice(-2); }

console.log(bad === 0 ? '\n✓ 拓扑自检通过' : `\n✗ ${bad} 处问题`);
process.exit(bad === 0 ? 0 : 1);
