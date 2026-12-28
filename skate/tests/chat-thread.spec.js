// v4.0: a conversation, redrawn: its bar and its messages. On the relay world (relay-world.js), one phone or computer
// with people writing to it from outside, in all four projects (light and dark, phone and desktop):
//  - the bar says who or where this is (a face, the name, one plain line about who can read it: no ids, no "connected"),
//    its name opens the conversation's options, a fine double line runs under it, and on a phone the conversation has
//    the whole screen (the app's own header and tabs step aside, and are back the moment another section is in front);
//  - what one person says within five minutes is one block: the face and the name with the time over the first
//    message, the bubbles 2 px apart with their corners closed on the speaker's side, the next block 10 px down; each
//    message is still one element of the thread, and stays the very element it was when the next one arrives;
//  - the time is the time of day only (the day's own line carries the date), words keep their line breaks, one to
//    three emoji alone are drawn large, a bubble is never wider than 34 rem;
//  - your own messages say how they fared under the last of them: "Sending…" as a word, a tick once sent, and for one
//    that did not go out a red outline with "Not sent. Try again · Delete" under it; an edited one says "edited";
//  - the way back to the newest message is a six-sided chip inside the thread's own box, with a dot when something new
//    is below (a number only where the messages are yours); who can read a public room is said once, at the end of
//    its thread, the first time it is opened on this device;
//  - what the chat scrolls by itself it scrolls at once, and a menu open over a message that is drawn again (its
//    "Sending…" became a tick) stays open and goes along.
const crypto = require('crypto');
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const NOW = new Date(NOW_ISO).getTime(), NOW_S = Math.floor(NOW / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const secretOf = (passphrase) => crypto.createHash('sha256').update(passphrase).digest('hex');
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const ROOMS = { general: secretOf('toronto-skating-general-public-2025'), leisure: secretOf('toronto-leisure-skate-public-2025') };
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
    return { app, rooms };
}
const openConv = async (page, kind, id) => { await page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]); await expect(page.locator('#chats-convo-mode')).toBeVisible(); };
const toList = async (page) => { await page.evaluate(() => SkateApp.Actions.backToList()); await expect(page.locator('#chats-list-mode')).toBeVisible(); };
const msg = (page, text) => page.locator('#chat-messages .chat-msg', { hasText: text });
const said = (page, id, text) => expect.poll(() => page.evaluate(([i, t]) => { const s = SkateChat.getState(), c = s.groups[i] || s.dmThreads[i]; return !!c && c.messages.some(m => m.text === t); }, [id, text]), { timeout: 15000 }).toBe(true);
/** What the bar says, as a reader meets it (`all`: every word in it, the letter or emoji of its face first). */
const bar = (page) => page.evaluate(() => {
    const t = document.getElementById('chat-title'), f = document.querySelector('#chat-face .sc-av');
    return { tag: t.tagName, name: document.getElementById('chat-name').textContent, line: document.getElementById('chat-status-text').textContent,
        face: [f.textContent, f.classList.contains('sc-av-sq'), f.classList.contains('sc-av-room')], all: document.querySelector('.chat-header').innerText.replace(/\s+/g, ' ').trim() };
});
/** Messages go out, or do not, as the test says: 'hold' keeps them on their way until release() (→ they went), 'fail' loses them. */
const relays = (page, how) => page.evaluate((h) => {
    if (!window.__publish) window.__publish = SkateNostr.publish;
    if (h === 'hold') SkateNostr.publish = (ev) => new Promise((ok) => { (window.__held = window.__held || []).push(() => ok(window.__publish(ev))); });
    else if (h === 'fail') SkateNostr.publish = async () => false;
    else { SkateNostr.publish = window.__publish; (window.__held || []).splice(0).forEach(go => go()); }
}, how);

test.describe('a conversation: its bar and its messages (v4.0)', () => {
    test.setTimeout(120000);

    test('the bar says who or where this is and who can read it, in one plain line; its name opens the options; a fine double line runs under it; on a phone the conversation has the whole screen', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        // a main room, opened from its row: its own emoji on a tile, its name, and who can read it. No id, no "connected".
        await page.locator(`#conversation-list li.conv-item[data-id="${rooms.general}"]`).click();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        expect(await bar(page)).toEqual({ tag: 'BUTTON', name: 'General Chat', line: 'Public room: anyone can read', face: ['💬', true, true], all: '💬 General Chat Public room: anyone can read' });
        expect(await page.locator('#chat-title').evaluate(t => [Math.round(t.getBoundingClientRect().height) >= 44, t.closest('h3') !== null, document.getElementById('btn-back').getAttribute('aria-label')])).toEqual([true, true, 'Back to chats']);
        // the skate trace: two fine lines under the bar, drawn by the bar itself
        const trace = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.chat-header'), '::after'); return [s.content !== 'none', (s.backgroundImage.match(/linear-gradient/g) || []).length, s.height, s.pointerEvents]; });
        expect(trace).toEqual([true, 2, '3px', 'none']);
        // the name is a button: it opens what the dots open
        await page.click('#chat-title');
        await expect(page.locator('#sc-popover .sc-id-main b')).toHaveText('General Chat');
        await expect(page.locator('#sc-popover .popover-item', { hasText: 'Search this chat' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#sc-popover')).toBeHidden();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        await page.click('#btn-chat-menu');
        await expect(page.locator('#sc-popover .sc-id-main b')).toHaveText('General Chat');
        await page.keyboard.press('Escape');

        // a phone: the conversation has the whole screen. The app's own header and tabs are away, the bar is at the very top.
        const shell = () => page.evaluate(() => {
            const seen = (n) => { const s = getComputedStyle(n), r = n.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.bottom > 0 && r.height > 0; };
            const c = document.getElementById('chats-convo-mode').getBoundingClientRect();
            return { header: seen(document.querySelector('.top-bar')), tabs: seen(document.getElementById('view-tabs')), top: Math.round(c.top), tall: Math.round(c.height), screen: innerHeight, told: document.body.classList.contains('chat-immersive') };
        });
        const open = await shell();
        expect(open.told).toBe(true);
        if (phone) {
            expect([open.header, open.tabs, open.top, open.tall]).toEqual([false, false, 0, open.screen]);
            // another section comes to the front with the conversation still open (a shared session's "Open in the schedule"):
            // the app's bars are back at once, and away again when the reader returns to the conversation
            await page.evaluate(() => SkateApp.Actions.switchView('programs'));
            expect(await shell()).toMatchObject({ header: true, tabs: true });
            await page.locator('.view-tab[data-view="chats"]').click();
            await expect(page.locator('#chats-convo-mode')).toBeVisible();
            expect(await shell()).toMatchObject({ header: false, tabs: false, top: 0 });
        } else {
            expect(open.header).toBe(true);                    // (a wide window: the chat is a column beside the schedule, and nothing steps aside)
        }
        // the back arrow leads out: the list, and the app as it was
        await page.click('#btn-back');
        await expect(page.locator('#chats-list-mode')).toBeVisible();
        expect(await shell()).toMatchObject({ header: true, told: false, ...(phone ? { tabs: true } : {}) });

        // a group of her own: a letter on a rounded square, "Private group"; a timer is said on the same line
        const crew = await page.evaluate(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        await openConv(page, 'group', crew);
        expect(await bar(page)).toEqual({ tag: 'BUTTON', name: 'Rink crew', line: 'Private group', face: ['R', true, false], all: 'R Rink crew Private group' });
        expect(await page.evaluate((g) => SkateChat.setDisappearing('group', g, 86400), crew)).toBe(true);
        await expect(page.locator('#chat-status-text')).toHaveText('Private group · messages last 1 day');
        // ... and all of it can be read: where the line does not fit beside the buttons (a phone) it goes on under itself, inside
        // the bar. It was cut off with "…" just where it says how long.
        const whole = () => page.evaluate(() => {
            const line = document.getElementById('chat-status-text'), r = line.getBoundingClientRect(), bar = document.querySelector('.chat-header').getBoundingClientRect(), name = document.getElementById('chat-name').getBoundingClientRect();
            return { cut: line.scrollWidth > line.clientWidth + 1 || line.scrollHeight > line.clientHeight + 1, inBar: r.bottom <= bar.bottom + 0.5 && r.right <= bar.right, underName: r.top >= name.bottom - 2 };
        });
        expect(await whole()).toEqual({ cut: false, inBar: true, underName: true });
        expect(await page.evaluate((g) => SkateChat.setDisappearing('group', g, 604800), crew)).toBe(true);
        await expect(page.locator('#chat-status-text')).toHaveText('Private group · messages last 1 week');
        expect(await whole()).toEqual({ cut: false, inBar: true, underName: true });
        expect(await page.evaluate((g) => SkateChat.setDisappearing('group', g, 86400), crew)).toBe(true);
        // listed for anyone to find: it says so
        await page.evaluate((g) => { SkateChat.getState().groups[g].listed = true; SkateApp.Render.chatUI(SkateChat.getState()); }, crew);
        await expect(page.locator('#chat-status-text')).toHaveText('Public group · messages last 1 day');
        expect(await whole()).toEqual({ cut: false, inBar: true, underName: true });
        await toList(page);
        // a private conversation: a letter on a circle, "Private" (while it waits in Pending too); no key tag beside the name
        put(w, S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text: 'hey Ann, it is Ben', fromName: 'Ben', toName: 'Ann' }, { at: NOW_S - 600 }));
        await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Ben.pk), { timeout: 15000 }).toBe(true);
        await openConv(page, 'dm', Ben.pk);
        expect(await bar(page)).toEqual({ tag: 'BUTTON', name: 'Ben', line: 'Private', face: ['B', false, false], all: 'B Ben Private' });
        await page.evaluate((pk) => SkateChat.acceptRequest(pk), Ben.pk);
        await expect(page.locator('#chat-input-bar')).toBeVisible();
        expect((await bar(page)).all).toBe('B Ben Private');
        await page.evaluate((pk) => SkateChat.Mutes.toggle(pk, 'Ben'), Ben.pk);
        await expect(page.locator('#chat-status-text')).toHaveText('Private · blocked');
        await app.noErrors();
    });

    test('what one person says in a row is one block: the face and the name with the time once, bubbles 2 px apart with closed corners, the next block 10 px down; a message is one element, and the same one when the next arrives', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Omar = person('Omar'), Priya = person('Priya'), Dee = person('Dee');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        const room = (who, text, at) => put(w, S.group(who.sk, who.pk, rooms.general, groupKey(ROOMS.general), { type: 'chat', text, from: who.name }, { at }));
        room(Omar, 'Greenwood this week, anyone?', NOW_S - 1200);          // 12:40 PM
        room(Omar, 'How is the ice holding up?', NOW_S - 1150);
        room(Priya, 'Went Thursday. Flooded at 6, smooth after.', NOW_S - 1000);
        room(Omar, 'Good, I will bring the kids', NOW_S - 600);             // (ten minutes after his last: a block of its own)
        room(Dee, 'Plan for Saturday:\n1. Greenwood at 1:45\n2. Hot chocolate after', NOW_S - 500);
        room(Dee, '⛸️❤️', NOW_S - 490);
        room(Dee, 'ok 👍', NOW_S - 480);
        room(Dee, 'word '.repeat(200).trim(), NOW_S - 470);
        await said(page, rooms.general, 'ok 👍');
        await said(page, rooms.general, 'Greenwood this week, anyone?');
        await openConv(page, 'group', rooms.general);
        await expect(msg(page, 'Good, I will bring the kids')).toBeVisible({ timeout: 15000 });
        // flat: every message is a child of the thread itself, and carries its place in its block
        const shape = () => page.locator('#chat-messages > .chat-msg').evaluateAll(ns => ns.map(n => [(n.querySelector('.msg-text') || n).textContent.slice(0, 12), [...n.classList].filter(c => /^run-/.test(c)).join(' '), n.classList.contains('cont'), !!n.querySelector(':scope > .msg-who'), !!n.querySelector(':scope > .msg-face .sc-av')]));
        expect((await shape()).slice(0, 5)).toEqual([
            ['Greenwood th', 'run-first', false, true, true],
            ['How is the i', 'run-last', true, false, false],
            ['Went Thursda', 'run-alone', false, true, true],
            ['Good, I will', 'run-alone', false, true, true],
            ['Plan for Sat', 'run-first', false, true, true]
        ]);
        // the name is a button in the person's own colour (the one their face wears), with the time of day beside it: no date
        const head = await msg(page, 'Greenwood this week').evaluate(n => { const b = n.querySelector('.msg-who .sender'), t = n.querySelector('.msg-who time'), f = n.querySelector('.msg-face .sc-av'); return [b.tagName, b.textContent, t.textContent, getComputedStyle(b).color === getComputedStyle(f).backgroundColor, f.textContent, getComputedStyle(f).borderRadius]; });
        expect(head).toEqual(['BUTTON', 'Omar', '12:40 PM', true, 'O', '50%']);
        // 2 px between the bubbles of a block, 10 px before the next block; the corners on the speaker's side close up
        const look = await page.evaluate(() => {
            const of = (t) => [...document.querySelectorAll('#chat-messages > .chat-msg')].find(n => n.textContent.includes(t));
            const a = of('Greenwood this week'), b = of('How is the ice'), c = of('Went Thursday'), r = (n) => n.getBoundingClientRect(), s = (n) => getComputedStyle(n.querySelector('.bubble'));
            return { within: Math.round(r(b).top - r(a).bottom), between: Math.round(r(c).top - r(b).bottom), first: [s(a).borderBottomLeftRadius, s(a).borderTopLeftRadius, s(a).borderBottomRightRadius], last: [s(b).borderTopLeftRadius, s(b).borderBottomLeftRadius], alone: [s(c).borderTopLeftRadius, s(c).borderBottomLeftRadius],
                indent: Math.round(r(b.querySelector('.bubble')).left - r(a.querySelector('.bubble')).left), face: Math.round(r(a.querySelector('.bubble')).left - r(a.querySelector('.msg-face')).right), roomTimes: [...document.querySelectorAll('#chat-messages .chat-msg:not(.mine) > .msg-time')].filter(n => n.getClientRects().length).length };
        });
        expect(look).toEqual({ within: 2, between: 10, first: ['5px', '16px', '16px'], last: ['5px', '16px'], alone: ['16px', '16px'], indent: 0, face: 8, roomTimes: 0 });
        // line breaks are kept, and the words say which way they read
        const lines = await msg(page, 'Plan for Saturday').locator('.msg-text').evaluate(n => [getComputedStyle(n).whiteSpace, n.getAttribute('dir'), Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight))]);
        expect(lines).toEqual(['pre-wrap', 'auto', 3]);
        // one to three emoji alone are drawn large; words with an emoji are not
        const size = (text) => msg(page, text).locator('.msg-text').evaluate(n => parseFloat(getComputedStyle(n).fontSize));
        expect(await msg(page, '⛸️❤️').evaluate(n => n.classList.contains('emoji-only'))).toBe(true);
        expect(await msg(page, 'ok 👍').evaluate(n => n.classList.contains('emoji-only'))).toBe(false);
        expect(await size('⛸️❤️')).toBeGreaterThanOrEqual(2 * await size('ok 👍'));
        expect(await size('ok 👍')).toBe(15);
        // a long message: 85% of its row at most, and never wider than 34 rem
        const wide = await msg(page, 'word word word').evaluate(n => { const b = n.querySelector('.bubble').getBoundingClientRect(), col = n.getBoundingClientRect().width - 40; return [b.width <= col * 0.85 + 1, b.width <= 34 * 16 + 1, Math.round(b.width) >= Math.round(Math.min(col * 0.85, 544)) - 1]; });
        expect(wide).toEqual([true, true, true]);

        // the next message of a block arrives: the one before it is the very element it was, with a new place in its block
        await msg(page, 'Went Thursday').evaluate(n => { n.__probe = 1; });
        room(Priya, 'The change room was open too', NOW_S - 990);
        await expect(msg(page, 'The change room was open too')).toBeVisible({ timeout: 15000 });
        expect(await msg(page, 'Went Thursday').evaluate(n => [n.__probe === 1, n.className.match(/run-\w+/)[0], n.nextElementSibling.className.match(/run-\w+/)[0], !!n.nextElementSibling.querySelector('.msg-who')])).toEqual([true, 'run-first', 'run-last', false]);

        // my own: on the right, no name; the time and a tick under the last of what I said in a row, nothing under the first
        await page.evaluate(async () => { await SkateChat.sendMessage('I am in'); await SkateChat.sendMessage('see you there'); });
        await expect(msg(page, 'see you there').locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
        const mine = await page.evaluate(() => {
            const of = (t) => [...document.querySelectorAll('#chat-messages > .chat-msg.mine')].find(n => n.textContent.includes(t)), a = of('I am in'), b = of('see you there');
            const shown = (n) => !!n && n.getClientRects().length > 0, tick = b.querySelector('.msg-tick');
            return { runs: [a.className.match(/run-\w+/)[0], b.className.match(/run-\w+/)[0]], names: document.querySelectorAll('#chat-messages .chat-msg.mine .msg-who').length, times: [shown(a.querySelector('.msg-time')), shown(b.querySelector('.msg-time'))],
                under: b.querySelector('.msg-time').getBoundingClientRect().top >= b.querySelector('.bubble').getBoundingClientRect().bottom, time: b.querySelector('.msg-time time').textContent, tick: [tick.getAttribute('role'), tick.getAttribute('aria-label'), !!tick.querySelector('svg')],
                right: Math.round(b.getBoundingClientRect().right - b.querySelector('.bubble').getBoundingClientRect().right) || 0, corners: [getComputedStyle(a.querySelector('.bubble')).borderBottomRightRadius, getComputedStyle(b.querySelector('.bubble')).borderTopRightRadius] };
        });
        expect(mine).toEqual({ runs: ['run-first', 'run-last'], names: 0, times: [false, true], under: true, time: '1:00 PM', tick: ['img', 'Sent', true], right: 0, corners: ['5px', '5px'] });
        await app.noErrors();
    });

    test('a private conversation names nobody and ends each block with its time; my own say how they fared: "Sending…", a tick, or "Not sent. Try again · Delete" under a red outline; "edited" is a word; a photo this device no longer keeps says so', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app } = await device(page, context, theme, w, Ann);
        const dm = (text, at) => put(w, S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text, fromName: 'Ben', toName: 'Ann' }, { at }));
        dm('Nathan Phillips today?', NOW_S - 900);
        dm('Meet at the north doors at 2:45', NOW_S - 880);
        await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Ben.pk), { timeout: 15000 }).toBe(true);
        await page.evaluate((pk) => SkateChat.acceptRequest(pk), Ben.pk);
        await said(page, Ben.pk, 'Meet at the north doors at 2:45');
        await openConv(page, 'dm', Ben.pk);
        await expect(msg(page, 'Meet at the north doors')).toBeVisible();
        // nobody is named in a private conversation, and no face is drawn; the block ends with its time, under the last bubble
        const theirs = await page.evaluate(() => {
            const rows = [...document.querySelectorAll('#chat-messages > .chat-msg:not(.mine)')], shown = (n) => !!n && n.getClientRects().length > 0;
            return { names: document.querySelectorAll('#chat-messages .msg-who, #chat-messages .msg-face').length, runs: rows.map(n => n.className.match(/run-\w+/)[0]), times: rows.map(n => shown(n.querySelector(':scope > .msg-time'))), time: rows[1].querySelector('.msg-time').textContent, left: Math.round(rows[0].querySelector('.bubble').getBoundingClientRect().left - rows[0].getBoundingClientRect().left) };
        });
        expect(theirs).toEqual({ names: 0, runs: ['run-first', 'run-last'], times: [false, true], time: '12:45 PM', left: 0 });

        // "Sending…": a word under the message, at once, while it is on its way; then the time and a tick
        await relays(page, 'hold');
        await page.fill('#chat-input', 'On the 501 streetcar now');
        await page.click('#btn-send');
        const mine = msg(page, 'On the 501 streetcar now');
        await expect(mine.locator('.msg-tick.pending')).toHaveText('Sending…');
        await expect(mine.locator('.msg-tick.pending')).toBeVisible();
        expect(await mine.evaluate(n => [n.classList.contains('is-pending'), n.querySelector('.msg-time').textContent])).toEqual([true, 'Sending…']);
        await relays(page, 'go');
        await expect(mine.locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
        await expect(mine.locator('.msg-time')).toHaveText('1:00 PM');

        // one that did not go out: outlined in red, and under it what can be done about it, as two real buttons
        await relays(page, 'fail');
        await page.fill('#chat-input', 'Save me a hot chocolate?');
        await page.click('#btn-send');
        const lost = msg(page, 'Save me a hot chocolate?');
        await expect(lost.locator('.msg-fail')).toHaveText('Not sent.Try again·Delete', { timeout: 20000 });
        const fail = await lost.evaluate(n => { const b = [...n.querySelectorAll('.msg-fail button')], red = getComputedStyle(n.querySelector('.msg-fail')).color; return { buttons: b.map(x => [x.tagName, x.type, x.textContent]), outlined: getComputedStyle(n.querySelector('.bubble')).boxShadow.includes(red.replace(/\s/g, '').slice(4, -1).split(',').join(', ')), under: n.querySelector('.msg-fail').getBoundingClientRect().top >= n.querySelector('.bubble').getBoundingClientRect().bottom, time: !!n.querySelector('.msg-time') }; });
        expect(fail).toEqual({ buttons: [['BUTTON', 'button', 'Try again'], ['BUTTON', 'button', 'Delete']], outlined: true, under: true, time: false });
        // a tap on it opens no menu of its own: "Try again" sends it (the relays are back), and it is one message, sent
        await relays(page, 'go');
        await lost.locator('.msg-fail button', { hasText: 'Try again' }).click();
        await expect(lost.locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('#sc-popover')).toBeHidden();
        await expect(lost.locator('.msg-fail')).toHaveCount(0);
        expect(await page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.filter(m => m.text === 'Save me a hot chocolate?').map(m => m.status), Ben.pk)).toEqual(['sent']);
        // another one lost: "Delete" takes it away, here and for good
        await relays(page, 'fail');
        await page.fill('#chat-input', 'never mind');
        await page.click('#btn-send');
        await expect(msg(page, 'never mind').locator('.msg-fail')).toBeVisible({ timeout: 20000 });
        await msg(page, 'never mind').locator('.msg-fail button', { hasText: 'Delete' }).click();
        await expect(msg(page, 'never mind')).toHaveCount(0);
        expect(await page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.some(m => m.text === 'never mind'), Ben.pk)).toBe(false);
        // a photo that did not go out says so too, with the same two ways on (v4.0: its parts are kept until it is sent)
        await page.evaluate((pk) => { const c = document.createElement('canvas'); c.width = 60; c.height = 40; c.getContext('2d').fillRect(0, 0, 60, 40); return SkateChat.sendDmImage(pk, c.toDataURL('image/jpeg', 0.8)); }, Ben.pk);
        await expect(page.locator('#chat-messages .chat-msg.photo-msg .msg-fail')).toHaveText('Not sent.Try again·Delete', { timeout: 20000 });
        await page.locator('#chat-messages .chat-msg.photo-msg .msg-fail [data-discard]').click();
        await expect(page.locator('#chat-messages .chat-msg.photo-msg')).toHaveCount(0);
        await relays(page, 'go');

        // an edited message says so, as a word after its own words
        const id = await page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.find(m => m.text === 'On the 501 streetcar now').id, Ben.pk);
        expect(await page.evaluate(([pk, i]) => SkateChat.editMessage('dm', pk, i, 'On the 504 now'), [Ben.pk, id])).toBe(true);
        const edited = page.locator(`.chat-msg[data-mid="${id}"]`);
        await expect(edited.locator('.bubble .msg-edited')).toHaveText('edited');
        await expect(edited.locator('.bubble')).toHaveText('On the 504 nowedited');
        // a photo of long ago, whose picture this device no longer keeps: words in its place (it was an empty bubble), and its own time line
        await page.evaluate((pk) => { const t = SkateChat.getState().dmThreads[pk]; t.messages.unshift({ id: 'f'.repeat(64), type: 'image', text: '', from: 'Ben', mine: false, ts: Date.now() - 3600000, status: 'sent', data: { expired: true } }); SkateApp.Render.chatUI(SkateChat.getState()); }, Ben.pk);
        const old = page.locator(`.chat-msg[data-mid="${'f'.repeat(64)}"]`);
        await expect(old.locator('.bubble')).toHaveText('Photo. No longer kept on this device.');
        await expect(old.locator('.msg-time')).toBeVisible();
        await expect(old.locator('.msg-time')).toHaveText('12:00 PM');
        await app.noErrors();
    });

    test('the way back to the newest message is a six-sided chip inside the thread, with a dot (never a number) in a room; who can read a public room is said once, at the end of its thread', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        const room = (key, text, at) => put(w, S.group(Ben.sk, Ben.pk, rooms[key], groupKey(ROOMS[key]), { type: 'chat', text, from: 'Ben' }, { at }));
        for (let i = 1; i <= 40; i++) room('general', `Message ${i}: the ice at the square is smooth tonight and the lights are on`, NOW_S - 7200 + i * 30);
        await said(page, rooms.general, 'Message 40: the ice at the square is smooth tonight and the lights are on');
        await openConv(page, 'group', rooms.general);
        const chip = page.locator('#jump-pill');
        const gap = () => page.evaluate(() => { const m = document.getElementById('chat-messages'); return Math.round(m.scrollHeight - m.scrollTop - m.clientHeight); });
        // the first time this room is opened on this device, a note at the end of its thread says who can read it; the thread
        // is at its newest message, and no chip offers to go there
        const note = page.locator('#chat-privacy-hint');
        await expect(note).toHaveText('Public room: anyone can read it. What you write is checked for rude words by another site first. You can switch that off in the chat\'s settings.');
        expect(await note.evaluate(n => [n.parentElement.id, n.nextElementSibling === null, getComputedStyle(n).textAlign, Object.keys(SkateSettings.get('chatPublicSeen')).length])).toEqual(['chat-messages', true, 'center', 1]);
        await expect.poll(gap).toBeLessThan(4);
        await expect(chip).toBeHidden();
        // more than a screen up: the chip is there, six-sided, inside the thread's own box (it cannot sit on the message box), with no dot
        await page.locator('#chat-messages').evaluate(m => { m.scrollTop = 0; });
        await expect(chip).toBeVisible();
        const drawn = await page.evaluate(() => {
            const c = document.getElementById('jump-pill'), r = c.getBoundingClientRect(), t = document.querySelector('.sc-thread').getBoundingClientRect(), box = document.getElementById('chat-input-bar').getBoundingClientRect();
            return { parent: c.parentElement.className, sides: /^polygon\(/.test(getComputedStyle(c, '::before').clipPath) ? getComputedStyle(c, '::before').clipPath.split(',').length : 0, inside: r.top >= t.top && r.bottom <= t.bottom && r.bottom <= box.top, size: [Math.round(r.width), Math.round(r.height)], arrow: !!c.querySelector('svg'), mark: document.getElementById('jump-new').className, label: c.getAttribute('aria-label') };
        });
        expect(drawn).toEqual({ parent: 'sc-thread', sides: 6, inside: true, size: [46, 52], arrow: true, mark: 'sc-jump-new hidden', label: 'Jump to the latest message' });
        // something new arrives below: a dot, and no number (this is a room: how much strangers write is not counted)
        room('general', 'anyone at Greenwood now?', NOW_S + 30);
        room('general', 'the Zamboni just went round', NOW_S + 40);
        await said(page, rooms.general, 'the Zamboni just went round');
        await expect(page.locator('#jump-new')).toHaveClass('sc-jump-new sc-dot');
        await expect(chip).toHaveText('');
        await expect(chip).toHaveAttribute('aria-label', 'Jump to the latest message. There are new messages');
        expect(await gap()).toBeGreaterThan(300);             // (the thread did not move under the reader)
        // a tap: at the newest message, at once, and the chip has done its work
        await chip.click();
        expect(await gap()).toBeLessThan(4);                    // (no glide to wait for: it is there in the same instant)
        await expect(chip).toBeHidden();
        await expect(note).toBeVisible();                       // (still the same visit: the note stays to its end)

        // the note is said once: back in the list and in the room again, it is gone; another room says it the first time
        await toList(page);
        await openConv(page, 'group', rooms.general);
        await expect(msg(page, 'the Zamboni just went round')).toBeVisible();
        await expect(note).toHaveCount(0);
        await toList(page);
        await openConv(page, 'group', rooms.leisure);
        await expect(note).toHaveText(/^Public room: anyone can read it\. What you write is checked/);
        // a group of her own, and a private conversation, have none (the line under the name says "Private group", "Private")
        const crew = await page.evaluate(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        await openConv(page, 'group', crew);
        await expect(page.locator('#chat-status-text')).toHaveText('Private group');
        await expect(note).toHaveCount(0);
        // nothing stands between the thread and the message box any more (the note was a bar there, on every screen)
        expect(await page.evaluate(() => { const t = document.querySelector('.sc-thread').getBoundingClientRect(), b = document.getElementById('chat-input-bar').getBoundingClientRect(); return Math.round(b.top - t.bottom) || 0; })).toBe(0);   // (|| 0: Firefox rounds a hair under nothing to "minus nothing")
        await app.noErrors();
    });

    test('a menu opened on a message the moment it is sent stays open when that message is drawn again, and goes along; a quote leads to its message at once; the thread stays at its newest message when the message box grows', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app } = await device(page, context, theme, w, Ann);
        const dm = (text, at, more = {}) => put(w, S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text, fromName: 'Ben', toName: 'Ann', ...more }, { at }));
        const first = dm('Message 1: the ice at the square is smooth tonight and the lights are on, '.repeat(3), NOW_S - 5000);
        await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Ben.pk), { timeout: 15000 }).toBe(true);
        await page.evaluate((pk) => SkateChat.acceptRequest(pk), Ben.pk);
        for (let i = 2; i <= 14; i++) dm(`Message ${i}: ` + 'the ice at the square is smooth tonight and the lights are on, '.repeat(3), NOW_S - 5000 + i * 20);
        dm('about the first thing I said', NOW_S - 60, { re: [first] });
        await said(page, Ben.pk, 'about the first thing I said');
        await openConv(page, 'dm', Ben.pk);
        const gap = () => page.evaluate(() => { const m = document.getElementById('chat-messages'); return Math.round(m.scrollHeight - m.scrollTop - m.clientHeight); });
        await expect.poll(gap).toBeLessThan(4);
        // the message box grows (what "+" offers, then three lines of words): the thread is still at its newest message
        await page.click('#btn-chat-plus');
        await expect(page.locator('#chat-tray')).toBeVisible();
        await expect.poll(gap).toBeLessThan(4);
        await page.click('#btn-chat-plus');
        await page.fill('#chat-input', 'one\ntwo\nthree');
        await expect.poll(gap).toBeLessThan(4);
        await page.fill('#chat-input', '');
        // a quote leads to the message it answers at once: where the thread stands right after the tap is where it stays
        await msg(page, 'about the first thing I said').locator('.reply-ref').click();
        const landed = await page.evaluate(() => document.getElementById('chat-messages').scrollTop);
        await page.waitForTimeout(400);
        expect(await page.evaluate(() => document.getElementById('chat-messages').scrollTop)).toBe(landed);
        expect(await page.evaluate((id) => { const n = document.querySelector(`.chat-msg[data-mid="${id}"]`).getBoundingClientRect(), t = document.getElementById('chat-messages').getBoundingClientRect(); return n.bottom > t.top && n.top < t.bottom; }, first)).toBe(true);
        expect(await page.evaluate(() => getComputedStyle(document.getElementById('chat-messages')).scrollBehavior)).toBe('auto');

        // a message on its way: its menu is opened; then the relays answer and the message is drawn again (a new element,
        // with a tick). The menu is still open, hangs from the new bubble, and a scroll that moves nothing does not close it.
        await relays(page, 'hold');
        await page.fill('#chat-input', 'mine, just sent');
        await page.click('#btn-send');
        const mine = msg(page, 'mine, just sent');
        await expect(mine.locator('.msg-tick.pending')).toBeVisible();
        await mine.evaluate(n => { n.__old = 1; });
        await mine.locator('.bubble').click();
        const menu = page.locator('#sc-popover');
        await expect(menu.locator('.popover-item', { hasText: 'Copy text' })).toBeVisible();
        await relays(page, 'go');
        await expect(mine.locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
        expect(await mine.evaluate(n => n.__old)).toBeUndefined();                    // (drawn again: another element)
        await page.locator('#chat-messages').evaluate(m => m.dispatchEvent(new Event('scroll')));
        await page.waitForTimeout(450);
        await page.locator('#chat-messages').evaluate(m => m.dispatchEvent(new Event('scroll')));
        await expect(menu.locator('.popover-item', { hasText: 'Copy text' })).toBeVisible();
        if (!phone) {
            // (hung from the bubble: just under it, or just over it where there is no room below)
            const at = await page.evaluate(() => { const p = document.getElementById('sc-popover').getBoundingClientRect(), b = [...document.querySelectorAll('#chat-messages .chat-msg.mine')].pop().querySelector('.bubble').getBoundingClientRect(); return Math.min(Math.abs(p.top - b.bottom), Math.abs(b.top - p.bottom)); });
            expect(at).toBeLessThanOrEqual(8);
        }
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await app.noErrors();
    });

    test('a poll keeps inside its bubble on the narrowest phone, and keeps its width where there is room for it', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        // someone else's poll in a room (their face stands beside it: the narrowest a bubble gets), with short answers
        put(w, S.group(Ben.sk, Ben.pk, rooms.general, groupKey(ROOMS.general), { type: 'poll', text: 'Poll: Sat?', poll: { q: 'Sat?', opts: ['Yes', 'No'], multi: false }, from: 'Ben' }, { at: NOW_S - 300 }));
        await openConv(page, 'group', rooms.general);
        const poll = page.locator('#chat-messages .chat-msg .poll');
        await expect(poll).toBeVisible({ timeout: 15000 });
        /** Where the poll stands in its bubble: how wide it is, and by how much anything of it passes the bubble's inner edge. */
        const fit = () => page.evaluate(() => {
            const p = document.querySelector('#chat-messages .chat-msg .poll'), b = p.closest('.bubble'), br = b.getBoundingClientRect(), pad = parseFloat(getComputedStyle(b).paddingRight);
            const out = Math.max(...[p, ...p.querySelectorAll('.poll-opt, .poll-n, .poll-q, .poll-foot')].map(n => n.getBoundingClientRect().right)) - (br.right - pad);
            return { wide: Math.round(p.getBoundingClientRect().width), out: Math.round(out), page: document.documentElement.scrollWidth <= innerWidth };
        });
        // where there is room (a phone of ordinary width, the column on a computer): 220 px, so two short answers are not two stubs
        expect(await fit()).toEqual({ wide: 220, out: 0, page: true });
        if (phone) {
            // the narrowest phone still sold (320 px): what room the bubble has, and not a pixel past its edge
            await page.setViewportSize({ width: 320, height: 568 });
            await expect.poll(async () => (await fit()).out).toBeLessThanOrEqual(0);
            const narrow = await fit();
            expect(narrow.wide).toBeGreaterThanOrEqual(150);
            expect(narrow.wide).toBeLessThan(220);
            expect(narrow.page).toBe(true);
            // ... at the largest text too
            await page.evaluate(() => { SkateSettings.set('chatText', 'xl'); SkateApp.Actions.applyChatText(); });
            expect((await fit()).out).toBeLessThanOrEqual(0);
        }
        await app.noErrors();
    });
});
