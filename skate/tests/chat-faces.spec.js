// v4.5: a face for a room. In a room anyone can walk into whose words are gone after a day (the skating app's rink rooms),
// nobody writes under their chat key or their name: each person has a key and a name made for that room and that day.
// Until v4.5 one chat key signed what someone said in every room, so whoever read every rink room could note which rinks
// a key wrote at, and when. Between browsers on the relay world:
//  - a reader of two rink rooms and of General cannot tell that three of the people are one, and nothing a relay holds
//    of those rooms carries her key or her name; in General she is who she always was;
//  - her own devices know her faces: her words are hers on both, she can change and unsend them from either, and a
//    reaction given on one is taken back on the other;
//  - a new day, a new face; what she said yesterday is still hers to take back, by yesterday's face;
//  - a message that did not go out goes out again as the same message from the same face;
//  - the screens: the box says who you are there, the room says so once, nobody is written to in private from there or
//    invited from there, and a block on a face ends with it.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N, MAILBOX, BULK } = require('./relay-world');
const T = require('./trust-tools');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const NOW = new Date(NOW_ISO).getTime(), NOW_S = Math.floor(NOW / 1000), HOUR = 3600000;
const GREENWOOD = { key: 'rink|greenwood', name: 'Greenwood', emoji: '⛸️', ttl: 86400 }, ALPHA = { key: 'rink|alpha', name: 'Alpha Arena', emoji: '⛸️', ttl: 86400 };
const A_FACE = /^(Swift|Gliding|Frozen|Quick|Cool|Icy|Smooth|Fast|Chill|Frosty)(Skater|Penguin|Blade|Tiger|Bear|Fox|Wolf|Hawk|Star|Flash)\d{1,2}$/;

test.describe('a face for a room (v4.5)', () => {
    test.setTimeout(150000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    async function device(browser, w, who, label = who.name) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage(), app = await prepare(page, context, { settings: { showChats: true, displayName: who.name } });
        await w.attach(context, label);
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        const up = () => page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateChat.caughtUp, null, { timeout: 30000 });
        await app.open(); await up();
        return { context, page, app, up, run: (fn, arg) => page.evaluate(fn, arg) };
    }
    const room = (d, r) => d.run((x) => SkateChat.openRoom(x).groupId, r);
    const say = (d, g, text) => d.run(([i, t]) => { SkateChat.openConversation('group', i); return SkateChat.sendMessage(t); }, [g, text]);
    /** What a device has of a room: [text, name, key, mine] of each message that still says something. */
    const has = (d, g) => d.run((i) => ((SkateChat.getState().groups[i] || {}).messages || []).filter(m => !m.deleted).map(m => [m.text, m.from, m.fromPubkey, !!m.mine]), g);
    const one = async (d, g, text) => (await has(d, g)).find(m => m[0] === text) || null;
    const idOf = (d, g, text) => d.run(([i, t]) => (SkateChat.getState().groups[i].messages.find(m => m.text === t) || {}).id || null, [g, text]);
    const general = (d) => d.run(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
    const at = async (ms, ...ds) => { for (const d of ds) await d.page.clock.setFixedTime(new Date(ms)); };
    /** Everything our relay holds of a room, opened with the room's own key as any reader could: the notes inside. */
    const inside = async (w, d, g) => {
        const secret = await d.run((i) => SkateChat.getState().groups[i].secret, g), sealKey = T.groupKey(secret), wrapKey = T.S.groupWrapKey(sealKey);
        return w.events().filter(e => e.kind === 1059).map(e => T.S.trial(e, [{ gid: g, wrapKey }], null)).filter(Boolean).map(hit => T.S.unseal(hit.json, () => sealKey)).filter(Boolean);
    };

    test('a reader of two rink rooms and of General cannot tell three people are one, and a relay holds nothing of her there; her own devices know her; a new day is a new face, and yesterday\'s words are still hers to take back', async ({ browser }, info) => {
        test.skip(info.project.name !== 'desktop-light', 'runs once: nothing here is drawn');
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const gen = await general(a), r1 = await room(a, GREENWOOD), r2 = await room(a, ALPHA);
        expect([await room(b, GREENWOOD), await room(b, ALPHA)]).toEqual([r1, r2]);
        await say(a, gen, 'hello, it is Ann');
        await say(a, r1, 'the ice is good here');
        await say(a, r2, 'anyone at Alpha?');
        await expect.poll(async () => [!!(await one(b, gen, 'hello, it is Ann')), !!(await one(b, r1, 'the ice is good here')), !!(await one(b, r2, 'anyone at Alpha?'))], { timeout: 20000 }).toEqual([true, true, true]);
        const [g0, g1, g2] = [await one(b, gen, 'hello, it is Ann'), await one(b, r1, 'the ice is good here'), await one(b, r2, 'anyone at Alpha?')];
        // General: herself, as ever. The rink rooms: two strangers, with names like any newcomer's
        expect(g0.slice(1)).toEqual(['Ann', A.pk, false]);
        expect(new Set([g0[2], g1[2], g2[2]]).size).toBe(3);
        expect(new Set([g0[1], g1[1], g2[1]]).size).toBe(3);
        for (const m of [g1, g2]) { expect(m[1]).toMatch(A_FACE); expect(m[3]).toBe(false); }
        // what the relay holds of the two rooms, read as anyone can read a public room: none of it is by her key, or names her
        for (const g of [r1, r2]) {
            const notes = await inside(w, a, g);
            expect(notes.length).toBeGreaterThan(0);
            expect(notes.filter(n => n.pubkey === A.pk)).toEqual([]);
            expect(JSON.stringify(notes.map(n => n.c)).includes('Ann')).toBe(false);
            expect(JSON.stringify(notes).includes(A.pk)).toBe(false);
        }
        // ... and on her own device they are hers, under the name the others read
        expect((await one(a, r1, 'the ice is good here')).slice(1)).toEqual([g1[1], A.pk, true]);
        expect(await a.run((g) => SkateChat.faceIn(g), r1)).toEqual({ name: g1[1], pk: g1[2] });
        expect(await a.run((g) => SkateChat.faceIn(g), gen)).toBe(null);

        // a second device of hers: the rooms follow her there, and so do her faces
        const a2 = await device(browser, w, A, 'Ann 2');
        await expect.poll(async () => (await one(a2, r1, 'the ice is good here') || []).slice(1), { timeout: 30000 }).toEqual([g1[1], A.pk, true]);
        await at(NOW + 60000, a, a2, b);
        await say(a2, r1, 'second phone here');
        await expect.poll(async () => (await one(b, r1, 'second phone here') || []).slice(1), { timeout: 20000 }).toEqual([g1[1], g1[2], false]);   // (the same face, whichever phone)
        await expect.poll(async () => (await one(a, r1, 'second phone here') || []).slice(1), { timeout: 20000 }).toEqual([g1[1], A.pk, true]);
        // she changes on one phone what she wrote on the other, and the reader has the new words
        const id = await idOf(a2, r1, 'the ice is good here');
        await at(NOW + 120000, a, a2, b);
        expect(await a2.run(([g, i]) => SkateChat.editMessage('group', g, i, 'the ice is great here'), [r1, id])).toBe(true);
        await expect.poll(async () => !!(await one(b, r1, 'the ice is great here')), { timeout: 20000 }).toBe(true);
        // Ben answers her by the name he reads: that is a mention of her; her own name, said there, is not
        await say(b, r1, `@${g1[1]} how is the snow?`);
        await say(b, r1, '@Ann are you here?');
        const flagged = (d) => d.run((g) => SkateChat.getState().groups[g].messages.filter(m => m.mention).map(m => m.text.replace(/^@\S+ /, '')), r1);
        await expect.poll(() => flagged(a), { timeout: 20000 }).toEqual(['how is the snow?']);
        // a reaction given on one phone is hers on the other, one person's for the reader, and taken back from the other phone
        const bens = await idOf(a, r1, '@Ann are you here?');
        const reacts = (d) => d.run(([g, i]) => (SkateChat.getState().groups[g].messages.find(m => m.id === i).reacts || {})['👍'] || [], [r1, bens]);
        expect(await a.run(([g, i]) => SkateChat.react('group', g, i, '👍'), [r1, bens])).toBe(true);
        await expect.poll(() => reacts(b), { timeout: 20000 }).toEqual([g1[2]]);
        await expect.poll(() => reacts(a2), { timeout: 20000 }).toEqual([A.pk]);
        await at(NOW + 180000, a, a2, b);
        expect(await a2.run(([g, i]) => SkateChat.react('group', g, i, '👍'), [r1, bens])).toBe(true);
        await expect.poll(() => reacts(b), { timeout: 20000 }).toEqual([]);
        await expect.poll(() => reacts(a), { timeout: 20000 }).toEqual([]);

        // the next morning: someone else, to everyone. What she wrote yesterday is still hers: she takes it back as who she was
        await at(NOW + 20 * HOUR, a, a2, b);
        await say(a, r1, 'back again today');
        await expect.poll(async () => !!(await one(b, r1, 'back again today')), { timeout: 20000 }).toBe(true);
        const today = await one(b, r1, 'back again today');
        expect(today[1]).toMatch(A_FACE);
        expect([today[2] === g1[2], today[2] === A.pk, today[1] === g1[1]]).toEqual([false, false, false]);
        expect((await one(a2, r1, 'back again today')).slice(2)).toEqual([A.pk, true]);
        const itsBoxes = await a.run(([g, i]) => SkateChat.getState().groups[g].messages.find(m => m.id === i).w.ids.map(x => x[1]), [r1, id]);
        expect(itsBoxes.filter(x => w.has(x)).length).toBeGreaterThan(0);
        expect(await a.run(([g, i]) => SkateChat.unsend('group', g, i), [r1, id])).toBe(true);
        await expect.poll(async () => !!(await one(b, r1, 'the ice is great here')), { timeout: 20000 }).toBe(false);
        // ... and its words leave the relay, first wording and second: the keys of its boxes are still hers to make
        await expect.poll(() => itsBoxes.filter(x => w.has(x)).length, { timeout: 30000 }).toBe(0);
        await expect.poll(async () => JSON.stringify((await inside(w, a, r1)).map(n => n.c)).includes('the ice is g'), { timeout: 30000 }).toBe(false);
        // nothing she sent, in any room, was ever signed on the outside by her key; and in General she is still herself
        expect(w.log.published.filter(p => p.ev.pubkey === A.pk)).toEqual([]);
        // all of it, hers and Ben's, reached the relays as sealed boxes and as requests to delete one: nothing else, and
        // each addressed to the one mailbox every box of the app shares
        expect([...new Set(w.log.published.map(p => p.ev.kind))].sort((x, y) => x - y)).toEqual([5, 1059]);
        expect(w.log.published.filter(p => p.ev.kind === 1059 && (p.ev.tags.filter(t => t[0] === 'p').length !== 1 || ![MAILBOX, BULK].includes(p.ev.tags.find(t => t[0] === 'p')[1])))).toEqual([]);
        expect(w.log.published.filter(p => p.ev.kind === 5 && p.ev.tags.filter(t => t[0] === 'e').length !== 1)).toEqual([]);
        await say(a, gen, 'still me');
        await expect.poll(async () => (await one(b, gen, 'still me') || []).slice(1), { timeout: 20000 }).toEqual(['Ann', A.pk, false]);
        for (const d of [a, a2, b]) await d.app.noErrors();
    });

    test('a message that did not go out goes out again as the same message from the same face; one of hers from before faces, written under her own key, is still hers to take back', async ({ browser }, info) => {
        test.skip(info.project.name !== 'desktop-light', 'runs once: nothing here is drawn');
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const r1 = await room(a, GREENWOOD);
        await room(b, GREENWOOD);
        w.lose = (ev) => ev.kind === 1059;
        expect(await say(a, r1, 'is the rink open?')).toBe(false);
        const local = await a.run((g) => SkateChat.getState().groups[g].messages.find(m => m.text === 'is the rink open?').localId, r1);
        w.lose = null;
        await at(NOW + 5 * 60000, a, b);
        expect(await a.run(([g, l]) => SkateChat.retryMessage('group', g, l), [r1, local])).toBe(true);
        await expect.poll(async () => (await has(b, r1)).filter(m => m[0] === 'is the rink open?').length, { timeout: 20000 }).toBe(1);
        const [theirs, mine] = [await one(b, r1, 'is the rink open?'), await a.run((g) => SkateChat.faceIn(g), r1)];
        expect(theirs.slice(1, 3)).toEqual([mine.name, mine.pk]);
        expect(await idOf(a, r1, 'is the rink open?')).toBe(await idOf(b, r1, 'is the rink open?'));
        // one that did not go out before v4.5 (it has its time, and no face): sent again now, it goes as it was written then,
        // under her own key. Under a face the same words could stand there twice, from her and from the face
        w.lose = (ev) => ev.kind === 1059;
        expect(await say(a, r1, 'typed on the old version')).toBe(false);
        const before = await a.run((g) => { const m = SkateChat.getState().groups[g].messages.find(x => x.text === 'typed on the old version'); delete m.payload.stamp.face; delete m.face; m.from = 'Ann'; return m.localId; }, r1);
        w.lose = null;
        expect(await a.run(([g, l]) => SkateChat.retryMessage('group', g, l), [r1, before])).toBe(true);
        await expect.poll(async () => (await one(b, r1, 'typed on the old version') || []).slice(1, 3), { timeout: 20000 }).toEqual(['Ann', A.pk]);
        // as an app before v4.5 wrote there: under her chat key. It is hers on this device, and only that key takes it back
        const old = T.post(w, A, r1, await a.run((g) => SkateChat.getState().groups[g].secret, r1), { type: 'chat', text: 'written before faces' }, NOW_S - 600);
        await expect.poll(async () => (await one(a, r1, 'written before faces') || []).slice(2), { timeout: 20000 }).toEqual([A.pk, true]);
        await expect.poll(async () => !!(await one(b, r1, 'written before faces')), { timeout: 20000 }).toBe(true);
        expect(await a.run(([g, i]) => SkateChat.unsend('group', g, i), [r1, old])).toBe(true);
        await expect.poll(async () => !!(await one(b, r1, 'written before faces')), { timeout: 20000 }).toBe(false);
        for (const d of [a, b]) await d.app.noErrors();
    });

    test('the screens: the box and the room say who you are there; nobody is written to in private from a rink room, or invited from one; who is there is whoever has words standing there; a block on a face ends with it', async ({ browser }, info) => {
        test.skip(!/light/.test(info.project.name), 'a phone and a computer');
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal');
        const a = await device(browser, w, A), p = a.page;
        const gen = await general(a), r1 = await room(a, GREENWOOD), secret = await a.run((g) => SkateChat.getState().groups[g].secret, r1);
        T.post(w, B, r1, secret, { type: 'chat', text: 'just flooded, lovely' }, NOW_S - 300);
        T.post(w, C, gen, T.GENERAL, { type: 'chat', text: 'hello from General' }, NOW_S - 200);
        await expect.poll(async () => [!!(await one(a, r1, 'just flooded, lovely')), !!(await one(a, gen, 'hello from General'))], { timeout: 20000 }).toEqual([true, true]);
        const face = await a.run((g) => SkateChat.faceIn(g), r1);
        await a.app.view('chats');
        await a.run((g) => SkateApp.Actions.openConversation('group', g), r1);
        await expect(p.locator('#chat-input')).toHaveAttribute('placeholder', `Message as ${face.name}…`);
        await expect(p.locator('#chat-privacy-hint')).toContainText(`Your name here is ${face.name}. It changes every day, and nobody in the room can tell it is you.`);
        // Ben's name there: a few words on why there is no "Message", and Block
        const menu = p.locator('#sc-popover');
        await p.locator('#chat-messages .chat-msg', { hasText: 'just flooded' }).locator('.sender').click();
        await expect(menu.locator('.popover-note')).toHaveText('Names here change every day, so nobody can be written to in private. To be reached, post your link: it is in the chat\'s settings.');
        expect(await menu.locator('.popover-item').allTextContents()).toEqual(['Block Ben']);
        await a.run(() => SealedChat.kit.handleEscape());
        // who is in it: herself as the others see her, and whoever has words standing there
        await p.click('#btn-chat-menu');
        await expect(menu.locator('#members-list .sc-item').first().locator('.sc-item-l')).toHaveText(`YouToday your name here is ${face.name}`);
        await expect(menu.locator('#members-list .member-chip .sc-item-l')).toHaveText(['Ben']);
        await a.run(() => SealedChat.kit.handleEscape());
        // in General the same tap offers to write to them, as ever
        await a.run((g) => SkateApp.Actions.openConversation('group', g), gen);
        await expect(p.locator('#chat-input')).not.toHaveAttribute('placeholder', `Message as ${face.name}…`);
        await p.locator('#chat-messages .chat-msg', { hasText: 'hello from General' }).locator('.sender').click();
        expect(await menu.locator('.popover-item').allTextContents()).toEqual(['Message Cal', 'Block Cal']);
        await a.run(() => SealedChat.kit.handleEscape());
        // invites: Cal, met in General, can be asked; Ben, met behind a face, cannot
        const crew = await a.run(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        expect(await a.run((g) => SkateChat.inviteCandidates(g).map(x => x.name), crew)).toEqual(['Cal']);
        // a block on each: three days on, Ben's face is long gone and the block with it; Cal stays blocked
        await a.run(([b, c]) => { SkateChat.Mutes.toggle(b, 'Ben'); SkateChat.Mutes.toggle(c, 'Cal'); }, [B.pk, C.pk]);
        expect(await a.run(() => SkateChat.Mutes.list().map(x => x.name).sort())).toEqual(['Ben', 'Cal']);
        await at(NOW + 73 * HOUR, a);
        await a.run(() => SkateChat._purge());
        expect(await a.run(() => SkateChat.Mutes.list().map(x => x.name))).toEqual(['Cal']);
        expect(await a.run((g) => SkateChat.getRoster(g).length, r1)).toBe(0);      // (and nobody is remembered there longer than their words)
        await a.app.noErrors();
    });
});
