/**
 * The Toronto Skating app as the host of the chat (chat/core).
 *
 * v4.0: the chat engine knew this app by name until now: its settings, its screen, its rooms, where it keeps things,
 * which relays it talks to. It is a core of its own now (chat/core/engine.js, pool.js, seal.js, guard.js) that any
 * page can host, and this file is what this app tells it: SealedChat.config (the list is at the top of engine.js).
 * Every value is the one the old files held (chat-v2.js, sealed.js, nostr-core.js, moderation.js), so nothing on the
 * wire or in anyone's saved chat changes.
 *
 * FROZEN, whatever else changes here: `ns` (it enters every HMAC that finds, opens and unsends a sealed box), the two
 * mailbox keys (our relay's write policy names them, and every box carries one), the storage keys, the rooms'
 * passphrases (a room's key is made from its passphrase) and names.person (it travels in replies). A change to any
 * of them cuts this app off from every box, group and saved chat there is.
 *
 * Loading this file does nothing but say these things. It is fetched with the chat code, and also alone with seal.js
 * by the "is a DM waiting" check while Chats is off (app.js ensureSealTools), when nothing else of the chat is
 * there. So nothing is read as it loads: SkateConfig, SkateSettings, SkateUI, SkateFavorites, SkateStickers and
 * SkateApp are looked up when the chat asks (a test changes SkateConfig.devPubkey while the app runs; settings change
 * while it runs).
 */
(function () {
    'use strict';

    const CFG = () => window.SkateConfig || {};
    const SETTINGS_KEY = 'skate_settings_v1', FAVORITES_KEY = 'skate_favorites_v2';   // the app's own, carried in a backup

    // Rooms and name pools come from the central SkateConfig; these stand in only if it has none (they were the
    // engine's inline fallback).
    const DEFAULT_ROOMS = {
        leisure: { name: 'Leisure Skating', passphrase: 'toronto-leisure-skate-public-2025', emoji: '⛸️', desc: 'Casual skating & fun', autoJoin: true },
        shinny:  { name: 'Shinny Hockey',   passphrase: 'toronto-shinny-hockey-public-2025', emoji: '🏒', desc: 'Drop-in hockey games', autoJoin: true },
        figure:  { name: 'Figure Skating',  passphrase: 'toronto-figure-skate-public-2025', emoji: '⛸️', desc: 'Spins, jumps & grace', autoJoin: true },
        general: { name: 'General Chat',    passphrase: 'toronto-skating-general-public-2025', emoji: '💬', desc: 'Help, tips & chill', autoJoin: true, defaultActive: true },
        newbies: { name: 'New Skaters',     passphrase: 'toronto-new-skaters-public-2026', emoji: '🐣', desc: 'First laps, zero judgement', autoJoin: true }
    };
    const NAME_POOLS = {
        adjectives: ['Swift', 'Gliding', 'Frozen', 'Quick', 'Cool', 'Icy', 'Smooth', 'Fast', 'Chill', 'Frosty'],
        nouns: ['Skater', 'Penguin', 'Blade', 'Tiger', 'Bear', 'Fox', 'Wolf', 'Hawk', 'Star', 'Flash']
    };

    // ---------- what a message of this app may carry (v3.51: cleaned at the door) ----------
    // Only the fields a card is drawn from are kept, as short strings, a time only when it is one. The engine calls this
    // for each type named in `cards` below and hands in its own way of cutting a value to a length (asText).
    const CLOCK_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;
    function cleanData(type, d, asText) {
        if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
        const out = {};
        const put = (k, n) => { const v = asText(d[k], n).replace(/[\u0000-\u001f\u007f]/g, ' ').trim(); if (v) out[k] = v; };
        if (type === 'share') {
            for (const [k, n] of [['activity', 120], ['location', 120], ['date', 40], ['programId', 200], ['official', 500], ['site', 60], ['note', 120], ['city', 40]]) put(k, n);
            for (const k of ['time', 'endTime']) if (typeof d[k] === 'string' && CLOCK_RE.test(d[k].trim())) out[k] = d[k].trim();
            if (d.paid) out.paid = true;
            const price = Number(d.price);
            if (out.paid && Number.isFinite(price) && price > 0 && price < 1000) out.price = price;
        } else if (type === 'guide') {
            put('guideId', 200); put('title', 140); put('category', 40); put('excerpt', 300);
        }
        if (d.hq) out.hq = 1;                                 // the dev's own notes (devchat.js)
        put('ctx', 200);
        return Object.keys(out).length ? out : null;
    }

    // ---------- the app's own part of a backup: settings and saved sessions ----------
    const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
    function restoreBackup(b) {
        if (b.settings && typeof b.settings === 'object') {
            let cur = {};
            try { cur = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch {}
            localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...cur, ...b.settings, setupDone: true }));
        }
        if (Array.isArray(b.favorites)) localStorage.setItem(FAVORITES_KEY, JSON.stringify(b.favorites.filter(x => typeof x === 'string').slice(0, 500)));
    }

    // ---------- sharing a session or a guide into a chat ----------
    // These were the engine's own until v4.0. The engine sends a card (shareTo); what a session's card says is this app's.
    let chat = null;                                          // the engine's API, once it has loaded (extend, below)
    /**
     * The group on screen, as a place to share to (what a share with no place named falls back on). Read from the
     * engine as it is: getState() would also count every conversation's unread and set the page's title again.
     */
    const openGroup = () => { const id = chat.activeGroupId; return id ? { kind: 'group', id } : null; };
    // v3.8: toasts live in an always-loaded module (ui.js); the old SkateChat.Notify stays as a thin alias, and is
    // what the engine's own toasts and title count go through (ui, below).
    const Notify = {
        toast: (m, t, d) => window.SkateUI.toast(m, t, d),
        updateTitle: (n) => window.SkateUI.updateTitle(n)
    };

    function programCard(program) {
        const activity = program.Activity || program['Activity Title'] || 'Unknown';
        const location = program.LocationName || program['Location Name'] || '';
        const dateStr = program['Start Date Time'] || program['Start Date'] || '';
        let dateDisplay = '';
        if (dateStr) {
            // parse as LOCAL date — `new Date('YYYY-MM-DD')` is UTC and shifted the day
            const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
            const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(dateStr);
            dateDisplay = d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
        }
        const card = {
            activity, location, date: dateDisplay,
            time: program['Start Time'] || '', endTime: program['End Time'] || '',
            programId: window.SkateFavorites.getId(program)
        };
        // Official page (toronto.ca location page / venue site) so recipients
        // can verify the schedule for themselves before travelling.
        const official = window.SkateApp?.officialUrl?.(program);
        if (official) { card.official = official; card.site = window.SkateApp?.officialSite?.(program) || ''; }
        // Paid venues: the recipient must know money changes hands BEFORE
        // they show up — carry the flag + exact price on the wire.
        if (program.Paid) {
            card.paid = true;
            const p = Number(program.Price);
            if (Number.isFinite(p) && p > 0) card.price = p;
        }
        if (program.PriceNote) card.note = String(program.PriceNote).slice(0, 120);   // e.g. residents-only free
        // Municipality for the recipient's map link (external venues sit in
        // Stouffville, Oshawa, Vaughan… — the same rule as the app's city chips).
        const city = window.SkateConfig?.sourceInfo?.[program.Source || 'city']?.city || program.District || '';
        if (city && city !== 'Toronto') card.city = String(city).slice(0, 40);
        return card;
    }

    async function shareProgram(program, dest) {
        const data = programCard(program);
        const target = dest || openGroup();
        if (!target) return false;
        const ok = await chat.shareTo(target, { type: 'share', text: `⛸️ ${data.activity}`, data });
        if (ok) Notify.toast(`Shared to ${target.name || 'the chat'} 📤`, 'success', 2000);
        else Notify.toast('The share did not reach the relays. Try again.', 'error');
        return ok;
    }

    async function shareGuide(guideRef, dest) {
        // guideRef: {guideId, title, category, excerpt?}
        if (!dest) return false;
        const data = {
            guideId: String(guideRef.guideId || '').slice(0, 64),
            title: String(guideRef.title || '').slice(0, 80),
            category: String(guideRef.category || '').slice(0, 20),
            excerpt: String(guideRef.excerpt || '').slice(0, 200)
        };
        const ok = await chat.shareTo(dest, { type: 'guide', text: `📖 ${data.title}`, data });
        if (ok) Notify.toast(`Guide shared to ${dest.name || 'the chat'} 📖`, 'success', 2000);
        else Notify.toast('The share did not reach the relays. Try again.', 'error');
        return ok;
    }

    const config = {
        app: 'toronto-skating',                               // written in every backup
        appName: 'Toronto Skating',
        ns: 'skate',                                          // FROZEN: 'skate-check', 'skate-wrap-key', 'skate-wrap|…' (seal.js)
        mark: '⛸️',
        // FROZEN: the public keys of sha256('toronto-skating sealed mailbox v1') and of sha256('toronto-skating sealed
        // bulk v1'), real points in case a relay checks p tags. dmpeek.js names the first one too.
        mailbox: {
            main: 'aa6d5f74f41ae1b62ec9a51c24217cb772b39379550903b1738c6d3fcb66b217',
            bulk: 'b21288ff0751dbe72e4da29b29316e1045d253d25016e1ae71a024d97c4a8ffb'
        },
        // The site's own relay (strfry on the Dell, behind Cloudflare) sits alongside three public ones. Its write policy
        // admits ONLY this app's kinds, each gated by the proof-of-work tiers below. cleanup: the relay the pool used
        // before v3.44, which may still hold old-style chat events (deletion requests go there too).
        relays: {
            all: ['wss://nostr.mom', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://skate-relay.ronishbhatt.com'],
            own: 'wss://skate-relay.ronishbhatt.com',
            cleanup: ['wss://relay.damus.io']
        },
        storage: { chat: 'skate_chat_v8', legacyChat: 'skate_chat_v7', identity: 'skate_identity_v1', muted: 'skate_muted_v1', migrateLock: 'skate_migrate_lock' },
        get rooms() { return CFG().rooms || DEFAULT_ROOMS; },
        get names() { const pools = CFG().identity || NAME_POOLS; return { adjectives: pools.adjectives, nouns: pools.nouns, person: 'Skater', group: 'Skating Group' }; },
        reactions: ['👍', '❤️', '😂', '🔥', '🙏', '⛸️'],
        // v3.43: until this moment the old unsealed kinds are still read and copied over (config.js: sealed.legacyUntil)
        get legacyUntil() { return (CFG().sealed && CFG().sealed.legacyUntil) || '2027-02-01T00:00:00-05:00'; },
        listing: { kind: 30142, tag: 'toronto-skating-group' },
        pow: { chat: 8, comment: 12, vote: 16, guide: 20 },
        // v4.0: `allow`: entries of the word list (profanity-list.js, which stays as it is) that are ordinary words in this
        // app: family and given names common in Toronto, a community centre and a street that are in the app's own data
        // (Cummer Park, Lucifer Drive), and "tied up". They are neither refused nor starred. Kept short on purpose.
        words: {
            list: () => window.PROFANITY_LIST, remote: ['profanity.dev', 'purgomalum'],
            allow: ['wang', 'tied up', 'cummer', 'lucifer', 'sanchez', 'lynch', 'noonan', 'pollock', 'bosch', 'weiner', 'dong', 'hui', 'massa',
                'jerry', 'willie', 'willy', 'paddy', 'mick', 'guido', 'yury', 'ike', 'osama', 'usama']
        },
        // The miner is started from this app's own folder, as it was until v4.0 (chat-miner.js: it loads the core's
        // miner and is nothing else). sw.js answers for /skate/ only, and Chrome gives a worker the service worker of
        // the worker's own address: started from /chat/core/ the miner had none, and it and the NostrTools file inside
        // it were fetched from the network on every visit instead of being kept cache-first.
        powWorker: 'projects/js/chat-miner.js?v=1',
        // the miner loads the very NostrTools file this page loaded (app.js COMMUNITY_SCRIPTS), whatever its version
        lib: () => { const tag = document.querySelector('script[src*="nostr.bundle.js"]'); return tag ? tag.src : null; },
        inviteBase: () => `${window.location.origin}${window.location.pathname}`,
        siteUrl: () => window.SkateConfig.siteUrl,
        // where "Report a bug or feedback" goes: a conversation with this key is never a request, and the device that
        // holds it receives whatever Allow DMs says
        inbox: () => window.SkateConfig?.devPubkey || window.SkateConfig?.ownerPubkey || '',
        settings: { get: (key) => window.SkateSettings?.get(key), set: (key, value) => window.SkateSettings?.set(key, value) },
        ui: { toast: Notify.toast, title: Notify.updateTitle },
        cards: {
            chat: { clean: (d, text) => cleanData('chat', d, text) },                 // a plain message: hq and ctx only (devchat.js)
            share: { clean: (d, text) => cleanData('share', d, text), preview: '📤 shared a program', notify: 'shared a session', going: true },
            guide: { clean: (d, text) => cleanData('guide', d, text), preview: '📖 shared a guide', notify: 'shared a guide' }
        },
        stickers: () => window.SkateStickers,
        onOpen: (kind, id) => window.SkateApp?.Actions?.jumpToConversation?.(kind, id),
        onStart: () => window.SkateFavorites.load(),          // saved sessions are read again when the chat starts, as they always were
        state: () => ({ favoritesCount: window.SkateFavorites.count() }),
        backup: {
            extras: () => ({
                settings: read(SETTINGS_KEY) || {},          // theme, filters, my rinks, location, privacy…
                favorites: read(FAVORITES_KEY) || []
            }),
            restore: restoreBackup
        },
        extend(api) {
            chat = api;
            api.shareProgram = shareProgram;
            api.shareGuide = shareGuide;
            api.Notify = Notify;
            api.Favorites = window.SkateFavorites;
        },
        // the names the rest of this app (app.js, devchat.js, guides.js, gate.js, dmpeek.js) and its tests know the parts by
        globals: { pool: 'SkateNostr', seal: 'SkateSeal', guard: 'SkateMod', engine: 'SkateChat' }
    };

    const NS = (window.SealedChat = window.SealedChat || {});
    // (configure: the core was there first. That happens when this file is lost on a first try and fetched again:
    // the parts that loaded meanwhile took their defaults, and take this now.)
    if (typeof NS.configure === 'function') NS.configure(config); else NS.config = config;
})();
