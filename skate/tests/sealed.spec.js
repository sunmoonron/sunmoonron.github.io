// v3.43 sealed chat, end to end: two or three separate browsers (each its own device and chat key) talk through a
// relay world that keeps events, answers by filter and applies the own relay's write policy (relay-world.js).
// What must hold: DMs, group posts, reactions, unsends, photos and presence arrive as before; relays hold only
// sealed boxes with no key of anyone in them, and are never asked about anyone; apps that have not updated still
// reach us; every old message is copied into sealed form, checked, and only deleted days later, after which a
// brand-new device still restores the whole history.
const crypto = require('crypto');
const { test, expect, NOW_ISO, prepare } = require('./fixtures');
const { world, N, OWN, PUBLIC, CLEANUP, MAILBOX, BULK } = require('./relay-world');
globalThis.NostrTools = N;
const SkateSealNode = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it
const { jpeg } = require('./trust-tools');      // a picture with a real header

const NOW = new Date(NOW_ISO).getTime();
const NOW_S = Math.floor(NOW / 1000);
const DAY = 86400;
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const GENERAL_SECRET = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
/** an old-style DM (kind 4, NIP-44 JSON), as the app wrote them before v3.43 */
const oldDm = (from, to, payload, at) => N.finalizeEvent({ kind: 4, created_at: at, tags: [['p', to.pk]], content: N.nip44.encrypt(JSON.stringify(payload), N.nip44.getConversationKey(from.sk, to.pk)) }, from.sk);
/** an old-style group post (kind 42) */
const oldPost = (from, gid, secret, payload, at) => N.finalizeEvent({ kind: 42, created_at: at, tags: [['g', gid]], content: N.nip44.encrypt(JSON.stringify(payload), groupKey(secret)) }, from.sk);

test.describe('sealed chat', () => {
    // logic, not looks: one browser project is enough
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(120000);

    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    /** A device: its own browser context, the person's chat key (and optionally what an older app had saved), the clock at `at`. */
    async function device(browser, w, who, { settings = {}, chat = null, at = NOW, boot = true, own = true } = {}) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage();
        const app = await prepare(page, context, { settings: { showChats: true, ...settings } });
        await w.attach(context, who.name);
        await context.addInitScript(([id, saved]) => {
            if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id);
            if (saved && !localStorage.getItem('skate_chat_v8')) localStorage.setItem('skate_chat_v8', saved);
        }, [JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }), chat ? JSON.stringify(chat) : null]);
        await page.clock.setFixedTime(new Date(at));
        if (boot) await open(page, app, own);
        return { context, page, app };
    }
    async function open(page, app, own = true) {
        await app.open();
        await page.waitForFunction((o) => window.SkateChat && SkateChat.booted && (o ? SkateNostr.isOpen('wss://skate-relay.ronishbhatt.com') : SkateNostr.connectedCount() > 0), own, { timeout: 25000 });
    }
    const thread = (page, pk) => page.evaluate((k) => (SkateChat.getState().dmThreads[k]?.messages || []).map(m => ({ id: m.id, text: m.text, mine: m.mine, type: m.type, ts: m.ts, deleted: !!m.deleted, reacts: m.reacts || null, src: m.data?.src || null, status: m.status })), pk);
    const texts = async (page, pk) => (await thread(page, pk)).map(m => m.type === 'image' ? '[photo]' : (m.deleted ? '[deleted]' : m.text));
    const generalId = (page) => page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
    const room = (page, gid) => page.evaluate((g) => SkateChat.getState().groups[g].messages.map(m => ({ id: m.id, text: m.text, from: m.fromPubkey, deleted: !!m.deleted, reacts: m.reacts || null, w: m.w || null })), gid);
    /** Nothing a relay holds or was asked names these people; nothing they published is signed by them. */
    function nothingNames(w, people) {
        const asked = w.asked();
        for (const p of people) {
            expect(asked, `a REQ named ${p.name}`).not.toContain(p.pk);
            for (const { ev } of w.log.published) expect(ev.pubkey, `${p.name} signed a published event (kind ${ev.kind})`).not.toBe(p.pk);
            for (const url of [OWN, ...PUBLIC]) for (const ev of w.events(url)) {
                if (ev.kind === 4 || ev.kind === 42) continue;           // old-style events put there by the test itself
                expect(JSON.stringify(ev), `${url} holds ${p.name}'s key`).not.toContain(p.pk);
            }
        }
        expect(w.log.rejected.map(r => r.msg), 'our relay refused something').toEqual([]);
    }

    test('a DM goes both ways sealed: same message id on both sides, nothing about either person on any relay', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('see you at the rink at 7'); }, B.pk);
        await expect.poll(() => texts(b.page, A.pk), { timeout: 15000 }).toEqual(['see you at the rink at 7']);
        await b.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ann'); return SkateChat.sendDm('bring the thermos'); }, A.pk);
        await expect.poll(() => texts(a.page, B.pk), { timeout: 15000 }).toEqual(['see you at the rink at 7', 'bring the thermos']);
        const [ta, tb] = [await thread(a.page, B.pk), await thread(b.page, A.pk)];
        expect(ta.map(m => m.id)).toEqual(tb.map(m => m.id));
        expect(ta.map(m => m.mine)).toEqual([true, false]);
        expect(tb.map(m => m.mine)).toEqual([false, true]);
        // the relays: sealed boxes in the shared mailbox only, each signed by a key used once
        const boxes = w.events(OWN);
        expect(boxes.length).toBeGreaterThanOrEqual(4);                 // two messages, each to them and to me
        for (const ev of boxes) {
            expect(ev.kind).toBe(1059);
            expect(ev.tags.filter(t => t[0] === 'p')).toEqual([['p', MAILBOX]]);
            expect(ev.created_at).toBeLessThanOrEqual(NOW_S);
            expect(ev.created_at).toBeGreaterThanOrEqual(NOW_S - 2 * DAY);
        }
        expect(new Set(boxes.map(e => e.pubkey)).size).toBe(boxes.length);
        expect(new Set(boxes.map(e => e.content.length)).size).toBe(1);  // same size whatever is inside
        for (const url of PUBLIC) expect(w.events(url).length).toBe(boxes.length);   // the backups hold the same
        nothingNames(w, [A, B]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('a group post, a reaction and an unsend: members see them, relays see anonymous boxes; no presence ping goes out at all', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const gid = await generalId(a.page);
        await a.page.evaluate((g) => { SkateChat.openConversation('group', g); SkateChat.setViewOpen(true); }, gid);
        await a.page.evaluate(() => SkateChat.sendMessage('hello general'));
        await expect.poll(async () => (await room(b.page, gid)).map(m => m.text), { timeout: 15000 }).toContain('hello general');
        const post = (await room(b.page, gid)).find(m => m.text === 'hello general');
        expect(post.from).toBe(A.pk);                                    // members still see who wrote it
        // B reacts; A sees it
        await b.page.evaluate(([g, id]) => SkateChat.react('group', g, id, '👍'), [gid, post.id]);
        await expect.poll(async () => (await room(a.page, gid)).find(m => m.id === post.id)?.reacts?.['👍'] || [], { timeout: 15000 }).toEqual([B.pk]);
        // A unsends; B sees it go, and the box itself is gone from the relays (removed with its own one-time key)
        const mine = (await room(a.page, gid)).find(m => m.id === post.id);
        expect(mine.w && mine.w.ids.length).toBe(1);
        const boxId = mine.w.ids[0][1];
        expect(w.has(boxId)).toBe(true);
        await a.page.evaluate(([g, id]) => SkateChat.unsend('group', g, id), [gid, post.id]);
        await expect.poll(async () => (await room(b.page, gid)).find(m => m.id === post.id)?.deleted, { timeout: 15000 }).toBe(true);
        await expect.poll(() => w.has(boxId), { timeout: 15000 }).toBe(false);
        expect(w.has(boxId, PUBLIC[1])).toBe(false);
        // v3.48: nobody is shown online, so having a room open and writing in it sends no presence ping, old kind or sealed
        expect(w.log.published.filter(p => p.ev.kind === 21059 || p.ev.kind === 20104).length).toBe(0);
        expect(w.log.published.some(p => p.ev.kind === 1059)).toBe(true);
        nothingNames(w, [A, B]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('a photo travels in sealed parts and arrives whole under the same id', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const url = 'data:image/jpeg;base64,' + jpeg(1024, 768, { more: 44961 });     // 60 000 characters: 5 parts (v4.0: with a real picture's first bytes, which the chat reads a photo's size from)
        expect(await a.page.evaluate(([pk, u]) => SkateChat.sendDmImage(pk, u, { toName: 'Ben' }), [B.pk, url])).toBe(true);
        // (v4.0: Ben has not talked to Ann: until he accepts, nothing of her photo is kept but that there is one)
        await expect.poll(async () => (await thread(b.page, A.pk)).map(m => [m.type, m.src]), { timeout: 20000 }).toEqual([['image', null]]);
        await b.page.evaluate((pk) => SkateChat.acceptRequest(pk), A.pk);
        await expect.poll(async () => (await thread(b.page, A.pk)).map(m => m.src === url), { timeout: 20000 }).toEqual([true]);
        const [pa] = await thread(a.page, B.pk), [pb] = await thread(b.page, A.pk);
        expect(pa.status).toBe('sent');
        expect(pb.id).toBe(pa.id);
        const boxes = w.events(OWN);
        expect(boxes.filter(e => e.tags.some(t => t[1] === BULK)).length).toBe(10);  // 5 parts, to them and to me
        expect(boxes.filter(e => e.tags.some(t => t[1] === MAILBOX)).length).toBe(2); // the announcement, both copies
        for (const ev of boxes) expect(JSON.stringify(ev).length).toBeLessThan(32768);   // every box fits Primal's 32 KB
        nothingNames(w, [A, B]);
        // unsend a photo: every part's box goes
        await a.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, pa.id]);
        await expect.poll(async () => (await thread(b.page, A.pk))[0].deleted, { timeout: 15000 }).toBe(true);
        await expect.poll(() => w.events(OWN).filter(e => e.kind === 1059).length, { timeout: 15000 }).toBe(2);   // only the unsend notice (to them and me) is left
    });

    test('an app that has not updated still reaches us: its old DM and post arrive, asked of our relay only and naming nobody', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), O = person('Old');
        const dm = oldDm(O, A, { type: 'chat', text: 'still on the old app', fromName: 'Old', toName: 'Ann' }, NOW_S - 3600);
        w.seed([dm]);
        const a = await device(browser, w, A);
        const g = await generalId(a.page);
        await expect.poll(() => texts(a.page, O.pk), { timeout: 15000 }).toEqual(['still on the old app']);
        // a post the old app makes now comes in live from our relay
        w.inject(oldPost(O, g, GENERAL_SECRET, { type: 'chat', text: 'live from the old app', from: 'Old' }, NOW_S - 60), [OWN, ...PUBLIC]);
        await expect.poll(async () => (await room(a.page, g)).map(m => m.text), { timeout: 15000 }).toEqual(expect.arrayContaining(['live from the old app']));
        // old kinds were asked of our relay only, by kind, never by person or group
        const oldAsks = w.log.reqs.filter(r => r.filters.some(f => (f.kinds || []).some(k => k === 4 || k === 42 || k === 20104)));
        expect(oldAsks.length).toBeGreaterThan(0);
        for (const r of oldAsks) {
            expect(r.url).toBe(OWN);
            for (const f of r.filters) expect(Object.keys(f).filter(k => k === 'authors' || k[0] === '#')).toEqual([]);
        }
        nothingNames(w, [A]);
        await a.app.noErrors();
    });

    test('old messages are copied into sealed form, checked, deleted only days later, and a new device still gets every one', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        // the history, as the old app left it on our relay (a few copies also on a public one)
        const a1 = oldDm(A, B, { type: 'chat', text: 'first hello', fromName: 'Ann', toName: 'Ben' }, NOW_S - 10 * DAY);
        const b1 = oldDm(B, A, { type: 'chat', text: 'hi back', fromName: 'Ben', toName: 'Ann' }, NOW_S - 10 * DAY + 60);
        const a2 = oldDm(A, B, { type: 'chat', text: 'skating friday?', fromName: 'Ann', toName: 'Ben' }, NOW_S - 9 * DAY);
        const photo = jpeg(1024, 768, { more: 44961 });                 // 60 000 characters: 2 old parts of 40 000
        const p0 = oldDm(A, B, { type: 'attach', id: 'abcdef1234567890', part: 0, of: 2, mime: 'image/jpeg', data: photo.slice(0, 40000), fromName: 'Ann' }, NOW_S - 8 * DAY);
        const p1 = oldDm(A, B, { type: 'attach', id: 'abcdef1234567890', part: 1, of: 2, mime: 'image/jpeg', data: photo.slice(40000), fromName: 'Ann' }, NOW_S - 8 * DAY + 1);
        const b2 = oldDm(B, A, { type: 'react', to: a2.id, e: '👍', on: 1, fromName: 'Ben' }, NOW_S - 8 * DAY + 100);
        const b3 = oldDm(B, A, { type: 'chat', text: 'yes!', fromName: 'Ben', toName: 'Ann' }, NOW_S - 7 * DAY);
        w.seed([a1, b1, a2, p0, p1, b2, b3]);
        w.seed([a1, a2, p0, p1, b1], CLEANUP);                           // Damus, which the app no longer reads, kept some too
        const onlyHere = 'f'.repeat(56) + '00c0ffee';                  // Ann sent this while our relay was down: no event left anywhere
        // what Ann's old app had saved on her phone
        const saved = {
            groups: {}, publicRooms: {}, threadsOwner: A.pk, seededRooms: false,
            dmThreads: { [B.pk]: { name: 'Ben', lastReadTs: NOW, messages: [
                { id: a1.id, type: 'chat', text: 'first hello', from: 'Ann', mine: true, ts: a1.created_at * 1000, status: 'sent' },
                { id: b1.id, type: 'chat', text: 'hi back', from: 'Ben', mine: false, ts: b1.created_at * 1000, status: 'sent' },
                { id: onlyHere, type: 'chat', text: 'sent while our relay was down', from: 'Ann', mine: true, ts: (NOW_S - 6 * DAY) * 1000, status: 'sent' }
            ] } }
        };
        const want = ['first hello', 'hi back', 'skating friday?', '[photo]', 'yes!', 'sent while our relay was down'];

        // 1. Ann's phone takes the update: everything shows, and every old message gets a sealed copy, confirmed on our relay
        const a = await device(browser, w, A, { chat: saved });
        await expect.poll(() => texts(a.page, B.pk), { timeout: 20000 }).toEqual(want);
        // (v4.0: the old events are copied as each page of them is read, and what only this phone holds once the reading
        // is over: the list of what is copied fills in two steps, so this waits for every one of them, not for a count)
        const olds = [a1.id, b1.id, a2.id, p0.id, p1.id, b2.id, b3.id, onlyHere];
        await expect.poll(async () => { const done = (await a.page.evaluate(() => SkateChat.sealedState().migration?.done)) || []; return olds.filter(id => !done.includes(id)).length; }, { timeout: 30000 }).toBe(0);
        const migA = await a.page.evaluate(() => SkateChat.sealedState().migration);
        for (const id of olds) expect(migA.done, `copied ${id.slice(0, 8)}`).toContain(id);
        expect(migA.firstAt).toBeGreaterThan(0);
        expect(migA.deleted || []).toEqual([]);
        for (const ev of [a1, b1, a2, p0, p1, b2, b3]) expect(w.has(ev.id)).toBe(true);   // nothing deleted yet
        expect(w.log.published.filter(p => p.ev.kind === 5)).toEqual([]);
        expect((await thread(a.page, B.pk)).find(m => m.id === a2.id).reacts).toEqual({ '👍': [B.pk] });

        // 2. Ben's phone takes it too (its saved data was lost): he gets the whole history back, even the message that
        //    never reached a relay (Ann's phone sent him her own record of it), and copies his own side; what Ann
        //    already sealed to him he does not copy again
        const b = await device(browser, w, B);
        await expect.poll(() => texts(b.page, A.pk), { timeout: 20000 }).toEqual(want);
        await expect.poll(() => b.page.evaluate(() => SkateChat.sealedState().migration?.done || []), { timeout: 30000 }).toEqual(expect.arrayContaining([b1.id, b2.id, b3.id]));

        // 3. four days on, Ann's phone (same saved data) asks the relays to delete the old events she wrote, and only those
        await a.page.clock.setFixedTime(new Date(NOW + 4 * DAY * 1000));
        await open(a.page, a.app);
        await expect.poll(() => [a1, a2, p0, p1].map(ev => w.has(ev.id)), { timeout: 30000 }).toEqual([false, false, false, false]);
        for (const ev of [b1, b2, b3]) expect(w.has(ev.id)).toBe(true);           // Ben's are his to delete
        // the relay the app used before still gets the deletion requests, and only for Ann's own events
        await expect.poll(() => [a1, a2, p0, p1, b1].map(ev => w.has(ev.id, CLEANUP[0])), { timeout: 15000 }).toEqual([false, false, false, false, true]);
        expect(w.log.reqs.some(r => r.url === CLEANUP[0])).toBe(false);          // and it is never asked anything
        const deletions = w.log.published.filter(p => p.ev.kind === 5 && p.ev.pubkey === A.pk);
        expect(deletions.length).toBeGreaterThan(0);
        expect(new Set(deletions.flatMap(d => d.ev.tags.filter(t => t[0] === 'e').map(t => t[1])))).toEqual(new Set([a1.id, a2.id, p0.id, p1.id, onlyHere]));
        // (waited for: the app writes these down a third of a second after it asked the relays, and what was looked at above is the relays)
        await expect.poll(async () => (await a.page.evaluate(() => SkateChat.sealedState().migration.deleted)).length, { timeout: 5000 }).toBe(5);

        // 4. a brand-new device for Ann, days later: the whole history, from sealed boxes alone
        const fresh = await device(browser, w, A, { at: NOW + 5 * DAY * 1000 });
        await expect.poll(() => texts(fresh.page, B.pk), { timeout: 25000 }).toEqual(want);
        const tf = await thread(fresh.page, B.pk);
        expect(tf.map(m => m.id).filter(id => id !== tf[3].id)).toEqual([a1.id, b1.id, a2.id, b3.id, onlyHere]);
        expect(tf[3].id).toBe(p1.id);                                    // the photo keeps its id: the last part's
        expect(tf[3].src).toBe('data:image/jpeg;base64,' + photo);
        expect(tf.find(m => m.id === a2.id).reacts).toEqual({ '👍': [B.pk] });
        expect(tf.map(m => m.ts)).toEqual([a1, b1, a2, p1, b3].map(e => e.created_at * 1000).concat([(NOW_S - 6 * DAY) * 1000]).sort((x, y) => x - y));
        expect(tf.map(m => m.mine)).toEqual([true, false, true, true, false, true]);
        await a.app.noErrors(); await b.app.noErrors(); await fresh.app.noErrors();
    });

    test('a message an old app sent while our relay was down reaches the other side once the sender updates', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const lost = oldDm(B, A, { type: 'chat', text: 'sent while our relay was down', fromName: 'Ben', toName: 'Ann' }, NOW_S - 2 * DAY);
        w.seed([lost], [PUBLIC[1]]);                                     // it only ever reached a public relay
        const a = await device(browser, w, A);
        // Ann's app reads old-style events from our relay only, so it never sees it...
        await a.page.waitForTimeout(2500);
        expect(await thread(a.page, B.pk)).toEqual([]);
        // ...until Ben's app (which has it saved) takes the update and copies it over, to Ann as well as to himself
        const savedB = { groups: {}, publicRooms: {}, threadsOwner: B.pk, dmThreads: { [A.pk]: { name: 'Ann', lastReadTs: NOW, messages: [
            { id: lost.id, type: 'chat', text: 'sent while our relay was down', from: 'Ben', mine: true, ts: lost.created_at * 1000, status: 'sent' }
        ] } } };
        await device(browser, w, B, { chat: savedB });
        await expect.poll(() => thread(a.page, B.pk), { timeout: 30000 }).toEqual([expect.objectContaining({ id: lost.id, text: 'sent while our relay was down', mine: false, ts: lost.created_at * 1000 })]);
        // a record from Ben can only vouch for Ben's own words: one claiming Ann said something is ignored
        const forged = SkateSealNode.dm(B.sk, B.pk, A.pk, { type: 'archive', name: 'Ann', fromName: 'Ben', m: { id: 'e'.repeat(64), mine: false, ts: NOW - 3600000, type: 'chat', text: 'Ann never said this' } });
        const fw = forged.wraps[0];
        w.inject(N.finalizeEvent({ ...fw.tpl, tags: [...fw.tpl.tags, ['nonce', '1', '8']] }, fw.sk), [PUBLIC[0]]);
        const marker = SkateSealNode.dm(B.sk, B.pk, A.pk, { type: 'chat', text: 'after the forgery', fromName: 'Ben' });
        const mw = marker.wraps[0];
        w.inject(N.finalizeEvent({ ...mw.tpl, tags: [...mw.tpl.tags, ['nonce', '1', '8']] }, mw.sk), [PUBLIC[0]]);
        await expect.poll(() => texts(a.page, B.pk), { timeout: 15000 }).toEqual(['sent while our relay was down', 'after the forgery']);
        nothingNames(w, [A, B]);
    });

    test('a private group joined after it began: the history already in the mailbox opens with the new key', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const { groupId, invite } = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Friday crew' }));
        await a.page.evaluate((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('rink at 7?'); }, groupId);
        await expect.poll(() => w.events(OWN).length, { timeout: 15000 }).toBeGreaterThanOrEqual(2);
        await b.page.waitForTimeout(1500);                                // Ben's app has seen those boxes and could not open them
        await b.page.evaluate(async (url) => { const inv = SkateChat.parseInviteHash(new URL(url).hash); await SkateChat.acceptInvite(inv); }, invite.url);
        await expect.poll(async () => (await room(b.page, groupId)).map(m => m.text), { timeout: 20000 }).toEqual(expect.arrayContaining(['Ann created the group', 'rink at 7?']));
        nothingNames(w, [A, B]);
        expect(w.asked()).not.toContain(groupId);
    });

    test('"Load earlier" pages sealed history older than the month a device reads by itself', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const box = (text, ago) => {
            const pack = SkateSealNode.dm(B.sk, B.pk, A.pk, { type: 'chat', text, fromName: 'Ben' }, { at: NOW_S - ago });
            const t = pack.wraps[0].tpl;
            return N.finalizeEvent({ ...t, created_at: NOW_S - ago, tags: [...t.tags, ['nonce', '1', '8']] }, pack.wraps[0].sk);
        };
        w.seed([box('from last winter', 70 * DAY), box('from six weeks ago', 42 * DAY), box('from last week', 7 * DAY)], [OWN]);
        const a = await device(browser, w, A);
        await expect.poll(() => texts(a.page, B.pk), { timeout: 15000 }).toEqual(['from last week']);
        expect(await a.page.evaluate((pk) => SkateChat.loadOlder('dm', pk), B.pk)).toBeGreaterThan(0);
        await expect.poll(() => texts(a.page, B.pk), { timeout: 15000 }).toEqual(expect.arrayContaining(['from six weeks ago', 'from last week']));
        // keep asking until the start of the conversation
        for (let i = 0; i < 3 && (await texts(a.page, B.pk)).length < 3; i++) await a.page.evaluate((pk) => SkateChat.loadOlder('dm', pk), B.pk);
        expect(await texts(a.page, B.pk)).toEqual(['from last winter', 'from six weeks ago', 'from last week']);
        nothingNames(w, [A, B]);
    });

    test('Allow DMs off: their sealed DM is dropped; my own still go out', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B, { settings: { dmsAllowed: false } });
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('hello?'); }, B.pk);
        await b.page.waitForTimeout(3000);
        expect(await thread(b.page, A.pk)).toEqual([]);
        await b.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ann'); return SkateChat.sendDm('I write first'); }, A.pk);
        await expect.poll(() => texts(a.page, B.pk), { timeout: 15000 }).toEqual(['hello?', 'I write first']);
    });

    test('a new chat key, then the old one back: each key reads its own sealed threads', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await b.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ann'); return SkateChat.sendDm('for the first key'); }, A.pk);
        await expect.poll(() => texts(a.page, B.pk), { timeout: 15000 }).toEqual(['for the first key']);
        const newPk = await a.page.evaluate(() => SkateChat.resetIdentity());
        expect(await thread(a.page, B.pk)).toEqual([]);                  // archived with the old key
        await b.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ann2'); return SkateChat.sendDm('for the new key'); }, newPk);
        await expect.poll(() => texts(a.page, B.pk), { timeout: 15000 }).toEqual(['for the new key']);
        await a.page.evaluate((sk) => SkateChat.importIdentity(sk), hex(A.sk));
        await expect.poll(() => texts(a.page, B.pk), { timeout: 20000 }).toEqual(['for the first key']);
    });

    test('our relay down: DMs still go through the public relays, and nothing is copied or marked read meanwhile', async ({ browser }) => {
        const w = world({ down: [OWN] });
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A, { own: false }), b = await device(browser, w, B, { own: false });
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('is our relay down?'); }, B.pk);
        await expect.poll(() => texts(b.page, A.pk), { timeout: 15000 }).toEqual(['is our relay down?']);
        expect(w.events(OWN)).toEqual([]);
        expect(w.events(PUBLIC[0]).length).toBe(2);
        await a.page.waitForTimeout(2500);
        const st = await a.page.evaluate(() => SkateChat.sealedState());
        expect(st.sync && st.sync.at).toBeFalsy();                      // the window is only "read" once our relay has answered it
        expect(st.migration).toBeNull();
        nothingNames(w, [A, B]);
    });

    test('a month with more than one answer of boxes: the older ones are paged in, and a DM among them is not missed', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), X = person('X'), Y = person('Y');
        // 540 boxes between strangers, then one for Ann older than all of them
        const others = [];
        for (let i = 0; i < 540; i++) {
            const pack = SkateSealNode.dm(X.sk, X.pk, Y.pk, { type: 'chat', text: `noise ${i}` }, { at: NOW_S - 3600 });
            const tpl = pack.wraps[0].tpl;
            others.push(N.finalizeEvent({ ...tpl, created_at: NOW_S - 1000 - i * 60, tags: [...tpl.tags, ['nonce', '1', '8']] }, pack.wraps[0].sk));
        }
        const mine = SkateSealNode.dm(B.sk, B.pk, A.pk, { type: 'chat', text: 'buried under the noise', fromName: 'Ben' }, { at: NOW_S - 2 * DAY });
        const t = mine.wraps[0].tpl;
        const old = N.finalizeEvent({ ...t, created_at: NOW_S - 1000 - 600 * 60, tags: [...t.tags, ['nonce', '1', '8']] }, mine.wraps[0].sk);
        w.seed([...others, old], [OWN]);
        const a = await device(browser, w, A);
        await expect.poll(() => texts(a.page, B.pk), { timeout: 30000 }).toEqual(['buried under the noise']);
        // v4.0 (the transport): our relay is no longer read a window at a time, with a page turned for what lay below
        // the newest 500. It is asked which boxes this device lacks, and sends exactly those: all 541, the buried one
        // among them, each once
        expect(w.log.negs.filter(n => n.url === OWN && n.who === 'Ann').length).toBeGreaterThan(0);
        const fetched = w.log.reqs.filter(r => r.url === OWN && r.who === 'Ann' && r.filters.some(f => Array.isArray(f.ids)));
        expect(fetched.length).toBeGreaterThan(1);                     // (in more than one question: it did not stop at the first 200)
        expect(new Set(fetched.flatMap(r => r.filters.flatMap(f => f.ids || []))).has(old.id)).toBe(true);
        expect(w.sent(f => f.url === OWN && f.who === 'Ann' && f.type === 'EVENT')).toBe(541);
        nothingNames(w, [A, B]);
    });

    test('after the cut-off date old-style events are neither asked for nor shown, and the DM check stops asking for them too', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), O = person('Old');
        w.seed([oldDm(O, A, { type: 'chat', text: 'too late', fromName: 'Old' }, NOW_S - 3600)]);
        const a = await device(browser, w, A, { boot: false });
        await a.context.addInitScript(() => {
            // the cut-off has passed for this device
            let cfg;
            Object.defineProperty(window, 'SkateConfig', { configurable: true, get: () => cfg, set: (v) => { cfg = v; if (v) v.sealed = { legacyUntil: '2026-10-01T00:00:00-04:00' }; } });
        });
        await open(a.page, a.app);
        const B = person('Ben');
        const b = await device(browser, w, B);
        await b.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ann'); return SkateChat.sendDm('sealed still works'); }, A.pk);
        await expect.poll(() => texts(a.page, B.pk), { timeout: 15000 }).toEqual(['sealed still works']);
        expect(await thread(a.page, O.pk)).toEqual([]);
        expect(await a.page.evaluate(() => SkateChat.sealedState().legacyOpen)).toBe(false);
        const oldKinds = (r) => r.filters.some(f => (f.kinds || []).some(k => k === 4 || k === 42 || k === 20104));
        expect(w.log.reqs.filter(r => r.who === 'Ann' && oldKinds(r))).toEqual([]);   // Ann's app (past the cut-off) asked for none
        expect(w.log.reqs.filter(r => r.who === 'Ben' && oldKinds(r)).length).toBeGreaterThan(0);   // Ben's (before it) still does
    });

    test('feedback to the dev and the reply, across two devices', async ({ browser }) => {
        const w = world();
        const V = person('Visitor'), D = person('Dev');
        const v = await device(browser, w, V, { settings: { showChats: false }, boot: false });
        await v.app.open();
        const d = await device(browser, w, D);
        for (const p of [v.page, d.page]) await p.evaluate((pk) => { SkateConfig.devPubkey = pk; }, D.pk);
        await v.page.click('#btn-more'); await v.page.click('#btn-feedback');
        await expect(v.page.locator('#devchat-modal')).toBeVisible({ timeout: 20000 });
        await v.page.fill('#devchat-input', 'the rink line is cut off');
        await v.page.click('#devchat-send');
        await expect.poll(() => d.page.evaluate((pk) => (SkateChat.getState().dmThreads[pk]?.messages || []).map(m => [m.text, !!m.data?.ctx]), V.pk), { timeout: 20000 }).toEqual([['the rink line is cut off', true]]);
        await d.page.evaluate((pk) => SkateChat.sendDmTo(pk, { type: 'chat', text: 'fixed, thanks', fromName: 'Dev', toName: 'Visitor' }), V.pk);
        await expect(v.page.locator('#devchat-messages .devchat-msg:not(.mine)')).toContainText('fixed, thanks', { timeout: 20000 });
        nothingNames(w, [V, D]);
        await v.app.noErrors(); await d.app.noErrors();
    });
});
