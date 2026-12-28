// The chat from one file (chat/sealed-chat.js), on pages that are not the skating app: a bare page with one line of
// script, a page with none (<sealed-chat>), under the strictest policy, and the demo page. The pages are answered by the
// tests themselves; the chat's files are the real ones; the relays are the relay world's.
const { test, expect } = require('@playwright/test');
const { world, OWN, PUBLIC } = require('./relay-world');

const POLICY = `default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src ${PUBLIC.join(' ')}; base-uri 'none'; form-action 'none'`;
const ROOMS = { lobby: { name: 'Lobby', passphrase: 'club-lobby-2027', emoji: '👋' } };
const page0 = (body, { policy = POLICY } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8">${policy ? `<meta http-equiv="Content-Security-Policy" content="${policy}">` : ''}<meta name="viewport" content="width=device-width, initial-scale=1"><title>A club</title><link rel="icon" href="data:,"></head><body><h1 id="own">A club</h1><button id="b">A button</button>${body}</body></html>`;

test.describe('the chat from one file, on any page (v4.1)', () => {
    test.setTimeout(90000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    /** A browser of its own on the relay world, with a page of the test's own at /club/. → { context, page, errors, asked, open } */
    async function visitor(browser, info, w, name, html, more = {}) {
        const context = await browser.newContext({ ...info.project.use, ...more });
        contexts.push(context);
        const page = await context.newPage(), errors = [], asked = [];
        page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
        page.on('console', (m) => { if (m.type() === 'error' && !/net::ERR_|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
        page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname !== '/club/') asked.push(u.pathname + u.search); });
        await w.attach(context, name);
        await context.route('**/club/', (r) => r.fulfill({ contentType: 'text/html', body: html }));
        await context.route('**/club/*.js', (r) => r.fulfill({ contentType: 'text/javascript', body: more.js || '' }));
        await context.addInitScript(() => { window.__refused = []; document.addEventListener('securitypolicyviolation', (e) => window.__refused.push(`${e.violatedDirective} ${e.blockedURI}`)); });
        return { context, page, errors, asked, open: (hash = '') => page.goto('/club/' + hash) };
    }
    const DIV = '<div id="chat"></div><script src="/chat/sealed-chat.js?v=7"></script><script src="/club/club.js"></script>';
    const js = (options) => `window.__unread = []; window.__up = SealedChat.mount('#chat', { ...${JSON.stringify(options)}, onUnread: (n) => window.__unread.push(n) }); window.__up.then(c => { window.__chat = c; });`;
    const up = (p) => p.waitForFunction(() => window.__chat && SealedChat.pool.connectedCount() > 0 && document.querySelector('#conversation-list .conv-item'), null, { timeout: 30000 });
    const row = (p, name) => p.locator('#conversation-list .conv-item', { hasText: name });
    const say = async (p, text) => { await p.fill('#chat-input', text); await p.click('#btn-send'); await expect(p.locator('#chat-messages .bubble', { hasText: text })).toBeVisible({ timeout: 15000 }); };

    test('two pages with one line of script talk: in their room, in private, and in a group joined by its link; each file is fetched once, nothing is refused by the page\'s policy, and the page hears how much is new', async ({ browser }, info) => {
        const w = world(), opts = { app: 'my-club', appName: 'My club', rooms: ROOMS };
        const a = await visitor(browser, info, w, 'Ann', page0(DIV), { js: js(opts) }), b = await visitor(browser, info, w, 'Ben', page0(DIV), { js: js(opts) });
        await a.open(); await b.open();
        await up(a.page); await up(b.page);
        // the chat's files once each, all under the number the page gave the one file, and the shared library beside them
        for (const f of ['core/store.js', 'core/sync.js', 'core/guard.js', 'core/pool.js', 'core/seal.js', 'core/meet.js', 'core/engine.js', 'ui/kit.js', 'ui/qr.js', 'ui/view.js', 'ui/chat.css']) expect(a.asked.filter(x => x === `/chat/${f}?v=7`), f).toHaveLength(1);
        expect(a.asked.filter(x => x.startsWith('/assets/js/nostr.bundle.js')).length).toBeGreaterThanOrEqual(1);
        expect(a.asked.filter(x => x.startsWith('/skate/'))).toEqual([]);
        // the room it named is there, without being looked for; no relay but the public ones is dialled
        await expect(row(a.page, 'Lobby')).toBeVisible();
        expect([...new Set(w.log.connections)].sort()).toEqual([...PUBLIC].sort());
        // in the room
        await row(a.page, 'Lobby').click();
        await expect(a.page.locator('#chat-status-text')).toHaveText('Public room: anyone can read');
        await expect(a.page.locator('#chat-privacy-hint')).toHaveText('Public room: anyone can read what is said here.');       // (this app asks no outside filter: nothing is said of one)
        await say(a.page, 'anyone here?');
        await expect(row(b.page, 'Lobby')).toContainText('anyone here?', { timeout: 20000 });
        // a message's menu speaks in words of its own (the page handed over none)
        await a.page.locator('#chat-messages .bubble', { hasText: 'anyone here?' }).click();
        await expect(a.page.locator('#sc-popover .popover-item')).toHaveText(['Reply', 'Copy text', 'Edit', 'Unsend']);
        await a.page.keyboard.press('Escape');
        await expect(a.page.locator('#sc-popover')).toBeHidden();
        // in private: Ben's first message waits in Pending; accepted, they talk, and Ann's page hears of what is new
        const keys = [await a.page.evaluate(() => SealedChat.engine.getState().myPublicKey), await b.page.evaluate(() => SealedChat.engine.getState().myPublicKey)];
        await b.page.evaluate((pk) => window.__chat.write(pk, 'Ann'), keys[0]);
        await say(b.page, 'hello from the other page');
        await a.page.evaluate(() => window.__chat.view.Actions.backToList());
        await expect(a.page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 20000 });
        await a.page.evaluate((pk) => SealedChat.engine.acceptRequest(pk), keys[1]);
        await say(b.page, 'are you coming on Sunday?');
        await expect.poll(() => a.page.evaluate(() => window.__unread.at(-1)), { timeout: 20000 }).toBeGreaterThan(0);
        // a group: made on one page, its link (this page's own address) opened on the other
        const link = await a.page.evaluate(async () => { const g = await SealedChat.engine.createGroup({ name: 'Sunday crew' }); return SealedChat.engine.getInviteInfo(g.groupId).url; });
        expect(new URL(link).pathname).toBe('/club/');
        await b.page.goto(link);
        await b.page.waitForFunction(() => window.__chat, null, { timeout: 30000 });
        await expect(b.page.locator('#invite-name')).toHaveText('Sunday crew');
        await b.page.locator('#btn-invite-join').click();
        await expect(b.page.locator('#chat-name')).toHaveText('Sunday crew');
        expect(new URL(b.page.url()).hash).toBe('');
        await say(b.page, 'made it');
        await expect(row(a.page, 'Sunday crew')).toContainText('made it', { timeout: 20000 });
        for (const v of [a, b]) { expect(await v.page.evaluate(() => window.__refused)).toEqual([]); expect(v.errors).toEqual([]); }
    });

    test('<sealed-chat>: a page with no script of its own; its colours follow the device until the page says which, by an attribute; taken off the page nothing of it is left, and put back it is there again', async ({ browser }, info) => {
        const w = world();
        const body = `<sealed-chat app-name="My club"><script type="application/json">${JSON.stringify({ app: 'my-club', rooms: ROOMS })}</script></sealed-chat><script src="/chat/sealed-chat.js"></script>`;
        const a = await visitor(browser, info, w, 'Ann', page0(body), { colorScheme: 'dark' }), p = a.page;
        await a.open();
        await expect(row(p, 'Lobby')).toBeVisible({ timeout: 30000 });
        const look = () => p.evaluate(() => { const e = document.querySelector('sealed-chat'), r = e.getBoundingClientRect(); return { theme: e.getAttribute('data-sc-theme'), layer: document.getElementById('sc-layer').getAttribute('data-sc-theme'), tall: r.height >= 400, wide: r.width <= innerWidth, inside: document.documentElement.scrollWidth <= innerWidth }; });
        expect(await look()).toEqual({ theme: 'dark', layer: 'dark', tall: true, wide: true, inside: true });
        await p.emulateMedia({ colorScheme: 'light' });
        await expect.poll(async () => (await look()).theme).toBe('light');
        await p.evaluate(() => document.querySelector('sealed-chat').setAttribute('theme', 'dark'));
        expect((await look()).theme).toBe('dark');
        await p.emulateMedia({ colorScheme: 'light' });
        expect((await look()).theme).toBe('dark');                      // (the page has said which)
        // moved to another place on the page: the same chat goes on
        const me = await p.evaluate(() => SealedChat.engine.getState().myPublicKey);
        // taken off the page: its markup, its layer and its connections go
        await p.evaluate(() => { window.__e = document.querySelector('sealed-chat'); window.__e.remove(); });
        await expect.poll(() => p.evaluate(() => [document.querySelectorAll('.sc-root, #sc-layer').length, SealedChat.pool.connectedCount(), SealedChat.engine.booted])).toEqual([0, 0, false]);
        // the page is as it was; put back, the chat is the same person's again
        expect(await p.evaluate(() => getComputedStyle(document.getElementById('b')).borderTopStyle)).toBe('outset');
        await p.evaluate(() => document.body.append(window.__e));
        await expect(row(p, 'Lobby')).toBeVisible({ timeout: 30000 });
        expect(await p.evaluate(() => SealedChat.engine.getState().myPublicKey)).toBe(me);
        await row(p, 'Lobby').click();
        await say(p, 'back again');
        expect(await p.evaluate(() => window.__refused)).toEqual([]);
        expect(a.errors).toEqual([]);
    });

    test('a file that will not load is said in the chat\'s place, and Try again fetches just that one; a second mount is the same chat; another app on the same page is refused in words', async ({ browser }, info) => {
        const w = world();
        const a = await visitor(browser, info, w, 'Ann', page0(DIV), { js: js({ app: 'my-club', rooms: ROOMS }) }), p = a.page;
        let lost = true;
        await a.context.route('**/chat/core/seal.js*', (r) => (lost ? r.abort() : r.continue()));
        await a.open();
        await expect(p.locator('#chat .sealed-chat-wait')).toHaveText(/^The chat could not load \(could not load seal\.js\)\. ?Try again$/, { timeout: 20000 });
        lost = false;
        await p.locator('#chat .sealed-chat-wait button').click();
        await up(p);
        await expect(p.locator('.sealed-chat-wait')).toHaveCount(0);
        expect(a.asked.filter(x => x === '/chat/core/engine.js?v=7')).toHaveLength(1);
        expect(a.asked.filter(x => x === '/chat/core/seal.js?v=7')).toHaveLength(2);
        expect(await p.evaluate(async () => (await SealedChat.mount(document.body)) === window.__chat)).toBe(true);
        expect(await p.evaluate(async () => { window.__chat.destroy(); try { await SealedChat.mount('#chat', { app: 'another' }); return 'taken'; } catch (e) { return e.message; } })).toMatch(/started as "my-club"/);
        expect(await p.evaluate(async () => { try { await SealedChat.mount('#nowhere'); return 'taken'; } catch (e) { return e.message; } })).toBe('SealedChat.mount: there is no element #nowhere');
        expect(a.errors).toEqual([]);
    });

    test('at the same address as the skating app: another app\'s chat reads and changes nothing the skating app keeps, asks none of its relays or mailboxes, and keeps its own things under its own name', async ({ browser }, info) => {
        const w = world(), secret = { skate_identity_v1: '{"sk":"aa","pk":"bb","name":"Ann"}', skate_chat_v8: '{"groups":{"x":{"secret":"s"}}}', skate_chat_v8_keys: '{"v":1}', skate_settings_v1: '{"displayName":"Ann","chatText":"xl"}', skate_muted_v1: '["cc"]' };
        const a = await visitor(browser, info, w, 'Ann', page0(DIV), { js: js({ app: 'my-club', rooms: ROOMS }) }), p = a.page;
        await a.context.addInitScript((kept) => { for (const [k, v] of Object.entries(kept)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, secret);
        await a.open();
        await up(p);
        await row(p, 'Lobby').click();
        await say(p, 'hi');
        await p.evaluate(() => window.__chat.setTextSize('l'));
        await p.waitForTimeout(900);
        expect(await p.evaluate((ks) => Object.fromEntries(ks.map(k => [k, localStorage.getItem(k)])), Object.keys(secret))).toEqual(secret);
        expect((await p.evaluate(() => Object.keys(localStorage).filter(k => !k.startsWith('skate_')).sort()))).toEqual(['my-club_chat_v8', 'my-club_chat_v8_keys', 'my-club_identity_v1', 'my-club_settings_v1']);
        expect((await p.evaluate(async () => (await indexedDB.databases()).map(d => d.name)))).toEqual(['sealed-chat-my-club']);
        expect(w.log.connections).not.toContain(OWN);
        expect(w.asked()).not.toMatch(/aa6d5f74f41ae1b6|b21288ff0751dbe7/);
        expect(a.errors).toEqual([]);
    });

    test('a card of the page\'s own, described once: sent, drawn, its words in the list; only the fields it named arrive', async ({ browser }, info) => {
        test.skip(/dark/.test(info.project.name), 'the same in the dark');
        const w = world();
        const more = `const esc = (t) => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
            window.__up = SealedChat.mount('#chat', { app: 'my-club', rooms: ${JSON.stringify(ROOMS)}, cards: { match: { fields: { title: 20, when: 30 }, preview: 'A match', render: (m) => '<b class="match">' + esc(m.data && m.data.title) + '</b> ' + esc(m.data && m.data.when) } } }); window.__up.then(c => { window.__chat = c; });`;
        const a = await visitor(browser, info, w, 'Ann', page0(DIV), { js: more }), b = await visitor(browser, info, w, 'Ben', page0(DIV), { js: more });
        await a.open(); await b.open(); await up(a.page); await up(b.page);
        const lobby = await a.page.evaluate(() => Object.keys(SealedChat.engine.getState().groups)[0]);
        expect(await a.page.evaluate((id) => window.__chat.share({ kind: 'group', id, name: 'Lobby' }, { type: 'match', text: 'A match', data: { title: '<i>Final</i> on Sunday evening', when: '7 PM', secretly: 'x' } }), lobby)).toBe(true);
        await expect(row(b.page, 'Lobby')).toContainText('A match', { timeout: 20000 });
        await row(b.page, 'Lobby').click();
        await expect(b.page.locator('#chat-messages .match')).toHaveText('<i>Final</i> on Sund');
        expect(await b.page.evaluate((id) => SealedChat.engine.getState().groups[id].messages.find(m => m.type === 'match').data, lobby)).toEqual({ title: '<i>Final</i> on Sund', when: '7 PM' });
        for (const v of [a, b]) expect(v.errors).toEqual([]);
    });

    test('the demo page: up by itself under its own policy, its room there, its theme switch the chat\'s too, and the page fits the screen', async ({ browser }, info) => {
        const w = world();
        const a = await visitor(browser, info, w, 'Ann', '', {}), p = a.page;
        await p.goto('/chat/demo.html');
        await expect(row(p, 'Demo lobby')).toBeVisible({ timeout: 30000 });
        await row(p, 'Demo lobby').click();
        await say(p, 'hello from the demo');
        await p.locator('#theme button', { hasText: 'Dark' }).click();
        await expect.poll(() => p.evaluate(() => [document.documentElement.dataset.theme, document.getElementById('chat').getAttribute('data-sc-theme')])).toEqual(['dark', 'dark']);
        await p.locator('#theme button', { hasText: 'Light' }).click();
        await expect.poll(() => p.evaluate(() => [document.documentElement.dataset.theme, document.getElementById('chat').getAttribute('data-sc-theme')])).toEqual(['light', 'light']);
        expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await p.evaluate(() => Object.keys(localStorage).filter(k => !k.startsWith('sealed-chat-demo')))).toEqual([]);
        expect(await p.evaluate(() => window.__refused)).toEqual([]);
        expect(a.errors).toEqual([]);
        if (process.env.SKATE_TOUR) { await p.evaluate(() => window.scrollTo(0, 0)); await p.screenshot({ path: `tour-out/${process.env.SKATE_TOUR}/${info.project.name}-demo.png`, fullPage: false }); }
    });

    test('a backup (v4.4): the chat\'s own settings save one, under a password or not, and put it back in a browser that has nothing: the same person, their groups; a wrong password opens nothing; in the app beside it, which has its own, the rows are not there', async ({ browser }, info) => {
        const w = world(), opts = { app: 'My Club', rooms: ROOMS };
        const a = await visitor(browser, info, w, 'Ann', page0(DIV), { js: js(opts) }), p = a.page;
        await a.open(); await up(p);
        const me = await p.evaluate(async () => { SealedChat.engine.setDisplayName('Ann'); await SealedChat.engine.createGroup({ name: 'Sunday crew' }); return SealedChat.engine.getState().myPublicKey; });
        const settings = async (q) => { await q.evaluate(() => window.__chat.view.Actions.backToList()); await q.click('#btn-chat-settings'); };
        const read = async (d) => require('fs').readFileSync(await d.path(), 'utf8');
        await settings(p);
        await p.click('#btn-set-save');
        await p.fill('#sc-backup-pw', 'short'); await p.click('#btn-sc-backup-ok');
        await expect(p.locator('#sc-backup-error')).toHaveText('At least 8 letters, please.');
        await p.fill('#sc-backup-pw', 'five hole!'); await p.fill('#sc-backup-pw2', 'five holes'); await p.click('#btn-sc-backup-ok');
        await expect(p.locator('#sc-backup-error')).toHaveText('The two are not the same.');
        await p.fill('#sc-backup-pw2', 'five hole!');
        const [one] = await Promise.all([p.waitForEvent('download'), p.press('#sc-backup-pw2', 'Enter')]);
        expect(one.suggestedFilename()).toMatch(/^my-club-backup-\d{4}-\d\d-\d\d\.json$/);
        const locked = await read(one);
        expect([JSON.parse(locked).locked, /identity|Sunday crew/.test(locked)]).toEqual([1, false]);
        await expect(p.locator('#sc-backup-modal')).toBeHidden();
        await settings(p);
        await p.click('#btn-set-save');
        const [two] = await Promise.all([p.waitForEvent('download'), p.click('#btn-sc-backup-no')]);
        const plain = await read(two);
        expect(JSON.parse(plain).identity.name).toBe('Ann');
        // another browser, with nothing in it
        for (const [text, pw] of [[locked, 'five hole!'], [plain, null]]) {
            const b = await visitor(browser, info, w, 'new', page0(DIV), { js: js(opts) }), q = b.page;
            await b.open(); await up(q);
            await settings(q);
            await q.setInputFiles('#set-restore-file', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
            await q.click('#sc-confirm-ok');
            await expect(q.locator('.sc-toast', { hasText: 'That file could not be used' })).toBeVisible();
            await settings(q);
            await q.setInputFiles('#set-restore-file', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
            await q.click('#sc-confirm-ok');
            if (pw) {
                await q.fill('#sc-backup-pw', 'five holes'); await q.click('#btn-sc-backup-ok');
                await expect(q.locator('#sc-backup-error')).toHaveText('That password does not open it.', { timeout: 15000 });
                await q.fill('#sc-backup-pw', pw);
                await Promise.all([q.waitForEvent('load'), q.click('#btn-sc-backup-ok')]);
            } else await q.waitForEvent('load');
            await up(q);
            expect(await q.evaluate(() => [SealedChat.engine.getState().myPublicKey, SealedChat.engine.getState().myName, Object.values(SealedChat.engine.getState().privateGroups).map(g => g.name)])).toEqual([me, 'Ann', ['Sunday crew']]);
            expect(b.errors.filter(e => !/Load failed/.test(e))).toEqual([]);
        }
        expect(await p.evaluate(() => window.__refused)).toEqual([]);
        expect(a.errors).toEqual([]);
    });
});
