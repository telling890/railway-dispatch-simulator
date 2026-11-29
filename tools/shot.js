const {spawn}=require('child_process'),path=require('path'),fs=require('fs'),os=require('os');
const EDGE='C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT=path.join(__dirname,'..');
const PORT=9450,sleep=ms=>new Promise(r=>setTimeout(r,ms));
let mid=0;
function rpc(ws,m,p){return new Promise((res,rej)=>{const i=++mid;const h=e=>{let x;try{x=JSON.parse(e.data)}catch(_){return}if(x.id!==i)return;ws.removeEventListener('message',h);x.error?rej(new Error(m)):res(x.result)};ws.addEventListener('message',h);ws.send(JSON.stringify({id:i,method:m,params:p||{}}));setTimeout(()=>rej(new Error('timeout '+m)),25000)})}
async function ev(ws,e){const r=await rpc(ws,'Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true,userGesture:true});
 if(r.exceptionDetails) throw new Error(((r.exceptionDetails.exception&&r.exceptionDetails.exception.description)||r.exceptionDetails.text).split('\n')[0]); return r.result.value}
const LEVEL = process.argv[2] || '3';
const OUT = process.argv[3] || 'shots/before.png';
(async()=>{
const ch=spawn(EDGE,['--headless=new','--hide-scrollbars','--window-size=1600,900','--remote-debugging-port='+PORT,'--user-data-dir='+path.join(os.tmpdir(),'shot-'+Date.now()),'--no-first-run','about:blank'],{stdio:'ignore'});
let ws=null;
try{
  let t=null;
  for(let i=0;i<60;i++){await sleep(300);try{const l=await (await fetch('http://127.0.0.1:'+PORT+'/json/list')).json();t=l.find(x=>x.type==='page');if(t)break}catch(e){}}
  ws=new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})});
  await rpc(ws,'Page.enable');await rpc(ws,'Runtime.enable');
  await rpc(ws,'Emulation.setDeviceMetricsOverride',{width:1600,height:900,deviceScaleFactor:2,mobile:false});
  await rpc(ws,'Page.navigate',{url:'file:///'+ROOT.replace(/\\/g,'/')+'/index.html?level='+LEVEL+'&intro=1&auto=1'});
  await sleep(2200);
  await ev(ws,`(function(){var b=document.getElementById('btnGo'); if(b) b.click();})()`);
  await sleep(600);
  // 推进到有车停站
  await ev(ws,`(function(){var s=TD.App.sim;
    for(var i=0;i<400;i++){
      s.update(0.2);
      var q=s.trains.filter(function(x){return x.st==='hold'||(x.st==='lane'&&s.lanes[x.lane].list[0]===x);});
      for(var j=0;j<q.length;j++){var mv=s.currentMove(q[j]);if(!mv||mv.kind!=='stop')continue;
        var opts=[mv.thru?0:mv.plat];var rc=(s.lv.reach[q[j].lane]||{})[mv.st]||[];
        for(var k=0;k<rc.length;k++) if(rc[k]) opts.push(rc[k]);
        for(var p=0;p<opts.length;p++){ if(s.routeTo(q[j],mv.st,opts[p]).ok) break; }}
      if(s.trains.filter(function(x){return x.st==='dwell';}).length>=1) break;
    }
    TD.UI.update(s,1e12,true); return 1;})()`);
  await sleep(700);
  const r=await rpc(ws,'Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(ROOT,OUT),Buffer.from(r.data,'base64'));
  console.log('saved', OUT);
} catch(e){console.log('ERR',e.message)}
finally{try{ws&&ws.close()}catch(e){};try{ch.kill()}catch(e){}}
})();
