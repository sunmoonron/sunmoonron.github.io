// v4.4: search in every conversation at once, from the list: conversations by their name, then messages, the newest first,
// in the list's own place. A tap leads to the message, with the search inside that conversation standing ready to go on;
// the way back leads to what was found. All of it on the device: nothing is asked of anyone. Not looked through: what
// waits in Pending, blocked people, what was unsent, and a flood.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
const T = require('./trust-tools');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000);

test.describe('search in every conversation (v4.4)', () => {
    test.setTimeout(90000);

    test('names and messages, the newest first; a tap leads to the message, and back leads to what was found; what is hidden, waiting or gone is not found; Escape and the cross close it', async ({ page, context, theme }, info) => {
        const w = world(), A = person('Ann'), B = person('Ben'), Z = person('Zed'), S = person('Stranger');
        const app = await prepare(page, context, { theme, settings: { showChats: true } });
        await w.attach(context, 'Ann');
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(A.sk), pk: A.pk, name: A.name }));
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateChat.caughtUp, null, { timeout: 30000 });
        const run = (fn, arg) => page.evaluate(fn, arg), gen = await run(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        for (let i = 0; i < 30; i++) T.post(w, B, gen, T.GENERAL, { type: 'chat', text: i === 3 ? 'the Greenwood ice was lovely' : `line ${i}` }, NOW_S - 40000 + i * 60);
        T.post(w, Z, gen, T.GENERAL, { type: 'chat', text: 'greenwood greenwood greenwood' }, NOW_S - 900);
        T.post(w, B, gen, T.GENERAL, { type: 'poll', text: 'Poll: Where on Sunday?', poll: { q: 'Where on Sunday?', opts: ['Greenwood', 'Harbourfront'], multi: false } }, NOW_S - 800);
        T.dm(w, B, A, { type: 'chat', text: 'meet me at Greenwood park at six, by the big tree', fromName: 'Ben', toName: 'Ann' }, NOW_S - 600);
        T.dm(w, S, A, { type: 'chat', text: 'Greenwood deals, click here', fromName: 'Stranger', toName: 'Ann' }, NOW_S - 500);
        await expect.poll(() => run(([b, s]) => SkateChat.isRequest(b) && SkateChat.isRequest(s), [B.pk, S.pk]), { timeout: 20000 }).toBe(true);
        await run((b) => SkateChat.acceptRequest(b), B.pk);
        const crew = await run(async () => (await SkateChat.createGroup({ name: 'Greenwood crew' })).groupId);
        await run(async (g) => { SkateChat.openConversation('group', g); await SkateChat.sendMessage('greenwood again?'); const m = SkateChat.getState().groups[g].messages.find(x => x.text === 'greenwood again?'); await SkateChat.unsend('group', g, m.id); }, crew);
        await run((z) => SkateChat.Mutes.toggle(z, 'Zed'), Z.pk);
        await expect.poll(() => run((g) => SkateChat.getState().groups[g].messages.length, gen), { timeout: 20000 }).toBe(32);
        await app.view('chats');
        await run(() => SkateApp.Actions.backToList());
        const asked = w.log.reqs.length;

        const btn = page.locator('#btn-chat-find'), field = page.locator('#chat-find-input'), hits = page.locator('#conversation-list .sc-hit');
        await expect(btn).toHaveAttribute('aria-expanded', 'false');
        const rowsBefore = await page.locator('#conversation-list .conv-item').count();
        await btn.click();
        await expect(field).toBeFocused();
        await expect(page.locator('#chat-filters')).toBeHidden();
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(rowsBefore);     // (nothing typed yet: the list is the list)
        await field.fill('greenwood');
        await expect(hits).toHaveCount(3);
        expect(await page.locator('#conversation-list .sc-sec').allTextContents()).toEqual(['Chats', 'Messages']);
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(1);
        await expect(page.locator('#conversation-list .conv-item')).toContainText('Greenwood crew');
        const rows = await hits.evaluateAll(l => l.map(li => [li.querySelector('.sc-row-name').textContent, li.querySelector('.sc-row-prev').textContent, li.querySelector('mark') && li.querySelector('mark').textContent]));
        expect(rows).toEqual([
            ['Ben', 'Ben: meet me at Greenwood park at six, by the big tree', 'Greenwood'],
            ['General Chat', expect.stringMatching(/^Ben: .*Greenwood/), 'Greenwood'],
            ['General Chat', 'Ben: the Greenwood ice was lovely', 'Greenwood']]);
        if (/desktop/.test(info.project.name)) expect(await page.locator('.sc-hit mark').first().evaluate(m => { const c = (x) => x.match(/[\d.]+/g).map(Number), l = (v) => { const f = (y) => { y /= 255; return y <= 0.03928 ? y / 12.92 : ((y + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(v[0]) + 0.7152 * f(v[1]) + 0.0722 * f(v[2]); }; const s = getComputedStyle(m), a = l(c(s.color)), b = l(c(s.backgroundColor)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); })).toBeGreaterThan(4.5);

        // to the oldest of them: there it stands, in view, marked, "1 of 2"; the other one is a tap further
        await hits.nth(2).click();
        await expect(page.locator('#chat-name')).toHaveText('General Chat');
        const found = page.locator('#chat-messages .chat-msg.search-hit');
        await expect(found).toContainText('the Greenwood ice was lovely');
        await expect(found).toBeInViewport();
        await expect(page.locator('#chat-search-count')).toHaveText(/^1 of /);
        await expect(page.locator('#chat-search-input')).toHaveValue('greenwood');
        if (/phone/.test(info.project.name)) await expect(page.locator('#chat-input')).not.toBeFocused();   // (no keyboard over what was found)
        // back: what was found is still there, and what comes in meanwhile joins it
        await page.click('#btn-back');
        await expect(hits).toHaveCount(3);
        await page.clock.setFixedTime(new Date(new Date(NOW_ISO).getTime() + 60000));
        T.dm(w, B, A, { type: 'chat', text: 'or greenwood at seven', fromName: 'Ben', toName: 'Ann' }, NOW_S + 50);
        await expect(hits).toHaveCount(4, { timeout: 20000 });
        await expect(hits.first()).toContainText('or greenwood at seven');
        // nothing of that name
        await field.fill('zamboni');
        await expect(page.locator('#conversation-list .conv-empty')).toHaveText('Nothing found for "zamboni". Only what is on this device is looked through.');
        // Escape: the list again, chips and all; then by its cross
        await field.press('Escape');
        await expect(page.locator('#chat-find')).toBeHidden();
        await expect(page.locator('#chat-filters')).toBeVisible();
        await expect(hits).toHaveCount(0);
        await expect(btn).toHaveAttribute('aria-expanded', 'false');
        await btn.click(); await field.fill('line 2');
        await expect(hits).toHaveCount(11);                     // ("line 2", and "line 20" to "line 29")
        await page.click('#btn-chat-find-x');
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(await run(() => SkateChat.getConversations().filter(c => !c.muted).length));
        expect(w.log.reqs.length).toBe(asked);                  // (nobody was asked anything)
        await app.noErrors();
    });
});
