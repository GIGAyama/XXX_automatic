/**
 * 画面が、いまの状態を正しく言っているかの検証。
 *
 * docs/app.js を、にせものの画面の中でそのまま動かし、出た文字を見る（docs-sw.test.mjs と同じやり方）。
 *
 * なぜ要るのか（2027-01-02 に見つかった）:
 *   文言を決める lib/select.js には試験があるのに、app.js がそれを呼ばなくなっても、どの検査も落ちなかった。
 *   休んでいるのに「日曜の夜に用意されます」と言う画面は、見た目がいつもと同じなので、使っていても気づけない。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { isoWeekId, jstDateString } from '../scripts/lib/jst.mjs';

/** 画面の部品のにせもの。入れた文字と、中に足したものだけを覚える。 */
class Part {
    inside = [];
    dataset = {};
    classList = { toggle() {} };
    append(...parts) {
        this.inside.push(...parts);
    }
    set textContent(text) {
        this.inside = [text];
    }
    get textContent() {
        return this.inside.map((part) => part.textContent ?? part).join('\n');
    }
    set innerHTML(_) {
        this.inside = [];
    }
    setAttribute() {}
    addEventListener() {}
}

/** 画面をひらいて、出ている文字を返す。launcher は launcher.json の中身。 */
let opened = 0;
async function open(launcher, { view = 'today', status = 200 } = {}) {
    const parts = new Map();
    const at = (name) => parts.get(name) ?? parts.set(name, new Part()).get(name);
    const browser = {
        document: {
            getElementById: at,
            querySelector: at,
            querySelectorAll: () => [],
            createElement: () => new Part(),
            addEventListener() {},
        },
        window: { addEventListener() {}, navigator: {} },
        navigator: {},
        location: { hash: `#${view}` },
        localStorage: { getItem: () => null, setItem() {} },
        fetch: async () => new Response(JSON.stringify(launcher), { status }),
    };
    for (const [name, value] of Object.entries(browser)) Object.defineProperty(globalThis, name, { value, configurable: true });

    // app.js は読みこまれた時点で動きだす。開くたびに新しく読みこませる。
    await import(`../docs/app.js?${(opened += 1)}`);
    for (let i = 0; i < 1000 && at('list').inside.length === 0; i += 1) await new Promise(setImmediate);
    return { head: at('summary').textContent, badge: at('.tab[data-tab="post"]').dataset.badge, list: at('list').textContent };
}

/** その日の下書きが1件だけある launcher.json。 */
function launcherOf(date, restingSince) {
    const weekId = isoWeekId(date);
    const post = { id: `${date}-morning`, weekId, date, hour: 7, slotLabel: '朝', repo: 'Typa', themeLabel: '紹介', text: '下書きの本文' };
    return { generatedAt: '2026-08-09T11:00:00Z', weekIds: [weekId], restingSince, posts: [post], notes: [] };
}

test('config に書いた「休止中」が、画面まで届く', async (t) => {
    const root = path.resolve(import.meta.dirname, '..');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const name of ['scripts', 'config', 'docs/lib', 'package.json', 'quality.config.json']) {
        fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
    }

    const slotsFile = path.join(dir, 'config/slots.json');
    const slots = JSON.parse(fs.readFileSync(slotsFile, 'utf8'));
    const write = (restingSince) => fs.writeFileSync(slotsFile, JSON.stringify({ ...slots, restingSince }));
    const build = () => {
        execFileSync(process.execPath, ['scripts/build-launcher-data.mjs'], { cwd: dir });
        return JSON.parse(fs.readFileSync(path.join(dir, 'docs/launcher.json'), 'utf8'));
    };
    const outOfSync = () =>
        spawnSync(process.execPath, ['scripts/check-project.mjs', '--json'], { cwd: dir, encoding: 'utf8' }).stdout.includes('RESTING_OUT_OF_SYNC');

    write('2027-01-02');
    const resting = build();
    assert.equal(outOfSync(), false);
    write(null);
    // config だけを直しても、画面の言うことは変わらない。作りなおすまで npm run check が知らせる。
    assert.equal(outOfSync(), true);
    const running = build();

    for (const view of ['today', 'week', 'now', 'note']) {
        const quiet = await open(resting, { view });
        assert.equal(quiet.head, '毎週の下書きづくりは休止中です');
        assert.match(quiet.list, /休止中です（2027-01-02 から）/, view);
        assert.doesNotMatch(quiet.list, /日曜/, view);
        assert.match((await open(running, { view })).list, /日曜の夜に/, view);
    }
});

test('休止中は、終わった週の下書きを「今日」に残さず、過去に回す', async () => {
    // launcher.json は作りなおされないので、画面の側で分けないと、何か月たっても「今日」のままになる。
    const resting = launcherOf('2026-08-10', '2026-08-11');
    for (const view of ['today', 'week']) assert.match((await open(resting, { view })).list, /休止中です/, view);
    assert.match((await open(resting, { view: 'past' })).list, /下書きの本文/);

    const running = await open(launcherOf('2026-08-10', null));
    assert.match(running.list, /下書きの本文/);
    assert.match(running.head, /今日はあと 1 件/);
});

test('休止中は、残りの件数をどこにも出さない', async () => {
    const today = jstDateString();
    const resting = await open(launcherOf(today, today));
    assert.match(resting.list, /^今日\n今週\n予備\n/);
    assert.match(resting.list, /下書きの本文/); // 数えないだけで、下書きは出す
    assert.equal(resting.badge, '');

    const running = await open(launcherOf(today, null));
    assert.match(running.list, /^今日\n1\n今週\n1\n予備\n/);
    assert.equal(running.badge, '1');
});

test('一覧を読めていないときは、「まだありません」とも「用意されます」とも言わない', async () => {
    // 圏外で控えも無いと、Service Worker が空の一覧を返してくる。無いのか、読めていないのかは分からない。
    for (const view of ['today', 'week', 'now', 'note', 'done', 'past']) {
        const { head, list } = await open({ posts: [], notes: [] }, { view });
        assert.equal(head, '下書きを読み込めませんでした', view);
        assert.match(list, /もう一度ひらいてください/, view);
        assert.doesNotMatch(list, /まだありません|日曜/, view);
    }
    assert.doesNotMatch((await open({ posts: [], notes: [] }, { view: 'make' })).list, /週次/);
});

test('launcher.json が読めないとき、確かめていない原因を書かない', async () => {
    const { list } = await open({}, { status: 503 });
    assert.match(list, /503/);
    assert.match(list, /もう一度ひらいてください/);
    assert.doesNotMatch(list, /ワークフロー/);
});
