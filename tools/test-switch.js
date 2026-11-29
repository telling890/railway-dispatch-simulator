const {spawn}=require('child_process'),path=require('path'),os=require('os');
const EDGE='C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT=path.join(__dirname,'..');
const PORT=9490,sleep=ms=>new Promise(r=>setTimeout(r,ms));
let mid=0;
function rpc(ws,m,p){return new Promise((res,rej)=>{const i=++mid;const h=e=>{let x;try{x=JSON.parse(e.data)}catch(_){return}if(x.id!==i)return;ws.removeEventListener('message',h);x.error?rej(new Error(m)):res(x.result)};ws.addEventListener('message',h);ws.send(JSON.stringify({id:i,method:m,params:p||{}}));setTimeout(()=>rej(new Error('timeout '+m)),25000)})}
async function ev(ws,e){const r=await rpc(ws,'Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true,userGesture:true});
 if(r.exceptionDetails) throw new Error(((r.exceptionDetails.exception&&r.exceptionDetails.exception.description)||r.exceptionDetails.text).split('\n')[0]); return r.result.value}
async function click(ws,x,y){await rpc(ws,'Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'none'});await sleep(40);await rpc(ws,'Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await sleep(30);await rpc(ws,'Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await sleep(300)}
(async()=>{
const ch=spawn(EDGE,['--headless=new','--hide-scrollbars','--mute-audio','--window-size=1600,900','--remote-debugging-port='+PORT,'--user-data-dir='+path.join(os.tmpdir(),'fs-'+Date.now()),'--no-first-run','about:blank'],{stdio:'ignore'});
let ws=null; const fails=[]; const ok=(c,l,x)=>{console.log((c?'  ✓ ':'  ✗ ')+l+(x?'  '+x:''));if(!c)fails.push(l)};
try{
  let t=null;
  for(let i=0;i<60;i++){await sleep(300);try{const l=await (await fetch('http://127.0.0.1:'+PORT+'/json/list')).json();t=l.find(x=>x.type==='page');if(t)break}catch(e){}}
  ws=new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})});
  await rpc(ws,'Page.enable');await rpc(ws,'Runtime.enable');
  await rpc(ws,'Page.addScriptToEvaluateOnNewDocument',{source:`window.__errs=[];window.addEventListener('error',function(e){window.__errs.push(e.message)});`});
  await rpc(ws,'Emulation.setDeviceMetricsOverride',{width:1600,height:900,deviceScaleFactor:1,mobile:false});
  await rpc(ws,'Page.navigate',{url:'file:///'+ROOT.replace(/\\/g,'/')+'/index.html?level=4&intro=1'});
  await sleep(2200);
  await ev(ws,`document.getElementById('btnGo').click()`); await sleep(600);

  let st=JSON.parse(await ev(ws,`JSON.stringify({fields:(TD.App.lv.fields||[]).length, focus:TD.App.focus,
    tabs:document.querySelectorAll('.fs-tab').length, cam:Math.round(TD.App.renderer.cam.y),
    hasFn: typeof TD.App.setFocus})`));
  ok(st.fields===2 && st.tabs===2,'两个场 + 两个切换按钮',JSON.stringify(st));
  ok(st.hasFn==='function','setFocus 已挂到 App',st.hasFn);

  const before=st.cam;
  // 点第二个场
  const r=JSON.parse(await ev(ws,`(function(){var b=document.querySelectorAll('.fs-tab')[1];var r=b.getBoundingClientRect();
    return JSON.stringify({x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),txt:b.textContent});})()`));
  await click(ws, r.x, r.y);
  st=JSON.parse(await ev(ws,`JSON.stringify({focus:TD.App.focus, cam:Math.round(TD.App.renderer.cam.y),
    on:[].map.call(document.querySelectorAll('.fs-tab'),function(b){return b.classList.contains('on')})})`));
  ok(st.focus===1,'点击后切到第 2 个场（'+r.txt+'）',JSON.stringify(st));
  ok(st.cam!==before,'相机取景跟着变了','y '+before+' → '+st.cam);
  ok(st.on[1]===true && st.on[0]===false,'按钮高亮切换正确',JSON.stringify(st.on));

  // 键盘 ]
  await rpc(ws,'Input.dispatchKeyEvent',{type:'keyDown',key:']',text:']'});
  await rpc(ws,'Input.dispatchKeyEvent',{type:'keyUp',key:']'});
  await sleep(300);
  st=JSON.parse(await ev(ws,`JSON.stringify({focus:TD.App.focus})`));
  ok(st.focus===0,'] 键循环回第 1 个场',JSON.stringify(st));

  const shot=await rpc(ws,'Page.captureScreenshot',{format:'png'});
  require('fs').writeFileSync(path.join(ROOT,'shots/switch.png'),Buffer.from(shot.data,'base64'));
  const errs=await ev(ws,`JSON.stringify(window.__errs||[])`);
  ok(errs==='[]','无 JS 报错',errs);
} catch(e){console.log('ERR',e.message); fails.push('exception')}
finally{try{ws&&ws.close()}catch(e){};try{ch.kill()}catch(e){}}
console.log('\n'+(fails.length?'✗ 失败 '+fails.length+' 项: '+fails.join(' | '):'✓ 场切换通过'));
process.exitCode=fails.length?1:0;
})();
