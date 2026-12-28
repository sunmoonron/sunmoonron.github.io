/**
 * SkateDmPeek — is a DM waiting, while the Chats section is off? (v3.32, sealed in v3.43)
 *
 * With Chats off the chat code is not loaded and no relay is connected, so a DM
 * (or the dev's reply to a feedback message) went unseen until Chats was opened
 * again. This asks the one question that fixes it, and nothing more:
 *
 *   - Only on a device that already holds a chat key (skate_identity_v1: the
 *     person has opened chat here before; cleared site data means no key, so no
 *     question), and only while "Allow DMs" is on. app.js decides that and loads
 *     this file; an ordinary visit never downloads it.
 *   - One websocket to the site's own relay, one read-only REQ, closed at EOSE.
 *     v3.43: the question names nobody. It asks for the sealed boxes of the
 *     app's shared mailbox (every app's, small ones only: photos live in a
 *     second mailbox this never reads) and, while apps that have not updated
 *     may still send old-style DMs, for those too, unfiltered. Nothing is
 *     published: no presence, no receipt. No other relay is asked.
 *   - The count is worked out here, on the device, the way the chat counts
 *     unread: messages from others, newer than the last time their thread was
 *     read on this device, muted people left out. Each box is tried with the
 *     device's own key (nostr.bundle.js and sealed.js, fetched only when there is
 *     something to try); a box that is not ours is remembered as such, and what
 *     ours said is remembered as a line (who, when, a message or not), so the
 *     next look only fetches the last few days. Nothing decrypted is shown: just numbers.
 *   - v4.0: the relay sends at most 500 events for a question. When that many came back there may be more below
 *     them, and a message among those would be missed while a number is shown: the look goes on from the oldest one
 *     (a page at a time, on the same socket) until an answer comes back short. If that cannot be done, there is no
 *     number. The question goes out under the name the chat itself asks under, so a relay cannot tell this look
 *     from an open chat by it; and after the first look its `since` is a whole hour, not the second of the last look.
 *
 * count() → { total, chats, dev, from: [pubkey, …] }   (dev = from the dev inbox key: replies to feedback)
 *         → null when the relay could not be asked (no number is better than a wrong one).
 */
window.SkateDmPeek = (() => {
    'use strict';

    const IDENTITY_KEY = 'skate_identity_v1', CHAT_KEY = 'skate_chat_v8', MUTED_KEY = 'skate_muted_v1';   // shared with chat-v2.js
    const PEEK_KEY = 'skate_dmpeek_v2';
    const MAILBOX = 'aa6d5f74f41ae1b62ec9a51c24217cb772b39379550903b1738c6d3fcb66b217';                // sealed.js MAILBOX
    const WRAP = 1059, DM_KIND = 4, WINDOW_S = 30 * 86400, REREAD_S = 2 * 86400 + 3600, WAIT_MS = 7000;
    const HEX64 = /^[0-9a-f]{64}$/;
    const SUB = 'skate-main';        // v4.0: the name of the chat's own main question (chat-host.js ns: 'skate'), not one of this check's own
    const FULL = 500, PAGES = 12;    // v4.0: an answer of this many may have been cut short; at most this many pages a look
    const hourDown = (s) => s - (s % 3600), hourUp = (s) => (s % 3600 ? s - (s % 3600) + 3600 : s);

    /** The chat key on this device, or null. */
    function identity() {
        try {
            const p = JSON.parse(localStorage.getItem(IDENTITY_KEY) || 'null');
            return p && HEX64.test(p.pk || '') && HEX64.test(p.sk || '') ? { pk: p.pk, sk: p.sk } : null;
        } catch { return null; }
    }

    /**
     * What the chat last saved on this device: when each DM thread was last read, who is muted, and (v3.46) which
     * conversations are accepted. Someone with no accepted conversation here is a request: it waits in Pending,
     * and rings nothing, here either.
     */
    function known(pk) {
        const lastRead = {}, muted = new Set(), accepted = new Set();
        try {
            const st = JSON.parse(localStorage.getItem(CHAT_KEY) || 'null');
            if (st && (!st.threadsOwner || st.threadsOwner === pk)) {
                for (const [who, t] of Object.entries(st.dmThreads || {})) {
                    lastRead[who] = Number(t && t.lastReadTs) || 0;
                    if (t && !(t.request && !t.accepted)) accepted.add(who);
                }
                // (v4.3: a conversation deleted or cleared here: what was in it before that is not waiting for anybody)
                for (const [k, at] of Object.entries(st.gone && typeof st.gone === 'object' ? st.gone : {})) {
                    const [kind, me, who] = k.split(':');
                    if (kind === 'dm' && who && me === pk.slice(0, 16)) lastRead[who] = Math.max(lastRead[who] || 0, Number(at) || 0);
                }
            }
        } catch { /* no saved chat: every DM in the window is new */ }
        try { (JSON.parse(localStorage.getItem(MUTED_KEY) || '[]') || []).forEach(k => muted.add(k)); } catch { /* nobody muted */ }
        return { lastRead, muted, accepted };
    }

    /**
     * What earlier looks found (for this key): { pk, at, seen: {short id: 1}, lines: {message id: {from, ts}}, gone: [message ids],
     * parts: {"<sender>|<photo id>": {of, got: [part numbers], ts, last}} (an old-style photo comes in numbered parts) }
     */
    function memory(pk) {
        try {
            const m = JSON.parse(localStorage.getItem(PEEK_KEY) || 'null');
            if (m && m.pk === pk && m.seen && m.lines) return { ...m, gone: Array.isArray(m.gone) ? m.gone : [], parts: m.parts || {} };
        } catch { /* start afresh */ }
        return { pk, at: 0, seen: {}, lines: {}, gone: [], parts: {} };
    }
    function keep(m, nowS) {
        const floor = nowS - WINDOW_S - REREAD_S;
        for (const [id, l] of Object.entries(m.lines)) if (!(l.ts > floor)) delete m.lines[id];
        for (const [k, p] of Object.entries(m.parts)) if (!(p.ts > floor)) delete m.parts[k];
        const ids = Object.keys(m.seen);
        if (ids.length > 6000) ids.slice(0, ids.length - 6000).forEach(id => delete m.seen[id]);
        m.gone = m.gone.slice(-2000);
        try { localStorage.setItem(PEEK_KEY, JSON.stringify(m)); } catch { /* full: next look starts over */ }
    }

    /**
     * One socket to the relay, for the questions of one look, one after the other.
     * → { ask(filters) → a promise of the events it sent for them, or null when it could not be asked; close() }
     */
    function line(relay) {
        let ws = null, dead = false, turn = null;            // turn: the question being answered { events, done }
        const end = (ok) => { const t = turn; turn = null; if (t) { clearTimeout(t.timer); t.done(ok ? [...t.events.values()] : null); } };
        const opened = new Promise((resolve) => {
            try { ws = new WebSocket(relay); } catch { dead = true; resolve(false); return; }
            ws.onopen = () => resolve(true);
            ws.onmessage = (m) => {
                let d;
                try { d = JSON.parse(m.data); } catch { return; }
                if (!Array.isArray(d) || d[1] !== SUB || !turn) return;
                if (d[0] === 'EVENT' && d[2] && typeof d[2].id === 'string') turn.events.set(d[2].id, d[2]);
                else if (d[0] === 'EOSE') end(true);
                else if (d[0] === 'CLOSED') end(false);
            };
            ws.onerror = ws.onclose = () => { dead = true; resolve(false); end(false); };
        });
        return {
            async ask(filters) {
                // (the socket has the same time to open as a question has to be answered)
                const up = await Promise.race([opened, new Promise(r => setTimeout(() => r(false), WAIT_MS))]);
                if (!up || dead) return null;
                return new Promise((done) => {
                    turn = { events: new Map(), done, timer: setTimeout(() => end(false), WAIT_MS) };
                    try { ws.send(JSON.stringify(['REQ', SUB, ...filters])); } catch { end(false); }
                });
            },
            close() {
                try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(['CLOSE', SUB])); } catch { /* closing anyway */ }
                try { if (ws) ws.close(); } catch { /* closed */ }
            }
        };
    }
    /**
     * Everything the relay holds for these filters, each paged down while its answers come back full (v4.0).
     * → the events, or null: it could not be asked, or not to the end (then nothing is known, and no number is shown).
     */
    async function ask(relay, filters) {
        const l = line(relay), all = new Map();
        try {
            const first = await l.ask(filters);
            if (!first) return null;
            first.forEach(e => all.set(e.id, e));
            for (const f of filters) {
                let got = first.filter(e => (f.kinds || []).includes(e.kind));
                let until = null, exact = false;                   // how far down this filter has been read
                for (let page = 0; got.length >= FULL; page++) {
                    if (page >= PAGES) return null;                 // more than a look is given: no number rather than a wrong one
                    const floor = Math.min(...got.map(e => Number(e.created_at)).filter(Number.isFinite));
                    if (!Number.isFinite(floor)) return null;
                    // the next page: from the oldest one of this page on, itself included (boxes share seconds), asked
                    // from the hour above it. A page that brought nothing older is asked to the second, then past it.
                    if (until === null || floor < until) { until = floor; exact = false; }
                    else if (exact || floor === until) { until -= 1; exact = true; }
                    else exact = true;
                    got = await l.ask([{ ...f, until: exact ? until : hourUp(until) }]);
                    if (!got) return null;
                    got.forEach(e => all.set(e.id, e));
                }
            }
            return [...all.values()];
        } finally { l.close(); }
    }

    const hexToBytes = (hex) => { const b = new Uint8Array(hex.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.substr(i * 2, 2), 16); return b; };
    const short = (id) => String(id).slice(0, 20);

    /**
     * opts: { relay, dev (the dev inbox pubkey), tools: () => Promise (loads window.NostrTools and window.SkateSeal), legacy (bool), now? }
     * Pure apart from the websocket and localStorage.
     */
    async function count(opts) {
        const id = identity();
        if (!id || !opts || !opts.relay) return null;
        const now = Number(opts.now) || Date.now();
        const nowS = Math.floor(now / 1000);
        const { lastRead, muted, accepted } = known(id.pk);
        const mem = memory(id.pk);
        // (v4.0: the first look asks from the second, as it always has; a later one from a whole hour: its `since` was
        // the second of the look before, less a fixed span, which named this device to the relay look after look)
        const since = mem.at ? hourDown(Math.max(nowS - WINDOW_S, mem.at - REREAD_S)) : nowS - WINDOW_S;
        const filters = [{ kinds: [WRAP], '#p': [MAILBOX], since, limit: FULL }];
        if (opts.legacy !== false) filters.push({ kinds: [DM_KIND], since: mem.at ? hourDown(Math.max(nowS - WINDOW_S, mem.at - 3600)) : nowS - WINDOW_S, limit: FULL });
        const events = await ask(opts.relay, filters);
        if (!events) return null;

        // a box not looked at before; an old-style DM to this key that could still be unread (one already read, or from
        // someone muted, is left unopened: when nothing else is new, the decryption code is not even fetched)
        const fresh = events.filter(e => e && typeof e.id === 'string' && !mem.seen[short(e.id)] && typeof e.content === 'string'
            && (e.kind === WRAP || (e.kind === DM_KIND && HEX64.test(e.pubkey || '') && e.pubkey !== id.pk && !muted.has(e.pubkey)
                && Array.isArray(e.tags) && e.tags.some(t => t[0] === 'p' && t[1] === id.pk)
                && Number.isFinite(e.created_at) && e.created_at * 1000 > (lastRead[e.pubkey] || 0) && e.created_at * 1000 < now + 600000)));
        if (fresh.length) {
            await opts.tools();
            const NT = window.NostrTools, S = window.SkateSeal;
            if (!NT || !NT.nip44 || !S) return null;
            const sk = hexToBytes(id.sk);
            const keys = {};
            const keyFor = (pk) => keys[pk] || (keys[pk] = NT.nip44.getConversationKey(sk, pk));
            /** one line per message from someone else (a reaction, an unsend or a photo part is not one) */
            const note = (msgId, from, ts, c) => {
                if (!c || typeof c !== 'object' || from === id.pk || !HEX64.test(from || '')) return;
                if (c.type === 'react' || c.type === 'attach') return;
                if (c.type === 'delete') { if (typeof c.to === 'string') mem.gone.push(c.to); return; }
                if (c.type === 'image') { if (typeof c.mid === 'string') mem.lines[c.mid] = { from, ts }; return; }
                mem.lines[msgId] = { from, ts };
            };
            const legacyEvent = (e) => {                     // an old-style DM to me, live or carried inside a sealed copy
                if (!e || e.kind !== DM_KIND || !HEX64.test(e.pubkey || '') || e.pubkey === id.pk) return;
                if (!(e.tags || []).some(t => t[0] === 'p' && t[1] === id.pk) || !Number.isFinite(e.created_at)) return;
                let c;
                try { c = JSON.parse(NT.nip44.decrypt(e.content, keyFor(e.pubkey))); } catch { return; }   // not ours to read
                if (c && c.type === 'attach') {              // one message once every part is here (as in the chat), filed under the last part's id
                    if (typeof c.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(c.id) || !(c.of >= 1 && c.of <= 24) || !(c.part >= 0 && c.part < c.of)) return;
                    const k = `${e.pubkey}|${c.id}`;
                    const p = mem.parts[k] || (mem.parts[k] = { of: c.of, got: [], ts: 0, last: null });
                    if (!p.got.includes(c.part)) p.got.push(c.part);
                    p.ts = Math.max(p.ts, e.created_at);
                    if (c.part === c.of - 1) p.last = e.id;
                    if (p.got.length >= p.of) mem.lines[p.last || e.id] = { from: e.pubkey, ts: p.ts };
                    return;
                }
                note(e.id, e.pubkey, e.created_at, c);
            };
            let turn = performance.now();
            for (const e of fresh) {
                // v4.0: a look can be several pages now: the page gets a turn every few boxes (each is a key agreement)
                if (performance.now() - turn > 10) { await new Promise(r => setTimeout(r, 0)); turn = performance.now(); }
                mem.seen[short(e.id)] = 1;
                if (e.kind === DM_KIND) { legacyEvent(e); continue; }
                const hit = S.trialDm(e, sk);
                if (!hit) continue;
                const r = S.unseal(hit.json, keyFor);
                if (!r || r.kind !== S.KIND.DM) continue;
                const p = (r.tags.find(t => t[0] === 'p') || [])[1];
                const c = r.c;
                if (r.pubkey !== id.pk) {                    // from someone else, to me
                    if (p !== id.pk) continue;
                    if (c.type === 'legacy') legacyEvent(c.ev);
                    else if (c.type === 'archive') { if (c.m && c.m.mine === true && !c.m.deleted && typeof c.m.id === 'string') note(c.m.id, r.pubkey, Math.floor(Number(c.m.ts) / 1000), { type: c.m.type }); }
                    else note(r.id, r.pubkey, r.created_at, c);
                    continue;
                }
                // my own copies: only the records of what others sent me count
                if (c.type === 'legacy') legacyEvent(c.ev);
                else if (c.type === 'archive' && c.m && !c.m.mine && !c.m.deleted && typeof c.m.id === 'string') note(c.m.id, p, Math.floor(Number(c.m.ts) / 1000), { type: c.m.type });
                else if (c.type === 'image' && c.as === p) note(null, p, r.created_at, c);
            }
        }
        mem.at = nowS;
        keep(mem, nowS);

        // from someone else, not muted, newer than that thread was last read here (and not dated in the future), not unsent
        const gone = new Set(mem.gone);
        const per = {};
        for (const [msgId, l] of Object.entries(mem.lines)) {
            if (gone.has(msgId) || muted.has(l.from) || !(l.ts * 1000 > (lastRead[l.from] || 0)) || l.ts * 1000 >= now + 600000) continue;
            const o = per[l.from] || (per[l.from] = { n: 0, ts: 0 });
            o.n++; o.ts = Math.max(o.ts, l.ts);
        }
        const devKey = HEX64.test(opts.dev || '') ? opts.dev : '';
        // on the dev's own device every DM is a feedback thread; for everyone else the dev's key is the reply to their feedback
        const isDevDevice = !!devKey && id.pk === devKey;
        let chats = 0, dev = 0;
        const from = [];
        Object.entries(per).sort((a, b) => b[1].ts - a[1].ts).forEach(([who, o]) => {
            if (isDevDevice || who === devKey) dev += o.n;
            else if (accepted.has(who)) { chats += o.n; from.push(who); }   // v3.46: a stranger's first message waits in Pending, unrung
        });
        return { total: chats + dev, chats, dev, from };
    }

    return { identity, count, MAILBOX };
})();

if (typeof module !== 'undefined') module.exports = window.SkateDmPeek;
