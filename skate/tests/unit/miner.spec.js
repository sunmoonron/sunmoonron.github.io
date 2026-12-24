// chat/core/guard.js, the miner's watchdog (v4.0), in plain Node: a worker made here that answers only when the test
// says so, and a clock the test moves. A worker that fails says so and its jobs are done on the page (that was there);
// one that says nothing held every message that came after it on "sending". What is pinned: a message's work that
// the worker has not answered in 2 s is done on the page, with every other small job the worker holds, and so are the
// next ones until the worker is heard from again; each bit a relay asks on top doubles that time; long work (a guide,
// a listing) is never taken from the worker.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { test, expect } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..', '..');
const BUNDLE = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'nostr.bundle.js'), 'utf8');
const N = new Function(BUNDLE + '\n; return NostrTools;')();
// (the guard gets a NostrTools of its own, made inside its context: the library takes an event only from its own realm)
const LIB = new vm.Script(BUNDLE, { filename: 'nostr.bundle.js' });
const GUARD = fs.readFileSync(path.join(ROOT, 'chat', 'core', 'guard.js'), 'utf8');
const plain = (o) => JSON.parse(JSON.stringify(o));
const tpl = (n) => ({ kind: 1059, created_at: 1700000000 + n, tags: [['p', 'aa'.repeat(32)]], content: 'box ' + n, pubkey: '0'.repeat(64) });

function rig(config = {}) {
    const workers = [], timers = new Map();
    let now = 0, seq = 0;
    class Worker {
        constructor(url) { this.url = url; this.posted = []; this.on = {}; workers.push(this); }
        addEventListener(type, fn) { (this.on[type] ||= []).push(fn); }
        postMessage(m) { this.posted.push(m); }
    }
    const window = { SealedChat: { config: { powWorker: 'https://site.example/app/miner.js', ...config } } };
    const page = vm.createContext({
        window, Worker, URL, crypto: globalThis.crypto, TextEncoder, TextDecoder,
        setTimeout: (fn, ms = 0) => { const id = ++seq; timers.set(id, { id, at: now + ms, fn }); return id; },
        clearTimeout: (id) => { timers.delete(id); },
        console: { warn() {}, log() {}, error() {} }
    });
    LIB.runInContext(page);
    vm.runInContext(GUARD, page, { filename: 'guard.js' });
    const guard = window.SealedChat.guard;
    const settle = () => new Promise(r => setImmediate(r));
    return {
        guard, workers, settle,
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
        /** the worker says something */
        says(data) { workers[0].on.message.forEach(fn => fn({ data })); },
        /** a job handed to the miner, and what became of it */
        job(n, bits) { const j = { done: null }; guard.mine(tpl(n), bits).then(e => { j.done = plain(e); }); return j; }
    };
}
const bitsOf = (r, e) => r.guard.eventPow({ ...e, id: N.getEventHash(e) });

test('a message\'s work the worker does not answer in 2 s is done on the page, and the next ones too, until the worker is heard from again', async () => {
    const r = rig();
    const first = r.job(1, 8);
    await r.settle();
    expect(r.workers).toHaveLength(1);
    expect(r.workers[0].url).toBe('https://site.example/app/miner.js');
    expect(r.workers[0].posted.map(m => [m.job, m.bits])).toEqual([[1, 8]]);
    await r.pass(1999);
    expect(first.done).toBeNull();
    await r.pass(1);
    expect(first.done.created_at).toBe(1700000001);           // the same event, its time untouched, with the work on it
    expect(bitsOf(r, first.done)).toBeGreaterThanOrEqual(8);
    // the next message does not wait two seconds of its own: the worker is not asked while it is silent
    const second = r.job(2, 8);
    await r.settle();
    expect(second.done && bitsOf(r, second.done)).toBeGreaterThanOrEqual(8);
    expect(r.workers[0].posted).toHaveLength(1);
    // the worker answers the first job after all (it was only slow to start): too late for that job, but it is alive
    r.says({ job: 1, ok: true, event: { ...tpl(1), tags: [...tpl(1).tags, ['nonce', '7', '8']] } });
    const third = r.job(3, 8);
    await r.settle();
    expect([third.done, r.workers[0].posted.map(m => m.job)]).toEqual([null, [1, 2]]);
    r.says({ job: 2, ok: true, event: { ...tpl(3), tags: [...tpl(3).tags, ['nonce', 'from the worker', '8']] } });
    await r.settle();
    expect(third.done.tags[1]).toEqual(['nonce', 'from the worker', '8']);
    await r.pass(10000);                                      // (answered in time: its watch is over, nothing is taken back)
    // silent once more. Long work still goes to the worker, and stays there: on the page it would freeze it for many seconds
    const fourth = r.job(4, 8);
    await r.pass(2000);
    expect(bitsOf(r, fourth.done)).toBeGreaterThanOrEqual(8);
    const guide = r.job(5, 20);
    await r.pass(3600000);
    expect([guide.done, r.workers[0].posted.map(m => m.bits)]).toEqual([null, [8, 8, 8, 20]]);
});

test('a job answered in time is the worker\'s; when a watch runs out, every small job the worker holds comes back with it', async () => {
    const r = rig();
    const a = r.job(1, 8);
    await r.pass(1500);
    r.says({ job: 1, ok: true, event: { ...tpl(1), tags: [...tpl(1).tags, ['nonce', 'from the worker', '8']] } });
    await r.pass(5000);
    expect(a.done.tags[1]).toEqual(['nonce', 'from the worker', '8']);
    const b = r.job(2, 8);
    await r.pass(1000);
    const c = r.job(3, 8), guide = r.job(4, 20);
    await r.pass(999);
    expect([b.done, c.done]).toEqual([null, null]);
    await r.pass(1);                                          // b's two seconds are up; c has waited one
    expect([bitsOf(r, b.done) >= 8, bitsOf(r, c.done) >= 8, guide.done]).toEqual([true, true, null]);
});

test('each bit a relay asks on top of a message\'s usual work doubles the time it is given', async () => {
    const r = rig();
    expect(r.guard.MOST).toBe(16);
    const j = r.job(1, 12);                                   // 4 bits more than the 8 of a box: 16 times the work, 32 s
    await r.pass(31999);
    expect(j.done).toBeNull();
    await r.pass(1);
    expect(bitsOf(r, j.done)).toBeGreaterThanOrEqual(12);
    // a host that asks no work of a message: the 8 bits a relay may still ask are a blink too, and get the two seconds
    const none = rig({ pow: { chat: 0 } });
    expect(none.guard.POW.chat).toBe(0);
    const k = none.job(1, 8);
    await none.pass(1999);
    expect(k.done).toBeNull();
    await none.pass(1);
    expect(bitsOf(none, k.done)).toBeGreaterThanOrEqual(8);
});
