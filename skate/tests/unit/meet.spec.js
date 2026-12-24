// chat/core/meet.js: invite codes and device links (keys made from something both sides know).
const { test, expect } = require('@playwright/test');
const M = require('../../../chat/core/meet.js');

test('a new code is three groups of four from an alphabet with no I, L, O or U, and no two are alike', () => {
    const seen = new Set();
    for (let i = 0; i < 300; i++) {
        const c = M.newCode();
        expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
        seen.add(c);
    }
    expect(seen.size).toBe(300);
});

test('every character of the alphabet turns up (the draw is not skewed to a few)', () => {
    const count = {};
    for (let i = 0; i < 4000; i++) for (const ch of M.newCode().replace(/-/g, '')) count[ch] = (count[ch] || 0) + 1;
    expect(Object.keys(count).sort().join('')).toBe([...M.ALPHABET].sort().join(''));
    const n = Object.values(count), mean = 4000 * 12 / 32;
    expect(Math.min(...n)).toBeGreaterThan(mean * 0.8);
    expect(Math.max(...n)).toBeLessThan(mean * 1.2);
});

test('a code typed by hand is put right: lower case, spaces, dashes, O for 0, I and L for 1', () => {
    expect(M.tidy('7kq2-9fdm-x0a1')).toBe('7KQ29FDMX0A1');
    expect(M.tidy(' 7KQ2 9FDM X0A1 ')).toBe('7KQ29FDMX0A1');
    expect(M.tidy('7KQ2-9FDM-XOAI')).toBe('7KQ29FDMX0A1');
    expect(M.tidy('7KQ2-9FDM-XoAl')).toBe('7KQ29FDMX0A1');
    expect(M.show('7KQ29FDMX0A1')).toBe('7KQ2-9FDM-X0A1');
});

test('what cannot be a code is refused', () => {
    for (const bad of ['', null, undefined, '7KQ2-9FDM', '7KQ2-9FDM-X0A1-EXTRA', '7KQ2-9FDM-X0AU', '<script>', 'https://example.com/#c=1']) expect(M.tidy(bad)).toBe(null);
});

test('a code makes the same secret on every device, a different one in another app, and a typo makes a different one', async () => {
    const a = await M.codeSecret('7KQ2-9FDM-X0A1', 'skate'), b = await M.codeSecret('7kq29fdmxOaI', 'skate');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
    expect(await M.codeSecret('7KQ2-9FDM-X0A1', 'other-app')).not.toBe(a);
    expect(await M.codeSecret('7KQ2-9FDM-X0A2', 'skate')).not.toBe(a);
    expect(await M.codeSecret('nope', 'skate')).toBe(null);
});

test('the stretch is the standard one (PBKDF2-SHA-256), so any device computes it alike', async () => {
    // RFC 7914 section 11's PBKDF2-HMAC-SHA-256 vector: P = "passwd", S = "salt", c = 1, dkLen = 64 (the first 32 bytes here)
    const out = await M.stretch('passwd', 'salt', 1);
    expect(M.hex(out)).toBe('55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc');
    expect(M.ROUNDS).toBeGreaterThanOrEqual(200000);
});

test('a device link is 32 random bytes as link-safe text; its secret needs exactly those bytes', async () => {
    const s = M.newLinkSecret();
    expect(s).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(M.newLinkSecret()).not.toBe(s);
    const k = await M.linkSecret(s, 'skate');
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(await M.linkSecret(s, 'skate')).toBe(k);
    expect(await M.linkSecret(s, 'other-app')).not.toBe(k);
    expect(await M.linkSecret(s.slice(0, 20), 'skate')).toBe(null);
    expect(await M.linkSecret('not base64 !!', 'skate')).toBe(null);
});

test('both sides make the same outside key for a drop, and a key the checker refuses is passed over', async () => {
    const secret = await M.codeSecret('7KQ2-9FDM-X0A1', 'skate');
    const k1 = await M.dropSigner(secret), k2 = await M.dropSigner(secret);
    expect(M.hex(k1)).toBe(M.hex(k2));
    expect(k1.length).toBe(32);
    let calls = 0;
    const second = await M.dropSigner(secret, () => ++calls > 1);     // the first candidate is refused
    expect(M.hex(second)).not.toBe(M.hex(k1));
    expect(await M.dropSigner(secret, () => false)).toBe(null);
});
