// v3.47, between separate browsers on the relay world (relay-world.js): one reply answering several messages
// (picked in the menu, sent once as ids only, quoted from each reader's own copy, so edits show and unsends and
// made-up quotes do not; a photo can be that reply), and removing people from a custom group (only its maker;
// everyone else moves to the new key by themselves, even someone who was away; the removed one is told and hears
// nothing new; a move from anyone else changes nothing; someone the maker's app never saw is told to ask again).
const crypto = require('crypto');
const { test, expect, prepare } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const inject = (w, pack, i = 0) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); };
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test.describe('chat v3.47', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(300000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    async function device(browser, w, who, { settings = {}, chat = null } = {}) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage();
        const app = await prepare(page, context, { settings: { showChats: true, ...settings } });
        await w.attach(context, who.name);
        await context.addInitScript(([id, saved]) => {
            if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id);
            if (saved && !localStorage.getItem('skate_chat_v8')) localStorage.setItem('skate_chat_v8', saved);
        }, [JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }), chat]);
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
        return { context, page, app };
    }
    const generalId = (page) => page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
    async function openConv(d, kind, id) {
        await d.app.view('chats');
        await d.page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]);
        await expect(d.page.locator('#chats-convo-mode')).toBeVisible();
    }
    const texts = (d, g) => d.page.evaluate((id) => (SkateChat.getState().groups[id]?.messages || []).map(m => m.text), g);
    const say = (d, g, t) => d.page.evaluate(([id, x]) => { SkateChat.openConversation('group', id); return SkateChat.sendMessage(x); }, [g, t]);
    const join = (d, url) => d.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, url);

    test('One reply, several messages: picked in the menu, sent once as ids, quoted from each reader\'s own copy; edits show, unsends and made-up quotes do not', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('hello'); }, B.pk);
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.isRequest(pk), A.pk), { timeout: 15000 }).toBe(true);
        await b.page.evaluate((pk) => SkateChat.acceptRequest(pk), A.pk);
        await b.page.evaluate(async (pk) => { SkateChat.startDm(pk, 'Ann'); for (const t of ['one', 'two', 'three']) await SkateChat.sendDm(t); }, A.pk);
        const idOf = (d, pk, t) => d.page.evaluate(([p, x]) => (SkateChat.getState().dmThreads[p]?.messages || []).find(m => m.text === x && !m.localId)?.id || null, [pk, t]);
        await expect.poll(() => idOf(a, B.pk, 'three'), { timeout: 15000 }).toBeTruthy();
        const one = await idOf(a, B.pk, 'one'), two = await idOf(a, B.pk, 'two'), three = await idOf(a, B.pk, 'three');

        await openConv(a, 'dm', B.pk);
        const pick = async (id, item) => {
            await a.page.locator(`.chat-msg[data-mid="${id}"] .bubble`).click();
            await a.page.locator('#sc-popover .popover-item', { hasText: item }).click();
        };
        await pick(one, 'Reply');
        await expect(a.page.locator('#chat-reply-label')).toHaveText('↩ Replying to Ben: one');
        await expect(a.page.locator('#chat-reply-chips')).toBeHidden();
        await pick(two, 'Add to reply');
        await pick(three, 'Add to reply');
        await expect(a.page.locator('#chat-reply-label')).toHaveText('↩ Replying to 3 messages');
        await expect(a.page.locator('#chat-reply-chips .reply-chip')).toHaveCount(3);
        await a.page.locator(`#chat-reply-chips [data-unreply="${three}"]`).click();             // ✕ takes one out
        await expect(a.page.locator('#chat-reply-chips .reply-chip')).toHaveCount(2);
        await a.page.locator(`.chat-msg[data-mid="${two}"] .bubble`).click();                    // the menu on one already in
        await expect(a.page.locator('#sc-popover .popover-item', { hasText: 'Take out of reply' })).toBeVisible();
        await a.page.keyboard.press('Escape');
        await a.page.fill('#chat-input', 'yes to both');
        await a.page.keyboard.press('Enter');
        await expect(a.page.locator('#chat-reply-bar')).toBeHidden();

        // on the wire: ids only; the old field names the first one's author for older apps, and carries no words
        const got = () => b.page.evaluate((pk) => (SkateChat.getState().dmThreads[pk]?.messages || []).find(m => m.text === 'yes to both') || null, A.pk);
        await expect.poll(got, { timeout: 15000 }).toBeTruthy();
        const m = await got();
        expect(m.re).toEqual([one, two]);
        expect(m.replyTo).toEqual({ id: one, from: 'Ben', text: '' });
        await openConv(b, 'dm', A.pk);
        const brefs = b.page.locator('.chat-msg', { hasText: 'yes to both' }).locator('.reply-refs .reply-ref');
        await expect(brefs).toHaveCount(2);
        await expect(brefs.nth(0)).toHaveText('↩ You one');
        await expect(brefs.nth(1)).toHaveText('↩ You two');

        // Ben edits "one" and unsends "two": Ann's quotes follow, and the unsent words are gone from them
        await b.page.evaluate(([pk, id]) => SkateChat.editMessage('dm', pk, id, 'one, edited'), [A.pk, one]);
        await b.page.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [A.pk, two]);
        const arefs = a.page.locator('.chat-msg', { hasText: 'yes to both' }).locator('.reply-refs .reply-ref');
        await expect(arefs.nth(0)).toHaveText('↩ Ben one, edited', { timeout: 15000 });
        await expect(arefs.nth(1)).toHaveText('↩ Message unsent', { timeout: 15000 });
        await arefs.nth(0).click();                                                             // a quote finds its message

        // made up: a quote of a message from another conversation, with words of its own (the old way), shows no words
        const gen = await generalId(a.page);
        await say(a, gen, 'in general');
        const genMsg = () => a.page.evaluate((g) => (SkateChat.getState().groups[g]?.messages || []).find(x => x.text === 'in general' && !x.localId)?.id || null, gen);
        await expect.poll(genMsg, { timeout: 15000 }).toBeTruthy();
        const gmsg = await genMsg();
        await a.page.evaluate(async ([pk, id]) => {
            SkateChat.startDm(pk, 'Ben');
            await SkateChat.sendDm('you said this', { id, from: 'Ben', text: 'I never said this' });
            await SkateChat.sendDm('and this', [id, 'f'.repeat(64)]);
        }, [B.pk, gmsg]);
        const forged = b.page.locator('.chat-msg', { hasText: 'you said this' }).locator('.reply-ref');
        await expect(forged).toHaveText('↩ Earlier message', { timeout: 15000 });
        await expect(b.page.locator('.chat-msg', { hasText: 'and this' }).locator('.reply-ref')).toHaveText(['↩ Earlier message', '↩ Earlier message']);
        await expect(b.page.getByText('I never said this')).toHaveCount(0);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('Remove people: only the maker can; the others move to the new key by themselves, even one who was away; the removed one is told and hears nothing new; a photo answers two messages', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal'), E = person('Eve');
        const a = await device(browser, w, A);
        const { groupId, invite } = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Night crew' }));
        const [base, hash] = invite.url.split('#');
        expect(hash.split('.')).toHaveLength(3);                                                 // the link names who made the group
        const b = await device(browser, w, B), c = await device(browser, w, C), e = await device(browser, w, E);
        await join(b, `${base}#${hash.split('.').slice(0, 2).join('.')}`);                     // a link from before v3.47 (no maker in it)
        await join(c, invite.url);
        await join(e, invite.url);
        // (v4.0: the link names nobody, so who made the group is what its history says once that has been read through, and it goes on record then)
        await expect.poll(() => b.page.evaluate((g) => SkateChat.getState().groups[g].owner || null, groupId), { timeout: 15000 }).toBe(A.pk);
        await expect.poll(() => b.page.evaluate((g) => SkateChat.ownerOf(g), groupId), { timeout: 15000 }).toBe(A.pk);   // from "Ann created the group"
        expect(await c.page.evaluate((g) => SkateChat.getState().groups[g].owner, groupId)).toBe(A.pk);
        await say(b, groupId, 'ben here'); await say(c, groupId, 'cal here'); await say(e, groupId, 'eve here');
        await expect.poll(() => texts(a, groupId), { timeout: 20000 }).toEqual(expect.arrayContaining(['ben here', 'cal here', 'eve here']));

        // a photo answers Ben and Cal at once
        await openConv(a, 'group', groupId);
        const idIn = (d, g, t) => d.page.evaluate(([id, x]) => SkateChat.getState().groups[id].messages.find(m => m.text === x && !m.localId)?.id, [g, t]);
        const benMsg = await idIn(a, groupId, 'ben here'), calMsg = await idIn(a, groupId, 'cal here');
        await a.page.locator(`.chat-msg[data-mid="${benMsg}"] .bubble`).click();
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Reply' }).click();
        await a.page.locator(`.chat-msg[data-mid="${calMsg}"] .bubble`).click();
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Add to reply' }).click();
        await a.page.setInputFiles('#chat-photo-file', { name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1PX, 'base64') });
        // v4.0: the photo waits above the box, the reply still over it; Send sends it as the answer
        await expect(a.page.locator('#chat-staged img')).toBeVisible({ timeout: 15000 });
        await expect(a.page.locator('#chat-reply-bar')).toBeVisible();
        await a.page.click('#btn-send');
        await expect(a.page.locator('#chat-reply-bar')).toBeHidden();
        await expect.poll(() => b.page.evaluate((g) => (SkateChat.getState().groups[g]?.messages || []).filter(m => m.type === 'image').map(m => m.re || null), groupId), { timeout: 20000 }).toEqual([[benMsg, calMsg]]);

        // only the maker gets Remove people
        await openConv(b, 'group', groupId);
        await b.page.click('#btn-chat-menu');
        await expect(b.page.locator('#sc-popover .popover-item', { hasText: 'Invite people' })).toBeVisible();
        await expect(b.page.locator('#sc-popover .popover-item', { hasText: 'Remove people' })).toHaveCount(0);
        await b.page.keyboard.press('Escape');

        // Eve's phone is off for a while (what it knew stays on it)
        const eveSaved = await e.page.evaluate(() => localStorage.getItem('skate_chat_v8'));
        await e.context.close(); contexts.splice(contexts.indexOf(e.context), 1);

        await openConv(a, 'group', groupId);
        await a.page.click('#btn-chat-menu');
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Remove people' }).click();
        await expect(a.page.locator('#invite-pick-title')).toHaveText('Remove people');
        await expect(a.page.locator('#invite-pick-list .invite-pick-row')).toHaveCount(3);      // Ben, Cal and Eve
        await a.page.locator('#invite-pick-list .invite-pick-row', { hasText: 'Cal' }).locator('input').check();
        await expect(a.page.locator('#btn-invite-send')).toHaveText('Remove 1');
        await a.page.click('#btn-invite-send');
        await expect(a.page.locator('#sc-confirm-title')).toHaveText('Remove Cal?');             // v4.0: the chat's own question sheet, over the list of people
        await a.page.click('#sc-confirm-ok');
        await expect(a.page.locator('#invite-pick-modal')).toBeHidden({ timeout: 15000 });
        const ids = await a.page.evaluate(() => Object.keys(SkateChat.getState().privateGroups));
        expect(ids).not.toContain(groupId);
        expect(ids).toHaveLength(1);
        const newId = ids[0];
        expect(await texts(a, newId)).toEqual(expect.arrayContaining(['ben here', 'You removed Cal']));
        expect(await a.page.evaluate((g) => SkateChat.getState().groups[g].name, newId)).toBe('Night crew');

        // Ben moves by himself and keeps the history
        await expect.poll(() => b.page.evaluate((g) => !!SkateChat.getState().privateGroups[g], newId), { timeout: 20000 }).toBe(true);
        expect(await b.page.evaluate((g) => !!SkateChat.getState().privateGroups[g], groupId)).toBe(false);
        expect(await texts(b, newId)).toEqual(expect.arrayContaining(['ben here', 'cal here', 'Ann removed Cal']));

        // Cal is told, and the group goes quiet for him
        await expect.poll(() => c.page.evaluate((g) => SkateChat.getState().groups[g]?.closed || null, groupId), { timeout: 20000 }).toBe('removed');
        await openConv(c, 'group', groupId);
        await expect(c.page.locator('#chat-closed-bar')).toBeVisible();
        await expect(c.page.locator('#chat-closed-text')).toContainText('Ann removed you from this group');
        await expect(c.page.locator('#chat-input-bar')).toBeHidden();

        // Ann and Ben talk on the new key; Cal hears nothing of it
        await say(a, newId, 'just us now');
        await expect.poll(() => texts(b, newId), { timeout: 15000 }).toEqual(expect.arrayContaining(['just us now']));
        await c.page.waitForTimeout(2000);
        expect(JSON.stringify(await c.page.evaluate(() => SkateChat.getState().groups))).not.toContain('just us now');

        // Eve comes back: her app reads what it missed and moves by itself
        const e2 = await device(browser, w, E, { chat: eveSaved });
        await expect.poll(() => e2.page.evaluate((g) => !!SkateChat.getState().privateGroups[g], newId), { timeout: 25000 }).toBe(true);
        await expect.poll(() => texts(e2, newId), { timeout: 15000 }).toEqual(expect.arrayContaining(['just us now', 'Ann removed Cal']));

        // Cal deletes the closed chat; nothing is sent for it
        await c.page.click('#btn-closed-delete');
        await c.page.click('#sc-confirm-ok');
        expect(await c.page.evaluate((g) => !!SkateChat.getState().groups[g], groupId)).toBe(false);
        for (const d of [a, b, c, e2]) await d.app.noErrors();
    });

    test('A move from anyone but the maker changes nothing; someone the maker\'s app never saw is told to ask for a new invite; public groups have no Remove', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), D = person('Dee'), X = person('Xan');
        const a = await device(browser, w, A), d = await device(browser, w, D);
        const { groupId, invite } = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Quiet crew' }));
        await join(d, invite.url);
        const secret = await a.page.evaluate((g) => SkateChat.getState().groups[g].secret, groupId);
        // Dee forges a move that removes Ann and hands a new key to herself
        const fake = crypto.randomBytes(32).toString('hex');
        const payload = { type: 'react', e: 'move', to: '', move: 1, gid: 'abcdefabcdef', keys: [[D.pk.slice(0, 16), N.nip44.encrypt(fake, N.nip44.getConversationKey(D.sk, D.pk))]], rm: [A.pk], from: 'Dee' };
        inject(w, S.group(D.sk, D.pk, groupId, groupKey(secret), payload, {}));
        await say(d, groupId, 'marker');
        await expect.poll(() => texts(a, groupId), { timeout: 15000 }).toEqual(expect.arrayContaining(['marker']));
        await a.page.waitForTimeout(1500);
        expect(await a.page.evaluate((g) => { const x = SkateChat.getState().groups[g]; return [!!x, x?.closed || null]; }, groupId)).toEqual([true, null]);

        // Ann's app has lost track of Dee (as if she never wrote and her join line had scrolled away)
        await a.page.evaluate(([g, pk]) => { const x = SkateChat.getState().groups[g]; delete x.roster[pk]; x.messages = x.messages.filter(m => m.fromPubkey !== pk); }, [groupId, D.pk]);
        expect(await a.page.evaluate((g) => SkateChat.groupMembers(g).length, groupId)).toBe(0);
        const r = await a.page.evaluate(([g, pk]) => SkateChat.removeMembers(g, [pk]), [groupId, X.pk]);   // Xan, who had the link
        expect(r.moved).toBe(0);
        await expect.poll(() => d.page.evaluate((g) => SkateChat.getState().groups[g]?.closed || null, groupId), { timeout: 15000 }).toBe('moved');
        await openConv(d, 'group', groupId);
        await expect(d.page.locator('#chat-closed-text')).toContainText('Ask Ann to invite you again');

        // a public group: anyone can join from the list, so nobody can be kept out
        const other = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Open crew' }));
        expect(await a.page.evaluate((g) => SkateChat.canRemove(g), other.groupId)).toBe(true);
        await a.page.evaluate((g) => { SkateChat.getState().groups[g].listed = true; }, other.groupId);
        expect(await a.page.evaluate((g) => SkateChat.canRemove(g), other.groupId)).toBe(false);
        await expect(a.page.evaluate((g) => SkateChat.removeMembers(g, ['b'.repeat(64)]), other.groupId)).rejects.toThrow(/public group/);
        await a.app.noErrors(); await d.app.noErrors();
    });

    test('A move cannot name a group I am already in: that group stays exactly as it is (no new maker, no history poured in)', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), D = person('Dee');
        const a = await device(browser, w, A), d = await device(browser, w, D);
        const g1 = await a.page.evaluate(() => SkateChat.createGroup({ name: 'Ann crew' }));
        await join(d, g1.invite.url);
        const g2 = await d.page.evaluate(() => SkateChat.createGroup({ name: 'Dee crew' }));
        await join(a, g2.invite.url);
        const s1 = await a.page.evaluate((g) => SkateChat.getState().groups[g].secret, g1.groupId);
        const s2 = await a.page.evaluate((g) => SkateChat.getState().groups[g].secret, g2.groupId);
        expect(await d.page.evaluate((g) => SkateChat.ownerOf(g), g1.groupId)).toBe(A.pk);
        // onto General (its key is public) or onto itself: nothing happens
        const gen = await generalId(d.page);
        const GENERAL = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
        inject(w, S.group(A.sk, A.pk, g1.groupId, groupKey(s1), { type: 'react', e: 'move', to: '', move: 1, gid: gen, keys: [[D.pk.slice(0, 16), N.nip44.encrypt(GENERAL, N.nip44.getConversationKey(A.sk, D.pk))]], rm: ['c'.repeat(64)], from: 'Ann' }, {}));
        inject(w, S.group(A.sk, A.pk, g1.groupId, groupKey(s1), { type: 'react', e: 'move', to: '', move: 1, gid: g1.groupId, keys: [[D.pk.slice(0, 16), N.nip44.encrypt(s1, N.nip44.getConversationKey(A.sk, D.pk))]], rm: ['c'.repeat(64)], from: 'Ann' }, {}));
        await say(a, g1.groupId, 'after the fakes');
        await expect.poll(() => texts(d, g1.groupId), { timeout: 15000 }).toEqual(expect.arrayContaining(['after the fakes']));
        await d.page.waitForTimeout(1000);
        expect(await d.page.evaluate(([g, r]) => { const s = SkateChat.getState(); return [!!s.privateGroups[g], !!s.privateGroups[r], !!s.publicRooms[r]]; }, [g1.groupId, gen])).toEqual([true, false, true]);
        // Ann made the first group and is in Dee's: she "moves" her group onto Dee's
        const payload = { type: 'react', e: 'move', to: '', move: 1, gid: g2.groupId, keys: [[D.pk.slice(0, 16), N.nip44.encrypt(s2, N.nip44.getConversationKey(A.sk, D.pk))]], rm: ['c'.repeat(64)], from: 'Ann' };
        inject(w, S.group(A.sk, A.pk, g1.groupId, groupKey(s1), payload, {}));
        await expect.poll(() => d.page.evaluate((g) => !!SkateChat.getState().privateGroups[g], g1.groupId), { timeout: 15000 }).toBe(false);   // her own group is retired
        const g2now = await d.page.evaluate((g) => { const x = SkateChat.getState().groups[g]; return { owner: x.owner, name: x.name, lines: x.messages.filter(m => m.system).map(m => m.text).join('|') }; }, g2.groupId);
        expect(g2now.owner).toBe(D.pk);
        expect(g2now.name).toBe('Dee crew');
        expect(g2now.lines).not.toContain('removed');
        expect(await d.page.evaluate((g) => SkateChat.canRemove(g), g2.groupId)).toBe(true);
        await a.app.noErrors(); await d.app.noErrors();
    });

    test('The maker\'s other device follows the move too (the new key is sealed to the maker\'s own key as well)', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const laptop = await device(browser, w, A), phone = await device(browser, w, A), b = await device(browser, w, B);
        const { groupId, invite } = await laptop.page.evaluate(() => SkateChat.createGroup({ name: 'Two screens' }));
        await join(phone, invite.url);
        await join(b, invite.url);
        await say(b, groupId, 'ben here');
        await expect.poll(() => texts(laptop, groupId), { timeout: 15000 }).toEqual(expect.arrayContaining(['ben here']));
        const r = await laptop.page.evaluate(([g, pk]) => SkateChat.removeMembers(g, [pk]), [groupId, B.pk]);
        expect(r.moved).toBe(0);
        await expect.poll(() => phone.page.evaluate((g) => !!SkateChat.getState().privateGroups[g], r.groupId), { timeout: 20000 }).toBe(true);
        expect(await phone.page.evaluate((g) => !!SkateChat.getState().privateGroups[g], groupId)).toBe(false);
        expect(await texts(phone, r.groupId)).toEqual(expect.arrayContaining(['You removed Ben']));
        expect(await phone.page.evaluate((g) => SkateChat.canRemove(g), r.groupId)).toBe(true);
        await expect.poll(() => b.page.evaluate((g) => SkateChat.getState().groups[g]?.closed || null, groupId), { timeout: 15000 }).toBe('removed');
        await say(phone, r.groupId, 'from the phone');
        await expect.poll(() => texts(laptop, r.groupId), { timeout: 15000 }).toEqual(expect.arrayContaining(['from the phone']));
        for (const d of [laptop, phone, b]) await d.app.noErrors();
    });

    test('A photo going out does not remake the thread: the photos already there keep their elements, and the new one keeps its own from ⏳ to ✓ (no flicker)', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.sendDm('hi'); }, B.pk);
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.isRequest(pk), A.pk), { timeout: 15000 }).toBe(true);
        await b.page.evaluate((pk) => SkateChat.acceptRequest(pk), A.pk);
        await openConv(a, 'dm', B.pk);
        const sendPhoto = () => a.page.evaluate(async () => {
            const c = document.createElement('canvas'); c.width = 1100; c.height = 800;
            const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 1100, 800); gr.addColorStop(0, '#2a6'); gr.addColorStop(1, '#a3f');
            g.fillStyle = gr; g.fillRect(0, 0, 1100, 800);
            for (let i = 0; i < 9000; i++) { g.fillStyle = `hsl(${i % 360},60%,${30 + (i % 40)}%)`; g.fillRect((i * 37) % 1100, (i * 53) % 800, 6, 6); }
            const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
            const dt = new DataTransfer(); dt.items.add(new File([blob], 'x.jpg', { type: 'image/jpeg' }));
            const input = document.getElementById('chat-photo-file'); input.files = dt.files; input.dispatchEvent(new Event('change'));
        }).then(async () => { await expect(a.page.locator('#chat-staged img')).toBeVisible({ timeout: 15000 }); await a.page.click('#btn-send'); });   // (v4.0: it waits above the box; Send sends it)
        const sent = () => a.page.evaluate((pk) => (SkateChat.getState().dmThreads[pk]?.messages || []).filter(m => m.type === 'image' && !m.localId).length, B.pk);
        await sendPhoto();
        await expect.poll(sent, { timeout: 60000 }).toBe(1);
        await a.page.evaluate(() => {
            window.__first = document.querySelector('#chat-messages img.msg-img');
            window.__removed = 0;
            new MutationObserver((list) => { for (const m of list) for (const n of m.removedNodes) if (n.classList && n.classList.contains('chat-msg')) window.__removed++; })
                .observe(document.getElementById('chat-messages'), { childList: true });
        });
        await sendPhoto();
        await expect.poll(() => a.page.evaluate(() => document.querySelectorAll('#chat-messages img.msg-img').length), { timeout: 30000 }).toBe(2);
        await a.page.evaluate(() => { window.__second = document.querySelectorAll('#chat-messages img.msg-img')[1]; });
        await expect.poll(sent, { timeout: 60000 }).toBe(2);
        await a.page.waitForTimeout(1500);
        const r = await a.page.evaluate(() => { const imgs = document.querySelectorAll('#chat-messages img.msg-img'); return { first: imgs[0] === window.__first, second: imgs[1] === window.__second, removed: window.__removed, ticks: document.querySelectorAll('#chat-messages .msg-tick.pending').length }; });
        expect(r).toEqual({ first: true, second: true, removed: r.removed, ticks: 0 });
        expect(r.removed).toBeLessThan(2);                                                       // at most the new photo's own line, once (its ✓)
        for (const d of [a, b]) await d.app.noErrors();
    });

});
