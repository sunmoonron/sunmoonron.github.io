// An app that has not updated must keep talking to one that has, both ways. One browser runs the chat engine exactly
// as v3.56 shipped it (old-stack.js: the frozen files, in a bare page), another runs the app as it is now, and they
// talk through the relay world: private messages, reactions, replies, edits, unsends, stickers, photos, groups made
// and joined from links, renames, disappearing timers, pins, polls, "I'm going", invites, removals and the main rooms.
// Everything is done through the engine's own calls (SkateChat.*), so a redesign of the screens cannot hide a break
// in what travels. If a test here fails, a phone still on the old version has stopped understanding a new one.
const crypto = require('crypto');
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N, OWN, PUBLIC, BULK, powBits } = require('./relay-world');
const { oldDevice } = require('./old-stack');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };

test.describe('old and new apps talk', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(180000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    /** The app as it is now, on a device of its own. */
    async function newDevice(browser, w, who) {
        const context = await browser.newContext();
        const page = await context.newPage();
        const app = await prepare(page, context, { settings: { showChats: true } });
        await w.attach(context, who.name);
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
        return { context, page, app, errors: app.errors };
    }
    const OLD = async (browser, w, who) => { const d = await oldDevice(browser, w, who); contexts.push(d.context); return d; };
    const NEW = async (browser, w, who) => { const d = await newDevice(browser, w, who); contexts.push(d.context); return d; };
    /** Both ways round: who is on the old version, who on the new. */
    const WAYS = [['the first on v3.56, the second on the new app', OLD, NEW], ['the first on the new app, the second on v3.56', NEW, OLD]];

    // every act gets a time of its own, the same on every device (the clocks stand still otherwise)
    let clock;
    test.beforeEach(() => { clock = new Date(NOW_ISO).getTime(); });
    const step = async (...ds) => { clock += 2000; for (const d of ds) await d.page.clock.setFixedTime(new Date(clock)); };

    const dm = (d, pk) => d.page.evaluate((p) => ((SkateChat.getState().dmThreads[p] || {}).messages || []).map(m => ({
        id: m.id, text: m.text, mine: !!m.mine, type: m.type, deleted: !!m.deleted, edited: !!m.edited, reacts: m.reacts || null, re: m.re || null,
        sticker: m.sticker || null, photo: !!(m.data && m.data.src), local: !!m.localId, exp: m.exp || 0 })), pk);
    const grp = (d, gid) => d.page.evaluate((g) => ((SkateChat.getState().groups[g] || {}).messages || []).map(m => ({
        id: m.id, text: m.text, mine: !!m.mine, type: m.type, system: !!m.system, deleted: !!m.deleted, from: m.fromPubkey || null, reacts: m.reacts || null,
        votes: m.votes || null, goingAt: m.goingAt || null, sticker: m.sticker || null, photo: !!(m.data && m.data.src), local: !!m.localId, exp: m.exp || 0 })), gid);
    const texts = async (list) => (await list).filter(m => !m.system).map(m => (m.deleted ? '[unsent]' : m.type === 'image' ? '[photo]' : m.text));
    const say = (d, gid, text, extra = null) => d.page.evaluate(([g, t, x]) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage(t, null, x); }, [gid, text, extra]);
    const write = (d, pk, text, re = null, extra = null) => d.page.evaluate(([p, t, r, x]) => { SkateChat.startDm(p); return SkateChat.sendDm(t, r, x); }, [pk, text, re, extra]);
    /** a small real picture, made in the page */
    const picture = (d) => d.page.evaluate(() => {
        const c = document.createElement('canvas'); c.width = 320; c.height = 200;
        const x = c.getContext('2d'); x.fillStyle = '#9fd3ff'; x.fillRect(0, 0, 320, 200); x.fillStyle = '#ffffff'; x.fillRect(40, 120, 240, 40);
        return c.toDataURL('image/jpeg', 0.8);
    });
    /** a writes to b for the first time; b accepts (a first message waits in Pending) */
    async function befriend(a, b, A, B) {
        await step(a, b);
        expect(await write(a, B.pk, `hello from ${A.name}`)).toBe(true);
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.isRequest(pk), A.pk), { timeout: 20000 }).toBe(true);
        await b.page.evaluate((pk) => SkateChat.acceptRequest(pk), A.pk);
    }
    const quiet = (...ds) => { for (const d of ds) expect(d.errors, 'console or page errors').toEqual([]); };

    for (const [way, first, second] of WAYS) {
        test(`private messages, ${way}: a first message waits in Pending, then messages, a reaction, a reply to two, an edit, an unsend and a sticker all arrive, under the same ids on both sides`, async ({ browser }) => {
            const w = world();
            const A = person('Ann'), B = person('Ben');
            const a = await first(browser, w, A), b = await second(browser, w, B);
            await befriend(a, b, A, B);
            await step(a, b);
            expect(await write(b, A.pk, 'hi Ann, Saturday at 7?')).toBe(true);
            await expect.poll(() => texts(dm(a, B.pk)), { timeout: 20000 }).toEqual(['hello from Ann', 'hi Ann, Saturday at 7?']);
            await expect.poll(() => texts(dm(b, A.pk)), { timeout: 20000 }).toEqual(['hello from Ann', 'hi Ann, Saturday at 7?']);
            const [ta, tb] = [await dm(a, B.pk), await dm(b, A.pk)];
            expect(ta.map(m => m.id)).toEqual(tb.map(m => m.id));
            expect(ta.map(m => m.mine)).toEqual([true, false]);
            const [hello, sat] = ta.map(m => m.id);
            // a reaction from Ann on Ben's message
            await step(a, b);
            expect(await a.page.evaluate(([pk, id]) => SkateChat.react('dm', pk, id, '👍'), [B.pk, sat])).toBe(true);
            await expect.poll(async () => (await dm(b, A.pk)).find(m => m.id === sat).reacts, { timeout: 20000 }).toEqual({ '👍': [A.pk] });
            // Ben answers both messages with one
            await step(a, b);
            expect(await write(b, A.pk, 'answering both', [hello, sat])).toBe(true);
            await expect.poll(async () => ((await dm(a, B.pk)).find(m => m.text === 'answering both') || {}).re, { timeout: 20000 }).toEqual([hello, sat]);
            // Ben changes his mind about the time
            await step(a, b);
            expect(await b.page.evaluate(([pk, id]) => SkateChat.editMessage('dm', pk, id, 'hi Ann, Saturday at 8?'), [A.pk, sat])).toBe(true);
            await expect.poll(async () => { const m = (await dm(a, B.pk)).find(x => x.id === sat); return [m.text, m.edited]; }, { timeout: 20000 }).toEqual(['hi Ann, Saturday at 8?', true]);
            // Ann takes her hello back, for both
            await step(a, b);
            expect(await a.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, hello])).toBe(true);
            await expect.poll(async () => (await dm(b, A.pk)).find(x => x.id === hello).deleted, { timeout: 20000 }).toBe(true);
            // a sticker: its name travels with its words
            await step(a, b);
            await write(a, B.pk, '[LOL]', null, { sticker: 'lol' });
            await expect.poll(async () => (await dm(b, A.pk)).some(m => m.sticker === 'lol' && m.text === '[LOL]'), { timeout: 20000 }).toBe(true);
            await expect.poll(() => texts(dm(a, B.pk)), { timeout: 20000 }).toEqual(['[unsent]', 'hi Ann, Saturday at 8?', 'answering both', '[LOL]']);
            await expect.poll(() => texts(dm(b, A.pk)), { timeout: 20000 }).toEqual(['[unsent]', 'hi Ann, Saturday at 8?', 'answering both', '[LOL]']);
            quiet(a, b);
        });

        test(`photos, ${way}: one each way in a private conversation, the same message on both sides`, async ({ browser }) => {
            const w = world();
            const A = person('Ann'), B = person('Ben');
            const a = await first(browser, w, A), b = await second(browser, w, B);
            await befriend(a, b, A, B);
            await step(a, b);
            expect(await a.page.evaluate(([pk, url]) => SkateChat.sendDmImage(pk, url), [B.pk, await picture(a)])).toBe(true);
            await expect.poll(async () => (await dm(b, A.pk)).filter(m => m.type === 'image' && m.photo).length, { timeout: 30000 }).toBe(1);
            await step(a, b);
            expect(await b.page.evaluate(([pk, url]) => SkateChat.sendDmImage(pk, url), [A.pk, await picture(b)])).toBe(true);
            await expect.poll(async () => (await dm(a, B.pk)).filter(m => m.type === 'image' && m.photo).length, { timeout: 30000 }).toBe(2);
            await expect.poll(async () => (await dm(b, A.pk)).filter(m => m.type === 'image' && m.photo && !m.local).length, { timeout: 30000 }).toBe(2);
            const ids = async (d, pk) => (await dm(d, pk)).filter(m => m.type === 'image').map(m => m.id);
            expect(await ids(a, B.pk)).toEqual(await ids(b, A.pk));
            quiet(a, b);
        });

        test(`a group, ${way}: made by the first, joined by the second from its link; both read each other; a rename, a timer, a pin, a poll with votes, a photo, a shared session with "I'm going", and leaving all arrive`, async ({ browser }) => {
            const w = world();
            const A = person('Ann'), B = person('Ben');
            const a = await first(browser, w, A), b = await second(browser, w, B);
            await step(a, b);
            const { gid, url } = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { gid: r.groupId, url: r.invite.url }; });
            expect(url).toContain('#i=');
            await step(a, b);
            await b.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, url);
            const lines = async (d) => (await grp(d, gid)).filter(m => m.system).map(m => m.text).sort();
            await expect.poll(() => lines(a), { timeout: 30000 }).toEqual(['Ann created the group', 'Ben joined the group']);
            await expect.poll(() => lines(b), { timeout: 30000 }).toEqual(['Ann created the group', 'Ben joined the group']);
            // the maker is known on both sides (only the maker may remove people)
            expect(await a.page.evaluate((g) => SkateChat.ownerOf(g), gid)).toBe(A.pk);
            expect(await b.page.evaluate((g) => SkateChat.ownerOf(g), gid)).toBe(A.pk);
            await step(a, b);
            expect(await say(a, gid, 'who is in for Saturday?')).toBe(true);
            await step(a, b);
            expect(await say(b, gid, 'me!')).toBe(true);
            await expect.poll(() => texts(grp(a, gid)), { timeout: 20000 }).toEqual(['who is in for Saturday?', 'me!']);
            await expect.poll(() => texts(grp(b, gid)), { timeout: 20000 }).toEqual(['who is in for Saturday?', 'me!']);
            expect((await grp(a, gid)).filter(m => !m.system).map(m => m.id)).toEqual((await grp(b, gid)).filter(m => !m.system).map(m => m.id));
            // a new name, from the second
            await step(a, b);
            expect(await b.page.evaluate((g) => SkateChat.renameGroup(g, 'Saturday crew'), gid)).toBe(true);
            await expect.poll(() => a.page.evaluate((g) => SkateChat.getState().groups[g].name, gid), { timeout: 20000 }).toBe('Saturday crew');
            // messages that disappear after a day, set by the first; what is said next carries its end
            await step(a, b);
            expect(await a.page.evaluate((g) => SkateChat.setDisappearing('group', g, 86400), gid)).toBe(true);
            await expect.poll(() => b.page.evaluate((g) => SkateChat.ttlOf('group', g), gid), { timeout: 20000 }).toBe(86400);
            await step(a, b);
            expect(await say(b, gid, 'this one will go')).toBe(true);
            await expect.poll(async () => ((await grp(a, gid)).find(m => m.text === 'this one will go') || {}).exp > 0, { timeout: 20000 }).toBe(true);
            await step(a, b);
            expect(await b.page.evaluate((g) => SkateChat.setDisappearing('group', g, 0), gid)).toBe(true);
            await expect.poll(() => a.page.evaluate((g) => SkateChat.ttlOf('group', g), gid), { timeout: 20000 }).toBe(0);
            // a pin, by the first
            const keep = (await grp(a, gid)).find(m => m.text === 'who is in for Saturday?').id;
            await step(a, b);
            expect(await a.page.evaluate(([g, id]) => SkateChat.pin('group', g, id, 0), [gid, keep])).toBe(true);
            await expect.poll(() => b.page.evaluate((g) => (SkateChat.pinOf('group', g) || {}).to || null, gid), { timeout: 20000 }).toBe(keep);
            // a poll by the second, a vote each
            await step(a, b);
            expect(await b.page.evaluate((g) => SkateChat.sendPoll('group', g, 'Which rink?', ['Greenwood', 'Harbourfront'], false), gid)).toBe(true);
            const pollOf = async (d) => (await grp(d, gid)).find(m => m.type === 'poll' && !m.local);
            await expect.poll(async () => !!(await pollOf(a)), { timeout: 20000 }).toBe(true);
            const pid = (await pollOf(a)).id;
            expect((await pollOf(b)).id).toBe(pid);
            await step(a, b);
            expect(await a.page.evaluate(([g, id]) => SkateChat.vote('group', g, id, [1]), [gid, pid])).toBe(true);
            await step(a, b);
            expect(await b.page.evaluate(([g, id]) => SkateChat.vote('group', g, id, [0]), [gid, pid])).toBe(true);
            const picks = async (d) => { const v = (await pollOf(d)).votes || {}; return [v[A.pk] && v[A.pk].picks, v[B.pk] && v[B.pk].picks]; };
            await expect.poll(() => picks(a), { timeout: 20000 }).toEqual([[1], [0]]);
            await expect.poll(() => picks(b), { timeout: 20000 }).toEqual([[1], [0]]);
            // a photo in the group, from the first
            await step(a, b);
            expect(await a.page.evaluate(([g, u]) => SkateChat.sendGroupImage(g, u), [gid, await picture(a)])).toBe(true);
            await expect.poll(async () => (await grp(b, gid)).filter(m => m.type === 'image' && m.photo).length, { timeout: 30000 }).toBe(1);
            // a session shared by the second; the first is going, from 3 to 4
            await step(a, b);
            const session = { Activity: 'Leisure Skate', LocationName: 'Alpha Arena', 'Start Date': '2026-10-24', 'Start Time': '15:00', 'End Time': '16:30' };
            expect(await b.page.evaluate(([g, p]) => SkateChat.shareProgram(p, { kind: 'group', id: g, name: 'Saturday crew' }), [gid, session])).toBe(true);
            const shareOf = async (d) => (await grp(d, gid)).find(m => m.type === 'share' && !m.local);
            await expect.poll(async () => !!(await shareOf(a)), { timeout: 20000 }).toBe(true);
            const sid = (await shareOf(a)).id;
            await step(a, b);
            expect(await a.page.evaluate(([g, id]) => SkateChat.setGoing('group', g, id, true, [900, 960]), [gid, sid])).toBe(true);
            await expect.poll(async () => (((await shareOf(b)).goingAt || {})[A.pk] || {}).at, { timeout: 20000 }).toEqual([900, 960]);
            // the second leaves
            await step(a, b);
            await b.page.evaluate((g) => SkateChat.leaveGroup(g), gid);
            await expect.poll(async () => (await grp(a, gid)).filter(m => m.system).map(m => m.text), { timeout: 20000 }).toContain('Ben left the group');
            quiet(a, b);
        });

        test(`an invite sent as a message, ${way}: it waits in the other's Pending and joins them when they say yes`, async ({ browser }) => {
            const w = world();
            const A = person('Ann'), B = person('Ben');
            const a = await first(browser, w, A), b = await second(browser, w, B);
            await step(a, b);
            const gid = await a.page.evaluate(async () => (await SkateChat.createGroup({ name: 'Shinny at six' })).groupId);
            await step(a, b);
            expect(await a.page.evaluate(([g, pk]) => SkateChat.sendInvites(g, [pk]), [gid, B.pk])).toBe(1);
            await expect.poll(() => b.page.evaluate(() => SkateChat.getRequests().invites.map(i => [i.name, i.fromName])), { timeout: 20000 }).toEqual([['Shinny at six', 'Ann']]);
            await step(a, b);
            await b.page.evaluate((g) => SkateChat.acceptGroupInvite(g), gid);
            await expect.poll(async () => (await grp(a, gid)).filter(m => m.system).map(m => m.text), { timeout: 30000 }).toContain('Ben joined the group');
            await step(a, b);
            expect(await say(b, gid, 'thanks for the invite')).toBe(true);
            await expect.poll(() => texts(grp(a, gid)), { timeout: 20000 }).toEqual(['thanks for the invite']);
            quiet(a, b);
        });

        test(`a main room, ${way}: both read each other in General, with a reaction and a sticker`, async ({ browser }) => {
            const w = world();
            const A = person('Ann'), B = person('Ben');
            const a = await first(browser, w, A), b = await second(browser, w, B);
            const gen = await a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
            expect(await b.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id)).toBe(gen);
            await step(a, b);
            expect(await say(a, gen, 'is the ice good at Greenwood today?')).toBe(true);
            await step(a, b);
            expect(await say(b, gen, 'freshly flooded an hour ago')).toBe(true);
            await expect.poll(() => texts(grp(a, gen)), { timeout: 20000 }).toEqual(['is the ice good at Greenwood today?', 'freshly flooded an hour ago']);
            await expect.poll(() => texts(grp(b, gen)), { timeout: 20000 }).toEqual(['is the ice good at Greenwood today?', 'freshly flooded an hour ago']);
            const answer = (await grp(a, gen)).find(m => m.text === 'freshly flooded an hour ago').id;
            await step(a, b);
            expect(await a.page.evaluate(([g, id]) => SkateChat.react('group', g, id, '🙏'), [gen, answer])).toBe(true);
            await expect.poll(async () => (await grp(b, gen)).find(m => m.id === answer).reacts, { timeout: 20000 }).toEqual({ '🙏': [A.pk] });
            await step(a, b);
            await say(b, gen, '[LOL]', { sticker: 'lol' });
            await expect.poll(async () => (await grp(a, gen)).some(m => m.sticker === 'lol' && m.text === '[LOL]' && m.from === B.pk), { timeout: 20000 }).toBe(true);
            quiet(a, b);
        });
    }

    // v4.0: nothing new travels here. What changed is what the new app keeps of a stranger's photo before the person has
    // said yes (nothing but that there is one), and that it holds a photo to the limits every app has always sent within.
    test('a first photo between strangers: from v3.56 the new app keeps no pixels until the person accepts, then shows it whole under the same id; from the new app, v3.56 is as it always was', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal'), D = person('Dee');
        const a = await OLD(browser, w, A), b = await NEW(browser, w, B);
        await step(a, b);
        expect(await a.page.evaluate(([pk, url]) => SkateChat.sendDmImage(pk, url), [B.pk, await picture(a)])).toBe(true);
        const seen = async (d, pk) => (await dm(d, pk)).map(m => [m.type, m.photo]);
        await expect.poll(() => seen(b, A.pk), { timeout: 30000 }).toEqual([['image', false]]);
        expect(await b.page.evaluate((pk) => SkateChat.isRequest(pk), A.pk)).toBe(true);
        await b.page.evaluate((pk) => SkateChat.acceptRequest(pk), A.pk);
        await expect.poll(() => seen(b, A.pk), { timeout: 30000 }).toEqual([['image', true]]);
        await expect.poll(async () => (await dm(a, B.pk)).filter(m => m.type === 'image' && !m.local).length, { timeout: 30000 }).toBe(1);
        expect((await dm(b, A.pk))[0].id).toBe((await dm(a, B.pk))[0].id);
        // the other way round
        const c = await NEW(browser, w, C), d = await OLD(browser, w, D);
        await step(a, b, c, d);
        expect(await c.page.evaluate(([pk, url]) => SkateChat.sendDmImage(pk, url), [D.pk, await picture(c)])).toBe(true);
        await expect.poll(() => seen(d, C.pk), { timeout: 30000 }).toEqual([['image', true]]);
        expect(await d.page.evaluate((pk) => SkateChat.isRequest(pk), C.pk)).toBe(true);
        quiet(a, b, c, d);
    });

    // v4.0 (track C, stage C2). What is new on the wire: every message carries a name of its own that stays the same
    // however often it is sent (cid), and an invite carries the group's timer. An app on v3.56 passes over both. What
    // is new off the wire: a timer the new app was never told of is taken from what arrives (an old app's messages
    // carry their end as they always did), and a backup says more of each group and names whom its owner talks to.
    for (const [way, first, second] of WAYS) {
        test(`what v4.0 adds, ${way}: a message reads as ever on both sides; invited to a group whose timer was set long ago, the one who joins is told nothing odd, and the new app sends under the timer as soon as it knows it; a backup made by either is read by the other`, async ({ browser }) => {
            const w = world();
            const A = person('Ann'), B = person('Ben'), C = person('Cal'), D = person('Dee');
            const a = await first(browser, w, A), b = await second(browser, w, B);
            await befriend(a, b, A, B);
            await step(a, b);
            expect(await write(b, A.pk, 'hi Ann')).toBe(true);
            await expect.poll(() => texts(dm(a, B.pk)), { timeout: 20000 }).toEqual(['hello from Ann', 'hi Ann']);
            await expect.poll(() => texts(dm(b, A.pk)), { timeout: 20000 }).toEqual(['hello from Ann', 'hi Ann']);
            expect((await dm(a, B.pk)).map(m => m.id)).toEqual((await dm(b, A.pk)).map(m => m.id));
            // the name a message was sent under is kept where both the sender and the reader are the new app, and nowhere else
            const named = (d, pk) => d.page.evaluate((p) => SkateChat.getState().dmThreads[p].messages.map(m => typeof m.cid === 'string'), pk);
            expect(await named(a, B.pk)).toEqual([!a.old, false]);
            expect(await named(b, A.pk)).toEqual([false, !b.old]);

            // a group with a timer of an hour, set so long ago that the message which set it is no longer on any relay
            await step(a, b);
            const gid = await a.page.evaluate(async () => (await SkateChat.createGroup({ name: 'Quiet hour' })).groupId);
            await step(a, b);
            expect(await a.page.evaluate((g) => SkateChat.setDisappearing('group', g, 3600), gid)).toBe(true);
            for (const st of w.stores.values()) for (const [id, ev] of [...st]) if (ev.kind === 1059) st.delete(id);
            await step(a, b);
            expect(await a.page.evaluate(([g, pk]) => SkateChat.sendInvites(g, [pk]), [gid, B.pk])).toBe(1);
            await expect.poll(() => b.page.evaluate(() => SkateChat.getRequests().invites.map(i => i.name)), { timeout: 20000 }).toEqual(['Quiet hour']);
            await step(a, b);
            await b.page.evaluate((g) => SkateChat.acceptGroupInvite(g), gid);
            await expect.poll(async () => (await grp(a, gid)).filter(m => m.system).map(m => m.text), { timeout: 30000 }).toContain('Ben joined the group');
            const timer = (d) => d.page.evaluate((g) => SkateChat.ttlOf('group', g), gid);
            // (an invite from the new app says the timer; an app on v3.56 neither says it nor hears it)
            expect([await timer(a), await timer(b)]).toEqual([3600, 0]);
            await step(a, b);
            expect(await say(a, gid, 'welcome')).toBe(true);
            await expect.poll(async () => ((await grp(b, gid)).find(m => m.text === 'welcome') || {}).exp > 0, { timeout: 20000 }).toBe(true);
            // the new app takes the timer from that message; the old one goes on as it always did
            expect(await timer(b)).toBe(b.old ? 0 : 3600);
            await step(a, b);
            expect(await say(b, gid, 'thanks')).toBe(true);
            await expect.poll(async () => { const m = (await grp(a, gid)).find(x => x.text === 'thanks'); return m ? m.exp > 0 : null; }, { timeout: 20000 }).toBe(!b.old);
            expect(await timer(a)).toBe(3600);                          // (a message with no end takes no timer away)

            // a backup from each, read by the other kind of app on a device of its own
            const [n, o] = a.old ? [b, a] : [a, b];
            const fromNew = await n.page.evaluate(() => JSON.stringify(SkateChat.exportBundle()));
            const fromOld = await o.page.evaluate(() => JSON.stringify(SkateChat.exportBundle()));
            expect(JSON.parse(fromNew).groups[gid]).toMatchObject({ name: 'Quiet hour', owner: A.pk, ttl: 3600 });
            expect(JSON.parse(fromNew).contacts.map(x => x.pk)).toEqual([a.old ? A.pk : B.pk]);
            const c = await OLD(browser, w, C), d = await NEW(browser, w, D);
            // (looked at in the same breath: the app on v3.56 goes on saving after an import, which is what v4.0 mended in its own)
            expect(await c.page.evaluate(([text, g]) => {
                const r = SkateChat.importBundle(text), s = JSON.parse(localStorage.getItem('skate_chat_v8')), id = JSON.parse(localStorage.getItem('skate_identity_v1'));
                return [r.ok, s.groups[g].name, /^[0-9a-f]{64}$/.test(s.groups[g].secret), id.pk];
            }, [fromNew, gid])).toEqual([true, 'Quiet hour', true, a.old ? B.pk : A.pk]);
            expect(await d.page.evaluate((text) => SkateChat.importBundle(text), fromOld)).toMatchObject({ ok: true, groups: 1, skipped: 0, contacts: 0 });
            quiet(a, b, c, d);
        });
    }

    // v4.0 (track C, stage C3). Nothing new travels. What changed is what the new app does with what arrives, and with
    // what its own person types: a name is cleaned where it comes in (and its own before it goes out), a line the app
    // writes about someone says the name this device knows them by, a number in a message is a number ("Meet at 455
    // King" was refused), and a main room's own key in a link opens that room. An app on v3.56 reads whatever the new
    // app sends as it always did, and its own ways are its own.
    for (const [way, first, second] of WAYS) {
        test(`names and links, ${way}: a name typed with marks that cannot be seen is clean on the new app, whichever app it came from; a rename says who in the same words on both; "Meet at 455 King" goes out from the new app and reads as ever; a main room's key in a link opens the room on the new app, which says nothing in it`, async ({ browser }) => {
            const w = world();
            const A = person('Ann'), B = person('Ben');
            const a = await first(browser, w, A), b = await second(browser, w, B);
            const [n, o] = a.old ? [b, a] : [a, b];
            // Ann's name, with a character of no width in it and a mark that turns what follows around
            const typed = 'An\u200bn\u202e';
            expect(await a.page.evaluate((name) => SkateChat.setDisplayName(name), typed)).toBe(true);
            /** her name as a device shows it: an app on v3.56 keeps its own person's name as typed, and the new app cleans it, hers or anyone's */
            const ann = (d) => (d.old && a.old ? typed : 'Ann');
            expect(await a.page.evaluate(() => SkateChat.getState().myName)).toBe(ann(a));
            await befriend(a, b, A, B);
            expect(await b.page.evaluate((pk) => SkateChat.getState().dmThreads[pk].name, A.pk)).toBe('Ann');
            // a group made by Ann and joined by Ben from its link
            await step(a, b);
            const { gid, url } = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { gid: r.groupId, url: r.invite.url }; });
            await step(a, b);
            await b.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, url);
            const lines = async (d) => (await grp(d, gid)).filter(m => m.system).map(m => m.text);
            for (const d of [a, b]) await expect.poll(async () => (await lines(d)).sort(), { timeout: 30000 }).toEqual([`${ann(d)} created the group`, 'Ben joined the group'].sort());
            await step(a, b);
            expect(await say(a, gid, 'who is in?')).toBe(true);
            await expect.poll(() => texts(grp(b, gid)), { timeout: 20000 }).toEqual(['who is in?']);
            expect(await b.page.evaluate(([g, pk]) => [SkateChat.getState().groups[g].messages.find(m => m.text === 'who is in?').from, SkateChat.getRoster(g).find(r => r.pubkey === pk).name], [gid, A.pk])).toEqual([ann(b), ann(b)]);
            // Ben gives the group a new name: the line it leaves says who, in the same words on both kinds of app
            await step(a, b);
            expect(await b.page.evaluate((g) => SkateChat.renameGroup(g, 'Saturday crew'), gid)).toBe(true);
            await expect.poll(() => lines(a), { timeout: 20000 }).toContain('Ben renamed the group to “Saturday crew”');
            // a number in a message is a number: the new app sends it, and it reads as ever
            await step(a, b);
            expect(await say(n, gid, 'Meet at 455 King')).toBe(true);
            await expect.poll(async () => (await texts(grp(o, gid))).includes('Meet at 455 King'), { timeout: 20000 }).toBe(true);
            // a link that calls General a private group: the new app opens the room, and says nothing in it
            const general = await n.page.evaluate(() => SkateChat.getState().publicRoomSecrets.general);
            const gen = await n.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
            const crafted = `#i=${general}.${Buffer.from('Secret club').toString('base64url')}.${A.pk}`;
            expect(await n.page.evaluate(async (hash) => { const r = await SkateChat.acceptInvite(SkateChat.parseInviteHash(hash)); const st = SkateChat.getState(); return [r.groupId, !!st.privateGroups[r.groupId], !!st.publicRooms[r.groupId]]; }, crafted)).toEqual([gen, false, true]);
            await step(a, b);
            expect(await say(n, gen, 'still the room')).toBe(true);
            await expect.poll(() => texts(grp(o, gen)), { timeout: 20000 }).toEqual(['still the room']);
            quiet(a, b);
        });
    }

    for (const [who, maker, m1, m2] of [['an app on v3.56', OLD, NEW, NEW], ['the new app', NEW, OLD, NEW]]) {
        test(`removing someone, when the group's maker is ${who}: the others move to the group's new key by themselves, old and new alike, and the one removed is told and reads nothing more`, async ({ browser }) => {
            const w = world();
            const M = person('Mia'), X = person('Xan'), Y = person('Yas');
            const m = await maker(browser, w, M), x = await m1(browser, w, X), y = await m2(browser, w, Y);
            await step(m, x, y);
            const { gid, url } = await m.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { gid: r.groupId, url: r.invite.url }; });
            for (const d of [x, y]) { await step(m, x, y); await d.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, url); }
            await expect.poll(async () => (await grp(m, gid)).filter(l => l.system).map(l => l.text).sort(), { timeout: 30000 }).toEqual(['Mia created the group', 'Xan joined the group', 'Yas joined the group']);
            await step(m, x, y);
            expect(await say(m, gid, 'before')).toBe(true);
            await expect.poll(() => texts(grp(x, gid)), { timeout: 20000 }).toEqual(['before']);
            await expect.poll(() => texts(grp(y, gid)), { timeout: 20000 }).toEqual(['before']);
            await step(m, x, y);
            const moved = await m.page.evaluate(([g, pk]) => SkateChat.removeMembers(g, [pk]), [gid, Y.pk]);
            expect(moved.removed).toBe(1);
            const ngid = moved.groupId;
            expect(ngid).not.toBe(gid);
            // Xan's app moves with the maker (same name, the history carried over); Yas's is closed, with a line saying so
            await expect.poll(() => x.page.evaluate(([o, n]) => { const s = SkateChat.getState().groups; return [!!s[o], !!s[n], s[n] && s[n].name]; }, [gid, ngid]), { timeout: 40000 }).toEqual([false, true, 'Rink crew']);
            expect(await texts(grp(x, ngid))).toEqual(['before']);
            await expect.poll(() => y.page.evaluate((o) => (SkateChat.getState().groups[o] || {}).closed || null, gid), { timeout: 40000 }).toBe('removed');
            expect((await grp(y, gid)).filter(l => l.system).map(l => l.text)).toContain('Mia removed you from the group');
            // what is said after reaches Xan and not Yas
            await step(m, x, y);
            expect(await say(m, ngid, 'after')).toBe(true);
            await expect.poll(() => texts(grp(x, ngid)), { timeout: 20000 }).toEqual(['before', 'after']);
            await step(m, x, y);
            expect(await say(x, ngid, 'still here')).toBe(true);
            await expect.poll(() => texts(grp(m, ngid)), { timeout: 20000 }).toEqual(['before', 'after', 'still here']);
            await m.page.waitForTimeout(1500);
            expect(await texts(grp(y, gid))).toEqual(['before']);
            expect(await y.page.evaluate((n) => !!SkateChat.getState().groups[n], ngid)).toBe(false);
            quiet(m, x, y);
        });
    }

    // v4.0 (the transport). Our relay may ask for more work than a box went out with. The new app then sends it the same
    // box with that work on it: a second id for the same one-time key, time and inside. An app that has not updated
    // reads both, from the backup relays and from ours, and must see one message.
    test('our relay asks for more work than a box went out with: it gets a copy with the work on it, and an app on v3.56 reads the two boxes as one message; an unsend takes both back', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await NEW(browser, w, A), b = await OLD(browser, w, B);
        await befriend(a, b, A, B);
        const ids = (url) => w.events(url).filter(e => e.kind === 1059).map(e => e.id);
        await expect.poll(() => [ids(OWN).length, ids(PUBLIC[0]).length], { timeout: 20000 }).toEqual([2, 2]);
        const before = { own: ids(OWN), backup: ids(PUBLIC[0]) };
        w.needs[OWN] = { 1059: 12 };
        await step(a, b);
        expect(await write(a, B.pk, 'one message, two boxes')).toBe(true);
        // the backups hold the two boxes (his and mine) as they went out; our relay, a copy of each with twelve bits on it
        await expect.poll(() => [ids(OWN).length, ids(PUBLIC[0]).length], { timeout: 20000 }).toEqual([4, 4]);
        const copies = ids(OWN).filter(id => !before.own.includes(id)), firsts = ids(PUBLIC[0]).filter(id => !before.backup.includes(id));
        expect(copies.filter(id => firsts.includes(id))).toEqual([]);
        expect(copies.map(powBits).every(n => n >= 12)).toBe(true);
        const sameBox = (id) => { const e = w.events(OWN).concat(w.events(PUBLIC[0])).find(x => x.id === id); return `${e.pubkey}|${e.created_at}|${e.content}`; };
        expect(copies.map(sameBox).sort()).toEqual(firsts.map(sameBox).sort());
        // Ben, on v3.56, has read both boxes of his: one message, under the id Ann has for it
        await expect.poll(() => texts(dm(b, A.pk)), { timeout: 20000 }).toEqual(['hello from Ann', 'one message, two boxes']);
        await b.page.waitForTimeout(1500);
        expect(await texts(dm(b, A.pk))).toEqual(['hello from Ann', 'one message, two boxes']);
        const id = (await dm(a, B.pk)).find(m => m.text === 'one message, two boxes').id;
        expect((await dm(b, A.pk)).find(m => m.text === 'one message, two boxes').id).toBe(id);
        // he answers it and reacts to it (his own boxes reach Ann by the backups: an old app does not know our relay's new price)
        await step(a, b);
        expect(await b.page.evaluate(([pk, m]) => SkateChat.react('dm', pk, m, '👍'), [A.pk, id])).toBe(true);
        await expect.poll(async () => (await dm(a, B.pk)).find(m => m.id === id).reacts, { timeout: 20000 }).toEqual({ '👍': [B.pk] });
        // Ann takes it back: gone for him, and all four boxes are gone from the relays, the copies too
        await step(a, b);
        expect(await a.page.evaluate(([pk, m]) => SkateChat.unsend('dm', pk, m), [B.pk, id])).toBe(true);
        await expect.poll(async () => (await dm(b, A.pk)).find(m => m.id === id).deleted, { timeout: 20000 }).toBe(true);
        await expect.poll(() => [...copies, ...firsts].filter(x => [OWN, ...PUBLIC].some(u => w.has(x, u))), { timeout: 20000 }).toEqual([]);
        quiet(a, b);
    });

    // v4.0 (the transport, the outbox and sending). When sending goes wrong the new app does more of what it already
    // did: it sends a part of a photo again, puts a message out a second time under the id it has, brings our relay
    // boxes it missed, and unsends from a device that only read the message back, with requests that say what kind of
    // event they delete. An app that has not updated reads all of those boxes, and must see each message once.
    test('sending that goes wrong on the new app: a photo with a part sent again, a message put out twice under one id, boxes that reach our relay late, an unsend from another device of hers: an app on v3.56 sees each message once, and sees it go', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await NEW(browser, w, A), b = await OLD(browser, w, B);
        await befriend(a, b, A, B);
        const boxIds = (url) => w.events(url).filter(e => e.kind === 1059).map(e => e.id).sort();
        // a photo in three parts: the boxes of the second part reach no relay, and the retry sends that part again
        const bulk = [];
        w.lose = (ev) => { if (ev.kind !== 1059 || !ev.tags.some(t => t[1] === BULK)) return false; if (!bulk.includes(ev.id)) bulk.push(ev.id); return [2, 3].includes(bulk.indexOf(ev.id)); };
        await step(a, b);
        // (the first bytes of a real JPEG, 640 by 480, then anything)
        const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xC0, 0, 17, 8, 1, 0xE0, 2, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), crypto.randomBytes(27961)]);
        expect(await a.page.evaluate(([pk, u]) => SkateChat.sendDmImage(pk, u), [B.pk, 'data:image/jpeg;base64,' + jpeg.toString('base64')])).toBe(false);
        w.lose = null;
        await b.page.waitForTimeout(1000);
        expect((await dm(b, A.pk)).filter(m => m.type === 'image')).toEqual([]);        // two parts of three: nothing to show yet
        const half = (await dm(a, B.pk)).find(m => m.type === 'image');
        expect(half.local).toBe(true);
        expect(await a.page.evaluate(([pk, l]) => SkateChat.retryMessage('dm', pk, l), [B.pk, half.id])).toBe(true);
        await expect.poll(async () => (await dm(b, A.pk)).filter(m => m.type === 'image' && m.photo).length, { timeout: 30000 }).toBe(1);
        const pid = (await dm(a, B.pk)).find(m => m.type === 'image').id;
        expect((await dm(b, A.pk)).find(m => m.type === 'image').id).toBe(pid);
        // a message the relays took without saying so; our relay goes away, and the new app puts the message out again
        // as it was (nobody could tell it whether the first try arrived): two more boxes of the same message
        w.silent = true;
        await step(a, b);
        expect(await write(a, B.pk, 'said once, sent twice')).toBe(false);
        w.silent = false;
        await expect.poll(() => texts(dm(b, A.pk)), { timeout: 20000 }).toEqual(['hello from Ann', '[photo]', 'said once, sent twice']);
        const echo = (await dm(a, B.pk)).find(m => m.text === 'said once, sent twice');
        expect(echo.local).toBe(true);
        w.down.push(OWN); w.drop(OWN);
        await expect.poll(() => a.page.evaluate(() => SkateNostr.isOpen(SkateNostr.OWN)), { timeout: 15000 }).toBe(false);
        const once = boxIds(PUBLIC[0]).length;
        expect(await a.page.evaluate(([pk, l]) => SkateChat.retryMessage('dm', pk, l), [B.pk, echo.id])).toBe(true);
        await expect.poll(() => boxIds(PUBLIC[0]).length, { timeout: 10000 }).toBe(once + 2);
        const mid = (await dm(a, B.pk)).find(m => m.text === 'said once, sent twice').id;
        // our relay is back, and gets the two boxes it missed
        w.down.length = 0;
        await a.page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect.poll(() => boxIds(OWN), { timeout: 30000 }).toEqual(boxIds(PUBLIC[0]));
        await b.page.waitForFunction(() => SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 45000 });   // (the old app finds its way back by itself)
        await b.page.waitForTimeout(1500);
        expect(await texts(dm(b, A.pk))).toEqual(['hello from Ann', '[photo]', 'said once, sent twice']);   // each once
        expect((await dm(b, A.pk)).find(m => m.text === 'said once, sent twice').id).toBe(mid);
        // another device of Ann's, which has only read her side back, takes both back: gone for him, and every box of
        // theirs is gone from the relays (her "hello" and the two notes that say "unsent" are what is left)
        const a2 = await NEW(browser, w, A);
        await expect.poll(async () => (await dm(a2, B.pk)).filter(m => m.mine && !m.local).map(m => m.id).sort(), { timeout: 30000 }).toEqual([(await dm(a, B.pk))[0].id, pid, mid].sort());
        for (const id of [mid, pid]) {
            await step(a, b, a2);
            expect(await a2.page.evaluate(([pk, m]) => SkateChat.unsend('dm', pk, m), [B.pk, id])).toBe(true);
            await expect.poll(async () => (await dm(b, A.pk)).find(m => m.id === id).deleted, { timeout: 20000 }).toBe(true);
        }
        await expect.poll(() => [OWN, ...PUBLIC].map(u => boxIds(u).length), { timeout: 20000 }).toEqual([6, 6, 6, 6]);
        expect(await texts(dm(b, A.pk))).toEqual(['hello from Ann', '[unsent]', '[unsent]']);
        const reqs = w.events(OWN).filter(e => e.kind === 5);
        expect(reqs.length).toBeGreaterThanOrEqual(4);
        expect(reqs.every(e => e.tags.some(t => t[0] === 'k' && t[1] === '1059'))).toBe(true);
        quiet(a, b, a2);
    });
});
