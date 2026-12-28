// v4.0: the message box, rebuilt. On the relay world (relay-world.js), one phone or computer, in all four projects
// (light and dark, phone and desktop):
//  - one field that grows with its words to five lines and then scrolls, with its row ("+", the field, Send) never
//    moving; Send is on only with something to send; from 450 characters a counter, and past the limit the words stay
//    whole and Send is off (a long paste lost its end at 500 without a word);
//  - Enter sends where there is a keyboard under the hands and makes a new line on a phone (the Send button sends
//    there), and never while an input method is still putting a word together;
//  - "+" offers what else can be sent here: a photo (never in a public room), a sticker, a poll; what is being
//    answered or edited stands over the field as part of the box, with a way out that says what it cancels; with an
//    empty box, Up brings back the last thing you said, to change it;
//  - a picked or pasted photo waits above the box, to be looked at or taken away, and goes out with Send (with the
//    note typed under it); it belongs to the conversation it was picked in;
//  - the box does not take the keyboard by itself on a phone, and never from another field; while a phone's keyboard
//    is up the conversation stands in what is left of the screen, its bar at the top and the box on the keyboard;
//  - in a public room, what you send shows as on its way at once, before the word filter has answered; refused, it
//    is back in the box;
//  - and on a page that is nothing but the chat: the conversation has the chat's own look, the host is told when a
//    conversation is open, and what the host adds to "+" is offered.
const crypto = require('crypto');
const zlib = require('zlib');
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const put = (w, pack, i = 0) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); return pack.id; };
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const GENERAL = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
/** a real w×h PNG (a gradient), for the photo box */
function png(w, h) {
    const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; raw[i] = (x * 4) & 255; raw[i + 1] = (y * 5) & 255; raw[i + 2] = 200; }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** One device on the relay world, as `who`, with Chats on and in front. */
async function device(page, context, theme, w, who, settings = {}) {
    const app = await prepare(page, context, { theme, settings: { showChats: true, ...settings } });
    await w.attach(context, who.name);
    await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
    await app.open();
    await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
    const rooms = await page.evaluate(() => Object.fromEntries(Object.values(SkateChat.getState().publicRooms).map(r => [r.roomKey, r.id])));
    await app.view('chats');
    return { app, rooms };
}
const openConv = async (page, kind, id) => { await page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]); await expect(page.locator('#chats-convo-mode')).toBeVisible(); };
const toList = async (page) => { await page.evaluate(() => SkateApp.Actions.backToList()); await expect(page.locator('#chats-list-mode')).toBeVisible(); };
const msg = (page, text) => page.locator('#chat-messages .chat-msg', { hasText: text });
const texts = (page, id) => page.evaluate((i) => { const s = SkateChat.getState(), c = s.groups[i] || s.dmThreads[i]; return ((c && c.messages) || []).filter(m => !m.system).map(m => (m.type === 'image' ? '[photo]' : m.text)); }, id);

test.describe('the message box (v4.0)', () => {
    test.setTimeout(120000);

    test('one field that grows to five lines with its row standing still; Send is on only with something to send; a counter from 450 and nothing cut; Enter sends with a keyboard and makes a new line on a phone, never while a word is being put together', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        await openConv(page, 'group', rooms.general);
        const box = page.locator('#chat-input'), send = page.locator('#btn-send'), count = page.locator('#chat-count');
        // as it starts: nothing to send, so Send is off; no silent limit on the field; the key on a phone's keyboard says what it does
        await expect(send).toBeDisabled();
        expect(await box.evaluate(b => [b.tagName, b.hasAttribute('maxlength'), b.getAttribute('enterkeyhint'), b.getAttribute('dir')])).toEqual(['TEXTAREA', false, phone ? 'enter' : 'send', 'auto']);
        await expect(send).toHaveAttribute('aria-label', 'Send');
        // it grows with its words, up to five lines, then scrolls inside; the row's foot never moves
        const at = () => page.evaluate(() => { const b = document.getElementById('chat-input'), r = b.getBoundingClientRect(), s = document.getElementById('btn-send').getBoundingClientRect(), p = document.getElementById('btn-chat-plus').getBoundingClientRect(); return { tall: Math.round(r.height), line: parseFloat(getComputedStyle(b).lineHeight), foot: [Math.round(r.bottom), Math.round(s.bottom), Math.round(p.bottom)], scrolls: b.scrollHeight > b.clientHeight + 1 }; });
        const one = await at();
        expect([one.tall, one.scrolls]).toEqual([44, false]);
        const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
        await box.fill(lines(3));
        const three = await at();
        expect(three.tall).toBe(Math.round(one.line * 3 + 22));
        await box.fill(lines(5));
        const five = await at();
        expect([five.tall, five.scrolls]).toEqual([Math.round(one.line * 5 + 22), false]);
        await box.fill(lines(9));
        const nine = await at();
        expect([nine.tall, nine.scrolls]).toEqual([five.tall, true]);
        expect([three.foot, five.foot, nine.foot]).toEqual([one.foot, one.foot, one.foot]);
        await box.fill('');
        expect((await at()).tall).toBe(44);
        // Send: on with words, off with none (spaces are none)
        await box.fill('hello');
        await expect(send).toBeEnabled();
        await box.fill('   ');
        await expect(send).toBeDisabled();
        // the counter speaks up from 450, and past 500 the words stay whole and Send is off
        await box.fill('x'.repeat(449));
        await expect(count).toBeHidden();
        await box.fill('x'.repeat(450));
        await expect(count).toHaveText('50 left');
        await box.fill('x'.repeat(500));
        await expect(count).toHaveText('0 left');
        await expect(send).toBeEnabled();
        await box.fill('y'.repeat(512));
        await expect(count).toHaveText('12 too many');
        expect(await count.evaluate(c => c.classList.contains('over'))).toBe(true);
        await expect(send).toBeDisabled();
        await page.evaluate(() => SkateApp.Actions.sendCurrent());        // (however Send is reached: nothing goes out, and nothing is cut)
        await page.waitForTimeout(300);
        expect(await box.inputValue()).toBe('y'.repeat(512));
        expect(await texts(page, rooms.general)).toEqual([]);
        await box.fill('');
        await expect(count).toBeHidden();

        // an input method still putting a word together: its Enter is not ours, on any device
        await box.fill('こんにち');
        const composing = await box.evaluate(b => {
            const a = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true });
            const c = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
            Object.defineProperty(c, 'keyCode', { get: () => 229 });
            b.dispatchEvent(a); b.dispatchEvent(c);
            return [a.defaultPrevented, c.defaultPrevented];
        });
        expect(composing).toEqual([false, false]);
        await page.waitForTimeout(300);
        expect(await texts(page, rooms.general)).toEqual([]);
        expect(await box.inputValue()).toBe('こんにち');
        await box.fill('');

        // Enter
        await box.fill('first line');
        await box.press('Shift+Enter');
        await box.pressSequentially('second line');
        expect(await box.inputValue()).toBe('first line\nsecond line');       // Shift+Enter is a new line everywhere
        await box.press('Enter');
        if (phone) {
            // a phone: a new line (there is no Shift to hold there), and nothing has gone out; the Send button sends
            expect(await box.inputValue()).toBe('first line\nsecond line\n');
            expect(await texts(page, rooms.general)).toEqual([]);
            await send.click();
        }
        await expect.poll(() => texts(page, rooms.general), { timeout: 15000 }).toEqual(['first line\nsecond line']);
        await expect(box).toHaveValue('');
        await expect(send).toBeDisabled();
        // and the two lines are two lines in the thread
        expect(await msg(page, 'first line').locator('.msg-text').evaluate(n => n.getBoundingClientRect().height > parseFloat(getComputedStyle(n).lineHeight) * 1.5)).toBe(true);
        // Ctrl+Enter sends anywhere (a tablet with a keyboard)
        await box.fill('with the control key');
        await box.press('Control+Enter');
        await expect.poll(() => texts(page, rooms.general), { timeout: 15000 }).toEqual(['first line\nsecond line', 'with the control key']);
        await app.noErrors();
    });

    test('"+" offers what else can be sent here (a photo never in a public room); what is being answered or edited stands over the field as part of the box; Up brings back my last message to change it; Escape puts one thing away at a time', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        await page.waitForFunction(() => window.SkateStickers && SkateStickers.state === 'ready');
        await openConv(page, 'group', rooms.general);
        const plus = page.locator('#btn-chat-plus'), tray = page.locator('#chat-tray');
        const tiles = () => tray.locator('button').evaluateAll(bs => bs.filter(b => b.getClientRects().length).map(b => b.textContent.trim()));
        const foot = () => page.evaluate(() => Math.round(document.getElementById('chat-input').getBoundingClientRect().bottom));
        // a public room: a sticker or a poll, no photo. The choices stack above the row, which stays where it was.
        await expect(tray).toBeHidden();
        expect(await plus.evaluate(b => [b.getAttribute('aria-expanded'), b.getAttribute('aria-label'), b.getAttribute('aria-controls')])).toEqual(['false', 'Add a photo, sticker or poll', 'chat-tray']);
        const was = await foot();
        await plus.click();
        await expect(tray).toBeVisible();
        expect(await tiles()).toEqual(['Sticker', 'Poll']);
        expect(await plus.evaluate(b => [b.getAttribute('aria-expanded'), b.getAttribute('aria-label')])).toEqual(['true', 'Close']);
        expect(await page.evaluate(() => { const t = document.getElementById('chat-tray').getBoundingClientRect(), r = document.querySelector('.sc-composer-row').getBoundingClientRect(), b = [...document.querySelectorAll('#chat-tray button')].filter(x => x.getClientRects().length); return [t.bottom <= r.top + 1, b.every(x => x.getBoundingClientRect().height >= 44), !!document.getElementById('chat-tray').closest('#chat-input-bar')]; })).toEqual([true, true, true]);
        expect(await foot()).toBe(was);
        // Escape puts the choices away, and only them
        await page.locator('#chat-input').focus();
        await page.keyboard.press('Escape');
        await expect(tray).toBeHidden();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        expect(await plus.getAttribute('aria-expanded')).toBe('false');
        // Poll opens the poll maker (the choices are put away again); the sticker picker hangs from "+"
        await plus.click();
        await page.click('#btn-chat-poll');
        await expect(page.locator('#poll-modal')).toBeVisible();
        await expect(tray).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(page.locator('#poll-modal')).toBeHidden();
        await plus.click();
        await page.click('#btn-chat-sticker');
        await expect(page.locator('#sc-popover .sticker-pick').first()).toBeVisible();
        await expect(tray).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(page.locator('#sc-popover')).toBeHidden();

        // a private conversation: a photo too. While it still waits in Pending there is no box at all.
        put(w, S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text: 'see you at 6', fromName: 'Ben', toName: 'Ann' }, { at: NOW_S - 600 }));
        await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Ben.pk), { timeout: 15000 }).toBe(true);
        // the choices belong to the conversation they were opened in: going straight to another one puts them away
        // (they stayed open, and the next tap on "+" there closed them instead of offering anything)
        await plus.click();
        await expect(tray).toBeVisible();
        await openConv(page, 'group', rooms.leisure);
        await expect(page.locator('#chat-name')).toHaveText('Leisure Skating');
        await expect(tray).toBeHidden();
        expect(await plus.getAttribute('aria-expanded')).toBe('false');
        await toList(page);
        await openConv(page, 'dm', Ben.pk);
        await expect(page.locator('#chat-input-bar')).toBeHidden();
        await page.evaluate((pk) => SkateChat.acceptRequest(pk), Ben.pk);
        await expect(page.locator('#chat-input-bar')).toBeVisible();
        await plus.click();
        expect(await tiles()).toEqual(['Photo', 'Sticker', 'Poll']);
        await plus.click();
        await expect(tray).toBeHidden();

        // answering: the line about what is answered is part of the message box, right over the field, and its way out says what it cancels
        const benId = await page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages[0].id, Ben.pk);
        await page.evaluate(([pk, id]) => SkateApp.Actions.setReply(SkateChat.getState().dmThreads[pk].messages.find(m => m.id === id)), [Ben.pk, benId]);
        const bar = page.locator('#chat-reply-bar');
        await expect(bar).toBeVisible();
        await expect(page.locator('#chat-reply-label')).toHaveText('↩ Replying to Ben: see you at 6');
        await expect(page.locator('#btn-reply-cancel')).toHaveAttribute('aria-label', 'Cancel reply');
        expect(await page.evaluate(() => { const b = document.getElementById('chat-reply-bar'), r = document.querySelector('.sc-composer-row'), s = getComputedStyle(b); return [!!b.closest('#chat-input-bar'), b.getBoundingClientRect().bottom <= r.getBoundingClientRect().top + 1, s.borderTopWidth, s.borderBottomWidth, s.backgroundColor]; })).toEqual([true, true, '0px', '0px', 'rgba(0, 0, 0, 0)']);
        await expect(page.locator('#chat-input')).toBeFocused();               // (asked for: a reply is about to be written, on a phone too)
        await page.keyboard.press('Escape');
        await expect(bar).toBeHidden();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();

        // Up in an empty box: my last message comes back to be changed. Send saves; the way out says "Cancel edit".
        await page.fill('#chat-input', 'see you at 7');
        await page.click('#btn-send');
        await expect(msg(page, 'see you at 7').locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
        const box = page.locator('#chat-input');
        await box.fill('half a thought');
        await box.press('ArrowUp');                                             // (words in the box: Up is just Up)
        await expect(bar).toBeHidden();
        await box.fill('');
        await box.press('ArrowUp');
        await expect(bar).toBeVisible();
        await expect(page.locator('#chat-reply-label')).toHaveText('✏️ Editing your message');
        await expect(page.locator('#chat-reply-what')).toHaveText('see you at 7');
        await expect(page.locator('#btn-reply-cancel')).toHaveAttribute('aria-label', 'Cancel edit');
        await expect(box).toHaveValue('see you at 7');
        await expect(page.locator('#btn-send')).toHaveAttribute('aria-label', 'Save');
        // Escape gives the edit up: the box is as it was, and Send sends again
        await page.keyboard.press('Escape');
        await expect(bar).toBeHidden();
        await expect(box).toHaveValue('');
        await expect(page.locator('#btn-send')).toHaveAttribute('aria-label', 'Send');
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        // again, and saved this time. What the reader selects in the moment after Up is theirs: the caret is put after the last
        // word at once, never a moment later (it undid a "select all", and the new words were added to the old ones)
        expect(await box.evaluate(async (b) => { b.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); const at = [b.selectionStart, b.selectionEnd]; b.select(); await new Promise(r => setTimeout(r, 200)); return [b.value, at, b.selectionStart, b.selectionEnd]; })).toEqual(['see you at 7', [12, 12], 0, 12]);
        await box.fill('see you at 7:30');
        await page.click('#btn-send');
        await expect(msg(page, 'see you at 7:30').locator('.msg-edited')).toHaveText('edited', { timeout: 15000 });
        await expect(bar).toBeHidden();
        expect((await texts(page, Ben.pk)).filter(t => /see you at 7/.test(t))).toEqual(['see you at 7:30']);
        // somebody else's last word is not mine to change: Up does nothing there
        put(w, S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text: 'fine by me', fromName: 'Ben', toName: 'Ann' }, { at: NOW_S + 30 }));
        await expect(msg(page, 'fine by me')).toBeVisible({ timeout: 15000 });
        await box.press('ArrowUp');
        await expect(page.locator('#chat-reply-what')).toHaveText('see you at 7:30');   // (my own last one, not Ben's)
        await page.keyboard.press('Escape');
        void phone;
        await app.noErrors();
    });

    test('a picked photo waits above the box, can be taken away, belongs to its conversation, and goes out with Send, the note typed under it after it; a pasted one waits too', async ({ page, context, theme, browserName }) => {
        const w = world(), Ann = person('Ann');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        const crew = await page.evaluate(async () => (await SkateChat.createGroup({ name: 'Photo crew' })).groupId);
        await openConv(page, 'group', crew);
        const stage = page.locator('#chat-staged'), send = page.locator('#btn-send'), box = page.locator('#chat-input');
        const photos = () => page.evaluate((g) => SkateChat.getState().groups[g].messages.filter(m => m.type === 'image').length, crew);
        const pick = () => page.locator('#chat-photo-file').setInputFiles({ name: 'rink.png', mimeType: 'image/png', buffer: png(800, 600) });
        await expect(stage).toBeHidden();
        await expect(send).toBeDisabled();
        // picked: nothing is sent. It stands above the row as a small picture, with what will happen and who will see it.
        await pick();
        await expect(stage).toBeVisible({ timeout: 15000 });
        await expect(page.locator('#chat-staged-words')).toHaveText('It goes when you tap Send. Only people in Photo crew will see it.');
        expect(await page.evaluate(() => { const i = document.getElementById('chat-staged-img'), r = i.getBoundingClientRect(), row = document.querySelector('.sc-composer-row').getBoundingClientRect(), x = document.getElementById('btn-staged-x'); return [i.getAttribute('src').slice(0, 23), Math.round(r.width), Math.round(r.height), r.bottom <= row.top, x.getAttribute('aria-label'), !!document.getElementById('chat-staged').closest('#chat-input-bar')]; })).toEqual(['data:image/jpeg;base64,', 72, 72, true, 'Remove photo', true]);
        expect(await photos()).toBe(0);
        await expect(send).toBeEnabled();                                       // (there is something to send now)
        await expect(box).toHaveAttribute('placeholder', 'Add a note…');
        // taken away again: as if it had never been picked
        await page.click('#btn-staged-x');
        await expect(stage).toBeHidden();
        await expect(send).toBeDisabled();
        await expect(box).toHaveAttribute('placeholder', 'Message as Ann…');
        expect(await photos()).toBe(0);
        // picked again, and left there: its conversation's row says something was begun; another conversation has no photo waiting
        await pick();
        await expect(stage).toBeVisible({ timeout: 15000 });
        await toList(page);
        await expect(page.locator(`#conversation-list li.conv-item[data-id="${crew}"] .conv-preview`)).toHaveText('Draft: Photo');
        await openConv(page, 'group', rooms.general);
        await expect(stage).toBeHidden();
        await expect(send).toBeDisabled();
        await page.fill('#chat-input', 'nothing to do with the photo');
        await page.click('#btn-send');
        await expect.poll(() => texts(page, rooms.general), { timeout: 15000 }).toEqual(['nothing to do with the photo']);
        expect(await photos()).toBe(0);
        // back where it was picked: still waiting. With a note under it, Send sends the photo and then the note.
        await toList(page);
        await openConv(page, 'group', crew);
        await expect(stage).toBeVisible();
        await box.fill('the rink under the lights');
        await send.click();
        await expect(stage).toBeHidden();
        await expect(box).toHaveValue('');
        await expect.poll(() => texts(page, crew), { timeout: 20000 }).toEqual(['[photo]', 'the rink under the lights']);
        await expect.poll(() => page.evaluate((g) => SkateChat.getState().groups[g].messages.filter(m => !m.system).every(m => m.status === 'sent' && !m.localId), crew), { timeout: 30000 }).toBe(true);
        await expect(page.locator('#chat-messages img.msg-img')).toHaveCount(1);
        // the photo in the thread: as wide as the picture, no wider than 280 px, its own time under it
        expect(await page.evaluate(() => { const m = document.querySelector('#chat-messages .chat-msg.photo-msg'), i = m.querySelector('img.msg-img').getBoundingClientRect(), b = m.querySelector('.bubble').getBoundingClientRect(); return [Math.round(i.width) <= 280, Math.abs(b.width - i.width) < 1, Math.abs(b.right - m.getBoundingClientRect().right) < 1, m.querySelector('.msg-time').getClientRects().length > 0]; })).toEqual([true, true, true, true]);
        // a picture on the clipboard, pasted into the box: it waits too (it was sent the moment it was pasted)
        if (browserName === 'chromium') {
            await page.evaluate(async () => {
                const c = document.createElement('canvas'); c.width = 300; c.height = 200; c.getContext('2d').fillRect(0, 0, 300, 200);
                const blob = await new Promise(r => c.toBlob(r, 'image/png'));
                const dt = new DataTransfer(); dt.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
                document.getElementById('chat-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
            });
            await expect(stage).toBeVisible({ timeout: 15000 });
            expect(await photos()).toBe(1);
            await page.click('#btn-staged-x');
            // in a public room a pasted picture goes nowhere: no photo is ever sent there
            await toList(page);
            await openConv(page, 'group', rooms.general);
            await page.evaluate(async () => {
                const c = document.createElement('canvas'); c.width = 30; c.height = 20;
                const blob = await new Promise(r => c.toBlob(r, 'image/png'));
                const dt = new DataTransfer(); dt.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
                document.getElementById('chat-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
            });
            await page.waitForTimeout(500);
            await expect(stage).toBeHidden();
        }
        await app.noErrors();
    });

    test('the box takes the keyboard by itself only where there is a keyboard, and never from another field; while a phone\'s keyboard is up the conversation stands in what is left of the screen', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        const focused = () => page.evaluate(() => (document.activeElement && document.activeElement.id) || '');
        // a conversation opened to be read: on a computer the box is ready to type in; on a phone nothing raises the keyboard
        await page.locator(`#conversation-list li.conv-item[data-id="${rooms.general}"]`).click();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        await page.waitForTimeout(250);
        expect(await focused() === 'chat-input').toBe(!phone);
        await toList(page);
        if (!phone) {
            // the reader goes to another field in the moment after opening one (the schedule's search box, beside the chat on
            // a wide window): the chat does not take the keyboard from under their hands
            await page.evaluate((g) => { SkateApp.Actions.openConversation('group', g); document.getElementById('search-input').focus(); }, rooms.general);
            await page.waitForTimeout(250);
            expect(await focused()).toBe('search-input');
            await page.keyboard.type('alpha');
            await expect(page.locator('#search-input')).toHaveValue('alpha');
            await expect(page.locator('#chat-input')).toHaveValue('');
            await page.fill('#search-input', '');
            await page.evaluate(() => document.activeElement.blur());
        }
        // asked for (Reply): the box takes it, on a phone too
        put(w, S.group(Ben.sk, Ben.pk, rooms.general, groupKey(GENERAL), { type: 'chat', text: 'who is coming tonight?', from: 'Ben' }, { at: NOW_S - 60 }));
        await openConv(page, 'group', rooms.general);
        await expect(msg(page, 'who is coming tonight?')).toBeVisible({ timeout: 15000 });
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        await msg(page, 'who is coming tonight?').locator('.bubble').click();
        await page.locator('#sc-popover .popover-item', { hasText: 'Reply' }).click();
        await expect(page.locator('#chat-input')).toBeFocused();
        await page.keyboard.press('Escape');

        // the keyboard comes up (as a phone reports it: less is visible than the page is tall, and the page may be slid up):
        // the conversation stands in what is visible, its bar at the top of that and the message box at its foot
        const stands = () => page.evaluate(() => {
            const c = document.getElementById('chats-convo-mode'), r = c.getBoundingClientRect(), b = document.getElementById('btn-back').getBoundingClientRect(), i = document.getElementById('chat-input-bar').getBoundingClientRect(), m = document.getElementById('chat-messages'), panel = document.getElementById('chats-panel').getBoundingClientRect();
            return { fixed: getComputedStyle(c).position === 'fixed', marked: c.classList.contains('sc-kb'), top: Math.round(r.top), bottom: Math.round(r.bottom), back: Math.round(b.top - r.top) >= 0 && b.bottom <= r.bottom, boxAtFoot: Math.round(r.bottom - i.bottom), left: Math.round(r.left - panel.left), wide: Math.round(r.width - panel.width), gap: Math.round(m.scrollHeight - m.scrollTop - m.clientHeight), panelTop: Math.round(panel.top) };
        });
        const before = await stands();
        expect([before.fixed, before.marked]).toEqual([false, false]);
        const tall = await page.evaluate(() => { const h = Math.round(innerHeight * 0.55); window.__vv = { h, top: 0 }; const vv = window.visualViewport; Object.defineProperty(vv, 'height', { get: () => window.__vv.h, configurable: true }); Object.defineProperty(vv, 'offsetTop', { get: () => window.__vv.top, configurable: true }); return h; });
        await page.locator('#chat-input').focus();
        await page.evaluate(() => window.visualViewport.dispatchEvent(new Event('resize')));
        const up = await stands();
        expect(up).toMatchObject({ fixed: true, marked: true, top: Math.max(before.panelTop, 0), bottom: tall, back: true, boxAtFoot: 0, left: 0, wide: 0 });
        expect(up.gap).toBeLessThan(4);                                         // (the thread is still at its newest message)
        // the browser slides the page up to keep the field in sight: the conversation goes along, bar and all
        await page.evaluate(() => { window.__vv.top = 140; window.visualViewport.dispatchEvent(new Event('scroll')); });
        expect(await stands()).toMatchObject({ fixed: true, top: Math.max(before.panelTop, 140), bottom: 140 + tall, back: true, boxAtFoot: 0 });
        // the keyboard goes: the conversation is where the page put it, with nothing left over
        await page.evaluate(() => { const vv = window.visualViewport; delete vv.height; delete vv.offsetTop; vv.dispatchEvent(new Event('resize')); });
        const down = await stands();
        expect([down.fixed, down.marked, down.top, down.bottom]).toEqual([false, false, before.top, before.bottom]);
        expect(await page.locator('#chats-convo-mode').evaluate(c => c.getAttribute('style') || '')).toBe('');
        await app.noErrors();
    });

    test('Send leaves the keyboard in the field: the next message is typed without another tap, and on a phone the conversation keeps standing over its keyboard; a keyboard that was put away is not brought up by Send', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        await openConv(page, 'group', rooms.general);
        const box = page.locator('#chat-input'), send = page.locator('#btn-send');
        const press = (sel) => (phone ? page.tap(sel) : page.click(sel));               // a finger on a phone, a mouse on a computer
        const where = () => page.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? 'the page' : a.id || a.tagName; });
        // three messages in a row, and the field is tapped once. (On a phone Enter is a new line: Send is the only way to send.)
        await press('#chat-input');
        expect(await where()).toBe('chat-input');
        await page.keyboard.type('first message');
        await press('#btn-send');
        await expect.poll(() => texts(page, rooms.general), { timeout: 15000 }).toEqual(['first message']);
        expect(await where()).toBe('chat-input');
        await expect(send).toBeDisabled();
        await page.keyboard.type('second message');                                      // (typed on, without touching the field)
        await expect(box).toHaveValue('second message');
        await press('#btn-send');
        await page.keyboard.type('third');
        await press('#btn-send');
        await expect.poll(() => texts(page, rooms.general), { timeout: 15000 }).toEqual(['first message', 'second message', 'third']);
        expect(await where()).toBe('chat-input');
        if (phone) {
            // the keyboard is up (as a phone reports it): the conversation stands in what it leaves of the screen, and still does after Send
            await page.evaluate(() => { const h = Math.round(innerHeight * 0.55), vv = window.visualViewport; Object.defineProperty(vv, 'height', { get: () => h, configurable: true }); Object.defineProperty(vv, 'offsetTop', { get: () => 0, configurable: true }); vv.dispatchEvent(new Event('resize')); });
            const over = () => page.evaluate(() => document.getElementById('chats-convo-mode').classList.contains('sc-kb'));
            expect(await over()).toBe(true);
            await page.keyboard.type('fourth, over the keyboard');
            await press('#btn-send');
            await page.waitForTimeout(300);                                             // (a field that lost the keyboard gives the screen back a moment later)
            expect([await where(), await over()]).toEqual(['chat-input', true]);
            await page.evaluate(() => { const vv = window.visualViewport; delete vv.height; delete vv.offsetTop; vv.dispatchEvent(new Event('resize')); });
            await expect.poll(() => texts(page, rooms.general), { timeout: 15000 }).toHaveLength(4);
        }
        // the keyboard was put away before Send (the words are there, the field does not have it): on a phone Send does not
        // bring it up again; with a keyboard under the hands the field is ready for the next message
        const sentSoFar = (await texts(page, rooms.general)).length;
        await box.fill('typed, then the keyboard put away');
        await page.evaluate(() => document.activeElement.blur());
        expect(await where()).toBe('the page');
        await press('#btn-send');
        await expect.poll(() => texts(page, rooms.general), { timeout: 15000 }).toHaveLength(sentSoFar + 1);
        await page.waitForTimeout(150);
        if (phone) expect(await where()).not.toBe('chat-input'); else expect(await where()).toBe('chat-input');
        await app.noErrors();
    });

    test('in a public room what you send shows as on its way at once, before the word filter has answered; it is one message once it is sent; refused, it leaves the thread and is back in the box', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        // a third-party filter that takes nearly two seconds to answer, and refuses "rude"
        let asked = 0;
        await context.route('https://vector.profanity.dev/**', async (route) => {
            asked++;
            const rude = /rude/.test(route.request().postData() || '');
            await new Promise(r => setTimeout(r, 1800));
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ isProfanity: rude, score: rude ? 0.99 : 0 }) }).catch(() => {});
        });
        await openConv(page, 'group', rooms.general);
        await page.fill('#chat-input', 'see you at the rink');
        await page.click('#btn-send');
        // at once: the box is empty and the words are in the thread, as on their way (they were nowhere for as long as the filter took)
        const mine = page.locator('#chat-messages .chat-msg.mine', { hasText: 'see you at the rink' });
        await expect(mine).toBeVisible({ timeout: 700 });
        await expect(mine.locator('.msg-tick.pending')).toHaveText('Sending…');
        await expect(page.locator('#chat-input')).toHaveValue('');
        expect(await page.evaluate((g) => SkateChat.getState().groups[g].messages.filter(m => m.text === 'see you at the rink').length, rooms.general)).toBe(0);   // (the chat itself has not got it yet: nothing went out unchecked)
        expect(await page.evaluate(() => { const m = document.getElementById('chat-messages'); return Math.round(m.scrollHeight - m.scrollTop - m.clientHeight); })).toBeLessThan(4);
        // a tap on it meanwhile opens nothing (there is nothing to do with it yet)
        await mine.locator('.bubble').click();
        await expect(page.locator('#sc-popover')).toBeHidden();
        // the filter answers, the relays take it: one message, sent
        await expect(mine.locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
        await expect(mine).toHaveCount(1);
        expect(asked).toBe(1);
        // refused: it leaves the thread, and the words are back in the box to change
        await page.fill('#chat-input', 'something rude');
        await page.click('#btn-send');
        const bad = page.locator('#chat-messages .chat-msg', { hasText: 'something rude' });
        await expect(bad).toBeVisible({ timeout: 700 });
        await expect(page.locator('#chat-input')).toHaveValue('something rude', { timeout: 10000 });
        await expect(bad).toHaveCount(0);
        await expect(page.locator('#btn-send')).toBeEnabled();
        expect(await page.evaluate((g) => SkateChat.getState().groups[g].messages.map(m => m.text), rooms.general)).toEqual(['see you at the rink']);
        await page.fill('#chat-input', '');
        // with the third-party filter switched off there is nothing to wait for, and nothing extra is drawn
        await page.evaluate(() => SkateSettings.set('remoteModeration', false));
        await page.fill('#chat-input', 'checked on this device only');
        await page.click('#btn-send');
        await expect(page.locator('#chat-messages .chat-msg.mine', { hasText: 'checked on this device only' }).locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
        expect(asked).toBe(2);
        await app.noErrors();
    });
});

// The conversation on a page that is nothing but the chat: its three files and a stand-in for the engine. No stylesheet
// of the skating app is there, so every colour and size seen here is the chat's own; and what a host is asked, or
// adds, is seen plainly.
const BARE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>chat</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/chat/ui/chat.css">
<style>body{margin:0} #mount{display:flex;flex-direction:column;width:390px;height:640px;position:relative}</style></head>
<body><div id="mount"></div>
<script src="/chat/ui/kit.js"></script><script src="/chat/ui/view.js"></script></body></html>`;

test.describe('a conversation on a bare page', () => {
    test('the conversation has the chat\'s own look with no stylesheet but its own, in light and in dark; the host is told when a conversation is open; what the host adds to "+" is offered where it says so', async ({ page, context }) => {
        await context.route('**/skate/__chat__', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: BARE }));
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
        await page.goto('/skate/__chat__');
        await page.waitForFunction(() => window.SealedChat && SealedChat.kit && SealedChat.view);
        await page.evaluate(() => {
            const now = Date.now(), me = 'a1'.repeat(32), ben = '0b'.repeat(32), gen = '07'.repeat(8);
            const m = (id, text, mine, ago, more = {}) => ({ id, type: 'chat', text, from: mine ? 'Me' : 'Ben Okafor', fromPubkey: mine ? me : ben, mine, ts: now - ago, status: 'sent', ...more });
            const threads = { [ben]: { name: 'Ben Okafor', lastReadTs: now, historyDone: true, messages: [m('b1', 'Nathan Phillips today?', false, 600000), m('b2', 'Meet at the north doors', false, 590000), m('m1', 'Leaving now', true, 300000, { edited: true }), m('local_x', 'Save me a hot chocolate?', true, 1000, { localId: 'local_x', status: 'failed', payload: { type: 'chat' } })] } };
            const room = { id: gen, name: 'General Chat', emoji: '💬', isPublic: true, historyDone: true, roster: {}, messages: [m('g1', 'Harbourfront is flooded', false, 7200000)] };
            const state = { myName: 'FrostyHawk17', myPublicKey: me, requestCount: 0, viewMode: 'group', activeGroup: null, activeDmThread: null, activeDmRecipient: null, activeIsRequest: false, publicRooms: { [gen]: room }, publicRoomSecrets: {}, dmThreads: threads, groups: { [gen]: room } };
            const convs = [{ kind: 'dm', id: ben, name: 'Ben Okafor', unread: 0, lastTs: now, preview: 'Leaving now', muted: false }, { kind: 'group', isPublic: true, id: gen, name: 'General Chat', emoji: '💬', unread: 0, mentions: 0, lastTs: now - 2000, preview: 'Harbourfront is flooded' }];
            let draw = () => {};
            const engine = {
                getState: () => state, getConversations: () => convs, getRequests: () => ({ count: 0, dms: [], invites: [] }), getPublicRooms: () => ({}), getRoster: () => [],
                Mutes: { has: () => false }, notifOf: () => ({ mode: 'all' }), Crypto: { deriveGroupId: (x) => x }, setDisplayName: () => true, REACTIONS: ['👍'], GOING: '__going',
                ttlOf: () => 0, pinOf: () => null, nameOf: () => null, groupLinks: () => [], privateLinks: () => [], plainWords: (t) => String(t || ''), msgById: (list, id) => (list || []).find(x => x.id === id || x.localId === id) || null,
                setViewOpen() {}, closeDm() { state.viewMode = 'group'; state.activeDmRecipient = null; state.activeDmThread = null; },
                openConversation(kind, id) { if (kind === 'dm') { state.viewMode = 'dm'; state.activeDmRecipient = id; state.activeDmThread = threads[id]; } else { state.viewMode = 'group'; state.activeDmRecipient = null; state.activeDmThread = null; state.activeGroup = state.groups[id]; } draw(); },
                async sendDm(text) { threads[state.activeDmRecipient].messages.push(m('s' + Date.now(), text.trim(), true, 0)); draw(); return true; }
            };
            const kept = {};
            window.__told = []; window.__picked = [];
            window.__chat = SealedChat.view.mount(document.getElementById('mount'), {
                engine,
                settings: { get: (k) => kept[k], set: (k, v) => { kept[k] = v; }, formatWhen: () => '', formatTime: () => '' },
                labels: { actions: { loadEarlier: { label: 'Load earlier messages' }, reply: { label: 'Reply' }, replyAdd: { label: 'Add to reply' }, replyOut: { label: 'Take out of reply' }, copyText: { label: 'Copy text' }, pin: { label: 'Pin' }, unpin: { label: 'Unpin' }, retry: { label: 'Retry send' }, discard: { label: 'Delete', danger: true }, edit: { label: 'Edit' }, unsend: { label: 'Unsend', danger: true }, message: { label: 'Message {name}' }, mute: { label: 'Mute {name}' }, unmute: { label: 'Unmute {name}' } }, person: 'Guest', group: 'Group',
                    filters: [{ id: 'all', label: 'All' }, { id: 'groups', label: 'Groups', badgeId: 'cf-groups-badge' }, { id: 'dms', label: 'DMs', badgeId: 'cf-dms-badge' }, { id: 'muted', label: 'Muted', chipId: 'cf-muted', dynamic: true }, { id: 'pending', label: 'Pending', chipId: 'cf-pending', dynamic: true }] },
                extras: [{ label: 'Session', icon: 'calendar', onPick: (c) => window.__picked.push(c), when: (c) => !c.open }, { label: 'No icon of the kit\'s', icon: 'nothing-by-that-name', onPick: () => window.__picked.push('plain') }],
                host: { boot: async () => {}, booted: () => true, reveal() {}, open() {}, onScreen: () => true, unread() {}, clearHash() {}, immersive: (on) => window.__told.push(on) }
            });
            draw = () => window.__chat.Render.chatUI(state);
            draw();
            window.__ids = { ben, gen };
        });
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(2);
        expect(await page.evaluate(() => window.__told)).toEqual([]);
        // a private conversation, opened from its row: the host is told a conversation is open
        await page.locator('#conversation-list li.conv-item[data-kind="dm"]', { hasText: 'Ben Okafor' }).click();   // (the room's row names him too: he spoke last there)
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        expect(await page.evaluate(() => window.__told)).toEqual([true]);
        const look = () => page.evaluate(() => {
            const s = (sel, p) => getComputedStyle(document.querySelector(sel))[p];
            return {
                canvas: s('#chat-messages', 'backgroundColor'), bar: s('.chat-header', 'backgroundColor'), name: s('.sc-bar-name', 'color'), nameSize: s('.sc-bar-name', 'fontSize'), line: [document.getElementById('chat-status-text').textContent, s('.sc-bar-sub', 'color')],
                theirs: s('.chat-msg:not(.mine) .bubble', 'backgroundColor'), mine: s('.chat-msg.mine .bubble', 'backgroundColor'), words: [s('.chat-msg .bubble', 'color'), s('.chat-msg .bubble', 'fontSize')], edited: s('.msg-edited', 'color'),
                failed: [s('.msg-fail', 'color'), s('.msg-fail button', 'textDecorationLine')], field: [s('#chat-input', 'backgroundColor'), s('#chat-input', 'fontSize')], send: [s('#btn-send', 'backgroundColor'), document.getElementById('btn-send').disabled], box: s('#chat-input-bar', 'backgroundColor'),
                barTall: Math.round(document.querySelector('.chat-header').getBoundingClientRect().height), boxTall: Math.round(document.getElementById('chat-input-bar').getBoundingClientRect().height)
            };
        });
        // light: the design's own values, since this page names none of its own
        expect(await look()).toEqual({
            canvas: 'rgb(241, 245, 249)', bar: 'rgb(255, 255, 255)', name: 'rgb(27, 95, 134)', nameSize: '17px', line: ['Private', 'rgb(102, 102, 102)'],
            theirs: 'rgb(255, 255, 255)', mine: 'rgb(216, 240, 234)', words: ['rgb(34, 34, 34)', '15px'], edited: 'rgb(102, 102, 102)',
            failed: ['rgb(185, 69, 69)', 'underline'], field: ['rgb(238, 242, 246)', '16px'], send: ['rgba(0, 0, 0, 0)', true], box: 'rgb(255, 255, 255)',
            barTall: 56, boxTall: 57
        });
        // Send takes the primary colour the moment there is something to send
        await page.fill('#chat-input', 'on my way');
        expect(await page.evaluate(() => [getComputedStyle(document.getElementById('btn-send')).backgroundColor, getComputedStyle(document.getElementById('btn-send')).color, document.getElementById('btn-send').disabled])).toEqual(['rgb(68, 170, 153)', 'rgb(13, 20, 27)', false]);
        await page.click('#btn-send');
        await expect(page.locator('#chat-messages .chat-msg.mine', { hasText: 'on my way' })).toBeVisible();
        // dark, by the one attribute
        await page.evaluate(() => window.__chat.setTheme('dark'));
        expect(await look()).toMatchObject({ canvas: 'rgb(14, 20, 27)', bar: 'rgb(24, 33, 43)', name: 'rgb(169, 216, 245)', theirs: 'rgb(32, 44, 57)', mine: 'rgb(22, 58, 77)', words: ['rgb(233, 239, 246)', '15px'], failed: ['rgb(229, 123, 123)', 'underline'], field: ['rgb(14, 20, 27)', '16px'], box: 'rgb(24, 33, 43)' });
        // the text size is one number: a message's own words 15, 17 and 19 px, the bar's name with them
        await page.evaluate(() => window.__chat.setTextSize('xl'));
        const large = await look();
        expect(large.words[1]).toBe('19px');
        expect(parseFloat(large.nameSize)).toBeCloseTo(23.12, 1);
        expect(parseFloat(large.field[1])).toBe(19);
        await page.evaluate(() => { window.__chat.setTextSize('m'); window.__chat.setTheme('light'); });

        // what the host adds to "+": offered after the chat's own, with one of the kit's drawings (a plain plus where the name is none of them)
        await page.click('#btn-chat-plus');
        expect(await page.locator('#chat-tray button').evaluateAll(bs => bs.filter(b => b.getClientRects().length).map(b => [b.textContent.trim(), b.querySelectorAll('svg').length]))).toEqual([['Photo', 1], ['Poll', 1], ['Session', 1], ['No icon of the kit\'s', 1]]);
        await page.locator('#chat-tray button', { hasText: 'Session' }).click();
        await expect(page.locator('#chat-tray')).toBeHidden();
        expect(await page.evaluate(() => [window.__picked.length, window.__picked[0], window.__picked[0].id === window.__ids.ben])).toEqual([1, { kind: 'dm', id: expect.any(String), name: 'Ben Okafor', open: false }, true]);
        // back: the host is told the conversation was left
        await page.click('#btn-back');
        await expect(page.locator('#chats-list-mode')).toBeVisible();
        expect(await page.evaluate(() => window.__told)).toEqual([true, false]);
        // a public room: the host's "Session" said it is not for places anyone can read, so it is left out there; no photo either
        await page.locator('#conversation-list .conv-item', { hasText: 'General Chat' }).click();
        await expect(page.locator('#chat-status-text')).toHaveText('Public room: anyone can read');
        await page.click('#btn-chat-plus');
        expect(await page.locator('#chat-tray button').evaluateAll(bs => bs.filter(b => b.getClientRects().length).map(b => b.textContent.trim()))).toEqual(['Poll', 'No icon of the kit\'s']);
        await expect(page.locator('#chat-input')).toHaveAttribute('placeholder', 'Message as FrostyHawk17…');
        // taken out again with a conversation open: the host is told that too
        await page.evaluate(() => window.__chat.destroy());
        expect(await page.evaluate(() => [window.__told, document.getElementById('mount').children.length])).toEqual([[true, false, true, false], 0]);
        expect(errors).toEqual([]);
    });
});
