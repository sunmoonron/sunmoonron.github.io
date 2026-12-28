/**
 * SealedChat.meet: meeting points. Keys made from something two people (or two devices) both know.
 *
 * Every chat event of this component is a sealed box in one shared mailbox; what a device can open is decided
 * only by the keys it holds. A "drop" turns that into a rendezvous: one side seals a single box under a key
 * made from a short secret, the other side makes the same key from the same secret and finds the box among
 * everyone else's, with nothing on the outside to tell it apart from any other box. Two things ride on it:
 *
 *   - an invite code (XXXX-XXXX-XXXX): the group's real secret travels inside the box, not in the link, so the
 *     link can end by itself (the box carries an end time) and can be burnt (whoever knows the code can ask the
 *     relays to delete the box). A code is 60 random bits, stretched (PBKDF2-SHA-256) before use, so trying
 *     codes against a copy of the mailbox costs a real fraction of a second each;
 *   - linking a device: the old device shows a QR code holding 256 random bits and drops its backup under the
 *     key made from them; the new device scans, finds the box and opens it. Nothing is typed, and the secret
 *     never touches a server (it sits after the # of the link).
 *
 * Pure functions, no network, no storage. Needs WebCrypto (crypto.subtle), which browsers and Node both have.
 */
(function (root) {
    'use strict';

    const NS = root.SealedChat = root.SealedChat || {};
    const te = new TextEncoder();
    const C = () => root.crypto || globalThis.crypto;

    /** Crockford's base 32: no I, L, O or U, so a code read aloud or copied by hand survives. */
    const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const CODE_CHARS = 12;                                   // 60 bits
    const ROUNDS = 200000;

    const hex = (b) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    const unhex = (h) => { const b = new Uint8Array(h.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return b; };
    const b64u = (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
    const unb64u = (s) => { try { return Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); } catch { return null; } };

    /** A new invite code, as people see it: three groups of four. */
    function newCode() {
        const r = new Uint8Array(CODE_CHARS);
        C().getRandomValues(r);
        let s = '';
        for (const x of r) s += ALPHABET[x & 31];             // 256 is a multiple of 32: no bias
        return show(s);
    }
    const show = (s) => s.match(/.{1,4}/g).join('-');
    /**
     * A code as typed, pasted or scanned, put right: upper case, O read as 0, I and L as 1, spaces and dashes out.
     * → the twelve characters, or null when it cannot be a code.
     */
    function tidy(code) {
        const s = String(code || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
        if (s.length !== CODE_CHARS) return null;
        for (const ch of s) if (!ALPHABET.includes(ch)) return null;
        return s;
    }

    /** Slow on purpose: 32 bytes from a short secret (PBKDF2-SHA-256). */
    async function stretch(text, salt, rounds = ROUNDS) {
        const base = await C().subtle.importKey('raw', te.encode(text), 'PBKDF2', false, ['deriveBits']);
        const bits = await C().subtle.deriveBits({ name: 'PBKDF2', salt: te.encode(salt), iterations: rounds, hash: 'SHA-256' }, base, 256);
        return new Uint8Array(bits);
    }
    /** 32 bytes from many: one SHA-256 (the input is already as random as it needs to be). */
    async function squeeze(bytes, label) {
        const l = te.encode(label), m = new Uint8Array(l.length + bytes.length);
        m.set(l); m.set(bytes, l.length);
        return new Uint8Array(await C().subtle.digest('SHA-256', m));
    }

    /**
     * The secret of the drop an invite code opens, as 64 hex characters (the shape of a group's secret).
     * ns keeps one app's codes apart from another's. → null for something that is not a code.
     */
    async function codeSecret(code, ns) {
        const c = tidy(code);
        if (!c) return null;
        return hex(await stretch(c, `${ns || 'sealed-chat'} invite code v1`));
    }

    /** What a device-link QR carries: 32 random bytes, as text for a link. */
    function newLinkSecret() {
        const r = new Uint8Array(32);
        C().getRandomValues(r);
        return b64u(r);
    }
    /** The secret of the drop a device link opens (64 hex), or null when the text is not one. */
    async function linkSecret(text, ns) {
        const raw = unb64u(text);
        if (!raw || raw.length !== 32) return null;
        return hex(await squeeze(raw, `${ns || 'sealed-chat'} device link v1|`));
    }

    /**
     * v4.4: a text under a password (a backup, in a file): PBKDF2-SHA-256, 310,000 rounds, then AES-GCM. → a small record
     * { locked: 1, kdf, iter, salt, iv, data }, all of it plain JSON. unlock() throws when the password is not the one.
     * (It was the skating app's own code from v3.46 on: the files it made are these.)
     */
    const b64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
    const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    async function lockKey(password, salt, iterations) {
        const base = await C().subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
        return C().subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }
    async function lock(text, password) {
        const salt = C().getRandomValues(new Uint8Array(16)), iv = C().getRandomValues(new Uint8Array(12)), iter = 310000;
        const data = new Uint8Array(await C().subtle.encrypt({ name: 'AES-GCM', iv }, await lockKey(password, salt, iter), te.encode(text)));
        return { locked: 1, kdf: 'pbkdf2-sha256', iter, salt: b64(salt), iv: b64(iv), data: b64(data) };
    }
    async function unlock(o, password) {
        const iter = Number(o && o.iter);
        if (!o || o.kdf !== 'pbkdf2-sha256' || !(iter >= 100000 && iter <= 5000000)) throw new Error('not a backup this app can open');
        return new TextDecoder().decode(await C().subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, await lockKey(password, unb64(o.salt), iter), unb64(o.data)));
    }

    /**
     * The key a drop's box is signed with on the outside, made from the drop's secret, so that either side can
     * later ask the relays to delete the box (a deletion request must come from the key that signed it).
     * valid(bytes) says whether 32 bytes are a usable signing key; a few counters are tried, as elsewhere.
     * n (v4.2): which box of a drop that needs more than one: each has a key of its own, so that on a relay they are
     * boxes like any others and not "the parts of something".
     */
    async function dropSigner(secretHex, valid, n = 0) {
        const s = unhex(secretHex);
        for (let i = 0; i < 4; i++) {
            const k = await squeeze(s, `drop box key|${n ? `${n}|` : ''}${i}|`);
            if (!valid || valid(k)) return k;
        }
        return null;
    }

    const api = { ALPHABET, CODE_CHARS, ROUNDS, newCode, tidy, show, stretch, codeSecret, newLinkSecret, linkSecret, dropSigner, lock, unlock, hex, unhex, b64u, unb64u };
    NS.meet = api;
    if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
