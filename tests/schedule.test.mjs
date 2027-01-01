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
function check(t, { restingSince = null, weekly = [], daily = [], slots = ['morning', 'evening'] }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const on = (lines) => ['on:', ...lines, '  workflow_dispatch:', ''].join('\n');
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

test('休止中と書いていないのに週次の cron が無ければ落とす', (t) => {
    // うっかり消した場合がこれ。休止中と区別できないまま通すと、静かに止まる。
    assert.deepEqual(check(t, { weekly: off(WEEKLY_ON), daily: DAILY_ON }), ['error SCHEDULE_MISMATCH weekly.yml']);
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
