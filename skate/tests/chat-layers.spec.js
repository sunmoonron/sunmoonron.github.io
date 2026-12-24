// v4.0: the chat draws its own layers, inside the skating app too. On the relay world (relay-world.js), one phone or
// computer with people writing to it from outside, in all four projects:
//  - a chat menu is the chat's own (#sc-popover): a sheet from the bottom on a phone, hung from what was tapped on a
//    computer; the app's own menu (#popover) stays the schedule's;
//  - the chat's sheets are its kit's (dialogs on the chat's layer); one Escape rule: the topmost thing closes and
//    nothing else (a menu, a sheet, the search, a reply, then the conversation), and a sheet of the app's over a
//    conversation closes without the conversation going too;
//  - what cannot be undone is asked in the chat's own sheet, and no box of the browser's ever opens;
//  - what can be undone is done at once, with Undo for five seconds: unsending, leaving a room, deleting a request,
//    declining an invite; the chat is told only when the notice ends, and a request that got a new message meanwhile
//    is kept;
//  - the chat has its own light and dark and its own text size, on its element and on its layer, following the app's;
//  - a photo is made small by the chat's own kit; plain notices stand in the app's one stack, Undo inside the chat.
const crypto = require('crypto');
const zlib = require('zlib');
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const GENERAL = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
const put = (w, pack, i = 0) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); return pack.id; };
/** a real w×h PNG (a gradient), so the photo button's shrinking has something to draw */
function png(w, h) {
    const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; raw[i] = (x * 4) & 255; raw[i + 1] = (y * 5) & 255; raw[i + 2] = 200; }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function device(page, context, theme, w, who) {
    const app = await prepare(page, context, { theme, settings: { showChats: true } });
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
const menuItem = (page, text) => page.locator('#sc-popover .popover-item', { hasText: text });
const bubble = (page, text) => page.locator('#chat-messages .chat-msg', { hasText: text }).locator('.bubble');
const note = (page) => page.locator('#sc-toasts .sc-toast');
const flush = (page) => page.evaluate(() => SealedChat.kit.flushUndo());      // as when the five seconds of an Undo notice are up

test.describe('the chat draws its own layers (v4.0)', () => {
    test.setTimeout(120000);

    test('a chat menu is the chat\'s own: a sheet on a phone, hung from the bubble on a computer; Escape closes one thing at a time and never two', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Ben = person('Ben');
        const { app, gen, dialogs } = await device(page, context, theme, w, Ann);
        put(w, S.group(Ben.sk, Ben.pk, gen, groupKey(GENERAL), { type: 'chat', text: 'how is the ice at Greenwood?', from: 'Ben' }, { at: NOW_S - 600 }));
        await openConv(page, 'group', gen);
        await expect(bubble(page, 'how is the ice')).toBeVisible({ timeout: 15000 });
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        await bubble(page, 'how is the ice').click();
        const menu = page.locator('#sc-popover');
        await expect(menu).toBeVisible();
        // (U3: the menu is headed by the message itself: who, when, how it begins. "Ben's message" is what a screen reader calls it.)
        await expect(menu).toHaveAttribute('aria-label', 'Ben\'s message');
        await expect(menu.locator('.popover-peek')).toHaveText('BenToday, 12:50 PMhow is the ice at Greenwood?');
        await expect(menu.locator('.react-pick')).toHaveCount(6);
        await expect(menuItem(page, 'Reply')).toBeVisible();
        // it is on the chat's own layer, and the app's own menu was never opened for it
        expect(await page.evaluate(() => [!!document.getElementById('sc-popover').closest('#sc-layer.sc-root'), document.getElementById('popover').classList.contains('hidden'), document.getElementById('popover').children.length])).toEqual([true, true, 0]);
        const at = await page.evaluate(() => {
            const p = document.getElementById('sc-popover').getBoundingClientRect(), row = document.querySelector('#sc-popover .popover-item').getBoundingClientRect(), pick = document.querySelector('#sc-popover .react-pick').getBoundingClientRect();
            return { sheet: document.getElementById('sc-popover').classList.contains('as-sheet'), dimmed: !!document.querySelector('#sc-backdrop:not(.hidden)'), left: Math.round(p.left), right: Math.round(innerWidth - p.right), bottom: Math.round(innerHeight - p.bottom), row: Math.round(row.height), pick: Math.round(pick.height), inside: p.left >= 0 && p.right <= innerWidth && p.top >= 0 && p.bottom <= innerHeight };
        });
        expect(at.inside).toBe(true);
        if (phone) {
            expect([at.sheet, at.dimmed, at.left, at.right, at.bottom]).toEqual([true, true, 0, 0, 0]);
            expect(at.row).toBeGreaterThanOrEqual(48);
            expect(at.pick).toBeGreaterThanOrEqual(44);
        } else {
            expect([at.sheet, at.dimmed]).toEqual([false, false]);
            expect(at.right).toBeGreaterThanOrEqual(8);
        }
        // Escape: the menu, and only the menu (on a phone the same press used to leave the conversation as well)
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        // a reply begun from the menu: Escape puts the reply away, the conversation stays
        await bubble(page, 'how is the ice').click();
        await menuItem(page, 'Reply').click();
        await expect(page.locator('#chat-reply-bar')).toBeVisible();
        await page.locator('#chat-input').focus();
        await page.keyboard.press('Escape');
        await expect(page.locator('#chat-reply-bar')).toBeHidden();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        // the search: Escape closes it, the conversation stays
        await page.click('#btn-chat-menu');
        await expect(menu.locator('.popover-title')).toHaveText('General Chat');
        await menuItem(page, 'Search this chat').click();
        await expect(page.locator('#chat-search-input')).toBeFocused();
        await page.fill('#chat-search-input', 'ice');
        await expect(page.locator('#chat-search-count')).toHaveText('1 of 1');
        await page.keyboard.press('Escape');
        await expect(page.locator('#chat-search-bar')).toBeHidden();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        // a sheet of the chat's over the conversation, then a menu over nothing: each press takes one thing away
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Make a poll').click();
        await expect(page.locator('#poll-modal')).toBeVisible();
        expect(await page.locator('#poll-modal').evaluate(m => [m.getAttribute('role'), m.getAttribute('aria-modal'), !!m.closest('#sc-layer'), m.classList.contains('sc-sheet')])).toEqual(['dialog', 'true', true, true]);
        await page.keyboard.press('Escape');
        await expect(page.locator('#poll-modal')).toBeHidden();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        // a sheet of the app's own (Settings) over an open conversation: Escape closes the sheet and leaves the conversation
        await page.evaluate(() => SkateApp.Actions.openSettings());
        await expect(page.locator('#settings-modal')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#settings-modal')).toBeHidden();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        // and last the conversation itself, where the chat is the screen in front (on a wide window it is a column beside the schedule)
        await page.locator('#chat-input').blur();
        await page.keyboard.press('Escape');
        if (phone) await expect(page.locator('#chats-list-mode')).toBeVisible(); else await expect(page.locator('#chats-convo-mode')).toBeVisible();
        expect(dialogs).toEqual([]);
        await app.noErrors();
    });

    test('what cannot be undone is asked in the chat\'s own sheet (Cancel keeps, the red answer does it), a name is asked for in a sheet with a field, and the browser\'s own boxes never open', async ({ page, context, theme }, info) => {
        const phone = /phone/.test(info.project.name);
        const w = world(), Ann = person('Ann'), Cal = person('Cal');
        const { app, dialogs } = await device(page, context, theme, w, Ann);
        const g = await page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { id: r.groupId, secret: SkateChat.getState().groups[r.groupId].secret }; });
        put(w, S.group(Cal.sk, Cal.pk, g.id, groupKey(g.secret), { type: 'chat', text: 'same time next week?', from: 'Cal' }, { at: NOW_S - 60 }));
        await openConv(page, 'group', g.id);
        await expect(bubble(page, 'same time next week?')).toBeVisible({ timeout: 15000 });
        const ask = page.locator('#sc-confirm');
        // clear the messages: asked; "Keep" keeps them
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Clear history on this device').click();
        await expect(ask).toBeVisible();
        await expect(page.locator('#sc-confirm-title')).toHaveText('Clear the messages here?');
        await expect(page.locator('#sc-confirm-text')).toHaveText('They are taken off this device. Others keep theirs.');
        await expect(page.locator('#sc-confirm-ok')).toHaveText('Clear');
        await expect(page.locator('#sc-confirm-cancel')).toHaveText('Keep');
        expect(await ask.evaluate(m => [m.getAttribute('role'), !!m.closest('#sc-layer')])).toEqual(['alertdialog', true]);
        if (!phone) await expect(page.locator('#sc-confirm-cancel')).toBeFocused();       // (a stray Enter changes nothing)
        // (U3: the page's own shortcuts wait while the question is up: "1" is not "go to the schedule" behind it)
        const inFront = await page.evaluate(() => document.querySelector('.view-panel.active')?.id);
        if (phone) expect(inFront).toBe('chats-panel');
        await page.keyboard.press('1');
        expect(await page.evaluate(() => document.querySelector('.view-panel.active')?.id)).toBe(inFront);
        await expect(ask).toBeVisible();
        await page.click('#sc-confirm-cancel');
        await expect(ask).toBeHidden();
        await expect(bubble(page, 'same time next week?')).toBeVisible();
        // Escape is "no" too, and the conversation is still there
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Clear history on this device').click();
        await expect(ask).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(ask).toBeHidden();
        await expect(bubble(page, 'same time next week?')).toBeVisible();
        // a new name for the group: a sheet with a field, the old name in it
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Rename group').click();
        await expect(page.locator('#sc-prompt')).toBeVisible();
        await expect(page.locator('#sc-prompt-title')).toHaveText('Rename group');
        await expect(page.locator('#sc-prompt-input')).toHaveValue('Rink crew');
        await page.fill('#sc-prompt-input', 'Night crew');
        await page.click('#sc-prompt-ok');
        await expect(page.locator('#sc-prompt')).toBeHidden();
        await expect(page.locator('#chat-title')).toContainText('Night crew', { timeout: 15000 });
        // yes clears
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Clear history on this device').click();
        await page.click('#sc-confirm-ok');
        await expect(ask).toBeHidden();
        await expect(bubble(page, 'same time next week?')).toHaveCount(0);
        // leaving a group of your own: asked, with what it means; "Stay" stays
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Leave group').click();
        await expect(page.locator('#sc-confirm-title')).toHaveText('Leave Night crew?');
        await expect(page.locator('#sc-confirm-text')).toContainText('someone in the group has to invite you again');
        await expect(page.locator('#sc-confirm-ok')).toHaveText('Leave group');
        await page.click('#sc-confirm-cancel');
        expect(await page.evaluate((id) => !!SkateChat.getState().groups[id], g.id)).toBe(true);
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Leave group').click();
        await page.click('#sc-confirm-ok');
        await expect(page.locator('#chats-list-mode')).toBeVisible();
        expect(await page.evaluate((id) => !!SkateChat.getState().groups[id], g.id)).toBe(false);
        expect(dialogs).toEqual([]);
        await app.noErrors();
    });

    test('what can be undone is done at once with Undo: unsending, leaving a room, deleting a request, declining an invite; the chat is told when the notice ends; a request that got a new message meanwhile is kept', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Dee = person('Dee'), Eve = person('Eve');
        const { app, gen, dialogs } = await device(page, context, theme, w, Ann);
        // (how the chat itself holds a message: an unsent one keeps its id and loses its words)
        const inEngine = (text, id = null) => page.evaluate(([g, t, i]) => { const m = SkateChat.getState().groups[g]?.messages.find(x => (i ? x.id === i : x.text === t)); return m ? (m.deleted ? 'unsent' : m.localId ? 'sending' : 'sent') : 'none'; }, [gen, text, id]);
        await openConv(page, 'group', gen);
        await page.fill('#chat-input', 'meet at 6');
        await page.click('#btn-send');
        await expect.poll(() => inEngine('meet at 6'), { timeout: 20000 }).toBe('sent');
        const mid = await page.evaluate((g) => SkateChat.getState().groups[g].messages.find(x => x.text === 'meet at 6').id, gen);

        // unsend: no question; it reads "Message unsent" at once, the notice stands inside the chat, and nothing has been sent about it yet
        await bubble(page, 'meet at 6').click();
        await menuItem(page, 'Unsend').click();
        await expect(page.locator('#chat-messages .chat-msg.deleted')).toHaveCount(1);
        await expect(note(page)).toHaveText('Message unsentUndo');
        expect(await page.evaluate(() => !!document.getElementById('sc-toasts').closest('#chats-convo-mode'))).toBe(true);
        expect(await inEngine('meet at 6')).toBe('sent');
        // a notice of the app's own comes up meanwhile: the two do not lie on each other (the app's stands on top of the chat's), nor on the message box
        await page.evaluate(() => SkateUI.toast('Schedule refreshed', 'success', 4000));
        await expect(page.locator('#toast-container .toast.show')).toBeVisible();
        await page.waitForTimeout(450);                                       // (it slides in: looked at once it stands)
        expect(await page.evaluate(() => {
            const r = (sel) => document.querySelector(sel).getBoundingClientRect(), over = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
            const app = r('#toast-container .toast'), own = r('#sc-toasts .sc-toast'), box = r('#chat-input-bar');
            return [over(app, own), over(app, box), over(own, box)];
        })).toEqual([false, false, false]);
        await page.locator('#toast-container .toast').click();
        // Undo: it is back, and it was never unsent for anyone
        await note(page).locator('.toast-action').click();
        await expect(page.locator('#chat-messages .chat-msg.deleted')).toHaveCount(0);
        await expect(bubble(page, 'meet at 6')).toBeVisible();
        await expect(note(page)).toHaveCount(0);
        // again; the reader goes back to the list meanwhile and the notice goes along (it would be out of sight in the conversation)
        await bubble(page, 'meet at 6').click();
        await menuItem(page, 'Unsend').click();
        await expect(note(page)).toHaveText('Message unsentUndo');
        await page.click('#btn-back');
        await expect(note(page)).toBeVisible();
        expect(await page.evaluate(() => !!document.getElementById('sc-toasts').closest('#chats-list-mode'))).toBe(true);
        await page.evaluate((g) => SkateApp.Actions.openConversation('group', g), gen);
        await expect.poll(() => page.evaluate(() => !!document.getElementById('sc-toasts').closest('#chats-convo-mode'))).toBe(true);
        // the notice runs out: now the chat is told
        await flush(page);
        await expect.poll(() => inEngine('', mid), { timeout: 15000 }).toBe('unsent');
        await expect(page.locator('#chat-messages .chat-msg.deleted')).toHaveCount(1);

        // leaving a room: at once it is out of the list and "Join" again in New, the chat still holds it; Undo puts it back
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Leave room').click();
        await expect(page.locator('#chats-list-mode')).toBeVisible();
        const genRow = page.locator(`#conversation-list li[data-id="${gen}"]`);
        await expect(genRow).toHaveCount(0);
        await expect(note(page)).toHaveText('Left General ChatUndo');
        expect(await page.evaluate((g) => !!SkateChat.getState().publicRooms[g], gen)).toBe(true);
        expect(await page.evaluate(() => { SkateApp.Render.chatUI(SkateChat.getState()); return document.querySelector('#discover-rooms .room-card[data-room="general"]').classList.contains('joined'); })).toBe(false);
        await note(page).locator('.toast-action').click();
        await expect(genRow).toHaveCount(1);
        expect(await page.evaluate(() => document.querySelector('#discover-rooms .room-card[data-room="general"]').classList.contains('joined'))).toBe(true);
        // left again, then opened before the notice ended: that is the same as Undo
        await genRow.click();
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Leave room').click();
        await expect(genRow).toHaveCount(0);
        await page.evaluate((g) => SkateApp.Actions.openConversation('group', g), gen);
        await expect(page.locator('#chat-title')).toContainText('General Chat');
        await expect(note(page)).toHaveCount(0);
        await flush(page);
        expect(await page.evaluate((g) => !!SkateChat.getState().publicRooms[g], gen)).toBe(true);
        // and left for good once the notice ends
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Leave room').click();
        await flush(page);
        expect(await page.evaluate((g) => !!SkateChat.getState().publicRooms[g], gen)).toBe(false);
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(4);

        // a request from a stranger, opened to read and deleted there: back in the list at once, gone from Pending, Undo on offer
        put(w, S.dm(Eve.sk, Eve.pk, Ann.pk, { type: 'chat', text: 'want to trade skates?', fromName: 'Eve', toName: 'Ann' }, { at: NOW_S - 300 }));
        await expect(page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 15000 });
        await openConv(page, 'dm', Eve.pk);
        await expect(page.locator('#chat-request-bar')).toBeVisible();
        await page.click('#btn-req-delete');
        await expect(page.locator('#chats-list-mode')).toBeVisible();
        await expect(page.locator('#cf-pending')).toBeHidden();
        await expect(page.locator('#conversation-list [data-open-pending]')).toHaveCount(0);
        await expect(note(page)).toHaveText('Request deletedUndo');
        expect(await page.evaluate(() => !!document.getElementById('sc-toasts').closest('#chats-list-mode'))).toBe(true);
        expect(await page.evaluate(() => SkateChat.getRequests().count)).toBe(1);
        // she writes again before the notice ends: the request is back with both messages, and the end of the notice deletes nothing
        put(w, S.dm(Eve.sk, Eve.pk, Ann.pk, { type: 'chat', text: 'they are a size 7', fromName: 'Eve', toName: 'Ann' }, { at: NOW_S - 200 }));
        await expect(page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 15000 });
        await expect(note(page)).toHaveCount(0);
        await flush(page);
        expect(await page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.map(m => m.text), Eve.pk)).toEqual(['want to trade skates?', 'they are a size 7']);
        // deleted from the list of what waits, and the notice ends: gone
        await page.locator('#cf-pending').click();
        await page.locator('#conversation-list .pending-item [data-req-no]').click();
        await expect(page.locator('#cf-pending')).toBeHidden();
        await flush(page);
        expect(await page.evaluate(() => SkateChat.getRequests().count)).toBe(0);

        // an invite declined: the same; Undo brings it back to be joined after all
        put(w, S.dm(Dee.sk, Dee.pk, Ann.pk, { type: 'react', e: 'invite', invite: 1, to: '', fromName: 'Dee', g: { secret: hex(crypto.randomBytes(32)), name: 'Sunday shinny', pw: false, enc: null, listed: false, owner: Dee.pk } }, { at: NOW_S - 100, peerOnly: true }));
        await expect(page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 15000 });
        await page.locator('#cf-pending').click();
        await page.locator('#conversation-list .pending-item [data-invite-no]').click();
        await expect(page.locator('#cf-pending')).toBeHidden();
        await expect(note(page)).toHaveText('Invite declinedUndo');
        expect(await page.evaluate(() => SkateChat.getRequests().count)).toBe(1);
        await note(page).locator('.toast-action').click();
        await expect(page.locator('#cf-pending')).toHaveText('Pending (1)');
        await page.locator('#cf-pending').click();
        await page.locator('#conversation-list .pending-item [data-invite-no]').click();
        await flush(page);
        expect(await page.evaluate(() => SkateChat.getRequests().count)).toBe(0);
        // Chats switched off with an Undo still on offer: what waited is done first, not forgotten
        const leisure = await page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'leisure').id);
        await page.locator(`#conversation-list li[data-id="${leisure}"]`).click();
        await page.click('#btn-chat-menu');
        await menuItem(page, 'Leave room').click();
        await expect(note(page)).toHaveText('Left Leisure SkatingUndo');
        expect(await page.evaluate((g) => !!SkateChat.getState().publicRooms[g], leisure)).toBe(true);
        await page.evaluate(() => { SkateSettings.set('showChats', false); SkateApp.Actions.applyVisibility(); });
        await page.waitForFunction(() => !SkateChat.booted);
        expect(await page.evaluate((g) => !!SkateChat.getState().publicRooms[g], leisure)).toBe(false);
        await expect(note(page)).toHaveCount(0);
        expect(dialogs).toEqual([]);
        await app.noErrors();
    });

    test('the chat has its own light and dark and its own text size, on its element and on its layer, and they follow the app\'s; a photo is made small by the chat\'s own kit; plain notices stand in the app\'s one stack', async ({ page, context, theme, browserName }) => {
        const w = world(), Ann = person('Ann');
        const { app, dialogs } = await device(page, context, theme, w, Ann);
        const other = theme === 'dark' ? 'light' : 'dark';
        const marks = () => page.evaluate(() => { const r = document.getElementById('chats-panel'), l = document.getElementById('sc-layer'); return [r.classList.contains('sc-root'), r.getAttribute('data-sc-theme'), l.getAttribute('data-sc-theme'), r.getAttribute('data-sc-text'), l.getAttribute('data-sc-text'), getComputedStyle(document.getElementById('chats-list-mode')).backgroundColor, getComputedStyle(document.querySelector('#discover-modal .sc-sheet-box')).backgroundColor]; });
        const canvas = { light: 'rgb(241, 245, 249)', dark: 'rgb(14, 20, 27)' }, sheet = { light: 'rgb(241, 245, 249)', dark: 'rgb(24, 33, 43)' };
        expect(await marks()).toEqual([true, theme, theme, null, null, canvas[theme], sheet[theme]]);
        // the app's theme changes: the chat's own colours change with it, where it stands and where it floats
        await page.evaluate((t) => { SkateSettings.set('theme', t); SkateApp.Actions.applyTheme(); }, other);
        expect(await marks()).toEqual([true, other, other, null, null, canvas[other], sheet[other]]);
        await page.evaluate((t) => { SkateSettings.set('theme', t); SkateApp.Actions.applyTheme(); }, theme);
        expect((await marks()).slice(1, 3)).toEqual([theme, theme]);
        // the text size, picked in the chat's own settings sheet: every word of the chat, and the app's own setting with it
        // (in px, as a number: 16 × 1.36 is 21.76 to one engine, 21.75 or 21.759999 to another)
        const nameSize = () => page.locator('#conversation-list .sc-row-name').first().evaluate(n => parseFloat(getComputedStyle(n).fontSize));
        expect(await nameSize()).toBe(16);
        await page.click('#btn-chat-settings');
        await page.locator('#chat-text-size button[data-size="xl"]').click();
        expect((await marks()).slice(3, 5)).toEqual(['xl', 'xl']);
        expect(await page.evaluate(() => [SkateSettings.get('chatText'), document.body.classList.contains('chat-text-xl'), document.querySelector('#chat-text-size button[data-size="xl"]').getAttribute('aria-checked')])).toEqual(['xl', true, 'true']);
        expect(await nameSize()).toBeCloseTo(21.76, 1);
        expect(await page.locator('#chat-settings-modal h3').evaluate(n => parseFloat(getComputedStyle(n).fontSize))).toBeCloseTo(24.48, 1);
        // ... what is typed too, on every device: the app sets every field to 16 px on a touch screen (and means it: "!important"),
        // and the chat's own fields still grow with the setting. The message box is as large as a message, the others as a row's name.
        const fields = () => page.evaluate(() => Object.fromEntries(['chat-input', 'chat-search-input', 'chat-hello-input', 'chat-name-input', 'group-name-input', 'join-link-input', 'poll-q', 'invite-pick-search', 'invite-pw-input'].map(id => [id, Math.round(parseFloat(getComputedStyle(document.getElementById(id)).fontSize) * 10) / 10])));
        const sized = (box, rest) => ({ 'chat-input': box, 'chat-search-input': rest, 'chat-hello-input': rest, 'chat-name-input': rest, 'group-name-input': rest, 'join-link-input': rest, 'poll-q': rest, 'invite-pick-search': rest, 'invite-pw-input': rest });
        expect(await fields()).toEqual(sized(19, 21.8));
        await page.keyboard.press('Escape');
        // and picked in the app's Settings, as before: the chat follows
        await page.evaluate(() => { SkateSettings.set('chatText', 'l'); SkateApp.Actions.applyChatText(); });
        expect((await marks()).slice(3, 5)).toEqual(['l', 'l']);
        expect(await nameSize()).toBeCloseTo(18.88, 1);
        await page.evaluate(() => { SkateSettings.set('chatText', 'm'); SkateApp.Actions.applyChatText(); });
        expect((await marks()).slice(3, 5)).toEqual([null, null]);
        // (the sheet its first field is in is opened again: Safari's engine works a closed sheet's styles out when it opens)
        await page.evaluate(() => { const k = SealedChat.kit; k.Modal.open('chat-settings-modal'); });
        await expect.poll(fields).toEqual(sized(16, 16));        // (never under 16 px: an iPhone zooms the page into a smaller field)
        await page.evaluate(() => SealedChat.kit.Modal.close('chat-settings-modal'));

        // a photo: shrunk by the chat's own kit (the app's feedback sheet has a shrinker of its own, which is not asked)
        const g = await page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Photo crew' }); return r.groupId; });
        await openConv(page, 'group', g);
        await page.evaluate(() => { window.__asked = []; const mine = SealedChat.kit.shrink; SealedChat.kit.shrink = (f) => { window.__asked.push('kit'); return mine(f); }; SkateDev.shrink = () => { window.__asked.push('app'); return Promise.reject(new Error('not the chat\'s')); }; });
        await page.locator('#chat-photo-file').setInputFiles({ name: 'rink.png', mimeType: 'image/png', buffer: png(1600, 1200) });
        await expect(page.locator('#chat-staged')).toBeVisible({ timeout: 15000 });      // (U2: a picked photo waits above the box and goes out with Send)
        await page.click('#btn-send');
        await expect.poll(() => page.evaluate((id) => SkateChat.getState().groups[id].messages.filter(m => m.type === 'image').map(m => (m.data?.src || '').slice(0, 23)), g), { timeout: 20000 }).toEqual(['data:image/jpeg;base64,']);
        expect(await page.evaluate(() => window.__asked)).toEqual(['kit']);
        const size = await page.locator('#chat-messages img.msg-img').evaluate(async (im) => { await im.decode(); return [im.naturalWidth, im.naturalHeight]; });
        expect(size).toEqual([1024, 768]);

        // a plain notice of the chat's goes to the app's own stack (one stack on the page); an Undo notice is the chat's own, inside it
        // (the clipboard is Chromium's to hand out in a test: the other engines check the same stack with the name's notice, in chat-list.spec.js)
        if (browserName === 'chromium') {
            await page.click('#btn-chat-menu');
            await menuItem(page, 'Copy invite link').click();
            await expect(page.locator('#toast-container .toast', { hasText: 'Invite link copied' })).toBeVisible();
            await expect(note(page)).toHaveCount(0);
            expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('#i=');
        }
        // seam: the day the chat itself says this device is full, a notice of the chat's own says so once, and stays until it is dismissed
        await page.evaluate(() => { SkateApp.Render.chatUI(SkateChat.getState()); });
        await expect(note(page)).toHaveCount(0);
        await page.evaluate(() => { const st = SkateChat.getState(); st.storageFull = true; SkateApp.Render.chatUI(st); SkateApp.Render.chatUI(st); });
        await expect(note(page)).toHaveCount(1);
        await expect(note(page).locator('.toast-words')).toHaveText('This device has no room left for the chat. Older messages here were dropped to make room.');
        await page.waitForTimeout(4600);                       // (a plain notice would have gone by now)
        await expect(note(page)).toHaveCount(1);
        await note(page).locator('.toast-x').click();
        await expect(note(page)).toHaveCount(0);
        await page.evaluate(() => SkateApp.Render.chatUI(SkateChat.getState()));
        await expect(note(page)).toHaveCount(0);               // (once a visit)
        expect(dialogs).toEqual([]);
        await app.noErrors();
    });

    test('with the keyboard: a question asked over a sheet hands the keyboard back to the sheet when it is answered, and Tab stays in the sheet (removing people; the question about a private link over the poll maker)', async ({ page, context, theme }, info) => {
        test.skip(/phone/.test(info.project.name), 'a keyboard');
        const w = world(), Ann = person('Ann'), Cal = person('Cal');
        const { app, gen, dialogs } = await device(page, context, theme, w, Ann);
        const g = await page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { id: r.groupId, secret: SkateChat.getState().groups[r.groupId].secret }; });
        put(w, S.group(Cal.sk, Cal.pk, g.id, groupKey(g.secret), { type: 'chat', text: 'same time next week?', from: 'Cal' }, { at: NOW_S - 60 }));
        await openConv(page, 'group', g.id);
        await expect(bubble(page, 'same time next week?')).toBeVisible({ timeout: 15000 });
        /** Where the keyboard is: the id (or kind) of what has it, and the sheet it is in. */
        const where = () => page.evaluate(() => { const a = document.activeElement, m = a.closest && a.closest('.modal-overlay'); return `${a.id || a.tagName}${m ? ' in ' + m.id : ''}`; });
        // the conversation's options, "Remove people", Cal ticked, "Remove 1": all with keys
        await page.locator('#btn-chat-menu').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#sc-popover')).toBeVisible();
        await menuItem(page, 'Remove people').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#invite-pick-modal')).toBeVisible();
        await page.locator('#invite-pick-list .invite-pick-row', { hasText: 'Cal' }).locator('input').check();
        await page.locator('#btn-invite-send').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#sc-confirm-title')).toHaveText('Remove Cal?');
        await expect(page.locator('#sc-confirm-cancel')).toBeFocused();
        // Escape: the question only. The sheet is still open, and the button that asked has the keyboard again
        await page.keyboard.press('Escape');
        await expect(page.locator('#sc-confirm')).toBeHidden();
        await expect(page.locator('#invite-pick-modal')).toBeVisible();
        expect(await where()).toBe('btn-invite-send in invite-pick-modal');
        // six Tabs: every stop is in the sheet (they were the jay, the Free switch, the schedule's search box)
        const walk = [];
        for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); walk.push(await where()); }
        expect(walk.filter(x => !/ in invite-pick-modal$/.test(x))).toEqual([]);
        // "Cancel", by Enter: the same
        await page.locator('#btn-invite-send').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#sc-confirm-cancel')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.locator('#sc-confirm')).toBeHidden();
        expect(await where()).toBe('btn-invite-send in invite-pick-modal');
        // Escape again: the sheet, and the keyboard is back on the button that opened the options
        await page.keyboard.press('Escape');
        await expect(page.locator('#invite-pick-modal')).toBeHidden();
        expect(await where()).toBe('btn-chat-menu');
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        expect(await page.evaluate((id) => SkateChat.groupMembers(id).map(m => m.name), g.id)).toEqual(['Cal']);      // (nobody was removed)

        // the question about a private group's link, over the poll maker, in a room anyone can read
        const link = await page.evaluate((id) => SkateChat.getInviteInfo(id).url, g.id);
        await openConv(page, 'group', gen);
        await page.click('#btn-chat-plus');
        await page.click('#btn-chat-poll');
        await expect(page.locator('#poll-modal')).toBeVisible();
        await page.fill('#poll-q', `join us ${link}`);
        await page.locator('#poll-opts input').nth(0).fill('yes');
        await page.locator('#poll-opts input').nth(1).fill('no');
        await page.locator('#btn-poll-send').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#linkwarn-modal')).toBeVisible();
        await expect(page.locator('#btn-linkwarn-no')).toBeFocused();
        await page.keyboard.press('Enter');                               // "Keep it private"
        await expect(page.locator('#linkwarn-modal')).toBeHidden();
        await expect(page.locator('#poll-modal')).toBeVisible();
        expect(await where()).toBe('btn-poll-send in poll-modal');
        const round = [];
        for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); round.push(await where()); }
        expect(round.filter(x => !/ in poll-modal$/.test(x))).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(page.locator('#poll-modal')).toBeHidden();
        expect(dialogs).toEqual([]);
        await app.noErrors();
    });
});
