// v4.0: the list of conversations, redrawn. On the relay world (relay-world.js), one phone or computer with people
// writing to it from outside, in all four projects (light and dark, phone and desktop):
//  - two sections, "Yours" above "Rooms"; a row is a real button with a face (a circle for a person, a rounded square
//    for a group, a room's own emoji), who spoke last and what, and a short time (2:30 PM, Fri, Oct 14);
//  - what is new: a number where it is yours, an @ for a mention, and for a room only a plain dot, never a number;
//  - a draft says so on its row; Pending is a row at the top when something waits there;
//  - the header ("Chats", chat settings, New), the first-visit line with its field in place, and the small settings
//    sheet (your name, the size of the words);
//  - and the same list on a bare page with no stylesheet but the chat's own: its own colours, light and dark, and
//    nothing of the page around it touched.
const crypto = require('crypto');
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const NOW = new Date(NOW_ISO).getTime(), NOW_S = Math.floor(NOW / 1000);
const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const secretOf = (passphrase) => crypto.createHash('sha256').update(passphrase).digest('hex');
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const ROOMS = { general: secretOf('toronto-skating-general-public-2025'), leisure: secretOf('toronto-leisure-skate-public-2025'), shinny: secretOf('toronto-shinny-hockey-public-2025'), figure: secretOf('toronto-figure-skate-public-2025') };
const put = (w, pack, i = 0) => { const x = pack.wraps[i]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); return pack.id; };

/** One device on the relay world, as `who`, with Chats on. */
async function device(page, context, theme, w, who, settings = {}) {
    const app = await prepare(page, context, { theme, settings: { showChats: true, ...settings } });
    await w.attach(context, who.name);
    await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
    await app.open();
    await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
    const rooms = await page.evaluate(() => Object.fromEntries(Object.values(SkateChat.getState().publicRooms).map(r => [r.roomKey, r.id])));
    await app.view('chats');
    return { app, rooms };
}
const row = (page, id) => page.locator(`#conversation-list li.conv-item[data-id="${id}"]`);
const said = (page, id, text) => expect.poll(() => page.evaluate(([i, t]) => { const s = SkateChat.getState(), c = s.groups[i] || s.dmThreads[i]; return !!c && c.messages.some(m => m.text === t); }, [id, text]), { timeout: 15000 }).toBe(true);

test.describe('the list of conversations (v4.0)', () => {
    test.setTimeout(120000);

    test('two sections, rows that are buttons with faces, who spoke, short times; a number for what is yours, an @ for a mention, a plain dot for a room', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Ben = person('Ben'), Cal = person('Cal'), Dee = person('Dee');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        const room = (key, who, text, at) => put(w, S.group(who.sk, who.pk, rooms[key], groupKey(ROOMS[key]), { type: 'chat', text, from: who.name }, { at }));
        const dm = (who, text, at) => put(w, S.dm(who.sk, who.pk, Ann.pk, { type: 'chat', text, fromName: who.name, toName: 'Ann' }, { at }));

        // a new device: the five rooms under "Rooms", nothing of its own yet, nothing new anywhere
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(5);
        expect(await page.locator('#conversation-list > li').evaluateAll(ls => ls.map(l => l.className.split(' ')[0]))).toEqual(['sc-sec', 'conv-item', 'conv-item', 'conv-item', 'conv-item', 'conv-item']);
        await expect(page.locator('#conversation-list .sc-sec')).toHaveText(['Rooms']);
        await expect(page.locator('#conversation-list .sc-badge, #conversation-list .sc-dot')).toHaveCount(0);

        // a friend, a group of her own, and the rooms filling up
        dm(Ben, 'hey Ann, it is Ben', NOW_S - 3 * 3600);
        await expect.poll(() => page.evaluate((pk) => SkateChat.isRequest(pk), Ben.pk), { timeout: 15000 }).toBe(true);
        await page.evaluate((pk) => { SkateChat.acceptRequest(pk); SkateChat.startDm(pk, 'Ben'); SkateChat.closeDm(); }, Ben.pk);   // (accepted, and read)
        const crew = await page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Rink crew' }); return { id: r.groupId, secret: SkateChat.getState().groups[r.groupId].secret }; });
        const open = await page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'East end shinny' }); SkateChat.getState().groups[r.groupId].listed = true; return { id: r.groupId, secret: SkateChat.getState().groups[r.groupId].secret }; });
        await page.evaluate(() => SkateApp.Actions.backToList());
        const inGroup = (g, who, text, at) => put(w, S.group(who.sk, who.pk, g.id, groupKey(g.secret), { type: 'chat', text, from: who.name }, { at }));
        room('figure', Cal, 'working on spins tonight', NOW_S - 10 * 86400);
        room('shinny', Ben, 'need two more for Sunday', NOW_S - 86400);
        room('leisure', Dee, 'Harbourfront is flooded', NOW_S + 40);
        room('general', Dee, '@Ann are you coming?', NOW_S + 50);
        inGroup(crew, Cal, 'bringing the hot chocolate', NOW_S + 60);
        inGroup(open, Dee, 'anyone on Saturday?', NOW_S + 70);
        dm(Ben, 'Meet at the north doors at 2:45', NOW_S + 80);
        await said(page, Ben.pk, 'Meet at the north doors at 2:45');
        await said(page, open.id, 'anyone on Saturday?');
        await said(page, rooms.figure, 'working on spins tonight');
        await said(page, rooms.general, '@Ann are you coming?');

        // "Yours" (her friend, her own group) above "Rooms" (the main rooms and the public group), each newest first; a room
        // nobody has spoken in stands after those with people in them, and says no time (nothing has happened there)
        const shape = await page.locator('#conversation-list > li').evaluateAll(ls => ls.map(l => (l.classList.contains('sc-sec') ? `[${l.textContent}]` : l.querySelector('strong').textContent)));
        expect(shape).toEqual(['[Yours]', 'Ben', 'Rink crew', '[Rooms]', 'East end shinny', 'General Chat', 'Leisure Skating', 'Shinny Hockey', 'Figure Skating', 'New Skaters']);
        // every row is a real button: the keyboard reaches it, and its words are its name
        expect(await page.locator('#conversation-list li.conv-item').evaluateAll(ls => ls.every(l => l.children.length === 1 && l.firstElementChild.tagName === 'BUTTON' && l.firstElementChild.type === 'button'))).toBe(true);
        // faces: a circle with a letter for a person, a rounded square with a letter for a group, a room's own emoji on a tile
        const face = (id) => row(page, id).locator('.sc-av').evaluate(a => [a.textContent, a.classList.contains('sc-av-sq'), a.classList.contains('sc-av-room'), getComputedStyle(a).borderRadius, a.getAttribute('aria-hidden')]);
        expect(await face(Ben.pk)).toEqual(['B', false, false, '50%', 'true']);
        expect(await face(crew.id)).toEqual(['R', true, false, '13px', 'true']);
        expect(await face(rooms.general)).toEqual(['💬', true, true, '13px', 'true']);
        expect(await row(page, Ben.pk).locator('.sc-av').evaluate(a => /\bsc-c[1-8]\b/.test(a.className))).toBe(true);
        // who spoke, and what: the name in a group and in a room, nothing before a friend's own words
        const preview = (id) => row(page, id).locator('.conv-preview').innerText();
        expect(await preview(crew.id)).toBe('Cal: bringing the hot chocolate');
        expect(await preview(rooms.general)).toBe('Dee: @Ann are you coming?');
        expect(await preview(rooms.shinny)).toBe('Ben: need two more for Sunday');
        expect(await preview(Ben.pk)).toBe('Meet at the north doors at 2:45');
        expect(await preview(rooms.newbies)).toBe('Public room');
        // when: the time today, the day within the week, the date before that (the clock stands at Saturday, Oct 24, 1:00 PM)
        const when = (id) => row(page, id).locator('.conv-time').innerText();
        expect(await when(Ben.pk)).toBe('1:01 PM');
        expect(await when(rooms.newbies)).toBe('');
        expect(await when(rooms.shinny)).toBe('Fri');
        expect(await when(rooms.figure)).toBe('Oct 14');
        // what is new: a number where it is hers, an @ for a mention, a plain dot for a room and for a public group
        const mark = (id) => row(page, id).locator('.sc-row-end > *').evaluateAll(ns => ns.map(n => [n.className, n.textContent, n.getAttribute('aria-label')]));
        expect(await mark(Ben.pk)).toEqual([['sc-badge', '1', '1 new']]);
        expect(await mark(crew.id)).toEqual([['sc-badge', '1', '1 new']]);
        expect(await mark(rooms.general)).toEqual([['sc-badge', '@', 'You were mentioned']]);
        expect(await mark(rooms.leisure)).toEqual([['sc-dot', '', 'Something new']]);
        expect(await mark(open.id)).toEqual([['sc-dot', '', 'Something new']]);
        expect(await mark(rooms.shinny)).toEqual([]);
        // more comes into the room: still a dot, never a count; the chips count only what is hers
        room('leisure', Ben, 'and Nathan Phillips is smooth', NOW_S + 90);
        room('leisure', Cal, 'going at 6', NOW_S + 95);
        await said(page, rooms.leisure, 'going at 6');
        expect(await page.evaluate((g) => SkateChat.getConversations().find(c => c.id === g).unread, rooms.leisure)).toBe(3);
        expect(await mark(rooms.leisure)).toEqual([['sc-dot', '', 'Something new']]);
        expect(await row(page, rooms.leisure).innerText()).not.toMatch(/\b3\b/);
        expect(await page.evaluate(() => [document.getElementById('cf-groups-badge').textContent, document.getElementById('cf-dms-badge').textContent])).toEqual(['1', '1']);
        // a room whose notifications are off wears the mark for that, and no dot
        await page.evaluate((g) => SkateChat.setNotif('group', g, 'off'), rooms.leisure);
        await expect(row(page, rooms.leisure).locator('.conv-time [role="img"]')).toHaveAttribute('aria-label', 'Notifications off');
        expect(await mark(rooms.leisure)).toEqual([]);
        // the 24-hour clock, where that is the reader's setting
        await page.evaluate(() => SkateSettings.set('timeFormat', '24h'));
        await expect(row(page, Ben.pk).locator('.conv-time')).toHaveText('13:01');
        await page.evaluate(() => SkateSettings.set('timeFormat', '12h'));
        // the keyboard: a row takes the focus, Enter opens its conversation
        await row(page, crew.id).locator('button').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        await expect(page.locator('#chat-title')).toContainText('Rink crew');
        await app.noErrors();
    });

    test('a draft says so on its row; Pending is a row at the top when something waits; the header has Chats, chat settings and New', async ({ page, context, theme }) => {
        const w = world(), Ann = person('Ann'), Dee = person('Dee'), Eve = person('Eve_from_the_rink');
        const { app, rooms } = await device(page, context, theme, w, Ann);
        // the header: the title, the settings button with its name, New low on the right (under a thumb)
        await expect(page.locator('#chats-list-mode .sc-bar-title')).toHaveText('Chats');
        await expect(page.locator('#btn-chat-settings')).toHaveAttribute('aria-label', 'Chat settings');
        await expect(page.locator('#btn-discover')).toHaveText('New');
        const place = await page.evaluate(() => { const b = document.getElementById('btn-discover').getBoundingClientRect(), p = document.getElementById('chats-list-mode').getBoundingClientRect(), t = document.getElementById('btn-chat-settings').getBoundingClientRect(); return { right: Math.round(p.right - b.right), bottom: Math.round(p.bottom - b.bottom), tall: Math.round(b.height), settings: [Math.round(t.width), Math.round(t.height)] }; });
        expect(place).toEqual({ right: 16, bottom: 16, tall: 52, settings: [44, 44] });
        // half a message, left for later: its row says so in place of the last message, and gives the words back
        await row(page, rooms.general).click();
        await expect(page.locator('#chats-convo-mode')).toBeVisible();
        await page.fill('#chat-input', 'see you at');
        await page.click('#btn-back');
        await expect(row(page, rooms.general).locator('.conv-preview')).toHaveText('Draft: see you at');
        await expect(row(page, rooms.general).locator('.sc-draft')).toHaveText('Draft:');
        await row(page, rooms.leisure).click();
        await expect(page.locator('#chat-input')).toHaveValue('');
        await page.click('#btn-back');
        await expect(row(page, rooms.general).locator('.conv-preview')).toHaveText('Draft: see you at');     // (kept while another was open)
        await row(page, rooms.general).click();
        await expect(page.locator('#chat-input')).toHaveValue('see you at');
        await page.fill('#chat-input', '');
        await page.click('#btn-back');
        await expect(row(page, rooms.general).locator('.conv-preview')).toHaveText('Public room');

        // nothing waits: no Pending row. A stranger writes and an invite comes: one row at the very top says what waits
        await expect(page.locator('#conversation-list [data-open-pending]')).toHaveCount(0);
        put(w, S.dm(Eve.sk, Eve.pk, Ann.pk, { type: 'chat', text: 'hi, want to trade skates?', fromName: Eve.name, toName: 'Ann' }, { at: NOW_S - 600 }));
        await expect(page.locator('#cf-pending')).toHaveText('Pending (1)', { timeout: 15000 });
        const pending = page.locator('#conversation-list > li').first();
        await expect(pending.locator('button[data-open-pending]')).toHaveText(/^Pending\s*A message request$/);
        put(w, S.dm(Dee.sk, Dee.pk, Ann.pk, { type: 'react', e: 'invite', invite: 1, to: '', fromName: 'Dee', g: { secret: hex(crypto.randomBytes(32)), name: 'Sunday shinny', pw: false, enc: null, listed: false, owner: Dee.pk } }, { at: NOW_S - 500, peerOnly: true }));
        await expect(pending.locator('.sc-row-prev')).toHaveText('An invite and a message request', { timeout: 15000 });
        expect(await pending.evaluate(l => [l.classList.contains('conv-item'), l.nextElementSibling.className])).toEqual([false, 'sc-sec']);
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(5);       // (it is no conversation: the five rooms are)
        // it opens what its chip opens: the two things that wait, each with its answers
        await pending.locator('button').click();
        await expect(page.locator('#conversation-list .pending-item')).toHaveCount(2);
        await expect(page.locator('#cf-pending')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#conversation-list .pending-item').first()).toContainText('Sunday shinny');
        expect(await page.locator('#conversation-list .pending-item button').evaluateAll(bs => bs.map(b => b.textContent.trim().split(' ')[0]))).toEqual(['Join', 'Decline', 'Block', 'Eve_from_the_rink', 'Accept', 'Delete', 'Block']);
        await page.locator('#chat-filters [data-cf="all"]').click();
        await expect(page.locator('#conversation-list [data-open-pending]')).toHaveCount(1);
        await app.noErrors();
    });

    test('the first visit: "You are <name> here. Change" with a field in place; a name that will not do says so; a chosen name is kept and the line goes; chat settings holds the name and the size of the words', async ({ page, context, theme }) => {
        const w = world(), Me = person('FrostyHawk17');
        const { app } = await device(page, context, theme, w, Me);
        const line = page.locator('#chat-hello'), edit = page.locator('#chat-hello-edit'), field = page.locator('#chat-hello-input');
        await expect(line).toBeVisible();
        await expect(line.locator('p')).toHaveText('You are FrostyHawk17 here.');
        await expect(line.locator('.sc-av')).toHaveText('F');
        await expect(page.locator('#btn-hello-change')).toHaveText('Change');
        // it is under the title and above the rows, and the only thing there
        expect(await page.evaluate(() => { const y = (id) => document.getElementById(id).getBoundingClientRect(); return y('chat-hello').top >= y('btn-chat-settings').bottom - 1 && y('chat-hello').bottom <= y('conversation-list').top + 1; })).toBe(true);
        // shown today (written down once it was in front of someone); another day, it is not there; today again, it is
        await expect.poll(() => page.evaluate(() => SkateSettings.get('chatHello'))).toBe(await page.evaluate(() => new Date().toDateString()));
        await page.clock.setFixedTime(new Date(NOW + 26 * 3600000));
        await page.evaluate(() => SkateApp.Render.chatUI(SkateChat.getState()));
        await expect(line).toBeHidden();
        await page.clock.setFixedTime(new Date(NOW));
        await page.evaluate(() => SkateApp.Render.chatUI(SkateChat.getState()));
        await expect(line).toBeVisible();
        // Change: a field in place, with the name in it and the keyboard
        await page.click('#btn-hello-change');
        await expect(edit).toBeVisible();
        await expect(line).toBeHidden();
        await expect(field).toBeFocused();
        await expect(field).toHaveValue('FrostyHawk17');
        // nothing is no name: it says so and stays
        await field.fill('   ');
        await field.press('Enter');
        await expect(page.locator('#chat-hello-error')).toHaveText('That name will not work. Try another.');
        expect(await page.evaluate(() => SkateChat.getState().myName)).toBe('FrostyHawk17');
        // Escape puts the field away, and only that
        await page.keyboard.press('Escape');
        await expect(edit).toBeHidden();
        await expect(line).toBeVisible();
        await expect(page.locator('#chats-list-mode')).toBeVisible();
        // a name: kept by the chat and by the app's settings, said once, and the line has done its work
        await page.click('#btn-hello-change');
        await field.fill('Robin');
        await page.click('#btn-hello-save');
        await expect(edit).toBeHidden();
        await expect(line).toBeHidden();
        expect(await page.evaluate(() => [SkateChat.getState().myName, SkateSettings.get('displayName'), JSON.parse(localStorage.getItem('skate_identity_v1')).name])).toEqual(['Robin', 'Robin', 'Robin']);
        await expect(page.locator('#toast-container .toast', { hasText: 'You are Robin here now.' })).toBeVisible();

        // chat settings: the chat's own sheet, with the name and the size of the words
        await page.click('#btn-chat-settings');
        const sheet = page.locator('#chat-settings-modal');
        await expect(sheet).toBeVisible();
        expect(await sheet.evaluate(m => [m.getAttribute('role'), m.getAttribute('aria-modal'), !!m.closest('#sc-layer'), m.classList.contains('sc-sheet'), document.getElementById(m.getAttribute('aria-labelledby')).textContent])).toEqual(['dialog', 'true', true, true, 'Chat settings']);
        await expect(page.locator('#chat-name-input')).toHaveValue('Robin');
        await page.fill('#chat-name-input', 'Robin of the rink');
        await page.locator('#chat-name-input').press('Enter');
        await expect.poll(() => page.evaluate(() => SkateChat.getState().myName)).toBe('Robin of the rink');
        await expect(sheet).toBeVisible();
        expect(await page.locator('#chat-text-size button').evaluateAll(bs => bs.map(b => [b.textContent, b.getAttribute('aria-checked')]))).toEqual([['Normal', 'true'], ['Large', 'false'], ['Larger', 'false']]);
        await page.click('#btn-chat-settings-close');
        await expect(sheet).toBeHidden();
        await app.noErrors();
    });
});

// The chat on a page that is nothing but the chat: its three files and a stand-in for the engine. No stylesheet of the
// skating app is there, so every colour and size seen here is the chat's own.
const BARE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>chat</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/chat/ui/chat.css">
<style>#mount{display:flex;flex-direction:column;width:390px;height:640px;position:relative}</style></head>
<body><button id="outside">outside</button><p id="words">A page of its own.</p><div id="mount"></div>
<script src="/chat/ui/kit.js"></script><script src="/chat/ui/view.js"></script></body></html>`;

test.describe('the chat on a bare page', () => {
    test('the list has the chat\'s own look with no stylesheet but its own, in light and in dark, at every text size; nothing outside the chat is touched', async ({ page, context }) => {
        await context.route('**/skate/__chat__', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: BARE }));
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
        await page.goto('/skate/__chat__');
        await page.waitForFunction(() => window.SealedChat && SealedChat.kit && SealedChat.view);
        const before = await page.evaluate(() => { const s = (id) => getComputedStyle(document.getElementById(id)); return [s('outside').borderTopWidth, s('outside').backgroundColor, s('outside').fontSize, s('words').marginTop, getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color]; });
        await page.evaluate(() => {
            const now = Date.now(), me = 'a1'.repeat(32), ben = '0b'.repeat(32), crew = '03'.repeat(8), gen = '07'.repeat(8);
            const msg = (text, from, mine, ago) => ({ id: text, type: 'chat', text, from, fromPubkey: mine ? me : ben, mine, ts: now - ago, status: 'sent' });
            const convs = [
                { kind: 'dm', id: ben, name: 'Ben Okafor', unread: 2, lastTs: now, preview: 'Meet at the north doors', muted: false },
                { kind: 'group', isPublic: false, id: crew, name: 'Rink crew', emoji: '🔒', unread: 0, mentions: 0, lastTs: now - 1000, preview: 'bringing the hot chocolate' },
                { kind: 'group', isPublic: true, id: gen, name: 'General Chat', emoji: '💬', unread: 4, mentions: 0, lastTs: now - 2000, preview: 'Harbourfront is flooded' }
            ];
            const state = {
                myName: 'FrostyHawk17', myPublicKey: me, requestCount: 0, viewMode: 'group', activeGroup: null, publicRooms: {}, publicRoomSecrets: {},
                dmThreads: { [ben]: { name: 'Ben Okafor', messages: [msg('Meet at the north doors', 'Ben Okafor', false, 0)] } },
                groups: { [crew]: { messages: [msg('bringing the hot chocolate', 'Sam', false, 3600000)] }, [gen]: { messages: [msg('Harbourfront is flooded', 'Priya', false, 7200000)] } }
            };
            const engine = {
                getState: () => state, getConversations: () => convs, getRequests: () => ({ count: 0, dms: [], invites: [] }), getPublicRooms: () => ({}),
                Mutes: { has: () => false }, notifOf: () => ({ mode: 'all' }), Crypto: { deriveGroupId: (x) => x }, setDisplayName: () => true
            };
            const kept = {};
            window.__chat = SealedChat.view.mount(document.getElementById('mount'), {
                engine,
                settings: { get: (k) => kept[k], set: (k, v) => { kept[k] = v; }, formatWhen: () => '', formatTime: () => '' },
                labels: { actions: { loadEarlier: { label: 'Load earlier messages' } }, person: 'Guest', group: 'Group',
                    filters: [{ id: 'all', label: 'All' }, { id: 'groups', label: 'Groups', badgeId: 'cf-groups-badge' }, { id: 'dms', label: 'DMs', badgeId: 'cf-dms-badge' }, { id: 'muted', label: 'Muted', chipId: 'cf-muted', dynamic: true }, { id: 'pending', label: 'Pending', chipId: 'cf-pending', dynamic: true }] },
                host: { boot: async () => {}, booted: () => true, reveal() {}, open() {}, onScreen: () => true, unread() {}, clearHash() {} }
            });
            window.__chat.Render.chatUI(state);
        });
        await expect(page.locator('#conversation-list .conv-item')).toHaveCount(3);
        const look = () => page.evaluate(() => {
            const s = (sel, p) => getComputedStyle(document.querySelector(sel))[p];
            return {
                canvas: s('#chats-list-mode', 'backgroundColor'), bar: s('.sc-bar', 'backgroundColor'), title: s('.sc-bar-title', 'color'), titleSize: s('.sc-bar-title', 'fontSize'),
                row: s('.sc-row', 'backgroundColor'), name: s('.sc-row-name', 'color'), nameSize: s('.sc-row-name', 'fontSize'), muted: s('.conv-item:nth-of-type(3) .sc-row-prev', 'color'),
                badge: [s('.sc-badge', 'backgroundColor'), s('.sc-badge', 'color')], dot: s('.sc-dot', 'backgroundColor'), fab: [s('#btn-discover', 'backgroundColor'), s('#btn-discover', 'color')],
                font: s('.sc-row-name', 'fontFamily').includes('system') || s('.sc-row-name', 'fontFamily').includes('Segoe') || s('.sc-row-name', 'fontFamily').includes('Arial'),
                rowTall: Math.round(document.querySelector('.sc-row').getBoundingClientRect().height), barTall: Math.round(document.querySelector('.sc-bar').getBoundingClientRect().height)
            };
        });
        // light: the design's own values, since this page names none of its own
        expect(await look()).toEqual({
            canvas: 'rgb(241, 245, 249)', bar: 'rgb(255, 255, 255)', title: 'rgb(27, 95, 134)', titleSize: '22px',
            row: 'rgb(255, 255, 255)', name: 'rgb(34, 34, 34)', nameSize: '16px', muted: 'rgb(102, 102, 102)',
            badge: ['rgb(224, 138, 60)', 'rgb(13, 20, 27)'], dot: 'rgb(224, 138, 60)', fab: ['rgb(68, 170, 153)', 'rgb(13, 20, 27)'],
            font: true, rowTall: 60, barTall: 56
        });
        expect(await page.locator('#conversation-list > li').evaluateAll(ls => ls.map(l => l.innerText.replace(/\s+/g, ' ').trim()))).toEqual(
            ['Yours', expect.stringMatching(/^B Ben Okafor \d{1,2}:\d{2} [AP]M Meet at the north doors 2$/), expect.stringMatching(/^R Rink crew \d{1,2}:\d{2} [AP]M Sam: bringing the hot chocolate$/), 'Rooms', expect.stringMatching(/^💬 General Chat \d{1,2}:\d{2} [AP]M Priya: Harbourfront is flooded$/)]);
        // dark, by the one attribute, on the chat's element and on what floats above the page
        await page.evaluate(() => window.__chat.setTheme('dark'));
        expect(await page.evaluate(() => [document.getElementById('mount').getAttribute('data-sc-theme'), document.getElementById('sc-layer').getAttribute('data-sc-theme')])).toEqual(['dark', 'dark']);
        expect(await look()).toEqual({
            canvas: 'rgb(14, 20, 27)', bar: 'rgb(24, 33, 43)', title: 'rgb(169, 216, 245)', titleSize: '22px',
            row: 'rgb(14, 20, 27)', name: 'rgb(233, 239, 246)', nameSize: '16px', muted: 'rgb(147, 163, 180)',
            badge: ['rgb(243, 173, 98)', 'rgb(13, 20, 27)'], dot: 'rgb(243, 173, 98)', fab: ['rgb(70, 198, 234)', 'rgb(13, 20, 27)'],
            font: true, rowTall: 60, barTall: 56
        });
        // the text size is one number: every word of the list grows with it
        await page.evaluate(() => window.__chat.setTextSize('xl'));
        const large = await look();
        expect(parseFloat(large.titleSize)).toBeCloseTo(29.92, 1);      // (22 × 1.36 and 16 × 1.36, as each engine rounds them)
        expect(parseFloat(large.nameSize)).toBeCloseTo(21.76, 1);
        expect(large.rowTall).toBeGreaterThan(60);
        await page.evaluate(() => { window.__chat.setTextSize('m'); window.__chat.setTheme('light'); });
        // the first-visit line and New are there, and the sheet New opens is the chat's own, drawn by the same sheet
        await expect(page.locator('#chat-hello')).toHaveText(/You are FrostyHawk17 here\.\s*Change/);
        await page.click('#btn-discover');
        await expect(page.locator('#discover-modal')).toBeVisible();
        expect(await page.evaluate(() => { const b = document.querySelector('#discover-modal .sc-sheet-box'), s = getComputedStyle(b); return [getComputedStyle(document.getElementById('discover-modal')).position, s.backgroundColor, getComputedStyle(document.getElementById('btn-create-group')).backgroundColor]; })).toEqual(['fixed', 'rgb(241, 245, 249)', 'rgb(68, 170, 153)']);
        expect(await page.evaluate(() => window.__chat.handleEscape())).toBe(true);
        await expect(page.locator('#discover-modal')).toBeHidden();
        // nothing of the page around the chat was touched: its own button, words and body are as the browser draws them
        expect(await page.evaluate(() => { const s = (id) => getComputedStyle(document.getElementById(id)); return [s('outside').borderTopWidth, s('outside').backgroundColor, s('outside').fontSize, s('words').marginTop, getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color]; })).toEqual(before);
        expect(before[0]).not.toBe('0px');
        // taken out again, the page is as it was
        await page.evaluate(() => window.__chat.destroy());
        expect(await page.evaluate(() => [document.getElementById('mount').className, document.getElementById('mount').children.length, document.querySelectorAll('#discover-modal, #chat-settings-modal').length])).toEqual(['', 0, 0]);
        expect(errors).toEqual([]);
    });
});
