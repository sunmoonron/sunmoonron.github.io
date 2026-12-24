// v3.43 sealed chat in plain Node (v4.0: chat/core/seal.js, configured as the skating app configures it, see
// ../seal.js): the hash code agrees with Node's own crypto, the right key opens a box and no other does, a box
// shows nothing of who, to whom, or what about, and the biggest photo part still fits a relay's 64 KB event after
// two layers of encryption.
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');
const { test, expect } = require('@playwright/test');

const N = new Function(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'assets', 'js', 'nostr.bundle.js'), 'utf8') + '\n; return NostrTools;')();
globalThis.NostrTools = N;
const S = require('../seal').seal;
const { oldPing } = require('../trust-tools');

const person = () => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk) }; };
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
/** mine nothing, just sign: what a relay would store (plus a nonce tag, as the app adds one) */
const signed = (w) => N.finalizeEvent({ ...w.tpl, tags: [...w.tpl.tags, ['nonce', '123456', '8']] }, w.sk);
const nowS = () => Math.floor(Date.now() / 1000);

test.describe('sealed boxes', () => {
    test('SHA-256 and HMAC agree with node:crypto', () => {
        for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 1000, 65536]) {
            const m = nodeCrypto.randomBytes(n), k = nodeCrypto.randomBytes(n % 3 === 0 ? 32 : 80);
            expect(Buffer.from(S.sha256(new Uint8Array(m))).toString('hex')).toBe(nodeCrypto.createHash('sha256').update(m).digest('hex'));
            expect(Buffer.from(S.hmac(new Uint8Array(k), new Uint8Array(m))).toString('hex')).toBe(nodeCrypto.createHmac('sha256', k).update(m).digest('hex'));
        }
        // the mailbox tags are real public keys (of secrets anyone can work out: nothing is ever encrypted to them)
        expect(S.MAILBOX).toBe(N.getPublicKey(new Uint8Array(nodeCrypto.createHash('sha256').update('toronto-skating sealed mailbox v1').digest())));
        expect(S.BULK).toBe(N.getPublicKey(new Uint8Array(nodeCrypto.createHash('sha256').update('toronto-skating sealed bulk v1').digest())));
        // dmpeek.js asks for the same mailbox without loading sealed.js first
        expect(fs.readFileSync(path.join(__dirname, '..', '..', 'projects', 'js', 'dmpeek.js'), 'utf8')).toContain(`const MAILBOX = '${S.MAILBOX}'`);
    });

    test('a DM opens for them and for me, for nobody else, and its outside names neither of us', () => {
        const a = person(), b = person(), c = person();
        const pack = S.dm(a.sk, a.pk, b.pk, { type: 'chat', text: 'skating friday?', fromName: 'A', toName: 'B' });
        expect(pack.wraps.map(w => w.to)).toEqual([b.pk, 'me']);
        const [toB, toMe] = pack.wraps.map(signed);
        for (const ev of [toB, toMe]) {
            expect(ev.kind).toBe(1059);
            expect(ev.tags[0]).toEqual(['p', S.MAILBOX]);
            expect([a.pk, b.pk]).not.toContain(ev.pubkey);
            expect(JSON.stringify(ev)).not.toContain(a.pk);
            expect(JSON.stringify(ev)).not.toContain(b.pk);
            expect(ev.created_at).toBeLessThanOrEqual(nowS());
            expect(ev.created_at).toBeGreaterThan(nowS() - 2 * 86400 - 5);
        }
        expect(toB.pubkey).not.toBe(toMe.pubkey);
        // B opens the first, A the second; C neither; nobody opens the other's
        const open = (ev, who) => { const hit = S.trial(ev, [], who.sk); return hit && S.unseal(hit.json, (author) => N.nip44.getConversationKey(who.sk, author)); };
        const rb = open(toB, b), ra = open(toMe, a);
        expect(rb && rb.c.text).toBe('skating friday?');
        expect(ra && ra.c.text).toBe('skating friday?');
        expect(rb.id).toBe(pack.id);
        expect(ra.id).toBe(pack.id);                                   // one message id on both sides
        expect(rb.pubkey).toBe(a.pk);
        expect(rb.tags).toEqual([['p', b.pk]]);
        expect(rb.c._).toBeUndefined();                                // the filler is dropped
        expect(S.trial(toB, [], c.sk)).toBeNull();
        expect(S.trial(toMe, [], b.sk)).toBeNull();
        expect(S.trial(toB, [], a.sk)).toBeNull();
    });

    test('a group post opens with the group key only; an old app\'s ping is known for what it is, and the seal itself makes and opens none any more', () => {
        const a = person(), b = person();
        const g1 = { gid: 'aaaaaaaaaaaa', secret: N.utils.bytesToHex(N.generateSecretKey()) };
        const g2 = { gid: 'bbbbbbbbbbbb', secret: N.utils.bytesToHex(N.generateSecretKey()) };
        const keys = [g1, g2].map(g => { const k = groupKey(g.secret); return { gid: g.gid, sealKey: k, wrapKey: S.groupWrapKey(k) }; });
        const pack = S.group(a.sk, a.pk, g1.gid, keys[0].sealKey, { type: 'chat', text: 'hi room', from: 'A' });
        const ev = signed(pack.wraps[0]);
        expect(JSON.stringify(ev)).not.toContain(g1.gid);
        expect(JSON.stringify(ev)).not.toContain(a.pk);
        const hit = S.trial(ev, keys, b.sk);
        expect(hit && hit.gid).toBe(g1.gid);
        const r = S.unseal(hit.json, () => keys[0].sealKey);
        expect(r.c.text).toBe('hi room');
        expect(r.pubkey).toBe(a.pk);
        expect(r.tags).toEqual([['g', g1.gid]]);
        expect(S.trial(ev, [keys[1]], b.sk)).toBeNull();               // another group's member, and as a DM: nothing
        // the seal opened with the wrong group key: nothing
        expect(S.unseal(hit.json, () => keys[1].sealKey)).toBeNull();

        // v4.0: presence went in v3.48, and the code that made and read its pings is gone from the seal. The kind stays:
        // an app that old still sends them, and the chat tells one from a message by it (and passes it over).
        expect([typeof S.ping, typeof S.unping, S.KIND.PRESENCE]).toEqual(['undefined', 'undefined', undefined]);
        expect(S.KIND.PING).toBe(21059);
        const ping = oldPing(b, g1.gid, g1.secret, { from: 'B', s: 'on' });
        if (ping) {                                                    // (made by the frozen v3.56 seal, while that file is kept)
            expect(ping.kind).toBe(S.KIND.PING);
            expect(JSON.stringify(ping)).not.toContain(b.pk);
            expect((S.trial(ping, keys, null) || {}).gid).toBe(g1.gid); // still told apart as that group's, by a member
            expect(S.trial(ping, [keys[1]], null)).toBeNull();
        }
    });

    test('boxes are the same size whatever is inside, and the largest photo part still fits 64 KB', () => {
        const a = person(), b = person();
        const size = (payload, opts) => JSON.stringify(signed(S.dm(a.sk, a.pk, b.pk, payload, opts).wraps[0])).length;
        const sizes = new Set([
            size({ type: 'chat', text: 'k' }),
            size({ type: 'chat', text: 'see you at the rink at seven, bring skates', fromName: 'A' }),
            size({ type: 'react', to: 'f'.repeat(64), e: '👍', on: 1 }),
            size({ type: 'delete', to: 'f'.repeat(64) })
        ]);
        expect(sizes.size).toBe(1);
        // the largest photo part (longest name, in 4-byte emoji, and both ids it can carry) stays under 32 KB: Primal's cap
        const big = size({ type: 'attach', id: 'abcdef0123456789', part: 31, of: 32, mime: 'image/jpeg', data: 'A'.repeat(S.PART), fromName: '🛼'.repeat(24), mid: 'f'.repeat(64), as: 'e'.repeat(64) }, { p: S.BULK });
        expect(big).toBeLessThan(32768);
        expect(Math.ceil(420000 / S.PART)).toBeLessThanOrEqual(S.MAX_PARTS);   // the biggest photo the app sends fits
        // a dev-chat message at its limit (2000 characters of 4-byte emoji) still seals
        expect(size({ type: 'chat', text: '🛼'.repeat(1000) + 'x'.repeat(1000), ctx: 'v'.repeat(200) })).toBeLessThan(65536);
        expect(() => S.dm(a.sk, a.pk, b.pk, { type: 'chat', text: 'x'.repeat(40000) })).toThrow();
    });

    test('a seal that lies about its author, or was altered, is refused', () => {
        const a = person(), b = person(), m = person();
        const pack = S.dm(a.sk, a.pk, b.pk, { type: 'chat', text: 'real' });
        const ev = signed(pack.wraps[0]);
        const hit = S.trial(ev, [], b.sk);
        const seal = JSON.parse(hit.json);
        const keyFor = (author) => N.nip44.getConversationKey(b.sk, author);
        // Mallory re-signs A's seal content as her own: the rumor inside still claims A
        const forged = N.finalizeEvent({ kind: 13, created_at: seal.created_at, tags: [], content: N.nip44.encrypt(N.nip44.decrypt(seal.content, N.nip44.getConversationKey(b.sk, a.pk)), N.nip44.getConversationKey(m.sk, b.pk)) }, m.sk);
        expect(S.unseal(JSON.stringify(forged), keyFor)).toBeNull();
        // a bit flipped in the seal: its signature fails
        const bent = { ...seal, content: seal.content.slice(0, 60) + (seal.content[60] === 'A' ? 'B' : 'A') + seal.content.slice(61) };
        expect(S.unseal(JSON.stringify(bent), keyFor)).toBeNull();
        expect(S.unseal('not json', keyFor)).toBeNull();
    });

    test('my one-time keys can be found again from my key (to unsend), and by nobody else', () => {
        const a = person();
        const k1 = S.wrapSecret(a.sk, 'x|y'), k2 = S.wrapSecret(a.sk, 'x|y'), k3 = S.wrapSecret(a.sk, 'x|z');
        expect(Buffer.from(k1).equals(Buffer.from(k2))).toBe(true);
        expect(Buffer.from(k1).equals(Buffer.from(k3))).toBe(false);
        expect(Buffer.from(S.wrapSecret(person().sk, 'x|y')).equals(Buffer.from(k1))).toBe(false);
        const b = person();
        const pack = S.dm(a.sk, a.pk, b.pk, { type: 'chat', text: 'later unsent' });
        expect(pack.wraps[0].tpl.pubkey).toBe(N.getPublicKey(S.wrapSecret(a.sk, `${pack.id}|${b.pk}`)));
        expect(pack.wraps[1].tpl.pubkey).toBe(N.getPublicKey(S.wrapSecret(a.sk, `${pack.id}|${a.pk}`)));
    });

    test('a wrong key never mistakes a box for its own', () => {
        const a = person(), b = person();
        const ev = signed(S.dm(a.sk, a.pk, b.pk, { type: 'chat', text: 'x' }).wraps[0]);
        const n = S.nonceOf(ev.content);
        let false_ = 0;
        for (let i = 0; i < 2000; i++) if (S.matches(nodeCrypto.randomBytes(32), n)) false_++;
        expect(false_).toBe(0);
    });
});
