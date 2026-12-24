// chat/core/sync.js: one reconciliation with a relay, driven by hand (the frames a relay would send are made here).
const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const { N, negIdList } = require('../relay-world');
globalThis.NostrTools = N;
const Sync = require('../../../chat/core/sync.js');

const id = (n) => crypto.createHash('sha256').update('box ' + n).digest('hex');
const FILTER = { kinds: [1059], '#p': ['aa'.repeat(32)], since: 1000 };
/** a relay that holds `theirs` and answers as the test relay does: the whole list at once */
function relay(theirs) {
    const sent = [];
    let s = null;
    const answer = (frame) => {
        sent.push(frame);
        if (frame[0] === 'NEG-OPEN') queueMicrotask(() => s.feed(['NEG-MSG', frame[1], negIdList([...theirs].sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : 1)).map(x => x.id))]));
    };
    return { sent, answer, bind(x) { s = x; } };
}

test('the library is in the bundle', () => { expect(Sync.available()).toBe(true); });

test('a device learns exactly what it lacks and what only it has, then closes the session', async () => {
    const mine = [1, 2, 3, 4].map(i => ({ id: id('m' + i), ts: 1000 + i })).concat([{ id: id('both'), ts: 2000 }]);
    const theirs = [1, 2, 3].map(i => ({ id: id('r' + i), ts: 1500 + i })).concat([{ id: id('both'), ts: 2000 }]);
    const r = relay(theirs);
    const s = Sync.session('neg-1', FILTER, mine, r.answer);
    r.bind(s);
    const out = await s.done;
    expect(out.ok).toBe(true);
    expect(out.need.sort()).toEqual(theirs.filter(x => x.id !== id('both')).map(x => x.id).sort());
    expect(out.extra.sort()).toEqual(mine.filter(x => x.id !== id('both')).map(x => x.id).sort());
    expect(r.sent[0].slice(0, 3)).toEqual(['NEG-OPEN', 'neg-1', FILTER]);
    expect(r.sent[r.sent.length - 1]).toEqual(['NEG-CLOSE', 'neg-1']);
});

test('nothing held: everything the relay has is needed; nothing anywhere: nothing is', async () => {
    const theirs = Array.from({ length: 150 }, (_, i) => ({ id: id('r' + i), ts: 1000 + (i % 7) }));
    let r = relay(theirs), s = Sync.session('n', FILTER, [], r.answer);
    r.bind(s);
    expect((await s.done).need.length).toBe(150);
    r = relay([]); s = Sync.session('n2', FILTER, [], r.answer); r.bind(s);
    expect(await s.done).toEqual({ ok: true, need: [], extra: [], rounds: 1 });
});

test('rows that would trip the library are passed over: an id twice, a bad id, a time that is not whole seconds', async () => {
    const good = { id: id('ok'), ts: 1234 };
    const r = relay([good]);
    const s = Sync.session('n', FILTER, [good, good, { id: 'zz', ts: 1 }, { id: id('frac'), ts: 1.5 }, null, { id: id('neg'), ts: -4 }], r.answer);
    r.bind(s);
    expect(await s.done).toEqual({ ok: true, need: [], extra: [], rounds: 1 });
});

test('a relay that does not speak it: NEG-ERR, a NOTICE, a closed socket, silence, a garbled answer all end as "read the old way"', async () => {
    const quiet = () => {};
    let s = Sync.session('a', FILTER, [], quiet);
    expect(s.feed(['NEG-ERR', 'a', 'blocked: too many events'])).toBe(true);
    expect(await s.done).toEqual({ ok: false, error: 'blocked: too many events' });
    s = Sync.session('b', FILTER, [], quiet);
    expect(Sync.refusal('ERROR: bad msg: negentropy disabled')).toBe(true);
    expect(Sync.refusal('rate-limited: slow down')).toBe(false);
    s.refuse('ERROR: bad msg: negentropy disabled');
    expect((await s.done).ok).toBe(false);
    s = Sync.session('c', FILTER, [], quiet, { timeoutMs: 60 });
    expect(await s.done).toEqual({ ok: false, error: 'timeout' });
    s = Sync.session('d', FILTER, [], quiet);
    expect(s.feed(['NEG-MSG', 'd', 'zz-not-hex'])).toBe(true);
    expect((await s.done).ok).toBe(false);
    // frames of another session, and frames after the end, are not this one's
    s = Sync.session('e', FILTER, [], quiet);
    expect(s.feed(['NEG-MSG', 'other', '61'])).toBe(false);
    expect(s.feed(['EVENT', 'e', {}])).toBe(false);
    s.refuse('gone');
    await s.done;
    expect(s.feed(['NEG-MSG', 'e', '61'])).toBe(false);
});

test('the first answer can be given less time than the ones after it: a relay that has never heard of the question is not waited on for long', async () => {
    const mine = Array.from({ length: 100 }, (_, i) => ({ id: id('m' + i), ts: 1000 + i }));
    // nothing comes back at all: over after firstMs, not after the long wait
    let t0 = Date.now();
    let s = Sync.session('g', FILTER, mine, () => {}, { firstMs: 60, timeoutMs: 5000 });
    expect(await s.done).toEqual({ ok: false, error: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(2000);
    // once it has begun to answer, each answer has the long wait: one that comes after firstMs has passed is still heard
    let later = null;
    const slow = (frame) => { if (frame[0] === 'NEG-MSG') later = setTimeout(() => s.feed(['NEG-MSG', frame[1], negIdList([])]), 200); };
    s = Sync.session('h', FILTER, mine, slow, { firstMs: 100, timeoutMs: 5000 });
    // (a first answer that does not settle it: a fingerprint that never matches, so the device asks on)
    expect(s.feed(['NEG-MSG', 'h', '61' + '0000' + '01' + '00'.repeat(16)])).toBe(true);
    const out = await s.done;
    clearTimeout(later);
    expect(out.ok).toBe(true);
    // left out, the first answer has as long as the others
    t0 = Date.now();
    s = Sync.session('i', FILTER, [], () => {}, { timeoutMs: 80 });
    expect(await s.done).toEqual({ ok: false, error: 'timeout' });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(70);
});

test('a relay that never stops talking is cut off', async () => {
    const mine = Array.from({ length: 100 }, (_, i) => ({ id: id('m' + i), ts: 1000 + i }));
    let s = null;
    // answers every message with a fingerprint that never matches, so the device keeps splitting
    const stubborn = (frame) => { if (frame[0] !== 'NEG-CLOSE') queueMicrotask(() => s.feed(['NEG-MSG', frame[1], '61' + '0000' + '01' + '00'.repeat(16)])); };
    s = Sync.session('f', FILTER, mine, stubborn, { maxRounds: 5 });
    const out = await s.done;
    expect(out.ok).toBe(false);
});
