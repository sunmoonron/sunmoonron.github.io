// v3.28, from testers' feedback: a rink's name is its official page, Directions and Call are buttons under it,
// a ☆ before the name adds the rink to My rinks, the My rinks pill leads the pills (and is there before any rink
// is starred), the pills are one row on a phone, and the Map view on a phone has the screen to itself.
const { test, expect } = require('./fixtures');

const card = (page, rink) => page.locator('.program-item', { hasText: rink }).first();
const isPhone = (page) => page.viewportSize().width <= 640;
const myRinks = (page) => page.evaluate(() => SkateSettings.get('myRinks') || []);

test.describe('a session card\'s rink line', () => {
    test('the name opens the official page, Directions is a labelled button, Call shows only where a number is listed', async ({ page, app }) => {
        app.data['rinks.json'].rinks.find(r => r.locationid === '100').phone = '416-555-0100';
        app.data['rinks.json'].rinks.find(r => r.locationid === '300').phone = 'ask at the desk';      // not a number: no button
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
        await expect(card(page, 'Beta Park Rink').locator('.go-btn.call')).toHaveCount(0);            // no number listed
        await expect(card(page, 'Warning Arena').locator('.go-btn.call')).toHaveCount(0);             // not a phone number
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
            SkateAlerts.forProgram = (p) => (String(p['Location ID']) === '200'
                ? { level: 'warning', kind: 'unconfirmed', lead: 'Call to confirm', reason: 'A closure notice with no end date is still posted', text: 'Posted five days ago.' } : real(p));
        });
        await page.click('#btn-cal');
        await page.click('#btn-list');
        const banner = card(page, 'Beta Park Rink').locator('.alert-banner.warning');
        await expect(banner).toContainText('Call to confirm');
        await expect(banner.locator('a[href^="tel:"]')).toHaveText('Call 416-555-0200');
        await expect(banner.locator('a[href^="tel:"]')).toHaveAttribute('href', 'tel:+14165550200');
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
        } else {
            expect(await chrome()).toEqual({ barShown: true, dayShown: true });
        }
        // far out the pins are small dots; the canvas says how far out it is
        const zoom = await page.locator('#map-canvas').getAttribute('data-zoom');
        expect(['far', 'mid', 'near']).toContain(zoom);
        const dot = await page.locator('.rink-pin:not(.off)').first().evaluate(e => Math.round(e.getBoundingClientRect().width));
        expect(dot).toBe({ far: 10, mid: 14, near: 18 }[zoom]);
        await page.click('#btn-list');
        await expect(page.locator('body')).not.toHaveClass(/map-mode/);
        expect(await chrome()).toEqual({ barShown: true, dayShown: true });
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
