#!/usr/bin/env node
/**
 * 发布 GitHub Release 并上传 APK（api.github.com 能通，github.com:443 在本机被拦）。
 *
 * 用法：
 *   node scripts/release-github.mjs 1.2.0                  # 建 v1.2.0（含 APK），并删掉更旧的版本
 *   node scripts/release-github.mjs 1.2.0 --keep-old       # 不删旧版本
 *   node scripts/release-github.mjs 1.2.0 -n               # 只看会做什么
 *
 * 前提：Windows 凭据管理器里存着 GitHub token（`git credential fill` 能取到）。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

const argv = process.argv.slice(2);
const DRY = argv.includes('-n') || argv.includes('--dry-run');
const KEEP_OLD = argv.includes('--keep-old');
const ver = argv.find(a => /^\d+\.\d+\.\d+$/.test(a));
if (!ver) {
  console.error('用法: node scripts/release-github.mjs <版本号> [--keep-old] [-n]');
  process.exit(1);
}

const die = msg => { console.error('✗ ' + msg); process.exit(1); };
const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', ...opts });

const remoteUrl = git(['remote', 'get-url', 'origin']).trim();
const m = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?$/.exec(remoteUrl);
if (!m) die('origin 不是 GitHub 地址: ' + remoteUrl);
const [, owner, repo] = m;

let token;
try {
  const out = execFileSync('git', ['credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', timeout: 15000
  });
  token = (/^password=(.*)$/m.exec(out) || [])[1];
} catch { die('取不到 GitHub 凭据（git credential fill 失败）'); }
if (!token) die('凭据里没有 password（token）');

const APK = `apk/catledger-${ver}.apk`;
if (!existsSync(APK)) die(`找不到 ${APK}（先跑 build-apk.ps1）`);
const buf = readFileSync(APK);
const sha = createHash('sha256').update(buf).digest('hex').toUpperCase();
const size = statSync(APK).size;
const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
const headSha = git(['rev-parse', '--short', 'HEAD']).trim();

const API = 'https://api.github.com';
const H = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'catledger-release'
};
const call = async (method, path, body, extraHeaders = {}) => {
  const res = await fetch(API + path, {
    method,
    headers: { ...H, ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 可能不是 JSON */ }
  return { ok: res.ok, status: res.status, json, text };
};

const body = `## 分类账 v${ver}

首页现在能按月看了：顶部一条月份栏（\`‹ 2026年12月 ▾ ›\`），**左右滑动**或点箭头切月，
点中间弹出一年的 12 格、每格带当月支出，哪个月花得多一眼看出来。
汇总卡多一行「比上月多花/少花 ¥X（±Y%）」，专门用来核对这个月跟上个月比是省了还是花了。

### 本版新增

- 首页月份栏：\`‹ ›\` 切月、键盘 ←→ 切月、左右滑动切月（纵向滑动不受影响）
- 汇总卡「与上月对比」：多花/少花 + 差额 + 百分比；持平、上月无记录等都有对应文案
- 月份选择器：一年 12 格，每格显示当月支出，可翻年份，有「回到本月」
- 不在本月时月份栏右侧才出现「回到本月」，平时不占地方
- 从历史月份进分类，分类页默认停在同一月
- 分类卡片数字、📝 笔记标记都跟着所选月份走
- 演示数据不再跨月（月初打开首页不再是空的）

### 安装

1. 下载下面的 \`catledger-${ver}.apk\`
2. 手机上点开安装（允许「未知来源」）
3. **覆盖安装即可，账目全部保留**（1.0 / 1.1 的数据都能直接读）

- 大小 ${size.toLocaleString('en-US')} 字节 · minSdk 24（Android 7.0+）· 零权限 · 完全离线
- SHA256 \`${sha}\`

> 自签名应用，安装时系统会提示「未经许可」，选「仍要安装」。
`;

const run = async () => {
  console.log(`仓库: ${owner}/${repo}   分支: ${branch}@${headSha}`);
  console.log(`APK : ${APK}  ${size.toLocaleString('en-US')} B  SHA256 ${sha}`);
  if (DRY) { console.log('\n（dry-run，不做任何写入）'); return; }

  /* 1. 同名 release 先删掉，保证可重复执行 */
  const old = await call('GET', `/repos/${owner}/${repo}/releases/tags/v${ver}`);
  if (old.ok && old.json) {
    console.log(`… 已存在 v${ver}，先删除（id ${old.json.id}）`);
    await call('DELETE', `/repos/${owner}/${repo}/releases/${old.json.id}`);
    await call('DELETE', `/repos/${owner}/${repo}/git/refs/tags/v${ver}`);
  }

  /* 2. 建 release（tag 指向当前提交） */
  const created = await call('POST', `/repos/${owner}/${repo}/releases`, {
    tag_name: `v${ver}`,
    target_commitish: branch,
    name: `分类账 v${ver}`,
    body,
    draft: false,
    prerelease: false
  });
  if (!created.ok) die(`创建 release 失败 ${created.status}: ${created.text.slice(0, 300)}`);
  const rel = created.json;
  console.log(`✓ release 已创建: ${rel.html_url}`);

  /* 3. 传 APK（走 uploads.github.com，本机可通；不通就退化成只有链接） */
  const upUrl = `https://uploads.github.com/repos/${owner}/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(`catledger-${ver}.apk`)}`;
  try {
    const res = await fetch(upUrl, {
      method: 'POST',
      headers: { ...H, 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': String(buf.length) },
      body: buf
    });
    const txt = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${txt.slice(0, 200)}`);
    const asset = JSON.parse(txt);
    console.log(`✓ APK 已上传: ${asset.name}  ${asset.size} B  ${asset.browser_download_url}`);
  } catch (e) {
    console.log(`! APK 上传失败（${e.message.split('\n')[0]}）`);
    console.log(`  APK 仍在仓库里可下载: https://github.com/${owner}/${repo}/raw/main/${APK}`);
  }

  /* 4. 删掉更旧的版本 */
  if (!KEEP_OLD) {
    const list = await call('GET', `/repos/${owner}/${repo}/releases?per_page=100`);
    if (list.ok) {
      for (const r of list.json) {
        if (r.tag_name === `v${ver}`) continue;
        console.log(`… 删除旧版本 ${r.tag_name}`);
        await call('DELETE', `/repos/${owner}/${repo}/releases/${r.id}`);
        await call('DELETE', `/repos/${owner}/${repo}/git/refs/tags/${r.tag_name}`);
      }
    }
  }

  console.log(`\n完成 → https://github.com/${owner}/${repo}/releases/tag/v${ver}`);
};

run().catch(e => { console.error('✗ ' + e.message); process.exit(1); });