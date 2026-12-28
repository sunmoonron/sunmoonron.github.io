// v4.0: a message's menu, a photo opened large, a message drawn aside to answer it, and what "Delete" gives back.
// On the relay world (relay-world.js), one phone or computer with people writing to it from outside, in all four
// projects (light and dark, phone and desktop):
//  - a message's menu is headed by the message itself (who wrote it, when to the minute, how it fared, how it
//    begins), then the reactions and who reacted, then what is done most (Reply, Copy, Pin, Edit), and last and apart
//    what takes something away or concerns the person: Unsend on your own, Message and Block on someone else's.
//    Block asks once, and is taken back in one tap. Marking words in a bubble to copy them opens no menu;
//  - a tap on a photo opens it large (closer with a tap, two fingers, the wheel or the keys; Save, which on a phone is
//    the phone's own share sheet; Close; Escape), and the photo's menu opens from the line under it or from a finger
//    held on it (a mouse's second button keeps the browser's own menu for a picture);
//  - on a touch screen a message drawn to the right is answered: far enough, it joins the reply being written; a
//    short pull, a scroll up or down, or a mouse does nothing; for people who asked for less motion nothing slides;
//  - "Delete" on a message that did not go out deletes it at once (the engine would try it again by itself), and
//    Undo gives back what it held: its words to the message box, its photo to wait above the box; an Undo that still
//    waits is done the moment the page is put away.
const crypto = require('crypto');
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const secretOf = (passphrase) => crypto.createHash('sha256').update(passphrase).digest('hex');
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const GENERAL = secretOf('toronto-skating-general-public-2025');
const put = (w, pack, i = 0) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); return pack.id; };

/** One device on the relay world, as `who`, with Chats on and in front. */
async function device(page, context, theme, w, who, settings = {}) {
    const app = await prepare(page, context, { theme, settings: { showChats: true, ...settings } });
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(`${d.type()}: ${d.message()}`); d.dismiss().catch(() => {}); });   // (a box of the browser's own: there must be none)
    await w.attach(context, who.name);
    await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
    await app.open();
    await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
    const gen = await page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
    await app.view('chats');
    return { app, gen, dialogs };
}
const openConv = async (page, kind, id) => { await page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]); await expect(page.locator('#chats-convo-mode')).toBeVisible(); };
const msg = (page, text) => page.locator('#chat-messages .chat-msg', { hasText: text });
const menuItem = (page, text) => page.locator('#sc-popover .popover-item', { hasText: text });
const said = (page, id, text) => expect.poll(() => page.evaluate(([i, t]) => { const s = SkateChat.getState(), c = s.groups[i] || s.dmThreads[i]; return !!c && c.messages.some(m => m.text === t); }, [id, text]), { timeout: 15000 }).toBe(true);
const texts = (page, id) => page.evaluate((i) => { const s = SkateChat.getState(), c = s.groups[i] || s.dmThreads[i]; return ((c && c.messages) || []).filter(m => !m.system).map(m => (m.type === 'image' ? '[photo]' : m.text)); }, id);
/** The menu's rows as they stand: one list per block. */
const rows = (page) => page.locator('#sc-popover .popover-group').evaluateAll(gs => gs.map(g => [...g.querySelectorAll('.popover-item')].map(b => b.textContent)));
const sent = (page, text) => expect(msg(page, text).locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
/** Messages go out, or do not, as the test says: 'fail' loses them, 'go' lets them through again. */
const relays = (page, how) => page.evaluate((h) => {
    if (!window.__publish) window.__publish = SkateNostr.publish;
    SkateNostr.publish = h === 'fail' ? async () => false : window.__publish;
}, how);
/**
 * A finger on an element (pointer events of a finger, as a phone sends them): down at its middle, through `moves`
 * ([dx, dy] from where it went down), then `lift`: 'up', 'cancel' (the browser took the gesture: it is a scroll) or
 * 'stay' (still down). `kind`: 'touch', or 'mouse' to see that a mouse is not a finger. `hold`: ms held before moving.
 */
const finger = (locator, moves, { lift = 'up', kind = 'touch', hold = 0 } = {}) => locator.evaluate(async (node, [moves, lift, kind, hold]) => {
    const r = node.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2;
    const ev = (type, dx, dy) => node.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: kind, isPrimary: true, bubbles: true, cancelable: true, clientX: x + dx, clientY: y + dy }));
    ev('pointerdown', 0, 0);
    if (hold) await new Promise(done => setTimeout(done, hold));
    for (const [dx, dy] of moves) ev('pointermove', dx, dy);
    const last = moves.length ? moves[moves.length - 1] : [0, 0];
    if (lift === 'up') ev('pointerup', last[0], last[1]); else if (lift === 'cancel') ev('pointercancel', last[0], last[1]);
}, [moves, lift, kind, hold]);
const liftFinger = (locator) => locator.evaluate((node) => { node.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true })); });

test.describe('a message\'s menu, a photo, a swipe, and Undo (v4.0)', () => {
    test.setTimeout(120000);

    test('a message\'s menu is headed by the message, then the reactions and who reacted, then Reply, Copy, Pin, Edit, and last and apart Unsend, or Message and Block for someone else\'s; Block asks once and is taken back in one tap', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Ben = person('Ben'), Dee = person('Dee');
        const { app, gen, dialogs } = await device(page, context, theme, w, Ann);
        const room = (who, payload, at) => put(w, S.group(who.sk, who.pk, gen, groupKey(GENERAL), { from: who.name, ...payload }, { at }));
        const first = room(Ben, { type: 'chat', text: 'how is the ice at Greenwood?' }, NOW_S - 600);      // 12:50 PM
        room(Ben, { type: 'chat', text: 'and is the change room open?' }, NOW_S - 540);                     // (12:51, in the same run)
        room(Dee, { type: 'react', to: first, e: '🔥', on: 1, text: '🔥' }, NOW_S - 500);
        await said(page, gen, 'and is the change room open?');
        await openConv(page, 'group', gen);
        await expect(msg(page, 'how is the ice').locator('.react-chip')).toHaveText('🔥 1', { timeout: 15000 });
        const menu = page.locator('#sc-popover');

        // ---- someone else's message, in a room ----
        await msg(page, 'and is the change room open?').locator('.bubble').click();
        await expect(menu).toBeVisible();
        await expect(menu).toHaveAttribute('aria-label', 'Ben\'s message');
        // its head: who and when, to the minute (the thread shows the time once for what he said in a row: this is where the second one's is), then how it begins
        expect(await page.evaluate(() => { const thread = document.querySelectorAll('#chat-messages .chat-msg:not(.mine)'); return [thread[0].querySelector('.msg-who time').textContent, !!thread[1].querySelector('.msg-who'), thread[1].querySelector('.msg-time').getClientRects().length]; })).toEqual(['12:50 PM', false, 0]);
        expect(await menu.locator('.popover-head').evaluate(h => [h.querySelector('.msg-peek-who b').textContent, h.querySelector('.msg-peek-who time').textContent, h.querySelector('.msg-peek-what').textContent, !!h.querySelector('.popover-close[aria-label="Close"] svg'), !!h.querySelector('.popover-title')])).toEqual(['Ben', 'Today, 12:51 PM', 'and is the change room open?', true, false]);
        // (the name wears his own colour, as it does over his messages)
        expect(await page.evaluate(() => getComputedStyle(document.querySelector('#sc-popover .msg-peek-who b')).color === getComputedStyle(document.querySelector('#chat-messages .msg-who .sender')).color)).toBe(true);
        await page.keyboard.press('Escape');
        await msg(page, 'how is the ice').locator('.bubble').click();
        await expect(menu.locator('.msg-peek-who time')).toHaveText('Today, 12:50 PM');
        // the reactions, each with a name of its own to a screen reader; then who reacted; then the rows, in two blocks
        expect(await menu.locator('.react-pick').evaluateAll(bs => bs.map(b => [b.textContent, b.getAttribute('aria-label'), b.getAttribute('aria-pressed')]))).toEqual(['👍', '❤️', '😂', '🔥', '🙏', '⛸️'].map(e => [e, `React ${e}`, 'false']));
        await expect(menu.locator('.popover-who-row')).toHaveText(['🔥Dee']);
        expect(await rows(page)).toEqual([['Reply', 'Copy text'], ['Message Ben', 'Block Ben']]);
        expect(await menu.locator('.popover-item.danger').allTextContents()).toEqual(['Block Ben']);
        const shape = await page.evaluate(() => {
            const p = document.getElementById('sc-popover'), g = [...p.querySelectorAll('.popover-group')], r = (n) => n.getBoundingClientRect(), s = (n) => getComputedStyle(n);
            return { order: [...p.children].map(c => c.className.split(' ')[0]), sheet: p.classList.contains('as-sheet'), row: Math.round(r(p.querySelector('.popover-item')).height), pick: Math.round(r(p.querySelector('.react-pick')).height), apart: Math.round(r(g[1]).top - r(g[0]).bottom), radius: s(g[0]).borderRadius, line: s(g[1]).borderTopWidth, inside: r(p).top >= 0 && r(p).bottom <= innerHeight + 1 && r(p).left >= 0 && r(p).right <= innerWidth + 1 };
        });
        expect(shape.order).toEqual(['sc-grab', 'popover-head', 'popover-reacts', 'popover-who', 'popover-group', 'popover-group']);
        expect(shape.inside).toBe(true);
        if (phone) {
            // a sheet: rows 50 px in rounded blocks 12 px apart, reactions 48 px
            expect(shape).toMatchObject({ sheet: true, apart: 12, radius: '14px' });
            expect(shape.row).toBeGreaterThanOrEqual(50);
            expect(shape.pick).toBeGreaterThanOrEqual(48);
        } else {
            expect(shape).toMatchObject({ sheet: false, line: '1px' });      // hung from the bubble: a fine line parts the two blocks
        }

        // Block: asked once, in the chat's own sheet. "Cancel" keeps him.
        await menuItem(page, 'Block Ben').click();
        await expect(page.locator('#sc-confirm-title')).toHaveText('Block Ben?');
        await page.click('#sc-confirm-cancel');
        await expect(msg(page, 'how is the ice')).toBeVisible();
        expect(await page.evaluate((pk) => SkateChat.Mutes.has(pk), Ben.pk)).toBe(false);
        await msg(page, 'how is the ice').locator('.bubble').click();
        await menuItem(page, 'Block Ben').click();
        await page.click('#sc-confirm-ok');
        await expect(msg(page, 'how is the ice')).toHaveCount(0);
        expect(await page.evaluate((pk) => SkateChat.Mutes.has(pk), Ben.pk)).toBe(true);
        // ... and taken back in one tap, from his name among the people of the room
        await page.click('#btn-chat-menu');                             // (v4.2: they are in the conversation's own sheet)
        await page.locator('#members-list .member-chip', { hasText: 'Ben' }).click();
        await expect(menu.locator('.popover-title')).toHaveText('Ben');
        expect(await rows(page)).toEqual([['Message Ben', 'Unblock Ben']]);
        await menuItem(page, 'Unblock Ben').click();
        await expect(msg(page, 'how is the ice')).toBeVisible();
        expect(await page.evaluate((pk) => SkateChat.Mutes.has(pk), Ben.pk)).toBe(false);
        // his name over his message offers the same two things
        await msg(page, 'how is the ice').locator('.msg-who .sender').click();
        expect(await rows(page)).toEqual([['Message Ben', 'Block Ben']]);
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();

        // ---- my own, in the room: Edit, and Unsend last and apart. No Pin in a room. ----
        await page.fill('#chat-input', 'meet at 6');
        await page.click('#btn-send');
        await sent(page, 'meet at 6');
        await msg(page, 'meet at 6').locator('.bubble').click();
        await expect(menu).toHaveAttribute('aria-label', 'Your message');
        await expect(menu.locator('.popover-peek')).toHaveText('YouToday, 1:00 PM · Sentmeet at 6');
        expect(await rows(page)).toEqual([['Reply', 'Copy text', 'Edit'], ['Unsend']]);
        expect(await menu.locator('.popover-item.danger').allTextContents()).toEqual(['Unsend']);
        await page.keyboard.press('Escape');
        // changed since: the head says so
        const id = await page.evaluate((g) => SkateChat.getState().groups[g].messages.find(m => m.text === 'meet at 6').id, gen);
        expect(await page.evaluate(([g, i]) => SkateChat.editMessage('group', g, i, 'meet at 6:30'), [gen, id])).toBe(true);
        await msg(page, 'meet at 6:30').locator('.bubble').click();
        await expect(menu.locator('.msg-peek-who time')).toHaveText('Today, 1:00 PM · Sent · Edited');
        await page.keyboard.press('Escape');
        // marking words in a bubble to copy them is not a tap on it: no menu at the end of the drag
        await page.evaluate(() => { const b = [...document.querySelectorAll('#chat-messages .chat-msg.mine .bubble')].pop(); window.getSelection().selectAllChildren(b.querySelector('.msg-text')); b.click(); });
        await expect(menu).toBeHidden();
        await page.evaluate(() => { const b = [...document.querySelectorAll('#chat-messages .chat-msg.mine .bubble')].pop(); window.getSelection().removeAllRanges(); b.click(); });
        await expect(menu).toBeVisible();
        await page.keyboard.press('Escape');

        // ---- a group of my own: Pin too. One that did not go out: Copy and "Retry send", and Delete apart; no reactions. ----
        const crew = await page.evaluate(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        await openConv(page, 'group', crew);
        await page.fill('#chat-input', 'bring the speaker');
        await page.click('#btn-send');
        await sent(page, 'bring the speaker');
        await msg(page, 'bring the speaker').locator('.bubble').click();
        expect(await rows(page)).toEqual([['Reply', 'Copy text', 'Pin to the top', 'Edit'], ['Unsend']]);
        await page.keyboard.press('Escape');
        await relays(page, 'fail');
        await page.fill('#chat-input', 'never mind');
        await page.click('#btn-send');
        await expect(msg(page, 'never mind').locator('.msg-fail')).toBeVisible({ timeout: 20000 });
        await msg(page, 'never mind').locator('.bubble').click();
        await expect(menu.locator('.msg-peek-who time')).toHaveText('Today, 1:00 PM · Not sent');
        expect(await rows(page)).toEqual([['Copy text', 'Retry send'], ['Delete']]);
        await expect(menu.locator('.react-pick')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await relays(page, 'go');
        expect(dialogs).toEqual([]);
        await app.noErrors();
    });

    test('a tap on a photo opens it large: closer with a tap, two fingers or the keys, Save and Close, Escape; its menu opens from the line under it or a finger held on it', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app } = await device(page, context, theme, w, Ann);
        put(w, S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text: 'send me the rink', fromName: 'Ben', toName: 'Ann' }, { at: NOW_S - 900 }));
        await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Ben.pk), { timeout: 15000 }).toBe(true);
        await page.evaluate((pk) => SkateChat.acceptRequest(pk), Ben.pk);
        await openConv(page, 'dm', Ben.pk);
        await page.evaluate(async (pk) => {
            const c = document.createElement('canvas'); c.width = 800; c.height = 600;
            const x = c.getContext('2d'); x.fillStyle = '#1c3557'; x.fillRect(0, 0, 800, 600); x.fillStyle = '#dceefb'; x.fillRect(0, 380, 800, 220);
            await SkateChat.sendDmImage(pk, c.toDataURL('image/jpeg', 0.8));
        }, Ben.pk);
        const photo = page.locator('#chat-messages .chat-msg.photo-msg'), pic = photo.locator('img.msg-img');
        await expect(photo.locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 30000 });
        const viewer = page.locator('#sc-viewer'), menu = page.locator('#sc-popover');

        // a tap: the photo, large, on the chat's own layer; no menu
        await pic.click();
        await expect(viewer).toBeVisible();
        await expect(menu).toBeHidden();
        expect(await page.evaluate(() => {
            const v = document.getElementById('sc-viewer'), i = document.getElementById('sc-viewer-img'), s = document.getElementById('sc-viewer-save'), r = i.getBoundingClientRect();
            return [v.getAttribute('role'), v.getAttribute('aria-modal'), !!v.closest('#sc-layer'), i.getAttribute('src') === document.querySelector('#chat-messages img.msg-img').getAttribute('src'), i.alt, s.getAttribute('download'), s.textContent, document.getElementById('sc-viewer-close').textContent, r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1];
        })).toEqual(['dialog', 'true', true, true, 'Photo you sent', 'photo-2026-10-24.jpg', 'Save', 'Close', true]);
        const zoom = () => page.evaluate(() => { const i = document.getElementById('sc-viewer-img'), t = getComputedStyle(i).transform, m = t === 'none' ? { a: 1, e: 0 } : new DOMMatrixReadOnly(t); return { s: Math.round(m.a * 100) / 100, x: Math.round(m.e), zoomed: document.getElementById('sc-viewer').classList.contains('zoomed') }; });
        expect(await zoom()).toEqual({ s: 1, x: 0, zoomed: false });
        // a tap on the picture: close up; again: whole
        await page.locator('#sc-viewer-img').click();
        expect(await zoom()).toMatchObject({ s: 2.5, zoomed: true });
        await page.locator('#sc-viewer .sc-viewer-stage').click();        // (its middle: the picture, wherever it has been moved to)
        expect(await zoom()).toEqual({ s: 1, x: 0, zoomed: false });
        // the keys: + and - step, 0 is whole again, the arrows move it
        await page.keyboard.press('Equal');
        await page.keyboard.press('Equal');
        expect((await zoom()).s).toBeCloseTo(2.25, 2);
        await page.keyboard.press('ArrowRight');
        expect((await zoom()).x).toBeLessThan(0);
        await page.keyboard.press('Minus');
        expect((await zoom()).s).toBeCloseTo(1.5, 2);
        await page.keyboard.press('Digit0');
        expect(await zoom()).toEqual({ s: 1, x: 0, zoomed: false });
        // two fingers pull it larger around the point between them; one finger then moves it, never off the screen; pinched
        // back under its own size it is whole again
        const hands = await page.evaluate(() => {
            const st = document.querySelector('#sc-viewer .sc-viewer-stage'), img = document.getElementById('sc-viewer-img'), r = st.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            const ev = (type, id, x, y) => st.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, bubbles: true, cancelable: true, clientX: x, clientY: y }));
            const scale = () => { const t = getComputedStyle(img).transform; return t === 'none' ? 1 : new DOMMatrixReadOnly(t).a; };
            const out = {};
            ev('pointerdown', 1, cx - 40, cy); ev('pointerdown', 2, cx + 40, cy);
            ev('pointermove', 1, cx - 120, cy); ev('pointermove', 2, cx + 120, cy);          // three times as far apart
            out.pulled = scale();
            ev('pointerup', 1, cx - 120, cy); ev('pointerup', 2, cx + 120, cy);
            ev('pointerdown', 1, cx, cy); ev('pointermove', 1, cx + 5000, cy);               // dragged far to the right
            const now = img.getBoundingClientRect();
            out.kept = [Math.round(now.left) <= Math.round(r.left) + 1, now.right > r.left + r.width / 2];
            ev('pointerup', 1, cx + 5000, cy);
            ev('pointerdown', 1, cx - 120, cy); ev('pointerdown', 2, cx + 120, cy);
            ev('pointermove', 1, cx - 10, cy); ev('pointermove', 2, cx + 10, cy);
            ev('pointerup', 1, cx - 10, cy); ev('pointerup', 2, cx + 10, cy);
            out.back = scale();
            return out;
        });
        expect(hands.pulled).toBeCloseTo(3, 1);
        expect(hands.kept).toEqual([true, true]);
        expect(hands.back).toBe(1);
        // a tap beside the picture puts it away; so does Escape, and only it (the conversation stays)
        await page.locator('#sc-viewer .sc-viewer-stage').click({ position: { x: 6, y: 6 } });
        await expect(viewer).toBeHidden();
        await pic.click();
        await expect(viewer).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(viewer).toBeHidden();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        // Save: on a phone the picture goes to the phone's own share sheet (where "Save image" is), as a file; on a computer it is the link's own download
        await page.evaluate(() => {
            window.__shared = [];
            Object.defineProperty(navigator, 'canShare', { value: (d) => !!(d && d.files && d.files.length), configurable: true });
            Object.defineProperty(navigator, 'share', { value: async (d) => { window.__shared.push(d.files.map(f => [f.name, f.type, f.size > 500])); }, configurable: true });
        });
        await pic.click();
        await expect(viewer).toBeVisible();
        page.once('download', (d) => d.cancel().catch(() => {}));
        await page.locator('#sc-viewer-save').click();
        await page.waitForTimeout(200);
        expect(await page.evaluate(() => window.__shared)).toEqual(phone ? [[['photo-2026-10-24.jpg', 'image/jpeg', true]]] : []);
        await page.keyboard.press('Escape');
        await expect(viewer).toBeHidden();

        // the photo's menu: from the line under it (its time)
        await photo.locator('.msg-time').click();
        await expect(menu).toBeVisible();
        await expect(viewer).toBeHidden();
        await expect(menu.locator('.msg-peek-what')).toHaveText('📷 Photo');
        expect(await rows(page)).toEqual([['Reply', 'View photo', 'Pin to the top'], ['Unsend']]);
        // ("View photo" is the way to the large picture with the keyboard)
        await menuItem(page, 'View photo').click();
        await expect(viewer).toBeVisible();
        await page.keyboard.press('Escape');
        // a finger held still on it for half a second: its menu, not the photo; and the tap that ends the hold opens nothing
        await finger(pic, [], { lift: 'stay' });
        await expect(menu).toBeVisible({ timeout: 3000 });
        await expect(viewer).toBeHidden();
        if (phone) {
            // (the sheet came up under the finger: the tap that ends the hold lands on the dimmed page, and must not close it)
            await page.evaluate(() => document.getElementById('sc-backdrop').click());
            await expect(menu).toBeVisible();
        }
        await liftFinger(pic);
        await pic.evaluate(img => img.click());
        await expect(viewer).toBeHidden();
        await page.evaluate(() => SealedChat.kit.handleEscape());
        await expect(menu).toBeHidden();
        // (a real tap on the dimmed page still closes a sheet)
        if (phone) {
            await photo.locator('.msg-time').click();
            await expect(menu).toBeVisible();
            await page.locator('#sc-backdrop').click({ position: { x: 20, y: 20 } });
            await expect(menu).toBeHidden();
        }
        // a finger that moves is not holding; nor is a quick tap
        await finger(pic, [[0, 30]], { lift: 'stay' });
        await page.waitForTimeout(750);
        await expect(menu).toBeHidden();
        await liftFinger(pic);
        await finger(pic, []);
        await page.waitForTimeout(750);
        await expect(menu).toBeHidden();
        // where the browser's own long press comes first (an Android phone's menu for a picture): the chat's menu in its place, under a finger ...
        await finger(pic, [], { lift: 'stay' });
        expect(await pic.evaluate((img) => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); img.dispatchEvent(e); return e.defaultPrevented; })).toBe(true);
        await expect(menu).toBeVisible();
        expect(await rows(page)).toEqual([['Reply', 'View photo', 'Pin to the top'], ['Unsend']]);
        await liftFinger(pic);
        await pic.evaluate(img => img.click());                  // (and the tap that ends that press opens no photo)
        await expect(viewer).toBeHidden();
        await page.evaluate(() => SealedChat.kit.handleEscape());
        await expect(menu).toBeHidden();
        // ... while a mouse's second button keeps the browser's own menu for a picture (Copy image, Save image as)
        expect(await pic.evaluate((img) => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); img.dispatchEvent(e); return e.defaultPrevented; })).toBe(false);
        await expect(menu).toBeHidden();
        // someone else's photo says whose it is
        await page.evaluate((pk) => { const t = SkateChat.getState().dmThreads[pk], mine = t.messages.find(m => m.type === 'image'); t.messages.push({ id: 'e'.repeat(64), type: 'image', text: '', from: 'Ben', mine: false, ts: Date.now() + 1000, status: 'sent', data: { src: mine.data.src } }); SkateApp.Render.chatUI(SkateChat.getState()); }, Ben.pk);
        await page.locator(`.chat-msg[data-mid="${'e'.repeat(64)}"] img.msg-img`).click();
        await expect(page.locator('#sc-viewer-img')).toHaveAttribute('alt', 'Photo from Ben');
        await page.keyboard.press('Escape');
        await app.noErrors();
    });

    test('on a touch screen a message drawn to the right is answered: far enough, it joins the reply; a short pull, a scroll or a mouse does nothing; for people who asked for less motion nothing slides', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Ben = person('Ben'), Cal = person('Cal');
        const { app, gen } = await device(page, context, theme, w, Ann);
        const room = (who, text, at) => put(w, S.group(who.sk, who.pk, gen, groupKey(GENERAL), { type: 'chat', text, from: who.name }, { at }));
        room(Ben, 'who is in for Saturday?', NOW_S - 600);
        room(Cal, 'me, if the ice is good', NOW_S - 300);
        await said(page, gen, 'me, if the ice is good');
        await openConv(page, 'group', gen);
        await expect(msg(page, 'who is in for Saturday?')).toBeVisible({ timeout: 15000 });
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        const bens = msg(page, 'who is in for Saturday?'), cals = msg(page, 'me, if the ice is good');
        const bar = page.locator('#chat-reply-bar'), hint = page.locator('#chat-swipe');
        const slid = (row) => row.evaluate(n => { const t = getComputedStyle(n).transform; return t === 'none' ? 0 : Math.round(new DOMMatrixReadOnly(t).e); });
        // the thread is the browser's to scroll up and down, and never sideways: what a finger does sideways is the chat's
        expect(await page.locator('#chat-messages').evaluate(m => [getComputedStyle(m).touchAction, getComputedStyle(m).overflowX])).toEqual(['pan-y pinch-zoom', 'hidden']);

        // a short pull: the message comes along a little, an arrow shows; let go, and nothing was answered
        await finger(bens.locator('.bubble'), [[20, 0], [36, 2]], { lift: 'stay' });
        expect(await slid(bens)).toBeGreaterThan(10);
        await expect(hint).toBeVisible();
        expect(await hint.evaluate(h => [h.classList.contains('on'), h.getAttribute('aria-hidden'), !!h.querySelector('svg')])).toEqual([false, 'true', true]);
        await liftFinger(bens.locator('.bubble'));
        await expect(bar).toBeHidden();
        await expect(hint).toBeHidden();
        await expect.poll(() => slid(bens)).toBe(0);
        // far enough (56 px): the arrow says so, and letting go answers it. The box has the keyboard, and no menu came up.
        await finger(bens.locator('.bubble'), [[20, 0], [50, 2], [90, 4]], { lift: 'stay' });
        expect(await hint.evaluate(h => h.classList.contains('on'))).toBe(true);
        expect(await page.evaluate(() => { const h = document.getElementById('chat-swipe').getBoundingClientRect(), b = [...document.querySelectorAll('#chat-messages .chat-msg')].find(n => n.textContent.includes('who is in for Saturday?')).querySelector('.bubble').getBoundingClientRect(); return h.left < b.left && Math.abs((h.top + h.bottom) / 2 - (b.top + b.bottom) / 2) <= 2; })).toBe(true);
        // (the finger lifts, and the tap a browser may still send at the end of such a drag is no tap on the message)
        await bens.locator('.bubble').evaluate((node) => { node.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true })); node.click(); });
        await expect(bar).toBeVisible();
        await expect(page.locator('#chat-reply-label')).toHaveText('↩ Replying to Ben: who is in for Saturday?');
        await expect(page.locator('#chat-input')).toBeFocused();
        await expect(page.locator('#sc-popover')).toBeHidden();
        await expect.poll(() => slid(bens)).toBe(0);
        // another one drawn aside joins the same reply; the first, drawn again, is not taken out of it
        await finger(cals.locator('.bubble'), [[30, 0], [80, 0]]);
        await expect(page.locator('#chat-reply-label')).toHaveText('↩ Replying to 2 messages');
        await finger(bens.locator('.bubble'), [[30, 0], [80, 0]]);
        await expect(page.locator('#chat-reply-label')).toHaveText('↩ Replying to 2 messages');
        await expect(page.locator('#chat-reply-chips .reply-chip')).toHaveCount(2);
        await page.evaluate(() => SkateApp.Actions.clearReply());
        await expect(bar).toBeHidden();
        // up or down is the thread's own scroll; a gesture the browser took away answers nothing; a mouse is not a finger
        await finger(bens.locator('.bubble'), [[4, 30], [70, 60]]);
        await expect(bar).toBeHidden();
        await finger(bens.locator('.bubble'), [[30, 0], [80, 0]], { lift: 'cancel' });
        await expect(bar).toBeHidden();
        expect(await slid(bens)).toBeLessThanOrEqual(60);
        await finger(bens.locator('.bubble'), [[30, 0], [90, 0]], { kind: 'mouse' });
        await expect(bar).toBeHidden();
        await expect.poll(() => slid(bens)).toBe(0);
        // one of my own can be answered the same way; a line of the app's own cannot
        await page.fill('#chat-input', 'count me in');
        await page.click('#btn-send');
        await expect(msg(page, 'count me in').locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
        await finger(msg(page, 'count me in').locator('.bubble'), [[30, 0], [80, 0]]);
        await expect(page.locator('#chat-reply-label')).toHaveText('↩ Replying to You: count me in');
        await page.evaluate(() => SkateApp.Actions.clearReply());

        // less motion asked for: the message does not slide; the arrow shows once the pull is far enough, and the answer is the same
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await finger(bens.locator('.bubble'), [[20, 0], [40, 0]], { lift: 'stay' });
        expect(await slid(bens)).toBe(0);
        expect(await hint.evaluate(h => h.style.opacity)).toBe('0');
        await finger(bens.locator('.bubble'), [[20, 0], [90, 0]], { lift: 'stay' });
        expect(await slid(bens)).toBe(0);
        expect(await hint.evaluate(h => [h.style.opacity, h.classList.contains('on'), h.getClientRects().length > 0])).toEqual(['1', true, true]);
        await liftFinger(bens.locator('.bubble'));
        await expect(page.locator('#chat-reply-label')).toHaveText('↩ Replying to Ben: who is in for Saturday?');
        await app.noErrors();
    });

    test('"Delete" on a message that did not go out deletes it at once, and Undo gives back its words, or its photo; an Undo that still waits is done the moment the page is put away', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app, dialogs } = await device(page, context, theme, w, Ann);
        put(w, S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text: 'are you coming?', fromName: 'Ben', toName: 'Ann' }, { at: NOW_S - 900 }));
        await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Ben.pk), { timeout: 15000 }).toBe(true);
        await page.evaluate((pk) => SkateChat.acceptRequest(pk), Ben.pk);
        await openConv(page, 'dm', Ben.pk);
        const box = page.locator('#chat-input'), note = page.locator('#sc-toasts .sc-toast');
        const lose = async (text) => { await box.fill(text); await page.click('#btn-send'); await expect(msg(page, text).locator('.msg-fail')).toBeVisible({ timeout: 20000 }); };
        await relays(page, 'fail');

        // Delete, from the row under the message: gone at once, here and in the chat itself (it would be tried again by itself).
        // "At once" is read in the same breath as the press: nothing is waited for, so a Delete that told the chat a moment
        // later (while the chat tries the message again by itself) is seen here.
        await lose('never mind');
        // (asked until the button is there: the chat may be trying the message again just then)
        await expect.poll(() => page.evaluate((pk) => {
            const row = [...document.querySelectorAll('#chat-messages .chat-msg')].find(n => n.textContent.includes('never mind'));
            const b = row && row.querySelector('.msg-fail [data-discard]');
            if (!b) return 'no button';
            b.click();
            return SkateChat.getState().dmThreads[pk].messages.filter(m => !m.system).map(m => m.text);
        }, Ben.pk), { timeout: 15000 }).toEqual(['are you coming?']);
        await expect(msg(page, 'never mind')).toHaveCount(0);
        expect(await texts(page, Ben.pk)).toEqual(['are you coming?']);
        await expect(note).toHaveText('Message deletedUndo');
        expect(await page.evaluate(() => !!document.getElementById('sc-toasts').closest('#chats-convo-mode'))).toBe(true);
        // Undo: its words are back in the box, ready to send again; nothing was sent meanwhile
        await note.locator('.toast-action').click();
        await expect(box).toHaveValue('never mind');
        await expect(page.locator('#btn-send')).toBeEnabled();
        await expect(note).toHaveCount(0);
        expect(await texts(page, Ben.pk)).toEqual(['are you coming?']);
        // with something else begun in the box since: the old words come back ahead of it, and nothing typed is lost
        await box.fill('');
        await lose('on my way');
        await msg(page, 'on my way').locator('.bubble').click();
        await menuItem(page, 'Delete').click();                         // (from the message's menu: the same)
        await expect(msg(page, 'on my way')).toHaveCount(0);
        await box.fill('typed since');
        await note.locator('.toast-action').click();
        await expect(box).toHaveValue('on my way\ntyped since');
        await box.fill('');
        // a photo that did not go out: Undo puts it back above the box, to wait for Send
        await page.evaluate((pk) => { const c = document.createElement('canvas'); c.width = 60; c.height = 40; c.getContext('2d').fillRect(0, 0, 60, 40); return SkateChat.sendDmImage(pk, c.toDataURL('image/jpeg', 0.8)); }, Ben.pk);
        const lost = page.locator('#chat-messages .chat-msg.photo-msg');
        await expect(lost.locator('.msg-fail')).toBeVisible({ timeout: 20000 });
        await lost.locator('.msg-fail button', { hasText: 'Delete' }).click();
        await expect(lost).toHaveCount(0);
        await expect(page.locator('#chat-staged')).toBeHidden();
        await note.locator('.toast-action').click();
        await expect(page.locator('#chat-staged img')).toBeVisible();
        await expect(page.locator('#btn-send')).toBeEnabled();
        await page.click('#btn-staged-x');
        // left alone, the notice goes by itself and the message stays deleted
        await lose('forget it');
        await msg(page, 'forget it').locator('.msg-fail button', { hasText: 'Delete' }).click();
        await expect(note).toHaveCount(0, { timeout: 9000 });
        expect(await texts(page, Ben.pk)).toEqual(['are you coming?']);
        await expect(box).toHaveValue('');
        await relays(page, 'go');

        // an Undo that still waits (a message unsent a moment ago) is done when the page is put away: a phone often says
        // no more than "hidden" before the page is gone
        await box.fill('see you at 7');
        await page.click('#btn-send');
        await sent(page, 'see you at 7');
        const id = await page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.find(m => m.text === 'see you at 7').id, Ben.pk);
        await msg(page, 'see you at 7').locator('.bubble').click();
        await menuItem(page, 'Unsend').click();
        await expect(note).toHaveText('Message unsentUndo');
        expect(await page.evaluate(([pk, i]) => !!SkateChat.getState().dmThreads[pk].messages.find(m => m.id === i).deleted, [Ben.pk, id])).toBe(false);
        // the notice stands over the foot of the thread, and the thread makes room for it: its last message is above the notice, not under it
        const room = () => page.evaluate(() => { const n = document.querySelector('#sc-toasts .sc-toast'), rows = document.querySelectorAll('#chat-messages > .chat-msg'), last = rows[rows.length - 1].getBoundingClientRect(), m = document.getElementById('chat-messages'); return { clear: !n || last.bottom <= n.getBoundingClientRect().top, atEnd: m.scrollHeight - m.scrollTop - m.clientHeight < 4, marked: m.parentNode.classList.contains('sc-has-toast'), foot: getComputedStyle(m).paddingBottom }; });
        expect(await room()).toEqual({ clear: true, atEnd: true, marked: true, foot: '70px' });
        // (the chat is told in the breath in which the page is hidden: read here before any timer could run, so the
        // notice's own five seconds running out cannot stand in for it)
        expect(await page.evaluate(async ([pk, i]) => {
            Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
            document.dispatchEvent(new Event('visibilitychange'));
            await null; await null;
            return !!SkateChat.getState().dmThreads[pk].messages.find(m => m.id === i).deleted;
        }, [Ben.pk, id])).toBe(true);
        await expect(note).toHaveCount(0);
        expect(await room()).toEqual({ clear: true, atEnd: true, marked: false, foot: '10px' });         // (the notice is gone: so is the room made for it)
        await page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
        expect(dialogs).toEqual([]);
        await app.noErrors();
    });

    test('a message unsent just before the page goes is unsent all the same: the wish is written down at the tap, struck out by Undo, and done at the next start, for the other person too; one that could not go out while the page was put away goes out when it is back', async ({ browser, page, context, theme }, info) => {
        test.skip(/dark/.test(info.project.name), 'two devices talking: once on a computer, once on a phone');
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app } = await device(page, context, theme, w, Ann);
        const ctxB = await browser.newContext(), pb = await ctxB.newPage();
        try {
            await device(pb, ctxB, theme, w, Ben);
            const thread = (p, pk) => p.evaluate((k) => (SkateChat.getState().dmThreads[k]?.messages || []).map(m => (m.deleted ? '(unsent)' : m.text)), pk);
            const his = () => thread(pb, Ann.pk);
            const written = (p) => p.evaluate(() => (SkateSettings.get('chatUnsendLater') || []).length);
            await pb.evaluate((pk) => { SkateChat.startDm(pk, 'Ann'); return SkateChat.sendDm('hi Ann'); }, Ann.pk);
            await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Ben.pk), { timeout: 20000 }).toBe(true);
            await page.evaluate((pk) => SkateChat.acceptRequest(pk), Ben.pk);
            await openConv(page, 'dm', Ben.pk);
            const note = page.locator('#sc-toasts .sc-toast'), unsentRows = page.locator('#chat-messages .chat-msg.deleted');
            const say = async (text) => { await page.fill('#chat-input', text); await page.click('#btn-send'); await sent(page, text); await expect.poll(async () => (await his()).includes(text), { timeout: 20000 }).toBe(true); };
            const unsend = async (text) => { await msg(page, text).locator('.bubble').click(); await menuItem(page, 'Unsend').click(); await expect(note).toHaveText('Message unsentUndo'); };

            // Undo: the wish that was written down at the tap is struck out again
            await say('see you at 7');
            expect(await written(page)).toBe(0);
            await unsend('see you at 7');
            expect(await written(page)).toBe(1);
            await note.locator('.toast-action').click();
            await expect(unsentRows).toHaveCount(0);
            expect(await written(page)).toBe(0);

            // put away while nothing can go out (a phone in a lift): the chat could not send it, and nobody is there to be
            // told. It stays written down, it still reads "Message unsent", and it goes out when the page is back.
            await say('wrong chat, sorry');
            await unsend('wrong chat, sorry');
            await relays(page, 'fail');
            await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
            await expect(note).toHaveCount(0);
            await expect.poll(() => page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.some(m => m.text === 'wrong chat, sorry'), Ben.pk), { timeout: 15000 }).toBe(true);   // (the chat took it back: nobody was told)
            await page.waitForTimeout(300);
            expect(await written(page)).toBe(1);
            await expect(unsentRows).toHaveCount(1);
            expect(await his()).toEqual(['hi Ann', 'see you at 7', 'wrong chat, sorry']);
            await relays(page, 'go');
            await page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
            await expect.poll(his, { timeout: 20000 }).toEqual(['hi Ann', 'see you at 7', '(unsent)']);
            await expect.poll(() => written(page), { timeout: 15000 }).toBe(0);
            await expect(unsentRows).toHaveCount(1);

            // unsent, and the tab is closed before the notice has ended ...
            await say('the door code is 4471');
            await unsend('the door code is 4471');
            await expect(unsentRows).toHaveCount(2);
            expect(await written(page)).toBe(1);
            await page.waitForTimeout(700);
            await page.close();
            // ... she opens the app again a minute later: it is unsent, here and for him, and nothing is left written down
            const again = await context.newPage();
            const errors = [];
            again.on('pageerror', (e) => errors.push(e.message));
            await again.goto('/skate/nowhere');                           // (Safari's engine has no clock to set on a page that was never anywhere)
            await again.clock.setFixedTime(new Date(new Date(NOW_ISO).getTime() + 60000));
            await again.goto('/skate/');
            await again.waitForFunction(() => window.SkateChat && SkateChat.booted, null, { timeout: 25000 });
            await expect.poll(his, { timeout: 25000 }).toEqual(['hi Ann', 'see you at 7', '(unsent)', '(unsent)']);
            await expect.poll(() => thread(again, Ben.pk), { timeout: 15000 }).toEqual(['hi Ann', 'see you at 7', '(unsent)', '(unsent)']);
            await expect.poll(() => written(again), { timeout: 15000 }).toBe(0);
            expect(errors).toEqual([]);
        } finally { await ctxB.close().catch(() => {}); }
        await app.noErrors();
    });

    test('two messages unsent one after the other: the thread makes room for every notice that stands, so the newest message is never under one, and a tap on it is a tap on it', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann');
        const { app } = await device(page, context, theme, w, Ann);
        const crew = await page.evaluate(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        await openConv(page, 'group', crew);
        for (const text of ['hello all', 'wrong chat 1', 'wrong chat 2', 'wrong chat 3']) { await page.fill('#chat-input', text); await page.click('#btn-send'); await sent(page, text); }
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        const notes = page.locator('#sc-toasts .sc-toast'), menu = page.locator('#sc-popover');
        /** The last message of the thread, as a finger meets it: what lies at its bubble's middle, and where it and the notices stand. */
        const last = () => page.evaluate(() => {
            const rows = document.querySelectorAll('#chat-messages > .chat-msg'), row = rows[rows.length - 1], b = row.querySelector('.bubble').getBoundingClientRect();
            const x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y), m = document.getElementById('chat-messages');
            const tops = [...document.querySelectorAll('#sc-toasts .sc-toast')].map(n => n.getBoundingClientRect().top), stack = document.getElementById('sc-toasts');
            return { x, y, hit: !hit ? 'nothing' : hit.closest('.sc-toast') ? 'a notice' : row.contains(hit) ? 'the message' : 'something else', clear: !tops.length || row.getBoundingClientRect().bottom <= Math.min(...tops), atEnd: m.scrollHeight - m.scrollTop - m.clientHeight < 4, foot: parseFloat(getComputedStyle(m).paddingBottom), stack: stack ? Math.round(stack.getBoundingClientRect().height) : 0 };
        });
        const unsend = async (text) => { await msg(page, text).locator('.bubble').click(); await menuItem(page, 'Unsend').click(); };
        await unsend('wrong chat 1');
        await expect(notes).toHaveCount(1);
        const one = await last();
        expect(one).toMatchObject({ hit: 'the message', clear: true, atEnd: true, foot: 70 });
        await unsend('wrong chat 2');
        await expect(notes).toHaveCount(2);
        // two notices stand over the foot of the thread: it has made room for both (what they take, and the air there was over one)
        const two = await last();
        expect(two).toMatchObject({ hit: 'the message', clear: true, atEnd: true });
        expect(two.stack).toBeGreaterThan(one.stack + 40);
        expect(two.foot).toBe(two.stack + 22);
        // the tap that was meant for the third message lands on it: its menu opens, and nothing was taken back
        if (phone) await page.touchscreen.tap(two.x, two.y); else await page.mouse.click(two.x, two.y);
        await expect(menu).toBeVisible();
        await expect(menu.locator('.msg-peek-what')).toHaveText('wrong chat 3');
        await expect(notes).toHaveCount(2);
        await menuItem(page, 'Unsend').click();
        await expect(notes).toHaveCount(3);
        expect(await last()).toMatchObject({ clear: true, atEnd: true });
        // the notices end: all three are unsent, the first message is not, and the room made for them is given back
        await page.evaluate(() => SealedChat.kit.flushUndo());
        await expect.poll(() => page.evaluate((g) => SkateChat.getState().groups[g].messages.filter(m => m.mine && !m.system).map(m => (m.deleted ? '(unsent)' : m.text)), crew), { timeout: 20000 }).toEqual(['hello all', '(unsent)', '(unsent)', '(unsent)']);
        await expect(notes).toHaveCount(0);
        expect(await last()).toMatchObject({ foot: 10, atEnd: true });
        await app.noErrors();
    });

    test('a tap on a message is that message\'s: a finger on its bubble opens its menu however near a name, a reaction or "Delete" it comes down, and those still answer a tap on themselves; the edge of a bubble is the bubble\'s for a mouse too', async ({ page, context, theme, browserName }, info) => {
        const phone = /phone/.test(info.project.name);
        test.skip(phone && browserName !== 'chromium', 'a finger of a given width is pressed through Chromium\'s own protocol');
        const w = world(), Ann = person('Ann'), Ben = person('Ben'), Cal = person('Cal');
        const { app, gen } = await device(page, context, theme, w, Ann);
        const room = (who, payload, at) => put(w, S.group(who.sk, who.pk, gen, groupKey(GENERAL), { from: who.name, ...payload }, { at }));
        const first = room(Ben, { type: 'chat', text: 'how is the ice at Greenwood?' }, NOW_S - 900);
        room(Cal, { type: 'react', to: first, e: '❤️', on: 1, text: '❤️' }, NOW_S - 800);
        room(Cal, { type: 'chat', text: 'flooded at six' }, NOW_S - 400);
        await said(page, gen, 'flooded at six');
        await openConv(page, 'group', gen);
        await expect(msg(page, 'how is the ice').locator('.react-chip')).toHaveText('❤️ 1', { timeout: 15000 });
        // one of her own that did not go out, under the others: "Not sent. Try again · Delete" stands under its bubble
        await relays(page, 'fail');
        await page.fill('#chat-input', 'never mind, I will ask at the rink tomorrow');
        await page.click('#btn-send');
        await expect(msg(page, 'never mind').locator('.msg-fail')).toBeVisible({ timeout: 20000 });
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        /** What a tap did: whose menu is open, whether her reaction went out to everyone, what became of the message that did not go. */
        const did = () => page.evaluate(([g, me]) => {
            const p = document.getElementById('sc-popover'), open = !!p && !p.classList.contains('hidden'), list = SkateChat.getState().groups[g].messages;
            const bens = list.find(x => x.text === 'how is the ice at Greenwood?'), lost = list.find(x => /^never mind/.test(x.text || ''));
            return { menu: open ? p.getAttribute('aria-label') : null, reacted: Object.values(bens.reacts || {}).some(pks => pks.includes(me)), lost: !lost ? 'deleted' : lost.status };
        }, [gen, Ann.pk]);
        const calm = { reacted: false, lost: 'failed' };
        const reset = async () => {
            await page.evaluate(() => { SealedChat.kit.handleEscape(); document.querySelectorAll('#sc-toasts .sc-toast').forEach(n => n.remove()); if (document.activeElement) document.activeElement.blur(); });
            await expect(page.locator('#sc-popover')).toBeHidden();
        };
        const geo = await page.evaluate(() => {
            const row = (t) => [...document.querySelectorAll('#chat-messages > .chat-msg')].find(r => r.textContent.includes(t)), box = (n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, x: r.left + r.width / 2, y: r.top + r.height / 2, tall: r.height }; };
            const bens = row('how is the ice'), lost = row('never mind');
            return { bubble: box(bens.querySelector('.bubble')), name: box(bens.querySelector('.sender')), chip: box(bens.querySelector('.react-chip')), lost: box(lost.querySelector('.bubble')), del: box(lost.querySelector('[data-discard]')), again: box(lost.querySelector('[data-retry]')) };
        });
        // (as drawn: the name right over the bubble, the reaction right under it, and both within a finger's width of its words)
        expect(geo.bubble.top - geo.name.bottom).toBeLessThan(6);
        expect(geo.chip.top - geo.bubble.bottom).toBeLessThan(6);

        if (phone) {
            const cdp = await context.newCDPSession(page);
            const tap = async (x, y, r) => {
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(x), y: Math.round(y), radiusX: r, radiusY: r, force: 1 }] });
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                await page.waitForTimeout(250);
            };
            // a finger (a fine one, and one 28 px across) anywhere down the bubble, where its words begin: the name is over that
            // spot and the reaction under it. Every time: the message's menu, no reaction sent, nobody's own menu.
            const wrong = [];
            for (const r of [1, 14]) for (let dy = 3; dy < geo.bubble.tall - 1; dy += 5) {
                await tap(geo.bubble.left + 20, geo.bubble.top + dy, r);
                const got = await did();
                if (got.menu !== 'Ben\'s message' || got.reacted || !await page.locator('#sc-popover .react-pick').count()) wrong.push({ r, dy, ...got });
                await reset();
            }
            expect(wrong).toEqual([]);
            // on the message that did not go out, over "Delete" and over "Try again": the menu of the message, which stays as it was
            for (const over of ['del', 'again']) for (const up of [4, 9, 14, 20]) {
                await tap(Math.min(geo[over].x, geo.lost.right - 6), geo.lost.bottom - up, 14);
                const got = await did();
                if (got.menu !== 'Your message' || got.lost !== 'failed') wrong.push({ over, up, ...got });
                await reset();
            }
            expect(wrong).toEqual([]);
            // the things around a bubble still answer a tap on themselves: the name (whose menu it is), the reaction (hers is added)
            await relays(page, 'go');
            await tap(geo.name.x, geo.name.y, 14);
            expect(await did()).toEqual({ menu: 'Ben', ...calm });
            await reset();
            await tap(geo.chip.x, geo.chip.y, 14);
            await expect.poll(async () => (await did()).reacted).toBe(true);
            expect((await did()).menu).toBe(null);
            // ... and "Delete" under the message that did not go out deletes it
            await tap(geo.del.x, geo.del.y, 14);
            await expect.poll(async () => (await did()).lost).toBe('deleted');
        } else {
            // a mouse points at one spot: the lowest strip of the bubble, over the reaction, and its top edge, under the name
            for (const [x, y] of [[geo.chip.x, geo.bubble.bottom - 2], [geo.chip.x, geo.bubble.bottom - 6], [geo.name.x, geo.bubble.top + 1]]) {
                await page.waitForTimeout(600);                                         // (two quick clicks on one spot mark a word, to copy it: no menu then)
                await page.mouse.click(x, y);
                await expect(page.locator('#sc-popover .react-pick').first()).toBeVisible();
                expect(await did()).toEqual({ menu: 'Ben\'s message', ...calm });
                await reset();
            }
            // the lowest strip of the bubble that did not go out, over "Delete": its menu, and it is still there
            await page.mouse.click(Math.min(geo.del.x, geo.lost.right - 6), geo.lost.bottom - 3);
            await expect(page.locator('#sc-popover')).toBeVisible();
            expect(await did()).toEqual({ menu: 'Your message', ...calm });
            await reset();
            // the reaction and the name answer a click on themselves
            await relays(page, 'go');
            await page.mouse.click(geo.name.x, geo.name.y);
            expect(await did()).toEqual({ menu: 'Ben', ...calm });
            await reset();
            await page.mouse.click(geo.chip.x, geo.chip.y);
            await expect.poll(async () => (await did()).reacted).toBe(true);
        }
        await relays(page, 'go');
        await app.noErrors();
    });
});
