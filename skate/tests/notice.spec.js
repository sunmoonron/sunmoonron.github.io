// v3.38: a notice for a stretch of time (config.js `notices`), said by the blue jay. Made for planned downtime of the
// server at home: the jay says the words for the hour (before, during, after) once on a device, keeps them in its menu
// while they apply, and says nothing outside those hours. Cut short by a scroll, it says them again when things are quiet.
const { test, expect, NOW_ISO } = require('./fixtures');

const NOW = new Date(NOW_ISO).getTime(), MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();
const WORDS = { before: 'Heads up: the server rests soon.', during: 'The server is resting. Skating times are up.', after: 'The server should be back.' };
/** A notice whose downtime runs from `startIn` to `endIn` minutes from the tests' "now", mentioned for an hour either side. */
const notice = (startIn, endIn) => ({ id: 'test-cut', from: iso(NOW + (startIn - 60) * MIN), start: iso(NOW + startIn * MIN), end: iso(NOW + endIn * MIN), until: iso(NOW + (endIn + 60) * MIN), ...WORDS });
/** The site's own config with these notices in place of its own. */
async function withNotices(page, list) {
    await page.route('**/projects/js/config.js*', async (route) => {
        const res = await route.fetch();
        await route.fulfill({ response: res, body: `${await res.text()}\n;window.SkateConfig.notices = ${JSON.stringify(list)};` });
    });
}
const told = (page) => page.evaluate(() => SkateSettings.get('noticeTold') || null);

test.describe('a notice for a stretch of time', () => {
    for (const [phase, startIn, endIn] of [['before', 30, 210], ['during', -30, 150], ['after', -200, -20]]) {
        test(`${phase} the downtime the blue jay says that hour's words, once on a device, and keeps them in its menu`, async ({ page, app }) => {
            await withNotices(page, [notice(startIn, endIn)]);
            await app.open();
            const say = page.locator('.jay-say');
            await expect(say).toBeVisible({ timeout: 8000 });
            await expect(say).toHaveText(WORDS[phase]);
            // on the screen, not off its edge
            const box = await say.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width + 0.5);
            await expect.poll(() => told(page), { timeout: 6000 }).toBe(`test-cut:${phase}`);         // up long enough to be read: told

            // a second look at the site does not say it again by itself
            await page.reload();
            await expect(page.locator('#program-list .program-item').first()).toBeVisible();
            await page.waitForTimeout(4500);
            await expect(page.locator('.jay-say')).toBeHidden();
            // the menu still has it, first, for as long as it applies
            await page.click('#jay');
            await expect(page.locator('#popover .popover-item').first()).toHaveText('Today\'s notice');
            await page.locator('#popover .popover-item', { hasText: 'Today\'s notice' }).click();
            await expect(page.locator('.jay-say')).toBeVisible();
            await expect(page.locator('.jay-say')).toHaveText(WORDS[phase]);
            await app.noErrors();
        });
    }

    test('outside its hours nothing is said and the menu has no notice', async ({ page, app }) => {
        await withNotices(page, [notice(120, 300), { ...notice(-600, -300), id: 'long-over' }]);      // one not due for an hour yet, one over for hours
        await app.open();
        await page.waitForTimeout(4500);
        await expect(page.locator('.jay-say')).toBeHidden();
        expect(await told(page)).toBe(null);
        await page.click('#jay');
        await expect(page.locator('#popover .popover-item')).toHaveText(['A tip', 'How cold is it?', 'A blue jay fact', 'Feed the bird', 'Sit still']);
        await app.noErrors();
    });

    test('cut short by a scroll before it could be read, it is said again once things are quiet', async ({ page, app }) => {
        await withNotices(page, [notice(-30, 150)]);
        await app.open();
        const say = page.locator('.jay-say');
        await expect(say).toBeVisible({ timeout: 8000 });
        await page.evaluate(() => { document.getElementById('programs-panel').scrollTop = 40; });     // the visitor scrolls at once: the jay drops its words
        await expect(say).toBeHidden();
        expect(await told(page)).toBe(null);                                                           // not read: not told
        await expect(say).toBeVisible({ timeout: 12000 });                                             // …so it says them again
        await expect(say).toHaveText(WORDS.during);
        await expect.poll(() => told(page), { timeout: 6000 }).toBe('test-cut:during');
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
        await expect(page.locator('.jay-say')).toHaveText(WORDS.during);
        await app.noErrors();
    });

    test('the notice shipped today reads right at each hour and never uses a dash', async ({ page, app }) => {
        await app.open();
        const out = await page.evaluate(() => (window.SkateConfig.notices || []).map(n => ({ ok: ['from', 'start', 'end', 'until'].every(k => Number.isFinite(Date.parse(n[k]))) && Date.parse(n.from) <= Date.parse(n.start) && Date.parse(n.start) < Date.parse(n.end) && Date.parse(n.end) <= Date.parse(n.until), id: n.id, words: [n.before, n.during, n.after] })));
        for (const n of out) {
            expect(n.ok, n.id).toBe(true);
            for (const w of n.words) { expect(typeof w).toBe('string'); expect(w.length).toBeGreaterThan(20); expect(w).not.toMatch(/[—–]/); }
        }
    });
});
