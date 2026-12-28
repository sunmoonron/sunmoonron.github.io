/**
 * SealedChat.qr: a link as a QR code (v4.2), for the two moments when a link has to get from one screen to another
 * without being sent anywhere: bringing people into a group at the rink, and moving one's chats to a new phone.
 *
 * Written here rather than fetched: a service that draws them would be told every link, and a group's link is its key.
 * Any text, as bytes (UTF-8), in the smallest of versions 1 to 40 it fits, error correction M (L where M would need
 * more than version 20: a denser code is harder to scan than a less forgiving one). ISO/IEC 18004.
 *
 *     qr.matrix(text) → rows of true (dark) and false, or null when it is too long
 *     qr.picture(text, label) → an <svg>: dark on white with a quiet edge whatever the page's colours are, as scanners need
 */
(function (root) {
    'use strict';

    const NS = root.SealedChat = root.SealedChat || {};

    // by version, 1 to 40: error correction bytes in a block, and how many blocks
    const EC = {
        L: { bits: 1, per: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30], blocks: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25] },
        M: { bits: 0, per: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28], blocks: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49] }
    };
    /** How many modules of a version hold data and error correction. */
    function room(v) {
        let n = (16 * v + 128) * v + 64;
        if (v >= 2) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v >= 7) n -= 36; }
        return n;
    }
    const dataBytes = (v, e) => Math.floor(room(v) / 8) - e.per[v - 1] * e.blocks[v - 1];

    /* ---------- error correction: Reed-Solomon over GF(256), 0x11D ---------- */
    function mul(x, y) { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 255; }
    function divisor(n) {
        const r = new Array(n).fill(0);
        r[n - 1] = 1;
        let at = 1;
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) { r[j] = mul(r[j], at); if (j + 1 < n) r[j] ^= r[j + 1]; }
            at = mul(at, 2);
        }
        return r;
    }
    function remainder(data, div) {
        const r = new Array(div.length).fill(0);
        for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= mul(c, f); }); }
        return r;
    }

    /** The bytes that go into the code: the text with its header, padded, cut into blocks, each with its correction, interleaved. */
    function codewords(bytes, v, e) {
        const bits = [], put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
        const cap = dataBytes(v, e) * 8;
        put(4, 4); put(bytes.length, v < 10 ? 8 : 16);
        for (const b of bytes) put(b, 8);
        put(0, Math.min(4, cap - bits.length));
        put(0, (8 - (bits.length % 8)) % 8);
        for (let pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
        const data = [];
        for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
        const blocks = e.blocks[v - 1], ec = e.per[v - 1], raw = Math.floor(room(v) / 8), short = blocks - (raw % blocks), len = Math.floor(raw / blocks), div = divisor(ec);
        const parts = [];
        for (let i = 0, k = 0; i < blocks; i++) {
            const d = data.slice(k, k + len - ec + (i < short ? 0 : 1));
            k += d.length;
            const c = remainder(d, div);
            if (i < short) d.push(null);                      // (a hole, so that the columns line up)
            parts.push(d.concat(c));
        }
        const out = [];
        for (let i = 0; i < parts[0].length; i++) parts.forEach(p => { if (p[i] !== null) out.push(p[i]); });
        return out;
    }

    const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

    function draw(bytes, v, e) {
        const size = v * 4 + 17, m = Array.from({ length: size }, () => new Array(size).fill(false)), fixed = Array.from({ length: size }, () => new Array(size).fill(false));
        const set = (x, y, on) => { if (x < 0 || y < 0 || x >= size || y >= size) return; m[y][x] = !!on; fixed[y][x] = true; };
        for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }                   // timing
        for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }   // finders
        const n = v === 1 ? 0 : Math.floor(v / 7) + 2, step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, pos = n ? [6] : [];
        for (let p = size - 7; pos.length < n; p -= step) pos.splice(1, 0, p);
        pos.forEach((x, i) => pos.forEach((y, j) => {                                                         // alignment
            if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) return;
            for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }));
        const format = (mask) => {
            const d = (e.bits << 3) | mask;
            let r = d;
            for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
            const b = ((d << 10) | r) ^ 0x5412, bit = (i) => (b >>> i) & 1;
            for (let i = 0; i <= 5; i++) set(8, i, bit(i));
            set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
            for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
            for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
            for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
            set(8, size - 8, true);
        };
        format(0);
        if (v >= 7) {
            let r = v;
            for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
            const b = (v << 12) | r;
            for (let i = 0; i < 18; i++) { const on = (b >>> i) & 1, p = size - 11 + (i % 3), q = Math.floor(i / 3); set(p, q, on); set(q, p, on); }
        }
        const words = codewords(bytes, v, e);
        let i = 0;
        for (let right = size - 1; right >= 1; right -= 2) {
            if (right === 6) right = 5;
            for (let k = 0; k < size; k++) for (let j = 0; j < 2; j++) {
                const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - k : k;
                if (!fixed[y][x] && i < words.length * 8) { m[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
            }
        }
        const flip = (mask) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y) === 0) m[y][x] = !m[y][x]; };
        let best = 0, low = Infinity;
        for (let k = 0; k < 8; k++) { flip(k); format(k); const p = penalty(m, size); if (p < low) { low = p; best = k; } flip(k); }
        flip(best); format(best);
        return m;
    }
    /** How hard a pattern would be to read (long runs, blocks of one colour, false finders, too dark or too light): the mask with the least wins. */
    function penalty(m, size) {
        let p = 0, dark = 0;
        const line = (at) => {
            let run = 0, last = null;
            const cells = [];
            for (let i = 0; i < size; i++) { const c = at(i); cells.push(c ? 1 : 0); if (c === last) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else { last = c; run = 1; } }
            const s = cells.join('');
            for (const f of ['10111010000', '00001011101']) for (let i = s.indexOf(f); i >= 0; i = s.indexOf(f, i + 1)) p += 40;
        };
        for (let k = 0; k < size; k++) { line(i => m[k][i]); line(i => m[i][k]); }
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            if (m[y][x]) dark++;
            if (x + 1 < size && y + 1 < size && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
        }
        return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
    }

    function matrix(text) {
        const bytes = [...new TextEncoder().encode(String(text))];
        for (const [e, most] of [[EC.M, 20], [EC.L, 40]]) for (let v = 1; v <= most; v++) if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= dataBytes(v, e) * 8) return draw(bytes, v, e);
        return null;
    }
    function picture(text, label = 'QR code') {
        const m = matrix(text), doc = root.document;
        if (!m || !doc) return null;
        const S = 'http://www.w3.org/2000/svg', n = m.length + 8, svg = doc.createElementNS(S, 'svg'), node = (tag, attrs) => { const x = doc.createElementNS(S, tag); for (const [k, v] of Object.entries(attrs)) x.setAttribute(k, v); return x; };
        for (const [k, v] of Object.entries({ viewBox: `0 0 ${n} ${n}`, role: 'img', 'aria-label': label, 'shape-rendering': 'crispEdges', class: 'sc-qr' })) svg.setAttribute(k, v);
        svg.appendChild(node('rect', { width: n, height: n, fill: '#ffffff' }));
        let d = '';
        m.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x]) { let w = 1; while (row[x + w]) w++; d += `M${x + 4} ${y + 4}h${w}v1h-${w}z`; x += w; } });
        svg.appendChild(node('path', { d, fill: '#000000' }));
        return svg;
    }

    NS.qr = { matrix, picture };
    if (typeof module !== 'undefined') module.exports = NS.qr;
})(typeof window !== 'undefined' ? window : globalThis);
