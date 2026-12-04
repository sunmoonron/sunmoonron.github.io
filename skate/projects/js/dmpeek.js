/**
 * SkateDmPeek — is a DM waiting, while the Chats section is off? (v3.32)
 *
 * With Chats off the chat code is not loaded and no relay is connected, so a DM
 * (or the dev's reply to a feedback message) went unseen until Chats was opened
 * again. This asks the one question that fixes it, and nothing more:
 *
 *   - Only on a device that already holds a chat key (skate_identity_v1: the
 *     person has opened chat here before; cleared site data means no key, so no
 *     question), and only while "Allow DMs" is on. app.js decides that and loads
 *     this file; an ordinary visit never downloads it.
 *   - One websocket to the site's own relay, one read-only REQ ("kind 4 events
 *     addressed to this key, last 30 days": the window the chat itself uses),
 *     closed at EOSE. Nothing is published: no presence, no receipt. No other
 *     relay is asked.
 *   - The count is worked out here, on the device, the way the chat counts
 *     unread: messages from others, newer than the last time their thread was
 *     read on this device, muted people left out. To tell a message from a
 *     reaction, a deletion or one part of a photo the events are decrypted with
 *     the device's own key (nostr.bundle.js, fetched only when there is
 *     something to decrypt). Nothing decrypted is kept or shown: just numbers.
 *
 * count() → { total, chats, dev, from: [pubkey, …] }   (dev = from the dev inbox key: replies to feedback)
 *         → null when the relay could not be asked (no number is better than a wrong one).
 */
window.SkateDmPeek = (() => {
    'use strict';

    const IDENTITY_KEY = 'skate_identity_v1', CHAT_KEY = 'skate_chat_v8', MUTED_KEY = 'skate_muted_v1';   // shared with chat-v2.js
    const DM_KIND = 4, WINDOW_S = 30 * 86400, WAIT_MS = 7000;
    const HEX64 = /^[0-9a-f]{64}$/;

    /** The chat key on this device, or null. */
    function identity() {
        try {
            const p = JSON.parse(localStorage.getItem(IDENTITY_KEY) || 'null');
            return p && HEX64.test(p.pk || '') && HEX64.test(p.sk || '') ? { pk: p.pk, sk: p.sk } : null;
        } catch { return null; }
    }

    /** What the chat last saved on this device: when each DM thread was last read, and who is muted. */
    function known(pk) {
        const lastRead = {}, muted = new Set();
        try {
            const st = JSON.parse(localStorage.getItem(CHAT_KEY) || 'null');
            if (st && (!st.threadsOwner || st.threadsOwner === pk)) {
                for (const [who, t] of Object.entries(st.dmThreads || {})) lastRead[who] = Number(t && t.lastReadTs) || 0;
            }
        } catch { /* no saved chat: every DM in the window is new */ }
        try { (JSON.parse(localStorage.getItem(MUTED_KEY) || '[]') || []).forEach(k => muted.add(k)); } catch { /* nobody muted */ }
        return { lastRead, muted };
    }

    /** One question, one answer: the DM events addressed to `pk` since `since`. null = the relay could not be asked. */
    function ask(relay, pk, since) {
        return new Promise((resolve) => {
            const SUB = 'dm-peek';
            const events = new Map();
            let ws = null, done = false, answered = false;
            const finish = (ok) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(['CLOSE', SUB])); } catch { /* closing anyway */ }
                try { if (ws) ws.close(); } catch { /* closed */ }
                resolve(ok ? [...events.values()] : null);
            };
            const timer = setTimeout(() => finish(answered), WAIT_MS);
            try { ws = new WebSocket(relay); } catch { finish(false); return; }
            ws.onopen = () => { try { ws.send(JSON.stringify(['REQ', SUB, { kinds: [DM_KIND], '#p': [pk], since, limit: 300 }])); } catch { finish(false); } };
            ws.onmessage = (m) => {
                let d;
                try { d = JSON.parse(m.data); } catch { return; }
                if (!Array.isArray(d) || d[1] !== SUB) return;
                if (d[0] === 'EVENT' && d[2] && typeof d[2].id === 'string') events.set(d[2].id, d[2]);
                else if (d[0] === 'EOSE') { answered = true; finish(true); }
                else if (d[0] === 'CLOSED') finish(answered);
            };
            ws.onerror = () => finish(answered);
            ws.onclose = () => finish(answered);
        });
    }

    const hexToBytes = (hex) => { const b = new Uint8Array(hex.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.substr(i * 2, 2), 16); return b; };

    /**
     * opts: { relay, dev (the dev inbox pubkey), tools: () => Promise (loads window.NostrTools), now? }
     * Pure apart from the websocket and the two reads of localStorage.
     */
    async function count(opts) {
        const id = identity();
        if (!id || !opts || !opts.relay) return null;
        const now = Number(opts.now) || Date.now();
        const { lastRead, muted } = known(id.pk);
        const events = await ask(opts.relay, id.pk, Math.floor(now / 1000) - WINDOW_S);
        if (!events) return null;

        // from someone else, to this key, not muted, newer than that thread was last read here (and not dated in the future)
        const fresh = events.filter(e => e && e.kind === DM_KIND && HEX64.test(e.pubkey || '') && e.pubkey !== id.pk && !muted.has(e.pubkey)
            && Array.isArray(e.tags) && e.tags.some(t => t[0] === 'p' && t[1] === id.pk)
            && Number.isFinite(e.created_at) && e.created_at * 1000 > (lastRead[e.pubkey] || 0) && e.created_at * 1000 < now + 600000
            && typeof e.content === 'string');
        const none = { total: 0, chats: 0, dev: 0, from: [] };
        if (!fresh.length) return none;

        await opts.tools();
        const NT = window.NostrTools;
        if (!NT || !NT.nip44) return null;
        const sk = hexToBytes(id.sk);
        const keys = {};                                   // one conversation key per sender
        const messages = [];                               // { ids: [event ids], from, ts }
        const photos = {};                                 // "<sender>|<photo id>" → { of, parts: Set, ids, ts }
        const deleted = new Set();
        for (const e of fresh) {
            let c = null;
            try {
                const key = keys[e.pubkey] || (keys[e.pubkey] = NT.nip44.getConversationKey(sk, e.pubkey));
                c = JSON.parse(NT.nip44.decrypt(e.content, key));
            } catch { continue; }                          // not ours to read, or not a message of this app
            if (!c || typeof c !== 'object') continue;
            if (c.type === 'react') continue;              // a reaction is not a message
            if (c.type === 'delete') { if (typeof c.to === 'string') deleted.add(c.to); continue; }
            if (c.type === 'attach') {                     // a photo comes as numbered parts: one message, once every part is here (as in the chat)
                if (typeof c.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(c.id) || !(c.of >= 1 && c.of <= 12) || !(c.part >= 0 && c.part < c.of)) continue;
                const p = photos[`${e.pubkey}|${c.id}`] || (photos[`${e.pubkey}|${c.id}`] = { of: c.of, parts: new Set(), ids: [], from: e.pubkey, ts: 0 });
                p.parts.add(c.part); p.ids.push(e.id); p.ts = Math.max(p.ts, e.created_at);
                continue;
            }
            messages.push({ ids: [e.id], from: e.pubkey, ts: e.created_at });
        }
        Object.values(photos).forEach(p => { if (p.parts.size >= p.of) messages.push({ ids: p.ids, from: p.from, ts: p.ts }); });

        const per = {};
        messages.filter(m => !m.ids.some(i => deleted.has(i))).forEach(m => { const o = per[m.from] || (per[m.from] = { n: 0, ts: 0 }); o.n++; o.ts = Math.max(o.ts, m.ts); });
        const devKey = HEX64.test(opts.dev || '') ? opts.dev : '';
        // on the dev's own device every DM is a feedback thread; for everyone else the dev's key is the reply to their feedback
        const isDevDevice = !!devKey && id.pk === devKey;
        let chats = 0, dev = 0;
        const from = [];
        Object.entries(per).sort((a, b) => b[1].ts - a[1].ts).forEach(([who, o]) => {
            if (isDevDevice || who === devKey) dev += o.n;
            else { chats += o.n; from.push(who); }
        });
        return { total: chats + dev, chats, dev, from };
    }

    return { identity, count };
})();

if (typeof module !== 'undefined') module.exports = window.SkateDmPeek;
