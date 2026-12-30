/**
 * SealedChat.seal: sealed chat (v3.43).
 * (v4.0: was skate/projects/js/sealed.js, SkateSeal. What is the app's own comes from the host:
 *    config.ns        the prefix of the labels that enter an HMAC here ('<ns>-check', '<ns>-wrap-key', '<ns>-wrap|…').
 *                     FROZEN once an app has sent a box: with another prefix no box of before can be found, opened
 *                     or unsent. The skating app's is 'skate'.
 *    config.mailbox   { main, bulk }: the two tags every box of the app carries. Left out, they are made from
 *                     config.app, the way the skating app's were: the public key of sha256('<app> sealed mailbox v1')
 *                     and of sha256('<app> sealed bulk v1'), a real point each, in case a relay checks p tags.
 *    config.globals.seal   a name this part is also known by on the page (the skating app: 'SkateSeal'))
 *
 * Every chat event (a DM, a group post, a reaction, an unsend, a photo part)
 * travels as a NIP-59 gift wrap: the outside is signed by
 * a key used once, carries one tag that every wrap of this app shares, and a
 * time drawn from the last two days. Who wrote it, to whom, in which group,
 * and what it says are inside, readable only with the right key. A relay (ours
 * included) sees a stream of same-sized sealed boxes in one mailbox.
 *
 *   wrap  (kind 1059, one-time key, ['p', MAILBOX])      NIP-44 to the recipient, or under the group's wrap key
 *    └ seal  (kind 13, signed by the author)              NIP-44 to the recipient, or under the group key
 *       └ rumor (unsigned: kind 14 DM / 42 group post)    the app's JSON payload, padded to a fixed size
 *
 * Finding one's own: the first 16 bytes of each wrap's NIP-44 nonce are random,
 * the last 16 are an HMAC of them under the wrap's key. A member tries each
 * group key (a few microseconds each) and, for DMs, one ECDH with the wrap's
 * key; without a key the nonce looks random, so DMs and the posts of
 * different groups cannot be told apart.
 *
 * Photo parts go to a second shared tag (BULK) so the "is a DM waiting"
 * check (dmpeek.js) can skip the heavy part; a small announcement in the
 * main mailbox stands for the photo there.
 *
 * Pure functions over window.NostrTools; no network, no storage.
 */
(function (root) {
    'use strict';

    const NS = (root.SealedChat = root.SealedChat || {});
    // v4.0: from the host (setup(), at the end of this file)
    let cfg = {}, APP = 'sealed-chat', PREFIX = 'sealed', CHECK = null, boxes = {};
    // (PING: the "I'm in this room" box apps sent until v3.48. Nothing makes or opens one any more (v4.0: the code that
    // did is gone); the kind is kept so that one from an app that old is known for what it is, and passed over.)
    const KIND = { WRAP: 1059, SEAL: 13, PING: 21059, DM: 14, GROUP: 42 };
    // A rumor is padded up to the first of these (bytes of its JSON), so the
    // size of a box says nothing about what is in it. 14336 is the most that
    // still makes a box under 32 KB after two layers of NIP-44 (Primal refuses
    // gift wraps over 32 KB; checked 2026-12-17), so every photo part and all
    // but the longest emoji-heavy messages are kept there too; 28672 is the
    // most that fits a 64 KB event (our relay, nos.lol).
    const BUCKETS = [512, 1024, 2048, 4096, 8192, 14336, 28672];
    const PART = 13500;        // base64 characters of a photo per part (its box: about 27 KB)
    const MAX_PARTS = 40;      // a photo of up to 540 000 characters (the app sends at most 420 000)
    const FULL = 14336;        // v4.3: the size every part of a photo is padded to, the last one too (opts.min)
    const SKEW = 2 * 86400;    // wrap and seal times are drawn from the last two days (NIP-59)
    const HEX64 = /^[0-9a-f]{64}$/;

    const NT = () => root.NostrTools || globalThis.NostrTools;   // (a test may stand up a fake window without it)
    const te = new TextEncoder();
    /**
     * A mailbox tag: the host's own, or the one made from the app's id. Worked out when first asked for (making one
     * needs NostrTools, which a page may load after this file) and kept.
     */
    function box(which, word) {
        if (!boxes[which]) {
            const own = cfg.mailbox && cfg.mailbox[which];
            boxes[which] = HEX64.test(own || '') ? own : NT().getPublicKey(sha256(te.encode(`${APP} sealed ${word} v1`)));
        }
        return boxes[which];
    }
    const mailbox = () => box('main', 'mailbox'), bulk = () => box('bulk', 'bulk');
    const now = () => Math.floor(Date.now() / 1000);
    const skewed = () => now() - Math.floor(Math.random() * SKEW);
    const bytesOf = (s) => te.encode(s).length;

    // ---------- SHA-256 and HMAC (small, synchronous) ----------
    const K = new Uint32Array([
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);
    function sha256(msg) {
        const len = msg.length;
        const total = ((len + 9 + 63) >> 6) << 6;
        const buf = new Uint8Array(total);
        buf.set(msg);
        buf[len] = 0x80;
        const dv = new DataView(buf.buffer);
        dv.setUint32(total - 8, Math.floor(len / 0x20000000));
        dv.setUint32(total - 4, (len << 3) >>> 0);
        const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
        const W = new Uint32Array(64);
        for (let off = 0; off < total; off += 64) {
            for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
            for (let i = 16; i < 64; i++) {
                const a = W[i - 15], b = W[i - 2];
                const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
                const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
                W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
            }
            let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
            for (let i = 0; i < 64; i++) {
                const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
                const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
                const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
                const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
                h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
            }
            H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
        }
        const out = new Uint8Array(32);
        const odv = new DataView(out.buffer);
        for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
        return out;
    }
    function hmac(key, msg) {
        if (key.length > 64) key = sha256(key);
        const inner = new Uint8Array(64 + msg.length), outer = new Uint8Array(96);
        for (let i = 0; i < 64; i++) { const k = key[i] || 0; inner[i] = k ^ 0x36; outer[i] = k ^ 0x5c; }
        inner.set(msg, 64);
        outer.set(sha256(inner), 64);
        return sha256(outer);
    }
    const hex = (b) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

    // ---------- keyed nonces: "is this box mine?" without opening it ----------
    // (CHECK: the bytes of '<ns>-check', see setup())
    function tagFor(key, r16) {
        const m = new Uint8Array(CHECK.length + 16);
        m.set(CHECK);
        m.set(r16, CHECK.length);
        return hmac(key, m).subarray(0, 16);
    }
    function keyedNonce(key) {
        const r = new Uint8Array(16);
        crypto.getRandomValues(r);
        const n = new Uint8Array(32);
        n.set(r);
        n.set(tagFor(key, r), 16);
        return n;
    }
    /** The 32-byte NIP-44 v2 nonce at the front of a payload, or null. */
    function nonceOf(content) {
        if (typeof content !== 'string' || content.length < 132) return null;
        let bin;
        try { bin = atob(content.slice(0, 44)); } catch { return null; }
        if (bin.length < 33 || bin.charCodeAt(0) !== 2) return null;
        const n = new Uint8Array(32);
        for (let i = 0; i < 32; i++) n[i] = bin.charCodeAt(1 + i);
        return n;
    }
    function matches(key, nonce) {
        const t = tagFor(key, nonce.subarray(0, 16));
        let diff = 0;
        for (let i = 0; i < 16; i++) diff |= t[i] ^ nonce[16 + i];
        return diff === 0;
    }
    function openWith(content, key) {
        try { return NT().nip44.decrypt(content, key); } catch { return null; }
    }

    // ---------- keys ----------
    /** A group's wrap key, from the group key (the seal layer keeps the group key itself). */
    const groupWrapKey = (groupKey) => hmac(groupKey, te.encode(`${PREFIX}-wrap-key`));
    /**
     * The one-time key of a wrap I send, derived from my key and the message, so
     * that any of my devices can later sign the NIP-09 request that removes it
     * (unsend) without anyone else being able to tell whose it was.
     */
    function wrapSecret(mySk, label) {
        for (let i = 0; i < 4; i++) {
            const sk = hmac(mySk, te.encode(`${PREFIX}-wrap|${label}|${i}`));
            try { NT().getPublicKey(sk); return sk; } catch { /* out of range: next */ }
        }
        return NT().generateSecretKey();
    }

    // ---------- building ----------
    /** pad the payload so the rumor's JSON is exactly one of BUCKETS long (the field "_" is filler, never read) */
    function rumorOf(pubkey, kind, tags, payload, createdAt, min = 0) {
        const body = { ...payload };
        delete body._;
        const make = (p) => ({ pubkey, created_at: createdAt, kind, tags, content: JSON.stringify(p) });
        const size = (p) => bytesOf(JSON.stringify({ ...make(p), id: '0'.repeat(64) }));
        const base = size(body);
        const target = BUCKETS.find(b => b >= base + 10 && b >= min);
        if (!target) throw new Error('message too large to seal');
        body._ = ' '.repeat(target - base - 10);
        if (size(body) > target) body._ = body._.slice(0, Math.max(0, body._.length - (size(body) - target)));
        const r = make(body);
        r.id = NT().getEventHash(r);
        return r;
    }
    function sealOf(rumor, authorSk, key) {
        return NT().finalizeEvent({ kind: KIND.SEAL, created_at: skewed(), tags: [], content: NT().nip44.encrypt(JSON.stringify(rumor), key) }, authorSk);
    }
    /**
     * v4.3: the end a box shows on the outside. Later than the real one, which travels inside and is what devices go
     * by: up to the next step of a grid, and up to two steps more by chance, drawn for each box. To the second it
     * gave away when the message was written (the box's own time is blurred on purpose), and which two boxes are the
     * two copies of one private message.
     */
    function outerEnd(exp) {
        const left = exp - now(), step = left <= 7200 ? 900 : left <= 2 * 86400 ? 3600 : 21600;
        return (Math.ceil(exp / step) + Math.floor(Math.random() * 3)) * step;
    }
    function wrapOf(innerJson, key, wrapSk, kind, p, createdAt, exp) {
        // v3.46: a box of a disappearing conversation carries a NIP-40 expiration, so relays drop it then too
        const tags = [['p', p]];
        if (Number.isInteger(exp) && exp > 0) tags.push(['expiration', String(outerEnd(exp))]);
        return {
            sk: wrapSk,
            tpl: { kind, pubkey: NT().getPublicKey(wrapSk), created_at: createdAt, tags, content: NT().nip44.encrypt(innerJson, key, keyedNonce(key)) }
        };
    }

    /**
     * A DM: one rumor, sealed and wrapped twice, to them and to me (my other
     * devices and a restored backup read my side from that copy).
     * opts: { at (rumor time, s), p (mailbox tag), label (wrap-key label), selfOnly (an archive copy for me alone),
     *         peerOnly (v3.46: no copy for me, e.g. an invite), exp (v3.46: when it ends, s; the box says later: outerEnd),
     *         part (v4.3: which part of a photo: each is signed with a key of its own, so that on a relay they are boxes
     *         like any others and not "the parts of something"), min (v4.3: padded to this size at least) }
     * → { id, rumor, wraps: [{ to, sk, tpl }] }   (templates unsigned: the caller mines and signs with sk)
     */
    function dm(mySk, myPk, toPk, payload, opts = {}) {
        const rumor = rumorOf(myPk, KIND.DM, [['p', toPk]], payload, opts.at || now(), opts.min);
        const label = opts.label || rumor.id, own = opts.part === undefined ? label : `${label}|${opts.part}`;
        const wraps = [];
        for (const who of opts.selfOnly ? [myPk] : opts.peerOnly ? [toPk] : [toPk, myPk]) {
            const seal = sealOf(rumor, mySk, NT().nip44.getConversationKey(mySk, who));
            const wsk = wrapSecret(mySk, `${own}|${who}`);
            const w = wrapOf(JSON.stringify(seal), NT().nip44.getConversationKey(wsk, who), wsk, KIND.WRAP, opts.p || mailbox(), skewed(), opts.exp);
            wraps.push({ to: who === myPk ? 'me' : who, sk: w.sk, tpl: w.tpl });
        }
        return { id: rumor.id, rumor, label, part: opts.part, wraps };
    }
    /** A group post: sealed under the group key, wrapped under its wrap key; every member opens the one copy. (opts.wsk, v4.2: the key it is signed with outside, where both sides must be able to make it: a drop, meet.js) */
    function group(mySk, myPk, gid, groupKey, payload, opts = {}) {
        const rumor = rumorOf(myPk, KIND.GROUP, [['g', gid]], payload, opts.at || now(), opts.min);
        const label = opts.label || rumor.id, own = opts.part === undefined ? label : `${label}|${opts.part}`;
        const seal = sealOf(rumor, mySk, groupKey);
        const wsk = opts.wsk || wrapSecret(opts.wrapBy || mySk, `${own}|g`);   // (wrapBy, v4.5: the secret the box's own key is made from, where what is inside is signed by another: a face)
        const w = wrapOf(JSON.stringify(seal), groupWrapKey(groupKey), wsk, KIND.WRAP, opts.p || mailbox(), skewed(), opts.exp);
        return { id: rumor.id, rumor, label, part: opts.part, wraps: [{ to: 'g', sk: w.sk, tpl: w.tpl }] };
    }

    // ---------- opening ----------
    /**
     * Which of my keys opens this wrap?  groups: [{ gid, wrapKey }].  dmSk: my chat key, or null to skip DMs.
     * → { gid, json } | { dm: true, json } | null (not mine, or not this app's)
     */
    function trial(ev, groups, dmSk) {
        const n = nonceOf(ev && ev.content);
        if (!n) return null;
        for (const g of groups) {
            if (matches(g.wrapKey, n)) { const json = openWith(ev.content, g.wrapKey); return json ? { gid: g.gid, json } : null; }
        }
        if (dmSk && ev.kind === KIND.WRAP && HEX64.test(ev.pubkey || '')) {
            let k;
            try { k = NT().nip44.getConversationKey(dmSk, ev.pubkey); } catch { return null; }
            if (matches(k, n)) { const json = openWith(ev.content, k); return json ? { dm: true, json } : null; }
        }
        return null;
    }
    /** Only the DM check (dmpeek: one ECDH per box, no groups). */
    const trialDm = (ev, dmSk) => trial(ev, [], dmSk);
    /**
     * A seal's JSON → the rumor inside, checked: the seal's signature is good,
     * the rumor claims the seal's author, its id is recomputed here (never taken
     * from the sender), and its content is a JSON object.
     * keyFor(authorPubkey) → the NIP-44 key of the seal layer.
     * → { id, pubkey, created_at, kind, tags, c } | null
     */
    function unseal(json, keyFor) {
        let seal;
        try { seal = JSON.parse(json); } catch { return null; }
        if (!seal || seal.kind !== KIND.SEAL || typeof seal.content !== 'string' || !HEX64.test(seal.pubkey || '')) return null;
        try { if (!NT().verifyEvent(seal)) return null; } catch { return null; }
        let key;
        try { key = keyFor(seal.pubkey); } catch { return null; }
        if (!key) return null;
        const rj = openWith(seal.content, key);
        if (!rj) return null;
        let r;
        try { r = JSON.parse(rj); } catch { return null; }
        if (!r || r.pubkey !== seal.pubkey || typeof r.content !== 'string' || !Number.isInteger(r.created_at) || !Number.isInteger(r.kind) || !Array.isArray(r.tags)) return null;
        if (!r.tags.every(t => Array.isArray(t) && t.every(x => typeof x === 'string'))) return null;
        let id, c;
        try { id = NT().getEventHash({ pubkey: r.pubkey, created_at: r.created_at, kind: r.kind, tags: r.tags, content: r.content }); } catch { return null; }
        try { c = JSON.parse(r.content); } catch { return null; }
        if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
        delete c._;
        return { id, pubkey: r.pubkey, created_at: r.created_at, kind: r.kind, tags: r.tags, c };
    }
    /** The p tag (mailbox) of a wrap. */
    const boxOf = (ev) => ((ev && ev.tags) || []).find(t => t[0] === 'p')?.[1] || null;

    const api = {
        get MAILBOX() { return mailbox(); }, get BULK() { return bulk(); }, KIND, BUCKETS, PART, FULL, MAX_PARTS, SKEW,
        sha256, hmac, hex, groupWrapKey, wrapSecret,
        dm, group, trial, trialDm, unseal, boxOf, nonceOf, matches
    };

    /**
     * v4.0: read the host's configuration: as this file loads (the host sets SealedChat.config first), and again if the
     * host hands one in afterwards (SealedChat.configure: a page whose host file arrived late).
     */
    const str = (v, d) => (typeof v === 'string' && v ? v : d);
    function setup() {
        cfg = NS.config || {};
        APP = str(cfg.app, 'sealed-chat');
        PREFIX = str(cfg.ns, 'sealed');
        CHECK = te.encode(`${PREFIX}-check`);
        boxes = {};
        const alias = cfg.globals && cfg.globals.seal;
        if (typeof alias === 'string' && alias) root[alias] = api;   // the name the page's other code knows it by
    }
    NS.seal = api;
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
