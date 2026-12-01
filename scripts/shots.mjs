// 生成预览截图（改样式后用来看效果）
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'http://127.0.0.1:9222';
const URL0 = 'http://127.0.0.1:8899/?seed=months';
const OUT = resolve('preview');
const sleep = ms => new Promise(r => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

const target = await fetch(BASE + '/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const p = new Map();
await new Promise(r => { ws.onopen = r; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && p.has(m.id)) { p.get(m.id)(m.result || {}); p.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; p.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async e => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true, userGesture: true })).result?.value;
const shot = async name => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(resolve(OUT, name), Buffer.from(r.data, 'base64'));
  console.log('  ✓', name);
};

await send('Runtime.enable');
await send('Page.enable');
const setVp = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });

await setVp(390, 844);
await send('Page.navigate', { url: 'http://127.0.0.1:8899/' });
await sleep(700);
await js('localStorage.clear()');

// 浅色：本月 / 上月 / 月份选择器
await send('Page.navigate', { url: URL0 + '&theme=light' });
await sleep(1500);
console.log('浅色');
await shot('home-current.png');

await js(`document.querySelector('[data-act="home-prev"]').click()`);
await sleep(500);
await shot('home-prev.png');

await js(`document.querySelector('.mb-pick').click()`);
await sleep(650);
await shot('month-picker.png');
await js(`document.querySelector('.sheet .x').click()`);
await sleep(500);

// 深色：本月
await send('Page.navigate', { url: URL0 + '&theme=dark' });
await sleep(1400);
console.log('深色');
await shot('home-dark.png');

// 分类页（确认原有页面没被改坏）
await send('Page.navigate', { url: URL0 + '&theme=light' });
await sleep(1400);
await js(`document.querySelector('.cat-card[data-id]').click()`);
await sleep(600);
console.log('分类页');
await shot('cat-detail.png');

// 小屏 360 宽度看一眼月份条
await setVp(360, 640);
await send('Page.navigate', { url: URL0 + '&theme=light' });
await sleep(1400);
console.log('360 宽');
await shot('home-360.png');

console.log('输出目录:', OUT);
process.exit(0);