/**
 * v3.48: blue-jay stickers, our own jay (never the team's logo). Pictures, not drawings in code: one WebP each in
 * assets/stickers/ (about 20 KB), listed in assets/stickers/stickers.json. A new sticker is a picture and a line in that
 * list, which skate/tests/tools/sticker-prep.py makes from any square picture on white: nothing here changes.
 *
 * Style from what LINE and KakaoTalk users send most (LINE's 2025 usage review: clear emotion, everyday use, a
 * character you know at once; the top packs: Chiikawa, Milk & Mocha, Shimaenaga, Kakao's duck): a soft mochi body,
 * a tiny face, hatched pink blush, a thin soft outline, flat pastels, the whole body squashed, stretched or melted for
 * the feeling, one short word in chunky letters, and a white die-cut edge so the letters read on a dark chat. The
 * jay's own marks: a light blue cap that dips to a point, so the white face is a heart; a fluffy crest; a dark
 * necklace. The first twelve were drawn by Canva's AI, one prompt each in one conversation.
 *
 * Only a sticker's name travels in a message ({sticker: 'lol'}, a few bytes); every app shows it from its own copy. With
 * it go its words in brackets, "[LOL]" (v3.48.1; "😂 LOL" before), which an app shows where it cannot draw the sticker
 * (one from before v3.48, a name its copy of the list lacks, a picture it cannot get): plainly a sticker, not something
 * typed, and the same words for the same sticker, so they can stand for it later (labels are unique; a later pack can
 * name its own, "[Cat LOL]"). Nothing typed means nothing to check: stickers skip the word filter. The pictures are
 * fetched together once the chat code loads, and the service worker keeps them, so the site's host never sees which
 * sticker anyone looks at, or when.
 */
window.SkateStickers = (() => {
    const RE = /^[a-z][a-z0-9-]{1,23}$/;
    const BASE = 'assets/stickers/';
    let list = [], byId = new Map(), state = 'loading';
    const waiters = [];

    /** One entry of the list, checked (it is our own file, but a typo must not break the chat). */
    function clean(s) {
        if (!s || typeof s !== 'object' || !RE.test(s.id || '')) return null;
        const label = String(s.label || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24);
        const emoji = String(s.emoji || '').replace(/[\u0000-\u001f\u007f<>A-Za-z0-9]/g, '').trim().slice(0, 8);
        const v = Math.max(1, Math.min(9999, parseInt(s.v, 10) || 1));
        return label ? { id: s.id, label, emoji: emoji || '🐦', v } : null;
    }
    const url = (id) => { const s = byId.get(id); return s ? `${BASE}${s.id}.webp?v=${s.v}` : null; };

    const ready = fetch(`${BASE}stickers.json?v=${encodeURIComponent(window.SkateConfig?.version || '1')}`, { credentials: 'omit' })
        .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
        .then(data => {
            const seen = new Set();
            list = (Array.isArray(data?.stickers) ? data.stickers : []).map(clean).filter(s => s && !seen.has(s.id) && seen.add(s.id)).slice(0, 300);
            byId = new Map(list.map(s => [s.id, s]));
            state = 'ready';
            // every picture now, in the background (not one by one as messages show them)
            const fetchAll = () => list.forEach(s => { const im = new Image(); im.decoding = 'async'; im.src = url(s.id); });
            if (window.requestIdleCallback) requestIdleCallback(fetchAll, { timeout: 3000 }); else setTimeout(fetchAll, 500);
        })
        .catch(() => { state = 'failed'; })
        .then(() => { waiters.splice(0).forEach(fn => { try { fn(); } catch (e) { console.warn('[SkateStickers]', e); } }); });

    return {
        RE,
        /** 'loading', then 'ready' or 'failed' (offline before the list was ever fetched). */
        get state() { return state; },
        get list() { return list.slice(); },
        ready,
        /** Run once the list is in (or could not be had); at once if that is already so. */
        onReady(fn) { if (state === 'loading') waiters.push(fn); else fn(); },
        has: (id) => byId.has(id),
        url,
        label: (id) => byId.get(id)?.label || '',
        /** The words a sticker travels with and shows where it cannot be drawn: "[LOL]". */
        words: (id) => (byId.has(id) ? `[${byId.get(id).label}]` : ''),
        emoji: (id) => byId.get(id)?.emoji || ''
    };
})();
