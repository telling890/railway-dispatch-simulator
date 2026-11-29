const {spawn}=require('child_process'),path=require('path'),fs=require('fs'),os=require('os');
const EDGE='C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT=path.join(__dirname,'..');
const PORT=9458,sleep=ms=>new Promise(r=>setTimeout(r,ms));
let mid=0;
function rpc(ws,m,p){return new Promise((res,rej)=>{const i=++mid;const h=e=>{let x;try{x=JSON.parse(e.data)}catch(_){return}if(x.id!==i)return;ws.removeEventListener('message',h);x.error?rej(new Error(m)):res(x.result)};ws.addEventListener('message',h);ws.send(JSON.stringify({id:i,method:m,params:p||{}}));setTimeout(()=>rej(new Error('timeout '+m)),25000)})}
async function ev(ws,e){const r=await rpc(ws,'Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true,userGesture:true});
 if(r.exceptionDetails) throw new Error(((r.exceptionDetails.exception&&r.exceptionDetails.exception.description)||r.exceptionDetails.text).split('\n')[0]); return r.result.value}
(async()=>{
const ch=spawn(EDGE,['--headless=new','--hide-scrollbars','--window-size=1600,900','--remote-debugging-port='+PORT,'--user-data-dir='+path.join(os.tmpdir(),'dg2-'+Date.now()),'--no-first-run','about:blank'],{stdio:'ignore'});
let ws=null;
try{
  let t=null;
  for(let i=0;i<60;i++){await sleep(300);try{const l=await (await fetch('http://127.0.0.1:'+PORT+'/json/list')).json();t=l.find(x=>x.type==='page');if(t)break}catch(e){}}
  ws=new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})});
  await rpc(ws,'Page.enable');await rpc(ws,'Runtime.enable');
  await rpc(ws,'Emulation.setDeviceMetricsOverride',{width:1600,height:900,deviceScaleFactor:2,mobile:false});
  await rpc(ws,'Page.navigate',{url:'file:///'+ROOT.replace(/\\/g,'/')+'/index.html?level=3&intro=1&auto=1'});
  await sleep(2200);
  await ev(ws,`document.getElementById('btnGo').click()`); await sleep(500);
  // 推进，直到找到一辆正走在斜线上的车
  const found = await ev(ws,`(function(){var s=TD.App.sim, hit=null;
    for(var i=0;i<900;i++){
      s.update(0.15);
      var q=s.trains.filter(function(x){return x.st==='hold'||(x.st==='lane'&&s.lanes[x.lane].list[0]===x);});
      for(var j=0;j<q.length;j++){var mv=s.currentMove(q[j]);if(!mv||mv.kind!=='stop')continue;
        var opts=[mv.thru?0:mv.plat];var rc=(s.lv.reach[q[j].lane]||{})[mv.st]||[];
        for(var k=0;k<rc.length;k++) if(rc[k]) opts.push(rc[k]);
        for(var p=0;p<opts.length;p++){ if(s.routeTo(q[j],mv.st,opts[p]).ok) break; }}
      for(var m=0;m<s.trains.length;m++){
        var tr=s.trains[m]; if(tr.st!=='run') continue;
        var pp=s.posOf(tr); var deg=Math.abs(pp.ang*180/Math.PI);
        if(deg>18 && deg<72){ hit={x:pp.x,y:pp.y,name:tr.name,deg:+deg.toFixed(0)}; break; }
      }
      if(hit) break;
    }
    if(!hit) return 'none';
    TD.App.renderer.cam.x = hit.x; TD.App.renderer.cam.y = hit.y;
    TD.App.renderer.cam.scale = Math.min(2.4, TD.App.renderer.cam.fitScale*2.6);
    TD.UI.update(s,1e12,true);
    return JSON.stringify(hit);
  })()`);
  console.log('斜线上的车:', found);
  await sleep(600);
  const r=await rpc(ws,'Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(ROOT,'shots/diag.png'),Buffer.from(r.data,'base64'));
  console.log('saved shots/diag.png');
} catch(e){console.log('ERR',e.message)}
finally{try{ws&&ws.close()}catch(e){};try{ch.kill()}catch(e){}}
})();
