// v3.17: one job per colour, in light and dark (each test runs in both themes): every label on a
// card readable at WCAG AA (4.5:1), age chips neutral, titles the one blue anchor, no emoji pin,
// and the kinds' tags in soft colours of their own.
const { test, expect, row, dayPlus } = require('./fixtures');

const RATIO = (el) => {
    // rgb(…) is 0–255; color(srgb …), which color-mix() gives, is 0–1
    const parse = (c) => { const m = (c.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number); const v = m.length > 3 ? m : [...m, 1]; return c.startsWith('color(') ? [v[0] * 255, v[1] * 255, v[2] * 255, v[3]] : v; };
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    let bg = [255, 255, 255, 1];
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0.5) { bg = c; break; } }
    const a = lum(parse(getComputedStyle(el).color)), b = lum(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

// v3.54: "Join group", "Join" (by link) and "Export with password" were white words on near-white in the light theme: the
// rule for buttons in such a row took the main button's background and left its colour
const mainButtons = (page) => page.evaluate((fn) => {
    const ratio = new Function(`return (${fn})`)();
    return [...document.querySelectorAll('.settings-inline .btn-primary')].map(b => [b.id, Math.round(ratio(b) * 10) / 10]);
}, RATIO.toString());
test('the main button of every window is readable in both themes', async ({ page, app }) => {
    await app.open();
    const all = await mainButtons(page);
    expect(all.map(x => x[0])).toEqual(expect.arrayContaining(['btn-backup-pw-ok']));
    expect(all.filter(x => x[1] < 4.5)).toEqual([]);
});
// v4.0: the chat's windows (New conversation, a group's invite, the question about a private link) are in the page once
// the chat is: its view puts them there, and its own sheet styles them (chat/ui). The same buttons, looked at then.
test('the main button of every window of the chat is readable in both themes', async ({ page, app }) => {
    await page.addInitScript(() => { const s = JSON.parse(localStorage.getItem('skate_settings_v1') || '{}'); localStorage.setItem('skate_settings_v1', JSON.stringify({ ...s, showChats: true })); });
    await app.open();
    await page.waitForFunction(() => window.SkateChat && SkateChat.booted, null, { timeout: 25000 });
    const all = await mainButtons(page);
    expect(all.map(x => x[0])).toEqual(expect.arrayContaining(['btn-join-link', 'btn-backup-pw-ok', 'btn-invite-join', 'btn-linkwarn-no']));
    expect(all.filter(x => x[1] < 4.5)).toEqual([]);
    // The chat's sheet stands after the site's three: its rules were written as layers over them, and a rule of the same
    // weight wins by coming later. (One rule of the site's used to come later and win, `.modal p` over the hint under
    // "Create a group": that hint keeps its 16px.) Added by the app, it is no part of the release's identity.
    const sheets = await page.evaluate(() => [...document.querySelectorAll('link[rel=stylesheet]')].map(l => [l.getAttribute('href').split('?')[0].split('/').pop(), l.dataset.lazy || '']));
    const at = (name) => sheets.findIndex(x => x[0] === name);
    expect(at('chat.css')).toBeGreaterThan(Math.max(at('style.css'), at('style-additions.css'), at('style-v3.css')));
    expect(Math.min(at('style.css'), at('style-additions.css'), at('style-v3.css'))).toBeGreaterThanOrEqual(0);
    expect(sheets[at('chat.css')][1]).toBe('1');
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('group-vis-hint')).marginBottom)).toBe('16px');
});

// v3.55: not one button or link with words that are hard to read, in either theme (each project runs one): the schedule, the
// four calendars, the map, the filters, the chats, a conversation with a card, a poll, and every window, open or not.
// White on the light theme's teal was 2.8:1, the accents as words 2.6 to 3.1, and the dark theme's Update button black on black.
test('every button and link reads at 4.5:1 or better', async ({ page, app }) => {
    test.setTimeout(90000);
    await page.addInitScript(() => { const s = JSON.parse(localStorage.getItem('skate_settings_v1') || '{}'); localStorage.setItem('skate_settings_v1', JSON.stringify({ ...s, showChats: true })); });
    await app.open();
    await page.waitForFunction(() => window.SkateChat && SkateChat.booted, null, { timeout: 25000 });
    const weak = await page.evaluate(async () => {
        const still = document.createElement('style');
        still.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
        document.head.appendChild(still);
        const nums = (c) => { const m = (c.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number), v = m.length > 3 ? m : [...m, 1]; return c.startsWith('color(') ? [v[0] * 255, v[1] * 255, v[2] * 255, v[3]] : v; };
        const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
        const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const ratio = (el) => {
            const stack = [];
            for (let e = el; e; e = e.parentElement) {
                const s = getComputedStyle(e), c = nums(s.backgroundColor);
                if (c[3] > 0) stack.push(c);
                if (c[3] >= 1) break;
                const g = s.backgroundImage.includes('gradient') && s.backgroundImage.match(/(rgba?|color)\([^)]*\)/);
                if (g) { stack.push(nums(g[0])); break; }
            }
            let bg = [255, 255, 255, 1];
            for (const c of stack.reverse()) bg = over(c, bg);
            const a = lum(over(nums(getComputedStyle(el).color), bg)), b = lum(bg);
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        };
        const tap = 'button, a, [role="button"], [role="tab"], .pill, .fchip', bad = new Map(), told = new Set();
        let seen = 0;
        const look = (where) => {
            for (const el of document.querySelectorAll('button, button *, a, a *, [role="button"], [role="tab"], .pill, .pill *, .fchip')) {
                const words = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ').trim();
                const host = el.closest(tap);
                if (words.length < 2 || !/[\p{L}\p{N}]/u.test(words) || !host || host.disabled) continue;
                if (el.matches('.fswitch-opt, .leaflet-container *')) continue;   // (the switch's knob lies behind its words, the map's own links are the library's)
                seen++;
                const r = ratio(el);
                if (r < 4.45 && !told.has(el) && told.add(el)) bad.set(`${where}: ${el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + String(el.className).trim().split(/\s+/).join('.')} "${words.slice(0, 24)}"`, Math.round(r * 10) / 10);
            }
        };
        const wait = (ms) => new Promise(r => setTimeout(r, ms)), A = SkateApp.Actions, $ = (id) => document.getElementById(id);
        A.switchView('programs'); await wait(300); look('schedule');
        $('btn-cal').click(); await wait(400); look('calendar');
        for (const t of document.querySelectorAll('.cal-tab')) { t.click(); await wait(300); look('calendar ' + t.textContent.trim()); }
        $('btn-rinks').click(); await wait(700); look('map');
        $('btn-rinks').click(); await wait(300);
        $('btn-filters').click(); await wait(300); look('filters'); $('btn-filters-close').click();
        for (const b of ['btn-update-now', 'btn-dms', 'jump-pill']) { let e = $(b); for (; e && e !== document.body; e = e.parentElement) e.classList.remove('hidden'); }
        look('banners');
        A.switchView('chats'); await wait(400); look('chats');
        const g = Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general'), me = SkateChat.getState().myPublicKey, other = 'ab'.repeat(32), now = Date.now();
        // v4.0: the list with something in it (a friend with a two-figure number of new messages, a request waiting: the
        // Pending row), then the list of what waits, with its answers
        const friend = 'cd'.repeat(32), stranger = 'ef'.repeat(32), threads = SkateChat.getState().dmThreads;
        threads[friend] = { name: 'Ben Okafor', lastReadTs: 0, accepted: true, messages: Array.from({ length: 12 }, (_, i) => ({ id: 'u' + i, type: 'chat', text: 'see you at ' + i, from: 'Ben Okafor', fromPubkey: friend, mine: false, ts: now - 1000 + i, status: 'sent' })) };
        threads[stranger] = { name: 'Eve', lastReadTs: 0, request: true, messages: [{ id: 'r1', type: 'chat', text: 'hello there', from: 'Eve', fromPubkey: stranger, mine: false, ts: now, status: 'sent' }] };
        SkateApp.Render.chatUI(SkateChat.getState()); await wait(200); look('chats, with a friend and a request');
        $('cf-pending').click(); await wait(200); look('pending');
        document.querySelector('#chat-filters [data-cf="all"]').click(); await wait(100);
        const say = (id, x, mine) => g.messages.push({ id, type: 'chat', text: '', from: mine ? 'Me' : 'Ben', fromPubkey: mine ? me : other, mine, ts: now, status: 'sent', ...x });
        for (const mine of [true, false]) {
            say('link' + mine, { text: `come by ${location.href.split('#')[0]}#i=${'a1'.repeat(32)}.${btoa('Night Crew')} or see https://example.com` }, mine);
            say('poll' + mine, { type: 'poll', data: { q: 'Which rink?', opts: ['One', 'Two'], multi: false }, votes: { [me]: { picks: [0], ts: now } } }, mine);
            say('share' + mine, { type: 'share', data: { activity: 'Leisure Skate', location: 'Rink One', date: 'Sat', time: '18:00', endTime: '22:00', official: 'https://www.toronto.ca/x', programId: 'x' }, reacts: { '❤️': [me, other], [SkateChat.GOING]: [me] } }, mine);
        }
        A.openConversation('group', g.id); await wait(500); look('conversation');
        // v4.0: the chat's own layers, each while it is up: a message's menu, the conversation's menu, an Undo notice,
        // the question sheet and the question with a field (a phone draws the menus as sheets: each project checks its own)
        const K = SealedChat.kit;
        document.querySelector('.chat-msg[data-mid="pollfalse"] .poll-q').click(); await wait(200); look('message menu'); K.Popover.close();
        $('btn-chat-menu').click(); await wait(200); look('conversation menu'); K.Popover.close();
        K.undoable('Message unsent', () => {}, { ms: 60000 }); K.toast('The photo did not go out. Try again.', 'error', 60000); await wait(150); look('notices'); K.flushUndo();
        K.confirm({ title: 'Leave Rink crew?', text: 'To come back, someone has to invite you again.', ok: 'Leave group', cancel: 'Stay' }); await wait(150); look('question'); K.handleEscape();
        K.confirm({ title: 'Take it off the public list?', ok: 'Take it off', cancel: 'Keep it listed', danger: false }); await wait(150); look('question, not a dangerous one'); K.handleEscape();
        K.prompt({ title: 'Rename group', value: 'Rink crew', ok: 'Save' }); await wait(150); look('question with a field'); K.handleEscape();
        // (U3: a photo opened large, with its Save and Close on the dark stage)
        const pic = document.createElement('canvas'); pic.width = 40; pic.height = 30; pic.getContext('2d').fillRect(0, 0, 40, 30);
        K.viewer.open(pic.toDataURL('image/png')); await wait(150); look('photo, large'); const stage = !!document.querySelector('#sc-viewer:not(.hidden) #sc-viewer-save'); K.handleEscape();
        const layers = [...bad.keys()].filter(k => /menu|notices|question/.test(k)).length;
        return { seen, layers, stage, menus: document.querySelectorAll('#sc-popover, #sc-confirm, #sc-prompt, #sc-toasts').length, bad: [...bad].sort((a, b) => a[1] - b[1]).map(([k, r]) => `${r} ${k}`) };
    });
    expect(weak.bad).toEqual([]);
    expect(weak.seen).toBeGreaterThan(300);
    expect(weak.menus).toBe(4);             // (the chat's menu, its two question sheets and its notices were really drawn and looked at)
    expect(weak.stage).toBe(true);          // (and so was a photo's stage)
});

test.describe('colours', () => {
    test.use({ settings: { typeSel: { leisure: 'all', figure: 'all', hockey: 'all', other: 'all', adapted: 'all', ringette: 'all', speed: 'all' } } });
    test('every label on a card is readable, age chips are neutral, titles are the blue anchor, no emoji pin', async ({ page, app }) => {
        const programs = app.data['skating-programs.json'].programs;
        ['Shinny', 'Ringette (drop-in)', 'Speed Skating', 'Adapted Skating', 'Ice Breakdancing', 'Figure Skating: Adult'].forEach((activity, i) =>
            programs.push(row({ id: `c${i}`, loc: 100, rink: 'Alpha Arena', activity, date: dayPlus(1), start: `1${i}:00`, end: `1${i}:50`, ageMin: i === 5 ? 18 : null })));
        await app.open();
        await expect(page.locator('.program-item .tag').first()).toBeVisible();
        const worst = await page.evaluate((fn) => {
            const ratio = new Function(`return (${fn})`)();
            const out = {};
            for (const sel of ['.program-item .tag', '.program-item .age-badge', '.program-item .program-title', '.program-item .price-badge', '.program-item .where-link', '.program-item .go-btn', '.day-jumps .day-out', '#active-filters .pill:not(.k-mix)', '#day-bar .db-btn']) {
                const els = [...document.querySelectorAll(sel)].filter(e => e.offsetParent);
                if (els.length) out[sel] = Math.min(...els.map(ratio));
            }
            return out;
        }, RATIO.toString());
        for (const [sel, r] of Object.entries(worst)) expect(r, `${sel} contrast`).toBeGreaterThanOrEqual(4.5);
        expect(Object.keys(worst).length).toBeGreaterThanOrEqual(6);
        // age chips have no hue of their own; titles are the text colour; the pin is a plain icon
        const chip = await page.locator('.program-item .age-badge').first().evaluate(e => getComputedStyle(e).color.match(/\d+/g).map(Number));
        expect(Math.max(...chip) - Math.min(...chip)).toBeLessThan(40);
        // v3.17.1: the title is the card's one coloured anchor, in the icy blue (readable: checked above)
        const title = await page.locator('.program-item .program-title').first().evaluate(e => getComputedStyle(e).color.match(/\d+/g).map(Number));
        expect(title[2]).toBeGreaterThan(title[0] + 40);
        expect(await page.locator('.program-item .go-btn.dir').first().textContent()).not.toContain('📍');
        await expect(page.locator('.program-item .go-btn.dir svg.pin').first()).toBeVisible();
        await app.noErrors();
    });
});
