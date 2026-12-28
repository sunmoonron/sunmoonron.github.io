// v3.46, between separate browsers on the relay world (relay-world.js): Pending (requests and invites, block,
// accept, delete), inviting people to a group (Allow DMs off gets nothing; no invites into the default rooms),
// public groups (listed in New, joinable, hidden, unlisted; forged or unmined listings ignored; nobody unlists
// someone else's group), photos in custom groups only, disappearing messages, notification previews, and the
// two layout fixes (All/Free centred, the dark-mode New button readable).
const crypto = require('crypto');
const { test, expect, NOW_ISO, prepare } = require('./fixtures');
const { world, N, OWN, MAILBOX } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const NOW = new Date(NOW_ISO).getTime();
const NOW_S = Math.floor(NOW / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const GENERAL_SECRET = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
/** a box made outside the browsers (another app, or someone up to no good) */
const inject = (w, pack, i = 0, at = NOW_S) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, created_at: at, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); };
/** mine NIP-13 work with node's own sha256 (a 20-bit listing in a second or two) */
function mined(tpl, sk, bits) {
    const pubkey = N.getPublicKey(sk);
    const tags = [...tpl.tags, ['nonce', '0', String(bits)]];
    for (let n = 1; ; n++) {
        tags[tags.length - 1][1] = String(n);
        const id = crypto.createHash('sha256').update(JSON.stringify([0, pubkey, tpl.created_at, tpl.kind, tags, tpl.content])).digest('hex');
        let z = 0;
        for (const ch of id) { const v = parseInt(ch, 16); if (v === 0) { z += 4; continue; } z += Math.clz32(v) - 28; break; }
        if (z >= bits) return N.finalizeEvent({ ...tpl, tags }, sk);
    }
}

test.describe('chat v3.46', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(300000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    async function device(browser, w, who, { settings = {}, chat = null, theme = 'light', viewport = null } = {}) {
        const context = await browser.newContext(viewport ? { viewport } : {});
        contexts.push(context);
        const page = await context.newPage();
        const app = await prepare(page, context, { theme, settings: { showChats: true, ...settings } });
        await w.attach(context, who.name);
        await context.addInitScript(([id, saved]) => {
            if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id);
            if (saved && !localStorage.getItem('skate_chat_v8')) localStorage.setItem('skate_chat_v8', saved);
        }, [JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }), chat ? JSON.stringify(chat) : null]);
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen('wss://skate-relay.ronishbhatt.com'), null, { timeout: 25000 });
        return { context, page, app };
    }
    const generalId = (page) => page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
    async function openConv(d, kind, id) {
        await d.app.view('chats');
        await d.page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]);
        await expect(d.page.locator('#chats-convo-mode')).toBeVisible();
    }
    async function toList(d, filter = 'all') {
        await d.app.view('chats');
        await d.page.evaluate(() => SkateApp.Actions.backToList());
        await d.page.click(`#chat-filters [data-cf="${filter}"]`);
    }
    const listNames = (page) => page.$$eval('#conversation-list .conv-item strong', els => els.map(e => e.textContent.trim()));

    test('Pending: a stranger waits there, rings nothing, shows no photo or live link; accept, delete and block work; old conversations stay put', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal'), D = person('Dee'), E = person('Eve');
        // Ben's phone had a conversation with Cal before v3.46
        const saved = { groups: {}, publicRooms: {}, threadsOwner: B.pk, dmThreads: { [C.pk]: { name: 'Cal', lastReadTs: NOW, messages: [{ id: 'c'.repeat(64), type: 'chat', text: 'old friend', from: 'Cal', mine: false, ts: NOW - 86400000, status: 'sent' }] } } };
        const a = await device(browser, w, A), b = await device(browser, w, B, { chat: saved });
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('hi from a stranger https://example.org/x'); }, B.pk);
        await expect(b.page.locator('#cf-pending')).toBeVisible({ timeout: 15000 });
        await expect(b.page.locator('#cf-pending')).toHaveText('Pending (1)');
        await toList(b, 'all');
        expect(await listNames(b.page)).toContain('Cal');                       // the old conversation stays where it was
        expect(await listNames(b.page)).not.toContain('Ann');                   // the stranger does not
        expect(await b.page.evaluate(() => SkateChat.getState().totalDmUnread)).toBe(0);   // and rings nothing
        await b.page.click('#chat-filters [data-cf="pending"]');
        await expect(b.page.locator('#conversation-list .pending-item')).toHaveCount(1);
        await expect(b.page.locator('#conversation-list .pending-item')).toContainText('1 message');
        // reading it does not accept it; its link is text
        await b.page.locator('#conversation-list .pending-item .conv-info strong').click();
        await expect(b.page.locator('#chat-request-bar')).toBeVisible();
        await expect(b.page.locator('#chat-input-bar')).toBeHidden();
        await expect(b.page.locator('.chat-msg .msg-link')).toHaveCount(0);
        expect(await b.page.evaluate((pk) => SkateChat.isRequest(pk), A.pk)).toBe(true);
        await b.page.click('#btn-req-accept');
        await expect(b.page.locator('#chat-input-bar')).toBeVisible();
        await expect(b.page.locator('.chat-msg .msg-link')).toHaveCount(1);
        await expect(b.page.locator('#cf-pending')).toBeHidden();
        // block: Dee's request goes, and nothing more from her arrives
        const d = await device(browser, w, D);
        await d.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('buy my skates'); }, B.pk);
        await expect(b.page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 15000 });
        await toList(b, 'pending');
        await b.page.locator('#conversation-list .pending-item [data-block]').click();
        await expect(b.page.locator('#sc-confirm-title')).toHaveText('Block Dee?');     // v4.0: the chat's own question sheet (it was the browser's)
        await b.page.click('#sc-confirm-ok');
        await expect(b.page.locator('#cf-pending')).toBeHidden();
        await d.page.evaluate(() => SkateChat.sendDm('buy them now'));
        await b.page.waitForTimeout(2500);
        expect(await b.page.evaluate((pk) => !!SkateChat.getState().dmThreads[pk], D.pk)).toBe(false);
        // delete: Eve's request goes, but she is not blocked: a new message brings it back
        const e = await device(browser, w, E);
        await e.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('hey'); }, B.pk);
        await expect(b.page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 15000 });
        await toList(b, 'pending');
        // v4.0: gone at once, with Undo for five seconds; the chat is told when that notice ends
        await b.page.locator('#conversation-list .pending-item [data-req-no]').click();
        await expect(b.page.locator('#cf-pending')).toBeHidden();
        await expect(b.page.locator('#sc-toasts .sc-toast')).toHaveText('Request deletedUndo');
        expect(await b.page.evaluate(() => SkateChat.getRequests().count)).toBe(1);
        await b.page.evaluate(() => SealedChat.kit.flushUndo());      // (as when the five seconds are up)
        expect(await b.page.evaluate(() => SkateChat.getRequests().count)).toBe(0);
        await e.page.evaluate(() => SkateChat.sendDm('hey again'));
        await expect(b.page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 15000 });
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('Invites: picked from people seen in General, waiting in Pending, opening the history; Allow DMs off gets none; no invites into the default rooms', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal');
        const a = await device(browser, w, A), b = await device(browser, w, B), c = await device(browser, w, C, { settings: { dmsAllowed: false } });
        const gen = await generalId(a.page);
        for (const x of [b, c]) await x.page.evaluate((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('hello everyone'); }, gen);
        await expect.poll(() => a.page.evaluate((g) => Object.keys(SkateChat.getState().groups[g].roster || {}).length, gen), { timeout: 15000 }).toBeGreaterThanOrEqual(3);
        const { groupId } = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Friday crew' }));
        await a.page.evaluate((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('rink at 7'); }, groupId);
        // through the group menu
        await openConv(a, 'group', groupId);
        await a.page.click('#btn-chat-menu');
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Invite people' }).click();
        await expect(a.page.locator('#invite-pick-modal')).toBeVisible();
        await expect(a.page.locator('#invite-pick-list .invite-pick-row')).toHaveCount(2);
        await expect(a.page.locator('#invite-pick-list')).toContainText('General Chat');
        await a.page.locator('#invite-pick-list input[type=checkbox]').nth(0).check();
        await a.page.locator('#invite-pick-list input[type=checkbox]').nth(1).check();
        await expect(a.page.locator('#btn-invite-send')).toHaveText('Send 2 invites');
        await a.page.click('#btn-invite-send');
        await expect(a.page.locator('.toast')).toContainText('Invites sent (2)', { timeout: 20000 });
        // Ben: an invite card in Pending; joining opens the group with what it said before
        await expect(b.page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 15000 });
        await toList(b, 'pending');
        await expect(b.page.locator('#conversation-list .pending-item')).toContainText('Friday crew');
        await expect(b.page.locator('#conversation-list .pending-item')).toContainText('Invite from Ann');
        await b.page.locator('[data-invite-join]').click();
        await expect.poll(() => b.page.evaluate((g) => (SkateChat.getState().groups[g]?.messages || []).map(m => m.text), groupId), { timeout: 20000 }).toEqual(expect.arrayContaining(['rink at 7']));
        // Cal switched off private messages: nothing waits for him
        await c.page.waitForTimeout(2000);
        expect(await c.page.evaluate(() => SkateChat.getRequests().count)).toBe(0);
        // a forged invite into General (a default room) is not an invite
        inject(w, S.dm(A.sk, A.pk, B.pk, { type: 'react', e: 'invite', invite: 1, to: '', fromName: 'Ann', g: { secret: GENERAL_SECRET, name: 'General Chat' } }, { peerOnly: true }));
        // a second invite, declined
        const second = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Sunday crew' }));
        await a.page.evaluate(([g, pk]) => SkateChat.sendInvites(g, [pk]), [second.groupId, B.pk]);
        await expect(b.page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 15000 });
        await toList(b, 'pending');
        await expect(b.page.locator('#conversation-list .pending-item')).toHaveCount(1);       // Sunday crew only: the General one was dropped
        await expect(b.page.locator('#conversation-list .pending-item')).toContainText('Sunday crew');
        await b.page.locator('[data-invite-no]').click();
        await expect(b.page.locator('#cf-pending')).toBeHidden();
        await expect(b.page.locator('#sc-toasts .sc-toast')).toHaveText('Invite declinedUndo');   // v4.0: at once, with Undo
        await b.page.evaluate(() => SealedChat.kit.flushUndo());
        expect(await b.page.evaluate(() => SkateChat.getRequests().count)).toBe(0);
        expect(await b.page.evaluate((g) => !!SkateChat.getState().groups[g], second.groupId)).toBe(false);
        await a.app.noErrors(); await b.app.noErrors(); await c.app.noErrors();
    });

    test('Public groups: listed in New for anyone, joinable, with the unmoderated notice; hide and unlist work; forged, unmined and foreign unlistings change nothing', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal'), X = person('Xan');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await a.app.view('chats');
        await a.page.click('#btn-discover');
        await a.page.click('#group-vis [data-gvis="public"]');
        await expect(a.page.locator('#group-password-input')).toBeHidden();
        await expect(a.page.locator('#group-vis [data-gvis="public"]')).toContainText('Nobody moderates it');
        await a.page.fill('#group-name-input', 'Open skate crew');
        await a.page.click('#btn-create-group');
        await expect(a.page.locator('#chat-title')).toContainText('Open skate crew', { timeout: 20000 });
        await expect(a.page.locator('#chat-privacy-hint')).toContainText('Nobody moderates it');
        // the listing's 20 bits of work run in the background (slow with 16 browsers at once on the test machine)
        await expect.poll(() => w.events(OWN).filter(e => e.kind === 30142).length, { timeout: 100000 }).toBe(1);
        const listing = w.events(OWN).find(e => e.kind === 30142);
        expect(listing.pubkey).not.toBe(A.pk);                                  // listed under a key nobody can tie to Ann
        const gid = listing.tags.find(t => t[0] === 'd')[1];
        await a.page.evaluate((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('all welcome'); }, gid);
        // the noise: a listing whose secret does not match, one without work, and someone else "unlisting" Ann's group
        const wrongSecret = crypto.randomBytes(32).toString('hex');
        w.inject(mined({ kind: 30142, created_at: NOW_S, tags: [['d', 'abcdefabcdef'], ['t', 'toronto-skating-group']], content: JSON.stringify({ v: 1, name: 'Fake', secret: wrongSecret }) }, X.sk, 20), ['wss://nos.lol']);
        const lazy = crypto.randomBytes(32).toString('hex');
        const lazyGid = await a.page.evaluate((x) => SkateChat.Crypto.deriveGroupId(x), lazy);
        w.inject(N.finalizeEvent({ kind: 30142, created_at: NOW_S, tags: [['d', lazyGid], ['t', 'toronto-skating-group']], content: JSON.stringify({ v: 1, name: 'No work', secret: lazy }) }, X.sk), ['wss://nos.lol']);
        w.inject(mined({ kind: 30142, created_at: NOW_S + 60, tags: [['d', gid], ['t', 'toronto-skating-group']], content: '' }, X.sk, 20), ['wss://nos.lol']);
        // Ben finds it in New and joins
        await b.app.view('chats');
        await b.page.click('#btn-discover');
        await b.page.click('[data-fold="find"]');
        await expect(b.page.locator('#discover-public .public-group-card')).toHaveCount(1, { timeout: 20000 });
        await expect(b.page.locator('#discover-public')).toContainText('Open skate crew');
        await expect(b.page.locator('#discover-public')).toContainText('not moderated');
        await b.page.locator('[data-list-join]').click();
        await expect(b.page.locator('#chat-title')).toContainText('Open skate crew');
        await expect.poll(() => b.page.evaluate((g) => (SkateChat.getState().groups[g]?.messages || []).map(m => m.text), gid), { timeout: 20000 }).toEqual(expect.arrayContaining(['all welcome']));
        // Cal hides it on his device
        const c = await device(browser, w, C);
        await c.app.view('chats');
        await c.page.click('#btn-discover');
        await c.page.click('[data-fold="find"]');
        await expect(c.page.locator('#discover-public .public-group-card')).toHaveCount(1, { timeout: 20000 });
        await c.page.locator('[data-list-hide]').click();
        await expect(c.page.locator('#discover-public .public-group-card')).toHaveCount(0);
        expect(await c.page.evaluate(async () => (await SkateChat.fetchListings()).length)).toBe(0);
        // Ann takes it off the list: a newcomer no longer finds it; Ben stays in
        await openConv(a, 'group', gid);
        await a.page.click('#btn-chat-menu');
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Take off the public list' }).click();
        await a.page.click('#sc-confirm-ok');                                    // v4.0: the chat's own question sheet
        await expect(a.page.locator('.toast')).toContainText('Taken off the public list', { timeout: 100000 });
        const D = person('Dee');
        const d = await device(browser, w, D);
        expect(await d.page.evaluate(async () => (await SkateChat.fetchListings()).length)).toBe(0);
        expect(await b.page.evaluate((g) => !!SkateChat.getState().groups[g], gid)).toBe(true);
        await a.app.noErrors(); await b.app.noErrors(); await c.app.noErrors(); await d.app.noErrors();
    });

    test('Photos in a custom group arrive whole; the default rooms have no camera, and a photo pushed into one is dropped', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const { groupId, invite } = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Photo crew' }));
        await b.page.evaluate(async (url) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(url).hash)); }, invite.url);
        await openConv(a, 'group', groupId);
        await a.page.click('#btn-chat-plus');                    // v4.0: Photo is one of the things "+" offers
        await expect(a.page.locator('#btn-chat-photo')).toBeVisible();
        const png = require('./trust-tools').jpeg(640, 480, { more: 30000 });   // (v4.0: a real picture's first bytes, then anything: the chat reads a photo's size from them)
        expect(await a.page.evaluate(([g, d]) => SkateChat.sendGroupImage(g, 'data:image/jpeg;base64,' + d), [groupId, png])).toBe(true);
        await expect.poll(() => b.page.evaluate((g) => (SkateChat.getState().groups[g]?.messages || []).filter(m => m.type === 'image').map(m => m.data?.src?.length || 0), groupId), { timeout: 20000 }).toEqual([('data:image/jpeg;base64,' + png).length]);
        const gen = await generalId(a.page);
        await openConv(a, 'group', gen);
        await a.page.click('#btn-chat-plus');
        await expect(a.page.locator('#btn-chat-poll')).toBeVisible();
        await expect(a.page.locator('#btn-chat-photo')).toBeHidden();
        // someone crafts photo parts for General anyway: every app drops them
        const sk = N.utils.hexToBytes(GENERAL_SECRET);
        const pack = S.group(A.sk, A.pk, gen, N.nip44.getConversationKey(sk, N.getPublicKey(sk)), { type: 'react', e: 'attach', attach: 1, to: '', id: 'abcdef1234567890', part: 0, of: 1, mime: 'image/jpeg', data: 'AAAA', from: 'Ann' }, { p: S.BULK });
        inject(w, pack);
        await b.page.evaluate((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('marker'); }, gen);
        await expect.poll(() => a.page.evaluate((g) => SkateChat.getState().groups[g].messages.map(m => m.text), gen), { timeout: 15000 }).toEqual(expect.arrayContaining(['marker']));
        expect(await a.page.evaluate((g) => SkateChat.getState().groups[g].messages.filter(m => m.type === 'image').length, gen)).toBe(0);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('Disappearing messages: one timer for both, the relays told, the messages gone after; off again keeps them', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('hi'); }, B.pk);
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.getState().dmThreads[pk]?.messages.length || 0, A.pk), { timeout: 15000 }).toBe(1);
        await b.page.evaluate((pk) => SkateChat.acceptRequest(pk), A.pk);
        // Ann sets an hour through the conversation menu
        await openConv(a, 'dm', B.pk);
        await a.page.click('#btn-chat-menu');
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Disappearing messages' }).click();
        await a.page.locator('#sc-popover .popover-item', { hasText: 'After 1 hour' }).click();
        await expect(a.page.locator('#chat-status-text')).toHaveText('Private · messages last 1 hour', { timeout: 15000 });   // (v4.0: the one plain line under the name)
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.ttlOf('dm', pk), A.pk), { timeout: 15000 }).toBe(3600);
        expect(await b.page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.some(m => m.system && /disappear after 1 hour/.test(m.text)), A.pk)).toBe(true);
        const before = w.events(OWN).length;
        await a.page.evaluate(() => SkateChat.sendDm('gone soon'));
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.map(m => m.text), A.pk), { timeout: 15000 }).toEqual(expect.arrayContaining(['gone soon']));
        const fresh = w.events(OWN).slice(before).filter(e => e.kind === 1059);
        expect(fresh.length).toBeGreaterThanOrEqual(2);
        for (const ev of fresh) {
            const exp = Number((ev.tags.find(t => t[0] === 'expiration') || [])[1]);
            // (v4.3: on a grid of a quarter of an hour and a few steps late, never the very end: that would say when it was written)
            expect([exp % 900, exp >= NOW_S + 3600, exp <= NOW_S + 3600 + 2700]).toEqual([0, true, true]);
        }
        // two hours on: gone from both devices
        for (const p of [a.page, b.page]) { await p.clock.setFixedTime(new Date(NOW + 2 * 3600 * 1000)); await p.evaluate(() => SkateChat._purge()); }
        expect(await a.page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.map(m => m.text), B.pk)).not.toContain('gone soon');
        expect(await b.page.evaluate((pk) => SkateChat.getState().dmThreads[pk].messages.map(m => m.text), A.pk)).not.toContain('gone soon');
        // Ben turns it off; later messages stay and carry no end
        expect(await b.page.evaluate((pk) => SkateChat.setDisappearing('dm', pk, 0), A.pk)).toBe(true);
        await expect.poll(() => a.page.evaluate((pk) => SkateChat.ttlOf('dm', pk), B.pk), { timeout: 15000 }).toBe(0);
        const before2 = w.events(OWN).length;
        await a.page.evaluate(() => SkateChat.sendDm('kept'));
        await expect.poll(() => w.events(OWN).length, { timeout: 15000 }).toBeGreaterThan(before2);
        for (const ev of w.events(OWN).slice(before2)) expect(ev.tags.some(t => t[0] === 'expiration')).toBe(false);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('Previews off: a notification says only that a message came; a request rings nothing at all', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal');
        const a = await device(browser, w, A), b = await device(browser, w, B, { settings: { notifyDesktop: true, notifyPreview: false } });
        await b.page.evaluate(() => {
            window.__notes = [];
            window.Notification = class { constructor(t, o) { window.__notes.push({ t, b: o && o.body }); } close() {} };
            window.Notification.permission = 'granted';
            Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
        });
        await b.page.evaluate((pk) => SkateChat.startDm(pk, 'Ann'), A.pk);          // Ben knows Ann: an accepted conversation
        await b.page.clock.setFixedTime(new Date(NOW + 60000));
        await a.page.clock.setFixedTime(new Date(NOW + 60000));
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('secret plans'); }, B.pk);
        await expect.poll(() => b.page.evaluate(() => window.__notes), { timeout: 15000 }).toEqual([{ t: 'Toronto Skating', b: 'New message' }]);
        const c = await device(browser, w, C);
        await c.page.clock.setFixedTime(new Date(NOW + 60000));
        await c.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('a stranger'); }, B.pk);
        await expect.poll(() => b.page.evaluate(() => SkateChat.getRequests().count), { timeout: 15000 }).toBe(1);
        expect(await b.page.evaluate(() => window.__notes.length)).toBe(1);
    });

    test('Layout: All and Free are centred in their halves on a phone and a computer; the New button reads in dark mode', async ({ browser }) => {
        const w = world();
        const A = person('Ann');
        for (const viewport of [{ width: 375, height: 760 }, { width: 1280, height: 800 }]) {
            const d = await device(browser, w, A, { viewport, theme: 'dark' });
            const off = await d.page.evaluate(() => {
                const sw = document.querySelector('.top-bar .fswitch').getBoundingClientRect();
                return [...document.querySelectorAll('.top-bar .fswitch .fswitch-opt')].map((o, i) => {
                    const r = o.getBoundingClientRect();
                    const half = sw.left + (i === 0 ? sw.width / 4 : sw.width * 3 / 4);
                    return Math.abs((r.left + r.width / 2) - half) + Math.abs((r.top + r.height / 2) - (sw.top + sw.height / 2));
                });
            });
            expect(off.length).toBe(2);
            for (const o of off) expect(o).toBeLessThan(2.5);
            await d.app.view('chats');
            const contrast = await d.page.evaluate(() => {
                const b = document.getElementById('btn-discover'), cs = getComputedStyle(b);
                const rgb = (s) => s.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
                const lum = (c) => { const [r, g, bl] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
                const L1 = lum(rgb(cs.color)), L2 = lum(rgb(cs.backgroundColor));
                return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
            });
            expect(contrast).toBeGreaterThan(4.5);
            await d.context.close();
            contexts.splice(contexts.indexOf(d.context), 1);
        }
    });
});
