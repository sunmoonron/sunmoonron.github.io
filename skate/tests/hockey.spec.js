// Hockey by kind (v3.14): two ticks under Hockey, Pickup (shinny) and Stick & puck, both on
// when Hockey is on; untick one to hide its sessions. The age groups under it count the kinds
// ticked, an empty age group is not shown, and every number follows the cities and Free only.
// Every project: desktop and phone, light and dark. The suite's own data has one more hockey
// session: "Shinny: Adult" today in Toronto.
const { test, expect, row, dayPlus } = require('./fixtures');

const HOCKEY = [
    { activity: 'Stick & Puck' },                                          // Toronto, all ages
    { activity: 'Drop-In Stick & Puck (16+)', ageMin: 16 },                // Toronto, adult
    { activity: 'Stick and Puck: Youth', ageMin: 13, ageMax: 17 },         // Toronto, youth
    { activity: 'Pick Up Hockey: Adults', ageMin: 18 },                    // Toronto, adult
    { activity: 'Shinny: Youth', ageMin: 13, ageMax: 17 },                 // Toronto, youth
    { activity: 'Shinny: Older Adult', ageMin: 55 },                       // Toronto, older adult: pickup only
    { activity: 'Drop-in Stick & Ring' },                                  // ringette's own drill, not hockey
    { activity: 'Stick & Puck', source: 'mississauga' },                   // Mississauga
    { activity: 'Stick & Puck', source: 'canlan-york', paid: true, price: 12 }   // Toronto, paid
];
function addHockey(app) {
    const programs = app.data['skating-programs.json'].programs;
    HOCKEY.forEach((o, i) => programs.push(row({ id: `h${i}`, loc: 300, rink: 'Warning Arena', district: 'Scarborough', date: dayPlus(1), start: `${String(8 + i).padStart(2, '0')}:00`, end: `${String(8 + i).padStart(2, '0')}:50`, ...o })));
}
/** Saved settings for the first load only. */
const seed = (page, patch) => page.addInitScript((p) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    const s = JSON.parse(localStorage.getItem('skate_settings_v1') || '{}');
    Object.assign(s, p);
    localStorage.setItem('skate_settings_v1', JSON.stringify(s));
}, patch);
/** The hockey-ish titles the list would show right now (the app's own filtered set). */
const shown = (page) => page.evaluate(() => SkateApp.S.filtered.map(p => p.Activity).filter(a => /shinny|hockey|stick|puck/i.test(a)).sort());
const pill = (page) => page.locator('#active-filters .pill.type[data-pill="type:hockey"]');
const kind = (page, id) => page.locator(`#filters-body input[data-kind="${id}"]`);
const hockeyBox = (page) => page.locator('#filters-body input[data-type="hockey"]:not([data-sub])');
/** Age groups offered under Hockey, as "label count". */
const agesOffered = (page) => page.locator('#filters-body input[data-type="hockey"][data-sub]').evaluateAll(els => els.map(e => { const l = e.closest('label'); return `${l.querySelector('.fcheck-label').textContent} ${l.querySelector('.fcount').textContent}`; }));
const count = (page, sel) => page.locator(`#filters-body ${sel} .fcount`).first();
async function openHockey(page) {
    await page.click('#btn-filters');
    await expect(page.locator('#filters-modal')).toBeVisible();
    const expand = page.locator('.fexpand[data-expand="hockey"]');
    await expect(expand).toContainText('Kind & ages');
    if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click();
}

test.describe('hockey by kind', () => {
    test('ticks like everything else: Hockey on ticks both; untick one and only the other shows', async ({ page, app }) => {
        addHockey(app);
        await app.open();
        await openHockey(page);
        await expect(page.locator('#filters-body .fchip[data-kind-chip], #filters-body .fkinds')).toHaveCount(0);   // no bubbles, no "Any"
        await expect(page.locator('#filters-body .fsubs-head')).toHaveText(['Kind', 'Ages']);
        await expect(kind(page, 'pickup')).not.toBeChecked();                       // Hockey is off in the suite's defaults
        await hockeyBox(page).check();
        await expect(kind(page, 'pickup')).toBeChecked();
        await expect(kind(page, 'stickpuck')).toBeChecked();
        expect(await shown(page)).toEqual(['Drop-In Stick & Puck (16+)', 'Drop-in Stick & Ring', 'Pick Up Hockey: Adults', 'Shinny: Adult', 'Shinny: Older Adult', 'Shinny: Youth', 'Stick & Puck', 'Stick & Puck', 'Stick and Puck: Youth']);
        await kind(page, 'pickup').uncheck();
        expect(await shown(page)).toEqual(['Drop-In Stick & Puck (16+)', 'Drop-in Stick & Ring', 'Stick & Puck', 'Stick & Puck', 'Stick and Puck: Youth']);
        await expect(page.locator('#filters-body .fsubs-head')).toHaveText(['Kind', 'Ages in stick & puck']);
        expect(await agesOffered(page)).toEqual(['All ages 2', 'Youth 1', 'Adult 1']);   // no older adults in stick & puck: not offered
        await kind(page, 'pickup').check();
        expect(await agesOffered(page)).toEqual(['All ages 2', 'Youth 2', 'Adult 3', 'Older adult 55+ 1']);
        await kind(page, 'stickpuck').uncheck();
        expect(await shown(page)).toEqual(['Drop-in Stick & Ring', 'Pick Up Hockey: Adults', 'Shinny: Adult', 'Shinny: Older Adult', 'Shinny: Youth']);
        await kind(page, 'pickup').uncheck();                                       // neither: Hockey is off
        await expect(hockeyBox(page)).not.toBeChecked();
        await page.keyboard.press('Escape');
        await expect(pill(page)).toHaveCount(0);
        await app.noErrors();
    });

    test('with Hockey off, ticking one kind turns Hockey on with just that one; remembered', async ({ page, app }) => {
        addHockey(app);
        await app.open();
        await openHockey(page);
        await kind(page, 'stickpuck').check();
        await expect(hockeyBox(page)).toBeChecked();
        await expect(kind(page, 'pickup')).not.toBeChecked();
        await page.keyboard.press('Escape');
        await expect(pill(page)).toContainText('Hockey: Stick & puck');
        await app.open();
        await expect(pill(page)).toContainText('Hockey: Stick & puck');
        expect(await shown(page)).toEqual(['Drop-In Stick & Puck (16+)', 'Drop-in Stick & Ring', 'Stick & Puck', 'Stick & Puck', 'Stick and Puck: Youth']);
        await app.noErrors();
    });

    test('an age with nothing in the kind left ticked is let go', async ({ page, app }) => {
        addHockey(app);
        await seed(page, { typeSel: { hockey: ['older'] } });
        await app.open();
        await openHockey(page);
        expect(await shown(page)).toEqual(['Shinny: Older Adult']);                 // only hockey is on in this profile
        await kind(page, 'pickup').uncheck();                                       // stick & puck has no older adults: every age again
        expect(await shown(page)).toEqual(['Drop-In Stick & Puck (16+)', 'Stick & Puck', 'Stick & Puck', 'Stick and Puck: Youth']);
        await app.noErrors();
    });

    test('the Hockey pill menu: a tick per kind, both on, no "Any"', async ({ page, app }) => {
        addHockey(app);
        await seed(page, { typeSel: { hockey: 'all' } });
        await app.open();
        await pill(page).click();
        const texts = async () => (await page.locator('.popover .popover-item').allTextContents()).map(t => t.replace(/[ \s]+/g, ' ').trim());
        expect((await texts()).slice(0, 3)).toEqual(['✓ Pickup (shinny) · 4', '✓ Stick & puck · 4', '✓ Every age group · 8']);
        await page.locator('.popover .popover-item', { hasText: 'Pickup (shinny)' }).click();
        await expect(pill(page)).toContainText('Hockey: Stick & puck');
        expect((await texts()).slice(0, 2)).toEqual(['Pickup (shinny) · 4', '✓ Stick & puck · 4']);
        await page.locator('.popover .popover-item', { hasText: 'Pickup (shinny)' }).click();
        await expect(pill(page)).toHaveText(/^Hockey\s*▾?\s*✕?$/);
        await app.noErrors();
    });

    test('the numbers follow the cities and Free only; a pick with nothing left stays at 0', async ({ page, app }) => {
        addHockey(app);
        await seed(page, { typeSel: { hockey: 'all' }, cities: ['Toronto'] });
        await app.open();
        await openHockey(page);
        await expect(count(page, '.fcat.type-hockey')).toHaveText('8');            // Toronto: seven of ours plus "Shinny: Adult"
        await expect(page.locator('#f-free-sub')).toBeHidden();                      // Free only off: nothing hidden to count
        await page.locator('#filters-modal label.ios-switch').click();
        await expect(page.locator('#f-free-sub')).toHaveText('1 paid hidden');
        await expect(count(page, '.fcat.type-hockey')).toHaveText('7');            // the paid one is out of the count too
        await expect(kind(page, 'stickpuck').locator('xpath=..')).toContainText('3');
        await expect(kind(page, 'stickpuck').locator('xpath=..').locator('.fpaid')).toHaveText('+1 paid');   // what Free only hides, said beside the name
        await expect(page.locator('#filters-body .fcat.type-hockey .fpaid')).toHaveText('+1 paid');
        await expect(page.locator('#filters-body .fchip[data-city="Mississauga"]')).toHaveText(/Mississauga · \d+/);
        await page.locator('#filters-body .fchip[data-city="Mississauga"]').click();
        await page.locator('#filters-body .fchip[data-city="Toronto"]').click();    // Mississauga alone
        await expect(count(page, '.fcat.type-hockey')).toHaveText('1');
        await expect(kind(page, 'pickup').locator('xpath=..')).toContainText('0');  // both kinds stay offered; none of one here reads 0
        await expect(kind(page, 'stickpuck').locator('xpath=..')).toContainText('1');
        await page.evaluate(() => SkateApp.Actions.setType('figure', null, true));
        await page.evaluate(() => SkateApp.Actions.setCities(['Pickering']));      // nothing of ours there
        await expect(page.locator('#filters-body .fcat.type-hockey')).toBeVisible(); // picked, 0: still shown so it can be unticked
        await expect(count(page, '.fcat.type-hockey')).toHaveText('0');
        await app.noErrors();
    });

    test('a stored kind that is not one kind is ignored', async ({ page, app }) => {
        addHockey(app);
        await seed(page, { typeSel: { hockey: 'all' }, hockeyKinds: ['<img src=x onerror=alert(1)>', 'stickpuck', 'stickpuck'] });
        await app.open();
        expect(await page.evaluate(() => SkateApp.S.kinds)).toEqual(['stickpuck']);
        await expect(pill(page)).toContainText('Hockey: Stick & puck');
        for (const bad of [['pickup', 'stickpuck'], ['other'], 'stickpuck']) {
            await page.evaluate((v) => { const s = JSON.parse(localStorage.getItem('skate_settings_v1')); s.hockeyKinds = v; localStorage.setItem('skate_settings_v1', JSON.stringify(s)); }, bad);
            await app.open();
            expect(await page.evaluate(() => SkateApp.S.kinds)).toBeNull();
        }
        await app.noErrors();
    });
});

// v3.47: "Women & girls" is a switch under the ages, not an age group. Off, the ages work as before (a session for
// women and girls sits under none of them, only under Every age group); on, only sessions for women and girls
// show, and the ages ticked mean their real age. Their cards say "Women only" or "Girls only", and so does the pill.
const WOMEN = [
    { activity: 'Shinny (Women)', ageMin: 19 },
    { activity: 'Shinny: Older Adult (Women) (Unsupervised)', ageMin: 60 },
    { activity: 'Shinny: Youth (Girls)', ageMin: 13, ageMax: 18 },
    { activity: 'Shinny: Child (Girls)', ageMin: 6, ageMax: 12 },
    { activity: 'Shinny: Child', ageMin: 6, ageMax: 12 }
];
function addWomen(app) {
    const programs = app.data['skating-programs.json'].programs;
    WOMEN.forEach((o, i) => programs.push(row({ id: `w${i}`, loc: 300, rink: 'Warning Arena', district: 'Scarborough', date: dayPlus(1), start: `${String(8 + i).padStart(2, '0')}:00`, end: `${String(8 + i).padStart(2, '0')}:50`, ...o })));
}
const womenBox = (page) => page.locator('#filters-body input[data-women="hockey"]');
const ageBox = (page, id) => page.locator(`#filters-body input[data-type="hockey"][data-sub="${id}"]`);
const ALL_WOMEN = ['Shinny (Women)', 'Shinny: Child (Girls)', 'Shinny: Older Adult (Women) (Unsupervised)', 'Shinny: Youth (Girls)'];

/** The sheet with Hockey's ages open (one kind of hockey in this data, so the button says just "Ages"). */
async function openSheet(page) {
    await page.click('#btn-filters');
    await expect(page.locator('#filters-modal')).toBeVisible();
    const expand = page.locator('.fexpand[data-expand="hockey"]');
    if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click();
}

test.describe('women & girls only (v3.47, v3.47.1)', () => {
    test('a switch under the ages: off, the ages are as before; on, only sessions for women and girls at the ages ticked; cards and pill say so', async ({ page, app }) => {
        addWomen(app);
        await app.open();
        await openSheet(page);
        await hockeyBox(page).check();
        expect((await agesOffered(page)).join('|')).not.toContain('Women');                 // not an age group any more
        await expect(womenBox(page)).not.toBeChecked();
        await expect(womenBox(page).locator('xpath=..').locator('.fcount')).toHaveText('4');
        expect(await shown(page)).toEqual(['Shinny (Women)', 'Shinny: Adult', 'Shinny: Child', 'Shinny: Child (Girls)', 'Shinny: Older Adult (Women) (Unsupervised)', 'Shinny: Youth (Girls)']);
        // off: Adult is everyone's adult sessions, as before
        await ageBox(page, 'child').uncheck();
        expect(await shown(page)).toEqual(['Shinny: Adult']);
        // on: Adult means women's
        await womenBox(page).check();
        expect(await shown(page)).toEqual(['Shinny (Women)']);
        expect(await agesOffered(page)).toEqual(['Child & family 1', 'Youth 1', 'Adult 1', 'Older adult 55+ 1']);
        // the sheet says whose ages these are now: the heading, the rule beside them, the switch's row
        await expect(page.locator('#filters-body .fsubs.women-on .fsubs-head.women')).toHaveText('Ages · women & girls only');
        await expect(womenBox(page).locator('xpath=..')).toHaveClass(/\bon\b/);
        await ageBox(page, 'child').check();
        await ageBox(page, 'adult').uncheck();
        expect(await shown(page)).toEqual(['Shinny: Child (Girls)']);
        await page.click('#btn-filters-close').catch(() => page.keyboard.press('Escape'));
        await expect(pill(page).locator('.pill-label')).toHaveText('Hockey: Women & girls, Child & family');
        await expect(page.locator('.women-badge')).toHaveCount(0);                            // no tag on the cards: the filter does that job
        // off again: Child is everyone's child sessions, and the sheet's ages are everyone's again
        await openSheet(page);
        await womenBox(page).uncheck();
        expect(await shown(page)).toEqual(['Shinny: Child']);
        await expect(page.locator('#filters-body .fsubs-head.women, #filters-body .fsubs.women-on, #filters-body .fwomen.on')).toHaveCount(0);
        await app.noErrors();
    });

    test('the pill\'s menu has the switch; a filter saved with the old "Women & girls" age group comes back as it; it stays on after a reload; taking Hockey off clears it; the tag reads in both themes', async ({ page, app }) => {
        addWomen(app);
        await seed(page, { typeSel: { hockey: ['women'] } });
        await app.open();
        expect(await shown(page)).toEqual(ALL_WOMEN);
        await expect(pill(page).locator('.pill-label')).toHaveText('Hockey: Women & girls');
        await expect(page.locator('.women-badge')).toHaveCount(0);
        // the sheet says whose ages these are, readable in this theme
        await openSheet(page);
        const contrast = (loc) => loc.evaluate((e) => {
            const parse = (s) => { const v = (s.match(/[\d.]+/g) || []).map(Number); return s.startsWith('color(') ? [...v.slice(0, 3).map(x => x * 255), v[3] ?? 1] : v; };
            let n = e, bg = null;
            while (n) { const c = parse(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) { bg = c.slice(0, 3); break; } n = n.parentElement; }
            const lum = (c) => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
            const x = lum(parse(getComputedStyle(e).color).slice(0, 3)), y = lum(bg || [255, 255, 255]);
            return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
        });
        const head = page.locator('#filters-body .fsubs-head.women');
        await expect(head).toHaveText('Ages · women & girls only');
        expect(await contrast(head)).toBeGreaterThan(4.5);
        expect(await contrast(womenBox(page).locator('xpath=..').locator('.fcheck-label'))).toBeGreaterThan(4.5);
        await page.click('#btn-filters-close');
        // the pill's menu: the switch is its last line, ticked; off shows every hockey session again
        await pill(page).click();
        await expect(page.locator('#popover .popover-title')).toHaveText('Hockey: women & girls only');   // the menu says so too
        const sw = () => page.locator('#popover .popover-item', { hasText: 'Women & girls only' });
        await expect(sw()).toContainText('✓');
        await sw().click();
        expect(await shown(page)).toEqual(['Shinny (Women)', 'Shinny: Adult', 'Shinny: Child', 'Shinny: Child (Girls)', 'Shinny: Older Adult (Women) (Unsupervised)', 'Shinny: Youth (Girls)']);
        await sw().click();
        expect(await shown(page)).toEqual(ALL_WOMEN);
        await page.keyboard.press('Escape');
        // saved: a reload keeps it on
        await page.reload();
        await expect(page.locator('#program-list .program-item').first()).toBeVisible();
        expect(await shown(page)).toEqual(ALL_WOMEN);
        expect(await page.evaluate(() => SkateSettings.get('womenOnly'))).toEqual({ hockey: true });
        // the x on the pill takes Hockey off, and the switch with it
        await pill(page).locator('.pill-x').click();
        expect(await page.evaluate(() => SkateSettings.get('womenOnly'))).toEqual({});
        await app.noErrors();
    });
});
