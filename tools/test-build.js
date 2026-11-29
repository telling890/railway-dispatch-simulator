/* 自建站场端到端：铺轨 → 建站台 → 校验 → 开工 → 跑起来 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9420;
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
  if (r.exceptionDetails) throw new Error('JS: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
}
async function pump(ws, sec) {
  await ev(ws, `(function(sec){var sim=TD.App.sim,n=Math.round(sec/0.2);
    for(var i=0;i<n;i++){ if(!sim||sim.state!=='running') break; sim.update(0.2); }
    return true;})(${sec})`);
  await sleep(150);
}

(async () => {
  const child = spawn(EDGE, [
    '--headless=new', '--hide-scrollbars', '--mute-audio', '--window-size=1600,900',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + path.join(ROOT, '.e2e-build'),
    '--no-first-run', 'about:blank'
  ], { stdio: 'ignore' });
  let ws = null;
  const fails = [];
  const ok = (c, l, x) => { console.log((c ? '  ✓ ' : '  ✗ ') + l + (x ? '  ' + x : '')); if (!c) fails.push(l); };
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
    await rpc(ws, 'Page.addScriptToEvaluateOnNewDocument', { source: `window.__errs=[];window.addEventListener('error',function(e){window.__errs.push(e.message)});` });
    await rpc(ws, 'Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await rpc(ws, 'Page.navigate', { url: 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html' });
    await sleep(1500);

    console.log('== 进入自建站场 ==');
    await ev(ws, `document.getElementById('btnStart').click()`); await sleep(250);
    const n = await ev(ws, `document.querySelectorAll('.lcard').length`);
    ok(n === 10, '10 个关卡（含自建）', String(n));
    await ev(ws, `document.querySelectorAll('.lcard')[${n - 1}].click()`); await sleep(500);
    let st = await ev(ws, `({active: TD.Build.active, screen: TD.App.screen,
      bar: !document.getElementById('buildbar').classList.contains('hidden'),
      money: TD.Build.money})`);
    ok(st.active && st.bar, '进入建造模式', JSON.stringify(st));

    console.log('== 校验：一开始不能开工 ==');
    st = await ev(ws, `JSON.stringify(TD.Build.validate())`);
    ok(JSON.parse(st).ok === false, '空站场不可开工', st);

    console.log('== 铺轨 ==');
    const laid = await ev(ws, `(function(){
      var B = TD.Build, log = [];
      function track(cx, cy){ B.tool='track'; B.apply(cx, cy); }
      // 入口1 (0,2) 向右到 (4,2)
      for (var x=1;x<=4;x++) track(x,2);
      // 下到 row4
      track(4,3); track(4,4);
      // 右侧长链到 (12,4)
      for (var x=5;x<=12;x++) track(x,4);
      // 入口2 (0,6) 向右到 (4,6)，再上接 (4,4)
      for (var x=1;x<=4;x++) track(x,6);
      track(4,5);
      return {cells: Object.keys(B.cells).length, money: B.money,
              exitOK: B.exitReachable()};
    })()`);
    ok(laid.exitOK, '轨道已连通出口', JSON.stringify(laid));

    console.log('== 建站台 ==');
    st = await ev(ws, `(function(){
      var B = TD.Build, res=[];
      [[2,2],[2,6],[8,4]].forEach(function(p){
        B.tool='plat'; B.apply(p[0], p[1]);
      });
      return JSON.stringify({plats: B.platforms().length, money: B.money,
        v: B.validate()});
    })()`);
    const sp = JSON.parse(st);
    ok(sp.plats === 3, '建成 3 个站台', JSON.stringify(sp));
    ok(sp.v.ok === true, '校验通过', JSON.stringify(sp.v));

    console.log('== 拆一条会断开的轨（应被拒绝）==');
    st = await ev(ws, `(function(){
      var B = TD.Build, before=Object.keys(B.cells).length;
      B.tool='erase'; B.apply(4,4);
      return JSON.stringify({before:before, after:Object.keys(B.cells).length, msg:B.msg});
    })()`);
    ok(JSON.parse(st).after === JSON.parse(st).before, '拆除会导致断线时被拒绝', st);

    const r0 = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', 'build.png'), Buffer.from(r0.data, 'base64'));

    console.log('== 开工 ==');
    await ev(ws, `document.getElementById('bbStart').click()`); await sleep(600);
    st = await ev(ws, `(function(){var s=TD.App.sim;
      return JSON.stringify({active:TD.Build.active, screen:TD.App.screen, lv:TD.App.lv&&TD.App.lv.id,
        trains:s? (s.trains.length + s.pending.length):-1, plats:TD.App.lv.stations[0].platforms.length,
        money:s?s.money:-1, targets:TD.App.lv.targets});})()`);
    const sb = JSON.parse(st);
    ok(!sb.active && sb.screen === 'playing', '开工后进入调度', st);
    ok(sb.plats === 3 && sb.trains === 14, '按自建站场生成了时刻表', st);
    ok(sb.money >= 0, '未花完的预算折算成启动资金', '¥' + sb.money);

    console.log('== 跑起来：列车能进站 ==');
    let arrived = false;
    for (let i = 0; i < 40; i++) {
      await pump(ws, 3);
      const r = await ev(ws, `(function(){
        var s=TD.App.sim;
        var ws=s.trains.filter(function(x){return x.st==='hold'||(x.st==='lane'&&s.lanes[x.lane].list[0]===x);});
        for(var i=0;i<ws.length;i++){var mv=s.currentMove(ws[i]);if(!mv||mv.kind!=='stop')continue;
          var opts=[mv.plat];var rc=(s.lv.reach[ws[i].lane]||{})[mv.st]||[];
          for(var k=0;k<rc.length;k++) if(rc[k]) opts.push(rc[k]);
          for(var q=0;q<opts.length;q++){ if(s.routeTo(ws[i],mv.st,opts[q]).ok) break; }}
        return s.arrivals;
      })()`);
      if (r > 0) { arrived = true; break; }
    }
    ok(arrived, '自建站场里的列车正常办结');

    const errs = await ev(ws, `JSON.stringify(window.__errs||[])`);
    ok(errs === '[]', '无 JS 报错', errs);

    const r = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', 'build-run.png'), Buffer.from(r.data, 'base64'));
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
  }
  console.log('\n' + (fails.length ? '✗ 失败 ' + fails.length + ' 项: ' + fails.join(' | ') : '✓ 自建站场全部通过'));
  process.exitCode = fails.length ? 1 : 0;
})();
