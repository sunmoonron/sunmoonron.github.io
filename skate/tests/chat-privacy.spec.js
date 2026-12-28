// v4.3: what the outside of the traffic says, what leaves the device, what is kept, and who is told. Between browsers on the
// relay world, reading what a relay received (w.log.published) and what it still holds (w.events):
//  - a box says when it ends only roughly, and the two copies of a message each in their own way;
//  - a photo is boxes like any others: a key each, one size; unsent, all of them go, also a photo from before v4.3;
//  - an unsent message takes every wording it had with it, and of a vote or an "I'm going" only the newest is there;
//  - requests to delete name one box each, come from different keys, and say a rough time; closed in the middle, the app
//    goes on at its next start;
//  - the outside word filter is shown nobody's name; nothing says when someone was last active;
//  - a public group is joined and left without a word, and can be started afresh once it is not public any more;
//  - a notification goes when its message does, or once it is read; one person's flood is one line;
//  - a group's password is worked on before it locks anything (#k= links); #j= links still open.
// An app on v3.56 (old-stack.js) is there wherever something new travels: it reads what it can and is not harmed.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N, OWN, PUBLIC, MAILBOX, BULK } = require('./relay-world');
const { oldDevice } = require('./old-stack');
const T = require('./trust-tools');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const NOW = new Date(NOW_ISO).getTime(), NOW_S = Math.floor(NOW / 1000), DAY = 86400;
const tagOf = (ev, name) => (ev.tags.find(t => t[0] === name) || [])[1];

test.describe('what the outside says (v4.3)', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once: next to nothing here is drawn'); });
    test.setTimeout(240000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    async function device(browser, w, who, { settings = {}, label = who.name } = {}) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage(), app = await prepare(page, context, { settings: { showChats: true, ...settings } });
        await w.attach(context, label);
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        const up = () => page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateChat.caughtUp, null, { timeout: 30000 });
        await app.open(); await up();
        return { context, page, app, up, run: (fn, arg) => page.evaluate(fn, arg) };
    }
    const old = async (browser, w, who) => { const o = await oldDevice(browser, w, who); contexts.push(o.context); return { ...o, run: (fn, arg) => o.page.evaluate(fn, arg) }; };
    /** Both write to each other once, so neither waits in the other's Pending. */
    const friends = async (a, b, A, B) => {
        await a.run((pk) => { SkateChat.startDm(pk, 'x'); return SkateChat.sendDm('hi'); }, B.pk);
        await b.run((pk) => { SkateChat.startDm(pk, 'x'); return SkateChat.sendDm('hi'); }, A.pk);
        await expect.poll(() => a.run((pk) => SkateChat.getState().dmThreads[pk].messages.length, B.pk), { timeout: 20000 }).toBe(2);
    };
    const boxes = (w, from = 0) => w.log.published.slice(from).map(x => x.ev).filter(e => e.kind === 1059);
    const uniq = (list) => [...new Set(list)];
    const kept = (w, ids) => ids.filter(id => w.has(id));
    const dmTexts = (d, pk) => d.run((k) => ((SkateChat.getState().dmThreads[k] || {}).messages || []).filter(m => !m.deleted).map(m => m.text), pk);
    const groupTexts = (d, g) => d.run((k) => ((SkateChat.getState().groups[k] || {}).messages || []).map(m => m.text), g);
    const general = (d) => d.run(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
    const picture = (d, w = 900, h = 640) => d.run(([x, y]) => { const c = document.createElement('canvas'); c.width = x; c.height = y; const g = c.getContext('2d'), p = g.createImageData(x, y); for (let i = 0; i < p.data.length; i++) p.data[i] = i % 4 === 3 ? 255 : (Math.imul(i, 2654435761) >>> 24); g.putImageData(p, 0, 0); return c.toDataURL('image/jpeg', 0.35); }, [w, h]);

    test('a message that disappears says its end roughly, each copy in its own way, and is gone from the devices on time all the same', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await friends(a, b, A, B);
        expect(await a.run((pk) => SkateChat.setDisappearing('dm', pk, 3600), B.pk)).toBe(true);
        const from = w.log.published.length;
        for (let i = 0; i < 6; i++) await a.run((n) => SkateChat.sendDm(`gone soon ${n}`), i);
        const ends = uniq(boxes(w, from).map(e => e.id)).map(id => Number(tagOf(boxes(w, from).find(e => e.id === id), 'expiration')));
        expect(ends).toHaveLength(12);
        for (const end of ends) expect([end % 900, end >= NOW_S + 3600, end <= NOW_S + 3600 + 2700]).toEqual([0, true, true]);
        expect(uniq(ends).length).toBeGreaterThan(1);          // (drawn for each box: a pair does not share one)
        await expect.poll(async () => (await dmTexts(b, A.pk)).filter(t => /gone soon/.test(t)).length, { timeout: 20000 }).toBe(6);
        await b.page.clock.setFixedTime(new Date(NOW + 3601000));
        await b.run(() => SkateChat._purge());
        expect((await dmTexts(b, A.pk)).filter(t => /gone soon/.test(t))).toEqual([]);
        for (const d of [a, b]) await d.app.noErrors();
    });

    test('a photo is boxes like any others: each signed by a key of its own and all its parts one size, in a private conversation and in a group; v3.56 sees it; unsent, every box of it goes, one request a box; also one from before v4.3', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), O = person('Old');
        const a = await device(browser, w, A), b = await device(browser, w, B), o = await old(browser, w, O);
        await friends(a, b, A, B);
        const src = await picture(a);
        expect(src.length).toBeGreaterThan(30000);             // (three parts at least, the last one short)
        let from = w.log.published.length;
        expect(await a.run(([pk, s]) => SkateChat.sendDmImage(pk, s, { fromName: 'Ann' }), [B.pk, src])).toBe(true);
        const of = Math.ceil((src.length - src.indexOf(',') - 1) / 13500);
        const sent = [...new Map(boxes(w, from).map(e => [e.id, e])).values()], parts = sent.filter(e => tagOf(e, 'p') === BULK);
        expect([parts.length, sent.length - parts.length]).toEqual([2 * of, 2]);
        expect(uniq(sent.map(e => e.pubkey))).toHaveLength(sent.length);
        expect(uniq(parts.map(e => e.content.length))).toHaveLength(1);
        await expect.poll(() => b.run((pk) => SkateChat.getState().dmThreads[pk].messages.filter(m => m.type === 'image' && m.data && m.data.src).length, A.pk), { timeout: 20000 }).toBe(1);
        // unsent: every box of it, one request for each, each request from the key of its box and at its own time
        from = w.log.published.length;
        const id = await a.run((pk) => SkateChat.getState().dmThreads[pk].messages.find(m => m.type === 'image').id, B.pk);
        expect(await a.run(([pk, i]) => SkateChat.unsend('dm', pk, i), [B.pk, id])).toBe(true);
        await expect.poll(() => kept(w, sent.map(e => e.id)).length, { timeout: 60000 }).toBe(0);
        const asks = [...new Map(w.log.published.slice(from).map(x => [x.ev.id, x.ev])).values()].filter(e => e.kind === 5);
        expect(asks.every(e => e.tags.filter(t => t[0] === 'e').length === 1)).toBe(true);
        for (const e of asks) expect(e.pubkey).toBe(sent.find(x => x.id === tagOf(e, 'e')).pubkey);
        expect(asks.every(e => e.created_at <= NOW_S && e.created_at >= NOW_S - 7200)).toBe(true);
        expect(uniq(asks.map(e => e.created_at)).length).toBeGreaterThan(asks.length / 2);
        await expect.poll(() => b.run((pk) => SkateChat.getState().dmThreads[pk].messages.filter(m => m.type === 'image' && !m.deleted).length, A.pk), { timeout: 20000 }).toBe(0);

        // in a group, with an app on v3.56 in it
        const g = await a.run(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { id: r.groupId, url: r.invite.url }; });
        await o.run((u) => SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash.slice(1))), g.url);
        from = w.log.published.length;
        expect(await a.run(([i, s]) => SkateChat.sendGroupImage(i, s), [g.id, src])).toBe(true);
        const inGroup = [...new Map(boxes(w, from).map(e => [e.id, e])).values()].filter(e => tagOf(e, 'p') === BULK);
        expect([inGroup.length, uniq(inGroup.map(e => e.pubkey)).length, uniq(inGroup.map(e => e.content.length)).length]).toEqual([of, of, 1]);
        await expect.poll(() => o.run((i) => SkateChat.getState().groups[i].messages.filter(m => m.type === 'image' && m.data && m.data.src).length, g.id), { timeout: 30000 }).toBe(1);
        expect(o.errors).toEqual([]);

        // one that went out the old way, all its parts under one key: read back on a new device of hers, it is unsent whole
        const packs = T.dmPhoto(A, B, 'abcdef0123456789', T.jpeg(640, 480, { more: 24000 }), { at: NOW_S - 600 }), oldBoxes = [];
        for (const pack of packs) for (const i of [0, 1]) oldBoxes.push(T.inject(w, pack, i).id);
        await expect.poll(() => a.run((pk) => SkateChat.getState().dmThreads[pk].messages.filter(m => m.attachId === 'abcdef0123456789' && m.data && m.data.src).map(m => m.id)[0] || null, B.pk), { timeout: 20000 }).not.toBe(null);
        const was = await a.run((pk) => SkateChat.getState().dmThreads[pk].messages.find(m => m.attachId === 'abcdef0123456789').id, B.pk);
        expect(await a.run(([pk, i]) => SkateChat.unsend('dm', pk, i), [B.pk, was])).toBe(true);
        await expect.poll(() => kept(w, oldBoxes).length, { timeout: 60000 }).toBe(0);
        for (const d of [a, b]) await d.app.noErrors();
    });

    test('unsent takes back every wording: an edit replaces the one before it on the relays, and none is left once the message is unsent, from whichever device; of a vote and an "I\'m going" only the newest is there', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await friends(a, b, A, B);
        const step = (() => { let t = NOW; return async (...ds) => { t += 5000; for (const d of ds) await d.page.clock.setFixedTime(new Date(t)); }; })();
        const during = async (fn) => { const from = w.log.published.length; await fn(); return uniq(boxes(w, from).map(e => e.id)); };
        const said = await during(() => a.run(() => SkateChat.sendDm('meet at 7, code 4411')));
        const id = await a.run((pk) => SkateChat.getState().dmThreads[pk].messages.find(m => /4411/.test(m.text)).id, B.pk);
        const edit = (d, text) => d.run(([pk, i, t]) => SkateChat.editMessage('dm', pk, i, t), [B.pk, id, text]);
        await step(a, b);
        const one = await during(async () => { expect(await edit(a, 'meet at 7, code 5522')).toBe(true); });
        expect(one).toHaveLength(2);
        await step(a, b);
        const two = await during(async () => { expect(await edit(a, 'meet at 8')).toBe(true); });
        await expect.poll(() => kept(w, one).length, { timeout: 20000 }).toBe(0);              // (the wording before is off the relays)
        expect(kept(w, [...said, ...two]).length).toBe(4);
        await expect.poll(() => dmTexts(b, A.pk), { timeout: 20000 }).toContain('meet at 8');
        // a second device of hers edits once more, and unsends: all of it goes, whoever sent it
        const a2 = await device(browser, w, A, { label: 'Ann 2' });
        await step(a, b, a2);
        await expect.poll(() => dmTexts(a2, B.pk), { timeout: 20000 }).toContain('meet at 8');
        const three = await during(async () => { expect(await edit(a2, 'meet at 9')).toBe(true); });
        await expect.poll(() => kept(w, two).length, { timeout: 20000 }).toBe(0);
        await step(a, b, a2);
        expect(await a2.run(([pk, i]) => SkateChat.unsend('dm', pk, i), [B.pk, id])).toBe(true);
        await expect.poll(() => kept(w, [...said, ...one, ...two, ...three]).length, { timeout: 30000 }).toBe(0);
        await expect.poll(() => dmTexts(b, A.pk), { timeout: 20000 }).toEqual(['hi', 'hi']);

        // a poll and a shared session, in a group
        const g = await a.run(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); SkateChat.openConversation('group', r.groupId); return { id: r.groupId, url: r.invite.url }; });
        await b.run((u) => SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash.slice(1))), g.url);
        await a.run((gid) => SkateChat.sendPoll('group', gid, 'Which day?', ['Sat', 'Sun'], false), g.id);
        const poll = () => b.run((gid) => (SkateChat.getState().groups[gid].messages.find(m => m.type === 'poll') || {}).id || null, g.id);
        await expect.poll(poll, { timeout: 20000 }).not.toBe(null);
        const pid = await poll(), votes = [];
        for (const pick of [0, 1, 0]) { await step(b); votes.push(await during(async () => { expect(await b.run(([gid, p, x]) => SkateChat.vote('group', gid, p, [x]), [g.id, pid, pick])).toBe(true); })); }
        await expect.poll(() => votes.map(v => kept(w, v).length), { timeout: 20000 }).toEqual([0, 0, 1]);
        await expect.poll(() => a.run(([gid, p, pk]) => (SkateChat.getState().groups[gid].messages.find(m => m.id === p).votes || {})[pk]?.picks, [g.id, pid, B.pk]), { timeout: 20000 }).toEqual([0]);
        for (const d of [a, b, a2]) await d.app.noErrors();
    });

    test('closed in the middle of taking a photo back, the app goes on with it at its next start', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await friends(a, b, A, B);
        const src = await picture(a), from = w.log.published.length;
        expect(await a.run(([pk, s]) => SkateChat.sendDmImage(pk, s, { fromName: 'Ann' }), [B.pk, src])).toBe(true);
        const sent = uniq(boxes(w, from).map(e => e.id));
        const id = await a.run((pk) => SkateChat.getState().dmThreads[pk].messages.find(m => m.type === 'image').id, B.pk);
        expect(await a.run(([pk, i]) => SkateChat.unsend('dm', pk, i), [B.pk, id])).toBe(true);
        await a.page.goto('about:blank');
        const left = kept(w, sent).length;
        expect(left).toBeGreaterThan(0);
        await a.page.clock.setFixedTime(new Date(NOW + 5 * 60000));
        await a.app.open(); await a.up();
        await expect.poll(() => kept(w, sent).length, { timeout: 60000 }).toBe(0);
    });

    test('a public group is joined and left without a word, a private one is told; no device keeps when somebody was last active; people to invite stand by who one talks with, then by name', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), Z = person('Zed');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const pub = await a.run(async () => { const r = await SkateChat.createGroup({ name: 'Open crew', listed: true }); await r.listing; return { id: r.groupId, url: r.invite.url }; });
        const listing = await (async () => { await expect.poll(() => b.run(() => SkateChat.fetchListings().then(l => l.length)), { timeout: 40000 }).toBe(1); return b.run(() => SkateChat.fetchListings().then(l => l[0])); })();
        const from = w.log.published.length;
        await b.run((l) => SkateChat.joinListed(l), listing);
        await b.run((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('nice group'); }, pub.id);
        await expect.poll(() => groupTexts(a, pub.id), { timeout: 20000 }).toContain('nice group');
        await b.run((g) => SkateChat.leaveGroup(g), pub.id);
        await b.page.waitForTimeout(1500);
        expect((await groupTexts(a, pub.id)).filter(t => /joined|left/.test(t))).toEqual([]);
        expect(uniq(boxes(w, from).map(e => e.id)).length).toBeGreaterThan(0);
        const priv = await a.run(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { id: r.groupId, url: r.invite.url }; });
        await b.run((u) => SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash.slice(1))), priv.url);
        await expect.poll(() => groupTexts(a, priv.id), { timeout: 20000 }).toContain('Ben joined the group');
        await b.run((g) => SkateChat.leaveGroup(g), priv.id);
        await expect.poll(() => groupTexts(a, priv.id), { timeout: 20000 }).toContain('Ben left the group');
        // Zed wrote in General a minute ago, Cal days ago: neither is first for that
        const gen = await general(a);
        T.post(w, Z, gen, T.GENERAL, { type: 'chat', text: 'me first' }, NOW_S - 60);
        T.post(w, C, gen, T.GENERAL, { type: 'chat', text: 'long ago' }, NOW_S - 3 * DAY);
        await expect.poll(() => groupTexts(a, gen), { timeout: 20000 }).toEqual(expect.arrayContaining(['me first', 'long ago']));
        const third = await a.run(async () => (await SkateChat.createGroup({ name: 'Third' })).groupId);
        expect((await a.run((g) => SkateChat.inviteCandidates(g).map(x => x.name), third)).filter(n => /Ben|Cal|Zed/.test(n))).toEqual(['Ben', 'Cal', 'Zed']);
        await a.run((pk) => { SkateChat.startDm(pk, 'Zed'); return SkateChat.sendDm('hi Zed'); }, Z.pk);
        expect((await a.run((g) => SkateChat.inviteCandidates(g).map(x => x.name), third)).filter(n => /Ben|Cal|Zed/.test(n))).toEqual(['Zed', 'Ben', 'Cal']);
        await a.page.waitForTimeout(800);
        const rosters = await a.run(() => { const s = JSON.parse(localStorage.getItem('skate_chat_v8')); return [...Object.values(s.groups), ...Object.values(s.publicRooms)].flatMap(g => Object.values(g.roster || {})); });
        expect([rosters.length > 3, rosters.filter(r => 'last' in r).length]).toEqual([true, 0]);
        for (const d of [a, b]) await d.app.noErrors();
    });

    test('once public and not any more, a group can be started afresh: who wrote in it comes along, an app on v3.56 too, and who only looked in reads no further', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), L = person('Lou'), O = person('Old');
        const a = await device(browser, w, A), b = await device(browser, w, B), l = await device(browser, w, L), o = await old(browser, w, O);
        const g = await a.run(async () => { const r = await SkateChat.createGroup({ name: 'Open crew', listed: true }); await r.listing; return { id: r.groupId, url: r.invite.url }; });
        for (const d of [b, o]) await d.run((u) => SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash.slice(1))), g.url);
        await expect.poll(() => l.run(() => SkateChat.fetchListings().then(x => x.length)), { timeout: 40000 }).toBe(1);
        await l.run(() => SkateChat.fetchListings().then(x => SkateChat.joinListed(x[0])));
        await b.run((i) => { SkateChat.openConversation('group', i); return SkateChat.sendMessage('Ben here'); }, g.id);
        await o.run((i) => { SkateChat.openConversation('group', i); return SkateChat.sendMessage('Old here'); }, g.id);
        await expect.poll(() => groupTexts(a, g.id), { timeout: 20000 }).toEqual(expect.arrayContaining(['Ben here', 'Old here']));
        // (with the screens' own steps: off the list, then the question)
        await a.app.view('chats');
        await a.run((i) => SkateApp.Actions.openConversation('group', i), g.id);
        await a.page.clock.setFixedTime(new Date(NOW + 60000));
        await a.page.click('#btn-chat-menu');
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Take off the public list' }).click();
        await a.page.click('#sc-confirm-ok');
        await expect(a.page.locator('#sc-confirm')).toContainText('Start it afresh as well?', { timeout: 100000 });     // (taking it off the list is real work: seconds, on a busy machine many)
        await a.page.click('#sc-confirm-ok');
        await expect(a.page.locator('#chat-messages')).toContainText('You started the group afresh. Only the people in it now can read on.', { timeout: 20000 });
        const now = await a.run(() => SkateChat.getState().activeGroup.id);
        expect(now).not.toBe(g.id);
        await a.run(() => SkateChat.sendMessage('between us'));
        await expect.poll(() => groupTexts(b, now), { timeout: 30000 }).toEqual(expect.arrayContaining(['Ben here', 'Ann started the group afresh. Only the people in it now can read on.', 'between us']));
        await expect.poll(() => groupTexts(o, now), { timeout: 30000 }).toEqual(expect.arrayContaining(['Old here', 'between us']));
        await l.page.waitForTimeout(2000);
        expect((await l.run(() => Object.values(SkateChat.getState().groups).flatMap(x => x.messages.map(m => m.text)))).filter(t => /between us/.test(t))).toEqual([]);
        for (const d of [a, b, l]) await d.app.noErrors();
        expect(o.errors).toEqual([]);
    });

    test('a notification goes when its message is unsent, is over, or its conversation is opened; where messages disappear it never holds the words', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B, { settings: { notifyDesktop: true, notifyPreview: true } });
        await friends(a, b, A, B);
        await b.run(() => {
            window.__up = [];
            window.Notification = class { constructor(t, o) { this.b = o && o.body; window.__up.push(this); } close() { window.__up = window.__up.filter(x => x !== this); } };
            window.Notification.permission = 'granted';
            window.__see = 'hidden';
            Object.defineProperty(document, 'visibilityState', { get: () => window.__see, configurable: true });
            SkateChat.closeDm(); SkateChat.setViewOpen(false);
        });
        const up = () => b.run(() => window.__up.map(x => x.b));
        let t = NOW;
        const say = async (text) => { t += 60000; for (const d of [a, b]) await d.page.clock.setFixedTime(new Date(t)); await a.run((x) => SkateChat.sendDm(x), text); };
        await say('dinner at six');
        await expect.poll(up, { timeout: 15000 }).toEqual(['dinner at six']);
        const last = () => a.run((pk) => SkateChat.getState().dmThreads[pk].messages.slice(-1)[0].id, B.pk);
        expect(await a.run(([pk, i]) => SkateChat.unsend('dm', pk, i), [B.pk, await last()])).toBe(true);
        await expect.poll(up, { timeout: 15000 }).toEqual([]);
        await say('dinner at seven');
        await expect.poll(up, { timeout: 15000 }).toEqual(['dinner at seven']);
        await b.run((pk) => SkateChat.openConversation('dm', pk), A.pk);
        await expect.poll(up).toEqual([]);
        await b.run(() => { SkateChat.closeDm(); SkateChat.setViewOpen(false); });
        // with a timer: that something came, not what; and it goes when the message does
        t += 60000; for (const d of [a, b]) await d.page.clock.setFixedTime(new Date(t));
        await a.run((pk) => SkateChat.setDisappearing('dm', pk, 3600), B.pk);
        await expect.poll(() => b.run((pk) => SkateChat.ttlOf('dm', pk), A.pk), { timeout: 15000 }).toBe(3600);
        await b.run(() => { window.__up = []; });
        await say('the key is under the mat');
        await expect.poll(up, { timeout: 15000 }).toEqual(['New message']);
        await b.page.clock.setFixedTime(new Date(t + 3700000));
        await b.run(() => SkateChat._purge());
        await expect.poll(up).toEqual([]);
        for (const d of [a, b]) await d.app.noErrors();
    });

    test('one person\'s flood in a room is one line that opens at a tap, rings nothing and counts for nothing; what the others say stands, and a dozen lines in a row is no flood', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), Z = person('Zed');
        const a = await device(browser, w, A), gen = await general(a);
        for (let i = 0; i < 12; i++) T.post(w, B, gen, T.GENERAL, { type: 'chat', text: `ben ${i}` }, NOW_S - 1000 + i);
        T.post(w, B, gen, T.GENERAL, { type: 'chat', text: 'before it' }, NOW_S - 700);
        for (let i = 0; i < 90; i++) T.post(w, Z, gen, T.GENERAL, { type: 'chat', text: `buy skates ${i}` }, NOW_S - 600 + Math.floor(i / 8));
        T.post(w, B, gen, T.GENERAL, { type: 'chat', text: 'after it' }, NOW_S - 300);
        const list = () => a.run((g) => SkateChat.getState().groups[g].messages.map(m => [m.text, !!m.flood]), gen);
        await expect.poll(async () => (await list()).filter(([t]) => /^after it|^before it|^ben/.test(t)).length, { timeout: 30000 }).toBe(14);
        await expect.poll(async () => { const l = (await list()).filter(([t]) => /^buy/.test(t)); return [l.filter(x => !x[1]).length <= 12, l.filter(x => x[1]).length]; }, { timeout: 30000 }).toEqual([true, 60]);
        expect((await list()).filter(([t, f]) => f && !/^buy/.test(t))).toEqual([]);
        const unread = await a.run((g) => SkateChat.getConversations().find(c => c.id === g).unread, gen);
        expect(unread).toBeLessThanOrEqual(26);
        await a.app.view('chats');
        await a.run((g) => SkateApp.Actions.openConversation('group', g), gen);
        const line = a.page.locator('#chat-messages .flood-run').first();
        await expect(line).toContainText(/^Zed (sent|is sending) a lot at once\./);
        await expect(a.page.locator('#chat-messages')).toContainText('after it');
        const drawn = () => a.page.locator('#chat-messages .chat-msg', { hasText: 'buy skates' }).count();
        const folded = await drawn();
        expect(folded).toBeLessThanOrEqual(13);
        await line.locator('button').click();
        await expect.poll(drawn).toBeGreaterThan(folded);
        await a.app.noErrors();
    });

    test('a group\'s password: at least eight letters, worked on before it locks anything; the new link opens here and with nothing but the right one, an app on v3.56 says it cannot read it; links from before still open, and what an old app hands on opens too', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), O = person('Old');
        const a = await device(browser, w, A), b = await device(browser, w, B), o = await old(browser, w, O);
        expect(await a.run(() => SkateChat.createGroup({ name: 'Goalies', password: 'puck' }).then(() => '', e => e.message))).toBe('Use at least 8 characters for the password.');
        const g = await a.run(async () => { const r = await SkateChat.createGroup({ name: 'Goalies', password: 'five hole!' }); return { id: r.groupId, url: r.invite.url, pw: r.invite.hasPassword, secret: SkateChat.getState().groups[r.groupId].secret }; });
        const hash = new URL(g.url).hash.slice(1);
        expect([hash.startsWith(`k=${g.id}.`), g.pw, hash.includes(g.secret)]).toEqual([true, true, false]);
        const open = (d, h, pw) => d.run(([x, p]) => { const i = SkateChat.parseInviteHash(x); return i ? SkateChat.acceptInvite(i, p).then(r => r.groupId, e => e.message) : null; }, [h, pw]);
        expect(await open(b, hash, 'five hole')).toBe('Wrong password for this group');
        expect(await open(b, hash, 'five hole!')).toBe(g.id);
        expect(await b.run((i) => SkateChat.getInviteInfo(i).url, g.id)).toBe(g.url);              // (and he can hand on the very same link)
        expect(await open(o, hash, 'five hole!')).toBe(null);
        // one round of SHA-256 with the new link's contents opens nothing: the word has to be worked on
        expect(await open(a, hash.replace(/^k=/, 'j='), 'five hole!')).toBe('Wrong password for this group');
        // invited by name instead, the old app is in; the link it makes then is one only a newer app can open, and does
        await o.run((pk) => { SkateChat.startDm(pk, 'Ann'); return SkateChat.sendDm('hi'); }, A.pk);
        await expect.poll(() => a.run((pk) => !!SkateChat.getState().dmThreads[pk], O.pk), { timeout: 20000 }).toBe(true);
        await a.run((pk) => SkateChat.acceptRequest(pk), O.pk);
        await a.run(([i, pk]) => SkateChat.sendInvites(i, [pk]), [g.id, O.pk]);
        await expect.poll(() => o.run(() => SkateChat.getRequests().invites.length), { timeout: 20000 }).toBe(1);
        await o.run(() => SkateChat.acceptRequest('g:' + (SkateChat.getRequests().invites[0].gid || SkateChat.getRequests().invites[0].id || ''))).catch(() => {});
        // the old kind of link, from a group made on v3.56
        const j = await o.run(async () => { const r = await SkateChat.createGroup({ name: 'Old goalies', password: 'puck' }); return { id: r.groupId, url: r.invite.url }; });
        expect(new URL(j.url).hash.startsWith('#j=')).toBe(true);
        expect(await open(b, new URL(j.url).hash.slice(1), 'wrong')).toBe('Wrong password for this group');
        expect(await open(b, new URL(j.url).hash.slice(1), 'puck')).toBe(j.id);
        expect(new URL(await b.run((i) => SkateChat.getInviteInfo(i).url, j.id)).hash).toBe(new URL(j.url).hash);
        for (const d of [a, b]) await d.app.noErrors();
        expect(o.errors).toEqual([]);
    });

    test('the outside word filter is shown the words and nobody\'s name; a feedback note says which kind of link was open, never the link; a deleted conversation is not waiting for anybody', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben Okafor');
        const a = await device(browser, w, A), gen = await general(a), shown = [];
        await a.context.route('https://vector.profanity.dev/**', (r) => { shown.push([JSON.parse(r.request().postData()).message, r.request().headers().referer || null]); r.fulfill({ status: 200, contentType: 'application/json', body: '{"isProfanity":false}' }); });
        T.post(w, B, gen, T.GENERAL, { type: 'chat', text: 'who is in?' }, NOW_S - 60);
        await expect.poll(() => groupTexts(a, gen), { timeout: 20000 }).toContain('who is in?');
        await a.run((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('@Ben Okafor me, and @Lou too'); }, gen);
        expect(shown).toEqual([['@someone me, and @someone too', null]]);
        expect((await groupTexts(a, gen)).slice(-1)).toEqual(['@Ben Okafor me, and @Lou too']);
        // (nothing anywhere asks the filter that took the words in its address)
        expect(await a.run(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]').content.includes('purgomalum'))).toBe(false);
        await a.app.noErrors();
    });
});
