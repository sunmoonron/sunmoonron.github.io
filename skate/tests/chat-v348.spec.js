// v3.48, between separate browsers on the relay world (relay-world.js): jay stickers (pictures listed in
// assets/stickers/stickers.json; only the name travels; an unknown one, or one whose picture cannot load, shows its
// words), a busy room that holds still (no flicker: a name never flips back, nothing is remade for nothing), polls (made in the poll maker, one tap to vote, a change of mind, several picks,
// forged picks ignored), "I'm going" on a shared session, pins (for a while or until unpinned; never in the default
// rooms; a pin that ran out is gone), notifications per chat (off for a while, then back), search in a chat, chat
// text size, and people joining in a row read as one line.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it
const { oldPing } = require('./trust-tools');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const inject = (w, pack, i = 0) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); };
const GENERAL = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');

test.describe('chat v3.48', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(300000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    async function device(browser, w, who, { settings = {}, before = null } = {}) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage();
        const app = await prepare(page, context, { settings: { showChats: true, ...settings } });
        await w.attach(context, who.name);
        if (before) await before(context);
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
        return { context, page, app };
    }
    async function openConv(d, kind, id) {
        await d.app.view('chats');
        await d.page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]);
        await expect(d.page.locator('#chats-convo-mode')).toBeVisible();
    }
    /** Ann and Ben in a DM both have accepted. */
    async function pair(browser, w, { beforeB = null } = {}) {
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B, { before: beforeB });
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('hi Ben'); }, B.pk);
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.isRequest(pk), A.pk), { timeout: 15000 }).toBe(true);
        await b.page.evaluate((pk) => SkateChat.acceptRequest(pk), A.pk);
        return { A, B, a, b };
    }
    const dmMsgs = (d, pk) => d.page.evaluate((p) => SkateChat.getState().dmThreads[p]?.messages || [], pk);
    const menuItem = (d, t) => d.page.locator('#sc-popover .popover-item', { hasText: t });
    /** v4.0: the sticker picker opens from "+" beside the message box (Photo, Sticker, Poll), then Sticker. */
    const openStickers = async (d) => { await d.page.click('#btn-chat-plus'); await d.page.click('#btn-chat-sticker'); };

    test('Stickers: the picker lists stickers.json; only the name travels; it shows as its picture with no bubble; a name this app does not list, or a picture it cannot get, shows its words', async ({ browser }) => {
        const w = world();
        // Ben's phone cannot get one picture (offline when it was fetched, say)
        const { A, B, a, b } = await pair(browser, w, { beforeB: (ctx) => ctx.route('**/assets/stickers/love.webp*', (r) => r.abort()) });
        await openConv(a, 'dm', B.pk);
        // v4.0: stickers are one of the things "+" offers: a tile with one of the jays on it, over its word
        await a.page.click('#btn-chat-plus');
        await expect(a.page.locator('#btn-chat-sticker img')).toBeVisible();
        // the jay stands in the middle of its tile, whole, over the word (v3.48.1: it sat in the top left corner of its button)
        const off = await a.page.evaluate(() => {
            const b = document.getElementById('btn-chat-sticker').getBoundingClientRect(), i = document.querySelector('#btn-chat-sticker img').getBoundingClientRect(), w = document.querySelector('#btn-chat-sticker > span:last-child').getBoundingClientRect();
            return [Math.abs((b.left + b.right) / 2 - (i.left + i.right) / 2), i.top >= b.top && i.bottom <= w.top && w.bottom <= b.bottom, i.width, document.querySelector('#btn-chat-sticker > span:last-child').textContent];
        });
        expect(off[0]).toBeLessThan(1.5); expect(off[1]).toBe(true); expect(off[2]).toBeGreaterThanOrEqual(32); expect(off[3]).toBe('Sticker');
        await a.page.click('#btn-chat-sticker');
        // v3.49: a tab per pack, the jay's first and open
        await expect(a.page.locator('#sc-popover .sticker-pack')).toHaveCount(4);
        await expect(a.page.locator('#sc-popover .sticker-pack.on')).toHaveAttribute('aria-label', 'Blue jay stickers');
        await expect(a.page.locator('#sc-popover .sticker-pick')).toHaveCount(13);
        await expect.poll(() => a.page.evaluate(() => [...document.querySelectorAll('#sc-popover .sticker-pick img')].every(i => i.complete && i.naturalWidth === 320))).toBe(true);
        await a.page.locator('#sc-popover .sticker-pick[title="LOL"]').click();
        // v3.49.1: the picture you sent keeps its <img> from ⏳ to ✓ (a remade one flashes while it decodes again)
        await a.page.evaluate(() => { const im = document.querySelector('#chat-messages img.sticker'); if (im) im.__probe = 1; });
        await expect.poll(() => a.page.evaluate(() => [...document.querySelectorAll('#chat-messages .chat-msg.mine')].some(m => m.querySelector('img.sticker') && !m.querySelector('.msg-tick.pending'))), { timeout: 15000 }).toBe(true);
        expect(await a.page.evaluate(() => document.querySelector('#chat-messages img.sticker')?.__probe)).toBe(1);
        await expect.poll(async () => (await dmMsgs(b, A.pk)).filter(m => m.sticker).map(m => [m.sticker, m.text]), { timeout: 15000 }).toEqual([['lol', '[LOL]']]);
        // another pack: its tab, its stickers, its tag in the words
        await openStickers(a);
        await a.page.locator('#sc-popover .sticker-pack[aria-label="Raccoon stickers"]').click();
        await expect(a.page.locator('#sc-popover .sticker-pack.on')).toHaveAttribute('aria-label', 'Raccoon stickers');
        await expect(a.page.locator('#sc-popover .sticker-pick')).toHaveCount(8);
        await a.page.locator('#sc-popover .sticker-pick[title="Mine!"]').click();
        await expect.poll(async () => (await dmMsgs(b, A.pk)).filter(m => m.sticker).map(m => [m.sticker, m.text]), { timeout: 15000 }).toEqual([['lol', '[LOL]'], ['raccoon-mine', '[Raccoon Mine!]']]);
        await openStickers(a);
        await expect(a.page.locator('#sc-popover .sticker-pack.on')).toHaveAttribute('aria-label', 'Raccoon stickers');   // the pack last opened
        await a.page.keyboard.press('Escape');
        await openConv(b, 'dm', A.pk);
        const pic = b.page.locator('.chat-msg.sticker-msg img.sticker').first();
        await expect(b.page.locator('.chat-msg.sticker-msg img.sticker')).toHaveCount(2);
        await expect(pic).toHaveAttribute('alt', 'LOL sticker');
        await expect(pic).toHaveAttribute('src', /^assets\/stickers\/lol\.webp\?v=\d+$/);
        await expect.poll(() => pic.evaluate(i => i.complete && i.naturalWidth)).toBe(320);
        // a newer app's sticker this one does not list: its words show
        await a.page.evaluate(() => SkateChat.sendDm('[Unicorn dance]', null, { sticker: 'unicorn-dance' }));
        await expect(b.page.locator('.chat-msg', { hasText: '[Unicorn dance]' })).toHaveCount(1, { timeout: 15000 });
        await expect(b.page.locator('.chat-msg.sticker-msg')).toHaveCount(2);
        // a listed sticker whose picture this phone cannot get: its words too
        await a.page.evaluate(() => SkateApp.Actions.sendSticker('love'));
        await expect(b.page.locator('.chat-msg .sticker-words', { hasText: '[Love u]' })).toHaveCount(1, { timeout: 15000 });
        await expect(b.page.locator('.chat-msg.sticker-msg')).toHaveCount(2);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('Stickers in General: every one sends even where the word filter would flag its words (it flagged "💫 Oof"), and none is shown to the filter; typed words, and other words under a sticker name, are still checked', async ({ browser }) => {
        const w = world();
        const a = await device(browser, w, person('Ann'));
        // a third-party filter that calls everything a swear, and counts what it is shown
        let shown = 0;
        await a.context.route('https://vector.profanity.dev/**', (r) => { shown++; r.fulfill({ status: 200, contentType: 'application/json', body: '{"isProfanity":true,"score":0.9}' }); });
        await a.context.route('https://www.purgomalum.com/**', (r) => { shown++; r.fulfill({ status: 200, contentType: 'text/plain', body: 'true' }); });
        const gen = await a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        await openConv(a, 'group', gen);
        await a.page.waitForFunction(() => SkateStickers.state === 'ready');
        expect(await a.page.evaluate(() => SkateChat.sendMessage('hello all'))).toBe(null);
        expect(shown).toBe(1);
        expect(await a.page.evaluate(() => SkateChat.sendMessage('anything at all', null, { sticker: 'lol' }))).toBe(null);
        expect(shown).toBe(2);
        const ids = await a.page.evaluate(() => SkateStickers.list.map(s => s.id));
        for (const id of ids) await a.page.evaluate((i) => SkateApp.Actions.sendSticker(i), id);
        const sent = () => a.page.evaluate((g) => SkateChat.getState().publicRooms[g].messages.filter(m => m.sticker && !m.localId).map(m => [m.sticker, m.text]), gen);
        await expect.poll(async () => (await sent()).length, { timeout: 90000 }).toBe(ids.length);
        const words = await a.page.evaluate(() => Object.fromEntries(SkateStickers.list.map(s => [s.id, SkateStickers.words(s.id)])));
        expect(words['raccoon-mine']).toBe('[Raccoon Mine!]');
        expect(words.lol).toBe('[LOL]');
        for (const [id, text] of await sent()) expect(text).toBe(words[id]);
        expect(shown).toBe(2);
        await expect(a.page.locator('#chat-messages img.sticker')).toHaveCount(ids.length);
        await a.app.noErrors();
    });

    test('Sticker picker on a short window: the head and pack tabs stay put, only the stickers scroll, and the last row comes fully into view', async ({ browser }) => {
        const w = world();
        const a = await device(browser, w, person('Ann'));
        await a.page.setViewportSize({ width: 672, height: 409 });
        const gen = await a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        await openConv(a, 'group', gen);
        await a.page.waitForFunction(() => SkateStickers.state === 'ready');
        await openStickers(a);
        await expect(a.page.locator('#sc-popover .sticker-pick')).toHaveCount(13);
        const fit = () => a.page.evaluate(() => {
            const p = document.getElementById('sc-popover'), g = p.querySelector('.sticker-grid'), last = [...g.children].pop();
            g.scrollTop = g.scrollHeight;
            const pr = p.getBoundingClientRect(), gr = g.getBoundingClientRect(), lr = last.getBoundingClientRect();
            return { popScrolls: p.scrollHeight > p.clientHeight + 1, inGrid: lr.bottom <= gr.bottom + 1, inPop: gr.bottom <= pr.bottom + 1, inWindow: pr.bottom <= innerHeight, tabsShown: p.querySelector('.sticker-packs').getBoundingClientRect().top >= pr.top };
        });
        await expect.poll(fit).toEqual({ popScrolls: false, inGrid: true, inPop: true, inWindow: true, tabsShown: true });
        await a.page.locator('#sc-popover .sticker-pack[aria-label="Snowflake stickers"]').click();
        await expect.poll(fit).toEqual({ popScrolls: false, inGrid: true, inPop: true, inWindow: true, tabsShown: true });
        await a.app.noErrors();
    });

    test('Sticker list: every sticker listed has its picture (320 px WebP), every picture is listed, the ids are ones a message may carry, every pack is real, and the words in brackets stand for one sticker each', async () => {
        const dir = path.join(__dirname, '..', 'assets', 'stickers');
        const data = JSON.parse(fs.readFileSync(path.join(dir, 'stickers.json'), 'utf8'));
        const list = data.stickers;
        const ids = list.map(s => s.id);
        expect(ids.length).toBeGreaterThanOrEqual(38);
        const packs = new Map(data.packs.map(p => [p.id, p]));
        expect([...packs.keys()]).toEqual(['jay', 'flake', 'tower', 'raccoon']);
        expect(packs.get('jay').tag).toBe('');
        for (const p of packs.values()) {
            expect(p.id).toMatch(/^[a-z][a-z0-9-]{1,23}$/);
            expect(list.some(s => s.id === p.icon && s.pack === p.id)).toBe(true);
            expect(list.filter(s => s.pack === p.id).map(s => s.label)).toContain("Let's skate!");   // every pack can say it
        }
        const words = list.map(s => { const tag = packs.get(s.pack)?.tag; return (tag ? `[${tag} ${s.label}]` : `[${s.label}]`).toLowerCase(); });
        expect(new Set(words).size).toBe(words.length);
        expect(new Set(ids).size).toBe(ids.length);
        for (const s of list) {
            expect(s.id).toMatch(/^[a-z][a-z0-9-]{1,23}$/);
            expect(packs.has(s.pack)).toBe(true);
            expect(s.label.length).toBeGreaterThan(0);
            expect(s.label.length).toBeLessThanOrEqual(24);
            expect(Number.isInteger(s.v) && s.v >= 1).toBe(true);
            const buf = fs.readFileSync(path.join(dir, s.id + '.webp'));
            expect(buf.subarray(0, 4).toString()).toBe('RIFF');
            expect(buf.subarray(8, 12).toString()).toBe('WEBP');
            expect(buf.length).toBeLessThan(60 * 1024);
        }
        const pictures = fs.readdirSync(dir).filter(f => f.endsWith('.webp')).map(f => f.slice(0, -5)).sort();
        expect(pictures).toEqual([...ids].sort());
    });

    test('A busy room holds still: a name never flips back to an older one; updates that change nothing leave the member chips and the header alone; "here" and "bye" pings change nothing', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        const gen = await a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        const key = groupKey(GENERAL), t = Math.floor(new Date(NOW_ISO).getTime() / 1000);
        const said = (text, from, at) => inject(w, S.group(B.sk, B.pk, gen, key, { type: 'chat', text, from }, { at }));
        const benName = () => a.page.evaluate(([g, pk]) => SkateChat.getRoster(g).find(r => r.pubkey === pk)?.name || null, [gen, B.pk]);
        const has = (text) => a.page.evaluate(([g, x]) => SkateChat.getState().publicRooms[g].messages.some(m => m.text === x), [gen, text]);
        // he renamed himself; his newer message reaches this phone first, the older one after (history comes newest first)
        said('new me', 'HandsomeBen 🙈', t - 60);
        await expect.poll(benName, { timeout: 15000 }).toBe('HandsomeBen 🙈');
        said('old me', 'Ben', t - 3600);
        await expect.poll(() => has('old me'), { timeout: 15000 }).toBe(true);
        expect(await benName()).toBe('HandsomeBen 🙈');
        await openConv(a, 'group', gen);
        const people = async () => { await a.page.click('#btn-chat-menu'); await expect(a.page.locator('#members-list .member-chip', { hasText: 'HandsomeBen 🙈' })).toHaveCount(1); await a.page.keyboard.press('Escape'); };   // (v4.2: in the conversation's sheet)
        await people();
        // watch the header while the app updates five times over, and while he says "bye" and "here"
        await a.page.evaluate(() => {
            window.__churn = 0;
            const mo = new MutationObserver((l) => { window.__churn += l.length; });
            ['chat-title', 'chat-status-text', 'chat-privacy-hint'].forEach(id => mo.observe(document.getElementById(id), { subtree: true, childList: true, characterData: true, attributes: true }));
        });
        for (let i = 0; i < 5; i++) await a.page.evaluate(() => SkateApp.Render.chatUI(SkateChat.getState()));
        // (v4.0: the chat's own code makes no ping any more; these are made as an app from before v3.48 makes them)
        for (const sw of ['bye', 'on', 'bye']) {
            const ping = oldPing(B, gen, GENERAL, { s: sw, from: 'HandsomeBen 🙈' });
            expect(ping.kind).toBe(21059);
            w.inject(ping);
        }
        await a.page.evaluate(() => SkateChat.sendMessage('still here'));
        await expect(a.page.locator('.chat-msg', { hasText: 'still here' })).toHaveCount(1, { timeout: 15000 });
        await a.page.waitForTimeout(1500);
        expect(await a.page.evaluate(() => window.__churn)).toBe(0);
        await people();
        await a.app.noErrors();
    });

    test('The chat list holds still (v3.50.2): updates that change nothing leave every row alone, the row under a resting pointer keeps its hover, a new message changes only its own row; the room cards in Discover too', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        const gen = await a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        await a.app.view('chats');
        const row = a.page.locator(`#conversation-list li[data-id="${gen}"]`);
        await expect(row).toBeVisible();
        await a.page.evaluate(() => {
            window.__churn = [0, 0];
            const watch = (id, k) => { document.querySelectorAll(`#${id} > *`).forEach(n => { n.__probe = 1; }); new MutationObserver((l) => { window.__churn[k] += l.length; }).observe(document.getElementById(id), { childList: true, subtree: true, characterData: true, attributes: true }); };
            watch('conversation-list', 0); watch('discover-rooms', 1);
        });
        for (let i = 0; i < 5; i++) await a.page.evaluate(() => SkateApp.Render.chatUI(SkateChat.getState()));
        expect(await a.page.evaluate(() => window.__churn)).toEqual([0, 0]);
        // the pointer rests on General while the app updates: the same row, still hovered
        await row.hover();
        for (let i = 0; i < 3; i++) await a.page.evaluate(() => SkateApp.Render.chatUI(SkateChat.getState()));
        expect(await row.evaluate(n => n.__probe === 1 && n.matches(':hover'))).toBe(true);
        // a new message in General: General's row changes, every other row is the very same element
        inject(w, S.group(B.sk, B.pk, gen, groupKey(GENERAL), { type: 'chat', text: 'hello list', from: 'Ben' }, {}));
        await expect(row).toContainText('hello list', { timeout: 15000 });
        expect(await a.page.evaluate((g) => [...document.querySelectorAll('#conversation-list > li')].filter(n => n.dataset.id !== g).every(n => n.__probe === 1), gen)).toBe(true);
        await a.app.noErrors();
    });

    test('The thread stays where you put it: scrolled up a little, updates and new messages leave you there (a pill says what came); at the bottom it follows; what you send always shows; a click beside a bubble opens nothing, a click on it opens its menu', async ({ browser }) => {
        const w = world();
        const { A, B, a, b } = await pair(browser, w);
        const long = (i) => `Message ${i}: ` + 'the ice at the square is smooth tonight and the lights are on, '.repeat(4);
        await b.page.evaluate((pk) => SkateChat.startDm(pk, 'Ann'), A.pk);
        for (let i = 1; i <= 10; i++) await b.page.evaluate((t) => SkateChat.sendDm(t), long(i));
        await b.page.evaluate(() => SkateChat.sendDm('short one'));
        await openConv(a, 'dm', B.pk);
        await expect(a.page.locator('.chat-msg', { hasText: 'short one' })).toHaveCount(1, { timeout: 20000 });
        const gap = () => a.page.evaluate(() => { const m = document.getElementById('chat-messages'); return Math.round(m.scrollHeight - m.scrollTop - m.clientHeight); });
        expect(await a.page.evaluate(() => { const m = document.getElementById('chat-messages'); return m.scrollHeight > m.clientHeight + 200; })).toBe(true);
        await expect.poll(gap).toBeLessThan(4);
        // a little way up (40 px, well inside the old 80 px "near the bottom")
        await a.page.locator('#chat-messages').hover({ position: { x: 60, y: 60 } });
        await a.page.mouse.wheel(0, -40);
        await expect.poll(gap).toBeGreaterThan(30);
        const before = await gap();
        for (let i = 0; i < 3; i++) await a.page.evaluate(() => SkateApp.Render.chatUI(SkateChat.getState()));
        await b.page.evaluate(() => SkateChat.sendDm('while you were up'));
        await expect(a.page.locator('.chat-msg', { hasText: 'while you were up' })).toHaveCount(1, { timeout: 15000 });
        await a.page.waitForTimeout(400);
        expect(await gap()).toBeGreaterThanOrEqual(before);
        // v4.0: the pill of words is a chip of ice with the number on it (a number only where the messages are yours, as here)
        await expect(a.page.locator('#jump-pill')).toBeVisible();
        await expect(a.page.locator('#jump-pill')).toHaveAttribute('aria-label', 'Jump to the latest message. 1 new message');
        await expect(a.page.locator('#jump-pill .sc-badge')).toHaveText('1');
        // back at the bottom, it follows again
        await a.page.locator('#jump-pill').click();
        await expect.poll(gap).toBeLessThan(4);
        await b.page.evaluate(() => SkateChat.sendDm('and now you follow'));
        await expect(a.page.locator('.chat-msg', { hasText: 'and now you follow' })).toHaveCount(1, { timeout: 15000 });
        await expect.poll(gap).toBeLessThan(4);
        // well up the thread, what you send still shows
        await a.page.locator('#chat-messages').hover({ position: { x: 60, y: 60 } });
        await a.page.mouse.wheel(0, -400);
        await expect.poll(gap).toBeGreaterThan(300);
        await a.page.fill('#chat-input', 'mine, from up there');
        await a.page.click('#btn-send');
        await expect(a.page.locator('.chat-msg.mine', { hasText: 'mine, from up there' })).toHaveCount(1);
        await expect.poll(gap).toBeLessThan(4);
        // a message's menu stays open when a new message arrives (the thread does not move under it; the pill says so)
        await a.page.locator('.chat-msg.mine', { hasText: 'mine, from up there' }).locator('.bubble').click();
        await expect(a.page.locator('#sc-popover .popover-item').first()).toBeVisible();
        await b.page.evaluate(() => SkateChat.sendDm('while your menu was open'));
        await expect(a.page.locator('.chat-msg', { hasText: 'while your menu was open' })).toHaveCount(1, { timeout: 15000 });
        await a.page.waitForTimeout(300);
        await expect(a.page.locator('#sc-popover .popover-item').first()).toBeVisible();
        await expect(a.page.locator('#jump-pill')).toBeVisible();
        await a.page.keyboard.press('Escape');
        // the empty row beside a bubble is just space; the bubble opens its menu
        const row = a.page.locator('.chat-msg', { hasText: 'short one' });
        const bubble = row.locator('.bubble');
        await bubble.scrollIntoViewIfNeeded();
        const rb = await row.boundingBox(), bb = await bubble.boundingBox();
        expect(rb.x + rb.width - (bb.x + bb.width)).toBeGreaterThan(60);
        await a.page.mouse.click(bb.x + bb.width + (rb.x + rb.width - bb.x - bb.width) / 2, bb.y + bb.height / 2);
        await a.page.waitForTimeout(300);
        await expect(a.page.locator('#sc-popover .popover-item')).toHaveCount(0);
        await bubble.click();
        await expect(a.page.locator('#sc-popover .popover-item').first()).toBeVisible();
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('Polls: made in the poll maker, one tap to vote, results on both sides, a change of mind, several picks, forged picks ignored', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        const { groupId, invite } = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Rink crew' }));
        const b = await device(browser, w, B);
        await b.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, invite.url);
        await openConv(a, 'group', groupId);
        await a.page.click('#btn-chat-menu');
        await menuItem(a, 'Make a poll').click();
        await expect(a.page.locator('#btn-poll-send')).toBeDisabled();
        await a.page.fill('#poll-q', 'Which rink Saturday?');
        await a.page.locator('#poll-opts input').nth(0).fill('Harbourfront');
        await a.page.locator('#poll-opts input').nth(1).fill('Nathan Phillips');
        await a.page.click('#btn-poll-add');
        await a.page.locator('#poll-opts input').nth(2).fill('Greenwood');
        await a.page.click('#btn-poll-send');
        const pollId = async (d) => (await d.page.evaluate((g) => SkateChat.getState().groups[g]?.messages || [], groupId)).find(m => m.type === 'poll' && !m.localId)?.id;
        await expect.poll(() => pollId(b), { timeout: 15000 }).toBeTruthy();
        const pid = await pollId(b);
        await openConv(b, 'group', groupId);
        const opt = (d, i) => d.page.locator(`.chat-msg[data-mid="${pid}"] .poll-opt[data-vote="${i}"]`);
        await expect(b.page.locator(`.chat-msg[data-mid="${pid}"] .poll-q`)).toHaveText('Which rink Saturday?');
        await opt(b, 1).click();
        await expect(opt(a, 1).locator('.poll-n')).toHaveText('1', { timeout: 15000 });
        await expect(opt(b, 1)).toHaveClass(/mine/);
        await opt(a, 1).click();
        await expect(opt(b, 1).locator('.poll-n')).toHaveText('2', { timeout: 15000 });
        await opt(b, 2).click();                                                                    // Ben changes his mind: one pick on this poll
        await expect(opt(a, 1).locator('.poll-n')).toHaveText('1', { timeout: 15000 });
        await expect(opt(a, 2).locator('.poll-n')).toHaveText('1');
        await expect(a.page.locator(`.chat-msg[data-mid="${pid}"] .poll-foot`)).toHaveText('2 votes · pick one');
        // a forged vote: picks out of range, and two picks on a one-pick poll, count as at most one real pick
        const secret = await a.page.evaluate((g) => SkateChat.getState().groups[g].secret, groupId);
        inject(w, S.group(B.sk, B.pk, groupId, groupKey(secret), { type: 'react', e: 'vote', vote: 1, to: pid, picks: [0, 9, -1, 2], from: 'Ben' }, {}));
        await expect(opt(a, 0).locator('.poll-n')).toHaveText('1', { timeout: 15000 });
        await expect(opt(a, 2).locator('.poll-n')).toHaveText('0');
        // several picks allowed
        const ok = await a.page.evaluate((g) => SkateChat.sendPoll('group', g, 'What to bring?', ['Hot chocolate', 'Skates', 'Gloves'], true), groupId);
        expect(ok).toBe(true);
        const multi = async () => (await b.page.evaluate((g) => SkateChat.getState().groups[g].messages, groupId)).find(m => m.type === 'poll' && m.data.multi && !m.localId)?.id;
        await expect.poll(multi, { timeout: 15000 }).toBeTruthy();
        const mid = await multi();
        await b.page.locator(`.chat-msg[data-mid="${mid}"] .poll-opt[data-vote="0"]`).click();
        await b.page.locator(`.chat-msg[data-mid="${mid}"] .poll-opt[data-vote="2"]`).click();
        await expect(a.page.locator(`.chat-msg[data-mid="${mid}"] .poll-opt.mine`)).toHaveCount(0);
        await expect.poll(() => a.page.evaluate(([g, m, pk]) => SkateChat.getState().groups[g].messages.find(x => x.id === m)?.votes?.[pk]?.picks || [], [groupId, mid, B.pk]), { timeout: 15000 }).toEqual([0, 2]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('I\'m going: under a shared session, one tap, everyone sees who; tap again to take it back', async ({ browser }) => {
        const w = world();
        const { A, B, a, b } = await pair(browser, w);
        await a.page.evaluate((pk) => SkateChat.shareProgram(SkateApp.S.programs[0], { kind: 'dm', id: pk, name: 'Ben' }), B.pk);
        const share = async (d, pk) => (await dmMsgs(d, pk)).find(m => m.type === 'share' && !m.localId);
        await expect.poll(() => share(b, A.pk), { timeout: 15000 }).toBeTruthy();
        const sid = (await share(b, A.pk)).id;
        await openConv(b, 'dm', A.pk);
        await openConv(a, 'dm', B.pk);
        const btn = (d) => d.page.locator(`.chat-msg[data-mid="${sid}"] .going-btn`);
        await expect(btn(b)).toHaveText("I'm going");
        await btn(b).click();
        await expect(btn(b)).toHaveText('✓ Going');
        await expect(a.page.locator(`.chat-msg[data-mid="${sid}"] .going-who`)).toHaveText('1 going: Ben', { timeout: 15000 });
        await btn(a).click();
        await expect(b.page.locator(`.chat-msg[data-mid="${sid}"] .going-who`)).toHaveText('2 going: You, Ann', { timeout: 15000 });
        await btn(b).click();
        await expect(a.page.locator(`.chat-msg[data-mid="${sid}"] .going-who`)).toHaveText('1 going: You', { timeout: 15000 });
        // "going" is not a reaction chip
        await expect(a.page.locator(`.chat-msg[data-mid="${sid}"] .react-chip`)).toHaveCount(0);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test("I'm going at a time, if you like (v3.50): one tap is going and nothing is asked; the time is optional and cut to the session; 6-10 and 5-6 add up in the strip; unsure clears it; a forged time is ignored; a public room says who sees it", async ({ browser }) => {
        const w = world();
        const { A, B, a, b } = await pair(browser, w);
        // the choices fit the session: 12 hours → 12 hourly ones; 90 minutes → three half hours; 15 hours → still at most 12;
        // 30 minutes, or no end time → none (going means all of it)
        expect(await a.page.evaluate(() => SkateChat.goingSlots({ time: '10:00', endTime: '22:00' }).slots.length)).toBe(12);
        expect(await a.page.evaluate(() => SkateChat.goingSlots({ time: '16:00', endTime: '17:30' }).slots.map(x => x[0]))).toEqual([960, 990, 1020]);
        expect(await a.page.evaluate(() => SkateChat.goingSlots({ time: '07:00', endTime: '22:00' }).slots.length)).toBeLessThanOrEqual(12);
        expect(await a.page.evaluate(() => SkateChat.goingSlots({ time: '16:00', endTime: '16:30' }))).toBe(null);
        expect(await a.page.evaluate(() => SkateChat.goingSlots({ time: '16:00' }))).toBe(null);
        const program = { Activity: 'Leisure Skate', LocationName: 'Test Square', 'Start Date Time': '2026-10-25T10:00:00', 'Start Time': '10:00', 'End Time': '22:00' };
        await a.page.evaluate(([pk, prog]) => SkateChat.shareProgram(prog, { kind: 'dm', id: pk, name: 'Ben' }), [B.pk, program]);
        const share = async (d, pk) => (await dmMsgs(d, pk)).find(m => m.type === 'share' && !m.localId);
        await expect.poll(() => share(b, A.pk), { timeout: 15000 }).toBeTruthy();
        const sid = (await share(b, A.pk)).id;
        await openConv(b, 'dm', A.pk);
        await openConv(a, 'dm', B.pk);
        const row = (d) => d.page.locator(`.chat-msg[data-mid="${sid}"]`);
        // one tap: going, no question asked
        await expect(row(b).locator('.going-time')).toHaveCount(0);
        await row(b).locator('.going-btn').click();
        await expect(row(b).locator('.going-btn')).toHaveText('✓ Going');
        await expect(b.page.locator('#sc-popover .going-pick')).toHaveCount(0);
        await expect(row(a).locator('.going-who')).toHaveText('1 going: Ben', { timeout: 15000 });
        // the time, only if Ben wants: 6 PM, then 9 PM → 6–10 PM
        await expect(row(b).locator('.going-time')).toHaveText('Add your time');
        await row(b).locator('.going-time').click();
        await expect(b.page.locator('#sc-popover .going-slot')).toHaveCount(12);
        await expect(b.page.locator('#sc-popover .going-go')).toBeDisabled();
        await b.page.locator('#sc-popover .going-slot', { hasText: /^6 PM$/ }).click();
        await b.page.locator('#sc-popover .going-slot', { hasText: /^9 PM$/ }).click();
        await expect(b.page.locator('#sc-popover .going-go')).toHaveText('Save: 6–10 PM');
        await b.page.locator('#sc-popover .going-go').click();
        await expect(row(b).locator('.going-time')).toHaveText('6–10 PM');
        await expect(row(a).locator('.going-who')).toHaveText('1 going: Ben 6–10 PM', { timeout: 15000 });
        // Ann comes 5–6: different lengths add up hour by hour
        await row(a).locator('.going-btn').click();
        await row(a).locator('.going-time').click();
        await a.page.locator('#sc-popover .going-slot', { hasText: /^5 PM$/ }).click();
        await a.page.locator('#sc-popover .going-go').click();
        await expect(row(b).locator('.going-who')).toHaveText('2 going: You 6–10 PM, Ann 5–6 PM', { timeout: 15000 });
        const strip = () => row(b).locator('.going-strip i').evaluateAll(els => els.map(e => e.title));
        await expect.poll(strip).toEqual(expect.arrayContaining(['10–11 AM: 0 going', '5–6 PM: 1 going', '6–7 PM: 1 going', '9–10 PM: 1 going']));
        await expect(row(b).locator('.going-best')).toHaveCount(0);   // nobody overlaps yet: no "busiest" to name
        // Ann stays till 7: now they overlap at 6–7, and that is named
        await row(a).locator('.going-time').click();
        await a.page.locator('#sc-popover .going-slot', { hasText: /^6 PM$/ }).click();
        await a.page.locator('#sc-popover .going-go').click();
        await expect(row(b).locator('.going-who')).toHaveText('2 going: You 6–10 PM, Ann 5–7 PM', { timeout: 15000 });
        await expect(row(b).locator('.going-best')).toHaveText('Busiest 6–7 PM: 2 there');
        // unsure after all: Ann clears her time and is still going
        await row(a).locator('.going-time').click();
        await a.page.locator('#sc-popover .going-clear').click();
        await expect(row(b).locator('.going-who')).toHaveText('2 going: You 6–10 PM, Ann', { timeout: 15000 });
        await expect(row(a).locator('.going-time')).toHaveText('Add your time');
        // in General: a time outside the session is ignored, one inside it counts; the picker says everyone sees it
        const gen = await a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        await a.page.evaluate(([g, prog]) => SkateChat.shareProgram(prog, { kind: 'group', id: g, name: 'General' }), [gen, program]);
        const gshare = async () => (await a.page.evaluate((g) => SkateChat.getState().publicRooms[g].messages, gen)).find(m => m.type === 'share' && !m.localId);
        await expect.poll(gshare, { timeout: 15000 }).toBeTruthy();
        const gid = (await gshare()).id;
        inject(w, S.group(B.sk, B.pk, gen, groupKey(GENERAL), { type: 'react', e: 'going', going: 1, to: gid, on: 1, at: [300, 2000], from: 'Ben' }, {}));
        const benAt = () => a.page.evaluate(([g, id, pk]) => { const m = SkateChat.getState().publicRooms[g].messages.find(x => x.id === id); return [!!m?.reacts?.[SkateChat.GOING]?.includes(pk), m?.goingAt?.[pk]?.at ?? null]; }, [gen, gid, B.pk]);
        await expect.poll(benAt, { timeout: 15000 }).toEqual([true, null]);
        inject(w, S.group(B.sk, B.pk, gen, groupKey(GENERAL), { type: 'react', e: 'going', going: 1, to: gid, on: 1, at: [1080, 1140], from: 'Ben' }, { at: Math.floor(Date.now() / 1000) + 5 }));
        await expect.poll(benAt, { timeout: 15000 }).toEqual([true, [1080, 1140]]);
        await openConv(a, 'group', gen);
        const grow = a.page.locator(`.chat-msg[data-mid="${gid}"]`);
        await grow.locator('.going-btn').click();
        await grow.locator('.going-time').click();
        await expect(a.page.locator('#sc-popover .going-note')).toContainText('everyone here sees when you will be there');
        await a.page.keyboard.press('Escape');
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('Pins: for a while or until unpinned, on both sides; anyone in the chat can unpin; one that ran out is gone; the default rooms have none', async ({ browser }) => {
        const w = world();
        const { A, B, a, b } = await pair(browser, w);
        await b.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ann'); return SkateChat.sendDm('meet at the Zamboni door, 7pm'); }, A.pk);
        const idOf = async (d, pk, t) => (await dmMsgs(d, pk)).find(m => m.text === t && !m.localId)?.id;
        await expect.poll(() => idOf(a, B.pk, 'meet at the Zamboni door, 7pm'), { timeout: 15000 }).toBeTruthy();
        const mid = await idOf(a, B.pk, 'meet at the Zamboni door, 7pm');
        await openConv(a, 'dm', B.pk);
        await a.page.locator(`.chat-msg[data-mid="${mid}"] .bubble`).click();
        await menuItem(a, 'Pin to the top').click();
        await menuItem(a, 'Pin for 24 hours').click();
        await expect(a.page.locator('#chat-pin-bar')).toBeVisible();
        await expect(a.page.locator('#chat-pin-text')).toHaveText('Ben: meet at the Zamboni door, 7pm');
        await expect(a.page.locator('#chat-pin-until')).toContainText('until');
        await openConv(b, 'dm', A.pk);
        await expect(b.page.locator('#chat-pin-text')).toHaveText('You: meet at the Zamboni door, 7pm', { timeout: 15000 });
        await b.page.click('#btn-pin-x');                                                        // Ben unpins it
        await expect(a.page.locator('#chat-pin-bar')).toBeHidden({ timeout: 15000 });
        // pinned until unpinned, then a pin that ran out
        await b.page.evaluate(([pk, m]) => SkateChat.pin('dm', pk, m, 0), [A.pk, mid]);
        await expect(a.page.locator('#chat-pin-bar')).toBeVisible({ timeout: 15000 });
        await expect(a.page.locator('#chat-pin-until')).toHaveText('');
        await a.page.evaluate(([pk]) => { const t = SkateChat.getState().dmThreads[pk]; t.pin = { ...t.pin, until: Math.floor(Date.now() / 1000) - 5 }; }, [B.pk]);
        await a.page.evaluate(([pk, m]) => SkateChat.react('dm', pk, m, '👍'), [B.pk, mid]);    // any update draws the chat again
        await expect(a.page.locator('#chat-pin-bar')).toBeHidden();
        // General: no Pin in the menu, and a pin someone sends anyway is ignored
        const gen = await a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        await a.page.evaluate((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('pin me'); }, gen);
        const gid = async () => (await a.page.evaluate((g) => SkateChat.getState().publicRooms[g].messages, gen)).find(m => m.text === 'pin me' && !m.localId)?.id;
        await expect.poll(gid, { timeout: 15000 }).toBeTruthy();
        const pinMe = await gid();
        await openConv(a, 'group', gen);
        await a.page.locator(`.chat-msg[data-mid="${pinMe}"] .bubble`).click();
        await expect(menuItem(a, 'Pin to the top')).toHaveCount(0);
        await a.page.keyboard.press('Escape');
        inject(w, S.group(B.sk, B.pk, gen, groupKey(GENERAL), { type: 'react', e: 'pin', pin: 1, to: pinMe, until: 0, on: 1, from: 'Ben' }, {}));
        await a.page.evaluate((g) => SkateChat.sendMessage('after'), gen);
        await a.page.waitForTimeout(1500);
        expect(await a.page.evaluate((g) => SkateChat.getState().publicRooms[g].pin || null, gen)).toBe(null);
        await expect(a.page.locator('#chat-pin-bar')).toBeHidden();
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('Notifications per chat: off for 8 hours rings nothing and says until when; once over, back to every message; a group defaults to mentions and replies', async ({ browser }) => {
        const w = world();
        const { A, B, a, b } = await pair(browser, w);
        await openConv(a, 'dm', B.pk);
        await a.page.click('#btn-chat-menu');
        await expect(menuItem(a, 'Notifications: every message')).toBeVisible();
        await menuItem(a, 'Notifications: every message').click();
        await menuItem(a, 'Off for 8 hours').click();
        await a.page.click('#btn-chat-menu');
        await expect(menuItem(a, 'Notifications: off until')).toBeVisible();
        await a.page.keyboard.press('Escape');
        await a.page.evaluate(() => SkateApp.Actions.backToList());
        await b.page.clock.setFixedTime(new Date(Date.parse(NOW_ISO) + 60000));                  // (the test's clocks stand still: Ben writes a minute later)
        await b.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ann'); return SkateChat.sendDm('are you there?'); }, A.pk);
        await expect.poll(async () => (await dmMsgs(a, B.pk)).some(m => m.text === 'are you there?'), { timeout: 15000 }).toBe(true);
        expect(await a.page.evaluate(() => SkateChat.getState().totalDmUnread)).toBe(0);          // nothing rings
        // nine hours on, the quiet time is over: every message again
        await a.page.clock.setFixedTime(new Date(Date.parse(NOW_ISO) + 9 * 3600000));
        expect(await a.page.evaluate((pk) => SkateChat.notifOf('dm', pk).mode, B.pk)).toBe('all');
        expect(await a.page.evaluate(() => SkateChat.getState().totalDmUnread)).toBe(1);
        const gen = await a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        expect(await a.page.evaluate((g) => SkateChat.notifOf('group', g).mode, gen)).toBe('mentions');
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('Search in a chat: every match marked, the latest first, ↑ and ↓ step through; text size from Settings; joins in a row read as one line', async ({ browser }) => {
        const w = world();
        const { A, B, a, b } = await pair(browser, w);
        await b.page.evaluate(async (pk) => { SkateChat.startDm(pk, 'Ann'); for (const t of ['which rink tonight', 'pizza after?', 'the rink by the lake']) await SkateChat.sendDm(t); }, A.pk);
        await expect.poll(async () => (await dmMsgs(a, B.pk)).filter(m => !m.localId).length, { timeout: 15000 }).toBe(4);
        await openConv(a, 'dm', B.pk);
        await a.page.click('#btn-chat-menu');
        await menuItem(a, 'Search this chat').click();
        await expect(a.page.locator('#chat-search-bar')).toBeVisible();
        await a.page.fill('#chat-search-input', 'rink');
        await expect(a.page.locator('#chat-search-count')).toHaveText('2 of 2');
        await expect(a.page.locator('.chat-msg.search-hit')).toContainText('the rink by the lake');
        await expect(a.page.locator('.chat-msg.search-match')).toContainText('which rink tonight');
        await a.page.click('#btn-search-prev');
        await expect(a.page.locator('#chat-search-count')).toHaveText('1 of 2');
        await expect(a.page.locator('.chat-msg.search-hit')).toContainText('which rink tonight');
        await a.page.fill('#chat-search-input', 'zamboni');
        await expect(a.page.locator('#chat-search-count')).toHaveText('None here');
        await a.page.click('#btn-search-close');
        await expect(a.page.locator('.chat-msg.search-hit, .chat-msg.search-match')).toHaveCount(0);
        // text size: Settings → Display → Chat text
        await a.page.click('#btn-more'); await a.page.click('#btn-settings');
        await a.page.locator('#settings-chattext button[data-ctext="xl"]').click();
        await expect(a.page.locator('body')).toHaveClass(/chat-text-xl/);
        await a.page.keyboard.press('Escape');
        await openConv(a, 'dm', B.pk);
        expect(await a.page.locator('.chat-msg .bubble').first().evaluate(e => getComputedStyle(e).fontSize)).toBe('19px');
        // three people join a group in a row: one line
        const { groupId } = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Joiners' }));
        await expect.poll(() => a.page.evaluate((g) => SkateChat.getState().groups[g].messages.length, groupId), { timeout: 15000 }).toBe(1);   // (v3.56: its maker's own line)
        await a.page.evaluate((g) => {
            const grp = SkateChat.getState().groups[g], t = Date.now();
            ['Cal', 'Dee', 'Eve', 'Fay'].forEach((n, i) => grp.messages.push({ id: 'j' + i + 'x'.repeat(10), type: 'chat', system: true, text: `${n} joined the group`, from: n, fromPubkey: String(i).repeat(64), ts: t + 1 + i, status: 'sent' }));
            grp.messages.push({ id: 'jl' + 'x'.repeat(10), type: 'chat', system: true, text: 'Dee left the group', from: 'Dee', fromPubkey: '1'.repeat(64), ts: t + 9, status: 'sent' });
        }, groupId);
        await openConv(a, 'group', groupId);
        await expect(a.page.locator('.chat-msg.join-run')).toHaveText('Cal, Eve and Fay joined · Dee joined and left');   // (v3.56: each person by where they stand at the end)
        await a.app.noErrors(); await b.app.noErrors();
    });
});
