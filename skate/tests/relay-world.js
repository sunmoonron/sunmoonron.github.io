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

function world({ policy = true, down = [] } = {}) {
    const stores = new Map([OWN, ...PUBLIC, ...CLEANUP].map(u => [u, new Map()]));
    const live = new Set();                      // { url, ws, id, filters }
    const log = { reqs: [], published: [], rejected: [], connections: [] };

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
        for (const s of live) if (s.url === url && s.filters.some(f => matches(f, ev))) { try { s.ws.send(JSON.stringify(['EVENT', s.id, ev])); } catch {} }
    }
    const api = {
        N, OWN, PUBLIC, MAILBOX, BULK, log, stores,
        /** v3.51: on, a relay takes what is sent and passes it on, but never says OK (an answer lost on the way). */
        silent: false,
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
                ws.onMessage((raw) => {
                    let m;
                    try { m = JSON.parse(raw); } catch { return; }
                    if (m[0] === 'REQ') {
                        const [, id, ...filters] = m;
                        log.reqs.push({ url, filters, who });
                        for (const s of mine) if (s.id === id) { live.delete(s); mine.delete(s); }
                        const out = new Map();
                        for (const f of filters) {
                            const hits = [...store(url).values()].filter(ev => matches(f, ev)).sort((a, b) => b.created_at - a.created_at);
                            for (const ev of (f.limit !== undefined ? hits.slice(0, f.limit) : hits)) out.set(ev.id, ev);
                        }
                        for (const ev of out.values()) ws.send(JSON.stringify(['EVENT', id, ev]));
                        ws.send(JSON.stringify(['EOSE', id]));
                        const s = { url, ws, id, filters };
                        live.add(s); mine.add(s);
                    } else if (m[0] === 'CLOSE') {
                        for (const s of mine) if (s.id === m[1]) { live.delete(s); mine.delete(s); }
                    } else if (m[0] === 'EVENT') {
                        const ev = m[1];
                        let ok = false;
                        try { ok = N.verifyEvent(ev); } catch {}
                        if (!ok) { ws.send(JSON.stringify(['OK', ev && ev.id, false, 'invalid: bad signature'])); return; }
                        const [pass, msg] = policy && url === OWN ? ownPolicy(ev) : [true, ''];
                        if (!pass) { log.rejected.push({ url, ev, msg }); ws.send(JSON.stringify(['OK', ev.id, false, msg])); return; }
                        log.published.push({ url, ev });
                        accept(url, ev);
                        if (!api.silent) ws.send(JSON.stringify(['OK', ev.id, true, '']));
                    }
                });
                ws.onClose(() => { for (const s of mine) live.delete(s); });
            });
        }
    };
    return api;
}

module.exports = { world, N, OWN, PUBLIC, CLEANUP, MAILBOX, BULK, powBits, ownPolicy, matches };
