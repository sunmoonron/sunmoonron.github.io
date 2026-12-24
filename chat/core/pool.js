/**
 * SealedChat.pool: one shared relay pool for the whole app.
 * (v4.0: was skate/projects/js/nostr-core.js, SkateNostr. Which relays is the host's to say: config.relays.)
 *
 *   config.relays = { all: [urls], own: url, cleanup: [urls], auth: 'anonymous' }
 *     all      the relays of the pool (the default: three public ones that keep sealed boxes)
 *     own      the one whose answer counts as "read in full" and that old-style events are asked of: the host's own
 *              relay, if it has one (the default: the first of `all`)
 *     cleanup  relays the pool used before, which may still hold old events: deletion requests go there too
 *     auth     v4.0: what to do when a relay asks who is there (NIP-42). Left out (the default): nothing, as always.
 *              'anonymous': the question is answered with a key made for that one answer and thrown away, so a relay
 *              that only wants an answer keeps serving the app and still learns nobody. Never the person's key: the
 *              pool is not given it.
 *   config.globals.pool   a name this part is also known by on the page (the skating app: 'SkateNostr')
 *
 * Fixes vs the old per-group socket approach:
 *  - 3 sockets total (not 3 × groups): no relay rate-limit trouble
 *  - intentional close flag: no zombie reconnect loops after leaving a group
 *  - exponential backoff reconnect (1s → 30s) instead of fixed 5s hammering
 *  - global event-id dedupe: the same message from 3 relays renders once
 *  - publish() resolves when ≥1 relay says OK, so senders get real delivery state
 *  - subscriptions auto-replay on reconnect
 *
 * v4.0, sockets that are checked properly and answers that are heard:
 *  - a socket's handlers act only while it is still that relay's socket, and stop() takes them off: a close that
 *    arrives late cannot mark the next socket closed and dial a third
 *  - a socket that neither opens nor fails in 10 s is given up; the waits between tries differ by about 30 % from
 *    phone to phone; the browser saying "online" dials at once
 *  - checkAlive() asks each relay under an id of its own (one id for all let the first answer count for everyone,
 *    and closed the healthy sockets); a relay that stays silent is dialled again at once
 *  - a relay is believed only for what it was asked: EVENT, EOSE and CLOSED for a subscription count only from a
 *    relay that subscription went to (opts.only)
 *  - publish() knows which relay said what (publishDetailed, and the same record on publish()'s promise as .detail),
 *    tries once more where a relay said "rate-limited:", says which work a "pow:" refusal asked for, and answers
 *    false at once when every relay asked has refused
 *  - CLOSED is a refusal, never "nothing there": a lasting subscription is asked again after a growing wait, a
 *    one-shot question says so (eose: false)
 *  - the last NOTICE of each relay is kept (notices())
 *
 * v4.0, the outbox: the own relay always ends up with its copy. A box counts as sent once any relay takes it, and
 * the own relay (the one that keeps everything) may have been away, deaf or unwilling just then. What it has not
 * said OK to is kept (owe) and offered to it again, unchanged, a moment after it opens and every few minutes while
 * the pool runs, until it says OK. See "the outbox" below: owe, paid, flush, round, outbox, lease.
 *
 * v4.0, catching up: what a relay holds is asked for box by box, not window by window.
 *  - reconcile(url, filter, have) asks one relay which events of a set this device lacks (NIP-77; sync.js does the
 *    talking, on that relay's own socket). A relay that does not do this says so, and is read the old way.
 *  - a question asked once goes out under a name that says nothing (it was a counter: how many this page had asked),
 *    and its answer says, relay by relay, how many events that relay sent and how far back they reached (raw: counted
 *    before anything is left out as met before), which is what a page of history is turned by. With opts.idle its
 *    time counts from the last thing a relay sent, so a slow line is not cut off in the middle of an answer.
 *  - a lasting question may be worded afresh each time it is put on a socket (filters as a function of the relay): a
 *    socket opened hours later is asked from then, not from when the page was opened.
 */
(function (root) {
    'use strict';

    const NS = (root.SealedChat = root.SealedChat || {});

    // A host's own relay may sit alongside the public ones (the skating app's: a strfry whose write policy admits ONLY
    // that app's kinds, each gated by the same NIP-13 proof-of-work tiers the client mines, guard.js POW). Unmined
    // events get an OK:false from such a relay, which is harmless: publish() resolves on the first relay that accepts.
    // v3.44: nostr.mom took Damus's place. Tested 2026-12-17 with throwaway boxes: Damus answered OK to sealed
    // boxes but kept none; nostr.mom keeps every size, hands them to anyone and still had gift wraps 228 days old.
    const PUBLIC_RELAYS = ['wss://nostr.mom', 'wss://nos.lol', 'wss://relay.primal.net'];
    // v4.0: from the host (setup(), at the end of this file)
    let RELAYS = [], OWN = null, CLEANUP = [], AUTH = null, TAG = '[SealedChat.pool]';
    const wants = (sub, url) => !sub.only || sub.only.includes(url);
    const MAX_SEEN = 4000;
    // v4.0: how long things are waited for
    const BACKOFF_MIN = 1000, BACKOFF_MAX = 30000;   // between two tries to reach a relay
    const CONNECT_MS = 10000;                        // a socket that has neither opened nor failed by then is given up
    const PROBE_MS = 6000;                           // a relay that has not answered checkAlive() by then is dialled again
    const PROBE_GRACE_MS = 1000;                     // from then on, anything the relay says is a sign of life (see checkAlive)
    const RATE_PAUSE_MS = 1500;                      // before the one second try of an event a relay called too many
    const REASK_MIN = 2000, REASK_MAX = 300000;      // before asking a subscription again that a relay closed
    const NEG_FIRST_MS = 8000;                       // a relay that has not begun to answer "which of these do I lack?" by then does not do it (longer than PROBE_MS: a dead socket is found out first)
    // v4.0, the outbox
    const OWED_MOST = 300;                           // boxes kept for the own relay at the most: the oldest make room
    const OWED_EVERY = 240000;                       // what is owed is offered again this often while the pool runs
    const OWED_SOON = 600;                           // ... and this long after the own relay opened (what was already on its way to it has its answer by then)
    const OWED_NO = 3;                               // a box the own relay has refused for good this often is not offered again
    const LEASE_MS = 120000;                         // a lease nobody has renewed for this long is free again (browsers without Web Locks: see lease)

    const relays = new Map();      // url -> { ws, status, backoff, timer, opening, probe, notice, challenge, authId, admitted, rx, negOk }
    const subs = new Map();        // subId -> { filters, onEvent, onEose, eoseCount, only, fresh, got, eoseAll, once, again, raw, heard }
    const sessions = new Map();    // a reconciliation under way (reconcile, below): its name -> { url, ws, s, heard, why, rx }
    const pending = new Map();     // event id -> a publish under way (put(), below)
    const seen = new Set();        // event-id dedupe (LRU-ish)
    const statusCbs = [];
    let stopped = false;           // stop(): intentional close, no reconnects until start()
    let hooked = false;            // the browser's "online" is listened for (once)

    /** About 30 % either way: phones that lost a relay in the same instant do not all come back in the same instant. */
    const jitter = (ms) => Math.round(ms * (0.7 + Math.random() * 0.6));
    /** A name for one question, which says nothing about the ones before it. */
    function randomId() {
        try { const b = new Uint8Array(6); root.crypto.getRandomValues(b); return Array.from(b, x => x.toString(16).padStart(2, '0')).join(''); }
        catch { return Math.random().toString(16).slice(2, 14); }
    }

    /** … and that nothing under way on this page has: a question, or a reconciliation. (A page whose random numbers are poor still gets a name of its own.) */
    function freshId() {
        let id = randomId();
        for (let i = 0; subs.has(id) || sessions.has(id); i++) id = `${randomId()}${i.toString(16)}`;
        return id;
    }

    function rememberSeen(id) {
        seen.add(id);
        if (seen.size > MAX_SEEN) {
            let n = 0;
            for (const v of seen) { seen.delete(v); if (++n >= MAX_SEEN / 2) break; }
        }
    }

    function connectedCount() {
        let n = 0;
        relays.forEach(r => { if (r.status === 'open') n++; });
        return n;
    }

    function emitStatus() {
        const s = { connected: connectedCount(), total: RELAYS.length };
        statusCbs.forEach(cb => { try { cb(s); } catch {} });
    }

    /**
     * Put a subscription's question on a relay's socket.
     * v4.0: its filters may be a function of the relay, asked each time the question is put: a `since` is then counted
     * from now (a socket opened hours later replayed the one from when the page was opened), and a relay can be asked
     * in its own way. Nothing to ask that relay: it is not asked.
     */
    function ask(entry, subId, sub, url) {
        let filters = sub.filters;
        if (typeof filters === 'function') { try { filters = filters(url); } catch { filters = null; } }
        if (!Array.isArray(filters) || !filters.length) return;
        try { entry.ws.send(JSON.stringify(['REQ', subId, ...filters])); } catch {}
    }

    function connect(url) {
        const entry = relays.get(url) || { ws: null, status: 'idle', backoff: BACKOFF_MIN, timer: null, opening: null, probe: null, notice: null, challenge: null, authId: null, admitted: false, rx: 0, negOk: false };
        relays.set(url, entry);
        if (entry.status === 'open' || entry.status === 'connecting') return;
        if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }

        entry.status = 'connecting';
        let ws;
        try { ws = new WebSocket(url); } catch { entry.status = 'closed'; return scheduleReconnect(url); }
        entry.ws = ws;
        // v4.0: every handler first asks whether this is still the relay's socket. They closed over the relay's entry,
        // not the socket: after stop() and a quick start() the old socket's late "close" marked the NEW socket closed and
        // dialled once more, leaving two sockets on one relay, one of them out of stop()'s reach.
        const mine = () => entry.ws === ws;
        // v4.0: a connection that neither opens nor fails had no limit (a phone between Wi-Fi and data can leave one so)
        entry.opening = setTimeout(() => {
            if (!mine() || entry.status !== 'connecting') return;
            console.warn(TAG, url, 'did not open in time, trying again');
            lost(url, entry);
        }, CONNECT_MS);

        ws.onopen = () => {
            if (!mine()) return;
            clearTimeout(entry.opening); entry.opening = null;
            entry.status = 'open';
            entry.backoff = BACKOFF_MIN;
            // Replay every live subscription on this fresh socket
            subs.forEach((sub, subId) => { if (wants(sub, url)) ask(entry, subId, sub, url); });
            // v4.0: and an event still looking for a relay goes to this one too (it used to get one blind second try)
            pending.forEach(p => offer(p, url, entry));
            emitStatus();
            if (url === OWN) roundSoon();                      // v4.0: the own relay is back: what it is owed goes to it
        };

        ws.onmessage = (e) => {
            if (!mine()) return;
            let msg;
            try { msg = JSON.parse(e.data); } catch { return; }
            if (!Array.isArray(msg)) return;
            entry.rx = (entry.rx || 0) + 1;                    // v4.0: this socket has said something (see reconcile)

            // the answer to checkAlive(): what this socket says under the probe's own name, or anything at all once the
            // frames that may have waited in a frozen page are through
            if (entry.probe && (msg[1] === entry.probe.id || entry.probe.late)) {
                const own = msg[1] === entry.probe.id;
                if (!own || msg[0] !== 'CLOSED') { try { ws.send(JSON.stringify(['CLOSE', entry.probe.id])); } catch {} }
                endProbe(entry);
                if (own) return;
            }

            if (msg[0] === 'EVENT') {
                const subId = msg[1], event = msg[2];
                const sub = subs.get(subId);
                // v4.0: a relay is believed only for what it was asked. A subscription that went to some relays only
                // (old-style events and "is this box on our relay?" go to the own relay alone) took events from any
                // relay of the pool that used its name.
                if (!event || !sub || !wants(sub, url) || typeof event.id !== 'string') return;
                // v4.0: what this relay sent for this question, counted before anything is left out as met before: how
                // full its answer was and how far back it reached are this relay's own. (Counted after the dedupe, an
                // answer of five hundred boxes this page already had looked like an empty one, and paging stopped.)
                const st = sub.raw.get(url) || { n: 0, floor: 0 };
                st.n++;
                if (Number.isInteger(event.created_at) && event.created_at > 0 && (!st.floor || event.created_at < st.floor)) st.floor = event.created_at;
                sub.raw.set(url, st);
                if (sub.heard) { try { sub.heard(url); } catch {} }
                // a "fresh" subscription (history paging, re-reading after a new key) dedupes on its own,
                // so boxes this page saw before (and could not open then) come through again
                if (sub.fresh ? sub.got.has(event.id) : seen.has(event.id)) return;
                // v3.43: a sealed box is signed by a key used once, so its signature proves nothing (the author's
                // signature is checked inside, on the seal). Its id is checked, so a relay cannot pass off one box as
                // another; skipping the signature spares a phone some 2 ms per box, of which every app reads them all.
                // (v4.0: the engine checks the signature of the few boxes that open, before it uses their id or time.)
                if (event.kind === 1059 || event.kind === 21059) {
                    try { if (NostrTools.getEventHash(event) !== event.id) return; } catch { return; }
                } else {
                    try { if (!NostrTools.verifyEvent(event)) return; } catch { return; }
                }
                if (sub.fresh) sub.got.add(event.id);
                rememberSeen(event.id);
                try { sub.onEvent(event, url); } catch (err) { console.warn(`${TAG} handler error:`, err); }
            } else if (msg[0] === 'EOSE' || msg[0] === 'CLOSED') {
                const sub = subs.get(msg[1]);
                if (!sub || !wants(sub, url)) return;          // v4.0: not from a relay this subscription went to
                const closed = msg[0] === 'CLOSED';
                // v4.0: CLOSED is the relay refusing the question (too many, not allowed, an error of its own), not the
                // end of what it holds. A lasting subscription is asked again later; a real answer ends those waits.
                if (closed) reask(url, entry, msg[1], sub); else rested(sub, url);
                // the first EOSE (a refusal never stands for it), or every relay's answer for one that asked for them all
                if (sub.onEose && (sub.eoseAll || (!closed && ++sub.eoseCount === 1))) {
                    try { sub.onEose(url, msg[0], closed ? String(msg[2] || '') : ''); } catch {}
                }
            } else if (msg[0] === 'OK') {
                if (entry.authId && msg[1] === entry.authId) { entry.authId = null; if (msg[2]) admitted(url, entry); return; }
                const p = pending.get(msg[1]);
                if (p) answered(p, url, !!msg[2], String(msg[3] || ''));
            } else if (msg[0] === 'NEG-MSG' || msg[0] === 'NEG-ERR') {
                // v4.0: a reconciliation's frames go to its session, from the socket it is held on and from no other (C3)
                const n = sessions.get(msg[1]);
                if (!n || n.ws !== ws) return;
                // (NEG-ERR at the start: this relay will not do it, for this set at least. Later on, or "closed:", it gave up on this one)
                if (msg[0] === 'NEG-ERR') n.why = n.heard || /^closed:/.test(String(msg[2] || '')) ? 'failed' : 'refused';
                else { n.heard = true; entry.negOk = true; }
                n.s.feed(msg);
            } else if (msg[0] === 'NOTICE') {
                // v4.0: what a relay says in words is kept, the last of each (a conversation's state line can show it)
                const text = String(msg[1] || '');
                entry.notice = { text: text.slice(0, 300), at: Date.now() };
                // v4.0: a relay that does not reconcile says so in words, under no name (strfry: "ERROR: bad msg:
                // negentropy disabled"): that is its answer to every reconciliation of this socket still waiting for its first
                if (NS.sync && typeof NS.sync.refusal === 'function' && NS.sync.refusal(text)) {
                    sessions.forEach((n) => { if (n.ws === ws && !n.heard) { n.why = 'refused'; n.s.refuse(text); } });
                }
            } else if (msg[0] === 'AUTH') {
                // v4.0: the relay asks who is there. Answered only where the host said so, and then by nobody: a key made
                // for this answer alone. The same challenge is answered once.
                if (AUTH !== 'anonymous' || typeof msg[1] !== 'string' || !msg[1] || msg[1].length > 512 || entry.challenge === msg[1]) return;
                entry.challenge = msg[1];
                try {
                    const ev = NostrTools.finalizeEvent({ kind: 22242, created_at: Math.floor(Date.now() / 1000), tags: [['relay', url], ['challenge', msg[1]]], content: '' }, NostrTools.generateSecretKey());
                    entry.authId = ev.id;
                    ws.send(JSON.stringify(['AUTH', ev]));
                } catch {}
            }
        };

        ws.onclose = () => { if (mine()) lost(url, entry); };
        ws.onerror = () => { if (mine()) { try { ws.close(); } catch {} } };
    }

    function endProbe(entry) {
        if (!entry.probe) return;
        clearTimeout(entry.probe.timer); clearTimeout(entry.probe.grace);
        entry.probe = null;
    }
    /** Let go of a relay's socket: its handlers come off first, so nothing it says or does later is heard. */
    function release(entry) {
        const ws = entry.ws;
        entry.ws = null;
        if (entry.opening) { clearTimeout(entry.opening); entry.opening = null; }
        endProbe(entry);
        entry.challenge = null; entry.authId = null; entry.admitted = false;
        if (!ws) return;
        ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
        try { ws.close(); } catch {}
        // v4.0: a reconciliation held on that socket ends here: nothing is known, and nothing is concluded about the relay
        sessions.forEach((n) => { if (n.ws === ws) { n.why = n.why || 'lost'; n.s.refuse('the relay went away'); } });
    }

    /** A relay's socket is gone (it closed, never opened, or gave no sign of life): dial again, `now` or after the wait. */
    function lost(url, entry, now = false) {
        release(entry);
        entry.status = 'closed';
        subs.forEach(sub => rested(sub, url));                 // (the next socket is asked everything afresh)
        pending.forEach(p => unanswered(p, url));
        emitStatus();
        if (stopped) return;
        if (now) { entry.backoff = BACKOFF_MIN; connect(url); } else scheduleReconnect(url);
    }

    function scheduleReconnect(url) {
        const entry = relays.get(url);
        if (!entry || entry.timer || stopped) return;
        entry.status = 'waiting';
        entry.timer = setTimeout(() => {
            entry.timer = null;
            entry.backoff = Math.min(entry.backoff * 2, BACKOFF_MAX);
            connect(url);
        }, jitter(entry.backoff));
    }

    /**
     * v4.0: the browser says the network is back. Relays that were waiting for their next try are dialled now (a phone
     * out of a tunnel sat "offline" for up to 30 s more), and the ones that look open are asked whether they are.
     */
    function online() {
        if (stopped) return;
        relays.forEach((entry, url) => {
            if (entry.status === 'open' || entry.status === 'connecting') return;
            if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
            entry.backoff = BACKOFF_MIN;
            connect(url);
        });
        checkAlive();
    }

    // ---------- subscriptions ----------
    /** v4.0: a relay closed this subscription: ask it again on the same socket after a wait that doubles (2 s to 5 min). */
    function reask(url, entry, subId, sub) {
        if (sub.once) return;                                  // a one-shot question is told (subOnce), not asked twice
        const a = sub.again.get(url) || { wait: REASK_MIN, timer: null };
        sub.again.set(url, a);
        if (a.timer) return;
        const ws = entry.ws;
        a.timer = setTimeout(() => {
            a.timer = null;
            a.wait = Math.min(a.wait * 2, REASK_MAX);
            if (subs.get(subId) === sub && entry.ws === ws && entry.status === 'open') ask(entry, subId, sub, url);
        }, jitter(a.wait));
    }
    /** That relay answered the subscription (or its socket is gone): no wait is running, and the next one starts short. */
    function rested(sub, url) {
        const a = sub.again.get(url);
        if (!a) return;
        clearTimeout(a.timer);
        sub.again.delete(url);
    }
    const restedAll = (sub) => { [...sub.again.keys()].forEach(url => rested(sub, url)); };

    /**
     * Start (or update) a named subscription across all relays.
     * opts.only: [urls] asks those relays alone (v3.43: old-style chat events are asked of our own relay only,
     * without naming anyone, so no other relay learns who is reading). opts.fresh: see onmessage.
     * onEvent(event, url). onEose(url, 'EOSE'): the first relay to have sent what it holds.
     * v4.0: filters may be a function (url) → filters, asked each time the question is put on a socket (see ask).
     */
    function sub(subId, filters, onEvent, onEose = null, opts = {}) {
        const was = subs.get(subId);
        if (was) restedAll(was);
        // opts.eoseAll: onEose(url, 'EOSE' | 'CLOSED', reason) for every relay's answer, not just the first EOSE
        // raw: url → { n, floor } (v4.0: see onmessage); opts.heard(url): each time a relay sends something for it
        const s = { filters, onEvent, onEose, eoseCount: 0, only: opts.only || null, fresh: !!opts.fresh, got: new Set(), eoseAll: !!opts.eoseAll, once: !!opts.once, again: new Map(), raw: new Map(), heard: typeof opts.heard === 'function' ? opts.heard : null };
        subs.set(subId, s);
        relays.forEach((entry, url) => { if (entry.status === 'open' && wants(s, url)) ask(entry, subId, s, url); });
    }
    /** Let these event ids through again (a new group key or chat key may open boxes seen before). */
    function forget(ids) { if (ids === true) seen.clear(); else (ids || []).forEach(id => seen.delete(id)); }   // true: all of them (v3.56)

    // ---------- publishing ----------
    /**
     * v4.0: the bits of work a "pow:" refusal asks for, when it names them ("pow: kind 1059 needs 12 bits of
     * proof-of-work" is the own relay's wording; NIP-13's example ends in the number), else 0.
     */
    function powAsked(reason) {
        if (!/^pow:/.test(reason)) return 0;
        const m = /(\d+)\s*bits?\b/.exec(reason) || /(\d+)\s*$/.exec(reason.trim());
        const n = m ? parseInt(m[1], 10) : 0;
        return n > 0 && n <= 256 ? n : 0;
    }
    const wanted = (p, url) => !p.only || p.only.includes(url);
    const sendEvent = (entry, event) => { entry.ws.send(JSON.stringify(['EVENT', event])); };

    /** Hand a waiting event to a relay that is open and has neither been given it on this socket nor answered it. */
    function offer(p, url, entry) {
        if (entry.status !== 'open' || !wanted(p, url) || p.said.has(url) || p.sentOn.get(url) === entry.ws) return;
        try { sendEvent(entry, p.event); } catch { return; }
        p.sentOn.set(url, entry.ws);
        p.wait.add(url);
    }
    /** The one second try on a relay (after its "rate-limited:", or once it has let the pool in). */
    function again(p, url) {
        p.hold.delete(url);
        const entry = relays.get(url);
        if (pending.get(p.event.id) === p && entry && entry.status === 'open') {
            try { sendEvent(entry, p.event); p.sentOn.set(url, entry.ws); p.wait.add(url); } catch {}
        }
        settle(p);
    }
    /** A relay's OK for an event that is waiting. */
    function answered(p, url, ok, reason) {
        if (!wanted(p, url) || !p.wait.has(url)) return;       // v4.0: not a relay this event went to
        p.wait.delete(url);
        p.said.set(url, ok ? { ok: true } : { ok: false, reason });
        if (ok) {
            if (!p.told) { p.told = true; p.first(true); }     // the tick: the first relay to take it
        } else {
            console.warn(TAG, url, 'rejected event:', reason);
            // one more try where the relay's no is about the moment, not the event
            if (!p.tried.has(url) && /^rate-limited:/.test(reason)) {
                p.tried.add(url);
                p.hold.set(url, setTimeout(() => again(p, url), jitter(RATE_PAUSE_MS)));
            } else if (!p.tried.has(url) && /^auth-required:/.test(reason) && AUTH === 'anonymous' && !relays.get(url)?.admitted) {
                p.tried.add(url);
                p.hold.set(url, null);                         // until the relay has let the pool in (admitted), or the time is up
            }
        }
        settle(p);
    }
    /** A relay's socket went before it answered: nothing is known of that copy, and a new socket is offered the event. */
    function unanswered(p, url) {
        if (p.hold.has(url)) { clearTimeout(p.hold.get(url)); p.hold.delete(url); }
        p.sentOn.delete(url);
        p.wait.delete(url);
        settle(p);                                             // (it may have been the one relay the others' answers waited on)
    }
    /** Is the story of this event over before its time is up? Every relay asked has answered, and none is on its way. */
    function settle(p) {
        if (pending.get(p.event.id) !== p || !p.said.size || p.wait.size || p.hold.size) return;
        for (const [url, entry] of relays) if (entry.status === 'connecting' && wanted(p, url) && !p.said.has(url)) return;
        finish(p);
    }
    function finish(p) {
        if (pending.get(p.event.id) === p) pending.delete(p.event.id);
        clearTimeout(p.timer);
        p.hold.forEach(t => clearTimeout(t));
        p.hold.clear();
        const acks = [], rejects = [];
        let pow = 0;
        for (const [url, a] of p.said) {
            if (a.ok) { acks.push(url); continue; }
            const bits = powAsked(a.reason);
            rejects.push(bits ? { url, reason: a.reason, pow: bits } : { url, reason: a.reason });
            if (bits > pow) pow = bits;
        }
        const detail = { ok: acks.length > 0, acks, rejects, pow };
        p.all(detail);                                         // (first: whoever waits on the tick of a refusal already has the reasons)
        if (!p.told) { p.told = true; p.first(detail.ok); }
    }
    /** One event on its way: → { first: promise of the tick, all: promise of who said what }. */
    function put(event, timeoutMs, only) {
        let first, all;
        const firstP = new Promise(r => { first = r; }), allP = new Promise(r => { all = r; });
        rememberSeen(event.id); // don't re-process our own echo
        const was = pending.get(event.id);
        if (was) finish(was);                                  // the same event put out again: the wait of before ends with what it knows
        const p = { event, only: Array.isArray(only) ? only : null, first, all, told: false, said: new Map(), wait: new Set(), hold: new Map(), tried: new Set(), sentOn: new Map(), timer: null };
        p.timer = setTimeout(() => finish(p), timeoutMs);
        pending.set(event.id, p);
        relays.forEach((entry, url) => offer(p, url, entry));
        return { first: firstP, all: allP };
    }

    /**
     * Publish a signed event. Resolves true once any relay ACKs (OK), false if none do within `timeoutMs`, or (v4.0)
     * as soon as every relay it went to has refused it. Local echo is the caller's job.
     * v4.0: opts.only: [urls] sends to those relays alone. Relays that open while it waits are given it too. The
     * promise carries a second one, .detail, with who said what once it is known (see publishDetailed).
     */
    function publish(event, timeoutMs = 6000, opts = {}) {
        const job = put(event, timeoutMs, opts && opts.only);
        job.first.detail = job.all;
        return job.first;
    }
    /**
     * v4.0: the same, answered once every relay asked has answered or the time is up:
     *   { ok, acks: [url], rejects: [{ url, reason, pow }], pow }
     * rejects: each relay's own words ("pow: …", "rate-limited: …", "blocked: …"); pow: the bits of work a "pow:"
     * refusal named (0: none did). A relay that never answered is in neither list.
     */
    function publishDetailed(event, opts = {}) {
        return put(event, (opts && opts.timeoutMs) || 6000, opts && opts.only).all;
    }

    /** v4.0: a relay took the pool's answer to its AUTH: what it refused for want of one is asked, and sent, again. */
    function admitted(url, entry) {
        entry.admitted = true;
        subs.forEach((sub, subId) => { if (sub.again.has(url)) { rested(sub, url); ask(entry, subId, sub, url); } });
        pending.forEach(p => { if (p.hold.has(url) && p.hold.get(url) === null) again(p, url); });
    }

    // ---------- v4.0, the outbox: what the own relay is still owed ----------
    // The own relay is the one that keeps every box for good, and the one a device with Chats off asks whether a
    // message waits. A box is "sent" once any relay takes it, so a box that went out while the own relay was away
    // lived on the backups alone and nothing ever brought it home. Now whoever sends says what the own relay still has
    // to get (owe) and what it has got (paid); this side keeps it and offers it again, unchanged, until the own relay
    // says OK (it says OK to a box it already holds). Kept in the table the engine hands over (store.js: it outlives
    // the page, and every tab of the site sees it); with no table, in memory for the session.
    const owedHere = new Map();    // id → row { id, ev, at, n, tries, no, l }: what this page knows to be owed
    const unwritten = new Set();   // ids of rows the table would not take: owed from this page's memory alone
    let hands = {};                // the engine's side: outbox(), below
    let owedSeq = 0, owedLoaded = true, owedSoon = null, owedEvery = null, flushing = null;
    let rounding = null, roundNext = null;   // this page's round under way, and the one that was asked for meanwhile
    const oldestFirst = (a, b) => ((a.at || 0) - (b.at || 0)) || ((a.n || 0) - (b.n || 0));
    const table = () => (hands.db && typeof hands.db.put === 'function' ? hands.db : null);
    const aRow = (r) => !!(r && typeof r.id === 'string' && r.ev && r.ev.id === r.id);

    /**
     * Keep a signed event until the own relay has said OK to it. meta.l: the label of the one-time key it was signed
     * with, for one that may have to be mined again (hands.remine). → a promise: it is written down.
     */
    function owe(event, meta = {}) {
        if (!event || typeof event.id !== 'string' || owedHere.has(event.id)) return Promise.resolve(false);
        const row = { id: event.id, ev: event, at: Date.now(), n: ++owedSeq, tries: 0, no: 0 };
        if (meta && typeof meta.l === 'string' && meta.l) row.l = meta.l;
        owedHere.set(row.id, row);
        const db = table();
        // (a table that would not take it, a full disk say: it is owed from memory, like every box where there is no table)
        return Promise.resolve(db ? db.put('outbox', row) : true).then((written) => { if (db && !written) unwritten.add(row.id); return trimOwed(); });
    }
    /** More than OWED_MOST are owed: the oldest go. */
    async function trimOwed() {
        const db = table();
        let rows = [...owedHere.values()];
        if (db) {
            if (await db.count('outbox') <= OWED_MOST) return true;
            rows = (await db.all('outbox')).filter(aRow);
        }
        if (rows.length <= OWED_MOST) return true;
        const gone = rows.sort(oldestFirst).slice(0, rows.length - OWED_MOST).map(r => r.id);
        gone.forEach(id => owedHere.delete(id));
        if (db) await db.del('outbox', gone);
        return true;
    }
    /** No longer owed: the own relay took it, or whoever sent it has given it up. */
    function paid(ids) {
        // (until the table has been read, a box written down by an earlier visit is not known here yet: it is taken out all the same)
        const list = (Array.isArray(ids) ? ids : [ids]).filter(id => typeof id === 'string' && (owedHere.has(id) || !owedLoaded));
        if (!list.length) return Promise.resolve(false);
        list.forEach(id => { owedHere.delete(id); unwritten.delete(id); });
        const db = table();
        return Promise.resolve(db ? db.del('outbox', list) : true);
    }
    /** What is owed, oldest first (the tests, the console). */
    const owed = () => [...owedHere.values()].sort(oldestFirst).map(r => ({ id: r.id, kind: r.ev.kind, tries: r.tries || 0, no: r.no || 0 }));

    /** Offer one owed box to the own relay. → false: stop here (it gave no answer, or said "too many": the rest would fare no better). */
    async function offerOwed(row) {
        const ask = async (ev) => {
            const d = await put(ev, 6000, [OWN]).all;
            const no = d.rejects.find(x => x.url === OWN) || null;
            return { ok: d.acks.includes(OWN) || !!(no && /^duplicate:/.test(no.reason)), no };
        };
        // a box of a conversation whose messages disappear, past its end: the relay would drop it at once
        const end = Number(((row.ev.tags || []).find(t => t[0] === 'expiration') || [])[1]);
        if (end > 0 && end * 1000 <= Date.now()) { await paid(row.id); return true; }
        let a = await ask(row.ev);
        if (a.ok) { await paid(row.id); return true; }
        if (!a.no) { row.tries = (row.tries || 0) + 1; return false; }
        if (/^rate-limited:/.test(a.no.reason)) return false;   // (publishing tried it twice already)
        // it wants more work on the box than the box carries: the engine makes the same box again with that work on it
        if (a.no.pow && typeof hands.remine === 'function') {
            let copy = null;
            try { copy = await hands.remine(row, a.no.pow); } catch { /* not this time */ }
            if (copy && typeof copy.id === 'string' && copy.id !== row.id) {
                const next = { ...row, id: copy.id, ev: copy, no: 0 };
                await paid(row.id);
                owedHere.set(next.id, next);
                const db = table();
                if (db) await db.put('outbox', next);
                try { if (typeof hands.moved === 'function') hands.moved(row, copy); } catch { /* the engine's own business */ }
                row = next;
                a = await ask(copy);
                if (a.ok) { await paid(row.id); return true; }
                if (!a.no) return false;
            }
        }
        // a no that will not change (not allowed here, not valid, work it cannot be given): three of them, and it is
        // let go. Any other no (an error of the relay's own) may pass: it stays owed.
        if (/^(blocked|invalid|pow):/.test(a.no.reason)) row.no = (row.no || 0) + 1;
        else row.tries = (row.tries || 0) + 1;
        if (row.no >= OWED_NO) { console.warn(TAG, 'the own relay will not take', row.id, a.no.reason); await paid(row.id); return true; }
        const db = table();
        if (db && owedHere.has(row.id)) await db.put('outbox', row);
        return true;
    }
    /**
     * Offer everything owed to the own relay, oldest first, one box at a time (each waits for its answer, so a box
     * and the request that deletes it arrive in the order they were made). → how many are still owed.
     * Nothing is sent while the own relay is not open.
     */
    function flush() {
        if (flushing) return flushing;
        flushing = (async () => {
            const db = table();
            if (db) {
                // the table is what is owed, whichever tab or visit wrote it down; what another tab has paid is no longer
                const had = new Set(owedHere.keys());
                const rows = (await db.all('outbox')).filter(aRow);
                const there = new Set(rows.map(r => r.id));
                had.forEach(id => { if (!there.has(id) && !unwritten.has(id)) owedHere.delete(id); });
                rows.forEach(r => { if (!owedHere.has(r.id)) owedHere.set(r.id, r); if ((r.n || 0) > owedSeq) owedSeq = r.n; });
            }
            for (const row of [...owedHere.values()].sort(oldestFirst)) {
                if (stopped || !isOpen(OWN)) break;
                if (!owedHere.has(row.id)) continue;           // paid meanwhile
                if (!(await offerOwed(row))) break;
            }
            return owedHere.size;
        })().finally(() => { flushing = null; });
        return flushing;
    }

    /**
     * One tab at a time. fn runs if no other tab of this site is inside a lease of that name: → what fn answers.
     * If one is: → undefined at once; with { wait: true }, fn runs when that tab is done.
     * Web Locks where the browser has them (the lease ends with fn, or with the tab). Elsewhere a time written in
     * localStorage under that name and renewed while fn runs, as the copy-over of old messages does it.
     */
    function lease(name, fn, opts = {}) {
        const locks = root.navigator && root.navigator.locks;
        if (locks && typeof locks.request === 'function') {
            let asked = null, began = false;
            try { asked = locks.request(name, opts.wait ? {} : { ifAvailable: true }, (lock) => { if (!lock) return undefined; began = true; return fn(); }); }
            catch { /* refused outright: the other way, then */ }
            // (a browser that will not give this page a lock at all must not keep the work from being done)
            if (asked) return Promise.resolve(asked).catch((e) => { if (began) throw e; return leaseByStamp(name, fn, opts); });
        }
        return leaseByStamp(name, fn, opts);
    }
    function leaseByStamp(name, fn, opts) {
        let store = null;
        try { store = root.localStorage || null; } catch { /* no storage either */ }
        if (!store) return Promise.resolve().then(fn);         // nothing a lease could be shared through: every tab for itself, as before
        const held = () => { try { const at = Number(store.getItem(name)); return at > 0 && Math.abs(Date.now() - at) < LEASE_MS; } catch { return false; } };
        const run = async () => {
            const stamp = () => { try { store.setItem(name, String(Date.now())); } catch { /* full: no lease this time */ } };
            let beat = null;
            const renew = () => { beat = setTimeout(() => { stamp(); renew(); }, LEASE_MS / 4); };
            stamp(); renew();
            try { return await fn(); }
            finally { clearTimeout(beat); try { store.removeItem(name); } catch { /* gone already */ } }
        };
        if (!held()) return run();
        if (!opts.wait) return Promise.resolve(undefined);
        return new Promise((resolve, reject) => {
            const again = () => { if (held()) setTimeout(again, 500); else run().then(resolve, reject); };
            setTimeout(again, 500);
        });
    }

    /**
     * One round of sending again: what the own relay is owed, then what else the engine has to send again
     * (hands.also), in one tab at a time. why: 'open' (the own relay has just opened), 'timer' (a few minutes have
     * passed), or nothing (someone asked for one): the engine is told. → { left } (how many are still owed), or
     * undefined when another tab was at it.
     */
    function round(why) {
        why = typeof why === 'string' ? why : 'asked';
        if (!rounding) return roundNow(why);
        // one is under way in this very page: another follows it (one, however many were asked for), so that a round
        // asked for because the relays are back is not lost behind the one that began when the own relay opened
        if (!roundNext) roundNext = { why, done: rounding.then(() => { const next = roundNext; roundNext = null; return roundNow(next.why); }) };
        else if (roundNext.why === 'open') roundNext.why = why;
        return roundNext.done;
    }
    function roundNow(why) {
        const mine = lease(hands.lock || 'sealed-chat-send', async () => {
            const left = await flush();
            if (typeof hands.also === 'function') { try { await hands.also(why); } catch (e) { console.warn(TAG, 'sending again:', e); } }
            return { left };
        }).catch((e) => { console.warn(TAG, 'sending again:', e); });
        rounding = mine;
        mine.then(() => { if (rounding === mine) rounding = null; });
        return mine;
    }
    function roundSoon() {
        if (owedSoon || stopped) return;
        owedSoon = setTimeout(() => { owedSoon = null; round('open'); }, OWED_SOON);
    }
    function roundEvery() {
        if (owedEvery || stopped) return;
        owedEvery = setTimeout(() => { owedEvery = null; roundEvery(); round('timer'); }, jitter(OWED_EVERY));
    }
    /**
     * The engine's side of the outbox, handed over as the chat starts (any of it may be left out):
     *   db      the tables (store.js): what is owed is kept in its table "outbox"
     *   remine  (row, bits) → a promise of the row's event with that much work on it, signed again (null: it cannot)
     *   moved   (row, event): a row's event has a new id (the engine tells its message, so an unsend finds the box)
     *   also    (why) → a promise: what else is sent again in each round, under the same lease (why: see round)
     *   lock    the lease's name (one per app on a site)
     * → a promise of how many boxes are owed, once the table has been read.
     */
    function outbox(h = {}) {
        hands = { ...hands, ...h };
        const db = table();
        if (!db || !h.db) return Promise.resolve(owedHere.size);
        owedLoaded = false;
        // what this page owes already goes into the table; what the table holds from an earlier visit is this page's to send too
        const mine = [...owedHere.values()];
        return Promise.resolve(mine.length ? db.put('outbox', mine) : true).then(() => db.all('outbox')).then((rows) => {
            (rows || []).filter(aRow).forEach(r => { if (!owedHere.has(r.id)) owedHere.set(r.id, r); if ((r.n || 0) > owedSeq) owedSeq = r.n; });
            owedLoaded = true;
            if (owedHere.size) roundSoon();
            return owedHere.size;
        }, () => { owedLoaded = true; return owedHere.size; });
    }

    function start() {
        stopped = false;
        // v4.0: the browser's "online" (once: stop() and start() keep the one listener, which does nothing while stopped)
        if (!hooked && typeof root.addEventListener === 'function') { hooked = true; root.addEventListener('online', online); }
        RELAYS.forEach(connect);
        roundEvery();                                          // v4.0: the outbox
    }

    /** Close every socket on purpose (community switched off); start() reopens them. */
    function stop() {
        stopped = true;
        relays.forEach((entry) => {
            if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
            release(entry);                                    // v4.0: handlers off first (see connect)
            entry.status = 'closed';
        });
        subs.forEach(restedAll);
        [...pending.values()].forEach(finish);
        // v4.0: no more rounds of the outbox (what is owed stays written down for the next start)
        clearTimeout(owedSoon); clearTimeout(owedEvery);
        owedSoon = owedEvery = null;
        emitStatus();
    }

    /** Drop a named subscription on every relay. */
    function unsub(subId) {
        const s = subs.get(subId);
        if (!s || !subs.delete(subId)) return;
        restedAll(s);
        relays.forEach((entry, url) => {
            if (entry.status === 'open' && wants(s, url)) { try { entry.ws.send(JSON.stringify(['CLOSE', subId])); } catch {} }
        });
    }

    /**
     * One-shot query (history paging): events flow to onEvent until the first
     * relay says EOSE or `timeoutMs` passes, then the subscription closes.
     * Resolves the number of events delivered.
     * v4.0: it goes out under a name drawn at random. (The name was a counter, "once-17": it told every relay how many
     * questions this page had asked, of anyone, since it was opened.)
     */
    function subOnce(filters, onEvent, timeoutMs = 8000, opts = {}) {
        return new Promise((resolve) => {
            const subId = freshId();
            let n = 0, done = false, timer = null;
            const eoses = new Set(), closed = new Set();
            // opts.detail: resolve { n, eose, eoses, closed, raw } (eose false = no relay sent what it holds: "none" is not
            // known. v4.0: a relay that refused the question, CLOSED, is in `closed` and does not make eose true.
            // raw: { url: { n, floor } }: how many events each relay sent for it, met before or not, and the oldest time
            // among them: n counts only what was new to this page)
            const finish = () => {
                if (done) return;
                done = true; clearTimeout(timer);
                const raw = {}, s = subs.get(subId);
                if (s) s.raw.forEach((v, u) => { raw[u] = { n: v.n, floor: v.floor }; });
                unsub(subId);
                resolve(opts.detail ? { n, eose: eoses.size > 0, eoses: [...eoses], closed: [...closed], raw } : n);
            };
            timer = setTimeout(finish, timeoutMs);
            // opts.idle (v4.0): the time counts from the last thing a relay sent for it, not from the question: an answer
            // of five hundred photo parts takes as long as the line needs, and is not cut off while it is still coming
            const heard = opts.idle ? () => { if (done) return; clearTimeout(timer); timer = setTimeout(finish, timeoutMs); } : null;
            // opts.all: wait for every asked relay that is open (not just the first to say EOSE) before finishing
            const everyone = () => [...relays.entries()].every(([u, e]) => e.status !== 'open' || (opts.only && !opts.only.includes(u)) || eoses.has(u) || closed.has(u));
            sub(subId, filters, (ev, url) => { n++; onEvent(ev, url); }, (url, how) => {
                (how === 'EOSE' ? eoses : closed).add(url);
                if (everyone() || (!opts.all && how === 'EOSE')) finish();
            }, { ...opts, eoseAll: true, once: true, heard });
        });
    }
    /** Is this relay connected right now? */
    const isOpen = (url) => relays.get(url)?.status === 'open';

    /**
     * v3.44: one event to relays outside the pool, each on a socket of its own that closes after the answer
     * (deletion requests for old-style events still reach the relay the pool used to include). → [ok per url]
     */
    function publishOnce(urls, event, timeoutMs = 6000) {
        return Promise.all((urls || []).map(url => new Promise((resolve) => {
            let ws = null, done = false;
            const finish = (ok) => { if (done) return; done = true; clearTimeout(timer); try { if (ws) ws.close(); } catch {} resolve(ok); };
            const timer = setTimeout(() => finish(false), timeoutMs);
            try { ws = new WebSocket(url); } catch { finish(false); return; }
            ws.onopen = () => { try { ws.send(JSON.stringify(['EVENT', event])); } catch { finish(false); } };
            ws.onmessage = (m) => { let d; try { d = JSON.parse(m.data); } catch { return; } if (d[0] === 'OK' && d[1] === event.id) finish(!!d[2]); };
            ws.onerror = () => finish(false);
            ws.onclose = () => finish(false);
        })));
    }

    /**
     * Phones freeze sockets in the background and hand back a dead "open"
     * one: ask each open relay for one event and close any that stays silent
     * for 6 s, so the normal reconnect + subscription replay kicks in.
     *
     * v4.0: each relay is asked under a name of its own and answers for itself. The name was the clock in
     * milliseconds, the same for every relay asked in that millisecond: the first answer counted for the last relay
     * only, and six seconds after every return to the tab the other, healthy sockets were closed and dialled again
     * (each one replaying every subscription). What counts as the answer: anything the socket says under the probe's
     * own name, at once; and anything at all it says from a second after the question (a relay that passes over the
     * question but goes on talking is alive). Not what it says under another name in that first second: frames that
     * waited in a frozen page arrive right after the question and prove nothing. A relay that stays silent is let go
     * and dialled at once, without waiting for the browser to notice.
     */
    function checkAlive() { relays.forEach((entry, url) => probe(url, entry)); }
    /** Ask one relay whether its socket is alive (see checkAlive). */
    function probe(url, entry) {
        if (entry.status !== 'open' || entry.probe) return;
        const p = { id: `alive-${randomId()}`, timer: null, grace: null, late: false };
        entry.probe = p;
        // v3.43: asks for one presence ping (never stored, so the answer is a bare EOSE and names nothing)
        try { entry.ws.send(JSON.stringify(['REQ', p.id, { kinds: [21059], limit: 1 }])); } catch { /* silence, then */ }
        p.grace = setTimeout(() => { p.late = true; }, PROBE_GRACE_MS);
        p.timer = setTimeout(() => {
            if (entry.probe !== p) return;
            console.warn(TAG, url, 'silent after resume, reconnecting');
            lost(url, entry, true);
        }, PROBE_MS);
    }

    /**
     * v4.0: ask one relay which events of a set this device lacks (NIP-77, negentropy). sync.js holds the
     * conversation; this side lends it the relay's socket and hears its frames for it.
     *   filter   the set, as any question names one ({ kinds, '#p', since, until })
     *   have     [{ id, ts }]: what this device holds of it (ts: the event's own time)
     *   opts     for sync.js (firstMs, timeoutMs, maxRounds)
     * → a promise of { ok: true, need: [ids, the oldest first], extra: [ids only this device has], rounds }
     *   or { ok: false, error, why }:
     *     'refused'  the relay does not do this (NEG-ERR, or a NOTICE saying so): read it the old way
     *     'silent'   it is alive and never began to answer: it does not know the question: the old way too
     *     'lost'     its socket went, was not open, or may be dead (it is checked): nothing is concluded
     *     'failed'   anything else (a garbled answer, a session the relay gave up on): try again later
     */
    function reconcile(url, filter, have, opts = {}) {
        const entry = relays.get(url);
        const no = (error, why) => Promise.resolve({ ok: false, error, why });
        if (!NS.sync || typeof NS.sync.session !== 'function' || !NS.sync.available()) return no('nothing on this page to reconcile with', 'failed');
        if (!entry || entry.status !== 'open') return no('not connected', 'lost');
        const ws = entry.ws, id = freshId();
        const rec = { url, ws, s: null, heard: false, why: null, rx: entry.rx || 0 };
        sessions.set(id, rec);
        rec.s = NS.sync.session(id, filter, have, (frame) => { if (entry.ws !== ws) throw new Error('the socket is gone'); ws.send(JSON.stringify(frame)); }, { firstMs: NEG_FIRST_MS, ...opts });
        // a relay that has never answered one of these: is its socket alive at all? Its answer to that makes silence
        // on this one mean "I do not know the question", not a dead line
        if (!entry.negOk) probe(url, entry);
        return rec.s.done.then((r) => {
            sessions.delete(id);
            if (r.ok) return r;
            let why = rec.why;
            if (!why) {
                if (r.error === 'timeout' && !rec.heard) {
                    // it never began to answer. A relay that has answered one before, or a socket that has said nothing
                    // at all since, may simply be a dead line: nothing is concluded about the relay, and the line is checked
                    if (entry.negOk || entry.ws !== ws || (entry.rx || 0) === rec.rx) { why = 'lost'; if (entry.ws === ws) probe(url, entry); }
                    else why = 'silent';
                } else why = 'failed';
            }
            return { ...r, why };
        });
    }

    /** v4.0: the last thing each relay said in words (NOTICE): { url: { text, at } }, for a state line. */
    function notices() {
        const out = {};
        relays.forEach((entry, url) => { if (entry.notice) out[url] = { text: entry.notice.text, at: entry.notice.at }; });
        return out;
    }

    function onStatus(cb) { statusCbs.push(cb); cb({ connected: connectedCount(), total: RELAYS.length }); }

    const api = {
        start, stop, sub, unsub, subOnce, publish, publishDetailed, publishOnce, onStatus, connectedCount, checkAlive, notices, forget, isOpen, OWN, RELAYS, CLEANUP,
        reconcile,                                             // v4.0: catching up
        owe, paid, owed, flush, round, outbox, lease,          // v4.0: the outbox
        get stopped() { return stopped; }
    };

    /**
     * v4.0: read the host's configuration: as this file loads (the host sets SealedChat.config first), and again if the
     * host hands one in afterwards (SealedChat.configure: a page whose host file arrived late). A new list of relays is
     * used from the next start().
     */
    const urls = (v) => (Array.isArray(v) ? v.filter(u => typeof u === 'string' && /^wss?:\/\//.test(u)) : []);
    function setup() {
        const cfg = NS.config || {}, r = cfg.relays || {};
        const all = urls(r.all);
        RELAYS = all.length ? all : PUBLIC_RELAYS.slice();
        OWN = RELAYS.includes(r.own) ? r.own : RELAYS[0];      // (one of the pool: it is asked like the others)
        CLEANUP = urls(r.cleanup);
        AUTH = r.auth === 'anonymous' ? 'anonymous' : null;    // v4.0 (anything else: a relay's AUTH is not answered)
        api.RELAYS = RELAYS; api.OWN = OWN; api.CLEANUP = CLEANUP;
        const alias = cfg.globals && cfg.globals.pool;
        TAG = `[${typeof alias === 'string' && alias ? alias : 'SealedChat.pool'}]`;
        if (typeof alias === 'string' && alias) root[alias] = api;   // the name the page's other code knows it by
    }
    NS.pool = api;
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
