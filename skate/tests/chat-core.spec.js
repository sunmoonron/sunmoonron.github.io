// v4.0: the chat's core (chat/core) in the running app. The engine is no longer part of the skating app: it sits in a
// folder of its own and the app tells it who it is (projects/js/chat-host.js). What only a browser can show:
//   - the chat really comes from chat/core, the rest of the app still finds it under the names it always had, the miner
//     is the core's too (started from the app's own folder, so that the service worker keeps it as it always did), with
//     the page's own NostrTools file, and none of the frozen v3.56 files is asked for;
//   - the file that says who the app is can be lost on the way (it is one more thing to fetch): "Try again" then brings
//     the chat up as this app, and the generic names the core had meanwhile were never used for anything;
//   - the "is a DM waiting" check, with Chats off, fetches that file and the seal alone, at once, and counts with them
//     (that file lost: nothing is counted with a seal that does not know the app, and the next look counts);
//   - once the chat has been started the core takes no other configuration, switched off or not;
//   - with the service worker on, the miner and the core's file inside it are among what it keeps.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const OWN = 'wss://skate-relay.ronishbhatt.com';
const MAILBOX = 'aa6d5f74f41ae1b62ec9a51c24217cb772b39379550903b1738c6d3fcb66b217';
const NOW_S = Math.floor(new Date(NOW_ISO).getTime() / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = () => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk) }; };
const FROZEN = /\/projects\/js\/(chat-v2|sealed|moderation|nostr-core|pow-worker)\.js/;
const CORE = /\/chat\/core\/(guard|pool|seal|store|sync|meet|engine)\.js/;
// (the number behind each file's name is the app's own: read from app.js, not written down here a second time)
const APP_JS = require('fs').readFileSync(require('path').join(__dirname, '..', 'projects', 'js', 'app.js'), 'utf8');
const tok = (file) => `${file}?v=${(new RegExp(`${file.split('/').pop().replace('.', '\\.')}\\?v=(\\d+)`).exec(APP_JS) || [])[1]}`;
/** Every address the page asks for (path and query), written down as it asks. */
const listen = (page) => { const asked = []; page.on('request', (r) => { try { const u = new URL(r.url()); asked.push(u.pathname + u.search); } catch { /* no path */ } }); return asked; };
const up = (page) => page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.connectedCount() > 0, null, { timeout: 25000 });
/** What the app's names point at, and what the core was told. */
const told = (page) => page.evaluate(() => ({
    same: [SealedChat.engine === SkateChat, SealedChat.pool === SkateNostr, SealedChat.seal === SkateSeal, SealedChat.guard === SkateMod],
    mailbox: SkateSeal.MAILBOX, own: SkateNostr.OWN, relays: SkateNostr.RELAYS.length, pow: SkateMod.POW.chat,
    reactions: SkateChat.REACTIONS.join(''), rooms: Object.keys(SkateChat.getPublicRooms()).length,
    hosts: [typeof SkateChat.shareProgram, typeof SkateChat.shareGuide, typeof SkateChat.Notify.toast, SkateChat.Favorites === SkateFavorites],
    generic: Object.keys(localStorage).filter(k => /^sealed/.test(k))
}));
const AS_THIS_APP = {
    same: [true, true, true, true], mailbox: MAILBOX, own: OWN, relays: 4, pow: 8, reactions: '👍❤️😂🔥🙏⛸️', rooms: 5,
    hosts: ['function', 'function', 'function', true], generic: []
};
/** Say something in General and see a relay take it. */
async function say(page, app, words) {
    await app.view('chats');
    await expect(page.locator('#conversation-list .conv-item')).toHaveCount(5);
    await page.locator('#conversation-list .conv-item', { hasText: 'General Chat' }).click();
    await page.fill('#chat-input', words);
    await page.keyboard.press('Enter');
    await expect(page.locator('.chat-msg.mine', { hasText: words }).locator('.msg-tick:not(.pending):not(.failed)')).toBeVisible({ timeout: 20000 });
}
/**
 * A device that has opened chat before (it holds a key and a conversation with Ann) and two messages from Ann waiting
 * on our relay. → { ann, reqs, subs }: what the relay was asked, and under which names.
 */
async function twoWaiting(context) {
    const me = person(), ann = person();
    const box = (payload, ago) => S.dm(ann.sk, ann.pk, me.pk, payload, { at: NOW_S - ago }).wraps.map(w => N.finalizeEvent({ ...w.tpl, tags: [...w.tpl.tags, ['nonce', '1', '8']] }, w.sk));
    const events = [...box({ type: 'chat', text: 'Skating Friday?', fromName: 'Ann' }, 3600), ...box({ type: 'chat', text: 'Bring the kids', fromName: 'Ann' }, 1800)];
    const reqs = [], subs = [];
    await context.routeWebSocket(OWN, (ws) => {
        ws.onMessage((raw) => {
            let m;
            try { m = JSON.parse(raw); } catch { return; }
            if (m[0] !== 'REQ') return;
            reqs.push(m.slice(2));
            subs.push(m[1]);
            events.forEach(e => ws.send(JSON.stringify(['EVENT', m[1], e])));
            ws.send(JSON.stringify(['EOSE', m[1]]));
        });
    });
    await context.addInitScript(([id, chat]) => {
        if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id);
        if (!localStorage.getItem('skate_chat_v8')) localStorage.setItem('skate_chat_v8', chat);
    }, [JSON.stringify({ sk: hex(me.sk), pk: me.pk, name: 'Tester' }), JSON.stringify({ groups: {}, publicRooms: {}, threadsOwner: me.pk, dmThreads: { [ann.pk]: { name: 'Ann', messages: [], lastReadTs: (NOW_S - 86400) * 1000 } } })]);
    return { ann, reqs, subs };
}

test.describe('the chat core in the app (v4.0)', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });

    test('the chat comes from chat/core under the names it always had, the miner too (by way of the app\'s own folder), and no frozen file is asked for', async ({ page, context }) => {
        const app = await prepare(page, context, { settings: { showChats: true, showGuides: true } });
        const asked = listen(page);
        await app.open();
        await up(page);
        expect(await told(page)).toEqual(AS_THIS_APP);
        // what this device keeps is under the keys it always was (the key, the chat, who is muted)
        expect(await page.evaluate(() => { SkateChat.Mutes.toggle('f'.repeat(64), 'Someone'); return [JSON.parse(localStorage.getItem('skate_muted_v1')), !!localStorage.getItem('skate_identity_v1'), !!localStorage.getItem('skate_chat_v8')]; }))
            .toEqual([['f'.repeat(64)], true, true]);
        // the miner: started from the app's own folder (chat-miner.js: all it does is load the core's), told where the
        // page's own NostrTools file is
        const worker = page.workers().length ? null : page.waitForEvent('worker', { timeout: 10000 });
        const bits = await page.evaluate(async () => SkateMod.eventPow(await SkateMod.mine({ kind: 1, created_at: 1700000000, tags: [], content: 'x', pubkey: '0'.repeat(64) }, 8)));
        expect(bits).toBeGreaterThanOrEqual(8);
        const url = new URL((worker ? await worker : page.workers()[0]).url());
        expect([url.origin, url.pathname, url.searchParams.get('v')]).toEqual([new URL(page.url()).origin, '/skate/projects/js/chat-miner.js', '1']);
        expect(url.searchParams.get('lib')).toBe(await page.evaluate(() => document.querySelector('script[src*="nostr.bundle.js"]').src));
        await say(page, app, 'hello from the core');
        // the host's part of the API does what the engine's own did: a guide and a session shared into General (the card's
        // data, its words for older apps, the toast, the line in the chat list), the backup in its old shape, the saved count
        const gen = await page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        expect(await page.evaluate((g) => SkateChat.shareGuide({ guideId: 'g1', title: 'Sharpening', category: 'gear', excerpt: 'Every 20 hours' }, { kind: 'group', id: g, name: 'General' }), gen)).toBe(true);
        await expect(page.locator('.toast', { hasText: 'Guide shared to General 📖' })).toBeVisible();
        expect(await page.evaluate(() => SkateChat.getConversations().find(c => c.name === 'General Chat').preview)).toBe('You: 📖 shared a guide');
        expect(await page.evaluate((g) => SkateChat.shareProgram(SkateApp.S.programs[0], { kind: 'group', id: g, name: 'General' }), gen)).toBe(true);
        await expect(page.locator('.toast', { hasText: 'Shared to General 📤' })).toBeVisible();
        expect(await page.evaluate(() => SkateChat.getConversations().find(c => c.name === 'General Chat').preview)).toBe('You: 📤 shared a program');
        const [guide, session] = await page.evaluate((g) => SkateChat.getState().groups[g].messages.slice(-2).map(m => ({ type: m.type, text: m.text, status: m.status, data: m.data })), gen);
        expect(guide).toEqual({ type: 'guide', text: '📖 Sharpening', status: 'sent', data: { guideId: 'g1', title: 'Sharpening', category: 'gear', excerpt: 'Every 20 hours' } });
        expect([session.type, session.text, session.status]).toEqual(['share', '⛸️ Leisure Skate', 'sent']);
        expect(Object.keys(session.data).sort()).toEqual(['activity', 'date', 'endTime', 'location', 'official', 'programId', 'site', 'time']);
        expect(session.data.programId).toBe(await page.evaluate(() => SkateFavorites.getId(SkateApp.S.programs[0])));
        // with no place named a session goes to the group that is open, as it always did (the app itself names one each time)
        expect(await page.evaluate(() => [SkateChat.activeGroupId, SkateChat.getState().activeGroupId])).toEqual([gen, gen]);
        expect(await page.evaluate(() => SkateChat.shareProgram(SkateApp.S.programs[1]))).toBe(true);
        await expect(page.locator('.toast', { hasText: 'Shared to the chat 📤' })).toBeVisible();
        expect(await page.evaluate((g) => SkateChat.getState().groups[g].messages.slice(-1).map(m => [m.type, m.status])[0], gen)).toEqual(['share', 'sent']);
        expect(await page.evaluate(() => { const b = SkateChat.exportBundle(); return { keys: Object.keys(b), app: b.app, v: b.v, theme: b.settings.theme, favorites: b.favorites }; }))
            .toEqual({ keys: ['app', 'v', 'exportedAt', 'identity', 'settings', 'favorites', 'muted', 'groups', 'rooms', 'named', 'contacts'], app: 'toronto-skating', v: 1, theme: 'light', favorites: [] });   // (contacts, v4.0: whom its owner talks to)
        expect(await page.evaluate(() => [SkateChat.importBundle('{"app":"someone-else","v":1}'), SkateChat.getState().favoritesCount])).toEqual([{ ok: false, error: 'not a Toronto Skating backup' }, 0]);
        // what was fetched: the host's file and the seven of the core, once each, and nothing of before v4.0 (store.js and
        // sync.js since the transport's rebuild: the tables kept beside the saved chat, and "which boxes do I lack?")
        for (const f of [tok('/skate/projects/js/chat-host.js'), tok('/chat/core/guard.js'), tok('/chat/core/pool.js'), tok('/chat/core/seal.js'), tok('/chat/core/store.js'), tok('/chat/core/sync.js'), tok('/chat/core/meet.js'), tok('/chat/core/engine.js')]) expect(asked.filter(a => a === f), f).toHaveLength(1);
        expect(asked.filter(a => a.startsWith('/chat/core/') && !a.includes('pow-worker'))).toHaveLength(7);   // and no other file of the core
        // the two that have no name of the app's are there, and the engine has opened its tables with them
        expect(await page.evaluate(() => [typeof SealedChat.store.open, typeof SealedChat.sync.session])).toEqual(['function', 'function']);
        await expect.poll(() => page.evaluate(async () => (await indexedDB.databases()).map(d => d.name)), { timeout: 10000 }).toContain('sealed-chat-toronto-skating');
        expect(asked.filter(a => FROZEN.test(a))).toEqual([]);
        // the miner's two files, once each: the app's address for it, and the core's file that one loads
        expect(asked.filter(a => /chat-miner|pow-worker/.test(a)).map(a => a.replace(/&lib=.*/, '&lib=…'))).toEqual(['/skate/projects/js/chat-miner.js?v=1&lib=…', '/chat/core/pow-worker.js?v=1']);
        expect([...new Set(asked.filter(a => a.split('?')[0].endsWith('/nostr.bundle.js')))]).toEqual(['/assets/js/nostr.bundle.js?v=1']);   // one copy for the page and the miner
        // lazily loaded, so not part of what the update check compares
        expect(await page.evaluate(() => [...document.querySelectorAll('script[src*="/chat/core/"], script[src*="chat-host.js"]')].map(s => s.dataset.lazy))).toEqual(['1', '1', '1', '1', '1', '1', '1', '1']);
        expect(await page.evaluate(() => SkateApp.Actions.checkForUpdate({ force: true }))).toBeNull();
        await app.noErrors();
    });

    test('chat-host.js lost on the first try: Try again brings the chat up as this app, and the core\'s generic names were never used', async ({ page, context }) => {
        const app = await prepare(page, context, { settings: { showChats: true } });
        // (lost for as long as the test says: the app tries again by itself whenever its sections are looked at afresh)
        let lost = true, tries = 0;
        await context.route('**/projects/js/chat-host.js*', (route) => { tries++; return lost ? route.abort() : route.continue(); });
        await app.open();
        await app.view('chats');
        // (the Chats panel, not the chat's own list: the view is mounted after the code is here, so until then the panel's own line says it)
        const list = page.locator('#chats-panel');
        await expect(list).toContainText('could not load chat-host.js', { timeout: 20000 });
        await expect(page.locator('#conversation-list')).toHaveCount(0);
        // the core ran without its host meanwhile: it is there, under its own name only, and nothing was started or saved
        await expect.poll(() => page.evaluate(() => !!(window.SealedChat && SealedChat.guard && SealedChat.pool && SealedChat.seal && SealedChat.engine)), { timeout: 15000 }).toBe(true);
        expect(await page.evaluate(() => ({
            names: ['SkateChat', 'SkateNostr', 'SkateSeal', 'SkateMod'].filter(n => n in window), booted: SealedChat.engine.booted, hosted: !!SealedChat.config,
            saved: Object.keys(localStorage).filter(k => /chat|identity|sealed/.test(k))
        }))).toEqual({ names: [], booted: false, hosted: false, saved: [] });
        lost = false;
        const before = tries;
        await list.getByRole('button', { name: 'Try again' }).click();
        await up(page);
        expect(tries).toBe(before + 1);                                 // fetched once more, and that was enough
        expect(await told(page)).toEqual(AS_THIS_APP);
        expect(await page.evaluate(() => [!!localStorage.getItem('skate_identity_v1'), !!localStorage.getItem('skate_chat_v8')])).toEqual([true, true]);
        await say(page, app, 'here after a second try');
        expect((await told(page)).generic).toEqual([]);
        // (the app's start-up does not catch a chat that could not load, so the lost file is also reported as a page error: as
        // for any lazily loaded file before v4.0. Nothing else is)
        expect(app.errors.filter(e => e !== 'pageerror: could not load chat-host.js')).toEqual([]);
    });

    test('a core file lost on the first try (engine.js): Try again fetches just that one', async ({ page, context }) => {
        const app = await prepare(page, context, { settings: { showChats: true } });
        const asked = listen(page);
        let lost = true;
        await context.route('**/chat/core/engine.js*', (route) => (lost ? route.abort() : route.continue()));
        await app.open();
        await app.view('chats');
        const list = page.locator('#chats-panel');
        await expect(list).toContainText('could not load engine.js', { timeout: 20000 });
        lost = false;
        await list.getByRole('button', { name: 'Try again' }).click();
        await up(page);
        expect(await told(page)).toEqual(AS_THIS_APP);
        // the others were fetched once, whatever number of tries the lost one took
        expect([...new Set(asked.filter(a => CORE.test(a) || a.includes('chat-host.js')))].sort()).toEqual(
            [tok('/chat/core/engine.js'), tok('/chat/core/guard.js'), tok('/chat/core/meet.js'), tok('/chat/core/pool.js'), tok('/chat/core/seal.js'), tok('/chat/core/store.js'), tok('/chat/core/sync.js'), tok('/skate/projects/js/chat-host.js')]);
        expect(asked.filter(a => /\/(guard|pool|seal|store|sync|meet|chat-host)\.js/.test(a))).toHaveLength(7);
        expect(asked.filter(a => a.includes('/engine.js')).length).toBeGreaterThanOrEqual(2);
        await say(page, app, 'here after a second try');
        expect(app.errors.filter(e => e !== 'pageerror: could not load engine.js')).toEqual([]);
    });

    test('store.js lost on the first try (no name of the app\'s is missing without it): Try again fetches it, and the chat starts with its tables', async ({ page, context }) => {
        const app = await prepare(page, context, { settings: { showChats: true } });
        const asked = listen(page);
        let lost = true;
        await context.route('**/chat/core/store.js*', (route) => (lost ? route.abort() : route.continue()));
        await app.open();
        await app.view('chats');
        const list = page.locator('#chats-panel');
        await expect(list).toContainText('could not load store.js', { timeout: 20000 });
        expect(await page.evaluate(() => [typeof window.SkateChat, SkateChat.booted, 'store' in SealedChat])).toEqual(['object', false, false]);
        lost = false;
        await list.getByRole('button', { name: 'Try again' }).click();
        await up(page);
        expect(await page.evaluate(() => typeof SealedChat.store.open)).toBe('function');
        expect(asked.filter(a => a.includes('/store.js')).length).toBeGreaterThanOrEqual(2);
        expect(asked.filter(a => /\/(guard|pool|seal|sync|engine|chat-host)\.js/.test(a))).toHaveLength(6);   // the others, once each
        await say(page, app, 'here after a second try');
        expect(app.errors.filter(e => e !== 'pageerror: could not load store.js')).toEqual([]);
    });

    test('the DM check with Chats off fetches chat-host.js and the seal alone, and counts with them', async ({ page, context }) => {
        const app = await prepare(page, context);                       // Chats off, as for most visitors
        const asked = listen(page);
        // (each of the two as it is asked for, and as it arrives)
        const steps = [], which = (r) => (/\/(chat-host|seal)\.js/.exec(r.url()) || [])[1];
        page.on('request', (r) => { if (which(r)) steps.push(`asked ${which(r)}`); });
        page.on('requestfinished', (r) => { if (which(r)) steps.push(`here ${which(r)}`); });
        const { ann, reqs, subs } = await twoWaiting(context);
        await app.open();
        await expect(page.locator('#more-badge')).toHaveText('2', { timeout: 12000 });
        expect(reqs[0][0]).toEqual({ kinds: [1059], '#p': [MAILBOX], since: NOW_S - 30 * 86400, limit: 500 });
        // the two files, in that order, and the rest of the chat untouched
        const lazy = asked.filter(a => /chat-host|\/chat\/|nostr\.bundle|dmpeek/.test(a));
        expect(lazy).toEqual([tok('/skate/projects/js/dmpeek.js'), '/assets/js/nostr.bundle.js?v=1', tok('/skate/projects/js/chat-host.js'), tok('/chat/core/seal.js')]);
        // … the two asked for at once (the seal was on its way before chat-host.js had arrived): one wait after the
        // bundle, as before v4.0, and still run in that order (the seal has this app's mailbox, below)
        expect(steps.slice(0, 2)).toEqual(['asked chat-host', 'asked seal']);
        expect(steps.slice().sort()).toEqual(['asked chat-host', 'asked seal', 'here chat-host', 'here seal']);
        expect(asked.filter(a => FROZEN.test(a))).toEqual([]);
        expect(await page.evaluate(() => ({
            seal: SealedChat.seal === window.SkateSeal, mailbox: SkateSeal.MAILBOX, rest: ['engine', 'pool', 'guard'].filter(k => k in SealedChat),
            names: ['SkateChat', 'SkateNostr', 'SkateMod'].filter(n => n in window), saved: Object.keys(localStorage).filter(k => /^sealed/.test(k))
        }))).toEqual({ seal: true, mailbox: MAILBOX, rest: [], names: [], saved: [] });
        // Chats switched on from there: the rest loads around what is already here, and agrees
        await page.evaluate(() => { SkateSettings.set('showChats', true); SkateApp.Actions.applyVisibility(); });
        await up(page);
        expect(await told(page)).toEqual(AS_THIS_APP);
        expect(asked.filter(a => a.includes('chat-host.js') || a.includes('/chat/core/seal.js'))).toHaveLength(2);   // not fetched again
        await expect.poll(() => page.evaluate((pk) => (SkateChat.getState().dmThreads[pk]?.messages || []).map(m => m.text), ann.pk), { timeout: 15000 }).toEqual(['Skating Friday?', 'Bring the kids']);
        // what our relay was asked under (a relay sees these names). The check went out as 'dm-peek' until the
        // transport's rebuild: a name that told our relay "a device with Chats off". It now asks under the chat's own
        // main name, and the chat, once on, under its two as ever
        expect(subs[0]).toBe('skate-main');
        expect(subs).not.toContain('dm-peek');
        expect(subs.filter(id => id === 'skate-main').length).toBeGreaterThanOrEqual(2);   // the check's look, then the chat's own question
        expect(subs).toContain('skate-legacy');
        await app.noErrors();
    });

    test('the DM check, chat-host.js lost on its first look: nothing is opened with the seal that came without it, and the next look counts', async ({ page, context }) => {
        // The two files are asked for at once, so the seal arrives whether chat-host.js does or not, and runs without
        // it under its own generic names (another mailbox, other labels: it would open nothing of this app's).
        const app = await prepare(page, context);
        const asked = listen(page);
        await twoWaiting(context);
        let lost = true;
        await context.route('**/projects/js/chat-host.js*', (route) => (lost ? route.abort() : route.continue()));
        await app.open();
        await expect.poll(() => page.evaluate(() => !!(window.SealedChat && SealedChat.seal)), { timeout: 15000 }).toBe(true);
        expect(await page.evaluate(() => ({ named: 'SkateSeal' in window, hosted: !!SealedChat.config, badge: !document.getElementById('more-badge').classList.contains('hidden') })))
            .toEqual({ named: false, hosted: false, badge: false });
        // the next look (the page in view again, ten minutes on): chat-host.js is fetched again, hands itself to the seal
        // that is already here, and the two messages are counted
        lost = false;
        await page.clock.setFixedTime(new Date(new Date(NOW_ISO).getTime() + 11 * 60000));
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await expect(page.locator('#more-badge')).toHaveText('2', { timeout: 12000 });
        expect(await page.evaluate(() => [SealedChat.seal === window.SkateSeal, SkateSeal.MAILBOX])).toEqual([true, MAILBOX]);
        expect([asked.filter(a => a.includes('chat-host.js')).length, asked.filter(a => a.includes('/chat/core/seal.js')).length]).toEqual([2, 1]);
        await app.noErrors();                                           // (a look that fails keeps it to itself)
    });

    test('once the chat has been started the core takes no other configuration, switched off or not', async ({ page, context }) => {
        // Switched off, the engine closes its relays and keeps the rest in memory for the next start: the chat key, every
        // conversation. Handed another host's configuration then, it would start as that host with this app's key and
        // conversations and write them under that host's storage keys. So it refuses, and stays this app's.
        const app = await prepare(page, context, { settings: { showChats: true } });
        await app.open();
        await up(page);
        const me = await page.evaluate(() => SkateChat.getIdentity().pk);
        const another = () => page.evaluate(() => { try { SealedChat.configure({ app: 'other-app', ns: 'other', globals: { engine: 'OtherChat' } }); return 'taken'; } catch (e) { return e.message; } });
        const REFUSED = 'SealedChat.configure: the chat has been started on this page; a configuration is taken only before that';
        expect(await another()).toBe(REFUSED);                          // while it runs
        await page.evaluate(() => { SkateSettings.set('showChats', false); SkateApp.Actions.applyVisibility(); });
        expect(await page.evaluate(() => SkateChat.booted)).toBe(false);
        expect(await another()).toBe(REFUSED);                          // and shut down
        expect(await page.evaluate(() => ['OtherChat' in window, SealedChat.config.app, SkateSeal.MAILBOX])).toEqual([false, 'toronto-skating', MAILBOX]);
        // switched on again it is this app's chat: the same key, under this app's storage keys, and nothing under another's
        await page.evaluate(() => { SkateSettings.set('showChats', true); SkateApp.Actions.applyVisibility(); });
        await up(page);
        expect(await told(page)).toEqual(AS_THIS_APP);
        expect(await page.evaluate(() => [SkateChat.getIdentity().pk, Object.keys(localStorage).filter(k => /^(other|sealed)/.test(k))])).toEqual([me, []]);
        await say(page, app, 'still this app');
        await app.noErrors();
    });

    test.describe('with the service worker on', () => {
        test.use({ serviceWorkers: 'allow' });

        test('the miner starts from inside the folder the service worker answers for, which keeps it and the core\'s file it loads', async ({ page, context }) => {
            // Chrome gives a worker the service worker of the worker's own address, not its page's. Started from
            // /chat/core/ (as the core does by itself) the miner had none: neither it nor the NostrTools file inside it
            // reached sw.js, and both came from the network on every visit. Until v4.0 the miner sat in /skate/.
            const app = await prepare(page, context, { settings: { showChats: true } });
            await app.open();
            const scope = await page.evaluate(async () => new URL((await navigator.serviceWorker.ready).scope).pathname);
            expect(scope).toBe('/skate/');
            await page.reload();                                        // (as on a later visit: the service worker answers from the first request on)
            await up(page);
            expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
            const worker = page.workers().length ? null : page.waitForEvent('worker', { timeout: 10000 });
            expect(await page.evaluate(async () => SkateMod.eventPow(await SkateMod.mine({ kind: 1, created_at: 1700000000, tags: [], content: 'x', pubkey: '0'.repeat(64) }, 8)))).toBeGreaterThanOrEqual(8);
            const at = new URL((worker ? await worker : page.workers()[0]).url()).pathname;
            expect(at.startsWith(scope), at).toBe(true);
            // sw.js keeps a versioned file when it is the one asked for it: the miner, the core's file inside it, and the
            // one NostrTools file the page and the miner share
            const kept = () => page.evaluate(async () => {
                const out = [];
                for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) {
                    const u = new URL(r.url);
                    if (/chat-miner|pow-worker|nostr\.bundle/.test(u.pathname)) out.push(u.pathname + u.search.replace(/&lib=.*/, '&lib=…'));
                }
                return out.sort();
            });
            await expect.poll(kept, { timeout: 10000 }).toEqual(['/assets/js/nostr.bundle.js?v=1', '/chat/core/pow-worker.js?v=1', '/skate/projects/js/chat-miner.js?v=1&lib=…']);
        });
    });
});
