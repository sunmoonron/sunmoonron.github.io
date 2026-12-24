// v3.57: the schedule's list, its search box and its filters, together. Two things a visitor reported: "adding a filter
// like hockey when searching for a specific rink doesn't update results", and "searching and then pressing filters
// sometimes doesn't open". The first: the search inside a chat kept its state in the schedule's search box, and the next
// redraw of a chat set it to null, so every filter threw. The second: that, and any notice, which came up on top of the
// Filters button and held every tap there for 2 to 7 seconds.
const { test, expect, row, dayPlus } = require('./fixtures');

const cards = (page) => page.locator('#program-list .program-item');
/** Typed, and taken in (the box waits a moment for the next letter). */
const search = async (page, text) => { await page.fill('#search-input', text); await page.waitForFunction((t) => SkateApp.S.search === t, text.trim()); };
const T = dayPlus(0), T1 = dayPlus(1);

test.describe('a rink typed in the search box', () => {
    test.describe('with chats on', () => {
        test.use({ settings: { showChats: true } });
        test('a chat redrawing itself is none of the schedule\'s business: Filters opens, Hockey is added, the rink stays typed', async ({ page, app }) => {
            await app.open();
            await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.connectedCount() > 0, null, { timeout: 25000 });
            await app.view('chats');
            await page.locator('#conversation-list .conv-item', { hasText: 'General Chat' }).click();
            await expect(page.locator('#chats-convo-mode')).toBeVisible();
            await page.waitForTimeout(200);          // (a chat just opened takes the keyboard for its own box a moment later)
            // v4.0: on a phone an open conversation has the whole screen (no tabs): the schedule comes to the front as it
            // does from a shared session's "Open in the schedule", and the conversation stays open behind it
            if (await page.locator('.top-bar').isHidden()) { await page.evaluate(() => SkateApp.Actions.switchView('programs')); await expect(page.locator('.top-bar')).toBeVisible(); }
            await app.view('programs');
            await search(page, 'alpha');
            await expect(cards(page).first()).toContainText('Alpha Arena');
            const before = await cards(page).count();
            await page.evaluate(() => SkateApp.Render.chatUI(SkateChat.getState()));          // a message came in
            expect(await page.evaluate(() => SkateApp.S.search)).toBe('alpha');
            await page.click('#btn-filters');
            await expect(page.locator('#filters-modal')).toBeVisible();
            await page.locator('#filters-body .fcheck', { hasText: 'Hockey' }).first().click();
            await page.click('#btn-filters-apply');
            await expect(page.locator('#filters-modal')).toBeHidden();
            await expect(cards(page).filter({ hasText: 'Shinny: Adult' })).toHaveCount(1);
            expect(await cards(page).count()).toBe(before + 1);
            for (const t of await cards(page).locator('.where-link').allTextContents()) expect(t).toContain('Alpha Arena');
            await expect(page.locator('#search-input')).toHaveValue('alpha');
            await app.noErrors();
        });

        test('the search inside a chat still works, and leaves the schedule\'s box alone', async ({ page, app }) => {
            await app.open();
            await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.connectedCount() > 0, null, { timeout: 25000 });
            await search(page, 'beta');
            await app.view('chats');
            await page.locator('#conversation-list .conv-item', { hasText: 'General Chat' }).click();
            await page.fill('#chat-input', 'who is at the outdoor rink'); await page.click('#btn-send');      // (v4.0: Enter makes a new line on a phone)
            await expect(page.locator('.chat-msg.mine', { hasText: 'outdoor rink' })).toBeVisible();
            await page.evaluate(() => SkateApp.Actions.openSearch());
            await page.fill('#chat-search-input', 'outdoor');
            await expect(page.locator('#chat-messages .search-match, #chat-messages .search-hit').first()).toBeVisible();
            await page.click('#btn-search-close');
            if (await page.locator('.top-bar').isHidden()) await page.click('#btn-back');      // (v4.0: a phone: the conversation has the whole screen, and its back arrow leads out to the tabs)
            await app.view('programs');
            await expect(page.locator('#search-input')).toHaveValue('beta');
            expect(await page.evaluate(() => [SkateApp.S.search, SkateApp.S.filtered.every(p => p.LocationName === 'Beta Park Rink')])).toEqual(['beta', true]);
            await app.noErrors();
        });
    });

    test('found however it is typed: an iPhone\'s curly apostrophe, no apostrophe, accents, words in any order, the kind of skating', async ({ page, app }) => {
        app.data['rinks.json'].rinks.push({ locationid: '700', name: 'Joshua\'s Creek Arenas', address: '1663 North Service Rd E', postal: 'L6H 7T4', district: 'North York', lat: 43.77, lng: -79.4, kinds: ['indoor'], pads: 2, operator: '', source: 'city' });
        app.data['skating-programs.json'].programs.push(row({ id: 'j1', loc: 700, rink: 'Joshua\'s Creek Arenas', activity: 'Leisure Skate', date: T1, start: '12:00', end: '13:00', postal: 'L6H 7T4' }));
        await app.open();
        for (const q of ['joshua\'s creek', 'Joshua’s Creek', 'joshuas creek', 'JOSHUA', 'creek joshua\'s', 'joshua leisure', 'leisure creek', 'l6h7t4', 'L6H 7T4', '  joshua  ']) {
            await search(page, q);
            await expect(cards(page), `“${q}”`).toHaveCount(1);
            await expect(cards(page).first()).toContainText('Joshua');
        }
        // words that are found together are read together: "park rink" is not every rink with a park and a rink somewhere
        await search(page, 'Beta Park');
        for (const t of await cards(page).locator('.where-link').allTextContents()) expect(t).toContain('Beta Park Rink');
        await app.noErrors();
    });
});

test.describe('a search that finds nothing says why', () => {
    test('the sessions are there, behind another filter: how many, and one tap shows them; the saved filters stay', async ({ page, app }) => {
        await app.open();
        await search(page, 'alpha shinny');
        const empty = page.locator('#program-list > .loading');
        await expect(empty).toContainText('1 session for “alpha shinny”, but your other filters hide it.');
        const saved = await page.evaluate(() => JSON.stringify([SkateSettings.get('typeSel'), SkateSettings.get('cities'), SkateSettings.get('freeOnly')]));
        await empty.locator('button', { hasText: 'Show it' }).click();
        await expect(cards(page)).toHaveCount(1);
        await expect(cards(page).first()).toContainText('Shinny: Adult');
        await expect(page.locator('#search-input')).toHaveValue('alpha shinny');
        expect(await page.evaluate(() => JSON.stringify([SkateSettings.get('typeSel'), SkateSettings.get('cities'), SkateSettings.get('freeOnly')]))).toBe(saved);
        await app.noErrors();
    });

    test('a rink with nothing listed gives its own page\'s reason, in the list and on the map', async ({ page, app, isMobile }) => {
        const why = 'Its December 2026 calendar has no skates left: the last one was on Dec 19. The next calendar is not up yet.';
        app.data['rinks.json'].rinks.push({ locationid: '475', name: 'Ford Performance Centre', address: '400 Kipling Ave', postal: 'M8V 3L1', district: 'Etobicoke York', lat: 43.602, lng: -79.518, kinds: ['indoor'], pads: 4, operator: '', source: 'city', website: 'https://www.lakeshorearena.ca/programs/', why });
        await app.open();
        await search(page, 'ford');
        const empty = page.locator('#program-list > .loading');
        await expect(empty).toContainText('Ford Performance Centre has no drop-in sessions listed right now.');
        await expect(empty).toContainText(why);
        await expect(empty.locator('a')).toHaveAttribute('href', 'https://www.lakeshorearena.ca/programs/');
        await expect(empty.locator('a')).toHaveText('lakeshorearena.ca ↗');
        // the calendars say it too, each of them; and what other filters hide is one tap away from there as well
        await page.click('#btn-cal');
        for (const t of ['week', 'time', 'rink']) {
            await page.evaluate((x) => SkateApp.Actions.setCalType(x), t);
            await expect(page.locator('#cal-legend')).toContainText(why);
        }
        await search(page, 'alpha shinny');
        await expect(page.locator('#cal-legend')).toContainText('1 session for “alpha shinny”, but your other filters hide it.');
        await page.locator('#cal-legend button', { hasText: 'Show it' }).click();
        expect(await page.evaluate(() => SkateApp.S.filtered.map(p => p.Activity))).toEqual(['Shinny: Adult']);
        await page.evaluate(() => { SkateApp.S.types = SkateSettings.get('typeSel'); });
        await page.click('#btn-list');
        // nothing by that name at all: the plain line
        await search(page, 'zzzz');
        await expect(empty).not.toContainText('no drop-in sessions listed');
        await search(page, '');
        await page.click('#btn-rinks');
        await page.fill('#rinks-search', 'ford');
        await expect(page.locator('#rinks-list .rink-row')).toHaveCount(1);
        if (isMobile) await page.evaluate(() => { const v = document.querySelector('.map-view'); if (v && v.dataset.stop === 'min') document.querySelector('.sheet-grip').click(); });
        await expect(page.locator('#rinks-list .rink-row .rink-why')).toHaveText(why);
        await app.noErrors();
    });

    test('on the map: a rink in a town that is not picked is "hidden by your filters", not "no rink matches"', async ({ page, app }) => {
        await app.open();
        await page.click('#btn-rinks');
        await page.fill('#rinks-search', 'paul coffey');
        const list = page.locator('#rinks-list');
        await expect(list).toContainText('1 rink matches, but your other filters hide it.');
        await list.locator('button', { hasText: 'Show it' }).click();
        await expect(list.locator('.rink-row')).toHaveCount(1);
        await expect(list.locator('.rink-row')).toContainText('Paul Coffey Arena');
        await expect(page.locator('.leaflet-marker-pane .leaflet-marker-icon:not(.you-pin-wrap)')).toHaveCount(1);
        expect(await page.evaluate(() => SkateSettings.get('cities'))).toEqual(['Toronto']);          // this visit only
        await page.fill('#rinks-search', 'zzzz');
        await expect(list).toContainText('No rink matches that.');
        await app.noErrors();
    });
});

test.describe('nothing lies on top of the buttons', () => {
    /** Which of these buttons is under something else? Their middles are asked. */
    const covered = (page, ids) => page.evaluate((list) => list.filter(id => {
        const n = document.getElementById(id), r = n.getBoundingClientRect();
        if (!r.width) return false;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !(top && (n.contains(top) || top.contains(n)));
    }), ids);
    const BAR = ['search-input', 'btn-filters', 'btn-list', 'btn-cal', 'btn-rinks', 'btn-free', 'btn-more'];

    test('a rink is starred, a line comes up, and Filters opens at the first tap', async ({ page, app }) => {
        await app.open();
        await cards(page).filter({ hasText: 'Beta Park Rink' }).first().locator('.where-star').click();
        const note = page.locator('#toast-container .toast.show');
        await expect(note).toContainText('Beta Park Rink added to your rinks');
        await page.evaluate(() => { document.getElementById('programs-panel').scrollTop = 0; });         // (an outdoor rink's card is further down: back up to the buttons)
        expect(await covered(page, BAR)).toEqual([]);
        await page.click('#btn-filters', { timeout: 3000 });
        await expect(page.locator('#filters-modal')).toBeVisible();
        // the line is still up: over an open sheet it moves away from Done, Reset and the x
        await expect.poll(() => covered(page, ['btn-filters-close', 'btn-filters-reset', 'btn-filters-apply'])).toEqual([]);
        await page.click('#btn-filters-apply', { timeout: 3000 });
        await expect(page.locator('#filters-modal')).toBeHidden();
        await app.noErrors();
    });

    test('it stands clear of the bars, the jay\'s button and the edges; a tap on it puts it away; five are never five', async ({ page, app }) => {
        const more = []; for (let i = 0; i < 40; i++) more.push(row({ id: `m${i}`, loc: 200, rink: 'Beta Park Rink', activity: 'Leisure Skate', date: dayPlus(2 + (i % 20)), start: '12:00', end: '13:00' }));
        app.data['skating-programs.json'].programs.push(...more);
        await app.open();
        await page.evaluate(() => { const p = document.getElementById('programs-panel'); p.scrollTop = 1500; });
        await expect(page.locator('#btn-top')).toBeVisible();
        await page.evaluate(() => { for (let i = 1; i < 6; i++) SkateUI.toast(`Line ${i}, a longer one so that it wraps on a phone as the real ones do`, 'info', 60000); });
        const notes = page.locator('#toast-container .toast');
        await expect(notes).toHaveCount(2);
        await expect(notes.last()).toContainText('Line 5');
        await page.waitForTimeout(400);
        const top = await page.locator('#btn-top').boundingBox(), size = page.viewportSize();
        for (const n of await notes.all()) {
            const b = await n.boundingBox();
            expect(b.x).toBeGreaterThanOrEqual(8);
            expect(b.x + b.width).toBeLessThanOrEqual(Math.min(size.width - 8, top.x + 6));
            expect(b.y + b.height).toBeLessThanOrEqual(size.height - 8);
            expect(b.y).toBeGreaterThan(size.height / 2);
        }
        await notes.last().locator('span').click();
        await expect(notes).toHaveCount(1);
        await notes.last().locator('button').click();
        await expect(notes).toHaveCount(0);
        await app.noErrors();
    });

    test.describe('in a chat', () => {
        test.use({ settings: { showChats: true } });
        test('a notice stands on the message box, not on it', async ({ page, app }) => {
            await app.open();
            await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.connectedCount() > 0, null, { timeout: 25000 });
            await app.view('chats');
            await page.locator('#conversation-list .conv-item', { hasText: 'General Chat' }).click();
            await expect(page.locator('#chat-input-bar')).toBeVisible();
            await page.evaluate(() => SkateUI.toast('The edit did not go out. Your message is as it was.', 'error', 60000));
            await page.waitForTimeout(400);
            const bar = await page.locator('#chat-input-bar').boundingBox(), note = await page.locator('#toast-container .toast').boundingBox();
            expect(note.y + note.height).toBeLessThanOrEqual(bar.y);
            expect(await covered(page, ['chat-input', 'btn-send', 'btn-chat-menu'])).toEqual([]);
            await app.noErrors();
        });
    });
});

test.describe('the list is drawn once, and only what changed', () => {
    test('one tap on a filter, a star or a heart is one drawing', async ({ page, app }) => {
        await app.open();
        await page.evaluate(() => { window.__draws = 0; const draw = SkateApp.Render.programs; SkateApp.Render.programs = function (...a) { window.__draws++; return draw.apply(this, a); }; });
        const draws = async (what) => { await page.evaluate(() => { window.__draws = 0; }); await what(); await page.waitForTimeout(150); return page.evaluate(() => window.__draws); };
        await page.click('#btn-filters');
        expect(await draws(() => page.locator('#filters-body .fcheck', { hasText: 'Hockey' }).first().click())).toBe(1);
        expect(await draws(() => page.locator('#filters-body .fcheck', { hasText: 'Hockey' }).first().click())).toBe(1);
        await page.click('#btn-filters-apply');
        expect(await draws(() => cards(page).first().locator('.where-star').click())).toBe(1);
        expect(await draws(() => cards(page).first().locator('[data-act="fav"]').click())).toBeLessThanOrEqual(1);
        expect(await draws(() => page.locator('#btn-free').click())).toBe(1);
        await app.noErrors();
    });

    test('a line someone unfolded stays unfolded, and a card that did not change is the same card', async ({ page, app }) => {
        await app.open();
        const fold = cards(page).filter({ hasText: 'Note Arena' }).locator('details.fold');
        await fold.locator('summary').click();
        await expect(fold).toHaveAttribute('open', '');
        await page.evaluate(() => { document.querySelectorAll('#program-list .program-item').forEach((n, i) => { n.__mark = i; }); });
        await cards(page).filter({ hasText: 'Beta Park Rink' }).first().locator('.where-star').click();          // the list is drawn again
        await expect(cards(page).filter({ hasText: 'Beta Park Rink' }).first().locator('.where-star')).toHaveText('★');
        await expect(fold).toHaveAttribute('open', '');
        const kept = await page.evaluate(() => [...document.querySelectorAll('#program-list .program-item')].map(n => [n.textContent.includes('Beta Park Rink'), n.__mark !== undefined]));
        for (const [beta, same] of kept) expect(same).toBe(!beta);
        // the heart on a kept card still saves that card's session
        await cards(page).filter({ hasText: 'Note Arena' }).locator('[data-act="fav"]').click();
        expect(await page.evaluate(() => SkateApp.S.programs.filter(p => SkateFavorites.has(p)).map(p => p.LocationName))).toEqual(['Note Arena']);
        await app.noErrors();
    });

    test('"Show all" brings the rest in as it is scrolled to, in order, none missing and none twice', async ({ page, app }) => {
        for (let i = 0; i < 400; i++) app.data['skating-programs.json'].programs.push(row({ id: `s${i}`, loc: 200, rink: 'Beta Park Rink', activity: `Leisure Skate ${i}`, date: dayPlus(1 + Math.floor(i / 20)), start: `${String(8 + (i % 12)).padStart(2, '0')}:00`, end: `${String(9 + (i % 12)).padStart(2, '0')}:00` }));
        await app.open();
        const total = await page.evaluate(() => SkateApp.S.filtered.length);
        expect(total).toBeGreaterThan(400);
        await expect(cards(page)).toHaveCount(30);
        await page.locator('#show-more button', { hasText: 'Show all' }).click();
        await expect.poll(() => cards(page).count()).toBeGreaterThan(60);
        expect(await cards(page).count(), 'not all at once').toBeLessThan(total);
        await expect(page.locator('#show-more')).toContainText('more as you scroll');
        await expect.poll(async () => { await page.evaluate(() => { const p = document.getElementById('programs-panel'); p.scrollTop = p.scrollHeight; }); return cards(page).count(); }, { timeout: 15000, intervals: [60] }).toBe(total);
        await expect(page.locator('#show-more')).toHaveText('');
        expect(await page.evaluate(() => JSON.stringify([...document.querySelectorAll('#program-list .program-item')].map(n => n.dataset.pid)) === JSON.stringify(SkateApp.S.filtered.map(p => SkateFavorites.getId(p))))).toBe(true);
        // the next filter starts from the top again
        await search(page, 'note');
        await search(page, '');
        await expect(cards(page)).toHaveCount(30);
        await app.noErrors();
    });
});

test.describe('a session opened from somewhere else', () => {
    test.use({ settings: { ice: 'outdoor', radius: 2, userLoc: { lat: 43.66, lng: -79.34, label: 'Beta', ts: 1 } } });
    test('it is found from the map, past the distance, the indoor / outdoor choice and the dates', async ({ page, app }) => {
        await app.open();
        await page.click('#btn-rinks');
        await expect(page.locator('#map-view')).toBeVisible();
        const pid = await page.evaluate(() => { const p = SkateApp.S.programs.find(x => x._id === 'c6'); SkateApp.S.dateFrom = SkateApp.S.dateTo = '2026-11-20'; SkateApp.Actions.focusProgram(SkateFavorites.getId(p)); return SkateFavorites.getId(p); });
        await expect(page.locator('#map-view')).toBeHidden();
        await expect(page.locator(`.program-item[data-pid="${pid}"]`)).toBeVisible();
        await expect(page.locator(`.program-item[data-pid="${pid}"]`)).toContainText('Note Arena');
        await expect(page.locator('#toast-container .toast')).toHaveCount(0);           // not "not in the current schedule anymore"
        expect(await page.evaluate(() => [SkateSettings.get('ice'), SkateSettings.get('radius')])).toEqual(['outdoor', 2]);    // this visit only
        await app.noErrors();
    });
});

test.describe('a rink that was listed twice', () => {
    test.use({ settings: { myRinks: ['999', '100'], rinkScope: 'mine' } });
    test('a star given to its other id moves along: its sessions are still among my rinks', async ({ page, app }) => {
        app.data['rinks.json'].rinks.find(r => r.locationid === '200').alsoIds = ['999'];
        await app.open();
        await expect(cards(page).filter({ hasText: 'Beta Park Rink' }).first()).toBeVisible();
        await expect(cards(page).filter({ hasText: 'Beta Park Rink' }).first().locator('.where-star')).toHaveText('★');
        expect(await page.evaluate(() => SkateSettings.get('myRinks'))).toEqual(['200', '100']);
        await app.noErrors();
    });
});

test.describe('hours nobody can vouch for', () => {
    test('a holiday the page is silent about, and a page not readable for days: "Call to confirm" on the card, never hidden, never plain', async ({ page, app, isMobile, browserName }) => {
        const shared = { rink: 'Larry Grossman Forest Hill Memorial Arena', loc: 3489, activity: 'Pleasure Skate', source: 'grossman', unverified: true, infoUrl: 'https://larrygrossmanforesthillarena.com/' };
        app.data['skating-programs.json'].programs.push(
            { ...row({ ...shared, id: 'h1', date: T, start: '16:00', end: '17:00' }), Holiday: 'Boxing Day' },
            { ...row({ ...shared, id: 'h2', date: T, start: '18:00', end: '19:00' }), StaleSince: '2026-10-20' },
            row({ ...shared, id: 'h3', date: T, start: '20:00', end: '21:00' }));
        await app.open();
        const card = (time) => cards(page).filter({ hasText: 'Larry Grossman' }).filter({ hasText: time });
        await expect(card('4:00 PM').locator('.alert-banner.warning')).toContainText('Call to confirm. It is Boxing Day, and this rink\'s page gives only its usual weekly hours.');
        await expect(card('6:00 PM').locator('.alert-banner.warning')).toContainText('Call to confirm. We have not been able to read this rink\'s page since');
        for (const t of ['4:00 PM', '6:00 PM']) await expect(card(t).locator('.alert-banner')).toHaveCount(1);         // one line, not two that say nearly the same
        await expect(card('8:00 PM').locator('.alert-banner.warning')).toHaveCount(0);
        await expect(card('8:00 PM').locator('.alert-banner.unverified')).toHaveCount(1);
        await app.noErrors();
        if (browserName !== 'chromium') return;          // (an iPhone's and a Mac's own calendar get a file instead; the same words are in it)
        // saved to a calendar, the doubt goes along: that event is looked at on the day, not this page
        await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; });
        const inCalendar = async (time) => {
            await card(time).locator('[data-act="copy"]').click();
            await page.locator('#popover .popover-item', { hasText: 'Add to calendar' }).click();
            if (!isMobile) await page.locator('#popover .popover-item', { hasText: 'Google' }).click();          // (an Android phone goes straight there)
            return page.evaluate(() => new URL(window.__opened.pop()).searchParams.get('details'));
        };
        expect(await inCalendar('4:00 PM')).toContain('Call to confirm: It is Boxing Day');
        expect(await inCalendar('8:00 PM')).not.toContain('Call to confirm');
        await app.noErrors();
    });
});
