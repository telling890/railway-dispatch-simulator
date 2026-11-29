/* 实时（不 pump）走一遍教程与关卡，定位"卡住"的位置 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9370;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let mid = 0;

function rpc(ws, method, params) {
  return new Promise((resolve, reject) => {
    const id = ++mid;
    const onMsg = ev => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id !== id) return;
      ws.removeEventListener('message', onMsg);
      if (m.error) reject(new Error(method)); else resolve(m.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => reject(new Error('timeout ' + method)), 25000);
  });
}
async function ev(ws, expr) {
  const r = await rpc(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw new Error('JS: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result.value;
}
async function click(ws, x, y) {
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await sleep(30);
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(25);
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(120);
}

(async () => {
  const child = spawn(EDGE, [
    '--headless=new', '--hide-scrollbars', '--mute-audio', '--window-size=1600,900',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + path.join(ROOT, '.e2e-live'),
    '--no-first-run', '--no-default-browser-check', 'about:blank'
  ], { stdio: 'ignore' });
  let ws = null;
  try {
    let t = null;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try {
        const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        t = l.find(x => x.type === 'page'); if (t) break;
      } catch (e) {}
    }
    ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
    await rpc(ws, 'Page.enable'); await rpc(ws, 'Runtime.enable');
    await rpc(ws, 'Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await rpc(ws,'Page.setWebLifecycleState',{state:'active'}).catch(()=>{});
    await rpc(ws, 'Page.navigate', { url: 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html' });
    await sleep(1500);
    await rpc(ws,'Page.setWebLifecycleState',{state:'active'}).catch(()=>{});
    await rpc(ws,'Emulation.setFocusEmulationEnabled',{enabled:true}).catch(()=>{});

    const log = (s) => console.log('  ' + s);
    console.log('== 真实时间：进入教程 ==');
    await ev(ws, `document.getElementById('btnStart').click()`); await sleep(300);
    await ev(ws, `document.querySelectorAll('.lcard')[0].click()`); await sleep(350);
    await ev(ws, `document.getElementById('btnGo').click()`); await sleep(500);
    log('t=' + await ev(ws, `+TD.App.sim.t.toFixed(1)`) + ' idx=' + await ev(ws, `TD.Tutorial.idx`)
      + ' paused=' + await ev(ws, `TD.App.sim.paused`));

    // 点"开始"
    await ev(ws, `document.getElementById('tutBtn').click()`); await sleep(400);
    log('点击开始后: idx=' + await ev(ws, `TD.Tutorial.idx`) + ' paused=' + await ev(ws, `TD.App.sim.paused`));

    console.log('== 等待列车（真实时间，最多 25 秒）==');
    let ok2 = false;
    for (let i = 1; i <= 25; i++) {
      await sleep(1000);
      const st = await ev(ws, `(function(){var s=TD.App.sim,f=TD.Tutorial.frontWaiter(s);
        return JSON.stringify({t:+s.t.toFixed(1),idx:TD.Tutorial.idx,
          front:f?f.name+'/w'+f.waitT.toFixed(2)+'/x'+s.posOf(f).x.toFixed(0):null});})()`);
      if (i % 4 === 0) log(i + 's ' + st);
      const idx = JSON.parse(st).idx;
      if (idx >= 2) { ok2 = true; log('→ 已进入第 3 步，用时 ' + i + 's'); break; }
    }
    if (!ok2) log('✗ 25 秒内没进入第 3 步');

    console.log('== 点站台放行 ==');
    const pt = await ev(ws, `(function(){var s=TD.App.sim,st=s.lv.stMap['demo'],pl=st.platsByNo[2];
      var p=TD.App.renderer.cam.toScreen(pl.x,pl.y);return {x:Math.round(p.x),y:Math.round(p.y)};})()`);
    await click(ws, pt.x, pt.y);
    await sleep(600);
    log('Com1001=' + await ev(ws, `(function(){var t=TD.App.sim.trains.filter(function(x){return x.name==='Com1001';})[0];return t?t.st:null})()`)
      + ' idx=' + await ev(ws, `TD.Tutorial.idx`));

    console.log('== 继续走完（真实时间 40 秒）==');
    for (let i = 0; i < 40; i++) {
      await sleep(1000);
      const st = JSON.parse(await ev(ws, `JSON.stringify({idx:TD.Tutorial.idx,active:TD.Tutorial.active,
        mode:(TD.Tutorial.steps[TD.Tutorial.idx]||{}).mode,
        dis:document.getElementById('tutBtn').disabled})`));
      if (!st.active) { log('引导结束 idx=' + st.idx); break; }
      if (st.mode === 'pause' && !st.dis) {
        await ev(ws, `document.getElementById('tutBtn').click()`);
        log('第 ' + (st.idx + 1) + ' 步 → 点击继续');
        await sleep(400);
      } else if (st.idx === 6) {
        const ready = await ev(ws, `(function(){var s=TD.App.sim,f=TD.Tutorial.frontWaiter(s);
          return !!(f&&f.name==='Com1002');})()`);
        if (ready) {
          const p1 = await ev(ws, `(function(){var s=TD.App.sim,st=s.lv.stMap['demo'],pl=st.platsByNo[1];
            var p=TD.App.renderer.cam.toScreen(pl.x,pl.y);return {x:Math.round(p.x),y:Math.round(p.y)};})()`);
          await click(ws, p1.x, p1.y);
          log('第 7 步 → 点 1 站台');
        } else {
          log('第 7 步：等 Com1002 到信号');
        }
      } else if (i % 5 === 0) {
        log('第 ' + (st.idx + 1) + ' 步进行中 (mode=' + st.mode + ')');
      }
    }
    await sleep(1500);
    log('结束状态: ' + await ev(ws, `JSON.stringify({active:TD.Tutorial.active, lv:TD.App.lv&&TD.App.lv.id, screen:TD.App.screen})`));

    const r = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', 'live-real.png'), Buffer.from(r.data, 'base64'));

    console.log('== 普通关卡：时间是否推进 ==');
    await ev(ws, `TD.App.sim.speedMul = 1`);
    const a = await ev(ws, `+TD.App.sim.t.toFixed(2)`);
    await sleep(3000);
    const b = await ev(ws, `+TD.App.sim.t.toFixed(2)`);
    log(`3 秒内推进 ${(b - a).toFixed(2)}s`);
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
  }
})();
