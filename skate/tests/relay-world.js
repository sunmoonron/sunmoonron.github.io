/**
 * A small Nostr relay world for the chat tests (v3.43 sealed chat).
 *
 * Every relay URL keeps its own store. A REQ is answered from it by filter
 * (ids, kinds, authors, #p #g #e, since, until, limit newest first), then
 * EOSE; later events reach open subscriptions; a kind 5 deletes the same
 * author's events; ephemeral kinds (20000-29999) are passed on, never kept;
 * every event's id and signature are checked. The site's own relay applies
 * the app's write policy as the real one does (dell-nix modules/relays.nix):
 * kinds, NIP-13 work, one mailbox tag on sealed boxes, 64 KB.
 *
 * It also writes down everything asked and everything published, so a test
 * can check what a relay could learn.
 *
 * v4.0: every relay also answers NIP-77 (negentropy: "which of these events do I lack?") unless it is named in
 * `noNeg`, in which case it says what relay.primal.net says ("negentropy disabled"). The answer is the plainest
 * one the protocol allows: the full list of ids the relay holds for the filter, in one message. A real strfry
 * answers large sets in fingerprints over several rounds; the app's side of that is the library's own code.
 *
 * v4.0 (the transport): relays can also be made to misbehave the way real ones do, while a test runs: ask for more
 * work on a kind (needs), call the next events too many (limit), refuse the next questions (refuse), go silent on the
 * sockets that are open (freeze), say any frame of their own accord (say), ask who is there (challenge). And
 * mined() makes a box with the work really done on it, as the app sends them.
 *
 * v4.0 (the outbox): an event can be lost on its way to a relay (lose): not kept, not passed on, not answered.
 *
 * v4.0 (catching up): every frame a relay sends is written down (log.sent, and sent() to count them: "nothing was
 * downloaded again" is a count of EVENT frames); a relay can answer with fewer events than it was asked for, as real
 * ones do (cap); and one can pass over a negentropy question without a word (deaf), as a relay that has never heard
 * of it would. A relay can also pass over some questions without a word while it goes on answering the rest (mute).
 */
const fs = require('fs');
const path = require('path');

const N = new Function(fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'js', 'nostr.bundle.js'), 'utf8') + '\n; return NostrTools;')();
const OWN = 'wss://skate-relay.ronishbhatt.com';
const PUBLIC = ['wss://nostr.mom', 'wss://nos.lol', 'wss://relay.primal.net'];
const CLEANUP = ['wss://relay.damus.io'];   // the relay the pool used before v3.44: old events there still get deletion requests
const MAILBOX = 'aa6d5f74f41ae1b62ec9a51c24217cb772b39379550903b1738c6d3fcb66b217';
const BULK = 'b21288ff0751dbe72e4da29b29316e1045d253d25016e1ae71a024d97c4a8ffb';
const SKATE_KINDS = { 42: 8, 4: 8, 20104: 8, 1059: 8, 21059: 8, 1111: 12, 7: 16, 30023: 20, 30142: 20, 5: 8, 30000: 0, 30001: 0 };

function powBits(id) {
    let bits = 0;
    for (const ch of id) {
        const n = parseInt(ch, 16);
        if (Number.isNaN(n)) return 0;
        if (n === 0) { bits += 4; continue; }
        return bits + (4 - n.toString(2).length);
    }
    return bits;
}
const committed = (ev) => { const t = (ev.tags || []).find(x => x[0] === 'nonce' && x.length >= 3); return t ? parseInt(t[2], 10) || 0 : 0; };
/**
 * v4.0: a box (or any event) with the work really done on it, signed: what the app itself sends. The tests' usual
 * boxes only carry the tag (['nonce', '1', '8'] and whatever id comes out): the app reads those last.
 */
function mined(tpl, sk, bits = 8) {
    const nonce = ['nonce', '0', String(bits)];
    const t = { ...tpl, pubkey: N.getPublicKey(sk), tags: [...tpl.tags, nonce] };
    for (let i = 0; powBits(N.getEventHash(t)) < bits; i++) nonce[1] = String(i);
    return N.finalizeEvent(t, sk);
}

/** The own relay's write policy (mirrors the Python one). → [ok, message] */
function ownPolicy(ev) {
    const need = SKATE_KINDS[ev.kind];
    if (need === undefined) return [false, `blocked: kind ${ev.kind} not accepted here`];
    if (ev.kind === 1059 || ev.kind === 21059) {
        if (JSON.stringify(ev).length > 65536) return [false, 'blocked: sealed box too large'];
        const ps = (ev.tags || []).filter(t => t[0] === 'p');
        const allowed = ev.kind === 1059 ? [MAILBOX, BULK] : [MAILBOX];
        if (ps.length !== 1 || !allowed.includes(ps[0][1])) return [false, 'blocked: sealed boxes go to the app mailbox only'];
    }
    if (ev.created_at > Date.now() / 1000 + 900) return [false, 'invalid: created_at is too far in the future'];
    if (committed(ev) < need) return [false, `pow: nonce tag must commit to at least ${need} bits`];
    if (powBits(ev.id) < need) return [false, `pow: kind ${ev.kind} needs ${need} bits of proof-of-work`];
    return [true, ''];
}

function matches(f, ev) {
    if (f.ids && !f.ids.includes(ev.id)) return false;
    if (f.kinds && !f.kinds.includes(ev.kind)) return false;
    if (f.authors && !f.authors.includes(ev.pubkey)) return false;
    if (f.since !== undefined && ev.created_at < f.since) return false;
    if (f.until !== undefined && ev.created_at > f.until) return false;
    for (const [k, vals] of Object.entries(f)) {
        if (k[0] !== '#') continue;
        const name = k.slice(1);
        if (!(ev.tags || []).some(t => t[0] === name && vals.includes(t[1]))) return false;
    }
    return true;
}

/** A negentropy varint: base 128, the high bit set on every byte but the last. */
function negVarInt(n) {
    if (n === 0) return [0];
    const o = [];
    while (n !== 0) { o.push(n & 127); n = Math.floor(n / 128); }
    o.reverse();
    for (let i = 0; i < o.length - 1; i++) o[i] |= 128;
    return o;
}
/** One negentropy message saying "up to the end of time I hold exactly these ids" (protocol v1: 0x61). */
function negIdList(ids) {
    const head = [0x61, 0, 0, 2, ...negVarInt(ids.length)];       // version; bound = infinity (time 0, no id prefix); mode 2 = id list; how many
    return Buffer.concat([Buffer.from(head), ...ids.map(id => Buffer.from(id, 'hex'))]).toString('hex');
}

function world({ policy = true, down = [], noNeg = [] } = {}) {
    const stores = new Map([OWN, ...PUBLIC, ...CLEANUP].map(u => [u, new Map()]));
    const live = new Set();                      // { url, ws, id, filters, sock }
    const socks = new Set();                     // every socket open now: { url, ws, who, frozen }
    const limits = new Map();                    // url → how many more events it calls too many
    const refusals = [];                         // questions to refuse: { url, left, reason, match }
    const mutes = [];                            // questions to pass over without a word: { url, on, match }
    const log = { reqs: [], published: [], rejected: [], connections: [], negs: [], auths: [], lost: [], sent: [] };
    /** One frame from a relay to a page, written down first: { url, who, type, id (the subscription it is for, or the event of an OK) }. */
    const tell = (sock, frame) => { log.sent.push({ url: sock.url, who: sock.who, type: frame[0], id: typeof frame[1] === 'string' ? frame[1] : null }); sock.ws.send(JSON.stringify(frame)); };

    function store(url) { if (!stores.has(url)) stores.set(url, new Map()); return stores.get(url); }
    function accept(url, ev) {
        const st = store(url);
        if (ev.kind === 5) {
            for (const t of ev.tags || []) if (t[0] === 'e' && st.get(t[1])?.pubkey === ev.pubkey) st.delete(t[1]);
        }
        const ephemeral = ev.kind >= 20000 && ev.kind < 30000;
        // addressable events (30000-39999): one per author, kind and d tag, the newest (a tie: the lower id), as relays keep them
        if (ev.kind >= 30000 && ev.kind < 40000) {
            const d = (ev.tags || []).find(t => t[0] === 'd')?.[1] || '';
            for (const [id, old] of st) {
                if (old.pubkey !== ev.pubkey || old.kind !== ev.kind || ((old.tags || []).find(t => t[0] === 'd')?.[1] || '') !== d) continue;
                if (old.created_at > ev.created_at || (old.created_at === ev.created_at && old.id < ev.id)) return;   // what is kept is newer
                st.delete(id);
            }
        }
        if (!ephemeral) st.set(ev.id, ev);
        for (const s of live) if (s.url === url && !(s.sock && s.sock.frozen) && s.filters.some(f => matches(f, ev))) { try { tell(s.sock, ['EVENT', s.id, ev]); } catch {} }
    }
    const api = {
        N, OWN, PUBLIC, MAILBOX, BULK, log, stores,
        /** v3.51: on, a relay takes what is sent and passes it on, but never says OK (an answer lost on the way). */
        silent: false,
        /** v4.0: events lost on their way: w.lose = (ev, url) => true for one the relay never gets (log.lost says which). null: none. */
        lose: null,
        /** v4.0: relays that refuse negentropy from now on (the option of the same name sets them from the start). */
        noNeg: [],
        /** v4.0: relays that pass over a negentropy question without a word (a relay that has never heard of it). */
        deaf: [],
        /** v4.0: the most events a relay sends for one filter, whatever limit it was asked with: w.cap[url] = 100. */
        cap: {},
        /** v4.0: how many frames the relays have sent so far that `pick` accepts ({ url, who, type, id }); with no pick, all of them. */
        sent(pick = null) { return pick ? log.sent.filter(pick).length : log.sent.length; },
        /** v4.0: the bits of work a relay wants on a kind from now on, whatever it wanted before: w.needs[url] = { 1059: 12 }. */
        needs: {},
        /** v4.0: a relay that asks who is there (AUTH) on every new socket: w.challenge[url] = 'some text'. What it is answered: log.auths. */
        challenge: {},
        /** v4.0: the next `n` events this relay is sent are "rate-limited:" (not kept). */
        limit(url, n = 1) { limits.set(url, n); },
        /** v4.0: the next `n` questions (REQ) this relay is asked are refused with CLOSED (Infinity: until the function this returns is called); `match(id, filters)` picks which. */
        refuse(url, n = 1, reason = 'rate-limited: slow down', match = null) { const r = { url, left: n, reason, match }; refusals.push(r); return () => { r.left = 0; }; },
        /** v4.0: questions (REQ) this relay passes over without a word, until the function this returns is called; `match(id, filters)` picks which. Everything else it answers as ever. */
        mute(url, match = null) { const m = { url, on: true, match }; mutes.push(m); return () => { m.on = false; }; },
        /** v4.0: the sockets open to this relay now say nothing more and hear nothing (a phone's dead socket that still looks open). New ones work. */
        freeze(url) { for (const s of socks) if (s.url === url) s.frozen = true; },
        /** v4.0: relays that are down (the option of the same name, as a list a test can change: push a relay, empty it again). */
        down,
        /** v4.0: close the sockets open to this relay now (with w.down.push(url) first, it stays away). */
        drop(url) {
            for (const s of [...socks]) {
                if (s.url !== url) continue;
                socks.delete(s);
                for (const l of [...live]) if (l.sock === s) live.delete(l);
                try { s.ws.close(); } catch {}
            }
        },
        /** v4.0: a frame of the relay's own accord, to every socket open to it (an event nobody asked it for, a NOTICE). */
        say(url, frame) { for (const s of socks) if (s.url === url && !s.frozen) { try { tell(s, frame); } catch {} } },
        /** Put events on relays before anyone connects ('all' or a list of urls). */
        seed(events, urls = 'all') { for (const u of urls === 'all' ? [...stores.keys()] : urls) for (const ev of events) store(u).set(ev.id, ev); },
        /** An event published by someone outside the test's browsers (an old app, say): kept and passed to live subscriptions. */
        inject(ev, urls = [OWN]) { for (const u of urls) accept(u, ev); },
        events(url = OWN) { return [...store(url).values()]; },
        has(id, url = OWN) { return store(url).has(id); },
        /** Every REQ filter any page sent, as JSON text (to look for a key in). */
        asked() { return JSON.stringify(log.reqs); },
        /** Route a browser context's relay sockets here; `who` labels what it asks (log.reqs[].who). */
        async attach(context, who = '') {
            await context.routeWebSocket(/^wss:\/\//, (ws) => {
                const url = ws.url().replace(/\/+$/, '');
                log.connections.push(url);
                if (down.includes(url)) { ws.close(); return; }
                const mine = new Set();
                const negs = new Map();                      // negentropy sessions of this socket: id → filter
                const sock = { url, ws, who, frozen: false };
                socks.add(sock);
                if (api.challenge[url]) tell(sock, ['AUTH', api.challenge[url]]);
                ws.onMessage((raw) => {
                    if (sock.frozen) return;
                    let m;
                    try { m = JSON.parse(raw); } catch { return; }
                    if (m[0] === 'REQ') {
                        const [, id, ...filters] = m;
                        log.reqs.push({ url, filters, who, id });
                        for (const s of mine) if (s.id === id) { live.delete(s); mine.delete(s); }
                        if (mutes.some(x => x.url === url && x.on && (!x.match || x.match(id, filters)))) return;
                        const no = refusals.find(x => x.url === url && x.left > 0 && (!x.match || x.match(id, filters)));
                        if (no) { no.left--; tell(sock, ['CLOSED', id, no.reason]); return; }
                        const out = new Map();
                        for (const f of filters) {
                            const hits = [...store(url).values()].filter(ev => matches(f, ev)).sort((a, b) => b.created_at - a.created_at);
                            const most = Math.min(f.limit !== undefined ? f.limit : Infinity, api.cap[url] !== undefined ? api.cap[url] : Infinity);
                            for (const ev of hits.slice(0, most)) out.set(ev.id, ev);
                        }
                        for (const ev of out.values()) tell(sock, ['EVENT', id, ev]);
                        tell(sock, ['EOSE', id]);
                        const s = { url, ws, id, filters, sock };
                        live.add(s); mine.add(s);
                    } else if (m[0] === 'CLOSE') {
                        for (const s of mine) if (s.id === m[1]) { live.delete(s); mine.delete(s); }
                    } else if (m[0] === 'NEG-OPEN' || m[0] === 'NEG-MSG') {
                        // v4.0: which ids do I hold for this filter (limit does not apply: it is a set, not a page)
                        if (api.deaf.includes(url)) return;
                        if (noNeg.includes(url) || api.noNeg.includes(url)) { tell(sock, ['NOTICE', 'ERROR: bad msg: negentropy disabled']); return; }
                        if (m[0] === 'NEG-OPEN') { negs.set(m[1], m[2] || {}); log.negs.push({ url, filter: m[2], who, id: m[1] }); }
                        const f = negs.get(m[1]);
                        if (!f) { tell(sock, ['NEG-ERR', m[1], 'closed: no such session']); return; }
                        const { limit, ...set } = f;
                        const hits = [...store(url).values()].filter(ev => matches(set, ev)).sort((a, b) => (a.created_at - b.created_at) || (a.id < b.id ? -1 : 1));
                        tell(sock, ['NEG-MSG', m[1], negIdList(hits.map(ev => ev.id))]);
                    } else if (m[0] === 'NEG-CLOSE') {
                        negs.delete(m[1]);
                    } else if (m[0] === 'AUTH') {
                        log.auths.push({ url, ev: m[1], who });
                        tell(sock, ['OK', m[1] && m[1].id, true, '']);
                    } else if (m[0] === 'EVENT') {
                        const ev = m[1];
                        if (api.lose && ev && api.lose(ev, url)) { log.lost.push({ url, ev }); return; }
                        let ok = false;
                        try { ok = N.verifyEvent(ev); } catch {}
                        if (!ok) { tell(sock, ['OK', ev && ev.id, false, 'invalid: bad signature']); return; }
                        const refused = (msg) => { log.rejected.push({ url, ev, msg }); tell(sock, ['OK', ev.id, false, msg]); };
                        if ((limits.get(url) || 0) > 0) { limits.set(url, limits.get(url) - 1); refused('rate-limited: slow down'); return; }
                        const need = (api.needs[url] || {})[ev.kind];
                        if (need && (committed(ev) < need || powBits(ev.id) < need)) { refused(`pow: kind ${ev.kind} needs ${need} bits of proof-of-work`); return; }
                        const [pass, msg] = policy && url === OWN ? ownPolicy(ev) : [true, ''];
                        if (!pass) { log.rejected.push({ url, ev, msg }); tell(sock, ['OK', ev.id, false, msg]); return; }
                        log.published.push({ url, ev });
                        accept(url, ev);
                        if (!api.silent) tell(sock, ['OK', ev.id, true, '']);
                    }
                });
                ws.onClose(() => { for (const s of mine) live.delete(s); socks.delete(sock); });
            });
        }
    };
    return api;
}

module.exports = { world, N, OWN, PUBLIC, CLEANUP, MAILBOX, BULK, powBits, ownPolicy, matches, negIdList, negVarInt, mined };
