const fs=require('fs'),vm=require('vm');
global.window=global;
for(const f of ['src/util.js','src/graph.js','src/levels.js','src/levels-more.js'])
  vm.runInThisContext(fs.readFileSync(f,'utf8'),{filename:f});
for(const id of ['kmn','km','l2']){
  const lv=TD.buildLevel(TD.LEVELS.findIndex(f=>f._idx>=0 && f().id===id));
  console.log('=== '+id+' ===');
  for(const st of lv.stations){
    console.log(`  站场 ${st.id}: platX=${st.platX} rectW=${st.rectW} 站台y=[${st.platforms.map(p=>p.y).join(',')}] 通过线y=${st.bypassY}`);
  }
}
