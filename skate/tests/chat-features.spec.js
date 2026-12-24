// v3.45 chat features, between separate browsers on the relay world (relay-world.js): who reacted (hover card,
// the message menu, a held chip on a touch screen), editing your own messages (and nobody else's, in any order,
// in a form older apps ignore), photos in DMs from the camera button, links in messages, the "New messages" line.
const crypto = require('crypto');
const { test, expect, NOW_ISO, prepare } = require('./fixtures');
const { world, N, OWN } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const NOW = new Date(NOW_ISO).getTime();
const NOW_S = Math.floor(NOW / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
/** a real w×h PNG (a gradient), so the camera button's shrinking has something to draw */
function png(w, h) {
    const zlib = require('zlib');
    const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; raw[i] = (x * 4) & 255; raw[i + 1] = (y * 5) & 255; raw[i + 2] = 200; }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PNG = png(1600, 1200);     // bigger than the 1024 px the app shrinks to

test.describe('chat features (v3.45)', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(120000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    async function device(browser, w, who, { touch = false } = {}) {
        const context = await browser.newContext(touch ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : {});
        contexts.push(context);
        const page = await context.newPage();
        const app = await prepare(page, context, { settings: { showChats: true } });
        await w.attach(context, who.name);
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen('wss://skate-relay.ronishbhatt.com'), null, { timeout: 25000 });
        return { context, page, app };
    }
    const generalId = (page) => page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
    const roomMsgs = (page, gid) => page.evaluate((g) => SkateChat.getState().groups[g].messages.map(m => ({ id: m.id, text: m.text, reacts: m.reacts || null, edited: !!m.edited })), gid);
    const dmMsgs = (page, pk) => page.evaluate((k) => (SkateChat.getState().dmThreads[k]?.messages || []).map(m => ({ id: m.id, text: m.text, type: m.type, edited: !!m.edited, deleted: !!m.deleted, src: m.data?.src || null, mine: m.mine })), pk);
    /** open the chats panel on a conversation, the way a tap on the list does */
    async function openConv(d, kind, id) {
        await d.app.view('chats');
        await d.page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]);
        await expect(d.page.locator('#chats-convo-mode')).toBeVisible();
    }
    /** a box built outside the browsers (another app), with its time chosen */
    const box = (w, pack, i, at) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, created_at: at, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); };

    test('who reacted: names on hover, in the message menu, and for a chip held on a touch screen (a tap still toggles)', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal');
        const a = await device(browser, w, A), b = await device(browser, w, B), c = await device(browser, w, C, { touch: true });
        const gid = await generalId(a.page);
        await openConv(a, 'group', gid);
        await a.page.evaluate(() => SkateChat.sendMessage('testing'));
        await expect.poll(async () => (await roomMsgs(b.page, gid)).find(m => m.text === 'testing')?.id || null, { timeout: 15000 }).toBeTruthy();
        const id = (await roomMsgs(b.page, gid)).find(m => m.text === 'testing').id;
        await b.page.evaluate(([g, i]) => SkateChat.react('group', g, i, '😂'), [gid, id]);
        await c.page.evaluate(([g, i]) => SkateChat.react('group', g, i, '😂'), [gid, id]);
        await a.page.evaluate(([g, i]) => SkateChat.react('group', g, i, '😂'), [gid, id]);
        const chip = a.page.locator(`.chat-msg[data-mid="${id}"] .react-chip`);
        await expect(chip).toHaveText('😂 3', { timeout: 15000 });
        await expect(chip).toHaveAttribute('data-who', /^You, (Ben and Cal|Cal and Ben)$/);
        // a computer: hovering shows the names, leaving hides them
        await chip.hover();
        await expect(a.page.locator('#react-tip')).toBeVisible();
        await expect(a.page.locator('#react-tip')).toHaveText(/^😂 You, (Ben and Cal|Cal and Ben)$/);
        // the thread redraws under the pointer (a fourth reaction lands): the card follows, with the new names
        const D = person('Dee');
        const d = await device(browser, w, D);
        // (her app has the message before she reacts to it: since the transport's rebuild a device first asks its relay
        // which boxes it lacks, so the room is there a moment after the relay is, not in the same breath)
        await expect.poll(async () => (await roomMsgs(d.page, gid)).some(m => m.id === id), { timeout: 15000 }).toBe(true);
        await d.page.evaluate(([g, i]) => SkateChat.react('group', g, i, '😂'), [gid, id]);
        await expect(chip).toHaveText('😂 4', { timeout: 15000 });
        await expect(a.page.locator('#react-tip')).toBeVisible();
        await expect(a.page.locator('#react-tip')).toContainText('Dee');
        await a.page.mouse.move(5, 5);
        await expect(a.page.locator('#react-tip')).toBeHidden();
        // the message menu lists them too
        await a.page.locator(`.chat-msg[data-mid="${id}"] .bubble`).click();
        await expect(a.page.locator('#sc-popover .popover-who-row')).toHaveText(/😂\s*You, (Ben|Cal|Dee), (Ben|Cal|Dee) and (Ben|Cal|Dee)/);
        await a.page.keyboard.press('Escape');
        // a phone: holding the chip shows the names and does not take the reaction back; a quick tap does
        await openConv(c, 'group', gid);
        const cchip = c.page.locator(`.chat-msg[data-mid="${id}"] .react-chip`);
        await expect(cchip).toHaveText('😂 4', { timeout: 15000 });
        const r = await cchip.boundingBox();
        const cdp = await c.context.newCDPSession(c.page);
        const pt = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
        await c.page.waitForTimeout(700);
        await expect(c.page.locator('#react-tip')).toBeVisible();
        await expect(c.page.locator('#react-tip')).toContainText('You');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await c.page.waitForTimeout(600);
        await expect(cchip).toHaveText('😂 4');                          // still 4: the hold did not toggle
        await cchip.tap();
        await expect(cchip).toHaveText('😂 3', { timeout: 10000 });        // a tap takes Cal's back
        await a.app.noErrors(); await b.app.noErrors(); await c.app.noErrors(); await d.app.noErrors();
    });

    test('editing: my own message changes everywhere with "edited"; nobody else can edit it; an edit read before its message still lands', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await a.page.evaluate((pk) => SkateApp.Actions.startDm(pk, 'Ben'), B.pk);
        await a.page.evaluate(() => SkateChat.sendDm('see you at 6'));
        await expect.poll(async () => (await dmMsgs(b.page, A.pk)).map(m => m.text), { timeout: 15000 }).toEqual(['see you at 6']);
        const id = (await dmMsgs(a.page, B.pk))[0].id;
        // through the menu and the message box, like a person would
        await expect(a.page.locator(`.chat-msg[data-mid="${id}"]`)).toBeVisible();
        await a.page.locator(`.chat-msg[data-mid="${id}"] .bubble`).click();
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Edit' }).click();
        await expect(a.page.locator('#chat-reply-bar')).toBeVisible();
        await expect(a.page.locator('#chat-reply-label')).toHaveText('✏️ Editing your message');
        await expect(a.page.locator('#chat-input')).toHaveValue('see you at 6');
        await a.page.fill('#chat-input', 'see you at 7');
        await a.page.keyboard.press('Enter');
        await expect(a.page.locator('#chat-reply-bar')).toBeHidden();
        await expect(a.page.locator(`.chat-msg[data-mid="${id}"] .bubble`)).toContainText('see you at 7');
        await expect(a.page.locator(`.chat-msg[data-mid="${id}"] .msg-edited`)).toHaveText('edited');   // (v4.0: the word, after the message's own words; it followed the time, with a dot between)
        await expect.poll(() => dmMsgs(b.page, A.pk), { timeout: 15000 }).toEqual([expect.objectContaining({ id, text: 'see you at 7', edited: true })]);
        // an edit left half-done does not follow you into another conversation
        await a.page.locator(`.chat-msg[data-mid="${id}"] .bubble`).click();
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Edit' }).click();
        await expect(a.page.locator('#chat-reply-bar')).toBeVisible();
        const X = person('Xan');
        await a.page.evaluate((pk) => SkateApp.Actions.startDm(pk, 'Xan'), X.pk);
        await expect(a.page.locator('#chat-reply-bar')).toBeHidden();
        await expect(a.page.locator('#chat-input')).toHaveValue('');
        await a.page.evaluate((pk) => SkateApp.Actions.startDm(pk, 'Ben'), B.pk);
        // the edit travels as a reaction that is not on the palette: apps from before v3.45 drop it
        const shapes = w.log.published.filter(p => p.ev.kind === 1059).map(p => { const hit = S.trial(p.ev, [], B.sk); const r = hit && S.unseal(hit.json, (au) => N.nip44.getConversationKey(B.sk, au)); return r && r.c; }).filter(Boolean);
        const ed = shapes.find(c => c.edit === 1);
        expect(ed && ed.type).toBe('react');
        expect(['👍', '❤️', '😂', '🔥', '🙏', '⛸️']).not.toContain(ed.e);
        // Ben cannot edit Ann's words: not through the app, and not with a box of his own
        expect(await b.page.evaluate(([pk, i]) => SkateChat.editMessage('dm', pk, i, 'hacked'), [A.pk, id])).toBe(false);
        box(w, S.dm(B.sk, B.pk, A.pk, { type: 'react', e: 'edit', edit: 1, on: 0, to: id, text: 'hacked' }), 0, NOW_S);
        box(w, S.dm(B.sk, B.pk, A.pk, { type: 'chat', text: 'marker', fromName: 'Ben' }), 0, NOW_S);
        await expect.poll(async () => (await dmMsgs(a.page, B.pk)).map(m => m.text), { timeout: 15000 }).toEqual(['see you at 7', 'marker']);
        // a device reading history newest first meets the edit before the message, and still shows the edit
        const C = person('Cal'), D = person('Dee');
        const msg = S.dm(C.sk, C.pk, D.pk, { type: 'chat', text: 'old words', fromName: 'Cal' }, { at: NOW_S - 600 });
        const fix = S.dm(C.sk, C.pk, D.pk, { type: 'react', e: 'edit', edit: 1, on: 0, to: msg.id, text: 'new words' }, { at: NOW_S - 300 });
        box(w, msg, 0, NOW_S - 3000);
        box(w, fix, 0, NOW_S - 60);
        const d = await device(browser, w, D);
        await expect.poll(() => dmMsgs(d.page, C.pk), { timeout: 15000 }).toEqual([expect.objectContaining({ id: msg.id, text: 'new words', edited: true })]);
        // an edited message can still be unsent
        await a.page.evaluate(([pk, i]) => SkateChat.unsend('dm', pk, i), [B.pk, id]);
        await expect.poll(async () => (await dmMsgs(b.page, A.pk))[0].deleted, { timeout: 15000 }).toBe(true);
        await a.app.noErrors(); await b.app.noErrors(); await d.app.noErrors();
    });

    test('a photo in a DM from the camera button arrives whole; rooms have no camera button', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        // v4.0: Photo is one of the things "+" offers, where a photo may be sent at all
        await openConv(a, 'group', await generalId(a.page));
        await a.page.click('#btn-chat-plus');
        await expect(a.page.locator('#btn-chat-poll')).toBeVisible();
        await expect(a.page.locator('#btn-chat-photo')).toBeHidden();
        await a.page.evaluate((pk) => SkateApp.Actions.startDm(pk, 'Ben'), B.pk);
        await a.page.click('#btn-chat-plus');
        await expect(a.page.locator('#btn-chat-photo')).toBeVisible();
        // v4.0: a picked photo waits above the box (it was sent the moment it was picked) and goes out with Send
        await a.page.locator('#chat-photo-file').setInputFiles({ name: 'rink.png', mimeType: 'image/png', buffer: PNG });
        await expect(a.page.locator('#chat-staged img')).toBeVisible({ timeout: 15000 });
        expect((await dmMsgs(a.page, B.pk)).length).toBe(0);
        await a.page.click('#btn-send');
        // (v4.0: of a photo from someone still in Pending nothing is kept but that there is one: its pixels come when Ben accepts)
        await expect.poll(async () => (await dmMsgs(b.page, A.pk)).map(m => [m.type, /^data:image\/jpeg;base64,/.test(m.src || '')]), { timeout: 20000 }).toEqual([['image', false]]);
        // the sender's copy settles once its last box is confirmed (Ben may already have the photo by then)
        await expect.poll(async () => (await dmMsgs(a.page, B.pk))[0].id, { timeout: 20000 }).not.toMatch(/^local_/);
        const [pa] = await dmMsgs(a.page, B.pk), [pb] = await dmMsgs(b.page, A.pk);
        expect(pb.id).toBe(pa.id);
        await expect(b.page.locator('.msg-img')).toHaveCount(0);           // (Ben has not opened the thread)
        // v3.46: Ben never talked to Ann: her conversation waits in his Pending, the photo hidden until he accepts
        await openConv(b, 'dm', A.pk);
        await expect(b.page.locator('#chat-request-bar')).toBeVisible();
        await expect(b.page.locator('.msg-img')).toHaveCount(0);
        await expect(b.page.locator('.msg-hidden-photo')).toHaveCount(1);
        await b.page.click('#btn-req-accept');
        await expect(b.page.locator('.msg-img')).toHaveCount(1, { timeout: 20000 });
        expect((await dmMsgs(b.page, A.pk)).map(m => [m.type, /^data:image\/jpeg;base64,/.test(m.src || '')])).toEqual([['image', true]]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('links: a web address is a link that shows in full and opens apart; nothing else turns into one', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await a.page.evaluate((pk) => SkateApp.Actions.startDm(pk, 'Ben'), B.pk);
        await a.page.evaluate(() => SkateChat.sendDm('times at https://www.toronto.ca/rink?a=1&b=2. not javascript:alert(1) or www.example.com (see https://x.org/p)'));
        await openConv(b, 'dm', A.pk);
        // v3.46: from someone Ben has not accepted, addresses stay text
        await expect(b.page.locator('.chat-msg .bubble').first()).toContainText('https://www.toronto.ca/rink', { timeout: 15000 });
        await expect(b.page.locator('.chat-msg .msg-link')).toHaveCount(0);
        await b.page.click('#btn-req-accept');
        const links = b.page.locator('.chat-msg .msg-link');
        await expect(links).toHaveCount(2, { timeout: 15000 });
        await expect(links.nth(0)).toHaveAttribute('href', 'https://www.toronto.ca/rink?a=1&b=2');
        await expect(links.nth(0)).toHaveText('https://www.toronto.ca/rink?a=1&b=2');
        await expect(links.nth(0)).toHaveAttribute('target', '_blank');
        await expect(links.nth(0)).toHaveAttribute('rel', /noopener/);
        await expect(links.nth(0)).toHaveAttribute('rel', /noreferrer/);
        await expect(links.nth(1)).toHaveAttribute('href', 'https://x.org/p');
        await expect(b.page.locator('.chat-msg .bubble').first()).toContainText('2. not javascript:alert(1) or www.example.com (see');
        await b.app.noErrors();
    });

    test('the "New messages" line sits where reading stopped, and not in a conversation that is all new', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await a.page.evaluate((pk) => SkateApp.Actions.startDm(pk, 'Ben'), B.pk);
        await a.page.evaluate(async () => { await SkateChat.sendDm('one'); await SkateChat.sendDm('two'); });
        await expect.poll(async () => (await dmMsgs(b.page, A.pk)).length, { timeout: 15000 }).toBe(2);
        await openConv(b, 'dm', A.pk);
        await expect(b.page.locator('#chat-unread-line')).toHaveCount(0);   // all new: no line
        await b.page.evaluate(() => SkateApp.Actions.backToList());
        // a minute later three more arrive while Ben is elsewhere
        for (const p of [a.page, b.page]) await p.clock.setFixedTime(new Date(NOW + 60000));
        await a.page.evaluate(async () => { await SkateChat.sendDm('three'); await SkateChat.sendDm('four'); await SkateChat.sendDm('five'); });
        await expect.poll(async () => (await dmMsgs(b.page, A.pk)).length, { timeout: 15000 }).toBe(5);
        await openConv(b, 'dm', A.pk);
        const line = b.page.locator('#chat-unread-line');
        await expect(line).toHaveCount(1);
        await expect(line).toHaveText('New messages');
        // it stands right above "three"
        const next = await line.evaluate(n => n.nextElementSibling?.querySelector('.bubble')?.textContent || '');
        expect(next).toContain('three');
        await b.app.noErrors();
    });
});
