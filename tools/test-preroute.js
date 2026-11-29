/* 预排接车进路的端到端验证：选中未进站的车 → 点股道预排 → 接近区段自动兑现 → 不停车进站 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9470;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let mid = 0;
function rpc(ws, m, p) {
  return new Promise((res, rej) => {
    const i = ++mid;
    const h = e => {
      let x; try { x = JSON.parse(e.data); } catch (_) { return; }
      if (x.id !== i) return;
      ws.removeEventListener('message', h);
      x.error ? rej(new Error(m)) : res(x.result);
    };
    ws.addEventListener('message', h);
    ws.send(JSON.stringify({ id: i, method: m, params: p || {} }));
    setTimeout(() => rej(new Error('timeout ' + m)), 25000);
  });
}
async function ev(ws, e) {
  const r = await rpc(ws, 'Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text).split('\n')[0]);
  return r.result.value;
}
async function pump(ws, sec) {
  await ev(ws, `(function(sec){var sim=TD.App.sim,n=Math.round(sec/0.2);
    for(var i=0;i<n;i++){ if(!sim||sim.state!=='running') break; sim.update(0.2); }
    TD.UI.update(sim,1e12,true); return true;})(${sec})`);
  await sleep(120);
}
async function click(ws, x, y) {
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await sleep(30);
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(25);
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(150);
}

(async () => {
  const child = spawn(EDGE, ['--headless=new', '--hide-scrollbars', '--mute-audio', '--window-size=1600,900',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + path.join(ROOT, '.e2e-pre'),
    '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let ws = null;
  const fails = [];
  const ok = (c, l, x) => { console.log((c ? '  ✓ ' : '  ✗ ') + l + (x ? '  ' + x : '')); if (!c) fails.push(l); };
  try {
    let t = null;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try { const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json(); t = l.find(x => x.type === 'page'); if (t) break; } catch (e) {}
    }
    ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
    await rpc(ws, 'Page.enable'); await rpc(ws, 'Runtime.enable');
    await rpc(ws, 'Page.addScriptToEvaluateOnNewDocument', { source: `window.__errs=[];window.addEventListener('error',function(e){window.__errs.push(e.message)});` });
    await rpc(ws, 'Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await rpc(ws, 'Page.navigate', { url: 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html?level=1&intro=1' });
    await sleep(2200);
    await ev(ws, `document.getElementById('btnGo').click(); TD.App.TEST_AUTO_DEPART = true`);
    await sleep(500);

    console.log('== 让第二列车还在接近区段外（未到信号）==');
    let target = null;
    for (let i = 0; i < 40; i++) {
      await pump(ws, 2);
      target = await ev(ws, `(function(){
        var s=TD.App.sim;
        var arr=s.trains.filter(function(x){return x.st==='lane';});
        for(var i=0;i<arr.length;i++){          // 任何还没到信号的车
          var t=arr[i], mv=s.currentMove(t);
          if(!mv||mv.kind!=='stop') continue;
          var d=s.lanes[t.lane].sigS - t.s;
          if(d>420){ 
            var st=s.lv.stMap[mv.st], pl=st.platsByNo[mv.thru?0:mv.plat];
            var p=TD.App.renderer.cam.toScreen(pl.x,pl.y);
            return JSON.stringify({uid:t.uid,name:t.name,d:Math.round(d),plat:mv.plat,
              st:mv.st,px:Math.round(p.x),py:Math.round(p.y)});
          }
        }
        return null;})()`);
      if (target) break;
      // 顺手把队首放行，好让后面的车往前挪
      await ev(ws, `(function(){var s=TD.App.sim;
        var f=s.trains.filter(function(x){return x.st==='lane'&&s.lanes[x.lane].list[0]===x;})[0];
        if(f){var mv=s.currentMove(f); if(mv&&mv.kind==='stop'){ s.routeTo(f,mv.st,mv.thru?0:mv.plat); }}
        return 1;})()`);
    }
    ok(!!target, '找到一辆还在接近区段的车', target || '无');
    if (!target) throw new Error('no target');
    const tg = JSON.parse(target);

    console.log('== 选中它，点股道 → 应变成预排 ==');
    await ev(ws, `(function(){var s=TD.App.sim;
      var t=s.trains.filter(function(x){return x.uid===${tg.uid};})[0];
      s.sel=t; TD.UI.update(s,1e12,true); return 1;})()`);
    await click(ws, tg.px, tg.py);
    let st = JSON.parse(await ev(ws, `(function(){var s=TD.App.sim;
      var t=s.trains.filter(function(x){return x.uid===${tg.uid};})[0];
      return JSON.stringify({pre:!!t.pre, preSt:t.pre&&t.pre.st, prePlat:t.pre&&t.pre.plat, state:t.st, sel:!!s.sel});})()`));
    ok(st.pre === true, '点股道后该车进入"已预排"状态', JSON.stringify(st));
    ok(st.sel === false, '预排后自动取消选中');

    const shot1 = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots/pre-route.png'), Buffer.from(shot1.data, 'base64'));

    console.log('== 推进到接近区段，应自动兑现、不停车 ==');
    let applied = null, stoppedLong = 0;
    for (let i = 0; i < 40; i++) {
      await pump(ws, 1.5);
      const r = JSON.parse(await ev(ws, `(function(){var s=TD.App.sim;
        var t=s.trains.filter(function(x){return x.uid===${tg.uid};})[0];
        // 继续放行别的队首，避免死等
        var f=s.trains.filter(function(x){return x.st==='lane'&&s.lanes[x.lane].list[0]===x&&x!==t;})[0];
        if(f){var mv=s.currentMove(f); if(mv&&mv.kind==='stop'){ s.routeTo(f,mv.st,mv.thru?0:mv.plat); }}
        return JSON.stringify({preCount:s.preCount, pre:!!t.pre, state:t?t.st:'gone', wait:t?+t.waitT.toFixed(1):-1});})()`));
      if (r.state === 'run' || r.state === 'dwell' || r.state === 'done') { applied = r; break; }
      if (r.state === 'hold' && r.wait > 1.5) stoppedLong++;
    }
    ok(!!applied && applied.preCount > 0, '预排被自动兑现（进路自动排出）', JSON.stringify(applied));
    ok(stoppedLong === 0, '列车没有在信号前长时间停车', '停车帧数 ' + stoppedLong);

    console.log('== 预排校验：不可达股道会被拒绝 ==');
    st = JSON.parse(await ev(ws, `(function(){
      var s=TD.App.sim, st0=s.lv.stations[0];
      var arr=s.trains.filter(function(x){return x.st==='lane'||x.st==='hold';});
      var t=arr[arr.length-1];
      if(!t) return JSON.stringify({skip:true});
      var bad=s.preRoute(t, st0.id, 99);
      var good=s.preRoute(t, st0.id, st0.platforms[0].no);
      return JSON.stringify({badOk:bad.ok, goodOk:good.ok, pre:!!t.pre});})()`));
    ok(st.skip === true || (st.badOk === false && st.goodOk === true), '预排会校验股道（不可达拒绝、可达接受）', JSON.stringify(st));

    const errs = await ev(ws, `JSON.stringify(window.__errs||[])`);
    ok(errs === '[]', '无 JS 报错', errs);
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
  }
  console.log('\n' + (fails.length ? '✗ 失败 ' + fails.length + ' 项: ' + fails.join(' | ') : '✓ 预排进路全部通过'));
  process.exitCode = fails.length ? 1 : 0;
})();
