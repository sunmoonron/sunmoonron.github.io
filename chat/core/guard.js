/**
 * SealedChat.guard: message moderation + proof-of-work anti-spam.
 * (v4.0: was skate/projects/js/moderation.js, SkateMod. What is the app's own comes from the host:
 *    config.words     { list: () => [words] (the local list, asked for when first needed),
 *                       allow: [words] (v4.0: entries of that list that are ordinary words where this app is used, a
 *                       surname or a street: they are neither refused nor starred; the default is none),
 *                       remote: ['profanity.dev'] (which outside filters may be asked, in that order;
 *                       the default is none: nothing typed leaves the device unless the host says so) }
 *    config.pow       { chat, comment, vote, guide }: the bits of work for each kind of event (the tiers below)
 *    config.powWorker the address the miner is started from (the default: pow-worker.js beside this file). A page whose
 *                     service worker does not answer for this folder names a file inside its own that loads the
 *                     miner and is nothing else, importScripts('…/pow-worker.js?v=1'): some browsers (Chrome) give a
 *                     worker the service worker of the worker's own address, not its page's, and a miner started from
 *                     outside that scope is fetched from the network every time. (The skating app: chat-miner.js)
 *    config.lib       the address of the NostrTools file the page loaded, for the miner to load the same one
 *    config.globals.guard   a name this part is also known by on the page (the skating app: 'SkateMod'))
 *
 * Profanity: two layers, cheapest first.
 *   1. Local word-boundary check against the host's word list — instant hard block.
 *      (Word-boundary + leetspeak normalization fixes the old substring bug
 *      where innocent words like "class" or "assignment" got flagged.)
 *   2. profanity.dev  — free, open-source, POST JSON  (2.5s budget), and only if the host allows it
 *   The remote layer is best-effort: offline/API-down never blocks chatting.
 *
 * Spam: NIP-13 proof-of-work. Every publishable event must burn CPU:
 *   chat 8 bits (imperceptible), comments 12, votes 16 (~0.5-2s),
 *   guides 20 (~2-8s). A brand farming 9999 upvotes now pays 9999x that
 *   cost per throwaway key — and low-PoW events are simply not counted.
 * Mining runs in a Web Worker so the UI never freezes; falls back to a
 * chunked main-thread miner if workers are unavailable.
 * v4.0: and to the page when the worker is there but does not answer: a message's work is watched (see mine()).
 */
(function (root) {
    'use strict';

    const NS = (root.SealedChat = root.SealedChat || {});
    // Where this file came from, read as it loads (it cannot be asked later): the miner's file sits beside it.
    const HERE = (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) || '';
    const NT = () => root.NostrTools || globalThis.NostrTools;
    // v4.0: from the host (setup(), at the end of this file)
    let cfg = {}, POW = { chat: 8, comment: 12, vote: 16, guide: 20 };
    /** A value the host gave, or the answer of a function it gave (asked now: it may depend on the page as it is). */
    const ask = (v) => (typeof v === 'function' ? v() : v);
    const LEET = { '@': 'a', '$': 's', '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '!': 'i', '+': 't' };

    // ---------- Local profanity ----------
    // v4.0: three things were wrong here.
    //   - Digits and signs were read as letters everywhere, so a number was a word: "455" read as a listed one, and
    //     "Meet at 455 King" would not send, to a friend in a private message either. They are read as letters now only
    //     inside a word that already holds a letter ("sh1t", "b4d"): a number by itself is a number.
    //   - The list holds words that are ordinary where an app is used: a surname, a street. The host names those
    //     (config.words.allow) and they are left out of what is looked for, so they are neither refused nor starred.
    //     The list itself is the host's and stays as it is; a longer entry that contains an allowed word still counts.
    //   - clean() compiled the whole list into a new pattern for every message that came in. The pattern is made once
    //     and kept (one, for looking and for starring), until the host or its list changes (resetLocal).
    let local = null;                                         // null: not made yet · false: no list · { re, bare }
    // A run of letters, digits and the signs letters are written with, and whether a letter is among them
    const RUN = /[\p{L}0-9@$!+]+/gu, LETTER = /\p{L}/u;
    const SIGNS = /[@$013457!+]/g;
    const leet = (w) => w.replace(SIGNS, c => LEET[c] || c);
    /** A list entry with its digits and signs read as letters (the list spells some of its words that way). */
    const normalizeWord = (w) => leet(w.toLowerCase());
    function buildLocal() {
        if (local !== null) return local;
        let list = [];
        try { list = ask(cfg.words && cfg.words.list) || []; } catch { /* no list this time */ }
        if (!Array.isArray(list) || !list.length) { local = false; return local; }
        const allow = new Set((cfg.words && Array.isArray(cfg.words.allow) ? cfg.words.allow : []).filter(w => typeof w === 'string' && w).map(w => w.toLowerCase()));
        const variants = new Set(), bare = new Set();
        list.filter(w => typeof w === 'string' && w.length > 2).forEach(w => {
            const low = w.toLowerCase(), read = normalizeWord(w);
            if (allow.has(low) || allow.has(read)) return;
            variants.add(low);
            variants.add(read);                               // "2 girls 1 cup" also indexed as "2 girls i cup"
            if (!LETTER.test(low)) bare.add(low);             // an entry made of signs alone ("@$$") is still read as its letters
        });
        if (!variants.size) { local = false; return local; }
        const escaped = [...variants].map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        // One compiled pattern with word boundaries, for looking (search) and for starring (replace)
        local = { re: new RegExp(`\\b(?:${escaped.join('|')})\\b`, 'gi'), bare };
        return local;
    }

    /** Text in small letters, with digits and signs read as letters inside a word that holds a letter (or is, as it stands, an entry of the list). */
    function normalize(text, bare) {
        return text.toLowerCase().replace(RUN, (w) => (LETTER.test(w) || (bare && bare.has(w)) ? leet(w) : w));
    }

    function checkLocal(text) {
        const l = buildLocal();
        if (!l || !text) return false;
        const low = String(text).toLowerCase();
        return low.search(l.re) !== -1 || normalize(low, l.bare).search(l.re) !== -1;
    }

    // ---------- Remote profanity (best-effort) ----------
    function withTimeout(promise, ms) {
        return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
    }

    async function checkProfanityDev(text) {
        const res = await withTimeout(fetch('https://vector.profanity.dev', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            referrerPolicy: 'no-referrer', credentials: 'omit',      // (v4.3: it is told the words, and nothing about the page or the browser)
            body: JSON.stringify({ message: text })
        }), 2500);
        if (!res.ok) throw new Error('bad status');
        const data = await res.json();
        return !!data.isProfanity;
    }

    /**
     * v4.3: what an outside filter is shown: the words, with nobody's name in them. names: the names known in this
     * conversation (one of two words is caught whole); any other "@word" goes the same way.
     */
    function unnamed(text, names) {
        let out = String(text);
        for (const n of [...new Set(names || [])].filter(n => typeof n === 'string' && n.trim().length > 1).sort((a, b) => b.length - a.length).slice(0, 500)) {
            if (!out.includes('@')) break;
            out = out.replace(new RegExp(`@${n.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'giu'), '@someone');
        }
        return out.replace(/@(?!someone(?![\p{L}\p{N}_]))[\p{L}\p{N}_][\p{L}\p{N}_.-]*/gu, '@someone');
    }

    /**
     * Full check. Returns { ok, reason }.
     * Local hit: blocked immediately. The outside filters the host allows are asked next;
     * if none can be reached we allow (the local list remains the floor).
     *
     * opts.remote=false skips the third-party APIs entirely: used for DMs
     * and private groups so private plaintext never leaves the device.
     * opts.names (v4.3): the people of the conversation: their names never leave either (unnamed).
     */
    // v4.0: the outside filters this file knows how to ask; the host names the ones it allows (config.words.remote)
    // (v4.3: there was a second one, PurgoMalum, asked when the first did not answer. It takes the words in the address
    // it is called at, which every proxy and log on the way writes down: gone.)
    const REMOTE = { 'profanity.dev': checkProfanityDev };
    async function check(text, opts = {}) {
        const remote = opts.remote !== false;
        if (!text || !text.trim()) return { ok: false, reason: 'empty' };
        if (checkLocal(text)) return { ok: false, reason: 'local' };
        if (!remote) return { ok: true };
        // the first one that answers decides; one that cannot be reached hands over to the next
        const names = cfg.words && Array.isArray(cfg.words.remote) ? cfg.words.remote : [];
        for (const name of names) {
            if (!Object.prototype.hasOwnProperty.call(REMOTE, name)) continue;
            try {
                if (await REMOTE[name](unnamed(text, opts.names))) return { ok: false, reason: name };
                return { ok: true };
            } catch { /* fall through */ }
        }
        return { ok: true };   // (none allowed, or none reachable: allow)
    }

    /** Star out anything the local list catches (for displaying others' messages). */
    const stars = (m) => '*'.repeat(m.length);
    function clean(text) {
        const l = buildLocal();
        if (!l || !text) return text;
        return text.replace(l.re, stars);                     // (v4.0: the one pattern, kept: see buildLocal)
    }

    // ---------- Proof of work (NIP-13) ----------
    /** Leading zero bits of a hex event id. */
    function getPow(hexId) {
        let bits = 0;
        for (let i = 0; i < hexId.length; i++) {
            const nibble = parseInt(hexId[i], 16);
            if (nibble === 0) { bits += 4; continue; }
            bits += Math.clz32(nibble) - 28;
            break;
        }
        return bits;
    }

    function eventPow(event) {
        // Only count PoW the author committed to (NIP-13 nonce tag target)
        const nonceTag = (event.tags || []).find(t => t[0] === 'nonce');
        const claimed = nonceTag ? parseInt(nonceTag[2] || '0', 10) : 0;
        return Math.min(getPow(event.id), claimed || getPow(event.id));
    }

    let worker = null;
    const waiting = new Map();                                // job → { event, bits, resolve, reject, watch }, while the worker has it
    /** The same work on the main thread (a small stall, still correct). */
    const here = (j) => { clearTimeout(j.watch); try { j.resolve(minePreserve(j.event, j.bits)); } catch (err) { j.reject(err); } };
    // v4.0: the watchdog. A worker that fails says so (its error event, below) and its jobs are done on the page. One
    // that says nothing at all had no limit: every message after it sat on "sending" until the page was reloaded.
    // So a message's work is given a time: 2 s for the few hundred tries of a box (they take a blink), twice that for
    // each bit a relay asks on top (MOST bits at the most, see the engine's signAndSendWith). When it runs out, that
    // job and every other small one the worker holds are done here, and so are the next ones, until the worker is
    // heard from again (it may only have been slow to load). Longer work (a guide, listing a group: minutes, honestly)
    // is not watched and stays with the worker: done on the page it would freeze it.
    const MOST = 16, WATCH_MS = 2000;
    // (a box's usual bits: the host's, and never fewer than 8 for this purpose: a host that asks no work of a message
    // at all must not have a relay's 8 bits waited on for minutes)
    const watchMs = (bits) => (bits > MOST ? 0 : WATCH_MS * 2 ** Math.max(0, bits - Math.max(POW.chat, 8)));
    let silent = false;                                       // the worker left a watched job unanswered, and has said nothing since
    function takeBack() {
        silent = true;
        for (const [job, j] of [...waiting]) if (j.bits <= MOST) { waiting.delete(job); here(j); }
    }
    /**
     * v4.0: the miner's address, whatever page this runs on: the host's (config.powWorker, read from the page's own
     * address as a path always was), else pow-worker.js beside this file. It was a path from the page's own folder,
     * which only the skating app's page could use. The page's NostrTools file goes along (config.lib, ?lib=…) when it
     * is of this site, so the miner loads the very same one.
     */
    function workerUrl() {
        const base = (typeof document !== 'undefined' && document.baseURI) || undefined;
        const given = ask(cfg.powWorker);
        if (!given && !HERE) throw new Error('no address for the miner');
        const u = given ? new URL(given, base) : new URL('pow-worker.js?v=1', HERE);
        try {
            const lib = ask(cfg.lib);
            if (lib) { const l = new URL(lib, base); if (l.origin === u.origin) u.searchParams.set('lib', l.href); }
        } catch { /* no address to hand on: the miner loads its own default */ }
        return u.href;
    }
    function getWorker() {
        if (worker !== null) return worker;
        try {
            worker = new Worker(workerUrl());   // v3.52: a file of the site (it was built from a string)
            worker.addEventListener('message', (e) => {
                silent = false;                               // v4.0: whatever it says, it is alive (an answer to a job taken back says that much)
                const j = e.data && waiting.get(e.data.job);
                if (!j) return;
                waiting.delete(e.data.job);
                clearTimeout(j.watch);
                e.data.ok ? j.resolve(e.data.event) : j.reject(new Error(e.data.error));
            });
            // v3.52: a worker that cannot start (or breaks) answers nothing, and everything being sent waited for it for
            // good: what it was given is done here instead, and so is all that follows
            worker.addEventListener('error', () => {
                worker = false;
                const jobs = [...waiting.values()];
                waiting.clear();
                jobs.forEach(here);
            });
        } catch { worker = false; }
        return worker;
    }

    /** Same preserve-created_at mining on the main thread (worker fallback). */
    function minePreserve(evt, bits) {
        const e = { ...evt, tags: evt.tags.map(t => t.slice()) };
        const tag = ['nonce', '0', String(bits)];
        e.tags.push(tag);
        let count = 0;
        while (true) {
            tag[1] = String(++count);
            e.id = NT().getEventHash(e);
            if (getPow(e.id) >= bits) return e;
        }
    }

    /**
     * Mine PoW into an unsigned event template. Resolves the mined template
     * (with nonce tag) ready for finalizeEvent(). Uses a worker when possible.
     * Guarantees the template's created_at is preserved verbatim.
     */
    // v3.43: every job carries a number and only its own answer settles it. Before, two
    // jobs in flight at once (a presence ping and a message, say) BOTH took the first
    // answer: the second sender then signed and sent the first one's event instead of its own.
    let jobSeq = 0;
    function mine(unsignedEvent, bits) {
        return new Promise((resolve, reject) => {
            const w = getWorker(), j = { event: unsignedEvent, bits, resolve, reject, watch: null };
            // v3.54: the worker does one job at a time, and the work of a guide or of listing a public group takes it many
            // seconds: everything said meanwhile waited behind it on "sending". A message's own work is a few hundred
            // tries (a blink), so with a long job ahead of it, it is done here.
            const behind = bits <= POW.chat && [...waiting.values()].some(x => x.bits > POW.chat);
            if (!w || behind || (silent && bits <= MOST)) { here(j); return; }
            const job = ++jobSeq;
            waiting.set(job, j);
            w.postMessage({ job, event: unsignedEvent, bits });
            // v4.0: … and it is watched (above)
            const ms = watchMs(bits);
            if (ms) j.watch = setTimeout(() => { if (waiting.get(job) === j) takeBack(); }, ms);
        });
    }

    /**
     * Rebuild the local regex on next use. Needed because the profanity
     * list is lazily injected (only when community sections boot) — if a
     * check ran before the list arrived, the pattern latched to `false`
     * and would silently stay disabled for the whole session.
     */
    function resetLocal() { local = null; }

    // MOST (v4.0): the most bits of work a message is ever given, whatever a relay asks
    const api = { check, checkLocal, clean, unnamed, POW, MOST, mine, minePreserve, eventPow, resetLocal };

    /**
     * v4.0: read the host's configuration: as this file loads (the host sets SealedChat.config first), and again if the
     * host hands one in afterwards (SealedChat.configure: a page whose host file arrived late).
     */
    function setup() {
        cfg = NS.config || {};
        const bits = (v, d) => (Number.isInteger(v) && v >= 0 && v <= 32 ? v : d);
        const p = cfg.pow || {};
        POW = { chat: bits(p.chat, 8), comment: bits(p.comment, 12), vote: bits(p.vote, 16), guide: bits(p.guide, 20) };
        api.POW = POW;
        local = null;                                         // (another host, another word list)
        const alias = cfg.globals && cfg.globals.guard;
        if (typeof alias === 'string' && alias) root[alias] = api;   // the name the page's other code knows it by
    }
    NS.guard = api;
    (NS._setup = NS._setup || []).push(setup);
    // every part offers the same way in for a configuration that comes after the code: until the chat is first started
    // (engine.js init), and never after, shut down or not
    NS.configure = NS.configure || function (config) {
        if (NS._started) throw new Error('SealedChat.configure: the chat has been started on this page; a configuration is taken only before that');
        NS.config = config || {};
        NS._setup.forEach(fn => fn());
    };
    setup();
    if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
