// v3.32: a DM count while the Chats section is off (projects/js/dmpeek.js, app.js dmPeekRun).
// What must hold: a device with a chat key and Allow DMs on asks the site's OWN relay one read-only question and
// shows the count the chat itself would show; a device without a key, or with Allow DMs off, asks nothing at all;
// nothing is ever published by the check; and no other relay is contacted until the person switches Chats on.
const fs = require('fs');
const path = require('path');
const { test, expect, NOW_ISO } = require('./fixtures');

const N = new Function(fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'js', 'nostr.bundle.js'), 'utf8') + '\n; return NostrTools;')();
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it
const RELAY = 'wss://skate-relay.ronishbhatt.com';
const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = () => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk) }; };
const me = person(), ann = person(), bob = person(), carl = person(), dev = person();
/** A DM of this app: kind 4, NIP-44 JSON, from `who` to me, `ago` seconds before the test world's now. */
const dm = (who, payload, ago) => N.finalizeEvent({
    kind: 4, created_at: NOW_S - ago, tags: [['p', me.pk]],
    content: N.nip44.encrypt(JSON.stringify(payload), N.nip44.getConversationKey(who.sk, me.pk))
}, who.sk);

/** The site's relay and every other relay, as the page sees them. Registered after the suite's own mock, so these answer. */
async function relays(context, events, { down = false } = {}) {
    const world = { own: 0, others: 0, reqs: [], published: [] };
    await context.routeWebSocket(/^wss:\/\//, (ws) => {
        world.others++;
        ws.onMessage((raw) => { let m; try { m = JSON.parse(raw); } catch { return; } if (m[0] === 'REQ') ws.send(JSON.stringify(['EOSE', m[1]])); else if (m[0] === 'EVENT') ws.send(JSON.stringify(['OK', m[1].id, true, ''])); });
    });
    await context.routeWebSocket(RELAY, (ws) => {
        world.own++;
        if (down) { ws.close(); return; }
        ws.onMessage((raw) => {
            let m;
            try { m = JSON.parse(raw); } catch { return; }
            if (m[0] === 'REQ') {
                world.reqs.push(m.slice(2));
                events.forEach(e => ws.send(JSON.stringify(['EVENT', m[1], e])));
                ws.send(JSON.stringify(['EOSE', m[1]]));
            } else if (m[0] === 'EVENT') { world.published.push(m[1]); ws.send(JSON.stringify(['OK', m[1].id, true, ''])); }
        });
    });
    return world;
}
/** This device has used chat: its key, and optionally what the chat last saved (threads read, people muted). */
async function chatKey(context, { threads = {}, muted = [] } = {}) {
    await context.addInitScript(([id, chat, mutes]) => {
        if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id);
        if (!localStorage.getItem('skate_chat_v8')) localStorage.setItem('skate_chat_v8', chat);
        if (!localStorage.getItem('skate_muted_v1')) localStorage.setItem('skate_muted_v1', mutes);
    }, [JSON.stringify({ sk: hex(me.sk), pk: me.pk, name: 'Tester' }), JSON.stringify({ groups: {}, publicRooms: {}, dmThreads: threads, threadsOwner: me.pk }), JSON.stringify(muted)]);
}
const badge = (page) => page.locator('#more-badge');
async function openMore(page) { if (await page.locator('#more-menu').isHidden()) await page.click('#btn-more'); }

test.describe('a DM count while Chats is off', () => {
    test('the count the chat would show: on the ⋮ button, in its menu, in Settings; one read-only question to our own relay', async ({ page, app, context }) => {
        const first = dm(ann, { type: 'chat', text: 'Skating Friday?', fromName: 'Ann' }, 3600);
        const events = [
            first,
            dm(ann, { type: 'chat', text: 'Bring the kids', fromName: 'Ann' }, 1800),
            dm(ann, { type: 'react', to: 'x', e: '👍', on: 1 }, 1700),                                   // a reaction is not a message
            dm(ann, { type: 'chat', text: 'old news', fromName: 'Ann' }, 9 * 86400),                    // read on this device long ago
            dm(bob, { type: 'attach', id: 'abcdef12', part: 0, of: 2, mime: 'image/jpeg', data: 'AAAA', fromName: 'Bob' }, 900),   // one photo, in two parts
            dm(bob, { type: 'attach', id: 'abcdef12', part: 1, of: 2, mime: 'image/jpeg', data: 'BBBB', fromName: 'Bob' }, 899),
            dm(bob, { type: 'attach', id: 'ffff0000', part: 0, of: 3, mime: 'image/jpeg', data: 'CCCC', fromName: 'Bob' }, 800),   // a photo still missing parts: not a message yet
            dm(carl, { type: 'chat', text: 'hey', fromName: 'Carl' }, 600)                              // muted on this device
        ];
        const world = await relays(context, events);
        await chatKey(context, { threads: { [ann.pk]: { name: 'Ann', messages: [], lastReadTs: (NOW_S - 86400) * 1000 } }, muted: [carl.pk] });
        await app.open();
        await expect(badge(page)).toBeHidden();                                                          // nothing asked yet: the schedule goes first
        // Ann's two. Bob's photo is from someone this device never talked to: it waits in Pending (v3.46) and rings nothing
        await expect(badge(page)).toHaveText('2', { timeout: 12000 });
        await expect(page.locator('#btn-more')).toHaveAttribute('aria-label', /2 new messages$/);
        // one socket, to our relay; one question; nothing published; no other relay touched
        expect(world.own).toBe(1);
        expect(world.others).toBe(0);
        expect(world.published).toEqual([]);
        expect(world.reqs).toHaveLength(1);
        // v3.43: the question names nobody: the shared mailbox of sealed boxes, and old-style DMs by kind alone
        expect(world.reqs[0]).toEqual([
            { kinds: [1059], '#p': [S.MAILBOX], since: NOW_S - 30 * 86400, limit: 500 },
            { kinds: [4], since: NOW_S - 30 * 86400, limit: 500 }
        ]);
        expect(JSON.stringify(world.reqs)).not.toContain(me.pk);
        // the count sits where there is room for it: over the ⋮, not across the title or the switch beside it
        const fit = await page.evaluate(() => { const b = document.getElementById('more-badge').getBoundingClientRect(), k = document.getElementById('btn-more').getBoundingClientRect(); return b.width >= 14 && b.right <= window.innerWidth && b.left >= k.left && b.top >= 0; });
        expect(fit).toBe(true);

        await openMore(page);
        const line = page.locator('#btn-dms');
        await expect(line).toBeVisible();
        await expect(line).toContainText('Chats');
        await expect(page.locator('#dms-badge')).toHaveText('2 new');
        await expect(page.locator('#feedback-badge')).toBeHidden();                                     // none of these is from the dev
        await page.click('#btn-settings');
        await expect(page.locator('#settings-sections button[data-vis="showChats"]')).toHaveText('Chats (2)');
        await expect(page.locator('#settings-modal')).toContainText('with one exception: if you have used chat on this device and Allow DMs is on');
        await page.keyboard.press('Escape');

        // the line switches Chats on and opens them; from here the chat counts for itself, and it agrees
        await openMore(page);
        await line.click();
        await expect.poll(() => page.evaluate(() => SkateSettings.get('showChats'))).toBe(true);
        // one sender (Bob waits in Pending): the line opens Ann's conversation itself, which reads it
        await expect(page.locator('#chat-title')).toContainText('Ann', { timeout: 15000 });
        await expect(page.locator('#chats-badge')).toBeHidden();
        expect(await page.evaluate(() => SkateChat.getRequests().dms.length)).toBe(1);
        await expect(badge(page)).toBeHidden();                                                          // the Chats tab carries it now
        if (await page.locator('.top-bar').isHidden()) await page.click('#btn-back');                    // (v4.0: on a phone the open conversation has the whole screen: its back arrow leads out to the page's own bar)
        await openMore(page);
        await expect(line).toBeHidden();
        await app.noErrors();
    });

    test('a reply from the dev to feedback shows on the Feedback line', async ({ page, app, context }) => {
        const world = await relays(context, [dm(dev, { type: 'chat', text: 'Fixed, thanks!', fromName: 'The dev' }, 500)]);
        await chatKey(context);
        await app.open();
        await page.evaluate((pk) => { SkateConfig.devPubkey = pk; }, dev.pk);                           // the dev inbox key of this test world
        await expect(badge(page)).toHaveText('1', { timeout: 12000 });
        await openMore(page);
        await expect(page.locator('#feedback-badge')).toHaveText('1');
        await expect(page.locator('#feedback-badge')).toBeVisible();
        await expect(page.locator('#btn-dms')).toBeHidden();                                            // it is not a chat with someone: Feedback is where it opens
        expect(world.published).toEqual([]);
        await app.noErrors();
    });

    test('everything already read on this device: no badge, and the photo-decoding library is not even fetched', async ({ page, app, context }) => {
        const world = await relays(context, [dm(ann, { type: 'chat', text: 'seen it', fromName: 'Ann' }, 7200)]);
        await chatKey(context, { threads: { [ann.pk]: { name: 'Ann', messages: [], lastReadTs: (NOW_S - 60) * 1000 } } });
        await app.open();
        await expect.poll(() => world.reqs.length, { timeout: 12000 }).toBe(1);
        await page.waitForTimeout(800);
        await expect(badge(page)).toBeHidden();
        expect(await page.evaluate(() => typeof window.NostrTools)).toBe('undefined');                  // nothing to decrypt: 250 KB not downloaded
        await app.noErrors();
    });

    test('sealed DMs (v3.43): messages count, a photo counts once, reactions and unsent ones do not, my own copies do not, and nobody is named', async ({ page, app, context }) => {
        const dan = person();
        const seal = (from, to, payload, opts = {}) => S.dm(from.sk, from.pk, to.pk, payload, opts).wraps.map(w => N.finalizeEvent({ ...w.tpl, tags: [...w.tpl.tags, ['nonce', '1', '8']] }, w.sk));
        const at = (ago) => ({ at: NOW_S - ago });
        const annPhoto = S.dm(ann.sk, ann.pk, me.pk, { type: 'attach', id: 'abcdef12', part: 0, of: 1, mime: 'image/jpeg', data: 'AAAA' }, at(500));
        const bobMsg = S.dm(bob.sk, bob.pk, me.pk, { type: 'chat', text: 'oops', fromName: 'Bob' }, at(400));
        const events = [
            ...seal(ann, me, { type: 'chat', text: 'Skating Friday?', fromName: 'Ann' }, at(3600)),
            ...seal(ann, me, { type: 'chat', text: 'Bring the kids', fromName: 'Ann' }, at(1800)),
            ...seal(ann, me, { type: 'react', to: 'x'.repeat(64), e: '👍', on: 1 }, at(1700)),                       // a reaction is not a message
            ...seal(ann, me, { type: 'react', e: 'edit', edit: 1, on: 0, to: 'x'.repeat(64), text: 'new words' }, at(1650)),   // v3.45: nor is an edit
            ...seal(ann, me, { type: 'image', id: 'abcdef12', mid: annPhoto.id, of: 1, mime: 'image/jpeg' }, at(500)),   // a photo: its announcement counts once
            ...bobMsg.wraps.map(w => N.finalizeEvent({ ...w.tpl, tags: [...w.tpl.tags, ['nonce', '1', '8']] }, w.sk)),
            ...seal(bob, me, { type: 'delete', to: bobMsg.id }, at(390)),                                              // and then unsent
            ...seal(me, ann, { type: 'chat', text: 'see you there', fromName: 'Tester' }, at(300)),                     // mine, both copies
            ...seal(carl, dan, { type: 'chat', text: 'not for me', fromName: 'Carl' }, at(200)),                         // someone else's
            ...seal(dan, me, { type: 'legacy', ev: dm(dan, { type: 'chat', text: 'an old one, still unread', fromName: 'Dan' }, 7200) }, at(100)),   // an old DM inside a sealed copy
            dm(ann, { type: 'chat', text: 'old app, new message', fromName: 'Ann' }, 60)                                // an app that has not updated
        ];
        const world = await relays(context, events);
        await chatKey(context, { threads: { [ann.pk]: { name: 'Ann', messages: [], lastReadTs: (NOW_S - 86400) * 1000 } } });
        await app.open();
        // Ann: 2 + the photo + the old-app one; Bob: 0 (unsent); Dan: never talked to on this device, so Pending (v3.46)
        await expect(badge(page)).toHaveText('4', { timeout: 12000 });
        await openMore(page);
        await expect(page.locator('#dms-badge')).toHaveText('4 new');
        expect(world.published).toEqual([]);
        expect(world.reqs).toHaveLength(1);
        expect(JSON.stringify(world.reqs)).not.toContain(me.pk);
        await app.noErrors();
    });

    test.describe('with Allow DMs off', () => {
        test.use({ settings: { dmsAllowed: false } });
        test('nothing is asked: no connection, no badge', async ({ page, app, context }) => {
            const world = await relays(context, [dm(ann, { type: 'chat', text: 'hello?', fromName: 'Ann' }, 600)]);
            await chatKey(context);
            await app.open();
            await page.waitForTimeout(6500);
            expect([world.own, world.others]).toEqual([0, 0]);
            await expect(badge(page)).toBeHidden();
            expect(await page.evaluate(() => typeof window.SkateDmPeek)).toBe('undefined');             // the checking code itself was never fetched
            await app.noErrors();
        });
    });

    test('a device that never used chat (no key): nothing is asked and the code is never fetched', async ({ page, app, context }) => {
        const world = await relays(context, [dm(ann, { type: 'chat', text: 'hello?', fromName: 'Ann' }, 600)]);
        await app.open();
        await page.waitForTimeout(6500);
        expect([world.own, world.others]).toEqual([0, 0]);
        await expect(badge(page)).toBeHidden();
        expect(await page.evaluate(() => [typeof window.SkateDmPeek, !!document.querySelector('script[src*="dmpeek"]')])).toEqual(['undefined', false]);
        await app.noErrors();
    });

    test('the relay cannot be reached: no number rather than a wrong one, and no error', async ({ page, app, context }) => {
        const world = await relays(context, [], { down: true });
        await chatKey(context);
        await app.open();
        await expect.poll(() => world.own, { timeout: 12000 }).toBe(1);
        await page.waitForTimeout(1200);
        await expect(badge(page)).toBeHidden();
        await openMore(page);
        await expect(page.locator('#btn-dms')).toBeHidden();
        await app.noErrors();
    });
});
