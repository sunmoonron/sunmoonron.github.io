// v4.0: the page's side of the chat's interface. The interface is three files of its own (chat/ui/chat.css, kit.js and
// view.js) that app.js fetches the first time the chat is wanted and mounts into the Chats panel once (app.js: mountChat).
// Here:
//  - a plain visit fetches neither; they are fetched and mounted once however often Chats goes off and on, after the
//    site's own sheets, and are no part of the release the update check compares; while the chat starts the panel
//    says what it said before v4.0 ("Loading chat…" until the first draw, "Connecting…" after it was switched off);
//  - an invite link on a device with Chats off;
//  - a file of the chat's code that cannot be fetched: the panel says so, "Try again" starts the chat (as before v4.0);
//  - one of the view's three files that cannot be fetched: nothing that never needed it stops (the chat itself, guides,
//    the feedback sheet, a name), the panel says so, "Try again" says it is loading and then brings the view into the
//    running chat, and the line about the failure never stands in the chat's own list;
//  - what the page and the view know of each other: a half-typed message, the two searches.
// (The page's own list of what it fetched, performance.getEntriesByType('resource'), is empty under the frozen clock
// these tests run on: what was asked for is written down from the requests themselves.)
const { test, expect } = require('./fixtures');

const LOADING = 'Loading chat… the first time takes a moment; after that it is instant.';
const failed = (file) => `Chat could not load (could not load ${file}). Check your connection.`;
const ROOMS = 5;                      // the conversations of a new device in the mocked world
const up = (page) => page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.connectedCount() > 0, null, { timeout: 25000 });
const inviteHash = `i=${'c4'.repeat(32)}.${Buffer.from('Pond Crew').toString('base64')}`;

/** From here on, every "loading / could not load" line as it comes to stand: on the page's own waiting line (__waited) and in the chat's list (__listed). */
const lines = (page) => page.evaluate(() => {
    window.__waited = []; window.__listed = [];
    new MutationObserver((records) => {
        for (const r of records) for (const n of r.addedNodes) {
            if (n.nodeType !== 1 || !n.matches('li.community-loading')) continue;
            (r.target.id === 'conversation-list' ? window.__listed : window.__waited).push(n.textContent);
        }
    }).observe(document.getElementById('chats-panel'), { childList: true, subtree: true });
});

test.describe('the chat view: fetched when wanted, mounted once', () => {
    test('Chats off: nothing of chat/ui is fetched and its names are safe to call; Chats on mounts it once, after the site\'s sheets', async ({ page, app }) => {
        const asked = [];
        page.on('request', r => { if (/\/chat\/ui\//.test(r.url())) asked.push(r.url()); });
        await app.open();
        await page.waitForTimeout(800);
        expect(asked).toEqual([]);
        expect(await page.evaluate(() => [...document.getElementById('chats-panel').children].map(e => e.tagName + '#' + e.id + '.' + e.className))).toEqual(['DIV#.panel-title', 'UL#chat-wait.chat-wait']);
        expect(await page.evaluate(() => document.getElementById('discover-modal') || document.getElementById('chat-input') || window.SealedChat || null)).toBeNull();
        // every kind of forwarded name, before anything of the chat exists
        const res = await page.evaluate(() => {
            const out = {};
            SkateApp.Render.chatUI({ totalGroupUnread: 0, totalDmUnread: 0 });
            for (const n of ['clearReply', 'backToList', 'focusChatInput', 'closeSearch', 'openStickers', 'loadPublicGroups', 'dismissInvite']) out[n] = SkateApp.Actions[n]();
            for (const n of ['conversations', 'activeChat', 'discoverRooms', 'replyBar']) out['R.' + n] = SkateApp.Render[n]({});
            out.badge = document.getElementById('chats-badge').className;
            return out;
        });
        expect(Object.values(res).filter(v => v !== undefined && v !== null)).toEqual(['badge hidden']);
        await app.noErrors();
        // switching Chats on mounts it once: the sheet after the site's three, both files marked as added later
        await lines(page);
        await page.evaluate(() => { SkateSettings.set('showChats', true); SkateApp.Actions.applyVisibility(); });
        await up(page);
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(ROOMS);
        // while it started the panel said what it always said, the whole time: first on the page's own line, then (the
        // same line, moved) in the chat's list, where it stood before v4.0
        expect(await page.evaluate(() => [window.__waited, window.__listed])).toEqual([[LOADING], [LOADING]]);
        expect(await page.evaluate(() => document.getElementById('chat-wait'))).toBeNull();
        expect(await page.evaluate(() => [...document.getElementById('chats-panel').children].map(e => e.tagName + '#' + e.id))).toEqual(['DIV#', 'DIV#chats-list-mode', 'DIV#chats-convo-mode']);
        const sheets = await page.evaluate(() => [...document.querySelectorAll('link[rel=stylesheet]')].map(l => [l.getAttribute('href').split('?')[0].split('/').pop(), l.dataset.lazy || '']));
        expect(sheets.map(s => s[0]).slice(0, 3)).toEqual(['style.css', 'style-additions.css', 'style-v3.css']);
        expect(sheets.filter(s => s[0] === 'chat.css')).toEqual([['chat.css', '1']]);
        expect(await page.evaluate(() => [...document.querySelectorAll('script[src*="chat/ui/view.js"]')].map(s => s.dataset.lazy))).toEqual(['1']);
        expect(asked.filter(u => /view\.js/.test(u)).length).toBe(1);
        expect(asked.filter(u => /chat\.css/.test(u)).length).toBe(1);
        // (the third file: the chat's own menus, sheets and notices, which were this app's until the chat drew its own)
        expect(asked.filter(u => /kit\.js/.test(u)).length).toBe(1);
        expect(await page.evaluate(() => [...document.querySelectorAll('script[src*="chat/ui/kit.js"]')].map(s => s.dataset.lazy))).toEqual(['1']);
        // the update check is not fooled by the two files
        expect(await page.evaluate(() => SkateApp.Actions.checkForUpdate({ force: true }))).toBeNull();
        await expect(page.locator('#update-bar')).toBeHidden();
        // off and on again: still one view, one sheet, the same rows, nothing fetched again
        await page.evaluate(() => { SkateSettings.set('showChats', false); SkateApp.Actions.applyVisibility(); });
        await page.waitForFunction(() => !SkateChat.booted);
        await page.evaluate(() => { SkateSettings.set('showChats', true); SkateApp.Actions.applyVisibility(); });
        await up(page);
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(ROOMS);
        expect(await page.evaluate(() => [document.querySelectorAll('#chats-list-mode').length, document.querySelectorAll('#discover-modal').length, document.querySelectorAll('link[href*="chat.css"]').length])).toEqual([1, 1, 1]);
        expect(asked.length).toBe(4);
        // switched off the list said "Connecting…", and nothing more on the way back (as before v4.0)
        expect(await page.evaluate(() => [window.__waited, window.__listed])).toEqual([[LOADING], [LOADING, 'Connecting…']]);
        await app.noErrors();
    });

    test('an invite link on a device with Chats off: the question comes up without the chat starting; Escape and a tap beside it let go of it; joining starts the chat', async ({ page, app }) => {
        await app.open(`/skate/#${inviteHash}`);
        await expect(page.locator('#invite-modal')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('#invite-name')).toHaveText('Pond Crew');
        expect(await page.evaluate(() => [SkateChat.booted, document.body.classList.contains('hide-chats'), getComputedStyle(document.getElementById('invite-name')).fontWeight])).toEqual([false, true, '700']);
        await page.keyboard.press('Escape');
        await expect(page.locator('#invite-modal')).toBeHidden();
        expect(await page.evaluate(() => location.hash)).toBe('');
        // again, and a tap beside the window does the same
        await page.evaluate((h) => { location.hash = h; }, inviteHash);
        await expect(page.locator('#invite-modal')).toBeVisible();
        await page.locator('#invite-modal').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('#invite-modal')).toBeHidden();
        expect(await page.evaluate(() => location.hash)).toBe('');
        // and joining
        await page.evaluate((h) => { location.hash = h; }, inviteHash);
        await expect(page.locator('#invite-modal')).toBeVisible();
        await page.locator('#btn-invite-join').click();
        await page.waitForFunction(() => SkateChat.booted, null, { timeout: 25000 });
        await expect(page.locator('#chat-title')).toContainText('Pond Crew', { timeout: 15000 });
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        expect(await page.evaluate(() => [SkateSettings.get('showChats'), location.hash])).toEqual([true, '']);
        // Escape walks back: the conversation, then nothing
        await page.keyboard.press('Escape');
        await expect(page.locator('#chats-list-mode')).toBeVisible();
        await app.noErrors();
    });

    test('an invite link while the view cannot be fetched says so; when Chats comes on the list says "Loading chat…" until the first draw, never the old failure line', async ({ page, context, app }) => {
        let fail = true;
        await context.route('**/chat/ui/view.js*', (route) => (fail ? route.abort() : route.continue()));
        await app.open(`/skate/#${inviteHash}`);
        await expect(page.locator('#toast-container .toast', { hasText: 'Could not load the chat code for this invite' })).toBeVisible({ timeout: 20000 });
        // the line waits in the panel (hidden: Chats is off); nothing of the chat started, and there is no window to ask in
        await expect(page.locator('#chat-wait li.community-loading p')).toHaveText(failed('view.js'));
        expect(await page.evaluate(() => [SkateChat.booted, !!document.getElementById('invite-modal')])).toEqual([false, false]);
        await lines(page);
        fail = false;
        await page.evaluate(() => { SkateSettings.set('showChats', true); SkateApp.Actions.applyVisibility(); });
        await up(page);
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(ROOMS);
        // while the view was fetched the page's own line said so; that line then stood in the chat's list until the chat drew
        expect(await page.evaluate(() => [window.__waited, window.__listed, document.getElementById('chat-wait')])).toEqual([[LOADING], [LOADING], null]);
        await app.noErrors();
    });
});

test.describe('the chat\'s code cannot be fetched', () => {
    test('the panel says so and nothing of the view is asked for; "Try again" says it is loading and starts the chat (as before v4.0)', async ({ page, context, app }) => {
        let fail = true, gate = Promise.resolve(), open = () => {};
        await context.route('**/projects/js/guides.js*', async (route) => { const no = fail; await gate; return no ? route.abort() : route.continue(); });
        const asked = [];
        page.on('request', r => { if (/\/chat\/ui\//.test(r.url())) asked.push(r.url()); });
        await app.open();
        await page.evaluate(() => { SkateSettings.set('showChats', true); SkateApp.Actions.applyVisibility(); });
        await app.view('chats');
        const line = page.locator('#chat-wait li.community-loading');
        await expect(line.locator('p')).toHaveText(failed('guides.js'), { timeout: 20000 });
        await expect(line.locator('button')).toHaveText('Try again');
        expect(await page.evaluate(() => [!!window.SkateGuides, !!(window.SkateChat && SkateChat.booted)])).toEqual([false, false]);
        expect(asked).toEqual([]);
        await lines(page);
        fail = false; gate = new Promise((r) => { open = r; });
        await line.locator('button').click();
        await expect(line.locator('p')).toHaveText(LOADING);
        await expect(line.locator('button')).toHaveCount(0);
        open();
        await up(page);
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(ROOMS);
        expect(await page.evaluate(() => [window.__waited, window.__listed, document.getElementById('chat-wait')])).toEqual([[LOADING], [LOADING], null]);
        expect(asked.length).toBe(4);
        await app.noErrors();
    });
});

test.describe('the chat view cannot be fetched: Guides on, Chats off', () => {
    test.use({ settings: { showGuides: true } });

    test('the chat starts without it: guides, words for a guide, the feedback sheet and a name work; "Share to chat" does nothing', async ({ page, context, app }) => {
        await context.route('**/chat/ui/view.js*', (route) => route.abort());
        await app.open();
        await up(page);
        expect(await page.evaluate(() => [!!document.getElementById('chats-list-mode'), !!document.getElementById('share-modal'), document.getElementById('chats-badge').classList.contains('hidden')])).toEqual([false, false, true]);
        // guides
        await app.view('guides');
        await expect(page.locator('#guides-list')).toContainText('No guides here yet', { timeout: 20000 });
        // words for a guide or a comment: with nothing to ask about they are fine at once, as they always were. A private
        // group's link needs the question and the question needs the view: the words stay, and it says why
        expect(await page.evaluate(() => SkateApp.Actions.okToPost('Sharpen them every ten skates', 'Guides are'))).toBe(true);
        const url = await page.evaluate(async () => (await SkateChat.createGroup({ name: 'Rink Rats' })).invite.url);
        expect(await page.evaluate((u) => SkateApp.Actions.okToPost(`Come and find us ${u}`, 'Guides are'), url)).toBe(false);
        await expect(page.locator('#toast-container .toast', { hasText: 'Could not load the chat code. Try again online.' })).toBeVisible();
        // "Share to chat" on a session or a guide: no window to open, and no error
        expect(await page.evaluate(() => SkateApp.Actions.openSharePicker({ type: 'guide', payload: { guideId: 'g1', title: 'Renting skates', category: 'gear', excerpt: 'Where to rent' } }))).toBeUndefined();
        // the feedback sheet
        await page.click('#btn-more'); await page.click('#btn-feedback');
        await expect(page.locator('#devchat-modal')).toBeVisible();
        await page.fill('#devchat-input', 'the chat list is empty here');
        await page.click('#devchat-send');
        await expect(page.locator('#devchat-messages .devchat-msg.mine')).toContainText('the chat list is empty here');
        await page.click('#devchat-close');
        // a name
        await page.click('#btn-more'); await page.click('#btn-settings');
        await page.fill('#settings-name', 'Robin');
        await page.click('#btn-save-name');
        await expect(page.locator('#toast-container .toast', { hasText: 'Name updated' })).toBeVisible();
        expect(await page.evaluate(() => SkateChat.getState().myName)).toBe('Robin');
        await page.click('#btn-settings-close');
        // and the Chats panel (not shown: Chats is off) holds the line for when it is
        await expect(page.locator('#chat-wait li.community-loading p')).toHaveText(failed('view.js'));
        await app.noErrors();
    });
});

test.describe('the chat view cannot be fetched: Chats on', () => {
    test.use({ settings: { showChats: true } });

    for (const lost of ['view.js', 'chat.css', 'kit.js', 'qr.js']) {
        test(`${lost}: the panel says so; "Try again" says it is loading, then the chat is there, drawn at once`, async ({ page, context, app }) => {
            let fail = true, gate = Promise.resolve(), open = () => {};
            const hold = () => { gate = new Promise((r) => { open = r; }); };
            await context.route(`**/chat/ui/${lost}*`, async (route) => { const no = fail; await gate; return no ? route.abort() : route.continue(); });
            await app.open();
            await up(page);                              // the chat is up; only its view is missing
            await app.view('chats');
            const line = page.locator('#chat-wait li.community-loading');
            await expect(line.locator('p')).toHaveText(failed(lost));
            await expect(line.locator('button')).toHaveText('Try again');
            expect(await line.evaluate(e => { const s = getComputedStyle(e); return [s.display, s.textAlign, s.paddingTop, s.fontSize, getComputedStyle(e.parentElement).listStyleType]; })).toEqual(['flex', 'center', '28px', '13px', 'none']);
            // nothing of the view is in the page, and the tag that failed is gone (the other three files' stay)
            expect(await page.evaluate(() => [!!document.getElementById('chats-list-mode'), !!document.getElementById('discover-modal'), document.querySelectorAll('link[href*="chat/ui/"], script[src*="chat/ui/"]').length])).toEqual([false, false, 3]);
            await lines(page);
            // still out of reach: "Loading chat…" while it is asked for, then the same words again
            hold();
            await line.locator('button').click();
            await expect(line.locator('p')).toHaveText(LOADING);
            await expect(line.locator('button')).toHaveCount(0);
            open();
            await expect(line.locator('p')).toHaveText(failed(lost));
            // and now it can be had
            fail = false; hold();
            await line.locator('button').click();
            await expect(line.locator('p')).toHaveText(LOADING);
            open();
            await expect(page.locator('#conversation-list .conv-item')).toHaveCount(ROOMS);
            // the line that moved into the chat's list was the one about loading, and the first draw took it away
            expect(await page.evaluate(() => [window.__waited, window.__listed, document.getElementById('chat-wait'), document.querySelectorAll('#conversation-list .community-loading').length]))
                .toEqual([[LOADING, failed(lost) + 'Try again', LOADING], [LOADING], null, 0]);
            expect(await page.evaluate(() => [document.querySelectorAll('link[href*="chat/ui/chat.css"]').length, document.querySelectorAll('script[src*="chat/ui/view.js"]').length, document.querySelectorAll('script[src*="chat/ui/kit.js"]').length, document.querySelectorAll('script[src*="chat/ui/qr.js"]').length, document.querySelectorAll('#chats-list-mode').length, document.querySelectorAll('#discover-modal').length])).toEqual([1, 1, 1, 1, 1, 1]);
            // it is the chat: a conversation opens, and no relay is missing
            await page.locator('#conversation-list .conv-item').first().click();
            await expect(page.locator('#chats-convo-mode')).toBeVisible();
            await expect(page.locator('#chat-netbar')).toBeHidden();
            await app.noErrors();
        });
    }

    test('a notification\'s tap asks for the view once more: the panel with what is missing, or the conversation', async ({ page, context, app }) => {
        let fail = true;
        await context.route('**/chat/ui/view.js*', (route) => (fail ? route.abort() : route.continue()));
        await app.open();
        await up(page);
        const conv = await page.evaluate(() => { const c = SkateChat.getConversations()[0]; return { kind: c.kind, id: c.id, name: c.name }; });
        // still out of reach
        await page.evaluate((c) => SkateApp.Actions.jumpToConversation(c.kind, c.id), conv);
        await expect(page.locator('#chats-panel')).toBeVisible();
        await expect(page.locator('#chat-wait li.community-loading p')).toHaveText(failed('view.js'));
        await expect(page.locator('#chat-wait li.community-loading button')).toHaveText('Try again');
        // within reach again
        fail = false;
        await page.evaluate((c) => SkateApp.Actions.jumpToConversation(c.kind, c.id), conv);
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        await expect(page.locator('#chat-title')).toContainText(conv.name);
        expect(await page.evaluate(() => [document.getElementById('chat-wait'), document.querySelectorAll('#conversation-list .conv-item').length])).toEqual([null, ROOMS]);
        await app.noErrors();
    });
});

test.describe('the page and the view: what each knows of the other', () => {
    test.use({ settings: { showChats: true } });

    test('a half-typed message keeps the app from reloading itself', async ({ page, app }) => {
        await app.open();
        await up(page);
        await app.view('chats');
        await page.locator('#conversation-list .conv-item').first().click();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        await page.fill('#chat-input', 'see you at');
        await page.route(/\/skate\/\?fresh=/, async (route) => {
            const res = await route.fetch();
            const html = (await res.text()).replace(/app\.js\?v=(\d+)/, (m, n) => `app.js?v=${+n + 1}`);
            await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-type': 'text/html' } });
        });
        await page.evaluate(() => { window.__same = true; });
        await page.evaluate(() => SkateApp.Actions.refreshPrograms());
        await expect(page.locator('#toast-container .toast', { hasText: 'Finish your message, then tap Update at the top.' })).toBeVisible();
        await page.waitForTimeout(1200);                 // (a reload would come 900 ms after the check)
        expect(await page.evaluate(() => [window.__same, document.getElementById('chat-input').value])).toEqual([true, 'see you at']);
        await app.noErrors();
    });

    test('the search inside a conversation and the schedule\'s search no longer share a name', async ({ page, app }) => {
        await app.open();
        await up(page);
        await app.view('chats');
        await page.locator('#conversation-list .conv-item').first().click();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        // the schedule's search text survives the chat's search being opened and closed (it was wiped, and the schedule's filter then broke)
        await page.evaluate(() => { document.getElementById('search-input').value = 'alpha'; document.getElementById('search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });
        expect(await page.evaluate(() => SkateApp.S.search)).toBe('alpha');
        await page.evaluate(() => { SkateApp.Actions.openSearch(); SkateApp.Actions.closeSearch(); SkateApp.Render.chatUI(SkateChat.getState()); SkateApp.Actions.applyFilters(true); });
        expect(await page.evaluate(() => [SkateApp.S.search, typeof SkateApp.S.chatOpen])).toEqual(['alpha', 'undefined']);
        await app.noErrors();
    });
});
