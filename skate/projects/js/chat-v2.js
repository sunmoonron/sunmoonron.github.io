/**
 * SkateChat v3 — same relay plumbing as v2, reworked group/DM surface.
 *
 * v3 bug ledger (what changed vs v2 and why):
 *  1. SECURITY — same-password collision. v2 derived the group secret as
 *     sha256(password), so two strangers who both picked "hunter2" landed in
 *     the SAME global group. v3: the secret is ALWAYS random; a password is a
 *     gate on the invite link (secret travels nip44-encrypted under a
 *     password-derived key). Link alone is no longer enough for pw groups.
 *  2. Invites no longer auto-join. init() only *parses* the hash; the app
 *     shows a confirm modal (with the group name, carried in the link) and
 *     calls acceptInvite(). Fixes silent autojoin + password bypass.
 *  3. Presence gets a goodbye. leaveGroup()/pagehide publish {s:'bye'} so the
 *     "2 online" ghost disappears immediately instead of after 90s.
 *  4. Roster keyed by PUBKEY (not display name). v2 keyed memberPubkeys by
 *     name, so two "Skater"s collided and the members list grew forever.
 *  5. Personal mutes (client-side, per pubkey): hides their group messages,
 *     silences their DMs, excluded from unread counts.
 *  6. Replies: v3.47 a reply names what it answers by id (re: up to 5 ids); every
 *     reader draws the quotes from its own copies (sanitizeRe, app.js Render.replyRefs).
 *  7. Rename for private groups: broadcast {type:'rename'}, last-writer-wins
 *     by event timestamp (renamedAt guard) + a system line.
 *  8. Share picker: shareProgram/shareGuide take an explicit destination
 *     (any group OR any DM thread) instead of blind-posting to activeGroup.
 *  9. Failed sends are retryable: optimistic echoes keep their payload;
 *     retryMessage() refreshes ts and republishes.
 * 10. Moderation privacy: DMs + private groups are checked LOCALLY only —
 *     v2 shipped private-message plaintext to third-party profanity APIs.
 * 11. Date fix: shareProgram used `new Date('YYYY-MM-DD')` (UTC) → programs
 *     shared as the wrong day in Toronto. Uses local-date parsing now.
 * 12. Storage bumped to v8 with an in-place migration from v7.
 *
 * v3.43 SEALED CHAT (sealed.js): every DM, group post, reaction, unsend, photo
 * part and presence ping is a NIP-59 gift wrap in one mailbox shared by the
 * whole app, signed by a one-time key, its time blurred over two days. A relay
 * (ours too) no longer sees who writes, to whom, in which group, or how much
 * any one person sends. The old kinds (4 DMs, 42 group posts, 20104 presence)
 * are still read until CONFIG.LEGACY_UNTIL so apps that have not updated yet
 * keep reaching us, but only from our own relay and without naming anyone.
 * Each device copies its old messages into sealed form (the original signed
 * events travel inside, so they keep their ids and times and stay verifiable),
 * checks the copies are on our relay, and days later asks the relays to delete
 * the old ones it wrote. Nothing old is dropped before its sealed copy exists.
 */
const SkateChat = (() => {
    'use strict';

    const CONFIG = {
        KINDS: { GROUP: 42, DM: 4, PRESENCE: 20104 },
        MAX_GROUPS: 10,
        MAX_MESSAGES: 200,       // persisted per conversation
        MAX_IN_MEMORY: 1000,     // v3.8: "Load earlier" may page in more for the session
        MAX_IMAGES_KEPT: 3,      // v3.8: photos persisted per thread (base64 eats the quota)
        MAX_MESSAGE_LENGTH: 500,
        STORAGE_KEY: 'skate_chat_v8',
        LEGACY_STORAGE_KEY: 'skate_chat_v7',
        IDENTITY_KEY: 'skate_identity_v1',
        FAVORITES_KEY: 'skate_favorites_v2',
        MUTED_KEY: 'skate_muted_v1',
        BACKFILL_DAYS: 7,
        // v3.43 sealed chat
        WINDOW_DAYS: 30,                       // how far back a device with nothing saved reads the sealed mailbox
        REREAD_S: 3 * 86400,                   // each start re-reads from the last read minus this (wrap times are blurred by up to 2 days)
        LEGACY_UNTIL: Date.parse((typeof window !== 'undefined' && window.SkateConfig?.sealed?.legacyUntil) || '2027-02-01T00:00:00-05:00'),
        MIGRATE_DELAY: 3 * 86400000,           // an old message is deleted from the relays this long after its sealed copy was confirmed
        MIGRATE_LOCK: 'skate_migrate_lock'
    };
    const legacyOpen = () => Date.now() < CONFIG.LEGACY_UNTIL;

    // Default rooms + identity pools come from the central SkateConfig when
    // present; the inline fallback keeps this module self-contained.
    const DEFAULT_ROOMS = {
        leisure: { name: 'Leisure Skating', passphrase: 'toronto-leisure-skate-public-2025', emoji: '⛸️', desc: 'Casual skating & fun', autoJoin: true },
        shinny:  { name: 'Shinny Hockey',   passphrase: 'toronto-shinny-hockey-public-2025', emoji: '🏒', desc: 'Drop-in hockey games', autoJoin: true },
        figure:  { name: 'Figure Skating',  passphrase: 'toronto-figure-skate-public-2025', emoji: '⛸️', desc: 'Spins, jumps & grace', autoJoin: true },
        general: { name: 'General Chat',    passphrase: 'toronto-skating-general-public-2025', emoji: '💬', desc: 'Help, tips & chill', autoJoin: true, defaultActive: true },
        newbies: { name: 'New Skaters',     passphrase: 'toronto-new-skaters-public-2026', emoji: '🐣', desc: 'First laps, zero judgement', autoJoin: true }
    };
    const PUBLIC_ROOMS = (typeof window !== 'undefined' && window.SkateConfig?.rooms) || DEFAULT_ROOMS;
    // v3.8: the reaction palette (anything else on the wire is ignored)
    const REACTIONS = ['👍', '❤️', '😂', '🔥', '🙏', '⛸️'];

    const NAME_POOLS = (typeof window !== 'undefined' && window.SkateConfig?.identity) || {
        adjectives: ['Swift', 'Gliding', 'Frozen', 'Quick', 'Cool', 'Icy', 'Smooth', 'Fast', 'Chill', 'Frosty'],
        nouns: ['Skater', 'Penguin', 'Blade', 'Tiger', 'Bear', 'Fox', 'Wolf', 'Hawk', 'Star', 'Flash']
    };
    const ADJECTIVES = NAME_POOLS.adjectives;
    const NOUNS = NAME_POOLS.nouns;

    const state = {
        myName: null, mySecretKey: null, myPublicKey: null,
        groups: {},          // private groups: id -> group
        publicRooms: {},     // joined public rooms: id -> group
        activeGroupId: null, activeIsPublic: false,
        dmThreads: {},       // pubkey -> { name, messages[], lastReadTs }
        activeDmRecipient: null,
        callbacks: [],
        muted: new Set(),    // pubkeys muted by ME (local only)
        publicRoomSecrets: {},
        seededRooms: false,  // default rooms auto-joined once (leaving is respected forever)
        subGeneration: 0,
        viewOpen: false,     // v3.8: a conversation is on screen (presence is sent only for that room)
        // v3.43 sealed chat (this page only)
        opened: new Set(),   // wrap ids this page opened
        dmTried: new Set(),  // wrap ids whose DM check failed for the current chat key
        unopened: new Set(), // wrap ids no key of mine opened (let through again after a new group or key)
        carried: new Set(),  // old event ids that arrived inside sealed copies, and 'photo|<peer>|<id>' for re-sealed photos
        legacySeen: new Map(), // old-style events met on this page (id → event): what the copy-over works from
        floor: 0,            // the oldest wrap time seen (history paging)
        // persisted, per chat key
        sync: null,          // { pk, at, legacyAt }: when the mailbox (and the old kinds) were last read in full
        migration: {},       // pk → { done: [old ids copied], firstAt, deleted: [old ids deletion was asked for] }
        // v3.46
        invites: {},         // gid → a group invite waiting in Pending { gid, secret, name, pw, enc, listed, from, fromName, ts }
        invitesOwner: null,  // the chat key those invites were sent to
        hiddenListings: [],  // public groups hidden from New on this device (gids)
        requestsV: 1,        // threads saved before Pending existed are marked accepted on load (loadState)
        groupAttach: {}      // photo parts of custom groups, waiting for the rest (this page only)
    };

    // ========== NOTIFICATIONS + FAVORITES ==========
    // v3.8: both live in always-loaded modules (ui.js, favorites.js) so the
    // schedule never needs this file; the old SkateChat.Notify / .Favorites
    // surface stays as thin aliases.
    const Notify = {
        toast: (m, t, d) => window.SkateUI.toast(m, t, d),
        updateTitle: (n) => window.SkateUI.updateTitle(n)
    };
    const Favorites = window.SkateFavorites;

    // ========== MUTES (mine, local-only) ==========
    const Mutes = {
        load() {
            try {
                const saved = localStorage.getItem(CONFIG.MUTED_KEY);
                if (saved) state.muted = new Set(JSON.parse(saved));
            } catch {}
        },
        save() {
            try { localStorage.setItem(CONFIG.MUTED_KEY, JSON.stringify([...state.muted])); } catch {}
        },
        has(pubkey) { return !!pubkey && state.muted.has(pubkey); },
        toggle(pubkey, name = null) {
            if (!pubkey || pubkey === state.myPublicKey) return false;
            if (state.muted.has(pubkey)) {
                state.muted.delete(pubkey);
                Notify.toast(`Unmuted ${name || 'user'} 🔊`, 'success', 2000);
            } else {
                state.muted.add(pubkey);
                Notify.toast(`Muted ${name || 'user'}. Their messages are hidden for you.`, 'info', 3000);
            }
            this.save();
            notifyUpdate();
            return state.muted.has(pubkey);
        },
        /** [{pubkey, name}] with best-known display names for the settings list. */
        list() {
            return [...state.muted].map(pk => ({ pubkey: pk, name: lookupName(pk) || 'Skater' }));
        },
        count() { return state.muted.size; }
    };

    function lookupName(pubkey) {
        if (state.dmThreads[pubkey]?.name) return state.dmThreads[pubkey].name;
        for (const g of [...Object.values(state.groups), ...Object.values(state.publicRooms)]) {
            if (g.roster?.[pubkey]?.name) return g.roster[pubkey].name;
        }
        return null;
    }

    // ========== CRYPTO ==========
    const Crypto = {
        randomHex(bytes = 32) {
            const arr = new Uint8Array(bytes);
            crypto.getRandomValues(arr);
            return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
        },
        async sha256(data) {
            const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
            return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('');
        },
        hashSync(str) { return window.SkateFavorites.hashSync(str); },
        deriveGroupId(secret) { return this.hashSync(secret).slice(0, 12); },
        _gk: new Map(),
        groupKey(secretHex) {
            // v3.43: kept (one scalar multiplication per group, not per message)
            const hit = this._gk.get(secretHex);
            if (hit) return hit;
            const sk = this.hexToBytes(secretHex.slice(0, 64));
            const pk = NostrTools.getPublicKey(sk);
            const k = NostrTools.nip44.getConversationKey(sk, pk);
            if (this._gk.size > 200) this._gk.clear();
            this._gk.set(secretHex, k);
            return k;
        },
        encryptForGroup(plaintext, secret) { return NostrTools.nip44.encrypt(plaintext, this.groupKey(secret)); },
        decryptForGroup(ciphertext, secret) {
            try { return NostrTools.nip44.decrypt(ciphertext, this.groupKey(secret)); } catch { return null; }
        },
        _dk: new Map(),
        /** v3.43: one ECDH per (my key, their key), kept */
        dmKey(mySk, theirPk) {
            const id = `${this.bytesToHex(mySk).slice(0, 16)}|${theirPk}`;
            let k = this._dk.get(id);
            if (!k) {
                k = NostrTools.nip44.getConversationKey(mySk, theirPk);
                if (this._dk.size > 500) this._dk.clear();
                this._dk.set(id, k);
            }
            return k;
        },
        encryptDm(plaintext, mySk, theirPk) {
            return NostrTools.nip44.encrypt(plaintext, this.dmKey(mySk, theirPk));
        },
        decryptDm(ciphertext, mySk, theirPk) {
            try { return NostrTools.nip44.decrypt(ciphertext, this.dmKey(mySk, theirPk)); }
            catch { return null; }
        },
        hexToBytes(hex) {
            const bytes = new Uint8Array(hex.length / 2);
            for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
            return bytes;
        },
        bytesToHex(bytes) { return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(''); }
    };

    // base64url for carrying group names inside invite links
    function b64u(s) {
        try { return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
        catch { return ''; }
    }
    function unb64u(s) {
        try { return decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))); }
        catch { return null; }
    }

    // ========== IDENTITY ==========
    function initIdentity() {
        try {
            const saved = localStorage.getItem(CONFIG.IDENTITY_KEY);
            if (saved) {
                const p = JSON.parse(saved);
                state.mySecretKey = Crypto.hexToBytes(p.sk);
                state.myPublicKey = p.pk;
                state.myName = p.name;
            }
        } catch {}
        if (!state.mySecretKey) {
            state.mySecretKey = NostrTools.generateSecretKey();
            state.myPublicKey = NostrTools.getPublicKey(state.mySecretKey);
        }
        const preferred = window.SkateSettings?.get('displayName');
        if (preferred) state.myName = preferred;
        if (!state.myName) {
            state.myName = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)] +
                           NOUNS[Math.floor(Math.random() * NOUNS.length)] +
                           Math.floor(Math.random() * 100);
        }
        saveIdentity();
    }

    function saveIdentity() {
        try {
            localStorage.setItem(CONFIG.IDENTITY_KEY, JSON.stringify({
                sk: Crypto.bytesToHex(state.mySecretKey), pk: state.myPublicKey, name: state.myName
            }));
        } catch {}
    }

    function setDisplayName(name) {
        // strip control chars so a name can't smuggle weird glyphs into other clients
        const clean = (name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
        if (!clean || SkateMod.checkLocal(clean)) return false;
        state.myName = clean;
        saveIdentity();
        window.SkateSettings?.set('displayName', clean);
        notifyUpdate();
        return true;
    }

    // ========== PERSISTENCE (debounced, quota-safe) + v7 → v8 MIGRATION ==========
    let saveTimer = null, lastSavedJson = null;
    /** The persisted picture of the state at a given history budget (`cap` messages per conversation). */
    function snapshot(cap, imagesKept) {
        const slimMsgs = (list) => {
            const kept = list.slice(-cap);
            // older photos lose their pixels (a placeholder line stays) so a few
            // screenshots cannot fill the 5 MB the browser gives this site
            let images = 0;
            for (let i = kept.length - 1; i >= 0; i--) {
                const m = kept[i];
                if (m.type !== 'image' || !m.data?.src) continue;
                if (++images > imagesKept) kept[i] = { ...m, data: { expired: true } };
            }
            return kept;
        };
        const slim = (groups) => {
            const out = {};
            for (const [id, g] of Object.entries(groups)) {
                const { _online, historyDone, loadingOlder, ...rest } = g;   // paging flags are per session
                out[id] = { ...rest, messages: slimMsgs(g.messages) };
            }
            return out;
        };
        const threads = {};
        for (const [pk, t] of Object.entries(state.dmThreads)) { const { historyDone, loadingOlder, ...rest } = t; threads[pk] = { ...rest, messages: slimMsgs(t.messages) }; }
        return JSON.stringify({
            groups: slim(state.groups),
            publicRooms: slim(state.publicRooms),
            publicRoomSecrets: state.publicRoomSecrets,
            dmThreads: threads,
            threadsOwner: state.threadsOwner || null,
            dmArchive: state.dmArchive || {},
            activeGroupId: state.activeGroupId,
            activeIsPublic: state.activeIsPublic,
            seededRooms: state.seededRooms,
            pendingRooms: state.pendingRooms || [],
            sync: state.sync,
            migration: state.migration,
            invites: { owner: state.invitesOwner, items: state.invites },
            hiddenListings: state.hiddenListings.slice(-200),
            requestsV: state.requestsV,
            movedGroups: state.movedGroups || {},          // v3.47: old id → new id, so another tab cannot bring a moved group back
            notif: state.notif || {},                      // v3.48: notification settings per conversation (this device only)
            gone: state.gone || {},                        // v3.51: what was cleared, deleted or declined here, and when
            v347: 1
        });
    }
    function saveState(immediate = false) {
        if (saveTimer) clearTimeout(saveTimer);
        const write = () => {
            saveTimer = null;
            // quota ladder: full budget → fewer photos → shorter history → give up loudly
            const plans = [[CONFIG.MAX_MESSAGES, CONFIG.MAX_IMAGES_KEPT], [CONFIG.MAX_MESSAGES, 1], [80, 0], [30, 0]];
            for (const [cap, imgs] of plans) {
                try {
                    const json = snapshot(cap, imgs);
                    if (json === lastSavedJson) return;
                    localStorage.setItem(CONFIG.STORAGE_KEY, json);
                    lastSavedJson = json;
                    return;
                } catch (e) {
                    if (!/quota|QUOTA|exceeded/i.test(String(e && (e.name || e.message)))) { console.warn('[SkateChat] save error:', e); return; }
                }
            }
            console.warn('[SkateChat] storage full: chat history not saved this time');
        };
        immediate ? write() : (saveTimer = setTimeout(write, 500));
    }

    function migrateGroupShape(g) {
        // v7 kept members:[names] + memberPubkeys:{name→pk}; v8 keeps roster:{pk→{name,last}}
        if (!g.roster) {
            g.roster = {};
            const pkByName = g.memberPubkeys || {};
            for (const [name, pk] of Object.entries(pkByName)) {
                if (/^[0-9a-f]{64}$/i.test(pk)) g.roster[pk] = { name, last: 0 };
            }
            (g.messages || []).forEach(m => {
                if (m.fromPubkey && /^[0-9a-f]{64}$/i.test(m.fromPubkey) && !m.system) {
                    if (!g.roster[m.fromPubkey]) g.roster[m.fromPubkey] = { name: m.from || 'Skater', last: 0 };
                }
            });
        }
        delete g.members;
        delete g.memberPubkeys;
        if (!g.messages) g.messages = [];
        delete g.votes;              // v3.2: time votes were cut
        g.connected = false;
        return g;
    }

    function loadState() {
        try {
            let saved = localStorage.getItem(CONFIG.STORAGE_KEY);
            if (!saved) saved = localStorage.getItem(CONFIG.LEGACY_STORAGE_KEY); // migrate v7 in place
            if (!saved) return;
            const p = JSON.parse(saved);
            state.groups = p.groups || {};
            state.publicRooms = p.publicRooms || {};
            state.publicRoomSecrets = p.publicRoomSecrets || {};
            state.dmThreads = p.dmThreads || {};
            state.threadsOwner = p.threadsOwner || null;
            state.dmArchive = p.dmArchive || {};
            state.activeGroupId = p.activeGroupId || null;
            state.activeIsPublic = p.activeIsPublic || false;
            state.seededRooms = !!p.seededRooms;
            state.pendingRooms = Array.isArray(p.pendingRooms) ? p.pendingRooms : [];
            state.sync = p.sync && typeof p.sync === 'object' ? p.sync : null;
            state.migration = p.migration && typeof p.migration === 'object' ? p.migration : {};
            state.invites = (p.invites && typeof p.invites.items === 'object' && p.invites.items) || {};
            state.invitesOwner = (p.invites && p.invites.owner) || null;
            state.hiddenListings = Array.isArray(p.hiddenListings) ? p.hiddenListings.filter(x => typeof x === 'string') : [];
            // v3.46: Pending came in. Every conversation this device already had stays where it was
            if (p.requestsV !== 1) Object.values(state.dmThreads).forEach(t => { if (t) { t.accepted = true; delete t.request; } });
            state.requestsV = 1;
            state.movedGroups = (p.movedGroups && typeof p.movedGroups === 'object') ? p.movedGroups : {};
            state.notif = (p.notif && typeof p.notif === 'object') ? p.notif : {};   // v3.48
            // v3.47: once after the update, read the whole month again: a move that an older version passed over gets its turn
            if (p.v347 !== 1) state.fullOnce = true;
            Object.values(state.groups).concat(Object.values(state.publicRooms)).forEach(migrateGroupShape);
            // v3.51: every list is kept in time order as messages come in; an older save is put in order once, here
            [...Object.values(state.groups), ...Object.values(state.publicRooms), ...Object.values(state.dmThreads)].forEach(c => {
                ordered(c && c.messages);
                // a message still on its way when the app closed: nobody is waiting for it any more, so it is "not delivered" (sent
                // again by itself within a day, or by Retry), not an hourglass for good
                (c?.messages || []).forEach(m => { if (m && m.localId && m.status === 'pending') m.status = 'failed'; });
            });
            state.gone = p.gone && typeof p.gone === 'object' && !Array.isArray(p.gone) ? p.gone : {};   // v3.51
        } catch (e) { console.warn('[SkateChat] load error:', e); }
    }

    // ========== UPDATE FANOUT (throttled) ==========
    // One fan-out per frame while the tab draws; a background tab gets no
    // frames, so a timer takes over there (the title's unread count and the
    // list must still move while you are on another tab).
    let notifyPending = false;
    function notifyUpdate() {
        if (notifyPending) return;
        notifyPending = true;
        let done = false;
        const run = () => {
            if (done) return;
            done = true;
            notifyPending = false;
            const s = getState();
            state.callbacks.forEach(cb => { try { cb(s); } catch (e) { console.warn('[SkateChat] update handler failed:', e); } });
        };
        const fallback = setTimeout(run, document.visibilityState === 'hidden' ? 30 : 400);
        requestAnimationFrame(() => { clearTimeout(fallback); run(); });
    }

    // ========== SUBSCRIPTIONS ==========
    function allGroupIds() { return [...Object.keys(state.groups), ...Object.keys(state.publicRooms)]; }
    function getGroupOrRoom(id) { return state.groups[id] || state.publicRooms[id] || null; }

    /** My keys for opening wraps, one entry per joined group (kept until the set of groups changes). */
    let keyCache = { sig: null, list: [] };
    function groupKeys() {
        const ids = allGroupIds();
        const sig = ids.map(id => { const g = getGroupOrRoom(id); return `${id}:${g?.secret || ''}:${g?.closed ? 1 : 0}`; }).join('|');
        if (sig !== keyCache.sig) {
            const list = [];
            for (const id of ids) {
                const g = getGroupOrRoom(id);
                if (!g?.secret || g.closed) continue;            // v3.47: a closed group is not read any more
                try { const sealKey = Crypto.groupKey(g.secret); list.push({ gid: id, sealKey, wrapKey: SkateSeal.groupWrapKey(sealKey) }); } catch {}
            }
            keyCache = { sig, list };
        }
        return keyCache.list;
    }

    const nowS = () => Math.floor(Date.now() / 1000);
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    /** When this chat key last read the mailbox / the old kinds in full (0: never on this device). */
    const syncedAt = () => (state.sync && state.sync.pk === state.myPublicKey ? state.sync.at || 0 : 0);
    const legacySyncedAt = () => (state.sync && state.sync.pk === state.myPublicKey ? state.sync.legacyAt || 0 : 0);

    /**
     * v3.43: one subscription to the shared mailbox (every app reads every
     * sealed box and opens only its own; the question names nobody), one to
     * the anonymous presence pings, and, while apps that have not updated may
     * still write the old way, one for the old kinds on our own relay only,
     * also naming nobody. full: read the whole window again (a group was
     * joined or the chat key changed, so boxes seen before may open now).
     */
    function resubscribe({ full = false } = {}) {
        const gen = ++state.subGeneration;
        const now = nowS();
        const windowStart = now - CONFIG.WINDOW_DAYS * 86400;
        const last = (full || state.fullOnce) ? 0 : syncedAt();
        state.fullOnce = false;
        const since = last ? Math.max(windowStart, last - CONFIG.REREAD_S) : windowStart;
        const K = SkateSeal.KIND;
        state.boxGot = {};
        let ownRead = false;
        SkateNostr.sub('skate-main', [
            { kinds: [K.WRAP], '#p': [SkateSeal.MAILBOX], since, limit: 500 },
            { kinds: [K.WRAP], '#p': [SkateSeal.BULK], since, limit: 500 }
        ], handleIncoming, (url, how) => {
            if (gen !== state.subGeneration) return;
            notifyUpdate();
            // the window counts as read once OUR relay (the one that keeps everything) has answered it in full;
            // a relay answers at most 500 per filter, so a fuller window is paged through first
            if (url !== SkateNostr.OWN || how !== 'EOSE' || ownRead) return;
            ownRead = true;
            catchUp(since, gen).finally(() => {
                if (gen !== state.subGeneration) return;
                drained().then(() => { if (gen === state.subGeneration) { readGen = gen; applyHeldMoves(); } });   // v3.47
                state.sync = { pk: state.myPublicKey, at: now, legacyAt: legacySyncedAt() };
                saveState();
                notifyUpdate();
                setTimeout(() => { maybeMigrate().catch(e => console.warn('[SkateChat] copy-over:', e)); }, 1500);
            });
        }, { eoseAll: true });
        if (legacyOpen()) {
            const lsince = (!full && legacySyncedAt()) ? Math.max(windowStart, legacySyncedAt() - 3600) : windowStart;
            SkateNostr.sub('skate-legacy', [
                { kinds: [CONFIG.KINDS.DM, CONFIG.KINDS.GROUP], since: lsince, limit: 500 }
            ], handleIncoming, () => {
                if (gen !== state.subGeneration) return;
                state.sync = { pk: state.myPublicKey, at: syncedAt(), legacyAt: now };
                saveState();
                notifyUpdate();
            }, { only: [SkateNostr.OWN] });
        } else {
            try { SkateNostr.unsub('skate-legacy'); } catch {}
        }
    }

    /** Page back through a mailbox whose window held more than one answer's worth. */
    async function catchUp(since, gen) {
        for (const box of [SkateSeal.MAILBOX, SkateSeal.BULK]) {
            for (let page = 0; page < 10; page++) {
                if (gen !== state.subGeneration || (state.boxGot?.[box] || 0) < 450) break;
                const until = state.boxFloor?.[box];
                if (!until || until <= since) break;
                state.boxGot[box] = 0;
                // every relay's answer, not the first: an empty public relay must not cut ours short
                const r = await SkateNostr.subOnce([{ kinds: [SkateSeal.KIND.WRAP], '#p': [box], since, until, limit: 500 }], handleIncoming, 10000, { fresh: true, detail: true, all: true });
                if (!r.eose || r.n < 450) break;
            }
        }
    }

    /** A new key to try (a group joined, the chat key changed): boxes seen before and not opened get another look. */
    function rekey() {
        try { SkateNostr.forget([...state.unopened]); } catch {}
        state.unopened.clear();
        resubscribe({ full: true });
    }

    // ========== INCOMING ==========
    function sanitizeReplyRef(r) {
        if (!r || typeof r !== 'object') return null;
        const out = {
            from: String(r.from || '').slice(0, 24),
            text: String(r.text || '').slice(0, 120)
        };
        if (typeof r.id === 'string' && /^[0-9a-f_]{1,64}$/i.test(r.id)) out.id = r.id;
        return out.text || out.from ? out : null;
    }
    /**
     * v3.47: a reply names what it answers by id only (1 to 5 messages of the same conversation). Each reader
     * draws them from its own copy, so a quote cannot be made up, an unsent or expired message stays gone, and
     * an edit shows as edited. Apps older than v3.47 get the first one's author (never its words) the old way.
     */
    const MAX_RE = 5;
    function sanitizeRe(re) {
        if (!Array.isArray(re)) return null;
        const out = [];
        for (const id of re.slice(0, 20)) {
            if (typeof id === 'string' && /^[0-9a-f_]{1,64}$/i.test(id) && !out.includes(id)) out.push(id);
            if (out.length >= MAX_RE) break;
        }
        return out.length ? out : null;
    }
    function applyReply(payload, reply, conv) {
        if (!reply) return;
        if (!Array.isArray(reply)) { payload.replyTo = sanitizeReplyRef(reply); return; }
        const re = sanitizeRe(reply);
        if (!re) return;
        payload.re = re;
        const first = (conv?.messages || []).find(m => m.id === re[0]);
        if (first) payload.replyTo = { id: re[0], from: String(first.mine ? state.myName : (first.from || 'Skater')).slice(0, 24) };
    }

    function handleIncoming(event) {
        if (event.kind === SkateSeal.KIND.WRAP) return queueWrap(event);
        if (event.kind === SkateSeal.KIND.PING) return;              // v3.48: presence is gone; older apps' pings are not read
        if (event.kind === CONFIG.KINDS.DM || event.kind === CONFIG.KINDS.GROUP) rememberLegacy(event);
        if (event.kind === CONFIG.KINDS.DM) return handleDm(event);
        const gTag = (event.tags || []).find(t => t[0] === 'g');
        if (!gTag) return;
        const group = getGroupOrRoom(gTag[1]);
        if (!group) { if (event.kind === CONFIG.KINDS.GROUP) remember(state.unopened, event.id); return; }

        if (event.kind !== CONFIG.KINDS.GROUP) return;
        const plain = Crypto.decryptForGroup(event.content, group.secret);
        if (!plain) return;
        let c;
        try { c = JSON.parse(plain); } catch { return; }
        handleGroupPayload(group, { id: event.id, pubkey: event.pubkey, ts: event.created_at * 1000 }, c);
    }

    /**
     * A group payload, from an old kind-42 event or a sealed rumor.
     * meta: { id, pubkey (the author), ts (ms), sealed, wrapId }
     */
    function handleGroupPayload(group, meta, c) {
        const mine = meta.pubkey === state.myPublicKey;
        const ts = meta.ts;
        const expMs = expiryOf(c);
        if (expMs && expMs <= Date.now()) return;            // v3.46: past its end in a disappearing group
        // 👻 A message from an invisible member must not flip them "online":
        // the payload says so (inv), and we then keep the name but never
        // the timestamp. (Old bug: any chat message counted as presence.)
        if (ts < goneAt(goneKey('group', group.id)) && !structural(c)) return;   // v3.51: cleared here
        trackMember(group, c.from, meta.pubkey, ts, !!c.inv);

        if (c.type === 'vote') return;   // v3.2: time votes were cut; older clients may still send them

        // v3.46: a disappearing-messages timer (custom groups only; the default rooms are public and keep everything)
        if (c.type === 'react' && c.ttlSet === 1) {
            if (state.groups[group.id]) applyTtl(group, c, meta, meta.pubkey, c.from || 'Someone');
            return;
        }
        // v3.47: the group moved to a new key because someone was removed (custom groups; only its maker can)
        if (c.type === 'react' && c.move === 1) {
            if (state.groups[group.id]) onMove(group, meta, c);
            return;
        }
        // v3.46: a photo comes in parts, in custom groups only (never the five default rooms, whoever sends it)
        if (c.type === 'react' && c.attach === 1) {
            if (!state.groups[group.id]) return;
            if (typeof c.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(c.id) || !(c.of >= 1 && c.of <= SkateSeal.MAX_PARTS) || !Number.isInteger(c.part) || !(c.part >= 0 && c.part < c.of)) return;
            if (typeof c.data !== 'string' || c.data.length > 60000 || !/^image\/(jpeg|png|webp)$/.test(c.mime || '')) return;
            const key = `${group.id}|${meta.pubkey}|${c.id}`;
            const a = (state.groupAttach[key] ||= { parts: {}, ids: {}, of: c.of, mime: c.mime, ts, w: [] });
            if (a.of !== c.of) return;
            a.parts[c.part] = c.data; a.ids[c.part] = meta.id;
            if (c.part === c.of - 1) { a.ts = ts; const re = sanitizeRe(c.re); if (re) a.re = re; }
            if (mine && meta.wrapId) a.w.push(['g', meta.wrapId]);
            if (Object.keys(a.parts).length < a.of) return;
            delete state.groupAttach[key];
            const id = a.ids[a.of - 1];
            const src = `data:${a.mime};base64,${Array.from({ length: a.of }, (_, i) => a.parts[i]).join('')}`;
            const echo = mine ? group.messages.find(m => m.localId && m.type === 'image' && m.attachId === c.id) : null;
            if (echo) { echo.status = 'sent'; renamed(echo, id); }
            else if (!group.messages.some(m => m.attachId === c.id && m.fromPubkey === meta.pubkey)) {
                const msg = { id, attachId: c.id, type: 'image', text: '', from: c.from, fromPubkey: meta.pubkey, mine, ts: a.ts, data: { src }, status: 'sent', sealed: true };
                if (a.re) msg.re = a.re;
                if (a.w.length) msg.w = { l: `photo|${c.id}`, ids: a.w };
                if (expMs) msg.exp = expMs;
                addMessage(group, msg);
            }
            saveState(); notifyUpdate();
            return;
        }

        if (onControl(group, c, meta.pubkey, ts, state.publicRooms[group.id] ? 'room' : 'group')) return;   // v3.48
        // v3.45: an edit (see editMessage): only the author's own counts
        if (c.type === 'react' && c.edit === 1) {
            if (typeof c.to !== 'string' || typeof c.text !== 'string') return;
            const target = msgById(group.messages, c.to);
            if (!target) { parkEdit(c.to, { pk: meta.pubkey, text: c.text, ts }); return; }
            if (target.fromPubkey === meta.pubkey && !target.system && applyEdit(target, c.text, ts)) { saveState(); notifyUpdate(); }
            return;
        }
        // v3.8: reactions and unsends ride the same encrypted channel
        if (c.type === 'react') {
            if (!REACTIONS.includes(c.e) || typeof c.to !== 'string') return;
            const target = msgById(group.messages, c.to);
            if (target) { if (setReaction(target, meta.pubkey, c.e, !!c.on, ts)) { saveState(); notifyUpdate(); } }
            else park(c.to, { pk: meta.pubkey, emoji: c.e, on: !!c.on, ts });
            return;
        }
        if (c.type === 'delete') {
            if (typeof c.to !== 'string') return;
            const target = msgById(group.messages, c.to);
            if (target && target.fromPubkey === meta.pubkey && !target.system) { markDeleted(target); saveState(); notifyUpdate(); }
            else if (!target) parkDelete(c.to, meta.pubkey);
            return;
        }

        if (c.type === 'rename') {
            if (!state.groups[group.id]) return;              // v3.51: a custom group only: the five default rooms are named by the app (anyone could rename them for everyone)
            // last-writer-wins by relay timestamp; block muted users from renaming your view
            const newName = SkateMod.clean(String(c.name || '')).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
            if (newName && ts >= (group.renamedAt || 0) && !Mutes.has(meta.pubkey)) {
                group.renamedAt = ts;
                if (group.name !== newName) {
                    group.name = newName;
                    addMessage(group, {
                        id: meta.id, type: 'chat', system: true, mine,
                        text: `${c.from || 'Someone'} renamed the group to “${newName}”`,
                        from: c.from, fromPubkey: meta.pubkey, ts, status: 'sent'
                    });
                }
                saveState();
                notifyUpdate();
            }
            return;
        }

        const type = c.type === 'share' ? 'share' : (c.type === 'guide' ? 'guide' : 'chat');
        const msg = {
            id: meta.id, type,
            text: SkateMod.clean(asText(c.text, 2000)),
            from: asText(c.from, 24), fromPubkey: meta.pubkey,
            mine, system: !!c.system && !state.publicRooms[group.id] && isAppLine(c), ts,
            data: cleanData(type, c.data), replyTo: sanitizeReplyRef(c.replyTo), status: 'sent'
        };
        if (meta.sealed) { msg.sealed = true; if (mine && meta.wrapId) msg.w = { l: meta.id, ids: [['g', meta.wrapId]] }; }
        const re = sanitizeRe(c.re);                          // v3.47
        if (re) msg.re = re;
        dressMessage(msg, c);                                 // v3.48: a sticker, or a poll
        if (expMs) msg.exp = expMs;
        if (!mine && !c.system && mentionsMe(msg.text)) msg.mention = true;
        const wasNew = addMessage(group, msg);
        if (wasNew && msg.system && group.pendingMove) retryMove(group);   // v3.47: the line that says who made the group may come after a move
        // (v3.51: not while a DM is open over it: the last group stayed "open" behind it and was read unseen)
        if (wasNew && !mine && !c.system && ts > (group.lastReadTs || 0) && state.activeGroupId === group.id && !state.activeDmRecipient && state.viewOpen && document.visibilityState === 'visible') {
            group.lastReadTs = ts; // viewing it live: auto-read
        }
        if (wasNew && !mine && !c.system && ts > bootTs && !Mutes.has(meta.pubkey)) {   // v3.48: as this conversation's notification setting says (v3.51: never for someone muted)
            const nm = notifOf('group', group.id).mode;
            const toMe = msg.mention || (Array.isArray(msg.re) && msg.re.some(id => msgById(group.messages, id)?.mine));
            if (nm === 'all' || (nm === 'mentions' && toMe)) maybeNotify('group', group.id, msg.mention ? `${msg.from || 'Someone'} mentioned you in ${group.name}` : toMe ? `${msg.from || 'Someone'} replied to you in ${group.name}` : `${msg.from || 'Someone'} in ${group.name}`, msg.sticker ? 'sent a sticker' : msg.type === 'poll' ? 'made a poll' : plainWords(msg.text));
        }
        saveState();
        notifyUpdate();
    }

    // ---------- v3.51: what comes in is cleaned at the door ----------
    // Whatever a message carries is drawn on every phone that has it and kept in its saved chat. So only the fields its
    // card is drawn from are kept, as short strings, a time only when it is one; words and names to a length. Nothing
    // sent can put anything into the page, stop a thread from drawing, or fill the phone's storage.
    const asText = (v, n) => (typeof v === 'string' || typeof v === 'number' ? Array.from(String(v)).slice(0, n).join('') : '');
    const CLOCK_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;
    function cleanData(type, d) {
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
    // ---------- v3.51: what was cleared, deleted or declined here stays gone ----------
    // The relays still hold those boxes, and every start reads a few days back (joining a group, a month), so without a
    // note of it a declined invite, a deleted conversation and a cleared chat all came back by themselves. Each note
    // is a time: nothing from before it returns; anything newer is new, and shows. Kept to the latest few hundred.
    const goneKey = (kind, id) => (kind === 'group' ? `g:${id}` : `${kind}:${(state.myPublicKey || '').slice(0, 16)}:${id}`);   // kinds: dm (its messages), x (the whole thread), inv, group
    const goneAt = (key) => Number(state.gone?.[key]) || 0;
    function markGone(key, ts = Date.now()) {
        state.gone ||= {};
        if ((state.gone[key] || 0) >= ts) return;
        state.gone[key] = ts;
        const keys = Object.keys(state.gone);
        if (keys.length > 600) keys.sort((a, b) => state.gone[a] - state.gone[b]).slice(0, keys.length - 600).forEach(k => delete state.gone[k]);
    }
    /**
     * The only lines the app itself ever posts in a custom group, each about its sender. A system line shows no sender
     * and has no menu to mute from, so anything else marked as one (and any in a default room, where the app posts
     * none) is drawn as what it is: its sender's words.
     */
    const isAppLine = (c) => ['created', 'joined', 'left'].some(v => c.text === `${c.from} ${v} the group`);
    /** Is this payload about the conversation itself (its name, timer, key, pin), not about one of its messages? */
    const structural = (c) => c.type === 'rename' || (c.type === 'react' && (c.ttlSet === 1 || c.move === 1 || c.pin === 1));
    /** Take out of a conversation here what was cleared or deleted (in another tab): what came after stays. */
    function applyGone() {
        for (const [pk, t] of Object.entries(state.dmThreads)) {
            if (!t || !Array.isArray(t.messages)) continue;
            const at = goneAt(goneKey('dm', pk));
            if (at) trimTo(t.messages, t.messages.length - afterTs(t.messages, at - 1));
            const x = goneAt(goneKey('x', pk));               // deleted (the last thing done to it, not a later clear), and nothing new since
            if (x && x >= at && !t.messages.length && state.activeDmRecipient !== pk) delete state.dmThreads[pk];
        }
        for (const g of [...Object.values(state.groups), ...Object.values(state.publicRooms)]) {
            const at = goneAt(goneKey('group', g.id));
            if (at && Array.isArray(g.messages)) { trimTo(g.messages, g.messages.length - afterTs(g.messages, at - 1)); }
        }
        for (const [gid, i] of Object.entries(state.invites)) { const at = goneAt(goneKey('inv', gid)); if (at && (i.ts || 0) < at) delete state.invites[gid]; }
    }

    // ========== v3.43: SEALED INCOMING ==========
    function remember(set, id, cap = 6000) {
        set.add(id);
        if (set.size > cap) set.delete(set.values().next().value);
    }
    function rememberLegacy(ev) {
        if (state.legacySeen.has(ev.id)) return;
        state.legacySeen.set(ev.id, ev);
        if (state.legacySeen.size > 4000) state.legacySeen.delete(state.legacySeen.keys().next().value);
    }
    // ---------- v3.46: requests, invites, disappearing messages ----------
    const devKey = () => window.SkateConfig?.devPubkey || window.SkateConfig?.ownerPubkey || '';
    /** A conversation someone else started, not yet answered or accepted here: it waits in Pending. */
    const isRequest = (t) => !!(t && t.request && !t.accepted);
    const MAX_REQUESTS = 50, MAX_REQUEST_MSGS = 30, MAX_INVITES = 30;
    /** A flood of strangers cannot fill the device: the oldest requests go first. */
    function capRequests() {
        const reqs = Object.entries(state.dmThreads).filter(([, t]) => isRequest(t));
        if (reqs.length <= MAX_REQUESTS) return;
        const lastTs = (t) => (t.messages.length ? t.messages[t.messages.length - 1].ts : 0);
        reqs.sort((a, b) => lastTs(a[1]) - lastTs(b[1])).slice(0, reqs.length - MAX_REQUESTS).forEach(([pk]) => {
            if (state.activeDmRecipient !== pk) delete state.dmThreads[pk];
        });
    }
    function capThread(t) {
        trimTo(t.messages, isRequest(t) ? MAX_REQUEST_MSGS : CONFIG.MAX_IN_MEMORY);
    }
    /** When a payload says it ends (unix s, within a year), in ms; else 0. */
    function expiryOf(c) {
        const e = Number(c && c.exp);
        return Number.isInteger(e) && e > 0 && e < nowS() + 366 * 86400 ? e * 1000 : 0;
    }
    const TTLS = [0, 3600, 86400, 604800];
    const ttlWords = (s) => ({ 3600: '1 hour', 86400: '1 day', 604800: '1 week' }[s] || 'off');
    /** The end for a new box in this conversation (unix s), or 0. */
    const ttlExp = (conv) => (conv && TTLS.includes(conv.ttl) && conv.ttl > 0 ? nowS() + conv.ttl : 0);
    /** A timer set by someone in the conversation: the latest one wins, and it says so in the thread. */
    function applyTtl(conv, c, meta, who, whoName) {
        const ttl = Number(c.ttl);
        if (!TTLS.includes(ttl) || meta.ts < (conv.ttlAt || 0)) return;
        const changed = (conv.ttl || 0) !== ttl;
        conv.ttl = ttl; conv.ttlAt = meta.ts;
        if (changed && !msgById(conv.messages ||= [], meta.id)) {
            const line = { id: meta.id, type: 'chat', system: true, mine: who === state.myPublicKey, ts: meta.ts, status: 'sent',
                text: `${who === state.myPublicKey ? 'You' : String(whoName || 'Someone').slice(0, 24)} ${ttl ? `set messages to disappear after ${ttlWords(ttl)}` : 'turned off disappearing messages'}`, fromPubkey: who, from: whoName };
            insertByTs(conv.messages, line);
        }
        saveState(); notifyUpdate();
    }
    /** Messages past their end leave this device (the relays drop their boxes by themselves). */
    function purgeExpired() {
        const now = Date.now();
        let gone = 0;
        const sweep = (conv) => {
            if (!conv || !conv.messages || !conv.messages.some(m => m.exp && m.exp <= now)) return;   // (most sweeps find nothing: the list stays as it is)
            const before = conv.messages.length;
            conv.messages = conv.messages.filter(m => !(m.exp && m.exp <= now));
            gone += before - conv.messages.length;
        };
        Object.values(state.dmThreads).forEach(sweep);
        Object.values(state.groups).forEach(sweep);
        if (gone) { saveState(); notifyUpdate(); }
        return gone;
    }
    /** A group invite from someone: kept for Pending (one per group, the newest), never joined by itself. */
    function noteInvite(from, c, meta) {
        const g = c.g;
        if (!g || typeof g !== 'object') return;
        const secret = String(g.secret || '').toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(secret)) return;
        const gid = Crypto.deriveGroupId(secret);
        if (state.groups[gid] || state.publicRooms[gid]) return;                    // already in it
        if (Object.values(state.publicRoomSecrets || {}).includes(secret)) return;  // a default room is joined from New, not by invite
        const was = state.invites[gid];
        if (was && was.ts >= meta.ts) return;
        if (meta.ts < goneAt(goneKey('inv', gid))) return;   // v3.51: declined here already (a newer invite to it shows again)
        const clean = (v, n, d) => SkateMod.clean(String(v || '')).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n) || d;
        state.invites[gid] = {
            gid, secret, name: clean(g.name, 40, 'Skating Group'), pw: !!g.pw, enc: typeof g.enc === 'string' ? g.enc.slice(0, 4000) : null,
            listed: !!g.listed, owner: okPk(g.owner), from, fromName: clean(c.fromName, 24, 'Skater'), ts: meta.ts
        };
        const ids = Object.keys(state.invites);
        if (ids.length > MAX_INVITES) ids.sort((a, b) => state.invites[a].ts - state.invites[b].ts).slice(0, ids.length - MAX_INVITES).forEach(k => delete state.invites[k]);
        saveState(); notifyUpdate();
    }

    /** A rumor's time as the app keeps it (ms), never later than a couple of minutes from now (a sender's clock may run fast). */
    const clampTs = (s) => Math.min(s, nowS() + 120) * 1000;
    const devInbox = () => state.myPublicKey === (window.SkateConfig?.devPubkey || window.SkateConfig?.ownerPubkey);
    const dmsOff = () => window.SkateSettings?.get('dmsAllowed') === false;

    /**
     * Every app reads every box, and trying one costs up to an ECDH (a few ms on a phone): boxes wait in a queue
     * worked through in slices of about 12 ms, so a first read of a busy month does not freeze the page.
     */
    const wrapQueue = [];
    let draining = false, drainWaiters = [];
    function queueWrap(ev) {
        if (ev.created_at && (!state.floor || ev.created_at < state.floor)) state.floor = ev.created_at;
        const box = SkateSeal.boxOf(ev);
        if (box) {
            state.boxGot ||= {}; state.boxFloor ||= {};
            state.boxGot[box] = (state.boxGot[box] || 0) + 1;
            if (!state.boxFloor[box] || ev.created_at < state.boxFloor[box]) state.boxFloor[box] = ev.created_at;
        }
        if (state.opened.has(ev.id)) return;
        wrapQueue.push(ev);
        if (!draining) { draining = true; setTimeout(drain, 0); }
    }
    function drain() {
        const t0 = performance.now();
        while (wrapQueue.length && performance.now() - t0 < 12) {
            try { handleWrap(wrapQueue.shift()); } catch (e) { console.warn('[SkateChat] box skipped:', e?.message || e); }
        }
        if (wrapQueue.length) { setTimeout(drain, 0); return; }
        draining = false;
        const w = drainWaiters; drainWaiters = [];
        w.forEach(fn => fn());
    }
    /** Resolves once every box received so far has been tried. */
    const drained = () => (draining || wrapQueue.length ? new Promise(r => drainWaiters.push(r)) : Promise.resolve());

    function handleWrap(ev) {
        if (state.opened.has(ev.id)) return;
        // groups first (a few microseconds each), then one ECDH for DMs unless that already failed for this key
        const hit = SkateSeal.trial(ev, groupKeys(), state.dmTried.has(ev.id) ? null : state.mySecretKey);
        if (!hit) {
            remember(state.unopened, ev.id);
            remember(state.dmTried, ev.id);
            lookLive(ev);                                     // v3.53
            return;
        }
        state.unopened.delete(ev.id);
        remember(state.opened, ev.id);
        if (hit.gid) {
            const g = getGroupOrRoom(hit.gid);
            const keys = groupKeys().find(k => k.gid === hit.gid);
            if (!g || !keys) return;
            const r = SkateSeal.unseal(hit.json, () => keys.sealKey);
            if (!r || r.kind !== SkateSeal.KIND.GROUP || !r.tags.some(t => t[0] === 'g' && t[1] === hit.gid)) return;
            if (r.c.type === 'legacy') { carry(r.c.ev, { group: g }); return; }
            handleGroupPayload(g, { id: r.id, pubkey: r.pubkey, ts: clampTs(r.created_at) + msOf(r.c), sealed: true, wrapId: ev.id }, r.c);
            return;
        }
        const me = state.myPublicKey;
        const r = SkateSeal.unseal(hit.json, (author) => Crypto.dmKey(state.mySecretKey, author));
        if (!r || r.kind !== SkateSeal.KIND.DM) return;
        const p = (r.tags.find(t => t[0] === 'p') || [])[1];
        const fromMe = r.pubkey === me;
        if (!fromMe && p !== me) return;                       // sealed to me, addressed to someone else: not a message of ours
        const other = fromMe ? p : r.pubkey;
        if (!/^[0-9a-f]{64}$/.test(other || '') || other === me) return;
        const c = r.c;
        if (c.type === 'legacy') { carry(c.ev, { peer: other }); return; }
        if (c.type === 'archive') { fileArchive(other, c, r, fromMe); return; }
        if (c.type === 'image') return;                        // a photo's announcement (what the DM count sees while Chats is off); the photo itself comes in parts
        let isFromMe = fromMe;
        if (c.type === 'attach' && c.as !== undefined) {       // my own copy of a photo they sent me (made when old messages were copied over)
            if (!fromMe || c.as !== other) return;
            isFromMe = false;
        }
        handleDmPayload({ id: r.id, other, isFromMe, ts: clampTs(r.created_at) + msOf(c), sealed: true, wrapId: fromMe ? ev.id : null, label: c.type === 'attach' ? `photo|${c.id}` : r.id }, c);
    }

    /**
     * An old event that came back inside a sealed copy: its own signature is
     * checked, then it is handled exactly as when it was live (same id, same
     * time), so nothing about the message changes, and duplicates fold away.
     */
    function carry(ev, ctx) {
        if (!ev || typeof ev !== 'object' || typeof ev.id !== 'string') return;
        if (ctx.group) {
            if (ev.kind !== CONFIG.KINDS.GROUP || !(ev.tags || []).some(t => t[0] === 'g' && t[1] === ctx.group.id)) return;
        } else {
            const p = (ev.tags || []).find(t => t[0] === 'p')?.[1];
            const me = state.myPublicKey;
            if (ev.kind !== CONFIG.KINDS.DM || !((ev.pubkey === ctx.peer && p === me) || (ev.pubkey === me && p === ctx.peer))) return;
        }
        try { if (!NostrTools.verifyEvent(ev)) return; } catch { return; }
        state.carried.add(ev.id);
        handleIncoming(ev);
    }

    /**
     * A record of an old DM whose signed original was no longer around, filed in its thread as it was. My own
     * records may be of either side; one from them only counts for a message they say they sent themselves
     * (their seal is signed by them: they can vouch for their own words, never for mine).
     */
    function fileArchive(other, c, r, fromMe) {
        const m = c.m;
        if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !/^[0-9a-f]{64}$/.test(m.id)) return;
        if (!fromMe) {
            if (m.mine !== true) return;
            c = { ...c, m: { ...m, mine: false } };
        }
        const mm = c.m;
        state.carried.add(m.id);
        if (!mm.mine && dmsOff() && !devInbox()) return;
        // v3.51: a record from them is held to the rules of a message from them: nothing from someone muted, a new
        // conversation waits in Pending, and a flood of strangers cannot fill the list
        const had = state.dmThreads[other];
        if (!fromMe && Mutes.has(other) && (!had || isRequest(had))) return;
        const gone = goneAt(goneKey('dm', other));
        if (gone && (clampTs(r.created_at) < gone || (Number(mm.ts) || 0) < gone)) return;   // cleared or deleted here
        const thread = had || (state.dmThreads[other] = { name: asText((fromMe ? c.name : r.c.fromName) || 'Skater', 24) || 'Skater', messages: [], lastReadTs: 0 });
        if (!had && !fromMe && !devInbox() && other !== devKey()) { thread.request = true; capRequests(); }
        if (!state.dmThreads[other]) return;                  // (the oldest requests made room for newer ones: not this one)
        if (msgById(thread.messages, mm.id) || (mm.attachId && thread.messages.some(x => x.attachId === mm.attachId))) return;
        const type = ['chat', 'share', 'guide', 'image'].includes(mm.type) ? mm.type : 'chat';
        const msg = {
            id: mm.id, type, text: type === 'image' ? '' : SkateMod.clean(String(mm.text || '').slice(0, 2000)),
            from: mm.mine ? state.myName : thread.name, mine: !!mm.mine,
            ts: Number(mm.ts) > 0 ? Math.min(Number(mm.ts), clampTs(r.created_at)) : r.created_at * 1000,
            data: type === 'image' ? { expired: true } : cleanData(type, mm.data),
            replyTo: sanitizeReplyRef(mm.replyTo), status: 'sent'
        };
        if (mm.attachId && /^[0-9a-f]{6,32}$/.test(mm.attachId)) msg.attachId = mm.attachId;
        if (mm.deleted) markDeleted(msg);
        else if (mm.reacts && typeof mm.reacts === 'object') {
            for (const [e, pks] of Object.entries(mm.reacts)) {
                if (REACTIONS.includes(e) && Array.isArray(pks)) pks.filter(pk => /^[0-9a-f]{64}$/.test(pk)).slice(0, 200).forEach(pk => setReaction(msg, pk, e, true));
            }
        }
        insertByTs(thread.messages, msg);
        capThread(thread);
        applyPending(msg, msg.mine ? state.myPublicKey : other);
        saveState(); notifyUpdate();
    }

    function markDeleted(msg) {
        msg.deleted = true; msg.text = ''; msg.data = null; msg.replyTo = null; delete msg.re; delete msg.reacts; delete msg.mention;
        delete msg.reactAt; delete msg.votes; delete msg.goingAt; delete msg.sticker;   // v3.51: nothing of it is left to draw
    }
    /** "@YourName" anywhere in the text (word-bounded, case-insensitive). */
    function mentionsMe(text) {
        const n = state.myName;
        if (!n || !text) return false;
        return new RegExp('@' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w])', 'i').test(text);
    }
    /**
     * v3.8: a system notification for a DM or a mention while the tab is in
     * the background, if the visitor switched Notify on and the browser
     * allows it (iOS Safari does not, and says so in Settings).
     */
    function maybeNotify(kind, id, title, body) {
        if (window.SkateSettings?.get('notifyDesktop') !== true) return;
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        if (document.visibilityState === 'visible') return;
        // v3.46: Previews off: the notification says only that something came, not who or what
        if (window.SkateSettings?.get('notifyPreview') === false) { title = 'Toronto Skating'; body = kind === 'dm' ? 'New message' : 'You were mentioned'; }
        try {
            const n = new Notification(title, { body: String(body || '').slice(0, 140), tag: `skate-${kind}-${id}` });
            n.onclick = () => { try { window.focus(); } catch {} n.close(); window.SkateApp?.Actions?.jumpToConversation?.(kind, id); };
        } catch {}
    }

    // ---------- v3.51: a conversation's messages, by time and by id ----------
    // Each list stays in time order (what the thread draws), kept so by binary insertion rather than a full sort per
    // message. Beside it an index maps every id (and an echo's local id) to its message, so finding one is O(1) instead
    // of a walk through up to a thousand. The index heals itself: it is rebuilt when its list was replaced or changed
    // behind its back (its length or ends differ), or when a message took a new id in place (idxEpoch). The paths
    // below that add, swap and trim keep it up to date as they go.
    let idxEpoch = 0;
    const msgIndex = new WeakMap();                           // messages array → { map, n, first, last, epoch }
    function indexOf(list) {
        const n = list.length;
        let x = msgIndex.get(list);
        if (!x || x.n !== n || x.epoch !== idxEpoch || x.first !== list[0] || x.last !== list[n - 1]) {
            x = { map: new Map(), n, first: list[0], last: list[n - 1], epoch: idxEpoch };
            for (const m of list) if (m) mapIn(x, m);
            msgIndex.set(list, x);
        }
        return x;
    }
    function mapIn(x, m) { x.map.set(m.id, m); if (m.localId) x.map.set(m.localId, m); }
    function unmap(x, m) { if (x.map.get(m.id) === m) x.map.delete(m.id); if (m.localId && x.map.get(m.localId) === m) x.map.delete(m.localId); }
    function synced(x, list) { x.n = list.length; x.first = list[0]; x.last = list[list.length - 1]; }
    /** The message with this id (or this echo's local id) in a conversation's list, or null. */
    function msgById(list, id) {
        if (!Array.isArray(list) || typeof id !== 'string' || !id) return null;
        const m = indexOf(list).map.get(id);
        return m && (m.id === id || m.localId === id) ? m : null;
    }
    /** The first place whose message is later than ts (binary search; the list is in time order). */
    function afterTs(list, ts) {
        let lo = 0, hi = list.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if ((list[mid].ts || 0) <= ts) lo = mid + 1; else hi = mid; }
        return lo;
    }
    /** A message into its place by time, after any of the same time (as the stable sort it replaces put it). */
    function insertByTs(list, msg) {
        const x = indexOf(list), n = list.length, t = msg.ts || 0;
        const at = !n || (list[n - 1].ts || 0) <= t ? n : afterTs(list, t);   // the usual case: the newest, at the end
        list.splice(at, 0, msg);
        mapIn(x, msg); synced(x, list);
        return at;
    }
    /** Take a message out of its list (found by its time, then a short walk among any of the same time). */
    function removeMsg(list, m) {
        const t = m.ts || 0;
        let i = afterTs(list, t - 1);
        while (i < list.length && list[i] !== m && (list[i].ts || 0) <= t) i++;
        if (list[i] !== m) i = list.indexOf(m);               // (out of order somehow: the slow way, still right)
        if (i < 0) return false;
        const x = indexOf(list);
        list.splice(i, 1); unmap(x, m); synced(x, list);
        return true;
    }
    /** Keep the newest `cap` (the oldest leave first). */
    function trimTo(list, cap) {
        if (list.length <= cap) return;
        const x = indexOf(list);
        for (const m of list.splice(0, list.length - cap)) unmap(x, m);
        synced(x, list);
    }
    /** My echo still on its way, made within 15 s of ts, that pred accepts: a binary search to the window, then a short walk. */
    function echoNear(list, ts, pred) {
        for (let i = afterTs(list, ts - 15000); i < list.length && (list[i].ts || 0) < ts + 15000; i++) {
            const m = list[i];
            if (m.localId && pred(m)) return m;
        }
        return null;
    }
    /** A message takes its relay id in place (my echo was sent): every index learns of it on its next look. */
    function renamed(m, id) { m.id = id; delete m.localId; idxEpoch++; }
    /** A list put in time order if it is not (an older save, or another tab's): one pass to check, a sort only if needed. */
    function ordered(list) {
        if (!Array.isArray(list)) return list;
        for (let i = 1; i < list.length; i++) {
            if ((list[i - 1].ts || 0) > (list[i].ts || 0)) { list.sort((a, b) => (a.ts || 0) - (b.ts || 0)); break; }
        }
        return list;
    }
    /** When a sealed message was said, to the ms: its second, and the ms within it that newer apps send (v3.51). */
    const msOf = (c) => (c && Number.isInteger(c.ms) && c.ms >= 0 && c.ms < 1000 ? c.ms : 0);

    function addMessage(group, msg) {
        const list = group.messages;
        if (msgById(list, msg.id)) return false;
        // Replace optimistic local echo when the relay copy arrives (it goes where its own time says)
        const echo = msg.mine ? echoNear(list, msg.ts, m => m.text === msg.text) : null;
        if (echo) { removeMsg(list, echo); insertByTs(list, msg); applyPending(msg, msg.fromPubkey); return false; }
        insertByTs(list, msg);
        trimTo(list, CONFIG.MAX_IN_MEMORY);
        applyPending(msg, msg.fromPubkey);
        return true;
    }

    // Reactions and unsends can arrive before the message they belong to
    // (relays answer in any order; a device reading history reads newest
    // first): park them, apply when the message shows up.
    const pendingReacts = new Map();   // msgId → [{pk, emoji, on}]
    const pendingDeletes = new Map();  // msgId → the pubkey that asked (only the author's own unsend counts)
    const pendingEdits = new Map();    // msgId → { pk, text, ts } (v3.45; only the author's own edit counts)
    function parkEdit(msgId, e) {
        const k = `${msgId}|${e.pk}`, was = pendingEdits.get(k);   // v3.51: per sender: someone else's held edit can no longer push out the author's
        if (!was || e.ts >= was.ts) pendingEdits.set(k, e);
        if (pendingEdits.size > 500) pendingEdits.delete(pendingEdits.keys().next().value);
    }
    /** New words for a message, if this edit is newer than the last one applied (edits can arrive in any order). */
    function applyEdit(msg, text, ts) {
        if (msg.deleted || msg.type !== 'chat') return false;
        if ((msg.editedAt || 0) >= ts) return false;
        msg.text = SkateMod.clean(String(text).slice(0, 2000));
        msg.editedAt = ts;
        msg.edited = true;
        if (!msg.mine && !msg.system) { if (mentionsMe(msg.text)) msg.mention = true; else delete msg.mention; }
        return true;
    }
    function park(msgId, r) {
        const list = pendingReacts.get(msgId) || [];
        if (list.length < 50) list.push(r);
        pendingReacts.set(msgId, list);
        if (pendingReacts.size > 500) pendingReacts.delete(pendingReacts.keys().next().value);
    }
    function parkDelete(msgId, pk) {
        pendingDeletes.set(`${msgId}|${pk}`, pk);
        if (pendingDeletes.size > 500) pendingDeletes.delete(pendingDeletes.keys().next().value);
    }
    /** author: who wrote msg (its unsend counts only from them). */
    function applyPending(msg, author) {
        const list = pendingReacts.get(msg.id);
        if (list) {
            pendingReacts.delete(msg.id);
            list.forEach(r => {
                if (r.emoji === GOING) { if (msg.type === 'share' && !msg.deleted && setGoingAt(msg, r.pk, r.on, okAt(msg, r.at), r.ts || 0)) setReaction(msg, r.pk, GOING, r.on); }   // v3.50
                else setReaction(msg, r.pk, r.emoji, r.on, r.ts);
            });
        }
        const k = `${msg.id}|${author}`;                      // v3.51: only what its author asked for
        if (pendingDeletes.has(k)) { pendingDeletes.delete(k); if (!msg.system) markDeleted(msg); }
        const ed = pendingEdits.get(k);
        if (ed) { pendingEdits.delete(k); if (!msg.system) applyEdit(msg, ed.text, ed.ts); }
        const pv = pendingVotes.get(msg.id);                  // v3.48
        if (pv) { pendingVotes.delete(msg.id); pv.forEach(x => castVote(msg, x.pk, x.picks, x.ts)); }
    }
    /**
     * Someone's reaction, on or off. v3.51: the newest word from each person counts, whatever order the boxes come in
     * (history replays in any order, so a reaction taken back used to come back to life when its older "on" came
     * last). ts: when they said it, in ms; none for a record kept from an older save, which any later word beats.
     */
    function setReaction(msg, pk, emoji, on, ts) {
        if (msg.deleted) return false;                        // (an unsent message keeps no reactions)
        if (ts != null) {
            const k = `${emoji}|${pk}`, at = (msg.reactAt ||= {});
            if ((at[k] || 0) > ts) return false;
            at[k] = ts;
        }
        msg.reacts ||= {};
        const set = new Set(msg.reacts[emoji] || []);
        if (on) set.add(pk); else set.delete(pk);
        if (set.size) msg.reacts[emoji] = [...set].slice(0, 200); else delete msg.reacts[emoji];
        if (!Object.keys(msg.reacts).length) delete msg.reacts;
        return true;
    }

    /**
     * Someone in a group: the name they wrote most recently (by when they wrote it, not by when it reached this phone:
     * history arrives newest first and from several relays, so a name used to flip back to an old one, v3.48), and
     * when they last wrote (`quiet`: an older app's invisible member, whose name counts but whose time does not).
     */
    function trackMember(group, name, pubkey, ts, quiet = false) {
        if (!pubkey) return;
        if (!group.roster) group.roster = {};
        let entry = group.roster[pubkey];
        if (!entry) {
            const pks = Object.keys(group.roster);
            if (pks.length >= 500) {                          // v3.51: made by anyone who sends anything: kept to the ones heard from last
                let oldest = pks[0];
                for (const pk of pks) if ((group.roster[pk].nameAt || group.roster[pk].last || 0) < (group.roster[oldest].nameAt || group.roster[oldest].last || 0)) oldest = pk;
                delete group.roster[oldest];
            }
            entry = { name: 'Skater', last: 0 };
        }
        if (name && (ts || 0) >= (entry.nameAt || 0)) { entry.name = Array.from(String(name)).slice(0, 24).join(''); entry.nameAt = ts || 0; }
        if (!quiet) entry.last = Math.max(entry.last || 0, ts || 0);
        group.roster[pubkey] = entry;
    }

    /** Members of a group by name, me excluded (UI shows "you" separately). v3.48: nobody is shown online or last seen. */
    function getRoster(groupId) {
        const group = getGroupOrRoom(groupId);
        if (!group?.roster) return [];
        return Object.entries(group.roster)
            .filter(([pk]) => pk !== state.myPublicKey)
            .map(([pubkey, m]) => ({ pubkey, name: m.name || 'Skater', muted: Mutes.has(pubkey) }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    // ========== DMs ==========
    function handleDm(event) {
        const pTag = (event.tags || []).find(t => t[0] === 'p');
        if (!pTag) return;
        const isFromMe = event.pubkey === state.myPublicKey;
        const isForMe = pTag[1] === state.myPublicKey;
        if (!isForMe && !isFromMe) return;
        const otherPubkey = isFromMe ? pTag[1] : event.pubkey;
        if (!isFromMe && !devInbox() && dmsOff()) return;
        const plain = Crypto.decryptDm(event.content, state.mySecretKey, otherPubkey);
        if (!plain) return;
        let c;
        try { c = JSON.parse(plain); } catch { return; }
        handleDmPayload({ id: event.id, other: otherPubkey, isFromMe, ts: event.created_at * 1000 }, c);
    }

    /**
     * A DM payload, from an old kind-4 event or a sealed rumor.
     * meta: { id, other (the thread's pubkey), isFromMe, ts (ms), sealed, wrapId (my own copy's box), label (its wrap-key label) }
     */
    function handleDmPayload(meta, c) {
        const { other: otherPubkey, isFromMe, ts } = meta;
        const me = state.myPublicKey;
        // ✉️ DMs disabled: silently drop INCOMING private messages (no
        // thread, no notification — senders aren't told). Your own sent
        // DMs still echo so conversations you start keep working. The dev
        // inbox is the exception: a device holding the dev key exists to
        // receive, whatever the privacy switch says.
        if (!isFromMe && !devInbox() && dmsOff()) return;
        const existing = state.dmThreads[otherPubkey];
        // v3.46: someone blocked (muted) reaches me only in a conversation I had already accepted
        if (!isFromMe && Mutes.has(otherPubkey) && (!existing || isRequest(existing))) return;
        // v3.46: an invite to a group waits in Pending; it is never a message (Allow DMs off: dropped above)
        if (c.type === 'react' && c.invite === 1) { if (!isFromMe && !Mutes.has(otherPubkey)) noteInvite(otherPubkey, c, meta); return; }
        // v3.46: a disappearing conversation's boxes carry their end; one already past it is not shown at all
        const expMs = expiryOf(c);
        if (expMs && expMs <= Date.now()) return;
        // a reaction, edit, unsend or timer for a conversation this device does not have: park what can wait, make no empty thread
        if (ts < goneAt(goneKey('dm', otherPubkey)) && !structural(c)) return;   // v3.51: cleared or deleted here
        if (!existing && (c.type === 'react' || c.type === 'delete')) {
            const by = isFromMe ? me : otherPubkey;
            if (typeof c.to === 'string' && c.to) {
                if (c.type === 'delete') parkDelete(c.to, by);
                else if (c.edit === 1 && typeof c.text === 'string') parkEdit(c.to, { pk: by, text: c.text, ts });
                else if (REACTIONS.includes(c.e)) park(c.to, { pk: by, emoji: c.e, on: !!c.on, ts });
            }
            return;
        }
        if (!existing) {
            state.dmThreads[otherPubkey] = { name: asText(isFromMe ? c.toName : c.fromName, 24) || 'Skater', messages: [], lastReadTs: 0 };
            // v3.46: a conversation someone else starts waits in Pending until I answer or accept it. Not on the dev's
            // own device (the inbox exists to receive), and not for the dev's key (a reply to feedback I sent)
            if (!isFromMe && !devInbox() && otherPubkey !== devKey()) { state.dmThreads[otherPubkey].request = true; capRequests(); }
        }
        const thread = state.dmThreads[otherPubkey];
        if (!thread) return;
        if (isFromMe && thread.request) { delete thread.request; thread.accepted = true; }   // I wrote in it: it is mine now
        if (!isFromMe && c.fromName && ts >= (thread.nameAt || 0)) { thread.name = asText(c.fromName, 24) || thread.name; thread.nameAt = ts; }   // v3.51: the newest name they wrote (history comes in any order)
        if (msgById(thread.messages, meta.id)) return;
        if (c.type === 'react' && c.ttlSet === 1) { applyTtl(thread, c, meta, isFromMe ? me : otherPubkey, isFromMe ? state.myName : thread.name); return; }
        const mineW = (label) => (meta.sealed && isFromMe && meta.wrapId ? { l: label, ids: [['me', meta.wrapId]] } : null);

        // A photo arrives as numbered parts (a relay event is capped at 64 KB);
        // it becomes one image message once every part is here. v3.43: its id is
        // the last part's, on every device, whatever order the parts came in.
        if (c.type === 'attach') {
            if (typeof c.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(c.id) || !(c.of >= 1 && c.of <= SkateSeal.MAX_PARTS) || !(c.part >= 0 && c.part < c.of) || !Number.isInteger(c.part)) return;
            if (typeof c.data !== 'string' || c.data.length > 60000 || !/^image\/(jpeg|png|webp)$/.test(c.mime || '')) return;
            const box = (state.dmAttach ||= {});
            const key = `${otherPubkey}|${c.id}`;
            const a = (box[key] ||= { parts: {}, ids: {}, of: c.of, mime: c.mime, ts, mine: isFromMe, w: [] });
            if (a.of !== c.of) return;
            a.parts[c.part] = c.data;
            a.ids[c.part] = meta.id;
            if (c.part === c.of - 1) { a.ts = ts; const re = sanitizeRe(c.re); if (re) a.re = re; }
            if (meta.sealed && isFromMe && meta.wrapId) a.w.push(['me', meta.wrapId]);
            if (Object.keys(a.parts).length < a.of) return;
            const b64 = Array.from({ length: a.of }, (_, i) => a.parts[i]).join('');
            delete box[key];
            // a re-sealed old photo names the id it always had (mid); never one another message here already uses
            const taken = typeof c.mid === 'string' ? msgById(thread.messages, c.mid) : null;
            const id = (typeof c.mid === 'string' && /^[0-9a-f]{64}$/.test(c.mid) && !(taken && taken.attachId !== c.id)) ? c.mid : a.ids[a.of - 1];
            if (meta.sealed) state.carried.add(`photo|${otherPubkey}|${c.id}`);
            const echo = isFromMe ? thread.messages.find(m => m.localId && m.type === 'image' && m.attachId === c.id) : null;
            if (echo) {
                echo.status = 'sent'; renamed(echo, id);
            } else if (!thread.messages.some(m => m.attachId === c.id && !(m.data?.expired && !m.deleted))) {
                // (an expired placeholder of the same photo gets its pixels back)
                const was = thread.messages.findIndex(m => m.attachId === c.id);
                const msg = { id: was > -1 ? thread.messages[was].id : id, attachId: c.id, type: 'image', text: '', from: isFromMe ? state.myName : thread.name, mine: isFromMe, ts: was > -1 ? thread.messages[was].ts : a.ts, data: { src: `data:${a.mime};base64,${b64}` }, status: 'sent' };
                if (meta.sealed) msg.sealed = true;
                if (expMs) msg.exp = expMs;
                if (a.w.length) msg.w = { l: `photo|${c.id}`, ids: a.w };
                if (a.re) msg.re = a.re;
                if (was > -1) {
                    const old = thread.messages[was];
                    if (old.reacts) msg.reacts = old.reacts;
                    if (old.reactAt) msg.reactAt = old.reactAt;
                    removeMsg(thread.messages, old); insertByTs(thread.messages, msg);   // (same id and time: the same place)
                }
                else { insertByTs(thread.messages, msg); applyPending(msg, isFromMe ? me : otherPubkey); }
            }
            capThread(thread);
            saveState();
            notifyUpdate();
            return;
        }

        if (onControl(thread, c, isFromMe ? me : otherPubkey, ts, 'dm')) return;   // v3.48
        if (c.type === 'react' && c.edit === 1) {             // v3.45: an edit of a message by the same side
            if (typeof c.to !== 'string' || typeof c.text !== 'string') return;
            const target = msgById(thread.messages, c.to);
            if (!target) { parkEdit(c.to, { pk: isFromMe ? me : otherPubkey, text: c.text, ts }); return; }
            if ((target.mine ? isFromMe : !isFromMe) && applyEdit(target, c.text, ts)) { saveState(); notifyUpdate(); }
            return;
        }
        if (c.type === 'react') {
            if (!REACTIONS.includes(c.e) || typeof c.to !== 'string') return;
            const target = msgById(thread.messages, c.to);
            if (target) { if (setReaction(target, isFromMe ? me : otherPubkey, c.e, !!c.on, ts)) { saveState(); notifyUpdate(); } }
            else park(c.to, { pk: isFromMe ? me : otherPubkey, emoji: c.e, on: !!c.on, ts });
            return;
        }
        if (c.type === 'delete') {
            if (typeof c.to !== 'string') return;
            const target = msgById(thread.messages, c.to);
            if (target && (target.mine ? isFromMe : !isFromMe)) { markDeleted(target); saveState(); notifyUpdate(); }
            else if (!target) parkDelete(c.to, isFromMe ? me : otherPubkey);
            return;
        }

        const echo = isFromMe ? echoNear(thread.messages, ts, m => m.text === c.text) : null;
        const type = c.type === 'share' ? 'share' : (c.type === 'guide' ? 'guide' : 'chat');
        const msg = {
            id: meta.id, type,
            text: SkateMod.clean(asText(c.text, 2000)),
            from: isFromMe ? state.myName : thread.name,
            mine: isFromMe, ts, data: cleanData(type, c.ctx ? { ...(c.data && typeof c.data === 'object' ? c.data : {}), ctx: c.ctx } : c.data), replyTo: sanitizeReplyRef(c.replyTo), status: 'sent'
        };
        if (meta.sealed) { msg.sealed = true; const w = mineW(meta.label || meta.id); if (w) msg.w = w; }
        if (expMs) msg.exp = expMs;
        const re = sanitizeRe(c.re);                          // v3.47
        if (re) msg.re = re;
        dressMessage(msg, c);                                 // v3.48: a sticker, or a poll
        let fresh = false;
        if (echo) removeMsg(thread.messages, echo);
        else fresh = !isFromMe;
        insertByTs(thread.messages, msg);
        capThread(thread);
        applyPending(msg, isFromMe ? me : otherPubkey);

        if (!isFromMe && ts > (thread.lastReadTs || 0) && state.activeDmRecipient === otherPubkey && state.viewOpen && document.visibilityState === 'visible') thread.lastReadTs = ts;
        // (a request rings nothing: it waits in Pending)
        if (fresh && ts > bootTs && !Mutes.has(otherPubkey) && !isRequest(thread) && !quiet('dm', otherPubkey)) maybeNotify('dm', otherPubkey, thread.name, msg.sticker ? 'sent a sticker' : msg.type === 'poll' ? 'made a poll' : msg.type === 'chat' ? plainWords(msg.text) : (msg.type === 'share' ? 'shared a session' : 'shared a guide'));
        saveState();
        notifyUpdate();
    }

    // ========== v3.8: REACTIONS, UNSEND, PAGING ==========
    // ---------- v3.48: stickers, polls, "I'm going", pins, notification settings ----------
    // Going, votes and pins travel as reactions off the palette, like edits: an app from before v3.48 drops them.
    const GOING = '__going';                                  // kept with the reactions, never drawn as a chip
    const STICKER_RE = /^[a-z][a-z0-9-]{1,23}$/;
    const pendingVotes = new Map();                           // poll id → [{pk, picks, ts}]
    function sanitizePoll(p) {
        if (!p || typeof p !== 'object') return null;
        const clean = (v, n) => SkateMod.clean(String(v || '')).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
        const q = clean(p.q, 140);
        const opts = [...new Set((Array.isArray(p.opts) ? p.opts : []).slice(0, 12).map(o => clean(o, 60)).filter(Boolean))].slice(0, 6);
        return q && opts.length >= 2 ? { q, opts, multi: !!p.multi } : null;
    }
    /** A sticker (only its name travels; the drawing is in the app) or a poll, on a message being made. */
    function dressMessage(msg, c) {
        if (typeof c.sticker === 'string' && STICKER_RE.test(c.sticker)) msg.sticker = c.sticker;
        if (c.type === 'poll') { const poll = sanitizePoll(c.poll); if (poll) { msg.type = 'poll'; msg.data = poll; } }
    }
    /** The newest vote of each person counts (one pick, or several on a poll that allows it). */
    function castVote(poll, pk, picks, ts) {
        if (poll.type !== 'poll' || !poll.data?.opts) return false;
        let ok = picks.filter(i => i < poll.data.opts.length);
        if (!poll.data.multi) ok = ok.slice(0, 1);
        const v = (poll.votes ||= {});
        if (v[pk] && v[pk].ts > ts) return false;
        if (ok.length) v[pk] = { picks: ok, ts }; else delete v[pk];
        return true;
    }
    // ---------- v3.50: "I'm going" at a time that fits the session ----------
    const clockMin = (s) => { const x = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return x && +x[1] < 24 && +x[2] < 60 ? +x[1] * 60 + +x[2] : null; };
    /**
     * The times you can pick on a shared session, cut to fit it: half hours for a session of up to two hours, hours
     * up to twelve, longer steps past that (never more than twelve choices, so a long drop-in still fits on a phone).
     * None for a session under 45 minutes or one whose times are unknown: going means all of it.
     */
    function goingSlots(data) {
        const start = clockMin(data?.time), end = clockMin(data?.endTime);
        if (start == null || end == null || end - start < 45) return null;
        const len = end - start;
        let step = len <= 120 ? 30 : 60;
        while (Math.ceil(len / step) > 12) step += 30;
        const slots = [];
        for (let f = start; f < end; f += step) slots.push([f, Math.min(end, f + step)]);
        return { start, end, step, slots };
    }
    /** A time someone sent ([from, to] in minutes after midnight): whole minutes, at least 15 of them, inside the session. */
    function okAt(msg, at) {
        const w = goingSlots(msg?.data);
        if (!w || !Array.isArray(at) || at.length !== 2) return null;
        const f = Number(at[0]), t = Number(at[1]);
        return Number.isInteger(f) && Number.isInteger(t) && f >= w.start && t <= w.end && t - f >= 15 ? [f, t] : null;
    }
    /** Who is going when: the newest word from each person counts (history arrives newest first, from several relays). */
    function setGoingAt(msg, pk, on, at, ts) {
        const g = msg.goingAt || (msg.goingAt = {});
        if (g[pk] && g[pk].ts > ts) return false;
        g[pk] = { at: on ? at : null, ts };
        return true;
    }
    function onControl(conv, c, pk, ts, kind) {
        if (!c || c.type !== 'react') return false;
        if (c.going === 1) {
            if (typeof c.to !== 'string') return true;
            const target = msgById(conv.messages, c.to);
            if (target) { if (target.type === 'share' && !target.deleted && setGoingAt(target, pk, !!c.on, okAt(target, c.at), ts)) { setReaction(target, pk, GOING, !!c.on); saveState(); notifyUpdate(); } }
            else park(c.to, { pk, emoji: GOING, on: !!c.on, at: Array.isArray(c.at) ? c.at.slice(0, 2) : null, ts });
            return true;
        }
        if (c.vote === 1) {
            if (typeof c.to !== 'string' || !Array.isArray(c.picks)) return true;
            const picks = [...new Set(c.picks.slice(0, 6).filter(i => Number.isInteger(i) && i >= 0 && i < 6))];
            const target = msgById(conv.messages, c.to);
            if (target) { if (castVote(target, pk, picks, ts)) { saveState(); notifyUpdate(); } }
            else {
                const l = pendingVotes.get(c.to) || [];
                l.push({ pk, picks, ts });
                pendingVotes.set(c.to, l.slice(-200));
                if (pendingVotes.size > 300) pendingVotes.delete(pendingVotes.keys().next().value);
            }
            return true;
        }
        if (c.pin === 1) {
            // the five default rooms have no pins: anyone could pin anything there
            if (kind === 'room' || typeof c.to !== 'string' || !/^[0-9a-f_]{1,64}$/i.test(c.to)) return true;
            if (ts >= (conv.pinAt || 0)) {
                const until = Number(c.until) || 0;
                conv.pinAt = ts;
                conv.pin = c.on ? { to: c.to, until: until > nowS() && until < nowS() + 366 * 86400 ? until : 0, by: pk } : null;
                saveState(); notifyUpdate();
            }
            return true;
        }
        return false;
    }
    const convOf = (kind, convId) => (kind === 'dm' ? state.dmThreads[convId] : getGroupOrRoom(convId));
    async function publishControl(kind, convId, payload) {
        const p = { ...payload, type: 'react', from: state.myName, fromName: state.myName };
        const x = ttlExp(kind === 'dm' ? state.dmThreads[convId] : state.groups[convId]);
        if (x) p.exp = x;
        const r = kind === 'dm' ? await publishDm(convId, p) : await publishToGroup(convId, p);
        return !!r.ok;
    }
    /** "I'm going" on a shared session (v3.50: and when, [from, to] in minutes inside the session), or not any more. */
    async function setGoing(kind, convId, msgId, on, at = null) {
        const { msg } = findMsg(kind, convId, msgId);
        if (!msg || msg.type !== 'share' || msg.localId || msg.deleted || convOf(kind, convId)?.closed) return false;
        const me = state.myPublicKey, when = on ? okAt(msg, at) : null;
        const was = msg.goingAt?.[me] ? { ...msg.goingAt[me] } : null, wasOn = !!msg.reacts?.[GOING]?.includes(me);
        setGoingAt(msg, me, !!on, when, Date.now());
        setReaction(msg, me, GOING, !!on); saveState(); notifyUpdate();
        const ok = await publishControl(kind, convId, { e: 'going', going: 1, to: msgId, on: on ? 1 : 0, ...(when ? { at: when } : {}) });
        if (!ok) {
            if (was) msg.goingAt[me] = was; else if (msg.goingAt) delete msg.goingAt[me];
            setReaction(msg, me, GOING, wasOn); saveState(); notifyUpdate();
        }
        return ok;
    }
    /** A poll: the question and 2 to 6 answers, one pick each unless it allows several. */
    async function sendPoll(kind, convId, q, opts, multi = false, reIds = null) {
        const conv = convOf(kind, convId), poll = sanitizePoll({ q, opts, multi });
        if (!conv || conv.closed || !poll) return false;
        const verdict = await SkateMod.check([poll.q, ...poll.opts].join(' \n '), kind === 'dm' ? { remote: false } : moderationOpts(conv));
        if (!verdict.ok) { Notify.toast('That poll will not fly here. Keep it friendly.', 'error', 3000); return false; }
        const text = `Poll: ${poll.q}`;                       // what an app from before v3.48 shows
        const payload = kind === 'dm' ? { type: 'poll', text, poll, fromName: state.myName, toName: conv.name } : { type: 'poll', text, poll, from: state.myName };
        applyReply(payload, reIds, conv);
        const exp = ttlExp(kind === 'dm' ? conv : state.groups[convId]);
        if (exp) payload.exp = exp;
        const localId = 'local_' + Crypto.randomHex(6);
        insertByTs(conv.messages, { id: localId, localId, type: 'poll', text, data: poll, from: state.myName, fromPubkey: state.myPublicKey, mine: true, ts: Date.now(), status: 'pending', payload, ...(payload.re ? { re: payload.re } : {}), ...(exp ? { exp: exp * 1000 } : {}) });
        notifyUpdate();
        const { ok, event, w } = kind === 'dm' ? await publishDm(convId, payload) : await publishToGroup(convId, payload);
        settle(msgById(conv.messages, localId), ok, event, w);
        saveState(); notifyUpdate();
        return ok;
    }
    /** My vote on a poll (sending none takes it back). */
    async function vote(kind, convId, pollId, picks) {
        const { msg } = findMsg(kind, convId, pollId);
        if (!msg || msg.type !== 'poll' || msg.localId || msg.deleted || convOf(kind, convId)?.closed) return false;
        const me = state.myPublicKey, was = msg.votes?.[me] ? { ...msg.votes[me] } : null;
        const clean = [...new Set((picks || []).filter(i => Number.isInteger(i) && i >= 0 && i < msg.data.opts.length))];
        castVote(msg, me, clean, Date.now()); saveState(); notifyUpdate();
        const ok = await publishControl(kind, convId, { e: 'vote', vote: 1, to: pollId, picks: clean });
        if (!ok) { if (was) (msg.votes ||= {})[me] = was; else if (msg.votes) delete msg.votes[me]; saveState(); notifyUpdate(); }
        return ok;
    }
    /** Pin a message at the top of a DM or a custom group (never the default rooms): for a while (until, unix s) or until unpinned (0). */
    async function pin(kind, convId, msgId, untilS = 0) {
        const conv = convOf(kind, convId);
        if (!conv || conv.closed || state.publicRooms[convId]) return false;
        const { msg } = findMsg(kind, convId, msgId);
        if (!msg || msg.localId || msg.deleted || msg.system) return false;
        const was = { pin: conv.pin || null, pinAt: conv.pinAt || 0 };
        const until = untilS > nowS() ? Math.floor(untilS) : 0;
        conv.pin = { to: msgId, until, by: state.myPublicKey }; conv.pinAt = Date.now();
        saveState(); notifyUpdate();
        const ok = await publishControl(kind, convId, { e: 'pin', pin: 1, to: msgId, until, on: 1 });
        if (!ok) { conv.pin = was.pin; conv.pinAt = was.pinAt; saveState(); notifyUpdate(); }
        return ok;
    }
    async function unpin(kind, convId) {
        const conv = convOf(kind, convId);
        if (!conv?.pin || conv.closed) return false;
        const was = { pin: conv.pin, pinAt: conv.pinAt || 0 };
        conv.pin = null; conv.pinAt = Date.now();
        saveState(); notifyUpdate();
        const ok = await publishControl(kind, convId, { e: 'pin', pin: 1, to: was.pin.to, on: 0 });
        if (!ok) { conv.pin = was.pin; conv.pinAt = was.pinAt; saveState(); notifyUpdate(); }
        return ok;
    }
    /** The pin on show, if any (one that ran out is gone). */
    function pinOf(kind, convId) {
        const p = convOf(kind, convId)?.pin;
        return p && (!p.until || p.until > nowS()) ? p : null;
    }
    // Notifications per conversation, on this device only: every message, mentions and replies, or off (for a while).
    // A DM tells you of every message by default; a group or room of mentions and replies to you.
    const notifKey = (kind, id) => `${kind === 'dm' ? 'dm' : 'g'}:${id}`;
    function notifOf(kind, id) {
        const n = state.notif?.[notifKey(kind, id)];
        const base = kind === 'dm' ? 'all' : 'mentions';
        if (!n) return { mode: base, until: 0 };
        if (n.mode === 'off' && n.until && n.until <= Date.now()) return { mode: base, until: 0 };   // the quiet time is over
        return { mode: n.mode, until: n.until || 0 };
    }
    function setNotif(kind, id, mode, until = 0) {
        if (!['all', 'mentions', 'off'].includes(mode)) return;
        state.notif ||= {};
        const k = notifKey(kind, id), base = kind === 'dm' ? 'all' : 'mentions';
        if (mode === base) delete state.notif[k]; else state.notif[k] = { mode, until: mode === 'off' && until > Date.now() ? until : 0, at: Date.now() };
        saveState(true); notifyUpdate();
    }
    const quiet = (kind, id) => notifOf(kind, id).mode === 'off';

    function findMsg(kind, convId, msgId) {
        const list = kind === 'dm' ? state.dmThreads[convId]?.messages : getGroupOrRoom(convId)?.messages;
        const msg = msgById(list, msgId);
        return { list, msg: msg && msg.id === msgId ? msg : null };
    }
    /** Toggle my reaction on a delivered message (optimistic; rolled back if no relay takes it). */
    async function react(kind, convId, msgId, emoji) {
        if (!REACTIONS.includes(emoji)) return false;
        const { msg } = findMsg(kind, convId, msgId), conv = convOf(kind, convId);
        // v3.51: not in a closed group, and not in a request: a reaction there told them you had read it, and accepted them
        if (!msg || msg.localId || msg.deleted || msg.system || conv?.closed || (kind === 'dm' && isRequest(conv))) return false;
        const me = state.myPublicKey, k = `${emoji}|${me}`;
        const on = !(msg.reacts?.[emoji] || []).includes(me);
        const wasAt = msg.reactAt?.[k];
        setReaction(msg, me, emoji, on, Date.now());
        saveState(); notifyUpdate();
        const payload = { type: 'react', to: msgId, e: emoji, on: on ? 1 : 0, text: on ? emoji : '', from: state.myName, fromName: state.myName };
        const rexp = ttlExp(kind === 'dm' ? state.dmThreads[convId] : state.groups[convId]);
        if (rexp) payload.exp = rexp;
        const { ok } = kind === 'dm' ? await publishDm(convId, payload) : await publishToGroup(convId, payload);
        if (!ok) {                                            // no relay took it: as it was, and its time with it
            if (msg.reactAt) { if (wasAt == null) delete msg.reactAt[k]; else msg.reactAt[k] = wasAt; }
            setReaction(msg, me, emoji, !on); saveState(); notifyUpdate();
        }
        return ok;
    }
    /**
     * Unsend my own delivered message: everyone's client blanks it, and a
     * NIP-09 deletion asks the relays to drop it. v3.43: a sealed message's
     * boxes are removed with their own one-time keys (derived from my key, so
     * nobody can tell whose they were); an old one with my chat key, as before.
     */
    async function unsend(kind, convId, msgId) {
        const { msg } = findMsg(kind, convId, msgId);
        if (!msg || !msg.mine || msg.localId || msg.deleted) return false;
        const sealed = !!msg.sealed, w = msg.w;
        markDeleted(msg);
        saveState(); notifyUpdate();
        const payload = { type: 'delete', to: msgId, text: '', from: state.myName, fromName: state.myName };
        const uexp = ttlExp(kind === 'dm' ? state.dmThreads[convId] : state.groups[convId]);
        if (uexp) payload.exp = uexp;
        const r = kind === 'dm' ? await publishDm(convId, payload) : await publishToGroup(convId, payload);
        try {
            if (sealed) await dropWraps(w);
            else if (/^[0-9a-f]{64}$/.test(msgId)) {
                const d = await signAndSend({ kind: 5, content: 'unsent', tags: [['e', msgId]], created_at: nowS() }, SkateMod.POW.chat);
                await SkateNostr.publishOnce(SkateNostr.CLEANUP, d.event);   // an old message may sit on a relay the app no longer uses
            }
        } catch {}
        return r.ok;
    }
    /**
     * v3.45: new words for my own message. It travels as a 'react' whose emoji is not on
     * the palette (e: 'edit', edit: 1): every app from before v3.45 drops a reaction it does
     * not know, so an edit never shows there as a second message. Optimistic, rolled back
     * if no relay takes it. Checked like a new message (public rooms: the cloud filter too).
     */
    async function editMessage(kind, convId, msgId, newText) {
        const { msg } = findMsg(kind, convId, msgId);
        if (!msg || !msg.mine || msg.localId || msg.deleted || msg.system || msg.type !== 'chat' || convOf(kind, convId)?.closed) return false;
        const cap = Math.min(2000, Math.max(CONFIG.MAX_MESSAGE_LENGTH, (msg.text || '').length));
        const text = String(newText || '').trim().slice(0, cap);
        if (!text || text === msg.text) return false;
        const verdict = await SkateMod.check(wordsToCheck(text), kind === 'dm' ? { remote: false } : moderationOpts(getGroupOrRoom(convId)));
        if (!verdict.ok) { Notify.toast('That edit will not fly here. Keep it friendly.', 'error', 3000); return false; }
        const before = { text: msg.text, edited: msg.edited, editedAt: msg.editedAt };
        msg.text = text; msg.edited = true; msg.editedAt = Date.now();
        saveState(); notifyUpdate();
        const payload = { type: 'react', e: 'edit', edit: 1, on: 0, to: msgId, text, from: state.myName, fromName: state.myName };
        const eexp = ttlExp(kind === 'dm' ? state.dmThreads[convId] : state.groups[convId]);
        if (eexp) payload.exp = eexp;
        const r = kind === 'dm' ? await publishDm(convId, payload) : await publishToGroup(convId, payload);
        if (!r.ok) {
            Object.assign(msg, before);
            if (!before.edited) { delete msg.edited; delete msg.editedAt; }
            saveState(); notifyUpdate();
            Notify.toast('The edit did not reach the relays. Your message is as it was.', 'error', 3500);
        } else {
            msg.editedAt = clampTs(Math.floor(Date.now() / 1000));
            saveState();
        }
        return r.ok;
    }

    /** NIP-09 for my own sealed boxes, one request per one-time key. w: { l: label, ids: [[who, wrapId], …] } */
    async function dropWraps(w) {
        if (!w || !w.l || !Array.isArray(w.ids)) return;
        const byLabel = new Map();
        for (const [who, id] of w.ids) {
            if (!/^[0-9a-f]{64}$/.test(id || '')) continue;
            const label = who === 'g' ? `${w.l}|g` : `${w.l}|${who === 'me' ? state.myPublicKey : who}`;
            if (!byLabel.has(label)) byLabel.set(label, []);
            byLabel.get(label).push(id);
        }
        for (const [label, ids] of byLabel) {
            const sk = SkateSeal.wrapSecret(state.mySecretKey, label);
            await signAndSendWith({ kind: 5, content: '', tags: ids.map(id => ['e', id]), created_at: nowS() }, sk, SkateMod.POW.chat);
        }
    }
    /**
     * Page older history in from the relays. v3.43: the mailbox is shared, so
     * a page is older boxes of everyone (opened here only when ours), repeated
     * until this conversation gains something or the relays run out.
     */
    async function loadOlder(kind, convId) {
        const conv = kind === 'dm' ? state.dmThreads[convId] : getGroupOrRoom(convId);
        if (!conv || conv.historyDone || conv.loadingOlder) return 0;
        conv.loadingOlder = true; notifyUpdate();
        const before = conv.messages.length;
        const W = SkateSeal.KIND.WRAP;
        try {
            for (let page = 0; page < 6 && conv.messages.length === before; page++) {
                const until = (state.floor || nowS()) - 1;
                const r = await SkateNostr.subOnce([
                    { kinds: [W], '#p': [SkateSeal.MAILBOX], until, limit: 200 },
                    { kinds: [W], '#p': [SkateSeal.BULK], until, limit: 200 }
                ], handleIncoming, 8000, { fresh: true, detail: true, all: true });
                await drained();
                if (!r.n || state.floor > until) break;
            }
            // old-style history, while it is still read: from our relay, naming nobody
            if (legacyOpen() && conv.messages.length === before) {
                const oldest = conv.messages.find(m => !m.localId);
                const until = oldest ? Math.floor(oldest.ts / 1000) - 1 : nowS();
                await SkateNostr.subOnce([{ kinds: [kind === 'dm' ? CONFIG.KINDS.DM : CONFIG.KINDS.GROUP], until, limit: 300 }], handleIncoming, 8000, { only: [SkateNostr.OWN], fresh: true, all: true });
            }
        } catch {}
        conv.loadingOlder = false;
        const added = conv.messages.length - before;
        if (added === 0) conv.historyDone = true;
        saveState(); notifyUpdate();
        return added;
    }

    // ========== v3.9: BACKUP (everything that makes this device "you", for another device) ==========
    const SETTINGS_KEY = 'skate_settings_v1';
    function exportBundle() {
        const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
        const groups = {};
        for (const [id, g] of Object.entries(state.groups)) {
            groups[id] = { name: g.name, secret: g.secret, hasPassword: !!g.hasPassword, inviteEnc: g.inviteEnc || null, createdAt: g.createdAt || Date.now() };
        }
        return {
            app: 'toronto-skating', v: 1, exportedAt: new Date().toISOString(),
            identity: { sk: Crypto.bytesToHex(state.mySecretKey), name: state.myName },
            settings: read(SETTINGS_KEY) || {},          // theme, filters, my rinks, location, privacy…
            favorites: read(CONFIG.FAVORITES_KEY) || [],
            muted: [...state.muted],
            groups,                                      // private groups: name + secret (the history replays from the relays)
            rooms: Object.values(state.publicRooms).map(r => r.roomKey).filter(Boolean)
        };
    }
    /** Writes the backup into this browser's storage; the caller reloads the page so every module starts from it. */
    function importBundle(text) {
        let b;
        try { b = JSON.parse(text); } catch { return { ok: false, error: 'not valid JSON' }; }
        if (!b || b.app !== 'toronto-skating' || b.v !== 1) return { ok: false, error: 'not a Toronto Skating backup' };
        const sk = String(b.identity?.sk || '').toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(sk)) return { ok: false, error: 'no chat key inside' };
        try {
            const pk = NostrTools.getPublicKey(Crypto.hexToBytes(sk));
            localStorage.setItem(CONFIG.IDENTITY_KEY, JSON.stringify({ sk, pk, name: String(b.identity.name || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 24) || null }));
            if (b.settings && typeof b.settings === 'object') {
                let cur = {};
                try { cur = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch {}
                localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...cur, ...b.settings, setupDone: true }));
            }
            if (Array.isArray(b.favorites)) localStorage.setItem(CONFIG.FAVORITES_KEY, JSON.stringify(b.favorites.filter(x => typeof x === 'string').slice(0, 500)));
            if (Array.isArray(b.muted)) localStorage.setItem(CONFIG.MUTED_KEY, JSON.stringify(b.muted.filter(x => /^[0-9a-f]{64}$/i.test(x))));
            let chat = {};
            try { chat = JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEY) || '{}'); } catch {}
            chat.groups ||= {};
            for (const [id, g] of Object.entries(b.groups || {})) {
                if (chat.groups[id] || !/^[0-9a-f]{32,64}$/i.test(String(g.secret || ''))) continue;
                chat.groups[id] = { id, name: String(g.name || 'Skating Group').slice(0, 40), secret: g.secret, hasPassword: !!g.hasPassword, inviteEnc: g.inviteEnc || null, roster: {}, messages: [], connected: false, lastReadTs: 0, createdAt: g.createdAt || Date.now() };
            }
            chat.pendingRooms = Array.isArray(b.rooms) ? b.rooms.filter(k => PUBLIC_ROOMS[k]) : [];
            // private threads belong to a key: this device's old key keeps its threads archived, the imported key's replay from the relays
            if (chat.threadsOwner && chat.threadsOwner !== pk) { chat.dmArchive = chat.dmArchive || {}; chat.dmArchive[chat.threadsOwner] = chat.dmThreads || {}; chat.dmThreads = {}; }
            chat.threadsOwner = pk;
            localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(chat));
        } catch (e) { return { ok: false, error: e.message }; }
        return { ok: true };
    }

    // ========== SEND PIPELINE ==========
    /**
     * v3.8: the relay pool never re-processes our own events (publish() marks
     * them seen), so the optimistic echo was keeping its local_ id forever:
     * reactions others sent to the real id never matched, and unsend was
     * impossible. The moment a relay accepts the event, the echo becomes it.
     */
    function settle(m, ok, event, w) {
        if (!m) return;
        m.status = ok ? 'sent' : 'failed';
        if (ok && event) {
            renamed(m, event.id); delete m.payload;
            if (w) { m.sealed = true; m.w = w; }      // v3.43: the boxes it went out in (for unsend)
        }
    }

    async function signAndSendWith(template, sk, powBits) {
        let tpl = template;
        if (powBits > 0) {
            try { tpl = await SkateMod.mine({ ...template, pubkey: NostrTools.getPublicKey(sk) }, powBits); }
            catch (e) { console.warn('[SkateChat] PoW skipped:', e?.message || e); }
        }
        const event = NostrTools.finalizeEvent(tpl, sk);
        const ok = await SkateNostr.publish(event);
        return { event, ok };
    }
    const signAndSend = (template, powBits) => signAndSendWith(template, state.mySecretKey, powBits);

    /**
     * v3.43: mine, sign and publish a sealed pack's boxes at once. The first
     * box (theirs, or the group's) decides "sent"; my own copy is put out
     * again a little later if no relay took it the first time.
     * → { ok, event: { id: <message id> }, w: { l, ids: [[who, boxId], …] } }
     */
    async function sendPack(pack) {
        const results = await Promise.all(pack.wraps.map(w => signAndSendWith(w.tpl, w.sk, SkateMod.POW.chat)));
        results.forEach((r, i) => {
            if (i > 0 && !r.ok) setTimeout(() => { SkateNostr.publish(r.event).catch(() => {}); }, 5000);
        });
        return { ok: !!results[0]?.ok, event: { id: pack.id }, w: { l: pack.label, ids: results.map((r, i) => [pack.wraps[i].to, r.event.id]) } };
    }

    /**
     * v3.51: a box says when it was written to the ms: its second (the sealed note's time) and the ms within it,
     * taken from the same clock reading. Two messages, or a reaction and its undo, sent in the same second then keep
     * their order on every phone, whatever order their boxes arrive in. (A box made for an older time keeps it.)
     */
    // The time stays on this device's copy of the payload (payload.stamp, never sent): sent again, it is the same
    // message with the same id, so a first try that did land is not followed by a second copy (see retryMessage).
    function stamped(payload, opts) {
        if (opts.at) return [payload, opts];
        if (!payload.stamp) {
            const t = Date.now();
            payload.stamp = { at: Math.floor(t / 1000), ms: t % 1000 };
            saveState();                                      // (saved as "on its way", with its time, while it goes: closing the app now does not lose it)
        }
        const { stamp, ...wire } = payload;
        return [{ ...wire, ms: stamp.ms }, { ...opts, at: stamp.at }];
    }
    async function publishToGroup(groupId, payload, powBits = SkateMod.POW.chat, opts = {}) {
        const group = getGroupOrRoom(groupId);
        if (!group || !state.mySecretKey) return { ok: false };
        if (payload.exp) opts = { ...opts, exp: payload.exp };   // v3.46: relays drop the box when the message ends
        [payload, opts] = stamped(payload, opts);
        let pack;
        try { pack = SkateSeal.group(state.mySecretKey, state.myPublicKey, groupId, Crypto.groupKey(group.secret), payload, opts); }
        catch (e) { console.warn('[SkateChat] could not seal:', e?.message || e); return { ok: false }; }
        return sendPack(pack);
    }

    /** opts (sealed.js dm): { p: mailbox, label, at, selfOnly } */
    async function publishDm(toPubkey, payload, opts = {}) {
        if (!/^[0-9a-f]{64}$/.test(toPubkey || '') || !state.mySecretKey) return { ok: false };
        if (payload.exp) opts = { ...opts, exp: payload.exp };   // v3.46: relays drop the box when the message ends
        // v3.46: writing anything in a conversation that waited in Pending accepts it
        const t = state.dmThreads[toPubkey];
        if (t && isRequest(t) && !(payload.type === 'react' && payload.invite === 1)) { t.accepted = true; delete t.request; }
        [payload, opts] = stamped(payload, opts);
        let pack;
        try { pack = SkateSeal.dm(state.mySecretKey, state.myPublicKey, toPubkey, payload, opts); }
        catch (e) { console.warn('[SkateChat] could not seal:', e?.message || e); return { ok: false }; }
        return sendPack(pack);
    }

    /** Moderation context: public rooms get the remote APIs (unless the
     *  visitor switched them off in Settings → 🛡️); private stays on-device.
     *  The local word list always runs — it's the mandatory floor. */
    function moderationOpts(groupOrNullForDm) {
        const isPublic = !!(groupOrNullForDm?.isPublic || groupOrNullForDm?.listed);
        const remoteAllowed = window.SkateSettings?.get('remoteModeration') !== false;
        return { remote: isPublic && remoteAllowed };
    }

    /**
     * v3.48.1: a sticker from this app's own list with the words it always carries ("[LOL]"): nothing typed, so nothing
     * to check, and nothing to show a third-party filter (which flagged "💫 Oof" as a swear, so Oof would not send in
     * General). Anything else with a sticker name on it is checked like any message.
     */
    const ownSticker = (text, extra) => !!(extra && STICKER_RE.test(extra.sticker || '') && window.SkateStickers?.has(extra.sticker) && text === SkateStickers.words(extra.sticker));

    async function sendMessage(text, replyTo = null, extra = null) {
        const groupId = state.activeGroupId;
        const group = getGroupOrRoom(groupId);
        if (!group || group.closed || !text.trim()) return false;
        const trimmed = text.trim().slice(0, CONFIG.MAX_MESSAGE_LENGTH);

        const verdict = ownSticker(trimmed, extra) ? { ok: true } : await SkateMod.check(wordsToCheck(trimmed), moderationOpts(group));
        if (!verdict.ok) {
            Notify.toast('That message will not fly here. Keep it friendly.', 'error', 3000);
            return false;
        }

        const payload = { type: 'chat', text: trimmed, from: state.myName };
        if (extra && STICKER_RE.test(extra.sticker || '')) payload.sticker = extra.sticker;   // v3.48
        applyReply(payload, replyTo, group);
        const exp = ttlExp(state.groups[groupId]);
        if (exp) payload.exp = exp;

        const localId = 'local_' + Crypto.randomHex(6);
        const echo = { id: localId, localId, type: 'chat', text: trimmed, from: state.myName, fromPubkey: state.myPublicKey, mine: true, ts: Date.now(), replyTo: payload.replyTo || null, ...(payload.re ? { re: payload.re } : {}), ...(payload.sticker ? { sticker: payload.sticker } : {}), status: 'pending', payload, ...(exp ? { exp: exp * 1000 } : {}) };
        insertByTs(group.messages, echo);
        notifyUpdate();

        const { ok, event, w } = await publishToGroup(groupId, payload);
        settle(msgById(group.messages, localId), ok, event, w);
        saveState();
        notifyUpdate();
        return ok;
    }

    async function sendDm(text, replyTo = null, extra = null) {
        const to = state.activeDmRecipient;
        const thread = state.dmThreads[to];
        if (!to || !thread || !text.trim()) return false;
        const trimmed = text.trim().slice(0, CONFIG.MAX_MESSAGE_LENGTH);

        const verdict = ownSticker(trimmed, extra) ? { ok: true } : await SkateMod.check(wordsToCheck(trimmed), { remote: false }); // DMs never leave the device for moderation
        if (!verdict.ok) {
            Notify.toast('That message won\'t fly here 🙈', 'error', 3000);
            return false;
        }

        const payload = { type: 'chat', text: trimmed, fromName: state.myName, toName: thread.name };
        if (extra && STICKER_RE.test(extra.sticker || '')) payload.sticker = extra.sticker;   // v3.48
        applyReply(payload, replyTo, thread);
        const exp = ttlExp(thread);
        if (exp) payload.exp = exp;

        const localId = 'local_' + Crypto.randomHex(6);
        insertByTs(thread.messages, { id: localId, localId, type: 'chat', text: trimmed, from: state.myName, mine: true, ts: Date.now(), replyTo: payload.replyTo || null, ...(payload.re ? { re: payload.re } : {}), ...(payload.sticker ? { sticker: payload.sticker } : {}), status: 'pending', payload, ...(exp ? { exp: exp * 1000 } : {}) });
        notifyUpdate();

        const { ok, event, w } = await publishDm(to, payload);
        settle(msgById(thread.messages, localId), ok, event, w);
        saveState();
        notifyUpdate();
        return ok;
    }

    /**
     * The dev chat's send: to any pubkey, up to 2000 characters, no cloud
     * moderation (it is a private message to the site owner), optimistic
     * echo like sendDm. `payload` may carry ctx (bug context) or data.
     */
    async function sendDmTo(toPubkey, payload, echoText = '') {
        if (!/^[0-9a-f]{64}$/i.test(toPubkey || '') || !state.mySecretKey) return false;
        if (!state.dmThreads[toPubkey]) state.dmThreads[toPubkey] = { name: payload.toName || lookupName(toPubkey) || 'Skater', messages: [], lastReadTs: 0 };
        const thread = state.dmThreads[toPubkey];
        const text = String(payload.text || echoText || '').slice(0, 2000);
        const body = { ...payload, text };
        const exp = ttlExp(thread);
        if (exp) body.exp = exp;
        const localId = 'local_' + Crypto.randomHex(6);
        insertByTs(thread.messages, { id: localId, localId, type: 'chat', text, from: state.myName, mine: true, ts: Date.now(), status: 'pending', payload: body, data: body.ctx ? { ...(body.data || {}), ctx: body.ctx } : body.data, ...(exp ? { exp: exp * 1000 } : {}) });
        notifyUpdate();
        const { ok, event, w } = await publishDm(toPubkey, body);
        settle(msgById(thread.messages, localId), ok, event, w);
        saveState();
        notifyUpdate();
        return ok;
    }

    /**
     * A photo as sealed parts (v3.43: ≤ 13 500 base64 characters each, so a
     * part's box stays under 32 KB, which every backup relay keeps), in the
     * second shared mailbox, then a small announcement in the main one.
     * Echoes locally at once.
     */
    async function sendDmImage(toPubkey, dataUrl, meta = {}) {
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
        if (!m || !/^[0-9a-f]{64}$/i.test(toPubkey || '')) return false;
        const [, mime, b64] = m;
        const CH = SkateSeal.PART, of = Math.ceil(b64.length / CH);
        if (of > SkateSeal.MAX_PARTS) return false;
        if (!state.dmThreads[toPubkey]) state.dmThreads[toPubkey] = { name: meta.toName || lookupName(toPubkey) || 'Skater', messages: [], lastReadTs: 0 };
        const thread = state.dmThreads[toPubkey];
        const id = Crypto.randomHex(8);
        const localId = 'local_' + id;
        const exp = ttlExp(thread);
        const re = sanitizeRe(meta.re);                       // v3.47: a photo can be the reply
        insertByTs(thread.messages, { id: localId, localId, attachId: id, type: 'image', text: '', from: state.myName, mine: true, ts: Date.now(), status: 'pending', data: { src: dataUrl }, ...(re ? { re } : {}), ...(exp ? { exp: exp * 1000 } : {}) });
        notifyUpdate();
        const label = `photo|${id}`, at = nowS(), fromName = meta.fromName || state.myName;
        let ok = true, last = null;
        const w = { l: label, ids: [] };
        for (let part = 0; part < of; part++) {
            const r = await publishDm(toPubkey, { type: 'attach', id, part, of, mime, data: b64.slice(part * CH, (part + 1) * CH), fromName, ...(re && part === of - 1 ? { re } : {}), ...(exp ? { exp } : {}) }, { p: SkateSeal.BULK, label, at });
            ok = ok && r.ok;
            if (r.event) last = r.event;
            if (r.w) w.ids.push(...r.w.ids);
        }
        if (ok && last) {
            const r = await publishDm(toPubkey, { type: 'image', id, mid: last.id, of, mime, fromName, ...(exp ? { exp } : {}) }, { label, at });
            if (r.w) w.ids.push(...r.w.ids);
        }
        const mm = msgById(thread.messages, localId);
        settle(mm, ok, last, w);   // the receiver files the photo under its last part's id too
        if (mm && ok) mm.attachId = id;
        saveState();
        notifyUpdate();
        return ok;
    }

    /**
     * Private threads belong to a key, not to the device. When the device's
     * key changes (import, reset), the old key's threads are archived (kept
     * in storage, never shown) and the new key starts clean; the relay
     * replays the new key's last 30 days on subscribe. A thread addressed
     * to one's own key (the visitor→dev thread, after importing the dev key)
     * is dropped: it cannot be a conversation with oneself.
     */
    function adoptThreads() {
        const me = state.myPublicKey;
        if (!me) return;
        state.dmArchive ||= {};
        if (state.threadsOwner && state.threadsOwner !== me) {
            if (Object.keys(state.dmThreads).length) state.dmArchive[state.threadsOwner] = state.dmThreads;
            state.dmThreads = {};
            state.activeDmRecipient = null;
            state.dmAttach = {};
            // v3.43: every box seen gets another look with the new key (its threads start empty, so even
            // boxes opened before must be read again: a key imported back finds its old conversations)
            try { SkateNostr.forget([...state.unopened, ...state.dmTried, ...state.opened]); } catch {}
            state.unopened.clear(); state.dmTried.clear(); state.opened.clear(); state.carried.clear();
        }
        if (state.dmThreads[me]) delete state.dmThreads[me];
        state.threadsOwner = me;
        if (state.invitesOwner !== me) { state.invites = {}; state.invitesOwner = me; }
        saveState();
    }

    /** Owner side: run this device as a given key (hex or nsec) so the dev inbox is readable. */
    function importIdentity(str) {
        // phones capitalise or pad pasted text: bech32 is case-insensitive as a whole, so lowercase it all
        let hex = String(str || '').trim().replace(/\s+/g, '').toLowerCase();
        try {
            if (hex.startsWith('nsec1')) {
                const d = NostrTools.nip19.decode(hex);
                hex = typeof d.data === 'string' ? d.data : Array.from(d.data, b => b.toString(16).padStart(2, '0')).join('');
            }
        } catch { return false; }
        if (!/^[0-9a-f]{64}$/.test(hex)) return false;
        state.mySecretKey = Crypto.hexToBytes(hex);
        state.myPublicKey = NostrTools.getPublicKey(state.mySecretKey);
        saveIdentity();
        adoptThreads();
        try { resubscribe({ full: true }); } catch {}
        notifyUpdate();
        return state.myPublicKey;
    }

    /** A fresh random key for this device. Saved sessions, settings and local chat history stay. */
    function resetIdentity() {
        state.mySecretKey = NostrTools.generateSecretKey();
        state.myPublicKey = NostrTools.getPublicKey(state.mySecretKey);
        saveIdentity();
        adoptThreads();
        try { resubscribe({ full: true }); } catch {}
        notifyUpdate();
        return state.myPublicKey;
    }

    /**
     * v3.51: did the first try of this message land after all? (A relay can take a box whose answer never came back in
     * time, or whose app closed meanwhile.) Its box is signed by a key made from the message itself, so a relay that
     * holds it says so when asked for that key. → what settling needs, or null (not there, or nobody could say).
     */
    async function landed(kind, convId, payload) {
        let pack;
        try {
            const [p, o] = stamped(payload, payload.exp ? { exp: payload.exp } : {});
            const g = kind === 'dm' ? null : getGroupOrRoom(convId);
            if (kind !== 'dm' && !g) return null;
            pack = kind === 'dm' ? SkateSeal.dm(state.mySecretKey, state.myPublicKey, convId, p, o) : SkateSeal.group(state.mySecretKey, state.myPublicKey, convId, Crypto.groupKey(g.secret), p, o);
        } catch { return null; }
        let hit = null;
        try {
            const pk = NostrTools.getPublicKey(pack.wraps[0].sk);
            await SkateNostr.subOnce([{ kinds: [SkateSeal.KIND.WRAP], authors: [pk], limit: 1 }], (ev) => { hit = ev; }, 5000, { all: true, fresh: true });   // (fresh: boxes this app sent itself count too)
        } catch { return null; }
        return hit ? { event: { id: pack.id }, w: { l: pack.label, ids: [[pack.wraps[0].to, hit.id]] } } : null;
    }
    /** Retry a failed optimistic message (group or DM). */
    async function retryMessage(kind, convId, localId) {
        const list = kind === 'dm' ? state.dmThreads[convId]?.messages : getGroupOrRoom(convId)?.messages;
        const m = msgById(list, localId);
        if (!m || m.localId !== localId || m.status !== 'failed' || !m.payload) return false;
        m.status = 'pending';
        notifyUpdate();
        const first = m.payload.stamp;
        if (first) {
            const there = await landed(kind, convId, m.payload);
            if (there) { settle(m, true, there.event, there.w); saveState(); notifyUpdate(); return true; }   // it went the first time
            // long ago by now: it goes out as new (an old time would put it above what they have already read, unseen)
            if (Date.now() - first.at * 1000 > 600000) {
                delete m.payload.stamp;
                const l = kind === 'dm' ? state.dmThreads[convId]?.messages : getGroupOrRoom(convId)?.messages;
                if (l && removeMsg(l, m)) { m.ts = Date.now(); insertByTs(l, m); } else m.ts = Date.now();
            }
        }
        const { ok, event, w } = kind === 'dm' ? await publishDm(convId, m.payload) : await publishToGroup(convId, m.payload);
        settle(m, ok, event, w);
        saveState();
        notifyUpdate();
        return ok;
    }

    // ---- Sharing: explicit destination (group OR dm) ----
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
            programId: Favorites.getId(program)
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

    async function shareTo(dest, payload) {
        if (dest.kind !== 'dm' && getGroupOrRoom(dest.id)?.closed) return false;   // v3.51: nobody reads a closed group
        if (dest.kind === 'dm') {
            const thread = state.dmThreads[dest.id] || (state.dmThreads[dest.id] = { name: dest.name || lookupName(dest.id) || 'Skater', messages: [], lastReadTs: 0 });
            const localId = 'local_' + Crypto.randomHex(6);
            const dmPayload = { ...payload, fromName: state.myName, toName: thread.name };
            const dexp = ttlExp(thread);
            if (dexp) dmPayload.exp = dexp;
            insertByTs(thread.messages, { id: localId, localId, type: payload.type, text: payload.text, from: state.myName, mine: true, ts: Date.now(), data: payload.data, status: 'pending', payload: dmPayload, ...(dexp ? { exp: dexp * 1000 } : {}) });
            notifyUpdate();
            const { ok, event, w } = await publishDm(dest.id, dmPayload);
            settle(msgById(thread.messages, localId), ok, event, w);
            saveState(); notifyUpdate();
            return ok;
        }

        // Group shares get the SAME optimistic local echo as text sends —
        // without it the sender only ever saw their share if a relay echoed
        // their own event back through the subscription (many don't → the
        // "I shared it but can't see it, others can" bug). addMessage()
        // later swaps this echo for the relay copy via the localId match.
        const group = getGroupOrRoom(dest.id);
        const full = { ...payload, from: state.myName };
        const gexp = ttlExp(state.groups[dest.id]);
        if (gexp) full.exp = gexp;
        if (group) {
            const localId = 'local_' + Crypto.randomHex(6);
            insertByTs(group.messages, {
                id: localId, localId, type: payload.type, text: payload.text,
                from: state.myName, fromPubkey: state.myPublicKey, mine: true,
                ts: Date.now(), data: payload.data, status: 'pending', payload: full, ...(gexp ? { exp: gexp * 1000 } : {})
            });
            notifyUpdate();
            const { ok, event, w } = await publishToGroup(dest.id, full);
            settle(msgById(group.messages, localId), ok, event, w);
            saveState(); notifyUpdate();
            return ok;
        }
        const { ok } = await publishToGroup(dest.id, full);
        return ok;
    }

    async function shareProgram(program, dest) {
        const data = programCard(program);
        const target = dest || (state.activeGroupId ? { kind: 'group', id: state.activeGroupId } : null);
        if (!target) return false;
        const ok = await shareTo(target, { type: 'share', text: `⛸️ ${data.activity}`, data });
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
        const ok = await shareTo(dest, { type: 'guide', text: `📖 ${data.title}`, data });
        if (ok) Notify.toast(`Guide shared to ${dest.name || 'the chat'} 📖`, 'success', 2000);
        else Notify.toast('The share did not reach the relays. Try again.', 'error');
        return ok;
    }

    // ========== PRESENCE: gone in v3.48 ==========
    // Nobody is shown as online, "here now" or last seen (the user: nobody needs that anxiety), so nothing is sent
    // for it either: no heartbeats, no goodbyes. Pings older apps still send are not read.
    function setViewOpen(open) { state.viewOpen = !!open; }
    function applyPrivacy() { notifyUpdate(); }

    // ========== v3.46: INVITES, PENDING, PUBLIC GROUPS, GROUP PHOTOS, DISAPPEARING MESSAGES ==========
    /**
     * A photo in a custom group (never one of the five default rooms): sealed parts in the photo
     * mailbox under the group's key. The parts travel as reactions off the palette, so an app
     * from before v3.46 drops them instead of showing empty messages.
     */
    async function sendGroupImage(groupId, dataUrl, reIds = null) {
        const group = state.groups[groupId];
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
        if (!group || group.closed || !m) return false;
        const re = sanitizeRe(reIds);                         // v3.47: a photo can be the reply
        const [, mime, b64] = m;
        const CH = SkateSeal.PART, of = Math.ceil(b64.length / CH);
        if (of > SkateSeal.MAX_PARTS) return false;
        const id = Crypto.randomHex(8), localId = 'local_' + id, label = `photo|${id}`, at = nowS();
        const exp = ttlExp(group);
        insertByTs(group.messages, { id: localId, localId, attachId: id, type: 'image', text: '', from: state.myName, fromPubkey: state.myPublicKey, mine: true, ts: Date.now(), status: 'pending', data: { src: dataUrl }, ...(re ? { re } : {}), ...(exp ? { exp: exp * 1000 } : {}) });
        notifyUpdate();
        let ok = true, last = null;
        const w = { l: label, ids: [] };
        for (let part = 0; part < of; part++) {
            const payload = { type: 'react', e: 'attach', attach: 1, to: '', id, part, of, mime, data: b64.slice(part * CH, (part + 1) * CH), from: state.myName, ...(re && part === of - 1 ? { re } : {}), ...(exp ? { exp } : {}) };
            const r = await publishToGroup(groupId, payload, SkateMod.POW.chat, { p: SkateSeal.BULK, label, at });
            ok = ok && r.ok;
            if (r.event) last = r.event;
            if (r.w) w.ids.push(...r.w.ids);
        }
        settle(msgById(group.messages, localId), ok, last, w);
        saveState(); notifyUpdate();
        return ok;
    }

    /** People to invite to a group: my accepted DMs, then anyone seen in the rooms and my other groups (not me, not members, not muted). */
    function inviteCandidates(groupId) {
        const me = state.myPublicKey, g = state.groups[groupId];
        if (!g) return [];
        const inGroup = new Set(Object.keys(g.roster || {}));
        const out = new Map();
        const add = (pk, name, where, last) => {
            if (!/^[0-9a-f]{64}$/.test(pk) || pk === me || inGroup.has(pk) || Mutes.has(pk)) return;
            const was = out.get(pk);
            if (!was || (last || 0) > was.last) out.set(pk, { pk, name: String(name || 'Skater').slice(0, 24), where, last: last || 0 });
        };
        for (const [pk, t] of Object.entries(state.dmThreads)) {
            if (isRequest(t)) continue;
            add(pk, t.name, 'Your messages', t.messages.length ? t.messages[t.messages.length - 1].ts : 1);
        }
        for (const r of Object.values(state.publicRooms)) for (const [pk, m] of Object.entries(r.roster || {})) add(pk, m.name, r.name, m.last);
        for (const og of Object.values(state.groups)) if (og.id !== groupId) for (const [pk, m] of Object.entries(og.roster || {})) add(pk, m.name, og.name, m.last);
        return [...out.values()].sort((a, b) => b.last - a.last).slice(0, 150);
    }
    /**
     * Invite people to a custom group: a sealed DM each (no copy for me), which waits in their
     * Pending. Someone who switched Allow DMs off never sees it: their app drops it unread.
     * → the number a relay took
     */
    async function sendInvites(groupId, pubkeys) {
        const g = state.groups[groupId];
        if (!g || g.closed || !Array.isArray(pubkeys)) return 0;
        const list = [...new Set(pubkeys)].filter(pk => /^[0-9a-f]{64}$/.test(pk) && pk !== state.myPublicKey).slice(0, 25);
        let sent = 0;
        for (const pk of list) {
            const payload = { type: 'react', e: 'invite', invite: 1, to: '', fromName: state.myName,
                g: { secret: g.secret, name: g.name, pw: !!g.hasPassword, enc: g.inviteEnc || null, listed: !!g.listed, owner: okPk(g.owner) } };
            const r = await publishDm(pk, payload, { peerOnly: true });
            if (r.ok) sent++;
            await sleep(120);
        }
        return sent;
    }

    /** What waits in Pending: conversations started by others, and group invites. */
    function getRequests() {
        const dms = Object.entries(state.dmThreads).filter(([, t]) => isRequest(t)).map(([pk, t]) => ({
            pk, name: t.name || 'Skater', lastTs: t.messages.length ? t.messages[t.messages.length - 1].ts : 0,
            count: t.messages.filter(m => !m.mine && !m.deleted).length, preview: previewOf(t.messages) || ''
        })).sort((a, b) => b.lastTs - a.lastTs);
        const invites = Object.values(state.invites).sort((a, b) => b.ts - a.ts).map(i => ({ gid: i.gid, name: i.name, from: i.from, fromName: i.fromName, ts: i.ts, pw: i.pw, listed: i.listed }));
        return { dms, invites, count: dms.length + invites.length };
    }
    function acceptRequest(pk) {
        const t = state.dmThreads[pk];
        if (!t) return false;
        t.accepted = true; delete t.request;
        capThread(t);
        saveState(true); notifyUpdate();
        return true;
    }
    function declineRequest(pk) {
        if (!isRequest(state.dmThreads[pk])) return false;
        delete state.dmThreads[pk];
        markGone(goneKey('dm', pk)); markGone(goneKey('x', pk));
        if (state.activeDmRecipient === pk) state.activeDmRecipient = null;
        saveState(true); notifyUpdate();
        return true;
    }
    /** Block: muted (their messages hidden in rooms), their requests and invites gone, and none accepted from them again. */
    function block(pk) {
        if (!/^[0-9a-f]{64}$/.test(pk || '') || pk === state.myPublicKey) return false;
        if (!state.muted.has(pk)) { state.muted.add(pk); Mutes.save(); }
        if (isRequest(state.dmThreads[pk])) { delete state.dmThreads[pk]; markGone(goneKey('dm', pk)); markGone(goneKey('x', pk)); if (state.activeDmRecipient === pk) state.activeDmRecipient = null; }
        for (const [gid, i] of Object.entries(state.invites)) if (i.from === pk) { delete state.invites[gid]; markGone(goneKey('inv', gid)); }
        saveState(true); notifyUpdate();
        return true;
    }
    // ---------- v3.47: removing someone from a custom group ----------
    // A custom group is its secret: whoever holds it reads everything. So removing someone moves the group to a
    // new secret. The person who made it posts one move in the old group: the new secret sealed to each member
    // who stays, by that member's own key, and who was removed. Each app checks the move came from the maker,
    // opens its own copy and carries the conversation over (name, history, timer); the removed get a line and
    // the group goes quiet for them. A move from anyone else changes nothing.
    const MOVE_MAX = 50, REMOVE_MAX = 20;
    function okPk(v) { return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) ? v : null; }
    /** Who made a custom group: its own record (made here, or named by the invite that brought me in); else the one author of a "created the group" line, if exactly one. */
    function ownerOf(g) {
        if (!g) return null;
        if (okPk(g.owner)) return g.owner;
        if (g.listed) return null;                            // v3.51: anyone can join a listed group and post "created the group": that line proves nothing there
        const made = new Set((g.messages || []).filter(m => m.system && okPk(m.fromPubkey) && / created the group$/.test(m.text || '')).map(m => m.fromPubkey));
        if (made.size !== 1) return null;
        const pk = [...made][0];
        if (pk === state.myPublicKey) g.owner = pk;         // a line signed by my own key: certainly mine
        return pk;
    }
    const nameIn = (g, pk) => String(g?.roster?.[pk]?.name || lookupName(pk) || 'Someone').slice(0, 24);
    const andList = (names) => (names.length < 2 ? (names[0] || 'someone') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
    /** Everyone this device knows to be in a custom group: its roster, and whoever joined or made it by their own signed line, less those whose last line was leaving. */
    function groupMembers(groupId) {
        const g = state.groups[groupId];
        if (!g) return [];
        const out = new Map();
        for (const [pk, r] of Object.entries(g.roster || {})) if (okPk(pk)) out.set(pk, { pk, name: String(r?.name || 'Skater').slice(0, 24) });
        const last = new Map();
        for (const m of g.messages || []) {
            if (!m.system || !okPk(m.fromPubkey)) continue;
            if (/ (joined|created) the group$/.test(m.text || '')) {
                last.set(m.fromPubkey, 'in');
                if (!out.has(m.fromPubkey)) out.set(m.fromPubkey, { pk: m.fromPubkey, name: String(m.from || 'Skater').slice(0, 24) });
            } else if (/ left the group$/.test(m.text || '')) last.set(m.fromPubkey, 'out');
        }
        for (const [pk, how] of last) if (how === 'out') out.delete(pk);
        out.delete(state.myPublicKey);
        return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    function canRemove(groupId) {
        const g = state.groups[groupId];
        return !!g && !g.closed && !g.listed && ownerOf(g) === state.myPublicKey;
    }
    async function removeMembers(groupId, pubkeys) {
        const g = state.groups[groupId], me = state.myPublicKey;
        if (!g || g.closed) throw new Error('That group is not on this device any more');
        if (g.listed) throw new Error('Anyone can join a public group from the list. Take it off the list first.');
        if (ownerOf(g) !== me) throw new Error('Only the person who made the group can remove people');
        const rm = [...new Set((pubkeys || []).filter(pk => okPk(pk) && pk !== me))].slice(0, REMOVE_MAX);
        if (!rm.length) return null;
        const stay = groupMembers(groupId).map(x => x.pk).filter(pk => !rm.includes(pk));
        if (stay.length + 1 > MOVE_MAX) throw new Error(`More than ${MOVE_MAX - 1} people would move. Make a new group and invite them instead.`);   // (+1: my own key)
        const secret = Crypto.randomHex(32), gid = Crypto.deriveGroupId(secret);
        // the new secret for each member who stays, and for my own key too: my other devices move with me
        const keys = [...stay, me].map(pk => [pk.slice(0, 16), NostrTools.nip44.encrypt(secret, Crypto.dmKey(state.mySecretKey, pk))]);
        const payload = { type: 'react', e: 'move', to: '', move: 1, gid, keys, rm, from: state.myName };
        const r = await publishToGroup(groupId, payload);
        if (!r.ok) throw new Error('The relays did not confirm, so nothing changed. Try again.');
        const names = andList(rm.map(pk => nameIn(g, pk)));
        moveTo(g, secret, gid, { owner: me, rm, id: 'mv' + r.event.id, text: `You removed ${names}`,
            echo: { gid: groupId, secret: g.secret, payload, until: Date.now() + 90 * 86400000, last: Date.now() } });
        return { groupId: gid, removed: rm.length, moved: stay.length };
    }
    /** Carry a custom group over to its new key: same name, history and timer; the removed are off its roster. */
    function moveTo(g, secret, gid, how) {
        const old = g.id;
        if (gid === old || state.publicRooms[gid]) return g;
        let ng = state.groups[gid];
        if (!ng) {
            const { listed, listedBy, listingAt, inviteEnc, closed, closedBy, pendingMove, echo, _online, historyDone, loadingOlder, ...keep } = g;
            ng = { ...keep, id: gid, secret, hasPassword: false, roster: { ...(g.roster || {}) }, messages: (g.messages || []).filter(m => !/^mvq/.test(m.id || '')) };
            ng.owner = how.owner;
            ng.movedFrom = old;
            for (const pk of how.rm) delete ng.roster[pk];
            if (how.echo) ng.echo = how.echo;
            addMessage(ng, { id: how.id, type: 'chat', system: true, text: how.text, from: '', ts: how.ts || Date.now(), status: 'sent' });
            state.groups[gid] = ng;
        }
        // (already in the new group, say invited there first: it stays exactly as it is. Nobody's move can
        // name a group of mine and so become its maker here, or pour another group's history into it.)
        delete state.groups[old];
        const nk = notifKey('group', old), nset = state.notif?.[nk];   // v3.51: and its notification setting (a group set to Off began ringing again)
        if (nset) { if (!state.notif[notifKey('group', gid)]) state.notif[notifKey('group', gid)] = nset; delete state.notif[nk]; }
        state.movedGroups = { ...(state.movedGroups || {}), [old]: gid };
        const olds = Object.keys(state.movedGroups);
        if (olds.length > 50) delete state.movedGroups[olds[0]];
        if (state.activeGroupId === old) state.activeGroupId = gid;
        saveState(true);
        if (subscribed) rekey();
        notifyUpdate();
        return ng;
    }
    // A device coming back reads newest first, so a move can arrive before the older messages it missed in the
    // old group: it waits until the window has been read through (or 20 s, if our relay never answers), so the
    // history it carries over is whole and the names in it are known.
    let readGen = 0;
    const heldMoves = new Map();
    function applyHeldMoves(force = false) {
        if (force !== true && readGen !== state.subGeneration) return;
        for (const [gid, h] of [...heldMoves]) {
            heldMoves.delete(gid);
            if (state.groups[gid]) onMove(state.groups[gid], h.meta, h.c, true);
        }
    }
    function onMove(group, meta, c, now = false) {
        const me = state.myPublicKey;
        if (group.closed) return;              // (my own move reaches only my other devices: the one that made it has left the old group)
        const rm = Array.isArray(c.rm) ? c.rm.filter(okPk).slice(0, REMOVE_MAX) : [];
        if (!/^[0-9a-f]{12}$/.test(c.gid || '') || !Array.isArray(c.keys) || c.keys.length > MOVE_MAX || !rm.length) return;
        if (c.gid === group.id || state.publicRooms[c.gid]) return;     // never onto itself, never onto a default room
        const owner = ownerOf(group);
        if (owner && owner !== meta.pubkey) return;                     // not the person who made the group: nothing changes
        const who = SkateMod.clean(String(c.from || nameIn(group, meta.pubkey))).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 24) || 'Someone';
        if (!owner) {
            // this device cannot tell yet who made the group (that line may still be on its way): wait for it
            const first = !group.pendingMove;
            group.pendingMove = { meta: { id: meta.id, pubkey: meta.pubkey, ts: meta.ts }, c: { gid: c.gid, keys: c.keys, rm, from: who } };
            if (first) addMessage(group, { id: 'mvq' + meta.id, type: 'chat', system: true, text: `${who} gave this group a new key. This device cannot tell yet who made the group, so it stays here for now.`, from: '', ts: meta.ts, status: 'sent' });
            saveState(); notifyUpdate();
            return;
        }
        delete group.pendingMove;
        if (!now && readGen !== state.subGeneration) {
            heldMoves.set(group.id, { meta, c });
            setTimeout(applyHeldMoves, 20000, true);
            return;
        }
        if (rm.includes(me)) {
            group.closed = 'removed'; group.closedBy = who;
            addMessage(group, { id: 'mv' + meta.id, type: 'chat', system: true, text: `${who} removed you from the group`, from: '', ts: meta.ts, status: 'sent' });
            saveState(true); if (subscribed) rekey(); notifyUpdate();
            return;
        }
        const mine = c.keys.find(k => Array.isArray(k) && k[0] === me.slice(0, 16) && typeof k[1] === 'string' && k[1].length < 600);
        let secret = null;
        if (mine) { try { secret = NostrTools.nip44.decrypt(mine[1], Crypto.dmKey(state.mySecretKey, meta.pubkey)); } catch {} }
        if (mine && (!/^[0-9a-f]{64}$/.test(secret || '') || Crypto.deriveGroupId(secret) !== c.gid)) return;   // a key that does not open: not a real move
        if (mine && Object.values(state.publicRoomSecrets || {}).includes(secret)) return;   // a default room's key (theirs are public): not a group of anyone's
        if (!mine) {
            // the maker's app did not know this device was here
            group.closed = 'moved'; group.closedBy = who;
            addMessage(group, { id: 'mv' + meta.id, type: 'chat', system: true, text: `${who} gave this group a new key, and this device was not on the list. Ask ${who} to invite you again.`, from: '', ts: meta.ts, status: 'sent' });
            saveState(true); if (subscribed) rekey(); notifyUpdate();
            return;
        }
        const names = andList(rm.map(pk => nameIn(group, pk)));
        moveTo(group, secret, c.gid, { owner: meta.pubkey, rm, id: 'mv' + meta.id, ts: meta.ts, text: `${meta.pubkey === me ? 'You' : who} removed ${names}` });
    }
    function retryMove(group) {
        const pm = group.pendingMove;
        if (!pm || !ownerOf(group)) return;
        delete group.pendingMove;
        onMove(group, pm.meta, pm.c);
    }
    /** For 90 days after a removal the maker's app says the move again in the old group once a week, so a member who was away still finds it within the month their app reads back. */
    let echoing = false;
    function echoMoves() {
        if (echoing || !subscribed || !state.mySecretKey) return;
        const now = Date.now();
        for (const g of Object.values(state.groups)) {
            const e = g.echo;
            if (!e) continue;
            if (!(now < e.until) || !/^[0-9a-f]{64}$/.test(e.secret || '')) { delete g.echo; saveState(); continue; }
            if (now - (e.last || 0) < 7 * 86400000) continue;
            let pack = null;
            try { pack = SkateSeal.group(state.mySecretKey, state.myPublicKey, e.gid, Crypto.groupKey(e.secret), e.payload, {}); } catch {}
            if (!pack) { delete g.echo; saveState(); continue; }
            echoing = true;
            sendPack(pack).then(r => { if (r.ok) { e.last = Date.now(); saveState(); } }).catch(() => {}).finally(() => { echoing = false; });
            return;                                                     // one a round
        }
    }

    async function acceptGroupInvite(gid) {
        const i = state.invites[gid];
        if (!i) return null;
        const r = joinBySecret(i.secret, i.name, { hasPassword: !!i.pw, inviteEnc: i.enc || null, listed: !!i.listed, ...(okPk(i.owner) ? { owner: i.owner } : {}) });   // throws at the group limit
        delete state.invites[gid];
        saveState(true); notifyUpdate();
        return r;
    }
    function declineGroupInvite(gid) {
        if (!state.invites[gid]) return false;
        delete state.invites[gid];
        markGone(goneKey('inv', gid));
        saveState(true); notifyUpdate();
        return true;
    }

    // ---- public groups: a listing anyone can find in New ----
    const LISTING_KIND = 30142, LISTING_TAG = 'toronto-skating-group';
    /** The one-time-style key a group is listed under: mine to update or withdraw, and nobody can tell it is mine. */
    const listingSk = (gid) => SkateSeal.wrapSecret(state.mySecretKey, `listing|${gid}`);
    /** List (or, with unlist, withdraw) a group in the public directory. Work: the guide tier, so a flood costs. */
    async function publishListing(gid, { unlist = false } = {}) {
        const g = state.groups[gid];
        if (!g || !state.mySecretKey) return false;
        const content = unlist ? '' : JSON.stringify({ v: 1, name: g.name, secret: g.secret });
        // each new word on a listing is at least a second newer than the last: relays keep the newest (an unlisting must win)
        const at = Math.max(nowS(), (g.listingAt || 0) + 1);
        g.listingAt = at;
        saveState();
        const { ok } = await signAndSendWith({ kind: LISTING_KIND, created_at: at, tags: [['d', gid], ['t', LISTING_TAG]], content }, listingSk(gid), SkateMod.POW.guide);
        return ok;
    }
    async function unlistGroup(gid) {
        const g = state.groups[gid];
        if (!g || !g.listedBy) return false;
        const ok = await publishListing(gid, { unlist: true });
        if (ok) { g.listed = false; delete g.listedBy; saveState(true); notifyUpdate(); }
        return ok;
    }
    /**
     * The public groups listed by anyone (one question, naming nobody). Kept: work committed at
     * the guide tier, an id that matches its secret, a clean name, the newest word of each lister
     * (a withdrawn listing hides only its own lister's copy: nobody can unlist someone else's group).
     */
    async function fetchListings() {
        const latest = new Map();   // `${pubkey}|${gid}` → event
        await SkateNostr.subOnce([{ kinds: [LISTING_KIND], '#t': [LISTING_TAG], limit: 300 }], (ev) => {
            const gid = (ev.tags || []).find(t => t[0] === 'd')?.[1];
            if (!/^[0-9a-f]{12}$/.test(gid || '') || ev.created_at > nowS() + 900) return;
            if (SkateMod.eventPow(ev) < SkateMod.POW.guide) return;
            const k = `${ev.pubkey}|${gid}`, was = latest.get(k);
            // the newest word of this lister; on a tie, a withdrawal wins
            if (!was || ev.created_at > was.created_at || (ev.created_at === was.created_at && !ev.content)) latest.set(k, ev);
        }, 8000, { fresh: true, all: true });
        const byGid = new Map();
        const hidden = new Set(state.hiddenListings);
        for (const ev of latest.values()) {
            if (!ev.content) continue;
            let c;
            try { c = JSON.parse(ev.content); } catch { continue; }
            const gid = ev.tags.find(t => t[0] === 'd')[1];
            const secret = String(c && c.secret || '').toLowerCase();
            if (!/^[0-9a-f]{64}$/.test(secret) || Crypto.deriveGroupId(secret) !== gid) continue;
            if (Object.values(state.publicRoomSecrets || {}).includes(secret) || hidden.has(gid)) continue;
            const name = String(c.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
            if (!name || SkateMod.checkLocal(name)) continue;
            const was = byGid.get(gid);
            if (!was || ev.created_at > was.at / 1000) byGid.set(gid, { gid, name, secret, at: ev.created_at * 1000, joined: !!state.groups[gid] });
        }
        return [...byGid.values()].sort((a, b) => b.at - a.at).slice(0, 60);
    }
    function joinListed(listing) {
        if (!listing || !/^[0-9a-f]{64}$/.test(listing.secret || '') || Crypto.deriveGroupId(listing.secret) !== listing.gid) throw new Error('That group listing is not valid');
        return joinBySecret(listing.secret, listing.name, { listed: true });
    }
    function hideListing(gid) {
        if (!/^[0-9a-f]{12}$/.test(gid || '')) return;
        if (!state.hiddenListings.includes(gid)) state.hiddenListings.push(gid);
        saveState(true);
    }

    /** Disappearing messages for a DM or a custom group: off, 1 hour, 1 day, 1 week. Everyone in it gets the same timer. */
    async function setDisappearing(kind, convId, seconds) {
        const conv = kind === 'dm' ? state.dmThreads[convId] : state.groups[convId];
        const ttl = Number(seconds);
        if (!conv || !TTLS.includes(ttl)) return false;
        const ts = nowS() * 1000;                   // the timer's own time, as every other device will read it
        const payload = { type: 'react', e: 'ttl', ttlSet: 1, to: '', ttl, from: state.myName, fromName: state.myName };
        const r = kind === 'dm' ? await publishDm(convId, payload) : await publishToGroup(convId, payload);
        if (!r.ok) return false;
        applyTtl(conv, { ttl }, { id: r.event.id, ts: Math.max(ts, (conv.ttlAt || 0)) }, state.myPublicKey, state.myName);
        return true;
    }

    // ========== GROUP MANAGEMENT ==========
    function makeGroup(id, name, secret, extra = {}) {
        return {
            id, name, secret,
            roster: { [state.myPublicKey]: { name: state.myName, last: Date.now() } },
            messages: [], connected: false,
            lastReadTs: Date.now(), createdAt: Date.now(),
            ...extra
        };
    }

    /**
     * BUGFIX (autojoin): first run on a device seeds every room flagged
     * `autoJoin` in the config, so General Chat + the other defaults are
     * there from the get-go. This also makes the program 👍 vote button
     * visible on day one — it's gated on having an active group, which
     * fresh users never had before.
     *
     * Runs exactly once (the `seededRooms` flag persists), so leaving a
     * room later is respected forever. Silent by design: no join-toast
     * spam, one resubscribe handled by init() right after.
     */
    async function seedDefaultRooms() {
        if (state.seededRooms) return;
        state.seededRooms = true;
        let defaultActiveId = null;
        for (const [key, room] of Object.entries(PUBLIC_ROOMS)) {
            if (!room.autoJoin) continue;
            const secret = state.publicRoomSecrets[key];   // computed in init()
            if (!secret) continue;
            const groupId = Crypto.deriveGroupId(secret);
            if (room.defaultActive) defaultActiveId = groupId;
            if (state.publicRooms[groupId]) continue;      // already a member
            state.publicRooms[groupId] = makeGroup(groupId, room.name, secret, { isPublic: true, roomKey: key, emoji: room.emoji });
        }
        if (!state.activeGroupId && defaultActiveId && state.publicRooms[defaultActiveId]) {
            state.activeGroupId = defaultActiveId;
            state.activeIsPublic = true;
        }
        saveState(true);
    }

    async function joinPublicRoom(roomKey, { quiet = false } = {}) {
        const room = PUBLIC_ROOMS[roomKey];
        if (!room) throw new Error('Unknown room');
        if (!state.publicRoomSecrets[roomKey]) state.publicRoomSecrets[roomKey] = await Crypto.sha256(room.passphrase);
        const secret = state.publicRoomSecrets[roomKey];
        const groupId = Crypto.deriveGroupId(secret);

        if (!state.publicRooms[groupId]) {
            state.publicRooms[groupId] = makeGroup(groupId, room.name, secret, { isPublic: true, roomKey, emoji: room.emoji });
            if (subscribed) rekey();             // its history is in the mailbox already: look again with its key
            if (!quiet) Notify.toast(`Joined ${room.name}! ⛸️`, 'success');
        }
        state.activeGroupId = groupId;
        state.activeIsPublic = true;
        state.publicRooms[groupId].lastReadTs = Date.now();
        saveState(true);
        notifyUpdate();
        return { groupId };
    }

    /**
     * Create a private group.
     * The secret is ALWAYS random (fixes the same-password global-collision bug).
     * If a password is set, the invite link carries the secret nip44-encrypted
     * under a key derived from the password — link alone won't get anyone in.
     */
    async function createGroup(options = {}) {
        if (Object.keys(state.groups).length >= CONFIG.MAX_GROUPS) throw new Error(`Max ${CONFIG.MAX_GROUPS} private groups`);
        const name = (options.name || 'Skating Group').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
        if (SkateMod.checkLocal(name)) throw new Error('Group name contains inappropriate content');

        const secret = Crypto.randomHex(32);
        const groupId = Crypto.deriveGroupId(secret);
        const extra = { hasPassword: false, owner: state.myPublicKey };   // v3.47: who made it (only they can remove people)
        // v3.46: a public group is listed in New for anyone to find and join (no password: anyone means anyone)
        if (options.listed) { extra.listed = true; extra.listedBy = true; options.password = null; }

        if (options.password) {
            const pwKeyHex = await Crypto.sha256(options.password);
            extra.hasPassword = true;
            extra.inviteEnc = NostrTools.nip44.encrypt(secret, Crypto.groupKey(pwKeyHex));
        }

        state.groups[groupId] = makeGroup(groupId, name, secret, extra);
        publishToGroup(groupId, { type: 'chat', text: `${state.myName} created the group`, from: state.myName, system: true });
        state.activeGroupId = groupId;
        state.activeIsPublic = false;
        saveState(true);
        notifyUpdate();
        // v3.46: the public listing needs the guide tier of work (seconds on a phone): it goes out in the background
        const listing = extra.listed ? publishListing(groupId).catch(() => false) : null;
        return { groupId, invite: getInviteInfo(groupId), listing };
    }

    function joinBySecret(secret, name = null, extra = {}) {
        if (!/^[0-9a-f]{32,64}$/i.test(String(secret || ''))) throw new Error('Invalid invite');
        if (Object.keys(state.groups).length >= CONFIG.MAX_GROUPS) throw new Error(`Max ${CONFIG.MAX_GROUPS} private groups`);
        const groupId = Crypto.deriveGroupId(secret);
        if (!state.groups[groupId]) {
            const ex = { ...extra };
            if (!okPk(ex.owner)) delete ex.owner;                // v3.47: only a well-formed key
            state.groups[groupId] = makeGroup(groupId, name || 'Skating Group', secret, ex);
            if (subscribed) rekey();
            publishToGroup(groupId, { type: 'chat', text: `${state.myName} joined the group`, from: state.myName, system: true });
            Notify.toast('Joined the group! 🎉', 'success');
        }
        state.activeGroupId = groupId;
        state.activeIsPublic = false;
        saveState(true);
        notifyUpdate();
        return { groupId };
    }

    // ---- Invite links ----
    // open:      #i=<secret>.<b64name>
    // password:  #j=<groupId>.<b64(nip44enc(secret))>.<b64name>
    // legacy v2: #<hex-secret>  (still accepted, treated as open)
    function getInviteInfo(groupId) {
        const group = state.groups[groupId];
        if (!group) return null;
        const base = `${window.location.origin}${window.location.pathname}`;
        const o = okPk(group.owner) ? `.${group.owner}` : '';   // v3.47: who made it, so the one joining knows whose moves to follow
        if (group.hasPassword && group.inviteEnc) {
            return { url: `${base}#j=${group.id}.${b64u(group.inviteEnc)}.${b64u(group.name)}${o}`, hasPassword: true };
        }
        return { url: `${base}#i=${group.secret}.${b64u(group.name)}${o}`, hasPassword: false };
    }

    function parseInviteHash(rawHash) {
        const hash = (rawHash || '').replace(/^#/, '');
        if (!hash) return null;
        if (hash.startsWith('i=')) {
            const [secret, nameB64, owner] = hash.slice(2).split('.');
            if (!secret || !/^[0-9a-f]{32,64}$/i.test(secret)) return null;
            return { mode: 'open', secret: secret.toLowerCase(), name: nameB64 ? unb64u(nameB64) : null, owner: okPk(owner) };
        }
        if (hash.startsWith('j=')) {
            const [groupId, encB64, nameB64, owner] = hash.slice(2).split('.');
            const enc = encB64 ? unb64u(encB64) : null;
            if (!groupId || !enc) return null;
            return { mode: 'password', groupId, enc, name: nameB64 ? unb64u(nameB64) : null, owner: okPk(owner) };
        }
        if (hash.length >= 32 && /^[0-9a-f]+$/i.test(hash)) {
            // legacy v2 link: the whole hash is (or hashes to) the secret
            return { mode: 'legacy', raw: hash.toLowerCase(), name: null };
        }
        return null;
    }

    async function acceptInvite(invite, password = null) {
        if (invite.mode === 'open') {
            return joinBySecret(invite.secret, invite.name, okPk(invite.owner) ? { owner: invite.owner } : {});
        }
        if (invite.mode === 'legacy') {
            const secret = invite.raw.length === 64 ? invite.raw : await Crypto.sha256(invite.raw);
            return joinBySecret(secret, invite.name);
        }
        if (invite.mode === 'password') {
            if (!password) throw new Error('This group needs a password');
            const pwKeyHex = await Crypto.sha256(password);
            let secret = null;
            try { secret = NostrTools.nip44.decrypt(invite.enc, Crypto.groupKey(pwKeyHex)); } catch {}
            if (!secret || Crypto.deriveGroupId(secret) !== invite.groupId) throw new Error('Wrong password for this group');
            return joinBySecret(secret, invite.name, { hasPassword: true, inviteEnc: invite.enc, ...(okPk(invite.owner) ? { owner: invite.owner } : {}) });
        }
        throw new Error('Invalid invite link');
    }

    // ---------- v3.53: a group's link in a message shows as a card of that group ----------
    // The card has the group's name and a few counts: people, messages and the last sign of life in 30 days, and a bar
    // a day for two weeks. Whoever holds the link can open and read the group anyway, so they are counted from the group
    // itself, on this device: our relay is asked once for the whole shared mailbox, the very question every start asks
    // (it names no group, so the relay cannot tell which one is being looked at), and the boxes the link's key opens are
    // counted. Counts are all that is kept, in memory only: no words and no names from inside; nobody in it is told.
    const LOOK = { DAYS: 14, MAX: 20, PAGES: 3, BOXES: 1500 };
    const bareUrl = (u) => u.origin + u.pathname.replace(/index\.html$/, '');
    /** The links to groups of this app in some words: [{ url, inv }], each group once. */
    function groupLinks(text) {
        const src = String(text || ''), out = [];
        if (!src.includes('#')) return out;
        const here = [bareUrl(window.location)];
        try { here.push(bareUrl(new URL(window.SkateConfig.siteUrl))); } catch {}
        const seen = new Set();
        for (const m of src.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
            const url = m[0].replace(/[),.;:!?\]}]+$/, '');
            let u; try { u = new URL(url); } catch { continue; }
            if (!u.hash || !here.includes(bareUrl(u))) continue;
            const inv = parseInviteHash(u.hash);
            const key = inv && (inv.secret || inv.raw || inv.groupId);
            if (!inv || seen.has(key)) continue;
            seen.add(key); out.push({ url, inv });
        }
        return out;
    }
    const linkName = (inv) => asText(inv.name, 40).replace(/[\u0000-\u001f\u007f]/g, '').trim() || 'Skating Group';
    function swapLinks(text, to) {
        let out = String(text || '');
        for (const l of groupLinks(out)) out = out.split(l.url).join(to(l.inv));
        return out;
    }
    /** Words for a place too small for a card (the chat list, a quote, a notification): a group's name, not its address. */
    const plainWords = (text) => swapLinks(text, (inv) => `Group: ${SkateMod.clean(linkName(inv))}`);
    /**
     * What the word filters are shown: the name a link's card will show, never the link. In a public room the words go to
     * a third party, and a group's link holds its key (it went along with the rest until v3.53).
     */
    const wordsToCheck = (text) => swapLinks(text, linkName).trim() || 'group';

    const looks = new Map();          // gid → what the link's key opened so far
    let lookBoxes = null, lookRead = null, lookTried = 0;     // the mailbox as read for looks (boxes by id); new boxes join it
    /** One message of a looked-at group, counted. */
    function countIn(p, id, pk, ts, c) {
        if (!c || typeof c !== 'object' || ts < Date.now() - CONFIG.WINDOW_DAYS * 86400000) return;
        const end = expiryOf(c);
        if (end && end <= Date.now()) return;
        if (c.type === 'rename') {
            const name = SkateMod.clean(linkName({ name: c.name }));
            if (asText(c.name, 40).trim() && ts >= (p.name?.ts || 0)) p.name = { ts, text: name };
        } else if (c.type === 'delete') { if (typeof c.to === 'string') p.gone.add(`${c.to}|${pk}`); }
        else if (c.type === 'react') { if (c.move === 1) p.moves.add(pk); }
        else if (['chat', 'share', 'guide', 'poll'].includes(c.type)) {
            if (c.system && isAppLine(c)) {
                const was = p.lines.get(pk);
                if (!was || ts >= was.ts) p.lines.set(pk, { ts, out: / left the group$/.test(c.text) });
                if (/ created the group$/.test(c.text) && (!p.made || ts < p.made.ts)) p.made = { pk, ts };
            } else p.msgs.set(id, { pk, ts });
        }
    }
    /** Does this box open with a looked-at group's key? Then it is counted. */
    function lookInto(p, ev) {
        let hit = null;
        try { hit = SkateSeal.trial(ev, [p], null); } catch {}
        if (!hit) return false;
        const r = SkateSeal.unseal(hit.json, () => p.sealKey);
        const inIt = (tags) => Array.isArray(tags) && tags.some(t => t[0] === 'g' && t[1] === p.gid);
        if (!r || r.kind !== SkateSeal.KIND.GROUP || !inIt(r.tags)) return true;
        if (r.c.type === 'legacy') {                          // the sealed copy of an old message
            const o = r.c.ev;
            try {
                if (o && o.kind === CONFIG.KINDS.GROUP && inIt(o.tags) && NostrTools.verifyEvent(o)) countIn(p, o.id, o.pubkey, clampTs(o.created_at), JSON.parse(Crypto.decryptForGroup(o.content, p.secret)));
            } catch {}
        } else countIn(p, r.id, r.pubkey, clampTs(r.created_at) + msOf(r.c), r.c);
        return true;
    }
    /** A box that opened with none of my keys: it may be of a group whose card is on show. */
    function lookLive(ev) {
        if (!lookBoxes || lookBoxes.has(ev.id)) return;
        lookBoxes.set(ev.id, ev);
        if (lookBoxes.size > LOOK.BOXES * 2) lookBoxes.delete(lookBoxes.keys().next().value);
        for (const p of looks.values()) if (lookInto(p, ev)) { p.rev++; notifyUpdate(); break; }
    }
    async function readMailbox() {
        const got = new Map(), since = nowS() - (CONFIG.WINDOW_DAYS + 2) * 86400;   // (a box's own time is blurred by up to two days)
        let until = 0;
        for (let page = 0; page < LOOK.PAGES; page++) {
            let low = Infinity;
            const before = got.size;
            const r = await SkateNostr.subOnce([{ kinds: [SkateSeal.KIND.WRAP], '#p': [SkateSeal.MAILBOX], since, ...(until ? { until } : {}), limit: 500 }],
                (ev) => { got.set(ev.id, ev); if (ev.created_at < low) low = ev.created_at; }, 10000, { only: [SkateNostr.OWN], fresh: true, detail: true });
            if (!r.eose && !got.size) throw new Error('no answer');
            if (r.n < 450 || got.size === before) break;
            until = low;
        }
        return got;
    }
    async function countAll(p) {
        let t = performance.now();
        for (const ev of lookBoxes.values()) {
            lookInto(p, ev);
            if (performance.now() - t > 10) { await new Promise(r => setTimeout(r)); t = performance.now(); }   // (never a long stall: the thread stays alive)
        }
        p.ready = true; p.busy = false; p.rev++;
        notifyUpdate();
    }
    function wantLook(p) {
        if (p.ready || p.busy) return;
        if (lookBoxes) { p.busy = true; countAll(p).catch(() => { p.busy = false; }); return; }
        if (lookRead || !subscribed || !SkateNostr.isOpen(SkateNostr.OWN) || Date.now() - lookTried < 30000) return;
        lookTried = Date.now();
        lookRead = readMailbox().then(b => { lookBoxes = b; }).catch(() => {}).finally(() => { lookRead = null; notifyUpdate(); });
    }
    /** People, messages, the last one's time and a count a day, from messages ({ pk, ts }) and who came and went. */
    function tally(msgs, lines) {
        const midnight = new Date(); midnight.setHours(24, 0, 0, 0);
        const days = new Array(LOOK.DAYS).fill(0), people = new Map();
        let last = 0;
        for (const m of msgs) {
            people.set(m.pk, Math.max(people.get(m.pk) || 0, m.ts));
            if (m.ts > last) last = m.ts;
            const ago = Math.floor((midnight - m.ts) / 86400000);
            if (ago >= 0 && ago < LOOK.DAYS) days[LOOK.DAYS - 1 - ago]++;
        }
        for (const [pk, l] of lines) {
            if (l.out && l.ts >= (people.get(pk) || 0)) people.delete(pk);
            else if (!l.out && !people.has(pk)) people.set(pk, l.ts);
        }
        return { people: people.size, messages: msgs.length, last, days };
    }
    /** The same counts for a group or room I am in, from its thread here. */
    function tallyHere(g) {
        const from = Date.now() - CONFIG.WINDOW_DAYS * 86400000, msgs = [], lines = new Map();
        for (let i = afterTs(g.messages, from); i < g.messages.length; i++) {
            const m = g.messages[i], pk = m.mine ? state.myPublicKey : m.fromPubkey;
            if (!okPk(pk) || m.deleted) continue;
            if (!m.system) { if (m.type !== 'image') msgs.push({ pk, ts: m.ts }); }
            else if (/ (created|joined|left) the group$/.test(m.text || '')) lines.set(pk, { ts: m.ts, out: / left the group$/.test(m.text) });
        }
        return tally(msgs, lines);
    }
    /**
     * What a group's card shows: { gid, name, joined (its id here, if I am in it), room (one of the default rooms: its key),
     * locked (its link needs a password), ready, moved (the link is out of date), people, messages, last, days }, or null
     * for a link that leads nowhere. Counts of a group I am not in come a moment later (an update says so).
     */
    function lookAt(inv) {
        const secret = inv?.mode === 'open' ? inv.secret : inv?.mode === 'legacy' ? inv.raw : null;
        const gid = secret && /^[0-9a-f]{64}$/.test(secret) ? Crypto.deriveGroupId(secret) : inv?.mode === 'password' && /^[0-9a-f]{12}$/.test(inv.groupId) ? inv.groupId : null;
        if (!gid) return null;
        const out = { gid, name: SkateMod.clean(linkName(inv)), joined: null, room: null, locked: inv.mode === 'password', ready: false, moved: false, people: 0, messages: 0, last: 0, days: [] };
        const key = secret && Object.keys(state.publicRoomSecrets || {}).find(k => state.publicRoomSecrets[k] === secret);
        if (key && PUBLIC_ROOMS[key]) { out.room = key; out.name = PUBLIC_ROOMS[key].name; }
        const mine = getGroupOrRoom(gid) || state.groups[(state.movedGroups || {})[gid]];
        if (mine) return Object.assign(out, tallyHere(mine), { name: mine.name || out.name, joined: mine.id, ready: true, locked: false });
        if (out.locked) return out;                           // (its key is not in the link: nothing to count)
        let p = looks.get(gid);
        if (!p) {
            if (looks.size >= LOOK.MAX) return out;           // (a wall of links costs nobody more than this)
            const sealKey = Crypto.groupKey(secret);
            p = { gid, secret, sealKey, wrapKey: SkateSeal.groupWrapKey(sealKey), msgs: new Map(), lines: new Map(), gone: new Set(), moves: new Set(), name: null, made: null, ready: false, busy: false, rev: 0 };
            looks.set(gid, p);
        }
        wantLook(p);
        if (!p.ready) return out;
        const today = new Date().toDateString();
        if (!p.memo || p.memo.rev !== p.rev || p.memo.today !== today) p.memo = { rev: p.rev, today, sum: tally([...p.msgs].filter(([id, m]) => !p.gone.has(`${id}|${m.pk}`)).map(([, m]) => m), p.lines) };
        const maker = okPk(inv.owner) || p.made?.pk;          // only the one who made it can move it (see onMove)
        return Object.assign(out, p.memo.sum, { name: out.room ? out.name : p.name?.text || out.name, ready: true, moved: !!maker && p.moves.has(maker) });
    }

    async function renameGroup(groupId, newName) {
        const group = state.groups[groupId];
        if (!group) throw new Error('Only private groups can be renamed');
        if (group.closed) throw new Error('This group is closed');
        const name = (newName || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
        if (!name) throw new Error('Give the group a name');
        if (SkateMod.checkLocal(name)) throw new Error('That name won\'t fly here');
        group.name = name;
        group.renamedAt = Date.now();
        saveState(true);
        notifyUpdate();
        const { ok } = await publishToGroup(groupId, { type: 'rename', name, from: state.myName });
        if (!ok) Notify.toast('Renamed on this device. The relays did not confirm, so others may not see it yet.', 'info', 3500);
        if (group.listed && group.listedBy) publishListing(groupId).catch(() => {});   // v3.46: the directory shows the new name
        return ok;
    }

    function leaveGroup(groupId) {
        const isPublic = !!state.publicRooms[groupId];
        const group = isPublic ? state.publicRooms[groupId] : state.groups[groupId];
        if (!group) return;
        if (!isPublic && !group.closed) publishToGroup(groupId, { type: 'chat', text: `${state.myName} left the group`, from: state.myName, system: true });
        if (isPublic) delete state.publicRooms[groupId];
        else delete state.groups[groupId];
        if (state.activeGroupId === groupId) {
            state.activeGroupId = null;
            state.activeIsPublic = false;
        }
        saveState(true);
        notifyUpdate();
    }

    function switchGroup(groupId) {
        const group = getGroupOrRoom(groupId);
        if (!group) return;
        state.activeGroupId = groupId;
        state.activeIsPublic = !!state.publicRooms[groupId];
        state.activeDmRecipient = null;
        group.lastReadTs = Date.now();
        saveState();
        notifyUpdate();
    }

    function clearHistory(kind, id) {
        if (kind === 'dm') {
            const t = state.dmThreads[id];
            if (t) { t.messages = []; t.lastReadTs = Date.now(); }
        } else {
            const g = getGroupOrRoom(id);
            if (g) {
                if (state.groups[id] && !okPk(g.owner)) { const o = ownerOf(g); if (o) g.owner = o; }   // v3.51: the "created the group" line goes with the rest
                g.messages = []; g.lastReadTs = Date.now();
            }
        }
        markGone(goneKey(kind === 'dm' ? 'dm' : 'group', id));
        saveState(true);
        notifyUpdate();
    }

    function deleteDmThread(pubkey) {
        delete state.dmThreads[pubkey];
        markGone(goneKey('dm', pubkey)); markGone(goneKey('x', pubkey));
        if (state.activeDmRecipient === pubkey) state.activeDmRecipient = null;
        saveState(true);
        notifyUpdate();
    }

    // ========== DM SURFACE ==========
    function startDm(pubkey, name = null, { accept = true } = {}) {
        if (!/^[0-9a-f]{64}$/i.test(pubkey || '') || pubkey === state.myPublicKey) return false;
        if (!state.dmThreads[pubkey]) {
            state.dmThreads[pubkey] = { name: name || lookupName(pubkey) || 'Skater', messages: [], lastReadTs: 0, accepted: true };
        } else if (name) {
            state.dmThreads[pubkey].name = name;
        }
        // v3.46: starting a DM yourself accepts it; opening one from Pending to read it does not
        if (accept && isRequest(state.dmThreads[pubkey])) { state.dmThreads[pubkey].accepted = true; delete state.dmThreads[pubkey].request; }
        state.dmThreads[pubkey].lastReadTs = Date.now();
        state.activeDmRecipient = pubkey;
        saveState();
        notifyUpdate();
        return true;
    }

    function closeDm() { state.activeDmRecipient = null; notifyUpdate(); }

    function openConversation(kind, id) {
        return kind === 'dm' ? startDm(id, null, { accept: false }) : (switchGroup(id), true);
    }

    // ========== READ SURFACE ==========
    // v3.51: only what came after the read mark is counted: a binary search finds where that starts
    function countSince(list, ts, ok) {
        let n = 0;
        for (let i = afterTs(list, ts || 0); i < list.length; i++) if (ok(list[i])) n++;
        return n;
    }
    function unreadOfGroup(g) {
        return countSince(g.messages, g.lastReadTs, m => !m.mine && !m.system && !m.deleted && !Mutes.has(m.fromPubkey));
    }
    function mentionsOfGroup(g) {
        return countSince(g.messages, g.lastReadTs, m => m.mention && !m.mine && !m.deleted && !Mutes.has(m.fromPubkey));
    }
    function unreadOfThread(t, pubkey) {
        if (Mutes.has(pubkey)) return 0;
        return countSince(t.messages, t.lastReadTs, m => !m.mine && !m.deleted);
    }

    function previewOf(messages) {
        for (let i = messages.length - 1; i >= 0; i--) {
            const m = messages[i];
            if (m.system || Mutes.has(m.fromPubkey)) continue;
            const who = m.mine ? 'You: ' : '';
            if (m.deleted) return `${who}message deleted`;
            if (m.type === 'image') return `${who}📷 photo`;
            if (m.type === 'share') return `${who}📤 shared a program`;
            if (m.type === 'guide') return `${who}📖 shared a guide`;
            if (m.type === 'poll' && m.data?.q) return `${who}Poll: ${m.data.q}`.slice(0, 60);
            return who + plainWords(m.text).slice(0, 48);
        }
        return null;
    }

    /** Unified conversation list: joined rooms + private groups + DM threads. */
    function getConversations() {
        const out = [];
        for (const g of Object.values(state.publicRooms)) {
            out.push({
                kind: 'group', isPublic: true, id: g.id, name: g.name, emoji: g.emoji || '🌐',
                unread: unreadOfGroup(g), mentions: mentionsOfGroup(g), lastTs: g.messages.length ? g.messages[g.messages.length - 1].ts : (g.createdAt || 0),
                preview: previewOf(g.messages) || 'Public room'
            });
        }
        for (const g of Object.values(state.groups)) {
            out.push({
                kind: 'group', isPublic: false, listed: !!g.listed, id: g.id, name: g.name, emoji: g.listed ? '🌐' : (g.hasPassword ? '🔐' : '🔒'),
                unread: unreadOfGroup(g), mentions: mentionsOfGroup(g), lastTs: g.messages.length ? g.messages[g.messages.length - 1].ts : (g.createdAt || 0),
                preview: previewOf(g.messages) || 'Invite friends to start chatting',
                hasPassword: !!g.hasPassword
            });
        }
        for (const [pubkey, t] of Object.entries(state.dmThreads)) {
            if (isRequest(t)) continue;                 // v3.46: waits in Pending
            out.push({
                kind: 'dm', id: pubkey, name: t.name || 'Skater', emoji: null,
                unread: unreadOfThread(t, pubkey), lastTs: t.messages.length ? t.messages[t.messages.length - 1].ts : 0,
                preview: previewOf(t.messages) || 'No messages yet', muted: Mutes.has(pubkey)
            });
        }
        return out.sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));
    }

    // ========== v3.43: COPY-OVER (old messages → sealed) ==========
    /**
     * Once per chat key on each device, while old-style events are still read:
     *   1. read every old chat event on our own relay (the question names nobody);
     *   2. for each old DM this key sent or received, and each old group post it
     *      wrote, send a sealed copy: the original signed event travels inside,
     *      so it keeps its id, its time and its signature. A DM I sent goes to
     *      them and to me; one I received, to me only. Photos (too big to travel
     *      as they were) are put back together and re-sent in sealed parts.
     *      Messages this device holds whose old events are gone get my own
     *      sealed record of them;
     *   3. check each copy is on our relay before counting it done;
     *   4. MIGRATE_DELAY after the first confirmed copy, and only for copies
     *      confirmed again then, ask the relays to delete the old events this
     *      key wrote (NIP-09, as an unsend always did). Nothing is deleted
     *      before its sealed copy exists, and nothing someone else wrote.
     */
    let migrating = false;
    async function maybeMigrate() {
        if (migrating || !booted || !legacyOpen() || !state.mySecretKey) return;
        if (!SkateNostr.isOpen(SkateNostr.OWN)) return;          // works from, and checks against, our own relay
        try {
            const lock = Number(localStorage.getItem(CONFIG.MIGRATE_LOCK) || 0);
            if (Date.now() - lock < 120000) return;               // another tab is at it
            localStorage.setItem(CONFIG.MIGRATE_LOCK, String(Date.now()));
        } catch {}
        migrating = true;
        const me = state.myPublicKey;
        try {
            const mig = state.migration[me] || (state.migration[me] = { done: [], deleted: [], wraps: {}, firstAt: 0, fetched: 0 });
            mig.wraps ||= {};
            if (!mig.fetched) {
                if (!(await fetchLegacy())) return;
                mig.fetched = Date.now();
                saveState();
            }
            if (state.myPublicKey !== me) return;
            await drained();                                   // every box read so far has been tried (copies made elsewhere count)
            const done = new Set(mig.done || []);
            const jobs = planCopies(done);
            if (jobs.length) {
                const confirmed = await runCopies(jobs, mig);
                confirmed.forEach(id => done.add(id));
                mig.done = [...done].slice(-5000);
                if (confirmed.length && !mig.firstAt) mig.firstAt = Date.now();
                saveState();
            }
            if (mig.firstAt && Date.now() - mig.firstAt > CONFIG.MIGRATE_DELAY && state.myPublicKey === me) await deleteOld(mig, done);
            saveState();
        } finally {
            migrating = false;
            try { localStorage.removeItem(CONFIG.MIGRATE_LOCK); } catch {}
        }
    }

    /** Every old-style chat event on our relay, from the start (newest first, paged), handled like live ones. false: the relay did not answer. */
    async function fetchLegacy() {
        let until = nowS() + 900;
        for (let page = 0; page < 40; page++) {
            let oldest = until;
            const r = await SkateNostr.subOnce([{ kinds: [CONFIG.KINDS.DM, CONFIG.KINDS.GROUP], until, limit: 500 }],
                (ev) => { if (ev.created_at < oldest) oldest = ev.created_at; handleIncoming(ev); }, 15000, { only: [SkateNostr.OWN], fresh: true, detail: true });
            if (!r.eose) return false;
            if (r.n < 450 || oldest >= until) return true;
            until = oldest;
        }
        return true;
    }

    const strip = (ev) => ({ id: ev.id, pubkey: ev.pubkey, created_at: ev.created_at, kind: ev.kind, tags: ev.tags, content: ev.content, sig: ev.sig });
    function peerOf(ev) {
        const p = (ev.tags || []).find(t => t[0] === 'p')?.[1];
        const me = state.myPublicKey;
        if (ev.pubkey === me) return /^[0-9a-f]{64}$/.test(p || '') && p !== me ? p : null;
        return p === me ? ev.pubkey : null;
    }
    function archived(m) {
        const out = { id: m.id, mine: !!m.mine, ts: m.ts, type: m.type };
        if (m.deleted) out.deleted = true;
        else {
            if (m.text) out.text = String(m.text).slice(0, 2000);
            if (m.data && m.type !== 'image') out.data = m.data;
            if (m.replyTo) out.replyTo = m.replyTo;
            if (m.reacts) out.reacts = m.reacts;
        }
        if (m.attachId) out.attachId = m.attachId;
        return out;
    }
    /** An old photo as sealed parts plus its announcement, keeping its message id (mid); mine → to them and me, theirs → my own copy (as). */
    function photoPacks(peer, mine, id, mime, b64, at, mid) {
        const CH = SkateSeal.PART, of = Math.ceil(b64.length / CH);
        if (!of || of > SkateSeal.MAX_PARTS) return [];
        const me = state.myPublicKey, sk = state.mySecretKey;
        const label = `photo|${id}`;
        const packs = [];
        for (let part = 0; part < of; part++) {
            const payload = { type: 'attach', id, part, of, mime, data: b64.slice(part * CH, (part + 1) * CH), mid };
            if (!mine) payload.as = peer;
            packs.push(SkateSeal.dm(sk, me, peer, payload, { p: SkateSeal.BULK, label, at, selfOnly: !mine }));
        }
        const ann = { type: 'image', id, mid, of, mime };
        if (!mine) ann.as = peer;
        packs.push(SkateSeal.dm(sk, me, peer, ann, { label, at, selfOnly: !mine }));
        return packs;
    }

    /**
     * The sealed copies still to make. → [{ ids: [what it covers: old ids / photo key], build: () => [packs] }]
     */
    function planCopies(done) {
        const me = state.myPublicKey, sk = state.mySecretKey;
        const jobs = [];
        const covered = new Set();
        const skip = (id) => done.has(id) || state.carried.has(id);
        const photos = new Map();
        for (const ev of state.legacySeen.values()) {
            if (ev.kind === CONFIG.KINDS.DM) {
                const peer = peerOf(ev);
                if (!peer) continue;
                const mine = ev.pubkey === me;
                if (!mine && dmsOff() && !devInbox()) continue;              // not shown on this device: not copied either
                const plain = Crypto.decryptDm(ev.content, sk, peer);
                let c = null;
                try { c = plain && JSON.parse(plain); } catch {}
                if (!c || typeof c !== 'object') continue;
                if (c.type === 'attach') {
                    if (typeof c.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(c.id) || !(c.of >= 1 && c.of <= SkateSeal.MAX_PARTS) || !(c.part >= 0 && c.part < c.of) || typeof c.data !== 'string' || !/^image\/(jpeg|png|webp)$/.test(c.mime || '')) continue;
                    const k = `${peer}|${c.id}`;
                    const ph = photos.get(k) || { peer, id: c.id, mine, of: c.of, mime: c.mime, parts: {}, ids: [], at: 0, last: null };
                    if (ph.of !== c.of || ph.mine !== mine) continue;
                    ph.parts[c.part] = c.data;
                    ph.ids.push(ev.id);
                    if (c.part === c.of - 1) ph.last = ev.id;
                    ph.at = Math.max(ph.at, ev.created_at);
                    photos.set(k, ph);
                    continue;
                }
                covered.add(ev.id);
                if (skip(ev.id)) continue;
                const carrier = { type: 'legacy', ev: strip(ev) };
                jobs.push({ ids: [ev.id], own: mine ? [ev.id] : [], build: () => [SkateSeal.dm(sk, me, peer, carrier, { selfOnly: !mine, at: ev.created_at })] });
            } else if (ev.kind === CONFIG.KINDS.GROUP) {
                if (ev.pubkey !== me) continue;                              // each author copies their own posts
                const gid = (ev.tags || []).find(t => t[0] === 'g')?.[1];
                const g = gid && getGroupOrRoom(gid);
                if (!g || !Crypto.decryptForGroup(ev.content, g.secret)) continue;
                covered.add(ev.id);
                if (skip(ev.id)) continue;
                const carrier = { type: 'legacy', ev: strip(ev) };
                jobs.push({ ids: [ev.id], own: [ev.id], build: () => [SkateSeal.group(sk, me, gid, Crypto.groupKey(g.secret), carrier, { at: ev.created_at })] });
            }
        }
        for (const ph of photos.values()) {
            if (Object.keys(ph.parts).length < ph.of) continue;                // incomplete on our relay: the device's own copy (below) covers it
            ph.ids.forEach(id => covered.add(id));
            const pkey = `photo|${ph.peer}|${ph.id}`;
            if (skip(pkey)) continue;
            const b64 = Array.from({ length: ph.of }, (_, i) => ph.parts[i]).join('');
            // the id this photo has on the devices that hold it: the one already filed under its attach id, else its last part's
            const known = state.dmThreads[ph.peer]?.messages?.find(m => m.attachId === ph.id)?.id;
            const mid = /^[0-9a-f]{64}$/.test(known || '') ? known : ph.last;
            jobs.push({ ids: [...ph.ids, pkey], own: ph.mine ? [...ph.ids] : [], build: () => photoPacks(ph.peer, ph.mine, ph.id, ph.mime, b64, ph.at, mid) });
        }
        // what only this device still holds
        for (const [peer, t] of Object.entries(state.dmThreads)) {
            if (!/^[0-9a-f]{64}$/.test(peer) || peer === me) continue;
            for (const m of t.messages || []) {
                if (m.localId || m.sealed || m.system || !/^[0-9a-f]{64}$/.test(m.id || '') || covered.has(m.id) || skip(m.id)) continue;
                if (m.type === 'image' && m.attachId) {
                    const pkey = `photo|${peer}|${m.attachId}`;
                    if (skip(pkey)) continue;
                    const px = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(m.data?.src || '');
                    if (px && !m.deleted) {
                        jobs.push({ ids: [m.id, pkey], own: m.mine ? [m.id] : [], build: () => photoPacks(peer, !!m.mine, m.attachId, px[1], px[2], Math.floor(m.ts / 1000), m.id) });
                        continue;
                    }
                }
                const rec = { type: 'archive', name: t.name || 'Skater', fromName: state.myName, m: archived(m) };
                jobs.push({ ids: [m.id], own: m.mine ? [m.id] : [], build: () => [SkateSeal.dm(sk, me, peer, rec, { selfOnly: !m.mine, at: Math.floor(m.ts / 1000) })] });
            }
        }
        return jobs;
    }

    /** Send the copies, a few per second; confirm on our relay; → the ids now safely copied. */
    async function runCopies(jobs, mig) {
        const me = state.myPublicKey;
        const confirmed = [];
        for (let i = 0; i < jobs.length; i += 10) {
            const sent = [];
            for (const job of jobs.slice(i, i + 10)) {
                if (!booted || state.myPublicKey !== me) return confirmed;
                let packs;
                try { packs = job.build(); } catch (e) { console.warn('[SkateChat] copy skipped:', e?.message || e); continue; }
                const boxes = [];
                let ok = packs.length > 0;
                for (const pack of packs) {
                    const r = await sendPack(pack);
                    ok = ok && r.ok;
                    r.w.ids.forEach(([, id]) => boxes.push(id));
                    await sleep(150);
                }
                if (ok) sent.push({ job, boxes });
            }
            const have = await onOwnRelay(sent.flatMap(x => x.boxes));
            for (const x of sent) {
                if (!x.boxes.every(id => have.has(id))) continue;
                confirmed.push(...x.job.ids);
                x.job.ids.forEach(id => { state.carried.add(id); mig.wraps[id] = x.boxes.slice(0, 60); });
                // the old events this key wrote (their deletion comes later, maybe after a restart that no longer holds them)
                if (x.job.own.length) mig.own = [...new Set([...(mig.own || []), ...x.job.own])].slice(-5000);
            }
            saveState();
        }
        return confirmed;
    }
    /** Which of these event ids our own relay holds right now. */
    async function onOwnRelay(ids) {
        const have = new Set();
        for (let i = 0; i < ids.length; i += 200) {
            const chunk = ids.slice(i, i + 200);
            if (chunk.length) await SkateNostr.subOnce([{ ids: chunk }], (ev) => have.add(ev.id), 10000, { only: [SkateNostr.OWN], fresh: true });
        }
        return have;
    }

    /** Delete the old events this key wrote, once their sealed copies are confirmed (again) on our relay. */
    async function deleteOld(mig, done) {
        const me = state.myPublicKey;
        const asked = new Set(mig.deleted || []);
        const mineOld = new Set(mig.own || []);
        for (const ev of state.legacySeen.values()) if (ev.pubkey === me && (ev.kind === CONFIG.KINDS.DM || ev.kind === CONFIG.KINDS.GROUP)) mineOld.add(ev.id);
        for (const t of Object.values(state.dmThreads)) for (const m of t.messages || []) if (m.mine && !m.sealed && !m.localId && /^[0-9a-f]{64}$/.test(m.id || '')) mineOld.add(m.id);
        for (const g of [...Object.values(state.groups), ...Object.values(state.publicRooms)]) for (const m of g.messages || []) if (m.mine && !m.sealed && !m.system && !m.localId && /^[0-9a-f]{64}$/.test(m.id || '')) mineOld.add(m.id);
        let ids = [...mineOld].filter(id => done.has(id) && !asked.has(id));
        if (!ids.length) return;
        // the second check: every box of those copies is still on our relay
        const boxes = [...new Set(ids.flatMap(id => mig.wraps[id] || []))];
        const have = await onOwnRelay(boxes);
        const lost = new Set(ids.filter(id => !(mig.wraps[id] || []).length || !(mig.wraps[id] || []).every(b => have.has(b))));
        if (lost.size) {
            // a copy went missing: copy it again on a later start, and keep its original for now
            mig.done = (mig.done || []).filter(id => !lost.has(id));
            lost.forEach(id => { state.carried.delete(id); delete mig.wraps[id]; });
            ids = ids.filter(id => !lost.has(id));
        }
        for (let i = 0; i < ids.length; i += 50) {
            const chunk = ids.slice(i, i + 50);
            const r = await signAndSend({ kind: 5, content: '', tags: chunk.map(id => ['e', id]), created_at: nowS() }, SkateMod.POW.chat);
            if (r.ok) chunk.forEach(id => asked.add(id));
            // and to the relays the app used before (v3.44: Damus), which may hold copies of the same old events
            try { await SkateNostr.publishOnce(SkateNostr.CLEANUP, r.event); } catch {}
            await sleep(300);
        }
        mig.deleted = [...asked].slice(-5000);
    }

    // ========== PUBLIC SURFACE ==========
    let booted = false, pagehideHooked = false, storageHooked = false, bootTs = 0, subscribed = false, purgeTimer = null;

    /**
     * v3.8: two tabs of the site each hold the whole chat state and both
     * save it; without merging, the last writer silently dropped whatever
     * the other tab had received. Messages are unioned by id, read markers
     * take the latest, a group left in the other tab is left here too.
     */
    function mergeFromOtherTab(json) {
        let p;
        try { p = JSON.parse(json); } catch { return; }
        if (!p || typeof p !== 'object') return;
        if (p.threadsOwner && state.threadsOwner && p.threadsOwner !== state.threadsOwner) return;   // a different key's threads
        let resub = false;
        const mergeMsgs = (mine, theirs) => {
            (Array.isArray(theirs) ? theirs : []).forEach(m => {
                if (!m || typeof m.id !== 'string' || m.localId || msgById(mine, m.id)) return;
                const echo = m.mine ? echoNear(mine, m.ts || 0, x => x.text === m.text) : null;   // v3.51: sent from that tab: my copy of it here is done too
                if (echo) removeMsg(mine, echo);
                insertByTs(mine, m);
            });
            trimTo(mine, CONFIG.MAX_IN_MEMORY);
        };
        const mergeGroups = (local, theirs) => {
            for (const [id, g] of Object.entries(theirs || {})) {
                if (!local[id]) {
                    if ((state.movedGroups || {})[id]) continue;                                 // v3.47: moved on here already
                    local[id] = migrateGroupShape(g); ordered(local[id].messages); resub = true; continue;   // joined there: its boxes may open here now
                }
                const mine = local[id];
                if (g.closed && !mine.closed) { mine.closed = g.closed; mine.closedBy = g.closedBy; resub = true; }   // v3.47
                if (okPk(g.owner) && !mine.owner) mine.owner = g.owner;
                if ((g.pinAt || 0) > (mine.pinAt || 0)) { mine.pin = g.pin || null; mine.pinAt = g.pinAt; }   // v3.48
                mergeMsgs(mine.messages, g.messages);
                mine.lastReadTs = Math.max(mine.lastReadTs || 0, g.lastReadTs || 0);
                if ((g.renamedAt || 0) > (mine.renamedAt || 0)) { mine.name = g.name; mine.renamedAt = g.renamedAt; }
                if ((g.ttlAt || 0) > (mine.ttlAt || 0)) { mine.ttl = g.ttl || 0; mine.ttlAt = g.ttlAt; }   // v3.46
                for (const [pk, m] of Object.entries(g.roster || {})) {
                    if (!m || typeof m !== 'object') continue;
                    const r = mine.roster[pk] || { name: m.name || 'Skater', last: 0 };
                    if (m.name && (m.nameAt || 0) > (r.nameAt || 0)) { r.name = m.name; r.nameAt = m.nameAt; }   // v3.51: the newest name wins, as trackMember keeps it
                    r.last = Math.max(r.last || 0, m.last || 0);
                    mine.roster[pk] = r;
                }
            }
            for (const id of Object.keys(local)) {
                const stale = local[id].movedFrom && (theirs || {})[local[id].movedFrom];          // v3.47: that tab has not seen the move yet
                if (!(theirs || {})[id] && !stale && !local[id].messages.some(m => m.localId)) delete local[id];   // left elsewhere
            }
        };
        mergeGroups(state.groups, p.groups);
        mergeGroups(state.publicRooms, p.publicRooms);
        for (const [pk, t] of Object.entries(p.dmThreads || {})) {
            if (!state.dmThreads[pk]) { state.dmThreads[pk] = t; ordered(t && t.messages); continue; }
            const mine = state.dmThreads[pk];
            mergeMsgs(mine.messages, t.messages);
            mine.lastReadTs = Math.max(mine.lastReadTs || 0, t.lastReadTs || 0);
            if (t.name && (t.nameAt || 0) >= (mine.nameAt || 0)) { mine.name = t.name; mine.nameAt = t.nameAt || 0; }
            if (t.accepted) { mine.accepted = true; delete mine.request; }                    // v3.46
            if ((t.ttlAt || 0) > (mine.ttlAt || 0)) { mine.ttl = t.ttl || 0; mine.ttlAt = t.ttlAt; }
            if ((t.pinAt || 0) > (mine.pinAt || 0)) { mine.pin = t.pin || null; mine.pinAt = t.pinAt; }   // v3.48
        }
        state.publicRoomSecrets = { ...(p.publicRoomSecrets || {}), ...state.publicRoomSecrets };
        state.seededRooms = state.seededRooms || !!p.seededRooms;
        // v3.46: invites decided in the other tab are decided here too; new ones there arrive here as well
        if (p.invites && p.invites.owner === state.invitesOwner && p.invites.items && typeof p.invites.items === 'object') state.invites = { ...p.invites.items };
        // v3.51: what was cleared, deleted or declined in either tab is gone in both
        if (p.gone && typeof p.gone === 'object') for (const [k, ts] of Object.entries(p.gone)) if (Number.isFinite(Number(ts)) && Number(ts) > goneAt(k)) (state.gone ||= {})[k] = Number(ts);
        applyGone();
        if (Array.isArray(p.hiddenListings)) state.hiddenListings = [...new Set([...state.hiddenListings, ...p.hiddenListings])].slice(-200);
        if (p.movedGroups && typeof p.movedGroups === 'object') state.movedGroups = { ...p.movedGroups, ...(state.movedGroups || {}) };   // v3.47
        if (p.notif && typeof p.notif === 'object') {         // v3.48: the newer setting of each conversation
            const mine = state.notif || {};
            for (const [k, v] of Object.entries(p.notif)) if (!mine[k] || (v?.at || 0) > (mine[k].at || 0)) mine[k] = v;
            for (const k of Object.keys(mine)) if (!p.notif[k] && (mine[k].at || 0) < Date.now() - 5000) delete mine[k];
            state.notif = mine;
        }
        // v3.43: the copy-over's progress, whichever tab made it
        for (const [pk, m] of Object.entries(p.migration || {})) {
            const mine = state.migration[pk];
            if (!mine) { state.migration[pk] = m; continue; }
            mine.done = [...new Set([...(mine.done || []), ...(m.done || [])])].slice(-5000);
            mine.deleted = [...new Set([...(mine.deleted || []), ...(m.deleted || [])])].slice(-5000);
            mine.wraps = { ...(m.wraps || {}), ...(mine.wraps || {}) };
            mine.own = [...new Set([...(mine.own || []), ...(m.own || [])])].slice(-5000);
            if (m.firstAt && (!mine.firstAt || m.firstAt < mine.firstAt)) mine.firstAt = m.firstAt;
            if (m.fetched && !mine.fetched) mine.fetched = m.fetched;
        }
        if (state.activeGroupId && !getGroupOrRoom(state.activeGroupId)) { state.activeGroupId = null; state.activeIsPublic = false; }
        if (resub) rekey();
        notifyUpdate();
    }

    /** Messages that never reached a relay (offline, timeout) go out again by themselves, newest last, within a day. */
    let resending = false;
    async function resendUnsent() {
        if (resending || !booted) return;
        resending = true;
        try {
            const cutoff = Date.now() - 86400000;
            const jobs = [];
            allGroupIds().forEach(id => (getGroupOrRoom(id)?.messages || []).forEach(m => { if (m.localId && m.payload && m.status === 'failed' && m.ts > cutoff) jobs.push(['group', id, m.localId]); }));
            Object.entries(state.dmThreads).forEach(([pk, t]) => t.messages.forEach(m => { if (m.localId && m.payload && m.status === 'failed' && m.ts > cutoff) jobs.push(['dm', pk, m.localId]); }));
            for (const [kind, id, localId] of jobs.slice(0, 20)) {
                await retryMessage(kind, id, localId);
                await new Promise(r => setTimeout(r, 150));
            }
        } finally { resending = false; }
    }
    async function init() {
        if (typeof NostrTools === 'undefined') { console.error('[SkateChat] NostrTools not loaded'); return; }
        if (typeof SkateSeal === 'undefined') { console.error('[SkateChat] sealed.js not loaded'); return; }
        if (booted) return;
        booted = true;
        bootTs = Date.now();
        loadState();
        initIdentity();
        adoptThreads();
        Favorites.load();
        Mutes.load();

        for (const [key, room] of Object.entries(PUBLIC_ROOMS)) {
            if (!state.publicRoomSecrets[key]) state.publicRoomSecrets[key] = await Crypto.sha256(room.passphrase);
        }

        await seedDefaultRooms();
        // rooms carried over by a backup import (v3.9)
        for (const key of state.pendingRooms || []) { try { await joinPublicRoom(key, { quiet: true }); } catch {} }
        state.pendingRooms = [];

        let wasOnline = false;
        SkateNostr.onStatus(({ connected }) => {
            const online = connected > 0;
            [...Object.values(state.groups), ...Object.values(state.publicRooms)].forEach(g => { g.connected = online; });
            // relays back: push what could not be sent while they were gone
            if (online && !wasOnline) setTimeout(resendUnsent, 800);
            wasOnline = online;
            notifyUpdate();
        });
        if (!storageHooked) {
            storageHooked = true;
            // another tab of this site saved: fold its messages in (never overwrite them later)
            window.addEventListener('storage', (e) => { if (e.key === CONFIG.STORAGE_KEY && e.newValue && booted) mergeFromOtherTab(e.newValue); });
        }
        SkateNostr.start();

        resubscribe();
        subscribed = true;
        purgeExpired();
        if (!purgeTimer) purgeTimer = setInterval(() => { if (booted) { purgeExpired(); echoMoves(); } }, 30000);

        if (!pagehideHooked) {
            pagehideHooked = true;
            // Back from the background: sockets may be dead-but-open on phones; check them and replay the
            // subscription with a fresh `since`.
            document.addEventListener('visibilitychange', () => {
                if (!booted || document.visibilityState !== 'visible') return;
                try { SkateNostr.checkAlive(); } catch {}
                resubscribe();
            });
        }

        notifyUpdate();
    }

    /**
     * v3.8: Settings turned the community off (or the last section that needed
     * the relays). Says goodbye, stops the heartbeat, drops the subscriptions
     * and closes the sockets; init() brings everything back later. The code
     * stays loaded (scripts cannot unload), idle and silent.
     */
    function shutdown({ keepRelays = false } = {}) {
        if (!booted) return;
        state.callbacks = [];
        try { SkateNostr.unsub('skate-main'); } catch {}
        try { SkateNostr.unsub('skate-legacy'); } catch {}
        subscribed = false;
        lookBoxes = null; looks.clear();                      // v3.53: boxes stop coming: the cards count afresh next time
        if (!keepRelays) { try { SkateNostr.stop(); } catch {} }
        booted = false;
        Notify.updateTitle(0);
    }

    function onUpdate(cb) { state.callbacks.push(cb); cb(getState()); }

    function getState() {
        const activeGroup = state.activeIsPublic ? state.publicRooms[state.activeGroupId] : state.groups[state.activeGroupId] || null;
        const activeDmThread = state.activeDmRecipient ? state.dmThreads[state.activeDmRecipient] : null;

        let totalGroupUnread = 0;
        const perGroupUnread = {};
        [...Object.values(state.groups), ...Object.values(state.publicRooms)].forEach(g => {
            const u = unreadOfGroup(g);
            perGroupUnread[g.id] = u;
            if (!quiet('group', g.id)) totalGroupUnread += u;   // v3.48: a conversation with notifications off rings nothing
        });
        let totalDmUnread = 0;
        Object.entries(state.dmThreads).forEach(([pk, t]) => { if (!isRequest(t) && !quiet('dm', pk)) totalDmUnread += unreadOfThread(t, pk); });
        Notify.updateTitle(totalDmUnread + totalGroupUnread);
        const requestCount = Object.values(state.dmThreads).filter(isRequest).length + Object.keys(state.invites).length;

        return {
            myName: state.myName, myPublicKey: state.myPublicKey,
            groups: { ...state.groups, ...state.publicRooms },
            privateGroups: state.groups, publicRooms: state.publicRooms,
            activeGroupId: state.activeGroupId, activeIsPublic: state.activeIsPublic,
            activeGroup, dmThreads: state.dmThreads,
            activeDmRecipient: state.activeDmRecipient, activeDmThread,
            totalDmUnread, totalGroupUnread, perGroupUnread,
            viewMode: state.activeDmRecipient ? 'dm' : 'group',
            favoritesCount: Favorites.count(),
            mutedCount: state.muted.size,
            publicRoomSecrets: state.publicRoomSecrets,
            requestCount,
            activeIsRequest: !!(state.activeDmRecipient && isRequest(state.dmThreads[state.activeDmRecipient]))
        };
    }

    function getConnectionStatus() {
        return SkateNostr.connectedCount() > 0 ? 'connected' : 'disconnected';
    }

    function getPublicRooms() { return PUBLIC_ROOMS; }

    function getIdentity() { return { sk: state.mySecretKey, pk: state.myPublicKey, name: state.myName }; }

    return {
        init, shutdown, setViewOpen, get booted() { return booted; },
        react, unsend, editMessage, loadOlder, REACTIONS,
        /** v3.45: the best-known display name for a key (rosters, DM threads), or null */
        nameOf: (pk) => lookupName(pk),
        // v3.46
        sendGroupImage, inviteCandidates, sendInvites, getRequests, acceptRequest, declineRequest, block,
        acceptGroupInvite, declineGroupInvite, fetchListings, joinListed, hideListing, unlistGroup, setDisappearing,
        // v3.47
        groupMembers, canRemove, removeMembers, ownerOf: (gid) => ownerOf(state.groups[gid]), _echoMoves: echoMoves,
        // v3.48
        setGoing, sendPoll, vote, pin, unpin, pinOf, notifOf, setNotif, GOING, goingSlots,
        /** v3.51: a message in a conversation's list by its id (or an echo's local id), in O(1) */
        msgById,
        ttlOf: (kind, id) => ((kind === 'dm' ? state.dmThreads[id] : state.groups[id])?.ttl || 0),
        isRequest: (pk) => isRequest(state.dmThreads[pk]),
        exportBundle, importBundle,
        createGroup, joinPublicRoom, leaveGroup, renameGroup,
        parseInviteHash, acceptInvite, getInviteInfo,
        groupLinks, lookAt, plainWords,                       // v3.53: a group's link as a card
        sendMessage, shareProgram, shareGuide, retryMessage,
        startDm, sendDm, sendDmTo, sendDmImage, importIdentity, resetIdentity, closeDm, openConversation, deleteDmThread, clearHistory,
        getConversations, getRoster,
        setDisplayName, getIdentity,
        onUpdate, getState, getConnectionStatus, getPublicRooms,
        applyPrivacy,
        Notify, Favorites, Crypto, Mutes,
        // v3.43: for the tests and for a look in the console (no keys in it)
        sealedState: () => ({ opened: state.opened.size, unopened: state.unopened.size, carried: state.carried.size, legacy: state.legacySeen.size, sync: state.sync, migration: JSON.parse(JSON.stringify(state.migration[state.myPublicKey] || null)), migrating, legacyOpen: legacyOpen() }),
        _migrate: () => maybeMigrate(),
        _purge: () => purgeExpired()
    };
})();

// Expose on window like the other modules — ui.js (copyText toasts) and
// refresh.js probe `window.SkateChat?.…`, which silently no-oped while
// this was only a lexical const.
if (typeof window !== 'undefined') window.SkateChat = SkateChat;
if (typeof module !== 'undefined') module.exports = SkateChat;
