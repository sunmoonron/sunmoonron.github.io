// v3.53, on the relay world (relay-world.js): a group's link in a message shows as a card of that group. Its name, how
// many people and messages in 30 days, the last day anything was said, a bar a day for two weeks, and the way in. The
// counts are right (not the unsent, the expired, the reactions or the "joined" lines), they follow the group live, and
// the card keeps its size while they load. What it must not do: show the link's key anywhere, tell the relay which
// group is being looked at, hand the key to the word filter, or let a name, or an address elsewhere, pass for more.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('../projects/js/sealed.js');
const crypto = require('crypto');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const inject = (w, pack) => { const x = pack.wraps[0]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); };
const groupKey = (h) => { const sk = N.utils.hexToBytes(h); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const b64u = (s) => Buffer.from(s, 'utf8').toString('base64url');
// a group's id, as the app makes it (its own hash of the key, in favorites.js)
const app = { window: {}, localStorage: { getItem: () => null, setItem: () => {} } };
require('vm').runInNewContext(require('fs').readFileSync(require('path').join(__dirname, '..', 'projects', 'js', 'favorites.js'), 'utf8'), app);
const gidOf = (secret) => app.window.SkateFavorites.hashSync(secret).slice(0, 12);
const GENERAL = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000), DAY = 86400;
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
    /** Someone posts in a group (no browser of their own). */
    const says = (w, who, secret, payload, at) => { const p = S.group(who.sk, who.pk, gidOf(secret), groupKey(secret), { from: who.name, ...payload }, { at }); inject(w, p); return p.id; };
    const nums = (card) => card.locator('.gcard-nums span').evaluateAll(els => els.map(e => [...e.childNodes].map(n => n.textContent).join(' ')));

    test('a link posted in General: the group\'s card on every phone, its counts right and live, the same size while they load; Join leads in, then it says Open; the key is shown nowhere and told to nobody', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal'), D = person('Dee');
        const a = await device(browser, w, A), c = await device(browser, w, C);
        const asked = [];
        await a.context.route('https://vector.profanity.dev/**', (route) => { asked.push(route.request().postData()); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"isProfanity":false}' }); });
        // Ann's group: she says two things; Ben joined, wrote on three days; Dee came and left; and things that do not count
        const g = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink Rats' }); return { gid: r.groupId, secret: SkateChat.getState().groups[r.groupId].secret, url: r.invite.url }; });
        await a.page.evaluate(async () => { await SkateChat.sendMessage('first!'); await SkateChat.sendMessage('who is in on Saturday?'); });
        says(w, B, g.secret, { type: 'chat', text: 'Ben joined the group', system: true }, NOW_S - 9 * DAY);
        says(w, B, g.secret, { type: 'chat', text: 'hello' }, NOW_S - 9 * DAY + 60);
        says(w, B, g.secret, { type: 'share', text: 'x', data: { activity: 'Shinny' } }, NOW_S - 3 * DAY);
        const oops = says(w, B, g.secret, { type: 'chat', text: 'oops' }, NOW_S - 3 * DAY + 60);
        says(w, B, g.secret, { type: 'delete', to: oops, text: '' }, NOW_S - 3 * DAY + 90);
        says(w, B, g.secret, { type: 'react', e: '🔥', on: 1, to: oops, text: '🔥' }, NOW_S - 3 * DAY + 95);
        says(w, B, g.secret, { type: 'chat', text: 'gone by now', exp: NOW_S - DAY }, NOW_S - 2 * DAY);
        says(w, B, g.secret, { type: 'chat', text: 'long ago' }, NOW_S - 45 * DAY);
        says(w, D, g.secret, { type: 'chat', text: 'Dee joined the group', system: true }, NOW_S - 5 * DAY);
        says(w, D, g.secret, { type: 'chat', text: 'Dee left the group', system: true }, NOW_S - 4 * DAY);
        says(w, B, g.secret, { type: 'rename', name: 'Rink Rats United' }, NOW_S - DAY);

        // Cal (not in it) has General open; every size the card has is written down from its first frame on
        await c.open('group', c.gen);
        await c.page.evaluate(() => { window.__sizes = new Set(); (function look() { for (const n of document.querySelectorAll('.gcard')) window.__sizes.add(Math.round(n.getBoundingClientRect().height)); requestAnimationFrame(look); })(); });
        await a.open('group', a.gen);
        expect(await a.page.evaluate((u) => SkateChat.sendMessage(`come skate with us ${u}`), g.url)).toBe(true);
        const card = c.page.locator('#chat-messages .gcard');
        await expect(card).toHaveCount(1, { timeout: 15000 });
        await expect.poll(() => nums(card), { timeout: 15000 }).toEqual(['2 people', '4 messages', 'Today last active']);
        await expect(card.locator('.gcard-name')).toHaveText('Rink Rats United');   // what it goes by now, not the link's older word
        await expect(card).toHaveAttribute('aria-label', 'Group chat Rink Rats United. 2 people and 4 messages in the last 30 days, last active today.');
        const bars = await card.locator('.gcard-days i').evaluateAll(els => els.map(e => e.className === 'n'));
        expect(bars.map((b, i) => (b ? 13 - i : -1)).filter(d => d >= 0)).toEqual([9, 3, 0]);      // nine days ago, three days ago, today
        expect(await c.page.evaluate(() => window.__sizes.size)).toBe(1);
        await expect(c.page.locator('.has-gcard .gcard-words')).toHaveText('come skate with us');

        // it follows the group
        says(w, D, g.secret, { type: 'chat', text: 'I am back' }, NOW_S);
        await expect.poll(() => nums(card), { timeout: 15000 }).toEqual(['3 people', '5 messages', 'Today last active']);

        // the key: not on the screen, not in the chat list, not asked of any relay, not shown to the word filter
        for (const d of [a, c]) {
            expect(await d.page.evaluate((s) => document.body.innerText.includes(s), g.secret.slice(0, 24))).toBe(false);
            expect(await d.page.evaluate((id) => SkateChat.getConversations().find(x => x.id === id).preview, d.gen)).toMatch(/come skate with us Group: Rink Rats/);
        }
        expect(w.asked()).not.toContain(g.gid);
        expect(w.asked()).not.toContain(g.secret.slice(0, 24));
        expect(asked.length).toBeGreaterThan(0);
        expect(asked.join(' ')).toContain('Rink Rats');
        expect(asked.join(' ')).not.toContain(g.secret.slice(0, 24));

        // Ann is in it: Open. Cal joins through the card, and then it says Open for him too
        await expect(a.page.locator('#chat-messages .gcard [data-gcard]')).toHaveText('Open');
        await card.locator('[data-gcard]').click();
        await expect(c.page.locator('#invite-modal')).toBeVisible();
        await expect(c.page.locator('#invite-name')).toHaveText('Rink Rats United');
        await c.page.click('#btn-invite-join');
        await expect.poll(() => c.page.evaluate((id) => SkateChat.getState().activeGroupId === id, g.gid), { timeout: 15000 }).toBe(true);
        await c.open('group', c.gen);
        await expect(card.locator('[data-gcard]')).toHaveText('Open');
        await expect(card.locator('.gcard-kind')).toHaveText('Group chat · you are in it');
        await card.locator('[data-gcard]').click();
        await expect(c.page.locator('#chat-title')).toContainText('Rink Rats');
        await a.app.noErrors(); await c.app.noErrors();
    });

    test('the other kinds: a password, a group that has moved on, a main room, a name that is HTML; a link elsewhere, a third link and a stranger\'s stay links', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), C = person('Cal');
        const c = await device(browser, w, C);
        await c.open('group', c.gen);
        const post = (text, at) => inject(w, S.group(A.sk, A.pk, c.gen, groupKey(GENERAL), { type: 'chat', text, from: 'Ann' }, { at }));
        const row = (text) => c.page.locator('#chat-messages .chat-msg', { hasText: text });
        const secret = () => crypto.randomBytes(32).toString('hex');

        // a password: nothing to count, and it says why
        post(`locked one ${SITE}#j=${'ab'.repeat(6)}.${b64u('sealed-secret')}.${b64u('Goalies Only')}`, NOW_S - 100);
        await expect(row('locked one').locator('.gcard-note')).toContainText('Needs a password', { timeout: 15000 });
        await expect(row('locked one').locator('.gcard-nums')).toHaveCount(0);
        await row('locked one').locator('[data-gcard]').click();
        await expect(c.page.locator('#invite-pw-field')).toBeVisible();
        await c.page.click('#btn-invite-cancel');

        // moved: its maker gave it a new key; someone else's word for it changes nothing
        const old = secret(), still = secret();
        for (const s of [old, still]) says(w, A, s, { type: 'chat', text: 'Ann created the group', system: true }, NOW_S - 5000);
        says(w, A, old, { type: 'react', e: 'move', move: 1, gid: 'cd'.repeat(6), keys: [], rm: [B.pk] }, NOW_S - 4000);
        says(w, B, still, { type: 'react', e: 'move', move: 1, gid: 'cd'.repeat(6), keys: [], rm: [A.pk] }, NOW_S - 4000);
        post(`moved one ${SITE}#i=${old}.${b64u('Old Crew')}.${A.pk}`, NOW_S - 90);
        post(`staying one ${SITE}#i=${still}.${b64u('Crew')}.${A.pk}`, NOW_S - 89);
        await expect(row('moved one').locator('.gcard-note')).toContainText('out of date', { timeout: 15000 });
        await expect(row('moved one').locator('[data-gcard]')).toHaveCount(0);
        await expect.poll(() => nums(row('staying one').locator('.gcard')), { timeout: 15000 }).toEqual(['1 person', '0 messages', 'Quiet no messages']);
        await expect(row('staying one').locator('[data-gcard]')).toHaveText('Join');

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
});
