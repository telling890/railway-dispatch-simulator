/* 本地静态服务器 + 错误栈抓取（file:// 下 Chrome 会隐藏错误详情） */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 8099, CDP = 9430;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  fs.readFile(f, (e, buf) => {
    if (e) { res.writeHead(404); res.end('no'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(buf);
  });
});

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
    setTimeout(() => rej(new Error('timeout ' + m)), 20000);
  });
}

(async () => {
  await new Promise(r => server.listen(PORT, r));
  const ch = spawn(EDGE, ['--headless=new', '--hide-scrollbars', '--window-size=1600,900',
    '--remote-debugging-port=' + CDP, '--user-data-dir=' + path.join(ROOT, '.e2e-http'),
    '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let ws = null;
  try {
    let t = null;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try {
        const l = await (await fetch('http://127.0.0.1:' + CDP + '/json/list')).json();
        t = l.find(x => x.type === 'page'); if (t) break;
      } catch (e) {}
    }
    ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
    const errs = [];
    ws.addEventListener('message', e => {
      let m; try { m = JSON.parse(e.data); } catch (_) { return; }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        const st = (d.stackTrace && d.stackTrace.callFrames || []).slice(0, 4)
          .map(f => f.functionName + '@' + f.url.split('/').pop() + ':' + (f.lineNumber + 1)).join(' <- ');
        errs.push('EXC ' + ((d.exception && d.exception.description) || d.text) + ' || ' + st);
      }
    });
    await rpc(ws, 'Page.enable'); await rpc(ws, 'Runtime.enable');
    await rpc(ws, 'Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html' });
    await sleep(2500);
    const r = await rpc(ws, 'Runtime.evaluate', {
      expression: 'JSON.stringify({levels:TD.LEVELS.length, met:TD.App.metas.length, cards:document.querySelectorAll(\'.lcard\').length})',
      returnByValue: true
    });
    console.log('状态:', r.result.value);
    console.log(errs.length ? errs.join('\n') : '(无异常)');
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { ch.kill(); } catch (e) {}
    server.close();
  }
})();
