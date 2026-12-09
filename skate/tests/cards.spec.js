// v3.28, from testers' feedback: a rink's name is its official page, Directions and Call are buttons under it,
// a ☆ before the name adds the rink to My rinks, the My rinks pill leads the pills (and is there before any rink
// is starred), the pills are one row on a phone, and the Map view on a phone has the screen to itself.
const { test, expect } = require('./fixtures');

const card = (page, rink) => page.locator('.program-item', { hasText: rink }).first();
const isPhone = (page) => page.viewportSize().width <= 640;
const myRinks = (page) => page.evaluate(() => SkateSettings.get('myRinks') || []);

test.describe('a session card\'s rink line', () => {
    test('the name opens the official page, Directions is a labelled button, Call dials the rink\'s own number where one is posted', async ({ page, app }) => {
        app.data['rinks.json'].rinks.find(r => r.locationid === '100').phone = '416-555-0100';
        Object.assign(app.data['rinks.json'].rinks.find(r => r.locationid === '300'), { phone: 'ask at the desk', operator: 'Arena Board' });   // not a number, and not the City's to answer for
        await app.open();
        const alpha = card(page, 'Alpha Arena');
        const name = alpha.locator('a.where-link');
        await expect(name).toHaveAttribute('href', /toronto\.ca\/.*location\/\?id=100$/);
        await expect(name).toHaveAttribute('target', '_blank');
        await expect(name).toHaveAttribute('rel', /noopener/);
        await expect(name).toHaveAttribute('title', /Official page on toronto\.ca/);
        await expect(page.locator('.where-info')).toHaveCount(0);                       // the small site chip is gone: the name is the link

        const dir = alpha.locator('.go-btn.dir');
        await expect(dir).toHaveText('Directions');
        await expect(dir).toHaveAttribute('href', /google\.[a-z.]+\/maps/);
        await expect(dir).toHaveAttribute('target', '_blank');
        expect(await dir.evaluate(e => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(28);   // a real target for a thumb

        const call = alpha.locator('.go-btn.call');
        await expect(call).toHaveAttribute('href', 'tel:+14165550100');
        await expect(call).toHaveAttribute('aria-label', 'Call Alpha Arena, 416-555-0100');
        // a phone says Call; with a mouse there is no phone in the hand, so the number itself shows
        const shown = await call.evaluate(e => [...e.querySelectorAll('.call-word, .call-num')].filter(x => getComputedStyle(x).display !== 'none').map(x => x.textContent));
        expect(shown).toEqual([isPhone(page) ? 'Call' : '416-555-0100']);

        await expect(card(page, 'Beta Park Rink').locator('.go-btn.dir')).toBeVisible();
        await expect(card(page, 'Warning Arena').locator('.go-btn.call')).toHaveCount(0);             // a board's arena with no number posted: nothing to dial

        // v3.37: a rink the City runs itself and posts no number for gets the City's line, and the button says which line it is
        const line = card(page, 'Beta Park Rink').locator('.go-btn.call');
        await expect(line).toHaveClass(/\bline\b/);
        await expect(line).toHaveAttribute('href', 'tel:311');
        await expect(line).toHaveText('Call 311');                                                     // on a phone and with a mouse alike
        expect(await line.locator('.call-line').evaluate(e => getComputedStyle(e).display)).not.toBe('none');
        await expect(line).toHaveAttribute('aria-label', 'Call 311, the City of Toronto\'s line, about Beta Park Rink');
        await expect(line).toHaveAttribute('title', /posts no number for this rink.*Outside Toronto, dial 416-392-2489/);
        await expect(alpha.locator('.go-btn.call')).not.toHaveClass(/\bline\b/);                       // a rink with its own number keeps it
        const fits = await card(page, 'Beta Park Rink').evaluate(c => { const g = c.querySelector('.program-go').getBoundingClientRect(), b = c.getBoundingClientRect(); return g.right <= b.right + 0.5 && g.height < 36; });
        expect(fits).toBe(true);                                                                       // one line, inside the card
        // the row of buttons sits under the name, inside the card
        const order = await alpha.evaluate(c => { const n = c.querySelector('.where-link').getBoundingClientRect(), g = c.querySelector('.program-go').getBoundingClientRect(), b = c.getBoundingClientRect(); return n.bottom <= g.top + 1 && g.right <= b.right + 0.5; });
        expect(order).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
        await app.noErrors();
    });

    test('a "Call to confirm" notice carries the number to call', async ({ page, app }) => {
        app.data['rinks.json'].rinks.find(r => r.locationid === '200').phone = '416-555-0200';
        await app.open();
        // the alert reader's verdict is its own module's business (unit/alerts.spec.js): here, what the card does with it
        await page.evaluate(() => {
            const real = SkateAlerts.forProgram;
            SkateAlerts.forProgram = (p) => (['200', '400'].includes(String(p['Location ID']))
                ? { level: 'warning', kind: 'unconfirmed', lead: 'Call to confirm', reason: 'A closure notice with no end date is still posted', text: 'Posted five days ago.' } : real(p));
        });
        await page.click('#btn-cal');
        await page.click('#btn-list');
        const banner = card(page, 'Beta Park Rink').locator('.alert-banner.warning');
        await expect(banner).toContainText('Call to confirm');
        await expect(banner.locator('a[href^="tel:"]')).toHaveText('Call 416-555-0200');
        await expect(banner.locator('a[href^="tel:"]')).toHaveAttribute('href', 'tel:+14165550200');
        // v3.37: a rink the City posts no number for: the notice offers the City's line
        const cityLine = card(page, 'Note Arena').locator('.alert-banner a[href^="tel:"]');
        await expect(cityLine).toHaveText('Call 311');
        await expect(cityLine).toHaveAttribute('href', 'tel:311');
        // a warning of another kind does not grow a phone link
        await expect(card(page, 'Warning Arena').locator('.alert-banner a[href^="tel:"]')).toHaveCount(0);
        await app.noErrors();
    });

    test('the ☆ before a rink\'s name adds it to My rinks with one tap, and the pill then shows only yours', async ({ page, app }) => {
        await app.open();
        const pill = page.locator('#active-filters .pill[data-pill="mine"]');
        await expect(pill).toHaveText('☆ My rinks');
        const star = card(page, 'Beta Park Rink').locator('.where-star');
        await expect(star).toHaveText('☆');
        await expect(star).toHaveAttribute('aria-pressed', 'false');
        // the star stands on the name's first line, to its left
        // (its tap area reaches a few pixels over the name's edge: the glyph itself is clear of it)
        const beside = await card(page, 'Beta Park Rink').evaluate(c => {
            const link = c.querySelector('.where-link'), s = c.querySelector('.where-star').getBoundingClientRect(), n = link.getBoundingClientRect(), line = parseFloat(getComputedStyle(link).lineHeight);
            return { left: s.left < n.left && s.right <= n.left + 4, level: Math.abs((s.top + s.height / 2) - (n.top + line / 2)) < 3, tap: Math.min(s.width, s.height) >= 28 };
        });
        expect(beside).toEqual({ left: true, level: true, tap: true });

        await star.click();
        expect(await myRinks(page)).toEqual(['200']);
        await expect(card(page, 'Beta Park Rink').locator('.where-star')).toHaveText('★');
        await expect(card(page, 'Beta Park Rink').locator('.where-star')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#toast-container')).toContainText('Beta Park Rink added to your rinks');
        await expect(pill).toHaveText('☆ My rinks (1)');
        await expect(page.locator('.program-item', { hasText: 'Alpha Arena' }).first()).toBeVisible();   // starring is not filtering

        await pill.click();
        await expect(pill).toHaveText('★ My rinks (1)');
        await expect(pill).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.program-item .where-link')).toHaveText([/Beta Park Rink/]);
        // un-starring the last of your rinks lets every rink back in
        await card(page, 'Beta Park Rink').locator('.where-star').click();
        expect(await myRinks(page)).toEqual([]);
        await expect(pill).toHaveText('☆ My rinks');
        await expect(page.locator('.program-item', { hasText: 'Alpha Arena' }).first()).toBeVisible();
        await app.noErrors();
    });
});

test.describe('the My rinks pill', () => {
    test('it leads the pills before any rink is starred; tapped empty, it shows where the stars are and filters nothing', async ({ page, app }) => {
        await app.open();
        const pills = page.locator('#active-filters .pill');
        await expect(pills.first()).toHaveAttribute('data-pill', 'mine');
        await expect(pills.first()).toHaveText('☆ My rinks');
        expect(await pills.first().evaluate(e => getComputedStyle(e).borderTopStyle)).toBe('solid');      // a button, not a dashed ghost
        const before = await page.locator('.program-item').count();
        await pills.first().click();
        await expect(page.getByText('Tap a ☆ beside a rink to add it to My rinks.', { exact: false }).first()).toBeVisible({ timeout: 9000 });
        await expect(page.locator('#map-view')).toBeHidden();
        expect(await page.locator('.program-item').count()).toBe(before);
        expect(await page.evaluate(() => SkateSettings.get('rinkScope'))).toBe('all');
        // a calendar has no stars to point at: the line still comes up
        await page.keyboard.press('Escape');
        await page.click('#btn-cal');
        await page.locator('#active-filters .pill[data-pill="mine"]').click();
        await expect(page.locator('#toast-container')).toContainText('Tap a ☆ beside a rink to add it to My rinks.');
        await app.noErrors();
    });
});

// v3.29: straight to the star. The swoop (out, down the page, up again) belongs to the map's address tip, where it
// shows something on the way; to reach a ☆ on the first card it was a detour.
test.describe('asked where the stars are, the blue jay', () => {
    test('flies straight to a ☆: it never dips below where it lands', async ({ page, app }) => {
        await app.open();
        const star = page.locator('#program-list .where-star').first();
        const box = await star.boundingBox();
        await page.evaluate(() => {
            window.__track = [];
            window.__tracker = setInterval(() => {
                const f = document.querySelector('.jay-flyer');
                if (!f || f.classList.contains('hidden')) return;
                const r = f.getBoundingClientRect();
                window.__track.push([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]);
            }, 30);
        });
        await page.locator('#active-filters .pill[data-pill="mine"]').click();
        await expect(page.locator('.jay-say')).toBeVisible({ timeout: 9000 });
        await expect(page.locator('.jay-say')).toContainText('Tap a ☆ beside a rink');
        const track = await page.evaluate(() => { clearInterval(window.__tracker); return window.__track; });
        expect(track.length).toBeGreaterThan(5);
        // it stands on the star's top edge when it lands, and at no point of the flight is it lower than that
        expect(Math.max(...track.map(p => p[1]))).toBeLessThanOrEqual(box.y + 6);
        const end = track[track.length - 1];
        expect(Math.abs(end[0] - (box.x + 22))).toBeLessThan(24);
        expect(end[1]).toBeGreaterThan(box.y - 40);
        await expect(star).toHaveClass(/jay-points/);
        await page.keyboard.press('Escape');                                              // a key sends it home
        await expect(page.locator('.jay-say')).toBeHidden();
        await app.noErrors();
    });
});

test.describe('with a spot set', () => {
    const HOME = { lat: 43.654, lng: -79.380, label: 'Alpha St', ts: 1 };      // on top of Alpha Arena
    test.use({ settings: { userLoc: HOME, radius: 20 } });

    test('how far the rink is rides inside its Directions button, and the buttons share one line across the card', async ({ page, app }) => {
        app.data['rinks.json'].rinks.find(r => r.locationid === '100').phone = '416-555-0100';
        await app.open();
        const alpha = card(page, 'Alpha Arena');
        await expect(alpha.locator('.go-btn.dir')).toHaveText(/^Directions · \S.*(m|km)$/);
        await expect(alpha.locator('.go-btn.dir .go-dist')).toHaveCount(1);
        await expect(page.locator('.program-item .dist')).toHaveCount(0);                 // no distance standing by itself
        await expect(alpha.locator('.go-btn.call')).toBeVisible();
        const row = await alpha.evaluate(c => {
            const g = c.querySelector('.program-go'), head = c.querySelector('.program-header').getBoundingClientRect(), b = g.getBoundingClientRect();
            const mids = [...g.children].map(k => { const r = k.getBoundingClientRect(); return r.top + r.height / 2; });
            return { oneLine: Math.max(...mids) - Math.min(...mids) <= 3, underHeader: b.top >= head.bottom - 1, tall: Math.round(b.height), inCard: b.right <= c.getBoundingClientRect().right + 0.5 };
        });
        expect(row).toMatchObject({ oneLine: true, underHeader: true, inCard: true });
        expect(row.tall).toBeLessThan(36);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
        await app.noErrors();
    });

    test('the distance pill stands right after the city pill, in view without sliding the row', async ({ page, app }) => {
        await app.open();
        expect(await page.locator('#active-filters .pill').evaluateAll(els => els.slice(0, 3).map(e => e.dataset.pill))).toEqual(['mine', 'cities', 'radius']);
        const pill = page.locator('#active-filters .pill.radius');
        await expect(pill).toContainText('Within 20 km');
        await expect(pill).toBeInViewport({ ratio: 1 });
        // it is still the same pill: its menu changes the distance, its x clears it
        await pill.click();
        await expect(page.locator('#popover .popover-title')).toHaveText('How far from your spot');
        await page.locator('#popover .popover-item', { hasText: 'Within 5 km' }).click();
        await expect(page.locator('#active-filters .pill.radius')).toContainText('Within 5 km');
        expect(await page.locator('#active-filters .pill').evaluateAll(els => els.slice(0, 3).map(e => e.dataset.pill))).toEqual(['mine', 'cities', 'radius']);
        await page.locator('#active-filters .pill.radius .pill-x').click();
        await expect(page.locator('#active-filters .pill.radius')).toHaveCount(0);
        await app.noErrors();
    });
});

test.describe('room for the list and the map on a phone', () => {
    test('the pills are one row that slides sideways on a phone, with a fade while more are off the edge; they wrap on a desktop', async ({ page, app }) => {
        await app.open();
        const box = page.locator('#active-filters');
        const state = () => box.evaluate(w => ({ rows: new Set([...w.querySelectorAll('.pill')].map(p => Math.round(p.getBoundingClientRect().top))).size, over: w.scrollWidth > w.clientWidth + 6, more: w.classList.contains('more'), tall: Math.round(w.getBoundingClientRect().height) }));
        const s = await state();
        if (isPhone(page)) {
            expect(s.rows).toBe(1);
            expect(s.over).toBe(true);
            expect(s.more).toBe(true);
            expect(s.tall).toBeLessThan(40);
            await box.evaluate(w => { w.scrollLeft = w.scrollWidth; });
            await expect(box).not.toHaveClass(/more/);                                    // at the end there is nothing more that way
            // a pill off the edge still opens its menu
            await page.locator('#active-filters .pill.type').last().click();
            await expect(page.locator('#popover')).toBeVisible();
        } else {
            expect(s.over).toBe(false);
            expect(s.more).toBe(false);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
        await app.noErrors();
    });

    test('in the Map view a phone gives the header and the day line to the map; List brings them back', async ({ page, app }) => {
        await app.open();
        const chrome = () => page.evaluate(() => {
            const bar = document.querySelector('.top-bar').getBoundingClientRect(), day = document.getElementById('day-bar');
            return { barShown: bar.bottom > 0 && getComputedStyle(document.querySelector('.top-bar')).visibility !== 'hidden', dayShown: getComputedStyle(day).display !== 'none' };
        });
        expect(await chrome()).toEqual({ barShown: true, dayShown: true });
        await page.click('#btn-rinks');
        await expect(page.locator('#map-view')).toBeVisible();
        await expect(page.locator('body')).toHaveClass(/map-mode/);
        expect(await page.evaluate(() => document.body.classList.contains('map-tight'))).toBe(true);   // the bird's tip is long given here
        if (isPhone(page)) {
            expect(await chrome()).toEqual({ barShown: false, dayShown: false });
            // the map starts in the top fifth or so of the screen and has most of its height
            const m = await page.evaluate(() => { const s = document.getElementById('map-stage').getBoundingClientRect(); return { top: s.top, share: s.height / window.innerHeight }; });
            expect(m.top).toBeLessThan(170);
            expect(m.share).toBeGreaterThan(0.72);
            await expect(page.locator('#btn-rinks')).toBeVisible();                       // the switch, the search and the pills stay
            await expect(page.locator('#rinks-search')).toBeVisible();
            await expect(page.locator('#active-filters .pill.city')).toBeVisible();
            // v3.29: the blue jay does not vanish with the header: it perches between the address box and Filters
            const perch = await page.evaluate(() => {
                const jay = document.getElementById('jay'), j = jay.getBoundingClientRect(), s = document.querySelector('.rinks-search-box').getBoundingClientRect(), f = document.getElementById('btn-filters').getBoundingClientRect();
                return { inRow: jay.parentElement.classList.contains('search-row'), between: j.left >= s.right - 1 && j.right <= f.left + 1, level: Math.abs((j.top + j.height / 2) - (s.top + s.height / 2)) < 4, whole: j.width >= 36 && j.top >= 0 && j.right <= window.innerWidth, boxWide: Math.round(s.width) };
            });
            expect(perch).toMatchObject({ inRow: true, between: true, level: true, whole: true });
            expect(perch.boxWide).toBeGreaterThan(180);                                   // the address box keeps room to type in
            await expect(page.locator('#jay .jay-svg')).toBeVisible();
            // from there its menu and its line stay on the screen (it used to sit at the left edge: both opened to the right)
            await page.click('#jay');
            await page.locator('#popover .popover-item', { hasText: 'How cold is it?' }).click();
            const line = page.locator('.jay-say');
            await expect(line).toBeVisible();
            const lb = await line.boundingBox();
            expect(lb.x).toBeGreaterThanOrEqual(8);
            expect(lb.x + lb.width).toBeLessThanOrEqual(page.viewportSize().width - 7);
            expect(lb.width).toBeGreaterThan(200);                                        // at its own width, not squeezed against the edge
            await line.click();
            await expect(line).toBeHidden();
        } else {
            expect(await chrome()).toEqual({ barShown: true, dayShown: true });
            expect(await page.evaluate(() => document.getElementById('jay').parentElement.className)).toBe('top-brand');   // a wide screen keeps its header, and the bird its twig
        }
        // far out the pins are small dots; the canvas says how far out it is
        const zoom = await page.locator('#map-canvas').getAttribute('data-zoom');
        expect(['far', 'mid', 'near']).toContain(zoom);
        const dot = await page.locator('.rink-pin:not(.off)').first().evaluate(e => Math.round(e.getBoundingClientRect().width));
        expect(dot).toBe({ far: 10, mid: 14, near: 18 }[zoom]);
        await page.click('#btn-list');
        await expect(page.locator('body')).not.toHaveClass(/map-mode/);
        expect(await chrome()).toEqual({ barShown: true, dayShown: true });
        // and the bird is back on its twig, first thing in the header
        expect(await page.evaluate(() => { const jay = document.getElementById('jay'); return jay.parentElement.className === 'top-brand' && jay.parentElement.firstElementChild === jay; })).toBe(true);
        await app.noErrors();
    });

    test.describe('before the blue jay has given its tip about the address box', () => {
        test.use({ settings: { mapAsked: true, mapTipDone: false } });
        test('the header stays in the Map view, so the bird has its perch to fly from; once a spot is set it steps aside', async ({ page, app }) => {
            await app.open();
            await page.click('#btn-rinks');
            await expect(page.locator('#map-view')).toBeVisible();
            expect(await page.evaluate(() => [document.body.classList.contains('map-mode'), document.body.classList.contains('map-tight')])).toEqual([true, false]);
            expect(await page.evaluate(() => document.querySelector('.top-bar').getBoundingClientRect().top)).toBe(0);
            await page.keyboard.press('Escape');                                          // whatever the bird was about to say
            await page.click('#btn-list');
            // While the map is put away the window resizes (a phone's address bar slides off): Leaflet re-reads the
            // hidden canvas as 0 by 0. A spot set meanwhile must still open the map on that spot, with no error.
            await page.evaluate(() => new Promise(done => { window.dispatchEvent(new Event('resize')); requestAnimationFrame(() => setTimeout(done, 60)); }));
            // a spot is set: the tip is only for someone without one, so the next look at the map is the roomy one
            await page.evaluate(() => SkateGeo.setUserLocation({ lat: 43.76, lng: -79.23, label: 'M1J' }));
            await page.click('#btn-rinks');
            await expect(page.locator('#map-view')).toBeVisible();
            expect(await page.evaluate(() => document.body.classList.contains('map-tight'))).toBe(true);
            if (isPhone(page)) expect(await page.evaluate(() => document.querySelector('.top-bar').getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);
            await expect(page.locator('.you-pin .you-dot')).toBeVisible();
            await page.waitForTimeout(1200);                                              // the flight to the spot, start to end
            const you = await page.evaluate(() => { const y = document.querySelector('.you-pin .you-dot').getBoundingClientRect(), c = document.getElementById('map-canvas').getBoundingClientRect(); return y.left > c.left && y.right < c.right && y.top > c.top && y.bottom < c.bottom; });
            expect(you).toBe(true);                                                       // the map really went there
            await app.noErrors();
        });
    });
});

// v3.30, for one week: until v3.28 a rink's name opened Google Maps and a small "toronto.ca" chip opened its page.
// A returning visitor is told once that the name is the page now. Nothing is added to the screen for it.
test.describe('the rink name changed its job: a returning visitor is told once', () => {
    const LINE = 'New: a rink\'s name now opens its official page. Directions has its own button.';
    const told = (page) => page.evaluate(() => !!SkateSettings.get('nameMovedTold'));
    /** Record what a tap on a rink name did ('held' = the app kept it, 'went' = a plain link), and never really leave the page. */
    const watchTaps = (page) => page.evaluate(() => {
        window.__taps = []; window.__opened = [];
        window.open = (u) => { window.__opened.push(String(u)); return null; };
        document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a.where-link'); if (a) { window.__taps.push(e.defaultPrevented ? 'held' : 'went'); e.preventDefault(); } });
    });

    test.describe('on the list', () => {
        test.use({ settings: { nameMovedTold: false } });

        test('the blue jay flies to the first rink name and says it; once it has been read it is not said again', async ({ page, app }) => {
            await app.open();
            const say = page.locator('.jay-say');
            await expect(say).toHaveText(LINE, { timeout: 9000 });
            const name = page.locator('#program-list a.where-link.jay-points');
            await expect(name).toHaveCount(1);
            expect(await name.evaluate(a => getComputedStyle(a).textDecorationLine)).toBe('underline');     // the name it stands on reads as the link it is
            // the list is drawn again under it (late data, the minute turning over): the name under the bird is marked again
            await page.evaluate(() => SkateSettings.set('timeFormat', '24h'));
            await expect(page.locator('#program-list a.where-link.jay-points')).toHaveCount(1);
            await expect(say).toBeVisible();
            const sb = await say.boundingBox();
            expect(sb.x).toBeGreaterThanOrEqual(0);
            expect(sb.x + sb.width).toBeLessThanOrEqual(page.viewportSize().width);
            await expect.poll(() => told(page), { timeout: 6000 }).toBe(true);                                // up for two and a half seconds: it counts as told
            await page.keyboard.press('Escape');
            await expect(say).toBeHidden();
            await page.reload();
            await page.waitForSelector('.program-item');
            await page.waitForTimeout(3200);
            await expect(say).toBeHidden();
            await expect(page.locator('.jay-points')).toHaveCount(0);
            await app.noErrors();
        });

        // v3.35: the bird drops what it is saying on any scroll or resize, even before its line is up. Once was the only try
        // a visit had, so a stray scroll as the page settled, or a visitor who scrolls at once, never saw the notice.
        test('cut short before it could be read, it asks again when things are quiet: three tries a visit, then the next visit', async ({ page, app }) => {
            await app.open();
            const say = page.locator('.jay-say');
            for (const nth of ['first', 'second', 'third']) {
                await expect(say, `the ${nth} try`).toBeVisible({ timeout: 12000 });                          // (showing: its words stay in it while it is hidden)
                await expect(say).toHaveText(LINE);
                await page.keyboard.press('Escape');                                                          // at once: nobody read that
                await expect(say).toBeHidden();
                expect(await told(page)).toBe(false);
            }
            await page.waitForTimeout(6500);
            await expect(say).toBeHidden();                                                                   // no fourth: enough for one visit
            expect(await told(page)).toBe(false);                                                             // never read: the next visit starts over
            await app.noErrors();
        });

        test('a scroll that ends it before its line is up does not lose it: it comes once the scrolling has stopped', async ({ page, app }) => {
            await app.open();
            await expect(page.locator('#jay')).toHaveClass(/\baway\b/, { timeout: 6000 });                    // it has taken off for the first name
            await page.evaluate(() => { document.getElementById('programs-panel').scrollTop = 40; });         // the visitor scrolls: it drops what it was about to say
            await page.waitForTimeout(400);
            await expect(page.locator('.jay-say')).toBeHidden();
            await expect(page.locator('.jay-say')).toBeVisible({ timeout: 12000 });                           // and says it when the scrolling has been over a moment
            await expect(page.locator('.jay-say')).toHaveText(LINE);
            await expect(page.locator('#program-list a.where-link.jay-points')).toHaveCount(1);
            await expect.poll(() => told(page), { timeout: 6000 }).toBe(true);
            await app.noErrors();
        });

        test('after its last day nothing is said and a name is a plain link', async ({ page, app }) => {
            await app.open();
            await page.evaluate(() => { SkateConfig.nameMoved.until = '2026-10-01'; });                       // the test world's today is Oct 24
            await watchTaps(page);
            await page.waitForTimeout(3200);
            await expect(page.locator('.jay-say')).toBeHidden();
            await card(page, 'Beta Park Rink').locator('a.where-link').click();
            expect(await page.evaluate(() => window.__taps)).toEqual(['went']);
            await expect(page.locator('#popover')).toBeHidden();
            await app.noErrors();
        });
    });

    test.describe('a tap on a name before having been told', () => {
        test.use({ settings: { nameMovedTold: false, calMode: true } });      // the visit starts on a calendar: no rink name in view, nothing said yet

        test('says it right there, with both ways on; from then on the name is a plain link', async ({ page, app }) => {
            await page.goto('/skate/');                                       // (app.open() waits for the list, and this visit opens on a calendar)
            await page.waitForFunction(() => /\d+ sessions?/.test(document.getElementById('status-data')?.textContent || ''), null, { timeout: 20000 });
            await expect(page.locator('#calendar-wrap')).toBeVisible();
            await page.evaluate(() => { SkateBird.point = () => false; });    // the bird is kept out of it: this is about the tap
            await watchTaps(page);
            await page.click('#btn-list');
            const name = card(page, 'Beta Park Rink').locator('a.where-link');
            await name.click();
            await expect(page.locator('#popover .popover-title')).toHaveText('New');
            await expect(page.locator('#popover .popover-note')).toHaveText('A rink\'s name now opens its official page. Directions has its own button.');
            await expect(page.locator('#popover .popover-item')).toHaveText([/^Open its page on toronto\.ca ↗$/, /^Directions in Google Maps ↗$/]);
            expect(await page.evaluate(() => window.__taps)).toEqual(['held']);                              // no page they did not expect
            expect(await told(page)).toBe(true);
            await page.locator('#popover .popover-item', { hasText: 'Directions' }).click();
            await expect(page.locator('#popover')).toBeHidden();
            await name.click();                                                                               // told now: the link is a link
            await expect(page.locator('#popover')).toBeHidden();
            const seen = await page.evaluate(() => ({ taps: window.__taps, opened: window.__opened }));
            expect(seen.taps).toEqual(['held', 'went']);
            expect(seen.opened).toHaveLength(1);
            expect(seen.opened[0]).toMatch(/google\.[a-z.]+\/maps/);
            await app.noErrors();
        });
    });

    test.describe('a new visitor', () => {
        test.use({ settings: { setupDone: false, tourDone: true, nameMovedTold: false } });
        test('never knew the old way: nothing is said, and a name is a plain link from the start', async ({ page, app }) => {
            await app.open();
            expect(await told(page)).toBe(true);
            await watchTaps(page);
            await page.waitForTimeout(3200);
            await expect(page.locator('.jay-say')).toBeHidden();
            await card(page, 'Beta Park Rink').locator('a.where-link').click();
            expect(await page.evaluate(() => window.__taps)).toEqual(['went']);
            await app.noErrors();
        });
    });
});
