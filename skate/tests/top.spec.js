// v3.31: "Top". After a jump down to the outdoor rinks, or a long day's list, the way back up is one tap:
// a button at the lower right of the schedule, there only once the list has been scrolled a screen or more.
// v3.33: not one more pill with an arrow. It is the site's own blue jay, heading up on a six-sided chip of ice.
const { test, expect, row, dayPlus } = require('./fixtures');

/** A day long enough to scroll: forty more sessions today and tomorrow. */
function longList(app) {
    const programs = app.data['skating-programs.json'].programs;
    for (let i = 0; i < 40; i++) {
        const h = 14 + (i % 8);
        programs.push(row({ id: `t${i}`, loc: i % 2 ? 100 : 400, rink: i % 2 ? 'Alpha Arena' : 'Note Arena', activity: 'Leisure Skate', date: dayPlus(i < 20 ? 0 : 1), start: `${h}:${i % 2 ? '15' : '45'}`, end: `${h + 1}:30` }));
    }
}
const scrolled = (page) => page.evaluate(() => Math.round(document.getElementById('programs-panel').scrollTop));

test.describe('back to the top', () => {
    test('"Top" shows once the schedule is scrolled a screen down, sits at its lower right, and takes it back up', async ({ page, app }) => {
        longList(app);
        await app.open();
        const top = page.locator('#btn-top');
        await expect(top).toBeHidden();                                                   // at the top there is nowhere to go back to
        await page.evaluate(() => { document.getElementById('programs-panel').scrollTop = 120; });
        await page.waitForTimeout(250);
        await expect(top).toBeHidden();                                                   // a little way down: not yet
        await page.evaluate(() => { document.getElementById('programs-panel').scrollTop = 2400; });
        await expect(top).toBeVisible();
        await expect(top).toHaveText('Top');
        await expect(top).toHaveAttribute('aria-label', 'Back to the top of the list');
        // v3.33: the blue jay (the header's own drawing, off its twig, legs tucked) on a chip of ice with six sides. No pill, no arrow.
        const look = await page.evaluate(() => {
            const b = document.getElementById('btn-top'), svg = b.querySelector('.tt-jay svg.jay-svg'), ice = b.querySelector('.tt-ice');
            const shown = (sel) => { const e = b.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none'; };
            return { jay: !!svg && svg.getBoundingClientRect().width >= 34, sameDrawing: !!svg && svg.getAttribute('viewBox') === '0 0 128 128' && svg.querySelectorAll('path').length === document.querySelector('#jay .jay-svg').querySelectorAll('path').length, twig: shown('.jay-twig'), legs: shown('.jay-legs'),
                sides: /^polygon\(/.test(getComputedStyle(ice).clipPath) ? getComputedStyle(ice).clipPath.split(',').length : 0, pill: parseFloat(getComputedStyle(b).borderTopLeftRadius) > 0, arrow: /[↑⬆▲^]/.test(b.textContent),
                word: getComputedStyle(b.querySelector('.tt-word')).textTransform };
        });
        expect(look).toEqual({ jay: true, sameDrawing: true, twig: false, legs: false, sides: 6, pill: false, arrow: false, word: 'uppercase' });
        // at the lower right of the schedule (the right edge of the cards: on a wide screen the list is a centred column), a real target for a thumb
        const at = await page.evaluate(() => {
            const b = document.getElementById('btn-top').getBoundingClientRect(), p = document.getElementById('programs-panel').getBoundingClientRect(), l = document.getElementById('program-list').getBoundingClientRect();
            return { fromBottom: Math.round(p.bottom - b.bottom), fromRight: Math.round(l.right - b.right), inside: b.left >= p.left && b.top >= p.top && b.right <= p.right, tall: Math.round(b.height), wide: Math.round(b.width) };
        });
        expect(at.inside).toBe(true);
        expect(at.fromBottom).toBeGreaterThanOrEqual(8);
        expect(at.fromBottom).toBeLessThanOrEqual(40);
        expect(at.fromRight).toBeGreaterThanOrEqual(0);
        expect(at.fromRight).toBeLessThanOrEqual(24);
        expect(at.tall).toBeGreaterThanOrEqual(48);
        expect(at.wide).toBeGreaterThanOrEqual(48);
        // it adds no height to the page, and it stays where it is while pressed (a pressed button shrinks; it must not drop)
        expect(await page.evaluate(() => document.querySelector('.to-top-dock').getBoundingClientRect().height)).toBe(0);
        const before = await top.boundingBox();
        await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
        await page.mouse.down();
        const held = await top.boundingBox();
        expect(Math.abs((held.y + held.height / 2) - (before.y + before.height / 2))).toBeLessThan(1.5);
        // the tap: its bird flies up off the chip, the list goes to the top, and the bird on its twig gives a little hop on arrival
        await page.evaluate(() => { window.__hop = false; new MutationObserver(() => { if (document.getElementById('jay').classList.contains('hop')) window.__hop = true; }).observe(document.getElementById('jay'), { attributes: true, attributeFilter: ['class'] }); });
        await page.mouse.up();
        await expect(top).toHaveClass(/\bgo\b/);
        expect(await top.locator('.tt-jay').evaluate(e => getComputedStyle(e).animationName)).toBe('tt-lift');
        await expect(top).toBeHidden();
        await expect(top).not.toHaveClass(/\bgo\b/);
        await expect.poll(() => scrolled(page), { timeout: 6000 }).toBe(0);
        await expect(page.locator('#search-input')).toBeInViewport();
        await expect.poll(() => page.evaluate(() => window.__hop), { timeout: 4000 }).toBe(true);
        await app.noErrors();
    });

    test('the keyboard can use it, a calendar has it too, and the map (which does not scroll) never shows it', async ({ page, app }) => {
        longList(app);
        await app.open();
        await page.emulateMedia({ reducedMotion: 'reduce' });                            // no glide: straight there
        await page.evaluate(() => { document.getElementById('programs-panel').scrollTop = 2400; });
        const top = page.locator('#btn-top');
        await expect(top).toBeVisible();
        await top.focus();
        await page.keyboard.press('Enter');
        expect(await scrolled(page)).toBe(0);
        await expect(top).toBeHidden();
        // a long calendar scrolls the same panel
        await page.click('#btn-cal');
        await page.evaluate(() => { const p = document.getElementById('programs-panel'); p.scrollTop = p.scrollHeight; });
        if (await scrolled(page) > 900) await expect(top).toBeVisible();
        // the map: nothing to scroll, no button
        await page.click('#btn-rinks');
        await expect(page.locator('#map-view')).toBeVisible();
        await expect(top).toBeHidden();
        await app.noErrors();
    });
});
