/**
 * 自動の予定（日曜の週次と、枠ごとの通知）が、設定と食いちがっていないかを見る。
 *
 *   動かしているとき（config/slots.json の restingSince が null）
 *     … 枠のぶんだけ通知の cron があること。週次にも cron があること。
 *   休んでいるとき（restingSince に日付）
 *     … cron が1本も無いこと。
 *
 * ⚠️ 「cron が無い」だけを見て、休止中とみなしてはいけない。
 *    うっかり消したのと区別がつかず、画面は「日曜の夜に用意されます」と言いつづける。
 *    画面（docs/）からは .github/ を読めないので、休んでいることは config に書く。
 *
 * ⚠️ check-project.mjs から切り出してあるのは、--self-test が写しを壊して確かめるため
 *    （giga-part1.mjs と同じ）。設定もワークフローも、渡された root の木から読むこと。
 */
import path from 'node:path';
import { readJson, readText } from './io.mjs';

const SLOTS = 'config/slots.json';
const WEEKLY = '.github/workflows/weekly.yml';
const DAILY = '.github/workflows/daily-notify.yml';

/** 動いている cron の本数。「# - cron:」のように止めてある行は数えない。 */
function cronCountOf(yaml) {
    return (yaml.match(/^\s*-\s*cron:/gm) ?? []).length;
}

/** @returns {{severity:string, code:string, message:string, file:string}[]} */
export function scheduleIssuesOf(root) {
    const { slots = [], restingSince = null } = readJson(path.join(root, SLOTS));
    const weekly = readText(path.join(root, WEEKLY));
    const daily = readText(path.join(root, DAILY));
    // ファイルが無いことは、check-project.mjs の 1. が知らせる。
    if (weekly === null || daily === null) return [];

    const issues = [];
    const error = (code, message, file) => issues.push({ severity: 'error', code, message, file });
    const warn = (code, message, file) => issues.push({ severity: 'warning', code, message, file });

    // case 文の「'<cron>') slot=<id> ;;」から対応表を読む。
    // 休んでいるあいだも見る。ずれたまま再開すると、その枠だけ知らせが届かない。
    const mapped = new Set([...daily.matchAll(/\)\s*slot=([a-z0-9_-]+)\s*;;/gi)].map((m) => m[1]));
    for (const slot of slots) {
        if (!mapped.has(slot.id)) {
            warn(
                'SLOT_NOT_NOTIFIED',
                `config/slots.json の枠「${slot.label}（${slot.id}）」に対応する通知がありません。` +
                    'この枠は誰にも知らされないので、出し忘れます',
                DAILY
            );
        }
    }
    for (const id of mapped) {
        if (!slots.some((s) => s.id === id)) {
            warn(
                'SLOT_NOT_DEFINED',
                `通知が枠「${id}」を指していますが、config/slots.json にありません。この通知は必ず空振りします`,
                DAILY
            );
        }
    }

    if (restingSince) {
        for (const [file, yaml] of [[WEEKLY, weekly], [DAILY, daily]]) {
            const crons = cronCountOf(yaml);
            if (crons === 0) continue;
            error(
                'SCHEDULE_MISMATCH',
                `休止中（config/slots.json の restingSince: ${restingSince}）なのに、cron が ${crons} 本動いています。` +
                    '再開したのなら restingSince を null にしてください。そのままだと、画面が「休止中」と言いつづけます',
                file
            );
        }
        return issues;
    }

    if (cronCountOf(weekly) === 0) {
        error(
            'SCHEDULE_MISMATCH',
            '週次に cron がありません。画面は「日曜の夜に用意されます」と言いつづけます。' +
                '休むのなら、config/slots.json の restingSince に休みはじめた日を書いてください',
            WEEKLY
        );
    }
    const crons = cronCountOf(daily);
    if (crons < slots.length) {
        warn('SLOT_NOT_NOTIFIED', `枠が ${slots.length} 個あるのに cron が ${crons} 本しかありません`, DAILY);
    }
    return issues;
}
