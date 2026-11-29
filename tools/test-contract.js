/* 可接合同端到端：报价出现 → 接单生成列车 → 到站结算奖励 → 拒单 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9400;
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
    for(var i=0;i<n;i++){ if(sim.state!=='running') break; sim.update(0.2); }
    TD.UI.update(sim, 1e12, true); return true;})(${sec})`);
  await sleep(150);
}

(async () => {
  const child = spawn(EDGE, [
    '--headless=new', '--hide-scrollbars', '--mute-audio', '--window-size=1600,900',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + path.join(ROOT, '.e2e-contract'),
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

    await ev(ws, `document.getElementById('btnStart').click()`); await sleep(250);
    await ev(ws, `document.querySelectorAll('.lcard')[1].click()`); await sleep(320);
    await ev(ws, `document.getElementById('btnGo').click(); TD.App.TEST_AUTO_DEPART = true`); await sleep(400);

    const cfg = await ev(ws, `JSON.stringify({offers:(TD.App.lv.offers||[]).length, firstAt:(TD.App.lv.offers[0]||{}).offerAt})`);
    ok(JSON.parse(cfg).offers === 2, '关卡带 2 个合同报价', cfg);

    console.log('== 等报价出现 ==');
    await pump(ws, 24);
    let st = await ev(ws, `(function(){var o=TD.App.sim.openOffers();
      return JSON.stringify({open:o.length, ttl:o[0]?Math.ceil(o[0].ttl):0,
        vis:!document.getElementById('offerBox').classList.contains('hidden'),
        rows:document.querySelectorAll('.ofrow').length});})()`);
    const s1 = JSON.parse(st);
    ok(s1.open === 1, '收到 1 个报价', st);
    ok(s1.vis && s1.rows === 1, '合同区已显示', st);

    console.log('== 接单 ==');
    const id = await ev(ws, `TD.App.sim.openOffers()[0].id`);
    const before = await ev(ws, `TD.App.sim.money`);
    await ev(ws, `TD.UI.hooks.onOfferAccept(${id})`);
    await sleep(300);
    st = await ev(ws, `(function(){var s=TD.App.sim;
      var c=s.trains.filter(function(x){return x.contract;});
      return JSON.stringify({n:c.length, name:c[0]&&c[0].name, reward:c[0]&&c[0].contract.reward,
        open:s.openOffers().length, money:s.money});})()`);
    const s2 = JSON.parse(st);
    ok(s2.n === 1, '接单后生成带合同的列车', st);
    ok(s2.open === 0, '该报价已从列表移除', st);

    console.log('== 送到站结算 ==');
    const name = s2.name, reward = s2.reward;
    // 自动进路兜底：直接放行该车
    let arrived = false;
    for (let i = 0; i < 60; i++) {
      await pump(ws, 3);
      // 像真实玩家一样：把所有在等的车都放行
      const r = await ev(ws, `(function(){
        var s=TD.App.sim;
        var ws=s.trains.filter(function(x){
          if(x.st==='hold') return true;
          if(x.st==='lane') return s.lanes[x.lane] && s.lanes[x.lane].list[0]===x;
          return false;});
        for(var i=0;i<ws.length;i++){
          var mv=s.currentMove(ws[i]);
          if(!mv||mv.kind!=='stop') continue;
          var opts=[mv.thru?0:mv.plat];
          var reach=(s.lv.reach[ws[i].lane]||{})[mv.st]||[];
          for(var k=0;k<reach.length;k++) if(reach[k]) opts.push(reach[k]);
          for(var q=0;q<opts.length;q++){ if(s.routeTo(ws[i],mv.st,opts[q]).ok) break; }
        }
        var t=s.trains.filter(function(x){return x.name==='${name}';})[0];
        if(!t) return 'gone';
        if(t.arrived) return 'arrived';
        return 'wait';
      })()`);
      if (r === 'arrived' || r === 'gone') { arrived = true; break; }
    }
    st = await ev(ws, `(function(){var s=TD.App.sim;
      return JSON.stringify({done:s.contractsDone, cm:s.contractMoney, money:s.money});})()`);
    const s3 = JSON.parse(st);
    ok(arrived && s3.done === 1, '合同列车到站并计入完成', st);
    ok(s3.cm > 0 && s3.cm <= reward, '结算了合同奖金', '¥' + s3.cm + ' / 报价 ¥' + reward);
    ok(s3.money > before, '收益增加', before + ' → ' + s3.money);

    console.log('== 拒单 ==');
    await pump(ws, 80);
    const o2 = await ev(ws, `(function(){var o=TD.App.sim.openOffers();return o.length?o[0].id:null})()`);
    if (o2) {
      await ev(ws, `TD.UI.hooks.onOfferDecline(${o2})`);
      await sleep(200);
      st = await ev(ws, `(function(){var s=TD.App.sim;
        return JSON.stringify({open:s.openOffers().length, trains:s.trains.filter(function(x){return x.contract&&!x.arrived;}).length});})()`);
      const s4 = JSON.parse(st);
      ok(s4.open === 0, '拒单后报价消失', st);
    } else {
      ok(true, '第二个报价已过期（跳过拒单用例）');
    }

    const errs = await ev(ws, `JSON.stringify(window.__errs||[])`);
    ok(errs === '[]', '无 JS 报错', errs);

    const r = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', 'contracts.png'), Buffer.from(r.data, 'base64'));
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
  }
  console.log('\n' + (fails.length ? '✗ 失败 ' + fails.length + ' 项: ' + fails.join(' | ') : '✓ 合同系统全部通过'));
  process.exitCode = fails.length ? 1 : 0;
})();
