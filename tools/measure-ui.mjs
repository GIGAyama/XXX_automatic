/*
 * GIGA Standard v5 §7 の実測ツール。
 * コントラスト・タップ領域・CSP違反・JSエラー・横スクロール・PWA挙動を実ブラウザで測る。
 *
 * コントラスト・タップ領域・横スクロールは、艦隊共通の scanPage
 * （.claude/skills/giga-measure/scripts/inpage.mjs）で測る。
 * 以前はここに手書きの測定があったが、キャンバスで読んだ色をさらにアルファで割っていた。
 * getImageData の値はもう割ってあるので 2 度割りになり、半透明の面の上の文字を
 * 実際より読みやすいと判定してしまう（艦隊の別のアプリでは比 3.19 が 4.45 に化けた）。
 * 直す場所を 1 つにするため測り方は共通のものに寄せ、この道具には
 * 「どの画面を、どの配色で、どの順で測るか」と、このリポジトリで足した
 * hidden の検査だけを残す。inpage.mjs は正本の写しなので、ここからは直さない。
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
// 下の scanPage(url, …)（1 画面を開いて測る関数）と名前がぶつかるので、別名で読む
import { scanPage as scanInPage } from '../.claude/skills/giga-measure/scripts/inpage.mjs';

const ROOT = process.argv[2] ?? 'docs';
const PORT = 8123;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, p);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(PORT, r));
const BASE = `http://localhost:${PORT}`;

// タップ領域の下限。この道具はずっと 44px で測ってきた。quality.config.json に
// measure.tapMinPx を書いたときは、共通の測定（giga-measure）と同じくそちらに従う。
// 2 つの道具で下限が食い違うと、片方は合格・片方は不合格という読めない結果になる。
const TAP_MIN_PX = (() => {
  try {
    const conf = JSON.parse(fs.readFileSync(new URL('../quality.config.json', import.meta.url), 'utf8'));
    const px = Number(conf?.measure?.tapMinPx);
    return px > 0 ? px : 44;
  } catch {
    return 44;
  }
})();

// ── hidden 属性が効いているか（ブラウザ内で走らせる。共通の scanPage は見ない）──
// hidden は「display:none」を UA スタイルで当てているだけなので、
// クラス側で display を書くと黙って無効になる。閉じているつもりのものが
// ずっと開いたままになり、押しても何も起きないボタンに見える。
// 実際 .more がこれで、［…］の中身が最初から全部出ていた。
const findBrokenHidden = () => [...document.querySelectorAll('[hidden]')]
  .filter((el) => getComputedStyle(el).display !== 'none')
  .map((el) => ({ tag: el.tagName, cls: String(el.className || ''), display: getComputedStyle(el).display }))
  .filter((v, i, all) => all.findIndex((x) => x.tag === v.tag && x.cls === v.cls) === i);

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--no-sandbox'],
});

async function scanPage(url, steps = async () => {}, width = 375, colorScheme = 'light') {
  const ctx = await browser.newContext({ viewport: { width, height: 780 }, deviceScaleFactor: 2, colorScheme });
  const page = await ctx.newPage();
  const errors = [], csp = [];
  page.on('console', (m) => {
    const t = m.text();
    if (/Content Security Policy/i.test(t)) csp.push(t);
    else if (m.type() === 'error') errors.push(t);
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url, { waitUntil: 'networkidle' });
  await steps(page);
  // 返るのは基準に届かなかったものだけ。checked は「何か所を見たか」
  const r = await page.evaluate(scanInPage, { tapMinPx: TAP_MIN_PX });
  const hiddenBroken = await page.evaluate(findBrokenHidden);
  await ctx.close();
  return { url, ...r, hiddenBroken, errors, csp };
}

const results = [];

// ① ランチャー本体：タブを1つずつ開いて測る
for (const tab of ['post', 'make', 'note', 'log']) {
  const r = await scanPage(`${BASE}/index.html`, async (page) => {
    await page.click(`#tab-${tab}`).catch(() => {});
    await page.waitForTimeout(400);
  });
  results.push({ name: `index.html [${tab}]`, ...r });
}
// ①-b カードを開いた状態（［…］の中身）
results.push({ name: 'index.html [post + …展開]', ...await scanPage(`${BASE}/index.html`, async (page) => {
  await page.waitForTimeout(300);
  const more = await page.$$('button');
  for (const b of more) { const t = (await b.textContent()) ?? ''; if (t.includes('…') || t.includes('...')) { await b.click().catch(() => {}); break; } }
  await page.waitForTimeout(300);
}) });
// ② アプリ一覧
results.push({ name: 'apps.html', ...await scanPage(`${BASE}/apps.html`) });
// ③ 圏外ページ
results.push({ name: 'offline.html', ...await scanPage(`${BASE}/offline.html`) });

// ④ 320px 幅
for (const nm of ['index.html', 'apps.html', 'offline.html']) {
  const r = await scanPage(`${BASE}/${nm}`, async () => {}, 320);
  results.push({ name: `${nm} @320px`, ...r });
}

// ⑤ 夜の配色（prefers-color-scheme: dark）。
//    明るいほうだけ測ると、暗いほうの薄い文字を丸ごと見落とす。
for (const tab of ['post', 'make', 'note', 'log']) {
  const r = await scanPage(`${BASE}/index.html`, async (page) => {
    await page.click(`#tab-${tab}`).catch(() => {});
    await page.waitForTimeout(400);
  }, 375, 'dark');
  results.push({ name: `index.html [${tab}] 夜`, ...r });
}
results.push({ name: 'apps.html 夜', ...await scanPage(`${BASE}/apps.html`, async () => {}, 375, 'dark') });
results.push({ name: 'offline.html 夜', ...await scanPage(`${BASE}/offline.html`, async () => {}, 375, 'dark') });

console.log('\n===== コントラスト / タップ / 横スクロール =====');
for (const r of results) {
  const { scrollWidth, clientWidth, offenders } = r.overflow;
  const oflow = scrollWidth > clientWidth ? `⚠ 横スクロール ${scrollWidth}>${clientWidth}` : 'ok';
  // 測った数も出す。何も見ていないのに 0 件、という嘘の合格を見分けるため
  console.log(`\n■ ${r.name}  … コントラスト未満 ${r.contrast.length}件 / タップ${TAP_MIN_PX}px未満 ${r.taps.length}件 / hidden無効 ${r.hiddenBroken.length}件 / ${oflow} / JSエラー ${r.errors.length} / CSP ${r.csp.length} / 測った数 文字${r.checked.texts}・タップ${r.checked.taps}`);
  for (const c of r.contrast) console.log(`   [contrast ${c.ratio} < ${c.required}] <${c.selector}> ${c.fontSizePx}px ${c.color} 地 ${c.background} … "${c.text}"`);
  for (const t of r.taps) console.log(`   [tap ${t.width}x${t.height}] <${t.selector}> "${t.label}"`);
  for (const o of offenders) console.log(`   [はみ出し 右端 ${o.right}px] <${o.selector}>`);
  for (const h of r.hiddenBroken) console.log(`   [hidden無効 display:${h.display}] <${h.tag} class="${h.cls}">`);
  for (const e of r.errors.slice(0, 5)) console.log(`   [js] ${e.slice(0, 200)}`);
  for (const e of r.csp.slice(0, 5)) console.log(`   [csp] ${e.slice(0, 200)}`);
}

await browser.close();
server.close();
