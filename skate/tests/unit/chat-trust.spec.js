// v4.0, track C (correctness and trust): the parts that are plain logic, in Node with no browser.
//   - a picture's kind and size are read from its own first bytes (a photo that says it is 16 000 pixels a side is
//     never put together): PNG, JPEG (wherever its frame header sits), the three kinds of WebP, and nothing else;
//   - words are kept clean and of a known size: no control characters, no half of a surrogate pair, a length counted
//     the way it is stored;
//   - a name is cleaned where it comes in: nothing that turns its letters around, nothing that cannot be seen, the
//     word list's stars, 24 characters; and the tag that tells two people of one name apart is eight characters;
//   - the word list on the device: a number is a number ("Meet at 455 King" is sent), the words the host allows are
//     neither refused nor starred, and the list is made into a pattern once;
//   - the punctuation after a link is cut off by a walk from its end, not by a pattern that tries again from every
//     character of a long run (Chromium gives up on such a pattern and starts over another way; Node, and the engines
//     of Safari and Firefox, work through it: nine seconds for sixty thousand brackets).
// What these are used for between real devices is in chat-trust.spec.js.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const T = require('../trust-tools');                // (sets NostrTools for this process, as the browser specs' helpers do)
const { hostConfig, load, ROOT } = require('../seal');

/** The engine afresh, as the skating app has it. */
const engine = () => load(['guard.js', 'pool.js', 'seal.js', 'engine.js'], hostConfig()).engine;
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

test.describe('a picture\'s kind and size, from its own bytes', () => {
    const { photoSize } = engine();

    test('the three kinds the app sends, at any size their headers can say', () => {
        expect(photoSize(T.png(800, 600))).toEqual({ type: 'png', w: 800, h: 600 });
        expect(photoSize(T.png(70000, 3))).toEqual({ type: 'png', w: 70000, h: 3 });
        expect(photoSize(T.png(3000000000, 1))).toEqual({ type: 'png', w: 3000000000, h: 1 });      // past 2^31: read as it stands, never as a negative number
        expect(photoSize(T.jpeg(1024, 768))).toEqual({ type: 'jpeg', w: 1024, h: 768 });
        expect(photoSize(T.jpeg(65535, 65535))).toEqual({ type: 'jpeg', w: 65535, h: 65535 });
        expect(photoSize(T.jpeg(640, 480, { sof: 0xC2 }))).toEqual({ type: 'jpeg', w: 640, h: 480 });   // progressive
        expect(photoSize(T.jpeg(640, 480, { sof: 0xC1 }))).toEqual({ type: 'jpeg', w: 640, h: 480 });   // the rarer kinds are laid out alike
        expect(photoSize(T.webp('VP8 ', 640, 480))).toEqual({ type: 'webp', w: 640, h: 480 });
        expect(photoSize(T.webp('VP8L', 16384, 1))).toEqual({ type: 'webp', w: 16384, h: 1 });
        expect(photoSize(T.webp('VP8X', 16777216, 4096))).toEqual({ type: 'webp', w: 16777216, h: 4096 });
    });

    test('pictures as real encoders write them (one pixel each)', () => {
        expect(photoSize('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')).toEqual({ type: 'png', w: 1, h: 1 });
        expect(photoSize('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='))
            .toEqual({ type: 'jpeg', w: 1, h: 1 });
        expect(photoSize('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA')).toEqual({ type: 'webp', w: 1, h: 1 });
        expect(photoSize('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==')).toEqual({ type: 'webp', w: 1, h: 1 });
    });

    test('a JPEG\'s size is found behind whatever a camera or a browser wrote ahead of it', () => {
        expect(photoSize(T.jpeg(1024, 768, { before: 70000 }))).toEqual({ type: 'jpeg', w: 1024, h: 768 });     // two blocks of notes (EXIF, a colour profile)
        expect(photoSize(T.jpeg(1024, 768, { before: 400000 }))).toEqual({ type: 'jpeg', w: 1024, h: 768 });
        const sof = [0xFF, 0xC0, 0, 17, 8, 0x01, 0x00, 0x02, 0x00, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];       // 512 wide, 256 high
        expect(photoSize(b64([0xFF, 0xD8, 0xFF, 0xFF, 0xFF, 0xDB, 0, 4, 1, 2, 0xFF, 0xD0, 0xFF, 0x01, ...sof]))).toEqual({ type: 'jpeg', w: 512, h: 256 });   // fill bytes, a table, markers with nothing after them
        // tables that are not a frame header (Huffman, arithmetic conditioning) are passed over
        expect(photoSize(b64([0xFF, 0xD8, 0xFF, 0xC4, 0, 5, 9, 9, 9, 0xFF, 0xCC, 0, 4, 9, 9, ...sof]))).toEqual({ type: 'jpeg', w: 512, h: 256 });
    });

    test('anything else is no picture of ours, whatever a message calls it', () => {
        const none = [
            '', 'AAAA', 'not base64 at all!', '<img src=x onerror=alert(1)>', T.gif(100, 100),
            b64([0x42, 0x4D, ...new Array(60).fill(0)]),                                          // a BMP
            b64([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WAVEfmt '), ...new Array(30).fill(0)]),
            b64([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBPALPH'), ...new Array(30).fill(0)]),   // a WebP that starts with no picture
            b64([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, ...Buffer.from('tEXt'), ...new Array(20).fill(0)]),   // a PNG whose first chunk is not its header
            b64([0xFF, 0xD8, 0xFF, 0xDA, 0, 8, 1, 2, 3, 4, 5, 6, 0xFF, 0xC0, 0, 17, 8, 0, 9, 0, 9, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),   // the picture's data begins before any frame header
            b64([0xFF, 0xD8, 0xFF, 0xD9]), b64([0xFF, 0xD8, 0x00, 0x10, 0xFF, 0xC0]), b64([0xFF, 0xD8, 0xFF, 0xE0, 0, 1, 0, 0, 0, 0, 0, 0]),         // ended, broken, a block of impossible length
            T.jpeg(1024, 768).slice(0, 32),                                                      // cut off before its size
            T.jpeg(0, 768), T.png(0, 5), T.jpeg(5, 0)                                             // a side of nothing
        ];
        for (const x of none) expect(photoSize(x), x.slice(0, 40)).toBeNull();
        for (const x of [null, undefined, 5, {}, []]) expect(photoSize(x)).toBeNull();
    });
});

test.describe('words as they are kept', () => {
    const { asText } = engine();

    test('a string or a number, nothing else; cut to a length counted as it is stored, never through an emoji', () => {
        expect(asText('hello', 24)).toBe('hello');
        expect(asText(42, 24)).toBe('42');
        for (const x of [null, undefined, {}, [], true, { toString: () => 'x' }]) expect(asText(x, 24)).toBe('');
        expect(asText('x'.repeat(100), 24)).toBe('x'.repeat(24));
        expect(asText('🛼'.repeat(30), 24)).toBe('🛼'.repeat(12));           // an emoji is two characters where it is stored
        expect(asText('a' + '🛼'.repeat(30), 24)).toBe('a' + '🛼'.repeat(11));  // and is never cut in half
        expect(asText('🛼'.repeat(3000), 2000)).toBe('🛼'.repeat(1000));
    });

    test('no control characters and no half of a surrogate pair; a message keeps its line breaks and tabs', () => {
        const junk = 'a\u0000b\u0007c\u001fd\u007fe\u0080f\u009fg';
        expect(asText(junk, 100)).toBe('abcdefg');
        expect(asText('one\ntwo\tthree\r\nfour', 100)).toBe('onetwothreefour');
        expect(asText('one\ntwo\tthree\r\nfour', 100, true)).toBe('one\ntwo\tthree\nfour');
        expect(asText('half\ud83d a pair\udffd here', 100)).toBe('half a pair here');
        expect(asText('whole 🛼 pair', 100)).toBe('whole 🛼 pair');
        // what would have been six characters each in the saved chat is nothing now
        const kept = asText('\u0001'.repeat(2000) + 'x' + '\ud800'.repeat(2000), 2000, true);
        expect([kept, JSON.stringify(kept).length]).toEqual(['x', 3]);
        // a megabyte of it is not walked for the sake of its first words
        const t0 = Date.now();
        expect(asText('y'.repeat(50) + '\u0000'.repeat(4000000), 24)).toBe('y'.repeat(24));
        expect(Date.now() - t0).toBeLessThan(200);
    });
});

test.describe('a name as it is kept, and the tag beside it', () => {
    const { asName, shortTag } = engine();

    test('nothing that turns the letters around, nothing that cannot be seen, single spaces, 24 characters', () => {
        expect(asName('Ann')).toBe('Ann');
        expect(asName('  Ann   of  the   rink  ')).toBe('Ann of the rink');
        expect(asName('x'.repeat(60))).toBe('x'.repeat(24));
        expect(asName('A group with a long name, forty at most, no more', 40)).toBe('A group with a long name, forty at most,');
        for (const x of [null, undefined, {}, [], true]) expect(asName(x)).toBe('');
        expect(asName(7)).toBe('7');
        // direction marks, embeddings, overrides and isolates
        expect(asName('\u202enimdA ehT')).toBe('nimdA ehT');
        expect(asName('A\u200en\u200fn\u061c \u202ax\u202b\u202c\u202d\u2066y\u2067\u2068\u2069')).toBe('Ann xy');
        // characters of no width, fillers that show nothing, a soft hyphen
        expect(asName('A\u200bn\u200cn\u200d\u2060\ufeff\u00ad')).toBe('Ann');
        expect(asName('\u200b\u3164\u2800\u115f\u1160\uffa0 \u200d')).toBe('');
        // control characters and line breaks (a name is one line)
        expect(asName('An\u0000n\nof\tthe\u0007 rink')).toBe('Ann of the rink');
        // a cut never leaves half an emoji, or the joiner of one that was cut in two
        expect(asName('x'.repeat(23) + '🛼')).toBe('x'.repeat(23));
        expect(asName('x'.repeat(21) + '👩\u200d👧')).toBe('x'.repeat(21) + '👩');
    });

    test('an emoji keeps what it is made of: a selector, a joiner between two, a skin tone, a flag\'s letters', () => {
        for (const ok of ['HandsomeBen 🙈', 'Ann ⛸️', 'Ann ❤️', 'Fam 👩\u200d👧', 'Dr 👩🏽\u200d⚕️', 'Flag 🏳️\u200d🌈', 'Go 🇨🇦', '1️⃣ first', '🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}']) expect(asName(ok), ok).toBe(ok);
        // the same characters where no emoji is: gone
        expect(asName('A\ufe0fn\u200dn')).toBe('Ann');
        expect(asName('Ann\u{e0041}\u{e0042}')).toBe('Ann');
        expect(asName('🙈\u200dA')).toBe('🙈A');
    });

    test('the word list\'s stars, as everywhere else, and never a name its host allows', () => {
        const words = { list: () => ['badword', 'wang'], allow: ['wang'] };
        const mine = load(['guard.js', 'pool.js', 'seal.js', 'engine.js'], { words }).engine;
        expect(mine.asName('Coach Wang')).toBe('Coach Wang');
        expect(mine.asName('Mr Badword')).toBe('Mr *******');
        expect(mine.asName('Mr Bad\u200bword')).toBe('Mr *******');   // (what cannot be seen goes first)
    });

    test('the tag: the first eight characters of a key, in two groups', () => {
        expect(shortTag('a1b2c3d4' + 'e'.repeat(56))).toBe('#a1b2 c3d4');
        for (const x of [null, undefined, '', 'A1B2C3D4', 'a1b2c3', 'not a key', 5, {}]) expect(shortTag(x)).toBe('');
    });
});

test.describe('the word list on this device', () => {
    const LIST = ['ass', 'a s s', 'tit', 'badword', 'wang', 'tied up', '@$$', 'a55', 'sanchez', 'dirty sanchez', '2 girls 1 cup', 'xx'];
    const guardOf = (words) => load(['guard.js'], { words }).guard;

    test('a number is a number: digits and signs are read as letters only in a word that already holds a letter', async () => {
        const g = guardOf({ list: () => LIST });
        for (const ok of ['Meet at 455 King', 'the 455 bus', '455', '717 Broadview', 'see you at 5', '4 5 5', '7 1 7', '$5 a skate', '5 + 5', 'rink 4, 5 mins away', 'L4T 1A9', 'class assignment', 'title'])
            expect(g.checkLocal(ok), ok).toBe(false);
        expect(await g.check('Meet at 455 King', { remote: false })).toEqual({ ok: true });
        // a listed word is still one however it is spelt, inside a word that has letters
        for (const bad of ['what an ass', 'ASS', 'a$$', 'you @ss', 'A55', 'T1T', 'b4dw0rd', 'a b4dword here', 'badword!', '2 girls 1 cup', 'a s s', 'dirty sanchez'])
            expect(g.checkLocal(bad), bad).toBe(true);
        // an entry of the list made of signs alone still counts as written, alone
        expect(g.checkLocal('@$$')).toBe(true);
        expect(g.checkLocal('you @$$ you')).toBe(true);
        expect(await g.check('a b4dw0rd here')).toEqual({ ok: false, reason: 'local' });
        // starring is as it was: the words as the list has them
        expect(g.clean('one badword two, 455 King, ASS')).toBe('one ******* two, 455 King, ***');
        for (const x of ['', null, undefined]) { expect(g.checkLocal(x)).toBe(false); expect(g.clean(x)).toBe(x); }
    });

    test('the words a host allows are neither refused nor starred; the rest of the list stands, and so does a longer entry that holds an allowed word', async () => {
        const plain = guardOf({ list: () => LIST });
        expect([plain.checkLocal('Coach Wang'), plain.checkLocal('I\'m tied up till 6'), plain.clean('Coach Wang')]).toEqual([true, true, 'Coach ****']);
        const g = guardOf({ list: () => LIST, allow: ['wang', 'Tied Up', 'sanchez', 5, null, ''] });
        for (const ok of ['Coach Wang', 'WANG', 'w4ng', 'I\'m tied up till 6', 'Ms Sanchez']) expect(g.checkLocal(ok), ok).toBe(false);
        expect(g.clean('Coach Wang is tied up, said Ms Sanchez')).toBe('Coach Wang is tied up, said Ms Sanchez');
        for (const bad of ['dirty sanchez', 'a badword', 'ass']) expect(g.checkLocal(bad), bad).toBe(true);
        expect(g.clean('a badword, Wang')).toBe('a *******, Wang');
        expect(await g.check('Coach Wang is tied up', { remote: false })).toEqual({ ok: true });
        // a list the host allows all of is no list
        expect(guardOf({ list: () => ['wang'], allow: ['wang'] }).checkLocal('wang')).toBe(false);
    });

    test('the skating app, with its own list: what people here really type is sent, and what the list is for is not', () => {
        const page = { window: {} };
        vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'skate', 'projects', 'js', 'profanity-list.js'), 'utf8'), page);
        const list = Array.from(page.window.PROFANITY_LIST);
        const host = hostConfig();
        expect(Array.from(host.words.allow)).toEqual(expect.arrayContaining(['wang', 'tied up']));
        expect(host.words.allow.length).toBeLessThan(40);               // short: the list itself is the owner's, and stays
        const g = guardOf({ list: () => list, allow: Array.from(host.words.allow) });
        // (a rink and two addresses out of the app's own data; a surname; what the audit found refused)
        for (const ok of ['Meet at 455 King', 'I\'m tied up till 6', 'Coach Wang', 'Cummer Park Community Centre at 7', '455 Cosburn Ave', 'Van Horne Avenue and Lucifer Drive', '717 Broadview', 'Willie O\'Ree played here', 'ask Jerry Lynch'])
            expect(g.checkLocal(ok), ok).toBe(false);
        for (const bad of ['sh1t', 'what an a55', 'dirty sanchez', 'f u c k']) expect(g.checkLocal(bad), bad).toBe(true);
        // every allowed word is one the list really holds (an entry that allows nothing is a typing mistake)
        const held = new Set(list.map(w => String(w).toLowerCase()));
        expect(Array.from(host.words.allow).filter(w => !held.has(w))).toEqual([]);
    });

    test('the list is made into a pattern once, not once for every message', () => {
        let asked = 0;
        const g = guardOf({ list: () => { asked++; return LIST; } });
        expect(g.clean('warm up: a badword')).toBe('warm up: a *******');
        const Real = globalThis.RegExp;
        let made = 0;
        globalThis.RegExp = class extends Real { constructor(...a) { super(...a); made++; } };
        try {
            for (let i = 0; i < 300; i++) { g.clean(`message ${i} with a badword in it`); g.checkLocal(`message ${i} at 455 King`); }
        } finally { globalThis.RegExp = Real; }
        expect([made, asked]).toEqual([0, 1]);
        // and a host's new list is taken up when it says so
        g.resetLocal();
        expect(g.clean('a badword')).toBe('a *******');
        expect(asked).toBe(2);
    });
});

test.describe('a link in some words', () => {
    test('a long run of punctuation after an address costs nothing', () => {
        // the engine looks at the page's own address to tell its own links: a page for the length of this test
        const had = Object.prototype.hasOwnProperty.call(globalThis, 'window'), was = globalThis.window;
        globalThis.window = { ...(was || {}), location: { origin: 'https://rink.example', pathname: '/app/' } };
        try {
            const api = load(['guard.js', 'pool.js', 'seal.js', 'engine.js'], { app: 'rink', ns: 'rink' }).engine;
            const secret = 'ab'.repeat(32), url = `https://rink.example/app/#i=${secret}.${Buffer.from('Friday crew').toString('base64url')}`;
            expect(api.groupLinks(`come: ${url}). See (${url}), ok?`).map(l => [l.url, l.inv.secret])).toEqual([[url, secret]]);
            expect(api.plainWords(`come: ${url}!!!`)).toBe('come: Group: Friday crew!!!');
            // sixty thousand closing brackets after the address, and one letter after them
            const t0 = Date.now();
            const got = api.groupLinks(`${url}${')'.repeat(60000)}x`);
            const took = Date.now() - t0;
            expect(got.map(l => l.inv.secret)).toEqual([secret]);
            expect(took).toBeLessThan(1000);
        } finally {
            if (had) globalThis.window = was; else delete globalThis.window;
        }
    });
});
