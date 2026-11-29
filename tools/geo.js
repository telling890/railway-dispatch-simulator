const fs=require('fs'),vm=require('vm'),path=require('path');
global.window=global;
for(const f of ['src/util.js','src/graph.js','src/levels.js','src/levels-more.js'])
  vm.runInThisContext(fs.readFileSync(f,'utf8'),{filename:f});
for(let i=0;i<TD.LEVELS.length;i++){
  const lv=TD.buildLevel(i);
  if(lv.build) continue;
  const bad=[], misalign=[];
  for(const id in lv.g.edges){
    const p=lv.g.edges[id].poly.pts;
    for(let k=1;k<p.length;k++){
      const dx=Math.abs(p[k].x-p[k-1].x), dy=Math.abs(p[k].y-p[k-1].y);
      if(dy>18 && dx<dy*0.30) bad.push(`${id} (${p[k-1].x},${p[k-1].y})->(${p[k].x},${p[k].y})`);
    }
  }
  for(const st of lv.stations){
    const ys=st.platforms.map(p=>p.y);
    const th=(lv.throats||[]).filter(t=>t.st===st.id);
    for(const t of th){
      const at=st.platforms.filter(p=>Math.abs(p.y-t.trunkY)<1);
      if(!at.length) misalign.push(`${t.p} trunkY=${t.trunkY} 无对齐站台 [${ys.join(',')}]`);
    }
  }
  console.log(`${String(i).padStart(2)} ${lv.id.padEnd(6)} 垂直连接:${bad.length?bad.length:'0'}  正线无对齐站台:${misalign.length?misalign.length:'0'}`);
  bad.slice(0,4).forEach(b=>console.log('      └ 垂直 ',b));
  misalign.slice(0,4).forEach(b=>console.log('      └ 错位 ',b));
}
