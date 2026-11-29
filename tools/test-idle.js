/* 挂机测试：玩家什么都不做，应当因列车滞留而失败 */
const fs=require('fs'),path=require('path'),vm=require('vm');
global.window=global;
for(const f of ['src/util.js','src/graph.js','src/levels.js', 'src/levels-more.js', 'src/levels-cn.js','src/sim.js'])
  vm.runInThisContext(fs.readFileSync(path.join(__dirname,'..',f),'utf8'),{filename:f});
const TD=global.TD;
for(let i=0;i<TD.LEVELS.length;i++){
  const lv=TD.buildLevel(i); if(lv.build){continue;} const sim=new TD.Sim(lv);
  sim.autoDepart = true;   // 测试脚本代替玩家排发车进路
  sim.paused=false; sim.speedMul=1;
  let guard=0;
  while(sim.state==='running' && sim.t<1400 && guard++<40000) sim.update(0.1);
  console.log(`L${lv.idx} 挂机 ${sim.t.toFixed(0)}s → ${sim.state} 失误=${sim.strikes} 收益=${sim.money}`);
}
