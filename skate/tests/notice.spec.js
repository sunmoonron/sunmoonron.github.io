// v3.38: a notice for a stretch of time (config.js `notices`), said by the blue jay. Made for planned downtime of the
// server at home: the jay says the words for the hour (before, during, after), keeps them in its menu while they apply,
// and says nothing outside those hours.
// v3.39: the words are held up: a scroll or a stray tap no longer drops them, their time shows running out, a ✕ closes
// them, and they are said on every visit while they apply (the app on a home screen included), not once on a device.
const { test, expect, NOW_ISO } = require('./fixtures');

const NOW = new Date(NOW_ISO).getTime(), MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();
const WORDS = { before: 'Heads up: the server rests soon.', during: 'The server is resting. Skating times are up.', after: 'The server should be back.' };
// v3.41: a phase may be [words, a last sentence said in bold]
const BOLD = { before: 'Check the rink first.', during: 'Tap a rink for its own page.', after: '' };
const FULL = (phase) => (BOLD[phase] ? `${WORDS[phase]} ${BOLD[phase]}` : WORDS[phase]);
/** A notice whose downtime runs from `startIn` to `endIn` minutes from the tests' "now", mentioned for an hour either side. */
const notice = (startIn, endIn) => ({ id: 'test-cut', from: iso(NOW + (startIn - 60) * MIN), start: iso(NOW + startIn * MIN), end: iso(NOW + endIn * MIN), until: iso(NOW + (endIn + 60) * MIN),
    before: [WORDS.before, BOLD.before], during: [WORDS.during, BOLD.during], after: WORDS.after });
/** The site's own config with these notices in place of its own. */
async function withNotices(page, list) {
    await page.route('**/projects/js/config.js*', async (route) => {
        const res = await route.fetch();
        await route.fulfill({ response: res, body: `${await res.text()}\n;window.SkateConfig.notices = ${JSON.stringify(list)};` });
    });
}

test.describe('a notice for a stretch of time', () => {
    for (const [phase, startIn, endIn] of [['before', 30, 210], ['during', -30, 150], ['after', -200, -20]]) {
        test(`${phase} the downtime the blue jay says that hour's words, on every visit, and keeps them in its menu`, async ({ page, app }) => {
            await withNotices(page, [notice(startIn, endIn)]);
            await app.open();
            const say = page.locator('.jay-say');
            await expect(say).toBeVisible({ timeout: 8000 });
            await expect(say).toHaveText(FULL(phase));
            await expect(say).toHaveClass(/\bheld\b/);
            // v3.41: the last sentence, the part to act on, is in bold (plain words alone have none)
            if (BOLD[phase]) {
                await expect(say.locator('strong')).toHaveText(BOLD[phase]);
                expect(Number(await say.locator('strong').evaluate(e => getComputedStyle(e).fontWeight))).toBeGreaterThanOrEqual(600);
                expect(Number(await say.evaluate(e => getComputedStyle(e).fontWeight))).toBeLessThan(600);
            } else await expect(say.locator('strong')).toHaveCount(0);
            // on the screen, not off its edge
            const box = await say.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width + 0.5);

            // the next visit says it again (an installed copy shares its storage with the browser: "once on a device" hid it there)
            await page.reload();
            await expect(page.locator('#program-list .program-item').first()).toBeVisible();
            await expect(say).toBeVisible({ timeout: 8000 });
            await expect(say).toHaveText(FULL(phase));
            await say.locator('.jay-say-x').click();
            await expect(say).toBeHidden();
            // closed, it is still first in the jay's menu for as long as it applies
            await page.click('#jay');
            await expect(page.locator('#popover .popover-item').first()).toHaveText('Today\'s notice');
            await page.locator('#popover .popover-item', { hasText: 'Today\'s notice' }).click();
            await expect(say).toBeVisible();
            await expect(say).toHaveText(FULL(phase));                              // from the menu too, bold ending and all
            if (BOLD[phase]) await expect(say.locator('strong')).toHaveText(BOLD[phase]);
            await app.noErrors();
        });
    }

    test('it stays through a scroll and a stray tap, shows its time running out, and goes by its ✕', async ({ page, app }) => {
        await withNotices(page, [notice(-30, 150)]);
        await app.open();
        const say = page.locator('.jay-say');
        await expect(say).toBeVisible({ timeout: 8000 });
        await page.evaluate(() => { document.getElementById('programs-panel').scrollTop = 60; });     // the visitor scrolls at once
        await page.locator('.day-head, .status-line, #programs-panel').first().click({ position: { x: 5, y: 5 }, force: true });   // …and taps somewhere
        await say.click({ position: { x: 20, y: 12 } });                                               // …even on the words themselves
        await page.waitForTimeout(600);
        await expect(say).toBeVisible();
        await expect(say).toHaveText(FULL('during'));
        // the time it has left: a line along its lower edge, draining over the 20 seconds it is held
        const time = await say.locator('.jay-say-time').evaluate(e => { const c = getComputedStyle(e), r = e.getBoundingClientRect(), b = e.parentElement.getBoundingClientRect(); return { secs: c.animationDuration, name: c.animationName, atFoot: Math.abs(r.bottom - b.bottom) <= 2, tall: r.height }; });
        expect(time).toMatchObject({ secs: '20s', name: 'jay-drain', atFoot: true });
        expect(time.tall).toBeGreaterThanOrEqual(2);
        // the ✕: a real target, named for a screen reader, and it closes
        const x = say.locator('.jay-say-x');
        await expect(x).toHaveAttribute('aria-label', 'Close this notice');
        const xb = await x.boundingBox();
        expect(Math.min(xb.width, xb.height)).toBeGreaterThanOrEqual(32);
        await x.click();
        await expect(say).toBeHidden();
        await page.waitForTimeout(3200);
        await expect(say).toBeHidden();                                                                // closed is closed: not said again on this visit
        await app.noErrors();
    });

    test('a held line goes by itself when its time is up; an ordinary line still goes at the first scroll', async ({ page, app }) => {
        await app.open();
        const say = page.locator('.jay-say');
        await page.evaluate(() => SkateBird.say('Two seconds of your time.', { hold: 2 }));
        await expect(say).toBeVisible();
        await expect(say).toHaveClass(/\bheld\b/);
        await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
        await page.waitForTimeout(900);
        await expect(say).toBeVisible();                                                               // held through the scroll
        await expect(say).toBeHidden({ timeout: 4000 });                                               // …and gone when its two seconds are up
        // an ordinary line: no ✕, no time, dropped by a scroll as before
        await page.evaluate(() => SkateBird.say('Just a word.'));
        await expect(say).toBeVisible();
        await expect(say).not.toHaveClass(/\bheld\b/);
        await expect(say.locator('.jay-say-x')).toHaveCount(0);
        await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
        await expect(say).toBeHidden();
        // a new line replaces a held one
        await page.evaluate(() => { SkateBird.say('Held.', { hold: 30 }); SkateBird.say('Next.'); });
        await expect(say).toHaveText('Next.');
        await expect(say).not.toHaveClass(/\bheld\b/);
        await app.noErrors();
    });

    test('outside its hours nothing is said and the menu has no notice', async ({ page, app }) => {
        await withNotices(page, [notice(120, 300), { ...notice(-600, -300), id: 'long-over' }]);      // one not due for an hour yet, one over for hours
        await app.open();
        await page.waitForTimeout(4500);
        await expect(page.locator('.jay-say')).toBeHidden();
        await page.click('#jay');
        await expect(page.locator('#popover .popover-item')).toHaveText(['A tip', 'How cold is it?', 'A blue jay fact', 'Feed the bird', 'Sit still']);
        await app.noErrors();
    });

    test('a sheet in the way: the jay waits for it to close', async ({ page, app }) => {
        await withNotices(page, [notice(-30, 150)]);
        await app.open();
        await page.click('#btn-filters');
        await expect(page.locator('#filters-modal')).toBeVisible();
        await page.waitForTimeout(4500);
        await expect(page.locator('.jay-say')).toBeHidden();                                           // nothing said over the sheet
        await page.keyboard.press('Escape');
        await expect(page.locator('#filters-modal')).toBeHidden();
        await expect(page.locator('.jay-say')).toBeVisible({ timeout: 10000 });
        await expect(page.locator('.jay-say')).toHaveText(FULL('during'));
        await app.noErrors();
    });

    test('the notices shipped in config.js are well formed and never use a dash', async ({ page, app }) => {
        await app.open();
        const out = await page.evaluate(() => (window.SkateConfig.notices || []).map(n => ({ ok: ['from', 'start', 'end', 'until'].every(k => Number.isFinite(Date.parse(n[k]))) && Date.parse(n.from) <= Date.parse(n.start) && Date.parse(n.start) < Date.parse(n.end) && Date.parse(n.end) <= Date.parse(n.until), id: n.id, words: [n.before, n.during, n.after].flat().filter(w => w !== '') })));
        for (const n of out) {
            expect(n.ok, n.id).toBe(true);
            for (const w of n.words) { expect(typeof w).toBe('string'); expect(w.length).toBeGreaterThan(15); expect(w).not.toMatch(/[—–]/); }
        }
    });
});
