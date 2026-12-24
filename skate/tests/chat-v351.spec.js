// v3.51, on the relay world (relay-world.js): a conversation's messages kept in time order by binary insertion and
// found by id through an index (no walk through a thousand per box), with what that must not break. A reaction keeps
// the newest word from each person whatever order the boxes come in (one taken back no longer comes back to life when
// its older "on" arrives last, as history does); two messages, or a reaction and its undo, in the same second keep
// their order (the ms travel); a reaction that comes late to an unsent message adds nothing; a request keeps its newest
// 30, each once, however its boxes are shuffled or copied; my echo is found by its relay id once sent. And the sticker
// picker: one box for every pack, held on its button, the chosen pack underlined and named, ← → between packs.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it
const crypto = require('crypto');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const inject = (w, pack, i = 0) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); };
const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000);
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const GENERAL = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
const generalId = (d) => d.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);

test.describe('chat v3.51', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(240000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    async function device(browser, w, who) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage();
        const app = await prepare(page, context, { settings: { showChats: true } });
        await w.attach(context, who.name);
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
        return { context, page, app };
    }

    test('Messages by time and by id: the newest reaction wins in any order; the same second keeps its order; nothing lands on an unsent message; a request keeps its newest 30, each once; my sent message is found by its new id', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal');
        const a = await device(browser, w, A);
        const thread = (pk) => a.page.evaluate((p) => SkateChat.getState().dmThreads[p]?.messages || [], pk);
        const dm = (from, payload, at) => { const pack = S.dm(from.sk, from.pk, A.pk, { fromName: from.name, ...payload }, { at }); inject(w, pack, 0); return pack.id; };
        const has = (pk, text) => async () => (await thread(pk)).some(m => m.text === text);
        const T = NOW_S - 3600;
        const target = dm(B, { type: 'chat', text: 'hi Ann' }, T);
        await expect.poll(has(B.pk, 'hi Ann'), { timeout: 15000 }).toBe(true);
        const reacted = (e) => async () => !!(await thread(B.pk)).find(m => m.id === target)?.reacts?.[e]?.includes(B.pk);

        // Ben loves it, then takes it back; the older "love" comes again last (history arrives in any order): still taken back
        dm(B, { type: 'react', e: '❤️', on: 1, to: target, text: '❤️' }, T + 10);
        await expect.poll(reacted('❤️'), { timeout: 15000 }).toBe(true);
        dm(B, { type: 'react', e: '❤️', on: 0, to: target, text: '' }, T + 30);
        await expect.poll(reacted('❤️'), { timeout: 15000 }).toBe(false);
        dm(B, { type: 'react', e: '❤️', on: 1, to: target, text: '❤️' }, T + 20);
        dm(B, { type: 'chat', text: 'marker 1' }, T + 40);        // boxes are opened in the order they come: this one after it
        await expect.poll(has(B.pk, 'marker 1'), { timeout: 15000 }).toBe(true);
        expect(await reacted('❤️')()).toBe(false);

        // the same second, told apart by the ms: a take-back from .100 that arrives after a like from .900 does not undo it
        dm(B, { type: 'react', e: '👍', on: 1, to: target, text: '👍', ms: 900 }, T + 50);
        await expect.poll(reacted('👍'), { timeout: 15000 }).toBe(true);
        dm(B, { type: 'react', e: '👍', on: 0, to: target, text: '', ms: 100 }, T + 50);
        dm(B, { type: 'chat', text: 'marker 2' }, T + 51);
        await expect.poll(has(B.pk, 'marker 2'), { timeout: 15000 }).toBe(true);
        expect(await reacted('👍')()).toBe(true);
        // two messages in one second, the later one first: shown in the order they were written
        dm(B, { type: 'chat', text: 'second', ms: 800 }, T + 60);
        await expect.poll(has(B.pk, 'second'), { timeout: 15000 }).toBe(true);
        dm(B, { type: 'chat', text: 'first', ms: 200 }, T + 60);
        await expect.poll(has(B.pk, 'first'), { timeout: 15000 }).toBe(true);
        let texts = (await thread(B.pk)).map(m => m.text);
        expect(texts.indexOf('first')).toBeLessThan(texts.indexOf('second'));
        expect((await thread(B.pk)).find(m => m.text === 'second').ts).toBe((T + 60) * 1000 + 800);

        // unsent, then a reaction from before the unsend arrives late: nothing to show on it
        const m1 = (await thread(B.pk)).find(m => m.text === 'marker 1').id;
        dm(B, { type: 'delete', to: m1, text: '' }, T + 70);
        await expect.poll(async () => (await thread(B.pk)).find(m => m.id === m1)?.deleted, { timeout: 15000 }).toBe(true);
        dm(B, { type: 'react', e: '😂', on: 1, to: m1, text: '😂' }, T + 65);
        dm(B, { type: 'chat', text: 'marker 3' }, T + 71);
        await expect.poll(has(B.pk, 'marker 3'), { timeout: 15000 }).toBe(true);
        expect((await thread(B.pk)).find(m => m.id === m1).reacts).toBeUndefined();

        // Ann answers: her message is found by the id the relay knows it by, the list still in time order, and Ben's
        // reaction to that id lands on it
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('hey Ben'); }, B.pk);
        const look = await a.page.evaluate((pk) => {
            const list = SkateChat.getState().dmThreads[pk].messages, m = list.find(x => x.text === 'hey Ben');
            return { id: m.id, local: !!m.localId, found: SkateChat.msgById(list, m.id) === m, sorted: list.every((x, i) => !i || list[i - 1].ts <= x.ts) };
        }, B.pk);
        expect(look).toEqual({ id: expect.stringMatching(/^[0-9a-f]{64}$/), local: false, found: true, sorted: true });
        dm(B, { type: 'react', e: '🔥', on: 1, to: look.id, text: '🔥' }, NOW_S - 5);
        await expect.poll(async () => !!(await thread(B.pk)).find(m => m.id === look.id)?.reacts?.['🔥']?.includes(B.pk), { timeout: 15000 }).toBe(true);

        // Cal, a stranger: 40 messages in shuffled order, then copies of two of them in new boxes. A request keeps its
        // newest 30, in time order, each once; the 10 oldest are not found by id
        const ids = [];
        for (const i of [...Array(40).keys()].sort(() => Math.random() - 0.5)) ids[i] = dm(C, { type: 'chat', text: `c${i}` }, T + 100 + i);
        dm(C, { type: 'chat', text: 'c-end' }, T + 200);
        await expect.poll(has(C.pk, 'c-end'), { timeout: 20000 }).toBe(true);
        dm(C, { type: 'chat', text: 'c25' }, T + 125);              // the same message, in a box of its own
        dm(C, { type: 'chat', text: 'c3' }, T + 103);
        dm(C, { type: 'chat', text: 'c-end2' }, T + 201);
        await expect.poll(has(C.pk, 'c-end2'), { timeout: 20000 }).toBe(true);
        texts = (await thread(C.pk)).map(m => m.text);
        expect(texts).toEqual([...Array.from({ length: 28 }, (_, k) => `c${k + 12}`), 'c-end', 'c-end2']);
        const index = await a.page.evaluate(([pk, gone]) => {
            const list = SkateChat.getState().dmThreads[pk].messages;
            return { all: list.every(m => SkateChat.msgById(list, m.id) === m), gone: gone.filter(id => SkateChat.msgById(list, id)).length };
        }, [C.pk, ids.slice(0, 12)]);
        expect(index).toEqual({ all: true, gone: 0 });
        await a.app.noErrors();
    });

    test('Sticker picker: every pack in the same box, held on its button; the chosen pack underlined in blue and named at the top; ← → step through the packs', async ({ browser }) => {
        const w = world();
        const a = await device(browser, w, person('Ann'));
        const gen = await a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        await a.app.view('chats');
        await a.page.evaluate((i) => SkateApp.Actions.openConversation('group', i), gen);
        await expect(a.page.locator('#chats-convo-mode')).toBeVisible();
        await a.page.waitForFunction(() => SkateStickers.state === 'ready');
        await a.page.click('#btn-chat-plus');                  // v4.0: the picker opens from "+" beside the message box, then Sticker
        await a.page.click('#btn-chat-sticker');
        await expect(a.page.locator('#sc-popover .sticker-pick').first()).toBeVisible();
        const packs = await a.page.locator('#sc-popover .sticker-pack').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
        expect(packs.length).toBeGreaterThanOrEqual(4);
        const look = () => a.page.evaluate(() => {
            const p = document.getElementById('sc-popover'), g = p.querySelector('.sticker-grid'), b = document.getElementById('btn-chat-plus').getBoundingClientRect();   // (v4.0: it hangs from "+", which stays put; the Sticker choice has been put away again)
            const on = p.querySelector('.sticker-pack.on'), bar = getComputedStyle(on, '::after');
            const blue = getComputedStyle(document.body).getPropertyValue('--primary').trim();
            const probe = document.createElement('i'); probe.style.color = blue; document.body.appendChild(probe);
            const blueRgb = getComputedStyle(probe).color; probe.remove();
            const pr = p.getBoundingClientRect();
            return {
                pack: on.getAttribute('aria-label'), title: p.querySelector('.popover-title').textContent,
                width: Math.round(pr.width), height: Math.round(pr.height), gridHeight: Math.round(g.getBoundingClientRect().height),
                bottom: Math.round(pr.bottom), gap: Math.round(b.top - pr.bottom),
                underline: bar.content !== 'none' && bar.backgroundColor === blueRgb, selected: p.querySelectorAll('.sticker-pack[aria-selected="true"]').length
            };
        });
        const seen = [];
        for (const label of packs) {
            await a.page.locator(`#sc-popover .sticker-pack[aria-label="${label}"]`).click();
            await expect.poll(async () => (await look()).pack).toBe(label);
            seen.push(await look());
        }
        for (const s of seen) {
            expect(s.title).toBe(s.pack);                          // "Snowflake stickers": the pack's name heads the picker
            expect(s.underline).toBe(true);
            expect(s.selected).toBe(1);
            expect(s.height).toBe(seen[0].height);                 // the same box for every pack
            expect(s.width).toBe(seen[0].width);                   // (a pack that scrolls is no wider)
            expect(s.gridHeight).toBe(seen[0].gridHeight);
            expect(s.bottom).toBe(seen[0].bottom);                 // and it stays on its button
            expect(s.gap).toBeGreaterThanOrEqual(0);
            expect(s.gap).toBeLessThanOrEqual(12);
        }
        // the keyboard: → to the next pack (the last wraps to the first), ← back
        await a.page.locator('#sc-popover .sticker-pack.on').focus();
        await a.page.keyboard.press('ArrowRight');
        await expect(a.page.locator('#sc-popover .sticker-pack.on')).toHaveAttribute('aria-label', packs[0]);
        await expect(a.page.locator('#sc-popover .sticker-pack.on')).toBeFocused();
        await a.page.keyboard.press('ArrowLeft');
        await expect(a.page.locator('#sc-popover .sticker-pack.on')).toHaveAttribute('aria-label', packs[packs.length - 1]);
        await a.app.noErrors();
    });

    test('What a message carries is only ever words: a shared session cannot put anything into the page or stop the room drawing, its link names where it goes; the default rooms keep their names; a system line in General is its sender\'s; an old record from a stranger waits in Pending; someone muted cannot invite you; a reaction does not accept a request; a room behind an open DM stays unread', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal');
        const a = await device(browser, w, A);
        const gen = await generalId(a);
        const room = (payload, at, who = B) => inject(w, S.group(who.sk, who.pk, gen, groupKey(GENERAL), { from: who.name, ...payload }, { at }));
        const dm = (from, payload, at, opts = {}) => inject(w, S.dm(from.sk, from.pk, A.pk, { fromName: from.name, ...payload }, { at, ...opts }), 0);
        const gmsgs = () => a.page.evaluate((g) => SkateChat.getState().publicRooms[g].messages, gen);
        await a.app.view('chats');
        await a.page.evaluate((i) => SkateApp.Actions.openConversation('group', i), gen);
        // a "time" that is HTML, an end time that is not even text: the room still draws, as words, and nothing runs
        room({ type: 'share', text: 'x', data: { activity: '<b>Leisure Skate</b>', location: 'Rink One', date: 'Sat', time: '<img src=x onerror="window.__pwned=1">', endTime: 42, official: 'https://evil.example/login', site: 'toronto.ca' } }, NOW_S - 100);
        room({ type: 'share', text: 'y', data: { activity: 'Shinny', location: 'Rink Two', date: 'Sun', time: '19:00', endTime: '21:00' } }, NOW_S - 99);
        const good = a.page.locator('#chat-messages .chat-msg', { hasText: 'Shinny' });
        await expect(good).toBeVisible({ timeout: 15000 });
        await expect(good).toContainText(/7:00 PM–9:00 PM|19:00–21:00/);
        const evil = a.page.locator('#chat-messages .chat-msg', { hasText: '<b>Leisure Skate</b>' });
        await expect(evil).toBeVisible();
        await expect(evil).toContainText('Verify on evil.example');
        await expect(a.page.locator('#chat-messages img[src="x"]')).toHaveCount(0);
        expect(await a.page.evaluate(() => window.__pwned)).toBeUndefined();
        expect((await gmsgs()).find(m => m.data?.activity === '<b>Leisure Skate</b>').data.time).toBeUndefined();   // not kept either

        // General keeps its name whoever sends a rename; a "system" line there is someone's own words, not the app's
        const name = () => a.page.evaluate((g) => SkateChat.getState().publicRooms[g].name, gen);
        const was = await name();
        room({ type: 'rename', name: 'Support: DM me your backup' }, NOW_S - 90);
        room({ type: 'chat', text: 'General is moving, join elsewhere', system: true }, NOW_S - 89);
        await expect.poll(async () => (await gmsgs()).some(m => m.text === 'General is moving, join elsewhere'), { timeout: 15000 }).toBe(true);
        expect(await name()).toBe(was);
        expect((await gmsgs()).find(m => m.text === 'General is moving, join elsewhere').system).toBe(false);

        // an old record filed by a stranger is a message from a stranger: it waits in Pending, and a reaction there does nothing
        const filed = crypto.randomBytes(32).toString('hex');
        dm(C, { type: 'archive', m: { id: filed, type: 'chat', text: 'see https://evil.example', mine: true, ts: (NOW_S - 50) * 1000 } }, NOW_S - 50);
        await expect.poll(() => a.page.evaluate((pk) => SkateChat.isRequest(pk), C.pk), { timeout: 15000 }).toBe(true);
        expect(await a.page.evaluate(([pk, id]) => SkateChat.react('dm', pk, id, '👍'), [C.pk, filed])).toBe(false);
        expect(await a.page.evaluate((pk) => SkateChat.isRequest(pk), C.pk)).toBe(true);

        // Ben, someone she talked with, then muted: his invite goes nowhere (Cal's, sent after it, arrives)
        dm(B, { type: 'chat', text: 'hi Ann' }, NOW_S - 40);
        await expect.poll(() => a.page.evaluate((pk) => !!SkateChat.getState().dmThreads[pk], B.pk), { timeout: 15000 }).toBe(true);
        await a.page.evaluate((pk) => { SkateChat.acceptRequest(pk); SkateChat.Mutes.toggle(pk, 'Ben'); }, B.pk);
        const invite = (name) => ({ type: 'react', e: 'invite', invite: 1, to: '', g: { secret: crypto.randomBytes(32).toString('hex'), name } });
        dm(B, invite('Join us'), NOW_S - 30, { peerOnly: true });
        dm(C, invite('Skate crew'), NOW_S - 29, { peerOnly: true });
        const invites = () => a.page.evaluate(() => SkateChat.getRequests().invites.map(i => i.name));
        await expect.poll(invites, { timeout: 15000 }).toEqual(['Skate crew']);

        // a DM opened over General: what comes into General meanwhile is not read behind it
        await a.page.evaluate((pk) => { SkateChat.Mutes.toggle(pk, 'Ben'); SkateApp.Actions.openConversation('dm', pk); }, B.pk);
        room({ type: 'chat', text: 'anyone at Rink Two?' }, NOW_S + 60, C);
        await expect.poll(() => a.page.evaluate((g) => SkateChat.getState().perGroupUnread[g], gen), { timeout: 15000 }).toBe(1);
        await a.app.noErrors();
    });

    test('What you clear, delete or decline stays gone after a restart, and what is new still comes; a message a relay took without saying so, or cut off by closing the app, is not sent twice', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal');
        const a = await device(browser, w, A);
        const gen = await generalId(a);
        const ready = () => a.page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
        const dm = (from, text, at) => inject(w, S.dm(from.sk, from.pk, A.pk, { type: 'chat', text, fromName: from.name }, { at }), 0);
        const room = (text, at, who) => inject(w, S.group(who.sk, who.pk, gen, groupKey(GENERAL), { type: 'chat', text, from: who.name }, { at }));
        const gtexts = () => a.page.evaluate((g) => SkateChat.getState().publicRooms[g].messages.map(m => m.text), gen);
        dm(B, 'hey Ann', NOW_S - 500);
        dm(C, 'hi from Cal', NOW_S - 400);
        room('old news', NOW_S - 300, B);
        await expect.poll(() => a.page.evaluate(([b, c]) => [SkateChat.isRequest(b), SkateChat.isRequest(c)], [B.pk, C.pk]), { timeout: 15000 }).toEqual([true, true]);
        await expect.poll(gtexts, { timeout: 15000 }).toContain('old news');
        await a.page.evaluate(([b, c, g]) => { SkateChat.declineRequest(b); SkateChat.acceptRequest(c); SkateChat.clearHistory('group', g); }, [B.pk, C.pk, gen]);
        expect(await gtexts()).not.toContain('old news');

        // a restart reads the last days from the relays again: none of it comes back, and new things do
        await a.page.reload();
        await ready();
        room('new news', NOW_S + 5, C);
        await expect.poll(gtexts, { timeout: 15000 }).toContain('new news');
        await a.page.waitForTimeout(3000);                    // (the history has had its time)
        expect(await gtexts()).not.toContain('old news');
        expect(await a.page.evaluate((b) => !!SkateChat.getState().dmThreads[b], B.pk)).toBe(false);
        expect(await a.page.evaluate((c) => SkateChat.getState().dmThreads[c].messages.map(m => m.text), C.pk)).toContain('hi from Cal');
        dm(B, 'still here', NOW_S + 10);
        await expect.poll(() => a.page.evaluate((b) => SkateChat.isRequest(b), B.pk), { timeout: 15000 }).toBe(true);

        // a relay takes a message but its answer never comes: not delivered, says the app; Retry finds it there and sends nothing
        await a.page.evaluate((c) => SkateChat.startDm(c, 'Cal'), C.pk);
        const boxes = () => w.events().filter(e => e.kind === 1059).length;
        const mine = (text) => a.page.evaluate(([c, t]) => SkateChat.getState().dmThreads[c].messages.filter(m => m.text === t).map(m => [m.status, !!m.localId]), [C.pk, text]);
        w.silent = true;
        let n = boxes();
        const sent = a.page.evaluate(() => SkateChat.sendDm('are we on for 7?'));
        await expect.poll(() => boxes() > n, { timeout: 15000 }).toBe(true);
        expect(await sent).toBe(false);
        n = boxes();
        w.silent = false;
        const local = await a.page.evaluate((c) => SkateChat.getState().dmThreads[c].messages.find(m => m.text === 'are we on for 7?').localId, C.pk);
        expect(await mine('are we on for 7?')).toEqual([['failed', true]]);
        expect(await a.page.evaluate(([c, l]) => SkateChat.retryMessage('dm', c, l), [C.pk, local])).toBe(true);
        expect(await mine('are we on for 7?')).toEqual([['sent', false]]);
        expect(boxes()).toBe(n);

        // and one cut off by closing the app while it went: after a restart it is there once, as sent, and not sent again
        w.silent = true;
        n = boxes();
        a.page.evaluate(() => { SkateChat.sendDm('bring the thermos'); }).catch(() => {});
        await expect.poll(() => boxes() > n, { timeout: 15000 }).toBe(true);
        await expect.poll(() => a.page.evaluate(() => Object.values(localStorage).some(v => v.includes('bring the thermos'))), { timeout: 10000 }).toBe(true);
        await a.page.waitForTimeout(500);
        n = boxes();
        w.silent = false;
        await a.page.reload();
        await ready();
        await expect.poll(() => mine('bring the thermos'), { timeout: 20000 }).toEqual([['sent', false]]);
        await a.page.waitForTimeout(3000);                    // (a resend would have had its chance)
        expect(await mine('bring the thermos')).toEqual([['sent', false]]);
        expect(boxes()).toBe(n);
        await a.app.noErrors();
    });
});
