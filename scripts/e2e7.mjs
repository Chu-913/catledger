// 第七轮：首页月份切换（月份条 / 左右滑 / 月份选择器 / 环比）
const BASE = 'http://127.0.0.1:9222';
const URL0 = 'http://127.0.0.1:8899/?seed=months&theme=light';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (n, ok, d) => { results.push({ n, ok: !!ok, d }); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? '  ' + JSON.stringify(d) : '')); };

class CDP {
  constructor(u) {
    this.ws = new WebSocket(u); this.id = 0; this.p = new Map(); this.errors = [];
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = () => rej(new Error('ws')); });
    this.ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && this.p.has(m.id)) { this.p.get(m.id)(m.result || {}); this.p.delete(m.id); }
      else if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.text);
    };
  }
  async init() { await this.ready; await this.send('Runtime.enable'); await this.send('Page.enable'); }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.p.set(id, res); this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.p.has(id)) { this.p.delete(id); rej(new Error('timeout ' + method)); } }, 15000);
    });
  }
  async js(e) {
    const r = await this.send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  }
  async goto(u, w = 1200) { await this.send('Page.navigate', { url: u }); await sleep(w); }
  async swipe(x1, x2, y = 430, steps = 8) {
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y }] });
    for (let i = 1; i <= steps; i++) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + (x2 - x1) * i / steps, y }] });
      await sleep(14);
    }
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(430);
  }
  async vswipe(y1, y2, x = 200) {
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y1 }] });
    for (let i = 1; i <= 8; i++) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 2, y: y1 + (y2 - y1) * i / 8 }] });
      await sleep(14);
    }
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(320);
  }
}

async function main() {
  const target = await fetch(BASE + '/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' }).then(r => r.json());
  const c = new CDP(target.webSocketDebuggerUrl);
  await c.init();
  await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await c.goto(URL0);
  await c.js(`localStorage.clear();`);
  await c.goto(URL0, 1500);

  // ---------- 1. 首屏 ----------
  const s1 = await c.js(`(() => {
    const cur = ymOf(new Date());
    return {
      cur, ym: ui.homeYm,
      label: document.querySelector('.mb-pick span').textContent,
      curLabel: ymLabel(cur),
      sum: document.querySelector('.sum-value').textContent,
      wantSum: yuan(monthTotals(cur).outSum),
      lab: document.querySelector('.sum-main .label').textContent,
      cmp: document.querySelector('.sum-cmp').textContent.replace(/\\s+/g, ' ').trim(),
      pill: !!document.querySelector('.mb-back'),
      cards: document.querySelectorAll('.cat-card[data-id]').length
    };
  })()`);
  console.log('\n--- 首屏 ---'); console.log(JSON.stringify(s1, null, 1));
  check('月份条显示当月', s1.label === s1.curLabel, s1.label);
  check('支出金额与当月合计一致', s1.sum === s1.wantSum, `${s1.sum} vs ${s1.wantSum}`);
  check('本月时标签是「本月支出」', s1.lab === '本月支出', s1.lab);
  check('本月不显示「回到本月」', s1.pill === false);
  check('环比行有内容', /比上月|上月|持平|还没有支出/.test(s1.cmp), s1.cmp);

  // ---------- 2. 环比数值 ----------
  const exp = await c.js(`(() => {
    const t = monthTotals(ui.homeYm), p = monthTotals(shiftYm(ui.homeYm, -1));
    const d = t.outSum - p.outSum;
    return { t: t.outSum, p: p.outSum, d, pct: p.outSum ? Math.round(Math.abs(d) / p.outSum * 100) : null,
      money: yuan(Math.abs(d)), word: d > 0 ? '多花' : d < 0 ? '少花' : '持平' };
  })()`);
  console.log('环比期望:', JSON.stringify(exp));
  check('环比金额正确', s1.cmp.includes(exp.money), exp.money);
  check('环比方向正确', s1.cmp.includes(exp.word), exp.word);
  check('环比百分比正确', exp.pct === null || s1.cmp.includes(Math.abs(exp.pct) + '%'), exp.pct + '%');

  // ---------- 3. ‹ 上个月 ----------
  await c.js(`document.querySelector('[data-act="home-prev"]').click()`);
  await sleep(450);
  const s2 = await c.js(`(() => {
    const ym = ui.homeYm, cur = ymOf(new Date());
    const foodCat = db.categories.filter(x => !x.archived).sort((a, b) => a.sort - b.sort)[0];
    return {
      label: document.querySelector('.mb-pick span').textContent,
      want: ymLabel(shiftYm(cur, -1)),
      lab: document.querySelector('.sum-main .label').textContent,
      sum: document.querySelector('.sum-value').textContent,
      wantSum: yuan(monthTotals(ym).outSum),
      card: document.querySelector('.cat-card[data-id]').textContent.replace(/\\s+/g, ' ').trim(),
      cardWant: yuan(catMonth(foodCat.id, ym).outSum),
      pill: !!document.querySelector('.mb-back'),
      cmp: document.querySelector('.sum-cmp').textContent.replace(/\\s+/g, ' ').trim()
    };
  })()`);
  console.log('\n--- 上个月 ---'); console.log(JSON.stringify(s2, null, 1));
  check('月份条切到上个月', s2.label === s2.want, `${s2.label} vs ${s2.want}`);
  check('标签变成「N月支出」', /^\d{1,2}月支出$/.test(s2.lab), s2.lab);
  check('汇总金额跟着变', s2.sum === s2.wantSum, `${s2.sum} vs ${s2.wantSum}`);
  check('分类卡片金额跟着变', s2.card.includes(s2.cardWant), s2.cardWant);
  check('出现「回到本月」', s2.pill === true);

  // ---------- 4. 回到本月 ----------
  await c.js(`document.querySelector('.mb-back').click()`);
  await sleep(450);
  const s3 = await c.js(`({ ym: ui.homeYm, cur: ymOf(new Date()), pill: !!document.querySelector('.mb-back') })`);
  check('回到本月生效', s3.ym === s3.cur && s3.pill === false, s3);

  // ---------- 5. 左右滑 ----------
  const curYm = s1.cur;
  await c.swipe(320, 90);
  const s4 = await c.js(`(() => ({ ym: ui.homeYm, label: document.querySelector('.mb-pick span').textContent,
      onCat: document.querySelectorAll('.sheet').length, bar: !!document.querySelector('.monthbar') }))()`);
  console.log('\n--- 左滑后 ---'); console.log(JSON.stringify(s4));
  check('左滑进入下个月', s4.label === (await c.js(`ymLabel(shiftYm(${curYm}, 1))`)), s4.label);
  check('左滑没有误点进分类', s4.onCat === 0 && s4.bar === true, s4);

  await c.swipe(90, 320);
  const s5 = await c.js(`({ ym: ui.homeYm, cur: ${curYm} })`);
  check('右滑回到本月', s5.ym === s5.cur, s5);

  // ---------- 6. 纵向滑动不切月 ----------
  const y0 = await c.js(`ui.homeYm`);
  await c.vswipe(600, 280);
  const y1 = await c.js(`ui.homeYm`);
  check('纵向滑动不切月', y0 === y1, `${y0} → ${y1}`);
  await c.js(`scrollTo(0,0)`); await sleep(200);

  // ---------- 7. 月份选择器 ----------
  await c.js(`document.querySelector('.mb-pick').click()`);
  await sleep(520);
  const p1 = await c.js(`(() => {
    const cells = [...document.querySelectorAll('.mcell')];
    const cur = ymOf(new Date());
    const y = Math.floor(cur / 100);
    return {
      n: cells.length,
      year: document.querySelector('#ypLabel').textContent,
      got: cells.map(x => x.querySelector('.v').textContent),
      want: [1,2,3,4,5,6,7,8,9,10,11,12].map(m => moneyShort(monthTotals(y * 100 + m).outSum)),
      onIdx: cells.findIndex(x => x.classList.contains('on')),
      nowIdx: cells.findIndex(x => x.classList.contains('now')),
      curIdx: cur % 100 - 1
    };
  })()`);
  console.log('\n--- 月份选择器 ---');
  console.log('年份:', p1.year, '| 格子:', p1.got.join(' '));
  check('选择器有 12 个月', p1.n === 12, p1.n);
  check('年份标题正确', p1.year === Math.floor(curYm / 100) + '年', p1.year);
  check('每格金额与该月合计一致', JSON.stringify(p1.got) === JSON.stringify(p1.want), p1.got);
  check('当前月份同时标 on 和 now', p1.onIdx === p1.curIdx && p1.nowIdx === p1.curIdx, { on: p1.onIdx, now: p1.nowIdx });

  const pickYm = await c.js(`shiftYm(${curYm}, -3)`);
  await c.js(`document.querySelector('.mcell[data-ym="${pickYm}"]').click()`);
  await sleep(750);
  const p2 = await c.js(`(() => ({ ym: ui.homeYm, label: document.querySelector('.mb-pick span').textContent,
      sum: document.querySelector('.sum-value').textContent, want: yuan(monthTotals(${pickYm}).outSum),
      sheets: document.querySelectorAll('.sheet').length, pill: !!document.querySelector('.mb-back') }))()`);
  const pickLabel = await c.js(`ymLabel(${pickYm})`);
  console.log('\n--- 选完 ---'); console.log(JSON.stringify(p2));
  check('选月份后首页切过去', p2.ym === pickYm && p2.label === pickLabel, `${p2.label} vs ${pickLabel}`);
  check('选月份后弹层关闭', p2.sheets === 0, p2.sheets);
  check('选完金额正确', p2.sum === p2.want, `${p2.sum} vs ${p2.want}`);
  check('历史月份显示「回到本月」', p2.pill === true);

  // 年份翻页
  await c.js(`document.querySelector('.mb-pick').click()`);
  await sleep(480);
  const ya = await c.js(`document.querySelector('#ypLabel').textContent`);
  await c.js(`document.querySelector('.ynav [data-y="-1"]').click()`);
  await sleep(280);
  const yb = await c.js(`(() => ({ year: document.querySelector('#ypLabel').textContent,
      on: document.querySelectorAll('.mcell.on').length,
      allEmpty: [...document.querySelectorAll('.mcell .v')].every(v => v.textContent === '—') }))()`);
  check('年份可往前翻', parseInt(yb.year, 10) === parseInt(ya, 10) - 1, `${ya} → ${yb.year}`);
  check('没数据的年份显示 —', yb.allEmpty === true && yb.on === 0, yb);
  await c.js(`document.querySelector('.ynav [data-y="1"]').click()`);
  await sleep(250);
  await c.js(`document.querySelector('.sheet .x').click()`);
  await sleep(450);
  check('选择器可关闭', (await c.js(`document.querySelectorAll('.sheet').length`)) === 0);

  // ---------- 8. 从历史月份进分类 ----------
  await c.js(`document.querySelector('.mb-back').click()`);
  await sleep(400);
  await c.js(`document.querySelector('[data-act="home-prev"]').click()`);
  await sleep(420);
  const hYm = await c.js(`ui.homeYm`);
  await c.js(`document.querySelector('.cat-card[data-id]').click()`);
  await sleep(500);
  const c1 = await c.js(`(() => ({ ym: ui.range.ym, mode: ui.range.mode,
      ymText: (document.querySelector('.monthnav .ym') || {}).textContent,
      want: (${hYm} % 100) + '月' }))()`);
  check('进分类页沿用首页月份', c1.ym === hYm && c1.mode === 'month' && c1.ymText === c1.want, c1);
  await c.js(`window.__back()`);
  await sleep(420);

  // ---------- 9. 小屏不溢出 ----------
  for (const [w, h] of [[390, 844], [360, 640]]) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    await sleep(400);
    const ov = await c.js(`(() => {
      const bar = document.querySelector('.monthbar');
      const pick = document.querySelector('.mb-pick');
      const pill = document.querySelector('.mb-back');
      const r = pick.getBoundingClientRect();
      const pr = pill ? pill.getBoundingClientRect() : null;
      return { vw: innerWidth, sw: document.documentElement.scrollWidth,
        pickCenterOffset: Math.round(r.left + r.width / 2 - innerWidth / 2),
        overlap: pr ? !(pr.left > r.right || pr.right < r.left) : false };
    })()`);
    console.log(`\n--- ${w}x${h} ---`, JSON.stringify(ov));
    check(`${w}px 首页不横向溢出`, ov.sw <= ov.vw, ov);
    check(`${w}px 月份条居中`, Math.abs(ov.pickCenterOffset) <= 2, ov.pickCenterOffset);
    check(`${w}px「回到本月」不压住月份`, ov.overlap === false, ov.overlap);
  }
  await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  // 选择器在小屏
  await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 2, mobile: true });
  await sleep(350);
  await c.js(`document.querySelector('.mb-pick').click()`);
  await sleep(500);
  const pk = await c.js(`(() => {
    const s = document.querySelector('.sheet').getBoundingClientRect();
    const cells = [...document.querySelectorAll('.mcell')];
    const overflow = cells.some(x => x.scrollWidth > x.clientWidth + 1);
    return { sw: document.documentElement.scrollWidth, vw: innerWidth, sheetTop: Math.round(s.top),
      cellH: Math.round(cells[0].getBoundingClientRect().height), overflow };
  })()`);
  console.log('小屏选择器:', JSON.stringify(pk));
  check('小屏选择器不溢出', pk.sw <= pk.vw && pk.overflow === false, pk);
  check('选择器完整可见', pk.sheetTop > 0 && pk.cellH >= 40, pk);
  await c.js(`document.querySelector('.sheet .x').click()`);
  await sleep(400);

  // ---------- 10. 深色 ----------
  await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await c.goto(URL0.replace('theme=light', 'theme=dark'), 1300);
  const dk = await c.js(`(() => {
    const bar = getComputedStyle(document.querySelector('.mb-pick'));
    const sum = getComputedStyle(document.querySelector('.summary'));
    const cmp = getComputedStyle(document.querySelector('.sum-cmp'));
    return { theme: document.documentElement.getAttribute('data-theme'), barColor: bar.color,
      sumBg: sum.backgroundColor, cmpBorder: cmp.borderTopColor };
  })()`);
  console.log('\n--- 深色 ---', JSON.stringify(dk));
  check('深色下月份条文字清晰', dk.theme === 'dark' && dk.barColor === 'rgb(242, 244, 247)', dk);
  check('深色下汇总卡用深色底', dk.sumBg === 'rgb(25, 28, 32)', dk.sumBg);

  // ---------- 11. 无异常 ----------
  const errs = c.errors.filter(e => e && !/favicon/i.test(e));
  check('无 JS 异常（第七轮）', errs.length === 0, errs.slice(0, 3));

  const bad = results.filter(r => !r.ok);
  console.log('\n==== ' + (results.length - bad.length) + '/' + results.length + ' 通过 ====');
  if (bad.length) bad.forEach(f => console.log(' - ' + f.n + ' ' + JSON.stringify(f.d)));
  process.exit(bad.length ? 1 : 0);
}
main().catch(e => { console.error('崩溃', e.message); process.exit(2); });