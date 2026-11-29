/* 自动进路端到端测试：买规则 → 列车自动被放行 → 面板/标识 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9380;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let mid = 0;
function rpc(ws, method, params) {
  return new Promise((resolve, reject) => {
    const id = ++mid;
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
async function pump(ws, sec) {
  await ev(ws, `(function(sec){
    var sim=TD.App.sim, n=Math.round(sec/0.2);
    for(var i=0;i<n;i++){ if(!sim || sim.state!=='running') break; sim.update(0.2); }
    return true; })(${sec})`);
  await sleep(200);
}

(async () => {
  const child = spawn(EDGE, [
    '--headless=new', '--hide-scrollbars', '--mute-audio', '--window-size=1600,900',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + path.join(ROOT, '.e2e-auto'),
    '--no-first-run', 'about:blank'
  ], { stdio: 'ignore' });
  let ws = null;
  const fails = [];
  const ok = (c, label, extra) => {
    console.log((c ? '  ✓ ' : '  ✗ ') + label + (extra ? '  ' + extra : ''));
    if (!c) fails.push(label);
  };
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
    await rpc(ws, 'Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__errs=[];window.addEventListener('error',function(e){window.__errs.push(e.message)});`
    });
    await rpc(ws, 'Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await rpc(ws, 'Page.navigate', { url: 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html' });
    await sleep(1500);

    console.log('== 进入昆明北 ==');
    await ev(ws, `document.getElementById('btnStart').click()`); await sleep(250);
    await ev(ws, `document.querySelectorAll('.lcard')[1].click()`); await sleep(320);
    await ev(ws, `document.getElementById('btnGo').click(); TD.App.TEST_AUTO_DEPART = true`); await sleep(400);
    let st = await ev(ws, `({lv:TD.App.lv.id, rules:(TD.App.sim.rules||[]).length})`);
    ok(st.lv === 'kmn' && st.rules === 0, '进入关卡且无规则', JSON.stringify(st));

    console.log('== 没有钱时不能买 ==');
    await ev(ws, `TD.App.sim.money = 100`);
    await ev(ws, `document.getElementById('btnAuto').click()`); await sleep(250);
    const vis = await ev(ws, `!document.getElementById('autopanel').classList.contains('hidden')`);
    ok(vis, '自动进路面板打开');
    const btns = await ev(ws, `document.querySelectorAll('#apGrid button').length`);
    ok(btns >= 4, '购买按钮已生成', String(btns));
    await ev(ws, `document.querySelectorAll('#apGrid button')[0].click()`); await sleep(200);
    st = await ev(ws, `({rules:(TD.App.sim.rules||[]).length, money:TD.App.sim.money})`);
    ok(st.rules === 0, '钱不够时拒绝购买', JSON.stringify(st));

    console.log('== 有钱后买一条「自动进站」 ==');
    await ev(ws, `TD.App.sim.money = 5000`);
    // 找到目标站台号对应的按钮：直接调用钩子更稳
    const bought = await ev(ws, `(function(){
      var sim=TD.App.sim, st=sim.lv.stations[0];
      var mv = null;
      var n0 = sim.money;
      TD.UI.hooks.onRuleBuy(st.id, 2, 'route');
      return {rules:sim.rules.length, cost: n0 - sim.money, plat: sim.rules[0] && sim.rules[0].plat};
    })()`);
    ok(bought.rules === 1 && bought.cost === 450 && bought.plat === 2, '购买成功并扣费', JSON.stringify(bought));
    st = await ev(ws, `({owned: document.querySelectorAll('#apGrid button.owned').length})`);
    ok(st.owned === 1, '面板显示已购买', JSON.stringify(st));

    console.log('== 不点地图，列车应自动被放行 ==');
    await pump(ws, 22);
    st = await ev(ws, `(function(){
      var sim=TD.App.sim, t=sim.trains[0];
      return {n:sim.trains.length, st:t?t.st:null, plat:t?t.plat:null,
        routed: !!(sim.rules.length && sim.trains[0] && (sim.trains[0].st==='run'||sim.trains[0].st==='dwell'||sim.trains[0].st==='done'))};
    })()`);
    ok(st.routed, '列车被自动排进站台（无需点击）', JSON.stringify(st));

    console.log('== 规则可停用 / 删除 ==');
    const rid = await ev(ws, `TD.App.sim.rules[0].id`);
    await ev(ws, `TD.UI.hooks.onRuleToggle(${rid})`); await sleep(150);
    ok(await ev(ws, `TD.App.sim.rules[0].on === false`), '停用规则');
    await ev(ws, `TD.UI.hooks.onRuleToggle(${rid})`); await sleep(120);
    ok(await ev(ws, `TD.App.sim.rules[0].on === true`), '重新启用');
    await ev(ws, `TD.UI.hooks.onRuleRemove(${rid})`); await sleep(150);
    ok(await ev(ws, `TD.App.sim.rules.length === 0`), '删除规则');

    console.log('== 自动改停规则 ==');
    await ev(ws, `(function(){var st=TD.App.sim.lv.stations[0]; TD.UI.hooks.onRuleBuy(st.id,-1,'alt');})()`);
    st = await ev(ws, `(function(){var r=TD.App.sim.findRule(TD.App.sim.lv.stations[0].id,-1,'alt');return {kind:r&&r.kind,on:r&&r.on};})()`);
    ok(st.kind === 'alt' && st.on, '改停规则已建立', JSON.stringify(st));

    const errs = await ev(ws, `JSON.stringify(window.__errs||[])`);
    ok(errs === '[]', '无 JS 报错', errs);

    const r = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', 'auto-panel.png'), Buffer.from(r.data, 'base64'));
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
  }
  console.log('\n' + (fails.length ? '✗ 失败 ' + fails.length + ' 项: ' + fails.join(' | ') : '✓ 自动进路全部通过'));
  process.exitCode = fails.length ? 1 : 0;
})();
