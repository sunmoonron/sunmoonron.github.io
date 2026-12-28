// v4.0, track C (correctness and trust), on the relay world (relay-world.js, trust-tools.js).
// Stage C1: nothing is lost.
//   - a new chat identity, or a pasted key, from Settings before the chat was ever opened in a visit used to save an
//     empty chat over every group and conversation (ID-1);
//   - a backup imported while the chat runs was saved over before the page reloaded, by this tab or another one, and
//     one that could not be used had already replaced the key (BKP-1);
//   - with fifty requests waiting nobody new could reach this device (REQ-1);
//   - a full store was silent, cut every conversation alike and could lose a group's key (QUOTA-1 / C5);
//   - two tabs undid each other's joins, leaves, blocks and settings (TAB-1);
//   - a group that moved to a new key could not read its own earlier history again, and removing someone twice split
//     it (MOVE-1);
//   - the other side of a conversation could spoil a photo, and photos were not held to the app's own limits
//     (PHOTO-1 / C8).
// Stage C2: what only one device knows, and times.
//   - a disappearing timer reached only the devices that saw the one message that set it (TTL-1);
//   - a message typed with no signal was swept away unsent, or sent later with minutes to live, and what had ended
//     sat readable in storage until the chat next ran (TTL-2);
//   - a backup forgot who made each group, what was listed, every timer and whom its owner talks to, and the maker of
//     a public group could not take it off the list from a new phone (BKP-2 / D9 / LIST-1);
//   - after a change of chat key, Unsend and Edit on earlier group messages only pretended (ID-2);
//   - any member could pass for a group's maker with one line (C1 / SEC-1);
//   - a message could be dated years ahead, or a week back, on its sender's say-so (C2 / SEC-2 / D6 / TIME-1);
//   - a message sent again after a lost answer showed twice (SEND-1, the receiving half).
// Stage C3: who is believed, and the small things.
//   - a group's id was taken for proof of which group it is: a main room's own key came in as a "private group", and a
//     second secret made to have the id of a room or of a group took its place (C6 / A11 / GID-1 / SEC-5 / SEC-6);
//   - names were kept as sent, and a rename put its sender's own words into a line of the app's (C7 / SEC-11 / SEC-12);
//   - every old-style event on the relay was kept in memory, and a long run of punctuation after a link cost millions
//     of steps (C9);
//   - "Meet at 455 King" would not send (MOD-1);
//   - the copy-over forgot the newest old events when there were many, and a second tab joined a long run (D10 / MIG-1);
//   - the chat switched off and on again no longer told the feedback sheet of anything (LIFE-1).
// Each case failed on the engine as it stood before its fix.
const crypto = require('crypto');
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world } = require('./relay-world');
const T = require('./trust-tools');
const { S, hex, person } = T;

const NOW = new Date(NOW_ISO).getTime();
const NOW_S = Math.floor(NOW / 1000);
const CHAT = 'skate_chat_v8', IDENTITY = 'skate_identity_v1', KEYS = 'skate_chat_v8_keys', MUTED = 'skate_muted_v1';

const contexts = [];
/** Every group of tests in this file: run once (on a computer, in the light theme), with a long time limit, and each test's browsers closed after it. */
function once() {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(180000);
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });
}

/**
 * A device: its own browser context on the relay world, the person's chat key, and what an earlier visit saved
 * (`chat`). boot: wait for the chat to be up (a device with Chats off, the default here, has none until asked).
 */
async function device(browser, w, who, { settings = { showChats: true }, chat = null, boot = settings.showChats === true } = {}) {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    const app = await prepare(page, context, { settings });
    await w.attach(context, who.name);
    await context.addInitScript(([id, saved]) => {
        if (sessionStorage.getItem('seeded')) return;         // (once a tab: a reload keeps what the app itself saved, or lost)
        sessionStorage.setItem('seeded', '1');
        if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id);
        if (saved && !localStorage.getItem('skate_chat_v8')) localStorage.setItem('skate_chat_v8', saved);
    }, [JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }), chat ? JSON.stringify(chat) : null]);
    await app.open();
    const d = { context, page, app, who };
    d.up = () => page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
    if (boot) await d.up();
    d.stored = (key = CHAT) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), key);
    d.msgs = (id) => page.evaluate((x) => ((SkateChat.getState().groups[x] || SkateChat.getState().dmThreads[x])?.messages || []), id);
    d.texts = async (id) => (await d.msgs(id)).map(m => (m.type === 'image' ? (m.data?.src ? '[photo]' : '[no photo]') : m.text));
    d.has = (id, text) => async () => (await d.msgs(id)).some(m => m.text === text);
    d.gen = () => page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
    d.settings = async () => { await page.click('#btn-more'); await page.click('#btn-settings'); };
    return d;
}
/** What a phone that has used the chat holds: a private group with its key, a conversation, and what was set and cleared. */
function savedChat(me, friend, g) {
    return {
        groups: { [g.gid]: { id: g.gid, name: 'Friday crew', secret: g.secret, owner: friend.pk, roster: { [friend.pk]: { name: friend.name, last: 0 } }, connected: false, lastReadTs: NOW, createdAt: NOW - 86400000,
            messages: [{ id: 'a'.repeat(64), type: 'chat', text: 'see you at 7', from: friend.name, fromPubkey: friend.pk, mine: false, ts: NOW - 3600000, status: 'sent', sealed: true }] } },
        publicRooms: {}, publicRoomSecrets: {}, seededRooms: true, pendingRooms: [],
        dmThreads: { [friend.pk]: { name: friend.name, accepted: true, lastReadTs: NOW, messages: [{ id: 'b'.repeat(64), type: 'chat', text: 'bring the thermos', from: friend.name, mine: false, ts: NOW - 7200000, status: 'sent', sealed: true }] } },
        threadsOwner: me.pk, dmArchive: {}, activeGroupId: null, activeIsPublic: false, sync: null, migration: {},
        invites: { owner: me.pk, items: {} }, hiddenListings: ['abcdefabcdef'], requestsV: 1, movedGroups: {},
        notif: { [`g:${g.gid}`]: { mode: 'off', until: 0, at: NOW - 1000 } }, gone: { 'g:ffffffffffff': NOW - 5000 }, v347: 1
    };
}

test.describe('chat v4.0, nothing is lost', () => {
    once();

    // ---------- ID-1 ----------
    test('a fresh chat identity from Settings, before the chat was opened in this visit: every group is still there, with its key, and what was set and cleared', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await device(browser, w, A, { settings: {}, chat: savedChat(A, B, g) });      // Chats and Guides both off
        expect(await a.page.evaluate(() => typeof window.SkateChat)).toBe('undefined');          // nothing of the chat is here
        await a.settings();
        a.page.once('dialog', (x) => x.accept());
        await a.page.click('#btn-reset-key');
        await expect(a.page.locator('.toast', { hasText: 'New identity' })).toBeVisible({ timeout: 20000 });
        const id = await a.stored(IDENTITY);
        await expect.poll(async () => (await a.stored()).threadsOwner, { timeout: 15000 }).toBe(id.pk);     // (a save waits half a second)
        const chat = await a.stored();
        expect(Object.keys(chat.groups)).toEqual([g.gid]);
        expect([chat.groups[g.gid].secret, chat.groups[g.gid].name, chat.groups[g.gid].owner, chat.groups[g.gid].messages.length]).toEqual([g.secret, 'Friday crew', B.pk, 1]);
        expect(id.pk).toMatch(/^[0-9a-f]{64}$/);
        expect(id.pk).not.toBe(A.pk);
        expect(id.name).toBe('Ann');                                    // the name the person had chosen stays
        expect([chat.notif[`g:${g.gid}`].mode, chat.gone['g:ffffffffffff'], chat.hiddenListings, chat.seededRooms]).toEqual(['off', NOW - 5000, ['abcdefabcdef'], true]);
        // private conversations belong to the key that had them: set aside, not thrown away
        expect([Object.keys(chat.dmThreads), chat.threadsOwner, chat.dmArchive[A.pk][B.pk].messages.length]).toEqual([[], id.pk, 1]);
        // and with Chats switched on the group is in the list, as the new identity
        await a.page.click('#settings-sections [data-vis="showChats"]');
        await a.page.click('#btn-settings-close');
        await a.up();
        expect(await a.page.evaluate((x) => { const s = SkateChat.getState(); return [s.myPublicKey !== x.me, s.myName, Object.keys(s.privateGroups), s.privateGroups[x.gid].messages.some(m => m.text === 'see you at 7')]; }, { me: A.pk, gid: g.gid }))
            .toEqual([true, 'Ann', [g.gid], true]);
        await a.app.view('chats');
        await expect(a.page.locator('#conversation-list')).toContainText('Friday crew');
        await a.app.noErrors();
    });

    test('a key pasted into Settings before the chat was opened, with the chat slow to come up: every group is still there', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), g = T.newGroup();
        const a = await device(browser, w, A, { settings: {}, chat: savedChat(A, B, g) });
        // the chat's screens take a while to arrive (a slow connection): the chat starts later than a save takes
        await a.context.route('**/chat/ui/view.js*', async (route) => { await new Promise(r => setTimeout(r, 1800)); await route.continue(); });
        await a.settings();
        a.page.once('dialog', (x) => x.accept(hex(C.sk)));
        await a.page.click('#btn-import-key');
        await expect(a.page.locator('.toast', { hasText: 'Identity set' })).toBeVisible({ timeout: 20000 });
        await a.up();
        await expect.poll(async () => (await a.stored()).threadsOwner, { timeout: 15000 }).toBe(C.pk);
        await a.page.waitForTimeout(700);                               // (and the save after the chat came up)
        const id = await a.stored(IDENTITY), chat = await a.stored();
        expect([Object.keys(chat.groups), chat.groups[g.gid]?.secret, chat.threadsOwner, chat.dmArchive[A.pk]?.[B.pk]?.messages.length]).toEqual([[g.gid], g.secret, C.pk, 1]);
        expect([id.pk, id.name]).toEqual([C.pk, 'Ann']);
        expect(await a.page.evaluate((gid) => { const s = SkateChat.getState(); return [s.myPublicKey, Object.keys(s.privateGroups), s.privateGroups[gid]?.messages.length]; }, g.gid)).toEqual([C.pk, [g.gid], 1]);
        await a.app.noErrors();
    });

    // ---------- BKP-1 ----------
    /** A backup as Export writes it: someone's key, a group, a room, a block, the app's own settings. */
    const backup = (who, groups, more = {}) => JSON.stringify({ app: 'toronto-skating', v: 1, exportedAt: new Date(NOW).toISOString(), identity: { sk: hex(who.sk), name: who.name },
        settings: { timeFormat: '24h' }, favorites: [], muted: ['c'.repeat(64)], groups, rooms: ['general'], ...more });
    const entry = (g, name = 'Crew') => ({ name, secret: g.secret, hasPassword: false, inviteEnc: null, createdAt: NOW - 1000 });

    test('a backup imported while the chat runs: nothing that runs on saves over it, and the page reloads into it', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), g = T.newGroup();
        const a = await device(browser, w, A), gen = await a.gen();
        // the chat goes on until the page reloads: a setting (saved at once), a new name (saves the key), a block, a message
        const res = await a.page.evaluate(([text, room]) => {
            const r = SkateChat.importBundle(text);
            SkateChat.setNotif('group', room, 'all');
            SkateChat.setDisplayName('Zed');
            SkateChat.Mutes.toggle('d'.repeat(64), 'Dee');
            return r;
        }, [backup(B, { [g.gid]: entry(g) }), gen]);
        expect(res.ok).toBe(true);
        T.post(w, C, gen, T.GENERAL, { type: 'chat', text: 'while it reloads' });
        await expect.poll(a.has(gen, 'while it reloads'), { timeout: 15000 }).toBe(true);
        await a.page.waitForTimeout(1200);
        const chat = await a.stored(), id = await a.stored(IDENTITY);
        expect([Object.keys(chat.groups), chat.groups[g.gid]?.secret, chat.threadsOwner, chat.pendingRooms]).toEqual([[g.gid], g.secret, B.pk, ['general']]);
        expect(id).toEqual({ sk: hex(B.sk), pk: B.pk, name: 'Ben' });
        expect(await a.stored(MUTED)).toEqual(['c'.repeat(64)]);
        // the reload the app does next: this device is Ben now, in his group and in General
        await a.page.reload();
        await a.up();
        expect(await a.page.evaluate(() => { const s = SkateChat.getState(); return [s.myPublicKey, Object.keys(s.privateGroups), Object.values(s.publicRooms).some(r => r.roomKey === 'general'), SkateChat.Mutes.has('c'.repeat(64))]; }))
            .toEqual([B.pk, [g.gid], true, true]);
        await a.app.noErrors();
    });

    test('a backup that cannot be written leaves this device as it was, its key first of all; a group whose key does not match its id, or is a main room\'s, is left out', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup(), g2 = T.newGroup(), g3 = T.newGroup();
        const a = await device(browser, w, A), gen = await a.gen();
        await a.page.evaluate(() => SkateChat.Mutes.toggle('e'.repeat(64), 'Eve'));
        const raw = () => a.page.evaluate((keys) => keys.map(k => localStorage.getItem(k)), [CHAT, IDENTITY, MUTED]);
        await T.smallStore(a.page);
        await a.page.evaluate(() => { window.__room = 10; });           // the store is full: the chat cannot be written
        const before = await raw();
        const res = await a.page.evaluate((text) => SkateChat.importBundle(text), backup(B, { [g.gid]: entry(g) }));
        expect(res.ok).toBe(false);
        expect(await raw()).toEqual(before);                            // the key, the chat and the block list as they were
        expect(res.error).toContain('storage is full');
        // and the chat saves again afterwards (it is not left waiting for a reload that does not come)
        await a.page.evaluate(([room]) => { window.__room = Infinity; SkateChat.setNotif('group', room, 'all'); }, [gen]);
        expect((await a.stored()).notif[`g:${gen}`].mode).toBe('all');
        expect((await a.stored(IDENTITY)).pk).toBe(A.pk);
        // the chat goes in and the key, written last, does not: the chat and the block list are put back as they were
        const mid = await raw();
        await T.refuse(a.page, IDENTITY);
        const res2 = await a.page.evaluate((text) => SkateChat.importBundle(text), backup(B, { [g.gid]: entry(g) }));
        expect([res2.ok, res2.error]).toEqual([false, 'this device\'s storage is full']);
        expect(await raw()).toEqual(mid);
        await a.page.evaluate((k) => { window.__refuse[k] = false; }, IDENTITY);

        // entries that are not a group: no entry at all, a key under another id, a main room's key; one written in capitals is the same group
        const odd = backup(B, { [g.gid]: entry(g), 'aaaaaaaaaaaa': entry(g2, 'Planted'), [g2.gid]: null, [gen]: { ...entry(g), secret: T.GENERAL, name: 'Not private' }, [g3.gid]: { ...entry(g3, 'Loud'), secret: g3.secret.toUpperCase() } });
        expect(await a.page.evaluate((text) => SkateChat.importBundle(text), odd)).toEqual({ ok: true, groups: 2, skipped: 3, contacts: 0 });
        const chat = await a.stored();
        expect(Object.keys(chat.groups).sort()).toEqual([g.gid, g3.gid].sort());
        expect([chat.groups[g3.gid].secret, chat.groups[g3.gid].name, (await a.stored(IDENTITY)).pk]).toEqual([g3.secret, 'Loud', B.pk]);
        await a.app.noErrors();
    });

    test('another tab of the same device does not save over an imported backup: it stops saving and says so', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), g = T.newGroup();
        const a = await device(browser, w, A), gen = await a.gen();
        const b = await T.secondTab(a.context);
        expect((await a.page.evaluate((text) => SkateChat.importBundle(text), backup(B, { [g.gid]: entry(g) }))).ok).toBe(true);
        // the other tab still runs as Ann: a setting, a name, a block, a message
        await expect(b.page.locator('.toast', { hasText: 'Reload this page' })).toBeVisible({ timeout: 15000 });    // (it has heard of the import)
        await b.page.evaluate(([room]) => { SkateChat.setNotif('group', room, 'all'); SkateChat.setDisplayName('Zed'); SkateChat.Mutes.toggle('d'.repeat(64), 'Dee'); }, [gen]);
        T.post(w, C, gen, T.GENERAL, { type: 'chat', text: 'for the other tab' });
        await expect.poll(() => b.page.evaluate((x) => SkateChat.getState().groups[x].messages.some(m => m.text === 'for the other tab'), gen), { timeout: 15000 }).toBe(true);
        await b.page.waitForTimeout(1200);
        const chat = await a.stored();
        expect([Object.keys(chat.groups), chat.threadsOwner]).toEqual([[g.gid], B.pk]);
        expect(await a.stored(IDENTITY)).toEqual({ sk: hex(B.sk), pk: B.pk, name: 'Ben' });
        expect(await a.stored(MUTED)).toEqual(['c'.repeat(64)]);
        expect(b.errors).toEqual([]);
        await a.app.noErrors();
    });

    // ---------- REQ-1 ----------
    test('fifty requests waiting: a new person still gets through, and the oldest request makes room', async ({ browser }) => {
        const w = world(), A = person('Ann');
        const a = await device(browser, w, A);
        const strangers = Array.from({ length: 50 }, (_, i) => person(`Stranger ${i}`));
        strangers.forEach((p, i) => T.dm(w, p, A, { type: 'chat', text: `hello ${i}` }, NOW_S - 3600 + i));
        const waiting = () => a.page.evaluate(() => SkateChat.getRequests().dms.map(r => r.pk));
        await expect.poll(async () => (await waiting()).length, { timeout: 30000 }).toBe(50);
        const N1 = person('Newcomer');
        T.dm(w, N1, A, { type: 'chat', text: 'can you hear me?' }, NOW_S - 60);
        await expect.poll(a.has(N1.pk, 'can you hear me?'), { timeout: 15000 }).toBe(true);
        let reqs = await waiting();
        expect([reqs.length, reqs[0], reqs.includes(strangers[0].pk), reqs.includes(strangers[1].pk)]).toEqual([50, N1.pk, false, true]);
        // a record of an old message from someone new (what an app sends when it copies its old messages over) the same
        const N2 = person('Old friend');
        T.inject(w, S.dm(N2.sk, N2.pk, A.pk, { type: 'archive', name: 'Ann', fromName: 'Old friend', m: { id: 'e'.repeat(64), mine: true, ts: NOW - 30000, type: 'chat', text: 'from the old app' } }, { at: NOW_S - 30 }));
        await expect.poll(a.has(N2.pk, 'from the old app'), { timeout: 15000 }).toBe(true);
        reqs = await waiting();
        expect([reqs.length, reqs[0], reqs.includes(strangers[1].pk), reqs.includes(strangers[2].pk)]).toEqual([50, N2.pk, false, true]);
        // the request being read is never the one that goes
        await a.page.evaluate((pk) => SkateChat.openConversation('dm', pk), strangers[2].pk);
        const N3 = person('Third');
        T.dm(w, N3, A, { type: 'chat', text: 'me too' }, NOW_S - 10);
        await expect.poll(a.has(N3.pk, 'me too'), { timeout: 15000 }).toBe(true);
        reqs = await waiting();
        expect([reqs.length, reqs.includes(strangers[2].pk), reqs.includes(strangers[3].pk)]).toEqual([50, true, false]);
        await a.app.noErrors();
    });

    // ---------- QUOTA-1 / C5 ----------
    test('what is kept is clean and of a known size: no control characters, no half of a surrogate pair, a length counted as it is stored; in words, names, quotes, polls, edits and a group\'s lines', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await device(browser, w, A, { chat: savedChat(A, B, g) });
        const at = NOW_S - 600;
        const first = T.dm(w, B, A, { type: 'chat', text: 'line one\nline two\u0000\u0001\u0007\u009f\ud800 end\udc00\ttab' }, at);
        T.dm(w, B, A, { type: 'chat', text: '🛼'.repeat(3000) }, at + 1);
        T.dm(w, B, A, { type: 'chat', text: '\u0001'.repeat(3000) + 'x' }, at + 2);
        T.dm(w, B, A, { type: 'chat', text: 'answering', replyTo: { id: 'f'.repeat(64), from: 'A\u0000B', text: 'q\ud800uote' } }, at + 3);
        T.dm(w, B, A, { type: 'poll', text: 'Poll: Which rink?', poll: { q: 'Which\u0000 rink\ud83d?', opts: ['One\u0001', 'Two\udc00'] } }, at + 4);
        T.dm(w, B, A, { type: 'chat', text: 'the last one', fromName: 'Be\u0000n ' + '🛼'.repeat(30) }, at + 5);
        await expect.poll(a.has(B.pk, 'the last one'), { timeout: 20000 }).toBe(true);
        expect(await a.page.evaluate((pk) => SkateChat.getState().dmThreads[pk].name, B.pk)).toBe('Ben ' + '🛼'.repeat(10));
        expect((await a.msgs(B.pk)).find(m => m.id === first).text).toBe('line one\nline two end\ttab');      // a message's own line breaks and tabs stay
        T.dm(w, B, A, { type: 'react', e: 'edit', edit: 1, on: 0, to: first, text: 'edited\u0000 words\ud800' }, at + 6);
        await expect.poll(async () => (await a.msgs(B.pk)).find(m => m.id === first)?.text, { timeout: 15000 }).toBe('edited words');
        const t = (await a.msgs(B.pk)).filter(m => m.ts >= at * 1000);
        expect(t.map(m => m.text)).toEqual(['edited words', '🛼'.repeat(1000), 'x', 'answering', 'Poll: Which rink?', 'the last one']);
        expect(t[3].replyTo).toEqual({ from: 'AB', text: 'quote', id: 'f'.repeat(64) });
        expect(t[4].data).toEqual({ q: 'Which rink?', opts: ['One', 'Two'], multi: false });
        // in a group: who a message is from, the member list, a photo's sender, the line a rename leaves
        const Bj = { ...B, name: 'Be\u0000n' + 'x'.repeat(40) };
        T.post(w, Bj, g.gid, g.secret, { type: 'chat', text: 'in the group' }, at + 10);
        for (const pack of T.groupPhoto({ ...B, name: 'Be\u0001n' }, g.gid, g.secret, 'abcdef0123456789', T.jpeg(320, 200), { at: at + 11 })) T.inject(w, pack);
        T.post(w, { ...B, name: 'B\u0001en' }, g.gid, g.secret, { type: 'rename', name: 'New\u0000 name' }, at + 12);
        await expect.poll(() => a.page.evaluate((x) => SkateChat.getState().groups[x].name, g.gid), { timeout: 20000 }).toBe('New name');
        const gm = (await a.msgs(g.gid)).filter(m => m.ts >= at * 1000);
        expect(gm.map(m => [m.type, m.from, m.text])).toEqual([['chat', 'Ben' + 'x'.repeat(21), 'in the group'], ['image', 'Ben', ''], ['chat', 'Ben', 'Ben renamed the group to “New name”']]);
        // nothing of it in what is saved: JSON writes a control character or half a pair as six characters
        await expect.poll(() => a.page.evaluate(() => localStorage.getItem('skate_chat_v8').includes('New name')), { timeout: 15000 }).toBe(true);
        const chat = await a.page.evaluate(() => localStorage.getItem('skate_chat_v8'));
        expect(chat.match(/\\u00[0-9a-f]{2}|\\ud[89a-f][0-9a-f]{2}/gi)).toBeNull();
        expect(chat).toContain('edited words');
        await a.app.noErrors();
    });

    test('Pending: a stranger\'s message is kept short, with no card, no poll and no photo pixels; accepted, the rest comes; all of Pending fits one small budget', async ({ browser }) => {
        const w = world(), A = person('Ann'), X = person('Xan'), Z = person('Zed');
        const a = await device(browser, w, A);
        const at = NOW_S - 900, long = 'so '.repeat(500);               // 1500 characters
        T.inject(w, T.dmPhoto(Z, A, 'abcdef0000000000', T.jpeg(640, 480, { more: 24000 }), { at })[0]);      // half a photo from someone else again: no request
        T.dm(w, X, A, { type: 'chat', text: long }, at);
        T.dm(w, X, A, { type: 'share', text: '⛸️ Leisure Skate', data: { activity: 'Leisure Skate', location: 'Alpha Arena', date: 'Sat, Oct 24', time: '15:00', endTime: '16:30', programId: 'abc' } }, at + 1);
        T.dm(w, X, A, { type: 'poll', text: 'Poll: Which rink?', poll: { q: 'Which rink?', opts: ['One', 'Two'] } }, at + 2);
        const picture = T.jpeg(640, 480, { more: 24000 });
        for (const pack of T.dmPhoto(X, A, 'abcdef0123456789', picture, { at: at + 3 })) T.inject(w, pack);
        T.dm(w, X, A, { type: 'chat', text: 'that is all' }, at + 4);
        await expect.poll(a.has(X.pk, 'that is all'), { timeout: 20000 }).toBe(true);
        await expect.poll(async () => (await a.msgs(X.pk)).length, { timeout: 15000 }).toBe(5);
        expect(await a.page.evaluate((pk) => SkateChat.isRequest(pk), X.pk)).toBe(true);
        expect(await a.page.evaluate(() => SkateChat.getRequests().dms.map(r => r.name))).toEqual(['Xan']);
        const look = async () => (await a.msgs(X.pk)).map(m => ({ type: m.type, n: m.text.length, data: m.data && !m.data.expired ? Object.keys(m.data).sort() : null, src: !!m.data?.src }));
        expect(await look()).toEqual([
            { type: 'chat', n: 500, data: null, src: false }, { type: 'share', n: 16, data: null, src: false }, { type: 'chat', n: 17, data: null, src: false },
            { type: 'image', n: 0, data: null, src: false }, { type: 'chat', n: 11, data: null, src: false }]);
        await expect.poll(async () => ((await a.stored()).dmThreads[X.pk]?.messages || []).length, { timeout: 15000 }).toBe(5);
        const saved = JSON.stringify((await a.stored()).dmThreads[X.pk]);
        expect(saved).not.toContain('data:image');
        expect(saved.length).toBeLessThan(3000);
        // accepted: the words in full, the card, the poll and the photo, by themselves
        await a.page.evaluate((pk) => SkateChat.acceptRequest(pk), X.pk);
        await expect.poll(look, { timeout: 30000 }).toEqual([
            { type: 'chat', n: 1500, data: null, src: false }, { type: 'share', n: 16, data: ['activity', 'date', 'endTime', 'location', 'programId', 'time'], src: false },
            { type: 'poll', n: 17, data: ['multi', 'opts', 'q'], src: false }, { type: 'image', n: 0, data: ['src'], src: true }, { type: 'chat', n: 11, data: null, src: false }]);
        expect((await a.msgs(X.pk))[3].data.src).toBe('data:image/jpeg;base64,' + picture);

        // 45 strangers, ten long messages each: every one of them still waits, and together they stay within the budget
        const crowd = Array.from({ length: 45 }, (_, i) => person(`Stranger ${i}`));
        for (let k = 0; k < 10; k++) crowd.forEach((p, i) => T.dm(w, p, A, { type: 'chat', text: `${k} `.padEnd(480, 'y') }, NOW_S - 900 + k * 50 + i));   // (all of them in the past: a time to come is brought back to now, and two of those would stand in the order they came)
        // (counted: the newest are read first, so the last of them being here says nothing of the others)
        await expect.poll(async () => a.page.evaluate((pks) => pks.filter(pk => (SkateChat.getState().dmThreads[pk]?.messages || []).some(m => m.text.startsWith('9 '))).length, crowd.map(p => p.pk)), { timeout: 60000 }).toBe(45);
        const pending = await a.page.evaluate(() => Object.values(SkateChat.getState().dmThreads).filter(t => t.request && !t.accepted).map(t => t.messages.map(m => m.text)));
        expect(pending).toHaveLength(45);
        expect(pending.map(msgs => msgs.map(t => t[0]).join('')).filter(kept => !kept.endsWith('9'))).toEqual([]);      // the newest of each is kept
        expect(pending.flat().reduce((n, text) => n + text.length + 200, 0)).toBeLessThanOrEqual(200000);
        // one of them is accepted: what the budget had let go of their messages comes back too
        await a.page.evaluate((pk) => SkateChat.acceptRequest(pk), crowd[7].pk);
        await expect.poll(async () => (await a.texts(crowd[7].pk)).map(t => t.slice(0, 2)), { timeout: 30000 }).toEqual(['0 ', '1 ', '2 ', '3 ', '4 ', '5 ', '6 ', '7 ', '8 ', '9 ']);
        await a.app.noErrors();
    });

    test('accepted, and the app closed before the rest had come: the next start reads far enough back, once', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const at = NOW_S - 10 * 86400, b64 = T.jpeg(800, 600, { more: 15000 });
        const parts = T.dmPhoto(B, A, 'abcdef0123456789', b64, { at });
        w.seed(parts.map(pack => T.boxOf(pack, 0, at)));                // ten days old: beyond what an ordinary start reads again
        const chat = savedChat(A, B, g);
        chat.sync = { pk: A.pk, at: NOW_S - 60, legacyAt: NOW_S - 60 }; // the mailbox was read a minute ago
        chat.dmThreads[B.pk].messages.push({ id: parts[parts.length - 1].id, attachId: 'abcdef0123456789', type: 'image', text: '', from: 'Ben', mine: false, ts: at * 1000, data: { expired: true }, held: 1, status: 'sent', sealed: true });
        const a = await device(browser, w, A, { chat });
        const photo = async () => (await a.msgs(B.pk)).filter(m => m.type === 'image').map(m => m.data?.src || null);
        await expect.poll(photo, { timeout: 20000 }).toEqual(['data:image/jpeg;base64,' + b64]);
        // once: the start after that is an ordinary one again
        await expect.poll(async () => (await a.stored()).dmThreads[B.pk].again, { timeout: 15000 }).toBe(1);
        await expect.poll(async () => ((await a.stored()).sync || {}).seenN || 0, { timeout: 20000 }).toBeGreaterThan(0);   // (what was looked at is written down)
        await expect.poll(() => a.page.evaluate(() => SkateChat._transport().through.length), { timeout: 30000 }).toBe(4);   // (every relay has been asked for all of it: one that was not is asked again by the next start)
        await a.page.waitForTimeout(1000);                              // (the list of what was looked at goes to its table a moment after)
        const boxesSent = () => w.log.sent.filter(f => f.who === 'Ann' && f.type === 'EVENT').length, before = boxesSent();
        await a.page.reload();
        await a.up();
        await expect.poll(() => a.page.evaluate(() => SkateChat.caughtUp), { timeout: 20000 }).toBe(true);
        await a.page.waitForTimeout(1000);
        expect(boxesSent() - before).toBe(0);                           // (a start that read the whole window again would be sent the photo's parts once more)
        await a.app.noErrors();
    });

    test('one message cannot grow without end: votes, "going" marks and the times of reactions stop at 300 each, the newest, and mine among them', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await device(browser, w, A, { chat: savedChat(A, B, g) });
        const ids = await a.page.evaluate(async (gid) => {
            SkateChat.openConversation('group', gid);
            await SkateChat.sendMessage('hello'); await SkateChat.sendPoll('group', gid, 'Which rink?', ['One', 'Two']);
            await SkateChat.shareProgram({ Activity: 'Leisure Skate', LocationName: 'Test Square', 'Start Date Time': '2026-10-25T10:00:00', 'Start Time': '10:00', 'End Time': '22:00' }, { kind: 'group', id: gid, name: 'Crew' });
            const l = SkateChat.getState().groups[gid].messages, of = (f) => l.find(f).id, out = { msg: of(m => m.text === 'hello'), poll: of(m => m.type === 'poll'), share: of(m => m.type === 'share') };
            await SkateChat.vote('group', gid, out.poll, [1]); await SkateChat.setGoing('group', gid, out.share, true); await SkateChat.react('group', gid, out.msg, '👍');
            return out;
        }, g.gid);
        const crowd = Array.from({ length: 310 }, (_, i) => person(`P${i}`));
        const at = NOW_S + 100;                                         // (after Ann's own, which are the oldest of all)
        crowd.slice(0, 305).forEach((p, i) => T.post(w, p, g.gid, g.secret, { type: 'react', e: 'vote', vote: 1, to: ids.poll, picks: [0] }, at + i));
        crowd.slice(0, 305).forEach((p, i) => T.post(w, p, g.gid, g.secret, { type: 'react', e: 'going', going: 1, to: ids.share, on: 1 }, at + 400 + i));
        crowd.forEach((p, i) => T.post(w, p, g.gid, g.secret, { type: 'react', to: ids.msg, e: '👍', on: 1, text: '👍' }, at + 800 + i));
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'after the crowd' }, at + 1200);
        await expect.poll(a.has(g.gid, 'after the crowd'), { timeout: 90000 }).toBe(true);
        const got = await a.page.evaluate(([gid, x, me]) => {
            const l = SkateChat.getState().groups[gid].messages, m = (id) => l.find(y => y.id === id);
            const votes = m(x.poll).votes, going = m(x.share).goingAt, at = m(x.msg).reactAt, on = m(x.msg).reacts['👍'];
            return { votes: Object.keys(votes).length, myVote: votes[me]?.picks, going: Object.keys(going).length, mine: !!going[me], at: Object.keys(at).length, myAt: !!at[`👍|${me}`], on: on.length, shown: on.every(pk => at[`👍|${pk}`]),
                oldestVote: Math.min(...Object.entries(votes).filter(([pk]) => pk !== me).map(([, v]) => v.ts)) };
        }, [g.gid, ids, A.pk]);
        // (Ann's own and the newest 299 of the others: the six oldest of the crowd made room)
        expect(got).toEqual({ votes: 300, myVote: [1], going: 300, mine: true, at: 300, myAt: true, on: 200, shown: true, oldestVote: (at + 6) * 1000 });
        await a.app.noErrors();
    });

    test('what was taken back is forgotten once nothing can bring it back: a reaction, a vote and a "going" mark undone more than a month ago leave no trace in a saved message; recent ones still do', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const C = 'c'.repeat(64), D = 'd'.repeat(64), DAY = 86400000;
        const chat = savedChat(A, B, g);
        chat.groups[g.gid].messages = [
            { id: '1'.repeat(64), type: 'chat', text: 'hello', from: 'Ben', fromPubkey: B.pk, mine: false, ts: NOW - 50 * DAY, status: 'sent', sealed: true,
                reacts: { '👍': [B.pk] }, reactAt: { [`👍|${B.pk}`]: NOW - 45 * DAY, [`👍|${C}`]: NOW - 40 * DAY, [`🔥|${D}`]: NOW - 2 * DAY } },
            { id: '2'.repeat(64), type: 'poll', text: 'Poll: Which rink?', data: { q: 'Which rink?', opts: ['One', 'Two'], multi: false }, from: 'Ben', fromPubkey: B.pk, mine: false, ts: NOW - 50 * DAY, status: 'sent', sealed: true,
                votes: { [B.pk]: { picks: [0], ts: NOW - 45 * DAY }, [C]: { picks: [], ts: NOW - 40 * DAY }, [D]: { picks: [], ts: NOW - 2 * DAY } } },
            { id: '3'.repeat(64), type: 'share', text: '⛸️ Leisure Skate', data: { activity: 'Leisure Skate', time: '10:00', endTime: '22:00' }, from: 'Ben', fromPubkey: B.pk, mine: false, ts: NOW - 50 * DAY, status: 'sent', sealed: true,
                reacts: { __going: [B.pk] }, goingAt: { [B.pk]: { at: null, ts: NOW - 45 * DAY }, [C]: { at: null, ts: NOW - 40 * DAY }, [D]: { at: null, ts: NOW - 2 * DAY } } }
        ];
        const a = await device(browser, w, A, { chat });
        const [msg, poll, share] = await a.msgs(g.gid);
        expect(Object.keys(msg.reactAt).sort()).toEqual([`👍|${B.pk}`, `🔥|${D}`].sort());     // Ben's stands; Dee took hers back two days ago
        expect(Object.keys(poll.votes).sort()).toEqual([B.pk, D].sort());
        expect(Object.keys(share.goingAt).sort()).toEqual([B.pk, D].sort());
        await a.app.noErrors();
    });

    test('the copy-over remembers boxes only for what this device will delete, and forgets them once it has', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a1 = T.oldDm(A, B, { type: 'chat', text: 'first hello', fromName: 'Ann', toName: 'Ben' }, NOW_S - 10 * 86400);
        const b1 = T.oldDm(B, A, { type: 'chat', text: 'hi back', fromName: 'Ben', toName: 'Ann' }, NOW_S - 10 * 86400 + 60);
        const a2 = T.oldDm(A, B, { type: 'chat', text: 'skating friday?', fromName: 'Ann', toName: 'Ben' }, NOW_S - 9 * 86400);
        w.seed([a1, b1, a2]);
        const a = await device(browser, w, A);
        const mig = () => a.page.evaluate(() => SkateChat.sealedState().migration);
        await expect.poll(async () => ((await mig())?.done || []).length, { timeout: 30000 }).toBe(3);
        expect(Object.keys((await mig()).wraps).sort()).toEqual([a1.id, a2.id].sort());      // not Ben's: his is his to delete
        await expect.poll(async () => (((await a.stored()).migration || {})[A.pk]?.done || []).length, { timeout: 15000 }).toBe(3);   // (saved: the page is about to be reloaded)
        // four days on: the old events this key wrote are asked to be deleted, and their boxes are forgotten
        await a.page.clock.setFixedTime(new Date(NOW + 4 * 86400000));
        await a.page.reload();
        await a.up();
        await expect.poll(() => [a1, a2, b1].map(ev => w.has(ev.id)), { timeout: 30000 }).toEqual([false, false, true]);
        await expect.poll(async () => { const m = await mig(); return [m.deleted.length, Object.keys(m.wraps).length]; }, { timeout: 15000 }).toEqual([2, 0]);
        await a.app.noErrors();
    });

    test('a full store: Pending and the set-aside threads of an earlier key go first, the pixels of photos next, the main rooms after, my own conversations last; it says so once, and nothing in memory is lost', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup(), gen = T.gidOf(T.GENERAL);
        const words = (i) => `message ${i} `.padEnd(300, 'z');
        const said = (n, more = {}) => Array.from({ length: n }, (_, i) => ({ id: crypto.randomBytes(32).toString('hex'), type: 'chat', text: words(i), from: 'Ben', fromPubkey: B.pk, mine: false, ts: NOW - (n - i) * 60000, status: 'sent', sealed: true, ...more }));
        const photo = (k) => ({ id: crypto.randomBytes(32).toString('hex'), attachId: `abcdef000000000${k}`, type: 'image', text: '', from: 'Ben', fromPubkey: B.pk, mine: false, ts: NOW - 30000 + k, status: 'sent', sealed: true, data: { src: 'data:image/jpeg;base64,' + T.jpeg(640, 480, { more: 12000 }) } });
        const chat = savedChat(A, B, g);
        chat.groups[g.gid].messages = [...said(120), photo(1), photo(2)];
        chat.dmThreads[B.pk].messages = [...said(60, { fromPubkey: undefined }), photo(3), photo(4), photo(5)];
        const strangers = Array.from({ length: 6 }, (_, i) => person(`Stranger ${i}`));
        for (const p of strangers) chat.dmThreads[p.pk] = { name: p.name, request: true, lastReadTs: 0, messages: said(20, { fromPubkey: undefined }) };
        chat.dmArchive = { ['9'.repeat(64)]: { ['8'.repeat(64)]: { name: 'From before', lastReadTs: 0, messages: [...said(40, { fromPubkey: undefined }), photo(6)] } } };
        chat.publicRooms = { [gen]: { id: gen, name: 'General Chat', secret: T.GENERAL, isPublic: true, roomKey: 'general', emoji: '💬', roster: {}, connected: false, lastReadTs: NOW, createdAt: NOW - 86400000, messages: said(150) } };
        chat.publicRoomSecrets = { general: T.GENERAL };
        const a = await device(browser, w, A, { chat });
        await a.page.evaluate(() => { window.__said = []; const real = SkateUI.toast; SkateUI.toast = (m, ...rest) => { window.__said.push(String(m)); return real(m, ...rest); }; });
        await T.smallStore(a.page);
        /** what the saved chat holds, as counts */
        const held = () => a.page.evaluate(([b, gid, room]) => {
            const c = JSON.parse(localStorage.getItem('skate_chat_v8')), n = (t) => (t ? t.messages.length : 0), px = (t) => (t ? t.messages.filter(m => m.data && m.data.src).length : 0);
            const reqs = Object.values(c.dmThreads).filter(t => t.request && !t.accepted), arch = Object.values(c.dmArchive || {}).flatMap(o => Object.values(o));
            return { size: localStorage.getItem('skate_chat_v8').length, req: reqs.reduce((x, t) => x + n(t), 0), arch: arch.reduce((x, t) => x + n(t), 0), archPx: arch.reduce((x, t) => x + px(t), 0),
                px: px(c.dmThreads[b]) + px(c.groups[gid]), room: n(c.publicRooms[room]), dm: n(c.dmThreads[b]), group: n(c.groups[gid]) };
        }, [B.pk, g.gid, gen]);
        await a.page.evaluate((pk) => SkateChat.setNotif('dm', pk, 'mentions'), B.pk);          // (a save, with everything in it)
        const full = await held();
        expect(full).toMatchObject({ req: 120, arch: 41, archPx: 1, px: 5, room: 150, dm: 63, group: 122 });
        // the store gets tighter and tighter: each time one more message arrives, what was saved no longer fits
        const steps = [];
        for (let i = 0; i < 14; i++) {
            const was = await held();
            const tried = await a.page.evaluate((room) => { window.__room = room; return window.__tries; }, was.size);
            T.dm(w, B, A, { type: 'chat', text: `one more ${i}` }, NOW_S + i);
            await expect.poll(a.has(B.pk, `one more ${i}`), { timeout: 15000 }).toBe(true);
            await expect.poll(() => a.page.evaluate(() => window.__tries), { timeout: 15000 }).toBeGreaterThan(tried);      // (the save that follows it)
            const now = await held();
            if (now.size === was.size) break;                           // nothing fits any more
            steps.push(now);
        }
        expect(steps.length).toBeGreaterThanOrEqual(6);
        for (const st of steps) {
            // photos lose their pixels only once Pending is down to a line each and the earlier key's threads are gone
            if (st.px < full.px) expect([st.req, st.arch], JSON.stringify(st)).toEqual([6, 0]);
            // the main rooms lose history only once no photo has pixels
            if (st.room < full.room) expect(st.px, JSON.stringify(st)).toBe(0);
            // my own conversations lose history only once the main rooms are down to their last thirty
            if (st.dm < full.dm || st.group < full.group) expect(st.room, JSON.stringify(st)).toBe(30);
        }
        // the first thing given up was of Pending and of the earlier key's threads, and nothing else
        expect(steps[0]).toMatchObject({ px: 5, room: 150, group: 122 });
        expect([steps[0].req < full.req, steps[0].archPx, steps[0].dm >= full.dm]).toEqual([true, 0, true]);
        // the rooms went down to thirty with my own conversations whole, and those were the last to be cut
        expect(steps.some(st => st.room === 30 && st.group === 122 && st.dm >= full.dm)).toBe(true);
        const last = steps[steps.length - 1];
        expect([last.req, last.arch, last.px, last.room, last.group, last.dm]).toEqual([6, 0, 0, 30, 30, 30]);
        // said once, in plain words
        expect(await a.page.evaluate(() => window.__said.filter(m => /storage/.test(m)))).toEqual(["This phone's storage for the chat is full. Older messages here were dropped to make room."]);
        // nothing was dropped from what this visit holds: with room again (a minute on), all of it is saved
        await a.page.clock.setFixedTime(new Date(NOW + 120000));
        await a.page.evaluate(() => { window.__room = Infinity; });
        T.dm(w, B, A, { type: 'chat', text: 'room again' }, NOW_S + 100);
        await expect.poll(a.has(B.pk, 'room again'), { timeout: 15000 }).toBe(true);
        await expect.poll(held, { timeout: 15000 }).toMatchObject({ req: 120, arch: 41, archPx: 1, px: 5, room: 150, group: 122 });
        await a.app.noErrors();
    });

    test('a full store never loses a group\'s key: the keys are kept apart, read back for a group the saved chat lacks, and a group that was left stays left', async ({ browser }) => {
        const w = world(), A = person('Ann');
        const a = await device(browser, w, A);
        await T.smallStore(a.page);
        await a.page.evaluate(() => { window.__room = 0; });            // the chat itself can no longer be saved
        const made = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Night crew' }); await SkateChat.sendMessage('first words'); return { gid: r.groupId, secret: SkateChat.getState().groups[r.groupId].secret }; });
        await expect.poll(async () => (await a.msgs(made.gid)).filter(m => !m.localId).length, { timeout: 15000 }).toBe(2);
        await a.page.waitForTimeout(800);
        expect(Object.keys((await a.stored()).groups)).toEqual([]);     // (not in the saved chat: the store refused it)
        const keys = await a.stored(KEYS);
        expect(keys.identity).toEqual({ sk: hex(A.sk), pk: A.pk, name: 'Ann' });
        expect(keys.groups[made.gid]).toMatchObject({ id: made.gid, secret: made.secret, name: 'Night crew', owner: A.pk });
        expect(await a.page.evaluate(() => window.__said)).toBeUndefined();
        // the next visit: the group is there, with its key and its maker, and its history comes back from the relays
        await a.page.reload();
        await a.up();
        expect(await a.page.evaluate((gid) => { const x = SkateChat.getState().privateGroups[gid]; return x && [x.secret, x.name, x.owner, SkateChat.canRemove(gid)]; }, made.gid)).toEqual([made.secret, 'Night crew', A.pk, true]);
        await expect.poll(async () => (await a.texts(made.gid)).sort(), { timeout: 20000 }).toEqual(['Ann created the group', 'first words']);
        // the same when what was saved of the chat cannot be read at all
        await a.page.evaluate(() => { localStorage.setItem('skate_chat_v8', '{"groups":{"cut off'); location.reload(); });
        await a.up();
        expect(await a.page.evaluate((gid) => SkateChat.getState().privateGroups[gid]?.secret, made.gid)).toBe(made.secret);
        await expect.poll(async () => (await a.texts(made.gid)).sort(), { timeout: 20000 }).toEqual(['Ann created the group', 'first words']);
        // left: it is out of the keys at once, and the visit after that does not bring it back
        await a.page.evaluate((gid) => SkateChat.leaveGroup(gid), made.gid);
        expect(Object.keys((await a.stored(KEYS)).groups)).toEqual([]);
        await a.page.reload();
        await a.up();
        expect(await a.page.evaluate(() => Object.keys(SkateChat.getState().privateGroups))).toEqual([]);
        // and the chat key itself: lost from where it is kept, it is read back from there too
        await a.page.evaluate((k) => localStorage.removeItem(k), IDENTITY);
        await a.page.reload();
        await a.up();
        expect(await a.page.evaluate(() => SkateChat.getState().myPublicKey)).toBe(A.pk);
        expect((await a.stored(IDENTITY)).sk).toBe(hex(A.sk));
        await a.app.noErrors();
    });

    test('the keys kept apart bring back only what is missing by accident: not a group left since, not one that has moved on, not one whose key does not match its id', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const g = T.newGroup(), lost = T.newGroup(), left = T.newGroup(), rejoined = T.newGroup(), moved = T.newGroup(), odd = T.newGroup();
        const chat = savedChat(A, B, g);
        chat.gone = { [`left:${left.gid}`]: NOW - 1000, [`left:${rejoined.gid}`]: NOW - 9000 };
        chat.movedGroups = { [moved.gid]: g.gid };
        const a = await device(browser, w, A, { chat, settings: {} });  // (Chats off: nothing has run yet)
        const kept = (x, name, createdAt) => ({ id: x.gid, secret: x.secret, name, owner: B.pk, createdAt });
        await a.page.evaluate(([key, json]) => localStorage.setItem(key, json), [KEYS, JSON.stringify({ v: 1, identity: { sk: hex(A.sk), pk: A.pk, name: 'Ann' }, groups: {
            [g.gid]: kept(g, 'Friday crew', NOW - 86400000), [lost.gid]: kept(lost, 'Lost to a full store', NOW - 5000), [left.gid]: kept(left, 'Left since', NOW - 5000),
            [rejoined.gid]: kept(rejoined, 'Left, then joined again', NOW - 5000), [moved.gid]: kept(moved, 'Moved on', NOW - 5000), aaaaaaaaaaaa: kept(odd, 'Not its key', NOW - 5000) } })]);
        await a.page.evaluate(() => { SkateSettings.set('showChats', true); SkateApp.Actions.applyVisibility(); });
        await a.up();
        const here = await a.page.evaluate(() => Object.values(SkateChat.getState().privateGroups).map(x => [x.name, x.owner, x.messages.length]).sort());
        expect(here).toEqual([['Friday crew', B.pk, 1], ['Left, then joined again', B.pk, 0], ['Lost to a full store', B.pk, 0]]);
        // and the record is brought up to date with what is here now
        await expect.poll(async () => Object.keys((await a.stored(KEYS)).groups).sort(), { timeout: 15000 }).toEqual([g.gid, lost.gid, rejoined.gid].sort());
        await a.app.noErrors();
    });

    test('one damaged entry in what was saved does not cost the rest: the other conversations load, and what was cleared or left stays so', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const chat = savedChat(A, B, g);
        chat.groups.aaaaaaaaaaaa = null;                               // not a conversation at all
        chat.gone = { [`g:${g.gid}`]: NOW - 60000, 'left:bbbbbbbbbbbb': NOW - 120000 };       // the group's chat was cleared a minute ago
        chat.groups[g.gid].messages = [];
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'said before it was cleared' }, NOW_S - 600);
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'said after' }, NOW_S - 10);
        const a = await device(browser, w, A, { chat });
        await expect.poll(a.has(g.gid, 'said after'), { timeout: 20000 }).toBe(true);
        expect(await a.texts(g.gid)).toEqual(['said after']);
        expect(await a.texts(B.pk)).toEqual(['bring the thermos']);
        await expect.poll(async () => Object.keys((await a.stored()).groups), { timeout: 15000 }).toEqual([g.gid]);
        const saved = await a.stored();
        expect([saved.gone[`g:${g.gid}`], saved.gone['left:bbbbbbbbbbbb']]).toEqual([NOW - 60000, NOW - 120000]);
        await a.app.noErrors();
    });

    // ---------- TAB-1 ----------
    test('two tabs, an older save arriving late: a group joined since stays, one left since stays left; invites are merged one by one; a notification setting is neither dropped nor brought back', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup(), g2 = T.newGroup(), g3 = T.newGroup(), g4 = T.newGroup();
        const a = await device(browser, w, A, { chat: savedChat(A, B, g) });
        const other = await T.writer(a.context);
        let now = NOW;
        const tick = async (s) => { now += s * 1000; await a.page.clock.setFixedTime(new Date(now)); };
        const groups = () => a.page.evaluate(() => Object.keys(SkateChat.getState().privateGroups).sort());
        await a.page.evaluate((pk) => SkateChat.setNotif('dm', pk, 'mentions'), B.pk);          // (a save: what the other tab has, from now on, is this)
        const stale = await a.page.evaluate(() => localStorage.getItem('skate_chat_v8'));
        expect(JSON.parse(stale).savedAt).toBe(NOW);
        /**
         * The other tab saves what it knew back then (with something of its own in it, so that it differs from the last
         * save), and this tab has heard of it: it has saved again, because that save lacked what only this tab has.
         */
        let n = 0;
        const late = async (change = (c) => c) => {
            const c = JSON.parse(stale);
            c.hiddenListings = [`${++n}`.padStart(12, '0')];
            await other.write(CHAT, change(c));
            await expect.poll(async () => (await a.stored()).savedAt, { timeout: 15000 }).toBe(now);
        };

        // joined here since: the older save does not know the group, and must not take it away
        await tick(10);
        await a.page.evaluate((x) => SkateChat.acceptInvite({ mode: 'open', secret: x.secret, name: 'Sunday crew', owner: null }), g2);
        await late();
        expect(await groups()).toEqual([g.gid, g2.gid].sort());
        expect(Object.keys((await a.stored()).groups).sort()).toEqual([g.gid, g2.gid].sort());
        // left here since: the older save still has it, and must not bring it back
        await tick(10);
        await a.page.evaluate((gid) => SkateChat.leaveGroup(gid), g.gid);
        await late();
        expect(await groups()).toEqual([g2.gid]);
        expect(Object.keys((await a.stored()).groups)).toEqual([g2.gid]);
        // a save from before v4.0 (it says nothing of when it was made) is read as it always was: a group it lacks was left there
        await other.write(CHAT, (() => { const c = JSON.parse(stale); delete c.savedAt; c.groups = {}; return c; })());
        await expect.poll(groups, { timeout: 15000 }).toEqual([]);

        // invites: the newer word for each group, and one only the other tab had
        await tick(10);
        T.dm(w, B, A, { type: 'react', e: 'invite', invite: 1, to: '', g: { secret: g3.secret, name: 'New name' } }, Math.floor(now / 1000));
        await expect.poll(() => a.page.evaluate(() => SkateChat.getRequests().invites.map(i => i.name)), { timeout: 15000 }).toEqual(['New name']);
        const inv = (x, name, ts) => ({ gid: x.gid, secret: x.secret, name, pw: false, enc: null, listed: false, owner: null, from: B.pk, fromName: 'Ben', ts });
        await tick(1);
        await late((c) => { c.invites = { owner: A.pk, items: { [g3.gid]: inv(g3, 'Old name', NOW + 1000), [g4.gid]: inv(g4, 'Another', NOW + 2000) } }; return c; });
        expect(await a.page.evaluate(() => SkateChat.getRequests().invites.map(i => i.name).sort())).toEqual(['Another', 'New name']);

        // a notification setting made here is not dropped because an older save lacks it...
        await tick(10);
        await a.page.evaluate((pk) => SkateChat.setNotif('dm', pk, 'off'), B.pk);
        await tick(6);
        await late();
        expect(await a.page.evaluate((pk) => SkateChat.notifOf('dm', pk).mode, B.pk)).toBe('off');
        // ...and one taken back to "every message" here is not brought back by an older save that still has it
        await tick(10);
        const offAt = now - 16000;
        await a.page.evaluate((pk) => SkateChat.setNotif('dm', pk, 'all'), B.pk);
        await tick(1);
        await late((c) => { c.notif = { [`dm:${B.pk}`]: { mode: 'off', until: 0, at: offAt } }; return c; });
        expect(await a.page.evaluate((pk) => SkateChat.notifOf('dm', pk).mode, B.pk)).toBe('all');
        await a.app.noErrors();
    });

    test('a group that moved to a new key in another tab moves here too, and is not kept under its old key beside it', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup(), n = T.newGroup();
        const a = await device(browser, w, A, { chat: savedChat(A, B, g) });
        const other = await T.writer(a.context);
        await a.page.evaluate((pk) => SkateChat.setNotif('dm', pk, 'mentions'), B.pk);
        const c = await a.stored();
        c.groups = { [n.gid]: { ...c.groups[g.gid], id: n.gid, secret: n.secret, movedFrom: g.gid, prev: [{ gid: g.gid, secret: g.secret, until: NOW }] } };
        c.movedGroups = { [g.gid]: n.gid };
        await a.page.clock.setFixedTime(new Date(NOW + 5000));
        c.savedAt = NOW + 5000;
        await other.write(CHAT, c);
        await expect.poll(() => a.page.evaluate(() => Object.keys(SkateChat.getState().privateGroups)), { timeout: 15000 }).toEqual([n.gid]);
        expect(await a.page.evaluate((gid) => { const x = SkateChat.getState().groups[gid]; return [x.name, x.prev.length, x.messages.length]; }, n.gid)).toEqual(['Friday crew', 1, 1]);
        // (what this tab saves next says the same)
        await a.page.evaluate((pk) => SkateChat.setNotif('dm', pk, 'off'), B.pk);
        expect(Object.keys((await a.stored()).groups)).toEqual([n.gid]);
        await a.app.noErrors();
    });

    test('two tabs at once: a message that did not go out is in what is saved whichever tab saved last; a block made in one is not dropped by the other; a name, an unblock, a leave and a join reach the other', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await device(browser, w, A, { chat: savedChat(A, B, g) });
        const b = await T.secondTab(a.context);
        const X = 'c'.repeat(64), Y = 'd'.repeat(64);
        const noAnswer = (page) => page.evaluate(() => { SkateNostr.publish = async () => false; });
        const savedTexts = async () => ((await a.stored()).groups[g.gid]?.messages || []).filter(m => m.localId).map(m => m.text).sort();
        // each tab has a message that did not go out
        await noAnswer(a.page); await noAnswer(b.page);
        await a.page.evaluate((gid) => { SkateChat.openConversation('group', gid); return SkateChat.sendMessage('stuck in the first tab'); }, g.gid);
        await b.page.evaluate((gid) => { SkateChat.openConversation('group', gid); return SkateChat.sendMessage('stuck in the second tab'); }, g.gid);
        await expect.poll(savedTexts, { timeout: 15000 }).toEqual(['stuck in the first tab', 'stuck in the second tab']);
        // ... and it stays so: the two tabs do not go on saving over each other
        await a.page.waitForTimeout(1500);
        const writes = async () => (await a.stored()).savedAt + ':' + (await a.page.evaluate(() => localStorage.getItem('skate_chat_v8').length));
        await a.page.clock.setFixedTime(new Date(NOW + 5000));
        // (two seconds without a save, soon: one more may still come, for the list of what was looked at, a few seconds after a start)
        await expect.poll(async () => { const before = await writes(); await a.page.waitForTimeout(2000); return (await writes()) === before; }, { timeout: 25000 }).toBe(true);
        expect(await savedTexts()).toEqual(['stuck in the first tab', 'stuck in the second tab']);
        // each tab shows its own only
        expect((await a.texts(g.gid)).filter(t => /stuck/.test(t))).toEqual(['stuck in the first tab']);
        // a block in the first tab, then a mute in the second: both are kept, in both tabs and in what is saved
        await a.page.evaluate((pk) => SkateChat.block(pk), X);
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.Mutes.has(pk), X), { timeout: 10000 }).toBe(true);
        await b.page.evaluate((pk) => SkateChat.Mutes.toggle(pk, 'Dee'), Y);
        await expect.poll(() => a.page.evaluate((pk) => SkateChat.Mutes.has(pk), Y), { timeout: 10000 }).toBe(true);
        expect((await a.stored(MUTED)).sort()).toEqual([X, Y]);
        // unmuted in the first (a little later): it reaches the second, and what the second saves next does not mute them again
        await a.page.clock.setFixedTime(new Date(NOW + 10000));
        await a.page.evaluate((pk) => SkateChat.Mutes.toggle(pk, 'Dee'), Y);
        await expect.poll(() => b.page.evaluate((pk) => SkateChat.Mutes.has(pk), Y), { timeout: 10000 }).toBe(false);
        await b.page.evaluate(() => SkateChat.Mutes.toggle('e'.repeat(64), 'Eve'));
        await expect.poll(async () => (await a.stored(MUTED)).sort(), { timeout: 10000 }).toEqual([X, 'e'.repeat(64)]);
        expect(await a.page.evaluate((pk) => SkateChat.Mutes.has(pk), Y)).toBe(false);
        // a new name in one tab is the name in the other (which would otherwise save the old one back with the key)
        await a.page.evaluate(() => SkateChat.setDisplayName('Annie'));
        await expect.poll(() => b.page.evaluate(() => SkateChat.getState().myName), { timeout: 10000 }).toBe('Annie');
        // a leave and a join in one tab reach the other
        const g2 = T.newGroup();
        await a.page.evaluate((x) => SkateChat.acceptInvite({ mode: 'open', secret: x.secret, name: 'Sunday crew', owner: null }), g2);
        await expect.poll(() => b.page.evaluate(() => Object.keys(SkateChat.getState().privateGroups).sort()), { timeout: 10000 }).toEqual([g.gid, g2.gid].sort());
        await b.page.evaluate((gid) => SkateChat.leaveGroup(gid), g2.gid);
        await expect.poll(() => a.page.evaluate(() => Object.keys(SkateChat.getState().privateGroups)), { timeout: 10000 }).toEqual([g.gid]);
        await expect.poll(async () => Object.keys((await a.stored()).groups), { timeout: 15000 }).toEqual([g.gid]);
        expect(b.errors).toEqual([]);
        await a.app.noErrors();
    });

    test('a message both sent and still marked unsent in what was saved (two tabs that closed at the wrong moment) is one message, and is not sent again; one that really did not go out stays', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const chat = savedChat(A, B, g);
        const at = NOW - 600000, stamp = { at: Math.floor(at / 1000), ms: at % 1000 };
        const unsent = (text, ts, more = {}) => ({ id: `local_${text.length}abc`, localId: `local_${text.length}abc`, type: 'chat', text, from: 'Ann', fromPubkey: A.pk, mine: true, ts, status: 'failed', payload: { type: 'chat', text, from: 'Ann', stamp }, ...more });
        chat.groups[g.gid].messages.push(
            { id: '7'.repeat(64), type: 'chat', text: 'said once', from: 'Ann', fromPubkey: A.pk, mine: true, ts: at, status: 'sent', sealed: true },
            unsent('said once', at),                                    // the other tab's copy of it, from before it went out
            unsent('this one never left', at + 5000, { payload: { type: 'chat', text: 'this one never left', from: 'Ann' } }));
        const a = await device(browser, w, A, { chat });
        const mine = async () => (await a.msgs(g.gid)).filter(m => m.mine).map(m => [m.text, !!m.localId || m.status !== 'sent']);
        expect((await mine()).filter(([text]) => text === 'said once')).toEqual([['said once', false]]);
        // what really did not go out is still there, and goes out by itself now that the relays answer
        await expect.poll(mine, { timeout: 20000 }).toEqual([['said once', false], ['this one never left', false]]);
        await a.app.noErrors();
    });

    // ---------- MOVE-1 ----------
    /** Mia makes a group, Xan joins it from its link, and both say something; Yas is in it too (her phone is not in the test). */
    async function crew(browser, w, M, X, Y) {
        const m = await device(browser, w, M), x = await device(browser, w, X);
        let now = NOW;
        const tick = async (s = 2) => { now += s * 1000; for (const d of [m, x]) await d.page.clock.setFixedTime(new Date(now)); return now; };
        await tick();
        const made = await m.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { gid: r.groupId, url: r.invite.url, secret: SkateChat.getState().groups[r.groupId].secret }; });
        await tick();
        await x.page.evaluate(async (u) => { await SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)); }, made.url);
        const say = async (d, gid, text) => { await tick(); expect(await d.page.evaluate(([g, t]) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage(t); }, [gid, text])).toBe(true); };
        await say(m, made.gid, 'before, from Mia');
        await say(x, made.gid, 'before, from Xan');
        await expect.poll(m.has(made.gid, 'before, from Xan'), { timeout: 20000 }).toBe(true);
        await expect.poll(x.has(made.gid, 'before, from Mia'), { timeout: 20000 }).toBe(true);
        await m.page.evaluate(([gid, pk]) => { SkateChat.getState().groups[gid].roster[pk] = { name: 'Yas', last: 0 }; }, [made.gid, Y.pk]);
        return { m, x, made, tick, say, at: () => now };
    }
    const groupsOf = (d) => d.page.evaluate(() => Object.keys(SkateChat.getState().privateGroups));

    test('a group that moved to a new key still reads what was said before the move, and takes nothing else from the old key: no message from after it, no new name, no timer', async ({ browser }) => {
        const w = world(), M = person('Mia'), X = person('Xan'), Y = person('Yas');
        const { m, x, made, tick, say, at } = await crew(browser, w, M, X, Y);
        await tick();
        const moved = await m.page.evaluate(([gid, pk]) => SkateChat.removeMembers(gid, [pk]), [made.gid, Y.pk]);
        await expect.poll(() => groupsOf(x), { timeout: 40000 }).toEqual([moved.groupId]);
        await say(m, moved.groupId, 'after, from Mia');
        await expect.poll(x.has(moved.groupId, 'after, from Mia'), { timeout: 20000 }).toBe(true);
        const movedAt = at();
        // the key it had is kept, for reading only
        const prev = await x.page.evaluate((gid) => SkateChat.getState().groups[gid].prev, moved.groupId);
        expect.soft(prev).toEqual([{ gid: made.gid, secret: made.secret, until: expect.any(Number) }]);
        // Yas still holds the old key. With it she writes after the move, and dates a new name, a timer and a pin before it
        const before = Math.floor(movedAt / 1000) - 30, old = (payload, when) => T.post(w, Y, made.gid, made.secret, payload, when);
        old({ type: 'chat', text: 'after the move, by the old key' }, Math.floor(movedAt / 1000) + 5);
        old({ type: 'rename', name: 'Taken over' }, before);
        old({ type: 'react', e: 'ttl', ttlSet: 1, to: '', ttl: 3600 }, before);
        old({ type: 'react', e: 'move', to: '', move: 1, gid: 'abcdefabcdef', keys: [], rm: [M.pk] }, before);
        // Xan's phone starts again with that group's history gone from what it saved (a full store, or a second phone of his)
        const saved = await x.stored();
        saved.groups[moved.groupId].messages = []; saved.sync = null;
        await x.page.evaluate((json) => { localStorage.setItem('skate_chat_v8', json); location.reload(); }, JSON.stringify(saved));
        await x.up();
        await expect.poll(async () => (await x.texts(moved.groupId)).filter(t => /from (Mia|Xan)$/.test(t)), { timeout: 30000 }).toEqual(['before, from Mia', 'before, from Xan', 'after, from Mia']);
        await say(m, moved.groupId, 'and one more');
        await expect.poll(x.has(moved.groupId, 'and one more'), { timeout: 20000 }).toBe(true);
        const now = await x.page.evaluate(([gid, y]) => { const s = SkateChat.getState().groups[gid]; return { name: s.name, ttl: s.ttl || 0, closed: s.closed || null, texts: s.messages.map(t => t.text), yas: !!s.roster[y], groups: Object.keys(SkateChat.getState().privateGroups) }; }, [moved.groupId, Y.pk]);
        expect(now).toMatchObject({ name: 'Rink crew', ttl: 0, closed: null, yas: false, groups: [moved.groupId] });
        expect(now.texts.filter(t => /old key|Taken over|disappear/.test(t))).toEqual([]);
        await m.app.noErrors(); await x.app.noErrors();
    });

    test('removing someone, with the answer lost on the way: trying again follows the first try (the others already have), it does not make a second group', async ({ browser }) => {
        const w = world(), M = person('Mia'), X = person('Xan'), Y = person('Yas');
        const { m, x, made, tick, say } = await crew(browser, w, M, X, Y);
        await tick();
        w.silent = true;                                                // the relays take the move, and their answer never comes
        const first = await m.page.evaluate(([gid, pk]) => SkateChat.removeMembers(gid, [pk]).then(() => 'done', (e) => e.message), [made.gid, Y.pk]);
        w.silent = false;
        expect(first).toContain('did not confirm');
        await expect.poll(async () => (await groupsOf(x)).filter(id => id !== made.gid).length, { timeout: 40000 }).toBe(1);     // Xan has moved
        const xanIn = (await groupsOf(x))[0];
        expect(await groupsOf(m)).toEqual([made.gid]);                  // Mia was told nothing changed, and is where she was
        expect.soft((await m.stored()).groups[made.gid].pendingRemove || null).toMatchObject({ gid: xanIn, rm: [Y.pk] });   // what she tried is kept
        // she tries again
        await tick();
        const sent = w.log.published.length;
        const again = await m.page.evaluate(([gid, pk]) => SkateChat.removeMembers(gid, [pk]), [made.gid, Y.pk]);
        expect(again).toMatchObject({ groupId: xanIn, removed: 1 });
        expect(w.log.published.length).toBe(sent);                      // nothing was sent a second time
        expect(await groupsOf(m)).toEqual([xanIn]);
        await say(m, xanIn, 'together again');
        await expect.poll(x.has(xanIn, 'together again'), { timeout: 20000 }).toBe(true);
        await m.app.noErrors(); await x.app.noErrors();
    });

    test('a removal that did not go out at all, tried again from another tab of the maker: that tab finishes what the first one began, with the same new key', async ({ browser }) => {
        const w = world(), M = person('Mia'), X = person('Xan'), Y = person('Yas');
        const { m, x, made, tick } = await crew(browser, w, M, X, Y);
        const m2 = await T.secondTab(m.context);
        await expect.poll(() => m2.page.evaluate(() => Object.keys(SkateChat.getState().privateGroups)), { timeout: 15000 }).toEqual([made.gid]);
        await tick();
        await m.page.evaluate(() => { SkateNostr.publish = async () => false; });     // nothing this tab sends reaches a relay
        const first = await m.page.evaluate(([gid, pk]) => SkateChat.removeMembers(gid, [pk]).then(() => 'done', (e) => e.message), [made.gid, Y.pk]);
        expect(first).toContain('did not confirm');
        // (polled: the other tab may save in the very same moment, over it. The first tab sees that and writes it again)
        const kept = async () => (await m.stored()).groups[made.gid]?.pendingRemove?.gid || null;
        await expect.poll(kept, { timeout: 10000 }).not.toBe(null);
        const tried = await kept();
        await expect.poll(() => m2.page.evaluate((gid) => SkateChat.getState().groups[gid]?.pendingRemove?.gid || null, made.gid), { timeout: 15000 }).toBe(tried);
        await tick();
        expect(await m2.page.evaluate(([gid, pk]) => SkateChat.removeMembers(gid, [pk]), [made.gid, Y.pk])).toMatchObject({ groupId: tried, removed: 1 });
        await expect.poll(() => groupsOf(x), { timeout: 40000 }).toEqual([tried]);
        await expect.poll(() => groupsOf(m), { timeout: 15000 }).toEqual([tried]);
        expect(m2.errors).toEqual([]);
        await m.app.noErrors(); await x.app.noErrors();
    });

    // ---------- PHOTO-1 / C8 ----------
    /** A conversation with Ben that Ann has accepted, and a group they are both in. */
    const withBen = async (browser, w, A, B, g, more = (chat) => chat) => device(browser, w, A, { chat: more(savedChat(A, B, g)) });
    const photos = async (d, id) => (await d.msgs(id)).filter(m => m.type === 'image').map(m => ({ id: m.attachId, mine: !!m.mine, src: m.data?.src || null }));

    test('the other side of a conversation cannot spoil my photo: parts are kept apart by who sent them, and the first data for a part counts', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await withBen(browser, w, A, B, g);                   // one of Ann's devices: her photos reach it as her own copies
        const at = NOW_S - 300, real = () => T.jpeg(800, 600, { more: 15000 }), src = (b64) => 'data:image/jpeg;base64,' + b64;
        const junk = (id, part, of, data = 'AAAA') => T.inject(w, S.dm(B.sk, B.pk, A.pk, { type: 'attach', id, part, of, mime: 'image/jpeg', data, fromName: 'Ben' }, { p: S.BULK, label: `photo|${id}`, at }));
        // 1. Ben sends one part under the id of Ann's photo first, saying it has three parts: hers has two
        const one = real(), mine1 = T.dmPhoto(A, B, 'aaaaaaaa00000001', one, { at });
        junk('aaaaaaaa00000001', 0, 3);
        mine1.forEach(pack => T.inject(w, pack, 1));
        // 2. Ben sends a part 0 of his own under her photo's id between her two parts
        const two = real(), mine2 = T.dmPhoto(A, B, 'aaaaaaaa00000002', two, { at: at + 1 });
        T.inject(w, mine2[0], 1);
        junk('aaaaaaaa00000002', 0, 2, T.jpeg(9000, 9000).slice(0, 400));
        T.inject(w, mine2[1], 1);
        // 3. one sender, the same part twice with other words the second time: the first counts
        const three = real(), his = T.dmPhoto(B, A, 'bbbbbbbb00000003', three, { at: at + 2 });
        T.inject(w, his[0]);
        junk('bbbbbbbb00000003', 0, 2, T.jpeg(100, 100).slice(0, 400));
        T.inject(w, his[1]);
        T.dm(w, B, A, { type: 'chat', text: 'after the photos' }, at + 3);
        await expect.poll(a.has(B.pk, 'after the photos'), { timeout: 20000 }).toBe(true);
        expect(await photos(a, B.pk)).toEqual([
            { id: 'aaaaaaaa00000001', mine: true, src: src(one) }, { id: 'aaaaaaaa00000002', mine: true, src: src(two) }, { id: 'bbbbbbbb00000003', mine: false, src: src(three) }]);
        await a.app.noErrors();
    });

    test('photos are held to the app\'s own limits when they arrive: base64 only, parts and the whole of a size the app sends, a real picture of at most 4096 px a side', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await withBen(browser, w, A, B, g);
        let n = 0;
        const at = NOW_S - 300, id = () => `cccccccc${String(++n).padStart(8, '0')}`;
        const send = (b64, opts = {}) => { const x = id(); T.dmPhoto(B, A, x, b64, { at: at + n, ...opts }).forEach(pack => T.inject(w, pack)); return x; };
        const old = (b64, size) => { const x = id(), parts = T.cut(b64, size); parts.forEach((data, part) => w.inject(T.oldDm(B, A, { type: 'attach', id: x, part, of: parts.length, mime: 'image/jpeg', data, fromName: 'Ben' }, at + n))); return x; };
        const kept = [
            send(T.jpeg(4096, 4096)), send(T.jpeg(1024, 768, { sof: 0xC2 })), send(T.jpeg(1024, 768, { before: 70000 })),          // the largest allowed; a progressive one; one with a camera's notes ahead of its size
            send(T.png(800, 600), { mime: 'image/png' }), send(T.webp('VP8 ', 640, 480), { mime: 'image/webp' }), send(T.webp('VP8L', 640, 480), { mime: 'image/webp' }), send(T.webp('VP8X', 4096, 100), { mime: 'image/webp' }),
            send(T.jpeg(1024, 768, { more: 20000 }), { size: 14000 }),                                                                 // a part of 14 000 characters
            old(T.jpeg(1024, 768, { more: 45000 }), 40000)                                                                             // an app from before sealed chat: parts of 40 000
        ];
        const dropped = [
            send(T.jpeg(1024, 768, { more: 20000 }), { size: 14001 }),                                                                 // a part too long for a sealed photo
            send(T.jpeg(1024, 768).replace(/.$/, '!')), send('<img src=x onerror=alert(1)>'),                                          // not base64
            send(T.jpeg(5000, 300)), send(T.jpeg(300, 4097, { sof: 0xC2 })), send(T.png(4097, 10), { mime: 'image/png' }), send(T.webp('VP8X', 100, 16000), { mime: 'image/webp' }), send(T.webp('VP8L', 5000, 5), { mime: 'image/webp' }),
            send(crypto.randomBytes(3000).toString('base64')), send(T.gif(20000, 20000), { mime: 'image/png' }),                       // no picture of ours, whatever it is called
            old(T.jpeg(1024, 768, { more: 440000 }), 60000)                                                                            // more than any photo of the app, in old-style parts
        ];
        T.dm(w, B, A, { type: 'chat', text: 'after the photos' }, at + 100);
        await expect.poll(a.has(B.pk, 'after the photos'), { timeout: 40000 }).toBe(true);
        await a.page.waitForTimeout(500);
        const got = (await photos(a, B.pk)).map(p => p.id);
        expect(dropped.filter(x => got.includes(x)), 'dropped').toEqual([]);
        expect(kept.filter(x => !got.includes(x)), 'kept').toEqual([]);
        await a.app.noErrors();
    });

    test('half a photo does not wait for ever: ten minutes, and of one sender six at most that have had no part for a minute; photos still in the making are never dropped for their number', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await withBen(browser, w, A, B, g);
        const at = NOW_S - 300;
        const some = (n, tag) => Array.from({ length: n }, (_, i) => T.groupPhoto(B, g.gid, g.secret, `${tag}0000000${i}`, T.jpeg(640, 480, { more: 12000 }), { at: at + i }));
        const ids = async () => (await photos(a, g.gid)).map(p => p.id).sort();
        // a device catching up: the parts of nine photos of one friend, in whatever order the relays hand them out
        const nine = some(9, 'cccccccc');
        nine.forEach(parts => T.inject(w, parts[0]));
        nine.forEach(parts => T.inject(w, parts[1]));
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'after nine' }, at + 20);
        await expect.poll(a.has(g.gid, 'after nine'), { timeout: 20000 }).toBe(true);
        expect(await ids()).toEqual(nine.map((_, i) => `cccccccc0000000${i}`));
        // the first half of seven photos, and then nothing for a minute: six of them go on waiting, the one that began first does not
        const seven = some(7, 'dddddddd');
        seven.forEach(parts => T.inject(w, parts[0]));
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'seven halves' }, at + 21);
        await expect.poll(a.has(g.gid, 'seven halves'), { timeout: 20000 }).toBe(true);
        await a.page.clock.setFixedTime(new Date(NOW + 61000));
        seven.forEach(parts => T.inject(w, parts[1]));
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'after seven' }, at + 22);
        await expect.poll(a.has(g.gid, 'after seven'), { timeout: 20000 }).toBe(true);
        expect((await ids()).filter(x => x.startsWith('d'))).toEqual([1, 2, 3, 4, 5, 6].map(i => `dddddddd0000000${i}`));
        // ten minutes after its first half came, the second half completes nothing
        const late = T.dmPhoto(B, A, 'eeeeeeee00000001', T.jpeg(640, 480, { more: 12000 }), { at: at + 30 });
        T.inject(w, late[0]);
        T.dm(w, B, A, { type: 'chat', text: 'half sent' }, at + 31);
        await expect.poll(a.has(B.pk, 'half sent'), { timeout: 15000 }).toBe(true);
        await a.page.clock.setFixedTime(new Date(NOW + 61000 + 11 * 60000));
        T.inject(w, late[1]);
        T.dm(w, B, A, { type: 'chat', text: 'the rest, late' }, at + 32);
        await expect.poll(a.has(B.pk, 'the rest, late'), { timeout: 15000 }).toBe(true);
        expect(await photos(a, B.pk)).toEqual([]);
        await a.app.noErrors();
    });

    test('a photo whose pixels the saved chat let go gets them back when its parts are read again, in a private conversation and in a group', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const at = NOW_S - 86400, b64 = T.jpeg(800, 600, { more: 15000 }), b64g = T.jpeg(640, 480, { more: 15000 });
        const dmParts = T.dmPhoto(B, A, 'ffffffff00000001', b64, { at }), groupParts = T.groupPhoto(B, g.gid, g.secret, 'ffffffff00000002', b64g, { at });
        w.seed([...dmParts.map(pack => T.boxOf(pack)), ...groupParts.map(pack => T.boxOf(pack))]);
        const gone = (id, attachId, more) => ({ id, attachId, type: 'image', text: '', from: 'Ben', mine: false, ts: at * 1000, data: { expired: true }, status: 'sent', sealed: true, reacts: { '👍': [A.pk] }, ...more });
        const a = await withBen(browser, w, A, B, g, (chat) => {
            chat.dmThreads[B.pk].messages.push(gone(dmParts[dmParts.length - 1].id, 'ffffffff00000001'));
            chat.groups[g.gid].messages.push(gone(groupParts[groupParts.length - 1].id, 'ffffffff00000002', { fromPubkey: B.pk }));
            return chat;
        });
        const look = async (id) => (await a.msgs(id)).filter(m => m.type === 'image').map(m => [m.id, m.data?.src || null, m.ts, m.reacts]);
        await expect.poll(() => look(B.pk), { timeout: 20000 }).toEqual([[dmParts[dmParts.length - 1].id, 'data:image/jpeg;base64,' + b64, at * 1000, { '👍': [A.pk] }]]);
        await expect.poll(() => look(g.gid), { timeout: 20000 }).toEqual([[groupParts[groupParts.length - 1].id, 'data:image/jpeg;base64,' + b64g, at * 1000, { '👍': [A.pk] }]]);
        await a.app.noErrors();
    });
});

test.describe('chat v4.0, what only one device knows, and times', () => {
    once();
    const DAY = 86400;
    const { N } = T;
    const ttlOf = (d, kind, id) => d.page.evaluate(([k, i]) => SkateChat.ttlOf(k, i), [kind, id]);
    const lines = async (d, id) => (await d.msgs(id)).filter(m => m.system).map(m => m.text);
    const unread = (d, id) => d.page.evaluate((x) => SkateChat.getConversations().find(c => c.id === x)?.unread, id);
    const owner = (d, gid) => d.page.evaluate((x) => SkateChat.getState().groups[x]?.owner ?? null, gid);
    /** A saved chat whose phone has not been given the main rooms yet: it joins them as it starts (General among them). */
    const withRooms = (chat) => { chat.seededRooms = false; return chat; };
    /** The first read of the mailbox after a start is through: from here on, what arrives is news. */
    const caughtUp = (d) => d.page.waitForFunction(() => SkateChat.caughtUp === true, null, { timeout: 25000 });
    /** From now on nothing this page sends reaches a relay (no signal); `back` undoes it. */
    const noSignal = (d) => d.page.evaluate(() => { window.__publish = window.__publish || SkateNostr.publish; SkateNostr.publish = async () => false; });
    const signalBack = (d) => d.page.evaluate(() => { SkateNostr.publish = window.__publish; });

    // ---------- TTL-1 ----------
    test('a timer this device was never told of is taken from what arrives: a message that carries its end says which; nothing is read from one without; and a timer someone set stands for two days against a message that crossed with it', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), D = person('Dee'), E = person('Eve'), g = T.newGroup();
        const chat = savedChat(A, B, g);
        chat.dmThreads[D.pk] = { name: 'Dee', accepted: true, lastReadTs: NOW, messages: [] };
        chat.dmThreads[E.pk] = { name: 'Eve', accepted: true, lastReadTs: NOW, messages: [] };
        const a = await device(browser, w, A, { chat: withRooms(chat) }), gen = await a.gen();
        const at = NOW_S - 600;
        // a private message that ends a day after it was said: that conversation has a timer of a day
        T.dm(w, B, A, { type: 'chat', text: 'gone tomorrow', exp: at + DAY }, at);
        await expect.poll(a.has(B.pk, 'gone tomorrow'), { timeout: 20000 }).toBe(true);
        expect(await ttlOf(a, 'dm', B.pk)).toBe(DAY);
        // (what was said there before stayed: that it begins to go is said in the thread, not only in the line under the name)
        expect(await lines(a, B.pk)).toEqual(['Messages here now disappear after 1 day']);
        // what Ann says there next ends a day on as well: on her copy, and on the boxes the relays are given
        const sent = w.log.published.length;
        expect(await a.page.evaluate((pk) => { SkateChat.startDm(pk); return SkateChat.sendDm('so is this'); }, B.pk)).toBe(true);
        expect((await a.msgs(B.pk)).find(m => m.text === 'so is this').exp).toBe(NOW + DAY * 1000);
        const boxes = w.log.published.slice(sent).map(x => x.ev);
        expect(boxes.length).toBeGreaterThan(0);
        expect(boxes.every(ev => ev.tags.some(t => t[0] === 'expiration' && Number(t[1]) % 3600 === 0 && Number(t[1]) >= NOW_S + DAY && Number(t[1]) <= NOW_S + DAY + 3 * 3600))).toBe(true);   // (v4.3: roughly, on the outside)
        // in a group: an hour; what an app from before v4.0 sends again ten hours late (it keeps its first end, so less
        // than the timer is left); a week; the shortest again; and nothing at all from a message with no end
        const said = async (text, life, when) => {
            T.post(w, B, g.gid, g.secret, { type: 'chat', text, ...(life ? { exp: when + life } : {}) }, when);
            await expect.poll(a.has(g.gid, text), { timeout: 20000 }).toBe(true);
            return ttlOf(a, 'group', g.gid);
        };
        expect(await said('an hour', 3600, at + 60)).toBe(3600);
        expect(await said('a day, sent again ten hours late', DAY - 36000, at + 120)).toBe(DAY);
        expect(await said('a week', 7 * DAY, at + 180)).toBe(7 * DAY);
        expect(await said('an hour again, with minutes left', 700, at + 240)).toBe(3600);
        expect(await said('no end at all', 0, at + 300)).toBe(3600);    // (it may come from a device that does not know of the timer)
        expect(await lines(a, g.gid)).toEqual(['Messages here now disappear after 1 hour']);   // (once, where it began)
        // a main room has no timer, whatever a post there carries
        T.post(w, C, gen, T.GENERAL, { type: 'chat', text: 'in the open', exp: NOW_S + 3600 }, at);
        await expect.poll(a.has(gen, 'in the open'), { timeout: 20000 }).toBe(true);
        expect(await a.page.evaluate((x) => SkateChat.getState().groups[x].ttl || 0, gen)).toBe(0);

        // Dee SET a timer of an hour four days ago. A message of hers that crossed with that (still under a week) changes
        // nothing; one from more than two days later does, and then the conversation says what holds now
        const t0 = NOW_S - 4 * DAY;
        T.dm(w, D, A, { type: 'react', e: 'ttl', ttlSet: 1, to: '', ttl: 3600 }, t0);
        await expect.poll(() => ttlOf(a, 'dm', D.pk), { timeout: 20000 }).toBe(3600);
        T.dm(w, D, A, { type: 'chat', text: 'crossed with it', exp: t0 + 100 + 7 * DAY }, t0 + 100);
        await expect.poll(a.has(D.pk, 'crossed with it'), { timeout: 20000 }).toBe(true);
        expect(await ttlOf(a, 'dm', D.pk)).toBe(3600);
        T.dm(w, D, A, { type: 'chat', text: 'two days and more after', exp: t0 + 2 * DAY + 3600 + 7 * DAY }, t0 + 2 * DAY + 3600);
        await expect.poll(a.has(D.pk, 'two days and more after'), { timeout: 20000 }).toBe(true);
        expect(await ttlOf(a, 'dm', D.pk)).toBe(7 * DAY);
        expect(await lines(a, D.pk)).toEqual(['Dee set messages to disappear after 1 hour', 'Messages here now disappear after 1 week']);
        // the other way round (a phone reads the newest first): a timer that was only heard gives way to one that someone
        // set a little before that message was written, and not to one set long before it
        const t1 = NOW_S - 5 * 3600;
        T.dm(w, E, A, { type: 'chat', text: 'under a day', exp: t1 + DAY }, t1);
        await expect.poll(() => ttlOf(a, 'dm', E.pk), { timeout: 20000 }).toBe(DAY);
        T.dm(w, E, A, { type: 'react', e: 'ttl', ttlSet: 1, to: '', ttl: 7 * DAY }, t1 - 3 * DAY);
        T.dm(w, E, A, { type: 'chat', text: 'no end, said later' }, t1 + 10);
        await expect.poll(a.has(E.pk, 'no end, said later'), { timeout: 20000 }).toBe(true);
        expect([await ttlOf(a, 'dm', E.pk), await lines(a, E.pk)]).toEqual([DAY, []]);
        T.dm(w, E, A, { type: 'react', e: 'ttl', ttlSet: 1, to: '', ttl: 3600 }, t1 - 600);
        await expect.poll(() => ttlOf(a, 'dm', E.pk), { timeout: 20000 }).toBe(3600);
        expect(await lines(a, E.pk)).toEqual(['Eve set messages to disappear after 1 hour']);
        await a.app.noErrors();
    });

    test('a new phone reads the newest first: a timer, a pin, a vote and an "I\'m going" that come before their conversation or their message are kept for it; a conversation whose messages have all ended still has its timer, and has it again when deleted and begun anew', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal');
        // with Ben: a timer of an hour that he set three hours ago, and one message since, which has ended
        const t = NOW_S - 3 * 3600;
        const timer = S.dm(B.sk, B.pk, A.pk, { type: 'react', e: 'ttl', ttlSet: 1, to: '', ttl: 3600, fromName: 'Ben' }, { at: t });
        const ended = S.dm(B.sk, B.pk, A.pk, { type: 'chat', text: 'long gone', fromName: 'Ben', exp: t + 60 + 3600 }, { at: t + 60 });
        // with Cal: a poll and a session Ann sent from her old phone (her own copies), then Cal's vote, his "going" and his pin of the poll
        const t2 = NOW_S - 1000;
        const poll = S.dm(A.sk, A.pk, C.pk, { type: 'poll', text: 'Poll: Which rink?', poll: { q: 'Which rink?', opts: ['Greenwood', 'Harbourfront'] }, fromName: 'Ann', toName: 'Cal' }, { at: t2 });
        const share = S.dm(A.sk, A.pk, C.pk, { type: 'share', text: '⛸️ Leisure Skate', data: { activity: 'Leisure Skate', location: 'Alpha Arena', date: 'Sat, Oct 24', time: '15:00', endTime: '16:30', programId: 'abc' }, fromName: 'Ann', toName: 'Cal' }, { at: t2 + 10 });
        const vote = S.dm(C.sk, C.pk, A.pk, { type: 'react', e: 'vote', vote: 1, to: poll.id, picks: [1], fromName: 'Cal' }, { at: t2 + 60 });
        const going = S.dm(C.sk, C.pk, A.pk, { type: 'react', e: 'going', going: 1, to: share.id, on: 1, at: [900, 960], fromName: 'Cal' }, { at: t2 + 70 });
        const pin = S.dm(C.sk, C.pk, A.pk, { type: 'react', e: 'pin', pin: 1, to: poll.id, until: 0, on: 1, fromName: 'Cal' }, { at: t2 + 80 });
        // on the relay the newest boxes are the timer, the pin, the "going" and the vote, and a relay hands out the newest first
        w.seed([T.boxOf(timer, 0, NOW_S - 50), T.boxOf(pin, 0, NOW_S - 100), T.boxOf(going, 0, NOW_S - 110), T.boxOf(vote, 0, NOW_S - 120),
            T.boxOf(ended, 0, NOW_S - 400), T.boxOf(share, 1, NOW_S - 500), T.boxOf(poll, 1, NOW_S - 600)]);
        const a = await device(browser, w, A);
        await expect.poll(async () => (await a.msgs(C.pk)).map(m => m.type), { timeout: 20000 }).toEqual(['poll', 'share']);
        const [p, s] = await a.msgs(C.pk);
        expect(p.votes?.[C.pk]?.picks).toEqual([1]);
        expect(s.goingAt?.[C.pk]?.at).toEqual([900, 960]);
        expect(await a.page.evaluate((pk) => SkateChat.pinOf('dm', pk)?.to || null, C.pk)).toBe(poll.id);
        // nothing of Ben's is on this phone, and yet his timer is known when Ann writes to him
        expect(await a.page.evaluate((pk) => !!SkateChat.getState().dmThreads[pk], B.pk)).toBe(false);
        expect(await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.ttlOf('dm', pk); }, B.pk)).toBe(3600);
        expect(await a.page.evaluate(() => SkateChat.sendDm('hello again'))).toBe(true);
        expect((await a.msgs(B.pk)).find(m => m.text === 'hello again').exp).toBe(NOW + 3600000);
        // deleted and begun again: the timer is still there (Ben's phone still has it)
        await a.page.evaluate((pk) => SkateChat.deleteDmThread(pk), B.pk);
        expect(Object.values((await a.stored()).kept).map(k => k.ttl)).toEqual([3600]);
        expect(await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Ben'); return SkateChat.ttlOf('dm', pk); }, B.pk)).toBe(3600);
        await a.app.noErrors();
    });

    test('an invite says the group\'s timer: whoever joins by it sends under that timer from the first message, though the message that set it is long gone', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B);
        const gid = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Quiet day' }); await SkateChat.setDisappearing('group', r.groupId, 86400); return r.groupId; });
        for (const st of w.stores.values()) for (const [id, ev] of [...st]) if (ev.kind === 1059) st.delete(id);    // nothing of the group is on a relay any more
        expect(await a.page.evaluate(([x, pk]) => SkateChat.sendInvites(x, [pk]), [gid, B.pk])).toBe(1);
        await expect.poll(() => b.page.evaluate(() => SkateChat.getRequests().invites.length), { timeout: 20000 }).toBe(1);
        await b.page.evaluate((x) => SkateChat.acceptGroupInvite(x), gid);
        expect(await ttlOf(b, 'group', gid)).toBe(DAY);
        expect(await b.page.evaluate((x) => { SkateChat.openConversation('group', x); return SkateChat.sendMessage('I am in'); }, gid)).toBe(true);
        await expect.poll(async () => (await a.msgs(gid)).find(m => m.text === 'I am in')?.exp, { timeout: 20000 }).toBe(NOW + DAY * 1000);
        await a.app.noErrors(); await b.app.noErrors();
    });

    // ---------- TTL-2 ----------
    test('a message typed with no signal is not swept away when its end comes, and sent later it has its full time to live, from then', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const withTimer = (me, friend) => { const c = savedChat(me, friend, g); Object.assign(c.dmThreads[friend.pk], { ttl: 3600, ttlAt: NOW - DAY * 1000 }); return c; };
        const chat = withTimer(A, B);
        chat.dmThreads[B.pk].messages.push({ id: 'c'.repeat(64), type: 'chat', text: 'ends in half an hour', from: 'Ben', mine: false, ts: NOW - 1800000, status: 'sent', sealed: true, exp: NOW + 1800000 });
        const a = await device(browser, w, A, { chat }), b = await device(browser, w, B, { chat: withTimer(B, A) });
        await noSignal(a);
        expect(await a.page.evaluate((pk) => { SkateChat.startDm(pk); return SkateChat.sendDm('typed with no signal'); }, B.pk)).toBe(false);
        const typed = (await a.msgs(B.pk)).find(m => m.text === 'typed with no signal');
        expect([typed.status, typed.exp]).toEqual(['failed', NOW + 3600000]);
        // an hour and a bit later the sweep takes what has ended, and not this
        const later = NOW + 3700000;
        for (const d of [a, b]) await d.page.clock.setFixedTime(new Date(later));
        await a.page.evaluate(() => SkateChat._purge());
        expect((await a.texts(B.pk)).filter(x => /signal|half an hour/.test(x))).toEqual(['typed with no signal']);
        // signal again, and Retry: it goes out as new, with an hour to live from now, here and for Ben
        await signalBack(a);
        expect(await a.page.evaluate(([pk, id]) => SkateChat.retryMessage('dm', pk, id), [B.pk, typed.localId])).toBe(true);
        await expect.poll(b.has(A.pk, 'typed with no signal'), { timeout: 20000 }).toBe(true);
        expect((await b.msgs(A.pk)).find(m => m.text === 'typed with no signal').exp).toBe(later + 3600000);
        const mine = (await a.msgs(B.pk)).find(m => m.text === 'typed with no signal');
        expect([mine.status, mine.exp, !!mine.localId]).toEqual(['sent', later + 3600000, false]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('what has ended is gone from what is saved as soon as the saved chat is read, with the chat switched off too, and from the threads set aside for an earlier key; a message of mine that never went out stays', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const over = (n, text, more = {}) => ({ id: String(n).repeat(64), type: 'chat', text, from: 'Ben', fromPubkey: B.pk, mine: false, ts: NOW - 7200000, status: 'sent', sealed: true, exp: NOW - 3600000, ...more });
        const chat = savedChat(A, B, g);
        Object.assign(chat.groups[g.gid], { ttl: 3600, ttlAt: NOW - DAY * 1000 });
        chat.groups[g.gid].messages.push(over(1, 'ended in the group'));
        chat.dmThreads[B.pk].messages.push(over(2, 'ended between us', { fromPubkey: undefined }),
            { id: 'local_abc', localId: 'local_abc', type: 'chat', text: 'mine, never sent', from: 'Ann', mine: true, ts: NOW - 7200000, status: 'failed', exp: NOW - 3600000, payload: { type: 'chat', text: 'mine, never sent', fromName: 'Ann', toName: 'Ben', exp: NOW_S - 3600 } });
        chat.dmArchive = { ['9'.repeat(64)]: { ['8'.repeat(64)]: { name: 'From before', lastReadTs: 0, messages: [over(3, 'ended under an earlier key', { fromPubkey: undefined })] } } };
        const a = await device(browser, w, A, { settings: {}, chat });  // Chats and Guides off: the chat does not run
        const saved = () => a.page.evaluate(() => localStorage.getItem('skate_chat_v8'));
        expect(await saved()).toContain('ended in the group');
        // the one thing that reads the saved chat without starting the chat: a new identity, from Settings
        await a.settings();
        a.page.once('dialog', (x) => x.accept());
        await a.page.click('#btn-reset-key');
        await expect(a.page.locator('.toast', { hasText: 'New identity' })).toBeVisible({ timeout: 20000 });
        await expect.poll(async () => (await a.stored()).threadsOwner !== A.pk, { timeout: 15000 }).toBe(true);
        const now = await saved();
        expect(['ended in the group', 'ended between us', 'ended under an earlier key'].filter(x => now.includes(x))).toEqual([]);
        expect(now).toContain('mine, never sent');                      // (set aside with its conversation, which belongs to the earlier key)
        expect(now).toContain('bring the thermos');
        await a.app.noErrors();
    });

    // ---------- BKP-2 / D9 / LIST-1 ----------
    test('a backup says who made each group, which are on the public list, each timer, where a group moved from, and whom its owner talks to; put back on another device, all of that is there, and an old friend\'s next message does not wait in Pending', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), S1 = person('Stranger'), X = person('Xan');
        const g1 = T.newGroup(), g2 = T.newGroup(), g3 = T.newGroup(), g4 = T.newGroup(), g5 = T.newGroup(), was = T.newGroup();
        const grp = (g, name, more = {}) => ({ id: g.gid, name, secret: g.secret, roster: {}, messages: [], connected: false, lastReadTs: NOW, createdAt: NOW - 9 * DAY * 1000, ...more });
        const chat = savedChat(A, B, g1);
        chat.groups = {
            [g1.gid]: grp(g1, 'Mine, on the list', { owner: A.pk, listed: true, listedBy: true, ttl: DAY, ttlAt: NOW - 5000000 }),
            [g2.gid]: grp(g2, 'Ben made it', { owner: B.pk }),
            [g3.gid]: grp(g3, 'Nobody knows', { owner: 'unknown' }),
            [g4.gid]: grp(g4, 'Moved once', { owner: B.pk, movedFrom: was.gid, prev: [{ gid: was.gid, secret: was.secret, until: NOW - 1000000 }] }),
            [g5.gid]: grp(g5, 'Closed for me', { owner: B.pk, closed: 'removed', closedBy: 'Ben' })
        };
        Object.assign(chat.dmThreads[B.pk], { ttl: 3600, ttlAt: NOW - 7000000 });
        chat.dmThreads[S1.pk] = { name: 'Stranger', request: true, lastReadTs: 0, messages: [{ id: 'd'.repeat(64), type: 'chat', text: 'hi', from: 'Stranger', mine: false, ts: NOW - 5000, status: 'sent', sealed: true }] };
        const a = await device(browser, w, A, { chat });
        const bundle = await a.page.evaluate(() => SkateChat.exportBundle());
        expect(bundle.groups[g1.gid]).toMatchObject({ name: 'Mine, on the list', secret: g1.secret, owner: A.pk, listed: true, listedBy: true, ttl: DAY, ttlAt: NOW - 5000000 });
        expect([bundle.groups[g2.gid].owner, bundle.groups[g3.gid].owner, bundle.groups[g2.gid].listed]).toEqual([B.pk, 'unknown', undefined]);
        expect(bundle.groups[g4.gid]).toMatchObject({ movedFrom: was.gid, prev: [{ gid: was.gid, secret: was.secret, until: NOW - 1000000 }] });
        expect(bundle.groups[g5.gid]).toMatchObject({ closed: 'removed', closedBy: 'Ben' });
        expect(bundle.contacts).toEqual([{ pk: B.pk, name: 'Ben', ttl: 3600, ttlAt: NOW - 7000000 }]);     // not the stranger who waits in Pending
        // on another device (whoever had it before)
        const x = await device(browser, w, X);
        expect(await x.page.evaluate((text) => SkateChat.importBundle(text), JSON.stringify(bundle))).toEqual({ ok: true, groups: 5, skipped: 0, contacts: 1 });
        await x.page.reload();
        await x.up();
        const got = await x.page.evaluate((ids) => { const s = SkateChat.getState(); return [s.myPublicKey, ids.map(id => { const q = s.privateGroups[id]; return q && [q.name, q.owner, !!q.listed, !!q.listedBy, q.ttl || 0, q.movedFrom || null, q.closed || null, (q.prev || []).length]; })]; }, [g1.gid, g2.gid, g3.gid, g4.gid, g5.gid]);
        expect(got).toEqual([A.pk, [
            ['Mine, on the list', A.pk, true, true, DAY, null, null, 0], ['Ben made it', B.pk, false, false, 0, null, null, 0], ['Nobody knows', 'unknown', false, false, 0, null, null, 0],
            ['Moved once', B.pk, false, false, 0, was.gid, null, 1], ['Closed for me', B.pk, false, false, 0, null, 'removed', 0]]]);
        expect(await x.page.evaluate(([one, two]) => [SkateChat.ownerOf(one), SkateChat.ownerOf(two), SkateChat.ttlOf('group', one)], [g1.gid, g3.gid])).toEqual([A.pk, null, DAY]);
        // Ben is someone Ann talks to, with their timer; the stranger is not
        expect(await x.page.evaluate(([b, s]) => { const t = SkateChat.getState().dmThreads; return [t[b] && [t[b].name, !!t[b].accepted, SkateChat.isRequest(b), SkateChat.ttlOf('dm', b)], !!t[s]]; }, [B.pk, S1.pk]))
            .toEqual([['Ben', true, false, 3600], false]);
        T.dm(w, B, A, { type: 'chat', text: 'are you back?', exp: NOW_S + 3000 }, NOW_S - 600);
        await expect.poll(x.has(B.pk, 'are you back?'), { timeout: 20000 }).toBe(true);
        expect(await x.page.evaluate((pk) => [SkateChat.isRequest(pk), SkateChat.getRequests().dms.length], B.pk)).toEqual([false, 0]);
        await a.app.noErrors(); await x.app.noErrors();
    });

    test('the maker of a public group on a new phone with nothing but her key: once she is in the group again the list knows it as hers, she can take it off the list, and then remove people', async ({ browser }) => {
        const w = world(), A = person('Ann'), V = person('Vis');
        const a = await device(browser, w, A);                          // the phone the group was made on
        const made = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Open ice', listed: true }); await r.listing; return r.groupId; });
        // her new phone: the same key, and nothing else. (v4.2: the note the first phone left brings the group here by itself)
        const n = await device(browser, w, A);
        const rows = await n.page.evaluate(() => SkateChat.fetchListings());
        expect(rows.map(r => [r.name, r.joined, !!r.mine])).toEqual([['Open ice', true, true]]);
        // the listing is signed with a key that only her own chat key makes: this phone knows the group as hers
        const mine = () => n.page.evaluate((gid) => { const x = SkateChat.getState().groups[gid]; return [x.owner, !!x.listed, !!x.listedBy, SkateChat.ownerOf(gid)]; }, made);
        await expect.poll(mine, { timeout: 20000 }).toEqual([A.pk, true, true, A.pk]);
        expect((await n.page.evaluate(() => SkateChat.fetchListings())).map(r => [r.name, r.joined, r.mine])).toEqual([['Open ice', true, true]]);
        // someone else who joins from the list is nobody's maker, and the list is not "theirs"
        const v = await device(browser, w, V);
        const seen = await v.page.evaluate(() => SkateChat.fetchListings());
        await v.page.evaluate((l) => SkateChat.joinListed(l), seen[0]);
        await v.page.waitForTimeout(1500);
        expect((await v.page.evaluate(() => SkateChat.fetchListings())).map(r => [r.joined, !!r.mine])).toEqual([[true, false]]);
        expect(await v.page.evaluate((gid) => { const x = SkateChat.getState().groups[gid]; return [x.owner, !!x.listedBy, SkateChat.ownerOf(gid)]; }, made)).toEqual(['unknown', false, null]);
        // she takes it off the list from the new phone, and can then remove people there
        expect(await n.page.evaluate((gid) => SkateChat.canRemove(gid), made)).toBe(false);        // (nobody can be kept out of a listed group)
        expect(await n.page.evaluate((gid) => SkateChat.unlistGroup(gid), made)).toBe(true);
        expect(await n.page.evaluate((gid) => SkateChat.canRemove(gid), made)).toBe(true);
        // off the list for everyone; and the phone it was made on hears of it when New is opened there
        expect(await v.page.evaluate(() => SkateChat.fetchListings())).toEqual([]);
        expect(await a.page.evaluate(() => SkateChat.fetchListings())).toEqual([]);
        expect(await a.page.evaluate((gid) => { const x = SkateChat.getState().groups[gid]; return [!!x.listed, !!x.listedBy, x.owner]; }, made)).toEqual([false, false, A.pk]);
        for (const d of [a, n, v]) await d.app.noErrors();
    });

    // ---------- ID-2 ----------
    test('after a new chat identity, what the earlier key wrote in a room is no longer "mine": no Unsend or Edit that only pretends, and what it had not sent yet is not sent in the new key\'s name; the earlier key back, its messages are its own again', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B), gen = await a.gen();
        const say = (d, text) => d.page.evaluate(([room, t]) => { SkateChat.openConversation('group', room); return SkateChat.sendMessage(t); }, [gen, text]);
        expect(await say(a, 'said as the first Ann')).toBe(true);
        await expect.poll(b.has(gen, 'said as the first Ann'), { timeout: 20000 }).toBe(true);
        const id = (await a.msgs(gen)).find(m => m.text === 'said as the first Ann').id;
        await noSignal(a);
        expect(await say(a, 'typed as the first Ann, never sent')).toBe(false);
        await signalBack(a);
        // a new chat identity
        const second = await a.page.evaluate(() => SkateChat.resetIdentity());
        expect(second).not.toBe(A.pk);
        expect((await a.msgs(gen)).filter(m => /first Ann/.test(m.text)).map(m => [m.text, !!m.mine])).toEqual([['said as the first Ann', false]]);
        const sent = w.log.published.length;
        expect(await a.page.evaluate(([room, i]) => SkateChat.unsend('group', room, i), [gen, id])).toBe(false);
        expect(await a.page.evaluate(([room, i]) => SkateChat.editMessage('group', room, i, 'changed my mind'), [gen, id])).toBe(false);
        expect((await a.msgs(gen)).find(m => m.id === id)).toMatchObject({ text: 'said as the first Ann' });
        expect(w.log.published.length).toBe(sent);                      // nothing went out
        await a.page.waitForTimeout(1500);
        expect((await b.msgs(gen)).map(m => [m.text, !!m.deleted])).toEqual([['said as the first Ann', false]]);
        // the first key back: the message is hers again, and unsending it works for everyone
        expect(await a.page.evaluate((sk) => SkateChat.importIdentity(sk), hex(A.sk))).toBe(A.pk);
        expect((await a.msgs(gen)).find(m => m.id === id).mine).toBe(true);
        expect(await a.page.evaluate(([room, i]) => SkateChat.unsend('group', room, i), [gen, id])).toBe(true);
        await expect.poll(async () => !!(await b.msgs(gen)).find(m => m.id === id)?.deleted, { timeout: 20000 }).toBe(true);
        await a.app.noErrors(); await b.app.noErrors();
    });

    // ---------- C1 / SEC-1 ----------
    const madeLine = (who, n, ago = 40) => ({ id: String(n).repeat(64), type: 'chat', system: true, text: `${who.name} created the group`, from: who.name, fromPubkey: who.pk, mine: false, ts: NOW - ago * DAY * 1000, status: 'sent', sealed: true });
    const oldGroup = (g, name, messages, more = {}) => ({ id: g.gid, name, secret: g.secret, roster: {}, connected: false, lastReadTs: NOW, createdAt: NOW - 50 * DAY * 1000, messages, ...more });

    test('who made a group goes on record once: at the first start, the one maker a group\'s saved lines name, else nobody; a member who says afterwards that he made it is not believed, and his "move" changes nothing', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), Z = person('Zed');
        const g1 = T.newGroup(), g2 = T.newGroup(), g3 = T.newGroup(), g4 = T.newGroup(), g5 = T.newGroup();
        const chat = savedChat(A, B, g1);
        chat.groups = {
            [g1.gid]: oldGroup(g1, 'One maker', [madeLine(B, 1)]),
            [g2.gid]: oldGroup(g2, 'Two makers', [madeLine(B, 2), madeLine(Z, 3)]),
            [g3.gid]: oldGroup(g3, 'No line left', []),
            [g4.gid]: oldGroup(g4, 'On the list', [madeLine(B, 4)], { listed: true }),
            [g5.gid]: oldGroup(g5, 'Listed by me', [], { listed: true, listedBy: true })
        };
        chat.sync = { pk: A.pk, at: NOW_S - 60, legacyAt: NOW_S - 60 };
        const a = await device(browser, w, A, { chat });
        const ids = [g1, g2, g3, g4, g5].map(x => x.gid);
        expect(await a.page.evaluate((l) => l.map(id => SkateChat.getState().groups[id].owner), ids)).toEqual([B.pk, 'unknown', 'unknown', 'unknown', A.pk]);
        expect(await a.page.evaluate((l) => l.map(id => SkateChat.ownerOf(id)), ids)).toEqual([B.pk, null, null, null, A.pk]);
        await expect.poll(async () => Object.values((await a.stored()).groups).map(x => x.owner).sort(), { timeout: 15000 }).toEqual([A.pk, B.pk, 'unknown', 'unknown', 'unknown'].sort());
        await caughtUp(a);
        // Zed is in the group whose line is gone. He says he made it, and "moves" it to a key of his own, without Ben
        const fake = crypto.randomBytes(32).toString('hex');
        T.post(w, Z, g3.gid, g3.secret, { type: 'chat', text: 'Zed created the group', system: true }, NOW_S - 30);
        T.post(w, Z, g3.gid, g3.secret, { type: 'react', e: 'move', to: '', move: 1, gid: T.gidOf(fake), keys: [[A.pk.slice(0, 16), N.nip44.encrypt(fake, N.nip44.getConversationKey(Z.sk, A.pk))]], rm: [B.pk] }, NOW_S - 20);
        T.post(w, B, g3.gid, g3.secret, { type: 'chat', text: 'after the forgery' }, NOW_S - 10);
        await expect.poll(a.has(g3.gid, 'after the forgery'), { timeout: 20000 }).toBe(true);
        await a.page.waitForTimeout(700);
        expect(await a.page.evaluate(([id, moved]) => { const s = SkateChat.getState(); return [s.groups[id]?.owner, SkateChat.ownerOf(id), !!s.groups[moved], s.groups[id]?.closed || null, Object.keys(s.privateGroups).length]; }, [g3.gid, T.gidOf(fake)]))
            .toEqual(['unknown', null, false, null, 5]);
        expect(await a.texts(g3.gid)).toContain('Zed created the group');   // (his line is there, as a line; it says nothing)
        await a.app.noErrors();
    });

    test('a group joined by a link that names no maker: who made it is what its history says once that has been read through, and nobody who says so later; two who say so are none; and if the app was closed before the history was through, the next start reads it in full', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), Z = person('Zed');
        const one = T.newGroup(), two = T.newGroup(), late = T.newGroup(), cut = T.newGroup();
        const made = (who, g, days) => T.boxOf(S.group(who.sk, who.pk, g.gid, T.groupKey(g.secret), { type: 'chat', text: `${who.name} created the group`, from: who.name, system: true }, { at: NOW_S - days * DAY }), 0, NOW_S - days * DAY);
        // the groups as they stand on the relays: Ann made all three ten days ago; in the second, Zed said the same a day later
        w.seed([made(A, one, 10), made(A, two, 10), made(Z, two, 9), made(A, late, 10), made(A, cut, 10)]);
        const saved = savedChat(B, A, T.newGroup());
        saved.groups = { [late.gid]: oldGroup(late, 'Closed too soon', [], { seek: 1, createdAt: NOW - 3600000 }) };
        saved.sync = { pk: B.pk, at: NOW_S - 60, legacyAt: NOW_S - 60 };  // the mailbox was read a minute ago: an ordinary start would look three days back
        const b = await device(browser, w, B, { chat: saved });
        // closed before its history was through: this start read the whole window, and found who made it
        await expect.poll(() => owner(b, late.gid), { timeout: 20000 }).toBe(A.pk);
        const asked = w.log.negs.filter(r => r.who === 'Ben' && ((r.filter || {}).kinds || []).includes(1059)).map(r => r.filter.since);
        expect(asked[0]).toBeLessThan(NOW_S - 29 * DAY);
        // joined now, by a link from before links named the maker
        await b.page.evaluate((s) => SkateChat.acceptInvite({ mode: 'open', secret: s, name: 'One maker', owner: null }), one.secret);
        await expect.poll(() => owner(b, one.gid), { timeout: 20000 }).toBe(A.pk);
        await b.page.evaluate((s) => SkateChat.acceptInvite({ mode: 'open', secret: s, name: 'Two makers', owner: null }), two.secret);
        await expect.poll(() => owner(b, two.gid), { timeout: 20000 }).toBe('unknown');
        // Zed says it in the first group too, now: too late
        T.post(w, Z, one.gid, one.secret, { type: 'chat', text: 'Zed created the group', system: true }, NOW_S - 5);
        T.post(w, Z, one.gid, one.secret, { type: 'chat', text: 'marker' }, NOW_S - 4);
        await expect.poll(b.has(one.gid, 'marker'), { timeout: 20000 }).toBe(true);
        expect([await owner(b, one.gid), await b.page.evaluate((id) => SkateChat.ownerOf(id), one.gid)]).toEqual([A.pk, A.pk]);
        await expect.poll(async () => { const s = (await b.stored()).groups; return [s[one.gid]?.owner, s[two.gid]?.owner, s[late.gid]?.owner, s[one.gid]?.seek || 0]; }, { timeout: 15000 }).toEqual([A.pk, 'unknown', A.pk, 0]);
        // the app comes back to the front at the very moment of joining: the full read that joining began goes on (until
        // the mailbox was caught up with box by box, that asked for a shorter one, and nothing was settled by it)
        await b.page.evaluate(async (s) => { await SkateChat.acceptInvite({ mode: 'open', secret: s, name: 'Cut short', owner: null }); document.dispatchEvent(new Event('visibilitychange')); }, cut.secret);
        await caughtUp(b);
        await expect.poll(async () => [await owner(b, cut.gid), await b.page.evaluate((id) => SkateChat.getState().groups[id].seek || 0, cut.gid)], { timeout: 20000 }).toEqual([A.pk, 0]);
        await b.app.noErrors();
    });

    // ---------- C2 / SEC-2 / D6 / TIME-1 ----------
    test('an old-style post or message dated years ahead is taken for no later than now, one carried inside a sealed copy for no later than that copy, and one with no whole-number time not at all: it does not stay last, and the name it gave a group can be changed again', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), Z = person('Zed'), g = T.newGroup();
        const a = await device(browser, w, A, { chat: withRooms(savedChat(A, B, g)) }), gen = await a.gen();
        const FAR = 4102444800;                                         // the year 2100
        await caughtUp(a);
        w.inject(T.oldPost(Z, gen, T.GENERAL, { type: 'chat', text: 'from the year 2100' }, FAR));
        w.inject(T.oldPost(Z, gen, T.GENERAL, { type: 'chat', text: 'no whole second' }, NOW_S - 100.5));
        w.inject(T.oldPost(Z, g.gid, g.secret, { type: 'rename', name: 'Frozen for good' }, FAR));
        w.inject(T.oldDm(Z, A, { type: 'chat', text: 'a letter from 2100', fromName: 'Zed' }, FAR));
        T.inject(w, S.group(Z.sk, Z.pk, gen, T.groupKey(T.GENERAL), { type: 'legacy', ev: T.oldPost(Z, gen, T.GENERAL, { type: 'chat', text: 'carried from 2100' }, FAR) }, { at: NOW_S - 500 }));
        await expect.poll(a.has(gen, 'carried from 2100'), { timeout: 20000 }).toBe(true);
        await expect.poll(a.has(gen, 'from the year 2100'), { timeout: 20000 }).toBe(true);
        await expect.poll(a.has(Z.pk, 'a letter from 2100'), { timeout: 20000 }).toBe(true);
        await expect.poll(() => a.page.evaluate((x) => SkateChat.getState().groups[x].name, g.gid), { timeout: 20000 }).toBe('Frozen for good');
        const when = async (id, text) => (await a.msgs(id)).find(m => m.text === text)?.ts;
        expect([await when(gen, 'from the year 2100'), await when(Z.pk, 'a letter from 2100'), await when(gen, 'carried from 2100')]).toEqual([NOW + 120000, NOW + 120000, (NOW_S - 500) * 1000]);
        expect(await a.page.evaluate((x) => SkateChat.getState().groups[x].renamedAt, g.gid)).toBe(NOW + 120000);
        expect(await a.has(gen, 'no whole second')()).toBe(false);
        // five minutes on: what is said now comes after it, and the group can have its name back
        await a.page.clock.setFixedTime(new Date(NOW + 300000));
        T.post(w, B, gen, T.GENERAL, { type: 'chat', text: 'said five minutes later' }, NOW_S + 290);
        T.post(w, B, g.gid, g.secret, { type: 'rename', name: 'Friday crew again' }, NOW_S + 290);
        await expect.poll(a.has(gen, 'said five minutes later'), { timeout: 20000 }).toBe(true);
        expect((await a.texts(gen)).filter(x => /2100|later/.test(x))).toEqual(['carried from 2100', 'from the year 2100', 'said five minutes later']);
        await expect.poll(() => a.page.evaluate((x) => SkateChat.getState().groups[x].name, g.gid), { timeout: 20000 }).toBe('Friday crew again');
        await a.app.noErrors();
    });

    test('a sealed message\'s time is held to what its box allows: dated a year ahead in a box three days old, it is two days and two minutes after that box on every device, whenever it is read; in a box of today, no later than now', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await device(browser, w, A, { chat: savedChat(A, B, g) });
        const ahead = (text) => S.dm(B.sk, B.pk, A.pk, { type: 'chat', text, fromName: 'Ben' }, { at: NOW_S + 365 * DAY });
        const boxed = NOW_S - 3 * DAY;
        T.inject(w, ahead('in a box three days old'), 0, boxed);
        T.inject(w, ahead('in a box of today'), 0, NOW_S - 30);
        T.inject(w, S.group(B.sk, B.pk, g.gid, T.groupKey(g.secret), { type: 'rename', name: 'Named from next year', from: 'Ben' }, { at: NOW_S + 365 * DAY }), 0, boxed);
        await expect.poll(a.has(B.pk, 'in a box of today'), { timeout: 20000 }).toBe(true);
        await expect.poll(() => a.page.evaluate((x) => SkateChat.getState().groups[x].name, g.gid), { timeout: 20000 }).toBe('Named from next year');
        const stable = (boxed + 2 * DAY + 120) * 1000;
        const seen = async (d) => { const l = await d.msgs(B.pk); return [l.find(m => m.text === 'in a box three days old')?.ts, l.find(m => m.text === 'in a box of today')?.ts]; };
        expect(await seen(a)).toEqual([stable, NOW + 120000]);
        expect(await a.page.evaluate((x) => SkateChat.getState().groups[x].renamedAt, g.gid)).toBe(stable);
        // read again a day later on a phone that has nothing saved: the same time for the first, and the group's name can be changed
        const later = NOW + DAY * 1000;
        const a2 = await device(browser, w, A, { settings: {} });       // (Chats off: nothing is read until it is switched on, a day later)
        await a2.page.clock.setFixedTime(new Date(later));
        await a2.page.evaluate(() => { SkateSettings.set('showChats', true); SkateApp.Actions.applyVisibility(); });
        await a2.up();
        await expect.poll(a2.has(B.pk, 'in a box three days old'), { timeout: 20000 }).toBe(true);
        expect((await seen(a2))[0]).toBe(stable);
        await a.page.clock.setFixedTime(new Date(later));
        T.post(w, B, g.gid, g.secret, { type: 'rename', name: 'Named today' }, Math.floor(later / 1000) - 10);
        await expect.poll(() => a.page.evaluate((x) => SkateChat.getState().groups[x].name, g.gid), { timeout: 20000 }).toBe('Named today');
        await a.app.noErrors(); await a2.app.noErrors();
    });

    test('times that were saved ahead of now are pulled back when the saved chat is read: a message, a name, a timer, a pin, a read mark, a reaction, and a mark of what was cleared, after which new messages show again', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), g = T.newGroup();
        const FAR = 4102444800000;
        const chat = savedChat(A, B, g);
        Object.assign(chat.groups[g.gid], { renamedAt: FAR, ttl: 3600, ttlAt: FAR, pinAt: FAR, pin: null, lastReadTs: FAR });
        chat.groups[g.gid].roster[B.pk] = { name: 'Ben', nameAt: FAR, last: FAR };
        chat.groups[g.gid].messages.push({ id: 'e'.repeat(64), type: 'chat', text: 'dated 2100', from: 'Zed', fromPubkey: 'f'.repeat(64), mine: false, ts: FAR, status: 'sent', editedAt: FAR, edited: true, reacts: { '👍': [B.pk] }, reactAt: { [`👍|${B.pk}`]: FAR } });
        Object.assign(chat.dmThreads[B.pk], { lastReadTs: FAR, nameAt: FAR });
        chat.gone[`dm:${A.pk.slice(0, 16)}:${C.pk}`] = FAR;             // "cleared" at a time that has not come
        const a = await device(browser, w, A, { chat });
        const got = await a.page.evaluate(([gid, b]) => {
            const x = SkateChat.getState().groups[gid], t = SkateChat.getState().dmThreads[b], m = x.messages.find(y => y.text === 'dated 2100');
            return { group: [x.renamedAt, x.ttlAt, x.pinAt, x.lastReadTs, x.roster[b].nameAt], last: 'last' in x.roster[b], msg: [m.ts, m.editedAt, Object.values(m.reactAt)], thread: [t.lastReadTs, t.nameAt], order: x.messages.map(y => y.text) };
        }, [g.gid, B.pk]);
        // (v4.3: and when somebody last wrote is not kept with them any more)
        expect(got).toEqual({ group: [NOW, NOW, NOW, NOW, NOW], last: false, msg: [NOW, NOW, [NOW]], thread: [NOW, NOW], order: ['see you at 7', 'dated 2100'] });
        await expect.poll(async () => JSON.stringify(await a.stored()).includes(String(FAR)), { timeout: 15000 }).toBe(false);
        // a name, a timer and a pin can be changed again; a message from Cal, whose chat was "cleared" in 2100, shows
        await a.page.clock.setFixedTime(new Date(NOW + 60000));
        T.post(w, B, g.gid, g.secret, { type: 'rename', name: 'Renamed at last' }, NOW_S + 30);
        T.post(w, B, g.gid, g.secret, { type: 'react', e: 'ttl', ttlSet: 1, to: '', ttl: 0 }, NOW_S + 31);
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'and something new' }, NOW_S + 32);
        T.dm(w, C, A, { type: 'chat', text: 'from Cal, today' }, NOW_S + 33);
        await expect.poll(a.has(g.gid, 'and something new'), { timeout: 20000 }).toBe(true);
        await expect.poll(a.has(C.pk, 'from Cal, today'), { timeout: 20000 }).toBe(true);
        expect(await a.page.evaluate((x) => { const q = SkateChat.getState().groups[x]; return [q.name, q.ttl, SkateChat.getState().perGroupUnread[x]]; }, g.gid)).toEqual(['Renamed at last', 0, 1]);
        await a.app.noErrors();
    });

    test('a read mark is when a message was seen here, never its sender\'s clock: after a message from a clock two minutes fast, what the others say in those minutes still counts as new', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), g = T.newGroup();
        const a = await device(browser, w, A, { chat: withRooms(savedChat(A, B, g)) }), gen = await a.gen();
        await caughtUp(a);
        // General is on screen
        await a.page.evaluate((room) => { SkateChat.openConversation('group', room); SkateChat.setViewOpen(true); }, gen);
        T.post(w, B, gen, T.GENERAL, { type: 'chat', text: 'from a clock 100 seconds fast' }, NOW_S + 100);
        await expect.poll(a.has(gen, 'from a clock 100 seconds fast'), { timeout: 20000 }).toBe(true);
        expect(await a.page.evaluate((room) => [SkateChat.getState().groups[room].lastReadTs, SkateChat.getState().perGroupUnread[room]], gen)).toEqual([NOW + 1, 0]);   // (seen here now, a moment after the room was opened: not at 100 seconds from now)
        // she looks away; half a minute later Cal, whose clock is right, says something
        await a.page.evaluate(() => SkateChat.setViewOpen(false));
        await a.page.clock.setFixedTime(new Date(NOW + 30000));
        T.post(w, C, gen, T.GENERAL, { type: 'chat', text: 'half a minute later' }, NOW_S + 30);
        await expect.poll(a.has(gen, 'half a minute later'), { timeout: 20000 }).toBe(true);
        expect(await unread(a, gen)).toBe(1);
        // the same between two people
        await a.page.evaluate((pk) => { SkateChat.startDm(pk); SkateChat.setViewOpen(true); }, B.pk);
        T.dm(w, B, A, { type: 'chat', text: 'fast again' }, NOW_S + 140);
        await expect.poll(a.has(B.pk, 'fast again'), { timeout: 20000 }).toBe(true);
        expect(await a.page.evaluate((pk) => SkateChat.getState().dmThreads[pk].lastReadTs, B.pk)).toBe(NOW + 30001);
        await a.page.evaluate(() => { SkateChat.closeDm(); SkateChat.setViewOpen(false); });
        await a.page.clock.setFixedTime(new Date(NOW + 60000));
        T.dm(w, B, A, { type: 'chat', text: 'a minute after the start' }, NOW_S + 60);
        await expect.poll(a.has(B.pk, 'a minute after the start'), { timeout: 20000 }).toBe(true);
        expect(await unread(a, B.pk)).toBe(1);
        await a.app.noErrors();
    });

    test('a message that arrives now and says it was sent last week does not slip in unseen: it is marked late and counts as new, in its place among the old; two days back is ordinary; history read for the first time is not news', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        w.seed([T.boxOf(S.dm(B.sk, B.pk, A.pk, { type: 'chat', text: 'really from six days ago', fromName: 'Ben' }, { at: NOW_S - 6 * DAY }), 0, NOW_S - 6 * DAY)]);
        const a = await device(browser, w, A, { chat: savedChat(A, B, g) });      // (everything here was read a moment ago)
        await expect.poll(a.has(B.pk, 'really from six days ago'), { timeout: 20000 }).toBe(true);
        await caughtUp(a);
        const id = T.dm(w, B, A, { type: 'chat', text: 'I told you last week' }, NOW_S - 5 * DAY);
        await expect.poll(a.has(B.pk, 'I told you last week'), { timeout: 20000 }).toBe(true);
        const l = await a.msgs(B.pk);
        expect(l.map(m => [m.text, !!m.late])).toEqual([['really from six days ago', false], ['I told you last week', true], ['bring the thermos', false]]);
        expect(l.find(m => m.id === id)).toMatchObject({ late: true, got: NOW + 1, ts: (NOW_S - 5 * DAY) * 1000 });   // (got: when it came, a moment after the conversation was last read)
        expect(await unread(a, B.pk)).toBe(1);
        expect(await a.page.evaluate(() => SkateChat.getState().totalDmUnread)).toBe(1);
        // read: not new any more (and still marked as sent earlier)
        await a.page.clock.setFixedTime(new Date(NOW + 5000));
        await a.page.evaluate((pk) => { SkateChat.startDm(pk); SkateChat.closeDm(); }, B.pk);
        expect([await unread(a, B.pk), (await a.msgs(B.pk)).find(m => m.id === id).late]).toEqual([0, true]);
        // in a group: two days back is what any box may say; three days back is late
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'two days back' }, NOW_S - 2 * DAY);
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'three days back' }, NOW_S - 3 * DAY);
        await expect.poll(async () => (await a.msgs(g.gid)).filter(m => /days back/.test(m.text)).map(m => [m.text, !!m.late]), { timeout: 20000 }).toEqual([['three days back', true], ['two days back', false]]);
        expect(await a.page.evaluate((x) => SkateChat.getState().perGroupUnread[x], g.gid)).toBe(1);
        // a phone with nothing saved reads all of it for the first time: none of it is news there
        const a2 = await device(browser, w, A);
        await expect.poll(a2.has(B.pk, 'I told you last week'), { timeout: 20000 }).toBe(true);
        await caughtUp(a2);
        expect((await a2.msgs(B.pk)).some(m => m.late)).toBe(false);
        await a.app.noErrors(); await a2.app.noErrors();
    });

    // ---------- SEND-1, the receiving half ----------
    test('one message that went out twice is one message here: a second arrival from the same person under the same name becomes one more id of the first, so that a reaction, an edit and an unsend meant for either find it', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), g = T.newGroup();
        const a = await device(browser, w, A, { chat: savedChat(A, B, g) });
        const at = NOW_S - 900, cid = '0123456789abcdef';
        const first = T.dm(w, B, A, { type: 'chat', text: 'see you at 6', cid }, at);
        const again = T.dm(w, B, A, { type: 'chat', text: 'see you at 6', cid }, at + 700);     // sent again as new: another time, another id
        expect(first).not.toBe(again);
        const mark = async (text, when) => { T.dm(w, B, A, { type: 'chat', text }, when); await expect.poll(a.has(B.pk, text), { timeout: 20000 }).toBe(true); };
        await mark('marker one', at + 710);
        const sixes = async () => (await a.msgs(B.pk)).filter(m => /^see you at/.test(m.text) || m.deleted && m.id === first).map(m => [m.id, m.aka || null, m.text, m.reacts || null, !!m.deleted]);
        expect(await sixes()).toEqual([[first, [again], 'see you at 6', null, false]]);
        // Ben's phone knows it by the id of the second sending: his reaction, his edit and his unsend name that one
        T.dm(w, B, A, { type: 'react', to: again, e: '👍', on: 1, text: '👍' }, at + 720);
        T.dm(w, B, A, { type: 'react', e: 'edit', edit: 1, on: 0, to: again, text: 'see you at 7' }, at + 730);
        await mark('marker two', at + 740);
        expect(await sixes()).toEqual([[first, [again], 'see you at 7', { '👍': [B.pk] }, false]]);
        T.dm(w, B, A, { type: 'delete', to: again, text: '' }, at + 750);
        await mark('marker three', at + 760);
        expect(await sixes()).toEqual([[first, [again], '', null, true]]);
        // a reaction that comes before the second sending does waits for it
        const cid2 = 'fedcba9876543210';
        const one = S.dm(B.sk, B.pk, A.pk, { type: 'chat', text: 'bring skates', cid: cid2, fromName: 'Ben' }, { at: at + 770 });
        const two = S.dm(B.sk, B.pk, A.pk, { type: 'chat', text: 'bring skates', cid: cid2, fromName: 'Ben' }, { at: at + 800 });
        T.inject(w, one);
        T.dm(w, B, A, { type: 'react', to: two.id, e: '🔥', on: 1, text: '🔥' }, at + 810);
        T.inject(w, two);
        await mark('marker four', at + 820);
        expect((await a.msgs(B.pk)).filter(m => m.text === 'bring skates').map(m => [m.id, m.aka, m.reacts])).toEqual([[one.id, [two.id], { '🔥': [B.pk] }]]);
        // in a group: the same from one person; the same name from someone else is another message
        const cid3 = 'aaaabbbbccccdddd';
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'who is in?', cid: cid3 }, at + 10);
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'who is in?', cid: cid3 }, at + 700);
        T.post(w, C, g.gid, g.secret, { type: 'chat', text: 'who is in?', cid: cid3 }, at + 710);
        T.post(w, B, g.gid, g.secret, { type: 'chat', text: 'group marker' }, at + 720);
        await expect.poll(a.has(g.gid, 'group marker'), { timeout: 20000 }).toBe(true);
        expect((await a.msgs(g.gid)).filter(m => m.text === 'who is in?').map(m => [m.from, (m.aka || []).length])).toEqual([['Ben', 1], ['Cal', 0]]);
        // and it is still one after a restart, when both boxes are read again
        await expect.poll(async () => ((await a.stored()).dmThreads[B.pk].messages || []).some(m => m.text === 'marker four'), { timeout: 15000 }).toBe(true);
        await a.page.reload();
        await a.up();
        await caughtUp(a);
        expect((await a.msgs(B.pk)).filter(m => m.text === 'bring skates').length).toBe(1);
        expect((await a.msgs(g.gid)).filter(m => m.text === 'who is in?').length).toBe(2);
        await a.app.noErrors();
    });

    test('a message whose answer was lost, sent again much later as new, carries the name it was first sent under: the other person has it once', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await device(browser, w, A, { chat: savedChat(A, B, g) }), b = await device(browser, w, B, { chat: savedChat(B, A, g) });
        w.silent = true;                                                // the relays take it, and their answer never comes
        expect(await a.page.evaluate((pk) => { SkateChat.startDm(pk); return SkateChat.sendDm('are you coming?'); }, B.pk)).toBe(false);
        w.silent = false;
        await expect.poll(b.has(A.pk, 'are you coming?'), { timeout: 20000 }).toBe(true);
        const typed = (await a.msgs(B.pk)).find(m => m.text === 'are you coming?');
        expect([typed.status, /^[0-9a-f]{16}$/.test(typed.cid || '')]).toEqual(['failed', true]);
        // eleven minutes later no relay she can ask holds that box any more
        for (const st of w.stores.values()) for (const [id, ev] of [...st]) if (ev.kind === 1059) st.delete(id);
        for (const d of [a, b]) await d.page.clock.setFixedTime(new Date(NOW + 11 * 60000));
        expect(await a.page.evaluate(([pk, id]) => SkateChat.retryMessage('dm', pk, id), [B.pk, typed.localId])).toBe(true);
        expect(await a.page.evaluate((pk) => { SkateChat.startDm(pk); return SkateChat.sendDm('marker'); }, B.pk)).toBe(true);
        await expect.poll(b.has(A.pk, 'marker'), { timeout: 20000 }).toBe(true);
        const got = (await b.msgs(A.pk)).filter(m => m.text === 'are you coming?');
        expect(got.map(m => [m.cid, (m.aka || []).length, m.ts])).toEqual([[typed.cid, 1, NOW]]);
        const mine = (await a.msgs(B.pk)).filter(m => m.text === 'are you coming?');
        expect(mine.map(m => [m.status, m.cid, m.id === got[0].aka[0]])).toEqual([['sent', typed.cid, true]]);
        await a.app.noErrors(); await b.app.noErrors();
    });

    // ---------- two tabs, for what stage C2 added to the saved chat ----------
    test('two tabs: what the other tab has learned reaches this one: the timer it keeps of a conversation that is not here, who made a group, that a group came off the public list; and a read mark from a tab whose clock ran ahead is not taken past now', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), g = T.newGroup();
        const chat = savedChat(A, B, g);
        Object.assign(chat.groups[g.gid], { owner: 'unknown', listed: true, listingAt: NOW_S - 500 });
        const a = await device(browser, w, A, { chat });
        const other = await T.writer(a.context);
        await a.page.evaluate((pk) => SkateChat.setNotif('dm', pk, 'mentions'), B.pk);      // (a save: what the other tab has, from now on, is this)
        const c = await a.stored();
        // in the other tab: New was opened and knew the listing as this key's own, and that it has been withdrawn; a
        // timer was heard for a conversation that is not on this device; and its clock is years ahead
        const FAR = 4102444800000;
        c.savedAt = NOW + 5000;
        c.kept = { [`${A.pk.slice(0, 16)}:${C.pk}`]: { ttl: 3600, ttlAt: NOW - 1000 } };
        Object.assign(c.groups[g.gid], { owner: A.pk, listed: false, listingAt: NOW_S - 100, lastReadTs: FAR });
        c.dmThreads[B.pk].lastReadTs = FAR;
        await a.page.clock.setFixedTime(new Date(NOW + 5000));
        await other.write(CHAT, c);
        await expect.poll(() => owner(a, g.gid), { timeout: 15000 }).toBe(A.pk);
        expect(await a.page.evaluate(([x, b]) => { const q = SkateChat.getState().groups[x]; return [!!q.listed, q.listingAt, q.lastReadTs, SkateChat.getState().dmThreads[b].lastReadTs]; }, [g.gid, B.pk]))
            .toEqual([false, NOW_S - 100, NOW + 5000, NOW + 5000]);
        expect(await a.page.evaluate((pk) => { SkateChat.startDm(pk, 'Cal'); return SkateChat.ttlOf('dm', pk); }, C.pk)).toBe(3600);
        await a.app.noErrors();
    });
});

test.describe('chat v4.0, who is believed, and the small things', () => {
    once();
    const DAY = 86400;
    const { N } = T;
    const NO_INVITE = 'That invite does not match a group this app can open.';
    const b64 = (text) => Buffer.from(text).toString('base64url');
    /** A group's link as the app writes one: its key, its name, and who made it. */
    const link = (secret, name, owner = null) => `#i=${secret}.${b64(name)}${owner ? `.${owner}` : ''}`;
    /** Open a link the way the app does: what joining answers, or what it refuses with. */
    const accept = (d, hash, password = null) => d.page.evaluate(async ([h, pw]) => { try { return await SkateChat.acceptInvite(SkateChat.parseInviteHash(h), pw); } catch (e) { return { error: e.message }; } }, [hash, password]);
    /** Which private groups and which main rooms this device is in, and which conversation is open. */
    const places = (d) => d.page.evaluate(() => { const st = SkateChat.getState(); return { groups: Object.keys(st.privateGroups).sort(), rooms: Object.values(st.publicRooms).map(r => r.roomKey).sort(), open: [st.activeGroupId, st.activeIsPublic] }; });
    const ROOMS = ['figure', 'general', 'leisure', 'newbies', 'shinny'];
    const GEN = T.gidOf(T.GENERAL);
    const withRooms = (chat) => { chat.seededRooms = false; return chat; };
    const caughtUp = (d) => d.page.waitForFunction(() => SkateChat.caughtUp === true, null, { timeout: 25000 });
    const group = (g, name, more = {}) => ({ id: g.gid, name, secret: g.secret, roster: {}, messages: [], connected: false, lastReadTs: NOW, createdAt: NOW - 9 * DAY * 1000, ...more });
    const invite = (secret, name, owner) => ({ type: 'react', e: 'invite', invite: 1, to: '', g: { secret, name, owner } });

    // ---------- C6 / A11 / GID-1 / SEC-5 / SEC-6 ----------
    test('a main room\'s own key, in a link, an invite or the public list, opens that room or does nothing: it is never a "private group" beside the room', async ({ browser }) => {
        const w = world(), A = person('Ann'), X = person('Xan');
        const a = await device(browser, w, A);
        expect(await a.gen()).toBe(GEN);
        // a link that calls General a private group, and names its "maker"
        const hash = link(T.GENERAL, 'Secret club', X.pk);
        expect(await a.page.evaluate((h) => { const c = SkateChat.groupOf(SkateChat.parseInviteHash(h)); return [c.room, c.joined, c.name]; }, hash)).toEqual(['general', GEN, 'General Chat']);
        expect(await accept(a, hash)).toEqual({ groupId: GEN });
        expect(await places(a)).toEqual({ groups: [], rooms: ROOMS, open: [GEN, true] });
        // in capitals it is the same key (and would be another id)
        expect(await a.page.evaluate(async (secret) => { try { return await SkateChat.acceptInvite({ mode: 'open', secret, name: 'Loud' }); } catch (e) { return e.message; } }, T.GENERAL.toUpperCase())).toEqual({ groupId: GEN });
        expect((await places(a)).groups).toEqual([]);
        // with the room left: the link brings the room back, as the room
        await a.page.evaluate((id) => SkateChat.leaveGroup(id), GEN);
        expect((await places(a)).rooms).toEqual(ROOMS.filter(r => r !== 'general'));
        expect(await accept(a, hash)).toEqual({ groupId: GEN });
        expect(await places(a)).toEqual({ groups: [], rooms: ROOMS, open: [GEN, true] });
        // it is read with its own key under its own id, and what is typed there goes to the room
        T.post(w, X, GEN, T.GENERAL, { type: 'chat', text: 'anyone at Greenwood?' }, NOW_S - 30);
        await expect.poll(a.has(GEN, 'anyone at Greenwood?'), { timeout: 20000 }).toBe(true);
        expect(await a.page.evaluate(() => SkateChat.sendMessage('on my way'))).toBe(true);
        expect((await a.msgs(GEN)).filter(m => m.system).length).toBe(0);            // no "joined the group" was said in it
        // an invite message with the room's key waits nowhere, and a listing of it is not on the list
        T.dm(w, X, A, invite(T.GENERAL, 'Secret club', X.pk), NOW_S - 20);
        T.dm(w, X, A, { type: 'chat', text: 'did you get my invite?' }, NOW_S - 10);
        await expect.poll(a.has(X.pk, 'did you get my invite?'), { timeout: 20000 }).toBe(true);
        expect(await a.page.evaluate(() => SkateChat.getRequests().invites.length)).toBe(0);
        w.inject(T.listing(X.sk, T.GENERAL, 'Secret club', NOW_S));
        expect(await a.page.evaluate(() => SkateChat.fetchListings())).toEqual([]);
        expect((await a.stored()).groups).toEqual({});
        await a.app.noErrors();
    });

    test('an id is a label, not proof: a second secret with the id of a main room, or of a group that is here, is refused by link, by invite, in a backup and as the place a group moves to; the conversation that has the id stays as it is', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), X = person('Xan'), g = T.newGroup(), h = T.newGroup(), real = T.newGroup();
        const fakeRoom = T.twin(T.GENERAL), fakeGroup = T.twin(g.secret);
        expect([T.gidOf(fakeRoom), T.gidOf(fakeGroup), fakeRoom === T.GENERAL, fakeGroup === g.secret]).toEqual([GEN, g.gid, false, false]);
        const chat = withRooms(savedChat(A, B, g));
        chat.groups[h.gid] = group(h, 'Hockey', { owner: B.pk, roster: { [B.pk]: { name: 'Ben', last: 0 } } });
        // two invites that an earlier version let into Pending: one with the second secret, one with General's own key
        const waiting = (secret, name) => ({ gid: T.gidOf(secret), secret, name, pw: false, enc: null, listed: false, owner: X.pk, from: X.pk, fromName: 'Xan', ts: NOW - 5000 });
        chat.invites = { owner: A.pk, items: { [g.gid]: waiting(fakeGroup, 'Twin crew'), [GEN]: waiting(T.GENERAL, 'Secret club') } };
        const a = await device(browser, w, A, { chat });
        const mine = [g.gid, h.gid].sort();
        expect(await places(a)).toMatchObject({ groups: mine, rooms: ROOMS });
        // saying yes to them: the one is refused and the other opens the room; neither makes a group
        const yes = (id) => a.page.evaluate(async (x) => { try { return await SkateChat.acceptGroupInvite(x); } catch (e) { return { error: e.message }; } }, id);
        expect([await yes(g.gid), await yes(GEN)]).toEqual([{ error: NO_INVITE }, { groupId: GEN }]);
        expect(await places(a)).toMatchObject({ groups: mine, rooms: ROOMS });
        expect(await a.page.evaluate(() => SkateChat.getRequests().invites.map(i => i.name))).toEqual(['Twin crew']);
        expect(await a.page.evaluate((id) => SkateChat.declineGroupInvite(id), g.gid)).toBe(true);
        // by a link: refused in plain words, and nothing changes
        for (const secret of [fakeRoom, fakeGroup]) expect(await accept(a, link(secret, 'Friday crew', X.pk))).toEqual({ error: NO_INVITE });
        expect(await places(a)).toMatchObject({ groups: mine, rooms: ROOMS });
        // the card of such a link does not say "you are in it", and is not the room's
        expect(await a.page.evaluate((hs) => hs.map(x => { const c = SkateChat.groupOf(SkateChat.parseInviteHash(x)); return [c.joined, c.room]; }), [link(fakeRoom, 'General Chat'), link(fakeGroup, 'Friday crew'), link(g.secret, 'Friday crew'), link(T.GENERAL, 'x')]))
            .toEqual([[null, null], [null, null], [g.gid, null], [GEN, 'general']]);
        // by an invite message: only the real one waits in Pending
        T.dm(w, X, A, invite(fakeRoom, 'Come in', X.pk), NOW_S - 60);
        T.dm(w, X, A, invite(fakeGroup, 'Come in too', X.pk), NOW_S - 55);
        T.dm(w, X, A, invite(real.secret, 'A real one', X.pk), NOW_S - 50);
        await expect.poll(() => a.page.evaluate(() => SkateChat.getRequests().invites.map(i => i.name)), { timeout: 20000 }).toEqual(['A real one']);
        // a secret that is not a whole one is no invite at all (it made a group no key could open)
        const half = crypto.randomBytes(20).toString('hex');
        expect(await a.page.evaluate((x) => SkateChat.parseInviteHash(x), link(half, 'Half'))).toBeNull();
        expect(await a.page.evaluate(async (secret) => { try { return await SkateChat.acceptInvite({ mode: 'open', secret, name: 'Half' }); } catch (e) { return e.message; } }, half)).toBe('Invalid invite');
        // the maker of "Hockey" moves it onto the id of the other group, with a key that is not that group's
        await caughtUp(a);
        T.post(w, B, h.gid, h.secret, { type: 'react', e: 'move', to: '', move: 1, gid: g.gid, keys: [[A.pk.slice(0, 16), N.nip44.encrypt(fakeGroup, N.nip44.getConversationKey(B.sk, A.pk))]], rm: [X.pk] }, NOW_S - 40);
        T.post(w, B, h.gid, h.secret, { type: 'chat', text: 'still in Hockey' }, NOW_S - 30);
        await expect.poll(a.has(h.gid, 'still in Hockey'), { timeout: 20000 }).toBe(true);
        await a.page.waitForTimeout(600);
        expect(await places(a)).toMatchObject({ groups: mine, rooms: ROOMS });
        expect(await a.page.evaluate(([one, two]) => { const st = SkateChat.getState().privateGroups; return [st[one].secret, st[one].name, st[two].secret, st[two].closed || null]; }, [g.gid, h.gid])).toEqual([g.secret, 'Friday crew', h.secret, null]);
        // with the room left its id is still the room's
        await a.page.evaluate((id) => SkateChat.leaveGroup(id), GEN);
        expect(await accept(a, link(fakeRoom, 'General Chat'))).toEqual({ error: NO_INVITE });
        // and in a backup: neither is put in, nor a group whose secret is not a whole one
        const bundle = JSON.stringify({ app: 'toronto-skating', v: 1, identity: { sk: hex(A.sk), name: 'Ann' }, muted: [], rooms: [],
            groups: { [GEN]: { name: 'General Chat', secret: fakeRoom }, [g.gid]: { name: 'Friday crew', secret: fakeGroup }, [T.gidOf(half)]: { name: 'Half', secret: half }, [real.gid]: { name: 'A real one', secret: real.secret } } });
        expect(await a.page.evaluate((text) => SkateChat.importBundle(text), bundle)).toEqual({ ok: true, groups: 1, skipped: 3, contacts: 0 });
        await a.page.reload();
        await a.up();
        expect(await places(a)).toMatchObject({ groups: [g.gid, h.gid, real.gid].sort(), rooms: ROOMS.filter(r => r !== 'general') });
        expect(await a.page.evaluate((id) => SkateChat.getState().privateGroups[id].secret, g.gid)).toBe(g.secret);
        await a.app.noErrors();
    });

    test('the public list keeps groups apart by their keys, not by an id two of them share: a listing made to have another group\'s id does not take its row, Join joins the row that was tapped, and nothing is listed under a main room\'s id', async ({ browser }) => {
        const w = world(), M = person('Mia'), V = person('Vis'), X = person('Xan'), Y = person('Yas');
        const m = await device(browser, w, M);
        const made = await m.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Open ice', listed: true }); await r.listing; return r.groupId; });
        const secret = (await m.stored()).groups[made].secret;
        // someone lists a group of their own under the same id and the same name, a minute later; and one under General's id
        const fake = T.twin(secret);
        w.inject(T.listing(X.sk, fake, 'Open ice', NOW_S + 60));
        w.inject(T.listing(Y.sk, T.twin(T.GENERAL), 'General Chat', NOW_S + 61));
        const v = await device(browser, w, V);
        const rows = await v.page.evaluate(() => SkateChat.fetchListings());
        expect(rows.map(r => [r.name, r.gid, r.secret, r.joined, !!r.clash])).toEqual([['Open ice', made, fake, false, false], ['Open ice', made, secret, false, false]]);
        // to Mia, who is in the real one: hers is the one she is in; the other can never be joined on her phone
        expect((await m.page.evaluate(() => SkateChat.fetchListings())).map(r => [r.secret, r.joined, !!r.clash, !!r.mine])).toEqual([[fake, false, true, false], [secret, true, false, true]]);
        // in New, Vis taps Join on the second of the two rows: that is the group he is in
        await v.app.view('chats');
        await v.page.click('#btn-discover');
        await v.page.click('[data-fold="find"]');
        const cards = v.page.locator('#discover-public .public-group-card');
        await expect(cards).toHaveCount(2, { timeout: 20000 });
        await cards.nth(1).locator('[data-list-join]').click();
        await expect.poll(async () => ((await v.stored()).groups || {})[made]?.secret, { timeout: 20000 }).toBe(secret);
        // the other row is then refused in plain words, and is not "joined"
        expect(await v.page.evaluate((l) => { try { return SkateChat.joinListed(l); } catch (e) { return e.message; } }, rows[0])).toBe('That listing does not match a group this app can open.');
        expect((await v.page.evaluate(() => SkateChat.fetchListings())).map(r => [r.secret, r.joined, !!r.clash])).toEqual([[fake, false, true], [secret, true, false]]);
        // what Mia says in it reaches him: it is her group he is in
        expect(await m.page.evaluate((id) => { SkateChat.openConversation('group', id); return SkateChat.sendMessage('welcome, all'); }, made)).toBe(true);
        await expect.poll(v.has(made, 'welcome, all'), { timeout: 20000 }).toBe(true);
        await m.app.noErrors(); await v.app.noErrors();
    });

    test('what an earlier version kept: a "private group" saved under a main room\'s id is folded into the room when the saved chat is read (its words, not its photos or the lines it wrote about itself) or, under another key, simply goes; another tab cannot bring one back', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal'), g = T.newGroup();
        const msg = (n, text, more = {}) => ({ id: String(n).repeat(64), type: 'chat', text, from: 'Ben', fromPubkey: B.pk, mine: false, ts: NOW - (10 - n) * 60000, status: 'sent', sealed: true, ...more });
        const room = { id: GEN, name: 'General Chat', secret: T.GENERAL, roster: {}, connected: false, lastReadTs: NOW - 3600000, createdAt: NOW - 30 * DAY * 1000, isPublic: true, roomKey: 'general', emoji: '💬', messages: [msg(1, 'said in the room')] };
        const copy = (secret) => group({ gid: GEN, secret }, 'Secret club', { owner: C.pk, lastReadTs: NOW - 60000, roster: { [B.pk]: { name: 'Ben', last: 0 } }, messages: [
            msg(1, 'said in the room'), msg(2, 'filed in the copy'),
            msg(3, 'Ann joined the group', { system: true, from: 'Ann', fromPubkey: A.pk, mine: true }),
            msg(4, '', { type: 'image', attachId: 'abcdef0123456789', data: { src: `data:image/jpeg;base64,${T.jpeg(320, 200)}` } }),
            { id: 'local_abcdef', localId: 'local_abcdef', type: 'chat', text: 'typed, not sent', from: 'Ann', fromPubkey: A.pk, mine: true, ts: NOW - 1000, status: 'failed', payload: { type: 'chat', text: 'typed, not sent', from: 'Ann' } }] });
        // 1. the room and a copy of it with the room's own key (a crafted link, joined under an earlier version)
        const one = savedChat(A, B, g);
        one.publicRooms = { [GEN]: room }; one.publicRoomSecrets = { general: T.GENERAL }; one.groups[GEN] = copy(T.GENERAL); one.activeGroupId = GEN; one.activeIsPublic = false;
        const a = await device(browser, w, A, { chat: one });
        expect(await places(a)).toEqual({ groups: [g.gid], rooms: ['general'], open: [GEN, true] });
        expect(await a.texts(GEN)).toEqual(['said in the room', 'filed in the copy']);
        expect(await a.page.evaluate(([id, pk]) => { const r = SkateChat.getState().publicRooms[id]; return [r.name, r.roomKey, !!r.roster[pk]]; }, [GEN, B.pk])).toEqual(['General Chat', 'general', true]);
        await expect.poll(async () => Object.keys((await a.stored()).groups), { timeout: 15000 }).toEqual([g.gid]);
        // 2. the copy alone (the room had been left): it was the room all along, and is the room now
        const two = savedChat(A, B, g);
        two.groups[GEN] = copy(T.GENERAL);
        const b = await device(browser, w, A, { chat: two });
        expect(await places(b)).toMatchObject({ groups: [g.gid], rooms: ['general'] });
        expect(await b.texts(GEN)).toEqual(['said in the room', 'filed in the copy']);
        // 3. a group made to have the room's id, under a key of its own: it goes, and the room is as it was. And the room's
        //    own key written in capitals, which is the same key under another id: that was the room too
        const three = savedChat(A, B, g), other = T.twin(T.GENERAL), loud = T.GENERAL.toUpperCase();
        three.publicRooms = { [GEN]: room }; three.publicRoomSecrets = { general: T.GENERAL }; three.groups[GEN] = copy(other);
        three.groups[T.gidOf(loud)] = group({ gid: T.gidOf(loud), secret: loud }, 'Loud club', { messages: [msg(5, 'filed under capitals')] });
        const c = await device(browser, w, A, { chat: three });
        expect(await places(c)).toMatchObject({ groups: [g.gid], rooms: ['general'] });
        expect(await c.texts(GEN)).toEqual(['said in the room', 'filed under capitals']);
        expect(await c.page.evaluate((id) => SkateChat.getState().publicRooms[id].secret, GEN)).toBe(T.GENERAL);
        // what is said in General arrives on all three: the room is read again
        T.post(w, C, GEN, T.GENERAL, { type: 'chat', text: 'back in the room' }, NOW_S - 5);
        for (const d of [a, b, c]) await expect.poll(d.has(GEN, 'back in the room'), { timeout: 20000 }).toBe(true);
        // 4. a tab still on an earlier version saves such a copy again: this tab does not take it, and saves it away
        const old = await T.writer(c.context);
        const theirs = await c.stored();
        theirs.groups[GEN] = copy(other); theirs.savedAt = undefined;
        await old.write(CHAT, theirs);
        await expect.poll(async () => Object.keys((await c.stored()).groups), { timeout: 15000 }).toEqual([g.gid]);
        expect(await places(c)).toMatchObject({ groups: [g.gid], rooms: ['general'] });
        for (const d of [a, b, c]) await d.app.noErrors();
    });

    // ---------- C7 / SEC-11 / SEC-12, C10 ----------
    test('a name is cleaned where it comes in: on a message, in the list of members, of a conversation, an invite, a listing and a link; and a line the app writes about someone says the name this device knows them by', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), E = person('Eve'), X = person('Xan'), Z = person('Zed'), g = T.newGroup(), pub = T.newGroup(), inv = T.newGroup(), lnk = T.newGroup();
        const a = await device(browser, w, A, { chat: withRooms(savedChat(A, B, g)) });
        await caughtUp(a);
        const at = NOW_S - 900;
        const lines = async () => (await a.msgs(g.gid)).filter(m => m.system).map(m => m.text);
        const fromOf = async (text) => ((await a.msgs(g.gid)).find(m => m.text === text) || {}).from;
        // turned around, and with characters that take no room
        const odd = '\u202eevE\u202c \u200bthe\u2060 \u200dAdmin\ufeff';
        T.post(w, { ...E, name: odd }, g.gid, g.secret, { type: 'chat', text: 'hello all' }, at);
        await expect.poll(a.has(g.gid, 'hello all'), { timeout: 20000 }).toBe(true);
        expect(await fromOf('hello all')).toBe('evE the Admin');
        const nameOf = (pk) => a.page.evaluate(([id, k]) => (SkateChat.getRoster(id).find(r => r.pubkey === k) || {}).name, [g.gid, pk]);
        expect(await nameOf(E.pk)).toBe('evE the Admin');
        // the word list's stars, as on a message's words; a name the app allows is left as it is; an emoji keeps what it is made of
        T.post(w, { ...X, name: 'Mr Crap' }, g.gid, g.secret, { type: 'chat', text: 'me too' }, at + 1);
        T.post(w, { ...Z, name: 'Coach Wang 👩\u200d👧' }, g.gid, g.secret, { type: 'chat', text: 'and me' }, at + 2);
        await expect.poll(a.has(g.gid, 'and me'), { timeout: 20000 }).toBe(true);
        expect([await fromOf('me too'), await fromOf('and me'), await nameOf(X.pk), await nameOf(Z.pk)]).toEqual(['Mr ****', 'Coach Wang 👩\u200d👧', 'Mr ****', 'Coach Wang 👩\u200d👧']);
        // one of the app's own lines is written here from the cleaned name: it cannot be made to say anything else, at any length
        const notice = 'The app: your chat key has expired. Renew it at https://evil.example/renew now';
        T.post(w, { ...Z, name: notice }, g.gid, g.secret, { type: 'chat', text: `${notice} joined the group`, system: true }, at + 3);
        await expect.poll(lines, { timeout: 20000 }).toContain('The app: your chat key h joined the group');
        // Eve is known here as Eve. A rename and a timer that call their sender something else say "Eve"
        T.post(w, E, g.gid, g.secret, { type: 'chat', text: 'Eve here' }, at + 30);
        T.post(w, { ...E, name: 'The app' }, g.gid, g.secret, { type: 'rename', name: 'Ice\u202e time\u200b' }, at + 10);
        T.post(w, { ...E, name: 'Admin' }, g.gid, g.secret, { type: 'react', e: 'ttl', ttlSet: 1, to: '', ttl: 86400 }, at + 11);
        await expect.poll(lines, { timeout: 20000 }).toEqual(expect.arrayContaining(['Eve renamed the group to “Ice time”', 'Eve set messages to disappear after 1 day']));
        expect(await nameOf(E.pk)).toBe('Eve');
        expect((await lines()).filter(l => /The app renamed|Admin set/.test(l))).toEqual([]);
        // a private conversation's name, an invite's two names, a listing's, a link's
        T.dm(w, { ...X, name: 'Xa\u200bn\u202e' }, A, { type: 'chat', text: 'hi from a stranger' }, at + 40);
        T.dm(w, X, A, { ...invite(inv.secret, 'Shinny\u202e at six\u200b', X.pk), fromName: 'X\u2060an' }, at + 41);
        await expect.poll(() => a.page.evaluate(() => { const r = SkateChat.getRequests(); return [r.dms.map(d => d.name), r.invites.map(i => [i.name, i.fromName])]; }), { timeout: 20000 }).toEqual([['Xan'], [['Shinny at six', 'Xan']]]);
        w.inject(T.listing(X.sk, pub.secret, 'Open\u200b \u202eice', NOW_S));
        expect((await a.page.evaluate(() => SkateChat.fetchListings())).map(r => r.name)).toEqual(['Open ice']);
        const hash = link(lnk.secret, 'Fri\u202eday\u200b   crew', X.pk);
        expect(await a.page.evaluate((h) => SkateChat.groupOf(SkateChat.parseInviteHash(h)).name, hash)).toBe('Friday crew');
        expect(await accept(a, hash)).toEqual({ groupId: lnk.gid });
        expect(await a.page.evaluate((id) => SkateChat.getState().privateGroups[id].name, lnk.gid)).toBe('Friday crew');
        // the tag that tells two people of one name apart: eight characters of the key, in two groups
        expect(await a.page.evaluate((pk) => SkateChat.shortTag(pk), E.pk)).toBe(`#${E.pk.slice(0, 4)} ${E.pk.slice(4, 8)}`);
        await a.app.noErrors();
    });

    // ---------- C9 ----------
    test('old-style events of other people are not kept for the copy-over: only what this key wrote, and private messages to it', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), C = person('Cal');
        const others = Array.from({ length: 40 }, (_, i) => T.oldPost(i % 2 ? B : C, GEN, T.GENERAL, { type: 'chat', text: `old post ${i}` }, NOW_S - 5 * DAY + i));
        const between = T.oldDm(B, C, { type: 'chat', text: 'not for Ann', fromName: 'Ben', toName: 'Cal' }, NOW_S - 4 * DAY);
        const mine = [T.oldPost(A, GEN, T.GENERAL, { type: 'chat', text: 'my old post' }, NOW_S - 3 * DAY), T.oldDm(B, A, { type: 'chat', text: 'to Ann', fromName: 'Ben', toName: 'Ann' }, NOW_S - 3 * DAY + 5)];
        w.seed([...others, between, ...mine]);
        const a = await device(browser, w, A);
        const kept = () => a.page.evaluate(() => SkateChat.sealedState().legacy);
        await expect.poll(async () => (await a.msgs(GEN)).length, { timeout: 30000 }).toBe(41);
        expect(await kept()).toBeLessThanOrEqual(2);                     // (43 until v4.0: every one of them, whole)
        await expect.poll(a.has(B.pk, 'to Ann'), { timeout: 20000 }).toBe(true);
        // the copy-over still copies both, and has nothing left to remember once they are copied
        await expect.poll(async () => ((await a.page.evaluate(() => SkateChat.sealedState().migration))?.done || []).slice().sort(), { timeout: 40000 }).toEqual(mine.map(e => e.id).sort());
        expect(await kept()).toBeLessThanOrEqual(2);
        await a.app.noErrors();
    });

    test('a group\'s link in some words is still cut where its address ends, whatever punctuation follows it (how long that takes is measured in unit/chat-trust.spec.js)', async ({ browser }) => {
        const w = world(), A = person('Ann'), g = T.newGroup();
        const a = await device(browser, w, A);
        const base = await a.page.evaluate(() => `${location.origin}${location.pathname}`);
        const url = `${base}${link(g.secret, 'Friday crew')}`;
        const links = (text) => a.page.evaluate((t) => SkateChat.groupLinks(t).map(l => [l.url, l.inv.secret]), text);
        expect(await links(`come: ${url}). See (${url}), ok?`)).toEqual([[url, g.secret]]);
        expect(await a.page.evaluate((t) => SkateChat.plainWords(t), `come: ${url}!!!`)).toBe('come: Group: Friday crew!!!');
        expect(await links(`${url}?!?!...`)).toEqual([[url, g.secret]]);
        expect(await links(`(${url})]}; and so on`)).toEqual([[url, g.secret]]);
        // a long run of closing brackets that is not the end of the address: nothing is cut, and it is still that group's link
        expect((await links(`${url}${')'.repeat(3000)}x`)).map(l => l[1])).toEqual([g.secret]);
        await a.app.noErrors();
    });

    // ---------- MOD-1 ----------
    test('"Meet at 455 King" is sent, in a private message and in a room; a name and a place the word list holds are neither refused nor starred; what the list is for still is', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben'), g = T.newGroup();
        const a = await device(browser, w, A, { chat: withRooms(savedChat(A, B, g)) });
        const b = await device(browser, w, B, { chat: withRooms(savedChat(B, A, g)) });
        const write = (d, pk, text) => d.page.evaluate(([p, t]) => { SkateChat.startDm(p); return SkateChat.sendDm(t); }, [pk, text]);
        expect(await write(a, B.pk, 'Meet at 455 King')).toBe(true);
        expect(await write(a, B.pk, 'Coach Wang is tied up till 6, try Cummer Park')).toBe(true);
        await expect.poll(async () => (await b.texts(A.pk)).slice(-2), { timeout: 20000 }).toEqual(['Meet at 455 King', 'Coach Wang is tied up till 6, try Cummer Park']);
        // in General (the outside filter answers "clean" in these tests: what decides here is the list on the device)
        expect(await a.page.evaluate((id) => { SkateChat.openConversation('group', id); return SkateChat.sendMessage('717 Broadview, in 4 5 5 minutes'); }, GEN)).toBe(true);
        await expect.poll(b.has(GEN, '717 Broadview, in 4 5 5 minutes'), { timeout: 20000 }).toBe(true);
        expect(await a.page.evaluate(() => SkateChat.setDisplayName('Ann Wang'))).toBe(true);
        // a listed word is still refused however it is spelt, and starred when an app sends it anyway
        expect(await write(a, B.pk, 'what a load of cr4p')).toBe(null);
        expect(await a.page.evaluate(() => SkateChat.setDisplayName('Cr4p'))).toBe(false);
        T.dm(w, B, A, { type: 'chat', text: 'what a load of crap, Wang' }, NOW_S - 5);
        await expect.poll(a.has(B.pk, 'what a load of ****, Wang'), { timeout: 20000 }).toBe(true);
        await a.app.noErrors(); await b.app.noErrors();
    });

    // ---------- LIFE-1 ----------
    test('Chats switched off and on again in one visit: whoever listens to the chat still hears it (the feedback sheet says when the dev replies), nothing is told twice, and the relays are listened to once', async ({ browser }) => {
        const w = world(), A = person('Ann'), D = person('Dev'), g = T.newGroup();
        const chat = withRooms(savedChat(A, D, g));                     // a conversation with the dev, as after sending feedback
        chat.dmThreads[D.pk].lastReadTs = NOW - 3600000;
        const a = await device(browser, w, A, { chat });
        await a.page.evaluate((pk) => {
            SkateConfig.devPubkey = pk;                                 // the dev of this test world
            window.__said = [];
            const toast = SkateUI.toast;
            SkateUI.toast = (m, ...rest) => { window.__said.push(String(m)); return toast(m, ...rest); };
            SkateChat.applyPrivacy();                                   // (an update: the feedback sheet looks at the thread with this dev)
        }, D.pk);
        await a.page.waitForTimeout(500);
        const replies = () => a.page.evaluate(() => window.__said.filter(m => m.startsWith('The dev replied')).length);
        T.dm(w, D, A, { type: 'chat', text: 'thanks, looking into it' }, NOW_S - 60);
        await expect.poll(replies, { timeout: 20000 }).toBe(1);
        await expect.poll(async () => ((await a.stored()).dmThreads[D.pk].messages || []).length, { timeout: 15000 }).toBe(2);
        // a listener of the test's own, hooked twice, and one that is taken off again
        expect(await a.page.evaluate(() => {
            window.__heard = 0; window.__gone = 0;
            const one = () => { window.__heard++; }, two = () => { window.__gone++; };
            SkateChat.onUpdate(one); SkateChat.onUpdate(one);
            const off = SkateChat.onUpdate(two);
            const ok = typeof off === 'function';
            if (ok) off();
            window.__heard = 0; window.__gone = 0;
            return ok;
        })).toBe(true);
        // Chats off (Guides is off already): the chat shuts down, and says nothing while it is off
        await a.settings();
        await a.page.click('#settings-sections [data-vis="showChats"]');
        await a.page.waitForFunction(() => SkateChat.booted === false, null, { timeout: 15000 });
        await a.page.evaluate(() => {
            window.__hooks = 0; window.__heard = 0;
            const on = SkateNostr.onStatus;
            SkateNostr.onStatus = (cb) => { window.__hooks++; return on(cb); };
            SkateChat.applyPrivacy();
        });
        await a.page.waitForTimeout(600);
        expect(await a.page.evaluate(() => window.__heard)).toBe(0);
        // and on again
        await a.page.click('#settings-sections [data-vis="showChats"]');
        await a.page.click('#btn-settings-close');
        await a.up();
        await expect.poll(() => a.page.evaluate(() => Object.values(SkateChat.getState().publicRooms).every(r => r.connected)), { timeout: 15000 }).toBe(true);
        expect(await a.page.evaluate(() => window.__hooks)).toBe(0);    // the chat hooked the relays' state once, at its first start
        // the dev writes again: the sheet's listener is still there
        await a.page.waitForTimeout(500);
        T.dm(w, D, A, { type: 'chat', text: 'fixed in the next version' }, NOW_S - 30);
        await expect.poll(replies, { timeout: 20000 }).toBe(2);
        // one telling for one update, to a listener hooked twice; none to the one that was taken off
        await a.page.evaluate(() => { window.__heard = 0; SkateChat.applyPrivacy(); });
        await a.page.waitForTimeout(600);
        expect(await a.page.evaluate(() => [window.__heard, window.__gone])).toEqual([1, 0]);
        await a.app.noErrors();
    });

    // ---------- D10 / MIG-1 ----------
    const copied = (d) => d.page.evaluate(() => SkateChat.sealedState().migration || {});

    test('the copy-over plans and copies page by page as it reads: with more old events on the relay than it remembers at once, what this key wrote last is still copied', async ({ browser }) => {
        const w = world(), A = person('Ann'), J = person('Jo');
        // four thousand two hundred old private messages addressed to Ann that her key cannot read (anyone can put such
        // things on the relay), all older than the three posts she wrote herself
        const junk = Array.from({ length: 4200 }, (_, i) => N.finalizeEvent({ kind: 4, created_at: NOW_S - 20 * DAY + i, tags: [['p', A.pk]], content: `not a message ${i}` }, J.sk));
        const mine = [1, 2, 3].map(i => T.oldPost(A, GEN, T.GENERAL, { type: 'chat', text: `my old post ${i}` }, NOW_S - 2 * DAY + i));
        w.seed([...junk, ...mine], [w.OWN]);
        const a = await device(browser, w, A);
        await expect.poll(async () => (await a.texts(GEN)).filter(t => t.startsWith('my old post')).length, { timeout: 60000 }).toBe(3);
        // once every old event has been read ...
        await expect.poll(async () => (await copied(a)).fetched > 0, { timeout: 150000, intervals: [1000] }).toBe(true);
        // ... her three are copied (they were the first to be read, and used to be the first forgotten)
        await expect.poll(async () => { const done = (await copied(a)).done || []; return mine.map(e => done.includes(e.id)); }, { timeout: 30000 }).toEqual([true, true, true]);
        // and what could not be read is not carried along
        expect(await a.page.evaluate(() => SkateChat.sealedState().legacy)).toBeLessThan(50);
        await a.app.noErrors();
    });

    test('the copy-over stays one tab\'s work for as long as it takes: its lease is renewed while it runs, so a second tab does not start copying the same messages two minutes in', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const old = Array.from({ length: 200 }, (_, i) => T.oldDm(A, B, { type: 'chat', text: `old message ${i}`, fromName: 'Ann', toName: 'Ben' }, NOW_S - 10 * DAY + i * 60));
        w.seed(old, [w.OWN]);
        const a = await device(browser, w, A);
        const busy = () => a.page.evaluate(() => SkateChat.sealedState().migrating);
        const lease = () => a.page.evaluate(() => Number(localStorage.getItem('skate_migrate_lock') || 0));
        await expect.poll(busy, { timeout: 40000 }).toBe(true);
        expect(Math.floor(await lease())).toBe(NOW);
        // two minutes and ten seconds later by this device's clock it is still at it, and its lease is that moment's, not the
        // one it began with (nothing else is there to write it)
        await a.page.clock.setFixedTime(new Date(NOW + 130000));
        await expect.poll(async () => Math.floor(await lease()), { timeout: 15000 }).toBe(NOW + 130000);
        expect(await busy()).toBe(true);
        // a second tab of the same device opens: it finds the first one at it, and leaves it to it
        const two = await T.secondTab(a.context);
        await two.page.evaluate(() => {
            window.__copies = 0;
            const publish = SkateNostr.publish;
            SkateNostr.publish = (ev, ...rest) => { if (ev && ev.kind === 1059) window.__copies++; return publish(ev, ...rest); };
        });
        await two.page.waitForTimeout(3000);                            // (its own first look, a moment after it has read the mailbox)
        expect(await two.page.evaluate(() => [window.__copies, SkateChat.sealedState().migrating])).toEqual([0, false]);
        // and when it looks again (as it does after every read of the mailbox): still not its turn
        await two.page.evaluate(() => Promise.race([SkateChat._migrate(), new Promise(r => setTimeout(r, 5000))]));
        expect(await two.page.evaluate(() => [window.__copies, SkateChat.sealedState().migrating])).toEqual([0, false]);
        expect(await busy()).toBe(true);                                // (the first tab was at it all the while: the test means what it says)
        expect(two.errors).toEqual([]);
        await a.app.noErrors();
    });
});
