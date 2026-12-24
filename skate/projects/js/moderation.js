// FROZEN at v3.56. Kept only for browser tabs opened before v4.0: their app.js still asks for this file by this
// name, and it has to match that app, so nothing here changes. The live code is chat/core/guard.js; the app no
// longer loads this file. It can be deleted after 2027-01-31.
/**
 * SkateMod — message moderation + proof-of-work anti-spam.
 *
 * Profanity: three layers, cheapest first.
 *   1. Local word-boundary check against PROFANITY_LIST — instant hard block.
 *      (Word-boundary + leetspeak normalization fixes the old substring bug
 *      where innocent words like "class" or "assignment" got flagged.)
 *   2. profanity.dev  — free, open-source, POST JSON  (2.5s budget)
 *   3. PurgoMalum     — free, keyless, GET            (2.5s budget)
 *   Remote layers are best-effort: offline/API-down never blocks chatting.
 *
 * Spam: NIP-13 proof-of-work. Every publishable event must burn CPU:
 *   chat 8 bits (imperceptible), comments 12, votes 16 (~0.5-2s),
 *   guides 20 (~2-8s). A brand farming 9999 upvotes now pays 9999x that
 *   cost per throwaway key — and low-PoW events are simply not counted.
 * Mining runs in a Web Worker so the UI never freezes; falls back to a
 * chunked main-thread miner if workers are unavailable.
 */
const SkateMod = (() => {
    'use strict';

    const POW = { chat: 8, comment: 12, vote: 16, guide: 20 };
    const LEET = { '@': 'a', '$': 's', '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '!': 'i', '+': 't' };

    // ---------- Local profanity ----------
    let localRegex = null;
    function normalizeWord(w) {
        return w.toLowerCase().replace(/[@$013457!+]/g, c => LEET[c] || c);
    }
    function buildLocalRegex() {
        if (localRegex !== null) return localRegex;
        const list = (typeof window !== 'undefined' && window.PROFANITY_LIST) || [];
        if (!list.length) { localRegex = false; return localRegex; }
        const variants = new Set();
        list.filter(w => w && w.length > 2).forEach(w => {
            variants.add(w.toLowerCase());
            variants.add(normalizeWord(w)); // "2 girls 1 cup" also indexed as "2 girls i cup"
        });
        const escaped = [...variants].map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        // One compiled regex with word boundaries — built once, not per message
        localRegex = new RegExp(`\\b(?:${escaped.join('|')})\\b`, 'i');
        return localRegex;
    }

    function normalize(text) {
        return text.toLowerCase().replace(/[@$013457!+]/g, c => LEET[c] || c);
    }

    function checkLocal(text) {
        const re = buildLocalRegex();
        if (!re) return false;
        return re.test(text.toLowerCase()) || re.test(normalize(text));
    }

    // ---------- Remote profanity (best-effort) ----------
    function withTimeout(promise, ms) {
        return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
    }

    async function checkProfanityDev(text) {
        const res = await withTimeout(fetch('https://vector.profanity.dev', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: text })
        }), 2500);
        if (!res.ok) throw new Error('bad status');
        const data = await res.json();
        return !!data.isProfanity;
    }

    async function checkPurgoMalum(text) {
        const url = 'https://www.purgomalum.com/service/containsprofanity?text=' + encodeURIComponent(text.slice(0, 500));
        const res = await withTimeout(fetch(url), 2500);
        if (!res.ok) throw new Error('bad status');
        return (await res.text()).trim() === 'true';
    }

    /**
     * Full check. Returns { ok, reason }.
     * Local hit -> blocked immediately. Remote APIs consulted next;
     * if both are unreachable we allow (local list remains the floor).
     *
     * opts.remote=false skips the third-party APIs entirely — used for DMs
     * and private groups so private plaintext never leaves the device.
     */
    async function check(text, opts = {}) {
        const remote = opts.remote !== false;
        if (!text || !text.trim()) return { ok: false, reason: 'empty' };
        if (checkLocal(text)) return { ok: false, reason: 'local' };
        if (!remote) return { ok: true };
        try {
            if (await checkProfanityDev(text)) return { ok: false, reason: 'profanity.dev' };
            return { ok: true };
        } catch { /* fall through */ }
        try {
            if (await checkPurgoMalum(text)) return { ok: false, reason: 'purgomalum' };
        } catch { /* both remote checks unreachable: allow */ }
        return { ok: true };
    }

    /** Star out anything the local list catches (for displaying others' messages). */
    function clean(text) {
        const re = buildLocalRegex();
        if (!re || !text) return text;
        return text.replace(new RegExp(re.source, 'gi'), m => '*'.repeat(m.length));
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
    const waiting = new Map();                                // job → { event, bits, resolve, reject }, while the worker has it
    /** The same work on the main thread (a small stall, still correct). */
    const here = (j) => { try { j.resolve(minePreserve(j.event, j.bits)); } catch (err) { j.reject(err); } };
    function getWorker() {
        if (worker !== null) return worker;
        try {
            worker = new Worker('projects/js/pow-worker.js?v=1');   // v3.52: a file of the site (it was built from a string)
            worker.addEventListener('message', (e) => {
                const j = e.data && waiting.get(e.data.job);
                if (!j) return;
                waiting.delete(e.data.job);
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
            e.id = NostrTools.getEventHash(e);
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
            const w = getWorker(), j = { event: unsignedEvent, bits, resolve, reject };
            // v3.54: the worker does one job at a time, and the work of a guide or of listing a public group takes it many
            // seconds: everything said meanwhile waited behind it on "sending". A message's own work is a few hundred
            // tries (a blink), so with a long job ahead of it, it is done here.
            const behind = bits <= POW.chat && [...waiting.values()].some(x => x.bits > POW.chat);
            if (!w || behind) { here(j); return; }
            const job = ++jobSeq;
            waiting.set(job, j);
            w.postMessage({ job, event: unsignedEvent, bits });
        });
    }

    /**
     * Rebuild the local regex on next use. Needed because the profanity
     * list is lazily injected (only when community sections boot) — if a
     * check ran before the list arrived, localRegex latched to `false`
     * and would silently stay disabled for the whole session.
     */
    function resetLocal() { localRegex = null; }

    return { check, checkLocal, clean, POW, mine, minePreserve, eventPow, resetLocal };
})();
if (typeof window !== 'undefined') window.SkateMod = SkateMod;   // a top-level const is not a window property; the lazy loader probes it

if (typeof module !== 'undefined') module.exports = SkateMod;
