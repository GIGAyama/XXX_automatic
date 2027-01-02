/**
 * 通知の後片づけ。
 *
 * 毎日の知らせは 1日2枠 × 365日で、年に730件たまる。
 * 閉じないと Issue の一覧が使いものにならなくなり、
 * 「週次の失敗」や「反応の記録」のような、開いていることに意味がある知らせが埋もれる。
 *
 * ⚠️ ここで見るのは「閉じてよいものだけを閉じるか」である。
 *    機械が Issue を閉じる処理なので、判定がゆるいと人の立てた Issue まで消える。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { shouldClose } from '../scripts/notify-daily.mjs';

const STAMP = (date) => `本文です。\n\n<!-- notify-daily ${date} -->`;

test('きのうまでの知らせは閉じる', () => {
    assert.equal(shouldClose(STAMP('2026-08-09'), '2026-08-10'), true);
    assert.equal(shouldClose(STAMP('2026-07-01'), '2026-08-10'), true);
});

test('今日の知らせは閉じない', () => {
    // 朝の知らせは、夜の知らせが立ったあとも
    // 「今日まだ出していないもの」を見るために開いていてほしい。
    assert.equal(shouldClose(STAMP('2026-08-10'), '2026-08-10'), false);
});

test('あすの知らせは閉じない（手で先に立てた場合）', () => {
    assert.equal(shouldClose(STAMP('2026-08-11'), '2026-08-10'), false);
});

test('目印を持たないものは閉じない', () => {
    // この仕組みより前に立てた知らせや、人が手で立てた Issue に
    // 同じラベルが付いていることがある。機械が消してよいのは、
    // 機械が立てたと分かるものだけである。
    assert.equal(shouldClose('ふつうの Issue の本文です。', '2026-08-10'), false);
    assert.equal(shouldClose('', '2026-08-10'), false);
    assert.equal(shouldClose(null, '2026-08-10'), false);
    assert.equal(shouldClose(undefined, '2026-08-10'), false);
});

test('目印の形が違うものは閉じない', () => {
    assert.equal(shouldClose('<!-- notify-daily きのう -->', '2026-08-10'), false);
    assert.equal(shouldClose('<!-- notify-weekly 2026-08-09 -->', '2026-08-10'), false);
    assert.equal(shouldClose('notify-daily 2026-08-09', '2026-08-10'), false);
});

test('年をまたいでも正しく比べる', () => {
    // タイトル（【8/10（月）朝】…）には年が入っていない。
    // そこから読み取る形にすると、ここが必ず壊れる。
    assert.equal(shouldClose(STAMP('2026-12-31'), '2027-01-01'), true);
    assert.equal(shouldClose(STAMP('2027-01-01'), '2026-12-31'), false);
});

/* ── 休止中は、下書きが無いことを故障として知らせない ─────────────────
 *
 * 休んでいても、通知は手で動かせる。今週ぶんが無いのがふつうなのに
 * 「週次が失敗した可能性があります」という Issue が立つと、止めた意味が無くなる。
 *
 * 通知のワークフローが取ってくるもの（sparse-checkout）だけを写した木で走らせる。
 * docs/ や .github/ を見て判断する形に変えると、手元では通るのに CI でだけ落ちるため。
 */
test('今週ぶんが無いとき、動かしているなら知らせ、休止中なら知らせない', (t) => {
    const root = path.resolve(import.meta.dirname, '..');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const name of ['scripts', 'config', 'package.json']) {
        fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
    }

    const slotsFile = path.join(dir, 'config/slots.json');
    const slots = JSON.parse(fs.readFileSync(slotsFile, 'utf8'));
    const run = (restingSince, ...more) => {
        fs.writeFileSync(slotsFile, JSON.stringify({ ...slots, restingSince }));
        return execFileSync(process.execPath, ['scripts/notify-daily.mjs', '--dry-run', ...more], { cwd: dir, encoding: 'utf8' });
    };

    assert.match(run(null), /今週ぶんの下書きがありません/);
    const resting = run('2027-01-02');
    assert.match(resting, /休止中です（2027-01-02 から）/);
    assert.doesNotMatch(resting, /タイトル|失敗/);

    // 下書きがある日に手で動かしたとき。立たないかもしれない「あすの知らせ」を約束しない
    fs.mkdirSync(path.join(dir, 'data/queue'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data/queue/2026-W33.json'), JSON.stringify({ posts: [{ date: '2026-08-10', text: '本文' }] }));
    const notice = run('2026-08-01', '--date', '2026-08-10');
    assert.match(notice, /次の知らせが立つと、この Issue は自動で閉じます/);
    assert.doesNotMatch(notice, /あすの知らせ/);
});

/* ── テストが、本物の通知を走らせない ─────────────────────────────
 *
 * 2026-11-10 まで、scripts/notify-daily.mjs は末尾で main() をそのまま呼んでいた。
 * このファイルが shouldClose を import するだけで main() が走り、**テストのたびに
 * 本物の Issue を立てにいっていた**（トークンが無い CI では exit 1 で落ちる）。
 * 落ちるのは「その日に出す投稿が在る日」だけなので、原因が日付に隠れていた。
 *
 * 同じ形を、ほかのスクリプトに作らせない。export を持つ（＝ import される）のに
 * 入口を守っていないものがあれば、ここで落とす。
 */
test('import されるスクリプトは、import されただけでは走らない', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const dir = fileURLToPath(new URL('../scripts/', import.meta.url));
    const files = readdirSync(dir).filter((name) => name.endsWith('.mjs'));
    // 「0 件でした」を信じない。見るものが無ければ、合格ではなく何も見ていない
    assert.ok(files.length >= 10, `scripts/ に ${files.length} 本しか見つかりません`);

    const GUARD = 'pathToFileURL(process.argv[1]).href === import.meta.url';
    const offenders = [];
    let exporting = 0;
    for (const name of files) {
        const source = readFileSync(dir + name, 'utf8');
        // import されないものは、走ってよい。`export {};` は何も出していないので数えない
        if (!/^export (?!\{\s*\})/m.test(source)) continue;
        exporting += 1;
        // 行頭で main() を呼んでいる ＝ 読みこんだだけで走る
        if (/^(await )?main\(\)/m.test(source) || !source.includes(GUARD)) offenders.push(name);
    }
    assert.ok(exporting >= 4, `export を持つスクリプトが ${exporting} 本しか見つかりません`);
    assert.deepEqual(offenders, [], `入口を守っていない: ${offenders.join(', ')}`);
});
