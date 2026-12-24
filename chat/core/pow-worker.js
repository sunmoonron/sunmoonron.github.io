/**
 * The proof-of-work miner, off the main thread (guard.js: mine()).
 *
 * A custom miner instead of NostrTools.nip13.minePow: that one REWRITES created_at to "now" every second while it
 * works, which destroys the strictly increasing times that ordering depends on (a + and a - mined in the same second
 * came out equal, so other apps rejected the -). This one never touches created_at.
 *
 * v3.52: a file of its own. It was built from a string into a blob: worker before, which the page's policy
 * (index.html) would have had to allow.
 *
 * v4.0: which NostrTools file to load is the page's to say (guard.js puts it in this file's own address, ?lib=…, when
 * the host names one: config.lib), so the miner and the page share one copy whatever the site's folders are. Only a
 * file of this site is ever loaded. With nothing said, it is the copy two folders up, where the skating site keeps it.
 *
 * A host may start the miner from a file of its own that loads this one and is nothing else (config.powWorker, see
 * guard.js: so that its service worker answers for the miner). "This file's own address" is then that file's, the
 * worker's: ?lib=… is read from there, and the copy two folders up is counted from there.
 */
const LIB = (() => {
    const fallback = '../../assets/js/nostr.bundle.js?v=1';
    try {
        const asked = new URL(self.location.href).searchParams.get('lib');
        if (!asked) return fallback;
        const u = new URL(asked, self.location.href);
        return u.origin === self.location.origin ? u.href : fallback;
    } catch { return fallback; }
})();
importScripts(LIB);

const pow = (id) => {
    let bits = 0;
    for (let i = 0; i < id.length; i++) {
        const nibble = parseInt(id[i], 16);
        if (nibble === 0) { bits += 4; continue; }
        bits += Math.clz32(nibble) - 28;
        break;
    }
    return bits;
};
const mine = (evt, bits) => {
    const e = { ...evt, tags: evt.tags.map(t => t.slice()) };
    const tag = ['nonce', '0', String(bits)];
    e.tags.push(tag);
    let count = 0;
    while (true) {
        tag[1] = String(++count);
        e.id = NostrTools.getEventHash(e);
        if (pow(e.id) >= bits) return e;
    }
};
onmessage = (e) => {
    try { postMessage({ job: e.data.job, ok: true, event: mine(e.data.event, e.data.bits) }); }
    catch (err) { postMessage({ job: e.data.job, ok: false, error: String(err) }); }
};
