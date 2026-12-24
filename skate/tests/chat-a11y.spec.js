// v4.0: the conversation for a screen reader and a keyboard. On the relay world (relay-world.js), one phone or
// computer with people writing to it from outside, in all four projects:
//  - the thread is a log that does not read itself out as it is redrawn; what has just arrived from someone else in
//    the open conversation is said once, in a hidden note ("Cal: me, if the ice is good"): not what was there when it
//    was opened, not the older messages the reader asked for, never the reader's own;
//  - every message is an article with a name of its own (who, when, how it begins, how it fared), and your own say
//    "You", which nothing on screen says;
//  - the thread is one stop for Tab: the newest message. Up and Down go from message to message, Home and End to the
//    first and the newest, Enter, the space bar or the menu key open the message's menu with the keyboard in it, and
//    Escape gives the keyboard back to the message. What a message holds to press is reached with Tab from that
//    message and passed over in the others. A message drawn again while it has the keyboard keeps it;
//  - every button that is only a drawing, a glyph or an emoji has a name;
//  - for people who asked for less motion, notices and the glow of a message found do not move.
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
    await w.attach(context, who.name);
    await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
    await app.open();
    await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
    const rooms = await page.evaluate(() => Object.fromEntries(Object.values(SkateChat.getState().publicRooms).map(r => [r.roomKey, r.id])));
    await app.view('chats');
    return { app, gen: rooms.general, leisure: rooms.leisure };
}
const openConv = async (page, kind, id) => { await page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]); await expect(page.locator('#chats-convo-mode')).toBeVisible(); };
const toList = async (page) => { await page.evaluate(() => SkateApp.Actions.backToList()); await expect(page.locator('#chats-list-mode')).toBeVisible(); };
const msg = (page, text) => page.locator('#chat-messages > .chat-msg', { hasText: text });
const said = (page, id, text) => expect.poll(() => page.evaluate(([i, t]) => { const s = SkateChat.getState(), c = s.groups[i] || s.dmThreads[i]; return !!c && c.messages.some(m => m.text === t); }, [id, text]), { timeout: 15000 }).toBe(true);
/** Which message of the thread has the keyboard: its first words (or '' when none has). */
const onRow = (page) => page.evaluate(() => { const a = document.activeElement; return a && a.classList.contains('chat-msg') && a.parentNode.id === 'chat-messages' ? (a.querySelector('.msg-text') || a.querySelector('.bubble')).textContent.slice(0, 18) : ''; });
/** Buttons and links on screen that have no name: nothing but a drawing, a glyph or an emoji, and no label. */
const unnamed = (page) => page.evaluate(() => [...document.querySelectorAll('.sc-root button, .sc-root a[href], .sc-root [role="button"]')].filter(b => b.getClientRects().length).filter(b => {
    const label = (b.getAttribute('aria-label') || '').trim(), words = b.textContent.replace(/\s+/g, ' ').trim();
    return !label && !/[\p{L}\p{N}]{2,}/u.test(words);
}).map(b => b.id || b.className || b.outerHTML.slice(0, 60)));

test.describe('the conversation for a screen reader and a keyboard (v4.0)', () => {
    test.setTimeout(120000);

    test('the thread is a log that does not read itself out; what has just arrived is said once, in a note; every message has a name, and your own say "You"', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Ben = person('Ben'), Cal = person('Cal');
        const { app, gen, leisure } = await device(page, context, theme, w, Ann);
        const room = (who, payload, at, g = gen) => put(w, S.group(who.sk, who.pk, g, groupKey(GENERAL), { from: who.name, ...payload }, { at }));
        const first = room(Ben, { type: 'chat', text: 'who is in for Saturday?' }, NOW_S - 600);
        await said(page, gen, 'who is in for Saturday?');
        await openConv(page, 'group', gen);
        await expect(msg(page, 'who is in for Saturday?')).toBeVisible({ timeout: 15000 });
        // the thread: a log, with a name, that does not announce its own redrawing
        expect(await page.locator('#chat-messages').evaluate(m => [m.getAttribute('role'), m.getAttribute('aria-label'), m.getAttribute('aria-live')])).toEqual(['log', 'Messages', 'off']);
        // the note beside it: polite, nothing to see, and silent about what was there when the conversation was opened
        const live = page.locator('#chat-live');
        expect(await live.evaluate(n => { const r = n.getBoundingClientRect(); return [n.getAttribute('role'), n.getAttribute('aria-live'), n.getAttribute('aria-atomic'), Math.round(r.width), Math.round(r.height), n.textContent, !!n.closest('#chats-convo-mode')]; })).toEqual(['status', 'polite', 'true', 1, 1, '', true]);
        // a message is an article with a name of its own: who, when, how it begins
        expect(await msg(page, 'who is in for Saturday?').evaluate(n => [n.getAttribute('role'), n.getAttribute('aria-label')])).toEqual(['article', 'Ben, 12:50 PM: who is in for Saturday?']);

        // something arrives from someone else: said once, by name
        room(Cal, { type: 'chat', text: 'me, if the ice is good' }, NOW_S + 5);
        await expect(live).toHaveText('Cal: me, if the ice is good', { timeout: 15000 });
        // a reaction redraws Ben's message (another element now): nothing is said again
        room(Cal, { type: 'react', to: first, e: '🔥', on: 1, text: '🔥' }, NOW_S + 6);
        await expect(msg(page, 'who is in for Saturday?').locator('.react-chip')).toHaveText('🔥 1', { timeout: 15000 });
        await expect(live).toHaveText('Cal: me, if the ice is good');
        // the same words again are said again (the note is emptied, then filled)
        const heard = page.evaluate(() => new Promise((done) => { const n = document.getElementById('chat-live'), seen = []; new MutationObserver(() => { seen.push(n.textContent); if (seen.length >= 2) done(seen); }).observe(n, { childList: true, characterData: true, subtree: true }); setTimeout(() => done(seen), 8000); }));
        room(Cal, { type: 'chat', text: 'me, if the ice is good' }, NOW_S + 7);
        expect(await heard).toEqual(['', 'Cal: me, if the ice is good']);
        // my own is never said; to a screen reader it is "You" (nothing on screen says whose it is but its side)
        await page.fill('#chat-input', 'count me in');
        await page.click('#btn-send');
        const mine = msg(page, 'count me in');
        await expect(mine.locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
        await expect(live).toHaveText('Cal: me, if the ice is good');
        expect(await mine.evaluate(n => { const you = n.firstElementChild, r = you.getBoundingClientRect(); return [n.getAttribute('role'), n.getAttribute('aria-label'), you.className, you.textContent, Math.round(r.width), Math.round(r.height), n.querySelectorAll('.msg-who').length]; })).toEqual(['article', 'You, 1:00 PM: count me in', 'sc-sr', 'You', 1, 1, 0]);
        // how it fared is part of its name: changed since, or not sent
        const id = await page.evaluate((g) => SkateChat.getState().groups[g].messages.find(m => m.text === 'count me in').id, gen);
        expect(await page.evaluate(([g, i]) => SkateChat.editMessage('group', g, i, 'count me in, with skates'), [gen, id])).toBe(true);
        await expect(msg(page, 'count me in, with skates')).toHaveAttribute('aria-label', 'You, 1:00 PM: count me in, with skates. Edited');
        await page.evaluate(() => { window.__publish = SkateNostr.publish; SkateNostr.publish = async () => false; });
        await page.fill('#chat-input', 'never mind');
        await page.click('#btn-send');
        await expect(msg(page, 'never mind')).toHaveAttribute('aria-label', 'You, 1:00 PM: never mind. Not sent', { timeout: 20000 });
        await page.evaluate(() => { SkateNostr.publish = window.__publish; });
        // the app's own lines ("Cal joined") are not articles; a message unsent says so
        await page.evaluate(([g, i]) => SkateChat.unsend('group', g, i), [gen, id]);
        await expect(page.locator(`#chat-messages .chat-msg.deleted[data-mid="${id}"]`)).toHaveAttribute('aria-label', 'You, 1:00 PM: Message unsent', { timeout: 15000 });

        // older messages the reader asked for are not news: nothing is said of them
        await page.evaluate(() => {
            SkateChat.loadOlder = async (kind, cid) => {
                const c = SkateChat.getState().groups[cid], from = c.messages[0];
                const old = (n) => ({ id: String(n).repeat(64), type: 'chat', text: `from long ago ${n}`, from: 'Ben', fromPubkey: from.fromPubkey, mine: false, ts: from.ts - n * 60000, status: 'sent' });
                c.messages.unshift(old(2), old(1));
                return 2;
            };
        });
        await page.locator('#chat-messages [data-load-earlier]').click();
        await expect(msg(page, 'from long ago 2')).toHaveCount(1);
        await page.waitForTimeout(300);
        await expect(live).toHaveText('Cal: me, if the ice is good');
        // ... but one that was written a while ago and only arrives now is
        room(Ben, { type: 'chat', text: 'sorry, was offline' }, NOW_S - 3000);
        await expect(live).toHaveText('Ben: sorry, was offline', { timeout: 15000 });
        // what arrives in another conversation is not said here; and a conversation just opened starts silent
        put(w, S.group(Cal.sk, Cal.pk, leisure, groupKey(secretOf('toronto-leisure-skate-public-2025')), { type: 'chat', text: 'Harbourfront is flooded', from: 'Cal' }, { at: NOW_S + 9 }));
        await said(page, leisure, 'Harbourfront is flooded');
        await expect(live).toHaveText('Ben: sorry, was offline');
        await toList(page);
        await openConv(page, 'group', leisure);
        await expect(msg(page, 'Harbourfront is flooded')).toBeVisible();
        await expect(live).toHaveText('');
        await app.noErrors();
    });

    test('the thread is one stop for Tab: Up and Down go from message to message, Enter opens the menu with the keyboard in it, and what a message holds to press is reached from that message only', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Ben = person('Ben'), Cal = person('Cal');
        const { app, gen } = await device(page, context, theme, w, Ann);
        const room = (who, payload, at) => put(w, S.group(who.sk, who.pk, gen, groupKey(GENERAL), { from: who.name, ...payload }, { at }));
        const first = room(Ben, { type: 'chat', text: 'who is in for Saturday? https://example.com/rink' }, NOW_S - 1200);
        room(Cal, { type: 'chat', text: 'me, if the ice is good' }, NOW_S - 600);
        room(Cal, { type: 'react', to: first, e: '🔥', on: 1, text: '🔥' }, NOW_S - 590);
        room(Ben, { type: 'chat', text: 'see you at six then' }, NOW_S - 120);
        await said(page, gen, 'see you at six then');
        await openConv(page, 'group', gen);
        await expect(msg(page, 'who is in for Saturday?').locator('.react-chip')).toHaveText('🔥 1', { timeout: 15000 });
        await expect(msg(page, 'see you at six then')).toBeVisible();
        const menu = page.locator('#sc-popover');
        // one message is Tab's stop: the newest. What the others hold to press (a name, a link, a reaction) is passed over;
        // what the stop itself holds is not. None of it is written into the markup that is compared from draw to draw.
        const stops = () => page.evaluate(() => { const rows = [...document.querySelectorAll('#chat-messages > .chat-msg')]; return { stop: rows.map(r => r.tabIndex), inner: rows.map(r => [...new Set([...r.querySelectorAll('button, a[href]')].map(c => c.getAttribute('tabindex')))]) }; });
        expect(await stops()).toEqual({ stop: [-1, -1, 0], inner: [['-1'], ['-1'], [null]] });
        expect(await msg(page, 'who is in for Saturday?').evaluate(r => [r.querySelectorAll('button, a[href]').length >= 3, /tabindex/.test(r.__html)])).toEqual([true, false]);
        // a new message arrives: it is the stop now (nobody is in the thread with the keyboard)
        room(Cal, { type: 'chat', text: 'bringing hot chocolate' }, NOW_S - 60);
        await expect(msg(page, 'bringing hot chocolate')).toBeVisible({ timeout: 15000 });
        expect((await stops()).stop).toEqual([-1, -1, -1, 0]);

        if (!phone) {
            // Tab from the bar's last button lands on that one message, and the next Tab on its own name button; the one after leaves the thread
            await page.locator('#btn-chat-menu').focus();
            for (let i = 0; i < 6 && !(await onRow(page)); i++) await page.keyboard.press('Tab');
            expect(await onRow(page)).toBe('bringing hot choco');
            expect(await page.evaluate(() => { const b = document.querySelector('#chat-messages > .chat-msg:focus > .bubble'), s = getComputedStyle(b); return [s.outlineStyle, s.outlineWidth]; })).toEqual(['solid', '2px']);
            await page.keyboard.press('Tab');
            expect(await page.evaluate(() => document.activeElement.className)).toContain('sender');
            await page.keyboard.press('Tab');
            expect(await page.evaluate(() => !!document.activeElement.closest('#chat-messages'))).toBe(false);
            // Up and Down from message to message; Home and End to the first and the newest. The stop goes along.
            await msg(page, 'bringing hot chocolate').focus();
            await page.keyboard.press('ArrowUp');
            expect(await onRow(page)).toBe('see you at six the');
            expect((await stops()).stop).toEqual([-1, -1, 0, -1]);
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');
            expect(await onRow(page)).toBe('who is in for Satu');
            await page.keyboard.press('ArrowDown');
            expect(await onRow(page)).toBe('me, if the ice is ');
            await page.keyboard.press('End');
            expect(await onRow(page)).toBe('bringing hot choco');
            await page.keyboard.press('Home');
            expect(await onRow(page)).toBe('who is in for Satu');
            // from the first message Up leads to "Load earlier messages", and Down from there back into the messages
            await page.keyboard.press('ArrowUp');
            expect(await page.evaluate(() => document.activeElement.className)).toBe('load-earlier');
            await page.keyboard.press('ArrowDown');
            expect(await onRow(page)).toBe('who is in for Satu');
            // "Load earlier messages", pressed with the keyboard: it is busy while it loads and is drawn again, and the keyboard is
            // back on it when it is done; when there is nothing earlier left, the keyboard is on the first message instead
            await page.evaluate(() => {
                window.__more = 2;
                SkateChat.loadOlder = async (kind, cid) => {
                    const st = SkateChat.getState(), c = st.groups[cid], from = c.messages[0], n = window.__more;
                    c.loadingOlder = true; SkateApp.Render.chatUI(st);
                    await new Promise(done => setTimeout(done, 80));
                    if (n) c.messages.unshift({ id: String(n).repeat(64), type: 'chat', text: `from long ago ${n}`, from: 'Ben', fromPubkey: from.fromPubkey, mine: false, ts: from.ts - 3600000, status: 'sent' }); else c.historyDone = true;
                    window.__more = 0;
                    c.loadingOlder = false; SkateApp.Render.chatUI(st);
                    return n ? 1 : 0;
                };
            });
            await page.keyboard.press('ArrowUp');
            expect(await page.evaluate(() => document.activeElement.className)).toBe('load-earlier');
            await page.keyboard.press('Enter');
            await expect(msg(page, 'from long ago 2')).toHaveCount(1);
            await expect.poll(() => page.evaluate(() => [document.activeElement.className, document.activeElement.disabled])).toEqual(['load-earlier', false]);
            await page.keyboard.press('Enter');
            await expect(page.locator('#chat-messages .load-earlier')).toHaveCount(0);
            await expect.poll(() => onRow(page)).toBe('from long ago 2');
            await page.keyboard.press('ArrowDown');
            expect(await onRow(page)).toBe('who is in for Satu');
            // this message is the stop now: its link, its name and its reaction are reached with Tab, in turn
            expect(await stops()).toMatchObject({ stop: [-1, 0, -1, -1, -1], inner: [['-1'], [null], ['-1'], ['-1'], ['-1']] });
            const tabbed = [];
            for (let i = 0; i < 3; i++) { await page.keyboard.press('Tab'); tabbed.push(await page.evaluate(() => document.activeElement.className.split(' ')[0])); }
            expect(tabbed.sort()).toEqual(['msg-link', 'react-chip', 'sender']);
            // (Down from one of them goes on to the next message)
            await page.keyboard.press('ArrowDown');
            expect(await onRow(page)).toBe('me, if the ice is ');
            await page.keyboard.press('ArrowUp');

            // Enter: the message's menu, with the keyboard in it (its first reaction); arrows move through it; Escape gives the keyboard back to the message
            await page.keyboard.press('Enter');
            await expect(menu).toBeVisible();
            await expect(menu.locator('.msg-peek-who b')).toHaveText('Ben');
            await expect(menu.locator('.react-pick').first()).toBeFocused();
            await page.keyboard.press('End');
            await expect(menu.locator('.popover-item', { hasText: 'Block Ben' })).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(menu).toBeHidden();
            expect(await onRow(page)).toBe('who is in for Satu');
            // the space bar and the menu key open it too
            await page.keyboard.press('Space');
            await expect(menu).toBeVisible();
            await page.keyboard.press('Escape');
            await page.keyboard.press('ContextMenu');
            await expect(menu).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(menu).toBeHidden();
            // "Reply" from the menu: the keyboard goes to the message box
            await page.keyboard.press('Enter');
            await menu.locator('.popover-item', { hasText: 'Reply' }).press('Enter');
            await expect(page.locator('#chat-input')).toBeFocused();
            await page.evaluate(() => SkateApp.Actions.clearReply());
            // (the box takes the keyboard once: it does not take it again a moment later from wherever the reader went next)
            expect(await page.evaluate(async () => { const row = document.querySelector('#chat-messages > .chat-msg'); document.activeElement.blur(); SkateApp.Actions.setReply(SkateChat.getState().activeGroup.messages[0]); const had = document.activeElement.id; row.focus(); await new Promise(done => setTimeout(done, 200)); return [had, document.activeElement === row]; })).toEqual(['chat-input', true]);
            await page.evaluate(() => SkateApp.Actions.clearReply());

            // a message drawn again while it has the keyboard keeps it: another reaction arrives, and it is another element
            await msg(page, 'who is in for Saturday?').focus();
            await msg(page, 'who is in for Saturday?').evaluate(n => { n.__was = 1; });
            room(Ben, { type: 'react', to: first, e: '❤️', on: 1, text: '❤️' }, NOW_S - 30);
            await expect(msg(page, 'who is in for Saturday?').locator('.react-chip')).toHaveCount(2, { timeout: 15000 });
            expect(await page.evaluate(() => { const a = document.activeElement; return [a.classList.contains('chat-msg'), a.__was === undefined, a.tabIndex, a.querySelectorAll('.react-chip').length]; })).toEqual([true, true, 0, 2]);
            // ... and so does a reaction that was pressed with the keyboard, when its message comes back changed
            await page.keyboard.press('Tab');
            await page.keyboard.press('Tab');
            await page.keyboard.press('Tab');
            expect(await page.evaluate(() => document.activeElement.className.split(' ')[0])).toBe('react-chip');
            const which = await page.evaluate(() => document.activeElement.dataset.react);
            await page.keyboard.press('Enter');
            await expect.poll(() => page.evaluate((e) => { const a = document.activeElement; return [a.className, a.dataset.react === e]; }, which), { timeout: 15000 }).toEqual(['react-chip mine', true]);
            // the reader has the keyboard up the thread when the next message arrives: the stop stays where they are
            room(Cal, { type: 'chat', text: 'leaving now' }, NOW_S - 10);
            await expect(msg(page, 'leaving now')).toBeVisible({ timeout: 15000 });
            expect((await stops()).stop).toEqual([-1, 0, -1, -1, -1, -1]);
            // a message that goes while the keyboard is on it: the keyboard is on the newest message then, not on nothing
            await msg(page, 'bringing hot chocolate').focus();
            await page.evaluate((g) => { const st = SkateChat.getState(), l = st.groups[g].messages; l.splice(l.findIndex(m => m.text === 'bringing hot chocolate'), 1); SkateApp.Render.chatUI(st); }, gen);
            await expect(msg(page, 'bringing hot chocolate')).toHaveCount(0);
            expect(await onRow(page)).toBe('leaving now');
        } else {
            // a tap on a message opens its menu, as ever; nothing shows a ring for a finger
            await msg(page, 'see you at six then').locator('.bubble').click();
            await expect(menu).toBeVisible();
            await page.evaluate(() => SealedChat.kit.handleEscape());
        }
        await app.noErrors();
    });

    test('every button that is only a drawing, a glyph or an emoji has a name; for people who asked for less motion notices and the glow of a found message do not move', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app, gen } = await device(page, context, theme, w, Ann);
        // the list of conversations (New, the settings button, the first-visit line)
        await expect(page.locator('#conversation-list .conv-item').first()).toBeVisible();
        expect(await unnamed(page)).toEqual([]);
        // a private group with a pin, a poll, a reaction, a photo; its bars and the message box with what "+" offers
        const crew = await page.evaluate(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        const secret = await page.evaluate((g) => SkateChat.getState().groups[g].secret, crew);
        const mid = put(w, S.group(Ben.sk, Ben.pk, crew, groupKey(secret), { type: 'chat', text: 'same time next week?', from: 'Ben' }, { at: NOW_S - 300 }));
        await said(page, crew, 'same time next week?');
        await openConv(page, 'group', crew);
        await expect(msg(page, 'same time next week?')).toBeVisible({ timeout: 15000 });
        await page.evaluate(async ([g, id]) => {
            await SkateChat.react('group', g, id, '🔥');
            await SkateChat.pin('group', g, id, 0);
            await SkateChat.sendPoll('group', g, 'Which rink?', ['Alpha', 'Beta'], false);
            const c = document.createElement('canvas'); c.width = 60; c.height = 40; c.getContext('2d').fillRect(0, 0, 60, 40);
            await SkateChat.sendGroupImage(g, c.toDataURL('image/jpeg', 0.8));
        }, [crew, mid]);
        await expect(page.locator('#chat-pin-bar')).toBeVisible({ timeout: 15000 });
        await expect(page.locator('#chat-messages img.msg-img')).toBeVisible({ timeout: 30000 });
        await page.click('#btn-chat-plus');
        await expect(page.locator('#chat-tray')).toBeVisible();
        expect(await unnamed(page)).toEqual([]);
        await page.click('#btn-chat-plus');
        // answering two messages (each can be taken out again), and the search with its arrows
        await page.evaluate((g) => { const l = SkateChat.getState().groups[g].messages.filter(m => !m.system); SkateApp.Actions.setReply(l[0]); SkateApp.Actions.setReply(l[1]); SkateApp.Actions.openSearch(); }, crew);
        await expect(page.locator('#chat-reply-chips .reply-chip')).toHaveCount(2);
        await expect(page.locator('#chat-search-bar')).toBeVisible();
        expect(await unnamed(page)).toEqual([]);
        await page.evaluate(() => { SkateApp.Actions.clearReply(); SkateApp.Actions.closeSearch(); });
        // a message's menu (its reactions, its close), a photo large, the sticker picker, a notice with Undo, the sheets
        await msg(page, 'same time next week?').locator('.bubble').click();
        await expect(page.locator('#sc-popover')).toBeVisible();
        expect(await unnamed(page)).toEqual([]);
        await page.evaluate(() => SealedChat.kit.handleEscape());
        await page.locator('#chat-messages img.msg-img').click();
        await expect(page.locator('#sc-viewer')).toBeVisible();
        expect(await unnamed(page)).toEqual([]);
        await page.evaluate(() => SealedChat.kit.handleEscape());
        await page.waitForFunction(() => window.SkateStickers && SkateStickers.state === 'ready');
        await page.click('#btn-chat-plus');
        await page.click('#btn-chat-sticker');
        await expect(page.locator('#sc-popover .sticker-pick').first()).toBeVisible();
        expect(await unnamed(page)).toEqual([]);
        await page.evaluate(() => SealedChat.kit.handleEscape());
        await page.evaluate(() => { SealedChat.kit.toast('A notice that can be dismissed', 'info', 60000); SealedChat.kit.undoable('Message unsent', () => {}, { ms: 60000 }); });
        await expect(page.locator('#sc-toasts .sc-toast')).toHaveCount(2);
        expect(await unnamed(page)).toEqual([]);
        for (const sheet of ['discover-modal', 'chat-settings-modal', 'poll-modal', 'invite-pick-modal']) {
            await page.evaluate((id) => { if (id === 'poll-modal') SkateApp.Actions.openPoll('group', SkateChat.getState().activeGroup.id); else if (id === 'invite-pick-modal') SkateApp.Actions.openInvitePicker(SkateChat.getState().activeGroup.id); else SealedChat.kit.Modal.open(id); }, sheet);
            await expect(page.locator(`#${sheet}`)).toBeVisible();
            expect(await unnamed(page), sheet).toEqual([]);
            await page.evaluate((id) => SealedChat.kit.Modal.close(id), sheet);
        }

        // less motion asked for: a notice is there at once and does not slide in; a found message is outlined, with no glow that pulses
        await page.emulateMedia({ reducedMotion: 'reduce' });
        expect(await page.locator('#sc-toasts .sc-toast').first().evaluate(n => { const s = getComputedStyle(n); return [parseFloat(s.transitionDuration) < 0.001, s.transform]; })).toEqual([true, 'none']);   // (no time at all, or the skating app's own "as good as none")
        await page.evaluate(() => SealedChat.kit.flushUndo());
        await page.evaluate((id) => SkateApp.Actions.scrollToMsg(id), mid);
        expect(await msg(page, 'same time next week?').evaluate(n => { const s = getComputedStyle(n.querySelector('.bubble')); return [n.classList.contains('flash'), s.animationName, /3px/.test(s.boxShadow)]; })).toEqual([true, 'none', true]);
        expect(await page.evaluate(() => getComputedStyle(document.getElementById('chat-messages')).scrollBehavior)).toBe('auto');
        await app.noErrors();
    });

    test('while a message\'s menu is open the keys are the menu\'s: a message is pinned with the keyboard alone, and after a click on a message the arrows step through its menu, not through the thread', async ({ page, context, theme }, info) => {
        test.skip(/phone/.test(info.project.name), 'a keyboard');
        const w = world(), Ann = person('Ann'), Cal = person('Cal');
        const { app } = await device(page, context, theme, w, Ann);
        const g = await page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { id: r.groupId, secret: SkateChat.getState().groups[r.groupId].secret }; });
        const ids = ['first words', 'second words', 'third words'].map((text, i) => put(w, S.group(Cal.sk, Cal.pk, g.id, groupKey(g.secret), { type: 'chat', text, from: 'Cal' }, { at: NOW_S - 3000 + i * 400 })));
        await said(page, g.id, 'third words');
        await openConv(page, 'group', g.id);
        await expect(msg(page, 'third words')).toBeVisible({ timeout: 15000 });
        const menu = page.locator('#sc-popover');
        const onItem = () => page.evaluate(() => { const a = document.activeElement; return a && a.closest('#sc-popover') ? a.textContent : ''; });
        // the first of three, with keys only: Enter (its menu), down to "Pin to the top", Enter (for how long), down, Enter
        await msg(page, 'first words').focus();
        await page.keyboard.press('Enter');
        await expect(menu).toBeVisible();
        await expect(menu).toHaveAttribute('aria-label', 'Cal\'s message');
        for (let i = 0; i < 14 && await onItem() !== 'Pin to the top'; i++) await page.keyboard.press('ArrowDown');
        expect(await onItem()).toBe('Pin to the top');
        await page.keyboard.press('Enter');
        // the choices have the keyboard (it had gone back to the message, and the arrows then walked the thread under them)
        await expect(menu).toHaveAttribute('aria-label', 'Pin to the top');
        expect(await onItem()).toBe('Pin for 24 hours');
        await page.keyboard.press('ArrowDown');
        expect(await onItem()).toBe('Pin for 7 days');
        expect(await onRow(page)).toBe('');
        await page.keyboard.press('Enter');
        await expect(menu).toBeHidden();
        await expect.poll(() => page.evaluate((id) => (SkateChat.pinOf('group', id) || {}).to || null, g.id), { timeout: 15000 }).toBe(ids[0]);
        await expect(page.locator('#chat-pin-bar')).toBeVisible();
        // ... and the keyboard is back on the message it all began from
        expect(await onRow(page)).toBe('first words');

        // a click on a bubble: its menu opens and the keyboard is on the message (a message can have it now). Down and Down
        // again step through the menu; the thread under it does not move on
        await msg(page, 'first words').locator('.bubble').click();
        await expect(menu).toBeVisible();
        await page.keyboard.press('ArrowDown');
        const one = await onItem();
        await page.keyboard.press('ArrowDown');
        const two = await onItem();
        expect([!!one, !!two, one !== two, await onRow(page)]).toEqual([true, true, true, '']);
        await expect(menu).toHaveAttribute('aria-label', 'Cal\'s message');
        // Enter, with the keyboard still on a message under an open menu (opened by a click, no arrow pressed yet): nothing
        // of the thread answers it, and the menu that is open stays the one that is open
        await page.keyboard.press('Escape');
        await msg(page, 'second words').locator('.bubble').click();
        await expect(menu.locator('.msg-peek-what')).toHaveText('second words');
        await msg(page, 'third words').evaluate(n => n.focus());
        await page.keyboard.press('Enter');
        await expect(menu.locator('.msg-peek-what')).toHaveText('second words');
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await app.noErrors();
    });

    test('a name and words that carry markup are shown as the letters they are: nothing is made of them in the thread, the list, a menu\'s head or the question about blocking, and a message\'s spoken name holds them as text', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann');
        // (24 letters is all a name may have: enough to close an attribute and open an element)
        const Eve = person('"><img src=x onerror=1>'), Mal = person('<b id=evil>Mal</b>');
        const bad = '<img src=x onerror="window.__ran=1"> "quoted" \'single\' <b class="evil">bold</b> &amp; <script>window.__ran=2</script>';
        const { app, gen } = await device(page, context, theme, w, Ann);
        await page.evaluate(() => { window.__ran = 0; });
        const mid = put(w, S.group(Eve.sk, Eve.pk, gen, groupKey(GENERAL), { type: 'chat', text: bad, from: Eve.name }, { at: NOW_S - 300 }));
        put(w, S.group(Mal.sk, Mal.pk, gen, groupKey(GENERAL), { type: 'react', to: mid, e: '🔥', on: 1, text: '🔥', from: Mal.name }, { at: NOW_S - 200 }));
        put(w, S.dm(Mal.sk, Mal.pk, Ann.pk, { type: 'chat', text: bad, fromName: Mal.name, toName: 'Ann' }, { at: NOW_S - 100 }));
        await said(page, gen, bad);
        await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Mal.pk), { timeout: 15000 }).toBe(true);
        await page.evaluate((pk) => SkateChat.acceptRequest(pk), Mal.pk);
        /** Anything in the chat, where it stands or where it floats, that the name or the words would have made: there must be none. */
        const made = () => page.evaluate(() => ({ made: document.querySelectorAll('.sc-root [src="x"], .sc-root [onerror], .sc-root #evil, .sc-root .evil, .sc-root script').length, ran: window.__ran }));
        const clean = { made: 0, ran: 0 };
        // the list: the room's row says who spoke and what, the private conversation's row carries his name
        await expect(page.locator(`#conversation-list li.conv-item[data-id="${Mal.pk}"] .sc-row-name`)).toHaveText(Mal.name);
        await expect(page.locator(`#conversation-list li.conv-item[data-id="${gen}"] .conv-preview`)).toContainText('<img src=x');
        expect(await made()).toEqual(clean);
        // the room: her name over her message, her words, the reaction's "who", and what a screen reader is told of it
        await openConv(page, 'group', gen);
        const hers = page.locator(`#chat-messages .chat-msg[data-mid="${mid}"]`);
        await expect(hers.locator('.react-chip')).toHaveText('🔥 1', { timeout: 15000 });
        expect(await hers.evaluate(n => [n.querySelector('.sender bdi').textContent, n.querySelector('.sender').dataset.name, n.querySelector('.msg-text').textContent, n.getAttribute('aria-label'), n.querySelector('.react-chip').dataset.who])).toEqual([Eve.name, Eve.name, bad, `${Eve.name}, 12:55 PM: ${bad.slice(0, 120)}`, Mal.name]);
        expect(await made()).toEqual(clean);
        // its menu: the head says who and what; her own menu, and the question about blocking her
        await hers.locator('.bubble').click();
        const menu = page.locator('#sc-popover');
        await expect(menu.locator('.msg-peek-who b')).toHaveText(Eve.name);
        await expect(menu.locator('.msg-peek-what')).toHaveText(bad.slice(0, 120));
        await expect(menu.locator('.popover-who-row')).toHaveText(`🔥${Mal.name}`);
        expect(await made()).toEqual(clean);
        await menu.locator('.popover-item', { hasText: 'Block' }).click();
        await expect(page.locator('#sc-confirm-title')).toHaveText(`Block ${Eve.name}?`);
        expect(await made()).toEqual(clean);
        await page.click('#sc-confirm-cancel');
        // answering it: the reply bar quotes her name and her words
        await page.evaluate(([g, id]) => SkateApp.Actions.setReply(SkateChat.getState().groups[g].messages.find(m => m.id === id)), [gen, mid]);
        await expect(page.locator('#chat-reply-label')).toContainText(Eve.name);
        expect(await made()).toEqual(clean);
        await page.evaluate(() => SkateApp.Actions.clearReply());
        // the private conversation: his name in the bar, his words in the thread and in its spoken name
        await toList(page);
        await openConv(page, 'dm', Mal.pk);
        await expect(page.locator('#chat-name')).toHaveText(Mal.name);
        const his = page.locator('#chat-messages > .chat-msg').last();
        expect(await his.evaluate(n => [n.querySelector('.msg-text').textContent, n.getAttribute('aria-label')])).toEqual([bad, `${Mal.name}, 12:58 PM: ${bad.slice(0, 120)}`]);
        await expect(page.locator('#chat-input')).toHaveAttribute('placeholder', `Message ${Mal.name}…`);
        expect(await made()).toEqual(clean);
        await app.noErrors();
    });
});
