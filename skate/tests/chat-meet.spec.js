// v4.2: meeting points. What two devices do with nothing but the shared mailbox and something both know (chat/core/meet.js,
// and "MEETING POINTS" in engine.js): invite codes that end, a second device, rooms made from a name, and the notes a
// person's devices leave each other. Between browsers on the relay world, through the engine's own calls: the screens
// for them have specs of their own. An app on v3.56 is there too: it must notice none of it.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N, OWN, PUBLIC } = require('./relay-world');
const { oldDevice } = require('./old-stack');
const T = require('./trust-tools');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const NOW = new Date(NOW_ISO).getTime(), DAY = 86400000;

test.describe('meeting points (v4.2)', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once: nothing here is drawn'); });
    test.setTimeout(150000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    /** A device of its own. who: whose (null: a new phone, with a key nobody has seen). */
    async function device(browser, w, who, label = who ? who.name : 'new phone') {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage(), app = await prepare(page, context, { settings: { showChats: true } });
        await w.attach(context, label);
        if (who) await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        const up = () => page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateChat.caughtUp, null, { timeout: 30000 });
        await app.open(); await up();
        return { context, page, app, up, run: (fn, arg) => page.evaluate(fn, arg) };
    }
    const groups = (d) => d.run(() => Object.values(SkateChat.getState().privateGroups).map(g => g.name).sort());
    const rooms = (d) => d.run(() => Object.values(SkateChat.getState().groups).filter(g => g.isPublic).map(g => g.name).sort());
    const texts = (d, id) => d.run((g) => ((SkateChat.getState().groups[g] || {}).messages || []).map(m => m.text), id);
    const join = (d, hash) => d.run(async (h) => { try { return await SkateChat.acceptInvite(SkateChat.parseInviteHash(h)); } catch (e) { return { error: e.message }; } }, hash);
    const at = async (ms, ...ds) => { for (const d of ds) await d.page.clock.setFixedTime(new Date(ms)); };
    const ENDED = { error: 'This invite has ended or was already used.' };

    test('an invite code lets someone in and shows them the group\'s name first; it can be typed any way; ended early, used up or past its day it lets nobody in; no relay is asked for its box, and an app on v3.56 in the group sees only who joined', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), O = person('Old');
        const a = await device(browser, w, A), b = await device(browser, w, B), c = await device(browser, w, C), o = await oldDevice(browser, w, O);
        contexts.push(o.context);
        const gid = await a.run(async () => (await SkateChat.createGroup({ name: 'Sunday crew' })).groupId);
        await o.page.evaluate((u) => SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash.slice(1))), await a.run((g) => SkateChat.getInviteInfo(g).url, gid));
        await a.run((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('seven on Sunday'); }, gid);
        const before = w.log.published.length;
        const code = await a.run((g) => SkateChat.createInviteCode(g, { days: 1 }), gid);
        expect(code.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/);
        expect([code.url.endsWith(`/skate/#c=${code.code}`), code.exp - NOW, code.once]).toEqual([true, DAY, false]);
        // to a relay: one more sealed box, with an end that is not the code's own
        const box = w.log.published.slice(before).map(x => x.ev).find(e => e.kind === 1059 && e.tags.some(t => t[0] === 'expiration'));
        expect(Object.keys(box).sort()).toEqual(['content', 'created_at', 'id', 'kind', 'pubkey', 'sig', 'tags']);
        const end = Number(box.tags.find(t => t[0] === 'expiration')[1]);
        expect([end % 3600, end >= (NOW + DAY) / 1000, end <= (NOW + DAY) / 1000 + 3 * 3600]).toEqual([0, true, true]);   // (as a message that lasts a day)
        // Ben has the link, and is told what it is before he says yes
        expect(await b.run((h) => SkateChat.peekInvite(SkateChat.parseInviteHash(h)), new URL(code.url).hash)).toEqual({ name: 'Sunday crew', by: 'Ann', joined: null });
        expect(await groups(b)).toEqual([]);
        expect(await join(b, new URL(code.url).hash)).toEqual({ groupId: gid });
        await expect.poll(() => texts(b, gid), { timeout: 20000 }).toEqual(expect.arrayContaining(['seven on Sunday']));
        expect(await b.run((g) => SkateChat.ownerOf(g), gid)).toBe(A.pk);
        // Cal types it by hand: small letters, no dashes, an O for the 0
        expect(await join(c, code.code.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o'))).toEqual({ groupId: gid });
        // nobody asked a relay for what that key signed. (Its id may be named: among all the others, by whoever catches up)
        expect(w.asked()).not.toContain(box.pubkey);
        await expect.poll(() => o.page.evaluate((g) => SkateChat.getState().groups[g].messages.map(m => m.text).sort(), gid), { timeout: 20000 }).toEqual(['Ann created the group', 'Ben joined the group', 'Cal joined the group', 'Old joined the group', 'seven on Sunday']);
        expect(o.errors).toEqual([]);

        // good for one: the second finds nothing, and our relay no longer has it
        const D = person('Dee'), E = person('Eve'), d = await device(browser, w, D), e = await device(browser, w, E);
        const once = await a.run((g) => SkateChat.createInviteCode(g, { days: 7, once: true }), gid);
        expect(await a.run((g) => SkateChat.listInviteCodes(g).map(x => [x.code, x.once]), gid)).toEqual([[code.code, false], [once.code, true]]);
        // (the relay deletes the box a moment after it is used: whoever comes after that finds nothing)
        const boxOf = (code) => a.run(([g, x]) => SkateChat.getState().groups[g].codes.find(c => c.code === x).box, [gid, code]);
        const onceBox = await boxOf(once.code);
        expect(w.has(onceBox)).toBe(true);
        expect(await join(d, `c=${once.code}`)).toEqual({ groupId: gid });
        await expect.poll(() => w.has(onceBox), { timeout: 20000 }).toBe(false);
        expect(await join(e, `c=${once.code}`)).toEqual(ENDED);
        // ended early
        const early = await a.run((g) => SkateChat.createInviteCode(g), gid);
        expect(await a.run(([g, x]) => SkateChat.revokeInviteCode(g, x), [gid, early.code])).toBe(true);
        expect(await a.run((g) => SkateChat.listInviteCodes(g).map(x => x.code), gid)).not.toContain(early.code);
        const earlyBox = await boxOf(early.code);
        await expect.poll(() => w.has(earlyBox), { timeout: 20000 }).toBe(false);
        expect(await join(e, `c=${early.code}`)).toEqual(ENDED);
        // past its day: also where a relay keeps the box all the same
        await at(NOW + DAY + 60000, e, a);
        expect(await join(e, `c=${code.code}`)).toEqual(ENDED);
        expect(await a.run((g) => SkateChat.listInviteCodes(g).map(x => x.code), gid)).toEqual([once.code]);
        // not a code at all, and a wrong one
        expect(await e.run(() => [SkateChat.parseInviteHash('c=HELLO'), SkateChat.parseInviteHash('hello there you')])).toEqual([null, null]);
        expect(await join(e, 'c=0000-0000-0000')).toEqual(ENDED);
        expect(await groups(e)).toEqual([]);
        // no connection is not "ended"
        for (const url of [OWN, ...PUBLIC]) { w.down.push(url); w.drop(url); }
        await expect.poll(() => e.run(() => SkateNostr.connectedCount())).toBe(0);
        expect(await join(e, `c=${once.code}`)).toEqual({ error: 'No connection right now. Try again when you are online.' });
        for (const x of [a, b, c, d, e]) await x.app.noErrors();
    });

    test('two tabs of one browser have the same codes: one made in either is on both lists, and one ended in either is off both and stays off, whichever tab saves last', async ({ browser }) => {
        const w = world(), A = person('Ann'), a = await device(browser, w, A);
        const gid = await a.run(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        const two = await T.secondTab(a.context), tabs = [a.page, two.page];
        const list = (page) => page.evaluate((g) => SkateChat.listInviteCodes(g).map(c => c.code).sort(), gid);
        const both = async (codes) => { for (const page of tabs) await expect.poll(() => list(page), { timeout: 15000 }).toEqual([...codes].sort()); };
        await expect.poll(() => two.page.evaluate((g) => !!SkateChat.getState().groups[g], gid), { timeout: 15000 }).toBe(true);
        const make = (page) => page.evaluate((g) => SkateChat.createInviteCode(g).then(c => c.code), gid);
        // (one after the other and in the same breath)
        const first = await make(a.page), [x, y] = await Promise.all(tabs.map(make));
        await both([first, x, y]);
        expect(await two.page.evaluate(([g, c]) => SkateChat.revokeInviteCode(g, c), [gid, first])).toBe(true);
        await both([x, y]);
        // each tab saves again for a reason of its own: what was ended does not come back
        for (const page of tabs) { await page.evaluate((g) => SkateChat.setNotif('group', g, 'none'), gid).catch(() => {}); await page.evaluate(() => SkateChat.openRoom({ words: `room ${Math.random()}` })); await page.waitForTimeout(700); }
        await both([x, y]);
        await a.page.reload(); await a.up();
        await both([x, y]);
        expect(two.errors).toEqual([]);
        await a.app.noErrors();
    });

    test('moving to a new phone: the old one shows a code, the new one says whose it is and takes it: the same person, their groups and rooms, their friends known; the old one hears it was taken; the code is good once, on our relay alone, and gone from it after', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const gid = await a.run(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        await a.run((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('bring your guards'); }, gid);
        await a.run(() => SkateChat.openRoom({ words: 'Greenwood regulars' }));
        await a.run((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('hi Ben'); }, B.pk);
        const n = await device(browser, w, null);
        const before = w.log.published.length;
        const url = await a.run(async () => { const o = await SkateChat.linkOffer(); window.__taken = 'waiting'; o.taken.then(x => { window.__taken = x; }); window.__offer = o; return o.url; });
        const parts = w.log.published.slice(before).filter(x => x.ev.kind === 1059);
        expect([parts.length > 0, parts.every(x => x.url === OWN), new Set(parts.map(x => x.ev.pubkey)).size === parts.length, parts.every(x => x.ev.tags.some(t => t[0] === 'expiration'))]).toEqual([true, true, true, true]);
        const inv = await n.run((h) => SkateChat.parseInviteHash(h), new URL(url).hash);
        expect(inv.mode).toBe('link');
        expect(await n.run((i) => SkateChat.linkPeek(i), inv)).toEqual({ name: 'Ann', groups: ['Rink crew'], same: false, mine: false });
        expect(await a.run(() => window.__taken)).toBe('waiting');
        expect((await n.run(() => SkateChat.linkApply())).ok).toBe(true);
        await expect.poll(() => a.run(() => window.__taken), { timeout: 20000 }).toBe(true);
        await n.page.reload(); await n.up();
        expect(await n.run(() => [SkateChat.getState().myPublicKey, SkateChat.getState().myName])).toEqual([A.pk, 'Ann']);
        expect([await groups(n), (await rooms(n)).includes('Greenwood regulars')]).toEqual([['Rink crew'], true]);
        await expect.poll(() => texts(n, gid), { timeout: 20000 }).toEqual(expect.arrayContaining(['bring your guards']));
        await expect.poll(() => n.run((pk) => (SkateChat.getState().dmThreads[pk] || { messages: [] }).messages.map(m => m.text), B.pk), { timeout: 20000 }).toEqual(['hi Ben']);
        expect(await n.run((pk) => SkateChat.isRequest(pk), B.pk)).toBe(false);
        // used up: our relay has none of it any more, and a second phone is told so
        await expect.poll(() => parts.filter(x => w.has(x.ev.id)).length, { timeout: 15000 }).toBe(0);
        const late = await device(browser, w, null, 'another phone');
        const used = { error: 'This code has ended or was already used. Show a new one on the other device.' };
        const peek = (d, i) => d.run(async (x) => { try { return await SkateChat.linkPeek(x); } catch (e) { return { error: e.message }; } }, i);
        expect(await peek(late, inv)).toEqual(used);
        // put away on the old phone before anyone took it: the same
        const second = await a.run(async () => { const o = await SkateChat.linkOffer(); const u = o.url; o.cancel(); return [u, await o.taken]; });
        expect(second[1]).toBe(false);
        await expect.poll(() => peek(late, { mode: 'link', text: second[0].split('#link=')[1] }), { timeout: 20000 }).toEqual(used);
        for (const d of [a, n, late]) await d.app.noErrors();
    });

    test('a person\'s devices keep in step: a group joined, made or left on one is so on the other, with no line, no notice and nothing to read; the newest word counts whatever comes first; v3.56 with the same key drops the notes', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const one = await device(browser, w, A, 'Ann 1'), two = await device(browser, w, A, 'Ann 2'), b = await device(browser, w, B), old = await oldDevice(browser, w, A);
        contexts.push(old.context);
        await two.run(() => { window.__said = []; const t = SkateUI.toast; SkateUI.toast = (...x) => { window.__said.push(x[0]); return t(...x); }; });
        let clock = NOW;
        const step = async () => { clock += 3000; await at(clock, one, two, b); };
        const crew = await b.run(async () => { const g = await SkateChat.createGroup({ name: 'Ben\'s crew' }); return { id: g.groupId, url: SkateChat.getInviteInfo(g.groupId).url }; });
        await step();
        expect(await join(one, new URL(crew.url).hash.slice(1))).toEqual({ groupId: crew.id });
        await step();
        const own = await one.run(async () => (await SkateChat.createGroup({ name: 'My own' })).groupId);
        await expect.poll(() => groups(two), { timeout: 20000 }).toEqual(['Ben\'s crew', 'My own']);
        expect(await two.run((g) => SkateChat.ownerOf(g), own)).toBe(A.pk);
        // it reads and writes there as if it had joined itself, and Ben has seen Ann join once
        await b.run((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('hi both of you'); }, crew.id);
        await expect.poll(() => texts(two, crew.id), { timeout: 20000 }).toEqual(expect.arrayContaining(['hi both of you']));
        expect((await texts(b, crew.id)).filter(t => t === 'Ann joined the group')).toHaveLength(1);
        // rooms: a main one left, one made from a name joined
        await step();
        await one.run(() => { const s = SkateChat.getState(); SkateChat.leaveGroup(Object.values(s.groups).find(g => g.name === 'Figure Skating').id); SkateChat.openRoom({ key: 'rink|greenwood', name: 'Greenwood', emoji: '⛸️', ttl: 86400 }); });
        await expect.poll(async () => { const r = await rooms(two); return [r.includes('Figure Skating'), r.includes('Greenwood')]; }, { timeout: 20000 }).toEqual([false, true]);
        // left on one: left on the other
        await step();
        await one.run((g) => SkateChat.leaveGroup(g), crew.id);
        await expect.poll(() => groups(two), { timeout: 20000 }).toEqual(['My own']);
        expect(await two.run(() => window.__said)).toEqual([]);
        expect(await two.run(() => Object.values(SkateChat.getState().dmThreads).length)).toBe(0);
        // joined again: the leave does not come back over it, on a third device that reads all of it at once, the newest first
        await step();
        expect(await join(one, new URL(crew.url).hash.slice(1))).toEqual({ groupId: crew.id });
        await expect.poll(() => groups(two), { timeout: 20000 }).toEqual(['Ben\'s crew', 'My own']);
        const three = await device(browser, w, A, 'Ann 3');
        await at(clock + 1000, three);
        await expect.poll(() => groups(three), { timeout: 20000 }).toEqual(['Ben\'s crew', 'My own']);
        // the old version, on a phone with the same key: nothing of it, and no error
        expect(await old.page.evaluate(() => [Object.keys(SkateChat.getState().privateGroups).length, Object.keys(SkateChat.getState().dmThreads).length, window.__toasts.length])).toEqual([0, 0, 0]);
        expect(old.errors).toEqual([]);
        for (const d of [one, two, three, b]) await d.app.noErrors();
    });

    test('a room made from a name: the same words are the same room, however they are typed; what is said in one with a timer ends with it, also from someone whose app says no end; a person\'s own link; drafts and hidden groups are kept', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const ga = await a.run(() => SkateChat.openRoom({ words: 'Colonel Sam  Smith, trail!' }).groupId), gb = await b.run(() => SkateChat.openRoom({ words: 'colonel sam smith TRAIL' }).groupId);
        expect(ga).toBe(gb);
        expect(await b.run((w2) => { try { SkateChat.openRoom({ words: w2 }); return ''; } catch (e) { return e.message; } }, 'a!')).toBe('Use at least three letters.');
        await a.run(() => SkateChat.sendMessage('is it lit tonight?'));
        await expect.poll(() => texts(b, gb), { timeout: 20000 }).toEqual(['is it lit tonight?']);
        // one with a timer of a day: on both, on the box, and for a message that says nothing of an end
        const rink = { key: 'rink|greenwood', name: 'Greenwood', emoji: '⛸️', ttl: 86400 };
        const ra = await a.run((r) => SkateChat.openRoom(r).groupId, rink), rb = await b.run((r) => SkateChat.openRoom(r).groupId, rink);
        expect(ra).toBe(rb);
        await a.run(() => SkateChat.sendMessage('ice is good'));
        const boxes = await a.run((g) => SkateChat.getState().groups[g].messages.find(m => m.text === 'ice is good').w.ids.map(x => x[1]), ra);
        expect([boxes.length, w.log.published.filter(x => boxes.includes(x.ev.id)).every(x => x.ev.tags.some(t => t[0] === 'expiration'))]).toEqual([1, true]);
        await expect.poll(() => b.run((g) => SkateChat.getState().groups[g].messages.map(m => [m.text, m.exp]), rb), { timeout: 20000 }).toEqual([['ice is good', NOW + DAY]]);
        T.post(w, B, ra, await a.run((g) => SkateChat.getState().groups[g].secret, ra), { type: 'chat', text: 'no end from me' }, Math.floor(NOW / 1000) - 60);
        await expect.poll(() => a.run((g) => SkateChat.getState().groups[g].messages.filter(m => m.text === 'no end from me').map(m => m.exp), ra), { timeout: 20000 }).toEqual([NOW - 60000 + DAY]);
        await at(NOW + DAY + 5000, a);
        await a.run(() => SkateChat._purge());
        expect(await texts(a, ra)).toEqual([]);
        expect((await texts(a, ga))).toEqual(['is it lit tonight?']);
        // a person's own link says who, and never leads to oneself
        const mine = await a.run(() => SkateChat.getMyLink());
        expect(await b.run((u) => SkateChat.parseInviteHash(new URL(u).hash.slice(1)), mine)).toEqual({ mode: 'user', pk: A.pk, name: 'Ann' });
        expect(await a.run((u) => SkateChat.parseInviteHash(new URL(u).hash.slice(1)), mine)).toBe(null);
        // begun and not sent: there after the page is loaded again, and gone from the device once it is sent
        await a.run(([g, pk]) => { SkateChat.setDraft('group', g, 'half a tho'); SkateChat.setDraft('dm', pk, 'dear Ben'); }, [ga, B.pk]);
        await a.page.waitForTimeout(700);
        await a.page.reload(); await a.up();
        expect(await a.run(([g, pk]) => [SkateChat.getDraft('group', g), SkateChat.getDraft('dm', pk)], [ga, B.pk])).toEqual(['half a tho', 'dear Ben']);
        await a.run(([g, pk]) => { SkateChat.setDraft('group', g, ''); SkateChat.setDraft('dm', pk, ''); }, [ga, B.pk]);
        expect(await a.run(() => localStorage.getItem('skate_chat_v8_drafts'))).toBe(null);
        // hidden, by name, and shown again
        await a.run(() => { SkateChat.hideListing('abcdef012345', 'Loud group'); SkateChat.hideListing('abcdef012346'); });
        expect(await a.run(() => SkateChat.getHiddenListings())).toEqual([{ gid: 'abcdef012346', name: null }, { gid: 'abcdef012345', name: 'Loud group' }]);
        await a.run(() => SkateChat.unhideListing('abcdef012345'));
        expect(await a.run(() => SkateChat.getHiddenListings().length)).toBe(1);
        for (const d of [a, b]) await d.app.noErrors();
    });
});
