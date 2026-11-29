/* 教程端到端测试：走完 9 步引导
   —— 无头浏览器 rAF 被限流，这里用同步 pump 推进仿真 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9336;
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let msgId = 0;
function rpc(ws, method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const onMsg = ev => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id !== id) return;
      ws.removeEventListener('message', onMsg);
      if (m.error) reject(new Error(method + ' ' + JSON.stringify(m.error))); else resolve(m.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => reject(new Error('timeout ' + method)), 25000);
  });
}
async function ev(ws, expr) {
  const r = await rpc(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw new Error('JS: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
}
async function click(ws, x, y) {
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await sleep(30);
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(25);
  await rpc(ws, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(150);
}
/** 同步推进仿真 + 驱动引导 */
async function pump(ws, sec) {
  await ev(ws, `(function(sec){
    var sim = TD.App.sim, n = Math.round(sec / 0.2);
    for (var i = 0; i < n; i++) {
      if (sim.state !== 'running') break;
      sim.update(0.2);
      if (TD.Tutorial.active) TD.Tutorial.update(sim);
    }
    return true;
  })(${sec})`);
  await sleep(900);
}
/** 反复 pump 直到引导步数 >= target（或超时） */
async function untilStep(ws, target, maxSec) {
  let spent = 0;
  while (spent < maxSec) {
    const idx = await ev(ws, `TD.Tutorial.idx`);
    if (idx >= target || !(await ev(ws, `TD.Tutorial.active`))) return idx;
    await pump(ws, 2.5);
    spent += 2.5;
  }
  return await ev(ws, `TD.Tutorial.idx`);
}

async function main() {
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--window-size=1600,900', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(ROOT, '.e2e-profile'), '--no-first-run',
    '--no-default-browser-check', 'about:blank'
  ], { stdio: 'ignore' });

  let ws = null;
  const fails = [];
  const ok = (c, label, extra) => {
    console.log((c ? '  ✓ ' : '  ✗ ') + label + (extra ? '  ' + extra : ''));
    if (!c) fails.push(label);
  };
  const shot = async (name) => {
    const r = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', name + '.png'), Buffer.from(r.data, 'base64'));
  };

  try {
    let target = null;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try {
        const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        target = list.find(t => t.type === 'page');
        if (target) break;
      } catch (e) {}
    }
    if (!target) throw new Error('无法连接 DevTools');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });
    await rpc(ws, 'Page.enable');
    await rpc(ws, 'Runtime.enable');
    await rpc(ws, 'Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await rpc(ws, 'Page.navigate', { url: URL });
    await sleep(1600);

    console.log('== 1. 关卡列表 ==');
    const meta0 = await ev(ws, `({cards: document.querySelectorAll('.lcard').length,
      chapters: document.querySelectorAll('.chapter').length,
      tut: !!document.querySelector('.lcard.tut'),
      foot: document.getElementById('menuFoot').textContent,
      order: Array.from(document.querySelectorAll('.lcard .lt')).map(function(e){return e.textContent;})})`);
    await ev(ws, `document.getElementById('btnStart').click()`);
    await sleep(400);
    const meta = await ev(ws, `({cards: document.querySelectorAll('.lcard').length,
      chapters: document.querySelectorAll('.chapter').length,
      tut: !!document.querySelector('.lcard.tut'),
      foot: document.getElementById('menuFoot').textContent,
      names: Array.from(document.querySelectorAll('.lcard .lt')).map(function(e){return e.textContent;})})`);
    ok(meta.cards === 10, '10 个关卡', String(meta.cards));
    ok(meta.chapters >= 4, meta.chapters + ' 个章节分组', String(meta.chapters));
    ok(meta.tut, '教程卡片存在');
    ok(meta.names.join(',').indexOf('昆明南') >= 0 && meta.names.join(',').indexOf('昆明') >= 0,
      '含昆明系列站场', meta.names.join(' / '));
    console.log('    页脚:', meta.foot);
    await shot('ui-levels');

    console.log('== 2. 进入教程 ==');
    await ev(ws, `document.querySelectorAll('.lcard')[0].click()`);
    await sleep(350);
    let st = await ev(ws, `({name: document.getElementById('introName').textContent,
      btn: document.getElementById('btnGo').textContent.replace(/\\s/g,''), screen: TD.App.screen})`);
    ok(st.name.indexOf('调度入门') >= 0, '简介页是教程', st.name);
    ok(st.btn.indexOf('开始教程') >= 0, '按钮文案改为「开始教程」', st.btn);

    await ev(ws, `document.getElementById('btnGo').click(); TD.App.TEST_AUTO_DEPART = true`);
    await sleep(400);
    st = await ev(ws, `({active: TD.Tutorial.active, idx: TD.Tutorial.idx,
      paused: TD.App.sim.paused, vis: document.getElementById('tutCard').classList.contains('on'),
      prog: document.getElementById('tutProg').textContent})`);
    ok(st.active && st.vis, '引导卡片出现', JSON.stringify(st.prog));
    ok(st.paused, '第 1 步暂停仿真');
    await shot('tut-1');

    console.log('== 3. 第 2 步：等待列车 ==');
    await ev(ws, `document.getElementById('tutBtn').click()`);
    await sleep(300);
    st = await ev(ws, `({idx: TD.Tutorial.idx, paused: TD.App.sim.paused})`);
    ok(st.idx === 1 && !st.paused, '第 2 步：仿真运行', JSON.stringify(st));

    const idx2 = await untilStep(ws, 2, 40);
    ok(idx2 >= 2, '列车到信号机后自动进入第 3 步', 'idx=' + idx2);
    await shot('tut-2');

    console.log('== 4. 点站台放行 ==');
    const pt = await ev(ws, `(function(){
      var s=TD.App.sim, st=s.lv.stMap['demo'], pl=st.platsByNo[2];
      var p=TD.App.renderer.cam.toScreen(pl.x,pl.y);
      return {x:Math.round(p.x), y:Math.round(p.y)};})()`);
    await click(ws, pt.x, pt.y);
    const routed = await ev(ws, `(function(){
      var t=TD.App.sim.trains.filter(function(x){return x.name==='Com1001';})[0];
      return t ? t.st : null;})()`);
    ok(routed === 'run', '点击站台成功放行', routed);
    const idx3 = await untilStep(ws, 3, 12);
    ok(idx3 >= 3, '放行后引导前进到第 4 步', 'idx=' + idx3);

    console.log('== 5. 走完全部步骤 ==');
    let guard = 0;
    while (guard++ < 40) {
      st = await ev(ws, `({idx:TD.Tutorial.idx, active:TD.Tutorial.active,
        mode:(TD.Tutorial.steps[TD.Tutorial.idx]||{}).mode,
        disabled:document.getElementById('tutBtn').disabled})`);
      if (!st.active) break;
      if (st.mode === 'pause' && !st.disabled) {
        await ev(ws, `document.getElementById('tutBtn').click()`);
        await sleep(320);
        continue;
      }
      // 第 7 步（idx=6）：需要玩家为 Com1002 放行 —— 改停 1 站台
      if (st.idx === 6) {
        const ready = await ev(ws, `(function(){
          var s=TD.App.sim, f=TD.Tutorial.frontWaiter(s);
          return !!(f && f.name === 'Com1002');})()`);
        if (ready) {
          const p1 = await ev(ws, `(function(){
            var s=TD.App.sim, st=s.lv.stMap['demo'], pl=st.platsByNo[1];
            var p=TD.App.renderer.cam.toScreen(pl.x,pl.y);
            return {x:Math.round(p.x), y:Math.round(p.y)};})()`);
          await click(ws, p1.x, p1.y);
          await sleep(900);
          continue;
        }
      }
      await pump(ws, 3);
    }
    st = await ev(ws, `({idx:TD.Tutorial.idx, active:TD.Tutorial.active})`);
    ok(!st.active, '引导结束', '最后 idx=' + st.idx);
    await shot('tut-end');

    console.log('== 6. 结束后自动进入第一关 ==');
    await sleep(1600);
    st = await ev(ws, `({active:TD.Tutorial.active, level: TD.App.lv && TD.App.lv.id, screen: TD.App.screen})`);
    ok(st.level === 'kmn', '自动进入「昆明北」', JSON.stringify(st.level));
    await shot('tut-next');

    console.log('== 7. 跳过教程 ==');
    await ev(ws, `TD.App.levelIdx = 0; TD.App.sim = new TD.Sim(TD.LEVELS[0]());
      TD.App.lv = TD.App.sim.lv; TD.App.screen='playing';
      TD.Tutorial.start(TD.TUTORIAL_STEPS, function(){ window.__skipped = true; });`);
    await sleep(300);
    await ev(ws, `document.getElementById('tutSkip').click()`);
    await sleep(300);
    st = await ev(ws, `({active:TD.Tutorial.active, skipped: !!window.__skipped})`);
    ok(!st.active && st.skipped, '「跳过教程」生效', JSON.stringify(st));

  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
    await sleep(200);
  }

  console.log('\n' + (fails.length ? '✗ 失败 ' + fails.length + ' 项: ' + fails.join(' | ') : '✓ 教程端到端全部通过'));
  process.exitCode = fails.length ? 1 : 0;
}

main().catch(e => { console.error('异常:', e.message); process.exitCode = 1; });
