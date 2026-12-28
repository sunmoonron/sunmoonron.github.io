// v4.2: the chat's QR codes (chat/ui/qr.js). These eight were read back, letter for letter, by a real scanner (zbar) on
// 2026-12-27, from version 1 to 28 and at both levels of error correction. A change that draws any of them differently has
// to be shown to a scanner again before these fingerprints are changed.
const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const qr = require('../../../chat/ui/qr.js');
const print = (m) => crypto.createHash('sha256').update(m.map(r => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 16);
const SITE = 'https://sunmoonron.github.io/skate/#';

test('the codes a scanner has read are still drawn the same: a word, an invite code, a device\'s code, links of every length, letters with accents', () => {
    const texts = { HELLO: 'c346c75add569873', [SITE + 'c=7KQ2-9FDM-X0A1']: '920d85dfba5cf9d3', [SITE + 'link=' + 'aB3_-'.repeat(8) + 'xyz']: '71bc43664e378eca', [SITE + 'i=' + 'ab12'.repeat(16) + '.UmluayBjcmV3.' + 'cd34'.repeat(16)]: '5b4cbbd60eab9f5c',
        'Déjà vu ⛸️ café': 'c6b5e4df06b3b3b1', [SITE + 'j=0123456789ab.' + 'QUJD'.repeat(60) + '.' + 'cd34'.repeat(16)]: '706c12b13f69b17c', ['x'.repeat(700)]: '69aee43f829c7eb2', ['y'.repeat(1500)]: 'a1f39a297a3b7f61' };
    for (const [text, was] of Object.entries(texts)) expect(print(qr.matrix(text)), text.slice(0, 40)).toBe(was);
    expect(qr.matrix('z'.repeat(3000))).toBe(null);                     // (more than any code holds: said, not drawn wrong)
});
test('it stands on its corners: square, the three finders in place and quiet around them, the timing lines between', () => {
    for (const n of [1, 60, 300, 900]) {
        const m = qr.matrix('a'.repeat(n)), s = m.length;
        expect([m.every(r => r.length === s), (s - 17) % 4]).toEqual([true, 0]);
        for (const [x, y] of [[0, 0], [s - 7, 0], [0, s - 7]]) expect([m[y][x], m[y + 1][x + 1], m[y + 3][x + 3], m[y][x + 6]]).toEqual([true, false, true, true]);
        for (let i = 8; i < s - 8; i++) expect([m[6][i], m[i][6]]).toEqual([i % 2 === 0, i % 2 === 0]);
    }
});
