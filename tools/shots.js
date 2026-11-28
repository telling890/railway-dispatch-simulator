/* 批量截图：菜单 / 选关 / 简介 / 帮助 / 游戏 / 结算 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9334;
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
      if (m.error) reject(new Error(method)); else resolve(m.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => reject(new Error('timeout ' + method)), 20000);
  });
}
async function evalJS(ws, expr) {
  const r = await rpc(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result.value;
}
async function shot(ws, name) {
  const r = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(ROOT, 'shots', name + '.png'), Buffer.from(r.data, 'base64'));
  console.log('  ·', name);
}

async function main() {
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--window-size=1600,900', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(ROOT, '.e2e-profile'), '--no-first-run',
    '--no-default-browser-check', 'about:blank'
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
      } catch (e) {}
    }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });
    await rpc(ws, 'Page.enable');
    await rpc(ws, 'Runtime.enable');
    await rpc(ws, 'Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await rpc(ws, 'Page.navigate', { url: URL });
    await sleep(1500);

    await shot(ws, 'ui-menu');
    await evalJS(ws, `document.getElementById('btnStart').click()`);
    await sleep(400);
    await shot(ws, 'ui-levels');
    await evalJS(ws, `document.querySelectorAll('.lcard')[1].click()`);
    await sleep(400);
    await shot(ws, 'ui-intro');
    await evalJS(ws, `document.getElementById('btnHelp2') && document.getElementById('btnGo').click()`);
    await sleep(300);
    await evalJS(ws, `TD.App.sim.speedMul=25; for(var i=0;i<30;i++) TD.App.sim.update(0.25); TD.App.sim.speedMul=1;`);
    await sleep(500);
    await shot(ws, 'ui-play-l2');
    await evalJS(ws, `document.getElementById('btnHelp').click()`);
    await sleep(300);
    await shot(ws, 'ui-help');
    await evalJS(ws, `document.getElementById('btnHelpBack').click()`);
    await sleep(200);
    await evalJS(ws, `document.getElementById('btnMenu').click()`);
    await sleep(300);
    await shot(ws, 'ui-pause');
    await evalJS(ws, `(function(){TD.UI.hideScreens();TD.App.sim.state='won';TD.App.sim.money=9800;TD.App.sim.onTime=28;TD.App.sim.arrivals=18;TD.App.sim.lateCount=2;TD.App.sim.strikes=1;TD.UI.showResult(TD.App.sim, TD.App.metas[1]);})()`);
    await sleep(700);
    await shot(ws, 'ui-result');
    console.log('done');
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
