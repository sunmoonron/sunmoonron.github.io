// chat/core/pool.js alone, in plain Node (v4.0, the transport: sockets and answers). The relays are sockets made here
// and driven by hand, and time is a clock the test moves: nothing waits and nothing is left to chance. The file runs
// in a context of its own, with its own WebSocket, timers and Math.random, so nothing of this process is swapped.
// What is pinned:
//   - checkAlive asks each relay under its own name: relays asked in the same instant all stay open, and one that
//     says nothing is let go and dialled at once;
//   - a socket's handlers act only while it is the relay's socket (stop, start, and a late "close" dial nothing);
//   - a socket that never opens is given up after 10 s; the waits between tries are jittered; "online" dials at once;
//   - a subscription hears only the relays it went to;
//   - publish: the first OK is the tick, who said what is known afterwards, "rate-limited:" gets one more try, a
//     "pow:" refusal says the bits it asks, everyone refusing is false at once, a relay that opens in time is included;
//   - CLOSED is a refusal: a lasting subscription is asked again with a growing wait, a one-shot says eose: false;
//   - the last NOTICE of each relay is kept; AUTH is answered only for a host that says so, by a throwaway key;
//   - the outbox: what the own relay is owed goes to it, and to it alone, a moment after it opens and every few
//     minutes while the pool runs, unchanged, oldest first, until it says OK; it is written down in the table and a
//     later page sends it; the oldest make room past 300; a relay that wants more work gets the box mined again; a no
//     that will not change is taken after three; and of two tabs, one sends.
//   - catching up (stage 3): a question asked once goes out under a name that says nothing, and its answer says what
//     each relay sent for it, met before or not; its time can count from the last thing a relay sent; a lasting
//     question can be worded afresh for each relay each time it is put; reconcile() holds a negentropy conversation
//     on one relay's socket, hears only that socket for it, and tells "does not do this" from "could not be asked".
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { test, expect } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..', '..');
const BUNDLE = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'nostr.bundle.js'), 'utf8');
const N = new Function(BUNDLE + '\n; return NostrTools;')();
// (the pool gets a NostrTools of its own, made inside its context: the library takes an event only from its own realm)
const LIB = new vm.Script(BUNDLE, { filename: 'nostr.bundle.js' });
const POOL = fs.readFileSync(path.join(ROOT, 'chat', 'core', 'pool.js'), 'utf8');
const STORE = fs.readFileSync(path.join(ROOT, 'chat', 'core', 'store.js'), 'utf8');
const SYNC = fs.readFileSync(path.join(ROOT, 'chat', 'core', 'sync.js'), 'utf8');
const { negIdList } = require('../relay-world');
const A = 'wss://a.example', B = 'wss://b.example', C = 'wss://c.example', OWN = 'wss://own.example';
/** Plain data again: what the pool hands back was made in its own context, with that context's Object and Array. */
const plain = (o) => JSON.parse(JSON.stringify(o));
const sk = N.generateSecretKey();
/** an ordinary signed event */
const note = (content = 'x', kind = 1) => N.finalizeEvent({ kind, created_at: 1700000000, tags: [], content }, sk);
/** a sealed box as the pool sees one: kind 1059, signed by a key used once */
const box = (content = 'x') => N.finalizeEvent({ kind: 1059, created_at: 1700000000, tags: [['p', 'aa'.repeat(32)]], content }, N.generateSecretKey());

/** The pool on relays made here. `relays`: the host's config.relays. `page`: more for its window (a navigator, a localStorage). */
function rig(relays = { all: [A, B, C, OWN], own: OWN }, page = {}) {
    const sockets = [], timers = new Map(), listeners = {}, warned = [];
    let now = 0, seq = 0;
    const rnd = { value: 0.5 };                               // Math.random as the pool sees it (0.5: a wait is exactly its length)
    class Socket {
        constructor(url) { this.url = url; this.sent = []; this.closed = false; sockets.push(this); }
        send(text) { if (this.closed) throw new Error('socket closed'); this.sent.push(JSON.parse(text)); }
        close() { this.closed = true; }                       // (a real socket says "close" later, if ever: shut() is that)
    }
    const window = { SealedChat: { config: { relays } }, addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); }, ...page };
    const ctx = vm.createContext({
        window, WebSocket: Socket, random: () => rnd.value, crypto: globalThis.crypto, TextEncoder, TextDecoder,
        setTimeout: (fn, ms = 0) => { const id = ++seq; timers.set(id, { id, at: now + ms, fn }); return id; },
        clearTimeout: (id) => { timers.delete(id); },
        console: { warn: (...a) => warned.push(a.join(' ')), log() {}, error: (...a) => warned.push(a.join(' ')) }
    });
    vm.runInContext('Math.random = () => random();', ctx);
    LIB.runInContext(ctx);
    vm.runInContext(STORE, ctx, { filename: 'store.js' });   // (the tables: with no IndexedDB here, the ones kept in memory)
    if (!page.noSync) vm.runInContext(SYNC, ctx, { filename: 'sync.js' });   // (the negentropy conversation: reconcile() lends it a socket)
    vm.runInContext(POOL, ctx, { filename: 'pool.js' });
    const pool = window.SealedChat.pool;
    /** every promise that can go on has gone on */
    const settle = () => new Promise(r => setImmediate(r));
    const r = {
        pool, sockets, warned, rnd, listeners, settle, tables: () => window.SealedChat.store.memory(),
        get now() { return now; },
        /** Let time pass: each timer due in that span runs at its own moment, in order. */
        async pass(ms) {
            const end = now + ms;
            for (;;) {
                await settle();
                const due = [...timers.values()].filter(t => t.at <= end).sort((x, y) => x.at - y.at || x.id - y.id)[0];
                if (!due) break;
                timers.delete(due.id); now = due.at; due.fn();
            }
            now = end;
            await settle();
        },
        last: (url) => sockets.filter(s => s.url === url).pop(),
        open: (ws) => { if (ws.onopen) ws.onopen(); },
        say: (ws, frame) => { if (ws.onmessage) ws.onmessage({ data: JSON.stringify(frame) }); },
        shut: (ws) => { ws.closed = true; if (ws.onclose) ws.onclose(); },
        /** start the pool and open every socket it dialled */
        up() { pool.start(); sockets.forEach(ws => r.open(ws)); return r; },
        /** how many times a relay's current socket was sent a frame of this kind (and, for REQ, of this name) */
        count: (url, type, name) => r.last(url).sent.filter(f => f[0] === type && (name === undefined || f[1] === name)).length
    };
    return r;
}
const probeOf = (ws) => ws.sent.filter(f => f[0] === 'REQ' && /^alive-/.test(f[1])).pop();

test.describe('sockets', () => {
    test('checkAlive: relays asked in the same instant each answer for themselves; none is closed, none dialled again', async () => {
        const r = rig().up();
        r.rnd.value = 0.25;                                   // (so the four probes even get the same name: what used to close the healthy ones)
        r.pool.checkAlive();
        const probes = r.sockets.map(probeOf);
        expect(probes.map(p => p && p[2])).toEqual(Array(4).fill({ kinds: [21059], limit: 1 }));
        r.sockets.forEach((ws, i) => r.say(ws, ['EOSE', probes[i][1]]));
        await r.pass(7000);
        expect(r.sockets.map(ws => ws.closed)).toEqual([false, false, false, false]);
        expect(r.sockets.length).toBe(4);
        expect(r.pool.connectedCount()).toBe(4);
        expect(r.sockets.map(ws => ws.sent.filter(f => f[0] === 'CLOSE').length)).toEqual([1, 1, 1, 1]);   // each probe was closed again
    });

    test('checkAlive: a relay that says nothing is let go and dialled at once, alone; another relay\'s answer is not its answer', async () => {
        const r = rig().up();
        r.rnd.value = 0.25;
        r.pool.checkAlive();
        const name = probeOf(r.sockets[0])[1];
        expect(r.sockets.map(ws => probeOf(ws)[1])).toEqual(Array(4).fill(name));
        // three answer; the third relay (C) is a dead socket that still looks open
        [0, 1, 3].forEach(i => r.say(r.sockets[i], ['EOSE', name]));
        await r.pass(5999);
        expect(r.sockets.length).toBe(4);
        await r.pass(1);
        expect(r.sockets.length).toBe(5);                     // dialled the moment the wait was over, not a backoff later
        expect(r.sockets[4].url).toBe(C);
        expect([r.sockets[2].closed, r.sockets[2].onmessage, r.sockets[2].onclose]).toEqual([true, null, null]);
        expect([0, 1, 3].map(i => r.sockets[i].closed)).toEqual([false, false, false]);
        expect([r.pool.isOpen(C), r.pool.connectedCount()]).toEqual([false, 3]);
        r.open(r.sockets[4]);
        expect(r.pool.connectedCount()).toBe(4);
        // a relay that will not take the question says CLOSED: that is a sign of life too
        r.pool.checkAlive();
        r.sockets.filter(ws => !ws.closed).forEach(ws => r.say(ws, ['CLOSED', probeOf(ws)[1], 'blocked: not here']));
        await r.pass(7000);
        expect(r.sockets.length).toBe(5);
    });

    test('checkAlive: a relay that passes over the question but goes on talking is alive; what it says in the first second (frames that waited in a frozen page) is not a sign of life', async () => {
        const r = rig({ all: [A, B], own: A }).up();
        const got = [];
        r.pool.sub('live', [{ kinds: [1] }], (ev) => got.push(ev.id));
        r.pool.checkAlive();
        // both say something under another name right away: heard as ever, but no answer to the question
        const early = [note('waited 1'), note('waited 2')];
        r.say(r.last(A), ['EVENT', 'live', early[0]]);
        r.say(r.last(B), ['EVENT', 'live', early[1]]);
        expect(got).toEqual(early.map(e => e.id));
        await r.pass(1000);
        // A says something more, a second and more after the question; B says nothing more
        const late = note('just in');
        r.say(r.last(A), ['EVENT', 'live', late]);
        expect(got).toEqual([...early, late].map(e => e.id));
        expect(r.last(A).sent.filter(f => f[0] === 'CLOSE' && /^alive-/.test(f[1]))).toHaveLength(1);   // (its question is taken back)
        await r.pass(5000);
        expect(r.sockets.map(ws => [ws.url, ws.closed])).toEqual([[A, false], [B, true], [B, false]]);
    });

    test('a socket\'s handlers act only while it is the relay\'s socket: stop, start, and the old sockets\' late "close" dial nothing', async () => {
        const r = rig().up();
        const old = r.sockets.slice();
        const got = [];
        r.pool.sub('live', [{ kinds: [1] }], (ev) => got.push(ev.id));
        r.pool.stop();
        expect([r.pool.stopped, r.pool.connectedCount()]).toEqual([true, 0]);
        r.pool.start();
        expect(r.sockets.length).toBe(8);
        r.sockets.slice(4).forEach(ws => r.open(ws));
        expect(r.pool.connectedCount()).toBe(4);
        // the browser gets round to telling the old sockets they closed, and one of them still had something to say
        old.forEach(ws => r.shut(ws));
        r.say(old[0], ['EVENT', 'live', note('from a socket that was let go')]);
        await r.pass(60000);
        expect(r.sockets.length).toBe(8);                     // (it was 12: each late close marked the new socket closed and dialled a third)
        expect(r.pool.connectedCount()).toBe(4);
        expect(got).toEqual([]);
        expect(old.map(ws => [ws.closed, ws.onopen, ws.onmessage, ws.onclose, ws.onerror])).toEqual(Array(4).fill([true, null, null, null, null]));
        // the new sockets are heard as ever
        const ev = note('from the socket that is the relay\'s');
        r.say(r.last(A), ['EVENT', 'live', ev]);
        expect(got).toEqual([ev.id]);
    });

    test('a socket that neither opens nor fails is given up after 10 s and dialled again', async () => {
        const r = rig({ all: [A], own: A });
        r.pool.start();
        await r.pass(9999);
        expect([r.sockets.length, r.sockets[0].closed]).toEqual([1, false]);
        await r.pass(1);
        expect([r.sockets.length, r.sockets[0].closed]).toEqual([1, true]);
        await r.pass(1000);                                   // the usual wait before the next try
        expect(r.sockets.length).toBe(2);
        // one that opens in time is left alone
        await r.pass(5000);
        r.open(r.sockets[1]);
        await r.pass(120000);
        expect([r.sockets.length, r.pool.isOpen(A)]).toEqual([2, true]);
    });

    test('the wait before the next try differs by about 30 % either way, and doubles up to 30 s', async () => {
        const r = rig({ all: [A], own: A });
        r.pool.start();
        const waits = [];
        for (const rnd of [0, 0.999999, 0.5, 0.5, 0.5, 0.5, 0.5]) {
            r.rnd.value = rnd;
            const n = r.sockets.length, at = r.now;
            r.shut(r.last(A));                                // refused
            while (r.sockets.length === n) await r.pass(10);
            waits.push(r.now - at);
        }
        expect(waits).toEqual([700, 2600, 4000, 8000, 16000, 30000, 30000]);
    });

    test('the browser saying "online" dials the relays that were waiting at once, and asks the open ones whether they are', async () => {
        const r = rig({ all: [A, B], own: A }).up();
        // B is gone, and gone again at each try: its next one is many seconds away
        for (let i = 0; i < 4; i++) { r.shut(r.last(B)); await r.pass(i < 3 ? 1000 * 2 ** i : 0); }
        const n = r.sockets.length;
        await r.pass(3000);
        expect([r.sockets.length, r.pool.isOpen(B)]).toEqual([n, false]);
        expect(r.listeners.online).toHaveLength(1);
        r.listeners.online[0]();
        expect(r.sockets.length).toBe(n + 1);
        expect(r.last(B).closed).toBe(false);
        r.open(r.last(B));
        expect(r.pool.connectedCount()).toBe(2);
        expect(!!probeOf(r.last(A))).toBe(true);              // A looked open all along: it was asked
        r.say(r.last(A), ['EOSE', probeOf(r.last(A))[1]]);
        // nothing is dialled for a pool that was stopped, and a second start listens once
        r.pool.stop();
        const m = r.sockets.length;
        r.listeners.online[0]();
        expect(r.sockets.length).toBe(m);
        r.pool.start();
        expect(r.listeners.online).toHaveLength(1);
    });
});

test.describe('answers', () => {
    test('a relay is believed only for what it was asked: events, EOSE and CLOSED from a relay the subscription did not go to are ignored', async () => {
        const r = rig().up();
        const got = [], ends = [];
        r.pool.sub('old-kinds', [{ kinds: [4] }], (ev, url) => got.push([ev.id, url]), (url, how) => ends.push([url, how]), { only: [OWN], eoseAll: true });
        expect([A, B, C, OWN].map(u => r.count(u, 'REQ', 'old-kinds'))).toEqual([0, 0, 0, 1]);
        const stray = note('from a relay that was not asked', 4), mine = note('from the one that was', 4);
        r.say(r.last(A), ['EVENT', 'old-kinds', stray]);
        r.say(r.last(A), ['EOSE', 'old-kinds']);
        r.say(r.last(B), ['CLOSED', 'old-kinds', 'error: no']);
        expect([got, ends]).toEqual([[], []]);
        r.say(r.last(OWN), ['EVENT', 'old-kinds', mine]);
        r.say(r.last(OWN), ['EVENT', 'old-kinds', stray]);    // the same event from the relay that was asked: taken (the stray copy did not count as seen)
        r.say(r.last(OWN), ['EOSE', 'old-kinds']);
        expect(got).toEqual([[mine.id, OWN], [stray.id, OWN]]);
        expect(ends).toEqual([[OWN, 'EOSE']]);
        await r.pass(10000);
        expect(r.count(B, 'REQ', 'old-kinds')).toBe(0);       // and its CLOSED was no reason to ask it anything
        // a one-shot question to the own relay: no other relay can answer it, with an event or with "that is all"
        const found = [];
        let out = null;
        r.pool.subOnce([{ ids: ['ab'.repeat(32)] }], (ev) => found.push(ev.id), 5000, { only: [OWN], detail: true, fresh: true }).then(x => { out = x; });
        const name = r.last(OWN).sent.filter(f => f[0] === 'REQ').pop()[1];
        r.say(r.last(A), ['EVENT', name, note('made up', 4)]);
        r.say(r.last(A), ['EOSE', name]);
        await r.settle();
        expect([found, out]).toEqual([[], null]);
        r.say(r.last(OWN), ['EOSE', name]);
        await r.settle();
        expect(plain(out)).toEqual({ n: 0, eose: true, eoses: [OWN], closed: [], raw: {} });   // (raw, stage 3: what each asked relay sent: nothing here, and what A sent does not count)
    });

    test('publish: the first OK is the tick; who said what is known once every relay has answered, or when the time is up', async () => {
        const r = rig().up();
        const ev = box('one');
        const sent = r.pool.publish(ev);
        let tick = null, detail = null;
        sent.then(x => { tick = x; }); sent.detail.then(x => { detail = x; });
        expect([A, B, C, OWN].map(u => r.count(u, 'EVENT'))).toEqual([1, 1, 1, 1]);
        r.say(r.last(A), ['OK', ev.id, false, 'blocked: not here']);
        await r.settle();
        expect(tick).toBeNull();
        r.say(r.last(OWN), ['OK', ev.id, true, '']);
        await r.settle();
        expect([tick, detail]).toEqual([true, null]);        // the tick did not wait for the others
        r.say(r.last(B), ['OK', ev.id, true, '']);
        r.say(r.last(C), ['OK', ev.id, false, 'pow: 28 bits needed']);
        await r.settle();
        expect(plain(detail)).toEqual({ ok: true, acks: [OWN, B], rejects: [{ url: A, reason: 'blocked: not here' }, { url: C, reason: 'pow: 28 bits needed', pow: 28 }], pow: 28 });
        // a relay that never answers is in neither list, and the record comes when the time is up
        const two = box('two');
        let out = null;
        r.pool.publishDetailed(two, { timeoutMs: 4000 }).then(x => { out = x; });
        r.say(r.last(A), ['OK', two.id, true, '']);
        await r.pass(3999);
        expect(out).toBeNull();
        await r.pass(1);
        expect(plain(out)).toEqual({ ok: true, acks: [A], rejects: [], pow: 0 });
        // to some relays only: the others are not sent it, and cannot take it
        const three = box('three');
        const only = r.pool.publishDetailed(three, { only: [OWN] });
        expect([A, B, C, OWN].map(u => r.last(u).sent.filter(f => f[0] === 'EVENT' && f[1].id === three.id).length)).toEqual([0, 0, 0, 1]);
        r.say(r.last(A), ['OK', three.id, true, '']);
        r.say(r.last(OWN), ['OK', three.id, false, 'invalid: created_at is too far in the future']);
        expect(plain(await only)).toEqual({ ok: false, acks: [], rejects: [{ url: OWN, reason: 'invalid: created_at is too far in the future' }], pow: 0 });
        // the bits a "pow:" refusal names, in the wordings relays use
        for (const [words, bits] of [['pow: kind 1059 needs 12 bits of proof-of-work', 12], ['pow: nonce tag must commit to at least 8 bits', 8], ['pow: difficulty 26 is less than 30', 30], ['pow: not enough', 0], ['blocked: needs 20 bits', 0]]) {
            const e = box(words), d = r.pool.publishDetailed(e, { only: [A] });
            r.say(r.last(A), ['OK', e.id, false, words]);
            expect((await d).pow, words).toBe(bits);
        }
    });

    test('publish: every relay asked has refused: false at once, with the reasons; but a relay on its way is waited for and given the event', async () => {
        const r = rig().up();
        const ev = box();
        let tick = null;
        const sent = r.pool.publish(ev);
        sent.then(x => { tick = x; });
        [A, B, C].forEach(u => r.say(r.last(u), ['OK', ev.id, false, 'blocked: no']));
        await r.settle();
        expect(tick).toBeNull();
        r.say(r.last(OWN), ['OK', ev.id, false, 'pow: kind 1059 needs 12 bits of proof-of-work']);
        await r.settle();
        expect([tick, r.now]).toEqual([false, 0]);            // (it was six seconds later)
        expect(plain(await sent.detail)).toMatchObject({ ok: false, acks: [], pow: 12 });
        // the own relay is being dialled: the others' refusals are not the last word yet
        r.shut(r.last(OWN));
        await r.pass(1000);
        expect(r.pool.isOpen(OWN)).toBe(false);
        const next = box('next');
        tick = null;
        r.pool.publish(next).then(x => { tick = x; });
        [A, B, C].forEach(u => r.say(r.last(u), ['OK', next.id, false, 'blocked: no']));
        await r.pass(2000);
        expect(tick).toBeNull();
        r.open(r.last(OWN));
        expect(r.last(OWN).sent.filter(f => f[0] === 'EVENT' && f[1].id === next.id).length).toBe(1);
        r.say(r.last(OWN), ['OK', next.id, true, '']);
        await r.settle();
        expect(tick).toBe(true);
        // ... and if that relay does not open after all, the others' refusals stand, at once
        r.shut(r.last(OWN));
        await r.pass(1000);
        const last = box('last');
        tick = null;
        r.pool.publish(last).then(x => { tick = x; });
        [A, B, C].forEach(u => r.say(r.last(u), ['OK', last.id, false, 'blocked: no']));
        await r.settle();
        expect(tick).toBeNull();
        const at = r.now;
        r.shut(r.last(OWN));                                  // the dial failed
        await r.settle();
        expect([tick, r.now]).toEqual([false, at]);
    });

    test('publish: with no relay open yet, the event goes to each as it opens; a socket that goes before answering is asked again when it is back', async () => {
        const r = rig({ all: [A, OWN], own: OWN });
        r.pool.start();
        const ev = box();
        let tick = null, detail = null;
        const sent = r.pool.publish(ev);
        sent.then(x => { tick = x; }); sent.detail.then(x => { detail = x; });
        await r.pass(3000);                                   // (the one blind second try of before came and went at 1.5 s)
        expect(tick).toBeNull();
        r.open(r.last(A));
        expect(r.count(A, 'EVENT')).toBe(1);
        r.shut(r.last(A));                                    // gone before it answered
        await r.pass(1000);
        r.open(r.last(A));
        expect(r.count(A, 'EVENT')).toBe(1);                  // the new socket was given it
        r.say(r.last(A), ['OK', ev.id, true, '']);
        await r.settle();
        expect(tick).toBe(true);
        await r.pass(6000);
        expect(plain(detail)).toEqual({ ok: true, acks: [A], rejects: [], pow: 0 });
        // nobody at all: false when the time is up, as ever
        const lone = rig({ all: [A], own: A });
        lone.pool.start();
        let said = null;
        lone.pool.publish(box()).then(x => { said = x; });
        await lone.pass(5999);
        expect(said).toBeNull();
        await lone.pass(1);
        expect(said).toBe(false);
        // stopped while it waits: over at once
        const st = rig({ all: [A], own: A }).up();
        const waiting = st.pool.publish(box());
        st.pool.stop();
        expect([await waiting, plain(await waiting.detail)]).toEqual([false, { ok: false, acks: [], rejects: [], pow: 0 }]);
    });

    test('publish: "rate-limited:" gets one more try after a pause, on that relay alone; told so twice, that is its answer', async () => {
        const r = rig({ all: [A, OWN], own: OWN }).up();
        const ev = box();
        let tick = null;
        const sent = r.pool.publish(ev);
        sent.then(x => { tick = x; });
        r.say(r.last(A), ['OK', ev.id, false, 'blocked: no']);
        r.say(r.last(OWN), ['OK', ev.id, false, 'rate-limited: slow down']);
        await r.pass(1499);
        expect([tick, r.count(OWN, 'EVENT'), r.count(A, 'EVENT')]).toEqual([null, 1, 1]);   // not refused by everyone yet: one answer is still to come
        await r.pass(1);
        expect([r.count(OWN, 'EVENT'), r.count(A, 'EVENT')]).toEqual([2, 1]);
        r.say(r.last(OWN), ['OK', ev.id, true, '']);
        await r.settle();
        expect(tick).toBe(true);
        expect(plain(await sent.detail)).toEqual({ ok: true, acks: [OWN], rejects: [{ url: A, reason: 'blocked: no' }], pow: 0 });
        const two = box('two');
        const d = r.pool.publishDetailed(two);
        r.say(r.last(A), ['OK', two.id, true, '']);
        r.say(r.last(OWN), ['OK', two.id, false, 'rate-limited: slow down']);
        await r.pass(1500);
        r.say(r.last(OWN), ['OK', two.id, false, 'rate-limited: still too many']);
        expect(plain(await d)).toEqual({ ok: true, acks: [A], rejects: [{ url: OWN, reason: 'rate-limited: still too many' }], pow: 0 });
        expect(r.count(OWN, 'EVENT')).toBe(4);                // two events, two tries each, and no third
    });

    test('CLOSED is a refusal, not "nothing there": a lasting subscription is asked again after a growing wait', async () => {
        const r = rig({ all: [A, OWN], own: OWN }).up();
        const ends = [];
        r.pool.sub('main', [{ kinds: [1059] }], () => {}, (url, how, why) => ends.push([url, how, why]), { eoseAll: true });
        r.say(r.last(OWN), ['CLOSED', 'main', 'rate-limited: too many']);
        expect(ends).toEqual([[OWN, 'CLOSED', 'rate-limited: too many']]);
        await r.pass(1999);
        expect(r.count(OWN, 'REQ', 'main')).toBe(1);
        await r.pass(1);
        expect(r.count(OWN, 'REQ', 'main')).toBe(2);
        r.say(r.last(OWN), ['CLOSED', 'main', 'rate-limited: too many']);
        await r.pass(3999);
        expect(r.count(OWN, 'REQ', 'main')).toBe(2);
        await r.pass(1);
        expect(r.count(OWN, 'REQ', 'main')).toBe(3);          // 2 s, then 4 s
        // a real answer: the next refusal starts with the short wait again
        r.say(r.last(OWN), ['EOSE', 'main']);
        expect(ends[ends.length - 1]).toEqual([OWN, 'EOSE', '']);
        r.say(r.last(OWN), ['CLOSED', 'main', 'error: restarting']);
        await r.pass(2000);
        expect(r.count(OWN, 'REQ', 'main')).toBe(4);
        expect(r.count(A, 'REQ', 'main')).toBe(1);            // the other relay was asked once
        // a subscription that hears only "the first relay is through" is not told so by a refusal
        const first = [];
        r.pool.sub('plain', [{ kinds: [1] }], () => {}, (url, how) => first.push([url, how]));
        r.say(r.last(A), ['CLOSED', 'plain', 'error: no']);
        r.say(r.last(OWN), ['EOSE', 'plain']);
        expect(first).toEqual([[OWN, 'EOSE']]);
        // dropped while a wait runs: it is not asked again
        r.pool.unsub('plain');
        await r.pass(600000);
        expect(r.count(A, 'REQ', 'plain')).toBe(1);
        // a new socket asks everything afresh by itself, once
        r.say(r.last(OWN), ['CLOSED', 'main', 'error: restarting']);
        r.shut(r.last(OWN));
        await r.pass(1000);
        r.open(r.last(OWN));
        await r.pass(600000);
        expect(r.count(OWN, 'REQ', 'main')).toBe(1);
    });

    test('CLOSED on a one-shot question: known at once for what it is (eose: false), and not asked twice', async () => {
        const r = rig({ all: [A, OWN], own: OWN }).up();
        const nameOn = (u) => r.last(u).sent.filter(f => f[0] === 'REQ').pop()[1];
        let out = null;
        r.pool.subOnce([{ kinds: [1], limit: 1 }], () => {}, 8000, { only: [OWN], detail: true, all: true }).then(x => { out = x; });
        r.say(r.last(OWN), ['CLOSED', nameOn(OWN), 'rate-limited: too many']);
        await r.settle();
        expect(plain(out)).toEqual({ n: 0, eose: false, eoses: [], closed: [OWN], raw: {} });
        expect(r.now).toBe(0);
        // asked of both: one refuses, one answers
        out = null;
        r.pool.subOnce([{ kinds: [1], limit: 1 }], () => {}, 8000, { detail: true, all: true }).then(x => { out = x; });
        const name = nameOn(A);
        r.say(r.last(A), ['CLOSED', name, 'error: no']);
        await r.settle();
        expect(out).toBeNull();
        r.say(r.last(OWN), ['EVENT', name, note('held by one')]);
        r.say(r.last(OWN), ['EOSE', name]);
        await r.settle();
        expect(plain(out)).toEqual({ n: 1, eose: true, eoses: [OWN], closed: [A], raw: { [OWN]: { n: 1, floor: 1700000000 } } });
        // without { all }: the first relay to send what it holds ends it, a refusal does not
        out = null;
        r.pool.subOnce([{ kinds: [1], limit: 1 }], () => {}, 8000, { detail: true }).then(x => { out = x; });
        const third = nameOn(A);
        r.say(r.last(A), ['CLOSED', third, 'error: no']);
        await r.settle();
        expect(out).toBeNull();
        r.say(r.last(OWN), ['EOSE', third]);
        await r.settle();
        expect(plain(out)).toMatchObject({ n: 0, eose: true });
        await r.pass(600000);
        expect(r.last(A).sent.filter(f => f[0] === 'REQ').length).toBe(2);   // the two it was asked: never a second time
        // and with no `detail` a one-shot still answers with how many events came
        const n = r.pool.subOnce([{ kinds: [1] }], () => {}, 500);
        await r.pass(500);
        expect(await n).toBe(0);
    });

    test('the last thing each relay said in words (NOTICE) is kept', () => {
        const r = rig({ all: [A, OWN], own: OWN }).up();
        expect(plain(r.pool.notices())).toEqual({});
        r.say(r.last(A), ['NOTICE', 'first']);
        r.say(r.last(A), ['NOTICE', 'ERROR: bad msg: negentropy disabled']);
        const said = plain(r.pool.notices());
        expect(Object.keys(said)).toEqual([A]);
        expect([said[A].text, typeof said[A].at]).toEqual(['ERROR: bad msg: negentropy disabled', 'number']);
    });

    test('a relay asking who is there (AUTH) is not answered; for a host that says "anonymous" it is, by a key made for that answer alone', async () => {
        const mute = rig({ all: [A], own: A }).up();
        mute.say(mute.last(A), ['AUTH', 'challenge-1']);
        expect(mute.count(A, 'AUTH')).toBe(0);

        const r = rig({ all: [A, OWN], own: OWN, auth: 'anonymous' }).up();
        r.pool.sub('main', [{ kinds: [1059] }], () => {}, null, { eoseAll: true });
        r.say(r.last(A), ['CLOSED', 'main', 'auth-required: who is there?']);
        const ev = box();
        const sent = r.pool.publishDetailed(ev);
        r.say(r.last(OWN), ['OK', ev.id, true, '']);
        r.say(r.last(A), ['OK', ev.id, false, 'auth-required: who is there?']);
        r.say(r.last(A), ['AUTH', 'challenge-1']);
        const answers = () => r.last(A).sent.filter(f => f[0] === 'AUTH').map(f => f[1]);
        expect(answers()).toHaveLength(1);
        const a = answers()[0];
        expect([a.kind, a.content, a.tags]).toEqual([22242, '', [['relay', A], ['challenge', 'challenge-1']]]);
        expect(N.verifyEvent(a)).toBe(true);
        r.say(r.last(A), ['AUTH', 'challenge-1']);            // asked the same again: answered once
        expect(answers()).toHaveLength(1);
        expect(r.count(OWN, 'AUTH')).toBe(0);                 // and only the relay that asked
        // let in: what it refused for want of an answer is asked, and sent, again
        expect([r.count(A, 'REQ', 'main'), r.count(A, 'EVENT')]).toEqual([1, 1]);
        r.say(r.last(A), ['OK', a.id, true, '']);
        expect([r.count(A, 'REQ', 'main'), r.count(A, 'EVENT')]).toEqual([2, 2]);
        r.say(r.last(A), ['OK', ev.id, true, '']);
        expect(plain(await sent)).toEqual({ ok: true, acks: [OWN, A], rejects: [], pow: 0 });
        // another challenge, another key: nothing ties the two answers together
        r.say(r.last(A), ['AUTH', 'challenge-2']);
        expect(answers()).toHaveLength(2);
        expect(answers()[1].pubkey).not.toBe(a.pubkey);
        await r.pass(600000);
        expect(r.count(A, 'REQ', 'main')).toBe(2);            // (the wait that ran when it was let in was dropped)
    });
});

test.describe('the outbox: what the own relay is still owed', () => {
    /** a box that is never sent in its test: any id will do */
    const dummy = (i) => ({ id: i.toString(16).padStart(64, '0'), kind: 1059, pubkey: 'ab'.repeat(32), created_at: 1700000000, tags: [], content: `x${i}`, sig: '00'.repeat(64) });
    const sentTo = (r, url) => r.last(url).sent.filter(f => f[0] === 'EVENT').map(f => f[1]);
    /** the Web Locks of a browser, shared by the "tabs" it is handed to */
    function lockManager() {
        const held = new Map();
        const release = (name) => { const next = held.get(name).shift(); if (next) next(); else held.delete(name); };
        return {
            asked: [],
            request(name, opts, cb) {
                this.asked.push([name, !!opts.ifAvailable]);
                const run = async () => { try { return await cb({ name }); } finally { release(name); } };
                if (!held.has(name)) { held.set(name, []); return run(); }
                if (opts.ifAvailable) return Promise.resolve(cb(null));
                return new Promise((resolve, reject) => held.get(name).push(() => run().then(resolve, reject)));
            }
        };
    }
    /** a localStorage shared by the "tabs" it is handed to */
    const storage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, has: (k) => m.has(k) }; };

    test('a box owed goes to the own relay a moment after it opens, to it alone and unchanged, and is forgotten once it says OK', async () => {
        const r = rig();
        r.pool.start();
        [A, B, C].forEach(u => r.open(r.last(u)));            // the own relay is away
        const ev = box('sent while our relay was away');
        await r.pool.owe(ev);
        expect(plain(r.pool.owed())).toEqual([{ id: ev.id, kind: 1059, tries: 0, no: 0 }]);
        await r.pool.owe(ev);                                 // owed once, however often it is said
        expect(r.pool.owed()).toHaveLength(1);
        await r.pass(600000);                                 // ten minutes: it is offered to nobody else, and not to a relay that is not there
        expect([A, B, C].map(u => r.count(u, 'EVENT'))).toEqual([0, 0, 0]);
        expect(r.sockets.filter(ws => ws.url === OWN).every(ws => ws.sent.length === 0)).toBe(true);
        while (r.last(OWN).closed) await r.pass(100);         // (its next try)
        r.open(r.last(OWN));
        await r.pass(599);
        expect(r.count(OWN, 'EVENT')).toBe(0);                // (what was already on its way to it has its answer first)
        await r.pass(1);
        expect(plain(sentTo(r, OWN))).toEqual([plain(ev)]);
        expect([A, B, C].map(u => r.count(u, 'EVENT'))).toEqual([0, 0, 0]);
        r.say(r.last(OWN), ['OK', ev.id, true, '']);
        await r.settle();
        expect(r.pool.owed()).toEqual([]);
        await r.pass(600000);
        expect(r.count(OWN, 'EVENT')).toBe(1);                // and never again
    });

    test('no answer: it stays owed and is offered again every few minutes while the pool runs, not while it is stopped; what the relay already holds counts as taken', async () => {
        const r = rig().up();
        await r.pass(1000);
        const ev = box();
        await r.pool.owe(ev);
        await r.pass(238999);
        expect(r.count(OWN, 'EVENT')).toBe(0);
        await r.pass(1);                                      // four minutes after the start
        expect(r.count(OWN, 'EVENT')).toBe(1);
        await r.pass(6000);                                   // it said nothing
        expect(plain(r.pool.owed())).toEqual([{ id: ev.id, kind: 1059, tries: 1, no: 0 }]);
        await r.pass(233999);
        expect(r.count(OWN, 'EVENT')).toBe(1);
        await r.pass(1);                                      // and four minutes later
        expect(r.count(OWN, 'EVENT')).toBe(2);
        r.say(r.last(OWN), ['OK', ev.id, false, 'duplicate: already have this event']);
        await r.settle();
        expect(r.pool.owed()).toEqual([]);
        // stopped: nothing is offered, and it stays written down
        const next = box('next');
        await r.pool.owe(next);
        r.pool.stop();
        const n = r.sockets.length;
        await r.pass(1200000);
        expect(r.sockets.length).toBe(n);
        expect(r.pool.owed().map(x => x.id)).toEqual([next.id]);
        // started again: it goes once the own relay is open
        r.pool.start();
        r.sockets.slice(n).forEach(ws => r.open(ws));
        await r.pass(600);
        expect(plain(sentTo(r, OWN))).toEqual([plain(next)]);
    });

    test('what is owed is written in the table: a later page (a reload, another tab) finds it there and sends it; what this page owed before it had the table goes in too', async () => {
        const one = rig(), db = one.tables();
        one.pool.start();
        [A, B, C].forEach(u => one.open(one.last(u)));
        const early = box('before the table was open'), ev = box('after');
        await one.pool.owe(early);
        expect(await db.count('outbox')).toBe(0);
        expect(await one.pool.outbox({ db })).toBe(1);
        await one.pool.owe(ev, { l: 'abc|g' });
        const rows = plain(await db.all('outbox'));
        expect(rows.map(x => [x.id, x.l || null, x.tries, x.no]).sort()).toEqual([[early.id, null, 0, 0], [ev.id, 'abc|g', 0, 0]].sort());
        expect(rows.find(x => x.id === ev.id).ev).toEqual(plain(ev));
        // the page is gone; the next one reads the table as it starts
        const two = rig();
        expect(await two.pool.outbox({ db })).toBe(2);
        two.up();
        await two.pass(600);
        expect(plain(sentTo(two, OWN))).toEqual([plain(early)]);   // the oldest first, and one at a time
        two.say(two.last(OWN), ['OK', early.id, true, '']);
        await two.settle();
        expect(plain(sentTo(two, OWN))).toEqual([plain(early), plain(ev)]);
        two.say(two.last(OWN), ['OK', ev.id, true, '']);
        await two.settle();
        expect([two.pool.owed(), await db.count('outbox')]).toEqual([[], 0]);
        // a box another tab has paid meanwhile is no longer this one's to send
        const three = rig(), late = box('paid elsewhere');
        await three.pool.outbox({ db });
        await three.pool.owe(late);
        await db.del('outbox', [late.id]);
        three.up();
        await three.pass(600);
        expect([sentTo(three, OWN), three.pool.owed()]).toEqual([[], []]);
    });

    test('paid: a box the own relay took, or whose sender gave it up, is not offered; one written down by an earlier visit can be taken out before the table has been read', async () => {
        const r = rig(), db = r.tables();
        await r.pool.outbox({ db });
        const a = box('a'), b = box('b');
        await r.pool.owe(a); await r.pool.owe(b);
        await r.pool.paid(a.id);
        expect([r.pool.owed().map(x => x.id), (await db.all('outbox')).map(x => x.id)]).toEqual([[b.id], [b.id]]);
        expect(await r.pool.paid('ff'.repeat(32))).toBe(false);   // not owed: nothing to do, and nothing is written
        // the next page: the table has b, and b is given up in the same breath as the table is handed over
        const two = rig();
        const read = two.pool.outbox({ db });
        await two.pool.paid([b.id]);
        await read;
        expect([two.pool.owed(), await db.count('outbox')]).toEqual([[], 0]);
    });

    test('a table that will not take a box (a full disk): it is owed from memory all the same, and goes when the own relay opens', async () => {
        const r = rig(), db = r.tables();
        const full = { ...db, put: async (name, rows) => (name === 'outbox' ? false : db.put(name, rows)) };
        await r.pool.outbox({ db: full });
        const ev = box('no room for this one');
        await r.pool.owe(ev);
        expect([await db.count('outbox'), r.pool.owed().map(x => x.id)]).toEqual([0, [ev.id]]);
        r.up();
        await r.pass(600);
        expect(plain(sentTo(r, OWN))).toEqual([plain(ev)]);   // (the table, read first, does not have it: it is not taken for paid)
        r.say(r.last(OWN), ['OK', ev.id, true, '']);
        await r.settle();
        expect(r.pool.owed()).toEqual([]);
    });

    test('more than 300 owed: the oldest make room, in memory and in the table', async () => {
        const r = rig();
        for (let i = 1; i <= 305; i++) await r.pool.owe(dummy(i));
        const ids = r.pool.owed().map(x => parseInt(x.id, 16));
        expect([ids.length, ids[0], ids[299]]).toEqual([300, 6, 305]);
        const t = rig(), db = t.tables();
        await t.pool.outbox({ db });
        for (let i = 1; i <= 303; i++) await t.pool.owe(dummy(i));
        const kept = (await db.all('outbox')).map(x => parseInt(x.id, 16)).sort((x, y) => x - y);
        expect([kept.length, kept[0], kept[299], t.pool.owed().length]).toEqual([300, 4, 303, 300]);
    });

    test('a relay that wants more work on a box gets the same box mined again, and whoever keeps its ids is told; without a way to mine it, or with work no box is given, it is let go after three such answers', async () => {
        const r = rig().up();
        await r.pass(1000);
        const ev = box('eight bits'), copy = box('twelve bits'), asked = [], told = [];
        r.pool.outbox({ remine: async (row, bits) => { asked.push([row.id, row.l, bits]); return bits <= 16 ? copy : null; }, moved: (row, e) => told.push([row.id, e.id]) });
        await r.pool.owe(ev, { l: 'abc|g' });
        const flushed = r.pool.flush();
        await r.settle();
        r.say(r.last(OWN), ['OK', ev.id, false, 'pow: kind 1059 needs 12 bits of proof-of-work']);
        await r.settle();
        expect(asked).toEqual([[ev.id, 'abc|g', 12]]);
        expect(told).toEqual([[ev.id, copy.id]]);
        expect(sentTo(r, OWN).map(e => e.id)).toEqual([ev.id, copy.id]);
        expect(r.pool.owed().map(x => x.id)).toEqual([copy.id]);       // the copy is what is owed now
        r.say(r.last(OWN), ['OK', copy.id, true, '']);
        expect(await flushed).toBe(0);
        // a price no box is given (the engine says so): the answer is a no that will not change
        const dear = box('dear');
        await r.pool.owe(dear);
        for (let i = 1; i <= 3; i++) {
            const f = r.pool.flush();
            await r.settle();
            r.say(r.last(OWN), ['OK', dear.id, false, 'pow: kind 1059 needs 28 bits of proof-of-work']);
            expect(await f).toBe(i < 3 ? 1 : 0);
            if (i < 3) expect(plain(r.pool.owed())).toEqual([{ id: dear.id, kind: 1059, tries: 0, no: i }]);
        }
        expect(r.warned.some(w => w.includes('will not take') && w.includes(dear.id))).toBe(true);
        expect(sentTo(r, OWN).filter(e => e.id === dear.id)).toHaveLength(3);
    });

    test('answers: "blocked:" and "invalid:" are taken after three; an error of the relay\'s own is not counted; "rate-limited:" ends the round with the rest unsent; a box past its end is not sent at all', async () => {
        const r = rig({ all: [A, OWN], own: OWN }).up();
        await r.pass(1000);
        const no = box('not for this relay'), err = box('the relay had a bad moment'), rest = box('behind them');
        await r.pool.owe(no); await r.pool.owe(err); await r.pool.owe(rest);
        const answer = async (words) => {
            const f = r.pool.flush();
            await r.settle();
            r.say(r.last(OWN), ['OK', no.id, false, 'blocked: kind not accepted here']);
            await r.settle();
            r.say(r.last(OWN), ['OK', err.id, false, 'error: could not write']);
            await r.settle();
            r.say(r.last(OWN), ['OK', rest.id, false, words]);
            await r.pass(1500);                               // ("rate-limited:" gets its one second try from publishing itself)
            r.say(r.last(OWN), ['OK', rest.id, false, words]);
            return f;
        };
        expect(await answer('rate-limited: slow down')).toBe(3);
        expect(plain(r.pool.owed()).map(x => [x.tries, x.no])).toEqual([[0, 1], [1, 0], [0, 0]]);
        // "rate-limited:" on the first of them: nothing behind it is offered in that round
        const f = r.pool.flush();
        await r.settle();
        const before = sentTo(r, OWN).length;
        r.say(r.last(OWN), ['OK', no.id, false, 'rate-limited: slow down']);
        await r.pass(1500);
        r.say(r.last(OWN), ['OK', no.id, false, 'rate-limited: slow down']);
        expect(await f).toBe(3);
        expect(sentTo(r, OWN).length).toBe(before + 1);       // its second try, and nothing else
        expect(await answer('invalid: bad tags')).toBe(3);
        expect(await answer('invalid: bad tags')).toBe(2);    // "blocked:" a third time: let go
        expect(r.pool.owed().map(x => x.id)).toEqual([err.id, rest.id]);
        expect(await answer('invalid: bad tags')).toBe(1);    // and "invalid:" a third time
        expect(plain(r.pool.owed())).toMatchObject([{ id: err.id, tries: 4, no: 0 }]);   // the relay's own trouble is never held against the box
        expect(r.count(A, 'EVENT')).toBe(0);
        // a box of a conversation whose messages disappear, past its end
        const ended = N.finalizeEvent({ kind: 1059, created_at: 1700000000, tags: [['p', 'aa'.repeat(32)], ['expiration', String(Math.floor(Date.now() / 1000) - 5)]], content: 'x' }, N.generateSecretKey());
        await r.pool.paid(err.id);
        await r.pool.owe(ended);
        const sent = sentTo(r, OWN).length;
        expect(await r.pool.flush()).toBe(0);
        expect(sentTo(r, OWN).length).toBe(sent);
    });

    test('a round: what is owed first, then what else the engine has to send again; of two tabs only one is at it, and one that must run waits its turn', async () => {
        const locks = lockManager(), db = rig().tables();
        const said = [];
        const tab = (name) => {
            const r = rig({ all: [A, OWN], own: OWN }, { navigator: { locks } }).up();
            r.pool.outbox({ db, lock: 'app-send', also: async (why) => { said.push(`${name}: also (${why}), with ${sentTo(r, OWN).length} sent and ${r.pool.owed().length} owed`); } });
            return r;
        };
        const one = tab('one'), two = tab('two');
        await one.pass(1000); await two.pass(1000);
        // (each tab's own relay opened: a round by itself 600 ms later, and the engine is told why)
        expect(said).toEqual(['one: also (open), with 0 sent and 0 owed', 'two: also (open), with 0 sent and 0 owed']);
        said.length = 0;
        const ev = box();
        await one.pool.owe(ev);
        const first = one.pool.round(), second = two.pool.round();
        await one.settle(); await two.settle();
        expect(await second).toBeUndefined();                 // another tab is at it: nothing is sent from this one
        expect([sentTo(one, OWN).length, sentTo(two, OWN).length, said]).toEqual([1, 0, []]);
        // a tab that has to run (someone tapped Retry there) waits for the first to be done
        let waited = null;
        two.pool.lease('app-send', async () => { waited = `two, after ${said.length} round`; }, { wait: true });
        await two.settle();
        expect(waited).toBeNull();
        one.say(one.last(OWN), ['OK', ev.id, true, '']);
        expect(plain(await first)).toEqual({ left: 0 });
        await two.settle();
        expect([said, waited]).toEqual([['one: also (asked), with 1 sent and 0 owed'], 'two, after 1 round']);
        // the second tab's own round, later: the table says nothing is owed any more
        expect(plain(await two.pool.round())).toEqual({ left: 0 });
        expect(sentTo(two, OWN)).toEqual([]);
        // and the one that comes by itself every few minutes says so
        said.length = 0;
        await one.pass(240000);
        expect(said).toContain('one: also (timer), with 1 sent and 0 owed');
        // rounds asked for in one page while one is under way: one more follows it, with the weightiest reason given
        said.length = 0;
        const next = box('next');
        await one.pool.owe(next);
        const under = one.pool.round('open'), a1 = one.pool.round('open'), a2 = one.pool.round(), a3 = one.pool.round('timer');
        await one.settle();
        expect(said).toEqual([]);                             // the first is waiting for the own relay's answer
        one.say(one.last(OWN), ['OK', next.id, true, '']);
        expect(plain(await under)).toEqual({ left: 0 });
        expect([plain(await a1), await a2 === await a1, await a3 === await a1]).toEqual([{ left: 0 }, true, true]);
        expect(said).toEqual(['one: also (open), with 2 sent and 0 owed', 'one: also (asked), with 2 sent and 0 owed']);
        expect(locks.asked.slice(0, 2)).toEqual([['app-send', true], ['app-send', true]]);
    });

    test('a browser without Web Locks: the lease is a time kept in localStorage, taken back when the work is done and renewed while it lasts', async () => {
        const localStorage = storage();
        const one = rig({ all: [OWN], own: OWN }, { localStorage }).up(), two = rig({ all: [OWN], own: OWN }, { localStorage }).up();
        let done = null;
        const held = one.pool.lease('app-send', () => new Promise(r => { done = r; }));
        await one.settle();
        expect(localStorage.has('app-send')).toBe(true);
        expect(await two.pool.lease('app-send', () => 'ran')).toBeUndefined();
        let waited = null;
        two.pool.lease('app-send', () => 'ran', { wait: true }).then(x => { waited = x; });
        await two.pass(5000);
        expect(waited).toBeNull();
        const at = localStorage.getItem('app-send');
        localStorage.setItem('app-send', '1');                // (as if written long ago)
        await one.pass(30000);
        expect(Number(localStorage.getItem('app-send'))).toBeGreaterThanOrEqual(Number(at));   // renewed while the work lasts
        done('finished');
        expect(await held).toBe('finished');
        expect(localStorage.has('app-send')).toBe(false);
        await two.pass(500);
        expect(waited).toBe('ran');
        expect(localStorage.has('app-send')).toBe(false);
        // a lease left behind by a tab that died is free again after two minutes
        localStorage.setItem('app-send', String(Date.now() - 121000));
        expect(await two.pool.lease('app-send', () => 'ran')).toBe('ran');
        // no storage at all: every tab for itself, as before there was a lease
        expect(await rig().pool.lease('app-send', () => 'ran')).toBe('ran');
        // a browser that has Web Locks and will not give this page one: the work is done all the same, once; what the
        // work itself throws is the caller's to hear, and is not a reason to do it again
        let runs = 0;
        const refusing = rig({ all: [OWN], own: OWN }, { navigator: { locks: { request: () => Promise.reject(new Error('not allowed here')) } } });
        expect(await refusing.pool.lease('app-send', () => { runs++; return 'ran'; }, { wait: true })).toBe('ran');
        expect(runs).toBe(1);
        const throwing = rig({ all: [OWN], own: OWN }, { navigator: { locks: { request: (name, o, cb) => { try { return Promise.resolve(cb({ name })); } catch (e) { return Promise.reject(e); } } } } });
        expect(await throwing.pool.lease('app-send', () => { runs++; throw new Error('its own trouble'); }).catch(e => e.message)).toBe('its own trouble');
        expect(runs).toBe(2);
    });
});

test.describe('catching up', () => {
    const reqs = (ws) => ws.sent.filter(f => f[0] === 'REQ');
    /** an event of a given time */
    const at = (t, content = 'x') => N.finalizeEvent({ kind: 1059, created_at: t, tags: [['p', 'aa'.repeat(32)]], content: `${content} ${t}` }, N.generateSecretKey());
    const hid = (n) => require('crypto').createHash('sha256').update('box ' + n).digest('hex');

    test('a question asked once goes out under a name that says nothing about the ones before it', async () => {
        const r = rig({ all: [A, OWN], own: OWN }, { crypto: globalThis.crypto }).up();   // (a page's own random numbers, for once)
        const names = [];
        for (let i = 0; i < 40; i++) {
            const done = r.pool.subOnce([{ kinds: [1], limit: 1 }], () => {}, 100, { only: [OWN] });
            names.push(reqs(r.last(OWN)).pop()[1]);
            await r.pass(100);
            await done;
        }
        expect(new Set(names).size).toBe(40);
        for (const n of names) expect(n).toMatch(/^[0-9a-f]{12}$/);          // no counter, no word: twelve letters drawn at random
        // (it was "once-1", "once-2", …: the fortieth told the relay there had been thirty-nine before it)
        expect(names.filter(n => /\d+$/.test(n) && /once/.test(n))).toEqual([]);
        expect(names.slice().sort()).not.toEqual(names);                    // and in no order
        // two questions at once never share a name, even on a page whose random numbers are all the same
        const dull = rig({ all: [OWN], own: OWN }).up();
        dull.pool.subOnce([{ kinds: [1] }], () => {}, 1000, { only: [OWN] });
        dull.pool.subOnce([{ kinds: [2] }], () => {}, 1000, { only: [OWN] });
        dull.pool.reconcile(OWN, { kinds: [3] }, []);
        const three = [...reqs(dull.last(OWN)).filter(f => !/^alive-/.test(f[1])), ...dull.last(OWN).sent.filter(f => f[0] === 'NEG-OPEN')].map(f => f[1]);
        expect(three).toHaveLength(3);
        expect(new Set(three).size).toBe(3);
    });

    test('what each relay sent for a question is counted before anything is left out as met before: how many, and how far back', async () => {
        const r = rig({ all: [A, B, OWN], own: OWN }).up();
        const got = [];
        const evs = [at(5000), at(4000), at(3000), at(2000)];
        // the page has met two of them before (a lasting question brought them)
        r.pool.sub('live', [{ kinds: [1059] }], () => {});
        r.say(r.last(A), ['EVENT', 'live', evs[0]]);
        r.say(r.last(A), ['EVENT', 'live', evs[1]]);
        let out = null;
        r.pool.subOnce([{ kinds: [1059], limit: 4 }], (ev, url) => got.push([ev.created_at, url]), 8000, { detail: true, all: true }).then(x => { out = x; });
        const name = reqs(r.last(OWN)).pop()[1];
        // our relay sends all four: two are left out as met before, and all four are counted
        evs.forEach(e => r.say(r.last(OWN), ['EVENT', name, e]));
        r.say(r.last(OWN), ['EOSE', name]);
        // A sends the two newest, B sends nothing
        r.say(r.last(A), ['EVENT', name, evs[0]]);
        r.say(r.last(A), ['EVENT', name, evs[1]]);
        r.say(r.last(A), ['EOSE', name]);
        r.say(r.last(B), ['EOSE', name]);
        await r.settle();
        expect(got).toEqual([[3000, OWN], [2000, OWN]]);
        expect(plain(out)).toEqual({ n: 2, eose: true, eoses: [OWN, A, B], closed: [], raw: { [OWN]: { n: 4, floor: 2000 }, [A]: { n: 2, floor: 4000 } } });
        // asked again of our relay alone, with everything met before: nothing new, and still a full answer
        out = null;
        r.pool.subOnce([{ kinds: [1059], limit: 4 }], () => {}, 8000, { only: [OWN], detail: true }).then(x => { out = x; });
        const again = reqs(r.last(OWN)).pop()[1];
        evs.forEach(e => r.say(r.last(OWN), ['EVENT', again, e]));
        r.say(r.last(OWN), ['EOSE', again]);
        await r.settle();
        expect(plain(out)).toEqual({ n: 0, eose: true, eoses: [OWN], closed: [], raw: { [OWN]: { n: 4, floor: 2000 } } });
        // a relay that was not asked is not counted, whatever it sends under that name
        out = null;
        r.pool.subOnce([{ kinds: [1059] }], () => {}, 8000, { only: [OWN], detail: true, fresh: true }).then(x => { out = x; });
        const third = reqs(r.last(OWN)).pop()[1];
        r.say(r.last(A), ['EVENT', third, at(1000)]);
        r.say(r.last(OWN), ['EOSE', third]);
        await r.settle();
        expect(plain(out).raw).toEqual({});
    });

    test('with { idle } the time of a question counts from the last thing a relay sent for it: an answer still coming is not cut off, one that stops is', async () => {
        const r = rig({ all: [OWN], own: OWN }).up();
        let out = null, plainOut = null;
        r.pool.subOnce([{ kinds: [1059] }], () => {}, 1000, { only: [OWN], detail: true, idle: true }).then(x => { out = x; });
        const name = reqs(r.last(OWN)).pop()[1];
        // without it, the same question ends a second after it was asked, however much is still coming
        r.pool.subOnce([{ kinds: [1059] }], () => {}, 1000, { only: [OWN], detail: true, fresh: true }).then(x => { plainOut = x; });
        const other = reqs(r.last(OWN)).pop()[1];
        for (let i = 0; i < 5; i++) {
            await r.pass(800);
            const ev = at(9000 - i);
            r.say(r.last(OWN), ['EVENT', name, ev]);
            r.say(r.last(OWN), ['EVENT', other, ev]);
        }
        expect(r.now).toBe(4000);
        expect(out).toBeNull();                               // four seconds on, and still listening
        expect(plain(plainOut)).toMatchObject({ n: 1, eose: false });   // (cut off after its first second)
        await r.pass(999);
        expect(out).toBeNull();
        await r.pass(1);
        expect(plain(out)).toEqual({ n: 5, eose: false, eoses: [], closed: [], raw: { [OWN]: { n: 5, floor: 8996 } } });
        expect(r.last(OWN).sent.filter(f => f[0] === 'CLOSE' && f[1] === name)).toHaveLength(1);
    });

    test('a lasting question can be worded afresh for each relay, each time it is put on a socket', async () => {
        const r = rig({ all: [A, B, OWN], own: OWN });
        let clock = 100;
        const asked = [];
        r.pool.sub('main', (url) => { asked.push(url); return url === B ? null : [{ kinds: [1059], since: clock, ...(url === A ? {} : { limit: 0 }) }]; }, () => {}, null, { eoseAll: true });
        r.up();
        expect(reqs(r.last(OWN))).toEqual([['REQ', 'main', { kinds: [1059], since: 100, limit: 0 }]]);
        expect(reqs(r.last(A))).toEqual([['REQ', 'main', { kinds: [1059], since: 100 }]]);     // this relay is asked in its own way
        expect(reqs(r.last(B))).toEqual([]);                                                  // and this one, nothing
        expect(asked.sort()).toEqual([A, B, OWN].sort());
        // hours later our relay's socket is replaced: the question is put again, counted from then
        clock = 7300;
        r.shut(r.last(OWN));
        await r.pass(1000);
        r.open(r.last(OWN));
        expect(reqs(r.last(OWN))).toEqual([['REQ', 'main', { kinds: [1059], since: 7300, limit: 0 }]]);
        // so is one a relay closed and is asked again
        clock = 7400;
        r.say(r.last(A), ['CLOSED', 'main', 'rate-limited: slow down']);
        await r.pass(2000);
        expect(reqs(r.last(A)).pop()).toEqual(['REQ', 'main', { kinds: [1059], since: 7400 }]);
        // a wording that throws asks nobody, and breaks nothing
        r.pool.sub('odd', () => { throw new Error('no'); }, () => {});
        expect(r.sockets.filter(ws => !ws.closed).every(ws => !reqs(ws).some(f => f[1] === 'odd'))).toBe(true);
    });

    /** our relay's side of a reconciliation: it holds `theirs` and answers NEG-OPEN with the whole list, as the test relay does */
    const answerOpen = (r, ws, theirs) => {
        const open = ws.sent.filter(f => f[0] === 'NEG-OPEN').pop();
        r.say(ws, ['NEG-MSG', open[1], negIdList([...theirs].sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : 1)).map(x => x.id))]);
        return open;
    };
    const FILTER = { kinds: [1059], '#p': ['aa'.repeat(32)], since: 1000, until: 9000 };

    test('reconcile: one relay is asked which boxes this device lacks, on its own socket, under a name that says nothing; the answer is exact', async () => {
        const r = rig({ all: [A, OWN], own: OWN }).up();
        const mine = [1, 2, 3].map(i => ({ id: hid('m' + i), ts: 2000 + i })).concat([{ id: hid('both'), ts: 3000 }]);
        const theirs = [1, 2].map(i => ({ id: hid('r' + i), ts: 2500 + i })).concat([{ id: hid('both'), ts: 3000 }]);
        let out = null;
        r.pool.reconcile(OWN, FILTER, mine).then(x => { out = x; });
        const open = r.last(OWN).sent.filter(f => f[0] === 'NEG-OPEN');
        expect(open).toHaveLength(1);
        expect(open[0].slice(1, 3)).toEqual([expect.stringMatching(/^[0-9a-f]+$/), FILTER]);
        expect(r.last(A).sent.filter(f => /^NEG/.test(f[0]))).toEqual([]);                   // the other relay hears nothing of it
        // the other relay answers under that name all the same: not its conversation
        r.say(r.last(A), ['NEG-MSG', open[0][1], negIdList([hid('made up')])]);
        r.say(r.last(A), ['NEG-ERR', open[0][1], 'blocked: no']);
        await r.settle();
        expect(out).toBeNull();
        answerOpen(r, r.last(OWN), theirs);
        await r.settle();
        expect(plain(out)).toMatchObject({ ok: true, rounds: 1 });
        expect(plain(out).need.sort()).toEqual([hid('r1'), hid('r2')].sort());
        expect(plain(out).extra.sort()).toEqual([1, 2, 3].map(i => hid('m' + i)).sort());
        expect(r.last(OWN).sent.filter(f => f[0] === 'NEG-CLOSE')).toEqual([['NEG-CLOSE', open[0][1]]]);
        // a relay that has not opened is not asked, and nothing is concluded about it
        const down = rig({ all: [OWN], own: OWN });
        down.pool.start();
        expect(plain(await down.pool.reconcile(OWN, FILTER, []))).toEqual({ ok: false, error: 'not connected', why: 'lost' });
        // a page without sync.js: it says so, and the caller reads the old way
        const bare = rig({ all: [OWN], own: OWN }, { noSync: true }).up();
        expect(plain(await bare.pool.reconcile(OWN, FILTER, []))).toMatchObject({ ok: false, why: 'failed' });
    });

    test('reconcile: a relay that does not do it says so (a NOTICE in words, or NEG-ERR): "refused". Words about something else are not that answer', async () => {
        const r = rig({ all: [A, OWN], own: OWN }).up();
        let out = null;
        r.pool.reconcile(OWN, FILTER, []).then(x => { out = x; });
        r.say(r.last(OWN), ['NOTICE', 'restarting in five minutes']);                       // not about this
        r.say(r.last(A), ['NOTICE', 'ERROR: bad msg: negentropy disabled']);               // not this relay
        await r.settle();
        expect(out).toBeNull();
        r.say(r.last(OWN), ['NOTICE', 'ERROR: bad msg: negentropy disabled']);              // what relay.primal.net says
        await r.settle();
        expect(plain(out)).toEqual({ ok: false, error: 'ERROR: bad msg: negentropy disabled', why: 'refused' });
        expect(r.last(OWN).sent.filter(f => f[0] === 'NEG-CLOSE')).toEqual([]);              // (there is no session to close on a relay that has none)
        // NEG-ERR before anything else: it will not do it for this set
        out = null;
        r.pool.reconcile(OWN, FILTER, []).then(x => { out = x; });
        const name = r.last(OWN).sent.filter(f => f[0] === 'NEG-OPEN').pop()[1];
        r.say(r.last(OWN), ['NEG-ERR', name, 'blocked: too many events']);
        await r.settle();
        expect(plain(out)).toEqual({ ok: false, error: 'blocked: too many events', why: 'refused' });
        // "closed:" is the relay letting go of this one conversation, not of the idea
        out = null;
        r.pool.reconcile(OWN, FILTER, []).then(x => { out = x; });
        const second = r.last(OWN).sent.filter(f => f[0] === 'NEG-OPEN').pop()[1];
        r.say(r.last(OWN), ['NEG-ERR', second, 'closed: too many sessions']);
        await r.settle();
        expect(plain(out)).toMatchObject({ ok: false, why: 'failed' });
        // a NOTICE once the relay has begun to answer is about something else: the conversation goes on
        out = null;
        r.pool.reconcile(OWN, FILTER, [{ id: hid('m'), ts: 2000 }]).then(x => { out = x; });
        r.say(r.last(OWN), ['NEG-MSG', r.last(OWN).sent.filter(f => f[0] === 'NEG-OPEN').pop()[1], 'zz-not-hex']);
        await r.settle();
        expect(plain(out)).toMatchObject({ ok: false, why: 'failed' });                     // (a garbled answer: this time only)
    });

    test('reconcile: silence. A relay that is alive and never begins to answer does not know the question ("silent"); a dead line proves nothing ("lost") and is dialled again', async () => {
        const r = rig({ all: [A, OWN], own: OWN }).up();
        let out = null;
        r.pool.reconcile(OWN, FILTER, []).then(x => { out = x; });
        // with the question goes a check that the socket is alive at all
        const alive = probeOf(r.last(OWN));
        expect(alive && alive[2]).toEqual({ kinds: [21059], limit: 1 });
        expect(probeOf(r.last(A))).toBeUndefined();
        r.say(r.last(OWN), ['EOSE', alive[1]]);                                              // alive: it answers that
        await r.pass(7999);
        expect(out).toBeNull();
        await r.pass(1);
        expect(plain(out)).toEqual({ ok: false, error: 'timeout', why: 'silent' });
        expect(r.sockets.length).toBe(2);                                                    // (and its socket is left alone)
        // a socket that says nothing at all: the check finds it out first, the conversation ends with it, and nothing is said of the relay
        out = null;
        r.pool.reconcile(OWN, FILTER, []).then(x => { out = x; });
        await r.pass(6000);
        expect(plain(out)).toMatchObject({ ok: false, why: 'lost' });
        expect(r.sockets.length).toBe(3);                                                    // dialled again at once
        // a socket that closes in the middle of one
        r.open(r.last(OWN));
        out = null;
        r.pool.reconcile(OWN, FILTER, []).then(x => { out = x; });
        r.shut(r.last(OWN));
        await r.settle();
        expect(plain(out)).toEqual({ ok: false, error: 'the relay went away', why: 'lost' });
    });

    test('reconcile: a relay that has answered one before and then says nothing has not unlearnt it: "lost", and its line is checked', async () => {
        const r = rig({ all: [OWN], own: OWN }).up();
        let out = null;
        r.pool.reconcile(OWN, FILTER, []).then(x => { out = x; });
        r.say(r.last(OWN), ['EOSE', probeOf(r.last(OWN))[1]]);
        answerOpen(r, r.last(OWN), []);
        await r.settle();
        expect(plain(out)).toEqual({ ok: true, need: [], extra: [], rounds: 1 });
        const probes = () => r.sockets.flatMap(ws => ws.sent.filter(f => f[0] === 'REQ' && /^alive-/.test(f[1])));
        expect(probes()).toHaveLength(1);
        // the next one: no check goes with it (the relay is known to answer these) …
        out = null;
        r.pool.reconcile(OWN, FILTER, []).then(x => { out = x; });
        expect(probes()).toHaveLength(1);
        // … and when it says nothing, though the socket goes on talking, the relay is not written off: the line is checked
        r.pool.sub('live', [{ kinds: [1] }], () => {});
        r.say(r.last(OWN), ['EVENT', 'live', note('still talking')]);
        await r.pass(8000);
        expect(plain(out)).toEqual({ ok: false, error: 'timeout', why: 'lost' });
        expect(probes()).toHaveLength(2);
        // stop() ends one that is under way
        r.say(r.last(OWN), ['EOSE', probes()[1][1]]);
        out = null;
        r.pool.reconcile(OWN, FILTER, []).then(x => { out = x; });
        r.pool.stop();
        await r.settle();
        expect(plain(out)).toMatchObject({ ok: false, why: 'lost' });
    });
});
