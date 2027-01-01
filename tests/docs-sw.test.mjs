/**
 * 圏外で開いたときに、前に見た下書きが出るかの検証。
 *
 * docs/sw.js を、にせもののブラウザの中でそのまま動かして確かめる（字面は見ない）。
 *
 * なぜ要るのか（2027-01-01 に見つかった）:
 *   sw.js には「圏外のときだけ、前回の内容を返す」と書いてあり、offline.html も
 *   「一度開いたことがあれば画面に残っています」と約束していた。
 *   ところが、返すほうだけがあって、**控えるほうがどこにも無かった**。
 *   画面は出るのに一覧だけが空になり、「投稿の下書きがまだありません」と言う。
 *   電波があるあいだは正しく動くので、使っていても気づけない。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../docs/sw.js', import.meta.url), 'utf8');
const HOME = 'https://launcher.example/';

/** 端末を1台つくる。site が配信元で、site.offline を true にすると何も届かなくなる。 */
function makeDevice() {
    const stores = new Map();
    const site = { offline: false, list: '先週の下書き', status: 200 };
    const hrefOf = (target) => new URL(typeof target === 'string' ? target : target.url, HOME).href;

    const fetchSite = async (target) => {
        if (site.offline) throw new TypeError('Failed to fetch');
        const { pathname } = new URL(hrefOf(target));
        if (pathname === '/launcher.json') return new Response(site.list, { status: site.status });
        return new Response(`${pathname} の中身`);
    };

    class Cache {
        saved = new Map();
        async put(target, res) {
            this.saved.set(hrefOf(target), await res.text());
        }
        async addAll(targets) {
            await Promise.all(targets.map(async (t) => this.put(t, await fetchSite(t))));
        }
        async match(target) {
            const hit = this.saved.get(hrefOf(target));
            return hit === undefined ? undefined : new Response(hit);
        }
    }
    const caches = {
        open: async (name) => stores.get(name) ?? stores.set(name, new Cache()).get(name),
        keys: async () => [...stores.keys()],
        delete: async (name) => stores.delete(name),
        match: async (target) => {
            for (const cache of stores.values()) {
                const hit = await cache.match(target);
                if (hit) return hit;
            }
            return undefined;
        },
    };

    /** sw.js を起こして、入れて、有効にする。version を渡すと、その版の sw.js として動かす。 */
    const install = async (version = null) => {
        const listeners = {};
        const self = {
            location: new URL('sw.js', HOME),
            clients: { claim: async () => {} },
            skipWaiting: async () => {},
            addEventListener: (type, fn) => {
                listeners[type] = fn;
            },
        };
        const source = version ? SOURCE.replace(/const VERSION = '[^']*'/, `const VERSION = '${version}'`) : SOURCE;
        vm.runInNewContext(source, { self, caches, fetch: fetchSite, Response, URL, console });

        const fire = async (type, init) => {
            const waits = [];
            let answer;
            listeners[type]({ ...init, waitUntil: (p) => waits.push(p), respondWith: (p) => (answer = p) });
            const res = await answer;
            await Promise.all(waits);
            return res;
        };
        await fire('install');
        await fire('activate');
        return async (url) => {
            const res = await fire('fetch', { request: { method: 'GET', url: hrefOf(url) } });
            return res.text();
        };
    };
    return { site, caches, install };
}

test('1回開いただけの端末でも、圏外で前の下書きが出る', async () => {
    // はじめて開いた回の launcher.json は、Service Worker を通らずに画面へ届く。
    const { site, install } = makeDevice();
    const open = await install();
    site.offline = true;
    assert.equal(await open('launcher.json'), '先週の下書き');
});

test('電波があるときは、いつも新しいほうを出す', async () => {
    // 控えを先に返すと「新しい週の投稿がいつまでも出てこない」になる。
    const { site, install } = makeDevice();
    const open = await install();
    site.list = '今週の下書き';
    assert.equal(await open('launcher.json'), '今週の下書き');
    site.offline = true;
    assert.equal(await open('launcher.json'), '今週の下書き');
});

test('404 や 503 の中身を、下書きとして覚えない', async () => {
    const { site, install } = makeDevice();
    const open = await install();
    for (const status of [404, 503]) {
        Object.assign(site, { status, list: '読めないもの', offline: false });
        await open('launcher.json');
        site.offline = true;
        assert.equal(await open('launcher.json'), '先週の下書き', `${status} を覚えています`);
    }
});

test('画面が新しい版に入れかわっても、控えは残る', async () => {
    const { site, caches, install } = makeDevice();
    await install('vOLD');
    await caches.open('keisan-card-static-v1'); // 同じ端末にある、ほかのアプリの控え
    site.status = 503; // 入れかわるときに、ちょうど読めなかった
    const open = await install('vNEW');
    site.offline = true;
    assert.equal(await open('launcher.json'), '先週の下書き');

    const names = await caches.keys();
    assert.ok(!names.some((name) => name.includes('vOLD')), `古い版の控えが残っています: ${names}`);
    assert.ok(names.includes('keisan-card-static-v1'), 'ほかのアプリの控えを消しています');
});

test('控えが1つも無いときは、空の一覧を返す（画面は出せる）', async () => {
    const { site, install } = makeDevice();
    site.status = 404; // 週次がまだ一度も動いていない
    const open = await install();
    site.offline = true;
    assert.deepEqual(JSON.parse(await open('launcher.json')), { posts: [], notes: [] });
});
