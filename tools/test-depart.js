const {spawn}=require('child_process'),path=require('path'),fs=require('fs'),os=require('os');
const EDGE='C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT=path.join(__dirname,'..');
const PORT=9480,sleep=ms=>new Promise(r=>setTimeout(r,ms));
let mid=0;
function rpc(ws,m,p){return new Promise((res,rej)=>{const i=++mid;const h=e=>{let x;try{x=JSON.parse(e.data)}catch(_){return}if(x.id!==i)return;ws.removeEventListener('message',h);x.error?rej(new Error(m)):res(x.result)};ws.addEventListener('message',h);ws.send(JSON.stringify({id:i,method:m,params:p||{}}));setTimeout(()=>rej(new Error('timeout '+m)),25000)})}
async function ev(ws,e){const r=await rpc(ws,'Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true,userGesture:true});
  if(r.exceptionDetails) throw new Error(((r.exceptionDetails.exception&&r.exceptionDetails.exception.description)||r.exceptionDetails.text).split('\n')[0]); return r.result.value}
async function click(ws,x,y){await rpc(ws,'Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'none'});await sleep(30);await rpc(ws,'Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await sleep(25);await rpc(ws,'Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await sleep(160)}
(async()=>{
const ch=spawn(EDGE,['--headless=new','--hide-scrollbars','--mute-audio','--window-size=1600,900','--remote-debugging-port='+PORT,'--user-data-dir='+path.join(os.tmpdir(),'dep-'+Date.now()),'--no-first-run','about:blank'],{stdio:'ignore'});
let ws=null; const fails=[]; const ok=(c,l,x)=>{console.log((c?'  ✓ ':'  ✗ ')+l+(x?'  '+x:''));if(!c)fails.push(l)};
try{
  let t=null;
  for(let i=0;i<60;i++){await sleep(300);try{const l=await (await fetch('http://127.0.0.1:'+PORT+'/json/list')).json();t=l.find(x=>x.type==='page');if(t)break}catch(e){}}
  ws=new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})});
  await rpc(ws,'Page.enable');await rpc(ws,'Runtime.enable');
  await rpc(ws,'Page.addScriptToEvaluateOnNewDocument',{source:`window.__errs=[];window.addEventListener('error',function(e){window.__errs.push(e.message)});`});
  await rpc(ws,'Emulation.setDeviceMetricsOverride',{width:1600,height:900,deviceScaleFactor:1,mobile:false});
  await rpc(ws,'Page.navigate',{url:'file:///'+ROOT.replace(/\\/g,'/')+'/index.html?level=1&intro=1'});
  await sleep(2200);
  await ev(ws,`document.getElementById('btnGo').click()`); await sleep(500);

  console.log('== 停站结束后应进入"待发车"（不会自动走） ==');
  let blocked=null;
  for(let i=0;i<40;i++){
    await ev(ws,`(function(){var s=TD.App.sim;for(var k=0;k<15;k++)s.update(0.2);
      var w=s.trains.filter(function(x){return x.st==='hold'||(x.st==='lane'&&s.lanes[x.lane].list[0]===x);});
      w.forEach(function(t){var mv=s.currentMove(t);if(mv&&mv.kind==='stop')s.routeTo(t,mv.st,mv.thru?0:mv.plat);});
      return 1;})()`);
    await sleep(120);
    blocked=await ev(ws,`(function(){var s=TD.App.sim;
      var b=s.trains.filter(function(x){return x.st==='blocked'&&x.needDepart;})[0];
      if(!b) return null;
      var ex=s.lv.exits[0], n=s.lv.g.nodes[ex.node];
      var p=TD.App.renderer.cam.toScreen(n.x,n.y);
      return JSON.stringify({name:b.name,ex:ex.id,x:Math.round(p.x),y:Math.round(p.y)});})()`);
    if(blocked) break;
  }
  ok(!!blocked,'停站结束后进入「待发车」', blocked||'无');
  if(!blocked) throw new Error('no blocked train');
  const bl=JSON.parse(blocked);

  console.log('== 点它所在的股道 → 排发车进路 ==');
  const pp = JSON.parse(await ev(ws, [
    '(function(){var s=TD.App.sim;',
    '  var t=s.trains.filter(function(x){return x.name===', JSON.stringify(bl.name), ';})[0];',
    '  var n=s.g.nodes[t.node], pl=s.lv.stMap[n.st].platsByNo[n.no];',
    '  var p=TD.App.renderer.cam.toScreen(pl.x,pl.y);',
    '  return JSON.stringify({x:Math.round(p.x),y:Math.round(p.y)});})()'
  ].join('')));
  await click(ws, pp.x, pp.y);
  const st=JSON.parse(await ev(ws,`(function(){var s=TD.App.sim;
    var t=s.trains.filter(function(x){return x.name==='${bl.name}';})[0];
    return JSON.stringify({state:t?t.st:'gone', need:t?!!t.needDepart:false});})()`));
  ok(st.state==='run'||st.state==='done','点出口后该车发车',JSON.stringify(st));

  console.log('== 时刻表 ==');
  await ev(ws,`document.getElementById('btnTt').click()`); await sleep(300);
  const tt=JSON.parse(await ev(ws,`JSON.stringify({vis:!document.getElementById('ttpanel').classList.contains('hidden'),
    rows:document.querySelectorAll('.tt-row').length, sub:document.getElementById('ttSub').textContent})`));
  ok(tt.vis && tt.rows>1,'时刻表面板打开且有车次',JSON.stringify(tt));
  const shot=await rpc(ws,'Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(ROOT,'shots/timetable.png'),Buffer.from(shot.data,'base64'));

  const errs=await ev(ws,`JSON.stringify(window.__errs||[])`);
  ok(errs==='[]','无 JS 报错',errs);
} catch(e){console.log('ERR',e.message); fails.push('exception')}
finally{try{ws&&ws.close()}catch(e){};try{ch.kill()}catch(e){}}
console.log('\n'+(fails.length?'✗ 失败 '+fails.length+' 项: '+fails.join(' | '):'✓ 发车进路 / 时刻表 通过'));
process.exitCode=fails.length?1:0;
})();
