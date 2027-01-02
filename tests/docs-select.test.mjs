/**
 * 「どのタブに何を出すか」と「上のひとことに何と書くか」の検証。
 *
 * ここがずれると、一覧に2件並んでいるのに「今日はあと1件」と出る、
 * まだ一度も投稿していないのに「今日出すぶんは終わりました」と出る、
 * といった食い違いが起きる。どちらも実際に起きていた。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
    TABS,
    VIEWS,
    activeWeekIds,
    emptyMessageFor,
    firstViewOf,
    matchApps,
    routeFromHash,
    selectPosts,
    summaryOf,
    tabOfView,
    todaysPool,
    unsentRatings,
    unsentRecords,
} from '../docs/lib/select.js';

const WEEK = '2026-W33';
const PAST = '2026-W32';

function post(id, date, extra = {}) {
    return {
        id,
        weekId: WEEK,
        date,
        hour: 7,
        slot: 'morning',
        slotLabel: '朝',
        repo: 'Typa',
        theme: 'intro',
        themeLabel: 'アプリ紹介',
        text: 'ほんぶん',
        ...extra,
    };
}

const active = new Set([WEEK]);

test('今日タブは「今日以前・未投稿」を出す', () => {
    const posts = [post('a', '2026-08-09'), post('b', '2026-08-10'), post('c', '2026-08-11')];
    const got = selectPosts({ posts, state: {}, view: 'today', today: '2026-08-10', activeWeeks: active });
    assert.deepEqual(got.map((p) => p.id), ['a', 'b']);
});

test('投稿ずみにしたものは今日タブから消える', () => {
    const posts = [post('a', '2026-08-09'), post('b', '2026-08-10')];
    const state = { a: { done: true } };
    const got = selectPosts({ posts, state, view: 'today', today: '2026-08-10', activeWeeks: active });
    assert.deepEqual(got.map((p) => p.id), ['b']);
});

test('サマリと今日タブが同じ母数を数える（前日の出し忘れを含む）', () => {
    // 以前はサマリが date === today、一覧が date <= today を見ていて、
    // 前日ぶんが残っていると数が食い違った。
    const posts = [post('a', '2026-08-09'), post('b', '2026-08-10')];
    const shown = selectPosts({ posts, state: {}, view: 'today', today: '2026-08-10', activeWeeks: active });
    const summary = summaryOf({ posts, state: {}, today: '2026-08-10', activeWeeks: active });
    assert.equal(shown.length, 2);
    assert.match(summary, /あと 2 件/);
});

test('今日ぶんの割当が無いときは「終わりました」と言わず、次の予定を出す', () => {
    // 日曜の夜に翌週ぶんだけができた直後がこの状態。
    // ここで「おつかれさまでした」と出すのは、まだ何もしていない人に対して嘘になる。
    const posts = [post('a', '2026-08-10'), post('b', '2026-08-11')];
    const message = emptyMessageFor({ view: 'today', posts, state: {}, today: '2026-08-07', activeWeeks: active });
    assert.doesNotMatch(message, /終わりました/);
    assert.match(message, /8\/10/);

    const summary = summaryOf({ posts, state: {}, today: '2026-08-07', activeWeeks: active });
    assert.match(summary, /次は 8\/10/);
});

test('今日ぶんを全部出し終えたときだけ「終わりました」と出す', () => {
    const posts = [post('a', '2026-08-10')];
    const state = { a: { done: true } };
    const message = emptyMessageFor({ view: 'today', posts, state, today: '2026-08-10', activeWeeks: active });
    assert.match(message, /終わりました/);
});

test('下書きが1件も無いときは、その旨を出す', () => {
    const message = emptyMessageFor({ view: 'today', posts: [], state: {}, today: '2026-08-10', activeWeeks: active });
    assert.match(message, /下書きがまだありません/);
});

test('今週ぶんが1件も無いときは「出し終わりました」とねぎらわない', () => {
    // 週は変わったのに、その週の下書きが来ていない状態。
    const old = [post('old', '2026-08-03', { weekId: PAST })];
    const none = emptyMessageFor({ view: 'week', posts: old, state: {}, today: '2026-08-10', activeWeeks: active });
    assert.match(none, /今週ぶんの下書きはありません/);

    const done = emptyMessageFor({ view: 'week', posts: [post('a', '2026-08-10')], state: { a: { done: true } }, today: '2026-08-10', activeWeeks: active });
    assert.match(done, /出し終わりました/);
});

test('休止中は「日曜の夜に用意されます」と約束しない', () => {
    const at = { state: {}, today: '2026-08-10', activeWeeks: active };
    const old = [post('old', '2026-08-03', { weekId: PAST })];
    // 1件も無い・今日の予定が無い・今週ぶんが無い
    for (const [view, posts] of [['today', []], ['today', old], ['week', old]]) {
        const resting = emptyMessageFor({ view, posts, ...at, restingSince: '2026-08-09' });
        assert.match(resting, /休止中です（2026-08-09 から）/);
        assert.doesNotMatch(resting, /日曜/);

        const running = emptyMessageFor({ view, posts, ...at, restingSince: null });
        assert.match(running, /日曜の夜に翌週ぶんが自動で用意されます/);
    }
});

test('休止中のひとことは、出さなかったぶんの数で急かさない', () => {
    // 出すと決めていないので、残りの数は急かすだけになる。
    const posts = [post('a', '2026-08-09'), post('b', '2026-08-10')];
    const at = { posts, state: {}, today: '2026-12-01', activeWeeks: active };
    assert.equal(summaryOf({ ...at, restingSince: '2026-08-11' }), '毎週の下書きづくりは休止中です');
    assert.match(summaryOf({ ...at, restingSince: null }), /あと 2 件/);
});

test('休止中は、いまの週と、これからの週だけを「今週ぶん」とみなす', () => {
    const data = { weekIds: ['2026-W53', '2027-W01'], restingSince: '2027-01-02' };
    const at = (today, more) => [...activeWeekIds({ ...data, ...more }, today)];
    assert.deepEqual(at('2027-01-03'), ['2026-W53', '2027-W01']); // 手で作った来週ぶんも出す
    assert.deepEqual(at('2027-01-04'), ['2027-W01']);
    assert.deepEqual(at('2027-02-15'), ['2027-W07']); // 空にしない。空は「ぜんぶ今週ぶん」になる
    assert.deepEqual(at('2027-02-15', { restingSince: null }), data.weekIds);
});

test('あすが次の予定なら「あす」と書く', () => {
    const posts = [post('a', '2026-08-11')];
    const message = emptyMessageFor({ view: 'today', posts, state: {}, today: '2026-08-10', activeWeeks: active });
    assert.match(message, /あす/);
});

test('過去タブは今週ぶんに入っていない週を出す', () => {
    const posts = [post('a', '2026-08-10'), post('old', '2026-08-03', { weekId: PAST })];
    const got = selectPosts({ posts, state: {}, view: 'past', today: '2026-08-10', activeWeeks: active });
    assert.deepEqual(got.map((p) => p.id), ['old']);

    // 今週ぶんのタブには過去週が混ざらない
    const week = selectPosts({ posts, state: {}, view: 'week', today: '2026-08-10', activeWeeks: active });
    assert.deepEqual(week.map((p) => p.id), ['a']);
});

test('投稿ずみタブは過去週のものも残す（反応を記録するため）', () => {
    const posts = [post('a', '2026-08-10'), post('old', '2026-08-03', { weekId: PAST })];
    const state = { a: { done: true }, old: { done: true } };
    const got = selectPosts({ posts, state, view: 'done', today: '2026-08-10', activeWeeks: active });
    assert.deepEqual(got.map((p) => p.id), ['a', 'old']); // 新しい順
});

test('todaysPool は投稿ずみも含む母数を返す', () => {
    const posts = [post('a', '2026-08-09'), post('b', '2026-08-11')];
    assert.equal(todaysPool({ posts, today: '2026-08-10', activeWeeks: active }).length, 1);
});

test('未送信の評価だけを集める', () => {
    const posts = [post('a', '2026-08-10'), post('b', '2026-08-11')];
    const state = {
        a: { done: true, rating: 'good' },
        b: { done: true, rating: 'bad', sent: true },
    };
    const got = unsentRatings({ posts, state });
    assert.deepEqual(got.map((e) => e.id), ['a']);
    assert.equal(got[0].theme, 'intro');
    assert.equal(got[0].repo, 'Typa');
});

test('launcher.json から消えた投稿でも、控えてある情報から送れる', () => {
    // 評価を押したあと週が入れかわると、post が見つからなくなる。
    // そこで取りこぼすと、記録した意味が消える。
    const state = {
        'zzz-2026-01-01-morning': {
            done: true,
            rating: 'good',
            repo: 'Qalc',
            theme: 'pain',
            date: '2026-01-01',
            weekId: '2026-W01',
        },
    };
    const got = unsentRatings({ posts: [], state });
    assert.equal(got.length, 1);
    assert.equal(got[0].repo, 'Qalc');
});

test('手がかりが足りない記録は送らない（壊れた入力を投げ返さない）', () => {
    const state = { broken: { done: true, rating: 'good' } };
    assert.equal(unsentRatings({ posts: [], state }).length, 0);
});

/* ── 「出した」だけの記録も送る ─────────────────────
 *
 * 評価だけを送っていたころ、出し忘れはどこにも残らなかった。
 * ［投稿した］は端末のなかにしかなく、「用意したのに出せなかった枠」を
 * 誰も知らないままだった。config/slots.json を見なおすには、そこが要る。 */

test('評価が無くても、出したものは送る対象になる', () => {
    const posts = [post('a', '2026-08-10'), post('b', '2026-08-11')];
    const state = {
        a: { done: true }, // 出しただけ
        b: { done: true, rating: 'good' }, // 出して評価も付けた
    };
    const got = unsentRecords({ posts, state });
    assert.deepEqual(got.map((e) => e.id), ['a', 'b']);
    assert.equal(got[0].rating, null);
    assert.equal(got[0].posted, true);
    assert.equal(got[1].rating, 'good');
});

test('unsentRatings は評価が付いているものだけを返す', () => {
    // 送信バーの文言が「反応 n 件」と言い切れるように、数え方を分けてある。
    const posts = [post('a', '2026-08-10'), post('b', '2026-08-11')];
    const state = { a: { done: true }, b: { done: true, rating: 'bad' } };
    assert.deepEqual(unsentRatings({ posts, state }).map((e) => e.id), ['b']);
    assert.equal(unsentRecords({ posts, state }).length, 2);
});

test('出しても評価もしていないものは送らない', () => {
    const posts = [post('a', '2026-08-10')];
    assert.equal(unsentRecords({ posts, state: { a: { step: 1 } } }).length, 0);
});

test('送信ずみのものは送らない', () => {
    const posts = [post('a', '2026-08-10')];
    assert.equal(unsentRecords({ posts, state: { a: { done: true, sent: true } } }).length, 0);
});

test('hook を控えてあれば一緒に送る', () => {
    const posts = [post('a', '2026-08-10', { hook: 'scene' })];
    assert.equal(unsentRecords({ posts, state: { a: { done: true } } })[0].hook, 'scene');
});

test('launcher.json から消えていても、控えた hook から送れる', () => {
    const state = {
        'zzz-2026-01-01-morning': {
            done: true,
            repo: 'Qalc',
            theme: 'pain',
            date: '2026-01-01',
            weekId: '2026-W01',
            hook: 'confess',
        },
    };
    const got = unsentRecords({ posts: [], state });
    assert.equal(got.length, 1);
    assert.equal(got[0].hook, 'confess');
    assert.equal(got[0].posted, true);
});

/* ── ［つくる］でアプリをさがす ───────────────── */

const APPS = [
    { name: 'KANJI_Town', label: '漢字の町', oneLine: '漢字を町づくりで覚える', subject: '国語', grade: '小3〜6' },
    { name: 'Qalc', label: '計算の確認', oneLine: '計算の答え合わせを一度に', subject: '算数', grade: '小1〜6' },
    { name: 'Typa', label: 'タイピング', oneLine: 'ローマ字入力の練習', subject: '国語', grade: '小3〜6' },
];

test('名前・一言・教科のどれからでもさがせる', () => {
    assert.deepEqual(matchApps(APPS, 'kanji').map((a) => a.name), ['KANJI_Town']);
    assert.deepEqual(matchApps(APPS, '算数').map((a) => a.name), ['Qalc']);
    assert.deepEqual(matchApps(APPS, 'ローマ字').map((a) => a.name), ['Typa']);
    assert.deepEqual(matchApps(APPS, '国語').map((a) => a.name), ['KANJI_Town', 'Typa']);
});

test('空白で区切ると絞りこみになる', () => {
    assert.deepEqual(matchApps(APPS, '国語 タイピング').map((a) => a.name), ['Typa']);
    assert.deepEqual(matchApps(APPS, '国語 算数'), []);
});

test('何も入れなければ全部出す', () => {
    assert.equal(matchApps(APPS, '').length, 3);
    assert.equal(matchApps(APPS, '   ').length, 3);
    assert.equal(matchApps(null, 'あ').length, 0);
});

/* ── タブと、その中の切りかえ ─────────────────── */

test('タブは4つで、7つの view がそのどれかに入っている', () => {
    // タブが増えるほど、毎日ひらく画面から遠いものが増える。
    // 「4つに集約した」という前提が崩れたら、ここで気づけるようにしておく。
    assert.equal(TABS.length, 4);
    assert.deepEqual(TABS.map((t) => t.id), ['post', 'make', 'note', 'log']);

    // ⚠️ view の名前は変えない。送信ずみの Issue に #now / #done のリンクが残っている。
    assert.deepEqual(VIEWS, ['today', 'week', 'now', 'make', 'note', 'done', 'past']);
});

test('どの view からでも、それを含むタブが引ける', () => {
    assert.equal(tabOfView('today').id, 'post');
    assert.equal(tabOfView('now').id, 'post');
    assert.equal(tabOfView('done').id, 'log');
    assert.equal(tabOfView('past').id, 'log');
    assert.equal(tabOfView('note').id, 'note');
    // 知らない名前でも画面は出す（最初のタブに落とす）
    assert.equal(tabOfView('しらない').id, 'post');
});

test('タブを押したら、そのタブの最初のものが出る', () => {
    // 前に見ていた中身を覚えていると、［記録］を押したのに［過去］が出る、
    // という「押した名前と出るものが違う」状態になる。
    assert.equal(firstViewOf('post'), 'today');
    assert.equal(firstViewOf('log'), 'done');
    assert.equal(firstViewOf('make'), 'make');
    assert.equal(firstViewOf('しらない'), 'today');
});

/* ── ハッシュから行き先を決める ─────────────────── */

const NAMES = APPS.map((a) => a.name);

test('通知から #done で飛んでこられる', () => {
    assert.deepEqual(routeFromHash('#done', VIEWS, NAMES), { view: 'done', repo: '' });
    assert.deepEqual(routeFromHash('', VIEWS, NAMES), { view: 'today', repo: '' });
    assert.deepEqual(routeFromHash('#しらないタブ', VIEWS, NAMES), { view: 'today', repo: '' });
});

test('アプリ一覧から #make/<アプリ名> で飛んでこられる', () => {
    assert.deepEqual(routeFromHash('#make/Qalc', VIEWS, NAMES), { view: 'make', repo: 'Qalc' });
    assert.deepEqual(routeFromHash('#make/KANJI_Town', VIEWS, NAMES), { view: 'make', repo: 'KANJI_Town' });
});

test('知らないアプリ名は通さない（URL は外から来る）', () => {
    // ここを素通しすると、リンクを踏ませるだけで画面に任意の文字列を出せる。
    assert.deepEqual(routeFromHash('#make/よそのアプリ', VIEWS, NAMES), { view: 'make', repo: '' });
    assert.deepEqual(routeFromHash('#make/<img src=x>', VIEWS, NAMES), { view: 'make', repo: '' });
    assert.deepEqual(routeFromHash('#make/%E4%B8%8D%E6%98%8E', VIEWS, NAMES), { view: 'make', repo: '' });
});

test('URL として壊れたハッシュでも落ちない', () => {
    // decodeURIComponent('%') は例外を投げる。画面が丸ごと出なくなってはいけない。
    assert.deepEqual(routeFromHash('#make/%', VIEWS, NAMES), { view: 'make', repo: '' });
});

test('#make だけならアプリは選ばれない', () => {
    assert.deepEqual(routeFromHash('#make', VIEWS, NAMES), { view: 'make', repo: '' });
});
