// A picture tour of the chat, for looking at it: not a test of anything. It runs only when asked for:
//
//   SKATE_TOUR=1 npx playwright test skate/tests/tools/chat-tour.spec.js            (on the server, like every run)
//   SKATE_TOUR=before …                                                              (the label is the folder name)
//
// It builds a lived-in chat on the relay world (a busy main room, a private group, a DM with a photo and a pin,
// a request and an invite waiting in Pending) and saves a picture of each screen to tour-out/<label>/<project>/.
// Four projects, so every screen in light and dark, on a phone and on a desktop.
//
// v4.0: the same walk on a phone as on a computer. A conversation is left by its own back arrow (on a phone it has
// the whole screen, and Escape there is one step of several: the tour used to stop after its fifth picture), and
// whatever lies over the chat (a menu, a sheet, a question, a photo) is put away through the chat's own kit. The
// walk goes through every screen the rebuild has drawn so far: the list, a room, a message's menu (someone else's
// and your own), what is asked and what is undone, the message box in each of its states, a message being drawn
// aside to answer it, a photo large, a private conversation, a request, a group, and the sheets.
const { test, expect, prepare, NOW_ISO } = require('../fixtures');
const { world, N } = require('../relay-world');
globalThis.NostrTools = N;
const S = require('../seal').seal;   // chat/core/seal.js, configured as the app configures it
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const LABEL = process.env.SKATE_TOUR && process.env.SKATE_TOUR !== '1' ? process.env.SKATE_TOUR : 'tour';
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const GENERAL = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
const T0 = Math.floor(new Date(NOW_ISO).getTime() / 1000);

test.describe('chat tour', () => {
    test.skip(!process.env.SKATE_TOUR, 'a picture tour: set SKATE_TOUR=1 to run it');
    test.setTimeout(300000);

    test('every chat screen, saved as a picture', async ({ page, context, theme }, info) => {
        const out = path.join(process.cwd(), 'tour-out', LABEL, info.project.name);
        fs.mkdirSync(out, { recursive: true });
        let n = 0;
        const snap = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: path.join(out, `${String(++n).padStart(2, '0')}-${name}.png`) }); };

        const w = world();
        const Ann = person('Ann'), Ben = person('Ben'), Cal = person('Cal'), Dee = person('Dee'), Eve = person('Eve_from_the_rink');
        const put = (pack, i = 0) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); return pack.id; };

        const app = await prepare(page, context, { theme, settings: { showChats: true } });
        await w.attach(context, 'Ann');
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(Ann.sk), pk: Ann.pk, name: Ann.name }));
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
        const gen = await page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        const gk = groupKey(GENERAL);
        const say = (who, payload, ago) => put(S.group(who.sk, who.pk, gen, gk, { from: who.name, ...payload }, { at: T0 - ago }));
        /** Something of Ann's own, said `ago` seconds before now (her clock is put back for the moment it is sent). */
        const mine = async (ago, send) => {
            await page.clock.setFixedTime(new Date(new Date(NOW_ISO).getTime() - ago * 1000));
            await page.evaluate(send.fn, send.arg);
            await page.clock.setFixedTime(new Date(NOW_ISO));
        };

        // ---- General: two days of talk ----
        const m1 = say(Ben, { type: 'chat', text: 'Anyone been to Alpha Arena this week? Wondering how the ice is.' }, 26 * 3600);
        say(Cal, { type: 'chat', text: 'Went on Thursday. Freshly flooded at 6, really smooth after that.', re: [m1], replyTo: { id: m1, from: 'Ben' } }, 26 * 3600 - 300);
        say(Dee, { type: 'chat', text: 'Good to know, thanks!' }, 26 * 3600 - 420);
        say(Dee, { type: 'chat', text: 'Is the change room open late there?' }, 26 * 3600 - 440);
        const share = say(Ben, { type: 'share', text: '⛸️ Leisure Skate', data: { activity: 'Leisure Skate', location: 'Alpha Arena', date: 'Sat, Oct 24', time: '15:00', endTime: '16:30', programId: 'c3' } }, 4 * 3600);
        say(Cal, { type: 'react', e: 'going', going: 1, to: share, on: 1, at: [900, 960] }, 4 * 3600 - 60);
        say(Dee, { type: 'react', e: 'going', going: 1, to: share, on: 1, at: [930, 990] }, 4 * 3600 - 90);
        const poll = say(Dee, { type: 'poll', text: 'Poll: Which rink on Sunday?', poll: { q: 'Which rink on Sunday?', opts: ['Alpha Arena', 'Beta Park Rink', 'Somewhere new'], multi: false } }, 3 * 3600);
        say(Ben, { type: 'react', e: 'vote', vote: 1, to: poll, picks: [0] }, 3 * 3600 - 60);
        say(Cal, { type: 'react', e: 'vote', vote: 1, to: poll, picks: [1] }, 3 * 3600 - 90);
        const m2 = say(Cal, { type: 'chat', text: 'Bringing hot chocolate for whoever shows up. Map of the entrance: https://www.toronto.ca/explore-enjoy/parks-recreation/' }, 2 * 3600);
        say(Ben, { type: 'react', to: m2, e: '❤️', on: 1, text: '❤️' }, 2 * 3600 - 30);
        say(Dee, { type: 'react', to: m2, e: '❤️', on: 1, text: '❤️' }, 2 * 3600 - 40);
        say(Dee, { type: 'react', to: m2, e: '🔥', on: 1, text: '🔥' }, 2 * 3600 - 45);
        say(Ben, { type: 'chat', text: '[LOL]', sticker: 'lol' }, 3600);
        await expect.poll(() => page.evaluate((g) => (SkateChat.getState().groups[g]?.messages || []).length, gen), { timeout: 15000 }).toBeGreaterThanOrEqual(8);
        // (two of Ann's own in the room, one after the other: her side of the thread, a run of two, and a reaction on it)
        await mine(1800, { fn: async (g) => { SkateChat.openConversation('group', g); await SkateChat.sendMessage('I am in for Saturday!'); await SkateChat.sendMessage('Can bring two spare pairs of guards.'); }, arg: gen });
        const myLast = await page.evaluate((g) => { const l = SkateChat.getState().groups[g].messages.filter(m => m.mine && !m.localId); return l.length ? l[l.length - 1].id : null; }, gen);
        if (myLast) say(Dee, { type: 'react', to: myLast, e: '👍', on: 1, text: '👍' }, 1500);
        say(Dee, { type: 'chat', text: '@Ann are you coming? We could use one more for a little game of tag on the ice, nothing serious, just for fun.' }, 1200);

        // ---- a DM with Ben, a request from Eve, an invite from Dee ----
        put(S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text: 'Hey Ann, it is Ben from the Thursday skate.', fromName: 'Ben', toName: 'Ann' }, { at: T0 - 5 * 3600 }));
        await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Ben.pk), { timeout: 15000 }).toBe(true);
        await page.evaluate((pk) => SkateChat.acceptRequest(pk), Ben.pk);
        await mine(4 * 3600, { fn: async (pk) => { SkateChat.startDm(pk, 'Ben'); await SkateChat.sendDm('Hi Ben! Yes, I remember. Are you going Saturday?'); SkateChat.closeDm(); }, arg: Ben.pk });
        const keep = put(S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text: 'Meet at the north doors at 2:45, I have a spare pair of guards for you.', fromName: 'Ben', toName: 'Ann' }, { at: T0 - 3 * 3600 }));
        put(S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text: 'See you there', fromName: 'Ben', toName: 'Ann' }, { at: T0 - 900 }));
        put(S.dm(Eve.sk, Eve.pk, Ann.pk, { type: 'chat', text: 'hi, saw you in General. Want to trade skates? https://example.com/skates', fromName: Eve.name, toName: 'Ann' }, { at: T0 - 1500 }));
        const secret = hex(crypto.randomBytes(32));
        put(S.dm(Dee.sk, Dee.pk, Ann.pk, { type: 'react', e: 'invite', invite: 1, to: '', fromName: 'Dee', g: { secret, name: 'Sunday shinny', pw: false, enc: null, listed: false, owner: Dee.pk } }, { at: T0 - 1700, peerOnly: true }));
        await expect.poll(() => page.evaluate(() => SkateChat.getRequests().count), { timeout: 15000 }).toBe(2);
        await expect.poll(() => page.evaluate((pk) => (SkateChat.getState().dmThreads[pk]?.messages || []).length, Ben.pk), { timeout: 15000 }).toBeGreaterThanOrEqual(4);
        await page.evaluate(async ([pk, id]) => {
            // (a rink at night: dark sky, a string of lights, the ice)
            const c = document.createElement('canvas'); c.width = 640; c.height = 430;
            const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 0, 430);
            g.addColorStop(0, '#1c3557'); g.addColorStop(0.62, '#4a6fa5'); g.addColorStop(0.63, '#b9d3ea'); g.addColorStop(1, '#dceefb'); x.fillStyle = g; x.fillRect(0, 0, 640, 430);
            x.fillStyle = '#ffd58a'; [[90, 86], [205, 116], [320, 128], [435, 116], [550, 86]].forEach(([a, b]) => { x.beginPath(); x.arc(a, b, 7, 0, 7); x.fill(); });
            x.fillStyle = '#eef7ff'; x.beginPath(); x.ellipse(320, 340, 280, 56, 0, 0, 7); x.fill();
            await SkateChat.sendDmImage(pk, c.toDataURL('image/jpeg', 0.85));
            await SkateChat.pin('dm', pk, id, 0);
        }, [Ben.pk, keep]);

        // ---- a private group of Ann's ----
        const { groupId } = await page.evaluate(() => SkateChat.createGroup({ name: 'Rink crew' }));
        const mySecret = await page.evaluate((g) => SkateChat.getState().groups[g].secret, groupId);
        const ck = groupKey(mySecret);
        put(S.group(Cal.sk, Cal.pk, groupId, ck, { type: 'chat', text: 'Cal joined the group', from: 'Cal', system: true }, { at: T0 - 800 }));
        put(S.group(Cal.sk, Cal.pk, groupId, ck, { type: 'chat', text: 'Thanks for the invite! Same time next week?', from: 'Cal' }, { at: T0 - 700 }));
        await expect.poll(() => page.evaluate((g) => (SkateChat.getState().groups[g]?.messages || []).length, groupId), { timeout: 15000 }).toBeGreaterThanOrEqual(2);

        const phone = /phone/.test(info.project.name);
        const openConv = async (kind, id) => {
            await app.view('chats');
            await page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]);
            await expect(page.locator('#chats-convo-mode')).toBeVisible();
            await page.evaluate(() => document.activeElement && document.activeElement.blur());
        };
        /** Out of a conversation by its own back arrow: the way out on a phone, where it has the whole screen. */
        const back = async () => { if (await page.locator('#btn-back').isVisible()) await page.click('#btn-back'); await expect(page.locator('#chats-list-mode')).toBeVisible(); };
        /** Whatever of the chat's lies over it (a menu, a sheet, a question, a photo) is put away: one thing, as Escape does. */
        const shut = () => page.evaluate(() => SealedChat.kit.handleEscape());
        const bubble = (text) => page.locator('#chat-messages .chat-msg', { hasText: text }).locator('.bubble');
        const menuRow = (text) => page.locator('#sc-popover .popover-item', { hasText: text });
        const bottom = () => page.locator('#chat-messages').evaluate(m => { m.scrollTop = m.scrollHeight; });

        // 1. the list, and what waits in Pending
        await app.view('chats');
        await page.evaluate(() => SkateApp.Actions.backToList && SkateApp.Actions.backToList());
        await snap('list');
        await page.locator('#cf-pending').click();
        await snap('pending');
        await page.locator('#chat-filters [data-cf="all"]').click();

        // ... v4.4: search in every conversation, and what a tap on a message leads to
        await page.click('#btn-chat-find');
        await page.fill('#chat-find-input', 'ice');
        await expect(page.locator('.sc-hit').first()).toBeVisible();
        await snap('find');
        await page.locator('.sc-hit').last().click();
        await expect(page.locator('#chat-messages .search-hit')).toBeVisible();
        await snap('find-opened');
        await page.click('#btn-back');
        await page.click('#btn-chat-find-x');

        // 2. the main room: at its newest message, and at its top
        await openConv('group', gen);
        await snap('room');
        await page.locator('#chat-messages').evaluate(m => { m.scrollTop = 0; });
        await snap('room-top');
        await bottom();

        // 3. a message's menu: someone else's (who reacted, Message and Block last), then one of my own (Edit, and Unsend apart)
        await bubble('Bringing hot chocolate').click({ position: { x: 14, y: 12 } });   // (not on its link)
        await expect(page.locator('#sc-popover .popover-item').first()).toBeVisible();
        await snap('message-menu');
        // ... Block is asked about once, in the chat's own sheet
        await menuRow('Block Cal').click();
        await expect(page.locator('#sc-confirm')).toBeVisible();
        await snap('confirm-block');
        await page.click('#sc-confirm-cancel');
        await bubble('Can bring two spare pairs').click();
        await expect(page.locator('#sc-popover .popover-item').first()).toBeVisible();
        await snap('message-menu-mine');
        // ... Unsend is done at once, with a moment to take it back
        await menuRow('Unsend').click();
        await expect(page.locator('#sc-toasts .sc-toast')).toBeVisible();
        await snap('unsent-undo');
        await page.locator('#sc-toasts .toast-action').click();

        // 4. the conversation's menu
        await page.click('#btn-chat-menu');
        await snap('room-options');
        await shut();

        // 5. the message box: what "+" offers, the stickers, a reply to two messages, a message being drawn aside to answer it
        await page.waitForFunction(() => window.SkateStickers && SkateStickers.state === 'ready');
        await page.click('#btn-chat-plus');
        await snap('composer-plus');
        await page.click('#btn-chat-sticker');
        await snap('stickers');
        await shut();
        await bubble('are you coming').click({ position: { x: 14, y: 12 } });
        await menuRow('Reply').first().click();
        await bubble('Bringing hot chocolate').click({ position: { x: 14, y: 12 } });
        await menuRow('Add to reply').click();
        await page.fill('#chat-input', 'Yes! Leaving in ten minutes.\nSave me a cup.');
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        await bottom();
        await snap('composer-reply');
        await page.fill('#chat-input', '');
        await page.evaluate(() => SkateApp.Actions.clearReply());
        // (a finger on the message, moved 90 px to the right and still down: the picture is of that moment)
        const drawn = bubble('are you coming');
        await drawn.evaluate((node) => { const r = node.getBoundingClientRect(), x = r.left + 40, y = r.top + r.height / 2; for (const [type, dx] of [['pointerdown', 0], ['pointermove', 30], ['pointermove', 90]]) node.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: x + dx, clientY: y })); });
        await snap('swipe-to-reply');
        await drawn.evaluate((node) => node.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 9, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true })));

        // 6. search; the thread under the keyboard (a message with the keyboard on it); every word larger
        await page.click('#btn-chat-menu');
        await menuRow('Search').click();
        await page.fill('#chat-search-input', 'ice');
        await snap('search');
        await page.evaluate(() => SkateApp.Actions.closeSearch());
        await bottom();
        if (!phone) {
            await page.locator('#btn-chat-menu').focus();
            for (let i = 0; i < 8 && !(await page.evaluate(() => !!document.activeElement && document.activeElement.classList.contains('chat-msg'))); i++) await page.keyboard.press('Tab');
            await page.keyboard.press('ArrowUp');
            await snap('keyboard-on-a-message');
            await page.evaluate(() => document.activeElement && document.activeElement.blur());
        }
        await page.evaluate(() => { SkateSettings.set('chatText', 'xl'); SkateApp.Actions.applyChatText(); });
        await bottom();
        await snap('room-larger-text');
        await page.evaluate(() => { SkateSettings.set('chatText', 'm'); SkateApp.Actions.applyChatText(); });
        await back();

        // 7. a private conversation; its photo's menu (from the line under the photo) and the photo large, then close up
        await openConv('dm', Ben.pk);
        await snap('dm');
        await page.locator('#chat-messages .chat-msg.photo-msg .msg-time').click();
        await expect(page.locator('#sc-popover .popover-item').first()).toBeVisible();
        await snap('photo-menu');
        await shut();
        await page.locator('#chat-messages img.msg-img').click();
        await expect(page.locator('#sc-viewer')).toBeVisible();
        await snap('photo-large');
        await page.locator('#sc-viewer-img').click();
        await snap('photo-close-up');
        await shut();
        // ... a photo that waits for Send, with what "+" offers there; one of my messages being edited; one that did not go out
        await page.evaluate(async () => {
            const c = document.createElement('canvas'); c.width = 640; c.height = 420;
            const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 0, 420);
            g.addColorStop(0, '#1c3557'); g.addColorStop(0.62, '#4a6fa5'); g.addColorStop(0.63, '#b9d3ea'); g.addColorStop(1, '#dceefb'); x.fillStyle = g; x.fillRect(0, 0, 640, 420);
            const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
            const dt = new DataTransfer(); dt.items.add(new File([blob], 'rink.jpg', { type: 'image/jpeg' }));
            const input = document.getElementById('chat-photo-file'); input.files = dt.files; input.dispatchEvent(new Event('change'));
        });
        await expect(page.locator('#chat-staged img')).toBeVisible({ timeout: 15000 });
        await page.click('#btn-chat-plus');
        await snap('composer-photo-waits');
        await page.click('#btn-chat-plus');
        await page.click('#btn-staged-x');
        await page.evaluate((pk) => { const m = SkateChat.getState().dmThreads[pk].messages.find(x => x.mine && x.type === 'chat'); SkateApp.Actions.startEdit(m, 'dm', pk); }, Ben.pk);
        await page.fill('#chat-input', 'Hi Ben! Yes, I remember.\nAre you going on Saturday?\nI can bring the spare guards back.');
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        await snap('composer-edit');
        await page.evaluate(() => SkateApp.Actions.clearReply());
        await page.evaluate((pk) => { const l = SkateChat.getState().dmThreads[pk].messages; l.push({ id: 'local_tour', localId: 'local_tour', type: 'chat', text: 'Save me a hot chocolate?', mine: true, ts: Date.now(), status: 'failed', payload: { type: 'chat', text: 'Save me a hot chocolate?' } }, { id: 'local_tour2', localId: 'local_tour2', type: 'chat', text: '⛸️❤️', mine: true, ts: Date.now() + 1, status: 'pending' }); SkateApp.Render.chatUI(SkateChat.getState()); document.getElementById('chat-messages').scrollTop = 1e6; }, Ben.pk);
        await snap('dm-not-sent');
        await page.evaluate((pk) => { const t = SkateChat.getState().dmThreads[pk]; t.messages = t.messages.filter(m => !String(m.id).startsWith('local_tour')); SkateApp.Render.chatUI(SkateChat.getState()); }, Ben.pk);
        await page.click('#btn-chat-menu');
        await snap('dm-options');
        await shut();
        await back();

        // 8. a request, opened to read
        await openConv('dm', Eve.pk);
        await snap('request');
        await back();

        // 9. the private group and its menu; leaving it is asked about; inviting people; a poll
        await openConv('group', groupId);
        await snap('group');
        await page.click('#btn-chat-menu');
        await snap('group-options');
        await menuRow('Leave group').click();
        await expect(page.locator('#sc-confirm')).toBeVisible();
        await snap('confirm-leave');
        await page.click('#sc-confirm-cancel');
        await page.click('#btn-chat-menu');
        await menuRow('Invite').first().click();
        await snap('invite-people');
        await page.click('#btn-invite-pick-close');
        // ... v4.2: a code that ends by itself (made, and among those that still work), the group's link to scan
        await page.click('#btn-chat-menu');
        await menuRow('Invite with a code').click();
        await snap('code-form');
        await page.click('#btn-code-make');
        await expect(page.locator('#code-new')).toBeVisible({ timeout: 20000 });
        await snap('code-made');
        await page.click('#btn-code-close');
        await page.click('#btn-chat-menu');
        await menuRow('Show QR code').click();
        await snap('group-qr');
        await page.click('#btn-chat-qr-close');
        await page.click('#btn-chat-menu');
        await menuRow('Make a poll').click();
        await page.fill('#poll-q', 'Which rink Saturday?');
        await snap('poll-maker');
        await page.click('#btn-poll-close');
        await back();

        // 10. New: each of its rows open; a group just made, with nobody in it yet; a link's cards in a message
        await page.click('#btn-discover');
        await snap('new-group');
        for (const fold of ['join', 'find', 'name']) { await page.click(`#new-folds [data-fold="${fold}"]`); await snap(`new-${fold}`); }
        await page.click('#new-folds [data-fold="group"]');
        await page.fill('#group-name-input', 'Sunday crew');
        await page.click('#btn-create-group');
        await expect(page.locator('.sc-bring')).toBeVisible({ timeout: 15000 });
        await snap('group-empty');
        await back();
        const links = await page.evaluate(async () => { const g = Object.values(SkateChat.getState().privateGroups).find(x => x.name === 'Rink crew'), base = SkateChat.getMyLink().split('#')[0]; return { group: SkateChat.getInviteInfo(g.id).url, code: SkateChat.listInviteCodes(g.id)[0].url, base }; });
        put(S.dm(Ben.sk, Ben.pk, Ann.pk, { type: 'chat', text: `This gets you in: ${links.code} and write to Cal, she drives: ${links.base}#u=${Cal.pk}.${Buffer.from('Cal').toString('base64')}`, fromName: 'Ben', toName: 'Ann' }, { at: T0 - 30 }));
        await openConv('dm', Ben.pk);
        await expect(page.locator('#chat-messages .gcard')).toHaveCount(2, { timeout: 15000 });
        await bottom();
        await snap('link-cards');
        await back();

        // ... the chat of a rink, from a session's own menu
        await app.view('programs');
        await page.evaluate(() => SkateApp.Actions.rinkChat(SkateApp.S.programs.find(p => p.LocationName === 'Beta Park Rink')));
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        // (v4.5: someone there, under the name of the day; a tap on it says why nobody is written to in private from here)
        const rink = await page.evaluate(() => { const g = SkateChat.getState().activeGroup; return { id: g.id, secret: g.secret }; });
        put(S.group(Cal.sk, Cal.pk, rink.id, groupKey(rink.secret), { type: 'chat', text: 'Just flooded, the ice is lovely right now.', from: 'FrostyHawk17' }, { at: T0 - 240 }));
        await expect(bubble('Just flooded')).toBeVisible({ timeout: 15000 });
        await snap('rink-chat');
        await page.locator('#chat-messages .chat-msg', { hasText: 'Just flooded' }).locator('.sender').click();
        await expect(page.locator('#sc-popover .popover-note')).toBeVisible();
        await snap('rink-chat-person');
        await shut();
        await page.click('#btn-chat-menu');
        await snap('rink-chat-options');
        await shut();
        await back();

        // 11. Settings: the community part
        await page.evaluate(() => SkateApp.Actions.openSettings && SkateApp.Actions.openSettings());
        const comm = page.locator('.sgroup.community');
        if (await comm.count()) { await comm.scrollIntoViewIfNeeded(); await snap('settings-community'); }
        await page.evaluate(() => SkateUI.Modal.close('settings-modal'));

        // 12. the chat's own settings sheet, and the first-visit line with its field open
        await app.view('chats');
        await page.click('#btn-chat-settings');
        await snap('chat-settings');
        await page.locator('#chat-settings-modal .sc-sheet-box').evaluate(m => { m.scrollTop = m.scrollHeight; });
        await snap('chat-settings-2');
        await page.click('#btn-set-link');
        await snap('your-link');
        await page.click('#btn-chat-qr-close');
        await page.click('#btn-chat-settings');
        await page.click('#btn-set-move');
        await expect(page.locator('#link-picture svg, #link-picture img, #link-picture canvas')).toBeVisible({ timeout: 20000 });
        await snap('move-old-phone');
        await page.click('#btn-link-no');
        // (what the new one says, with the answer made up: the walk has one device)
        await page.evaluate(() => { SkateChat.linkPeek = async () => ({ name: 'Ann', groups: ['Rink crew', 'Sunday crew'], same: false, mine: true }); SkateApp.Actions.showInvite({ mode: 'link', text: 'x'.repeat(43) }); });
        await expect(page.locator('#btn-link-yes')).toBeVisible({ timeout: 15000 });
        await snap('move-new-phone');
        await page.click('#btn-link-no');
        if (await page.locator('#btn-hello-change').isVisible()) { await page.click('#btn-hello-change'); await snap('first-visit-change'); await page.click('#btn-hello-cancel'); }
        expect(n).toBeGreaterThanOrEqual(phone ? 48 : 49);
    });
});
