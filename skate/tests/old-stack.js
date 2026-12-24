/**
 * The chat engine exactly as v3.56 shipped it, running in a bare page: for the tests that prove a newer app still
 * talks to one that has not updated (chat-compat.spec.js).
 *
 * The files are the frozen copies kept in skate/projects/js (nostr-core.js, sealed.js, moderation.js, chat-v2.js),
 * loaded in the order the v3.56 app loaded them. Around them stand small stand-ins for the parts of that app the
 * engine reached for (its config, settings, toasts and the saved-sessions hash): written out here, not taken from
 * the live files, so that this page keeps behaving like v3.56 whatever the app becomes.
 *
 * Nothing here is a page in the repo: the test answers the page's address itself.
 */
const { NOW_ISO } = require('./fixtures');

const hex = (b) => Buffer.from(b).toString('hex');

/** The stand-ins, as the text of a script. `opts`: { settings: {...}, dev: pubkey } */
function standIns(opts = {}) {
    const settings = { dmsAllowed: true, notifyDesktop: false, remoteModeration: true, ...(opts.settings || {}) };
    return `
window.__toasts = [];
window.SkateConfig = {
    siteUrl: location.origin + '/skate/',
    devPubkey: ${JSON.stringify(opts.dev || '')},
    sealed: { legacyUntil: '2027-02-01T00:00:00-05:00' },
    identity: { adjectives: ['Swift', 'Gliding', 'Frozen'], nouns: ['Skater', 'Penguin', 'Blade'] },
    // the five rooms of v3.56, passphrases included: a room IS its passphrase
    rooms: {
        leisure: { name: 'Leisure Skating', passphrase: 'toronto-leisure-skate-public-2025', emoji: '⛸️', desc: 'Casual skating & fun', autoJoin: true },
        shinny:  { name: 'Shinny Hockey',   passphrase: 'toronto-shinny-hockey-public-2025', emoji: '🏒', desc: 'Drop-in hockey games', autoJoin: true },
        figure:  { name: 'Figure Skating',  passphrase: 'toronto-figure-skate-public-2025', emoji: '⛸️', desc: 'Spins, jumps & grace', autoJoin: true },
        general: { name: 'General Chat',    passphrase: 'toronto-skating-general-public-2025', emoji: '💬', desc: 'Help, tips & chill', autoJoin: true, defaultActive: true },
        newbies: { name: 'New Skaters',     passphrase: 'toronto-new-skaters-public-2026', emoji: '🐣', desc: 'First laps, zero judgement', autoJoin: true }
    },
    sourceInfo: { city: { city: 'Toronto' } }
};
window.SkateSettings = (() => {
    const s = ${JSON.stringify(settings)};
    return { get: (k) => s[k], set: (k, v) => { s[k] = v; }, note: (k, v) => { s[k] = v; }, onChange() {}, formatWhen: (t) => String(t), formatTime: (t) => String(t), formatClock: (t) => String(t) };
})();
window.SkateUI = { toast: (m, t) => { window.__toasts.push([String(m), t || 'info']); }, updateTitle() {} };
// favorites.js of v3.56: the hash every group id is made with, and a session's id
window.SkateFavorites = (() => {
    function hashSync(str) {
        let hash = 0x811c9dc5;
        for (let i = 0; i < str.length; i++) { hash ^= str.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
        let result = '';
        for (let round = 0; round < 4; round++) {
            hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
            hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
            hash ^= hash >>> 16;
            result += (hash >>> 0).toString(16).padStart(8, '0');
        }
        return result;
    }
    const getId = (p) => hashSync((p.Activity || '') + '|' + (p.LocationName || '') + '|' + (p['Start Date Time'] || p['Start Date'] || '') + '|' + (p['Start Time'] || '')).slice(0, 16);
    return { hashSync, getId, load() {}, save() {}, count: () => 0, has: () => false };
})();
window.PROFANITY_LIST = ['badword'];
`;
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>v3.56 chat engine</title></head><body>
<script src="/skate/__old__/stand-ins.js"></script>
<script src="/assets/js/nostr.bundle.js"></script>
<script src="/skate/projects/js/moderation.js"></script>
<script src="/skate/projects/js/nostr-core.js"></script>
<script src="/skate/projects/js/sealed.js"></script>
<script src="/skate/projects/js/chat-v2.js"></script>
<script src="/skate/__old__/boot.js"></script>
</body></html>`;
const BOOT = `window.__boot = SkateChat.init().then(() => { window.__ready = true; }, (e) => { window.__failed = String(e && e.message || e); });`;

/**
 * A device running the v3.56 engine: its own browser context on the relay world `w`, the person's chat key, the
 * clock where the app's tests keep it. → { context, page, errors }
 * In the page: SkateChat, SkateNostr, SkateSeal, SkateMod as v3.56 had them.
 */
async function oldDevice(browser, w, who, opts = {}) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/net::ERR_|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
    await context.route('https://vector.profanity.dev/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"isProfanity":false,"score":0}' }));
    await context.route('https://www.purgomalum.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: 'false' }));
    await context.route('**/skate/__old__', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: PAGE }));
    await context.route('**/skate/__old__/stand-ins.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: standIns(opts) }));
    await context.route('**/skate/__old__/boot.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: BOOT }));
    await w.attach(context, `${who.name} (v3.56)`);
    await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
    await page.clock.setFixedTime(new Date(opts.at || NOW_ISO));
    await page.goto('/skate/__old__');
    await page.waitForFunction(() => window.__ready || window.__failed, null, { timeout: 25000 });
    const failed = await page.evaluate(() => window.__failed || null);
    if (failed) throw new Error(`the v3.56 engine did not start: ${failed}`);
    await page.waitForFunction(() => SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
    return { context, page, errors, old: true };
}

module.exports = { oldDevice, standIns };
