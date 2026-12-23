/* 设备故障 UI 端到端：预警条 → 故障卡 → 点击抢修 → 恢复 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9436;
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

(async () => {
  const child = spawn(EDGE, [
    '--headless=new', '--hide-scrollbars', '--mute-audio', '--window-size=1600,900',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + path.join(ROOT, '.e2e-incident'),
    '--no-first-run', 'about:blank'
  ], { stdio: 'ignore' });
  let ws = null;
  const fails = [];
  const ok = (cond, label, detail) => {
    console.log((cond ? '  ✓ ' : '  ✗ ') + label + (detail ? '  ' + detail : ''));
    if (!cond) fails.push(label);
  };
  try {
    let target = null;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try {
        const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        target = list.find(x => x.type === 'page');
        if (target) break;
      } catch (e) {}
    }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
    await rpc(ws, 'Page.enable');
    await rpc(ws, 'Runtime.enable');
    await rpc(ws, 'Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__errs=[];window.addEventListener('error',function(e){window.__errs.push(e.message)});`
    });
    await rpc(ws, 'Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await rpc(ws, 'Page.navigate', { url: 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html?level=5&auto=1' });
    let ready = false;
    for (let i = 0; i < 30 && !ready; i++) {
      await sleep(200);
      try { ready = await ev(ws, `TD.App.screen === 'playing' && TD.App.lv && TD.App.lv.name === '北京站咽喉'`); } catch (e) {}
    }
    ok(ready, '进入北京站咽喉');

    await ev(ws, `(function(){
      var s=TD.App.sim; s.paused=false;
      for (var i=0;i<300 && s.t<43.2 && s.state==='running'; i++) s.update(0.2);
      s.paused=true; TD.UI.update(s,1e12,true); return 1;
    })()`);
    await sleep(200);
    let st = await ev(ws, `JSON.stringify({
      warn: document.querySelectorAll('#incidentbar .ib-card.warn').length,
      active: document.querySelectorAll('#incidentbar .ib-card:not(.warn)').length,
      bar: !document.getElementById('incidentbar').classList.contains('hidden'),
      text: document.getElementById('incidentbar').innerText
    })`);
    let x = JSON.parse(st);
    ok(x.bar && x.warn === 1 && x.active === 0, '故障前出现预警条', x.text.replace(/\n/g, ' | '));

    await ev(ws, `(function(){
      var s=TD.App.sim; s.paused=false;
      for (var i=0;i<80 && s.t<55.2 && s.state==='running'; i++) s.update(0.2);
      s.paused=true; TD.UI.update(s,1e12,true); return 1;
    })()`);
    await sleep(200);
    st = await ev(ws, `JSON.stringify({
      active: TD.App.sim.activeIncidents().map(function(i){return i.key;}),
      closed: !!(TD.App.sim.closureOf('bj',2)),
      cards: document.querySelectorAll('#incidentbar .ib-card:not(.warn)').length,
      repair: document.querySelectorAll('#incidentbar .ib-repair').length,
      bar: !document.getElementById('incidentbar').classList.contains('hidden')
    })`);
    x = JSON.parse(st);
    ok(x.active.indexOf('bj-2') >= 0 && x.closed && x.cards === 1 && x.repair === 1, '故障发生并显示抢修按钮', st);

    const before = await ev(ws, `JSON.stringify({money: TD.App.sim.money, cost: TD.App.sim.findIncident('bj-2').cost})`);
    await ev(ws, `document.querySelector('#incidentbar .ib-repair').click(); TD.UI.update(TD.App.sim, 1e12, true);`);
    await sleep(200);
    st = await ev(ws, `JSON.stringify({
      state: TD.App.sim.findIncident('bj-2').state,
      closed: !!TD.App.sim.closureOf('bj', 2),
      money: TD.App.sim.money,
      repairCount: TD.App.sim.repairCount,
      bar: !document.getElementById('incidentbar').classList.contains('hidden')
    })`);
    x = JSON.parse(st);
    const b = JSON.parse(before);
    ok(x.state === 'done' && !x.closed && x.repairCount === 1, '点击抢修后故障恢复', st);
    ok(x.money === b.money - b.cost, '抢修费用从收益中扣除', b.money + ' → ' + x.money);
    ok(!x.bar, '故障卡消失');

    const errs = await ev(ws, `JSON.stringify(window.__errs)`);
    ok(JSON.parse(errs).length === 0, '无 JS 报错', errs);

    const shot = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', 'e2e-incident.png'), Buffer.from(shot.data, 'base64'));

    console.log('\n' + (fails.length ? '✗ 失败 ' + fails.length + ' 项: ' + fails.join(' | ') : '✓ 设备故障 UI 全部通过'));
    process.exitCode = fails.length ? 1 : 0;
  } catch (e) {
    console.error('异常:', e.message);
    process.exitCode = 1;
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
    await sleep(200);
  }
})();
