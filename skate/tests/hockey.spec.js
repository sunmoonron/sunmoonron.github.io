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

// v3.47.2: Who, under a kind of skating that has more than one side: Open to all, Women & girls only, Men & boys only.
// Ticks like the kinds of hockey: all on with the kind, so nothing is left out; untick one to hide its sessions; untick
// all and the kind is off. Every session counts under its real age, whoever it is for (Adult has women's shinny too).
// With a side unticked the sheet says whose ages these are; the pill and its menu say so too. No tag on the cards.
const WHO = [
    { activity: 'Shinny (Women)', ageMin: 19 },
    { activity: 'Shinny: Older Adult (Women) (Unsupervised)', ageMin: 60 },
    { activity: 'Shinny: Youth (Girls)', ageMin: 13, ageMax: 18 },
    { activity: 'Shinny: Child (Girls)', ageMin: 6, ageMax: 12 },
    { activity: 'Shinny: Child', ageMin: 6, ageMax: 12 },
    { activity: 'Men’s Shinny', ageMin: 18 }
];
function addWho(app) {
    const programs = app.data['skating-programs.json'].programs;
    WHO.forEach((o, i) => programs.push(row({ id: `w${i}`, loc: 300, rink: 'Warning Arena', district: 'Scarborough', date: dayPlus(1), start: `${String(8 + i).padStart(2, '0')}:00`, end: `${String(8 + i).padStart(2, '0')}:50`, ...o })));
}
const whoBox = (page, a) => page.locator(`#filters-body input[data-who="${a}"][data-who-cat="hockey"]`);
const whoOffered = (page) => page.locator('#filters-body input[data-who-cat="hockey"]').evaluateAll(els => els.map(e => { const l = e.closest('label'); return `${l.querySelector('.fcheck-label').textContent} ${l.querySelector('.fcount').textContent}`; }));
const ageBox = (page, id) => page.locator(`#filters-body input[data-type="hockey"][data-sub="${id}"]`);
const ALL_WOMEN = ['Shinny (Women)', 'Shinny: Child (Girls)', 'Shinny: Older Adult (Women) (Unsupervised)', 'Shinny: Youth (Girls)'];
const EVERYONE = ['Men’s Shinny', 'Shinny (Women)', 'Shinny: Adult', 'Shinny: Child', 'Shinny: Child (Girls)', 'Shinny: Older Adult (Women) (Unsupervised)', 'Shinny: Youth (Girls)'];
const ADULTS = ['Men’s Shinny', 'Shinny (Women)', 'Shinny: Adult'];
/** The sheet with Hockey's ticks open (one kind of hockey in this data, so the button does not say Kind). */
async function openSheet(page) {
    await page.click('#btn-filters');
    await expect(page.locator('#filters-modal')).toBeVisible();
    const expand = page.locator('.fexpand[data-expand="hockey"]');
    if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click();
}
/** Text against the first background behind it that is not see-through. */
const contrast = (loc) => loc.evaluate((e) => {
    const parse = (s) => { const v = (s.match(/[\d.]+/g) || []).map(Number); return s.startsWith('color(') ? [...v.slice(0, 3).map(x => x * 255), v[3] ?? 1] : v; };
    let n = e, bg = null;
    while (n) { const c = parse(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) { bg = c.slice(0, 3); break; } n = n.parentElement; }
    const lum = (c) => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const x = lum(parse(getComputedStyle(e).color).slice(0, 3)), y = lum(bg || [255, 255, 255]);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
});

test.describe('who it is for (v3.47.2)', () => {
    test('three ticks like the kinds, all on by default so nothing is left out; ages count everyone by real age; women and girls only is one untick away, and the sheet says so', async ({ page, app }) => {
        addWho(app);
        await app.open();
        await openSheet(page);
        await hockeyBox(page).check();
        await expect(page.locator('#filters-body .fsubs-head')).toHaveText(['Who', 'Ages']);
        for (const a of ['open', 'women', 'men']) await expect(whoBox(page, a)).toBeChecked();
        expect(await whoOffered(page)).toEqual(['Open to all 2', 'Women & girls only 4', 'Men & boys only 1']);
        expect((await agesOffered(page)).join('|')).not.toContain('Women');                 // not an age group
        expect(await shown(page)).toEqual(EVERYONE);
        // Adult is everyone's adult sessions, the women's and the men's included
        for (const id of ['child', 'youth', 'older']) await ageBox(page, id).uncheck();
        expect(await shown(page)).toEqual(ADULTS);
        // women and girls only: untick the other two; the sheet says whose ages these are now
        await whoBox(page, 'open').uncheck();
        await whoBox(page, 'men').uncheck();
        expect(await shown(page)).toEqual(['Shinny (Women)']);
        await expect(page.locator('#filters-body .fsubs.who-on .fsubs-head.who')).toHaveText('Ages · women & girls only');
        expect(await agesOffered(page)).toEqual(['Child & family 1', 'Youth 1', 'Adult 1', 'Older adult 55+ 1']);
        await page.click('#btn-filters-close');
        await expect(pill(page).locator('.pill-label')).toHaveText('Hockey: Women & girls, Adult');
        await expect(page.locator('.women-badge')).toHaveCount(0);                            // no tag on the cards: the filter does that job
        // every side back on: nothing left out, and the sheet's ages are everyone's again
        await openSheet(page);
        await whoBox(page, 'open').check();
        await whoBox(page, 'men').check();
        await expect(page.locator('#filters-body .fsubs.who-on, #filters-body .fsubs-head.who')).toHaveCount(0);
        expect(await shown(page)).toEqual(ADULTS);
        // untick every side and Hockey is off, like the kinds
        for (const a of ['open', 'women', 'men']) await whoBox(page, a).uncheck();
        await expect(hockeyBox(page)).not.toBeChecked();
        await app.noErrors();
    });

    test('the pill\'s menu has the ticks; a filter saved with only the old Women & girls age comes back as women and girls only; kept after a reload; dropped with Hockey; the sheet\'s words read in both themes', async ({ page, app }) => {
        addWho(app);
        await seed(page, { typeSel: { hockey: ['women'] }, womenOnly: null, whoSel: null });
        await app.open();
        expect(await shown(page)).toEqual(ALL_WOMEN);
        await expect(pill(page).locator('.pill-label')).toHaveText('Hockey: Women & girls');
        await openSheet(page);
        const head = page.locator('#filters-body .fsubs-head.who');
        await expect(head).toHaveText('Ages · women & girls only');
        expect(await contrast(head)).toBeGreaterThan(4.5);
        await page.click('#btn-filters-close');
        await pill(page).click();
        await expect(page.locator('#popover .popover-title')).toHaveText('Hockey: women & girls only');
        const item = (t) => page.locator('#popover .popover-item', { hasText: t });
        await expect(item('Women & girls only')).toContainText('✓');
        await item('Open to all').click();
        await item('Men & boys only').click();
        expect(await shown(page)).toEqual(EVERYONE);
        await item('Open to all').click();
        await item('Men & boys only').click();
        expect(await shown(page)).toEqual(ALL_WOMEN);
        await page.keyboard.press('Escape');
        await page.reload();
        await expect(page.locator('#program-list .program-item').first()).toBeVisible();
        expect(await shown(page)).toEqual(ALL_WOMEN);
        expect(await page.evaluate(() => [SkateSettings.get('whoSel'), SkateSettings.get('womenOnly')])).toEqual([{ hockey: ['women'] }, null]);
        await pill(page).locator('.pill-x').click();
        expect(await page.evaluate(() => SkateSettings.get('whoSel'))).toEqual({});
        await app.noErrors();
    });

    test('v3.47\'s switch, saved on, comes back as women and girls only', async ({ page, app }) => {
        addWho(app);
        await seed(page, { typeSel: { hockey: 'all' }, womenOnly: { hockey: true }, whoSel: null });
        await app.open();
        expect(await shown(page)).toEqual(ALL_WOMEN);
        await app.noErrors();
    });

    test('a filter saved with the old Women & girls age and others ticked keeps every side (that tick added sessions)', async ({ page, app }) => {
        addWho(app);
        await seed(page, { typeSel: { hockey: ['adult', 'women'] }, womenOnly: null, whoSel: null });
        await app.open();
        expect(await shown(page)).toEqual(ADULTS);
        await expect(pill(page).locator('.pill-label')).toHaveText('Hockey: Adult');
        await app.noErrors();
    });
});
