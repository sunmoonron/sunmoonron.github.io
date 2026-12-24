/**
 * The chat's core (chat/core) in Node, for the tests, configured the way the skating app configures it.
 *
 * v4.0: the specs used to load projects/js/sealed.js, which knew the app's labels and mailbox keys itself. That file
 * is frozen now (kept for tabs opened before v4.0); the live code is chat/core/seal.js, and what it seals with comes
 * from the page that hosts it. So this runs the app's own chat-host.js against the app's own config.js on a stand-in
 * page (a bare `window`) and hands the result to the core: the tests seal and open boxes with exactly what the app
 * does, and a label or a mailbox key changed in either file shows up here.
 *
 *   const S = require('./seal').seal;                the seal, as the skating app has it (set globalThis.NostrTools first)
 *   const { hostConfig, load } = require('./seal');
 *   hostConfig()                                     what chat-host.js tells the core (hostConfig({ SkateUI }): on a page that has that too)
 *   load(['seal.js'], { app: 'x' })                  core files afresh under another configuration → that SealedChat
 *   load(['seal.js'])                                … or under none at all (the generic defaults)
 *
 * v4.0 (the transport): the tests' world has a clock of its own. Every page is frozen at fixtures.js NOW_ISO, and a
 * box made here, in Node, was stamped by this machine's clock: later by weeks or months, more as the suite ages. An
 * app no longer opens a box dated more than ten minutes ahead of its own clock, so in the browser projects the boxes
 * `seal.dm` and `seal.group` hand out carry the outside time they would have in the tests' world: the same draw from
 * the two days before now, counted from that world's now. Nothing inside a box is touched (a test says `at` where
 * a message's own time matters), and the unit project, which has no page and no second clock, gets the boxes as the
 * core makes them.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const CORE = path.join(ROOT, 'chat', 'core');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
/**
 * Where the core looks for SealedChat: the page's window, as each core file decides for itself. In Node that is
 * globalThis, unless a spec that ran earlier in this process stood up a `window` of its own (unit/alerts.spec.js does,
 * to load alerts.js): the core then takes that one for the page, so the configuration has to be put there too. (Left on
 * globalThis it was not found, and the seal sealed under its generic names: nine tests of a full run failed that way.)
 */
const page = () => (typeof window !== 'undefined' ? window : globalThis);

/**
 * What the skating app tells the core: chat-host.js, run on a page that has only the app's configuration and its saved
 * sessions module. `more`: more of the app for that page to have (say { SkateUI: { toast, updateTitle } }, to hear what
 * the chat shows).
 */
function hostConfig(more = {}) {
    const standIn = { window: { ...more } };
    vm.createContext(standIn);
    for (const f of ['config.js', 'favorites.js', 'chat-host.js']) vm.runInContext(read('skate', 'projects', 'js', f), standIn, { filename: f });
    return standIn.window.SealedChat.config;
}

/**
 * Core files loaded afresh, in the order given, into a SealedChat of their own: under `config`, or under none when it
 * is left out. What the rest of this process has (the configured core, any name a part is also known by) is put back
 * before this returns. → that SealedChat ({ seal, pool, guard, engine, configure, … } as far as loaded)
 */
function load(files, config) {
    const G = page();
    const had = Object.prototype.hasOwnProperty.call(G, 'SealedChat'), kept = G.SealedChat;
    const names = Object.values((config && config.globals) || {}).filter(n => typeof n === 'string' && n);
    const aliases = names.map(n => [n, Object.prototype.hasOwnProperty.call(G, n), G[n]]);
    const paths = files.map(f => require.resolve(path.join(CORE, f)));
    const cached = paths.map(p => require.cache[p]);
    try {
        paths.forEach(p => { delete require.cache[p]; });
        if (config === undefined) delete G.SealedChat; else G.SealedChat = { config };
        paths.forEach(p => require(p));
        return G.SealedChat;
    } finally {
        paths.forEach((p, i) => { if (cached[i]) require.cache[p] = cached[i]; else delete require.cache[p]; });
        if (had) G.SealedChat = kept; else delete G.SealedChat;
        aliases.forEach(([n, was, v]) => { if (was) G[n] = v; else delete G[n]; });
    }
}

// The core this process shares, set up once: the host's configuration first, as on the page.
const NS = (page().SealedChat = page().SealedChat || {});
if (!NS.config) { const config = hostConfig(); if (typeof NS.configure === 'function') NS.configure(config); else NS.config = config; }
const core = require(path.join(CORE, 'seal.js'));

/** How far this machine's clock is ahead of the tests' world, in seconds; 0 in the unit project (and if it is not ahead). */
function ahead() {
    try { if (require('@playwright/test').test.info().project.name === 'unit') return 0; } catch { /* a box made while a spec file is being read: for a page, then */ }
    const off = Math.floor(Date.now() / 1000) - Math.floor(new Date(require('./fixtures').NOW_ISO).getTime() / 1000);
    return off > 0 ? off : 0;
}
const inWorldTime = (pack) => {
    const off = ahead();
    if (off) for (const x of pack.wraps) x.tpl = { ...x.tpl, created_at: x.tpl.created_at - off };
    return pack;
};
const seal = new Proxy(core, { get: (t, k) => (k === 'dm' || k === 'group' ? (...args) => inWorldTime(t[k](...args)) : t[k]) });

module.exports = { seal, hostConfig, load, ROOT, CORE };
