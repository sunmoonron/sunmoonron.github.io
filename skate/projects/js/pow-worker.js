// FROZEN at v3.56. Kept only for browser tabs opened before v4.0: their app.js still asks for this file by this
// name, and it has to match that app, so nothing here changes. The live code is chat/core/pow-worker.js; the app no
// longer loads this file. It can be deleted after 2027-01-31.
/**
 * The proof-of-work miner, off the main thread (moderation.js: mine()).
 *
 * A custom miner instead of NostrTools.nip13.minePow: that one REWRITES created_at to "now" every second while it
 * works, which destroys the strictly increasing times that ordering depends on (a + and a - mined in the same second
 * came out equal, so other apps rejected the -). This one never touches created_at.
 *
 * v3.52: a file of its own. It was built from a string into a blob: worker before, which the page's policy
 * (index.html) would have had to allow.
 */
importScripts('../../../assets/js/nostr.bundle.js?v=1');   // the same file and version app.js loads (COMMUNITY_SCRIPTS)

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
