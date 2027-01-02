/**
 * 自動の予定と設定の突き合わせのテスト。
 *
 * 休止中は「cron が無い」が正しく、動かしているときは「cron が無い」が故障である。
 * 見た目が同じなので、取りちがえると、止まっているのに誰も気づかない。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { scheduleIssuesOf } from '../scripts/lib/schedule.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 渡した予定だけを持つ、小さな木を作って検査する。 */
function check(t, { restingSince = null, weekly = [], daily = [], slots = ['morning', 'evening'], manual = '  workflow_dispatch:' }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const on = (lines) => ['on:', ...lines, manual, ''].join('\n');
    const table = "            '30 21 * * *') slot=morning ;;\n            '0 11 * * *')  slot=evening ;;\n";

    fs.mkdirSync(path.join(dir, 'config'));
    fs.mkdirSync(path.join(dir, '.github/workflows'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'config/slots.json'), JSON.stringify({ restingSince, slots: slots.map((id) => ({ id, label: id })) }));
    fs.writeFileSync(path.join(dir, '.github/workflows/weekly.yml'), on(weekly));
    fs.writeFileSync(path.join(dir, '.github/workflows/daily-notify.yml'), on(daily) + table);
    return scheduleIssuesOf(dir).map((i) => `${i.severity} ${i.code} ${path.basename(i.file)}`);
}

const WEEKLY_ON = ['  schedule:', "    - cron: '0 11 * * 0'"];
const DAILY_ON = ['  schedule:', "    - cron: '30 21 * * *'", "    - cron: '0 11 * * *'"];
/** ワークフローでの止めかたと同じ形（行のはじめに「# 」） */
const off = (lines) => lines.map((l) => l.replace(/^ {2}/, '  # '));

test('動かしているとき、枠のぶんだけ cron があれば何も言わない', (t) => {
    assert.deepEqual(check(t, { weekly: WEEKLY_ON, daily: DAILY_ON }), []);
});

test('動かしているとき、枠より cron が少なければ知らせる', (t) => {
    assert.deepEqual(check(t, { weekly: WEEKLY_ON, daily: DAILY_ON.slice(0, 2) }), ['warning SLOT_NOT_NOTIFIED daily-notify.yml']);
});

test('休止中なら、cron が1本も無くてよい', (t) => {
    assert.deepEqual(check(t, { restingSince: '2027-01-02' }), []);
    assert.deepEqual(check(t, { restingSince: '2027-01-02', weekly: off(WEEKLY_ON), daily: off(DAILY_ON) }), []);
});

test('休止中と書いていないのに cron が1本も無ければ、どちらのワークフローでも落とす', (t) => {
    // うっかり消した場合も、片方だけ戻して再開した場合もこれ。休止中と区別できないまま通すと、静かに止まる。
    assert.deepEqual(check(t, { weekly: off(WEEKLY_ON), daily: DAILY_ON }), ['error SCHEDULE_MISMATCH weekly.yml']);
    assert.deepEqual(check(t, { weekly: WEEKLY_ON, daily: off(DAILY_ON) }), ['error SCHEDULE_MISMATCH daily-notify.yml']);
});

test('予定の行の字下げがずれていたら、本数が合っていても落とす', (t) => {
    // GitHub はファイルごと読めなくなる。「#」だけを消して再開すると、空白が1つ残ってこの形になる。
    const hashOnly = (lines) => lines.map((l) => ` ${l}`);
    const broken = ['error SCHEDULE_BROKEN weekly.yml', 'error SCHEDULE_BROKEN daily-notify.yml'];
    for (const restingSince of [null, '2027-01-02']) {
        assert.deepEqual(check(t, { restingSince, weekly: hashOnly(WEEKLY_ON), daily: hashOnly(DAILY_ON) }), broken);
        // cron の行だけ、schedule: の行だけを戻した
        assert.deepEqual(check(t, { restingSince, weekly: WEEKLY_ON.slice(1), daily: DAILY_ON.slice(0, 1) }), broken);
        // 1行だけずれた
        assert.deepEqual(check(t, { restingSince, weekly: hashOnly(WEEKLY_ON), daily: [...DAILY_ON.slice(0, 2), ` ${DAILY_ON[2]}`] }), broken);
    }
});

test('予定のあいだにコメントや空行があっても、そのまま数える', (t) => {
    const daily = [DAILY_ON[0], '    # 朝', DAILY_ON[1], '', '    # 夜', DAILY_ON[2]];
    assert.deepEqual(check(t, { weekly: WEEKLY_ON.map((l) => `${l}\r`), daily }), []);
});

test('手で動かす入口が消えたら、休んでいても動かしていても落とす', (t) => {
    // 休止中は、ここが動かす唯一の方法である。
    const gone = ['error NO_MANUAL_START weekly.yml', 'error NO_MANUAL_START daily-notify.yml'];
    assert.deepEqual(check(t, { restingSince: '2027-01-02', manual: '' }), gone);
    assert.deepEqual(check(t, { weekly: WEEKLY_ON, daily: DAILY_ON, manual: '  # workflow_dispatch:' }), gone);
});

test('休止中と書いてあるのに cron が残っていれば、どちらのワークフローでも落とす', (t) => {
    // 再開したのに config を戻し忘れた場合もこれ。画面が「休止中」と言いつづける。
    assert.deepEqual(check(t, { restingSince: '2027-01-02', weekly: WEEKLY_ON }), ['error SCHEDULE_MISMATCH weekly.yml']);
    assert.deepEqual(check(t, { restingSince: '2027-01-02', daily: DAILY_ON.slice(0, 2) }), ['error SCHEDULE_MISMATCH daily-notify.yml']);
});

test('休止中でも、枠を足したのに通知の対応表が無ければ知らせる', (t) => {
    const slots = ['morning', 'evening', 'noon'];
    assert.deepEqual(check(t, { restingSince: '2027-01-02', slots }), ['warning SLOT_NOT_NOTIFIED daily-notify.yml']);
});

test('いまのリポジトリは食いちがっていない', () => {
    assert.deepEqual(scheduleIssuesOf(ROOT), []);
});
