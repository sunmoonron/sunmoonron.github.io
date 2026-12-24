/**
 * What the trust specs (chat-trust.spec.js, unit/chat-trust.spec.js) need beside the relay world (relay-world.js, which
 * is not theirs to change): people, a group's id from its secret, sealed boxes made outside the browsers, pictures with
 * a real header (the chat reads a picture's size from it), a second tab of the same device, and a store that fills up.
 */
const crypto = require('crypto');
const { N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const hex = (b) => Buffer.from(b).toString('hex');
/** The secret of the main room everyone starts in (a main room's key is the hash of its passphrase: public by design). */
const GENERAL = crypto.createHash('sha256').update('toronto-skating-general-public-2025').digest('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };

/** A group's id, as every device makes it from the group's secret (the engine's own hash, written out again here). */
function gidOf(secret) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < secret.length; i++) { hash ^= secret.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
    let out = '';
    for (let round = 0; round < 4; round++) {
        hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
        hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
        hash ^= hash >>> 16;
        out += (hash >>> 0).toString(16).padStart(8, '0');
    }
    return out.slice(0, 12);
}
/** A new group: its secret and the id that goes with it. */
const newGroup = () => { const secret = crypto.randomBytes(32).toString('hex'); return { secret, gid: gidOf(secret) }; };

/**
 * Another secret with the same id as this one. A group's id is twelve characters of a 32-bit hash of its secret (gidOf:
 * FNV-1a, then mixing that loses nothing), so two secrets have one id exactly when their FNV values are equal, and such
 * a pair is found in a moment by meeting in the middle: every five characters forward from a random start, every four
 * back from the value wanted. (That it is this easy is why the app must never take an id for proof of anything.)
 */
function twin(secret) {
    const PRIME = 0x01000193, HEX = '0123456789abcdef';
    const fnv = (str, h) => { for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), PRIME); return h; };
    let inverse = PRIME;                                      // of PRIME, modulo 2^32 (Newton's steps)
    for (let i = 0; i < 5; i++) inverse = Math.imul(inverse, 2 - Math.imul(PRIME, inverse));
    const want = fnv(secret, 0x811c9dc5 | 0);
    for (;;) {
        const head = crypto.randomBytes(28).toString('hex').slice(0, 55), start = fnv(head, 0x811c9dc5 | 0);
        const forward = new Map();
        for (let n = 0; n < 16 ** 5; n++) {
            let h = start;
            for (let k = 4; k >= 0; k--) h = Math.imul(h ^ HEX.charCodeAt((n >> (4 * k)) & 15), PRIME);
            forward.set(h, n);
        }
        for (let n = 0; n < 16 ** 4; n++) {
            let h = want;                                     // back through the last four characters, last first
            for (let k = 0; k < 4; k++) h = Math.imul(h, inverse) ^ HEX.charCodeAt((n >> (4 * k)) & 15);
            if (!forward.has(h)) continue;
            const other = head + forward.get(h).toString(16).padStart(5, '0') + n.toString(16).padStart(4, '0');
            if (other !== secret && gidOf(other) === gidOf(secret)) return other;
        }
    }
}

/** An event with the work a relay or the app asks for (NIP-13: a nonce tag, and an id that begins with that many zero bits), signed. */
function mined(tpl, sk, bits) {
    const pubkey = N.getPublicKey(sk);
    const tags = [...tpl.tags, ['nonce', '0', String(bits)]];
    for (let n = 1; ; n++) {
        tags[tags.length - 1][1] = String(n);
        const id = crypto.createHash('sha256').update(JSON.stringify([0, pubkey, tpl.created_at, tpl.kind, tags, tpl.content])).digest();
        let z = 0;
        for (const byte of id) { if (byte === 0) { z += 8; continue; } z += Math.clz32(byte) - 24; break; }
        if (z >= bits) return N.finalizeEvent({ ...tpl, tags }, sk);
    }
}
/** A group on the public list, as the app lists one (kind 30142, the work of a guide): by whoever holds `sk`, at `at` (unix s). An empty name and secret: a withdrawal. */
const listing = (sk, secret, name, at) => mined({ kind: 30142, created_at: at, tags: [['d', gidOf(secret)], ['t', 'toronto-skating-group']], content: JSON.stringify({ v: 1, name, secret }) }, sk, 20);

/** One box of a sealed pack, signed and with the work our relay asks for said (the relay world checks only that it is said). */
const boxOf = (pack, i = 0, at = null) => { const x = pack.wraps[i]; return N.finalizeEvent({ ...x.tpl, ...(at ? { created_at: at } : {}), tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk); };
/** A box from outside the browsers (another app, or someone up to no good), put on our relay and passed to whoever listens. */
const inject = (w, pack, i = 0, at = null) => { const ev = boxOf(pack, i, at); w.inject(ev); return ev; };
/** A private message from `from` to `to`: the box for them (0) or the sender's own copy (1). → the message's id */
const dm = (w, from, to, payload, at, i = 0) => { const pack = S.dm(from.sk, from.pk, to.pk, { fromName: from.name, ...payload }, at ? { at } : {}); inject(w, pack, i); return pack.id; };
/** A post in a group whose secret is known. → the message's id */
const post = (w, from, gid, secret, payload, at, opts = {}) => { const pack = S.group(from.sk, from.pk, gid, groupKey(secret), { from: from.name, ...payload }, { ...(at ? { at } : {}), ...opts }); inject(w, pack); return pack.id; };

/** A private message the way apps wrote them before sealed chat (kind 4, signed by its author, readable by address). */
const oldDm = (from, to, payload, at) => N.finalizeEvent({ kind: 4, created_at: at, tags: [['p', to.pk]], content: N.nip44.encrypt(JSON.stringify(payload), N.nip44.getConversationKey(from.sk, to.pk)) }, from.sk);

/** A group post the way apps wrote them before sealed chat (kind 42, signed by its author, its group named in the clear). */
const oldPost = (from, gid, secret, payload, at) => N.finalizeEvent({ kind: 42, created_at: at, tags: [['g', gid]], content: N.nip44.encrypt(JSON.stringify({ from: from.name, ...payload }), groupKey(secret)) }, from.sk);

/**
 * An "I'm in this room" ping the way apps sent them until v3.48 (kind 21059, never kept by a relay), signed and ready
 * to pass on. The chat's own code makes none any more (v4.0), so this one is made by the frozen v3.56 seal: it is what
 * an app that old really sends. null once that file is gone (old pings go with it).
 */
function oldPing(from, gid, secret, body) {
    let frozen;
    try { frozen = require('../projects/js/sealed.js'); } catch { return null; }
    const p = frozen.ping(from.sk, gid, groupKey(secret), body);
    return N.finalizeEvent({ ...p.tpl, tags: [...p.tpl.tags, ['nonce', '1', '8']] }, p.sk);
}

// ---------- pictures: a real header, anything after it ----------
const u16 = (n) => [(n >> 8) & 255, n & 255];
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le = (n, bytes) => Array.from({ length: bytes }, (_, i) => Math.floor(n / 2 ** (8 * i)) & 255);
const filler = (n) => (n > 0 ? [...crypto.randomBytes(n)] : []);
/**
 * The bytes of a JPEG as far as its size: start, a JFIF block, `before` more bytes of blocks a camera or a browser
 * writes ahead of it (EXIF, a colour profile), the frame header (sof: 0xC0 baseline, 0xC2 progressive), then `more`
 * bytes of anything. → base64
 */
function jpeg(w, h, { more = 300, before = 0, sof = 0xC0 } = {}) {
    const out = [0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
    for (let left = before; left > 0; left -= 60000) { const n = Math.min(left, 60000); out.push(0xFF, 0xE1, ...u16(n + 2), ...new Array(n).fill(0x20)); }
    out.push(0xFF, sof, 0, 17, 8, ...u16(h), ...u16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
    return Buffer.from([...out, ...filler(more)]).toString('base64');
}
function png(w, h, { more = 200 } = {}) {
    return Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...u32(w), ...u32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0, ...filler(more)]).toString('base64');
}
/** kind: 'VP8 ' (lossy), 'VP8L' (lossless) or 'VP8X' (extended) */
function webp(kind, w, h, { more = 200 } = {}) {
    let chunk;
    if (kind === 'VP8 ') chunk = [0x10, 0x02, 0x00, 0x9D, 0x01, 0x2A, ...le(w, 2), ...le(h, 2)];
    else if (kind === 'VP8L') chunk = [0x2F, ...le((w - 1) + (h - 1) * 16384, 4)];
    else chunk = [0x10, 0, 0, 0, ...le(w - 1, 3), ...le(h - 1, 3)];
    const body = [...Buffer.from('WEBP'), ...Buffer.from(kind), ...le(chunk.length + more, 4), ...chunk, ...filler(more)];
    return Buffer.from([...Buffer.from('RIFF'), ...le(body.length, 4), ...body]).toString('base64');
}
/** Not one of the three kinds the app sends, though a browser would draw it whatever the message calls it. */
const gif = (w, h) => Buffer.from([...Buffer.from('GIF89a'), ...le(w, 2), ...le(h, 2), 0x80, 0, 0, ...filler(120)]).toString('base64');
/** A photo's base64 cut the way the app cuts it (seal.PART characters a part). */
const cut = (b64, size = S.PART) => Array.from({ length: Math.ceil(b64.length / size) }, (_, i) => b64.slice(i * size, (i + 1) * size));
/**
 * A photo in a private conversation, as the app sends it: its parts in the photo mailbox. `i`: 0 the boxes for the
 * other side, 1 the sender's own copies (what the sender's other devices read). → [packs], last part last
 */
function dmPhoto(from, to, id, b64, { at, mime = 'image/jpeg', size = S.PART, extra = {} } = {}) {
    const parts = cut(b64, size);
    return parts.map((data, part) => S.dm(from.sk, from.pk, to.pk, { type: 'attach', id, part, of: parts.length, mime, data, fromName: from.name, ...extra }, { p: S.BULK, label: `photo|${id}`, ...(at ? { at } : {}) }));
}
function groupPhoto(from, gid, secret, id, b64, { at, mime = 'image/jpeg', size = S.PART } = {}) {
    const parts = cut(b64, size);
    return parts.map((data, part) => S.group(from.sk, from.pk, gid, groupKey(secret), { type: 'react', e: 'attach', attach: 1, to: '', id, part, of: parts.length, mime, data, from: from.name }, { p: S.BULK, label: `photo|${id}`, ...(at ? { at } : {}) }));
}

// ---------- one device, two tabs ----------
/**
 * Another tab of a device that is already set up (fixtures.prepare and the relay world were given its context): same
 * storage, same clock, same relays. Its console and page errors go to `errors`.
 */
async function secondTab(context, { path = '/skate/', boot = true } = {}) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/net::ERR_|Failed to load resource|open-meteo|tile\.openstreetmap/.test(m.text())) errors.push(`console: ${m.text()}`); });
    await page.goto(path);
    await page.waitForSelector('.program-item, #program-list .loading', { timeout: 20000 });
    if (boot) await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
    return { page, errors };
}

/**
 * A page of the same site that runs nothing of the app: what it writes into storage reaches the device's tabs the way
 * another tab's save does (a tab is told of every change another page of its site makes).
 */
async function writer(context) {
    const page = await context.newPage();
    await page.goto('/skate/manifest.webmanifest');
    return { page, write: (key, value) => page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, typeof value === 'string' ? value : JSON.stringify(value)]) };
}

// ---------- a store that fills up ----------
/**
 * From now on this page's storage refuses a value under `key` longer than window.__room characters, the way a browser
 * refuses one past its quota (Infinity: takes everything again). window.__tries counts the writes tried under that
 * key, window.__refused those refused.
 */
const smallStore = (page, key = 'skate_chat_v8') => page.evaluate((k) => {
    if (window.__room !== undefined) return;
    window.__room = Infinity; window.__refused = 0; window.__tries = 0;
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
        if (this === window.localStorage && name === k) {
            window.__tries++;
            if (String(value).length > window.__room) { window.__refused++; throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        }
        return real.call(this, name, value);
    };
}, key);

/** From now on this page's storage refuses to write `key` at all, as when not even that fits (window.__refuse[key] = false: it takes it again). */
const refuse = (page, key) => page.evaluate((k) => {
    window.__refuse = window.__refuse || {};
    window.__refuse[k] = true;
    if (window.__refusing) return;
    window.__refusing = true;
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
        if (this === window.localStorage && window.__refuse[name]) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return real.call(this, name, value);
    };
}, key);

module.exports = { N, S, GENERAL, hex, person, groupKey, gidOf, newGroup, twin, mined, listing, boxOf, inject, dm, post, oldDm, oldPost, oldPing, jpeg, png, webp, gif, cut, dmPhoto, groupPhoto, secondTab, writer, smallStore, refuse };
