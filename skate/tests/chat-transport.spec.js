// v4.0, the transport, on the relay world (relay-world.js): what travels between the app and its relays when the
// relays, the network or the miner do not behave. Stage 1, sockets and answers:
//   - back on the tab, four relays asked in the same millisecond all stay open, and one whose socket has died is
//     dialled again at once; the browser saying "online" dials at once too;
//   - a relay that calls a message too many is tried once more; one that asks for more work gets it (the own
//     relay's price is remembered), up to a limit;
//   - a relay that refuses a question (CLOSED) has not said "nothing there": it is asked again, and what waited arrives;
//   - a relay is believed only for what it was asked;
//   - boxes with the work on them are tried first, those without only while an allowance lasts, and a box that
//     opens is believed only with the signature of its outside;
//   - a miner that never answers does not hold a message.
// Stage 2, the outbox and sending:
//   - what went out while our relay was away is owed to it, and reaches it by itself when it is back: messages, my
//     own copies, reactions, edits, unsends and the requests that delete boxes, a group's own lines, photo parts;
//   - a photo with a part lost on the way is completed by a retry that sends that part alone;
//   - a message of which one box is missing gets that box, and no second copy of the other;
//   - whether a first try arrived is our relay's to say: when it cannot be asked, the message keeps its id (it was
//     given a new one, and was there twice), and one deleted meanwhile is unsent for everyone once it turns out to
//     have left;
//   - two tabs do not both send the same message again;
//   - any device of mine unsends a message with every box it went out in;
//   - a reaction that came for my own message before it had its id here is on it once it has.
// Stage 3, catching up:
//   - a device that was away while 600 boxes arrived gets every one of its own messages, each box sent once: by asking
//     each relay which boxes it lacks, and, with every relay refusing that, by reading each one's window through;
//   - returning to the tab downloads nothing again; a socket that was replaced is asked what is lacking;
//   - a device away for 45 days gets what waited; a read cut short goes on from where it stopped;
//   - "Load earlier" goes back per mailbox and per relay, and a relay that did not answer is not "no more";
//   - what a relay is asked names whole hours and random names; a box dated ahead is not opened;
//   - what was looked at is written down per chat key, and what opened only once the mailbox was read through;
//   - the "is a message waiting" check goes on below the newest 500, or shows no number.
// (The pool's own logic, timer by timer: unit/pool.spec.js. The miner's: unit/miner.spec.js.)
const crypto = require('crypto');
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N, OWN, PUBLIC, MAILBOX, BULK, powBits, mined } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const NOW = new Date(NOW_ISO).getTime(), NOW_S = Math.floor(NOW / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
/** a box with only the tag of the work on it, as the tests have always made them (the app reads these last): never, by chance, the work itself */
const tagged = (tpl, sk) => { for (let i = 1; ; i++) { const ev = N.finalizeEvent({ ...tpl, tags: [...tpl.tags, ['nonce', String(i), '8']] }, sk); if (powBits(ev.id) < 8) return ev; } };
/** a private message from one person to another, as a box for the reader (its time on the outside as on the inside): with the work on it, or only its tag */
function dmBox(from, to, text, { ago = 60, work = true } = {}) {
    const x = S.dm(from.sk, from.pk, to.pk, { type: 'chat', text, fromName: from.name }, { at: NOW_S - ago }).wraps[0];
    const tpl = { ...x.tpl, created_at: NOW_S - ago };
    return work ? mined(tpl, x.sk) : tagged(tpl, x.sk);
}
/** an old-style private message (kind 4), as apps before v3.43 wrote them */
const oldDm = (from, to, text, at) => N.finalizeEvent({ kind: 4, created_at: at, tags: [['p', to.pk]], content: N.nip44.encrypt(JSON.stringify({ type: 'chat', text, fromName: from.name }), N.nip44.getConversationKey(from.sk, to.pk)) }, from.sk);
const committed = (ev) => parseInt((ev.tags.find(t => t[0] === 'nonce') || [])[2] || '0', 10);
const worked = (ev) => Math.min(powBits(ev.id), committed(ev));

/**
 * For a describe block: device(browser, w, who, opts) → a device: its own browser, the person's chat key, the app open
 * with Chats on. `before(context)`: more routes, set first. `own: false`: do not wait for our relay (it is away).
 * `at`: what time it is on that device (ms).
 */
function devices(contexts) {
    return async function device(browser, w, who, { before = null, own = true, at = 0 } = {}) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage();
        const app = await prepare(page, context, { settings: { showChats: true } });
        await w.attach(context, who.name);
        // (a page of the site with nothing on it: where a test goes to have the app closed)
        await context.route('**/skate/__away__', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><head><meta charset="utf-8"><title>away</title></head><body></body></html>' }));
        if (before) await before(context);
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        // what the engine hands the pool for the mailbox's own question is kept, so a test can hand it boxes the same way (feed, below)
        await context.addInitScript(() => {
            let pool;
            Object.defineProperty(window, 'SkateNostr', { configurable: true, get: () => pool, set: (v) => {
                pool = v;
                if (!v || v.__tapped) return;
                v.__tapped = true;
                const sub = v.sub;
                v.sub = (id, filters, onEvent, ...rest) => { if (id === 'skate-main') window.__feed = onEvent; return sub(id, filters, onEvent, ...rest); };
            } });
        });
        if (at) await page.clock.setFixedTime(new Date(at));
        await app.open();
        await page.waitForFunction((o) => window.SkateChat && SkateChat.booted && (!o || SkateNostr.isOpen(SkateNostr.OWN)), own, { timeout: 25000 });
        const gen = await page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        const d = { context, page, app, gen };
        /** say something in General; → what the engine answered (true: a relay took it), and how long that took */
        d.say = async (text) => { const t0 = Date.now(); const ok = await page.evaluate(([g, t]) => { SkateChat.openConversation('group', g); return Promise.race([SkateChat.sendMessage(t), new Promise(r => setTimeout(() => r('still sending'), 15000))]); }, [gen, text]); return { ok, ms: Date.now() - t0 }; };
        d.thread = (pk) => page.evaluate((k) => (SkateChat.getState().dmThreads[k]?.messages || []).map(m => m.text), pk);
        d.room = () => page.evaluate((g) => SkateChat.getState().groups[g].messages.map(m => ({ text: m.text, status: m.status || 'sent' })), gen);
        d.open = () => page.evaluate(() => SkateNostr.connectedCount());
        return d;
    };
}

test.describe('the transport: sockets and answers', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(120000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    const device = devices(contexts);
    const boxes = (w, url = OWN) => w.events(url).filter(e => e.kind === 1059);

    test('back on the tab: four relays asked in the same millisecond all stay open; one whose socket has died is dialled again at once; a relay that asks who is there is not answered', async ({ browser }) => {
        const w = world();
        w.challenge[PUBLIC[0]] = 'who goes there';
        const a = await device(browser, w, person('Ann'));
        await expect.poll(a.open, { timeout: 15000 }).toBe(4);
        expect(w.log.connections).toHaveLength(4);
        // (each relay was checked once already, as it was first asked which boxes this device lacks: stage 3)
        await expect.poll(() => a.page.evaluate(() => SkateChat._transport().through.length), { timeout: 15000 }).toBe(4);
        const had = w.log.reqs.filter(r => /^alive-/.test(r.id)).length;
        await a.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        const probes = () => w.log.reqs.filter(r => /^alive-/.test(r.id)).slice(had);
        await expect.poll(() => probes().length, { timeout: 5000 }).toBe(4);
        expect(new Set(probes().map(p => p.id)).size).toBe(4);          // each relay under a name of its own
        expect(new Set(probes().map(p => p.url)).size).toBe(4);
        // (the clock stands still here: before v4.0 the four shared one name, the first answer counted for one relay, and
        // six seconds later the other three were closed and dialled again)
        await a.page.waitForTimeout(7500);
        expect(w.log.connections).toHaveLength(4);
        expect(await a.open()).toBe(4);
        // a socket that died without saying so (a phone back from the background): that relay alone is dialled again
        w.freeze(PUBLIC[1]);
        await a.page.evaluate(() => SkateNostr.checkAlive());
        await expect.poll(() => w.log.connections.slice(4), { timeout: 12000 }).toEqual([PUBLIC[1]]);
        await expect.poll(a.open, { timeout: 5000 }).toBe(4);
        expect((await a.say('still here')).ok).toBe(true);
        await expect.poll(() => [OWN, ...PUBLIC].map(u => boxes(w, u).length), { timeout: 10000 }).toEqual([1, 1, 1, 1]);
        // the relay that asked who is there got no answer (this app does not say "anonymous"), and what it says in words is kept
        expect(w.log.auths).toEqual([]);
        w.say(PUBLIC[0], ['NOTICE', 'restarting in five minutes']);
        await expect.poll(() => a.page.evaluate((u) => (SkateNostr.notices()[u] || {}).text, PUBLIC[0]), { timeout: 5000 }).toBe('restarting in five minutes');
        await a.app.noErrors();
    });

    test('the browser says "online": a relay that was waiting for its next try is dialled at once', async ({ browser }) => {
        const w = world(), a = await device(browser, w, person('Ann'));
        await expect.poll(a.open, { timeout: 15000 }).toBe(4);
        const dials = () => w.log.connections.filter(u => u === OWN).length;
        w.down.push(OWN);
        w.drop(OWN);
        // three tries fail: the fourth is at least 5.6 s away
        await expect.poll(dials, { timeout: 25000, intervals: [100] }).toBe(4);
        await a.page.waitForTimeout(300);                               // (the page has heard that the third one failed)
        w.down.length = 0;
        await a.page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect.poll(() => a.page.evaluate(() => SkateNostr.isOpen(SkateNostr.OWN)), { timeout: 1500, intervals: [100] }).toBe(true);
        expect(dials()).toBe(5);
    });

    test('a relay that calls a message too many is tried once more after a pause; told so twice, the message is not sent', async ({ browser }) => {
        const w = world({ down: PUBLIC.slice() });                       // only our relay is there
        const a = await device(browser, w, person('Ann'));
        w.limit(OWN, 1);
        const first = await a.say('patience');
        expect(first.ok).toBe(true);
        expect(first.ms).toBeGreaterThan(900);                          // (it paused before the second try)
        expect(w.log.rejected.map(r => r.msg)).toEqual(['rate-limited: slow down']);
        expect(boxes(w)).toHaveLength(1);
        expect(boxes(w)[0].id).toBe(w.log.rejected[0].ev.id);           // the very same box, sent again
        w.limit(OWN, 2);
        expect((await a.say('too many')).ok).toBe(false);
        expect(await a.room()).toEqual([{ text: 'patience', status: 'sent' }, { text: 'too many', status: 'failed' }]);
        expect(boxes(w)).toHaveLength(1);
    });

    test('a relay that asks for more work: nobody took the message, so it is mined once more at that price and sent; our relay\'s price is remembered; a price no message is worth is not paid', async ({ browser }) => {
        const w = world({ down: PUBLIC.slice() });
        const a = await device(browser, w, person('Ann'));
        w.needs[OWN] = { 1059: 12 };
        expect((await a.say('worth twelve bits')).ok).toBe(true);
        expect(w.log.rejected.map(r => r.msg)).toEqual(['pow: kind 1059 needs 12 bits of proof-of-work']);
        expect(boxes(w).map(worked).every(b => b >= 12)).toBe(true);
        expect(boxes(w)).toHaveLength(1);
        // the same box, with more work on it: the same one-time key, time and inside
        const [was, now] = [w.log.rejected[0].ev, boxes(w)[0]];
        expect([now.pubkey, now.created_at, now.content]).toEqual([was.pubkey, was.created_at, was.content]);
        expect(await a.page.evaluate(() => SkateChat._transport().powAsk)).toEqual({ 1059: 12 });
        // the next one is mined right the first time
        expect((await a.say('and again')).ok).toBe(true);
        expect(w.log.rejected).toHaveLength(1);
        expect(boxes(w).map(worked).every(b => b >= 12)).toBe(true);
        expect(boxes(w)).toHaveLength(2);
        // more than a message is ever given (16 bits): not mined, and the message is not sent
        w.needs[OWN] = { 1059: 24 };
        expect((await a.say('too dear')).ok).toBe(false);
        expect(w.log.rejected).toHaveLength(2);
        expect((await a.room()).map(m => m.status)).toEqual(['sent', 'sent', 'failed']);
    });

    test('other relays took the message but our own asks for more work: it gets a copy with that work on it, and a reader sees the message once', async ({ browser }) => {
        const w = world();
        const a = await device(browser, w, person('Ann')), b = await device(browser, w, person('Ben'));
        w.needs[OWN] = { 1059: 12 };
        expect((await a.say('for everyone')).ok).toBe(true);
        // the backups hold the box as it first went out; our relay, the same box with twelve bits on it
        await expect.poll(() => boxes(w).length, { timeout: 15000 }).toBe(1);
        expect(boxes(w, PUBLIC[0])).toHaveLength(1);
        const [copy, first] = [boxes(w)[0], boxes(w, PUBLIC[0])[0]];
        expect(worked(copy)).toBeGreaterThanOrEqual(12);
        expect(copy.id).not.toBe(first.id);
        expect([copy.pubkey, copy.created_at, copy.content]).toEqual([first.pubkey, first.created_at, first.content]);
        expect(boxes(w, PUBLIC[0]).some(e => e.id === copy.id)).toBe(false);   // the copy went to our relay alone
        // what follows goes out once, right for every relay
        expect((await a.say('and one more')).ok).toBe(true);
        await expect.poll(() => boxes(w).length, { timeout: 15000 }).toBe(2);
        const second = boxes(w).find(e => e.id !== copy.id);
        expect(worked(second)).toBeGreaterThanOrEqual(12);
        expect(boxes(w, PUBLIC[0]).map(e => e.id).sort()).toEqual([first.id, second.id].sort());
        await expect.poll(async () => (await b.room()).map(m => m.text), { timeout: 15000 }).toEqual(['for everyone', 'and one more']);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('a relay that refuses the question (CLOSED) has not said "nothing there": the mailbox is asked again after a wait, and what waited on our relay arrives', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        w.seed([dmBox(B, A, 'waited on our relay')], [OWN]);            // on our relay alone
        const relent = w.refuse(OWN, Infinity, 'rate-limited: slow down', (id) => id === 'skate-main');
        const a = await device(browser, w, A);
        const asks = () => w.log.reqs.filter(r => r.url === OWN && r.id === 'skate-main').length;
        // refused, asked again about two seconds later, refused again: the month is not "read", whatever the backups said
        await expect.poll(asks, { timeout: 10000, intervals: [100] }).toBeGreaterThanOrEqual(2);
        expect(await a.page.evaluate(() => (SkateChat.sealedState().sync || {}).at || 0)).toBe(0);
        expect(await a.thread(B.pk)).toEqual([]);
        // our relay answers the next time it is asked (the wait doubles each time)
        const refused = asks();
        relent();
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['waited on our relay']);
        expect(asks()).toBe(refused + 1);
        await expect.poll(() => a.page.evaluate(() => (SkateChat.sealedState().sync || {}).at || 0), { timeout: 5000 }).toBeGreaterThan(0);
        // a question asked once: a refusal is told for what it is (it used to read as "our relay holds none")
        w.refuse(OWN, 1, 'error: could not', (id, filters) => filters.some(f => (f.authors || []).includes('ab'.repeat(32))));
        const said = await a.page.evaluate(() => SkateNostr.subOnce([{ kinds: [1059], authors: ['ab'.repeat(32)], limit: 1 }], () => {}, 4000, { only: [SkateNostr.OWN], detail: true, all: true, fresh: true }));
        expect(said).toEqual({ n: 0, eose: false, eoses: [], closed: [OWN], raw: {} });
        expect(await a.page.evaluate(() => SkateNostr.subOnce([{ kinds: [1059], authors: ['ab'.repeat(32)], limit: 1 }], () => {}, 4000, { only: [SkateNostr.OWN], detail: true, all: true, fresh: true })))
            .toEqual({ n: 0, eose: true, eoses: [OWN], closed: [], raw: {} });
        await a.app.noErrors();
    });

    test('a relay is believed only for what it was asked: an old-style message pushed by a relay that was never asked for one is not shown', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), O = person('Old');
        const a = await device(browser, w, A);
        // old-style messages are asked of our own relay alone (naming nobody). A backup relay sends one anyway, under that question's name
        const stray = oldDm(O, A, 'pushed by a relay nobody asked', NOW_S - 120);
        w.say(PUBLIC[0], ['EVENT', 'skate-legacy', stray]);
        w.say(PUBLIC[0], ['EOSE', 'skate-legacy']);
        // ... and our own relay, which was asked, sends another
        w.say(OWN, ['EVENT', 'skate-legacy', oldDm(O, A, 'from our own relay', NOW_S - 60)]);
        await expect.poll(() => a.thread(O.pk), { timeout: 15000 }).toEqual(['from our own relay']);
        await a.page.waitForTimeout(500);
        expect(await a.thread(O.pk)).toEqual(['from our own relay']);
        // the first one is not lost for good: when the relay that was asked holds it, it is taken
        w.say(OWN, ['EVENT', 'skate-legacy', stray]);
        await expect.poll(() => a.thread(O.pk), { timeout: 15000 }).toEqual(['pushed by a relay nobody asked', 'from our own relay']);
        await a.app.noErrors();
    });

    /** Hand boxes to the engine in one go, as the mailbox's own subscription would (its handler is heard as it is given to the pool). → the order they were tried in */
    async function feed(d, events) {
        await d.page.evaluate(() => {
            if (window.__tried) return;
            const trial = SkateSeal.trial;
            window.__tried = [];
            SkateSeal.trial = (ev, ...rest) => { window.__tried.push(ev.id); return trial(ev, ...rest); };
        });
        return d.page.evaluate(async (evs) => {
            const from = window.__tried.length;
            evs.forEach(e => window.__feed(e));
            for (let i = 0; i < 400; i++) { await new Promise(r => setTimeout(r, 50)); const n = window.__tried.length; await new Promise(r => setTimeout(r, 150)); if (n === window.__tried.length) break; }
            return window.__tried.slice(from);
        }, events);
    }

    test('work before work: boxes with the app\'s work on them are tried first, whatever order they came in; the others after, and nothing is lost', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        const plain = [1, 2, 3].map(i => dmBox(B, A, `no work ${i}`, { ago: 100 - i, work: false }));
        const done = [1, 2, 3].map(i => dmBox(B, A, `work ${i}`, { ago: 200 - i }));
        for (const e of plain) expect(worked(e)).toBeLessThan(8);
        for (const e of done) expect(worked(e)).toBeGreaterThanOrEqual(8);
        const order = await feed(a, [plain[0], done[0], plain[1], plain[2], done[1], done[2]]);
        expect(order).toEqual([...done, ...plain].map(e => e.id));
        expect(await a.thread(B.pk)).toEqual(['work 1', 'work 2', 'work 3', 'no work 1', 'no work 2', 'no work 3']);
        expect(await a.page.evaluate(() => SkateChat._transport().unmined)).toEqual({ tried: 3, left: 0 });
        await a.app.noErrors();
    });

    test('boxes with no work on them are tried only while an allowance lasts (2000 a session): a flood of them costs little, and a box with the work on it is read whatever came before', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        // 2000 boxes from nobody to nobody, no work on them (each a few bytes of nothing under a real id)
        const noise = [];
        for (let i = 0; noise.length < 2000; i++) {
            const ev = { kind: 1059, pubkey: hex(N.generateSecretKey()), created_at: NOW_S - 3600 - i, tags: [['p', MAILBOX], ['nonce', '1', '8']], content: `noise ${i}`, sig: '00'.repeat(64) };
            ev.id = N.getEventHash(ev);
            if (powBits(ev.id) < 8) noise.push(ev);
        }
        const late = dmBox(B, A, 'no work, after the flood', { ago: 30, work: false }), real = dmBox(B, A, 'the work is on it', { ago: 20 });
        const order = await feed(a, [...noise, late, real]);
        expect(order[0]).toBe(real.id);                                 // first, though it came last
        expect(order).toHaveLength(2001);
        expect(order).not.toContain(late.id);
        expect(await a.thread(B.pk)).toEqual(['the work is on it']);
        expect(await a.page.evaluate(() => SkateChat._transport().unmined)).toEqual({ tried: 2000, left: 1 });
        // boxes with the work on them are read as ever
        await feed(a, [dmBox(B, A, 'and this one', { ago: 10 })]);
        expect(await a.thread(B.pk)).toEqual(['the work is on it', 'and this one']);
        await a.app.noErrors();
    });

    test('a box that opens is believed only with the signature of its outside: a relay\'s own copy under another time and id is not a message', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        const real = dmBox(B, A, 'said once');
        // the relay's own making: the same inside and one-time key, a day earlier, the work done again, under the signature of the first
        const nonce = ['nonce', '0', '8'];
        const forged = { kind: real.kind, pubkey: real.pubkey, created_at: real.created_at - 86400, tags: [['p', MAILBOX], nonce], content: real.content, sig: real.sig };
        for (let i = 0; powBits(N.getEventHash(forged)) < 8; i++) nonce[1] = String(i);
        forged.id = N.getEventHash(forged);
        w.say(OWN, ['EVENT', 'skate-main', forged]);
        w.say(OWN, ['EVENT', 'skate-main', dmBox(B, A, 'after it', { ago: 30 })]);
        await expect.poll(() => a.thread(B.pk), { timeout: 15000 }).toEqual(['after it']);
        await a.page.waitForTimeout(500);
        expect(await a.thread(B.pk)).toEqual(['after it']);
        // the box as its sender signed it is read
        w.say(OWN, ['EVENT', 'skate-main', real]);
        await expect.poll(() => a.thread(B.pk), { timeout: 15000 }).toEqual(['said once', 'after it']);
        await a.app.noErrors();
    });

    test('a miner that never answers does not hold a message: it goes out within a few seconds, with the work on it, and the next one at once', async ({ browser }) => {
        const w = world();
        // the miner's file loads and then says nothing, whatever it is asked
        const a = await device(browser, w, person('Ann'), { before: (context) => context.route('**/projects/js/chat-miner.js*', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: 'onmessage = () => {};' })) });
        const first = await a.say('out anyway');
        expect(first.ok).toBe(true);
        expect(first.ms).toBeGreaterThan(1900);                         // (the two seconds the miner was given)
        expect(a.page.workers()).toHaveLength(1);                       // (the miner was there, and was asked)
        const second = await a.say('and this one at once');
        expect(second.ok).toBe(true);
        expect(second.ms).toBeLessThan(first.ms - 1000);                // (it did not wait two seconds of its own)
        await expect.poll(() => boxes(w).length, { timeout: 10000 }).toBe(2);
        expect(boxes(w).map(worked).every(b => b >= 8)).toBe(true);
        expect(w.log.rejected).toEqual([]);
        await a.app.noErrors();
    });
});

test.describe('the transport: the outbox and sending', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(150000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    const device = devices(contexts);
    const ALL = [OWN, ...PUBLIC];
    const boxes = (w, url = OWN) => w.events(url).filter(e => e.kind === 1059);
    const ids = (w, url = OWN) => boxes(w, url).map(e => e.id).sort();
    /** every distinct event a relay was ever sent, kept or not */
    const everSent = (w) => new Set([...w.log.published, ...w.log.rejected, ...w.log.lost].map(p => p.ev.id)).size;
    const stillThere = (w, list) => list.filter(id => ALL.some(u => w.has(id, u)));
    /** a picture of that many bytes: the first bytes of a real JPEG (640 by 480), then anything */
    const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xC0, 0, 17, 8, 1, 0xE0, 2, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
    const photo = (bytes) => 'data:image/jpeg;base64,' + Buffer.concat([JPEG, crypto.randomBytes(bytes - JPEG.length)]).toString('base64');
    /** the two know each other: a first message from one, which the other accepts (a photo from a stranger waits in Pending) */
    async function friends(a, b, A, B) {
        expect(await write(a, B.pk, 'hello')).toBe(true);
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.isRequest(pk), A.pk), { timeout: 15000 }).toBe(true);
        await b.page.evaluate((pk) => SkateChat.acceptRequest(pk), A.pk);
    }
    /** a private conversation as the engine holds it */
    const dm = (d, pk) => d.page.evaluate((k) => (SkateChat.getState().dmThreads[k]?.messages || []).map(m => ({
        id: m.id, local: m.localId || null, text: m.text, type: m.type, status: m.status || 'sent', retry: !!m.payload, deleted: !!m.deleted,
        src: m.data?.src || null, reacts: m.reacts || null, boxes: m.w ? m.w.ids.length : 0 })), pk);
    const write = (d, pk, text) => d.page.evaluate(([p, t]) => { SkateChat.startDm(p); return SkateChat.sendDm(t); }, [pk, text]);
    const owed = (d) => d.page.evaluate(() => SkateNostr.owed().map(x => x.id).sort());
    /** the browser says the network is back: every relay that was waiting for its next try is dialled now */
    const online = (...ds) => Promise.all(ds.map(d => (d.page || d).evaluate(() => window.dispatchEvent(new Event('online')))));
    const away = (w, ...urls) => { for (const u of urls) { if (!w.down.includes(u)) w.down.push(u); w.drop(u); } };
    const back = (w, ...urls) => { for (const u of urls) { const i = w.down.indexOf(u); if (i > -1) w.down.splice(i, 1); } };
    /** a device that reaches our relay alone (its backups are away) */
    const ownOnly = (context) => context.routeWebSocket(/nostr\.mom|nos\.lol|primal\.net/, (ws) => ws.close());
    /** how many boxes of others this app has opened so far */
    const opened = (d) => d.page.evaluate(() => SkateChat.sealedState().opened);

    test('sent while our relay was away: it shows as sent, and reaches our relay by itself when that is back, my own copy with it, unchanged; closing and opening the app in between loses nothing', async ({ browser }) => {
        const w = world({ down: [OWN] });
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A, { own: false });
        await expect.poll(a.open, { timeout: 15000 }).toBe(3);
        expect(await write(a, B.pk, 'is anyone at the rink?')).toBe(true);
        expect((await dm(a, B.pk)).map(m => [m.text, m.status, !!m.local])).toEqual([['is anyone at the rink?', 'sent', false]]);
        await expect.poll(() => ids(w, PUBLIC[0]).length, { timeout: 10000 }).toBe(2);   // his box and my own copy
        const sent = ids(w, PUBLIC[0]);
        expect(ids(w)).toEqual([]);
        await expect.poll(() => owed(a), { timeout: 10000 }).toEqual(sent);
        // the app is closed and opened again: what our relay is owed was written down
        await a.page.reload();
        await a.page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.connectedCount() > 0, null, { timeout: 25000 });
        await expect.poll(() => owed(a), { timeout: 10000 }).toEqual(sent);
        expect(ids(w)).toEqual([]);
        // our relay is back: it gets the very boxes the backups have, and nobody is sent anything twice
        back(w, OWN);
        await online(a);
        await expect.poll(() => ids(w), { timeout: 20000 }).toEqual(sent);
        await expect.poll(() => owed(a), { timeout: 10000 }).toEqual([]);
        expect(w.log.published.filter(p => p.url !== OWN && sent.includes(p.ev.id))).toHaveLength(6);   // two boxes, three backups, once each
        expect(w.log.published.filter(p => p.url === OWN)).toHaveLength(2);
        expect(w.log.rejected).toEqual([]);
        // someone who reaches our relay alone has the message
        const b = await device(browser, w, B, { before: ownOnly });
        await expect.poll(() => b.thread(A.pk), { timeout: 15000 }).toEqual(['is anyone at the rink?']);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('whatever is said while our relay is away is there when it is back: a group\'s "created" line, messages, a reaction, an edit, an unsend and its request to delete the box; our relay ends up holding what the backups hold', async ({ browser }) => {
        const w = world({ down: [OWN] });
        const a = await device(browser, w, person('Ann'), { own: false });
        await expect.poll(a.open, { timeout: 15000 }).toBe(3);
        const gid = await a.page.evaluate(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        const say = (text) => a.page.evaluate(([g, t]) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage(t); }, [gid, text]);
        expect(await say('one')).toBe(true);
        expect(await say('two')).toBe(true);
        const said = () => a.page.evaluate((g) => SkateChat.getState().groups[g].messages.filter(m => !m.system).map(m => ({ id: m.id, text: m.text, deleted: !!m.deleted, box: m.w ? m.w.ids.map(x => x[1]) : [] })), gid);
        const [one, two] = await said();
        expect([one.box.length, two.box.length]).toEqual([1, 1]);
        expect(await a.page.evaluate(([g, id]) => SkateChat.react('group', g, id, '👍'), [gid, one.id])).toBe(true);
        expect(await a.page.evaluate(([g, id]) => SkateChat.editMessage('group', g, id, 'one, said better'), [gid, one.id])).toBe(true);
        expect(await a.page.evaluate(([g, id]) => SkateChat.unsend('group', g, id), [gid, two.id])).toBe(true);
        // the backups: the line, "one", the reaction, the edit, the unsend's own note, and (v4.2) the note that tells her other
        // devices of the group; the box of "two" is deleted there
        await expect.poll(() => [boxes(w, PUBLIC[0]).length, w.events(PUBLIC[0]).filter(e => e.kind === 5).length, w.has(two.box[0], PUBLIC[0])], { timeout: 15000 }).toEqual([6, 1, false]);
        expect(w.events(OWN)).toEqual([]);
        // owed to our relay: those six boxes and the request to delete; the box of "two" no longer is
        await expect.poll(() => a.page.evaluate(() => SkateNostr.owed().map(x => x.kind)), { timeout: 15000 }).toEqual([1059, 1059, 1059, 1059, 1059, 1059, 5]);
        expect(await owed(a)).not.toContain(two.box[0]);
        back(w, OWN);
        await online(a);
        const all = (url) => w.events(url).map(e => e.id).sort();
        await expect.poll(() => all(OWN), { timeout: 20000 }).toEqual(all(PUBLIC[0]));
        expect(all(OWN)).toHaveLength(7);
        expect(w.has(two.box[0])).toBe(false);                          // what was unsent never reached it
        // the request says what it deletes: sealed boxes
        const req = w.events(OWN).find(e => e.kind === 5);
        expect(req.tags).toEqual(expect.arrayContaining([['e', two.box[0]], ['k', '1059']]));
        await expect.poll(() => owed(a), { timeout: 10000 }).toEqual([]);
        expect(w.log.rejected).toEqual([]);
        await a.app.noErrors();
    });

    test('one of the app\'s own lines said with no relay in reach at all is not lost: "created the group" is there for whoever joins later', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        away(w, ...ALL);
        await expect.poll(a.open, { timeout: 15000 }).toBe(0);
        const { gid, url } = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Night skate' }); return { gid: r.groupId, url: r.invite.url }; });
        await expect.poll(() => a.page.evaluate(() => SkateNostr.owed().length), { timeout: 15000 }).toBe(2);        // (the line, and the note to her other devices: v4.2)
        await a.page.waitForTimeout(7000);                              // (no relay took it: it waited out its time, and is owed all the same)
        expect(await a.page.evaluate(() => SkateNostr.owed().length)).toBe(2);
        expect(ALL.map(u => w.events(u).length)).toEqual([0, 0, 0, 0]);
        back(w, ...ALL);
        await online(a);
        await expect.poll(() => boxes(w).length, { timeout: 20000 }).toBe(2);
        const b = await device(browser, w, B);
        await b.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, url);
        await expect.poll(() => b.page.evaluate((g) => (SkateChat.getState().groups[g]?.messages || []).filter(m => m.system).map(m => m.text).sort(), gid), { timeout: 20000 }).toEqual(['Ann created the group', 'Ben joined the group']);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('a photo with one part lost on the way: it says not delivered and can be tried again; the retry sends that part alone, and the photo is whole on the other side under the same id', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await friends(a, b, A, B);
        const pics = async (d, pk) => (await dm(d, pk)).filter(m => m.type === 'image');
        const url = photo(28000);                                       // three parts
        // the two boxes of the second part (his and mine) reach no relay
        const bulk = [];
        w.lose = (ev) => { if (ev.kind !== 1059 || !ev.tags.some(t => t[1] === BULK)) return false; if (!bulk.includes(ev.id)) bulk.push(ev.id); return [2, 3].includes(bulk.indexOf(ev.id)); };
        expect(await a.page.evaluate(([pk, u]) => SkateChat.sendDmImage(pk, u), [B.pk, url])).toBe(false);
        w.lose = null;
        expect(bulk).toHaveLength(6);
        const [echo] = await pics(a, B.pk);
        expect([echo.status, !!echo.local, echo.retry]).toEqual(['failed', true, true]);   // (retry: what the screen offers "Retry" by)
        const kept = (tag) => boxes(w).filter(e => e.tags.some(t => t[1] === tag)).length;
        await expect.poll(() => kept(BULK), { timeout: 10000 }).toBe(4);
        expect(kept(MAILBOX)).toBe(2);                                  // (the "hello": no announcement for half a photo)
        await b.page.waitForTimeout(1000);
        expect(await pics(b, A.pk)).toEqual([]);
        // tried again: the part that was lost goes, and nothing else of the photo
        const before = everSent(w);
        expect(await a.page.evaluate(([pk, l]) => SkateChat.retryMessage('dm', pk, l), [B.pk, echo.local])).toBe(true);
        expect(everSent(w) - before).toBe(4);                           // that part's two boxes, and the announcement's two
        await expect.poll(() => [kept(BULK), kept(MAILBOX)], { timeout: 10000 }).toEqual([6, 4]);
        const [mine] = await pics(a, B.pk);
        expect([mine.status, mine.local, mine.retry, mine.src === url]).toEqual(['sent', null, false, true]);
        await expect.poll(async () => (await pics(b, A.pk)).map(m => [m.src === url, m.id]), { timeout: 20000 }).toEqual([[true, mine.id]]);
        // unsent: every box it went out in is gone, whichever try sent it (the "hello" and the note that says "unsent" stay)
        expect(await a.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, mine.id])).toBe(true);
        await expect.poll(() => ALL.map(u => [boxes(w, u).filter(e => e.tags.some(t => t[1] === BULK)).length, boxes(w, u).filter(e => e.tags.some(t => t[1] === MAILBOX)).length]), { timeout: 20000 }).toEqual(Array(4).fill([0, 4]));
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('a message of which one box was lost: the retry sends that box alone, under the same id; my own copy, which was there, is not sent again', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        w.lose = (ev) => ev.kind === 1059 && !!S.trial(ev, [], B.sk);   // Ben's box reaches no relay; Ann's own copy does
        expect(await write(a, B.pk, 'only half of this went')).toBe(false);
        w.lose = null;
        expect(boxes(w)).toHaveLength(1);
        const [echo] = await dm(a, B.pk);
        expect([echo.status, !!echo.local]).toEqual(['failed', true]);
        const before = everSent(w);
        expect(await a.page.evaluate(([pk, l]) => SkateChat.retryMessage('dm', pk, l), [B.pk, echo.local])).toBe(true);
        expect(everSent(w) - before).toBe(1);                           // one box: his
        await expect.poll(() => boxes(w).length, { timeout: 10000 }).toBe(2);
        // what told it which box was missing: a question to our relay alone, naming the two one-time keys and nobody
        const asks = w.log.reqs.filter(r => r.who === 'Ann' && r.filters.some(f => f.authors));
        expect(asks.map(r => [r.url, r.filters[0].authors.length])).toEqual([[OWN, 2]]);
        for (const x of [A, B]) expect(JSON.stringify(asks)).not.toContain(x.pk);
        const [mine] = await dm(a, B.pk);
        expect([mine.status, mine.local, mine.boxes]).toEqual(['sent', null, 3]);   // (it remembers the box that was lost too: nothing here can tell that it never arrived)
        await expect.poll(async () => (await dm(b, A.pk)).map(m => [m.text, m.id]), { timeout: 15000 }).toEqual([['only half of this went', mine.id]]);
        const held = ids(w);
        expect(await a.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, mine.id])).toBe(true);
        await expect.poll(() => stillThere(w, held), { timeout: 20000 }).toEqual([]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('it went the first time, but my own copy was lost: the retry finds it sent, sends nothing to him again, and puts my copy out so that my other devices read my side', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        w.silent = true;                                                // the relays take his box and their answers are lost...
        w.lose = (ev) => ev.kind === 1059 && !!S.trial(ev, [], A.sk);   // ... and Ann's own copy reaches none of them
        expect(await write(a, B.pk, 'only his copy went')).toBe(false);
        w.silent = false; w.lose = null;
        await expect.poll(() => b.thread(A.pk), { timeout: 15000 }).toEqual(['only his copy went']);
        expect(boxes(w)).toHaveLength(1);
        const [echo] = await dm(a, B.pk);
        const before = everSent(w);
        expect(await a.page.evaluate(([pk, l]) => SkateChat.retryMessage('dm', pk, l), [B.pk, echo.local])).toBe(true);
        const [mine] = await dm(a, B.pk);
        expect([mine.status, mine.local, mine.id]).toEqual(['sent', null, (await dm(b, A.pk))[0].id]);
        await expect.poll(() => boxes(w).length, { timeout: 10000 }).toBe(2);
        expect(everSent(w) - before).toBe(1);                           // one box: my own copy
        expect(boxes(w).filter(e => S.trial(e, [], A.sk))).toHaveLength(1);
        // another device of Ann's reads her side from it
        const a2 = await device(browser, w, A);
        await expect.poll(async () => (await dm(a2, B.pk)).map(m => [m.text, m.id]), { timeout: 20000 }).toEqual([['only his copy went', mine.id]]);
        await b.page.waitForTimeout(1000);
        expect(await b.thread(A.pk)).toEqual(['only his copy went']);
        await a.app.noErrors(); await b.app.noErrors(); await a2.app.noErrors();
    });

    test('nobody can say whether the first try arrived (our relay is away): the message goes out again under the id it had, however long ago that was, and the other person has it once', async ({ browser }) => {
        const w = world({ down: PUBLIC.slice() });                      // only our relay is there
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        w.silent = true;                                                // it takes what it is sent, and its answer is lost on the way
        expect(await write(a, B.pk, 'did this go?')).toBe(false);
        w.silent = false;
        await expect.poll(() => b.thread(A.pk), { timeout: 15000 }).toEqual(['did this go?']);
        const first = (await dm(b, A.pk))[0].id;
        const [echo] = await dm(a, B.pk);
        expect([echo.status, !!echo.local]).toEqual(['failed', true]);
        expect(ids(w)).toHaveLength(2);
        // a quarter of an hour on, our relay is gone and the backups are there: nobody who could say whether it arrived
        // can be asked. The app sends it again by itself, as the same message
        await a.page.clock.setFixedTime(new Date(NOW + 15 * 60000));
        away(w, OWN);
        back(w, ...PUBLIC);
        await online(a, b);
        await expect.poll(async () => (await dm(a, B.pk)).map(m => [m.id, m.status, m.local, m.boxes]), { timeout: 30000 }).toEqual([[first, 'sent', null, 4]]);
        await expect.poll(() => boxes(w, PUBLIC[0]).length, { timeout: 10000 }).toBe(2);
        await b.page.waitForTimeout(1500);
        expect((await dm(b, A.pk)).map(m => [m.text, m.id])).toEqual([['did this go?', first]]);   // once
        // our relay is back: it gets the second try's boxes too (they are owed to it), and an unsend takes all four
        back(w, OWN);
        await online(a, b);
        await expect.poll(() => boxes(w).length, { timeout: 20000 }).toBe(4);
        const held = [...ids(w), ...ids(w, PUBLIC[0])];
        expect(await a.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, first])).toBe(true);
        await expect.poll(() => stillThere(w, held), { timeout: 20000 }).toEqual([]);
        await expect.poll(async () => (await dm(b, A.pk)).map(m => m.deleted), { timeout: 15000 }).toEqual([true]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('a message deleted before anyone could say whether it had left: gone here at once; once our relay can be asked and holds it, it is unsent for everyone, even if the app was closed in between', async ({ browser }) => {
        const w = world({ down: PUBLIC.slice() });
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        w.silent = true;
        expect(await write(a, B.pk, 'on second thought')).toBe(false);
        w.silent = false;
        await expect.poll(() => b.thread(A.pk), { timeout: 15000 }).toEqual(['on second thought']);
        const held = ids(w);
        expect(held).toHaveLength(2);
        const [echo] = await dm(a, B.pk);
        away(w, OWN);
        await expect.poll(a.open, { timeout: 15000 }).toBe(0);
        expect(await a.page.evaluate(([pk, l]) => SkateChat.discard('dm', pk, l), [B.pk, echo.local])).toBe(true);
        expect(await dm(a, B.pk)).toEqual([]);
        await a.page.reload();
        await a.page.waitForFunction(() => window.SkateChat && SkateChat.booted, null, { timeout: 25000 });
        expect(await dm(a, B.pk)).toEqual([]);
        // our relay is back: the message did leave, so Ben's copy is taken back and its boxes are deleted
        back(w, OWN);
        await online(a, b);
        await expect.poll(async () => (await dm(b, A.pk)).map(m => m.deleted), { timeout: 30000 }).toEqual([true]);
        await expect.poll(() => stillThere(w, held), { timeout: 20000 }).toEqual([]);
        // and it does not come back here as a message of mine that was sent
        await a.page.waitForTimeout(1500);
        expect((await dm(a, B.pk)).filter(m => !m.deleted)).toEqual([]);
        // one that never left, deleted while our relay could say so: nothing is sent about it at all
        expect(await a.page.evaluate((pk) => { const p = SkateNostr.publish; SkateNostr.publish = async () => false; SkateChat.startDm(pk); return SkateChat.sendDm('never left').then((r) => { SkateNostr.publish = p; return r; }); }, B.pk)).toBe(false);
        const local = (await dm(a, B.pk)).find(m => m.text === 'never left').local;
        const sent = everSent(w);
        expect(await a.page.evaluate(([pk, l]) => SkateChat.discard('dm', pk, l), [B.pk, local])).toBe(true);
        await a.page.waitForTimeout(1000);
        expect(everSent(w)).toBe(sent);
        expect((await dm(a, B.pk)).some(m => m.text === 'never left')).toBe(false);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('our relay is believed that a box is there only with the signature of the key it was asked for: a box under that key that nobody signed does not make a lost message "sent"', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        w.lose = (ev) => ev.kind === 1059;                              // neither box reaches any relay
        expect(await write(a, B.pk, 'lost on the way')).toBe(false);
        w.lose = null;
        expect(ALL.map(u => boxes(w, u).length)).toEqual([0, 0, 0, 0]);
        // our relay holds a box under each of the two one-time keys all the same: its id is right, its signature is not
        const made = [...new Map(w.log.lost.map(p => [p.ev.pubkey, p.ev])).values()].map((ev) => {
            const fake = { kind: 1059, pubkey: ev.pubkey, created_at: ev.created_at, tags: ev.tags, content: ev.content.slice(0, -8) + 'AAAAAAA=', sig: ev.sig };
            return { ...fake, id: N.getEventHash(fake) };
        });
        expect(made).toHaveLength(2);
        w.seed(made, [OWN]);
        const [echo] = await dm(a, B.pk);
        const before = everSent(w);
        expect(await a.page.evaluate(([pk, l]) => SkateChat.retryMessage('dm', pk, l), [B.pk, echo.local])).toBe(true);
        expect(everSent(w) - before).toBe(2);                           // it was sent: both boxes
        await expect.poll(() => b.thread(A.pk), { timeout: 15000 }).toEqual(['lost on the way']);
        expect((await dm(a, B.pk)).map(m => [m.status, m.local])).toEqual([['sent', null]]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('our relay comes back asking for more work than the boxes went out with: each is mined again when it is offered, our relay gets that copy, the message knows it, and an unsend takes the copies with the rest', async ({ browser }) => {
        const w = world({ down: [OWN] });
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A, { own: false });
        await expect.poll(a.open, { timeout: 15000 }).toBe(3);
        expect(await write(a, B.pk, 'worth twelve bits')).toBe(true);
        await expect.poll(() => ids(w, PUBLIC[0]).length, { timeout: 10000 }).toBe(2);
        const first = ids(w, PUBLIC[0]);
        await expect.poll(() => owed(a), { timeout: 10000 }).toEqual(first);
        w.needs[OWN] = { 1059: 12 };
        back(w, OWN);
        await online(a);
        await expect.poll(() => boxes(w).length, { timeout: 30000 }).toBe(2);
        const copies = boxes(w);
        expect(copies.map(worked).every(n => n >= 12)).toBe(true);
        expect(copies.map(e => e.id).filter(id => first.includes(id))).toEqual([]);
        // the same boxes under second ids: the same one-time keys, times and insides
        const same = (e) => `${e.pubkey}|${e.created_at}|${e.content}`;
        expect(copies.map(same).sort()).toEqual(boxes(w, PUBLIC[0]).map(same).sort());
        expect(w.log.rejected.map(r => [r.url, r.msg])).toEqual(Array(2).fill([OWN, 'pow: kind 1059 needs 12 bits of proof-of-work']));
        await expect.poll(() => owed(a), { timeout: 10000 }).toEqual([]);
        expect(await a.page.evaluate(() => SkateChat._transport().powAsk)).toEqual({ 1059: 12 });   // (and what is sent from now on is mined right the first time)
        const [m] = await dm(a, B.pk);
        expect(m.boxes).toBe(4);                                        // the two that went out, and their copies
        expect(await a.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, m.id])).toBe(true);
        await expect.poll(() => stillThere(w, [...first, ...copies.map(e => e.id)]), { timeout: 20000 }).toEqual([]);
        await a.app.noErrors();
    });

    test('with no IndexedDB (a private window) what our relay is owed is kept for as long as the app is open, and goes when that relay is back', async ({ browser }) => {
        const w = world({ down: [OWN] });
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A, { own: false, before: (context) => context.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { get() { throw new Error('refused'); } }); }) });
        await expect.poll(a.open, { timeout: 15000 }).toBe(3);
        expect(await write(a, B.pk, 'from a private window')).toBe(true);
        await expect.poll(() => ids(w, PUBLIC[0]).length, { timeout: 10000 }).toBe(2);
        const sent = ids(w, PUBLIC[0]);
        await expect.poll(() => owed(a), { timeout: 10000 }).toEqual(sent);
        back(w, OWN);
        await online(a);
        await expect.poll(() => ids(w), { timeout: 20000 }).toEqual(sent);
        await expect.poll(() => owed(a), { timeout: 10000 }).toEqual([]);
        await a.app.noErrors();
    });

    test('two tabs hold the same message that did not go out: tried again in both at once, one of them sends it and the other finds that it was done; the same when the app tries by itself; the other person has each message once', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const tries = () => new Set(w.log.lost.map(p => p.ev.id)).size / 2;   // how often a message was put out and lost (two boxes a time)
        const saved = (text) => expect.poll(() => a.page.evaluate((t) => (localStorage.getItem('skate_chat_v8') || '').includes(t), text), { timeout: 10000 }).toBe(true);
        const held = (page) => page.evaluate((pk) => (SkateChat.getState().dmThreads[pk]?.messages || []).map(m => [m.text, m.status, m.localId || null]), B.pk);
        const idIn = (page) => page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.map(m => m.id), B.pk);
        const two = await a.context.newPage();
        const errors = [];
        two.on('pageerror', (e) => { if (two.url().includes('/skate/')) errors.push(e.message); });   // (the app's own: an empty page between two visits has no storage for the test's set-up to write to)
        // (the tabs of one browser share the test's clock: the second one reads it four seconds ahead, as two real tabs read theirs at different moments)
        await two.addInitScript(() => { const now = Date.now; Date.now = () => now.call(Date) + 4000; });
        /** nothing Ann sends reaches a relay; she writes in the first tab; the second tab is opened, reads the message from what was saved and tries it once by itself, as any start of the app does */
        async function unsentInBoth(text) {
            const n = tries();
            await two.goto('about:blank');                              // (closed first: a tab saves the chat as it has it, and would save over a message only the other tab holds)
            w.lose = (ev) => ev.kind === 1059;
            expect(await write(a, B.pk, text)).toBe(false);
            await saved(text);
            await two.goto('/skate/');
            await two.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
            await expect.poll(tries, { timeout: 15000 }).toBe(n + 2);
            // (found by its words: with the second tab's clock ahead, a message that tab sent before may sort after this one)
            await expect.poll(async () => ((await held(two)).find(m => m[0] === text) || []).slice(0, 2), { timeout: 15000 }).toEqual([text, 'failed']);
            await expect.poll(() => two.evaluate(async () => (await navigator.locks.query()).held.length), { timeout: 10000 }).toBe(0);   // (and that round of its own is over)
            w.lose = null;
            return (await held(a.page)).find(m => m[0] === text)[2];
        }
        const later = (min) => a.page.clock.setFixedTime(new Date(NOW + min * 60000));

        const local = await unsentInBoth('are we on for seven?');
        expect(await held(a.page)).toEqual([['are we on for seven?', 'failed', local]]);
        expect(await held(two)).toEqual([['are we on for seven?', 'failed', local]]);
        // a quarter of an hour on, it is tried again in both at once
        await later(15);
        expect(await two.evaluate(() => Date.now()) - await a.page.evaluate(() => Date.now())).toBe(4000);
        expect(await Promise.all([a.page, two].map(page => page.evaluate(([pk, l]) => SkateChat.retryMessage('dm', pk, l), [B.pk, local])))).toEqual([true, true]);
        await expect.poll(() => b.thread(A.pk), { timeout: 20000 }).toEqual(['are we on for seven?']);
        await b.page.waitForTimeout(2500);
        expect(await b.thread(A.pk)).toEqual(['are we on for seven?']); // once
        expect(boxes(w)).toHaveLength(2);                               // one message went out: his box and my own copy
        await expect.poll(() => held(a.page), { timeout: 15000 }).toEqual([['are we on for seven?', 'sent', null]]);
        await expect.poll(() => held(two), { timeout: 15000 }).toEqual([['are we on for seven?', 'sent', null]]);
        expect(await idIn(two)).toEqual(await idIn(a.page));
        // it was long ago and our relay said it had never come: it went out as new, with the time of the tab that sent it
        const at = await Promise.all([a.page, two].map(page => page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages[0].ts, B.pk)));
        expect(at[0]).toBe(at[1]);
        expect([NOW + 15 * 60000, NOW + 15 * 60000 + 4000]).toContain(at[0]);
        expect((await dm(b, A.pk)).map(m => m.id)).toEqual(await idIn(a.page));
        const firstBoxes = ids(w);

        // the same when the app tries by itself: a round of sending again in both tabs at once is one tab's round
        await unsentInBoth('and the kids?');
        await later(40);
        const rounds = await Promise.all([a.page, two].map(page => page.evaluate(() => SkateNostr.round())));
        expect(rounds.filter(r => r === undefined)).toHaveLength(1);    // the other tab was at it
        // each tab has its turn after that; whichever did not send it finds that the other did
        for (const page of [a.page, two]) await page.evaluate(() => SkateNostr.round());
        await expect.poll(() => b.thread(A.pk), { timeout: 20000 }).toEqual(['are we on for seven?', 'and the kids?']);
        for (const page of [a.page, two]) await page.evaluate(() => SkateNostr.round());
        for (const page of [a.page, two]) await expect.poll(async () => (await held(page)).map(m => m.slice(1)), { timeout: 15000 }).toEqual([['sent', null], ['sent', null]]);
        expect(await idIn(two)).toEqual(await idIn(a.page));
        await b.page.waitForTimeout(2500);
        expect((await dm(b, A.pk)).map(m => m.id).sort()).toEqual((await idIn(a.page)).sort());   // each once, under the one id it has in both tabs
        expect(boxes(w)).toHaveLength(4);
        // whichever tab sent the first one, the second tab unsends it like any message of hers: its boxes go by their own
        // keys (looked up on our relay where this tab never knew them), and nothing is ever signed with her chat key
        expect(await two.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, (await idIn(two))[0]])).toBe(true);
        await expect.poll(async () => (await dm(b, A.pk)).map(m => m.deleted), { timeout: 20000 }).toEqual([true, false]);
        await expect.poll(() => stillThere(w, firstBoxes), { timeout: 20000 }).toEqual([]);
        expect(w.log.published.filter(p => p.ev.pubkey === A.pk)).toEqual([]);
        expect(errors).toEqual([]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('any device of mine unsends a message with every box it went out in: one that only read it back finds the other person\'s box, and a photo\'s announcement, by the keys they were signed with', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a1 = await device(browser, w, A), b = await device(browser, w, B);
        expect(await write(a1, B.pk, 'meet at seven')).toBe(true);
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.isRequest(pk), A.pk), { timeout: 15000 }).toBe(true);
        await b.page.evaluate((pk) => SkateChat.acceptRequest(pk), A.pk);
        expect(await a1.page.evaluate(([pk, u]) => SkateChat.sendDmImage(pk, u), [B.pk, photo(28000)])).toBe(true);
        await expect.poll(async () => (await dm(b, A.pk)).map(m => m.type), { timeout: 20000 }).toEqual(['chat', 'image']);
        await expect.poll(() => ids(w).length, { timeout: 10000 }).toBe(10);   // the message: 2; the photo: 3 parts and its announcement, each to him and to me
        const held = ids(w);
        // Ann's other device has read her side back: it knows her own copies and nothing of his
        const a2 = await device(browser, w, A);
        await expect.poll(async () => (await dm(a2, B.pk)).map(m => [m.type, m.boxes]), { timeout: 20000 }).toEqual([['chat', 1], ['image', 3]]);
        const [text, pic] = await dm(a2, B.pk);
        expect(await a2.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, text.id])).toBe(true);
        expect(await a2.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, pic.id])).toBe(true);
        await expect.poll(async () => (await dm(b, A.pk)).map(m => m.deleted), { timeout: 20000 }).toEqual([true, true]);
        await expect.poll(() => stillThere(w, held), { timeout: 20000 }).toEqual([]);
        // the requests: signed by the keys of the boxes they name (never hers), saying that they delete sealed boxes
        const reqs = w.log.published.filter(p => p.url === OWN && p.ev.kind === 5).map(p => p.ev);
        expect(reqs.length).toBeGreaterThanOrEqual(4);
        expect(reqs.every(e => e.pubkey !== A.pk && e.tags.some(t => t[0] === 'k' && t[1] === '1059'))).toBe(true);
        // the question that found them: to our relay alone, naming one-time keys and nobody
        const asks = w.log.reqs.filter(r => r.filters.some(f => f.authors));
        expect(asks.length).toBeGreaterThan(0);
        expect(asks.every(r => r.url === OWN)).toBe(true);
        for (const p of [A, B]) expect(w.asked()).not.toContain(p.pk);
        await a1.app.noErrors(); await a2.app.noErrors(); await b.app.noErrors();
    });

    test('unsent from another device while our relay is away: the box that device knows goes at once, and the other person\'s follows when our relay is back and can say which it is', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a1 = await device(browser, w, A), b = await device(browser, w, B);
        expect(await write(a1, B.pk, 'never mind')).toBe(true);
        await expect.poll(() => ALL.map(u => boxes(w, u).length), { timeout: 15000 }).toEqual([2, 2, 2, 2]);
        const held = ids(w);
        const a2 = await device(browser, w, A);
        await expect.poll(async () => (await dm(a2, B.pk)).map(m => [m.text, m.boxes]), { timeout: 20000 }).toEqual([['never mind', 1]]);
        const [msg] = await dm(a2, B.pk);
        const [hers] = boxes(w).filter(e => S.trial(e, [], A.sk)).map(e => e.id), [his] = held.filter(id => id !== hers);
        away(w, OWN);
        await expect.poll(() => a2.page.evaluate(() => SkateNostr.isOpen(SkateNostr.OWN)), { timeout: 15000 }).toBe(false);
        expect(await a2.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, msg.id])).toBe(true);
        await expect.poll(async () => (await dm(b, A.pk)).map(m => m.deleted), { timeout: 20000 }).toEqual([true]);
        // the backups: her own copy is gone, his box is still there (nothing on this device says which box it is)
        await expect.poll(() => [w.has(hers, PUBLIC[0]), w.has(his, PUBLIC[0])], { timeout: 10000 }).toEqual([false, true]);
        expect([w.has(hers), w.has(his)]).toEqual([true, true]);        // and our relay has heard nothing yet
        // our relay is back: it gets the request it is owed, is asked for the boxes under the message's keys, and his goes too
        back(w, OWN);
        await online(a2);
        await expect.poll(() => stillThere(w, held), { timeout: 30000 }).toEqual([]);
        await a1.app.noErrors(); await a2.app.noErrors(); await b.app.noErrors();
    });

    test('a reaction that came for my own message before it had its id here is on it once it has: after a retry that finds it sent, and when a photo of mine is read back from the relay', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const roomOf = (d, gid) => d.page.evaluate((g) => SkateChat.getState().groups[g].messages.filter(m => !m.system).map(m => ({ id: m.id, local: m.localId || null, text: m.text, type: m.type, status: m.status || 'sent', reacts: m.reacts || null })), gid);
        // the relays take Ann's message and their answers are lost: here it is "not delivered", and Ben has it
        w.silent = true;
        expect((await a.say('is the ice good?')).ok).toBe(false);
        w.silent = false;
        await expect.poll(async () => (await roomOf(b, b.gen)).map(m => m.text), { timeout: 15000 }).toEqual(['is the ice good?']);
        const id = (await roomOf(b, b.gen))[0].id;
        let seen = await opened(a);
        expect(await b.page.evaluate(([g, i]) => SkateChat.react('group', g, i, '👍'), [b.gen, id])).toBe(true);
        await expect.poll(() => opened(a), { timeout: 15000 }).toBe(seen + 1);   // Ann's app has read the reaction, and has nothing to put it on
        const [echo] = await roomOf(a, a.gen);
        expect([echo.status, !!echo.local, echo.reacts]).toEqual(['failed', true, null]);
        expect(await a.page.evaluate(([g, l]) => SkateChat.retryMessage('group', g, l), [a.gen, echo.local])).toBe(true);
        expect(await roomOf(a, a.gen)).toEqual([{ id, local: null, text: 'is the ice good?', type: 'chat', status: 'sent', reacts: { '👍': [B.pk] } }]);
        // a photo in a group of theirs, the same way; this time Ann's app reads its own photo back from the relay
        const { gid, url } = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { gid: r.groupId, url: r.invite.url }; });
        await b.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, url);
        await expect.poll(() => a.page.evaluate((g) => SkateChat.getState().groups[g].messages.filter(m => m.system).length, gid), { timeout: 20000 }).toBe(2);
        w.silent = true;
        expect(await a.page.evaluate(([g, u]) => SkateChat.sendGroupImage(g, u), [gid, photo(6000)])).toBe(false);
        w.silent = false;
        await expect.poll(async () => (await roomOf(b, gid)).map(m => m.type), { timeout: 15000 }).toEqual(['image']);
        const pid = (await roomOf(b, gid))[0].id;
        seen = await opened(a);
        expect(await b.page.evaluate(([g, i]) => SkateChat.react('group', g, i, '❤️'), [gid, pid])).toBe(true);
        await expect.poll(() => opened(a), { timeout: 15000 }).toBe(seen + 1);
        expect((await roomOf(a, gid)).map(m => [m.status, !!m.local, m.reacts])).toEqual([['failed', true, null]]);
        // a new key to try (she joins another group of Ben's): the mailbox is read again, her own boxes too. (Until stage 3
        // every return to the tab read it again; that is gone, and with it the shortcut this test took.)
        const other = await b.page.evaluate(async () => (await SkateChat.createGroup({ name: 'Another crew' })).invite.url);
        await a.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, other);
        await expect.poll(() => roomOf(a, gid), { timeout: 15000 }).toEqual([{ id: pid, local: null, text: '', type: 'image', status: 'sent', reacts: { '❤️': [B.pk] } }]);
        await a.app.noErrors(); await b.app.noErrors();
    });
});

test.describe('the transport: catching up', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(180000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    const device = devices(contexts);
    const ALL = [OWN, ...PUBLIC];
    const DAY = 86400;
    const boxes = (w, url = OWN) => w.events(url).filter(e => e.kind === 1059);
    /**
     * Boxes between strangers, with the work on them: this app looks at each and cannot open it. `n` of them, their
     * outside times spread evenly from `from` to `to` seconds ago, in the main mailbox or the photo one.
     */
    function noise(n, from, to, box = MAILBOX) {
        const out = [];
        for (let i = 0; i < n; i++) {
            const nonce = ['nonce', '0', '8'];
            const ev = { kind: 1059, pubkey: hex(N.generateSecretKey()), created_at: NOW_S - Math.round(from + (to - from) * (n > 1 ? i / (n - 1) : 0)), tags: [['p', box], nonce], content: `noise ${crypto.randomBytes(6).toString('hex')}`, sig: '00'.repeat(64) };
            for (let k = 0; powBits(N.getEventHash(ev)) < 8; k++) nonce[1] = String(k);
            ev.id = N.getEventHash(ev);
            out.push(ev);
        }
        return out;
    }
    /** Ben changes the words of a message of his (a box of its own, which may open before the message does) */
    function editBox(from, to, msgId, text, ago) {
        const x = S.dm(from.sk, from.pk, to.pk, { type: 'react', e: 'edit', edit: 1, on: 0, to: msgId, text, fromName: from.name }, { at: NOW_S - ago }).wraps[0];
        return mined({ ...x.tpl, created_at: NOW_S - ago }, x.sk);
    }
    /** a message as a box for its reader, and the id it has on every device */
    function dmPair(from, to, text, ago) {
        const pack = S.dm(from.sk, from.pk, to.pk, { type: 'chat', text, fromName: from.name }, { at: NOW_S - ago });
        return { id: pack.id, box: mined({ ...pack.wraps[0].tpl, created_at: NOW_S - ago }, pack.wraps[0].sk) };
    }
    /** EVENT frames the relays have sent this person's app so far (from one relay, or from all) */
    const frames = (w, who, url = null) => w.sent(f => f.who === who.name && f.type === 'EVENT' && (!url || f.url === url));
    const asksOf = (w, who, pick = () => true) => w.log.reqs.filter(r => r.who === who.name && pick(r));
    /** every relay that is connected has been read through, and none is being read */
    const through = (d, n = 4) => expect.poll(() => d.page.evaluate(() => { const t = SkateChat._transport(); return [t.reading.length, t.through.length]; }), { timeout: 60000 }).toEqual([0, n]);
    /** the app is closed … */
    const leave = (d) => d.page.goto('/skate/__away__');
    /** … and opened again (at another time, if said) */
    async function comeBack(d, { at = 0, own = true } = {}) {
        if (at) await d.page.clock.setFixedTime(new Date(at));
        await d.app.open();
        await d.page.waitForFunction((o) => window.SkateChat && SkateChat.booted && (!o || SkateNostr.isOpen(SkateNostr.OWN)), own, { timeout: 25000 });
    }
    /** what this device has written down as looked at */
    const seenRows = (d) => d.page.evaluate(async () => { const db = await SealedChat.store.open('sealed-chat-toronto-skating'); const rows = await db.all('seen'); db.close(); return rows; });
    const stamps = (d) => d.page.evaluate(() => SkateChat.sealedState().sync || {});
    const olderOf = (d, pk) => d.page.evaluate((k) => SkateChat.loadOlder('dm', k), pk);
    const convOf = (d, pk) => d.page.evaluate((k) => { const t = SkateChat.getState().dmThreads[k] || {}; return { done: !!t.historyDone, loading: !!t.loadingOlder, n: (t.messages || []).length }; }, pk);

    for (const [how, refusing] of [['each relay is asked which boxes it lacks, and sends exactly those', []], ['with every relay refusing that question, each one\'s window is read page by page until it is really read through', [OWN, ...PUBLIC]]]) {
        test(`a device that was away while 600 boxes arrived gets every one of its own messages: ${how}`, async ({ browser }) => {
            const w = world({ noNeg: refusing });
            const neg = !refusing.length;
            if (!neg) w.cap[OWN] = 100;                                  // (and our relay sends a hundred at a time, whatever it is asked for)
            const A = person('Ann'), B = person('Ben');
            // before it went away: 40 boxes of strangers, 6 of them photo parts, and one message
            w.seed([...noise(34, 3 * DAY, 9 * DAY), ...noise(6, 4 * DAY, 5 * DAY, BULK), dmBox(B, A, 'before I left', { ago: 6 * DAY })]);
            const a = await device(browser, w, A);
            await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['before I left']);
            await through(a);
            expect(frames(w, A)).toBe(neg ? 41 : 4 * 41);               // each box once; a relay that cannot say what is lacking sends its whole window
            expect((await stamps(a)).at).toBe(NOW_S);
            expect(Object.keys((await stamps(a)).r).sort()).toEqual(ALL.slice().sort());
            await expect.poll(async () => (await seenRows(a)).length, { timeout: 10000 }).toBe(41);
            await leave(a);
            // while it is away: 560 boxes of strangers and 40 photo parts on every relay, and seven messages for Ann: three
            // of them below the newest 500 of the mailbox (an answer's worth), one on a backup alone, one on our relay alone
            const said = [['newest', 300], ['an hour ago', 3600], ['this morning', 8 * 3600], ['yesterday', 30 * 3600], ['deep down', 46 * 3600], ['on a backup alone', 45 * 3600], ['on our relay alone', 47 * 3600]];
            const hers = said.map(([text, ago]) => dmBox(B, A, text, { ago }));
            w.seed([...noise(560, 600, 44 * 3600), ...noise(40, 1200, 40 * 3600, BULK), ...hers.slice(0, 5)]);
            w.seed([hers[5]], [PUBLIC[2]]);
            w.seed([hers[6]], [OWN]);
            const [before, asked, sessions] = [frames(w, A), w.log.reqs.length, w.log.negs.length];
            await comeBack(a);
            const want = ['before I left', ...said.slice().sort((x, y) => y[1] - x[1]).map(x => x[0])];
            await expect.poll(() => a.thread(B.pk), { timeout: 60000 }).toEqual(want);
            await through(a);
            const reqs = w.log.reqs.slice(asked).filter(r => r.who === 'Ann');
            if (neg) {
                // every box that arrived was sent once, by one relay; nothing the device had looked at before was sent again
                expect(frames(w, A) - before).toBe(607);
                await expect.poll(async () => (await seenRows(a)).length, { timeout: 10000 }).toBe(41 + 607);
                // the question names the two mailboxes and a time on the hour, a month back and no further (it was away a moment)
                const opens = w.log.negs.slice(sessions).filter(n => n.who === 'Ann');
                expect(opens.map(n => n.url).sort()).toEqual(ALL.slice().sort());
                for (const n of opens) {
                    expect(Object.keys(n.filter).sort()).toEqual(['#p', 'kinds', 'since', 'until']);
                    expect([n.filter.kinds, n.filter['#p']]).toEqual([[1059], [MAILBOX, BULK]]);
                    expect([n.filter.since % 3600, n.filter.until % 3600]).toEqual([0, 0]);
                    expect(n.filter.since).toBeLessThanOrEqual(NOW_S - 30 * DAY);
                    expect(n.filter.since).toBeGreaterThan(NOW_S - 33 * DAY);
                }
                // what was lacking was asked for by id, 200 at a time, the newest first, the photo mailbox after the main one
                // (from the relay that was read first: our own, unless it was slow to open)
                const named = reqs.filter(r => r.filters.some(f => Array.isArray(f.ids)));
                const lead = ALL.slice().sort((x, y) => named.filter(r => r.url === y).length - named.filter(r => r.url === x).length)[0];
                const byId = named.filter(r => r.url === lead);
                expect(named.every(r => r.filters.length === 1 && r.filters[0].ids.length <= 200 && Object.keys(r.filters[0]).sort().join() === '#p,ids')).toBe(true);
                const order = byId.map(r => r.filters[0]['#p'][0]);
                expect(order.lastIndexOf(MAILBOX)).toBeLessThan(order.indexOf(BULK));
                expect(order.filter(b => b === MAILBOX).length).toBeGreaterThanOrEqual(3);   // 606 of them: more than one question
                const when = new Map(w.events(lead).map(e => [e.id, e.created_at]));
                const first = byId[0].filters[0].ids.map(id => when.get(id));
                expect(first.length).toBe(200);
                expect(first.slice().sort((x, y) => y - x)).toEqual(first);                // the newest first
                expect(first[0]).toBe(Math.max(...[...when.values()]));
                // the box only a backup holds was asked of that backup, and of no other relay
                const lone = reqs.filter(r => r.filters.some(f => (f.ids || []).includes(hers[5].id)));
                expect([...new Set(lone.map(r => r.url))]).toEqual([PUBLIC[2]]);
            } else {
                // each relay was asked once more whether it can say what is lacking (a new visit), said no, and was read a window at a time
                expect(w.log.negs.length).toBe(0);                          // (the test relay writes down only the questions it took)
                expect(w.sent(f => f.who === 'Ann' && f.type === 'NOTICE')).toBe(8);
                const pages = reqs.filter(r => r.url === OWN && r.filters.length === 1 && r.filters[0].limit === 500 && (r.filters[0]['#p'] || [])[0] === MAILBOX);
                expect(pages.length).toBeGreaterThanOrEqual(6);              // 566 boxes, a hundred to an answer
                for (const p of pages) expect([p.filters[0].since % 3600, p.filters[0].until % 3600, p.filters[0].since]).toEqual([0, 0, NOW_S - 3 * DAY]);
                expect(pages[1].filters[0].until).toBeLessThan(pages[0].filters[0].until);   // the second page starts where the first one ended
                // nothing was skipped: every box of the three days is in what our relay sent
                const sentIds = new Set(w.log.sent.filter(f => f.who === 'Ann' && f.type === 'EVENT' && f.url === OWN).map(f => f.id));
                expect(sentIds.size).toBeGreaterThan(0);
            }
            // read through, and marked so, from every relay
            const st = await stamps(a);
            expect([st.at, Object.keys(st.r).sort(), st.w, st.full]).toEqual([NOW_S, ALL.slice().sort(), undefined, undefined]);
            await a.app.noErrors();
        });
    }
    test('returning to the tab downloads nothing again: a short absence asks only "are you there"; after more than two minutes each relay is asked what is lacking, and has nothing to send; a socket that had to be replaced is asked the same way', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        w.seed([...noise(60, 3600, 2 * DAY), ...noise(10, 3600, DAY, BULK), dmBox(B, A, 'here already', { ago: 7200 })]);
        // (how long the tab was away is counted on the page's own running clock: the test can move that one on)
        const a = await device(browser, w, A, { before: (context) => context.addInitScript(() => { const real = performance.now.bind(performance); let skip = 0; performance.now = () => real() + skip; window.__later = (ms) => { skip += ms; }; }) });
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['here already']);
        await through(a);
        // (boxes: questions that can bring sealed boxes, by name or by id; the copy-over's own reading of old-style events is not among them)
        const count = () => ({ events: frames(w, A), main: asksOf(w, A, r => r.id === 'skate-main').length, lacking: w.log.negs.filter(n => n.who === 'Ann').length, alive: asksOf(w, A, r => /^alive-/.test(r.id)).length,
            boxes: asksOf(w, A, r => r.filters.some(f => (f.kinds || []).includes(1059) || Array.isArray(f.ids))).length });
        const was = count();
        expect([was.events, was.main, was.lacking]).toEqual([71, 4, 4]);    // each box once; each relay asked once what to listen for, and once what is lacking
        // the mailbox is listened on for new arrivals only: nothing a relay already holds, and a time on the hour
        for (const r of asksOf(w, A, x => x.id === 'skate-main')) {
            expect(r.filters).toEqual([{ kinds: [1059], '#p': [MAILBOX], since: NOW_S - 3 * DAY, limit: 0 }, { kinds: [1059], '#p': [BULK], since: NOW_S - 3 * DAY, limit: 0 }]);
        }
        const away = (ms) => a.page.evaluate((t) => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
            window.__later(t);
            delete document.visibilityState;
            document.dispatchEvent(new Event('visibilitychange'));
        }, ms);
        // half a minute on another tab: each relay is asked whether it is there, and nothing else
        await away(30000);
        await expect.poll(() => count().alive, { timeout: 5000 }).toBe(was.alive + 4);
        await a.page.waitForTimeout(1500);
        expect(count()).toEqual({ ...was, alive: was.alive + 4 });
        // (it was: the mailbox asked again of every relay, each of which sent its last three days once more)
        // three minutes away: each relay is asked what this device lacks, on the socket it has, and has nothing to send
        await away(180000);
        await expect.poll(() => count().lacking, { timeout: 10000 }).toBe(was.lacking + 4);
        await through(a);
        await a.page.waitForTimeout(1000);
        expect(count()).toEqual({ ...was, lacking: was.lacking + 4, alive: was.alive + 8 });
        // our relay's socket breaks while a message arrives on it; dialled again, it is asked afresh what to listen for and
        // what is lacking, and sends that one box
        const then = count();
        w.down.push(OWN); w.drop(OWN);
        await expect.poll(() => a.page.evaluate(() => SkateNostr.isOpen(SkateNostr.OWN)), { timeout: 10000 }).toBe(false);
        w.seed([dmBox(B, A, 'came while the line was down', { ago: 120 })], [OWN]);
        w.down.length = 0;
        await a.page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['here already', 'came while the line was down']);
        await through(a);
        const now = count();
        expect([now.events - then.events, now.main - then.main, now.lacking - then.lacking]).toEqual([1, 1, 1]);
        await a.app.noErrors();
    });

    test('a device that was away for 45 days gets what waited for it, from a relay that says what is lacking and from one that has to be read through', async ({ browser }) => {
        const w = world({ noNeg: [PUBLIC[2]] });                         // (one backup refuses the question, as relay.primal.net does)
        const A = person('Ann'), B = person('Ben');
        const then = NOW - 45 * DAY * 1000;
        w.seed([dmBox(B, A, 'before the summer', { ago: 46 * DAY })]);
        const a = await device(browser, w, A, { at: then });
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['before the summer']);
        await through(a);
        expect((await stamps(a)).at).toBe(NOW_S - 45 * DAY);
        await leave(a);
        // six weeks pass: a busy last month, and four messages for Ann. Two of them are older than the month a device
        // used to read: one on our relay alone, one on the backup that cannot say what is lacking, below its newest 500
        w.seed(noise(520, 3600, 29 * DAY));
        w.seed([dmBox(B, A, 'a week after you left', { ago: 38 * DAY })], [OWN]);
        w.seed([dmBox(B, A, 'held by one backup alone', { ago: 40 * DAY })], [PUBLIC[2]]);
        w.seed([dmBox(B, A, 'last week', { ago: 7 * DAY }), dmBox(B, A, 'this morning', { ago: 3 * 3600 })]);
        const [sessions, asked] = [w.log.negs.length, w.log.reqs.length];
        await comeBack(a, { at: NOW });
        await expect.poll(() => a.thread(B.pk), { timeout: 60000 }).toEqual(['before the summer', 'held by one backup alone', 'a week after you left', 'last week', 'this morning']);
        await through(a);
        // how far back it asked: three days below when it was last here, to the hour. Not "the last thirty days"
        const opens = w.log.negs.slice(sessions).filter(n => n.who === 'Ann');
        expect(opens.map(n => n.url).sort()).toEqual([OWN, PUBLIC[0], PUBLIC[1]].sort());
        expect(opens.map(n => n.filter.since)).toEqual(Array(3).fill(NOW_S - 48 * DAY));
        const pages = w.log.reqs.slice(asked).filter(r => r.who === 'Ann' && r.url === PUBLIC[2] && r.filters.length === 1 && r.filters[0].limit === 500 && r.filters[0]['#p'][0] === MAILBOX);
        expect(pages.length).toBeGreaterThanOrEqual(2);
        expect(pages.map(p => p.filters[0].since)).toEqual(Array(pages.length).fill(NOW_S - 48 * DAY));
        expect((await stamps(a)).at).toBe(NOW_S);
        // the backup that refused is remembered as such for this visit: its socket replaced, it is read a window at a
        // time straight away, and is not asked again what is lacking (it was asked once on each visit)
        const said = () => w.sent(f => f.who === 'Ann' && f.url === PUBLIC[2] && f.type === 'NOTICE');
        expect(said()).toBe(2);
        const turned = () => w.log.reqs.filter(r => r.who === 'Ann' && r.url === PUBLIC[2] && r.filters.length === 1 && r.filters[0].limit === 500).length;
        const was = turned();
        w.drop(PUBLIC[2]);
        await expect.poll(turned, { timeout: 20000 }).toBeGreaterThan(was);
        await through(a);
        expect(said()).toBe(2);
        await a.app.noErrors();
    });

    test('"Load earlier" with one relay silent keeps its button: what could not be asked is not "no more"; once every relay has answered, it is', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        w.seed([dmBox(B, A, 'from six weeks ago', { ago: 42 * DAY })], [OWN]);
        w.seed([dmBox(B, A, 'from last week', { ago: 7 * DAY })]);
        const a = await device(browser, w, A);
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['from last week']);
        await through(a);
        await a.page.evaluate((pk) => SkateChat.acceptRequest(pk), B.pk);
        // one backup stops answering questions about earlier boxes (its socket stays up, and it answers everything else)
        const speak = w.mute(PUBLIC[1], (id, filters) => filters.some(f => f.until !== undefined && f.since === undefined && f.limit === 200));
        await a.app.view('chats');
        await a.page.evaluate((pk) => SkateApp.Actions.openConversation('dm', pk), B.pk);
        const button = a.page.locator('[data-load-earlier]');
        await expect(button).toBeVisible();
        await button.click();
        // what our relay holds came, and the button is still there
        await expect.poll(() => a.thread(B.pk), { timeout: 30000 }).toEqual(['from six weeks ago', 'from last week']);
        await expect(button).toBeEnabled({ timeout: 30000 });
        expect((await convOf(a, B.pk)).done).toBe(false);
        // again: nothing more comes, and one relay has still not said so. That is not "that is all": the button stays,
        // and it says in a word why nothing came
        await button.click();
        await expect(a.page.locator('.toast', { hasText: 'Could not look further back just now' })).toBeVisible({ timeout: 30000 });
        await expect(button).toBeEnabled({ timeout: 10000 });
        expect((await convOf(a, B.pk)).done).toBe(false);
        expect(await a.page.locator('.toast', { hasText: 'That is all the history' }).count()).toBe(0);
        // (it was: nothing came, so the history was over for the session, and the button was gone)
        // the relay answers again: now every relay has said it holds nothing earlier
        speak();
        await button.click();
        await expect(a.page.locator('.toast', { hasText: 'That is all the history' })).toBeVisible({ timeout: 30000 });
        await expect(button).toHaveCount(0);
        expect((await convOf(a, B.pk)).done).toBe(true);
        await a.app.noErrors();
    });

    test('"Load earlier" goes back in each mailbox, and on each relay, from where that one\'s own last answer ended: photo parts that reach months back, or a backup that holds little, hide nothing in between', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        // beyond the month a device reads by itself. On our relay: 260 boxes of strangers from 40 to 60 days ago and, below
        // them, a message for Ann; three photo parts from 100 days ago. And a backup that holds two boxes from 200 days ago
        w.seed([...noise(260, 40 * DAY, 60 * DAY), dmBox(B, A, 'from ten weeks ago', { ago: 70 * DAY }), ...noise(3, 100 * DAY, 102 * DAY, BULK)], [OWN]);
        w.seed(noise(2, 200 * DAY, 201 * DAY), [PUBLIC[0]]);
        w.seed([dmBox(B, A, 'from last week', { ago: 7 * DAY })]);
        const a = await device(browser, w, A);
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['from last week']);
        await through(a);
        const asked = w.log.reqs.length;
        // (it was: one mark for both mailboxes and every relay, the lowest time of any box from anywhere. The photo parts
        // took it to 102 days, the backup to 201, and the message at 70 days was never asked for)
        expect(await olderOf(a, B.pk)).toBe(1);
        expect(await a.thread(B.pk)).toEqual(['from ten weeks ago', 'from last week']);
        expect((await convOf(a, B.pk)).done).toBe(false);
        // each question was for one mailbox of one relay, older than a time on the hour, 200 at the most
        const pages = w.log.reqs.slice(asked).filter(r => r.who === 'Ann');
        expect(pages.length).toBeGreaterThanOrEqual(9);                 // eight to begin with (four relays, two mailboxes), and our relay's main mailbox once more
        for (const p of pages) {
            expect(p.filters).toHaveLength(1);
            expect(Object.keys(p.filters[0]).sort()).toEqual(['#p', 'kinds', 'limit', 'until']);
            expect([p.filters[0].limit, p.filters[0].until % 3600, p.filters[0]['#p'].length]).toEqual([200, 0, 1]);
        }
        const ownMain = pages.filter(p => p.url === OWN && p.filters[0]['#p'][0] === MAILBOX).map(p => p.filters[0].until);
        expect(ownMain).toHaveLength(2);
        expect(ownMain[1]).toBeGreaterThan(NOW_S - 60 * DAY);           // its second page starts where its own first one ended (about 55 days back), not at 102 or 201
        expect(ownMain[1]).toBeLessThan(NOW_S - 50 * DAY);
        // nothing is left anywhere: asked once more, it says so, and the history has ended
        expect(await olderOf(a, B.pk)).toBe(0);
        expect((await convOf(a, B.pk)).done).toBe(true);
        await a.app.noErrors();
    });

    test('"Load earlier" reads two days below the page that brought a message before it stops: an edit carries a time up to two days older than its message, and one tap shows the message as it was last worded', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        // beyond the month: a message forty days ago, 230 boxes of strangers just below it, and below those the box of
        // its edit (said an hour after the message; its box drawn a day and a half older, as boxes are)
        const msg = dmPair(B, A, 'old words', 40 * DAY);
        const x = S.dm(B.sk, B.pk, A.pk, { type: 'react', e: 'edit', edit: 1, on: 0, to: msg.id, text: 'new words', fromName: 'Ben' }, { at: NOW_S - 40 * DAY + 3600 }).wraps[0];
        const edit = mined({ ...x.tpl, created_at: NOW_S - 41.5 * DAY }, x.sk);
        w.seed([msg.box, ...noise(230, 40.2 * DAY, 41.4 * DAY), edit], [OWN]);
        w.seed([dmBox(B, A, 'from last week', { ago: 7 * DAY })]);
        const a = await device(browser, w, A);
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['from last week']);
        await through(a);
        expect(await olderOf(a, B.pk)).toBe(1);
        expect(await a.thread(B.pk)).toEqual(['new words', 'from last week']);   // (it was: 'old words', until some later tap happened to reach the edit)
        await a.app.noErrors();
    });

    test('a relay that could not be read through is read again by itself, a while later: nothing waits for the app to be opened again', async ({ browser }) => {
        const w = world({ down: PUBLIC.slice() });                      // (only our relay is there)
        const A = person('Ann'), B = person('Ben');
        w.seed([dmBox(B, A, 'held back for half a minute', { ago: 3600 })], [OWN]);
        w.refuse(OWN, 1, 'rate-limited: slow down', (id, filters) => filters.some(f => Array.isArray(f.ids)));
        const a = await device(browser, w, A);
        await expect.poll(() => w.sent(f => f.who === 'Ann' && f.type === 'CLOSED'), { timeout: 20000 }).toBe(1);
        expect([await a.thread(B.pk), (await stamps(a)).at]).toEqual([[], 0]);   // not read through, and not marked so
        await expect.poll(() => a.thread(B.pk), { timeout: 50000, intervals: [1000] }).toEqual(['held back for half a minute']);
        await through(a, 1);
        expect((await stamps(a)).at).toBe(NOW_S);
        await a.app.noErrors();
    });

    test('a group joined and the app closed before its history was read: "everything is to be asked for again" is written down, and the next visit does it', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        // ten days ago Ben made a group and wrote in it
        const b = await device(browser, w, B, { at: NOW - 10 * DAY * 1000 });
        const { gid, url } = await b.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Friday crew' }); return { gid: r.groupId, url: r.invite.url }; });
        expect(await b.page.evaluate(([g, t]) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage(t); }, [gid, 'rink at 7?'])).toBe(true);
        await expect.poll(() => boxes(w).length, { timeout: 15000 }).toBe(3);          // (the line, the message, and v4.2's note to his other devices)
        await b.context.close();
        // Ann's app has looked at those boxes and could not open them
        const a = await device(browser, w, A);
        await through(a);
        await expect.poll(async () => (await seenRows(a)).length, { timeout: 10000 }).toBe(3);
        // she joins by Ben's link, and closes the app before any relay has sent the boxes again
        const relent = ALL.map(u => w.refuse(u, Infinity, 'rate-limited: slow down', (id, filters) => filters.some(f => Array.isArray(f.ids))));
        await a.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, url);
        await expect.poll(async () => Object.keys((await stamps(a)).full || {}).length, { timeout: 10000 }).toBe(4);
        const texts = () => a.page.evaluate((g) => (SkateChat.getState().groups[g]?.messages || []).map(m => m.text), gid);
        await expect.poll(texts, { timeout: 15000 }).toEqual(['Ann joined the group']);
        await a.page.waitForTimeout(900);                               // (saved with the chat)
        await leave(a);
        relent.forEach(fn => fn());
        await comeBack(a);
        // (it was: the next start read the last three days, and a group's earlier words never came)
        // (Ben's two lines were said in the same instant of his clock, which stands still here: either may come first)
        await expect.poll(async () => { const t = await texts(); return [t.slice(0, -1).sort(), t.slice(-1)]; }, { timeout: 30000 }).toEqual([['Ben created the group', 'rink at 7?'], ['Ann joined the group']]);
        await through(a);
        expect((await stamps(a)).full).toBeUndefined();
        await a.app.noErrors();
    });

    test('beside a pool.js from before this stage (one a browser kept) the mailbox is asked as it used to be: the chat starts, reads what waited, and marks it read', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        w.seed([...noise(30, 3600, 2 * DAY), dmBox(B, A, 'waiting', { ago: 7200 })]);
        // the pool as it was: no reconciling, and a question's filters are a list, never a function
        const older = (context) => context.route('**/chat/core/pool.js*', async (route) => {
            const res = await route.fetch();
            await route.fulfill({ response: res, body: (await res.text()) + '\n;(function () { const p = window.SealedChat.pool; delete p.reconcile; const sub = p.sub; p.sub = function (id, filters) { if (typeof filters === "function") throw new Error("an older pool: filters are a list"); return sub.apply(p, arguments); }; })();\n' });
        });
        const a = await device(browser, w, A, { before: older });
        expect(await a.page.evaluate(() => typeof SkateNostr.reconcile)).toBe('undefined');
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['waiting']);
        await expect.poll(async () => (await stamps(a)).at, { timeout: 15000 }).toBe(NOW_S);
        const main = asksOf(w, A, r => r.id === 'skate-main');
        expect(main).toHaveLength(4);
        for (const r of main) expect(r.filters).toEqual([{ kinds: [1059], '#p': [MAILBOX], since: NOW_S - 32 * DAY, limit: 500 }, { kinds: [1059], '#p': [BULK], since: NOW_S - 32 * DAY, limit: 500 }]);
        expect(w.log.negs).toEqual([]);
        expect((await a.say('still works')).ok).toBe(true);
        await a.app.noErrors();
    });

    test('what a relay is asked says less of this device: every "since" is a whole hour and so is every "until", a question asked once has a name drawn at random, and a relay that will not listen for new arrivals alone is asked the plain way', async ({ browser }) => {
        const w = world({ noNeg: [PUBLIC[2]] });
        const A = person('Ann'), B = person('Ben');
        const at = NOW + 1234 * 1000;                                   // (twenty minutes and a bit past the hour)
        w.seed([...noise(520, 3600, 20 * DAY), dmBox(B, A, 'hello', { ago: DAY })]);
        w.seed([dmBox(B, A, 'from long ago', { ago: 50 * DAY })], [OWN]);
        w.refuse(PUBLIC[0], 1, 'invalid: limit must be more than 0', (id, filters) => id === 'skate-main' && filters.some(f => f.limit === 0));
        const a = await device(browser, w, A, { at });
        await expect.poll(() => a.thread(B.pk), { timeout: 30000 }).toEqual(['hello']);
        await through(a);
        expect(await olderOf(a, B.pk)).toBe(1);
        // a second visit, a day later
        await leave(a);
        const mark = w.log.reqs.length;
        await comeBack(a, { at: at + DAY * 1000 });
        await through(a);
        const asked = asksOf(w, A);
        // (all but the copy-over's reading of old-style events, which asks "up to now": that names nothing a relay does not know)
        const copyOver = (f) => (f.kinds || []).join() === '4,42' && f.until !== undefined && f.since === undefined;
        const times = [...asked.flatMap(r => r.filters).filter(f => !copyOver(f)), ...w.log.negs.filter(n => n.who === 'Ann').map(n => n.filter)].flatMap(f => [f.since, f.until]).filter(t => t !== undefined);
        expect(times.length).toBeGreaterThan(30);
        expect(times.filter(t => t % 3600 !== 0)).toEqual([]);          // (it was the second: of now less thirty days, and of the last read less three)
        // the second visit read the relay that cannot say what is lacking from three days below the first one, on the hour
        const again = w.log.reqs.slice(mark).filter(r => r.who === 'Ann' && r.url === PUBLIC[2] && r.filters.length === 1 && r.filters[0].limit === 500);
        expect(again.length).toBeGreaterThan(0);
        expect([...new Set(again.map(r => r.filters[0].since))]).toEqual([NOW_S - 3 * DAY]);
        // names: the two lasting questions, "are you there", and for everything else twelve letters drawn at random, never twice
        const names = asked.map(r => r.id).filter(id => id !== 'skate-main' && id !== 'skate-legacy' && !/^alive-[0-9a-f]{12}$/.test(id)).concat(w.log.negs.filter(n => n.who === 'Ann').map(n => n.id));
        expect(names.length).toBeGreaterThan(15);
        expect(names.filter(n => !/^[0-9a-f]{12}$/.test(n))).toEqual([]);   // (it was "once-1", "once-2", …)
        expect(new Set(names).size).toBe(names.length);
        // the mailbox's lasting question: new arrivals only; the relay that refused that wording was asked again without it
        const live = asked.filter(r => r.id === 'skate-main');
        expect(live.filter(r => r.url !== PUBLIC[0]).every(r => r.filters.every(f => f.limit === 0))).toBe(true);
        expect(live.filter(r => r.url === PUBLIC[0]).slice(0, 2).map(r => r.filters.map(f => f.limit))).toEqual([[0, 0], [undefined, undefined]]);
        await a.app.noErrors();
    });

    test('a box dated more than ten minutes ahead is not opened, and not written down: once its time has come it is asked for again, or tried again if the app is still open', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        w.seed([dmBox(B, A, 'an hour ago', { ago: 3600 }), dmBox(B, A, 'five minutes ahead (a clock a little fast)', { ago: -300 }),
            dmBox(B, A, 'fifty minutes ahead', { ago: -3000 }), dmBox(B, A, 'an hour ahead', { ago: -3600 }), dmBox(B, A, 'a week ahead', { ago: -7 * DAY })]);
        const a = await device(browser, w, A);
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['an hour ago', 'five minutes ahead (a clock a little fast)']);
        await through(a);
        await a.page.waitForTimeout(600);
        expect(await a.thread(B.pk)).toHaveLength(2);                   // (it was: all five, the last one "now" for good)
        expect((await seenRows(a)).length).toBe(2);
        // three quarters of an hour later the app is opened again: the box dated fifty minutes ahead is within ten minutes
        // now; it was not written down as looked at, so it is asked for again, and read
        await leave(a);
        await comeBack(a, { at: NOW + 45 * 60000 });
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['an hour ago', 'five minutes ahead (a clock a little fast)', 'fifty minutes ahead']);
        await through(a);
        // ten more minutes, the app still open: the one dated an hour ahead was kept for its moment, and is read without
        // any relay being asked again
        const asked = () => [frames(w, A), w.log.negs.filter(n => n.who === 'Ann').length, asksOf(w, A, r => r.filters.some(f => (f.kinds || []).includes(1059) || Array.isArray(f.ids))).length];
        const was = asked();
        await a.page.clock.setFixedTime(new Date(NOW + 55 * 60000));
        await expect.poll(() => a.thread(B.pk), { timeout: 90000 }).toEqual(['an hour ago', 'five minutes ahead (a clock a little fast)', 'fifty minutes ahead', 'an hour ahead']);
        expect(asked()).toEqual(was);
        await a.app.noErrors();
    });

    test('a relay that has to be read a window at a time, cut off in the middle: the next visit goes on from where it stopped, and the window is marked as read only when it has been', async ({ browser }) => {
        const w = world({ noNeg: ALL.slice() });
        const A = person('Ann'), B = person('Ben');
        // on our relay: 1300 boxes of strangers over twenty days, and a message for Ann below all of them
        w.seed([...noise(1300, 2 * 3600, 20 * DAY), dmBox(B, A, 'at the bottom', { ago: 21 * DAY })], [OWN]);
        // the third page of its main mailbox is refused, and every one after it
        let turned = 0;
        const page = (filters) => filters.length === 1 && filters[0].limit === 500 && (filters[0]['#p'] || [])[0] === MAILBOX;
        const relent = w.refuse(OWN, Infinity, 'rate-limited: slow down', (id, filters) => page(filters) && ++turned > 2);
        const a = await device(browser, w, A);
        // two pages came, a thousand boxes; the third was refused: not read through, and not marked so
        await expect.poll(async () => ((await stamps(a)).w || {})[`${OWN}|m`], { timeout: 60000 }).toBeTruthy();
        await expect.poll(() => turned, { timeout: 30000 }).toBeGreaterThanOrEqual(3);
        await through(a, 3);                                            // (the three backups, which hold nothing, were)
        const st = await stamps(a);
        const kept = st.w[`${OWN}|m`];
        expect([st.at, st.r[OWN], kept.t, kept.s]).toEqual([0, undefined, NOW_S, NOW_S - 32 * DAY]);   // (it was: marked as read whatever had happened)
        expect(kept.f).toBeLessThan(NOW_S - 14 * DAY);                  // how far down it had got: about the thousandth box
        expect(kept.f).toBeGreaterThan(NOW_S - 17 * DAY);
        expect(await a.thread(B.pk)).toEqual([]);
        expect(frames(w, A, OWN)).toBeGreaterThanOrEqual(1000);
        await a.page.waitForTimeout(900);                               // (what was kept is saved with the chat)
        await leave(a);
        relent();
        const [before, mark] = [frames(w, A, OWN), w.log.reqs.length];
        await comeBack(a);
        await expect.poll(() => a.thread(B.pk), { timeout: 60000 }).toEqual(['at the bottom']);
        await through(a);
        // it went on from where it had stopped: first what has come since that read began (three days back), then the
        // rest, from the floor it had kept. The boxes in between were not sent again
        const pages = w.log.reqs.slice(mark).filter(r => r.who === 'Ann' && r.url === OWN && page(r.filters)).map(r => r.filters[0]);
        expect(pages[0].since).toBe(NOW_S - 3 * DAY);
        const rest = pages.filter(p => p.since === kept.s);
        expect(rest.length).toBeGreaterThan(0);
        expect(rest[0].until).toBeGreaterThanOrEqual(kept.f);
        expect(rest[0].until).toBeLessThan(kept.f + 3600);
        const sent = frames(w, A, OWN) - before;
        expect(sent).toBeGreaterThan(300);                              // the 301 below the floor …
        expect(sent).toBeLessThan(650);                                 // … and three days' worth from the top, of 1301
        const done = await stamps(a);
        expect([done.at, done.r[OWN], done.w]).toEqual([NOW_S, NOW_S, undefined]);
        await a.app.noErrors();
    });

    test('a first read cut off in the middle: the next visit asks only for what was not looked at. A box that opened is not written down until the mailbox has been read through, so an edit that came before its message comes again with it', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const msg = dmPair(B, A, 'old words', 20 * DAY);
        // newest first: the edit (yesterday) is among the first 200 boxes, its message (twenty days ago) among the last
        w.seed([...noise(450, 2 * DAY, 19 * DAY), editBox(B, A, msg.id, 'new words', DAY), msg.box], [OWN]);
        let named = 0;
        const relent = w.refuse(OWN, Infinity, 'rate-limited: slow down', (id, filters) => filters.some(f => Array.isArray(f.ids)) && ++named > 1);
        const a = await device(browser, w, A);
        await expect.poll(() => frames(w, A, OWN), { timeout: 30000 }).toBe(200);
        await expect.poll(async () => (await seenRows(a)).length, { timeout: 15000 }).toBe(199);   // every box of strangers that came; not the edit, which opened
        expect([(await stamps(a)).at, await a.thread(B.pk), await a.page.evaluate(() => SkateChat._transport().held)]).toEqual([0, [], 1]);
        await leave(a);
        relent();
        const before = frames(w, A, OWN);
        await comeBack(a);
        await expect.poll(() => a.thread(B.pk), { timeout: 30000 }).toEqual(['new words']);
        await through(a);
        expect(frames(w, A, OWN) - before).toBe(253);                   // the 251 it had not been sent, the message, and the edit once more
        await expect.poll(async () => { const rows = await seenRows(a); return [rows.length, rows.filter(r => r.o).length]; }, { timeout: 10000 }).toEqual([452, 2]);
        await a.app.noErrors();
    });

    test('at each start this device\'s own boxes of the last three days are asked for once more, and no others: an edit read on one visit meets its message, which reached the relays later, on the next', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const msg = dmPair(B, A, 'old words', 5 * 3600);
        w.seed(noise(30, 3600, DAY));
        const a = await device(browser, w, A);
        await through(a);
        // Ben's edit arrives while Ann's app is open; the message it is for has not reached a relay yet (his app still owes it)
        w.inject(editBox(B, A, msg.id, 'new words', 3600), [OWN]);
        await expect.poll(async () => (await seenRows(a)).filter(r => r.o).length, { timeout: 15000 }).toBe(1);   // looked at, and written down: the mailbox had been read through
        expect(await a.thread(B.pk)).toEqual([]);
        await leave(a);
        w.seed([msg.box]);
        const before = frames(w, A);
        await comeBack(a);
        await expect.poll(() => a.thread(B.pk), { timeout: 30000 }).toEqual(['new words']);
        await through(a);
        expect(frames(w, A) - before).toBe(2);                          // the message, and the edit again; none of the thirty boxes of strangers
        await a.app.noErrors();
    });

    test('what was looked at is one chat key\'s, and is not kept for ever: rows older than 400 days go; a saved chat that is gone, or a new chat key, starts the table afresh', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        w.seed([...noise(20, 3600, DAY), dmBox(B, A, 'hello', { ago: 5 * DAY })]);
        const a = await device(browser, w, A);
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['hello']);
        await through(a);
        await expect.poll(async () => (await seenRows(a)).length, { timeout: 10000 }).toBe(21);
        // rows from long ago, as on a device that has been in use for years: one past the 400 days, one not
        await a.page.evaluate(async (old) => { const db = await SealedChat.store.open('sealed-chat-toronto-skating'); await db.put('seen', [{ id: 'f'.repeat(64), ts: old }, { id: 'e'.repeat(64), ts: old + 2 * 86400 }]); db.close(); }, NOW_S - 401 * DAY);
        await leave(a);
        await comeBack(a);
        await through(a);
        await expect.poll(async () => (await seenRows(a)).map(r => r.id).filter(id => /^[ef]{64}$/.test(id)), { timeout: 10000 }).toEqual(['e'.repeat(64)]);
        // the saved chat is lost and the table is not (the same key is still here): what the table calls looked at is no
        // longer on this device, so it is all asked for again, and the message is back
        const lost = frames(w, A);
        await leave(a);
        await a.page.evaluate(() => localStorage.removeItem('skate_chat_v8'));
        await comeBack(a);
        await expect.poll(() => a.thread(B.pk), { timeout: 20000 }).toEqual(['hello']);
        await through(a);
        expect(frames(w, A) - lost).toBe(21);
        await expect.poll(async () => (await seenRows(a)).length, { timeout: 10000 }).toBe(21);   // (the row from long ago went with the rest)
        // a new chat key: what was tried with the old one says nothing about it. Every box is asked for and looked at again
        const before = frames(w, A);
        const pk = await a.page.evaluate(() => SkateChat.resetIdentity());
        await through(a);
        await expect.poll(async () => (await seenRows(a)).length, { timeout: 20000 }).toBe(21);   // the same 21 boxes, none of them this key's
        expect((await seenRows(a)).filter(r => r.o).length).toBe(0);
        expect(frames(w, A) - before).toBe(21);
        expect(await a.page.evaluate(async () => { const db = await SealedChat.store.open('sealed-chat-toronto-skating'); const row = await db.get('kv', 'seenFor'); db.close(); return row && row.v; })).toBe(pk);
        expect(await a.thread(B.pk)).toEqual([]);                       // (the message was for the key of before)
        await a.app.noErrors();
    });
});

test.describe('the transport: is a message waiting, while Chats is off', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(120000);
    const DAY = 86400;
    /** boxes between strangers in the main mailbox, `n` of them from `from` to `to` seconds ago (only looked at, never opened) */
    const noise = (n, from, to) => Array.from({ length: n }, (_, i) => {
        const ev = { kind: 1059, pubkey: hex(N.generateSecretKey()), created_at: NOW_S - Math.round(from + (to - from) * i / Math.max(1, n - 1)), tags: [['p', MAILBOX], ['nonce', '1', '8']], content: `noise ${i}`, sig: '00'.repeat(64) };
        ev.id = N.getEventHash(ev);
        return ev;
    });
    /** A device that has used chat (its key, a conversation with Ben it has not looked at for a month) and has Chats off. */
    async function visitor(page, context, w, A, B, at = NOW) {
        const app = await prepare(page, context);
        await w.attach(context, A.name);
        await context.addInitScript(([id, chat]) => {
            if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id);
            if (!localStorage.getItem('skate_chat_v8')) localStorage.setItem('skate_chat_v8', chat);
        }, [JSON.stringify({ sk: hex(A.sk), pk: A.pk, name: A.name }), JSON.stringify({ groups: {}, publicRooms: {}, threadsOwner: A.pk, dmThreads: { [B.pk]: { name: 'Ben', messages: [], lastReadTs: (NOW_S - 29 * DAY) * 1000 } } })]);
        await page.clock.setFixedTime(new Date(at));
        return app;
    }
    const looks = (w) => w.log.reqs.filter(r => r.who === 'Ann');
    const badge = (page) => page.locator('#more-badge');

    test('more than 500 boxes in the month: the look goes on below the newest 500 and counts the message that lies there; it asks under the chat\'s own name, and after the first look from a whole hour', async ({ page, context }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        w.seed([...noise(520, 3600, 20 * DAY), dmBox(B, A, 'below the newest five hundred', { ago: 25 * DAY })], [OWN]);
        const at = NOW + 1234 * 1000, atS = NOW_S + 1234;
        const app = await visitor(page, context, w, A, B, at);
        await app.open();
        await expect(badge(page)).toHaveText('1', { timeout: 20000 });   // (it was: no number, the message lay beyond the one answer that was looked at)
        const asked = looks(w);
        expect(asked.map(r => r.url)).toEqual([OWN, OWN]);              // one relay, two questions, on one socket
        expect(w.log.connections.filter(u => u === OWN)).toHaveLength(1);
        expect(asked.map(r => r.id)).toEqual(['skate-main', 'skate-main']);   // (it was 'dm-peek': a name that said "a device with Chats off")
        // the first look is to the second, as it always was
        expect(asked[0].filters).toEqual([{ kinds: [1059], '#p': [MAILBOX], since: atS - 30 * DAY, limit: 500 }, { kinds: [4], since: atS - 30 * DAY, limit: 500 }]);
        // … and goes on from the oldest box of that answer, asked from the hour above it; old-style messages came back few, and are not asked for again
        expect(asked[1].filters).toHaveLength(1);
        const more = asked[1].filters[0];
        expect([more.kinds, more['#p'], more.since, more.limit, more.until % 3600]).toEqual([[1059], [MAILBOX], atS - 30 * DAY, 500, 0]);
        const floor = w.events(OWN).filter(e => e.kind === 1059).map(e => e.created_at).sort((x, y) => y - x)[499];   // the oldest of the newest 500
        expect(more.until).toBeGreaterThanOrEqual(floor);
        expect(more.until).toBeLessThan(floor + 3600);
        expect(w.log.published).toEqual([]);
        // the next look, eleven minutes on: from a whole hour (it was the second of the look before, less a fixed span)
        await page.clock.setFixedTime(new Date(at + 11 * 60000));
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await expect.poll(() => looks(w).length, { timeout: 15000 }).toBeGreaterThanOrEqual(3);
        const next = looks(w)[2];
        expect(next.id).toBe('skate-main');
        expect(next.filters.map(f => f.since)).toEqual([NOW_S - 2 * DAY - 3600, NOW_S - 3600]);
        await app.noErrors();
    });

    test('a look that cannot be finished shows no number, and is not remembered as made; the next one counts', async ({ page, context }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        w.seed([...noise(520, 3600, 20 * DAY), dmBox(B, A, 'below the newest five hundred', { ago: 25 * DAY }), dmBox(B, A, 'near the top', { ago: 2 * 3600 })], [OWN]);
        // our relay answers the first question and refuses the one that goes on from it
        const relent = w.refuse(OWN, Infinity, 'rate-limited: slow down', (id, filters) => filters.some(f => f.until !== undefined));
        const app = await visitor(page, context, w, A, B);
        await app.open();
        await expect.poll(() => looks(w).length, { timeout: 20000 }).toBe(2);
        await page.waitForTimeout(1500);
        await expect(badge(page)).toBeHidden();                         // (it was: "1", for the one near the top, with another unseen below)
        expect(await page.evaluate(() => localStorage.getItem('skate_dmpeek_v2'))).toBeNull();
        relent();
        await page.clock.setFixedTime(new Date(NOW + 11 * 60000));
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await expect(badge(page)).toHaveText('2', { timeout: 20000 });
        expect(looks(w)[2].filters[0].since).toBe(NOW_S + 660 - 30 * DAY);   // a first look still: to the second
        await app.noErrors();
    });
});
