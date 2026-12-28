// v4.2: the screens for what chat-meet.spec.js does without any: bringing people in, and one's own chats elsewhere.
// Clicked through as a person would, on a phone and on a computer, on the relay world (relay-world.js):
//  - New is a few rows that open in place, one at a time; the public list is asked for only when its row opens; a group
//    just made puts nothing on the clipboard and says how to bring people in, until somebody is there;
//  - a code: made, copied, scanned, ended, typed in by hand; who is asking and into what stands there before the yes;
//  - links in a message: a code's and a person's own as cards; the one that moves all your chats goes nowhere;
//  - moving to a new phone, both sides of it;
//  - the chat's own settings: blocked people, hidden groups, notifications, the word filter;
//  - a rink's own room, from a session's menu;
//  - the one line that says whether there is a connection, and that what stands beside the schedule is read.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N, OWN, PUBLIC } = require('./relay-world');
const T = require('./trust-tools');

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000);

test.describe('bringing people in, and one\'s chats elsewhere: the screens (v4.2)', () => {
    test.beforeEach(({}, info) => { test.skip(!/light/.test(info.project.name), 'a phone and a computer: the colours have specs of their own'); });
    test.setTimeout(120000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    /** A device of its own, with Chats on and in front. who: null for a phone nobody has used yet. */
    async function device(browser, w, who, { label = who ? who.name : 'new phone', settings = {}, hash = '' } = {}) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage(), app = await prepare(page, context, { settings: { showChats: true, ...settings } });
        await w.attach(context, label);
        // (what is copied is kept on the page: Safari's engine lets no script read the clipboard)
        await context.addInitScript(() => { window.__clip = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__clip = t; }, readText: async () => window.__clip } }); });
        if (who) await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        const up = () => page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateChat.caughtUp, null, { timeout: 30000 });
        await app.open(hash ? `/skate/${hash}` : undefined);
        if (settings.showChats !== false) { await up(); if (!hash) await app.view('chats'); }
        return { context, page, app, up, run: (fn, arg) => page.evaluate(fn, arg) };
    }
    const row = (d, words) => d.page.locator('#sc-popover .popover-item', { hasText: words });
    const clip = (d) => d.run(() => navigator.clipboard.readText());
    const texts = (d, id) => d.run((g) => ((SkateChat.getState().groups[g] || {}).messages || []).filter(m => !m.system).map(m => m.text), id);
    const open = (d, kind, id) => d.run(([k, i]) => SkateApp.Actions.openConversation(k, i), [kind, id]);
    const makeGroup = (d, name) => d.run(async (n) => (await SkateChat.createGroup({ name: n })).groupId, name);
    const title = (d) => d.page.locator('#chat-name');

    test('New: a few rows, one open at a time; the public list is asked for when its row opens; a new group says how to bring people in until someone is there, and leaves the clipboard alone', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), p = a.page;
        await a.run(() => navigator.clipboard.writeText('what was there'));
        const asksList = () => w.log.reqs ? w.log.reqs.filter(r => JSON.stringify(r).includes('30142')).length : 0;
        await p.click('#btn-discover');
        const open1 = () => p.locator('#new-folds .sc-fold').evaluateAll(l => l.map(b => [b.dataset.fold, b.getAttribute('aria-expanded'), !document.getElementById(b.getAttribute('aria-controls')).classList.contains('hidden')]));
        expect(await open1()).toEqual([['group', 'true', true], ['join', 'false', false], ['find', 'false', false], ['name', 'false', false]]);
        const before = asksList();
        await p.click('#new-folds [data-fold="join"]');
        expect(await open1()).toEqual([['group', 'false', false], ['join', 'true', true], ['find', 'false', false], ['name', 'false', false]]);
        expect(asksList()).toBe(before);
        await expect(p.locator('#discover-public')).toBeEmpty();
        await p.click('#new-folds [data-fold="find"]');
        await expect(p.locator('#discover-public')).toContainText('No public groups yet', { timeout: 15000 });
        await expect(p.locator('#discover-rooms .room-card').first()).toBeVisible();
        // the row that is open closes at a second tap
        await p.click('#new-folds [data-fold="find"]');
        expect((await open1()).map(x => x[1])).toEqual(['false', 'false', 'false', 'false']);

        // a group: no name, no group; then it opens with the three ways to bring people in
        await p.click('#new-folds [data-fold="group"]');
        await p.click('#btn-create-group');
        await expect(p.locator('.toast, .sc-toast', { hasText: 'Give your group a name first' })).toBeVisible();
        await p.fill('#group-name-input', 'Sunday crew');
        await p.press('#group-name-input', 'Enter');
        await expect(title(a)).toHaveText('Sunday crew');
        const bring = p.locator('.sc-bring');
        await expect(bring).toBeVisible();
        expect(await bring.locator('button').allTextContents()).toEqual(['Invite people', 'Copy the link', 'Show QR code']);
        expect(await clip(a)).toBe('what was there');
        const gid = await a.run(() => SkateChat.getState().activeGroup.id), url = await a.run((g) => SkateChat.getInviteInfo(g).url, gid);
        await bring.locator('[data-bring="link"]').click();
        await expect.poll(() => clip(a)).toBe(url);
        // the code to scan: a picture with words for those who cannot see it, and the link under it
        await bring.locator('[data-bring="qr"]').click();
        await expect(p.locator('#chat-qr-title')).toHaveText('Sunday crew');
        const pic = p.locator('#chat-qr-picture > *');
        await expect(pic).toHaveCount(1);
        await expect(pic).toHaveAttribute('aria-label', /Sunday crew/);
        expect((await pic.boundingBox()).width).toBeGreaterThan(180);
        await a.run(() => navigator.clipboard.writeText(''));
        await p.click('#btn-chat-qr-copy');
        await expect.poll(() => clip(a)).toBe(url);
        await p.click('#btn-chat-qr-close');
        // someone is there: the card goes
        const b = await device(browser, w, B);
        await b.run((u) => SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash.slice(1))), url);
        await expect(p.locator('#chat-messages')).toContainText('Ben joined the group', { timeout: 20000 });
        await expect(bring).toHaveCount(0);

        // a room by its name: the same one for both
        await a.run(() => SkateApp.Actions.backToList());
        await p.click('#btn-discover');
        await p.click('#new-folds [data-fold="name"]');
        await p.fill('#room-name-input', 'x');
        await p.click('#btn-open-room');
        await expect(p.locator('.toast, .sc-toast', { hasText: 'Use at least three letters.' })).toBeVisible();
        await p.fill('#room-name-input', 'Greenwood regulars');
        await p.press('#room-name-input', 'Enter');
        await expect(title(a)).toHaveText('Greenwood regulars');
        await expect(p.locator('#chat-status-text')).toHaveText('Public room: anyone can read');
        await expect(p.locator('.sc-bring')).toHaveCount(0);
        await p.fill('#chat-input', 'anyone here on Sunday?');
        await p.click('#btn-send');
        const room = await b.run(() => SkateChat.openRoom({ words: 'greenwood REGULARS' }).groupId);
        await expect.poll(() => texts(b, room), { timeout: 20000 }).toEqual(['anyone here on Sunday?']);
        for (const d of [a, b]) await d.app.noErrors();
    });

    test('a code: made, copied, scanned and ended from the group\'s menu; typed in by hand, it says whose group it is before the yes; one you are in already just opens; a public room has none', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), p = a.page;
        const gid = await makeGroup(a, 'Rink crew');
        await open(a, 'group', gid);
        await p.click('#btn-chat-menu');
        await row(a, 'Invite with a code').click();
        await expect(p.locator('#code-live')).toBeHidden();
        expect(await p.locator('#code-days button').evaluateAll(l => l.map(b => [b.textContent, b.getAttribute('aria-checked')]))).toEqual([['1 day', 'false'], ['1 week', 'true'], ['4 weeks', 'false']]);
        await p.click('#code-days [data-days="1"]');
        await p.click('#btn-code-make');
        await expect(p.locator('#code-text')).toHaveText(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/, { timeout: 20000 });
        const code = await p.locator('#code-text').textContent();
        await expect(p.locator('#code-words')).toHaveText('Anyone with this code can join until Sunday, Oct 25.');
        await expect(p.locator('#code-form')).toBeHidden();
        await expect(p.locator('#code-list .sc-item')).toHaveCount(1);
        await p.click('#btn-code-copy');
        await expect.poll(() => clip(a)).toMatch(new RegExp(`/skate/#c=${code}$`));
        await p.click('#btn-code-qr');
        await expect(p.locator('#chat-qr-picture > *')).toHaveCount(1);
        await p.click('#btn-chat-qr-close');                     // (it lies over the sheet it was asked from, and that one is there again)
        await expect(p.locator('#chat-qr-modal')).toBeHidden();
        await expect(p.locator('#code-text')).toBeVisible();
        await p.click('#btn-code-close');

        // Ben types it, his own way
        const b = await device(browser, w, B), q = b.page;
        await q.click('#btn-discover');
        await q.click('#new-folds [data-fold="join"]');
        await q.fill('#join-link-input', 'not a code');
        await q.click('#btn-join-link');
        await expect(q.locator('.toast, .sc-toast', { hasText: 'That does not look like an invite link or a code' })).toBeVisible();
        await q.fill('#join-link-input', code.toLowerCase().replace(/-/g, ' '));
        await q.press('#join-link-input', 'Enter');
        await expect(q.locator('#invite-name')).toHaveText('Rink crew (from Ann)', { timeout: 20000 });
        await expect(q.locator('#btn-invite-join')).toBeEnabled();
        expect(await b.run(() => Object.keys(SkateChat.getState().privateGroups).length)).toBe(0);      // (looked at, not joined)
        await q.click('#btn-invite-join');
        await expect(title(b)).toHaveText('Rink crew', { timeout: 15000 });
        await expect(p.locator('#chat-messages')).toContainText('Ben joined the group', { timeout: 20000 });
        // the same code again: he is in it, so it opens
        await b.run(() => SkateApp.Actions.backToList());
        await b.run((c) => SkateApp.Actions.showInvite(SkateChat.parseInviteHash(`c=${c}`)), code);
        await expect(title(b)).toHaveText('Rink crew', { timeout: 15000 });
        await expect(q.locator('#invite-modal')).toBeHidden();

        // ended: it stands in no list, and lets nobody in
        await p.click('#btn-chat-menu');
        await row(a, 'Invite with a code').click();
        const item = p.locator('#code-list .sc-item', { hasText: code });
        await expect(item).toContainText('Until Sunday, Oct 25');
        await item.locator('button', { hasText: 'End it' }).click();
        await expect(item).toHaveCount(0);
        await expect(p.locator('#code-live')).toBeHidden();
        await p.click('#btn-code-close');
        const c = await device(browser, w, person('Cal'));
        await expect(async () => {
            await c.run((x) => SkateApp.Actions.showInvite(SkateChat.parseInviteHash(`c=${x}`)), code);
            await expect(c.page.locator('#invite-error')).toHaveText('This invite has ended or was already used.', { timeout: 6000 });
        }).toPass({ timeout: 30000 });
        await expect(c.page.locator('#btn-invite-join')).toBeDisabled();
        await c.page.click('#btn-invite-cancel');

        // a main room: people can be found in it, nobody is invited to it
        const gen = await a.run(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        await open(a, 'group', gen);
        await p.click('#btn-chat-menu');
        await expect(row(a, 'Search this chat')).toBeVisible();
        for (const words of ['Invite with a code', 'Copy invite link', 'Show QR code', 'Invite people']) await expect(row(a, words)).toHaveCount(0);
        for (const d of [a, b, c]) await d.app.noErrors();
    });

    test('links in a message: a code\'s and a person\'s own are cards; a code is asked about before it is said in a public room; the link that moves all your chats is sent nowhere', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal');
        const a = await device(browser, w, A), p = a.page, b = await device(browser, w, B);
        const gid = await makeGroup(a, 'Rink crew');
        const code = await a.run((g) => SkateChat.createInviteCode(g, { days: 7 }), gid);
        const base = code.url.split('#')[0], calUrl = `${base}#u=${C.pk}.${Buffer.from('Cal').toString('base64url')}`;
        T.dm(w, A, B, { type: 'chat', text: `come along ${code.url} and ask her ${calUrl}`, fromName: 'Ann', toName: 'Ben' }, NOW_S - 60);
        await expect.poll(() => b.run((pk) => SkateChat.isRequest(pk), A.pk), { timeout: 20000 }).toBe(true);
        await b.run((pk) => SkateChat.acceptRequest(pk), A.pk);
        await open(b, 'dm', A.pk);
        const cards = b.page.locator('#chat-messages .gcard');
        await expect(cards).toHaveCount(2);
        expect(await cards.locator('.gcard-name').allTextContents()).toEqual(['Invite to a group', 'Cal']);
        expect(await cards.locator('[data-gcard]').allTextContents()).toEqual(['Open', 'Write']);
        await expect(b.page.locator('#chat-messages')).not.toContainText(code.code);
        // in the list it is called by what it is, not by its address
        expect(await b.run((t) => SkateChat.plainWords(t), `${code.url} ${calUrl}`)).toBe('Invite to a group Link to Cal');
        // hers: one question, then a private conversation with her
        await cards.nth(1).locator('[data-gcard]').click();
        await expect(b.page.locator('#sc-confirm')).toContainText('Write to Cal?');
        await b.page.click('#sc-confirm-ok');
        await expect(title(b)).toContainText('Cal');
        expect(await b.run(() => SkateChat.getState().activeDmRecipient)).toBe(C.pk);
        // the code: what it leads to, then in
        await open(b, 'dm', A.pk);
        await cards.nth(0).locator('[data-gcard]').click();
        await expect(b.page.locator('#invite-name')).toHaveText('Rink crew (from Ann)', { timeout: 20000 });
        await b.page.click('#btn-invite-join');
        await expect(title(b)).toHaveText('Rink crew', { timeout: 15000 });

        // said in General: asked first, and kept private at a tap
        const gen = await a.run(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        await open(a, 'group', gen);
        await p.fill('#chat-input', `who wants in ${code.url}`);
        await p.click('#btn-send');
        await expect(p.locator('#linkwarn-text')).toHaveText('General Chat is open to everyone. With this link, anyone could join the group it leads to and read its messages.');
        await p.locator('#linkwarn-modal [data-first]').click();
        await expect(p.locator('#chat-input')).toHaveValue(`who wants in ${code.url}`);
        expect(await texts(a, gen)).toEqual([]);

        // the link to all of one's chats: not in a room, not in a private conversation, not in a guide
        const all = `${base}#link=${'Ab3_'.repeat(10)}xyz`;
        for (const [kind, id] of [['group', gen], ['dm', B.pk]]) {
            await open(a, kind, id);
            await p.fill('#chat-input', `mine ${all}`);
            await p.click('#btn-send');
            await expect(p.locator('.toast, .sc-toast', { hasText: 'Not sent: that link would hand all your chats to whoever opens it.' })).toBeVisible();
            await expect(p.locator('#chat-input')).toHaveValue(`mine ${all}`);
            await p.fill('#chat-input', '');
            await a.run(() => document.querySelectorAll('.toast, .sc-toast').forEach(t => t.remove()));
        }
        expect(await a.run((t) => SkateApp.Actions.okToPost(t, 'Guides are'), all)).toBe(false);
        expect(await a.run(() => [...Object.values(SkateChat.getState().groups), ...Object.values(SkateChat.getState().dmThreads)].flatMap(c => c.messages).filter(m => /#link=/.test(m.text || '')).length)).toBe(0);
        // and one that somebody else sends is no card, and no button
        T.dm(w, B, A, { type: 'chat', text: `open this ${all}`, fromName: 'Ben', toName: 'Ann' }, NOW_S - 30);
        await expect.poll(() => a.run((pk) => (SkateChat.getState().dmThreads[pk] || { messages: [] }).messages.filter(m => /open this/.test(m.text)).length, B.pk), { timeout: 20000 }).toBe(1);
        await a.run((pk) => SkateChat.acceptRequest(pk), B.pk);
        await open(a, 'dm', B.pk);
        await expect(p.locator('#chat-messages .chat-msg', { hasText: 'open this' })).toBeVisible();
        await expect(p.locator('#chat-messages .gcard')).toHaveCount(0);
        for (const d of [a, b]) await d.app.noErrors();
    });

    test('moving to a new phone: the old one shows a code to scan; the new one says whose chats they are and changes nothing before the yes; then both say it is done. Put away, the code has ended', async ({ browser }) => {
        const w = world(), A = person('Ann');
        const a = await device(browser, w, A), p = a.page;
        const gid = await makeGroup(a, 'Rink crew');
        await a.run((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('bring your guards'); }, gid);
        await a.run(() => SkateApp.Actions.backToList && SkateApp.Actions.backToList());
        const show = async () => {
            await p.click('#btn-chat-settings');
            await p.click('#btn-set-move');
            await expect(p.locator('#link-picture > *')).toHaveCount(1, { timeout: 20000 });
            await expect(p.locator('#link-words')).toHaveText('Scan this with the camera of your new phone.');
            await a.run(() => navigator.clipboard.writeText(''));
            await p.click('#btn-link-yes');
            await expect.poll(() => clip(a)).toMatch(/#link=[\w-]{43}$/);
            return new URL(await clip(a)).hash;
        };
        const first = await show();
        await p.click('#btn-link-no');                            // put away
        await expect(p.locator('#link-modal')).toBeHidden();
        const n = await device(browser, w, null, { settings: { showChats: false } }), q = n.page;   // (a phone where Chats is not even switched on)
        const visit = async (hash) => { await n.run((h) => { location.hash = h; }, hash); await expect(q.locator('#link-modal')).toBeVisible({ timeout: 20000 }); };
        await expect(async () => {
            await visit(first);
            await expect(q.locator('#link-words')).toHaveText('This code has ended or was already used. Show a new one on the other device.', { timeout: 6000 });
            await q.click('#btn-link-no');
        }).toPass({ timeout: 30000 });
        // a second one, used
        const own = await n.run(() => SkateChat.getState().myPublicKey);
        const second = await show();
        await visit(second);
        await expect(q.locator('#link-words')).toHaveText('Ann\'s chats, with Rink crew.', { timeout: 20000 });
        expect(await n.run(() => location.hash)).toBe('');         // (nothing of it stays in the address)
        expect(await n.run(() => [SkateChat.getState().myPublicKey, Object.keys(SkateChat.getState().privateGroups).length])).toEqual([own, 0]);
        await Promise.all([q.waitForEvent('load'), q.click('#btn-link-yes')]);
        await n.up();
        for (let i = n.app.errors.length - 1; i >= 0; i--) if (n.app.errors[i] === 'pageerror: Load failed') n.app.errors.splice(i, 1);   // (Safari's engine reports whatever was being fetched when the page was loaded again)
        expect(await n.run(() => SkateChat.getState().myPublicKey)).toBe(A.pk);
        await n.app.view('chats');
        await expect(q.locator('#conversation-list .conv-item', { hasText: 'Rink crew' })).toBeVisible();
        await expect(p.locator('#link-words')).toHaveText('Done. Your chats are on your other device too.', { timeout: 20000 });
        await expect(p.locator('#link-picture')).toBeHidden();
        await p.click('#btn-link-no');
        for (const d of [a, n]) await d.app.noErrors();
    });

    test('the chat\'s own settings: who is blocked and which groups are hidden, each with a way back; notifications and the word filter; your own link, which someone else can write to you with', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), L = person('Lou');
        const a = await device(browser, w, A), p = a.page;
        // (a browser that asks, and is told no, then yes: a browser without a window has no such question of its own)
        await a.run(() => { let next = ['denied', 'granted']; window.Notification = class { close() {} }; window.Notification.permission = 'default'; window.Notification.requestPermission = async () => (window.Notification.permission = next.shift()); });
        await a.run((pk) => { SkateChat.Mutes.toggle(pk, 'Lou'); SkateChat.hideListing('abcdef012345', 'Loud group'); }, L.pk);
        await p.click('#btn-chat-settings');
        await p.click('#chat-settings-modal [data-fold="blocked"]');
        await expect(p.locator('#fold-blocked .sc-item')).toHaveCount(1);
        await expect(p.locator('#fold-blocked')).toContainText('Lou');
        await p.locator('#fold-blocked button', { hasText: 'Unblock' }).click();
        await expect(p.locator('#fold-blocked')).toHaveText('Nobody is blocked.');
        expect(await a.run((pk) => SkateChat.Mutes.has(pk), L.pk)).toBe(false);
        await p.click('#chat-settings-modal [data-fold="hidden"]');
        await expect(p.locator('#fold-blocked')).toBeHidden();      // (one at a time)
        await p.locator('#fold-hidden .sc-item', { hasText: 'Loud group' }).locator('button', { hasText: 'Show again' }).click();
        await expect(p.locator('#fold-hidden')).toHaveText('No groups are hidden.');
        const saved = () => a.run(() => [SkateSettings.get('notifyDesktop'), SkateSettings.get('remoteModeration') !== false]);
        expect(await saved()).toEqual([false, true]);
        await p.click('#set-notify');
        await expect(p.locator('.toast, .sc-toast', { hasText: 'Your browser does not allow notifications for this page.' })).toBeVisible();
        await expect(p.locator('#set-notify')).toHaveAttribute('aria-checked', 'false');
        await p.click('#set-notify'); await expect(p.locator('#set-notify')).toHaveAttribute('aria-checked', 'true');
        await p.click('#set-filter'); await expect(p.locator('#set-filter')).toHaveAttribute('aria-checked', 'false');
        expect(await saved()).toEqual([true, false]);
        await p.click('#set-notify'); await expect(p.locator('#set-notify')).toHaveAttribute('aria-checked', 'false');
        await p.click('#set-filter'); await expect(p.locator('#set-filter')).toHaveAttribute('aria-checked', 'true');
        expect(await saved()).toEqual([false, true]);
        // your link, opened by someone else
        await p.click('#btn-set-link');
        await expect(p.locator('#chat-qr-title')).toHaveText('Your link');
        await p.click('#btn-chat-qr-copy');
        await expect.poll(() => clip(a)).toContain(`#u=${A.pk}.`);
        const mine = await clip(a);
        const b = await device(browser, w, B, { hash: new URL(mine).hash });
        await expect(b.page.locator('#sc-confirm')).toContainText('Write to Ann?', { timeout: 20000 });
        await b.page.click('#sc-confirm-ok');
        await expect(title(b)).toContainText('Ann');
        await b.page.fill('#chat-input', 'hello, we met at the rink');
        await b.page.click('#btn-send');
        await expect.poll(() => a.run((pk) => SkateChat.isRequest(pk), B.pk), { timeout: 20000 }).toBe(true);
        for (const d of [a, b]) await d.app.noErrors();
    });

    test('a rink\'s own room, from any of its sessions: the same one for everyone, and what is said there is gone after a day', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        for (const d of [a, b]) {
            await d.app.view('programs');
            const card = d.page.locator('.program-item', { hasText: 'Beta Park Rink' }).first();
            await card.locator('.btn-copy').click();
            await d.page.locator('.popover-item', { hasText: 'Rink chat' }).click();
            await expect(title(d)).toHaveText('Beta Park Rink', { timeout: 15000 });
            await expect(d.page.locator('#chat-status-text')).toHaveText('Public room · messages last 1 day');
        }
        await a.page.fill('#chat-input', 'ice is great right now');
        await a.page.click('#btn-send');
        await expect(b.page.locator('#chat-messages .chat-msg', { hasText: 'ice is great right now' })).toBeVisible({ timeout: 20000 });
        // Chats switched off: the menu has neither it nor "Share to chat"
        await a.run(() => { SkateSettings.set('showChats', false); SkateApp.Actions.applyVisibility(); });
        await a.app.view('programs');
        await a.page.locator('.program-item', { hasText: 'Beta Park Rink' }).first().locator('.btn-copy').click();
        await expect(a.page.locator('.popover-item').first()).toBeVisible();
        await expect(a.page.locator('.popover-item', { hasText: 'Rink chat' })).toHaveCount(0);
        for (const d of [a, b]) await d.app.noErrors();
    });

    test('one line says how it stands, over the list and over the thread: messages coming in, no connection, and nothing at all when all is well', async ({ browser }) => {
        const w = world(), A = person('Ann');
        const a = await device(browser, w, A), p = a.page;
        const line = p.locator('#chat-listbar'), inThread = p.locator('#chat-netbar');
        await expect(line).toBeHidden();
        for (const url of [OWN, ...PUBLIC]) { w.down.push(url); w.drop(url); }
        const words = 'No connection. What you send waits here and goes out by itself.';
        await expect(line).toHaveText(words, { timeout: 25000 });
        const gen = await a.run(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        await open(a, 'group', gen);
        await expect(inThread).toHaveText(words);
        w.down.length = 0;
        await expect(inThread).toBeHidden({ timeout: 40000 });
        await a.run(() => SkateApp.Actions.backToList && SkateApp.Actions.backToList());
        await expect(line).toBeHidden();
        await a.app.noErrors();
    });

    test('on a wide window the conversation beside the schedule is read as it arrives; put away, it is not', async ({ browser }, info) => {
        test.skip(/phone/.test(info.project.name), 'a phone shows one thing at a time');
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), p = a.page;
        await p.setViewportSize({ width: 1500, height: 900 });
        const gid = await makeGroup(a, 'Rink crew'), secret = await a.run((g) => SkateChat.getState().groups[g].secret, gid);
        await open(a, 'group', gid);
        await a.app.view('programs');
        await expect(p.locator('#chats-convo-mode')).toBeVisible();
        T.post(w, B, gid, secret, { type: 'chat', text: 'see you at six' }, NOW_S - 20);
        await expect(p.locator('#chat-messages')).toContainText('see you at six', { timeout: 20000 });
        const unread = () => a.run((g) => SkateChat.getState().totalGroupUnread + (SkateChat.getState().groups[g].unread || 0), gid);
        await expect.poll(unread).toBe(0);
        // the list in front instead: the next one waits
        await a.app.view('chats');
        await a.run(() => SkateApp.Actions.backToList());
        await p.clock.setFixedTime(new Date(new Date(NOW_ISO).getTime() + 5000));
        T.post(w, B, gid, secret, { type: 'chat', text: 'or seven' }, NOW_S + 4);
        await expect.poll(unread, { timeout: 20000 }).toBeGreaterThan(0);
        await a.app.noErrors();
    });
});
