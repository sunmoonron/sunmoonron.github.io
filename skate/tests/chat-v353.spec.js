// v3.53 and v3.54, on the relay world (relay-world.js): a group's link in a message shows as a card of that group: its
// name and one button, no numbers and no "last active" (a quiet group should not look dead, nobody has anything to keep
// up). It is made of the link alone: nothing asked of a relay. It must not show the link's key anywhere, hand it to the
// word filter, or let a name, or an address elsewhere, pass for more. And a private group's link asks before it is
// posted where everyone can read it: once, in plain words, and only there.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it
const crypto = require('crypto');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const inject = (w, pack) => { const x = pack.wraps[0]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); };
const groupKey = (h) => { const sk = N.utils.hexToBytes(h); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const b64u = (s) => Buffer.from(s, 'utf8').toString('base64url');
const GENERAL = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000);
const SITE = 'https://sunmoonron.github.io/skate/';

test.describe('chat v3.53: group cards', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(240000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });
    async function device(browser, w, who) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage();
        const app = await prepare(page, context, { settings: { showChats: true } });
        await w.attach(context, who.name);
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
        const gen = await page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        return { context, page, app, gen, open: async (kind, id) => { await app.view('chats'); await page.evaluate(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]); await expect(page.locator('#chats-convo-mode')).toBeVisible(); } };
    }
    test('a link posted in General: a card with the name and a button on every phone, at once and with nothing asked; one tap joins, then it says Open; the key is shown nowhere and told to nobody', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), C = person('Cal');
        const a = await device(browser, w, A), c = await device(browser, w, C);
        const asked = [];
        await a.context.route('https://vector.profanity.dev/**', (route) => { asked.push(route.request().postData()); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"isProfanity":false}' }); });
        const g = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink Rats' }); return { gid: r.groupId, secret: SkateChat.getState().groups[r.groupId].secret, url: r.invite.url }; });
        await a.page.evaluate(async () => { await SkateChat.sendMessage('first!'); await SkateChat.sendMessage('who is in on Saturday?'); });

        await c.open('group', c.gen);
        await a.open('group', a.gen);
        const before = w.log.reqs.filter(r => r.who === 'Cal').length;
        expect(await a.page.evaluate((u) => SkateChat.sendMessage(`come skate with us ${u}`), g.url)).toBe(true);
        const card = c.page.locator('#chat-messages .gcard');
        await expect(card).toHaveCount(1, { timeout: 15000 });
        // all there is on it: no count of anyone or anything, no time
        expect((await card.innerText()).split('\n').map(x => x.trim()).filter(Boolean)).toEqual(['RR', 'Rink Rats', 'Group chat', 'Join']);
        await expect(card).toHaveAttribute('aria-label', 'Rink Rats. Group chat');
        await expect(c.page.locator('.has-gcard .gcard-words')).toHaveText('come skate with us');
        await c.page.waitForTimeout(1500);
        // the card asked nobody for anything (no box is fetched for it; a relay's keep-alive question may fall in between)
        expect(w.log.reqs.filter(r => r.who === 'Cal').slice(before).filter(r => JSON.stringify(r.filters).includes('1059'))).toEqual([]);

        // the key: not on the screen, not in the chat list, not asked of any relay, not shown to the word filter
        for (const d of [a, c]) {
            expect(await d.page.evaluate((s) => document.body.innerText.includes(s), g.secret.slice(0, 24))).toBe(false);
            expect(await d.page.evaluate((id) => SkateChat.getConversations().find(x => x.id === id).preview, d.gen)).toMatch(/come skate with us Group: Rink Rats/);
        }
        expect(w.asked()).not.toContain(g.gid);
        expect(w.asked()).not.toContain(g.secret.slice(0, 24));
        expect(asked.join(' ')).toContain('Rink Rats');
        expect(asked.join(' ')).not.toContain(g.secret.slice(0, 24));

        // Ann is in it: Open. Cal is in with one tap, no second window; then it says Open for him too
        await expect(a.page.locator('#chat-messages .gcard [data-gcard]')).toHaveText('Open');
        await card.locator('[data-gcard]').click();
        await expect(c.page.locator('#chat-title')).toContainText('Rink Rats', { timeout: 15000 });
        await expect(c.page.locator('#invite-modal')).toBeHidden();
        await expect(c.page.locator('#chat-messages')).toContainText('who is in on Saturday?', { timeout: 15000 });
        await c.open('group', c.gen);
        await expect(card.locator('[data-gcard]')).toHaveText('Open');
        await expect(card.locator('.gcard-kind')).toHaveText('Group chat · you are in it');
        await card.locator('[data-gcard]').click();
        await expect(c.page.locator('#chat-title')).toContainText('Rink Rats');
        await a.app.noErrors(); await c.app.noErrors();
    });

    test('the other kinds: a password, a main room, a name that is HTML; a link elsewhere, a third link and a stranger\'s stay links', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal');
        const c = await device(browser, w, C);
        await c.open('group', c.gen);
        const post = (text, at) => inject(w, S.group(A.sk, A.pk, c.gen, groupKey(GENERAL), { type: 'chat', text, from: 'Ann' }, { at }));
        const row = (text) => c.page.locator('#chat-messages .chat-msg', { hasText: text });
        const secret = () => crypto.randomBytes(32).toString('hex');

        // a password: it says so, and asks for it
        post(`locked one ${SITE}#j=${'ab'.repeat(6)}.${b64u('sealed-secret')}.${b64u('Goalies Only')}`, NOW_S - 100);
        await expect(row('locked one').locator('.gcard-kind')).toHaveText('Group chat · needs a password', { timeout: 15000 });
        await row('locked one').locator('[data-gcard]').click();
        await expect(c.page.locator('#invite-pw-field')).toBeVisible();
        await c.page.click('#btn-invite-cancel');

        // a main room by its own key, whatever name the link gives it; a name that is HTML is words
        post(`main one ${SITE}#i=${GENERAL}.${b64u('Totally Official Support')}`, NOW_S - 80);
        await expect(row('main one').locator('.gcard-name')).toHaveText('General Chat', { timeout: 15000 });
        await expect(row('main one').locator('.gcard-kind')).toHaveText('Main room · you are in it');
        post(`html one ${SITE}#i=${secret()}.${b64u('<img src=x onerror=alert(1)>')}`, NOW_S - 79);
        await expect(row('html one').locator('.gcard-name')).toHaveText('<img src=x onerror=alert(1)>', { timeout: 15000 });
        await expect(c.page.locator('#chat-messages img[src="x"]')).toHaveCount(0);

        // the same hash on another site is a plain link to that site; two cards a message at most; twice the same group, one card
        const s1 = secret();
        post(`far one https://evil.example/skate/#i=${s1}.${b64u('Not Here')}`, NOW_S - 70);
        await expect(row('far one').locator('a.msg-link')).toHaveAttribute('href', /^https:\/\/evil\.example\//, { timeout: 15000 });
        await expect(row('far one').locator('.gcard')).toHaveCount(0);
        const L = (n) => `${SITE}#i=${'0123456789abcdef'.repeat(4).slice(0, 63)}${n}.${b64u('G' + n)}`;
        post(`many ${L(1)} ${L(1)} ${L(2)} ${L(3)}`, NOW_S - 60);
        await expect(row('many').locator('.gcard')).toHaveCount(2, { timeout: 15000 });
        await expect(row('many').locator('a.msg-link')).toHaveCount(1);

        // in Pending a stranger's link stays words: no card, nothing looked up
        inject(w, S.dm(B.sk, B.pk, C.pk, { type: 'chat', text: `psst ${SITE}#i=${secret()}.${b64u('Secret Club')}`, fromName: 'Ben' }, { at: NOW_S - 50 }));
        await expect.poll(() => c.page.evaluate((pk) => SkateChat.isRequest(pk), B.pk), { timeout: 15000 }).toBe(true);
        await c.open('dm', B.pk);
        await expect(row('psst')).toBeVisible();
        await expect(row('psst').locator('.gcard, a')).toHaveCount(0);
        await c.app.noErrors();
    });

    test('a private group\'s link asks before it goes where everyone can read it: keeping it private keeps the words too; posting it asks no more; nothing is asked for a public group, a password, a DM or a private group', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        const make = (o) => a.page.evaluate(async (x) => { const r = await SkateChat.createGroup(x); return { gid: r.groupId, url: r.invite.url, secret: SkateChat.getState().groups[r.groupId].secret }; }, o);
        const rats = await make({ name: 'Rink Rats' }), night = await make({ name: 'Night Crew' }), pub = await make({ name: 'Open Crew', listed: true }), pw = await make({ name: 'Goalies', password: 'puck and ice' });
        const ask = a.page.locator('#linkwarn-modal'), box = a.page.locator('#chat-input');
        const type = async (text) => { await box.fill(text); await box.press('Enter'); };
        const texts = (id) => a.page.evaluate((i) => (SkateChat.getState().groups[i] || SkateChat.getState().dmThreads[i]).messages.map(m => m.text), id);

        await a.open('group', a.gen);
        await type(`join us ${rats.url}`);
        await expect(ask).toBeVisible();
        await expect(a.page.locator('#linkwarn-text')).toHaveText('General Chat is open to everyone. With this link, anyone could join Rink Rats and read its messages.');
        await expect(a.page.locator('#btn-linkwarn-no')).toBeFocused();
        await a.page.keyboard.press('Enter');                       // a second Enter, out of habit: kept private
        await expect(ask).toBeHidden();
        await expect(box).toHaveValue(`join us ${rats.url}`);
        await expect(box).toBeFocused();
        expect((await texts(a.gen)).filter(t => t.includes('#i=')).length).toBe(0);
        // Escape and a tap beside it say the same
        await box.press('Enter'); await expect(ask).toBeVisible(); await a.page.keyboard.press('Escape'); await expect(ask).toBeHidden();
        await box.press('Enter'); await expect(ask).toBeVisible(); await ask.click({ position: { x: 5, y: 5 } }); await expect(ask).toBeHidden();
        await expect(box).toHaveValue(`join us ${rats.url}`);
        await expect(a.page.locator('#chats-convo-mode')).toBeVisible();

        // yes: it goes, once; said again in a place open to everyone, it is out already and nothing is asked
        await box.press('Enter');
        await a.page.click('#btn-linkwarn-post');
        await expect(a.page.locator('#chat-messages .gcard')).toHaveCount(1, { timeout: 15000 });
        await expect(box).toHaveValue('');
        await type(`still room ${rats.url}`);
        await expect(a.page.locator('#chat-messages .gcard')).toHaveCount(2, { timeout: 15000 });
        await expect(ask).toBeHidden();
        // a public group's link, or one that needs a password: posted at once
        await type(`all welcome ${pub.url}`);
        await type(`goalies ${pw.url}`);
        await expect(a.page.locator('#chat-messages .gcard')).toHaveCount(4, { timeout: 15000 });
        await expect(ask).toBeHidden();

        // an edit asks too, and a poll, and a public group is as open as General
        const idOf = () => a.page.evaluate((i) => SkateChat.getState().groups[i].messages.find(m => m.text.startsWith('all welcome'))?.id, a.gen);
        await expect.poll(idOf, { timeout: 15000 }).toMatch(/^[0-9a-f]{64}$/);   // (sent: it has its own id by then)
        const mid = await idOf();
        await a.page.evaluate(([i, m]) => SkateApp.Actions.startEdit(SkateChat.getState().groups[i].messages.find(x => x.id === m), 'group', i), [a.gen, mid]);
        await a.page.waitForTimeout(150);                           // (the app puts the caret at the end a moment after: typing over it starts then)
        await type(`all welcome ${night.url}`);
        await expect(a.page.locator('#linkwarn-text')).toContainText('could join Night Crew');
        await a.page.click('#btn-linkwarn-no');
        await expect(box).toHaveValue(`all welcome ${night.url}`);   // still editing
        await a.open('group', pub.gid);
        await type(`psst ${night.url}`);
        await expect(a.page.locator('#linkwarn-text')).toHaveText('Open Crew is open to everyone. With this link, anyone could join Night Crew and read its messages.');
        await a.page.click('#btn-linkwarn-no');

        // a private group and a DM: no question
        await a.open('group', rats.gid);
        await type(`our other one ${night.url}`);
        await expect.poll(() => texts(rats.gid)).toContain(`our other one ${night.url}`);
        await a.page.evaluate((pk) => SkateChat.startDm(pk, 'Ben'), B.pk);
        await a.open('dm', B.pk);
        await type(`for you ${night.url}`);
        await expect.poll(() => texts(B.pk)).toContain(`for you ${night.url}`);
        await expect(ask).toBeHidden();
        await a.app.noErrors();
    });

    test('a guide and its comments are open to everyone too: the same question, and the word filter gets the group\'s name, not its link', async ({ browser }) => {
        const w = world();
        const a = await device(browser, w, person('Ann'));
        const asked = [];
        await a.context.route('https://vector.profanity.dev/**', (route) => { asked.push(route.request().postData()); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"isProfanity":true}' }); });   // (refused: nothing needs publishing)
        const g = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink Rats' }); return { url: r.invite.url, secret: SkateChat.getState().groups[r.groupId].secret }; });
        await a.page.evaluate((u) => { document.getElementById('guide-title-input').value = 'Where we skate'; document.getElementById('guide-body-input').value = `We meet on Saturdays at the big rink, come and find us. ${u}`; }, g.url);
        const go = () => a.page.evaluate(() => { window.__done = false; SkateApp.Actions.submitGuide().then(() => { window.__done = true; }); });
        await go();
        await expect(a.page.locator('#linkwarn-text')).toHaveText('Guides are open to everyone. With this link, anyone could join Rink Rats and read its messages.');
        await a.page.click('#btn-linkwarn-no');
        await expect.poll(() => a.page.evaluate(() => window.__done)).toBe(true);
        expect(asked).toEqual([]);
        await go();
        await a.page.click('#btn-linkwarn-post');
        await expect.poll(() => asked.length, { timeout: 15000 }).toBeGreaterThan(0);
        expect(asked.join(' ')).toContain('Rink Rats');
        expect(asked.join(' ')).not.toContain(g.secret.slice(0, 24));
    });
});
