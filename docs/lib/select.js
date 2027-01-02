/**
 * 「どのタブに何を出すか」と「上のひとことに何を書くか」を決める。
 *
 * ここを1ファイルに切り出した理由:
 *   もとは一覧が `date <= today`、上のサマリが `date === today` を見ていて、
 *   前日の出し忘れが1件あると「一覧に2件並んでいるのに『今日はあと1件』」という
 *   食い違いが出ていた。数の定義が2か所にあると必ずずれる。定義をここ1つにする。
 *
 * DOM に触らない純粋関数だけを置く。tests/docs-select.test.mjs が
 * ブラウザを立てずにそのまま import して検証できるようにするためである。
 */

import { addDays, daysBetween, formatMd, isoWeekId, weekdayLabelOf } from './jst-client.js';

/**
 * 「今週ぶん」として扱う週。ここに無い週は過去（アーカイブ）扱いにする。
 *
 * 休止中は launcher.json が作りなおされず、weekIds が古いままになる。そのまま使うと、
 * 終わった週の下書きが何か月たっても「今日」に出つづけるので、ここで外す。
 * いまの週は必ず入れる。空の Set は「ぜんぶ今週ぶん」の意味になるためである。
 */
export function activeWeekIds(data, today) {
  const ids = data.weekIds ?? [];
  if (!data.restingSince) return new Set(ids);
  const now = isoWeekId(today);
  return new Set([now, ...ids.filter((id) => id > now)]);
}

function isDone(state, id) {
  return Boolean(state[id]?.done);
}

/**
 * タブに出す投稿を選ぶ。
 *
 * @param {object} input
 * @param {object[]} input.posts    launcher.json の posts
 * @param {object} input.state      localStorage の中身
 * @param {string} input.view       'today' | 'week' | 'done' | 'past'
 * @param {string} input.today      JST の 'YYYY-MM-DD'
 * @param {Set<string>} [input.activeWeeks] 今週ぶんとして扱う weekId
 */
export function selectPosts({ posts, state, view, today, activeWeeks = null }) {
  const active = (p) => !activeWeeks || activeWeeks.size === 0 || activeWeeks.has(p.weekId);

  if (view === 'done') {
    // 投稿ずみは過去週のものも残す。「先週なにを出したか」を見返せないと、
    // 反応の記録が翌週の生成に届く前に消えてしまう。
    return posts.filter((p) => isDone(state, p.id)).sort(byDateDesc);
  }
  if (view === 'past') {
    // 過去週はぜんぶ出す（投稿ずみかどうかを問わない）。出し忘れの拾い直しにも使う。
    return posts.filter((p) => !active(p)).sort(byDateDesc);
  }

  const undone = posts.filter((p) => active(p) && !isDone(state, p.id));
  if (view === 'today') return undone.filter((p) => p.date <= today).sort(byDateAsc);
  return undone.sort(byDateAsc);
}

/** 「今日タブに出るはずの母数」（投稿ずみを含む）。サマリと空メッセージがこれを共有する。 */
export function todaysPool({ posts, today, activeWeeks = null }) {
  const active = (p) => !activeWeeks || activeWeeks.size === 0 || activeWeeks.has(p.weekId);
  return posts.filter((p) => active(p) && p.date <= today);
}

/**
 * 下書きが無いときに添える「このあとどうなるか」。
 *
 * 毎週の下書きづくりを休んでいるあいだ（config/slots.json の restingSince）に
 * 「日曜の夜に用意されます」と出すと、来ないものを待たせることになる。
 * 無いのは故障ではないので、休んでいることだけを伝える。
 */
export function whatComesNext(restingSince, whenRunning) {
  return restingSince ? `毎週の下書きづくりは休止中です（${restingSince} から）。` : whenRunning;
}

/** ヘッダーのひとこと。一覧と同じ定義から数える。 */
export function summaryOf({ posts, state, today, activeWeeks = null, restingSince = null }) {
  // 休止中は「今日はあと n 件」を出さない。出すと決めていないものの数で、急かすことになる。
  if (restingSince) return '毎週の下書きづくりは休止中です';
  if (posts.length === 0) return '下書きがまだありません';

  const pool = todaysPool({ posts, today, activeWeeks });
  const left = pool.filter((p) => !isDone(state, p.id)).length;
  const total = posts.filter((p) => !activeWeeks || activeWeeks.size === 0 || activeWeeks.has(p.weekId)).length;

  if (pool.length === 0) {
    const next = nextScheduled({ posts, today, activeWeeks });
    return next ? `次は ${formatMd(next.date)}（${weekdayLabelOf(next.date)}）${next.slotLabel}（用意ぜんぶで ${total} 件）` : `用意ぜんぶで ${total} 件`;
  }
  if (left === 0) return `今日のぶんは終わりました（用意ぜんぶで ${total} 件）`;
  return `今日はあと ${left} 件（用意ぜんぶで ${total} 件）`;
}

/** まだ来ていない最初の投稿枠。「次はいつか」を出すのに使う。 */
export function nextScheduled({ posts, today, activeWeeks = null }) {
  const active = (p) => !activeWeeks || activeWeeks.size === 0 || activeWeeks.has(p.weekId);
  return posts.filter((p) => active(p) && p.date > today).sort(byDateAsc)[0] ?? null;
}

/**
 * 一覧が空のときに出す文。
 *
 * 「今日出すぶんは終わりました」を無条件に出すと、まだ一度も投稿していない人にも
 * それが出る（日曜の生成直後がまさにこれで、翌週ぶんしか無い状態になる）。
 * ねぎらうべき場面と、単に予定が無い場面を分ける。
 */
export function emptyMessageFor({ view, posts, state, today, activeWeeks = null, restingSince = null }) {
  const coming = whatComesNext(restingSince, '日曜の夜に翌週ぶんが自動で用意されます。');
  if (posts.length === 0) return `投稿の下書きがまだありません。\n${coming}`;
  if (view === 'done') return 'まだ投稿ずみのものはありません。';
  if (view === 'past') return '過去週のぶんはまだありません。';

  if (view === 'today') {
    const pool = todaysPool({ posts, today, activeWeeks });
    if (pool.length === 0) {
      const next = nextScheduled({ posts, today, activeWeeks });
      if (!next) return `出す予定がありません。\n${coming}`;
      const days = daysBetween(today, next.date);
      const when = days === 1 ? 'あす' : `${formatMd(next.date)}（${weekdayLabelOf(next.date)}）`;
      return `今日ぶんの下書きはありません。\n次は${when}の${next.slotLabel}です。`;
    }
    return '今日出すぶんは終わりました。おつかれさまでした。';
  }

  // 新しい週が来ていないと、今週ぶんは1件も無い。出し終わったわけではないので、ねぎらわない。
  const week = selectPosts({ posts, state: {}, view: 'week', today, activeWeeks });
  if (week.length === 0) return `今週ぶんの下書きはありません。\n${coming}`;
  return '今週ぶんはぜんぶ出し終わりました。おつかれさまでした。';
}

/**
 * 未送信の記録を集める。まとめて Issue にするために使う。
 *
 * 「評価を押したもの」だけでなく「投稿したもの」も集める。
 *
 * 評価だけを送っていたころ、出し忘れはどこにも残らなかった。
 * ［投稿した］は端末のなかにしかなく、「用意したのに出せなかった枠」を
 * 誰も知らないままだった。config/slots.json を見なおすには、そこが要る。
 * 評価を押す気になれない日でも、出したことだけは翌週に届く。
 */
export function unsentRecords({ posts, state }) {
  const byId = new Map(posts.map((p) => [p.id, p]));
  const out = [];
  for (const [id, saved] of Object.entries(state)) {
    if (!saved || saved.sent) continue;
    if (!saved.rating && !saved.done) continue;
    const post = byId.get(id);
    // launcher.json から消えた古い投稿でも、保存時に repo/theme を控えてあるので送れる。
    const repo = post?.repo ?? saved.repo;
    const theme = post?.theme ?? saved.theme;
    const date = post?.date ?? saved.date;
    const weekId = post?.weekId ?? saved.weekId;
    const hook = post?.hook ?? saved.hook ?? null;
    const slot = post?.slot ?? saved.slot ?? null;
    if (!repo || !theme || !date) continue;
    out.push({
      id,
      weekId: weekId ?? '',
      date,
      repo,
      theme,
      hook,
      slot,
      rating: saved.rating ?? null,
      posted: Boolean(saved.done),
    });
  }
  return out.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1));
}

/**
 * 未送信のうち、評価が付いているものだけ。
 *
 * 送信バーの文言を「評価 n 件」と言い切るために要る。
 * 出しただけの記録と評価を混ぜて数えると、押した覚えのない数が画面に出る。
 */
export function unsentRatings({ posts, state }) {
  return unsentRecords({ posts, state }).filter((e) => e.rating);
}

/** 「あすの日付」。空メッセージの言い回しに使う。 */
export function tomorrowOf(today) {
  return addDays(today, 1);
}

/**
 * ［つくる］でアプリをさがす。
 *
 * 52件あるので、一覧をただ並べても選べない。名前を正確に覚えている前提にもできない
 * （「漢字のやつ」しか思い出せないほうがふつうである）。
 * 名前・一言・教科・学年のどれかに当たれば出す。空白で区切ると絞りこみになる。
 */
export function matchApps(apps, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return apps ?? [];
  const words = q.split(/\s+/).filter(Boolean);
  return (apps ?? []).filter((app) => {
    const haystack = [app.name, app.label, app.oneLine, app.subject, app.grade].join(' ').toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

/**
 * 画面の分けかた。
 *
 * ⚠️ 「タブ」と「見るもの（view）」を分けてある。
 *
 *   タブは4つしかないが、view は7つある。今日・今週・予備は同じ「出す」タブの中の
 *   切りかえで、投稿ずみ・過去は「記録」タブの中の切りかえである。
 *
 *   分けている理由は2つ。
 *   ① 送信ずみの Issue に `#now` や `#done` というリンクが残っている。
 *      すでに人の手もとにあるものは、こちらの都合で無効にできない。
 *      view の名前を変えなければ、古いリンクはそのまま正しい場所を開く。
 *   ② 一覧の中身を決めているのは view（selectPosts）である。
 *      タブと1対1にすると、タブを増やすたびに一覧の選び方を書きかえることになる。
 *
 *   もとは7つのタブが横に並んでいた。スマホでは端が切れて横スクロールになり、
 *   ［過去］は画面の外にあった。押せないものが並んでいるのは、無いのと変わらない。
 */
export const TABS = [
    {
        id: 'post',
        label: '出す',
        // 「いま出すもの」がぜんぶここにある。毎日ひらくのはこのタブだけでよい。
        views: [
            { id: 'today', label: '今日' },
            { id: 'week', label: '今週' },
            { id: 'now', label: '予備' },
        ],
    },
    {
        id: 'make',
        label: 'つくる',
        // 「頼んで作ってもらう」ものをここに集める（宣伝ポストと、返信の下書き）。
        views: [{ id: 'make', label: 'つくる' }],
    },
    {
        id: 'note',
        label: 'note',
        views: [{ id: 'note', label: 'note' }],
    },
    {
        id: 'log',
        label: '記録',
        // 出したあとに来る場所。反応を送るのもここ。
        views: [
            { id: 'done', label: '投稿ずみ' },
            { id: 'past', label: '過去' },
        ],
    },
];

/** ハッシュとタブの切りかえで使う view の名前。並びは画面の並びと同じ。 */
export const VIEWS = TABS.flatMap((tab) => tab.views.map((view) => view.id));

/** その view を含むタブ。知らない名前なら最初のタブ。 */
export function tabOfView(view) {
    return TABS.find((tab) => tab.views.some((v) => v.id === view)) ?? TABS[0];
}

/** そのタブを開いたときに最初に見せる view。 */
export function firstViewOf(tabId) {
    const tab = TABS.find((t) => t.id === tabId) ?? TABS[0];
    return tab.views[0].id;
}

/**
 * URL のハッシュから、開くタブと選んでおくアプリを決める。
 *
 * '#done' … 通知の Issue から飛んでくる
 * '#make/Qalc' … アプリ一覧のページ（apps.html）の［投稿をつくる］から飛んでくる。
 *                一覧を見ていて「これの話を書きたい」と思った瞬間に、探しなおさずに始められる。
 *
 * ⚠️ アプリ名は URL から来る文字列である。手元の一覧にあるものだけを通す。
 *    そのまま使うと、リンクを踏ませるだけで画面に任意の文字列を出せることになる。
 */
export function routeFromHash(hash, tabs, appNames = []) {
  const [name, param] = String(hash ?? '').replace(/^#/, '').split('/');
  if (!tabs.includes(name)) return { view: tabs[0], repo: '' };
  if (name !== 'make' || !param) return { view: name, repo: '' };

  let decoded;
  try {
    decoded = decodeURIComponent(param);
  } catch {
    // '%' 単体など、URL として壊れたハッシュ。タブだけ開く。
    return { view: name, repo: '' };
  }
  const known = appNames instanceof Set ? appNames : new Set(appNames);
  return { view: name, repo: known.has(decoded) ? decoded : '' };
}

function byDateAsc(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return (a.hour ?? 0) - (b.hour ?? 0);
}

function byDateDesc(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return (b.hour ?? 0) - (a.hour ?? 0);
}
