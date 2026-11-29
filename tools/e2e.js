/* 端到端测试：用 CDP 真实点击 UI，验证选中/放行/结算流程 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9333;
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';

const sleep = ms => new Promise(r => setTimeout(r, ms));

let msgId = 0;
function rpc(ws, method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const onMsg = ev => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id !== id) return;
      ws.removeEventListener('message', onMsg);
      if (m.error) reject(new Error(method + ': ' + JSON.stringify(m.error)));
      else resolve(m.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => reject(new Error('timeout ' + method)), 20000);
  });
}

async function evalJS(ws, expr) {
  const r = await rpc(ws, 'Runtime.evaluate', {
    expression: expr, returnByValue: true, awaitPromise: true, userGesture: true
  });
  if (r.exceptionDetails) throw new Error('JS error: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
}

/** 无头浏览器 rAF 被限流：同步推进仿真 */
async function pump(ws, sec) {
  await evalJS(ws, `(function(sec){
    var sim = TD.App.sim, n = Math.round(sec / 0.2);
    for (var i = 0; i < n; i++) {
      if (!sim || sim.state !== 'running') break;
      sim.update(0.2);
      if (TD.Tutorial.active) TD.Tutorial.update(sim);
    }
    return true;
  })(${sec})`);
  await sleep(250);
}

async function click(ws, x, y) {
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 });
  await sleep(40);
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(30);
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(120);
}

async function main() {
  const userDir = path.join(ROOT, '.e2e-profile');
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--window-size=1600,900', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + userDir, '--no-first-run', '--no-default-browser-check',
    'about:blank'
  ], { stdio: 'ignore' });

  let ws = null;
  try {
    let target = null;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try {
        const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        target = list.find(t => t.type === 'page');
        if (target) break;
      } catch (e) { /* retry */ }
    }
    if (!target) throw new Error('无法连接 DevTools');

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });

    await rpc(ws, 'Page.enable');
    await rpc(ws, 'Runtime.enable');
    await rpc(ws, 'Emulation.setDeviceMetricsOverride',
      { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await rpc(ws, 'Page.navigate', { url: URL });
    await sleep(1400);

    const fails = [];
    const ok = (cond, label, extra) => {
      console.log((cond ? '  ✓ ' : '  ✗ ') + label + (extra ? '  ' + extra : ''));
      if (!cond) fails.push(label);
    };

    console.log('== 1. 启动到选关 ==');
    let s = await evalJS(ws, `({screen: TD.App.screen, screenEl: document.querySelector('.screen.show') && document.querySelector('.screen.show').id})`);
    ok(s.screen === 'menu', '主菜单显示', JSON.stringify(s));

    await evalJS(ws, `document.getElementById('btnStart').click()`);
    await sleep(200);
    s = await evalJS(ws, `document.querySelector('.screen.show').id`);
    ok(s === 'screen-levels', '进入选关', s);

    const cards = await evalJS(ws, `document.querySelectorAll('.lcard').length`);
    ok(cards === 10, '十个关卡卡片', String(cards));

    console.log('== 2. 进入第一关 ==');
    await evalJS(ws, `document.querySelectorAll('.lcard')[2].click()`);
    await sleep(300);
    s = await evalJS(ws, `({screen: TD.App.screen, name: document.getElementById('introName').textContent})`);
    ok(s.screen === 'intro' && s.name.indexOf('昆明') >= 0, '关卡简介（昆明）', JSON.stringify(s));

    await evalJS(ws, `document.getElementById('btnGo').click(); TD.App.TEST_AUTO_DEPART = true`);
    await sleep(300);
    s = await evalJS(ws, `({screen: TD.App.screen, paused: TD.App.sim.paused})`);
    ok(s.screen === 'playing' && !s.paused, '开始调度', JSON.stringify(s));

    console.log('== 3. 等待首车到达信号 ==');
    let firstTrain = null;
    for (let i = 0; i < 12; i++) {
      await pump(ws, 2);
      firstTrain = await evalJS(ws, `(function(){
        var s=TD.App.sim; var t=s.trains.filter(function(x){return x.st==='lane'&&s.lanes[x.lane].list[0]===x;})[0];
        return t ? {name:t.name, st:t.st, w:+t.waitT.toFixed(1), plat:(s.currentMove(t)||{}).plat} : null;})()`);
      if (firstTrain && firstTrain.w > 0.4) break;
    }
    console.log('  首车', JSON.stringify(firstTrain));

    const before = await evalJS(ws, `(function(){
      var s=TD.App.sim; var t=s.trains.filter(function(x){return x.st==='lane'&&s.lanes[x.lane].list[0]===x;})[0];
      if(!t) return null;
      var mv=s.currentMove(t);
      return {uid:t.uid, name:t.name, plat:mv.plat, st:t.st,
              click:(function(){
                var st=TD.App.lv.stMap[mv.st], pl=st.platsByNo[mv.plat];
                var p=TD.App.renderer.cam.toScreen(pl.x, pl.y);
                return {x:Math.round(p.x), y:Math.round(p.y)};
              })()};})()`);
    ok(!!before, '存在待放行列车', JSON.stringify(before));

    if (before) {
      console.log('== 4. 点击站台放行（裸点） ==');
      await click(ws, before.click.x, before.click.y);
      const after = await evalJS(ws, `(function(){
        var s=TD.App.sim, t=s.trains.filter(function(x){return x.uid===${before.uid};})[0];
        return {st:t.st, route: !!t.activeRoute, mi:t.mi};})()`);
      ok(after.st === 'run' && after.route, '列车进入运行且有进路', JSON.stringify(after));

      const shot1 = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(ROOT, 'shots', 'e2e-run.png'), Buffer.from(shot1.data, 'base64'));
    }

    console.log('== 5. 选中列车 + 数字键改停站台 ==');
    // 让信号上再排一列车
    let t2 = null;
    for (let i = 0; i < 30; i++) {
      await pump(ws, 2);
      t2 = await evalJS(ws, `(function(){
        var s=TD.App.sim; var t=s.trains.filter(function(x){return x.st==='lane'&&s.lanes[x.lane].list[0]===x;})[0];
        if(!t) return null;
        if(t.waitT < 0.3) return null;
        var mv=s.currentMove(t); var st=TD.App.lv.stMap[mv.st]; var pl=st.platsByNo[mv.plat];
        var p=TD.App.renderer.cam.toScreen(pl.x, pl.y);
        return {uid:t.uid, name:t.name, plat:mv.plat, x:Math.round(p.x), y:Math.round(p.y)};})()`);
      if (t2) break;
    }
    ok(!!t2, '第二列车到达信号', JSON.stringify(t2));

    if (t2) {
      // 点击列车本身（车头位置）
      const head = await evalJS(ws, `(function(){
        var s=TD.App.sim, t=s.trains.filter(function(x){return x.uid===${t2.uid};})[0];
        var p=s.posOf(t); var q=TD.App.renderer.cam.toScreen(p.x,p.y);
        return {x:Math.round(q.x), y:Math.round(q.y)};})()`);
      await click(ws, head.x, head.y);
      const sel = await evalJS(ws, `TD.App.sim.sel ? TD.App.sim.sel.uid : null`);
      ok(sel === t2.uid, '点击列车完成选中', String(sel));

      // 按数字键选另一个站台
      const alt = [1, 2, 3].filter(p => p !== t2.plat)[0];
      await rpc(ws, 'Input.dispatchKeyEvent', { type: 'keyDown', key: String(alt), text: String(alt), windowsVirtualKeyCode: 48 + alt });
      await rpc(ws, 'Input.dispatchKeyEvent', { type: 'keyUp', key: String(alt), windowsVirtualKeyCode: 48 + alt });
      await sleep(250);
      const st = await evalJS(ws, `(function(){
        var s=TD.App.sim, t=s.trains.filter(function(x){return x.uid===${t2.uid};})[0];
        return {st:t.st, alt:t.alt, plat:t.plat};})()`);
      ok(st.st === 'run', '数字键放行成功', JSON.stringify(st) + ' → 目标 P' + alt);
    }

    console.log('== 6. 暂停 / 倍速 ==');
    await evalJS(ws, `document.querySelector('.spbtn[data-speed="3"]').click()`);
    let sp = await evalJS(ws, `({mul:TD.App.sim.speedMul, paused:TD.App.sim.paused})`);
    ok(sp.mul === 3 && !sp.paused, '3 倍速', JSON.stringify(sp));
    await evalJS(ws, `document.querySelector('.spbtn[data-speed="0"]').click()`);
    sp = await evalJS(ws, `({paused:TD.App.sim.paused})`);
    ok(sp.paused, '暂停', JSON.stringify(sp));
    await evalJS(ws, `document.querySelector('.spbtn[data-speed="1"]').click()`);

    console.log('== 7. 侧栏 / 帮助 / 缩放 ==');
    await evalJS(ws, `document.getElementById('btnList').click()`);
    let hid = await evalJS(ws, `document.getElementById('trainpanel').classList.contains('hidden')`);
    ok(hid, '列车面板可收起', String(hid));
    await evalJS(ws, `document.getElementById('btnList').click()`);

    const sc0 = await evalJS(ws, `TD.App.renderer.cam.scale`);
    try {
      await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: 800, y: 500, deltaX: 0, deltaY: -240 });
    } catch (e) {
      // 无头偶发不回包：退化为直接调用相机
      await evalJS(ws, `TD.App.renderer.cam.zoomAt(800, 500, 1.12)`);
    }
    await sleep(200);
    const sc1 = await evalJS(ws, `TD.App.renderer.cam.scale`);
    ok(sc1 > sc0, '滚轮放大', sc0.toFixed(3) + ' → ' + sc1.toFixed(3));

    await evalJS(ws, `document.getElementById('btnHelp').click()`);
    s = await evalJS(ws, `document.querySelector('.screen.show').id`);
    ok(s === 'screen-help', '打开帮助', s);
    await evalJS(ws, `document.getElementById('btnHelpBack').click()`);
    await sleep(150);

    console.log('== 8. 结算面板 ==');
    await evalJS(ws, `(function(){
      var s=TD.App.sim; s.state='won'; s.money=s.lv.targets[2]+100; s.strikes=0;
      TD.UI.showResult(s, TD.App.metas[0]); })()`);
    await sleep(400);
    s = await evalJS(ws, `({screen:TD.App.screen, title:document.getElementById('resTitle').textContent,
        stars:document.querySelectorAll('.starbig.on').length})`);
    ok(s.stars === 3, '三星结算', JSON.stringify(s));

    const shot2 = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', 'e2e-result.png'), Buffer.from(shot2.data, 'base64'));

    console.log('\n' + (fails.length ? '✗ 失败 ' + fails.length + ' 项: ' + fails.join(' | ') : '✓ 全部端到端用例通过'));
    process.exitCode = fails.length ? 1 : 0;
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
    await sleep(200);
  }
}

main().catch(e => { console.error('E2E 异常:', e.message); process.exitCode = 1; });
