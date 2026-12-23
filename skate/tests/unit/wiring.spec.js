// Every source the updater reads must be known to the app: a label and a site for the Data status
// page, a city for the Where filter, its place in the city order and (for Toronto) a status group.
// A source added to fetch-skate-data.js and forgotten here would show as a bare key, or not at all.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path'), vm = require('vm');
const { EXTERNAL_SOURCES } = require('../../../fetch-skate-data.js');

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', '..', 'projects', 'js', 'config.js'), 'utf8'), ctx);
const CFG = ctx.window.SkateConfig;

test('every source has a label, a site and a city in the app', () => {
    const missing = Object.keys(EXTERNAL_SOURCES).filter(k => { const i = CFG.sourceInfo[k]; return !i || !i.city || !(i.label || i.place) || !i.site; });
    expect(missing).toEqual([]);
});
test('every city a source belongs to is in the city order', () => {
    const cities = [...new Set(Object.keys(EXTERNAL_SOURCES).map(k => CFG.sourceInfo[k] && CFG.sourceInfo[k].city).filter(Boolean))];
    expect(cities.filter(c => !CFG.cityOrder.includes(c))).toEqual([]);
});
test('every Toronto source sits in a status group; merged rows point at real sources', () => {
    const grouped = new Set(CFG.sourceGroups.flatMap(g => g.keys));
    expect(Object.keys(EXTERNAL_SOURCES).filter(k => (CFG.sourceInfo[k] || {}).city === 'Toronto' && !grouped.has(k))).toEqual([]);
    expect(Object.keys(CFG.sourceRows).filter(k => !EXTERNAL_SOURCES[k])).toEqual([]);
});
test('no app entry for a source the updater no longer reads', () => {
    expect(Object.keys(CFG.sourceInfo).filter(k => k !== 'city' && !EXTERNAL_SOURCES[k])).toEqual([]);
});

// v3.23: a closing brace left behind by an edit makes the browser drop the rule after it, silently (three
// did, when the old map sheet's styles were cut out: the map popup lost its layout and no test said so).
test('every stylesheet opens and closes its braces evenly', () => {
    const dir = path.join(__dirname, '..', '..', 'assets', 'css');
    const bad = {};
    fs.readdirSync(dir).filter(f => f.endsWith('.css')).forEach(f => {
        const css = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        let depth = 0, stray = 0;
        for (const ch of css) {
            if (ch === '{') depth++;
            else if (ch === '}') { if (depth === 0) stray++; else depth--; }
        }
        if (depth || stray) bad[f] = { unclosed: depth, stray };
    });
    expect(bad).toEqual({});
});
// The page and the app must agree on names: an element the app looks up by id has to be in index.html
// (ids the app creates itself as it goes are listed here).
test('every element the app looks up by id is in the page', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
    const js = fs.readFileSync(path.join(__dirname, '..', '..', 'projects', 'js', 'app.js'), 'utf8');
    const made = new Set(['btn-install-now', 'cf-dms-badge', 'cf-groups-badge', 'cf-muted', 'chats-badge', 'guide-body-text', 'chat-unread-line', 'cf-pending']);
    const used = new Set([...js.matchAll(/\$\('([a-zA-Z0-9_-]+)'\)/g)].map(m => m[1]));
    expect([...used].filter(id => !ids.has(id) && !made.has(id)).sort()).toEqual([]);
});

// v3.52: the page's policy (the lock) and the code have to agree: an address the app starts using and the policy does
// not name is refused by the browser; one it no longer uses has no business being allowed.
const ROOT = path.join(__dirname, '..', '..'), read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const policyOf = (html) => {
    const raw = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1];
    return raw && Object.fromEntries(raw.split(';').map(d => d.trim().split(/\s+/)).filter(d => d[0]).map(([k, ...v]) => [k, v]));
};
const SCRIPTS = fs.readdirSync(path.join(ROOT, 'projects', 'js')).filter(f => f.endsWith('.js'));
// addresses that are only ever links (a tap leaves the app), never asked for anything by the page
const LINKS_ONLY = ['calendar.google.com', 'github.com', 'leafletjs.com', 'open-meteo.com', 'open.toronto.ca', 'outlook.live.com', 'sunmoonron.github.io', 'www.google.com', 'www.openstreetmap.org', 'www.toronto.ca'];
test('the page names every address the app talks to, and no other', () => {
    const p = policyOf(read('index.html'));
    const allowed = new Set([...p['connect-src'], ...p['img-src']].filter(x => /^\w+:\/\//.test(x)));
    const used = new Set();
    for (const f of SCRIPTS) for (const m of read('projects', 'js', f).matchAll(/['"`](https|wss):\/\/([a-z0-9.-]+\.[a-z]+)/g)) if (!LINKS_ONLY.includes(m[2])) used.add(`${m[1]}://${m[2]}`);
    expect([...used].filter(u => !allowed.has(u)).sort(), 'used by the app, not allowed by the page (index.html), or a link to list in LINKS_ONLY').toEqual([]);
    expect([...allowed].filter(a => !used.has(a)).sort(), 'allowed by the page, not used by the app').toEqual([]);
});
test('the page\'s policy runs no code from text, and stands before anything it governs', () => {
    const html = read('index.html'), p = policyOf(html);
    expect(p['default-src']).toEqual(["'none'"]);
    expect(p['script-src']).toEqual(["'self'", 'blob:']);
    for (const d of ['frame-src', 'base-uri', 'form-action']) expect(p[d], d).toEqual(["'none'"]);
    expect(html.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(html.search(/<(script|link|style)\b/));
    // nothing in the page or the app needs what the policy refuses
    expect([...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>/g)].length, 'inline scripts').toBe(0);
    expect([...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<[^>]*\son[a-z]+\s*=/g)].length, 'handler attributes').toBe(0);
    const bad = {};
    for (const f of SCRIPTS) {
        const js = read('projects', 'js', f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
        const hit = js.match(/\beval\(|new Function\(|<[a-z][^>`]*\son[a-z]+=\\?["']|href=\\?["']javascript:/);
        if (hit) bad[f] = hit[0];
    }
    expect(bad).toEqual({});
});
test('the other page at this address has a policy of its own, and no saved page in the repo carries code', () => {
    // sunmoonron.github.io is one address to a browser: whatever runs on any page of it can read what the app keeps
    const root = policyOf(fs.readFileSync(path.join(ROOT, '..', 'index.html'), 'utf8'));
    expect(root['script-src']).toEqual(["'self'"]);
    const pages = [], walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const q = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(q); } else if (/\.(html?|svg|xhtml|xml)$/i.test(e.name)) pages.push(q); });
    walk(ROOT);
    const bad = pages.filter(f => f !== path.join(ROOT, 'index.html')).filter(f => /<script\b|<iframe\b|<object\b|<embed\b|<base\b|\shttp-equiv=.?refresh|<[^>]*\son[a-z]+\s*=|javascript:/i.test(fs.readFileSync(f, 'utf8')));
    expect(bad.map(f => path.relative(ROOT, f))).toEqual([]);
    expect(pages.length).toBeGreaterThan(10);
});
