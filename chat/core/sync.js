/**
 * SealedChat.sync: "which of the relay's boxes do I lack?", answered in a few short messages (NIP-77, negentropy).
 *
 * A device keeps the ids and times of the boxes it has already looked at. Instead of asking a relay for a window of
 * time and hoping the answer was complete (a relay sends at most a few hundred events per question, boxes carry
 * blurred times, and a device may have been away for months), both sides compare fingerprints of their sets, range
 * by range, until the device knows exactly which ids it is missing. Then it asks for those, and only those.
 *
 * What the relay learns from it: which boxes this device has already seen. Every device reads every box, so that says
 * when the device was last around (its `since` said as much before) and nothing about which boxes it could open.
 *
 * This file is the conversation itself, kept apart from sockets so it can be tested alone:
 *
 *   const s = SealedChat.sync.session('neg-1', filter, have, send);
 *     filter   the usual Nostr filter naming the set ({ kinds: [1059], '#p': [...], since })
 *     have     [{ id, ts }]: what this device holds of that set (ts = the event's created_at)
 *     send     (frame) => void: put one frame (an array) on the relay's socket
 *   s.feed(frame)   hand it every frame that comes back; → true when the frame belonged to this session
 *   s.refuse(text)  the relay said something that means "not here" (a NOTICE, a closed socket)
 *   s.done          → { ok: true, need: [ids I lack], extra: [ids only I have], rounds }
 *                     or { ok: false, error } (the relay does not speak it, or gave up: read the old way)
 *   opts            { timeoutMs: how long each answer may take (25 s), firstMs: … and the first one (as long, unless
 *                     said: a relay that does not know the question at all should not be waited on for long),
 *                     maxRounds, frame }
 *
 * Needs NostrTools.nip77 (the bundled library has it).
 */
(function (root) {
    'use strict';

    const NS = root.SealedChat = root.SealedChat || {};
    const NT = () => root.NostrTools || globalThis.NostrTools;
    const HEX64 = /^[0-9a-f]{64}$/;

    /** Does this page have what a reconciliation needs? */
    const available = () => !!(NT() && NT().nip77 && NT().nip77.Negentropy && NT().nip77.NegentropyStorageVector);

    function session(subId, filter, have, send, opts = {}) {
        const frame = opts.frame || 60000, maxRounds = opts.maxRounds || 60, timeoutMs = opts.timeoutMs || 25000, firstMs = opts.firstMs || timeoutMs;
        const need = new Set(), extra = new Set();
        let rounds = 0, over = false, finish, ne = null, timer = null;
        const done = new Promise((resolve) => { finish = resolve; });
        const end = (result, tellRelay = true) => {
            if (over) return;
            over = true;
            clearTimeout(timer);
            if (tellRelay) { try { send(['NEG-CLOSE', subId]); } catch { /* the socket is gone */ } }
            finish(result);
        };
        const fail = (error, tellRelay = true) => end({ ok: false, error: String(error || 'failed') }, tellRelay);
        if (!available()) { fail('no negentropy in this build', false); return { feed: () => false, refuse() {}, done, subId }; }
        try {
            const { Negentropy, NegentropyStorageVector } = NT().nip77;
            const storage = new NegentropyStorageVector();
            const seen = new Set();
            for (const x of have || []) {
                // (an id twice, or a time that is not a whole number of seconds, would make the library throw)
                if (!x || !HEX64.test(x.id || '') || !Number.isInteger(x.ts) || x.ts < 0 || seen.has(x.id)) continue;
                seen.add(x.id);
                storage.insert(x.ts, x.id);
            }
            storage.seal();
            ne = new Negentropy(storage, frame);
            send(['NEG-OPEN', subId, filter, ne.initiate()]);
        } catch (e) { fail(e && e.message, false); return { feed: () => false, refuse() {}, done, subId }; }
        timer = setTimeout(() => fail('timeout'), firstMs);

        /** One frame from the relay. → true when it was this session's. */
        function feed(msg) {
            if (over || !Array.isArray(msg) || msg[1] !== subId) return false;
            if (msg[0] === 'NEG-ERR') { fail(msg[2] || 'the relay refused', false); return true; }
            if (msg[0] !== 'NEG-MSG' || typeof msg[2] !== 'string') return false;
            if (++rounds > maxRounds) { fail('too many rounds'); return true; }
            let next;
            try { next = ne.reconcile(msg[2], (id) => { if (HEX64.test(id)) extra.add(id); }, (id) => { if (HEX64.test(id)) need.add(id); }); }
            catch (e) { fail(e && e.message); return true; }
            if (next === null || next === undefined) end({ ok: true, need: [...need], extra: [...extra], rounds });
            else {
                clearTimeout(timer);
                timer = setTimeout(() => fail('timeout'), timeoutMs);     // each answer buys the next one its time
                try { send(['NEG-MSG', subId, next]); } catch (e) { fail(e && e.message, false); }
            }
            return true;
        }
        /** The relay said no in words (a NOTICE), or its socket closed. */
        function refuse(text) { fail(text || 'the relay went away', false); }

        return { feed, refuse, done, subId };
    }

    /** Is this NOTICE a relay's way of saying it does not do negentropy? (strfry: "ERROR: bad msg: negentropy disabled") */
    const refusal = (text) => /negentropy|NEG-|bad msg|unrecognised|unrecognized|unknown (cmd|command|message)|invalid:? ?(cmd|command|message)/i.test(String(text || ''));

    const api = { available, session, refusal };
    NS.sync = api;
    if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
