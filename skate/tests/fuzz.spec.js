// v3.57: a bug hunt that anyone can replay. Random but realistic runs through the schedule (typing a rink, ticking filters,
// the pills, All / Free, List / Calendar / Map, saving, menus left open, a minute passing, a chat redrawing itself
// meanwhile), and after every single step the same questions: did anything throw; does the list hold exactly the sessions
// an independent recount says it should; do the numbers on screen agree; does Filters open; can the page still be used?
//
// Why: the chat's own search kept its state in the schedule's search box (v3.48 to v3.56). With a rink typed in and a
// chat on screen, the next filter threw before it did anything. Every feature's own tests passed.
//
// A failure prints its seed and the steps so far. To replay or to hunt deeper, on the server:
//   FUZZ_SEED=123 …  one run            FUZZ_RUNS=40 FUZZ_STEPS=60 …  more and longer ones
//   FUZZ_DATA=<folder with the live JSON files> …  on the real schedule instead of the little test world
const { test, expect, NOW_ISO } = require('./fixtures');
const fs = require('fs');
const path = require('path');

const RUNS = Number(process.env.FUZZ_RUNS || 3), STEPS = Number(process.env.FUZZ_STEPS || 22), ONE = process.env.FUZZ_SEED;
const LIVE = process.env.FUZZ_DATA || '';
const read = (n) => JSON.parse(fs.readFileSync(path.join(LIVE, n), 'utf8'));

/** mulberry32: the same seed is the same run. */
function dice(seed) {
    let a = seed >>> 0;
    const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return { next, int: (n) => Math.floor(next() * n), pick: (l) => l[Math.floor(next() * l.length)], chance: (p) => next() < p };
}

/** Everything that has to be true after any step. → '' or what is wrong. */
async function check(page) {
    return page.evaluate(async () => {
        await new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); setTimeout(ok, 300); });      // what is on screen, not what is about to be
        const S = SkateApp.S, $ = (id) => document.getElementById(id), bad = [];
        const box = $('search-input').value.trim();
        if (typeof S.search !== 'string') bad.push(`the search text is ${JSON.stringify(S.search)}, not text`);
        else if (S.search !== box) bad.push(`the box says "${box}", the filter uses "${S.search}"`);
        // the same filters asked again must give the same sessions: a list left over from before the last change shows up here
        const before = S.filtered.map(p => p._id).join('|'), limit = S.limit;
        const low = (v) => String(v || '').toLowerCase(), term = low(box);
        const today = SkateTime.todayKey(), tomorrow = SkateTime.addDays(today, 1), now = Date.now();
        const mine = new Set(SkateSettings.get('myRinks') || []);
        const num = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
        const tightPost = (p) => low(p.PostalCode).replace(/\s+/g, '');
        const wrong = (p) => {
            const d = String(p['Start Date'] || p['Start Date Time'] || '').slice(0, 10), dow = p['Day of Week'];
            const key = p.ExtLocationKey || (p['Location ID'] != null ? String(p['Location ID']) : null), rink = key && SkateGeo.rinkByLocation(key);
            if (!S.paidVisible && p.Paid) return 'paid, with Free on';
            if (S.day === 'today' && d !== today || S.day === 'tomorrow' && d !== tomorrow) return `on ${d}, not ${S.day}`;
            if (S.day === 'weekend' && !['Saturday', 'Sunday'].includes(dow)) return `a ${dow} in Weekend`;
            if (S.day && !['today', 'tomorrow', 'weekend'].includes(S.day) && dow !== S.day) return `a ${dow} in ${S.day}`;
            if (S.dateFrom && (d < S.dateFrom || d > S.dateTo)) return `on ${d}, outside ${S.dateFrom} to ${S.dateTo}`;
            if (S.age != null && !(S.age >= (num(p['Age Min']) ?? 0) && S.age <= (num(p['Age Max']) ?? 999))) return `for ages ${p['Age Min']} to ${p['Age Max']}, not ${S.age}`;
            if (!S.showPast && SkateTime.status(p, now).phase === 'ended') return 'over';
            if (S.savedOnly && !SkateFavorites.has(p)) return 'not saved';
            if (S.rinkScope === 'mine' && mine.size && rink && !mine.has(String(rink.locationid)) && !(rink.alsoIds || []).some(x => mine.has(String(x)))) return 'not at one of my rinks';
            if (S.ice !== 'all' && rink && (rink.kinds || []).length && rink.kinds.includes('outdoor') !== (S.ice === 'outdoor')) return `not ${S.ice}`;
            if (term) {
                const plain = (v) => low(v).normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
                const kind = document.querySelector(`.program-item[data-pid="${SkateFavorites.getId(p)}"] .tag`);
                const hay = [p.Activity, p['Course Title'], p.LocationName, p.Address, p.District, p.PostalCode, tightPost(p), rink && rink.name, ...((rink && rink.aka) || []), rink && SkateApp.rinkCity(rink), kind && kind.textContent].map(plain).join(' | ');
                const lost = plain(term).split(' ').filter(w => w && !hay.includes(w));
                if (lost.length && !(!kind && ['leisure', 'figure', 'hockey', 'other', 'adapted', 'ringette', 'speed', 'skating'].some(k => lost.every(w => k.includes(w))))) return `nothing about "${lost.join(' ')}"`;
            }
            return '';
        };
        for (const p of S.filtered) { const w = wrong(p); if (w) { bad.push(`listed but ${w}: ${p.Activity} at ${p.LocationName} on ${p['Start Date']}`); break; } }
        SkateApp.Actions.applyFilters(true);
        if (S.filtered.map(p => p._id).join('|') !== before) bad.push(`the list was out of date: it held ${before ? before.split('|').length : 0}, the filters give ${S.filtered.length}`);
        S.limit = limit;
        // the numbers and the rows on screen
        const said = /([\d,]+) session/.exec($('status-data').textContent || '');
        if (said && +said[1].replace(/,/g, '') !== S.filtered.length) bad.push(`the bar says ${said[1]}, the list has ${S.filtered.length}`);
        const list = $('program-list');
        if (!list.classList.contains('hidden')) {
            const rows = [...list.querySelectorAll('.program-item')].map(n => n.dataset.pid);
            const want = Math.min(S.limit, S.filtered.length);
            if (rows.length !== want) bad.push(`${rows.length} cards drawn, ${want} expected`);
            if (new Set(rows).size !== rows.length) bad.push('the same card twice');
        }
        if (!$('filters-modal').classList.contains('hidden')) {
            const done = /Done · (\d+)/.exec($('btn-filters-apply').textContent || '');
            if (done && +done[1] !== S.filtered.length) bad.push(`Filters says ${done[1]}, the list has ${S.filtered.length}`);
        }
        // the page itself
        const wide = document.documentElement.scrollWidth - window.innerWidth;
        if (wide > 1) bad.push(`the page is ${wide}px wider than the screen`);
        // nothing may lie on top of a bar's buttons (a notice did, for 2 to 7 seconds: "Filters sometimes does not open")
        const open = [...document.querySelectorAll('.modal-overlay')].filter(m => !m.classList.contains('hidden'));
        const menu = ['popover', 'sc-popover'].some(id => $(id) && !$(id).classList.contains('hidden'));      // (v4.0: the chat's menus are its own)
        const buttons = !open.length ? ['search-input', 'btn-filters', 'btn-list', 'btn-cal', 'btn-rinks', 'btn-free', 'btn-more'] : open[0].id === 'filters-modal' ? ['btn-filters-close', 'btn-filters-reset', 'btn-filters-apply'] : [];
        if (!menu) for (const id of buttons) {
            const n = $(id), r = n && n.getBoundingClientRect();
            if (!r || !r.width || r.bottom > innerHeight || r.top < (n.closest('.view-panel') || document.body).getBoundingClientRect().top) continue;
            const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (top && !n.contains(top) && !top.contains(n)) bad.push(`#${id} is covered by ${top.id || top.className || top.tagName}: "${(top.textContent || '').trim().slice(0, 50)}"`);
        }
        return bad.join('; ');
    });
}

const WORDS = ['moss park', 'Ford', 'cassie', 'M5A', 'm5a 3s5', 'north york', 'brampton', 'outdoor', 'shinny', 'LEISURE', 'zzzz', '(', '.*', 'joshua\'s', '  arena ', 'é', '⛸', 'park rink', 'christie', 'a'];

/** What is in the search box is what the list goes by (it waits a quarter of a second for the next letter; a busy machine longer). */
const takenIn = (page) => page.waitForFunction(() => SkateApp.S.search === document.getElementById('search-input').value.trim(), null, { timeout: 4000 });
/** One step: a name for the report, done with the real controls. */
async function step(page, r, world) {
    const vis = (sel) => page.locator(sel).filter({ visible: true });
    const tap = async (loc) => { const n = await loc.count(); if (!n) return false; const one = loc.nth(r.int(n)); const name = (await one.textContent({ timeout: 1500 }).catch(() => '') || '').trim().replace(/\s+/g, ' ').slice(0, 40); await one.click({ timeout: 4000 }); return name || true; };
    const esc = () => page.keyboard.press('Escape');
    const inFilters = await page.locator('#filters-modal:not(.hidden)').count() > 0;
    if (inFilters) {
        const k = r.int(10);
        if (k < 6) return `Filters: ${await tap(vis('#filters-body .fcheck, #filters-body .fchip'))}`;
        if (k === 6) return `Filters: open or close a group ${await tap(vis('#filters-body .fexpand, #filters-body .ftoggle'))}`;
        if (k === 7) { const age = r.pick(['', '8', '17', '34', '70', '200']); await page.locator('#f-age').fill(age); await page.locator('#f-age').blur(); await page.waitForTimeout(350); return `Filters: age "${age}"`; }
        if (k === 8) { await page.click('#btn-filters-reset'); return 'Filters: Reset'; }
        await r.pick([() => page.click('#btn-filters-apply'), () => page.click('#btn-filters-close'), esc])();
        await expect(page.locator('#filters-modal')).toBeHidden({ timeout: 3000 });
        return 'close Filters';
    }
    const onMap = await page.evaluate(() => SkateApp.S.mapMode);
    const k = r.int(onMap ? 6 : 17);
    if (k === 0 || k === 1) {
        const w = r.chance(0.6) && world.names.length ? r.pick(world.names) : r.pick(WORDS);
        const field = onMap ? '#rinks-search' : '#search-input';
        if (onMap) return 'on the map';
        await page.fill(field, ''); await page.locator(field).pressSequentially(w, { delay: 4 }); await takenIn(page);
        return `search "${w}"`;
    }
    if (k === 2) {
        if (onMap) return (await page.click('#btn-list'), 'List');
        const x = vis('#btn-search-clear'); if (await x.count()) { await x.click(); return 'clear the search'; }
        await page.fill('#search-input', ''); await takenIn(page); return 'empty the search box';
    }
    if (k === 3 || k === 4) {
        await page.click('#btn-filters', { timeout: 4000 });
        await expect(page.locator('#filters-modal'), 'Filters opens').toBeVisible({ timeout: 3000 });
        return 'open Filters';
    }
    if (k === 5) { const v = r.pick(['#btn-list', '#btn-cal', '#btn-rinks']); await page.click(v); await page.waitForTimeout(v === '#btn-rinks' ? 500 : 80); return `view ${v}`; }
    if (k === 6) return `All / Free ${await tap(vis('#btn-free'))}`;
    if (k === 7 || k === 8) {
        const p = await tap(vis('#active-filters .pill'));
        await page.waitForTimeout(120);
        const items = vis('#popover .popover-item, #popover .popover-check, #popover label');
        if (await items.count() && r.chance(0.8)) { const got = await tap(items); await page.waitForTimeout(120); if (r.chance(0.7)) await esc(); return `pill ${p} → ${got}`; }
        if (r.chance(0.7)) await esc();
        return `pill ${p}`;
    }
    if (k === 9) { const c = vis('#program-list [data-act="fav"]'); return `save ${await tap(c)}`; }
    if (k === 10) { const c = vis('#program-list .where-star'); return `star ${await tap(c)}`; }
    if (k === 11) { const c = vis('#show-more button'); return `show more ${await tap(c)}`; }
    if (k === 12) { const c = vis('#cal-tabs .cal-tab'); return `calendar kind ${await tap(c)}`; }
    if (k === 13) { const c = vis('[data-cal2-day], .cal-daychip'); return `calendar day ${await tap(c)}`; }
    if (k === 14) { world.now += r.pick([1, 7, 45, 200]) * 60000; await page.clock.setFixedTime(new Date(world.now)); await page.evaluate(() => { if (SkateApp.Actions.tick) SkateApp.Actions.tick(); else SkateApp.Actions.applyFilters(true); }); return 'time passes'; }
    if (k === 15) {
        // a chat redraws itself (a message came in, a setting changed): none of the schedule's business
        await page.evaluate(() => { if (window.SkateChat && SkateChat.booted) SkateApp.Render.chatUI(SkateChat.getState()); else SkateSettings.note('fuzz', Date.now()); });
        return 'a chat redraws';
    }
    const m = await tap(vis('#program-list [data-act="copy"]')); await page.waitForTimeout(100); if (r.chance(0.8)) await esc(); return `card menu ${m}`;
}

/**
 * The wide hunt: any button, box, row or pin that is really on screen and on top, as a finger would meet it. One of each
 * sort first (its tag, name and class), then one of that sort, or thirty cards' buttons would be all it ever tapped.
 */
async function tapAnything(page, r) {
    const t = await page.evaluate(([a, b]) => {
        const sorts = new Map();
        for (const n of document.querySelectorAll('button, summary, input, textarea, select, label, a[href^="#"], [role="button"], [role="tab"], .conv-item, .rink-row, .cal-event, .cal2-ev, .leaflet-marker-icon, .bubble')) {
            const out = n.closest('a[href]');
            if (n.disabled || n.type === 'file' || (out && !out.getAttribute('href').startsWith('#'))) continue;       // the ones that leave the page are not this hunt's
            const q = n.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2;
            if (q.width < 4 || q.height < 4 || x < 1 || y < 1 || x > innerWidth - 1 || y > innerHeight - 1) continue;
            const top = document.elementFromPoint(x, y);
            if (!top || !n.contains(top)) continue;
            const sort = `${n.tagName} ${n.id} ${String(n.getAttribute('class') || '').split(' ')[0]} ${n.dataset.act || ''}`;
            if (!sorts.has(sort)) sorts.set(sort, []);
            sorts.get(sort).push({ x, y, tag: n.tagName, type: n.type || '', name: `${n.id ? '#' + n.id : String(n.getAttribute('class') || n.tagName).split(' ')[0]} "${(n.getAttribute('aria-label') || n.textContent || n.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 44)}"` });
        }
        const kinds = [...sorts.values()];
        if (!kinds.length) return null;
        const some = kinds[Math.floor(a * kinds.length)];
        return some[Math.floor(b * some.length)];
    }, [r.next(), r.next()]);
    if (!t) return 'nothing to tap';
    await page.mouse.click(t.x, t.y);
    if (t.tag === 'TEXTAREA' || (t.tag === 'INPUT' && ['text', 'search', 'number', 'password', 'url', 'tel'].includes(t.type))) {
        const w = r.pick([...WORDS, '12', '-3', '99999', '<b>x</b>', 'M4C 1B5', 'hello there', 'nsec1zzz', 'https://example.com/a?b=1#c']);
        if (r.chance(0.5)) await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type(w, { delay: 2 });
        if (r.chance(0.45)) await page.keyboard.press('Enter');
        return `type "${w}" in ${t.name}`;
    }
    if (t.tag === 'SELECT') { await page.keyboard.press(r.pick(['ArrowDown', 'ArrowUp', 'End', 'Home'])); await page.keyboard.press('Enter'); }
    return `tap ${t.name}`;
}
/** Words that were never meant for a reader, anywhere on screen. */
const nonsense = (page) => page.evaluate(() => {
    const m = /[^\n]{0,40}(\bundefined\b|\bNaN\b|\[object |Invalid Date|\bnull\b)[^\n]{0,40}/.exec(document.body.innerText);
    return m ? `on screen: "${m[0].trim()}"` : '';
});
/** Whatever is open is closed the way a reader would (Escape; then its own x), and the schedule is in front. → what would not close */
async function home(page) {
    const open = () => page.evaluate(() => [...document.querySelectorAll('.modal-overlay:not(.hidden), #popover:not(.hidden), #sc-popover:not(.hidden), .more-menu:not(.hidden), .gate-backdrop, .tour-card')].filter(n => n.getBoundingClientRect().width).map(n => n.id || n.className));
    for (let i = 0; i < 5 && (await open()).length; i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(60); }
    const stuck = await open();
    if (stuck.length) return `Escape does not close ${stuck.join(', ')}`;
    const line = page.locator('.jay-say:not(.hidden)');           // the blue jay was asked to say something: read, and tapped away
    if (await line.isVisible()) await line.click({ timeout: 2000 }).catch(() => {});
    const tab = page.locator('.view-tab[data-view="programs"]');
    if (await tab.isVisible()) {
        try { await tab.click({ timeout: 3000 }); } catch (e) { return `the Schedule tab did not answer: ${(/<[^\n]*intercepts pointer events/.exec(e.message) || [String(e.message).split('\n').slice(0, 8).join(' ')])[0]}`; }
    }
    await takenIn(page).catch(() => {});      // (the check that follows says so, in words)
    return '';
}

/** A page that does not answer: the debugger says where its code is (nothing: it is not in our code, or not stuck at all). */
async function whereStuck(page) {
    const cdp = await page.context().newCDPSession(page);
    const paused = new Promise((ok) => { cdp.on('Debugger.paused', (e) => ok(e.callFrames.slice(0, 9).map(f => `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.location.lineNumber + 1}`).join(' < '))); });
    const wait = (ms) => new Promise((ok) => setTimeout(() => ok(''), ms));
    await Promise.race([cdp.send('Debugger.enable').then(() => cdp.send('Debugger.pause')), wait(4000)]);
    const at = await Promise.race([paused, wait(4000)]);
    await Promise.race([cdp.send('Debugger.resume').catch(() => {}), wait(500)]);
    await Promise.race([cdp.send('Debugger.disable').catch(() => {}), wait(500)]);
    const now = await Promise.race([page.evaluate(() => JSON.stringify({ at: location.href, ready: document.readyState, hidden: document.visibilityState, app: typeof window.SkateApp, sessions: window.SkateApp && SkateApp.S ? SkateApp.S.programs.length : null, text: document.body.innerText.slice(0, 160) })).catch((e) => e.message), wait(3000)]);
    return `${at || 'the debugger saw no code running'}; the page says: ${now || 'nothing at all'}`;
}

async function start(page, app, info, seed, salt) {
    const chat = seed % 2 === 1, r = dice(seed * 7919 + info.project.name.length * 104729 + salt);
    if (LIVE) for (const n of ['skating-programs.json', 'rinks.json', 'alerts.json', 'live-check.json', 'meta.json', 'live-spots.json']) if (fs.existsSync(path.join(LIVE, n))) app.data[n] = read(n);
    const world = { now: LIVE ? Date.parse(app.data['meta.json'].lastUpdated) + 1800000 : Date.parse(NOW_ISO), names: [...new Set(app.data['skating-programs.json'].programs.map(p => p.LocationName))] };
    await page.clock.setFixedTime(new Date(world.now));
    if (chat) await page.addInitScript(() => { const s = JSON.parse(localStorage.getItem('skate_settings_v1') || '{}'); if (s.showChats === undefined || !sessionStorage.getItem('fuzzed')) { sessionStorage.setItem('fuzzed', '1'); s.showChats = true; localStorage.setItem('skate_settings_v1', JSON.stringify(s)); } });
    await page.addInitScript(() => { window.open = () => null; });
    page.context().on('page', (p) => { p.close().catch(() => {}); });          // a credit link opened beside the site: closed again
    await app.open();
    if (chat) await page.waitForFunction(() => window.SkateChat && SkateChat.booted, null, { timeout: 20000 });
    const done = [];
    const tell = (what) => `seed ${seed} (${info.project.name}${chat ? ', chat on' : ''}), after ${done.length} steps: ${what}\n  ${done.slice(-14).map((x, i) => `${done.length - Math.min(14, done.length) + i + 1}. ${x}`).join('\n  ')}`;
    return { r, world, done, tell };
}

test.describe('any order of anything', () => {
    test.setTimeout(LIVE ? 75000 : 60000);
    const seeds = ONE ? [Number(ONE)] : Array.from({ length: RUNS }, (_, i) => 1000 + i);
    for (const seed of seeds) {
        test(`tap anything ${seed}: nothing breaks, everything closes again`, async ({ page, app }, info) => {
            const { r, done, tell } = await start(page, app, info, seed, 31);
            page.on('dialog', (d) => (r.chance(0.5) ? d.accept(d.type() === 'prompt' ? 'a name' : undefined) : d.dismiss()).catch(() => {}));
            for (let i = 0; i < STEPS * 2; i++) {
                try {
                    done.push(await tapAnything(page, r));
                    await page.waitForTimeout(r.pick([20, 60, 150]));
                    await page.waitForFunction(() => window.SkateApp && SkateApp.S && SkateApp.S.programs.length > 0, null, { timeout: 9000 });      // (a backup or an update reloads the page)
                } catch (e) { if (!/Execution context was destroyed|navigation/.test(e.message)) throw new Error(tell(`the page stopped answering: ${String(e.message).split('\n').slice(0, 6).join(' ')} · stuck in: ${await whereStuck(page)}`)); await page.waitForFunction(() => window.SkateApp && SkateApp.S && SkateApp.S.programs.length > 0, null, { timeout: 20000 }); }
                if (app.errors.length) throw new Error(tell(app.errors.slice(0, 3).join(' | ')));
                const odd = await nonsense(page).catch(() => '');
                if (odd) throw new Error(tell(odd));
                if (i % 7 === 6) {
                    const wrong = await home(page) || await check(page).catch((e) => `the page could not be asked: ${e.message}`);
                    if (wrong) throw new Error(tell(wrong));
                    done.push('(everything closed)');
                }
            }
        });

        test(`run ${seed}: every step leaves the list right and the page usable`, async ({ page, app }, info) => {
            const { r, world, done, tell } = await start(page, app, info, seed, 0);
            for (let i = 0; i < STEPS; i++) {
                try { done.push(await step(page, r, world)); }
                catch (e) { throw new Error(tell(`a control did not answer: ${String(e.message).split('\n').slice(0, 14).join(' ')}`)); }
                const wrong = await check(page).catch((e) => `the page could not be asked: ${e.message}`) || await nonsense(page);
                if (wrong) throw new Error(tell(wrong));
                if (app.errors.length) throw new Error(tell(app.errors.slice(0, 3).join(' | ')));
            }
        });
    }
});
