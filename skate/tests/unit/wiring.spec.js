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
// v4.0: the chat's own sheet too (chat/ui/chat.css, and whatever else comes to stand under chat/).
const CHAT = path.join(__dirname, '..', '..', '..', 'chat');
const under = (dir, ext) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? under(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : [])) : []);
test('every stylesheet opens and closes its braces evenly', () => {
    const dir = path.join(__dirname, '..', '..', 'assets', 'css');
    const bad = {};
    const sheets = fs.readdirSync(dir).filter(f => f.endsWith('.css')).map(f => path.join(dir, f)).concat(under(CHAT, '.css'));
    expect(sheets.map(f => path.basename(f))).toEqual(expect.arrayContaining(['style.css', 'style-additions.css', 'style-v3.css', 'chat.css']));
    sheets.forEach(file => {
        const css = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        let depth = 0, stray = 0;
        for (const ch of css) {
            if (ch === '{') depth++;
            else if (ch === '}') { if (depth === 0) stray++; else depth--; }
        }
        if (depth || stray) bad[path.basename(file)] = { unclosed: depth, stray };
    });
    expect(bad).toEqual({});
});
// The page and the app must agree on names: an element the app looks up by id has to be in index.html
// (ids the app creates itself as it goes are listed here).
const idsIn = (text) => new Set([...text.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
const lookedUp = (js) => new Set([...js.matchAll(/\$\('([a-zA-Z0-9_-]+)'\)/g)].map(m => m[1]));
test('every element the app looks up by id is in the page', () => {
    const ids = idsIn(fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8'));
    const js = fs.readFileSync(path.join(__dirname, '..', '..', 'projects', 'js', 'app.js'), 'utf8');
    const made = new Set(['btn-install-now', 'chats-badge', 'guide-body-text']);
    expect([...lookedUp(js)].filter(id => !ids.has(id) && !made.has(id)).sort()).toEqual([]);
});
// v4.0: the chat's interface left the page and app.js for chat/ui/view.js, markup and code together. The same agreement,
// kept inside that one file: what it looks up by id is in the markup it carries (its panel, its sheets, the lines it
// writes as it goes), or is a chip its kit makes from the host's list (config.js chatFilters). It borrows nothing from
// the page: its menus are its own kit's (#sc-popover), not the page's one #popover. And app.js looks up nothing of the
// chat's any more.
test('every element the chat looks up by id is in its own markup; the app looks up none of them', () => {
    const view = fs.readFileSync(path.join(CHAT, 'ui', 'view.js'), 'utf8');
    const own = idsIn(view);
    const chipIds = new Set(CFG.chatFilters.flatMap(f => [f.chipId, f.badgeId]).filter(Boolean));
    const page = idsIn(fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8'));
    const used = lookedUp(view);
    expect(used.size).toBeGreaterThan(60);
    expect([...used].filter(id => !own.has(id) && !chipIds.has(id)).sort()).toEqual([]);
    expect(used.has('popover'), 'the page\'s own menu is not the chat\'s').toBe(false);
    for (const id of ['chats-list-mode', 'chats-convo-mode', 'chat-messages', 'chat-input', 'discover-modal', 'invite-pick-modal', 'poll-modal', 'invite-modal', 'linkwarn-modal', 'share-modal']) expect(own.has(id), id).toBe(true);
    // nothing of it is left in the page, and app.js reaches for none of it by id (it asks the view)
    expect([...own].filter(id => page.has(id)).sort()).toEqual([]);
    const app = lookedUp(fs.readFileSync(path.join(__dirname, '..', '..', 'projects', 'js', 'app.js'), 'utf8'));
    expect([...app].filter(id => own.has(id) || chipIds.has(id)).sort()).toEqual([]);
});
// v4.0: the view is handed everything it uses (the engine, the page's helpers, the settings, the stickers, the cards of
// the app's own message types): outside its comments it names nothing of the skating app, so another page can mount it.
test('the chat view reaches for no global of the skating app', () => {
    const js = fs.readFileSync(path.join(CHAT, 'ui', 'view.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    expect(js.length).toBeGreaterThan(50000);
    expect(js.match(/\bSkate\w*|\bCFG\b/g) || []).toEqual([]);
    expect([...new Set(js.match(/\bwindow\.\w+/g) || [])].sort()).toEqual(['window.innerWidth']);
});
// v4.0: the chat draws its own layers. Its view takes the component's own kit (never one a host hands in), asks nothing
// in the browser's own boxes (confirm, prompt and alert stop the page, cannot be styled, and some in-app browsers never
// show them), and the skating app hands over none of its own helpers any more.
test('the chat asks in its own sheets and draws with its own kit; the skating app hands it no helpers', () => {
    const code = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    const view = code(path.join(CHAT, 'ui', 'view.js')), kit = code(path.join(CHAT, 'ui', 'kit.js'));
    for (const [name, js] of [['view.js', view], ['kit.js', kit]]) expect(js.match(/(?<![.\w])(?<!function\s+)(confirm|prompt|alert)\(/g) || [], name).toEqual([]);
    expect(view).toContain('root.SealedChat.kit');
    expect(view).not.toMatch(/options\.kit|options\.shrink|placeModal/);
    expect(view.match(/kit\.confirm\(/g).length).toBeGreaterThanOrEqual(8);
    const app = code(path.join(__dirname, '..', '..', 'projects', 'js', 'app.js'));
    const options = app.slice(app.indexOf('function chatOptions()'), app.indexOf('function mountChat()'));
    expect(options.length).toBeGreaterThan(500);
    expect(options).not.toMatch(/\bkit\s*:|\bshrink\s*:|placeModal/);
    expect(options).toMatch(/\btoast\s*:/);
    expect(app).toMatch(/chatView\.hasOpenLayer\(\)/);
});
// v4.0: the chat's sheet stands alone and leaks nowhere. Every rule starts at .sc-root (the element the chat is mounted
// in, and the kit's layer) or at #sc-layer; a colour is a --sc-* token, and a host's own variable is named only as a
// token's first choice; nothing is said about the page around it (no body, no html, no :root).
test('the chat\'s sheet: every rule under .sc-root or #sc-layer, every colour a token, nothing about the page around it', () => {
    const css = fs.readFileSync(path.join(CHAT, 'ui', 'chat.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const outside = [], stack = [];
    let from = 0, rules = 0;
    for (let i = 0; i < css.length; i++) {
        const ch = css[i];
        if (ch === ';') { from = i + 1; continue; }
        if (ch === '}') { stack.pop(); from = i + 1; continue; }
        if (ch !== '{') continue;
        const head = css.slice(from, i).trim();
        from = i + 1;
        if (head.startsWith('@')) { stack.push(head.split(/\s/)[0]); continue; }
        stack.push('rule');
        if (stack.includes('@keyframes')) continue;               // (the steps of a movement: 0%, 100%)
        rules++;
        let depth = 0, part = '';
        const parts = [];
        for (const c of head) { if (c === '(') depth++; if (c === ')') depth--; if (c === ',' && !depth) { parts.push(part); part = ''; } else part += c; }
        parts.push(part);
        for (const sel of parts.map(x => x.trim())) if (!/^(:where\()?(\.sc-root|#sc-layer|\.sc-embed)(?![\w-])/.test(sel)) outside.push(sel);   // (.sc-embed, v4.1: the chat's own element while its files are still coming)
    }
    expect(rules).toBeGreaterThan(250);
    expect(outside).toEqual([]);
    expect(css.match(/(^|[\s,{}])(body|html|:root)\b[^{};]*\{/g) || []).toEqual([]);
    // a host's variable only as a token's first choice (--sc-x: var(--its-own, the design's value))
    const used = css.replace(/--sc-[\w-]+\s*:[^;{}]+;/g, '');
    expect(used.match(/var\(--(?!sc-)[\w-]+/g) || []).toEqual([]);
    expect((css.match(/--sc-[\w-]+\s*:\s*var\(--(?!sc-)[\w-]+\s*,/g) || []).length).toBeGreaterThanOrEqual(20);
    // and no colour is written where it is used: a rule names a token, the tokens hold the colours
    const literal = [];
    for (const body of css.matchAll(/\{([^{}]*)\}/g)) for (const d of body[1].split(';')) {
        const at = d.indexOf(':'), prop = d.slice(0, at).trim(), value = d.slice(at + 1);
        if (at > 0 && !prop.startsWith('--sc-') && /#[0-9a-f]{3,8}\b|rgba?\(/i.test(value)) literal.push(d.trim());
    }
    expect(literal).toEqual([]);
    // both themes and the text size hang on the root
    expect(css).toMatch(/\.sc-root\[data-sc-theme="dark"\]\s*\{/);
    expect(css).toMatch(/\.sc-root\[data-sc-text="xl"\]\s*\{[^}]*--sc-scale:\s*1\.36/);
});

// v3.52: the page's policy (the lock) and the code have to agree: an address the app starts using and the policy does
// not name is refused by the browser; one it no longer uses has no business being allowed.
const ROOT = path.join(__dirname, '..', '..'), read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const policyOf = (html) => {
    const raw = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1];
    return raw && Object.fromEntries(raw.split(';').map(d => d.trim().split(/\s+/)).filter(d => d[0]).map(([k, ...v]) => [k, v]));
};
// every script of the app: the folder beside the page, and (v4.0) what stands under chat/ at the top of the site
const SCRIPTS = fs.readdirSync(path.join(ROOT, 'projects', 'js')).filter(f => f.endsWith('.js')).map(f => path.join(ROOT, 'projects', 'js', f)).concat(under(CHAT, '.js'));
const nameOf = (file) => path.relative(path.join(ROOT, '..'), file);
// (the chat as it was before v4.0, kept to the letter for tabs opened then, and gone after January: no page of now loads it)
const FROZEN = ['chat-v2.js', 'sealed.js', 'nostr-core.js', 'moderation.js', 'pow-worker.js'].map(f => path.join(ROOT, 'projects', 'js', f));
// addresses that are only ever links (a tap leaves the app), never asked for anything by the page
const LINKS_ONLY = ['calendar.google.com', 'github.com', 'leafletjs.com', 'open-meteo.com', 'open.toronto.ca', 'outlook.live.com', 'sunmoonron.github.io', 'www.google.com', 'www.openstreetmap.org', 'www.toronto.ca'];
test('the page names every address the app talks to, and no other', () => {
    const p = policyOf(read('index.html'));
    const allowed = new Set([...p['connect-src'], ...p['img-src']].filter(x => /^\w+:\/\//.test(x)));
    const used = new Set();
    expect(SCRIPTS.map(nameOf)).toEqual(expect.arrayContaining(['skate/projects/js/app.js', 'chat/ui/view.js']));
    for (const f of SCRIPTS) if (!FROZEN.includes(f)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/['"`](https|wss):\/\/([a-z0-9.-]+\.[a-z]+)/g)) if (!LINKS_ONLY.includes(m[2])) used.add(`${m[1]}://${m[2]}`);
    expect([...used].filter(u => !allowed.has(u)).sort(), 'used by the app, not allowed by the page (index.html), or a link to list in LINKS_ONLY').toEqual([]);
    expect([...allowed].filter(a => !used.has(a)).sort(), 'allowed by the page, not used by the app').toEqual([]);
});
test('the chat\'s demo page (v4.1) is locked like the app beside it: script files of this site only, the relays the chat has by itself and no other address, no code in the markup', () => {
    const html = fs.readFileSync(path.join(CHAT, 'demo.html'), 'utf8'), p = policyOf(html);
    const relays = /PUBLIC_RELAYS = \[([^\]]+)\]/.exec(fs.readFileSync(path.join(CHAT, 'core', 'pool.js'), 'utf8'))[1].match(/wss:\/\/[^']+/g);
    expect([p['default-src'], p['script-src'], p['worker-src'], p['base-uri'], p['form-action']]).toEqual([["'none'"], ["'self'"], ["'self'"], ["'none'"], ["'none'"]]);
    expect(p['connect-src']).toEqual(relays);
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.search(/<style|<script|<link/));
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scripts.map(m => [m[1].trim(), m[2].trim()])).toEqual([['src="../skate/projects/js/profanity-list.js"', ''], ['src="sealed-chat.js"', ''], ['src="demo.js"', '']]);
    expect(/\son[a-z]+\s*=/i.test(html.replace(/<!--[\s\S]*?-->/g, ''))).toBe(false);
    // the files the one file loads are the ones that are there
    const loader = fs.readFileSync(path.join(CHAT, 'sealed-chat.js'), 'utf8'), named = [...loader.matchAll(/'((?:core|ui)\/[\w-]+\.(?:js|css))'/g)].map(m => m[1]);
    expect(named.filter(f => !fs.existsSync(path.join(CHAT, f)))).toEqual([]);
    expect(under(CHAT, '.js').map(f => path.relative(CHAT, f)).filter(f => /^(core|ui)\//.test(f) && !named.includes(f)).sort()).toEqual(['core/pow-worker.js']);   // (the miner starts it)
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
        const js = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
        const hit = js.match(/\beval\(|new Function\(|<[a-z][^>`]*\son[a-z]+=\\?["']|href=\\?["']javascript:/);
        if (hit) bad[nameOf(f)] = hit[0];
    }
    expect(bad).toEqual({});
});
test('the other page at this address has a policy of its own, and no saved page in the repo carries code', () => {
    // sunmoonron.github.io is one address to a browser: whatever runs on any page of it can read what the app keeps
    const root = policyOf(fs.readFileSync(path.join(ROOT, '..', 'index.html'), 'utf8'));
    expect(root['script-src']).toEqual(["'self'"]);
    // v4.0: the chat's folder has a page that runs nothing: without one GitHub Pages makes its own out of README.md, which loads a script from another site
    const chatPage = fs.readFileSync(path.join(ROOT, '..', 'chat', 'index.html'), 'utf8'), locked = policyOf(chatPage);
    expect([locked['default-src'], locked['script-src'], /<script|\son[a-z]+\s*=/i.test(chatPage)]).toEqual([["'none'"], undefined, false]);
    const pages = [], walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const q = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(q); } else if (/\.(html?|svg|xhtml|xml)$/i.test(e.name)) pages.push(q); });
    walk(ROOT);
    const bad = pages.filter(f => f !== path.join(ROOT, 'index.html')).filter(f => /<script\b|<iframe\b|<object\b|<embed\b|<base\b|\shttp-equiv=.?refresh|<[^>]*\son[a-z]+\s*=|javascript:/i.test(fs.readFileSync(f, 'utf8')));
    expect(bad.map(f => path.relative(ROOT, f))).toEqual([]);
    expect(pages.length).toBeGreaterThan(10);
});
