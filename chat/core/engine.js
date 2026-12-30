/**
 * SealedChat.engine: the chat itself. Rooms, groups, DMs, requests and invites, reactions, edits, polls, pins,
 * photos, disappearing messages, the sealed mailbox they all travel in, and what this device keeps of them.
 * (v4.0: was skate/projects/js/chat-v2.js, SkateChat. It knew the skating app by name: its settings, its screen, its
 * rooms, its storage keys. Now it is a core any page can host: the page says who it is in SealedChat.config, and this
 * file asks the page for the few things only a page can do.)
 *
 * No screen here. The engine keeps the state and talks to the relays; a page draws it (onUpdate, getState).
 * Its siblings are pool.js (the relays), seal.js (the sealed boxes) and guard.js (word filter, proof of work): each a
 * part of the same SealedChat object, looked up there when it is used. NostrTools must be on the page.
 * v4.0: and store.js (tables kept beside the saved chat: what the app's own relay is still owed, small notes the
 * tabs of a site leave each other, and which boxes this device has looked at) and sync.js ("which of a relay's boxes
 * does this device lack?"). A page that does not load store.js gets the same chat, with those kept in memory for as
 * long as it is open; without sync.js, or beside a pool.js from before it, the mailbox is read a window at a time.
 *
 * THE HOST'S CONFIGURATION
 * Set window.SealedChat = { config: { … } } before these files load. (A host that comes after them calls
 * SealedChat.configure({ … }) instead, before the chat is first started. Once init() has run on a page the core takes
 * no other configuration, shut down or not: configure() throws.) Every entry is optional: left out, a generic
 * default stands in. What a host may change while the app runs is a function, asked each time it is needed.
 *
 *   app            the app's id: written in a backup, and what the default mailbox and listing tag are made from
 *   appName        its name in words: a notification's title when previews are off, "not a <appName> backup"
 *   ns             the prefix of every label that enters a hash or an HMAC (seal.js), of the two subscription names
 *                  and of notification tags. FROZEN once an app has sent a box.
 *   mark           the app's own emoji, at the end of the "Joined <room>!" toast (default: none)
 *   mailbox        { main, bulk }: see seal.js
 *   relays         { all, own, cleanup, auth }: see pool.js (auth, v4.0: 'anonymous' answers a relay that asks who is
 *                  there with a key made for that answer alone; the default: such a relay is not answered, as before)
 *   storage        { chat, legacyChat, identity, muted, migrateLock, keys }: the localStorage keys, FROZEN once people
 *                  have saved chats (default: '<ns>_chat_v8', none, '<ns>_identity_v1', '<ns>_muted_v1',
 *                  '<ns>_migrate_lock', and for keys (v4.0: the chat key and the groups' secrets once more, apart
 *                  from the messages, so a full store cannot lose them) the chat's own key with '_keys' after it)
 *   rooms          the public rooms: { key: { name, passphrase, emoji, desc, autoJoin, defaultActive } }. A room's
 *                  key is made from its passphrase, so a passphrase is FROZEN too. (default: none)
 *   names          { adjectives, nouns }: what a new person is called until they pick a name;
 *                  { person, group }: the word for someone, or a group, whose name is not known. `person` also
 *                  travels (the reply line older apps show), so it is FROZEN for an app in use.
 *   reactions      the emoji people can react with (anything else that arrives is dropped)
 *   legacyUntil    an ISO date until which the old unsealed kinds (4, 42) are still read and copied into sealed
 *                  form; null (the default): they are never read and nothing is copied
 *   listing        { kind, tag }: the event a public group is listed as (default: 30142, '<app>-group')
 *   pow, powWorker, lib, words     see guard.js
 *   inviteBase()   what a group's invite link starts with (default: this page's own address)
 *   siteUrl()      another address of this same app, whose group links also count as its own (the published site)
 *   inbox()        a public key that receives everything: a conversation with it is never a "request", and the
 *                  device that holds it takes DMs whatever "Allow DMs" says (the skating app: where feedback goes)
 *   settings       { get(key), set(key, value) } for displayName, dmsAllowed, notifyDesktop, notifyPreview and
 *                  remoteModeration
 *   ui             { toast(message, type, ms), title(unreadCount) }: the host's screen
 *   cards          the host's own kinds of message, by type:
 *                    { clean(data, text) → only the fields its card is drawn from, each cut with text(value, max),
 *                      preview: its words in the chat list, notify: its words in a notification,
 *                      going: true where people can say "I'm going" (its data then carries time and endTime, "HH:MM") }
 *                  An entry named 'chat' cleans what a plain message may carry. A type with no entry carries nothing.
 *   stickers()     the sticker list ({ has(id), words(id) }) or null: a sticker of the list, sent with its own
 *                  words, is not put to the word filter
 *   onOpen(kind, id)   a notification was clicked: bring that conversation up
 *   onStart()      each time the chat starts, once its saved state has been read
 *   state()        the host's own fields for getState() (the engine's own win)
 *   backup         { extras() → the host's part of a backup, restore(bundle) → put it back }
 *   extend(api)    add the host's own methods to the engine's API (built on shareTo and the rest)
 *   globals        { pool, seal, guard, engine }: a name each part is also known by on the page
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
 * v3.43 SEALED CHAT (seal.js): every DM, group post, reaction, unsend, photo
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
(function (root) {
    'use strict';

    // One object for the chat's parts. The others are looked up on it each time they are used, never kept: a page (or
    // a test) may swap one of their functions, and must be heard.
    const NS = (root.SealedChat = root.SealedChat || {});

    const CONFIG = {
        KINDS: { GROUP: 42, DM: 4 },     // the old unsealed kinds (v4.0: the presence kind, 20104, is gone from here: nothing has read it since v3.48)
        MAX_GROUPS: 10,
        MAX_MESSAGES: 200,       // persisted per conversation
        MAX_IN_MEMORY: 1000,     // v3.8: "Load earlier" may page in more for the session
        MAX_IMAGES_KEPT: 3,      // v3.8: photos persisted per thread (base64 eats the quota)
        MAX_MESSAGE_LENGTH: 500,
        STORAGE_KEY: null,       // v4.0: these four, the cut-off date and the lock are the host's (readConfig, below)
        LEGACY_STORAGE_KEY: null,
        IDENTITY_KEY: null,
        MUTED_KEY: null,
        BACKFILL_DAYS: 7,
        // v3.43 sealed chat
        WINDOW_DAYS: 30,                       // how far back a device with nothing saved reads the sealed mailbox
        REREAD_S: 3 * 86400,                   // each start re-reads from the last read minus this (wrap times are blurred by up to 2 days)
        LEGACY_UNTIL: 0,
        MIGRATE_DELAY: 3 * 86400000,           // an old message is deleted from the relays this long after its sealed copy was confirmed
        MIGRATE_LOCK: null,
        KEYS_KEY: null
    };
    const legacyOpen = () => Date.now() < CONFIG.LEGACY_UNTIL;

    // ---------- v4.0: what the host says about itself (the top of this file), a default for what it leaves out ----------
    // Read as this file loads, and again only when a host hands its configuration in late (SealedChat.configure, never
    // once the chat has been started). What a host may change while the app runs is asked for when it is needed (ask, setting).
    let cfg = {};
    let APP, APP_NAME, PREFIX, MARK, TAG, SUB_MAIN, SUB_LEGACY;
    let PUBLIC_ROOMS, REACTIONS, ADJECTIVES, NOUNS, PERSON, GROUP_NAME, LISTING_KIND, LISTING_TAG, CARDS;
    const DEFAULT_NAMES = {
        adjectives: ['Swift', 'Quiet', 'Bright', 'Quick', 'Cool', 'Calm', 'Smooth', 'Bold', 'Kind', 'Sunny'],
        nouns: ['Fox', 'Wolf', 'Hawk', 'Bear', 'Tiger', 'Otter', 'Heron', 'Lynx', 'Star', 'Comet']
    };
    function readConfig() {
        cfg = NS.config || {};
        const str = (v, d) => (typeof v === 'string' && v ? v : d);
        const list = (v, d) => (Array.isArray(v) && v.length && v.every(x => typeof x === 'string' && x) ? v.slice() : d);
        const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
        APP = str(cfg.app, 'sealed-chat');
        APP_NAME = str(cfg.appName, 'Chat');
        PREFIX = str(cfg.ns, 'sealed');
        MARK = str(cfg.mark, '');
        const keys = obj(cfg.storage);
        CONFIG.STORAGE_KEY = str(keys.chat, `${PREFIX}_chat_v8`);
        CONFIG.LEGACY_STORAGE_KEY = str(keys.legacyChat, null);      // a save from before v8, moved over in place (none: nothing to move)
        CONFIG.IDENTITY_KEY = str(keys.identity, `${PREFIX}_identity_v1`);
        CONFIG.MUTED_KEY = str(keys.muted, `${PREFIX}_muted_v1`);
        CONFIG.MIGRATE_LOCK = str(keys.migrateLock, `${PREFIX}_migrate_lock`);
        CONFIG.KEYS_KEY = str(keys.keys, `${CONFIG.STORAGE_KEY}_keys`);   // v4.0: the chat key and the groups' secrets, apart from the messages (saveKeys)
        CONFIG.LEGACY_UNTIL = cfg.legacyUntil ? Date.parse(cfg.legacyUntil) : 0;   // (a date that cannot be read counts as past, as it always did)
        PUBLIC_ROOMS = obj(cfg.rooms);
        // v3.8: the reaction palette (anything else on the wire is ignored)
        REACTIONS = list(cfg.reactions, ['👍', '❤️', '😂', '🔥', '🙏', '🎉']);
        const names = obj(cfg.names);
        ADJECTIVES = list(names.adjectives, DEFAULT_NAMES.adjectives);
        NOUNS = list(names.nouns, DEFAULT_NAMES.nouns);
        PERSON = str(names.person, 'Guest');
        GROUP_NAME = str(names.group, 'Group');
        const listing = obj(cfg.listing);
        LISTING_KIND = Number.isInteger(listing.kind) && listing.kind >= 30000 && listing.kind < 40000 ? listing.kind : 30142;   // (a kind relays keep one of per lister and group)
        LISTING_TAG = str(listing.tag, `${APP}-group`);
        CARDS = obj(cfg.cards);
        // the two subscriptions' names, and what this file's lines in the console start with
        SUB_MAIN = `${PREFIX}-main`; SUB_LEGACY = `${PREFIX}-legacy`;
        TAG = `[${str(obj(cfg.globals).engine, 'SealedChat')}]`;
    }
    readConfig();
    /** A value the host gave, or the answer of a function it gave (asked now: the page may have changed since). */
    const ask = (v) => (typeof v === 'function' ? v() : v);
    /** One of the host's settings as it is now: displayName, dmsAllowed, notifyDesktop, notifyPreview, remoteModeration. */
    const setting = (key) => (cfg.settings && typeof cfg.settings.get === 'function' ? cfg.settings.get(key) : undefined);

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
        legacySeen: new Map(), // old-style events met on this page and not copied yet (id → event; v4.0: this key's own, and private messages to it): what the copy-over works from
        // persisted, per chat key
        sync: null,          // { pk, at, legacyAt }: when the mailbox (and the old kinds) were last read in full
        migration: {},       // pk → { done: [old ids copied], firstAt, deleted: [old ids deletion was asked for] }
        // v3.46
        invites: {},         // gid → a group invite waiting in Pending { gid, secret, name, pw, enc, listed, from, fromName, ts }
        invitesOwner: null,  // the chat key those invites were sent to
        hiddenListings: [],  // public groups hidden from New on this device (gids)
        requestsV: 1,        // threads saved before Pending existed are marked accepted on load (loadState)
        // v4.0
        kept: {}             // what is known of a private conversation that is not on this device: '<my key, 16>:<their key>' → { ttl, ttlAt, ttlHeard, pin, pinAt } (keptOf)
    };

    // ========== THE HOST'S SCREEN ==========
    // v4.0: a toast, and the unread count in the page's title, are the host's to show (config.ui), asked each time.
    // A page with no screen for them hears nothing.
    const Notify = {
        toast: (m, t, d) => { if (cfg.ui && typeof cfg.ui.toast === 'function') cfg.ui.toast(m, t, d); },
        updateTitle: (n) => { if (cfg.ui && typeof cfg.ui.title === 'function') cfg.ui.title(n); }
    };

    // ========== MUTES (mine, local-only) ==========
    const Mutes = {
        load() {
            try {
                const saved = localStorage.getItem(CONFIG.MUTED_KEY);
                if (saved) state.muted = new Set(JSON.parse(saved));
            } catch {}
        },
        save() {
            if (frozen) return;                               // v4.0: see freeze()
            try { localStorage.setItem(CONFIG.MUTED_KEY, JSON.stringify([...state.muted])); } catch {}
        },
        has(pubkey) { return !!pubkey && state.muted.has(pubkey); },
        toggle(pubkey, name = null) {
            if (!pubkey || pubkey === state.myPublicKey) return false;
            if (state.muted.has(pubkey)) {
                state.muted.delete(pubkey); mutedHere.delete(pubkey);
                if (state.mutedNames) delete state.mutedNames[pubkey];
                if (state.faceMutes) delete state.faceMutes[pubkey];
                Notify.toast(`${name || 'They'} can write to you again.`, 'success', 2500);
            } else {
                state.muted.add(pubkey); mutedHere.set(pubkey, Date.now());   // (v4.0: see otherTabMutes)
                if (onlyAFace(pubkey)) { state.faceMutes = { ...(state.faceMutes || {}), [pubkey]: Date.now() + 2 * 86400000 }; saveState(); }   // v4.5: a face is gone in a day, and a block on it with it
                if (name) { state.mutedNames = { ...(state.mutedNames || {}), [pubkey]: asName(name) }; saveState(); }   // v4.2: by this name they are found again to let them back in, also once the place they were met in is gone
                Notify.toast(`Blocked ${name || 'them'}. Their messages are hidden for you.`, 'info', 3000);
            }
            this.save();
            notifyUpdate();
            return state.muted.has(pubkey);
        },
        /** [{pubkey, name}] with best-known display names for the settings list. */
        list() {
            return [...state.muted].map(pk => ({ pubkey: pk, name: lookupName(pk) || (state.mutedNames || {})[pk] || PERSON }));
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
    // v4.0: the hash a group's id is made from (FNV-1a with four mixing rounds), a copy of its own. It was borrowed from
    // the skating app's saved sessions (favorites.js), and is the same to the letter: ids are kept on every device and
    // travel in invite links, so one differing bit would cut every group off from itself.
    function hashSync(str) {
        let hash = 0x811c9dc5;
        for (let i = 0; i < str.length; i++) { hash ^= str.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
        let result = '';
        for (let round = 0; round < 4; round++) {
            hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
            hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
            hash ^= hash >>> 16;
            result += (hash >>> 0).toString(16).padStart(8, '0');
        }
        return result;
    }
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
        hashSync,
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
            // v4.0: the key's own entry is gone or cannot be read: the copy kept with the groups' keys (saveKeys)
            try {
                const kept = keysRecord()?.identity;
                if (kept && /^[0-9a-f]{64}$/.test(kept.sk || '')) {
                    state.mySecretKey = Crypto.hexToBytes(kept.sk);
                    state.myPublicKey = NostrTools.getPublicKey(state.mySecretKey);
                    state.myName = typeof kept.name === 'string' ? kept.name : null;
                }
            } catch { state.mySecretKey = null; }
        }
        if (!state.mySecretKey) {
            state.mySecretKey = NostrTools.generateSecretKey();
            state.myPublicKey = NostrTools.getPublicKey(state.mySecretKey);
        }
        const preferred = setting('displayName');
        if (preferred) state.myName = preferred;
        if (!state.myName) {
            state.myName = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)] +
                           NOUNS[Math.floor(Math.random() * NOUNS.length)] +
                           Math.floor(Math.random() * 100);
        }
        saveIdentity();
    }

    function saveIdentity() {
        if (!state.mySecretKey || frozen) return;
        // v4.0: a key changed before the chat has started in this visit (Settings loads this code without starting it):
        // no name is in memory then, and the one the person chose was saved over with none
        if (!state.myName) { try { state.myName = JSON.parse(localStorage.getItem(CONFIG.IDENTITY_KEY) || 'null')?.name || null; } catch {} }
        try {
            localStorage.setItem(CONFIG.IDENTITY_KEY, JSON.stringify({
                sk: Crypto.bytesToHex(state.mySecretKey), pk: state.myPublicKey, name: state.myName
            }));
        } catch {}
        saveKeys();                                           // v4.0: and with the groups' keys
    }

    function setDisplayName(name) {
        // strip control chars so a name can't smuggle weird glyphs into other clients (v4.0: and what cannot be seen: plainName)
        const clean = plainName(name, 24);
        if (!clean || NS.guard.checkLocal(clean)) return false;
        state.myName = clean;
        saveIdentity();
        if (cfg.settings && typeof cfg.settings.set === 'function') cfg.settings.set('displayName', clean);
        notifyUpdate();
        return true;
    }

    // ========== PERSISTENCE (debounced, quota-safe) + v7 → v8 MIGRATION ==========
    let saveTimer = null, lastSavedBody = null;
    /** Did a write fail because the browser's storage for this site is full? */
    const isQuota = (e) => /quota|QUOTA|exceeded/i.test(String(e && (e.name || e.message)));
    // v4.0: nothing is saved before what was saved has been read. The state in memory is empty until loadState() has run,
    // and loadState() runs when the chat starts: a save before that (a new identity from Settings on a visit that never
    // opened the chat) wrote that emptiness over every group, its key and every conversation.
    let stateLoaded = false;
    /** What this device saved, read now if it has not been yet (for what can be asked of the chat before it starts). */
    function ensureLoaded() { if (!stateLoaded) loadState(); }
    // v4.0: and nothing is saved once what is in storage is no longer this page's to write: a backup was just imported
    // (the page reloads into it; until then a save from the chat that still runs put the old state back over it), or
    // another tab took a new key (this one still holds the old key and the old conversations). Saving, the key and the
    // block list included, and folding in another tab's saves all stop until the chat is started afresh (init).
    let frozen = false;
    function freeze() {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        frozen = true;
    }
    /**
     * v4.0: what a save gives up when the browser's storage for this site is full, least missed first. Until v4.0 every
     * conversation was cut alike (to 80 messages, then 30, photos first), nothing said so, and what waits in Pending
     * and the set-aside threads of an earlier key were never touched. Now, in this order: Pending (five messages a
     * request, then one) and the earlier key's threads (their photos, then all of them); the pixels of older photos;
     * the history of the main rooms (it is everyone's, and the relays have it); and the conversations this person is
     * part of last. What is in memory stays whole: when there is room again, all of it is saved.
     *   req: messages kept of a request · archive: 2 all, 1 words only, 0 none · photos: kept with their pixels in a
     *   conversation · rooms / mine: messages kept of a main room / of a private conversation or group
     */
    const ALL = CONFIG.MAX_MESSAGES, PIX = CONFIG.MAX_IMAGES_KEPT;
    const LADDER = [
        { req: 30, archive: 2, photos: PIX, rooms: ALL, mine: ALL },
        { req: 5, archive: 1, photos: PIX, rooms: ALL, mine: ALL },
        { req: 1, archive: 0, photos: PIX, rooms: ALL, mine: ALL },
        { req: 1, archive: 0, photos: 1, rooms: ALL, mine: ALL },
        { req: 1, archive: 0, photos: 0, rooms: ALL, mine: ALL },
        { req: 1, archive: 0, photos: 0, rooms: 80, mine: ALL },
        { req: 1, archive: 0, photos: 0, rooms: 30, mine: ALL },
        { req: 1, archive: 0, photos: 0, rooms: 30, mine: 80 },
        { req: 1, archive: 0, photos: 0, rooms: 30, mine: 30 }
    ];
    /** The persisted picture of the state under one rung of the ladder (the first: everything), without the time it is saved at. */
    function snapshot(plan) {
        const slimMsgs = (list, cap, photos, key = null) => {
            const kept = list.slice(-cap);
            // older photos lose their pixels (a placeholder line stays) so a few
            // screenshots cannot fill the 5 MB the browser gives this site
            let images = 0;
            for (let i = kept.length - 1; i >= 0; i--) {
                const m = kept[i];
                if (m.localId) noteMine(m.localId);
                if (m.type !== 'image' || !m.data?.src) continue;
                if (++images > photos) kept[i] = { ...m, data: { expired: true } };
            }
            // v4.0: what other tabs have not been able to send rides along (see farEchoes), so that it is in storage whichever tab saved last
            const far = key && farEchoes.get(key);
            if (far) for (const e of far) if (!everMine.has(e.localId)) kept.push(e);
            return kept;
        };
        const slim = (groups, cap) => {
            const out = {};
            for (const [id, g] of Object.entries(groups)) {
                const { _online, historyDone, loadingOlder, ...rest } = g;   // paging flags are per session
                out[id] = { ...rest, messages: slimMsgs(g.messages, cap, plan.photos, `g:${id}`) };
            }
            return out;
        };
        const threads = {};
        for (const [pk, t] of Object.entries(state.dmThreads)) {
            const { historyDone, loadingOlder, ...rest } = t;
            threads[pk] = { ...rest, messages: isRequest(t) ? slimMsgs(t.messages, plan.req, plan.req < MAX_REQUEST_MSGS ? 0 : plan.photos) : slimMsgs(t.messages, plan.mine, plan.photos, `dm:${pk}`) };
            if (isRequest(t) && threads[pk].messages.length < t.messages.length) threads[pk].cut = 1;   // (see accepted)
        }
        let archive = state.dmArchive || {};
        if (plan.archive < 2) {
            archive = {};
            if (plan.archive) for (const [key, set] of Object.entries(state.dmArchive || {})) {
                archive[key] = {};
                for (const [pk, t] of Object.entries(set || {})) if (t && Array.isArray(t.messages)) archive[key][pk] = { ...t, messages: slimMsgs(t.messages, 30, 0) };
            }
        }
        return JSON.stringify({
            groups: slim(state.groups, plan.mine),
            publicRooms: slim(state.publicRooms, plan.rooms),
            publicRoomSecrets: state.publicRoomSecrets,
            dmThreads: threads,
            threadsOwner: state.threadsOwner || null,
            dmArchive: archive,
            activeGroupId: state.activeGroupId,
            activeIsPublic: state.activeIsPublic,
            seededRooms: state.seededRooms,
            pendingRooms: state.pendingRooms || [],
            sync: state.sync,
            migration: state.migration,
            invites: { owner: state.invitesOwner, items: state.invites },
            hiddenListings: state.hiddenListings.slice(-200),
            hiddenNames: state.hiddenNames || {},          // v4.2
            mutedNames: Object.fromEntries(Object.entries(state.mutedNames || {}).filter(([pk]) => state.muted.has(pk)).slice(-300)),
            faceMutes: state.faceMutes || {},              // v4.5
            requestsV: state.requestsV,
            movedGroups: state.movedGroups || {},          // v3.47: old id → new id, so another tab cannot bring a moved group back
            notif: state.notif || {},                      // v3.48: notification settings per conversation (this device only)
            gone: state.gone || {},                        // v3.51: what was cleared, deleted or declined here, and when
            kept: state.kept || {},                        // v4.0: the timer and the pin of a private conversation that is not on this device (keptOf)
            v347: 1
        });
    }
    let saveRung = 0, rungTried = 0, toldFull = false, keysForced = 0;
    /** One plain notice a visit, when a save had to give something up or could not be made at all. */
    function tellFull() {
        if (toldFull) return;
        toldFull = true;
        Notify.toast('This phone\'s storage for the chat is full. Older messages here were dropped to make room.', 'error', 9000);
    }
    function saveState(immediate = false) {
        if (saveTimer) clearTimeout(saveTimer);
        if (!stateLoaded || frozen) return;
        // v4.0: the keys go into their own small record at once, not half a second later with the rest (saveKeys). When
        // even that is refused the chat is saved right now, giving up history until the keys fit.
        if (!saveKeys() && Date.now() - keysForced > 1000) { immediate = true; keysForced = Date.now(); }
        const write = () => {
            saveTimer = null;
            if (frozen) return;
            let keysIn = saveKeys();
            // a save that had to give something up starts from that rung for the next minute, not from the top each time
            const now = Date.now();
            let rung = saveRung && now - rungTried < 60000 ? saveRung : 0;
            if (!rung) rungTried = now;
            for (; rung < LADDER.length; rung++) {
                try {
                    const body = snapshot(LADDER[rung]);
                    // (savedAt, v4.0: when this was written, for another tab to tell an older save from a newer one. Not
                    // part of what is compared: a save that changes nothing writes nothing, and wakes no other tab.)
                    if (body !== lastSavedBody) { localStorage.setItem(CONFIG.STORAGE_KEY, `{"savedAt":${now},${body.slice(1)}`); lastSavedBody = body; }
                    if (!keysIn) keysIn = saveKeys();
                    if (!keysIn) continue;                    // still no room for the keys: the chat gives up more
                    saveRung = rung;
                    if (rung) tellFull();
                    return;
                } catch (e) {
                    if (!isQuota(e)) { console.warn(`${TAG} save error:`, e); return; }
                }
            }
            saveRung = LADDER.length - 1;                     // (for the next minute only the smallest save is tried, not every rung at each message)
            tellFull();
            console.warn(`${TAG} storage full: chat history not saved this time`);
        };
        immediate ? write() : (saveTimer = setTimeout(write, 500));
    }

    // ---------- v4.0: the keys, kept apart ----------
    // The chat key and every private group's secret are what cannot be got back: a group's history replays from the
    // relays, its key does not (short of a new invite). They were saved only inside the one large value that holds
    // every message, so a store too full to take that value lost a group made or joined since the last good save.
    // They are also written, by themselves, under a small key of their own (config.storage.keys), whenever that list
    // changes, and read back when the chat starts: for the chat key if its own entry is gone, and for any group the
    // saved chat lacks (unless it was left, or has moved on, since).
    const KEPT = ['owner', 'hasPassword', 'inviteEnc', 'listed', 'listedBy', 'ttl', 'ttlAt', 'createdAt', 'movedFrom', 'closed', 'closedBy', 'prev'];
    let lastKeysJson = null;
    function saveKeys() {
        if (!stateLoaded || frozen || !state.mySecretKey) return true;
        const groups = {};
        for (const [id, g] of Object.entries(state.groups)) {
            if (!g || typeof g.secret !== 'string') continue;
            const k = { id, secret: g.secret, name: g.name };
            for (const f of KEPT) if (g[f] !== undefined && g[f] !== null && g[f] !== false) k[f] = g[f];
            groups[id] = k;
        }
        const json = JSON.stringify({ v: 1, identity: { sk: Crypto.bytesToHex(state.mySecretKey), pk: state.myPublicKey, name: state.myName }, groups });
        if (json === lastKeysJson) return true;
        try { localStorage.setItem(CONFIG.KEYS_KEY, json); lastKeysJson = json; return true; }
        catch (e) { if (!isQuota(e)) console.warn(`${TAG} save error:`, e); return false; }
    }
    function keysRecord() {
        try { const k = JSON.parse(localStorage.getItem(CONFIG.KEYS_KEY) || 'null'); return k && typeof k === 'object' ? k : null; } catch { return null; }
    }
    /** The groups of the keys record that the state lacks, put back with their key (their history replays from the relays). */
    function restoreKeys() {
        const k = keysRecord();
        if (!k || !k.groups || typeof k.groups !== 'object') return;
        for (const [id, g] of Object.entries(k.groups)) {
            if (state.groups[id] || state.publicRooms[id] || (state.movedGroups || {})[id]) continue;
            if (!g || typeof g.secret !== 'string' || !/^[0-9a-f]{64}$/.test(g.secret) || Crypto.deriveGroupId(g.secret) !== id) continue;
            if (roomId(id) || roomSecret(g.secret)) continue;                     // (v4.0: a main room's id or key is never a private group's: see placeOf)
            if (goneAt(leftKey(id)) > (Number(g.createdAt) || 0)) continue;       // left since it was made or joined
            if (Object.keys(state.groups).length >= CONFIG.MAX_GROUPS) break;
            const group = { id, name: asText(g.name, 40).trim() || GROUP_NAME, secret: g.secret, roster: {}, messages: [], connected: false, lastReadTs: 0 };
            for (const f of KEPT) if (g[f] !== undefined) group[f] = g[f];
            if (!(Number(group.createdAt) > 0)) group.createdAt = Date.now();
            if (unsettled(group)) group.seek = 1;             // who made it is not on record: the read that follows says (seekMaker)
            state.groups[id] = group;
            state.fullOnce = true;                            // the whole window is read again: this group's boxes were passed over, or never read
        }
    }

    function migrateGroupShape(g) {
        // v7 kept members:[names] + memberPubkeys:{name→pk}; v8 keeps roster:{pk→{name}} (v4.3: no longer when each last wrote: trackMember)
        for (const r of Object.values(g.roster || {})) if (r && typeof r === 'object') delete r.last;
        if (!g.roster) {
            g.roster = {};
            const pkByName = g.memberPubkeys || {};
            for (const [name, pk] of Object.entries(pkByName)) {
                if (/^[0-9a-f]{64}$/i.test(pk)) g.roster[pk] = { name };
            }
            (g.messages || []).forEach(m => {
                if (m.fromPubkey && /^[0-9a-f]{64}$/i.test(m.fromPubkey) && !m.system) {
                    if (!g.roster[m.fromPubkey]) g.roster[m.fromPubkey] = { name: m.from || PERSON };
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
            if (!saved && CONFIG.LEGACY_STORAGE_KEY) saved = localStorage.getItem(CONFIG.LEGACY_STORAGE_KEY); // migrate v7 in place (v4.0: for a host that has one)
            if (!saved) return;
            const p = JSON.parse(saved);
            // v4.0: read before anything that can stumble over a damaged entry further down (it was the last line, so one
            // bad conversation lost every mark of what was cleared, deleted, declined or left, and it all came back)
            state.gone = p.gone && typeof p.gone === 'object' && !Array.isArray(p.gone) ? p.gone : {};   // v3.51
            const whole = (o) => { const out = {}; for (const [k, v] of Object.entries(o && typeof o === 'object' ? o : {})) if (v && typeof v === 'object') out[k] = v; return out; };   // (an entry that is not a conversation at all is left out)
            state.groups = whole(p.groups);
            state.publicRooms = whole(p.publicRooms);
            state.publicRoomSecrets = p.publicRoomSecrets || {};
            state.dmThreads = whole(p.dmThreads);
            Object.values(state.dmThreads).forEach(t => { if (!Array.isArray(t.messages)) t.messages = []; });
            state.threadsOwner = p.threadsOwner || null;
            state.dmArchive = p.dmArchive || {};
            state.activeGroupId = p.activeGroupId || null;
            state.activeIsPublic = p.activeIsPublic || false;
            state.seededRooms = !!p.seededRooms;
            state.pendingRooms = Array.isArray(p.pendingRooms) ? p.pendingRooms : [];
            state.sync = p.sync && typeof p.sync === 'object' ? p.sync : null;
            state.migration = p.migration && typeof p.migration === 'object' ? p.migration : {};
            Object.values(state.migration).forEach(capWraps);    // v4.0: what an earlier version kept for good
            state.invites = (p.invites && typeof p.invites.items === 'object' && p.invites.items) || {};
            state.invitesOwner = (p.invites && p.invites.owner) || null;
            state.hiddenListings = Array.isArray(p.hiddenListings) ? p.hiddenListings.filter(x => typeof x === 'string') : [];
            state.hiddenNames = p.hiddenNames && typeof p.hiddenNames === 'object' && !Array.isArray(p.hiddenNames) ? p.hiddenNames : {};
            state.mutedNames = p.mutedNames && typeof p.mutedNames === 'object' && !Array.isArray(p.mutedNames) ? Object.fromEntries(Object.entries(p.mutedNames).filter(([pk, n]) => okPk(pk) && typeof n === 'string')) : {};
            state.faceMutes = p.faceMutes && typeof p.faceMutes === 'object' && !Array.isArray(p.faceMutes) ? Object.fromEntries(Object.entries(p.faceMutes).filter(([pk, t]) => okPk(pk) && Number(t) > 0)) : {};
            // v3.46: Pending came in. Every conversation this device already had stays where it was
            if (p.requestsV !== 1) Object.values(state.dmThreads).forEach(t => { if (t) { t.accepted = true; delete t.request; } });
            state.requestsV = 1;
            state.movedGroups = (p.movedGroups && typeof p.movedGroups === 'object') ? p.movedGroups : {};
            state.notif = (p.notif && typeof p.notif === 'object') ? p.notif : {};   // v3.48
            state.kept = whole(p.kept);                         // v4.0
            // v3.47: once after the update, read the whole month again: a move that an older version passed over gets its turn
            if (p.v347 !== 1) state.fullOnce = true;
            Object.values(state.groups).concat(Object.values(state.publicRooms)).forEach(migrateGroupShape);
            try { foldCopies(); } catch (e) { console.warn(`${TAG} load error:`, e); }   // v4.0: a "private group" kept under a main room's id is none
            const now = Date.now();
            // v4.0: no time kept here lies ahead of now (pullBack): a mark of what was cleared or left, an invite's time
            // and what is kept of a conversation that is not here, like every conversation's own times below
            for (const k of Object.keys(state.gone)) if (Number(state.gone[k]) > now + AHEAD_MS) state.gone[k] = now;
            for (const i of Object.values(state.invites)) if (i && Number(i.ts) > now + AHEAD_MS) i.ts = now;
            for (const r of Object.values(state.kept)) for (const k of ['ttlAt', 'pinAt']) if (Number(r[k]) > now + AHEAD_MS) r[k] = now;
            // v4.0: what has ended goes before anything of it is shown or saved again. It was swept only while the chat
            // ran (and never from the threads set aside for an earlier key), so messages past their end sat readable
            // in storage from one visit to the next. (Not one of mine that has not gone out: see purgeExpired.)
            const ended = (m) => !!(m && m.exp && m.exp <= now && !m.localId);
            for (const c of [...Object.values(state.groups), ...Object.values(state.publicRooms), ...Object.values(state.dmThreads)]) if (Array.isArray(c.messages) && c.messages.some(ended)) c.messages = c.messages.filter(m => !ended(m));
            for (const set of Object.values(state.dmArchive && typeof state.dmArchive === 'object' ? state.dmArchive : {})) {
                for (const t of Object.values(set && typeof set === 'object' ? set : {})) if (t && Array.isArray(t.messages)) t.messages = t.messages.filter(m => !(m && m.exp && m.exp <= now));
            }
            // v3.51: every list is kept in time order as messages come in; an older save is put in order once, here
            [...Object.values(state.groups), ...Object.values(state.publicRooms), ...Object.values(state.dmThreads)].forEach(c => {
                pullBack(c, now);                             // v4.0 (before the list is put in order: a time pulled back has a new place)
                ordered(c && c.messages);
                // v4.0: an unsent message whose sent copy is here too is done (two tabs closing at the wrong moment can
                // leave both in storage: the one that sent it, and the other's copy of it from before)
                const list = (c && c.messages) || [];
                for (const e of list.filter(m => m && m.localId)) {
                    const at = e.payload?.stamp ? e.payload.stamp.at * 1000 + e.payload.stamp.ms : null;
                    // (v4.0: known by the name it was sent under where it has one (cid: see fold), whatever its time has become)
                    if (list.some(m => m && m !== e && !m.localId && m.mine && ((e.cid && m.cid === e.cid) || ((m.ts === e.ts || m.ts === at) && (e.attachId ? m.attachId === e.attachId : m.type === e.type && m.text === e.text))))) removeMsg(list, e);
                }
                // a message still on its way when the app closed: nobody is waiting for it any more, so it is "not delivered" (sent
                // again by itself within a day, or by Retry), not an hourglass for good
                (c?.messages || []).forEach(m => { if (m && m.localId && m.status === 'pending') m.status = 'failed'; });
                list.forEach(forgetUndone);
                list.forEach(m => shed(c, m, now));           // v4.0
            });
            // v4.0: a conversation accepted just before the app was closed may still hold what it was kept short of
            // while it waited in Pending (accepted reads the window again, and that takes a moment). The next start
            // reads the whole window once more for it: once (again), then it is an ordinary start whatever came.
            for (const t of Object.values(state.dmThreads)) {
                if (isRequest(t) || t.again || !(t.cut || t.messages.some(m => m && (m.slim || m.held)))) continue;
                t.again = 1; delete t.cut;
                state.fullOnce = true;
            }
        } catch (e) {
            console.warn(`${TAG} load error:`, e);
            // v4.0: what could not be read through is about to be saved over, by whatever of it did load. The save as it
            // was is put aside first (once: the first is the one that was whole), so that nothing is gone for good.
            try { const raw = localStorage.getItem(CONFIG.STORAGE_KEY), aside = `${CONFIG.STORAGE_KEY}_aside`; if (raw && !localStorage.getItem(aside)) localStorage.setItem(aside, raw); } catch { /* no room for a second copy */ }
        }
        finally {
            // (also when nothing was saved, or what was saved cannot be read: the state as it stands is then the truth)
            try { restoreKeys(); } catch (e) { console.warn(`${TAG} load error:`, e); }   // v4.0: a group the saved chat lacks, from the keys kept apart
            lastSavedBody = null; lastKeysJson = null;
            stateLoaded = true;
        }
    }

    // ========== UPDATE FANOUT (throttled) ==========
    // One fan-out per frame while the tab draws; a background tab gets no
    // frames, so a timer takes over there (the title's unread count and the
    // list must still move while you are on another tab).
    let notifyPending = false;
    let hushed = false;                                       // v4.0: the chat is switched off (shutdown): nobody is told of anything until it is started again
    function notifyUpdate() {
        if (notifyPending) return;
        notifyPending = true;
        let done = false;
        const run = () => {
            if (done) return;
            done = true;
            notifyPending = false;
            if (hushed) return;
            const s = getState();
            [...state.callbacks].forEach(cb => { try { cb(s); } catch (e) { console.warn(`${TAG} update handler failed:`, e); } });
        };
        const fallback = setTimeout(run, document.visibilityState === 'hidden' ? 30 : 400);
        requestAnimationFrame(() => { clearTimeout(fallback); run(); });
    }

    // ========== SUBSCRIPTIONS ==========
    function allGroupIds() { return [...Object.keys(state.groups), ...Object.keys(state.publicRooms)]; }
    function getGroupOrRoom(id) { return state.groups[id] || state.publicRooms[id] || null; }

    /**
     * My keys for opening wraps, one entry per joined group (kept until the set of groups changes).
     * v4.0: and one for each key a group had before it moved (group.prev, see moveTo), marked `into` (the group it is
     * now) and `until` (when it moved): what such a key opens is history, filed into the group as it is now (earlier()).
     */
    let keyCache = { sig: null, list: [] };
    const PREV_MAX = 5;
    function groupKeys() {
        const ids = allGroupIds();
        const sig = ids.map(id => { const g = getGroupOrRoom(id); return `${id}:${g?.secret || ''}:${g?.closed ? 1 : 0}:${Array.isArray(g?.prev) ? g.prev.map(x => x && x.gid).join(',') : ''}`; }).join('|');
        if (sig !== keyCache.sig) {
            const list = [];
            for (const id of ids) {
                const g = getGroupOrRoom(id);
                if (!g?.secret || g.closed) continue;            // v3.47: a closed group is not read any more
                try { const sealKey = Crypto.groupKey(g.secret); list.push({ gid: id, sealKey, wrapKey: NS.seal.groupWrapKey(sealKey) }); } catch {}
            }
            for (const g of Object.values(state.groups)) {
                if (!g || g.closed || !Array.isArray(g.prev)) continue;
                for (const was of g.prev.slice(0, PREV_MAX)) {
                    // (never a key of a conversation that is here in its own right, and only one whose id is its secret's;
                    // v4.0: and never a main room's key or id, whatever a saved chat or a backup says a group once had)
                    if (!was || !/^[0-9a-f]{64}$/.test(was.secret || '') || Crypto.deriveGroupId(was.secret) !== was.gid || getGroupOrRoom(was.gid) || list.some(k => k.gid === was.gid) || roomId(was.gid) || roomSecret(was.secret)) continue;
                    try { const sealKey = Crypto.groupKey(was.secret); list.push({ gid: was.gid, sealKey, wrapKey: NS.seal.groupWrapKey(sealKey), into: g.id, until: Number(was.until) || 0 }); } catch {}
                }
            }
            keyCache = { sig, list };
        }
        return keyCache.list;
    }

    const nowS = () => Math.floor(Date.now() / 1000);
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    /** When this chat key last read the old kinds in full (0: never on this device). (The mailbox: readAt, below.) */
    const legacySyncedAt = () => (state.sync && state.sync.pk === state.myPublicKey ? state.sync.legacyAt || 0 : 0);

    // ========== v4.0: CATCHING UP ==========
    // What a relay holds was read by guessing: "the last few days, at most 500 boxes", every start and every return to
    // the tab, from every relay, and a window counted as read whatever had happened to its answer. Now the mailbox
    // is caught up with box by box:
    //   - every box this device has looked at is written down (the table "seen": its id and its outside time);
    //   - each relay is asked which boxes of the last month (or of the time this device was away, however long) it
    //     holds that this device has not looked at (pool.js reconcile: NIP-77), and exactly those are fetched, by id:
    //     the newest first, the photo mailbox after the main one, each from one relay;
    //   - a relay that does not answer that question is read as before, a window at a time, but the pages are turned
    //     by what that relay itself sent, until its window is really read through, and a read that was cut short
    //     goes on from where it stopped;
    //   - a relay's read counts as done only when all of it came with a real answer and every box of it was tried;
    //     the time it began is then kept, for that relay (state.sync.r), and for our own also as the old "read in
    //     full" mark (state.sync.at);
    //   - the lasting question asks for new arrivals only, so nothing kept is sent twice; returning to the tab asks
    //     nothing again unless a socket had to be replaced or the tab was away for more than two minutes, and then it
    //     is the short question above, not the window again.
    // What a relay is asked says less of this device: every `since` is a whole hour (rounded down), every `until`
    // one rounded up, never the second this device last read.
    const DAY = 86400;
    const AHEAD_S = 600;             // a box dated further ahead than this is not opened
    const PAGE = 500;                // a window is read in answers of this many boxes (the most a relay sends for one question)
    const IDS = 200;                 // … and boxes named by id are asked for this many at a time
    const OLDER_PAGE = 200;          // "Load earlier": boxes per mailbox, per relay, per page
    const SHORT = 50;                // an answer of fewer boxes than this was not cut short by the relay (none is known to send so few at a time)
    const SEEN_DAYS = 400;           // what was looked at longer ago than this is forgotten (the table)
    const KNOWN_MOST = 60000;        // boxes this page remembers having received (so that no second relay is asked for them)
    const OWN_FIRST_MS = 1500;       // the other relays' reads wait this long for our own relay to open
    const READ_AGAIN_MS = 30000;     // a relay that could not be read through is read again after this long, doubling to ten minutes
    const hourDown = (s) => s - (s % 3600);
    const hourUp = (s) => (s % 3600 ? s - (s % 3600) + 3600 : s);

    /** What this chat key has read, as it is kept with the saved chat (state.sync): made when there is none, or it was another key's. */
    function syncRec() {
        if (!state.sync || state.sync.pk !== state.myPublicKey) state.sync = { pk: state.myPublicKey, at: 0, legacyAt: 0 };
        return state.sync;
    }
    /** When a relay was last read through (the time that read began; our own relay's is also `at`, as before v4.0). 0: never, on this device. */
    function readAt(url) {
        const s = state.sync && state.sync.pk === state.myPublicKey ? state.sync : null;
        if (!s) return 0;
        return Number((s.r && s.r[url]) || (url === NS.pool.OWN ? s.at : 0)) || 0;
    }

    // ---------- the boxes this device has looked at ----------
    // A row of the table "seen" is { id, ts, o }: a box, its outside time, and o: 1 when it opened (it was mine).
    //   - Written down: a box that was tried, at once when it did not open. One that opened, only once the mailbox has
    //     been read through: a reaction, an edit or an unsend may open before the message it is for (the newest come
    //     first), and what waits for a message waits in memory. Closed in between, the next start asks for both again.
    //     And only once the chat that holds what it said is known to be saved (commitSeen): the table and the saved
    //     chat are two stores, and a box written down a moment before the app was closed, its message not yet saved,
    //     would never be asked for again.
    //   - Not written down: a box left untried (dated ahead, or over the allowance for boxes with no work on them).
    //   - Asked for again at each start although written down: my own boxes of the last three days, as every start
    //     has always read the last three days again (a photo whose parts were still arriving, a reaction and its
    //     message either side of a restart): of everyone's boxes then, of one's own now.
    //   - The rows are one chat key's. Another key (a reset, a backup of someone else) starts the table afresh. So
    //     does a saved chat that knows nothing of this key having read anything (the chat was lost and the table was
    //     not, or a backup was put back): what the table says was looked at is no longer here.
    const got = new Map();           // box id → its outside time: every box that has reached this page
    let genGot = new Set();          // … since everything was last asked for again (a new key to try)
    let seenBuf = [], heldOpen = [], seenTimer = null, commitTimer = null, seenKey = null, seenOwner = null, seenChecking = null, pruned = false;
    /** A box has reached this page. → false: it was here already since everything was last asked for. */
    function noteGot(ev) {
        if (genGot.has(ev.id)) return false;
        genGot.add(ev.id);
        got.set(ev.id, ev.created_at);
        if (got.size > KNOWN_MOST) { let n = 0; for (const id of got.keys()) { got.delete(id); genGot.delete(id); if (++n >= KNOWN_MOST / 6) break; } }
        return true;
    }
    /** A box was tried (opened: it was mine): it need not be asked for again. See above for when that is written down. */
    function noteSeen(ev, opened) {
        if (typeof ev.id !== 'string' || !Number.isInteger(ev.created_at) || ev.created_at < 0) return;
        if (seenKey !== state.myPublicKey) { seenBuf = []; heldOpen = []; seenKey = state.myPublicKey; }
        if (opened) {
            heldOpen.push({ id: ev.id, ts: ev.created_at, o: 1 });
            if (heldOpen.length > 4000) heldOpen.shift();     // (never written down: asked for again at the next start)
            if (readGen === state.subGeneration && !commitTimer) commitTimer = setTimeout(commitSeen, 5000);
            return;
        }
        seenBuf.push({ id: ev.id, ts: ev.created_at });
        if (!seenTimer) seenTimer = setTimeout(flushSeen, 400);
    }
    /**
     * What opened is written down as looked at, if the mailbox has been read through and the chat is saved as it
     * stands: it is saved here and now, with a mark of its own, and the mark is looked for in what was written. (With
     * no room left to save in, nothing of it is written down, and it is all asked for again at the next start.)
     */
    function commitSeen() {
        clearTimeout(commitTimer); commitTimer = null;
        if (!heldOpen.length || seenKey !== state.myPublicKey || readGen !== state.subGeneration) return;
        const rec = syncRec();
        rec.seenN = (Number(rec.seenN) || 0) + 1;
        saveState(true);
        let saved = false;
        try { const raw = localStorage.getItem(CONFIG.STORAGE_KEY) || ''; saved = raw.includes(`"seenN":${rec.seenN},`) || raw.includes(`"seenN":${rec.seenN}}`); } catch { /* no storage to look in */ }
        if (!saved) return;
        seenBuf.push(...heldOpen);
        heldOpen = [];
        if (!seenTimer) seenTimer = setTimeout(flushSeen, 400);
    }
    function flushSeen() {
        clearTimeout(seenTimer); seenTimer = null;
        if (!seenBuf.length) return Promise.resolve();
        const rows = seenBuf, me = seenKey;
        seenBuf = [];
        return seenReady().then(() => tables()).then((db) => { if (db && me === state.myPublicKey && seenOwner === me) return db.put('seen', rows); }).catch(() => {});
    }
    /**
     * The table is this chat key's: made sure of once per key (rows tried with another key say nothing about this one).
     * afresh: the saved chat held no word of this key having read the mailbox (init says so, once).
     */
    function seenReady(afresh = false) {
        const me = state.myPublicKey;
        if (seenOwner === me) return Promise.resolve();
        if (seenChecking && seenChecking.me === me) return seenChecking.p;
        const p = (async () => {
            const db = await tables();
            if (db && (afresh || (await kvGet('seenFor')) !== me)) { await db.clear('seen'); await kvPut('seenFor', me); }
            if (seenOwner && seenOwner !== me) { got.clear(); genGot = new Set(); }   // (what reached this page was tried with the key of before)
            seenOwner = me;
        })().catch(() => {}).finally(() => { if (seenChecking && seenChecking.p === p) seenChecking = null; });
        seenChecking = { me, p };
        return p;
    }
    /** What this device holds of the mailbox from `since` on, for a relay to compare with: [{ id, ts }]. */
    async function haveSince(since) {
        const db = await tables();
        const have = new Map(), fresh = nowS() - CONFIG.REREAD_S;
        if (db) for (const r of await db.from('seen', since)) if (r && typeof r.id === 'string' && !(r.o && r.ts > fresh)) have.set(r.id, r.ts);
        for (const [id, ts] of got) if (ts >= since) have.set(id, ts);
        return [...have].map(([id, ts]) => ({ id, ts }));
    }

    // ---------- the lasting question, and when a relay is read ----------
    const reads = new Map();         // relay → { busy, again, fails, timer, done: the generation it was last read through in }
    const noNeg = new Set();         // relays that do not reconcile (until the page is reloaded): read a window at a time
    const negFails = new Map();      // relay → reconciliations that went wrong in a row
    const plainSince = new Set();    // relays that would not take the question for new arrivals alone (limit 0)
    let headStart = 0, hiddenAt = 0, firstRead = null;
    /**
     * The mailbox's lasting question, worded for one relay as it is put on a socket (pool.js asks each time): new
     * arrivals only. A box carries a time from the two days before it was made, so "new" starts three days back, and
     * limit 0 says "nothing you already hold": that is asked for separately, and exactly (readFrom). A relay that
     * refused that wording is asked without the limit.
     */
    function liveFilters(url) {
        const since = hourDown(nowS() - CONFIG.REREAD_S), W = NS.seal.KIND.WRAP;
        const more = plainSince.has(url) ? {} : { limit: 0 };
        return [{ kinds: [W], '#p': [NS.seal.MAILBOX], since, ...more }, { kinds: [W], '#p': [NS.seal.BULK], since, ...more }];
    }

    /**
     * v3.43: one subscription to the shared mailbox (every app reads every
     * sealed box and opens only its own; the question names nobody), one to
     * the anonymous presence pings, and, while apps that have not updated may
     * still write the old way, one for the old kinds on our own relay only,
     * also naming nobody. full: read the whole window again (a group was
     * joined or the chat key changed, so boxes seen before may open now).
     * v4.0: the mailbox's question is for new arrivals; what each relay already holds is read by readFrom, relay by
     * relay, as each says it is listening. `full` is written down until it has been done (state.sync.full: the relays
     * still to be asked for everything), so closing the app right after joining a group does not lose its history.
     */
    function resubscribe({ full = false } = {}) {
        const gen = ++state.subGeneration;
        const now = nowS();
        const windowStart = now - CONFIG.WINDOW_DAYS * 86400;
        const known = !!(state.sync && state.sync.pk === state.myPublicKey);
        const rec = syncRec();
        if (full || state.fullOnce) {
            rec.full = {};
            NS.pool.RELAYS.forEach(u => { rec.full[u] = 1; });
            genGot = new Set();
        }
        if (!known || full || state.fullOnce) saveState();    // (a read mark of this key's now exists: the table of what was looked at goes by it, see seenReady)
        const again = full || state.fullOnce;
        state.fullOnce = false;
        headStart = performance.now() + OWN_FIRST_MS;
        if (early.size && !earlyTimer) earlyTimer = setTimeout(tryEarly, 60000);
        if (typeof NS.pool.reconcile !== 'function') {
            // An older pool.js beside this file (kept by a browser from before): it takes no wording per relay and does
            // not say what each relay sent. The mailbox is then asked as before v4.0, history and all in the one
            // question, and counts as read when our relay has answered it.
            const since = hourDown(readSince(NS.pool.OWN, now, again, false)), W = NS.seal.KIND.WRAP;
            NS.pool.sub(SUB_MAIN, [{ kinds: [W], '#p': [NS.seal.MAILBOX], since, limit: PAGE }, { kinds: [W], '#p': [NS.seal.BULK], since, limit: PAGE }], handleIncoming, (url, how) => {
                if (gen !== state.subGeneration) return;
                notifyUpdate();
                if (url !== NS.pool.OWN || (how && how !== 'EOSE') || readGen === gen) return;
                drained().then(() => { if (booted && gen === state.subGeneration && readGen !== gen) readThrough(NS.pool.OWN, gen, now, again, 0); });
            }, { eoseAll: true });
        } else NS.pool.sub(SUB_MAIN, liveFilters, handleIncoming, (url, how, reason) => {
            if (gen !== state.subGeneration) return;
            notifyUpdate();
            if (how !== 'EOSE') {
                // refused (the pool asks again after a wait). A no that is not about the moment is taken to be about the wording
                if (!/^(rate-limited|auth-required):/.test(reason || '')) plainSince.add(url);
                return;
            }
            readFrom(url);                                    // it is listening for what comes from now on: what it holds from before is read
        }, { eoseAll: true });
        if (legacyOpen()) {
            const lsince = hourDown((!full && legacySyncedAt()) ? Math.max(windowStart, legacySyncedAt() - 3600) : windowStart);
            NS.pool.sub(SUB_LEGACY, [
                { kinds: [CONFIG.KINDS.DM, CONFIG.KINDS.GROUP], since: lsince, limit: 500 }
            ], handleIncoming, () => {
                if (gen !== state.subGeneration) return;
                syncRec().legacyAt = now;
                saveState();
                notifyUpdate();
            }, { only: [NS.pool.OWN] });
        } else {
            try { NS.pool.unsub(SUB_LEGACY); } catch {}
        }
    }

    /** Read what this relay holds and this device lacks: now, or as soon as the read of it that is under way has ended. */
    function readFrom(url) {
        if (!booted) return;
        let r = reads.get(url);
        if (!r) reads.set(url, r = { busy: false, again: false, fails: 0, timer: null, done: 0 });
        clearTimeout(r.timer); r.timer = null;
        if (r.busy) { r.again = true; return; }
        r.busy = true;
        runRead(url, r);
    }
    async function runRead(url, r) {
        const gen = state.subGeneration;
        let through = false;
        try {
            if (url !== NS.pool.OWN) await ownFirst(gen);
            if (booted && gen === state.subGeneration && NS.pool.isOpen(url)) through = await readOnce(url, gen);
        } catch (e) { console.warn(`${TAG} reading ${url}:`, e?.message || e); }
        r.busy = false;
        if (!booted) return;
        if (r.again) { r.again = false; if (NS.pool.isOpen(url)) readFrom(url); return; }
        if (gen !== state.subGeneration) return;              // (asked afresh since: that question's answer starts the next read)
        if (through) { r.fails = 0; r.done = gen; return; }
        // not read through (it did not answer, or refused): again later, after a longer wait each time. A new socket asks by itself.
        if (NS.pool.isOpen(url)) { r.fails++; r.timer = setTimeout(() => readFrom(url), Math.min(READ_AGAIN_MS * 2 ** (r.fails - 1), 600000)); }
    }
    /**
     * Our own relay first: it keeps everything, so what it sends need be asked of nobody else. The other relays'
     * reads wait while it is being read, and a moment for it to open; with it away they go ahead.
     */
    async function ownFirst(gen) {
        for (;;) {
            if (!booted || gen !== state.subGeneration) return;
            const own = reads.get(NS.pool.OWN);
            if (own && own.busy) { await sleep(120); continue; }
            if (!(own && own.done === gen) && performance.now() < headStart) { await sleep(120); continue; }
            return;
        }
    }
    /** How far back a relay is read: the unrounded start. lasting: what was looked at is kept from visit to visit. */
    function readSince(url, now, full, lasting) {
        const at = Math.min(readAt(url), now), edge = now - CONFIG.WINDOW_DAYS * DAY - NS.seal.SKEW;   // (a mark from "later than now": this device's clock was set back)
        // never read: the month (and two days below it: an edit or an unsend can carry a time up to two days older than
        // its message). Read before: from three days below that read, however long ago it was (someone back after a
        // summer gets what waited), and with the table kept, the month in any case: only what is lacking is sent.
        return !at ? edge : (lasting || full) ? Math.min(edge, at - CONFIG.REREAD_S) : at - CONFIG.REREAD_S;
    }
    async function readOnce(url, gen) {
        await seenReady();
        if (!booted || gen !== state.subGeneration) return false;
        const rec = syncRec(), full = !!(rec.full && rec.full[url]);
        if (!noNeg.has(url) && NS.sync && typeof NS.pool.reconcile === 'function') {
            const out = await reconcileWith(url, gen, full);
            if (out !== null) return out;                      // (null: this relay does not reconcile: a window at a time, then)
        }
        return windowWith(url, gen, full);
    }
    /** → true: read through; false: not this time; null: this relay does not answer the question. */
    async function reconcileWith(url, gen, full) {
        const began = nowS(), W = NS.seal.KIND.WRAP;
        const db = await tables();
        const lasting = !!(db && db.persistent);
        const since = hourDown(readSince(url, began, full, lasting));
        const stale = () => !booted || gen !== state.subGeneration;
        const have = full ? [] : await haveSince(since);
        const whole = !have.length;                           // (everything the relay holds of that time is on its way: see loadOlder)
        const out = await NS.pool.reconcile(url, { kinds: [W], '#p': [NS.seal.MAILBOX, NS.seal.BULK], since, until: hourUp(began + AHEAD_S) }, have);
        if (stale()) return false;
        if (!out.ok) {
            if (out.why === 'refused' || out.why === 'silent') { noNeg.add(url); return null; }
            if (out.why === 'failed') {
                negFails.set(url, (negFails.get(url) || 0) + 1);
                if (negFails.get(url) >= 2) { noNeg.add(url); return null; }
            }
            return false;
        }
        negFails.delete(url);
        // what it holds and this device lacks: the newest first (it names them oldest first), leaving out what another relay has sent meanwhile
        const lacking = (id) => !(full ? genGot.has(id) : got.has(id));
        let ids = out.need.slice().reverse().filter(lacking);
        for (const box of [NS.seal.MAILBOX, NS.seal.BULK]) {  // the small boxes first: words before pictures
            for (let i = 0; i < ids.length; i += IDS) {
                const chunk = ids.slice(i, i + IDS).filter(lacking);
                if (!chunk.length) continue;
                const r = await NS.pool.subOnce([{ ids: chunk, '#p': [box] }], handleIncoming, 12000, { only: [url], fresh: true, detail: true, idle: true });
                if (stale() || !r.eose) return false;          // (what did come is kept: the next try asks for the rest)
                await drained();
                if (stale()) return false;
            }
            ids = ids.filter(lacking);
        }
        await drained();
        if (stale() || !NS.pool.isOpen(url)) return false;
        readThrough(url, gen, began, full, whole ? since : 0);
        return true;
    }

    /**
     * One page of a mailbox as one relay holds it, at and below where the cursor stands: { until, exact, most, stuck, end }.
     * → true: the relay answered (the cursor has moved down, or c.end says it holds no more, down to `since`);
     *   false: it could not be asked.
     * A page is turned by what that relay itself sent for it (pool.js raw), not by what was new to this page. The
     * next one is asked from the oldest time of this one, itself included (boxes share seconds; the ones met twice
     * are left out as they come), rounded up to the hour like every `until`. An answer smaller than this relay has
     * sent before (or than any relay cuts an answer to: SHORT) was not cut short: that was all of it. Only where an
     * hour holds more boxes than one answer is a page asked for to the second.
     */
    async function pageOf(url, box, c, since, limit, ms = 10000, on = handleIncoming) {   // (on, v4.2: who looks at the boxes: see takeDrop)
        const f = { kinds: [NS.seal.KIND.WRAP], '#p': [box], until: c.exact ? c.until : hourUp(c.until), limit };
        if (since !== null) f.since = since;
        const r = await NS.pool.subOnce([f], on, ms, { only: [url], fresh: true, detail: true, idle: true });
        if (!r.eose) return false;
        const raw = (r.raw && r.raw[url]) || { n: 0, floor: 0 };
        if (raw.n < Math.max(c.most, SHORT)) { c.end = true; return true; }
        c.most = raw.n;
        if (raw.floor && raw.floor < c.until) { c.until = raw.floor; c.exact = false; c.stuck = 0; }
        else if (++c.stuck > 3) return false;                  // (a relay whose answers lead nowhere)
        else if (c.exact || raw.floor === c.until) { c.until -= 1; c.exact = true; }   // nothing older came: past that second, to the second this once
        else c.exact = true;                                  // the hour above is fuller than one answer: to the second this once
        if (since !== null && c.until < since) c.end = true;
        return true;
    }
    const cursorAt = (until) => ({ until, exact: false, most: 0, stuck: 0, end: false });

    /**
     * A relay that does not reconcile: its window, page by page, each mailbox for itself. How far down a mailbox has
     * been read is kept after every page (state.sync.w), so a read that was cut short goes on from there: first
     * what has come since it began, then the rest of it. → true: read through; false: not this time.
     */
    async function windowWith(url, gen, full) {
        const began = nowS();
        const since = hourDown(readSince(url, began, full, false));
        const top = hourUp(began + AHEAD_S);
        const stale = () => !booted || gen !== state.subGeneration;
        const whole = full || !readAt(url);
        for (const [box, tag] of [[NS.seal.MAILBOX, 'm'], [NS.seal.BULK, 'b']]) {
            const key = `${url}|${tag}`;
            const was = !full && syncRec().w ? syncRec().w[key] : null;
            const usable = !!(was && Number.isInteger(was.s) && Number.isInteger(was.f) && Number.isInteger(was.t) && was.s <= since && was.f > was.s && was.t <= began);
            const mid = usable ? hourDown(was.t - CONFIG.REREAD_S) : 0;
            const spans = [];
            if (usable && was.f < mid) spans.push({ since: mid, until: top, keep: null }, { since: was.s, until: was.f, keep: { s: was.s, t: was.t } });
            else spans.push({ since: usable ? was.s : since, until: top, keep: { s: usable ? was.s : since, t: began } });
            for (const span of spans) {
                const c = cursorAt(span.until);
                for (;;) {
                    if (!(await pageOf(url, box, c, span.since, PAGE)) || stale()) return false;
                    await drained();                              // every box of the page is tried before its floor is written down
                    if (stale()) return false;
                    if (c.end) break;
                    if (span.keep) { const rec = syncRec(); (rec.w ||= {})[key] = { s: span.keep.s, f: c.until, t: span.keep.t }; saveState(); }
                }
            }
        }
        await drained();
        if (stale() || !NS.pool.isOpen(url)) return false;
        readThrough(url, gen, began, full, whole ? since : 0);
        return true;
    }

    /** A relay has been read through: when that read began is kept; our own relay's is the mark the rest of the app goes by. */
    function readThrough(url, gen, began, full, wholeSince) {
        const rec = syncRec();
        (rec.r ||= {})[url] = began;
        if (rec.w) { for (const k of Object.keys(rec.w)) if (k.startsWith(`${url}|`)) delete rec.w[k]; if (!Object.keys(rec.w).length) delete rec.w; }
        if (full && rec.full) { delete rec.full[url]; if (!Object.keys(rec.full).length) delete rec.full; }
        if (url === NS.pool.OWN) {
            rec.at = began;
            // everything our relay held of that time passed through this page: earlier messages are looked for below it (loadOlder)
            if (wholeSince && (!firstRead || wholeSince < firstRead)) firstRead = wholeSince;
            readGen = gen; applyHeldMoves();                  // v3.47 (every box read so far has been tried)
            if (!pruned) { pruned = true; tables().then(db => db && db.prune('seen', nowS() - SEEN_DAYS * DAY)).catch(() => {}); }
            setTimeout(() => { maybeMigrate().catch(e => console.warn(`${TAG} copy-over:`, e)); }, 1500);
        }
        // saved at once, not after the usual pause: closed in the next half second, the app would read this relay again
        // from its mark of before, which for someone long away is the month and not what waited
        if (url === NS.pool.OWN && heldOpen.length) commitSeen(); else saveState(true);
        notifyUpdate();
    }

    /** A new key to try (a group joined, the chat key changed): boxes seen before and not opened get another look. */
    function rekey(again = false) {
        // v3.56: `again`: a group or room left since the app was opened and joined again. Its boxes were opened the first
        // time (or sent from here), so they were passed over and it came back empty until the next start: everything is
        // looked at once more (what is still here is told apart by its id)
        if (again) state.opened.clear();
        try { NS.pool.forget(again ? true : [...state.unopened]); } catch {}
        state.unopened.clear();
        resubscribe({ full: true });
    }

    // ========== INCOMING ==========
    function sanitizeReplyRef(r) {
        if (!r || typeof r !== 'object') return null;
        const out = { from: asName(r.from), text: asText(r.text, 120) };   // (v4.0: cleaned like every kept string, and every name)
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
        if (first) payload.replyTo = { id: re[0], from: String(first.mine && !facesOf(conv) ? state.myName : (first.from || PERSON)).slice(0, 24) };
    }

    function handleIncoming(event) {
        if (event.kind === NS.seal.KIND.WRAP) return queueWrap(event);
        if (event.kind === NS.seal.KIND.PING) return;              // v3.48: presence is gone; older apps' pings are not read
        handleOld(event);
    }
    /**
     * An old-style event (kind 4: a private message, kind 42: a group post): straight from our relay while those are
     * still read, or out of a sealed copy (carry), which then says how late it can have been written (ceil, unix s).
     * v4.0: its time is no longer taken as its sender wrote it (oldTs).
     */
    function handleOld(event, ceil = Infinity) {
        const old = event.kind === CONFIG.KINDS.DM || event.kind === CONFIG.KINDS.GROUP;
        const ts = old ? oldTs(event, ceil) : null;
        if (old && ts === null) return;                            // no time that is a whole number: not an event of this app
        if (old) rememberLegacy(event);
        if (event.kind === CONFIG.KINDS.DM) return handleDm(event, ts);
        const gTag = (event.tags || []).find(t => t[0] === 'g');
        if (!gTag) return;
        const group = getGroupOrRoom(gTag[1]);
        if (!group) { if (event.kind === CONFIG.KINDS.GROUP) remember(state.unopened, event.id); return; }

        if (event.kind !== CONFIG.KINDS.GROUP) return;
        const plain = Crypto.decryptForGroup(event.content, group.secret);
        if (!plain) return;
        let c;
        try { c = JSON.parse(plain); } catch { return; }
        handleGroupPayload(group, { id: event.id, pubkey: event.pubkey, ts, said: event.created_at }, c);
    }

    /**
     * v4.0: something opened with a key the group had before it moved to a new one (removing someone moves a group).
     * Until v4.0 that key was thrown away at the move, so what had been said before could never be read again: not by
     * "Load earlier", not by a first read that was still under way, not by a person's second phone. The key is kept
     * now, for reading only, and what it opens is taken as history: what was said (messages, photos, reactions, edits,
     * unsends, votes) before the move. Never anything about the group itself (its name, its timer, a pin, another
     * move), never anything dated after the move, and nobody is put on the list of members by it: whoever was removed
     * still holds that key.
     */
    function earlier(group, meta, c, until) {
        if (!(meta.ts < until) || c.type === 'legacy' || c.type === 'rename' || (c.type === 'react' && (c.ttlSet === 1 || c.move === 1 || c.pin === 1 || c.invite === 1))) return;
        handleGroupPayload(group, { ...meta, old: true }, c);
    }

    /**
     * A group payload, from an old kind-42 event or a sealed rumor.
     * meta: { id, pubkey (the author), ts (ms, as the app keeps it), said (v4.0: the time its author wrote on it, unix s),
     *         sealed, wrapId, old (v4.0: read with an earlier key of the group) }
     */
    function handleGroupPayload(group, meta, c) {
        // v4.5: in a room of faces, one of my own is me from here on (see facesOf)
        const faced = facesOf(group) && meta.pubkey !== state.myPublicKey ? myFaceDay(group, meta.pubkey) : null;
        if (faced !== null) meta = { ...meta, pubkey: state.myPublicKey };
        const mine = meta.pubkey === state.myPublicKey;
        const ts = meta.ts;
        const custom = !!state.groups[group.id];
        const from = asName(c.from);                          // v4.0: the name its sender gives, cleaned once, here, for every use below
        // one of the app's own lines about its sender ("joined"), which only a custom group has
        const line = c.system && custom && !['react', 'delete', 'rename', 'vote'].includes(c.type) ? appLine(c) : null;
        // v4.0: the timer, from what is said (before a message past its end is let go: it still says there is one)
        if (custom && !meta.old) heardTtl(group, c, meta, !(ts < goneAt(goneKey('group', group.id))));
        let expMs = expiryOf(c);
        // v4.2: in a room that has a timer of its own (openRoom) everything ends with it, also what comes without saying so
        if (group.named && group.ttl) { const end = ts + group.ttl * 1000; expMs = expMs ? Math.min(expMs, end) : end; }
        if (expMs && expMs <= Date.now()) return;            // v3.46: past its end in a disappearing group
        // v4.0: while it is still open who made the group, whoever says they did is noted (apart from the messages: those
        // may be cleared, or scroll out of what is kept, before the question is settled: settleMaker)
        if (group.seek && !meta.old && line === 'created') noteMaker(group, meta.pubkey);
        // 👻 A message from an invisible member must not flip them "online":
        // the payload says so (inv), and we then keep the name but never
        // the timestamp. (Old bug: any chat message counted as presence.)
        if (ts < goneAt(goneKey('group', group.id)) && !structural(c)) return;   // v3.51: cleared here
        if (!meta.old) trackMember(group, from, meta.pubkey, ts);

        if (c.type === 'vote') return;   // v3.2: time votes were cut; older clients may still send them

        // v3.46: a disappearing-messages timer (custom groups only; the default rooms are public and keep everything)
        if (c.type === 'react' && c.ttlSet === 1) {
            if (state.groups[group.id]) applyTtl(group, c, meta, meta.pubkey, nameIn(group, meta.pubkey));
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
            const same = (m) => m.attachId === c.id && m.fromPubkey === meta.pubkey;
            const had = group.messages.find(same);
            // v4.0: this photo is here already, whole (or unsent): its parts are not collected again at every start
            if (had && !had.localId && (had.deleted || had.data?.src)) return;
            const a = photoPart(`g|${group.id}`, meta.pubkey, c, meta);
            if (!a) return;
            if (c.part === c.of - 1) { a.ts = ts; const re = sanitizeRe(c.re); if (re) a.re = re; }
            if (mine && meta.wrapId && a.w.length < 2 * NS.seal.MAX_PARTS) a.w.push(['g', meta.wrapId, ...partOf(`photo|${c.id}`, 'g', c.part, meta.boxKey)]);
            const b64 = photoWhole(a);
            if (typeof b64 !== 'string') return;              // parts still to come, or not a picture this app would have sent
            const id = a.ids[a.of - 1];
            const src = `data:${a.mime};base64,${b64}`;
            const echo = mine ? group.messages.find(m => m.localId && m.type === 'image' && m.attachId === c.id) : null;
            if (echo) settle(echo, true, { id }, a.w.length ? { l: `photo|${c.id}`, ids: a.w, of: a.of } : null);   // v4.0: as when a relay said OK (what waited for it is applied)
            else {
                // (v4.0: a line that stood for this photo since the saved chat let its pixels go gets them back, in its own place)
                const was = group.messages.find(same);
                const msg = { id: was ? was.id : id, attachId: c.id, type: 'image', text: '', from, fromPubkey: meta.pubkey, mine, ts: was ? was.ts : a.ts, data: { src }, status: 'sent', sealed: true };
                if (a.re) msg.re = a.re;
                if (a.w.length) msg.w = { l: `photo|${c.id}`, ids: a.w, of: a.of };
                if (expMs) msg.exp = expMs;
                if (was) {
                    for (const k of ['reacts', 'reactAt', 're', 'w', 'exp']) if (was[k] !== undefined && msg[k] === undefined) msg[k] = was[k];
                    removeMsg(group.messages, was); insertByTs(group.messages, msg);   // (same id and time: the same place)
                } else if (addMessage(group, msg)) arrived(group, msg, meta);
            }
            saveState(); notifyUpdate();
            return;
        }

        if (mine) wordRead(group, c, meta, 'g', ts);         // v4.3
        if (onControl(group, c, meta.pubkey, ts, state.publicRooms[group.id] ? 'room' : 'group')) return;   // v3.48
        // v3.45: an edit (see editMessage): only the author's own counts
        if (c.type === 'react' && c.edit === 1) {
            if (typeof c.to !== 'string' || typeof c.text !== 'string') return;
            const target = msgById(group.messages, c.to);
            if (!target) { parkEdit(c.to, { pk: meta.pubkey, text: asText(c.text, 2000, true), ts }); return; }
            if (target.fromPubkey === meta.pubkey && !target.system && applyEdit(target, c.text, ts, group)) { saveState(); notifyUpdate(); }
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
            // v4.0: the line says who by the name this device knows the signer by (nameIn), never by what the rename
            // itself calls its sender: that went into the line as sent, any length, under no sender's name and with
            // no menu to block from, so anyone in a public group could post what read as a notice from the app.
            const newName = asName(c.name, 40), by = nameIn(group, meta.pubkey);
            if (newName && ts >= (group.renamedAt || 0) && !Mutes.has(meta.pubkey)) {
                group.renamedAt = ts;
                if (group.name !== newName) {
                    group.name = newName;
                    addMessage(group, {
                        id: meta.id, type: 'chat', system: true, mine,
                        text: `${by} renamed the group to “${newName}”`,
                        from: by, fromPubkey: meta.pubkey, ts, status: 'sent'
                    });
                }
                saveState();
                notifyUpdate();
            }
            return;
        }

        const cid = okCid(c.cid);
        if (cid && fold(group, meta.id, cid, (m) => m.fromPubkey === meta.pubkey, meta.pubkey)) return;   // v4.0: the same message, sent a second time
        const type = typeOf(c.type);
        const msg = {
            id: meta.id, type,
            // (v4.0: one of the app's own lines is written here, from the cleaned name: as sent it was its sender's name
            // at any length, under no sender's name)
            text: line ? `${from || 'Someone'} ${line} the group` : NS.guard.clean(asText(c.text, 2000, true)),
            from, fromPubkey: meta.pubkey,
            mine, system: !!line, ts,
            data: cleanData(type, c.data), replyTo: sanitizeReplyRef(c.replyTo), status: 'sent'
        };
        if (cid) msg.cid = cid;
        if (meta.sealed) { msg.sealed = true; if (mine && meta.wrapId) msg.w = { l: meta.id, ids: [['g', meta.wrapId]] }; }
        if (faced !== null) msg.face = faced;                 // v4.5: which day's face of mine said it (sealGroup)
        const re = sanitizeRe(c.re);                          // v3.47
        if (re) msg.re = re;
        dressMessage(msg, c);                                 // v3.48: a sticker, or a poll
        if (expMs) msg.exp = expMs;
        if (!mine && !c.system && mentionsMe(msg.text, group)) msg.mention = true;
        const wasNew = addMessage(group, msg);
        if (wasNew) arrived(group, msg, meta);                // v4.0: when it reached this device, where its own time cannot say
        if (wasNew && msg.system && group.pendingMove) retryMove(group);   // v3.47: the line that says who made the group may come after a move
        // (v3.51: not while a DM is open over it: the last group stayed "open" behind it and was read unseen)
        // v4.0: the read mark is when the message was seen here, never its sender's clock (seenAt): a sender two minutes
        // fast used to push the mark two minutes ahead, and what the others said in that time was never counted as new
        if (wasNew && !mine && !c.system && seenAt(msg) > (group.lastReadTs || 0) && state.activeGroupId === group.id && !state.activeDmRecipient && state.viewOpen && document.visibilityState === 'visible') {
            group.lastReadTs = seenAt(msg); // viewing it live: auto-read
        }
        if (wasNew && !mine && !c.system && !msg.flood && (ts > Math.max(bootTs, group.createdAt || 0) || msg.late) && !Mutes.has(meta.pubkey)) {   // v3.48: as this conversation's notification setting says (v3.51: never for someone muted)
            const nm = notifOf('group', group.id).mode;
            const toMe = msg.mention || (Array.isArray(msg.re) && msg.re.some(id => msgById(group.messages, id)?.mine));
            if (nm === 'all' || (nm === 'mentions' && toMe)) maybeNotify('group', group.id, msg.mention ? `${msg.from || 'Someone'} mentioned you in ${group.name}` : toMe ? `${msg.from || 'Someone'} replied to you in ${group.name}` : `${msg.from || 'Someone'} in ${group.name}`, msg.sticker ? 'sent a sticker' : msg.type === 'poll' ? 'made a poll' : plainWords(msg.text), msg);
        }
        saveState();
        notifyUpdate();
    }

    // ---------- v3.51: what comes in is cleaned at the door ----------
    // Whatever a message carries is drawn on every phone that has it and kept in its saved chat. So only the fields its
    // card is drawn from are kept, as short strings, a time only when it is one; words and names to a length. Nothing
    // sent can put anything into the page, stop a thread from drawing, or fill the phone's storage.
    // v4.0: and nothing kept may cost storage while drawing nothing. Control characters and the halves of a broken
    // surrogate pair go: JSON writes each as six characters, so 2000 of them took 12 000 in the saved chat. A length is
    // counted the way it is stored and the way every sender cuts its own words (UTF-16 units: an emoji is two), so a wall
    // of emoji is no longer twice what anyone may send; a cut never leaves half a pair behind.
    const CTRL = /[\u0000-\u001f\u007f-\u009f]/g, CTRL_BUT_LINES = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, LONE = /[\ud800-\udfff]/gu;
    /** lines: a message's own line breaks and tabs stay */
    const tidy = (s, lines = false) => s.replace(lines ? CTRL_BUT_LINES : CTRL, '').replace(LONE, '');
    function asText(v, n, lines = false) {
        if (typeof v !== 'string' && typeof v !== 'number') return '';
        let s = tidy(String(v).slice(0, n * 4 + 64), lines);  // (a megabyte of junk is not walked for the sake of its first words)
        if (s.length > n) { s = s.slice(0, n); if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1); }
        return s;
    }
    // ---------- v4.0: a name, as it is kept ----------
    // A name is what people tell each other apart by, and what the app's own lines say of a person ("Ann joined the
    // group"). It was cut to a length where it came in and otherwise kept as sent: with the marks that turn the letters
    // after them around (a name could read as someone else's, and the rest of its line backwards), with characters
    // that take no room (two names that look the same and are not; a name of nothing at all), and with words the list
    // stars out everywhere else. Now a name is cleaned at every door it comes in by: those out, runs of space made
    // one, the word list's stars, to a length (a person's: 24).
    // (A joiner or a selector that is part of an emoji stays: without it a family falls apart into its people, and
    // some emoji turn into the plain signs they are made from.)
    const HIDDEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]/u;
    /** Is this code point a picture (an emoji, a sign that can be drawn as one, a skin tone)? Roughly: it only decides whether a joiner or a selector beside it stays. */
    const picto = (cp) => (cp >= 0x1f000 && cp <= 0x1faff) || (cp >= 0x2190 && cp <= 0x21ff) || (cp >= 0x2300 && cp <= 0x23ff) || (cp >= 0x25a0 && cp <= 0x27bf)
        || (cp >= 0x2900 && cp <= 0x297f) || (cp >= 0x2b00 && cp <= 0x2bff) || [0xa9, 0xae, 0x203c, 0x2049, 0x2122, 0x2139, 0x24c2, 0x3030, 0x303d, 0x3297, 0x3299].includes(cp);
    /** Words without what cannot be seen in them: direction marks and overrides, and characters of no width (but for an emoji's own). */
    function seenOnly(s) {
        if (!HIDDEN.test(s)) return s;                        // (nearly every name: nothing to take out)
        const cps = Array.from(s);
        let out = '', last = 0;                               // last: the code point kept last
        for (let i = 0; i < cps.length; i++) {
            const cp = cps[i].codePointAt(0);
            if (HIDDEN.test(cps[i])) {
                const next = i + 1 < cps.length ? cps[i + 1].codePointAt(0) : 0;
                const stays = (cp === 0xfe0f && (picto(last) || next === 0x20e3))                           // an emoji's selector (and a keycap's)
                    || (cp === 0x200d && (picto(last) || last === 0xfe0f) && picto(next))                   // the joiner between two emoji
                    || (cp >= 0xe0020 && (last === 0x1f3f4 || last >= 0xe0020));                            // the letters of a flag that is spelt out
                if (!stays) continue;
            }
            out += cps[i]; last = cp;
        }
        return out;
    }
    /** A name with nothing unseen in it, its spaces single, to a length: as typed, with no word list (the name of this device's own person, a name the word filter is about to be shown). */
    function plainName(v, n) {
        const s = seenOnly(asText(v, n * 2, true)).replace(/\s+/g, ' ').trim();   // (a line break or a tab in a name is a space)
        return seenOnly(asText(s, n)).trim();                 // (again after the cut: an emoji cut in two leaves its joiner behind)
    }
    /** A name as it is kept (a person's, a group's, an inviter's): the same, starred where the word list says. */
    const asName = (v, n = 24) => plainName(NS.guard.clean(plainName(v, n * 2)), n);
    /**
     * A short tag of someone's key, to tell two people of one name apart: its first eight characters, in two groups
     * ("#a1b2 c3d4"). (v4.0: the view showed six, few enough to make a key to order in minutes.)
     */
    const shortTag = (pk) => (typeof pk === 'string' && /^[0-9a-f]{8}/.test(pk) ? `#${pk.slice(0, 4)} ${pk.slice(4, 8)}` : '');
    // v4.0: which fields a card is drawn from is the host's to say (config.cards; in the skating app: a shared session,
    // a shared guide). Its cleaner does the picking, with asText to cut each one. Whatever it hands back, only plain
    // short values go on (words, a number, a tick), so a careless cleaner still cannot let a message put something into
    // the page or fill the phone. A type the host has no cleaner for carries nothing.
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    /** The host's entry for a type of message, or null. (Its own entry only: a type named "constructor" is nobody's card.) */
    const cardOf = (type) => (typeof type === 'string' && has(CARDS, type) && CARDS[type] && typeof CARDS[type] === 'object' ? CARDS[type] : null);
    const OWN_TYPES = ['chat', 'poll', 'image', 'react', 'delete', 'rename', 'vote', 'attach', 'legacy', 'archive'];
    /** One of the host's cards: never a type the engine keeps for itself, whatever the host listed. */
    const hostCard = (type) => (OWN_TYPES.includes(type) ? null : cardOf(type));
    /** The type a message is kept under: one of the host's cards, else plain words. */
    const typeOf = (type) => (hostCard(type) ? type : 'chat');
    /** Can people say "I'm going" on this message? (a card whose host says so) */
    const goes = (msg) => !!(msg && hostCard(msg.type)?.going);
    /** What a notification says of a message: a card's own words, else the message's. */
    const cardWords = (msg) => { const w = hostCard(msg.type)?.notify; return typeof w === 'string' && w ? w : plainWords(msg.text); };
    function cleanData(type, d) {
        if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
        const card = cardOf(type);
        if (!card || typeof card.clean !== 'function') return null;
        let got = null;
        try { got = card.clean(d, (v, n) => asText(v, n, true)); } catch { return null; }
        if (!got || typeof got !== 'object' || Array.isArray(got)) return null;
        const out = {};
        for (const [k, v] of Object.entries(got).slice(0, 40)) {
            if (typeof v === 'string' ? v.length <= 2000 : (typeof v === 'number' ? Number.isFinite(v) : v === true)) out[k] = typeof v === 'string' ? tidy(v, true) : v;
        }
        return Object.keys(out).length ? out : null;
    }
    // ---------- v4.0: a photo's parts while the rest are on their way, and the limits a photo is held to ----------
    // A photo travels as numbered parts and becomes a message once every part is here. The parts used to be kept by
    // conversation and photo id alone: in a private conversation the other side could send a part under the id of my
    // own photo, and my other devices put the two together, or never finished mine. Half a photo was held for the
    // whole visit, a part could be 60 000 characters of anything, and a small file could say it was a picture 16 000
    // pixels a side (a phone's tab does not survive opening one). Now: parts are kept by who sent them and by how many
    // they said there are; the first data for a part number counts; base64 only; a part and the whole no larger than
    // the app itself sends; half a photo waits ten minutes for the rest, six of one sender at most, within a budget for
    // all that wait; and the finished picture must be a JPEG, a PNG or a WebP whose own header says at most 4096
    // pixels a side.
    // (oldPart: an app from before sealed chat sent parts of 40 000 in old-style events, read until the cut-off date.
    // idle: "waiting" is having had no part for a minute. A device catching up reads the parts of every photo of the
    // last days in whatever order the relays hand them out, so many photos of one friend are in the making at once,
    // and none of those may be dropped for being the seventh.)
    const PHOTO = { part: 14000, oldPart: 60000, chars: 40 * 14000, side: 4096, wait: 600000, idle: 60000, each: 6, held: 40000000, most: 2000 };
    const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
    const photoParts = new Map();                             // `${where}|${sender}|${photo id}|${of}` → what has come of it (this page only)
    /**
     * One part of a photo, kept with the others of the same photo from the same sender.
     * where: the conversation ('dm|<pubkey>', 'g|<group id>'); blind: keep no pixels, only that the part came (a photo
     * from someone still in Pending). → the photo's entry, or null for a part that is not one.
     */
    function photoPart(where, sender, c, meta, blind = false) {
        if (typeof c.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(c.id) || !Number.isInteger(c.of) || !(c.of >= 1 && c.of <= NS.seal.MAX_PARTS) || !Number.isInteger(c.part) || !(c.part >= 0 && c.part < c.of)) return null;
        if (typeof c.data !== 'string' || !c.data || c.data.length > (meta.sealed ? PHOTO.part : PHOTO.oldPart) || !B64.test(c.data) || !/^image\/(jpeg|png|webp)$/.test(c.mime || '')) return null;
        const now = Date.now();
        // what has waited too long goes: ten minutes since its first part; and of one sender, all but the six latest that have had no part for a minute
        const idle = new Map();
        for (const e of photoParts.values()) {
            if (now - e.at > PHOTO.wait) photoParts.delete(e.key);
            else if (now - e.last > PHOTO.idle) idle.set(e.sender, [...(idle.get(e.sender) || []), e]);
        }
        for (const l of idle.values()) l.slice(0, Math.max(0, l.length - PHOTO.each)).forEach(e => photoParts.delete(e.key));
        const key = `${where}|${sender}|${c.id}|${c.of}`;
        let a = photoParts.get(key);
        if (!a) {
            a = { key, sender, blind, parts: {}, ids: {}, of: c.of, mime: c.mime, ts: meta.ts, at: now, last: now, size: 0, w: [] };
            photoParts.set(key, a);
        }
        if (a.mime !== c.mime || has(a.parts, c.part)) return a;
        if (a.size + c.data.length > PHOTO.chars) { photoParts.delete(key); return null; }   // more than any photo of the app: none of it is kept
        a.parts[c.part] = a.blind ? true : c.data;
        a.ids[c.part] = meta.id;
        a.last = now;
        if (!a.blind) a.size += c.data.length;
        // and all that waits stays within a budget, in characters and in number (the ones that began first make room)
        let total = 0;
        for (const e of photoParts.values()) total += e.size;
        for (const e of [...photoParts.values()]) {
            if (total <= PHOTO.held && photoParts.size <= PHOTO.most) break;
            if (e !== a) { total -= e.size; photoParts.delete(e.key); }
        }
        return a;
    }
    /**
     * A photo whose parts may all be here. → null: parts still to come. false: all here, and it is not a picture this
     * app would have sent (nothing of it is kept). true: all came and none was kept (blind). Else the picture, in base64.
     */
    function photoWhole(a) {
        if (Object.keys(a.parts).length < a.of) return null;
        photoParts.delete(a.key);
        if (a.blind) return true;
        const b64 = Array.from({ length: a.of }, (_, i) => a.parts[i]).join('');
        const size = photoSize(b64);
        return size && size.w <= PHOTO.side && size.h <= PHOTO.side ? b64 : false;
    }
    /**
     * A picture's kind and size, read from its own first bytes (a JPEG's from its frame header, wherever the blocks a
     * camera writes ahead of it end): { type: 'jpeg' | 'png' | 'webp', w, h }, or null when it is none of the three.
     * The bytes decide, never the name a message gives them: a browser draws a picture by what it is.
     */
    function photoSize(b64) {
        let s;
        try { s = atob(String(b64).slice(0, PHOTO.chars)); } catch { return null; }
        const at = (i) => s.charCodeAt(i), n = s.length;
        const sized = (type, w, h) => (w >= 1 && h >= 1 ? { type, w, h } : null);
        const be32 = (i) => at(i) * 16777216 + (at(i + 1) << 16 | at(i + 2) << 8 | at(i + 3));
        if (n >= 24 && s.startsWith('\x89PNG\r\n\x1a\n') && s.slice(12, 16) === 'IHDR') return sized('png', be32(16), be32(20));
        if (n >= 30 && s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') {
            const kind = s.slice(12, 16);
            if (kind === 'VP8 ' && at(23) === 0x9d && at(24) === 0x01 && at(25) === 0x2a) return sized('webp', (at(26) | at(27) << 8) & 0x3fff, (at(28) | at(29) << 8) & 0x3fff);
            if (kind === 'VP8L' && at(20) === 0x2f) { const bits = at(21) + at(22) * 256 + at(23) * 65536 + at(24) * 16777216; return sized('webp', (bits % 16384) + 1, (Math.floor(bits / 16384) % 16384) + 1); }
            if (kind === 'VP8X') return sized('webp', 1 + (at(24) | at(25) << 8 | at(26) << 16), 1 + (at(27) | at(28) << 8 | at(29) << 16));
            return null;
        }
        if (n >= 4 && at(0) === 0xff && at(1) === 0xd8) {
            for (let i = 2; i + 9 <= n;) {
                if (at(i) !== 0xff) return null;
                const m = at(i + 1);
                if (m === 0xff) { i++; continue; }                               // (fill bytes ahead of a marker)
                if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }   // (markers with nothing after them)
                if (m === 0xd9 || m === 0xda) return null;                       // the picture's data began, or the file ended, with no frame header
                const len = at(i + 2) << 8 | at(i + 3);
                if (len < 2) return null;
                // a frame header (baseline, progressive and the rarer kinds are laid out alike): height, then width
                if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return sized('jpeg', at(i + 7) << 8 | at(i + 8), at(i + 5) << 8 | at(i + 6));
                i += 2 + len;
            }
        }
        return null;
    }

    // ---------- v3.51: what was cleared, deleted or declined here stays gone ----------
    // The relays still hold those boxes, and every start reads a few days back (joining a group, a month), so without a
    // note of it a declined invite, a deleted conversation and a cleared chat all came back by themselves. Each note
    // is a time: nothing from before it returns; anything newer is new, and shows. Kept to the latest few hundred.
    const goneKey = (kind, id) => (kind === 'group' ? `g:${id}` : `${kind}:${(state.myPublicKey || '').slice(0, 16)}:${id}`);   // kinds: dm (its messages), x (the whole thread), inv, group
    const goneAt = (key) => Number(state.gone?.[key]) || 0;
    /** v4.0: the mark of a group or room left on this device (kept with the marks above: 'left:<id>' → when). */
    const leftKey = (id) => `left:${id}`;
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
    const appLine = (c) => ['created', 'joined', 'left'].find(v => c.text === `${c.from} ${v} the group`) || null;   // → which of the three, or null
    /** Is this payload about the conversation itself (its name, timer, key, pin), not about one of its messages? */
    const structural = (c) => c.type === 'rename' || (c.type === 'react' && (c.ttlSet === 1 || c.move === 1 || c.pin === 1));
    /** Take out of a conversation here what was cleared or deleted (in another tab): what came after stays. */
    function applyGone() {
        for (const [pk, t] of Object.entries(state.dmThreads)) {
            if (!t || !Array.isArray(t.messages)) continue;
            const at = goneAt(goneKey('dm', pk));
            if (at) trimTo(t.messages, t.messages.length - afterTs(t.messages, at - 1));
            const x = goneAt(goneKey('x', pk));               // deleted (the last thing done to it, not a later clear), and nothing new since
            if (x && x >= at && !t.messages.length && state.activeDmRecipient !== pk) dropThread(pk);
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
    /**
     * An old-style event, kept until its sealed copy is made (planCopies).
     * v4.0: only one this key wrote, or a private message to it: those are all the copy-over ever copies or deletes.
     * Every old-style event on the relay used to be kept here whole, anyone's, up to 4000 of up to 64 KB each.
     */
    function rememberLegacy(ev) {
        if (state.legacySeen.has(ev.id)) return;
        const me = state.myPublicKey;
        if (!me || !(ev.pubkey === me || (ev.kind === CONFIG.KINDS.DM && (ev.tags || []).some(t => t[0] === 'p' && t[1] === me)))) return;
        state.legacySeen.set(ev.id, ev);
        if (state.legacySeen.size > 4000) state.legacySeen.delete(state.legacySeen.keys().next().value);
    }
    // ---------- v3.46: requests, invites, disappearing messages ----------
    /** v4.0: the host's inbox key, if it has one (config.inbox; the skating app: the dev's, where feedback goes), as it is now. */
    const inboxKey = () => { const k = ask(cfg.inbox); return typeof k === 'string' ? k : ''; };
    /** A conversation someone else started, not yet answered or accepted here: it waits in Pending. */
    const isRequest = (t) => !!(t && t.request && !t.accepted);
    const MAX_REQUESTS = 50, MAX_REQUEST_MSGS = 30, MAX_INVITES = 30;
    const REQUEST_CHARS = 500, PENDING_BUDGET = 200000;       // v4.0: a waiting message, and all that waits together (characters, with 200 a message for what goes with its words)
    /**
     * A flood of strangers cannot fill the device: the oldest requests go first (never the one being read).
     * v4.0: `room`: places to leave free. Room is made BEFORE a request is created: made first and capped after, the
     * new thread was the one that went (it is empty, so by its last message it was the oldest of all), and with fifty
     * requests waiting nobody new could reach this device at all.
     */
    function capRequests(room = 0) {
        const reqs = Object.entries(state.dmThreads).filter(([, t]) => isRequest(t));
        const over = reqs.length - (MAX_REQUESTS - room);
        if (over <= 0) return;
        const lastTs = (t) => (t.messages.length ? t.messages[t.messages.length - 1].ts : 0);
        reqs.filter(([pk]) => pk !== state.activeDmRecipient).sort((a, b) => lastTs(a[1]) - lastTs(b[1])).slice(0, over).forEach(([pk]) => { dropThread(pk); });
    }
    function capThread(t) {
        if (isRequest(t) && t.messages.length > MAX_REQUEST_MSGS) t.cut = 1;   // (v4.0: see accepted)
        trimTo(t.messages, isRequest(t) ? MAX_REQUEST_MSGS : CONFIG.MAX_IN_MEMORY);
        if (isRequest(t)) capPending();
    }
    /**
     * v4.0: all that waits in Pending fits one budget. Fifty requests of thirty messages each were 18 million characters
     * at their worst, past any browser's storage, and nothing could be saved after that. Over the budget every request
     * keeps its newest ten messages, then three, then one: who is waiting, and their latest words, are what stays.
     */
    function capPending() {
        const reqs = Object.values(state.dmThreads).filter(isRequest);
        const cost = () => reqs.reduce((n, t) => n + t.messages.reduce((x, m) => x + (m.text || '').length + 200, 0), 0);
        for (const keep of [10, 3, 1]) {
            if (cost() <= PENDING_BUDGET) return;
            reqs.forEach(t => { if (t.messages.length > keep) { t.cut = 1; trimTo(t.messages, keep); } });
        }
    }
    /**
     * v4.0: a conversation leaves Pending (accepted, answered, or started from here). What was kept short or held back
     * while it waited (a message marked slim, a photo marked held, a conversation marked cut: older messages let go) is
     * in the mailbox still: the window is read again and it comes in full.
     */
    function accepted(t) {
        const waited = isRequest(t), cut = !!t.cut;
        t.accepted = true; delete t.request; delete t.cut;
        if (waited) delete t.again;
        if (waited && (cut || (t.messages || []).some(m => m && (m.slim || m.held)))) rereadSoon();
    }
    let rereading = null;
    function rereadSoon() {
        if (rereading || !subscribed) return;
        rereading = setTimeout(() => { rereading = null; if (subscribed) rekeyed(true); }, 50);
    }
    /** A message that was kept short in Pending, met again in its box once the conversation is accepted: the rest of it. */
    function fillSlim(thread, msg, c, isFromMe) {
        if (!msg.slim || msg.deleted || isFromMe || isRequest(thread) || c.type === 'react' || c.type === 'delete') return;
        const type = typeOf(c.type);
        if (!msg.edited) msg.text = NS.guard.clean(asText(c.text, 2000, true));
        msg.type = type;
        msg.data = cleanData(type, c.ctx ? { ...(c.data && typeof c.data === 'object' ? c.data : {}), ctx: c.ctx } : c.data);
        dressMessage(msg, c);
        delete msg.slim;
        saveState(); notifyUpdate();
    }
    /** When a payload says it ends (unix s, within a year); else 0. */
    function expS(c) {
        const e = Number(c && c.exp);
        return Number.isInteger(e) && e > 0 && e < nowS() + 366 * 86400 ? e : 0;
    }
    /** The same in ms; else 0. */
    const expiryOf = (c) => expS(c) * 1000;
    const TTLS = [0, 3600, 86400, 604800];
    const ttlWords = (s) => ({ 3600: '1 hour', 86400: '1 day', 604800: '1 week' }[s] || 'off');
    /** The end for a new box in this conversation (unix s), or 0. */
    const ttlExp = (conv) => (conv && TTLS.includes(conv.ttl) && conv.ttl > 0 ? nowS() + conv.ttl : 0);

    // ---------- v4.0: a timer is known on every device, not only where the one message that set it was seen ----------
    // A timer lived on a device only if that device had seen the one message that set it. A new phone, a backup put
    // back, a conversation deleted and begun again, a group joined a month after: none of them had it, and what they
    // sent stayed for good on everyone else's device while everyone believed it was going. Now, beside that message:
    //   - what arrives carrying an end says which timer its sender has (hearTtl), and is believed where this device
    //     knows of no timer that someone set, or of none set in the two days before;
    //   - the timer of a private conversation that is not on this device is kept for when there is one (keptOf);
    //   - a backup and an invite carry it (exportBundle, sendInvites).
    // A timer someone SET stands for two days against what messages merely imply (TTL_HOLD): a message that crossed
    // with the change, from a device that had not heard of it yet, must not quietly undo it. And nothing is read from
    // a message WITHOUT an end: it may come from a device that has this very gap.
    const TTL_HOLD = 2 * 86400000;
    /**
     * The timer that goes with a message that lives `s` seconds: the shortest the app offers that is at least that
     * long. (A message's end is never further off than the timer it was sent under. Sent again by an app from before
     * v4.0 it keeps its first end, so the end can be nearer.)
     */
    const ttlFor = (s) => TTLS.find(t => t > 0 && t >= s - 60) || TTLS[TTLS.length - 1];
    /**
     * A timer someone set, for a conversation or for what is kept of one (holder): taken if it is the latest word
     * known here. (Where the timer known here was only heard, a set one counts unless it is more than two days older.)
     * → { changed } | null (not taken)
     */
    function setTtl(holder, ttl, ts) {
        if (!TTLS.includes(ttl) || !(ts >= (holder.ttlAt || 0) - (holder.ttlHeard ? TTL_HOLD : 0))) return null;
        const changed = (holder.ttl || 0) !== ttl;
        holder.ttl = ttl; holder.ttlAt = ts; delete holder.ttlHeard;
        return { changed };
    }
    /**
     * What a payload's end says of its sender's timer, taken where it counts (see above).
     * → { ttl, changed, over (it changes a timer someone had set here), began (there was none) } | null (nothing taken)
     */
    function hearTtl(holder, c, meta) {
        const exp = expS(c);
        if (!holder || !exp || (c.type === 'react' && c.ttlSet === 1)) return null;
        const at = holder.ttlAt || 0, set = !!at && !holder.ttlHeard;
        if (!(meta.ts > at + (set ? TTL_HOLD : 0))) return null;
        const ttl = ttlFor(exp - (Number.isInteger(meta.said) ? meta.said : Math.floor(meta.ts / 1000)));
        const changed = (holder.ttl || 0) !== ttl, began = !(holder.ttl > 0);
        holder.ttl = ttl; holder.ttlAt = meta.ts; holder.ttlHeard = 1;
        return { ttl, changed, over: set && changed, began };
    }
    /**
     * … in a conversation: quietly, with no line. Except where it changes a timer that someone had set and this
     * device knew of: then the thread says what holds now, as it says every other change of the timer. (A device that
     * was away for long, or restored from an old backup, can send under a timer that was since changed, and all the
     * others take it from its messages: they should be able to see that, and set it right.) And except where messages
     * that have no end stand above it: a conversation where things stayed begins to lose them, and nobody had said so.
     * (On a new phone there is nothing above it yet: no line there.)
     * line: false where the message that said it is from before the conversation was cleared here (nothing of then is shown).
     */
    function heardTtl(conv, c, meta, line = true) {
        const got = hearTtl(conv, c, meta);
        if (!got || !got.changed) return;
        const stayed = () => conv.messages.some(m => m && !m.system && !m.exp && !m.deleted && m.ts < meta.ts);
        if (line && Array.isArray(conv.messages) && (got.over || (got.began && stayed())) && !msgById(conv.messages, `tt${meta.id}`)) {
            insertByTs(conv.messages, { id: `tt${meta.id}`, type: 'chat', system: true, text: `Messages here now disappear after ${ttlWords(got.ttl)}`, from: '', ts: meta.ts, status: 'sent' });
        }
        saveState(); notifyUpdate();
    }
    /** A timer set by someone in the conversation: the latest one wins, and it says so in the thread. */
    function applyTtl(conv, c, meta, who, whoName) {
        const ttl = Number(c.ttl), done = setTtl(conv, ttl, meta.ts);
        if (!done) return;
        if (done.changed && !msgById(conv.messages ||= [], meta.id)) {
            const by = asText(whoName, 24);
            const line = { id: meta.id, type: 'chat', system: true, mine: who === state.myPublicKey, ts: meta.ts, status: 'sent',
                text: `${who === state.myPublicKey ? 'You' : by || 'Someone'} ${ttl ? `set messages to disappear after ${ttlWords(ttl)}` : 'turned off disappearing messages'}`, fromPubkey: who, from: by };
            insertByTs(conv.messages, line);
        }
        saveState(); notifyUpdate();
    }

    // ---------- v4.0: what is known of a private conversation that is not on this device ----------
    // Its timer and its pin. They are set by a message of their own, which can come before the conversation does (a
    // new phone reads the newest first, and of a conversation whose messages have all ended nothing else is left to
    // read): it used to be dropped. And they went with a conversation that was deleted here, though the other side
    // still had them. Now they are kept by person, and put on the conversation wherever one is made (newThread).
    const KEPT_MAX = 300, CARRIED = ['ttl', 'ttlAt', 'ttlHeard', 'pin', 'pinAt'];
    const keptKey = (pk) => `${(state.myPublicKey || '').slice(0, 16)}:${pk}`;
    /** What is kept of someone with whom there is no conversation here, or null (make: begin a record). */
    function keptOf(pk, make = false) {
        state.kept ||= {};
        const k = keptKey(pk);
        let rec = state.kept[k];
        if (rec && typeof rec === 'object') return rec;
        if (!make) return null;
        rec = state.kept[k] = {};
        capKept(k);
        return rec;
    }
    /** Anyone can send a timer: what is kept stays within KEPT_MAX people, the ones heard of longest ago making room (never `keep`, the one being written). */
    function capKept(keep = null) {
        const keys = Object.keys(state.kept || {});
        if (keys.length <= KEPT_MAX) return;
        const when = (x) => Math.max(Number(state.kept[x]?.ttlAt) || 0, Number(state.kept[x]?.pinAt) || 0);
        keys.filter(x => x !== keep).sort((a, b) => when(a) - when(b)).slice(0, keys.length - KEPT_MAX).forEach(x => { delete state.kept[x]; });
    }
    /** A private conversation begins on this device, with what was kept of it. (v4.0: under a name that is clean, wherever it came from.) */
    function newThread(pk, name, more = {}) {
        const t = { name: asName(name) || PERSON, messages: [], lastReadTs: 0, ...more };
        const rec = keptOf(pk);
        if (rec) {
            for (const f of CARRIED) if (rec[f] !== undefined && rec[f] !== null) t[f] = rec[f];
            delete state.kept[keptKey(pk)];
        }
        return (state.dmThreads[pk] = t);
    }
    /** A private conversation leaves this device (deleted, declined, pushed out of Pending): its timer and its pin are kept. */
    function dropThread(pk) {
        const t = state.dmThreads[pk];
        if (t && (t.ttlAt || t.pinAt)) {
            const rec = keptOf(pk, true);
            for (const f of CARRIED) { if (t[f] !== undefined && t[f] !== null) rec[f] = t[f]; else delete rec[f]; }
        }
        delete state.dmThreads[pk];
    }

    /**
     * Messages past their end leave this device (the relays drop their boxes by themselves).
     * v4.0: never one of mine that has not gone out. It carried its end from the moment it was typed, so a message
     * typed with no signal was swept away an hour later, unsent, without a word. It stays, marked as not delivered,
     * and gets a new end when it does go (stamped).
     */
    function purgeExpired() {
        const now = Date.now();
        let gone = 0;
        const over = (m) => m.exp && m.exp <= now && !m.localId;
        const sweep = (conv) => {
            if (!conv || !conv.messages || !conv.messages.some(over)) return;   // (most sweeps find nothing: the list stays as it is)
            const before = conv.messages.length;
            conv.messages = conv.messages.filter(m => !over(m));
            gone += before - conv.messages.length;
            // v4.5: in a room of faces nobody is remembered longer than what they said
            if (facesOf(conv) && conv.roster) { const here = new Set(conv.messages.map(m => m.fromPubkey)); for (const pk of Object.keys(conv.roster)) if (!here.has(pk)) delete conv.roster[pk]; }
        };
        Object.values(state.dmThreads).forEach(sweep);
        Object.values(state.groups).forEach(sweep);
        Object.values(state.publicRooms).forEach(sweep);      // v4.2: a room made from a name can have a timer (openRoom)
        // (v4.0: and the threads set aside for an earlier key, which were never swept: nothing there is shown, but it is all in storage)
        let aside = 0;
        for (const set of Object.values(state.dmArchive && typeof state.dmArchive === 'object' ? state.dmArchive : {})) {
            for (const t of Object.values(set && typeof set === 'object' ? set : {})) {
                if (!t || !Array.isArray(t.messages) || !t.messages.some(m => m && m.exp && m.exp <= now)) continue;
                t.messages = t.messages.filter(m => !(m && m.exp && m.exp <= now)); aside++;
            }
        }
        // v4.5: and a block on a face is over (Mutes.toggle)
        let lifted = 0;
        for (const [pk, until] of Object.entries(state.faceMutes || {})) if (!(until > now)) { delete state.faceMutes[pk]; if (state.mutedNames) delete state.mutedNames[pk]; if (state.muted.delete(pk)) lifted++; }
        if (lifted) Mutes.save();
        if (gone || aside || lifted) saveState();
        if (gone || lifted) notifyUpdate();
        if (notified.size) sweepNotified();                   // v4.3: one whose message is over
        return gone;
    }
    /** A group invite from someone: kept for Pending (one per group, the newest), never joined by itself. */
    function noteInvite(from, c, meta) {
        const g = c.g;
        if (!g || typeof g !== 'object') return;
        const secret = String(g.secret || '').toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(secret)) return;
        const at = placeOf(secret), gid = at.id;
        // already in it; a default room is joined from New, not by invite; and (v4.0) one whose id is taken here under
        // another secret could never be accepted
        if (at.here || at.room || at.clash) return;
        const was = state.invites[gid];
        if (was && was.ts >= meta.ts) return;
        if (meta.ts < goneAt(goneKey('inv', gid))) return;   // v3.51: declined here already (a newer invite to it shows again)
        const clean = (v, n, d) => asName(v, n) || d;
        const ttl = Number(g.ttl), ttlAt = Number(g.ttlAt);
        state.invites[gid] = {
            gid, secret, name: clean(g.name, 40, GROUP_NAME), pw: !!g.pw, enc: typeof g.enc === 'string' ? g.enc.slice(0, 4000) : null,
            listed: !!g.listed, owner: okPk(g.owner), from, fromName: clean(c.fromName, 24, PERSON), ts: meta.ts,
            ...(TTLS.includes(ttl) && ttlAt > 0 && ttlAt <= meta.ts + AHEAD_MS ? { ttl, ttlAt } : {})   // v4.0: the group's timer, as whoever invites has it
        };
        const ids = Object.keys(state.invites);
        if (ids.length > MAX_INVITES) ids.sort((a, b) => state.invites[a].ts - state.invites[b].ts).slice(0, ids.length - MAX_INVITES).forEach(k => delete state.invites[k]);
        saveState(); notifyUpdate();
    }

    // ---------- v4.0: no time is taken on its sender's word alone ----------
    // A sealed note's time was held to "two minutes from now" as of the moment it was read, and an old-style event's
    // not at all. So a post dated years ahead stayed last in its room (a thousand of them pushed every real message
    // out of what is kept), and its name for the group, its timer or its pin could never be changed again; one dated
    // a little ahead got a new, newest time at every start, and won again each time.
    const FAST_S = 120;                                       // a sender's clock may run a little fast
    const AHEAD_MS = 300000;                                  // a time kept on this device more than five minutes ahead of now is wrong
    /**
     * When a sealed note was written, as the app keeps it (unix s): its own time, but never later than its box can
     * have left its sender (a box's outside time is drawn from the two days before it goes out, so what is inside is
     * at most two days newer than its box: the same answer on every device, whenever the box is read), and never more
     * than a couple of minutes from now (nothing sits last in a conversation on its sender's say-so).
     */
    function noteS(r, ev) {
        const box = ev && Number.isInteger(ev.created_at) ? ev.created_at + NS.seal.SKEW + FAST_S : Infinity;
        return Math.min(r.created_at, box, nowS() + FAST_S);
    }
    /** The same in ms, to the ms within its second where the note's own time stands (msOf). */
    const noteTs = (r, ev) => { const at = noteS(r, ev); return at * 1000 + (at === r.created_at ? msOf(r.c) : 0); };
    /**
     * An old-style event's time (ms): a whole number of seconds, never more than a couple of minutes from now, and for
     * one that came inside a sealed copy never later than the copy was written (ceil, unix s). null: no such time.
     */
    const oldTs = (ev, ceil = Infinity) => (Number.isInteger(ev.created_at) && ev.created_at > 0 ? Math.min(ev.created_at, ceil, nowS() + FAST_S) * 1000 : null);
    /**
     * A conversation's times as they were saved: one that lies more than five minutes ahead of now (kept before times
     * were bounded, or while this device's clock ran ahead) is pulled back to now, once, as the saved chat is read.
     */
    function pullBack(conv, now) {
        if (!conv || typeof conv !== 'object') return;
        const back = (o, k) => { if (o && typeof o === 'object' && Number(o[k]) > now + AHEAD_MS) o[k] = now; };
        for (const k of ['lastReadTs', 'renamedAt', 'ttlAt', 'pinAt', 'nameAt', 'lateAt']) back(conv, k);
        for (const r of Object.values(conv.roster && typeof conv.roster === 'object' ? conv.roster : {})) { back(r, 'nameAt'); back(r, 'last'); }
        for (const m of Array.isArray(conv.messages) ? conv.messages : []) {
            if (!m || typeof m !== 'object') continue;
            for (const k of ['ts', 'editedAt', 'got']) back(m, k);
            if (m.reactAt && typeof m.reactAt === 'object') for (const k of Object.keys(m.reactAt)) back(m.reactAt, k);
            for (const v of Object.values(m.votes && typeof m.votes === 'object' ? m.votes : {})) back(v, 'ts');
            for (const v of Object.values(m.goingAt && typeof m.goingAt === 'object' ? m.goingAt : {})) back(v, 'ts');
        }
    }

    // ---------- v4.0: when a message reached this device ----------
    // A read mark, and the count of what is new, go by when a message was SEEN here. Its sender's time stands in for
    // that (the two are nearly always the same), except where it cannot:
    //   - dated ahead of this device's clock (its sender's runs fast): the read mark took that time, and what the
    //     others said in the minutes up to it was never counted as new;
    //   - late: it came in while this device was up to date, dated more than two days (the most a box's own time is
    //     blurred by) and ten minutes back. Its place is among the old messages, above the read mark, and it used to
    //     slip in there unseen: someone could say next week what they "said" last week. It is marked (late: the view
    //     says "sent earlier") and counts as new until the conversation is read.
    // For those two, when it came is kept on the message (got) until it has been read.
    const LATE_MS = (2 * 86400 + 600) * 1000;
    /** When a message was seen here, for read marks and counts: its own time, or when it came where that cannot stand in. */
    const seenAt = (m) => m.got || m.ts || 0;
    /**
     * Is this device up to date with the mailbox: the window read through, nothing older being paged in? Only then
     * does an old time say "late" (history read for the first time is old too, and is not news).
     */
    const upToDate = () => subscribed && readGen === state.subGeneration
        && ![...Object.values(state.groups), ...Object.values(state.publicRooms), ...Object.values(state.dmThreads)].some(c => c && c.loadingOlder);
    /**
     * A message from someone else has just been filed in a conversation: when it came, where its own time cannot say.
     * (Always after the conversation's read mark as it stands, by a millisecond if need be: it came after that was set.)
     */
    function arrived(conv, msg, meta) {
        if (msg.mine || msg.system) return;
        const now = Date.now(), came = Math.max(now, (conv.lastReadTs || 0) + 1);
        if (msg.ts > now) msg.got = came;
        else if (meta.sealed && msg.ts < now - LATE_MS && upToDate()) { msg.late = true; msg.got = came; conv.lateAt = came; }
    }
    const CID_MS = 7 * 86400000;
    /** A saved message lets go of what it no longer needs: when it came, once it has been read; the name it was sent under (cid), once no second sending of it is to be expected. */
    function shed(conv, m, now) {
        if (!m || typeof m !== 'object') return;
        if (m.got && (m.late ? m.got : m.ts || 0) <= (conv.lastReadTs || 0)) delete m.got;
        if (m.cid && !m.localId && (m.ts || 0) < now - CID_MS) delete m.cid;
    }
    /** Is this the device that holds the inbox key? */
    const holdsInbox = () => !!state.myPublicKey && state.myPublicKey === inboxKey();
    const dmsOff = () => setting('dmsAllowed') === false;

    /**
     * Every app reads every box, and trying one costs up to an ECDH (a few ms on a phone): boxes wait in a queue
     * worked through in slices of about 12 ms, so a first read of a busy month does not freeze the page.
     *
     * v4.0, work before work: the app's relay takes no box without the app's bits of work on it, but the backup relays
     * take anything, and this side tried whatever came. Before anything is spent on a box, one look at the work it
     * commits to (its nonce tag and the zeros of its id, which pool.js has checked). Boxes with the work on them go
     * first. The others wait in a line of their own (lateQueue), tried only when nothing else waits and at most
     * UNMINED_MOST of them a session: a miner that failed sends such a box now and then, and a flood of them costs
     * its sender nothing.
     */
    const wrapQueue = [], lateQueue = [];
    const UNMINED_MOST = 2000;
    const early = new Map();                                  // v4.0: boxes dated a little ahead, by id, until their time has come (at most 300)
    let earlyTimer = null;
    function holdEarly(ev) {
        if (!Number.isInteger(ev.created_at) || ev.created_at > nowS() + NS.seal.SKEW || early.has(ev.id)) return;   // (days ahead, or no time at all: nobody's clock is that wrong)
        early.set(ev.id, ev);
        if (early.size > 300) early.delete(early.keys().next().value);
        if (!earlyTimer) earlyTimer = setTimeout(tryEarly, 60000);
    }
    function tryEarly() {
        earlyTimer = null;
        const now = nowS();
        for (const [id, ev] of [...early]) if (ev.created_at <= now + AHEAD_S) { early.delete(id); queueWrap(ev); }
        if (early.size && booted) earlyTimer = setTimeout(tryEarly, 60000);
    }
    let draining = false, drainWaiters = [], unminedTried = 0, unminedLeft = 0;
    function queueWrap(ev) {
        // v4.0 (C4): a box dated more than ten minutes ahead is not opened: its time is used further on (a message is
        // never later than its box allows, and the newest boxes are what a relay sends first), and no honest box is
        // made with a time to come. It is not written down either: once its time has come it is asked for again,
        // and one that is only a little early (a sender's clock, or this one, is off) is kept here for that moment.
        // (How far back an answer reached is no longer kept here: pool.js counts it per relay, before its dedupe.)
        if (!(ev.created_at <= nowS() + AHEAD_S)) { holdEarly(ev); return; }
        // v4.0: here already since everything was last asked for (another relay sent it too, or a page overlapped the one before)
        if (!noteGot(ev)) return;
        if (state.opened.has(ev.id)) return;
        (NS.guard.eventPow(ev) >= NS.guard.POW.chat ? wrapQueue : lateQueue).push(ev);
        if (!draining) { draining = true; setTimeout(drain, 0); }
    }
    /** The next box to try: one with the work on it; failing that, one without, while this session's allowance lasts. */
    function nextWrap() {
        if (wrapQueue.length) return wrapQueue.shift();
        if (!lateQueue.length) return null;
        if (unminedTried >= UNMINED_MOST) { unminedLeft += lateQueue.length; lateQueue.length = 0; return null; }   // (left untried: not opened, not "seen")
        unminedTried++;
        return lateQueue.shift();
    }
    function drain() {
        const t0 = performance.now();
        while (performance.now() - t0 < 12) {
            const ev = nextWrap();
            if (!ev) break;
            try { handleWrap(ev); } catch (e) { console.warn(`${TAG} box skipped:`, e?.message || e); }
        }
        if (wrapQueue.length || lateQueue.length) { setTimeout(drain, 0); return; }
        draining = false;
        const w = drainWaiters; drainWaiters = [];
        w.forEach(fn => fn());
    }
    /** Resolves once every box received so far has been tried. */
    const drained = () => (draining || wrapQueue.length || lateQueue.length ? new Promise(r => drainWaiters.push(r)) : Promise.resolve());

    function handleWrap(ev) {
        if (state.opened.has(ev.id)) return;
        // groups first (a few microseconds each), then one ECDH for DMs unless that already failed for this key
        const hit = NS.seal.trial(ev, groupKeys(), state.dmTried.has(ev.id) ? null : state.mySecretKey);
        if (!hit) {
            remember(state.unopened, ev.id);
            remember(state.dmTried, ev.id);
            noteSeen(ev, false);                              // v4.0: looked at, and not mine: no relay is asked for it again
            return;
        }
        // v4.0: it opened, so it is worth the check every other box is spared (pool.js takes a box on its id alone): the
        // signature of its outside, by the one-time key it names. Without it a relay could put a real box's inside
        // under an id and a time of its own choosing, and both are used from here on. One that fails is not ours.
        let signed = false;
        try { signed = NostrTools.verifyEvent(ev); } catch {}
        if (!signed) {
            remember(state.unopened, ev.id);
            remember(state.dmTried, ev.id);
            noteSeen(ev, false);
            return;
        }
        noteSeen(ev, true);                                   // v4.0 (written down once the mailbox has been read through: see noteSeen)
        state.unopened.delete(ev.id);
        remember(state.opened, ev.id);
        if (hit.gid) {
            const keys = groupKeys().find(k => k.gid === hit.gid);
            const g = keys && (keys.into ? state.groups[keys.into] : getGroupOrRoom(hit.gid));   // v4.0: into: opened with a key the group had before it moved
            if (!g || !keys) return;
            const r = NS.seal.unseal(hit.json, () => keys.sealKey);
            if (!r || r.kind !== NS.seal.KIND.GROUP || !r.tags.some(t => t[0] === 'g' && t[1] === hit.gid)) return;
            const meta = { id: r.id, pubkey: r.pubkey, ts: noteTs(r, ev), said: r.created_at, sealed: true, wrapId: ev.id, boxKey: ev.pubkey };   // v4.0: its time, held to what its box allows (noteS)
            if (keys.into) { earlier(g, meta, r.c, keys.until); return; }
            if (r.c.type === 'legacy') { carry(r.c.ev, { group: g, at: noteS(r, ev) }); return; }
            handleGroupPayload(g, meta, r.c);
            return;
        }
        const me = state.myPublicKey;
        const r = NS.seal.unseal(hit.json, (author) => Crypto.dmKey(state.mySecretKey, author));
        if (!r || r.kind !== NS.seal.KIND.DM) return;
        const p = (r.tags.find(t => t[0] === 'p') || [])[1];
        const fromMe = r.pubkey === me;
        if (!fromMe && p !== me) return;                       // sealed to me, addressed to someone else: not a message of ours
        const other = fromMe ? p : r.pubkey;
        if (fromMe && p === me) { onNote(r.c, noteTs(r, ev)); return; }   // v4.2: from me, to me: a note to my other devices (tellMyself)
        if (!/^[0-9a-f]{64}$/.test(other || '') || other === me) return;
        const c = r.c;
        if (c.type === 'legacy') { carry(c.ev, { peer: other, at: noteS(r, ev) }); return; }
        if (c.type === 'archive') { fileArchive(other, c, r, fromMe, noteS(r, ev)); return; }
        if (c.type === 'image') return;                        // a photo's announcement (what the DM count sees while Chats is off); the photo itself comes in parts
        let isFromMe = fromMe;
        if (c.type === 'attach' && c.as !== undefined) {       // my own copy of a photo they sent me (made when old messages were copied over)
            if (!fromMe || c.as !== other) return;
            isFromMe = false;
        }
        handleDmPayload({ id: r.id, other, isFromMe, ts: noteTs(r, ev), said: r.created_at, sealed: true, wrapId: fromMe ? ev.id : null, boxKey: ev.pubkey, label: c.type === 'attach' ? `photo|${c.id}` : r.id }, c);
    }

    /**
     * An old event that came back inside a sealed copy: its own signature is
     * checked, then it is handled exactly as when it was live (same id, same
     * time), so nothing about the message changes, and duplicates fold away.
     * v4.0: ctx.at: when the copy it came in was written (unix s). The event inside is never taken for later than that
     * (anyone in a group can seal a copy of an event they dated as they liked).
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
        handleOld(ev, ctx.at);
    }

    /**
     * A record of an old DM whose signed original was no longer around, filed in its thread as it was. My own
     * records may be of either side; one from them only counts for a message they say they sent themselves
     * (their seal is signed by them: they can vouch for their own words, never for mine).
     */
    function fileArchive(other, c, r, fromMe, at) {
        const m = c.m;
        if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !/^[0-9a-f]{64}$/.test(m.id)) return;
        if (!fromMe) {
            if (m.mine !== true) return;
            c = { ...c, m: { ...m, mine: false } };
        }
        const mm = c.m;
        state.carried.add(m.id);
        if (!mm.mine && dmsOff() && !holdsInbox()) return;
        // v3.51: a record from them is held to the rules of a message from them: nothing from someone muted, a new
        // conversation waits in Pending, and a flood of strangers cannot fill the list
        const had = state.dmThreads[other];
        if (!fromMe && Mutes.has(other) && (!had || isRequest(had))) return;
        const gone = goneAt(goneKey('dm', other));
        if (gone && (at * 1000 < gone || (Number(mm.ts) || 0) < gone)) return;   // cleared or deleted here
        const asRequest = !had && !fromMe && !holdsInbox() && other !== inboxKey();
        if (asRequest) capRequests(1);                        // v4.0: the oldest request makes room for this one
        const thread = had || newThread(other, fromMe ? c.name : r.c.fromName, asRequest ? { request: true } : {});
        if (msgById(thread.messages, mm.id) || (mm.attachId && thread.messages.some(x => x.attachId === mm.attachId))) return;
        const type = mm.type === 'image' ? 'image' : typeOf(mm.type);
        const msg = {
            id: mm.id, type, text: type === 'image' ? '' : NS.guard.clean(asText(mm.text, 2000, true)),
            from: mm.mine ? state.myName : thread.name, mine: !!mm.mine,
            ts: Number(mm.ts) > 0 ? Math.min(Number(mm.ts), at * 1000) : at * 1000,   // (v4.0: at: when the record was written, as its box allows; never later)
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
        if (notified.size) setTimeout(sweepNotified, 0);      // v4.3
    }
    /** "@YourName" anywhere in the text (word-bounded, case-insensitive). conv (v4.5): in a room of faces, the names I have there, today's and yesterday's. */
    function mentionsMe(text, conv = null) {
        if (!text) return false;
        const day = facesOf(conv) && state.mySecretKey ? faceDay(Date.now()) : null;
        const names = day === null ? [state.myName] : [faceAt(conv, day).name, faceAt(conv, day - 1).name];
        return names.some(n => n && new RegExp('@' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w])', 'i').test(text));
    }
    /**
     * v3.8: a system notification for a DM or a mention while the tab is in
     * the background, if the visitor switched Notify on and the browser
     * allows it (iOS Safari does not, and says so in Settings).
     */
    // v4.3: and it is taken back: when its message is unsent or has ended, or its conversation is opened here. It stayed in
    // the phone's list with the words in it. Where messages disappear it never had to hold them: it says "New message".
    const notified = new Map();                               // 'kind|conversation' → { n, id: the message's }
    function unnotify(kind, id, msgId = null) {
        const x = notified.get(`${kind}|${id}`);
        if (!x || (msgId && x.id !== msgId)) return;
        notified.delete(`${kind}|${id}`);
        try { x.n.close(); } catch { /* gone already */ }
    }
    /** The message of any notification still up that is unsent or over by now. */
    function sweepNotified() {
        for (const [k, x] of [...notified]) {
            const kind = k.slice(0, k.indexOf('|')), id = k.slice(kind.length + 1), conv = kind === 'dm' ? state.dmThreads[id] : getGroupOrRoom(id), m = conv && msgById(conv.messages, x.id);
            if (!m || m.deleted) unnotify(kind, id);
        }
    }
    function maybeNotify(kind, id, title, body, msg = null) {
        if (setting('notifyDesktop') !== true) return;
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        if (document.visibilityState === 'visible') return;
        // v3.46: Previews off: the notification says only that something came, not who or what
        if (setting('notifyPreview') === false) { title = APP_NAME; body = kind === 'dm' ? 'New message' : 'You were mentioned'; }
        else if (msg && msg.exp) body = 'New message';
        try {
            const n = new Notification(title, { body: String(body || '').slice(0, 140), tag: `${PREFIX}-${kind}-${id}` });
            if (msg) notified.set(`${kind}|${id}`, { n, id: msg.id });
            n.onclick = () => { try { window.focus(); } catch {} n.close(); notified.delete(`${kind}|${id}`); if (typeof cfg.onOpen === 'function') cfg.onOpen(kind, id); };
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
    // (v4.0: and every other id the same message went out under: aka, see fold)
    function mapIn(x, m) { x.map.set(m.id, m); if (m.localId) x.map.set(m.localId, m); if (Array.isArray(m.aka)) for (const a of m.aka) x.map.set(a, m); }
    function unmap(x, m) {
        if (x.map.get(m.id) === m) x.map.delete(m.id);
        if (m.localId && x.map.get(m.localId) === m) x.map.delete(m.localId);
        if (Array.isArray(m.aka)) for (const a of m.aka) if (x.map.get(a) === m) x.map.delete(a);
    }
    function synced(x, list) { x.n = list.length; x.first = list[0]; x.last = list[list.length - 1]; }
    /** The message with this id (or this echo's local id; v4.0: or an id it was sent under a second time) in a conversation's list, or null. */
    function msgById(list, id) {
        if (!Array.isArray(list) || typeof id !== 'string' || !id) return null;
        const m = indexOf(list).map.get(id);
        return m && (m.id === id || m.localId === id || (Array.isArray(m.aka) && m.aka.includes(id))) ? m : null;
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
    /** v4.0: my message still on its way that was sent under this id (cid), or null. */
    const echoBy = (list, cid) => (cid ? list.find(m => m.localId && m.cid === cid) || null : null);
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
        // (v4.0: known by the id it was sent under where it has one, whenever it was typed; else by its words and time, as before)
        const echo = msg.mine ? echoBy(list, msg.cid) || echoNear(list, msg.ts, m => m.text === msg.text) : null;
        if (echo) { removeMsg(list, echo); insertByTs(list, msg); applyPending(msg, msg.fromPubkey, msg.id, group); return false; }
        insertByTs(list, msg);
        if (flooded(group, msg)) thinFlood(list, msg);
        trimTo(list, CONFIG.MAX_IN_MEMORY);
        applyPending(msg, msg.fromPubkey, msg.id, group);
        return true;
    }
    /**
     * v4.3: one person cannot bury a place open to everyone. More than a dozen messages from them within twenty seconds
     * (by the messages' own times, so that it is the same however late they are read) is a flood: what else they
     * send within ten minutes of it is marked (msg.flood). It is counted for nothing, rings nothing, and the
     * conversation shows one line for it, which opens at a tap. Of such messages the newest sixty are kept.
     */
    const FLOOD_N = 12, FLOOD_MS = 20000, FLOOD_FOR = 600000, FLOOD_KEEP = 60;
    const floods = new Map();                                 // 'group|who' → [from, to] in ms
    function flooded(group, msg) {
        if (!(group.isPublic || group.listed) || msg.mine || msg.system || !okPk(msg.fromPubkey)) return false;
        const k = `${group.id}|${msg.fromPubkey}`, span = floods.get(k);
        if (!(span && msg.ts >= span[0] && msg.ts <= span[1])) {
            // (theirs around it, itself among them, in time order: is there a stretch of twenty seconds with it in and too many?)
            const list = group.messages, near = [];
            let i = afterTs(list, msg.ts - FLOOD_MS);
            for (; i < list.length && list[i].ts < msg.ts + FLOOD_MS; i++) if (list[i].fromPubkey === msg.fromPubkey && !list[i].system) near.push(list[i].ts);
            if (!near.some((t, n) => n >= FLOOD_N && t >= msg.ts && near[n - FLOOD_N] <= msg.ts && t - near[n - FLOOD_N] < FLOOD_MS)) return false;
            floods.set(k, [Math.min(span ? span[0] : Infinity, msg.ts - FLOOD_FOR), Math.max(span ? span[1] : 0, msg.ts + FLOOD_FOR)]);
        }
        msg.flood = true;
        return true;
    }
    function thinFlood(list, msg) {
        const theirs = list.filter(m => m.flood && m.fromPubkey === msg.fromPubkey);
        for (const m of theirs.slice(0, Math.max(0, theirs.length - FLOOD_KEEP))) removeMsg(list, m);
    }
    /** Is this person flooding some open place right now? */
    const isFlooding = (pk) => [...floods].some(([k, span]) => k.endsWith(`|${pk}`) && Date.now() >= span[0] && Date.now() <= span[1]);

    // ---------- v4.0: one message that went out twice ----------
    // A message whose first sending did arrive, though this app was never told so, can go out again later under a new
    // id and a new time: the others then had it twice. Every message now carries a name of its own that stays the same
    // however often it is sent (cid: random, made when the message is typed; an app from before v4.0 neither sends nor
    // reads it). A second arrival from the same author under the same name is no new message: it becomes one more id
    // of the message already here (aka), so that a reaction, an edit or an unsend addressed to either id finds it.
    const newCid = () => Crypto.randomHex(8);
    const okCid = (v) => (typeof v === 'string' && /^[0-9a-f]{8,32}$/.test(v) ? v : null);
    /**
     * id: a message that has just arrived; cid: the name it was sent under; same(m): is m by the same author?
     * → true when it is another sending of a message already in the conversation (which is now known by this id too).
     */
    function fold(conv, id, cid, same, author) {
        const list = conv.messages;
        const first = list.find(m => m.cid === cid && !m.localId && same(m));
        if (!first || first.id === id) return false;
        if (!Array.isArray(first.aka)) first.aka = [];
        if (first.aka.includes(id)) return true;
        if (first.aka.length < 4) {                           // (no app sends one message six times; past that it is still not shown again)
            first.aka.push(id);
            indexOf(list).map.set(id, first);
            applyPending(first, author, id);                  // what was held for this id while only the other was known
            saveState(); notifyUpdate();
        }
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
    function applyEdit(msg, text, ts, conv = null) {
        if (msg.deleted || msg.type !== 'chat') return false;
        if ((msg.editedAt || 0) >= ts) return false;
        msg.text = NS.guard.clean(asText(text, 2000, true));
        msg.editedAt = ts;
        msg.edited = true;
        if (!msg.mine && !msg.system) { if (mentionsMe(msg.text, conv)) msg.mention = true; else delete msg.mention; }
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
    /** author: who wrote msg (its unsend counts only from them). id (v4.0): the id it was held under, where that is not the message's first (fold). */
    function applyPending(msg, author, id = msg.id, conv = null) {
        const list = pendingReacts.get(id);
        if (list) {
            pendingReacts.delete(id);
            list.forEach(r => {
                if (r.emoji === GOING) { if (goes(msg) && !msg.deleted && setGoingAt(msg, r.pk, r.on, okAt(msg, r.at), r.ts || 0)) { setReaction(msg, r.pk, GOING, r.on); capGoing(msg); } }   // v3.50
                else setReaction(msg, r.pk, r.emoji, r.on, r.ts);
            });
        }
        const k = `${id}|${author}`;                          // v3.51: only what its author asked for
        if (pendingDeletes.has(k)) { pendingDeletes.delete(k); if (!msg.system) markDeleted(msg); }
        const ed = pendingEdits.get(k);
        if (ed) { pendingEdits.delete(k); if (!msg.system) applyEdit(msg, ed.text, ed.ts, conv); }
        const pv = pendingVotes.get(id);                      // v3.48
        if (pv) { pendingVotes.delete(id); pv.forEach(x => castVote(msg, x.pk, x.picks, x.ts)); }
        const first = wordsFirst.get(id);                     // v4.3: which boxes my own newest word on it is in
        if (first) { wordsFirst.delete(id); first.forEach(([what, w]) => keepWord(msg, what, w)); }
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
        // v4.0: the times are capped. The time of a reaction that is gone is still what keeps its older "on" from
        // bringing it back when history is read again (v3.51), so it is kept while there is room, and is the first to go.
        if (ts != null) capMarks(msg.reactAt, (k) => msg.reactAt[k], (k) => !(msg.reacts?.[k.slice(0, -65)] || []).includes(k.slice(-64)), (k) => k.slice(-64) === state.myPublicKey);
        return true;
    }
    /**
     * v4.0: what people leave on one message (a vote each, a "going" mark each, the time of each reaction) is kept to
     * MARKS_MAX entries. Each was one entry per key that ever sent one, without end: a few thousand throwaway keys
     * could swell one message of a main room until the saved chat no longer fitted the browser's storage, on every
     * device in that room. First to go are the entries that no longer say anything (`gone`: a vote or a reaction taken
     * back), oldest first, then the oldest of the rest; never my own.
     */
    const MARKS_MAX = 300;
    function capMarks(map, when, gone, mine) {
        const keys = Object.keys(map);
        if (keys.length <= MARKS_MAX) return;
        const rank = (k) => (gone(k) ? 0 : 1);
        keys.filter(k => !mine(k)).sort((a, b) => rank(a) - rank(b) || (when(a) || 0) - (when(b) || 0)).slice(0, keys.length - MARKS_MAX).forEach(k => { delete map[k]; });
    }
    /**
     * v4.0: what someone took back (a reaction, a vote, a "going" mark) is kept as that, with its time, so that the
     * older word it undid cannot count again when history is read once more (v3.51, v3.56). Once no reading can bring
     * that older word back (the window read is 30 days, and a box's time is blurred by 2), the note has nothing left
     * to guard: it goes when the saved chat is next loaded.
     */
    const UNDONE_MS = 35 * 86400000;
    function forgetUndone(m) {
        if (!m || typeof m !== 'object') return;
        const old = Date.now() - UNDONE_MS;
        if (m.reactAt && typeof m.reactAt === 'object') {
            for (const k of Object.keys(m.reactAt)) if (m.reactAt[k] < old && !(m.reacts?.[k.slice(0, -65)] || []).includes(k.slice(-64))) delete m.reactAt[k];
            if (!Object.keys(m.reactAt).length) delete m.reactAt;
        }
        if (m.votes && typeof m.votes === 'object') for (const k of Object.keys(m.votes)) if (!(m.votes[k]?.picks || []).length && (m.votes[k]?.ts || 0) < old) delete m.votes[k];
        if (m.goingAt && typeof m.goingAt === 'object') for (const k of Object.keys(m.goingAt)) if ((m.goingAt[k]?.ts || 0) < old && !(m.reacts?.[GOING] || []).includes(k)) delete m.goingAt[k];
    }
    /** (after the mark itself and its place among the reactions are set) */
    const capGoing = (msg) => { if (msg.goingAt) capMarks(msg.goingAt, (k) => msg.goingAt[k].ts, (k) => !(msg.reacts?.[GOING] || []).includes(k), (k) => k === state.myPublicKey); };

    /**
     * Someone in a group: the name they wrote most recently (by when they wrote it, not by when it reached this phone:
     * history arrives newest first and from several relays, so a name used to flip back to an old one, v3.48), and
     * when they last wrote (`quiet`: an older app's invisible member, whose name counts but whose time does not).
     */
    function trackMember(group, name, pubkey, ts) {   // name: cleaned by the caller (asName)
        if (!pubkey) return;
        if (!group.roster) group.roster = {};
        let entry = group.roster[pubkey];
        if (!entry) {
            const pks = Object.keys(group.roster);
            if (pks.length >= 500) {                          // v3.51: made by anyone who sends anything: kept to the ones heard from last
                let oldest = pks[0];
                for (const pk of pks) if ((group.roster[pk].nameAt || 0) < (group.roster[oldest].nameAt || 0)) oldest = pk;
                delete group.roster[oldest];
            }
            entry = { name: PERSON };
        }
        // v4.3: when someone last wrote is not kept with them (`last` was, and invites were sorted by it: a "last active"
        // list by another name, and it outlived the messages themselves). nameAt is when the name they have was first met.
        const nm = asText(name, 24);
        if (nm && (ts || 0) >= (entry.nameAt || 0) && (nm !== entry.name || !entry.nameAt)) { entry.name = nm; entry.nameAt = ts || 0; }
        group.roster[pubkey] = entry;
    }

    /** Members of a group by name, me excluded (UI shows "you" separately). v3.48: nobody is shown online or last seen. */
    function getRoster(groupId) {
        const group = getGroupOrRoom(groupId);
        if (!group?.roster) return [];
        // (v4.5: in a room of faces, whoever has something standing there: yesterday's faces are nobody now)
        const here = facesOf(group) ? new Set(group.messages.map(m => m.fromPubkey)) : null;
        return Object.entries(group.roster)
            .filter(([pk]) => pk !== state.myPublicKey && (!here || here.has(pk)))
            .map(([pubkey, m]) => ({ pubkey, name: m.name || PERSON, muted: Mutes.has(pubkey) }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    // ========== DMs ==========
    function handleDm(event, ts) {
        const pTag = (event.tags || []).find(t => t[0] === 'p');
        if (!pTag) return;
        const isFromMe = event.pubkey === state.myPublicKey;
        const isForMe = pTag[1] === state.myPublicKey;
        if (!isForMe && !isFromMe) return;
        const otherPubkey = isFromMe ? pTag[1] : event.pubkey;
        if (!isFromMe && !holdsInbox() && dmsOff()) return;
        const plain = Crypto.decryptDm(event.content, state.mySecretKey, otherPubkey);
        if (!plain) return;
        let c;
        try { c = JSON.parse(plain); } catch { return; }
        handleDmPayload({ id: event.id, other: otherPubkey, isFromMe, ts, said: event.created_at }, c);
    }

    /**
     * A DM payload, from an old kind-4 event or a sealed rumor.
     * meta: { id, other (the thread's pubkey), isFromMe, ts (ms, as the app keeps it), said (v4.0: the time its author wrote
     *         on it, unix s), sealed, wrapId (my own copy's box), label (its wrap-key label) }
     */
    function handleDmPayload(meta, c) {
        const { other: otherPubkey, isFromMe, ts } = meta;
        const me = state.myPublicKey;
        // ✉️ DMs disabled: silently drop INCOMING private messages (no
        // thread, no notification — senders aren't told). Your own sent
        // DMs still echo so conversations you start keep working. The dev
        // inbox is the exception: a device holding the dev key exists to
        // receive, whatever the privacy switch says.
        if (!isFromMe && !holdsInbox() && dmsOff()) return;
        const existing = state.dmThreads[otherPubkey];
        // v3.46: someone blocked (muted) reaches me only in a conversation I had already accepted
        if (!isFromMe && Mutes.has(otherPubkey) && (!existing || isRequest(existing))) return;
        // v3.46: an invite to a group waits in Pending; it is never a message (Allow DMs off: dropped above)
        if (c.type === 'react' && c.invite === 1) { if (!isFromMe && !Mutes.has(otherPubkey)) noteInvite(otherPubkey, c, meta); return; }
        // v4.0: the timer, from what is said (before a message past its end is let go: it still says there is one). With
        // no conversation here it goes into what is kept of this person, for when there is one.
        if (existing) heardTtl(existing, c, meta, !(ts < goneAt(goneKey('dm', otherPubkey))));
        else if (expS(c) && hearTtl(keptOf(otherPubkey, true), c, meta)) saveState();
        // v3.46: a disappearing conversation's boxes carry their end; one already past it is not shown at all
        const expMs = expiryOf(c);
        if (expMs && expMs <= Date.now()) return;
        // a reaction, edit, unsend or timer for a conversation this device does not have: park what can wait, make no empty thread
        if (ts < goneAt(goneKey('dm', otherPubkey)) && !structural(c)) return;   // v3.51: cleared or deleted here
        if (!existing && (c.type === 'react' || c.type === 'delete')) {
            const by = isFromMe ? me : otherPubkey;
            if (isFromMe) wordRead({ messages: [] }, c, meta, 'me', ts);   // v4.3
            // v4.0: a timer or a pin for a conversation that is not here is kept for when there is one (keptOf), and a
            // vote or an "I'm going" waits for its message as a reaction does. All four used to be dropped, so a new
            // phone, which reads the newest first, got the conversation without them.
            if (c.type === 'react' && (c.ttlSet === 1 || c.pin === 1)) {
                const rec = keptOf(otherPubkey, true);
                if (c.ttlSet === 1) setTtl(rec, Number(c.ttl), ts); else onControl(rec, c, by, ts, 'dm');
                if (!Object.keys(rec).length) delete state.kept[keptKey(otherPubkey)];
                saveState();
            } else if (c.type === 'react' && (c.going === 1 || c.vote === 1)) onControl({}, c, by, ts, 'dm');
            else if (typeof c.to === 'string' && c.to) {
                if (c.type === 'delete') parkDelete(c.to, by);
                else if (c.edit === 1 && typeof c.text === 'string') parkEdit(c.to, { pk: by, text: asText(c.text, 2000, true), ts });
                else if (REACTIONS.includes(c.e)) park(c.to, { pk: by, emoji: c.e, on: !!c.on, ts });
            }
            return;
        }
        let whole = null;
        if (!existing) {
            // v3.46: a conversation someone else starts waits in Pending until I answer or accept it. Not on the dev's
            // own device (the inbox exists to receive), and not for the dev's key (a reply to feedback I sent)
            const asRequest = !isFromMe && !holdsInbox() && otherPubkey !== inboxKey();
            if (asRequest && c.type === 'attach') {
                // v4.0: a part of a photo from someone new is no conversation yet: the request is made when the photo
                // is whole. (Half a photo used to leave an empty request in Pending, and now that a new request makes
                // the oldest one go, one stray part could have pushed a real request out.)
                whole = photoPart(`dm|${otherPubkey}`, otherPubkey, c, meta, true);
                if (!whole) return;
                if (c.part === c.of - 1) whole.ts = ts;
                if (Object.keys(whole.parts).length < whole.of) return;
            }
            if (asRequest) capRequests(1);                    // v4.0: the oldest request makes room for this one
            newThread(otherPubkey, isFromMe ? c.toName : c.fromName, asRequest ? { request: true } : {});
        }
        const thread = state.dmThreads[otherPubkey];
        if (!thread) return;
        if (isFromMe && thread.request) accepted(thread);   // I wrote in it: it is mine now
        if (!isFromMe && c.fromName && ts >= (thread.nameAt || 0)) { thread.name = asName(c.fromName) || thread.name; thread.nameAt = ts; }   // v3.51: the newest name they wrote (history comes in any order)
        const known = c.type === 'attach' ? null : msgById(thread.messages, meta.id);   // (a photo's part: see below)
        if (known) { fillSlim(thread, known, c, isFromMe); return; }
        if (c.type === 'react' && c.ttlSet === 1) { applyTtl(thread, c, meta, isFromMe ? me : otherPubkey, isFromMe ? state.myName : thread.name); return; }
        const mineW = (label) => (meta.sealed && isFromMe && meta.wrapId ? { l: label, ids: [['me', meta.wrapId]] } : null);

        // A photo arrives as numbered parts (a relay event is capped at 64 KB);
        // it becomes one image message once every part is here. v3.43: its id is
        // the last part's, on every device, whatever order the parts came in.
        if (c.type === 'attach') {
            const side = (m) => m.attachId === c.id && !!m.mine === isFromMe;
            const had = thread.messages.find(side);
            // v4.0: this photo is here already, whole (or unsent): its parts are not collected again at every start. (Its
            // last part used to be passed over for carrying the photo's own id, so a photo whose pixels the saved chat
            // had let go never got them back, and the other parts of every recent photo were held for the whole visit.)
            if (had && !had.localId && (had.deleted || had.data?.src)) return;
            // v4.0: of a photo from someone still in Pending nothing is kept but that there is one
            const blind = !isFromMe && isRequest(thread);
            if (had && blind) return;
            const a = whole || photoPart(`dm|${otherPubkey}`, isFromMe ? me : otherPubkey, c, meta, blind);
            if (!a) return;
            if (c.part === c.of - 1) { a.ts = ts; const re = sanitizeRe(c.re); if (re) a.re = re; }
            if (meta.sealed && isFromMe && meta.wrapId && a.w.length < 2 * NS.seal.MAX_PARTS) a.w.push(['me', meta.wrapId, ...partOf(`photo|${c.id}`, 'me', c.part, meta.boxKey)]);
            const b64 = photoWhole(a);
            if (!b64) return;                                 // parts still to come, or not a picture this app would have sent
            // a re-sealed old photo names the id it always had (mid); never one another message here already uses
            const taken = typeof c.mid === 'string' ? msgById(thread.messages, c.mid) : null;
            const id = (typeof c.mid === 'string' && /^[0-9a-f]{64}$/.test(c.mid) && !(taken && taken.attachId !== c.id)) ? c.mid : a.ids[a.of - 1];
            if (meta.sealed) state.carried.add(`photo|${otherPubkey}|${c.id}`);
            const echo = isFromMe ? thread.messages.find(m => m.localId && m.type === 'image' && m.attachId === c.id) : null;
            if (echo) {
                settle(echo, true, { id }, a.w.length ? { l: `photo|${c.id}`, ids: a.w, of: a.of } : null);   // v4.0: as when a relay said OK (what waited for it is applied)
            } else if (b64 === true) {
                // every part came and none was kept: a line stands for the photo until the conversation is accepted
                if (!had) {
                    const msg = { id, attachId: c.id, type: 'image', text: '', from: thread.name, mine: false, ts: a.ts, data: { expired: true }, held: 1, status: 'sent' };
                    if (meta.sealed) msg.sealed = true;
                    if (expMs) msg.exp = expMs;
                    insertByTs(thread.messages, msg); applyPending(msg, otherPubkey);
                    if (typeof c.mid !== 'string') arrived(thread, msg, meta);
                    if (!isRequest(thread)) rereadSoon();     // (accepted while its parts were coming in)
                }
            } else {
                // (an expired placeholder of the same photo gets its pixels back)
                const was = thread.messages.find(side);
                const msg = { id: was ? was.id : id, attachId: c.id, type: 'image', text: '', from: isFromMe ? state.myName : thread.name, mine: isFromMe, ts: was ? was.ts : a.ts, data: { src: `data:${a.mime};base64,${b64}` }, status: 'sent' };
                if (meta.sealed) msg.sealed = true;
                if (expMs) msg.exp = expMs;
                if (a.w.length) msg.w = { l: `photo|${c.id}`, ids: a.w, of: a.of };
                if (a.re) msg.re = a.re;
                if (was) {
                    for (const k of ['reacts', 'reactAt', 're', 'w', 'exp']) if (was[k] !== undefined && msg[k] === undefined) msg[k] = was[k];
                    removeMsg(thread.messages, was); insertByTs(thread.messages, msg);   // (same id and time: the same place)
                }
                else { insertByTs(thread.messages, msg); applyPending(msg, isFromMe ? me : otherPubkey); if (typeof c.mid !== 'string') arrived(thread, msg, meta); }   // (mid: an old photo sealed again: history, never news)
            }
            capThread(thread);
            saveState();
            notifyUpdate();
            return;
        }

        if (isFromMe) wordRead(thread, c, meta, 'me', ts);   // v4.3
        if (onControl(thread, c, isFromMe ? me : otherPubkey, ts, 'dm')) return;   // v3.48
        if (c.type === 'react' && c.edit === 1) {             // v3.45: an edit of a message by the same side
            if (typeof c.to !== 'string' || typeof c.text !== 'string') return;
            const target = msgById(thread.messages, c.to);
            if (!target) { parkEdit(c.to, { pk: isFromMe ? me : otherPubkey, text: asText(c.text, 2000, true), ts }); return; }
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

        const cid = okCid(c.cid);
        if (cid && fold(thread, meta.id, cid, (m) => !!m.mine === isFromMe, isFromMe ? me : otherPubkey)) return;   // v4.0: the same message, sent a second time
        const echo = isFromMe ? echoBy(thread.messages, cid) || echoNear(thread.messages, ts, m => m.text === c.text) : null;
        const type = typeOf(c.type);
        // v4.0: what a stranger sends waits in Pending as words only, and few of them: no card, no poll, 500 characters
        // (fifty strangers could fill the phone before anyone had said yes to one of them). A message kept short this
        // way is marked (slim), and gets the rest when the conversation is accepted and its box is read again.
        const waits = !isFromMe && isRequest(thread);
        const data = cleanData(type, c.ctx ? { ...(c.data && typeof c.data === 'object' ? c.data : {}), ctx: c.ctx } : c.data);
        const msg = {
            id: meta.id, type,
            text: NS.guard.clean(asText(c.text, waits ? REQUEST_CHARS : 2000, true)),
            from: isFromMe ? state.myName : thread.name,
            mine: isFromMe, ts, data: waits ? null : data, replyTo: sanitizeReplyRef(c.replyTo), status: 'sent'
        };
        if (waits && (data || c.type === 'poll' || (typeof c.text === 'string' && c.text.length > REQUEST_CHARS))) msg.slim = 1;
        if (cid) msg.cid = cid;
        if (meta.sealed) { msg.sealed = true; const w = mineW(meta.label || meta.id); if (w) msg.w = w; }
        if (expMs) msg.exp = expMs;
        const re = sanitizeRe(c.re);                          // v3.47
        if (re) msg.re = re;
        dressMessage(msg, waits ? { sticker: c.sticker } : c);   // v3.48: a sticker, or a poll
        let fresh = false;
        if (echo) removeMsg(thread.messages, echo);
        else fresh = !isFromMe;
        insertByTs(thread.messages, msg);
        arrived(thread, msg, meta);                           // v4.0: when it reached this device, where its own time cannot say
        capThread(thread);
        applyPending(msg, isFromMe ? me : otherPubkey);

        // (v4.0: the read mark is when it was seen here, never its sender's clock: see seenAt)
        if (!isFromMe && seenAt(msg) > (thread.lastReadTs || 0) && state.activeDmRecipient === otherPubkey && state.viewOpen && document.visibilityState === 'visible') thread.lastReadTs = seenAt(msg);
        // (a request rings nothing: it waits in Pending)
        if (fresh && (ts > bootTs || msg.late) && !Mutes.has(otherPubkey) && !isRequest(thread) && !quiet('dm', otherPubkey)) maybeNotify('dm', otherPubkey, thread.name, msg.sticker ? 'sent a sticker' : msg.type === 'poll' ? 'made a poll' : cardWords(msg), msg);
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
        const clean = (v, n) => asText(NS.guard.clean(asText(v, n * 2, true)).replace(/\s+/g, ' ').trim(), n).trim();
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
        v[pk] = { picks: ok, ts };                            // (no picks: taken back, and kept as that: an older vote read later must not count again, v3.56)
        capMarks(v, (k) => v[k].ts, (k) => !(v[k].picks || []).length, (k) => k === state.myPublicKey);   // v4.0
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
            if (target) { if (goes(target) && !target.deleted && setGoingAt(target, pk, !!c.on, okAt(target, c.at), ts)) { setReaction(target, pk, GOING, !!c.on); capGoing(target); saveState(); notifyUpdate(); } }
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
        const x = ttlExp(kind === 'dm' ? state.dmThreads[convId] : getGroupOrRoom(convId));
        if (x) p.exp = x;
        const r = kind === 'dm' ? await publishDm(convId, p) : await publishToGroup(convId, p);
        return { ok: !!r.ok, w: r.w || null };
    }
    /**
     * v4.3: my newest word of a kind on a message: the wording it has now, my vote, whether and when I am going. An older
     * one is over the moment a newer one is out, and its box is taken off the relays: every wording a message ever had,
     * and every change of mind, stayed there, also after the message itself was unsent. msg.also: what → { l, ids, ts }
     * (as msg.w, with when it was said).
     */
    const whosOf = (kind, convId) => (kind === 'dm' ? [convId, 'me'] : ['g']);
    function newWord(kind, convId, msg, what, w, ts) {
        if (!w || !Array.isArray(w.ids)) return;
        const was = msg.also && msg.also[what];
        if (was && was.ts > ts) return;
        msg.also = { ...(msg.also || {}), [what]: { l: w.l, ids: w.ids, ts } };
        saveState();
        if (was && was.l !== w.l) dropWraps(was, whosOf(kind, convId)).catch(() => {});
    }
    /** One of my own read back from a relay (said on another device of mine, or before this one had the chat): which box it is in. */
    function wordRead(conv, c, meta, who, ts) {
        if (!meta.sealed || !meta.wrapId || c.type !== 'react' || typeof c.to !== 'string') return;
        const what = c.edit === 1 ? 'edit' : c.vote === 1 ? 'vote' : c.going === 1 ? 'going' : null;
        if (!what) return;
        const w = { l: meta.id, ids: [[who, meta.wrapId]], ts }, msg = msgById(conv.messages, c.to);
        if (msg) return keepWord(msg, what, w);
        // (history comes newest first: the message itself may still be on its way: applyPending)
        const l = wordsFirst.get(c.to) || [];
        l.push([what, w]);
        wordsFirst.set(c.to, l.slice(-20));
        if (wordsFirst.size > 300) wordsFirst.delete(wordsFirst.keys().next().value);
    }
    const wordsFirst = new Map();                             // message id → [[what, its boxes]], met before the message
    function keepWord(msg, what, w) {
        const was = msg.also && msg.also[what];
        if (msg.deleted || (was && was.ts >= w.ts)) return;
        msg.also = { ...(msg.also || {}), [what]: w };
    }
    /**
     * The time of a change made here: now, and always later than the one before it. v3.56: what is done here shows at once
     * and is taken back if no relay takes it. Two quick taps can be answered in any order, so each takes back only itself:
     * the first one failing late used to undo the second one that worked.
     */
    const after = (last) => Math.max(Date.now(), (last || 0) + 1);
    /** "I'm going" on a shared session (v3.50: and when, [from, to] in minutes inside the session), or not any more. */
    async function setGoing(kind, convId, msgId, on, at = null) {
        const { msg } = findMsg(kind, convId, msgId);
        if (!msg || !goes(msg) || msg.localId || msg.deleted || convOf(kind, convId)?.closed) return false;
        const me = state.myPublicKey, when = on ? okAt(msg, at) : null;
        const was = msg.goingAt?.[me] ? { ...msg.goingAt[me] } : null, wasOn = !!msg.reacts?.[GOING]?.includes(me), mark = after(was?.ts);
        setGoingAt(msg, me, !!on, when, mark);
        setReaction(msg, me, GOING, !!on); saveState(); notifyUpdate();
        const { ok, w } = await publishControl(kind, convId, { e: 'going', going: 1, to: msgId, on: on ? 1 : 0, ...(when ? { at: when } : {}) });
        if (ok) newWord(kind, convId, msg, 'going', w, mark);
        if (!ok && msg.goingAt?.[me]?.ts === mark) {
            if (was) msg.goingAt[me] = was; else if (msg.goingAt) delete msg.goingAt[me];
            setReaction(msg, me, GOING, wasOn); saveState(); notifyUpdate();
        }
        return ok;
    }
    /** A poll: the question and 2 to 6 answers, one pick each unless it allows several. */
    async function sendPoll(kind, convId, q, opts, multi = false, reIds = null) {
        const conv = convOf(kind, convId), poll = sanitizePoll({ q, opts, multi });
        if (!conv || conv.closed || !poll) return false;
        const verdict = await NS.guard.check(wordsToCheck([poll.q, ...poll.opts].join(' \n ')), kind === 'dm' ? { remote: false } : moderationOpts(conv));
        if (!verdict.ok) { Notify.toast('That poll will not fly here. Keep it friendly.', 'error', 3000); return false; }
        const text = `Poll: ${poll.q}`;                       // what an app from before v3.48 shows
        const payload = kind === 'dm' ? { type: 'poll', text, poll, fromName: state.myName, toName: conv.name, cid: newCid() } : { type: 'poll', text, poll, from: state.myName, cid: newCid() };
        applyReply(payload, reIds, conv);
        const exp = ttlExp(kind === 'dm' ? conv : getGroupOrRoom(convId));
        if (exp) payload.exp = exp;
        const localId = 'local_' + Crypto.randomHex(6);
        insertByTs(conv.messages, { id: localId, localId, cid: payload.cid, type: 'poll', text, data: poll, from: state.myName, fromPubkey: state.myPublicKey, mine: true, ts: Date.now(), status: 'pending', payload, ...(payload.re ? { re: payload.re } : {}), ...(exp ? { exp: exp * 1000 } : {}) });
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
        const mark = after(was?.ts);
        castVote(msg, me, clean, mark); saveState(); notifyUpdate();
        const { ok, w } = await publishControl(kind, convId, { e: 'vote', vote: 1, to: pollId, picks: clean });
        if (ok) newWord(kind, convId, msg, 'vote', w, mark);
        if (!ok && msg.votes?.[me]?.ts === mark) { if (was) msg.votes[me] = was; else delete msg.votes[me]; saveState(); notifyUpdate(); }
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
        const mark = after(was.pinAt);
        conv.pin = { to: msgId, until, by: state.myPublicKey }; conv.pinAt = mark;
        saveState(); notifyUpdate();
        const { ok } = await publishControl(kind, convId, { e: 'pin', pin: 1, to: msgId, until, on: 1 });
        if (!ok && conv.pinAt === mark) { conv.pin = was.pin; conv.pinAt = was.pinAt; saveState(); notifyUpdate(); }
        return ok;
    }
    async function unpin(kind, convId) {
        const conv = convOf(kind, convId);
        if (!conv?.pin || conv.closed) return false;
        const was = { pin: conv.pin, pinAt: conv.pinAt || 0 };
        const mark = after(was.pinAt);
        conv.pin = null; conv.pinAt = mark;
        saveState(); notifyUpdate();
        const { ok } = await publishControl(kind, convId, { e: 'pin', pin: 1, to: was.pin.to, on: 0 });
        if (!ok && conv.pinAt === mark) { conv.pin = was.pin; conv.pinAt = was.pinAt; saveState(); notifyUpdate(); }
        return ok;
    }
    /** The pin on show, if any (one that ran out is gone). */
    function pinOf(kind, convId) {
        const conv = convOf(kind, convId), p = conv?.pin;
        if (!p || (p.until && p.until <= nowS())) return null;
        const m = msgById(conv.messages, p.to);               // v4.0: under the id the message has here (it may have been pinned by the id of its second sending: fold)
        return m && m.id !== p.to ? { ...p, to: m.id } : p;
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
        // v4.0: back to its default is kept as a setting, with its time, not dropped: another tab's older save that
        // still had the old setting brought it back (and one that lacked a new setting dropped it). At most 300: the
        // defaults go first, oldest first.
        state.notif[k] = { mode, until: mode === 'off' && until > Date.now() ? until : 0, at: Date.now() };
        const keys = Object.keys(state.notif);
        if (keys.length > 300) {
            const isBase = (x) => (state.notif[x].mode === (x.startsWith('dm:') ? 'all' : 'mentions') ? 0 : 1);
            keys.filter(x => x !== k).sort((x, y) => isBase(x) - isBase(y) || (state.notif[x].at || 0) - (state.notif[y].at || 0)).slice(0, keys.length - 300).forEach(x => delete state.notif[x]);
        }
        saveState(true); notifyUpdate();
    }
    const quiet = (kind, id) => notifOf(kind, id).mode === 'off';

    function findMsg(kind, convId, msgId) {
        const list = kind === 'dm' ? state.dmThreads[convId]?.messages : getGroupOrRoom(convId)?.messages;
        const msg = msgById(list, msgId);
        return { list, msg: msg && msg.id === msgId ? msg : null };
    }
    /**
     * v4.0: was this message of a group or room written under another chat key than this device has now? (Only those
     * name their author's key. A private conversation belongs to its key and is set aside whole when the key changes.)
     */
    const byOtherKey = (m) => okPk(m.fromPubkey) && m.fromPubkey !== state.myPublicKey;
    /** Toggle my reaction on a delivered message (optimistic; rolled back if no relay takes it). */
    async function react(kind, convId, msgId, emoji) {
        if (!REACTIONS.includes(emoji)) return false;
        const { msg } = findMsg(kind, convId, msgId), conv = convOf(kind, convId);
        // v3.51: not in a closed group, and not in a request: a reaction there told them you had read it, and accepted them
        if (!msg || msg.localId || msg.deleted || msg.system || conv?.closed || (kind === 'dm' && isRequest(conv))) return false;
        const me = state.myPublicKey, k = `${emoji}|${me}`;
        const on = !(msg.reacts?.[emoji] || []).includes(me);
        const wasAt = msg.reactAt?.[k], mark = after(wasAt);
        setReaction(msg, me, emoji, on, mark);
        saveState(); notifyUpdate();
        const payload = { type: 'react', to: msgId, e: emoji, on: on ? 1 : 0, text: on ? emoji : '', from: state.myName, fromName: state.myName };
        const rexp = ttlExp(kind === 'dm' ? state.dmThreads[convId] : getGroupOrRoom(convId));
        if (rexp) payload.exp = rexp;
        const { ok } = kind === 'dm' ? await publishDm(convId, payload) : await publishToGroup(convId, payload);
        if (!ok && msg.reactAt?.[k] === mark) {               // no relay took it: as it was, and its time with it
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
    /* v4.0: again: the page that asked for this may have gone before anyone was told (the view writes the wish down, and
     * asks again at the next start): a message that reads as unsent here already is told to the others all the same.
     * quiet: nobody is looking, or it will be tried again: no word about a try that failed. */
    async function unsend(kind, convId, msgId, { again = false, quiet: hush = false } = {}) {
        const { msg } = findMsg(kind, convId, msgId);
        if (!msg || !msg.mine || msg.localId || (msg.deleted && !again)) return false;
        if (byOtherKey(msg)) return false;                    // v4.0: written under another chat key: nobody would take an unsend for it from this one
        const sealed = !!msg.sealed, w = msg.w, before = { ...msg };
        markDeleted(msg);
        saveState(); notifyUpdate();
        const payload = { type: 'delete', to: msgId, text: '', from: state.myName, fromName: state.myName };
        const uexp = ttlExp(kind === 'dm' ? state.dmThreads[convId] : getGroupOrRoom(convId));
        if (uexp) payload.exp = uexp;
        const r = kind === 'dm' ? await publishDm(convId, payload) : await publishToGroup(convId, payload);
        if (!r.ok) {
            // v3.56: nobody was told, so everyone else still has it: it must not look unsent here
            for (const k of Object.keys(msg)) delete msg[k];
            Object.assign(msg, before);
            saveState(); notifyUpdate();
            if (!hush) Notify.toast('Could not unsend it, the others still see it. Try again when you are online.', 'error', 4500);
            return false;
        }
        try {
            // v4.0: every box it went out in, wherever this device has it from (dropWraps looks for them by their keys);
            // a request the own relay did not take is owed to it (the outbox)
            if (sealed) {
                await dropWraps(w || { l: before.type === 'image' && before.attachId ? `photo|${before.attachId}` : msgId, ids: [] }, whosOf(kind, convId));
                for (const x of Object.values(before.also || {})) await dropWraps(x, whosOf(kind, convId));   // v4.3: and the wording it was changed to
                delete msg.also; saveState();                 // (kept until here: closed in the middle, the next try still knows of them)
            } else if (/^[0-9a-f]{64}$/.test(msgId)) {
                const d = await signAndSend({ kind: 5, content: 'unsent', tags: [['e', msgId]], created_at: nowS() }, NS.guard.POW.chat, { keep: true });
                await NS.pool.publishOnce(NS.pool.CLEANUP, d.event);   // an old message may sit on a relay the app no longer uses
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
        if (byOtherKey(msg)) return false;                    // v4.0: see unsend
        const cap = Math.min(2000, Math.max(CONFIG.MAX_MESSAGE_LENGTH, (msg.text || '').length));
        const text = String(newText || '').trim().slice(0, cap);
        if (!text || text === msg.text) return false;
        const verdict = await NS.guard.check(wordsToCheck(text), kind === 'dm' ? { remote: false } : moderationOpts(getGroupOrRoom(convId)));
        if (!verdict.ok) { Notify.toast('That edit will not fly here. Keep it friendly.', 'error', 3000); return false; }
        const before = { text: msg.text, edited: msg.edited, editedAt: msg.editedAt };
        const mark = after(msg.editedAt);
        msg.text = text; msg.edited = true; msg.editedAt = mark;
        saveState(); notifyUpdate();
        const payload = { type: 'react', e: 'edit', edit: 1, on: 0, to: msgId, text, from: state.myName, fromName: state.myName };
        const eexp = ttlExp(kind === 'dm' ? state.dmThreads[convId] : getGroupOrRoom(convId));
        if (eexp) payload.exp = eexp;
        const r = kind === 'dm' ? await publishDm(convId, payload) : await publishToGroup(convId, payload);
        if (!r.ok) {
            if (msg.editedAt === mark) {
                Object.assign(msg, before);
                if (!before.edited) { delete msg.edited; delete msg.editedAt; }
            }
            saveState(); notifyUpdate();
            Notify.toast('The edit did not go out. Your message is as it was.', 'error', 3500);
        } else {
            if (msg.editedAt === mark && payload.stamp) msg.editedAt = payload.stamp.at * 1000 + payload.stamp.ms;   // (v3.56: to the ms, as the others read it)
            newWord(kind, convId, msg, 'edit', r.w, payload.stamp ? payload.stamp.at * 1000 + payload.stamp.ms : mark);   // v4.3: the wording before this one leaves the relays
            saveState();
        }
        return r.ok;
    }

    /**
     * v4.0: the boxes something went out in, found on the app's own relay by the keys that signed them. Those keys are
     * made from my chat key and the message (seal.js wrapSecret), so every device of mine can make them again, and
     * nobody else can tell whose they are. One question, to the own relay alone, naming those keys and nothing else.
     *   label   the message's (its id; 'photo|<id>' for a photo)
     *   whos    who its boxes went to: 'g' (a group), or the other person's key and 'me'
     *   of      v4.3, a photo: how many parts it has, when known (each is signed with a key of its own: partsOf)
     * → { asked: did the relay answer (false: it could not be asked, and nothing is known), have: Map(who → [box ids]),
     *     list: [{ who, id, part, at: the box's own time }] }
     */
    async function boxesOf(label, whos, of = 0, ms = 5000) {
        const have = new Map(), keys = new Map(), list = [];
        for (const who of whos || []) for (const part of partsOf(label, of)) {
            try { keys.set(NostrTools.getPublicKey(NS.seal.wrapSecret(state.mySecretKey, keyLabel(label, who, part))), [who, part]); } catch { /* not a key: nothing was signed with it */ }
        }
        if (!keys.size || !NS.pool.isOpen(NS.pool.OWN)) return { asked: false, have, list };
        let r = null;
        try {
            r = await NS.pool.subOnce([{ kinds: [NS.seal.KIND.WRAP], authors: [...keys.keys()], limit: 500 }], (ev) => {
                const [who, part] = keys.get(ev.pubkey) || [];
                // (the relay is believed only with the signature of that key on the box: the pool checks a box's id alone)
                let signed = false;
                try { signed = !!who && NostrTools.verifyEvent(ev); } catch { /* not signed */ }
                if (!signed) return;
                if (!have.has(who)) have.set(who, []);
                if (!have.get(who).includes(ev.id)) { have.get(who).push(ev.id); list.push({ who, id: ev.id, part, at: ev.created_at }); }
            }, ms, { only: [NS.pool.OWN], detail: true, fresh: true });   // (fresh: boxes this app sent itself count too)
        } catch { /* no answer */ }
        return { asked: !!(r && r.eose), have, list };
    }
    /** The label of the one-time key a box for `who` was signed with (as seal.js makes it). part (v4.3): which part of a photo. */
    const keyLabel = (label, who, part) => `${label}${part === undefined ? '' : `|${part}`}|${who === 'me' ? state.myPublicKey : who}`;
    /** v4.3: the parts a label stands for: itself alone, as every message's boxes are signed (and those of photos from before v4.3); for a photo also its notice ('n') and each of its parts. */
    const partsOf = (label, of) => (String(label).startsWith('photo|') ? [undefined, 'n', ...Array.from({ length: of > 0 && of <= NS.seal.MAX_PARTS ? of : NS.seal.MAX_PARTS }, (_, i) => i)] : [undefined]);
    /** v4.3: a box of a photo of mine, read back: → [its part] if it was signed with the key of that part, [] if with the one key all of them shared before. */
    function partOf(label, who, part, boxKey) {
        try { return NostrTools.getPublicKey(NS.seal.wrapSecret(state.mySecretKey, keyLabel(label, who, part))) === boxKey ? [part] : []; } catch { return []; }
    }
    /**
     * One request to delete a box (NIP-09), signed by the one-time key that signed it: the one place such a request is
     * made and sent. It names what it deletes as a sealed box (['k', '1059']), is owed to the own relay until that relay
     * has it, and the box it names is no longer owed there itself. v4.3: one box in each, and a time from the last two
     * hours (never before the box's own, where that is known).
     */
    function requestDelete(label, id, at = 0) {
        unowed.add(id); if (unowed.size > 3000) unowed.delete(unowed.values().next().value);
        if (typeof NS.pool.paid === 'function') NS.pool.paid([id]);
        const sk = NS.seal.wrapSecret(state.mySecretKey, label), now = nowS(), from = Math.min(now, Math.max(now - 7200, Number(at) || 0));
        return signAndSendWith({ kind: 5, content: '', tags: [['e', id], ['k', String(NS.seal.KIND.WRAP)]], created_at: from + Math.floor(Math.random() * (now - from + 1)) }, sk, NS.guard.POW.chat, { keep: true, l: label });
    }
    /**
     * v4.3: several of them go out a moment apart. One request used to name all the boxes of a key, and the requests
     * came in the same instant, with the time of that instant: a relay read from it which two boxes were the copies of
     * one private message, and which were one photo. What is to be done is written down first (later): closed in the
     * middle, the app goes on with it at its next start. list: [[the key's label, box id, the box's time], …]
     */
    const erasing = new Set();
    async function erase(list) {
        if (!list.length) return;
        const k = await later({ do: 'erase', list, t: Date.now() });
        eraseNow(k, list);
    }
    async function eraseNow(k, list) {
        if (erasing.has(k)) return;
        erasing.add(k);
        try {
            for (let i = 0; i < list.length; i++) {
                if (i) await sleep(300 + Math.random() * (list.length > 6 ? 700 : 2200));
                await requestDelete(...list[i]);
            }
            await unlater(k);
        } catch (e) { console.warn(`${TAG} could not ask for a deletion:`, e?.message || e); }
        erasing.delete(k);
    }
    /**
     * NIP-09 for my own sealed boxes. w: { l: label, ids: [[who, box id, (v4.3) its part of a photo], …], of: a photo's parts }
     * v4.0, unsend from any device: a device that only read the message back knows its own copy's box and not the
     * other person's (it could not open that one), so that box stayed on the relays for good. The boxes are looked
     * for by their keys first (whos: who the message went to), and what is found goes with what was known. With the
     * own relay out of reach, what is known goes now and the looking is done when it is back (later, below).
     */
    async function dropWraps(w, whos = []) {
        if (!w || !w.l || !Array.isArray(w.ids)) return;
        const known = w.ids.filter(([who, id]) => typeof who === 'string' && /^[0-9a-f]{64}$/.test(id || ''));
        const all = [...new Set([...whos, ...known.map(x => x[0])])], boxes = new Map();
        const found = await boxesOf(w.l, all, w.of);
        for (const [who, id, part] of known) boxes.set(id, [keyLabel(w.l, who, part), id, 0]);
        for (const x of found.list) boxes.set(x.id, [keyLabel(w.l, x.who, x.part), x.id, x.at]);
        if (!found.asked) await later({ do: 'drop', l: w.l, whos: all, of: w.of, had: [...boxes.keys()] });
        await erase([...boxes.values()]);
    }

    // ---------- v4.0: what waits for the own relay to be asked ----------
    // Two things can only be decided by the own relay, and it may be out of reach when they come up: whether a message
    // deleted before it was known to have left did leave after all (discard), and which boxes an unsent message went
    // out in (dropWraps). They are written down (the table kv, row "later": no words of any message, only the labels
    // its boxes' keys are made from) and looked at again in every round of sending again, in one tab at a time.
    let laterQ = Promise.resolve();
    /** → a promise of the job's name, once it is written down */
    function later(job) {
        const k = Crypto.randomHex(6);
        // (one after another: two unsends in the same breath each read the list before the other has written it)
        laterQ = laterQ.then(async () => {
            const jobs = (await kvGet('later')) || [];
            jobs.push({ ...job, k });
            await kvPut('later', jobs.slice(-60));
        }).catch(() => {});
        return laterQ.then(() => k);
    }
    /** ... and it is done. */
    function unlater(k) {
        laterQ = laterQ.then(async () => { await kvPut('later', ((await kvGet('later')) || []).filter(j => j.k !== k)); }).catch(() => {});
        return laterQ;
    }
    /** → is it done with? (false: the own relay could still not say, or the others could not be told) */
    async function doLater(j) {
        if (j && j.do === 'erase') {
            if (!Array.isArray(j.list)) return true;
            // (under way in this tab, or a moment ago in another: left to it. Else its page was closed in the middle)
            if (!erasing.has(j.k) && !(Date.now() - j.t < 60000)) eraseNow(j.k, j.list);
            return false;                                      // (it takes itself off the list)
        }
        if (!j || typeof j.l !== 'string' || !Array.isArray(j.whos)) return true;
        const found = await boxesOf(j.l, j.whos, j.of);
        if (!found.asked) return false;
        if (j.do === 'drop') {
            const had = new Set(j.had || []);
            await erase(found.list.filter(x => !had.has(x.id)).map(x => [keyLabel(j.l, x.who, x.part), x.id, x.at]));
            return true;
        }
        if (j.do === 'discard') {
            // (sure: a relay is known to have taken some of it, wherever that relay is)
            if (!found.have.size && !j.sure) return true;      // it never left: nothing to take back
            // it had left after all: gone is what was asked for, so it is unsent for everyone
            if (typeof j.id === 'string' && j.id) {
                const payload = { type: 'delete', to: j.id, text: '', from: state.myName, fromName: state.myName };
                const r = j.kind === 'dm' ? await publishDm(j.conv, payload) : await publishToGroup(j.conv, payload);
                if (!r.ok && (j.kind === 'dm' || getGroupOrRoom(j.conv))) return false;
                // here too: this device does not hear what it says itself. Read back from the relay since (the app was
                // opened again), it is in the list as sent; still to be read back, it is unsent when it shows up.
                const m = msgById(j.kind === 'dm' ? state.dmThreads[j.conv]?.messages : getGroupOrRoom(j.conv)?.messages, j.id);
                if (!m) parkDelete(j.id, state.myPublicKey);
                else if (m.mine && !m.deleted) { markDeleted(m); saveState(); notifyUpdate(); }
            }
            await dropWraps({ l: j.l, of: j.of, ids: [...found.list.map(x => [x.who, x.id, ...(x.part === undefined ? [] : [x.part])]), ...(Array.isArray(j.had) ? j.had : [])] }, j.whos);
            return true;
        }
        return true;
    }
    async function runLater() {
        if (!NS.pool.isOpen(NS.pool.OWN)) return;
        const jobs = (await kvGet('later')) || [];
        if (!jobs.length) return;
        const left = [];
        for (const j of jobs) {
            let done = false;
            try { done = await doLater(j); } catch (e) { console.warn(`${TAG} later:`, e?.message || e); }
            if (!done && (j.n = (j.n || 0) + 1) < 40) left.push(j);
        }
        const now = (await kvGet('later')) || [];             // (what was written down while this ran stays)
        await kvPut('later', [...left.filter(x => now.some(y => y.k === x.k)), ...now.filter(x => !jobs.some(y => y.k === x.k))]);   // (v4.3: one that finished meanwhile took itself off)
    }

    /**
     * Page older history in from the relays. v3.43: the mailbox is shared, so
     * a page is older boxes of everyone (opened here only when ours), repeated
     * until this conversation gains something or the relays run out.
     *
     * v4.0: one time marked how far back every relay had been asked in both mailboxes: the lowest time of any box
     * from anywhere. A page of photo parts and a page of small boxes reach back very different stretches, and so do
     * two relays, so whichever reached further took the mark with it and what lay between was never asked for. And
     * "nothing came" ended a conversation's history for the session, also when nobody had answered.
     *   - Each relay is asked for each mailbox from where its own last answer for that mailbox ended (olderAt).
     *   - A relay that did not answer could not be asked: the button stays. History has ended only when our own
     *     relay and every other one that is connected have said they hold nothing older, in both mailboxes.
     *   - An edit or an unsend can carry a time up to two days older than its message: once the conversation has
     *     gained something the reading goes on two days below that before it stops (while this tap's pages last).
     * Where it starts: boxes this device looked at on an earlier visit are not sent again by themselves, so the
     * first page is the newest boxes there are; after a first read on this device, in which everything of the
     * month passed through this page, it starts below that month.
     * → how many messages the conversation gained.
     */
    const olderAt = new Map();        // 'relay|mailbox' → where that relay's answers for that mailbox have got to (this page only)
    const OLDER_ROUNDS = 6, OLDER_TAIL = 4;
    async function loadOlder(kind, convId) {
        const conv = kind === 'dm' ? state.dmThreads[convId] : getGroupOrRoom(convId);
        if (!conv || conv.historyDone || conv.loadingOlder) return 0;
        conv.loadingOlder = true; notifyUpdate();
        const before = conv.messages.length;
        const pixels = () => conv.messages.reduce((n, m) => n + (m.type === 'image' && m.data && m.data.src ? 1 : 0), 0);
        const hadPixels = pixels();
        const gained = () => conv.messages.length > before || pixels() > hadPixels;
        const boxes = [NS.seal.MAILBOX, NS.seal.BULK];
        const start = firstRead || hourUp(nowS() + AHEAD_S);
        let asked = true, ended = false, level = 0;
        try {
            const silent = new Set();                         // relays that did not answer in this tap: not waited for twice
            let gainedAt = null;
            for (let round = 0; round < OLDER_ROUNDS + OLDER_TAIL; round++) {
                if (gainedAt === null && round >= OLDER_ROUNDS) break;
                const relays = NS.pool.RELAYS.filter(u => NS.pool.isOpen(u) && !silent.has(u));
                const jobs = [];
                for (const url of relays) for (const box of boxes) {
                    const key = `${url}|${box}`;
                    if (!olderAt.has(key)) olderAt.set(key, cursorAt(start));
                    const c = olderAt.get(key);
                    if (c.end) continue;
                    jobs.push(pageOf(url, box, c, null, OLDER_PAGE, 8000).then((ok) => { if (!ok) { silent.add(url); asked = false; } }));
                }
                if (!jobs.length) break;
                await Promise.all(jobs);
                await drained();
                // how far back everyone who answers has been asked, and whether any of them holds more
                const open = relays.filter(u => !silent.has(u)).flatMap(u => boxes.map(b => olderAt.get(`${u}|${b}`)));
                const going = open.filter(c => c && !c.end);
                level = going.length ? Math.max(...going.map(c => c.until)) : 0;
                if (!going.length) { ended = true; break; }
                if (gainedAt === null && gained()) gainedAt = level;
                if (gainedAt !== null && level <= gainedAt - NS.seal.SKEW) break;
            }
            if (silent.size) { try { NS.pool.checkAlive(); } catch {} }   // a relay that says nothing may be a dead line: found out, it is dialled again
            // every relay that is connected has answered "no more" in both mailboxes, our own among them (it keeps
            // everything: with it away, nobody can say the history has ended)
            const all = NS.pool.RELAYS.filter(u => NS.pool.isOpen(u));
            if (!all.includes(NS.pool.OWN)) asked = false;
            ended = asked && all.every(u => boxes.every(b => olderAt.get(`${u}|${b}`)?.end));
            // old-style history, while it is still read: from our relay, naming nobody
            if (legacyOpen() && conv.messages.length === before) {
                const oldest = conv.messages.find(m => !m.localId);
                const until = hourUp(oldest ? Math.floor(oldest.ts / 1000) - 1 : nowS());
                const r = await NS.pool.subOnce([{ kinds: [kind === 'dm' ? CONFIG.KINDS.DM : CONFIG.KINDS.GROUP], until, limit: 300 }], handleIncoming, 8000, { only: [NS.pool.OWN], fresh: true, all: true, detail: true });
                if (!r.eose) { asked = false; ended = false; }
            }
        } catch { asked = false; ended = false; }
        conv.loadingOlder = false;
        const added = conv.messages.length - before;
        if (added === 0 && !gained()) {
            if (ended) conv.historyDone = true;
            // (the button stays: it says why nothing came, in a word)
            else if (!asked) Notify.toast('Could not look further back just now. Try again in a moment.', 'info', 3500);
            else if (level) Notify.toast(`Nothing earlier yet, back to ${new Date(level * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}. Tap again to look further.`, 'info', 4000);
        }
        saveState(); notifyUpdate();
        return added;
    }

    // ========== v3.9: BACKUP (everything that makes this device "you", for another device) ==========
    /** v4.0: the host's own part of a backup (config.backup.extras), never under one of the chat's own names. */
    function hostExtras() {
        const x = cfg.backup && typeof cfg.backup.extras === 'function' ? cfg.backup.extras() : null;
        if (!x || typeof x !== 'object' || Array.isArray(x)) return {};
        const { app, v, exportedAt, identity, muted, groups, rooms, contacts, ...rest } = x;
        return rest;
    }
    const CONTACTS_MAX = 500;
    /**
     * v4.0: a backup also says, of each group: who made it (or that this device could not tell), whether it is on the
     * public list and was put there by this key, its timer, that it was closed for this person, and the id and keys it
     * had before it moved. And whom this person talks to (key, name, timer). None of that was in it, so after a
     * restore the maker of a group could neither remove anyone nor take the group off the list, a member could not
     * follow a move (or followed whoever claimed to have made the group), every timer was forgotten, and a message
     * from an old friend waited in Pending like a stranger's. An app from before v4.0 reads the fields it knows and
     * passes over the rest; a backup made by one simply lacks them.
     */
    function exportBundle() {
        const timer = (c) => (TTLS.includes(c.ttl) && c.ttlAt > 0 ? { ttl: c.ttl, ttlAt: c.ttlAt } : {});
        const groups = {};
        for (const [id, g] of Object.entries(state.groups)) {
            const x = { name: g.name, secret: g.secret, hasPassword: !!g.hasPassword, inviteEnc: g.inviteEnc || null, createdAt: g.createdAt || Date.now(), ...timer(g) };
            if (!unsettled(g)) x.owner = g.owner;
            if (g.listed) { x.listed = true; if (g.listedBy) x.listedBy = true; }
            if (g.closed) { x.closed = g.closed; x.closedBy = g.closedBy || null; }
            if (typeof g.movedFrom === 'string') x.movedFrom = g.movedFrom;
            if (Array.isArray(g.prev) && g.prev.length) x.prev = g.prev.slice(0, PREV_MAX);
            groups[id] = x;
        }
        return {
            app: APP, v: 1, exportedAt: new Date().toISOString(),
            identity: { sk: Crypto.bytesToHex(state.mySecretKey), name: state.myName },
            ...hostExtras(),                             // v4.0: the host's own (the skating app: its settings and saved sessions), where they always stood
            muted: [...state.muted],
            groups,                                      // private groups: name + secret (the history replays from the relays)
            rooms: Object.values(state.publicRooms).map(r => r.roomKey).filter(Boolean),
            named: Object.values(state.publicRooms).filter(r => r.named).map(namedOf),   // v4.2: rooms made from a name (openRoom)
            contacts: Object.entries(state.dmThreads).filter(([pk, t]) => okPk(pk) && t && !isRequest(t)).slice(-CONTACTS_MAX).map(([pk, t]) => ({ pk, name: t.name || PERSON, ...timer(t) }))
        };
    }
    /**
     * Writes the backup into this browser's storage; the caller reloads the page so every module starts from it.
     * v4.0: everything is checked and built first, then written: the chat, the block list, the host's own part, and the
     * key last. Until v4.0 the key went in first, so a backup that could not be used (a damaged group in it, a full
     * store) had already replaced this device's key, which is kept nowhere else. And from the moment it is written
     * nothing here saves any more (freeze): the chat that runs on until the reload used to put its own state back.
     * → { ok, groups: how many were added, skipped: entries that are not a group, contacts (v4.0): conversations brought back } | { ok: false, error }
     */
    function importBundle(text) {
        let b;
        try { b = JSON.parse(text); } catch { return { ok: false, error: 'not valid JSON' }; }
        if (!b || b.app !== APP || b.v !== 1) return { ok: false, error: `not a ${APP_NAME} backup` };
        const sk = String(b.identity?.sk || '').toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(sk)) return { ok: false, error: 'no chat key inside' };
        let pk;
        try { pk = NostrTools.getPublicKey(Crypto.hexToBytes(sk)); } catch { return { ok: false, error: 'no chat key inside' }; }
        const identity = JSON.stringify({ sk, pk, name: plainName(b.identity.name, 24) || null });
        const muted = Array.isArray(b.muted) ? JSON.stringify(b.muted.filter(x => typeof x === 'string' && /^[0-9a-f]{64}$/i.test(x))) : null;
        if (stateLoaded) saveState(true);                     // what the chat holds right now is part of what the backup is added to
        let was, json, added = 0, skipped = 0, people = 0;
        const timer = (x) => { const ttl = Number(x.ttl), ttlAt = Number(x.ttlAt); return TTLS.includes(ttl) && ttlAt > 0 && ttlAt <= Date.now() + AHEAD_MS ? { ttl, ttlAt } : {}; };
        try {
            was = { chat: localStorage.getItem(CONFIG.STORAGE_KEY), muted: localStorage.getItem(CONFIG.MUTED_KEY) };
            let chat = null;
            try { chat = JSON.parse(was.chat || '{}'); } catch {}
            if (!chat || typeof chat !== 'object' || Array.isArray(chat)) chat = {};
            if (!chat.groups || typeof chat.groups !== 'object') chat.groups = {};
            const rooms = chat.publicRooms && typeof chat.publicRooms === 'object' ? chat.publicRooms : {};
            const roomSecrets = [...Object.values(chat.publicRoomSecrets || {}), ...Object.values(state.publicRoomSecrets || {}), ...mainRooms().map(r => r.secret)];
            for (const [id, g] of Object.entries(b.groups && typeof b.groups === 'object' ? b.groups : {})) {
                // A group is its secret and its id is made from it. An entry whose two do not match (a damaged file, or
                // one made to plant a group under another's id) is left out, and so is a main room's key posing as a
                // private group; the rest of the backup is still good.
                // (v4.0: nor one whose secret is not a whole one, which no key opens; nor one under a main room's id, joined
                // here or not; nor one whose id is a group's here under another secret: one id is one conversation, see placeOf)
                const secret = g && typeof g === 'object' ? String(g.secret || '').toLowerCase() : '';
                if (!/^[0-9a-f]{64}$/.test(secret) || Crypto.deriveGroupId(secret) !== id || rooms[id] || roomId(id) || roomSecrets.includes(secret)) { skipped++; continue; }
                if (chat.groups[id]) { if (chat.groups[id].secret !== secret) skipped++; continue; }
                if (chat.gone && typeof chat.gone === 'object') delete chat.gone[leftKey(id)];   // (left here once: the backup brings it back on purpose)
                const grp = { id, name: asName(g.name, 40) || GROUP_NAME, secret, hasPassword: !!g.hasPassword, inviteEnc: typeof g.inviteEnc === 'string' ? g.inviteEnc : null, roster: {}, messages: [], connected: false, lastReadTs: 0, createdAt: Number(g.createdAt) > 0 ? Number(g.createdAt) : Date.now(), ...timer(g) };
                // v4.0: what a backup made from v4.0 on also says of a group (see exportBundle). Where it does not say who
                // made the group, that is asked of the group's history, read in full when the app starts again (seekMaker).
                if (okPk(g.owner) || g.owner === 'unknown') grp.owner = g.owner; else grp.seek = 1;
                if (g.listed === true) { grp.listed = true; if (g.listedBy === true) grp.listedBy = true; }
                if (g.closed === 'removed' || g.closed === 'moved') { grp.closed = g.closed; grp.closedBy = asName(g.closedBy, 24) || 'Someone'; }
                if (typeof g.movedFrom === 'string' && /^[0-9a-f]{12}$/.test(g.movedFrom) && g.movedFrom !== id) {
                    grp.movedFrom = g.movedFrom;
                    // (its old link leads here, and no other tab brings the old group back: unless that one is still here, to move by itself)
                    if (!chat.groups[g.movedFrom]) { if (!chat.movedGroups || typeof chat.movedGroups !== 'object') chat.movedGroups = {}; chat.movedGroups[g.movedFrom] = id; }
                }
                const prev = (Array.isArray(g.prev) ? g.prev : []).filter(x => x && typeof x === 'object' && /^[0-9a-f]{64}$/.test(x.secret || '') && Crypto.deriveGroupId(x.secret) === x.gid && Number(x.until) > 0 && !roomId(x.gid) && !roomSecrets.includes(x.secret));
                if (prev.length) grp.prev = prev.slice(0, PREV_MAX).map(x => ({ gid: x.gid, secret: x.secret, until: Number(x.until) }));
                chat.groups[id] = grp;
                added++;
            }
            chat.pendingRooms = Array.isArray(b.rooms) ? b.rooms.filter(k => typeof k === 'string' && has(PUBLIC_ROOMS, k)) : [];
            for (const n of (Array.isArray(b.named) ? b.named : []).slice(0, NAMED_MAX)) {   // v4.2
                const r = namedRoom(n);
                if (!r || rooms[r.id] || chat.groups[r.id] || roomId(r.id)) continue;
                if (!chat.publicRooms || typeof chat.publicRooms !== 'object') chat.publicRooms = {};
                chat.publicRooms[r.id] = { ...r, roster: {}, messages: [], connected: false, lastReadTs: Date.now(), createdAt: Date.now() };
            }
            // private threads belong to a key: this device's old key keeps its threads archived, the imported key's replay from the relays
            if (chat.threadsOwner && chat.threadsOwner !== pk) { chat.dmArchive = chat.dmArchive || {}; chat.dmArchive[chat.threadsOwner] = chat.dmThreads || {}; chat.dmThreads = {}; }
            chat.threadsOwner = pk;
            // v4.0: whom the backup's owner talks to: each is a conversation here again, accepted as it was, with its
            // timer. (It is empty until the relays replay what they hold of it. What matters is that the next message
            // from an old friend does not wait in Pending, unseen and unrung, like a stranger's.)
            if (!chat.dmThreads || typeof chat.dmThreads !== 'object' || Array.isArray(chat.dmThreads)) chat.dmThreads = {};
            const keptAll = chat.kept && typeof chat.kept === 'object' ? chat.kept : {};
            for (const c of (Array.isArray(b.contacts) ? b.contacts : []).slice(0, CONTACTS_MAX)) {
                const cpk = c && typeof c === 'object' ? String(c.pk || '').toLowerCase() : '';
                if (!/^[0-9a-f]{64}$/.test(cpk) || cpk === pk) continue;
                const had = chat.dmThreads[cpk];
                if (had && typeof had === 'object') {
                    if (had.request && !had.accepted) { had.accepted = true; delete had.request; people++; }
                    continue;
                }
                const k = `${pk.slice(0, 16)}:${cpk}`, rec = keptAll[k] && typeof keptAll[k] === 'object' ? keptAll[k] : {};
                const t = { name: asName(c.name, 24) || PERSON, messages: [], lastReadTs: 0, accepted: true };
                for (const f of CARRIED) if (rec[f] !== undefined && rec[f] !== null) t[f] = rec[f];          // (what this device kept of that conversation)
                const said = timer(c);
                if (said.ttlAt && said.ttlAt >= (Number(t.ttlAt) || 0)) { t.ttl = said.ttl; t.ttlAt = said.ttlAt; delete t.ttlHeard; }
                delete keptAll[k];
                if (chat.gone && typeof chat.gone === 'object') delete chat.gone[`x:${pk.slice(0, 16)}:${cpk}`];   // (deleted here once: the backup brings it back on purpose)
                chat.dmThreads[cpk] = t;
                people++;
            }
            if (added) chat.sync = null;                      // a group's history is in the whole window: it is read again from its start
            json = JSON.stringify(chat);
        } catch (e) { return { ok: false, error: e.message }; }
        freeze();
        try {
            localStorage.setItem(CONFIG.STORAGE_KEY, json);
            if (muted !== null) localStorage.setItem(CONFIG.MUTED_KEY, muted);
            if (cfg.backup && typeof cfg.backup.restore === 'function') cfg.backup.restore(b);   // v4.0: the host's own part (its settings, its saved things)
            localStorage.setItem(CONFIG.IDENTITY_KEY, identity);
        } catch (e) {
            // it did not all go in: the chat and the block list are put back as they were, the key was never touched, and the chat saves again
            const back = (key, v) => { try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, v); } catch {} };
            back(CONFIG.STORAGE_KEY, was.chat); back(CONFIG.MUTED_KEY, was.muted);
            frozen = false;
            return { ok: false, error: isQuota(e) ? 'this device\'s storage is full' : e.message };
        }
        return { ok: true, groups: added, skipped, contacts: people };
    }

    /** v4.4: a backup as the text of a file, under a password or not. */
    async function saveBackup(password = null) {
        const json = JSON.stringify(exportBundle());
        return password ? JSON.stringify({ app: APP, ...(await NS.meet.lock(json, password)) }) : json;
    }
    /** ... and put back here. → importBundle's answer, or { ok: false, locked: true } when it needs its password (wrong: true: that was not it). The caller loads the page again. */
    async function restoreBackup(text, password = null) {
        let o = null;
        try { o = JSON.parse(text); } catch { /* importBundle says why */ }
        if (o && o.app === APP && o.locked === 1) {
            if (!password) return { ok: false, locked: true };
            try { text = await NS.meet.unlock(o, password); } catch { return { ok: false, locked: true, wrong: true }; }
        }
        return importBundle(text);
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
        // v3.43: the boxes it went out in (for unsend). v4.0: kept from the first try on, sent or not: a box whose
        // answer was lost is on a relay all the same, and a later try adds its own to the list.
        if (w && Array.isArray(w.ids)) {
            if (m.w && m.w !== w && m.w.l === w.l && Array.isArray(m.w.ids)) w.ids.unshift(...m.w.ids.filter(x => !w.ids.some(y => y[1] === x[1])));
            if (w.ids.length > 200) w.ids.splice(0, w.ids.length - 200);   // (a message that fails all day on a line that comes and goes: the newest tries' boxes)
            m.w = w;
        }
        if (ok && event) {
            renamed(m, event.id); delete m.payload;
            // (every message this app sends is sealed, also one whose boxes this tab does not know because another tab
            // sent it: marked so, an unsend looks its boxes up by their keys, and never signs a request with the chat key)
            m.sealed = true;
            // v4.0: reactions, votes, "I'm going" and an unsend that came for it while it still had no id here (the
            // others had it before this device heard that a relay took it) were put aside for when it shows up, and
            // then left there: nothing looked for them when it got its id.
            applyPending(m, state.myPublicKey);
        }
    }

    // ---------- v4.0: what is kept beside the saved chat, and the outbox ----------
    let tablesP = null;
    const kvHere = new Map();                                 // (where there are no tables: for this page)
    /** The tables kept beside the saved chat (store.js: outbox, seen, kv), opened once. → a promise of them; of null where store.js is not on the page. */
    function tables() {
        if (!tablesP) tablesP = NS.store && typeof NS.store.open === 'function' ? Promise.resolve(NS.store.open(`sealed-chat-${APP}`)).catch(() => null) : Promise.resolve(null);
        return tablesP;
    }
    async function kvGet(k) { const t = await tables(); if (!t) return kvHere.has(k) ? kvHere.get(k) : null; const row = await t.get('kv', k); return row ? row.v : null; }
    async function kvPut(k, v) { const t = await tables(); if (t) await t.put('kv', { k, v }); else kvHere.set(k, v); }
    /** The lease's name: one per app on a site, made from where its chat is saved. */
    const sendLock = () => `${CONFIG.STORAGE_KEY}:send`;
    /** One tab at a time (pool.js lease): what sends something again runs inside it, so two tabs never both do. */
    const leased = (fn, opts) => (typeof NS.pool.lease === 'function' ? NS.pool.lease(sendLock(), fn, opts) : Promise.resolve().then(fn));
    /**
     * The outbox (pool.js keeps it and does the sending). What went out and the app's own relay has not said OK to is
     * owed to that relay: it is the one that keeps every box for good, and the one a device with Chats off asks
     * whether a message waits. Owed: every box of something a relay took (a message, a reaction, an edit, an unsend,
     * a photo part, my own copy of a private message); and, taken by a relay or not, what must not be lost because
     * nobody would send it a second time: the app's own lines in a group ("… joined the group") and requests to
     * delete boxes. Not owed: the boxes of something no relay took. That shows as not delivered or is taken back
     * here, and goes out again from its own words (retryMessage), perhaps under a new time.
     * r: what signAndSendWith answered. l: the label of the one-time key that signed it (to mine it again, see below).
     */
    const unowed = new Set();                                 // boxes a request to delete has named since the app was opened: never owed again
    function owing(r, l) {
        if (typeof NS.pool.owe !== 'function') return;
        const own = NS.pool.OWN;
        if (!NS.pool.isOpen(own)) NS.pool.owe(r.event, { l });    // it cannot have it: written down at once, not when the wait for answers is over
        r.detail.then((d) => {
            if (d.event.id !== r.event.id) NS.pool.paid(r.event.id);   // (the own relay wanted more work: the copy with it is the one that counts there)
            // (unsent while its answers were still awaited: it must not reach the own relay after the request that deletes it)
            if (d.acks.includes(own) || unowed.has(d.event.id) || unowed.has(r.event.id)) NS.pool.paid(d.event.id); else NS.pool.owe(d.event, { l });
        });
    }
    /** The pool asks for an owed event with more work on it (the own relay named its price when it was offered it). → the copy, or null. */
    async function mineAgain(row, bits) {
        const ev = row.ev;
        if (!affordable(bits, NS.guard.eventPow(ev))) return null;
        let sk = null;
        if (ev.pubkey === state.myPublicKey) sk = state.mySecretKey;
        else if (row.l) sk = NS.seal.wrapSecret(state.mySecretKey, row.l);
        if (!sk || NostrTools.getPublicKey(sk) !== ev.pubkey) return null;   // (signed under another chat key: it cannot be made again here)
        const mined = await NS.guard.mine({ kind: ev.kind, pubkey: ev.pubkey, created_at: ev.created_at, tags: ev.tags.filter(t => t[0] !== 'nonce'), content: ev.content }, bits);
        const copy = NostrTools.finalizeEvent(mined, sk);
        if (NS.guard.eventPow(copy) < bits) return null;
        powAsk[ev.kind] = Math.max(powAsk[ev.kind] || 0, bits);
        return copy;
    }
    /** ... and says that an owed box has a new id now: written down with its message, so that an unsend removes it too. */
    function boxMoved(row, copy) {
        if (copy.kind === NS.seal.KIND.WRAP) { noteGot(copy); noteSeen(copy, false); }   // (of my own making, like the box it is a copy of)
        if (!row.l || copy.kind !== NS.seal.KIND.WRAP) return;
        const cut = row.l.lastIndexOf('|'), label = row.l.slice(0, cut), who = row.l.slice(cut + 1);
        const to = who === state.myPublicKey ? 'me' : who;
        for (const c of [...Object.values(state.groups), ...Object.values(state.publicRooms), ...Object.values(state.dmThreads)]) {
            // (v4.3: a part of a photo: its key's label is the photo's with the part behind it)
            const m = (c?.messages || []).find(x => x.w && (x.w.l === label || label.startsWith(`${x.w.l}|`)) && Array.isArray(x.w.ids) && x.w.ids.some(y => y[1] === row.id));
            if (!m) continue;
            if (!m.w.ids.some(y => y[1] === copy.id)) { m.w.ids.push([to, copy.id, ...m.w.ids.find(y => y[1] === row.id).slice(2)]); saveState(); }
            return;
        }
    }
    /** Start of the chat: the pool is handed this side of the outbox, and the tables once they are open (they never hold the start up). */
    function startOutbox() {
        if (typeof NS.pool.outbox !== 'function') return;
        NS.pool.outbox({ remine: mineAgain, moved: boxMoved, also: sendAgain, lock: sendLock() });
        tables().then((db) => { if (db) NS.pool.outbox({ db }); });
    }

    /**
     * Mine, sign and publish one event. → { event, ok, detail }
     *   opts    v4.0: { keep: owed to the own relay whether a relay took it now or not (the outbox, above), l: the
     *           label of the one-time key `sk` was made from, mine: a box this device can open itself (see send),
     *           only (v4.2): these relays and no other }
     *   ok      the tick: a relay took it (the pool's first OK), as ever
     *   detail  v4.0, later, and never slowing the tick: who said what (pool.js publishDetailed: ok, acks, rejects, pow)
     *           of the publish that went to the own relay last, with `event`, the event that record is about (this
     *           one, or its copy with more work on it, below). It always resolves.
     *
     * v4.0: the work a relay asked for. A relay that wants more bits on an event than were mined says so in its
     * refusal ("pow: … needs 12 bits"), which nobody read: the event was simply never on that relay.
     *   - no relay took it, and one named its price: it is mined once more at that price and sent again;
     *   - a relay took it, but the app's OWN relay (the one that keeps everything) named a higher price: a copy mined
     *     at that price goes to the own relay alone. It is the same box under a second id (same one-time key, same
     *     time, same inside: every reader folds it into the first, as any message met twice).
     * The own relay's price for a kind is remembered until the page is reloaded (powAsk), so what follows is mined
     * right the first time. Never more than guard.MOST bits: a relay cannot make a phone work for minutes.
     */
    const powAsk = {};                                        // kind → the bits the own relay asked for (this page only)
    const affordable = (bits, had) => Number.isInteger(bits) && bits > had && bits <= (NS.guard.MOST || 0);
    async function signAndSendWith(template, sk, powBits, opts = {}) {
        const kind = template.kind;
        const make = async (bits) => {
            let tpl = template;
            if (bits > 0) {
                try { tpl = await NS.guard.mine({ ...template, pubkey: NostrTools.getPublicKey(sk) }, bits); }
                catch (e) { console.warn(`${TAG} PoW skipped:`, e?.message || e); }
            }
            return NostrTools.finalizeEvent(tpl, sk);
        };
        /** Put it out (to some relays `only`, or to all). → the tick, and who said what once that is known. */
        const send = (event, only) => {
            // v4.0: a box of my own making has been looked at: no relay is asked to send it back in this visit. (One I
            // can open, my own copy or a group's, is asked for once more at the next start while it is fresh, like
            // every box of mine: should this device not have kept the message, it has it again.)
            if (event.kind === NS.seal.KIND.WRAP) { noteGot(event); noteSeen(event, !!opts.mine); }
            const tick = only ? NS.pool.publish(event, undefined, { only }) : NS.pool.publish(event);
            // (a publish swapped for a stand-in, as the tests do, has no .detail: nobody is known to have taken or refused it)
            const nobody = (ok) => ({ ok: ok === true, acks: [], rejects: [], pow: 0 });
            const said = tick && tick.detail ? tick.detail : Promise.resolve(tick).then(nobody, () => nobody(false));
            return { tick, detail: said.then(d => ({ ...d, event })) };
        };
        /** What the own relay said it wants for this kind, if this event did not have it. */
        const ownAsk = (d, had) => { const r = d.rejects.find(x => x.url === NS.pool.OWN); return r && affordable(r.pow, had) ? r.pow : 0; };
        let event = await make(Math.max(powBits || 0, powAsk[kind] || 0));
        let out = send(event, opts.only);
        let ok = await out.tick;
        let detail = out.detail;
        const had = NS.guard.eventPow(event);
        if (!ok) {
            const d = await out.detail;                       // (known by now: the tick of a refusal comes with its reasons)
            if (ownAsk(d, had)) powAsk[kind] = ownAsk(d, had);
            const bits = Math.max(0, ...d.rejects.map(r => r.pow).filter(b => affordable(b, had)));
            if (bits) {
                const again = await make(bits);
                if (NS.guard.eventPow(again) >= bits) { event = again; out = send(event, opts.only); ok = await out.tick; detail = out.detail; }
            }
        } else {
            detail = out.detail.then(async (d) => {
                try {
                    const bits = ownAsk(d, had);
                    if (!bits) return d;
                    powAsk[kind] = bits;
                    const copy = await make(bits);
                    return NS.guard.eventPow(copy) >= bits ? await send(copy, [NS.pool.OWN]).detail : d;
                } catch { return d; }
            });
        }
        const sent = { event, ok, detail };
        if (opts.keep) owing(sent, opts.l);
        return sent;
    }
    const signAndSend = (template, powBits, opts) => signAndSendWith(template, state.mySecretKey, powBits, opts);

    /**
     * v3.43: mine, sign and publish a sealed pack's boxes at once. The first
     * box (theirs, or the group's) decides "sent".
     * v4.0: my own copy used to be put out once more, blindly, five seconds later if no relay had taken it. Now
     * every box of a pack that a relay took is owed to the own relay until that relay has it (the outbox, above).
     *   opts.keep   owed even when no relay took it now (one of the app's own lines)
     *   opts.only   [to, …]: send those boxes of the pack alone (a retry: the ones that are missing)
     *   opts.into   the message's list of boxes so far (its `w`): this try's boxes are added to it
     * → { ok, event: { id: <message id> }, w: { l, ids: [[who, boxId], …] } }
     */
    async function sendPack(pack, opts = {}) {
        const wraps = Array.isArray(opts.only) ? pack.wraps.filter(x => opts.only.includes(x.to)) : pack.wraps;
        const results = await Promise.all(wraps.map(x => signAndSendWith(x.tpl, x.sk, NS.guard.POW.chat, { mine: x.to === 'me' || x.to === 'g' })));
        const ok = !!results[0]?.ok;
        const w = opts.into && opts.into.l === pack.label && Array.isArray(opts.into.ids) ? opts.into : { l: pack.label, ids: [] };
        const note = (to, id) => (w.ids.some(x => x[1] === id) ? false : !!w.ids.push(pack.part === undefined ? [to, id] : [to, id, pack.part]));   // (v4.3: which part of a photo)
        results.forEach((r, i) => {
            const to = wraps[i].to;
            note(to, r.event.id);
            if (ok || opts.keep) owing(r, keyLabel(pack.label, to, pack.part));
            // a box the own relay wanted more work on is there as a copy under a second id (signAndSendWith): it is
            // written down with the first, when it is known, so that unsend removes it too
            r.detail.then((d) => { if (d.event.id !== r.event.id && note(to, d.event.id)) saveState(); });
        });
        return { ok, event: { id: pack.id }, w };
    }

    /**
     * v3.51: a box says when it was written to the ms: its second (the sealed note's time) and the ms within it,
     * taken from the same clock reading. Two messages, or a reaction and its undo, sent in the same second then keep
     * their order on every phone, whatever order their boxes arrive in. (A box made for an older time keeps it.)
     */
    // The time stays on this device's copy of the payload (payload.stamp, never sent): sent again, it is the same
    // message with the same id, so a first try that did land is not followed by a second copy (see retryMessage).
    // v4.0: and with its time a message gets its end. In a conversation with a timer a message carried the end worked
    // out when it was TYPED: typed with no signal and sent an hour later, it reached the others with minutes to live,
    // or already over. Now the end is worked out from the conversation's timer as it is at the moment the message is
    // given its time, each time it is given one (a message sent again as new, with a new time, gets a new end; one
    // whose time is kept keeps its end, so it stays the very same message). That is done here for a message of mine
    // that has not gone out yet, which is found by its payload (echoOf); anything else that is sent (a reaction, an
    // edit, a timer, a line of the app) is made and sent in one go, and its maker has just said whether it ends.
    function stamped(payload, opts) {
        if (opts.at) return [payload, opts];
        if (!payload.stamp) {
            const t = Date.now();
            payload.stamp = { at: Math.floor(t / 1000), ms: t % 1000 };
            const [conv, echo] = echoOf(payload);
            if (echo) {
                const ttl = TTLS.includes(conv.ttl) && conv.ttl > 0 ? conv.ttl : 0;   // (a main room has no timer)
                if (ttl) { payload.exp = payload.stamp.at + ttl; echo.exp = payload.exp * 1000; }
                else { delete payload.exp; delete echo.exp; }
            }
            saveState();                                      // (saved as "on its way", with its time, while it goes: closing the app now does not lose it)
        }
        const { stamp, ...wire } = payload;
        const out = { ...opts, at: stamp.at };
        if (wire.exp) out.exp = wire.exp; else delete out.exp;   // (the box's own end, which the relays go by: the message's, as it is now)
        return [{ ...wire, ms: stamp.ms }, out];
    }
    /** The message of mine that has not gone out yet and that this payload belongs to, with its conversation: [conversation, message], or [null, null]. */
    function echoOf(payload) {
        for (const conv of [...Object.values(state.groups), ...Object.values(state.publicRooms), ...Object.values(state.dmThreads)]) {
            const list = conv && conv.messages;
            if (!Array.isArray(list)) continue;
            for (let i = list.length - 1; i >= 0; i--) { const m = list[i]; if (m && m.localId && m.payload === payload) return [conv, m]; }
        }
        return [null, null];
    }
    /** send (v4.0): how it goes out, see sendPack: { keep, only, into } */
    async function publishToGroup(groupId, payload, powBits = NS.guard.POW.chat, opts = {}, send = {}) {
        const group = getGroupOrRoom(groupId);
        if (!group || !state.mySecretKey) return { ok: false };
        if (payload.exp) opts = { ...opts, exp: payload.exp };   // v3.46: relays drop the box when the message ends
        const first = payload;
        beforeFaces(group, first);
        [payload, opts] = stamped(payload, opts);
        let pack;
        try { pack = sealGroup(group, payload, opts, first); }           // (v4.5: as myself, or as my face where rooms give one)
        catch (e) { console.warn(`${TAG} could not seal:`, e?.message || e); return { ok: false }; }
        // v4.0: one of the app's own lines ("… joined the group", "… left the group") is said once and never again: with
        // no relay in reach just then it was lost, and someone who had joined was missing from the maker's list. It is
        // owed to the own relay whatever happens now.
        return sendPack(pack, payload.system === true ? { ...send, keep: true } : send);
    }

    /** opts (seal.js dm): { p: mailbox, label, at, selfOnly }; send (v4.0): how it goes out, see sendPack: { keep, only, into } */
    async function publishDm(toPubkey, payload, opts = {}, send = {}) {
        if (!/^[0-9a-f]{64}$/.test(toPubkey || '') || !state.mySecretKey) return { ok: false };
        if (payload.exp) opts = { ...opts, exp: payload.exp };   // v3.46: relays drop the box when the message ends
        // v3.46: writing anything in a conversation that waited in Pending accepts it
        const t = state.dmThreads[toPubkey];
        if (t && isRequest(t) && !(payload.type === 'react' && payload.invite === 1)) accepted(t);
        [payload, opts] = stamped(payload, opts);
        let pack;
        try { pack = NS.seal.dm(state.mySecretKey, state.myPublicKey, toPubkey, payload, opts); }
        catch (e) { console.warn(`${TAG} could not seal:`, e?.message || e); return { ok: false }; }
        return sendPack(pack, send);
    }

    /** Moderation context: public rooms get the remote APIs (unless the
     *  visitor switched them off in Settings → 🛡️); private stays on-device.
     *  The local word list always runs — it's the mandatory floor. */
    function moderationOpts(groupOrNullForDm) {
        const isPublic = !!(groupOrNullForDm?.isPublic || groupOrNullForDm?.listed);
        const remoteAllowed = setting('remoteModeration') !== false;
        // (names, v4.3: whoever is spoken to by name is not named to the filter: guard.js unnamed)
        return { remote: isPublic && remoteAllowed, ...(isPublic && remoteAllowed ? { names: [state.myName, ...Object.values(groupOrNullForDm.roster || {}).map(r => r && r.name)] } : {}) };
    }

    /**
     * v3.48.1: a sticker from this app's own list with the words it always carries ("[LOL]"): nothing typed, so nothing
     * to check, and nothing to show a third-party filter (which flagged "💫 Oof" as a swear, so Oof would not send in
     * General). Anything else with a sticker name on it is checked like any message.
     */
    const ownSticker = (text, extra) => { const list = ask(cfg.stickers); return !!(extra && STICKER_RE.test(extra.sticker || '') && list?.has(extra.sticker) && text === list.words(extra.sticker)); };

    async function sendMessage(text, replyTo = null, extra = null) {
        const groupId = state.activeGroupId;
        const group = getGroupOrRoom(groupId);
        if (!group || group.closed || !text.trim()) return false;
        const trimmed = text.trim().slice(0, CONFIG.MAX_MESSAGE_LENGTH);

        const verdict = ownSticker(trimmed, extra) ? { ok: true } : await NS.guard.check(wordsToCheck(trimmed), moderationOpts(group));
        if (!verdict.ok) {
            Notify.toast('That message will not fly here. Keep it friendly.', 'error', 3000);
            return null;                                      // (null: refused, nothing was sent; the app puts the words back in the box)
        }

        const payload = { type: 'chat', text: trimmed, from: state.myName, cid: newCid() };   // (v4.0: cid: see fold)
        if (extra && STICKER_RE.test(extra.sticker || '')) payload.sticker = extra.sticker;   // v3.48
        applyReply(payload, replyTo, group);
        const exp = ttlExp(getGroupOrRoom(groupId));
        if (exp) payload.exp = exp;

        const localId = 'local_' + Crypto.randomHex(6);
        const echo = { id: localId, localId, cid: payload.cid, type: 'chat', text: trimmed, from: state.myName, fromPubkey: state.myPublicKey, mine: true, ts: Date.now(), replyTo: payload.replyTo || null, ...(payload.re ? { re: payload.re } : {}), ...(payload.sticker ? { sticker: payload.sticker } : {}), status: 'pending', payload, ...(exp ? { exp: exp * 1000 } : {}) };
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

        const verdict = ownSticker(trimmed, extra) ? { ok: true } : await NS.guard.check(wordsToCheck(trimmed), { remote: false }); // DMs never leave the device for moderation
        if (!verdict.ok) {
            Notify.toast('That message won\'t fly here 🙈', 'error', 3000);
            return null;
        }

        const payload = { type: 'chat', text: trimmed, fromName: state.myName, toName: thread.name, cid: newCid() };
        if (extra && STICKER_RE.test(extra.sticker || '')) payload.sticker = extra.sticker;   // v3.48
        applyReply(payload, replyTo, thread);
        const exp = ttlExp(thread);
        if (exp) payload.exp = exp;

        const localId = 'local_' + Crypto.randomHex(6);
        insertByTs(thread.messages, { id: localId, localId, cid: payload.cid, type: 'chat', text: trimmed, from: state.myName, mine: true, ts: Date.now(), replyTo: payload.replyTo || null, ...(payload.re ? { re: payload.re } : {}), ...(payload.sticker ? { sticker: payload.sticker } : {}), status: 'pending', payload, ...(exp ? { exp: exp * 1000 } : {}) });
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
        const thread = state.dmThreads[toPubkey] || newThread(toPubkey, payload.toName || lookupName(toPubkey) || PERSON);
        const text = String(payload.text || echoText || '').slice(0, 2000);
        const body = { ...payload, text, cid: okCid(payload.cid) || newCid() };
        const exp = ttlExp(thread);
        if (exp) body.exp = exp;
        const localId = 'local_' + Crypto.randomHex(6);
        insertByTs(thread.messages, { id: localId, localId, cid: body.cid, type: 'chat', text, from: state.myName, mine: true, ts: Date.now(), status: 'pending', payload: body, data: body.ctx ? { ...(body.data || {}), ctx: body.ctx } : body.data, ...(exp ? { exp: exp * 1000 } : {}) });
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
        const CH = NS.seal.PART, of = Math.ceil(b64.length / CH);
        if (of > NS.seal.MAX_PARTS) return false;
        const thread = state.dmThreads[toPubkey] || newThread(toPubkey, meta.toName || lookupName(toPubkey) || PERSON);   // (v4.0: with the timer kept of that conversation, if any)
        const id = Crypto.randomHex(8);
        const localId = 'local_' + id;
        const exp = ttlExp(thread);
        const re = sanitizeRe(meta.re);                       // v3.47: a photo can be the reply
        // v4.0: what its parts are made from stays with it while it goes (payload.photo: see sendPhoto)
        const photo = { id, of, flat: 1, mime, at: nowS(), fromName: meta.fromName || state.myName, ...(re ? { re } : {}), ...(exp ? { exp } : {}), done: [] };
        const echo = { id: localId, localId, attachId: id, type: 'image', text: '', from: state.myName, mine: true, ts: Date.now(), status: 'pending', data: { src: dataUrl }, payload: { photo }, ...(re ? { re } : {}), ...(exp ? { exp: exp * 1000 } : {}) };
        insertByTs(thread.messages, echo);
        notifyUpdate();
        return sendPhoto('dm', toPubkey, echo);
    }

    // ---------- v4.0: a photo goes part by part, and only the parts that did not go are sent again ----------
    // A photo is up to forty boxes, sent one after another, and one part that found no relay failed the whole photo
    // for good: it could only be sent again from the start, as a second photo. Now what its parts are made from stays
    // with it until it is sent (payload.photo, with the pixels in data.src): its own id, the one time all its parts
    // carry, how many there are, and which of them a relay has taken (done). Sent again, a part is the same part: the
    // same words in the same order give the same id, so a part that had arrived after all is met twice and counted
    // once, on every app. A photo keeps its time and its id however many tries it takes.
    /** One part as it travels in a private conversation. (The order of the fields is part of its id: never change it.) */
    const dmPart = (p, part, b64) => ({ type: 'attach', id: p.id, part, of: p.of, mime: p.mime, data: b64.slice(part * NS.seal.PART, (part + 1) * NS.seal.PART), fromName: p.fromName, ...(p.re && part === p.of - 1 ? { re: p.re } : {}), ...(p.exp ? { exp: p.exp } : {}) });
    /** One part as it travels in a custom group: a reaction off the palette, which apps from before v3.46 drop. (The same holds for its fields.) */
    const groupPart = (p, part, b64) => ({ type: 'react', e: 'attach', attach: 1, to: '', id: p.id, part, of: p.of, mime: p.mime, data: b64.slice(part * NS.seal.PART, (part + 1) * NS.seal.PART), from: p.from, ...(p.re && part === p.of - 1 ? { re: p.re } : {}), ...(p.exp ? { exp: p.exp } : {}) });
    /**
     * How a part is sealed. v4.3 (p.flat: a photo begun since): with a key of its own, and padded to the size of a full
     * part, the last one too. All parts and the notice of a photo were signed by one key, so anyone who read a relay
     * could put them together, count them, and tell from the last one how large the photo was.
     */
    const partOpts = (p, part) => ({ p: NS.seal.BULK, label: `photo|${p.id}`, at: p.at, ...(p.flat ? { part, min: NS.seal.FULL } : {}) });
    const pixelsOf = (m) => (/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(m?.data?.src || '') || [])[1] || null;
    /** The id a photo of mine has, or will have, on every device: its last part's. null without its pixels (they are not kept for ever). */
    function photoId(kind, convId, m) {
        const p = m?.payload?.photo, b64 = pixelsOf(m);
        if (!p || !b64) return null;
        if (p.last) return p.last;
        try {
            const opts = { ...partOpts(p, p.of - 1), ...(p.exp ? { exp: p.exp } : {}) };
            if (kind === 'dm') return NS.seal.dm(state.mySecretKey, state.myPublicKey, convId, dmPart(p, p.of - 1, b64), opts).id;
            const g = getGroupOrRoom(convId);
            return g ? NS.seal.group(state.mySecretKey, state.myPublicKey, convId, Crypto.groupKey(g.secret), groupPart(p, p.of - 1, b64), opts).id : null;
        } catch { return null; }
    }
    /**
     * Send the parts of a photo that no relay has taken yet, then (a private conversation) its announcement in the
     * main mailbox. m: its echo here. → did all of it go?
     */
    async function sendPhoto(kind, convId, m) {
        const p = m.payload && m.payload.photo, b64 = pixelsOf(m);
        if (!p || !b64) { if (m.payload) delete m.payload; settle(m, false); saveState(); notifyUpdate(); return false; }   // its pixels are gone: it can only be sent anew
        if (p.exp && p.exp <= nowS()) {
            // in a conversation whose messages disappear, and its end has passed while it waited: it goes out as a new photo
            const list = kind === 'dm' ? state.dmThreads[convId]?.messages : getGroupOrRoom(convId)?.messages;
            if (list) removeMsg(list, m);
            if (m.localId) echoNote(m.localId, { gone: 1 }).catch(() => {});   // (another tab holding it must not send it too)
            return kind === 'dm' ? sendDmImage(convId, m.data.src, { re: p.re, fromName: p.fromName }) : sendGroupImage(convId, m.data.src, p.re);
        }
        const label = `photo|${p.id}`;
        const w = m.w && m.w.l === label && Array.isArray(m.w.ids) ? m.w : (m.w = { l: label, ids: [], of: p.of });
        for (let part = 0; part < p.of; part++) {
            if (p.done.includes(part)) continue;
            if (!m.localId) return true;                      // (read back whole from a relay meanwhile: it is sent)
            const r = kind === 'dm'
                ? await publishDm(convId, dmPart(p, part, b64), partOpts(p, part), { into: w })
                : await publishToGroup(convId, groupPart(p, part, b64), NS.guard.POW.chat, partOpts(p, part), { into: w });
            if (r.ok) {
                p.done.push(part);
                if (part === p.of - 1 && r.event) p.last = r.event.id;
                saveState();                                  // (how far it got is kept: closed now, the app goes on from here)
            } else if (!NS.pool.connectedCount()) break;      // no relay in reach: the rest would only wait out its time, part after part
        }
        const ok = p.done.length === p.of && !!p.last;
        // what the DM count sees while Chats is off: owed to the own relay, which is the one that is asked
        if (ok && kind === 'dm') await publishDm(convId, { type: 'image', id: p.id, mid: p.last, of: p.of, mime: p.mime, fromName: p.fromName, ...(p.exp ? { exp: p.exp } : {}) }, { label, at: p.at, ...(p.flat ? { part: 'n' } : {}) }, { into: w, keep: true });
        if (!m.localId) return true;
        settle(m, ok, ok ? { id: p.last } : null, w);       // the receiver files the photo under its last part's id too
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
            photoParts.clear(); farEchoes = new Map();        // (v4.0: nothing of the earlier key's conversations waits on, or rides along)
            // v3.43: every box seen gets another look with the new key (its threads start empty, so even
            // boxes opened before must be read again: a key imported back finds its old conversations)
            try { NS.pool.forget([...state.unopened, ...state.dmTried, ...state.opened]); } catch {}
            state.unopened.clear(); state.dmTried.clear(); state.opened.clear(); state.carried.clear();
        }
        if (state.dmThreads[me]) delete state.dmThreads[me];
        state.threadsOwner = me;
        if (state.invitesOwner !== me) { state.invites = {}; state.invitesOwner = me; }
        ownWords();                                           // v4.0
        saveState();
    }
    /**
     * v4.0: which messages in the groups and rooms are mine goes by the key that wrote them, each time this device's
     * chat key is, or may have been, changed (and once at every start: a key changed under an earlier version left
     * the same behind). "Mine" used to stay on what an earlier key had written: Unsend and Edit were offered there,
     * went out under the new key, and every other app, which takes them only from a message's own author, dropped
     * them, so the message looked unsent here and stood for everyone else. What the earlier key had not sent yet goes:
     * it would have been sent later, in the new key's name. (A key that comes back finds its messages its own again.)
     */
    function ownWords() {
        const me = state.myPublicKey;
        for (const g of [...Object.values(state.groups), ...Object.values(state.publicRooms)]) {
            if (!g || !Array.isArray(g.messages)) continue;
            for (const m of g.messages.filter(x => x && x.localId && byOtherKey(x))) removeMsg(g.messages, m);
            for (const m of g.messages) if (m && okPk(m.fromPubkey) && !!m.mine !== (m.fromPubkey === me)) m.mine = m.fromPubkey === me;
        }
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
        ensureLoaded();                                       // v4.0: asked from Settings before the chat has started: what is saved is read first, never saved over
        state.mySecretKey = Crypto.hexToBytes(hex);
        state.myPublicKey = NostrTools.getPublicKey(state.mySecretKey);
        saveIdentity();
        adoptThreads();
        if (subscribed) { try { resubscribe({ full: true }); noteWhole(state.subGeneration); } catch {} }
        notifyUpdate();
        return state.myPublicKey;
    }

    /** A fresh random key for this device. Saved sessions, settings and local chat history stay. */
    function resetIdentity() {
        ensureLoaded();                                       // v4.0: see importIdentity
        state.mySecretKey = NostrTools.generateSecretKey();
        state.myPublicKey = NostrTools.getPublicKey(state.mySecretKey);
        saveIdentity();
        adoptThreads();
        if (subscribed) { try { resubscribe({ full: true }); noteWhole(state.subGeneration); } catch {} }
        notifyUpdate();
        return state.myPublicKey;
    }

    /**
     * v3.51: did the first try of this message land after all? (A relay can take a box whose answer never came back in
     * time, or whose app closed meanwhile.) Its boxes are signed by keys made from the message itself, so a relay that
     * holds them says so when asked for those keys.
     * v4.0: "not there" and "nobody could say" were one answer, and the one relay that happened to be open answered
     * for all. Now the own relay alone is asked, and the answer is one of three:
     *   found     the box the others read (theirs, or the group's) is on the own relay
     *   none      the own relay answered, and that box is not there
     *   unknown   it could not be asked, or did not answer: nothing is known
     * → { state, event: { id }, w: the boxes found (null: none), l, whos (the label and who it went to: see boxesOf),
     *     missing: [who, …] the boxes not there (when nothing is known: every one of them), some: is any box there }
     */
    async function landed(kind, convId, payload) {
        const nothing = { state: 'unknown', event: null, w: null, l: null, whos: [], missing: [], some: false };
        let pack;
        try {
            const [p, o] = stamped(payload, payload.exp ? { exp: payload.exp } : {});
            const g = kind === 'dm' ? null : getGroupOrRoom(convId);
            if (kind !== 'dm' && !g) return nothing;
            if (g) beforeFaces(g, payload);
            pack = kind === 'dm' ? NS.seal.dm(state.mySecretKey, state.myPublicKey, convId, p, o) : sealGroup(g, p, o, payload);
        } catch { return nothing; }
        const whos = pack.wraps.map(x => x.to);
        const found = await boxesOf(pack.label, whos);
        const ids = [...found.have].flatMap(([who, list]) => list.map(id => [who, id]));
        const out = { event: { id: pack.id }, w: ids.length ? { l: pack.label, ids } : null, l: pack.label, whos, some: ids.length > 0 };
        const missing = whos.filter(who => !found.have.has(who));
        if (found.have.has(whos[0])) return { state: 'found', ...out, missing: found.asked ? missing : [] };
        return { state: found.asked ? 'none' : 'unknown', ...out, missing: found.asked ? missing : whos };
    }
    /**
     * v4.0: what the tabs of this site tell each other about a message one of them is sending again (the table kv,
     * row "echoes": an echo's local id → { stamp } it was given a new time, { sent: id } it went out, { gone: 1 } it
     * was deleted). Each tab holds its own copy of a message that did not go out, read from what was saved; without
     * this, each gave it a new time of its own after ten minutes and sent it, and the other person had it twice.
     * Read and written inside the lease, so one tab at a time.
     */
    async function echoNote(localId, set) {
        const all = (await kvGet('echoes')) || {};
        if (set === undefined) return all[localId] || null;
        delete all[localId];
        all[localId] = set;                                   // (the newest last: the oldest make room)
        const keys = Object.keys(all);
        for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete all[k];
        await kvPut('echoes', all);
        return set;
    }
    /**
     * v3.56: delete a message that did not go out (it could only be tried again, or sit there with its ⚠). It goes at once.
     * Should it have reached a relay after all, or be on its way again just then (the app tries by itself), it is unsent
     * for everyone: gone is what was asked for.
     * v4.0: whether it reached a relay is the own relay's to say (landed). When that relay cannot be asked, the
     * message is gone here all the same, and the question is put again when it can (later: then it is unsent for
     * everyone if it had left). It used to count as "never left", and came back as sent after the next start.
     */
    async function discard(kind, convId, localId) {
        const listOf = () => (kind === 'dm' ? state.dmThreads[convId]?.messages : getGroupOrRoom(convId)?.messages);
        const list = listOf(), m = msgById(list, localId);
        if (!m || m.localId !== localId || !m.mine) return false;
        removeMsg(list, m);
        saveState(true); notifyUpdate();
        for (let i = 0; i < 80 && m.status === 'pending'; i++) await new Promise(r => setTimeout(r, 200));   // (an attempt under way: its answer first)
        // (inside the lease: another tab may be sending this very message again, and must hear that it is gone)
        const id = m.status === 'sent' ? m.id : await leased(() => leftAfterAll(kind, convId, m, localId), { wait: true });
        if (!id) return true;
        const now = listOf();
        if (!now) return true;
        if (!msgById(now, id)) insertByTs(now, m);
        await unsend(kind, convId, id);
        return true;
    }
    /** Did a message that was deleted before it was known to be sent leave after all? → its id if it did (it is unsent for everyone then), else null. */
    async function leftAfterAll(kind, convId, m, localId) {
        const told = await echoNote(localId);
        if (told && told.sent) {                               // another tab of this site sent it meanwhile
            if (!msgById(kind === 'dm' ? state.dmThreads[convId]?.messages : getGroupOrRoom(convId)?.messages, told.sent)) settle(m, true, { id: told.sent }, null);
            return told.sent;
        }
        const photo = m.payload && m.payload.photo;
        let ask = null;                                        // what the own relay is asked: now if it can be, else later
        if (photo) {
            // a photo: any of its parts may be on a relay, and no part alone says so here. Whatever is found of it is
            // taken back, and what the parts add up to (it has the id of the last one) is unsent for whoever has it whole.
            const l = `photo|${photo.id}`;
            ask = { l, whos: whosOf(kind, convId), of: photo.of, id: photoId(kind, convId, m), had: (m.w && m.w.l === l && m.w.ids) || [], sure: photo.done.length > 0 };
        } else if (m.payload && m.payload.stamp) {
            const there = await landed(kind, convId, m.payload);
            if (there.some) { settle(m, true, there.event, there.w); await echoNote(localId, { sent: there.event.id }); return there.event.id; }
            if (there.state === 'unknown' && there.event) ask = { l: there.l, whos: there.whos, id: there.event.id };
        }
        // (a message with no time on it was never sealed: it never left)
        await echoNote(localId, { gone: 1 });
        if (ask) { await later({ do: 'discard', kind, conv: convId, ...ask }); await runLater(); }
        return null;
    }
    /** Retry a failed optimistic message (group or DM). */
    async function retryMessage(kind, convId, localId) {
        const list = kind === 'dm' ? state.dmThreads[convId]?.messages : getGroupOrRoom(convId)?.messages;
        const m = msgById(list, localId);
        if (!m || m.localId !== localId || m.status !== 'failed' || !m.payload) return false;
        m.status = 'pending';
        notifyUpdate();
        // v4.0: one tab at a time (another tab may be sending this very message again: it waits its turn, then looks at what that one did)
        try { return !!(await leased(() => retryNow(kind, convId, m, localId), { wait: true })); }
        catch (e) {
            console.warn(`${TAG} retry:`, e?.message || e);
            if (m.status === 'pending') { m.status = 'failed'; notifyUpdate(); }   // (never left on "sending" by something that went wrong here)
            return false;
        }
    }
    /**
     * The retry itself, inside the lease. m: the echo, set to pending by whoever calls.
     * v4.0: what happens depends on what the own relay says of the first try (landed):
     *   found     it went the first time: it is marked sent, and nothing is sent (but a copy of my own that is missing)
     *   none      it never came. Long ago by now: it goes out as new, with a new time (and so a new id). Else, or when
     *             one of its boxes is there: under the time it has, and only the boxes that are missing
     *   unknown   nobody could say: it goes out again as it was, under the same id, whatever its age. (This used to
     *             count as "not there": after ten minutes it got a new id, and a message that had arrived after all
     *             was there twice.)
     * A photo goes on from the parts it has sent (sendPhoto).
     */
    async function retryNow(kind, convId, m, localId) {
        const listOf = () => (kind === 'dm' ? state.dmThreads[convId]?.messages : getGroupOrRoom(convId)?.messages);
        const moveTo = (ts) => { const l = listOf(); if (l && removeMsg(l, m)) { m.ts = ts; insertByTs(l, m); } else m.ts = ts; };
        const done = (ok) => { saveState(ok); notifyUpdate(); return ok; };
        if (!m.localId || !m.payload) return done(m.status === 'sent');   // (read back from a relay while it waited its turn)
        // what another tab of this site did with this same message meanwhile
        const told = await echoNote(localId);
        if (told && told.gone) { const l = listOf(); if (l) removeMsg(l, m); m.status = 'failed'; return done(false); }
        if (told && told.sent) {
            const l = listOf(), twin = l ? msgById(l, told.sent) : null;
            if (twin && twin !== m) removeMsg(l, m);            // (it is in the list already, as that tab sent it)
            else settle(m, true, { id: told.sent }, null);
            return done(true);
        }
        if (m.payload.photo) {
            const ok = await sendPhoto(kind, convId, m);
            if (ok && m.id !== localId) await echoNote(localId, { sent: m.id });
            return done(ok);
        }
        const st = m.payload.stamp;
        if (st && told && told.stamp && (told.stamp.at !== st.at || told.stamp.ms !== st.ms)) {
            m.payload.stamp = { at: told.stamp.at, ms: told.stamp.ms };   // that tab gave it a new time: the same one here, so it is the same message
            moveTo(told.stamp.at * 1000 + told.stamp.ms);
        }
        const first = m.payload.stamp, payload = m.payload;
        let only = null, anew = false;
        if (first) {
            const there = await landed(kind, convId, payload);
            if (there.state === 'found') {
                settle(m, true, there.event, there.w);        // it went the first time
                await echoNote(localId, { sent: there.event.id });
                // (a copy of my own that is not there goes out by itself: my other devices read my side from it)
                if (there.missing.length) (kind === 'dm' ? publishDm(convId, payload, {}, { only: there.missing, keep: true, into: m.w }) : publishToGroup(convId, payload, undefined, {}, { only: there.missing, keep: true, into: m.w })).catch(() => {});
                return done(true);
            }
            if (there.w) settle(m, false, null, there.w);     // (what is there of it is written down with it)
            m.status = 'pending';
            if (there.state === 'none' && !there.some && Date.now() - first.at * 1000 > 600000) {
                // long ago by now, and the own relay is sure it never came: it goes out as new (an old time would put
                // it above what they have already read, unseen)
                delete payload.stamp;
                moveTo(Date.now());
                anew = true;
            } else if (there.state === 'none' && there.some) only = there.missing;
        }
        // (through stamped() again: one without a time gets its new time there, and what goes with a new time)
        const sending = kind === 'dm' ? publishDm(convId, payload, {}, { only, into: m.w }) : publishToGroup(convId, payload, undefined, {}, { only, into: m.w });
        if (anew && payload.stamp) {
            if (payload.exp) m.exp = payload.exp * 1000;
            await echoNote(localId, { stamp: payload.stamp }); // the other tabs know before this one lets go of the lease
        }
        const { ok, event, w } = await sending;
        if (!m.localId) return done(true);
        settle(m, ok, event, w);
        if (ok && event) await echoNote(localId, { sent: event.id });
        return done(ok);
    }

    // ---- Sharing: explicit destination (group OR dm) ----
    /**
     * v4.0: one of the host's cards into a conversation. dest: { kind: 'dm' | 'group', id, name }; payload: { type (a
     * card the host named in config.cards), text (what apps that cannot draw it show), data }. It shows here at once
     * and is marked sent or failed like any message. The making of the card is the host's (the skating app's
     * shareProgram and shareGuide were here until v4.0 and are built on this now). → did a relay take it?
     */
    async function shareTo(dest, payload) {
        if (!dest || !payload || !hostCard(payload.type)) return false;
        if (dest.kind !== 'dm' && getGroupOrRoom(dest.id)?.closed) return false;   // v3.51: nobody reads a closed group
        if (dest.kind === 'dm') {
            const thread = state.dmThreads[dest.id] || newThread(dest.id, dest.name || lookupName(dest.id) || PERSON);
            const localId = 'local_' + Crypto.randomHex(6);
            const dmPayload = { ...payload, fromName: state.myName, toName: thread.name, cid: newCid() };
            const dexp = ttlExp(thread);
            if (dexp) dmPayload.exp = dexp;
            insertByTs(thread.messages, { id: localId, localId, cid: dmPayload.cid, type: payload.type, text: payload.text, from: state.myName, mine: true, ts: Date.now(), data: payload.data, status: 'pending', payload: dmPayload, ...(dexp ? { exp: dexp * 1000 } : {}) });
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
        const full = { ...payload, from: state.myName, cid: newCid() };
        const gexp = ttlExp(getGroupOrRoom(dest.id));
        if (gexp) full.exp = gexp;
        if (group) {
            const localId = 'local_' + Crypto.randomHex(6);
            insertByTs(group.messages, {
                id: localId, localId, cid: full.cid, type: payload.type, text: payload.text,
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
        const CH = NS.seal.PART, of = Math.ceil(b64.length / CH);
        if (of > NS.seal.MAX_PARTS) return false;
        const id = Crypto.randomHex(8), localId = 'local_' + id;
        const exp = ttlExp(group);
        // v4.0: what its parts are made from stays with it while it goes (payload.photo: see sendPhoto)
        const photo = { id, of, flat: 1, mime, at: nowS(), from: state.myName, ...(re ? { re } : {}), ...(exp ? { exp } : {}), done: [] };
        const echo = { id: localId, localId, attachId: id, type: 'image', text: '', from: state.myName, fromPubkey: state.myPublicKey, mine: true, ts: Date.now(), status: 'pending', data: { src: dataUrl }, payload: { photo }, ...(re ? { re } : {}), ...(exp ? { exp: exp * 1000 } : {}) };
        insertByTs(group.messages, echo);
        notifyUpdate();
        return sendPhoto('group', groupId, echo);
    }

    /** People to invite to a group: my accepted DMs, then anyone seen in the rooms and my other groups (not me, not members, not muted). */
    function inviteCandidates(groupId) {
        const me = state.myPublicKey, g = state.groups[groupId];
        if (!g) return [];
        const inGroup = new Set(Object.keys(g.roster || {}));
        const out = new Map();
        const add = (pk, name, where) => {
            if (!/^[0-9a-f]{64}$/.test(pk) || pk === me || inGroup.has(pk) || Mutes.has(pk) || out.has(pk)) return;
            out.set(pk, { pk, name: String(name || PERSON).slice(0, 24), where });
        };
        for (const [pk, t] of Object.entries(state.dmThreads)) {
            if (isRequest(t)) continue;
            add(pk, t.name, 'Your messages');
        }
        const known = out.size;
        // (v4.5: not from a room of faces: an invite goes by private message, and a face has no mailbox)
        for (const r of Object.values(state.publicRooms)) if (!facesOf(r)) for (const [pk, m] of Object.entries(r.roster || {})) add(pk, m.name, r.name);
        for (const og of Object.values(state.groups)) if (og.id !== groupId) for (const [pk, m] of Object.entries(og.roster || {})) add(pk, m.name, og.name);
        // (v4.3: the people one talks with in private first, then everyone, each by name: it was by who had been active last)
        const all = [...out.values()], byName = (a, b) => a.name.localeCompare(b.name);
        return [...all.slice(0, known).sort(byName), ...all.slice(known).sort(byName)].slice(0, 150);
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
            // (v4.0: with the group's timer, so that whoever joins by it sends under the same one from the first message)
            const payload = { type: 'react', e: 'invite', invite: 1, to: '', fromName: state.myName,
                g: { secret: g.secret, name: g.name, pw: !!g.hasPassword, enc: g.inviteEnc || null, listed: !!g.listed, owner: okPk(g.owner), ...(TTLS.includes(g.ttl) && g.ttlAt > 0 ? { ttl: g.ttl, ttlAt: g.ttlAt } : {}) } };
            const r = await publishDm(pk, payload, { peerOnly: true });
            if (r.ok) sent++;
            await sleep(120);
        }
        return sent;
    }

    /** What waits in Pending: conversations started by others, and group invites. */
    function getRequests() {
        const dms = Object.entries(state.dmThreads).filter(([, t]) => isRequest(t)).map(([pk, t]) => ({
            pk, name: t.name || PERSON, lastTs: t.messages.length ? t.messages[t.messages.length - 1].ts : 0,
            count: t.messages.filter(m => !m.mine && !m.deleted).length, preview: previewOf(t.messages) || ''
        })).sort((a, b) => b.lastTs - a.lastTs);
        const invites = Object.values(state.invites).sort((a, b) => b.ts - a.ts).map(i => ({ gid: i.gid, name: i.name, from: i.from, fromName: i.fromName, ts: i.ts, pw: i.pw, listed: i.listed }));
        return { dms, invites, count: dms.length + invites.length };
    }
    function acceptRequest(pk) {
        const t = state.dmThreads[pk];
        if (!t) return false;
        accepted(t);
        capThread(t);
        saveState(true); notifyUpdate();
        return true;
    }
    function declineRequest(pk) {
        if (!isRequest(state.dmThreads[pk])) return false;
        dropThread(pk);
        markGone(goneKey('dm', pk)); markGone(goneKey('x', pk));
        if (state.activeDmRecipient === pk) state.activeDmRecipient = null;
        saveState(true); notifyUpdate();
        return true;
    }
    /** Block: muted (their messages hidden in rooms), their requests and invites gone, and none accepted from them again. */
    function block(pk) {
        if (!/^[0-9a-f]{64}$/.test(pk || '') || pk === state.myPublicKey) return false;
        if (!state.muted.has(pk)) { state.muted.add(pk); mutedHere.set(pk, Date.now()); Mutes.save(); }
        if (isRequest(state.dmThreads[pk])) { dropThread(pk); markGone(goneKey('dm', pk)); markGone(goneKey('x', pk)); if (state.activeDmRecipient === pk) state.activeDmRecipient = null; }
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
    // ---------- v4.0: who made a group is settled once ----------
    // Only a group's maker can remove people, and everyone else follows the maker's move to the group's new key. Who
    // that is was worked out afresh each time it was asked, from the lines in the group: "the one author of a
    // '<name> created the group' line". Any member can write such a line. Where the real one was no longer on a
    // device (past the 200 messages kept, or the month that is read back), the forger was the maker there: their move
    // closed the group, or carried it off to a key of theirs. Where the real one was still there, two makers were
    // none, and the real maker's removal never happened on that device.
    // Now the maker is on record with the group (owner), written once and never worked out again:
    //   - made here, or named by the link or the invite that brought this device in: that key;
    //   - a group from before v4.0 with no record: at the first start, the one maker its saved lines name, if exactly one;
    //   - a group joined with no maker named: the one maker its history names, once that history has been read through
    //     in full for the first time (seekMaker); whoever says so later is not believed;
    //   - a group whose public listing was signed by this device's own key was made by it (fetchListings);
    //   - in every other case 'unknown', for good: a move then changes nothing, as it never did where the maker was
    //     not known. (An app from before v4.0 that meets 'unknown' in a saved chat works the maker out its old way.)
    const MAKER_LINE = / created the group$/;
    /** Is it still open who made this group (neither a key nor 'unknown' on record)? */
    const unsettled = (g) => !!g && !okPk(g.owner) && g.owner !== 'unknown';
    /** Who made a custom group, as on record with it; null: not known. */
    function ownerOf(g) { return g && okPk(g.owner) ? g.owner : null; }
    const wholeReads = new Set();                             // the reads of the mailbox (by state.subGeneration) known to go through the whole window
    const makerDue = new Map();                               // group id → the first read whose end settles who made it
    function noteWhole(gen) {
        wholeReads.add(gen);
        if (wholeReads.size > 60) wholeReads.delete(wholeReads.values().next().value);
    }
    /** rekey(), for this file's own callers: the read it starts goes through the whole window (makersRead goes by that). */
    function rekeyed(again) { rekey(again); noteWhole(state.subGeneration); }
    /**
     * A group is on this device with no maker on record: its history says, once read through in full. reading: such
     * a read began as its key was added (rekeyed); else the next read is made one.
     */
    function seekMaker(g, reading) {
        if (!unsettled(g)) return;
        g.seek = 1;                                           // (saved with the group: should the app be closed first, the next start reads the whole window again)
        if (reading) makerDue.set(g.id, state.subGeneration);
        else { state.fullOnce = true; noteWhole(state.subGeneration + 1); makerDue.set(g.id, state.subGeneration + 1); }
    }
    /** Someone says they made a group whose maker is still open: noted with the group (three at most: two are already one too many). */
    function noteMaker(g, pk) {
        if (!okPk(pk)) return;
        if (!Array.isArray(g.made)) g.made = [];
        if (!g.made.includes(pk) && g.made.length < 3) g.made.push(pk);
    }
    /** Who made this group goes on record now, from what was said in it: the one maker named, else 'unknown'. */
    function settleMaker(g) {
        const said = [...(Array.isArray(g.made) ? g.made : []), ...(Array.isArray(g.messages) ? g.messages : []).filter(m => m && m.system && MAKER_LINE.test(m.text || '')).map(m => m.fromPubkey)];
        delete g.seek; delete g.made; makerDue.delete(g.id);
        if (!unsettled(g)) return;
        const made = new Set(said.filter(okPk));
        // (a listed group: anyone can join it and say they made it, so only the key that listed it counts as its maker, v3.51)
        g.owner = g.listedBy ? state.myPublicKey : !g.listed && made.size === 1 ? [...made][0] : 'unknown';
        if (g.pendingMove && okPk(g.owner)) retryMove(g);     // a move was waiting to learn this
    }
    /** As the chat starts: the groups with no maker on record. */
    function makersAtStart() {
        for (const g of Object.values(state.groups)) {
            if (!unsettled(g)) { delete g.seek; delete g.made; }
            else if (g.seek) seekMaker(g, false);             // joined, and the app was closed before its history was through
            else settleMaker(g);                              // from before v4.0
        }
    }
    /** A read of the mailbox is through (applyHeldMoves): the groups whose first full read this was get their maker. */
    function makersRead() {
        const gen = readGen, whole = wholeReads.has(gen);
        let settled = false, again = false;
        for (const g of Object.values(state.groups)) {
            if (!g.seek) continue;
            const due = makerDue.get(g.id);
            if (!unsettled(g) || (whole && due !== undefined && due <= gen)) { settleMaker(g); settled = true; }
            else if (due === undefined || due <= gen) again = true;   // what would have been its first full read was cut short by a later, shorter one
        }
        if (again) {
            state.fullOnce = true; noteWhole(state.subGeneration + 1);
            for (const g of Object.values(state.groups)) if (g.seek && !(makerDue.get(g.id) > gen)) makerDue.set(g.id, state.subGeneration + 1);
        }
        if (settled) { saveState(); notifyUpdate(); }
    }
    /** The name this device knows someone by (in this group, else anywhere), for a line the app writes about them. (v4.0: cleaned here too: a name kept before v4.0 is as it was sent.) */
    const nameIn = (g, pk) => asName(g?.roster?.[pk]?.name || lookupName(pk) || '') || 'Someone';
    const andList = (names) => (names.length < 2 ? (names[0] || 'someone') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
    /** Everyone this device knows to be in a custom group: its roster, and whoever joined or made it by their own signed line, less those whose last line was leaving. */
    const ANEW = (who) => `${who} started the group afresh. Only the people in it now can read on.`;
    function groupMembers(groupId) {
        const g = state.groups[groupId];
        if (!g) return [];
        const out = new Map();
        for (const [pk, r] of Object.entries(g.roster || {})) if (okPk(pk)) out.set(pk, { pk, name: String(r?.name || PERSON).slice(0, 24) });
        const last = new Map();
        for (const m of g.messages || []) {
            if (!m.system || !okPk(m.fromPubkey)) continue;
            if (/ (joined|created) the group$/.test(m.text || '')) {
                last.set(m.fromPubkey, 'in');
                if (!out.has(m.fromPubkey)) out.set(m.fromPubkey, { pk: m.fromPubkey, name: String(m.from || PERSON).slice(0, 24) });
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
    /**
     * v4.0: what is tried is saved first (group.pendingRemove: the new secret, who goes, the very payload), and a
     * second try finishes it. Until v4.0 every try drew a new secret, and a try whose answer was lost was told
     * "nothing changed" although the others had already followed it: trying again then moved the maker alone to yet
     * another group. Now a retry first asks whether the first try is on a relay after all (landed): if so the maker
     * follows it, as the others have; if not, the same payload goes out again (the same message, the same new key).
     */
    /**
     * v4.3: the same people under a new key: for a group that was public and is not any more. Whoever found it while it was
     * can read it for good otherwise. Who comes along: everyone this device knows to be in it (in a public group, who
     * has written there). → as removeMembers
     */
    const startAfresh = (groupId) => removeMembers(groupId, [NostrTools.getPublicKey(NostrTools.generateSecretKey())], { anew: true });   // (an app from before v4.3 follows a move only when somebody is removed by it: nobody has this key)
    async function removeMembers(groupId, pubkeys, { anew = false } = {}) {
        const g = state.groups[groupId], me = state.myPublicKey;
        if (!g || g.closed) throw new Error('That group is not on this device any more');
        if (g.listed) throw new Error('Anyone can join a public group from the list. Take it off the list first.');
        if (ownerOf(g) !== me) throw new Error('Only the person who made the group can remove people');
        const rm = [...new Set((pubkeys || []).filter(pk => okPk(pk) && pk !== me))].slice(0, REMOVE_MAX);
        if (!rm.length) return null;
        let pend = g.pendingRemove, there = null;
        if (pend && !(/^[0-9a-f]{64}$/.test(pend.secret || '') && pend.payload && Array.isArray(pend.rm))) pend = null;
        if (pend) {
            try { there = await landed('group', groupId, pend.payload); } catch { there = null; }
            // (only "found" is an answer that it went: landed names the message in the two others as well)
            if (!there || there.state !== 'found') there = null;
            // (tried long ago and on no relay: people may have joined since, and the keys in it are for who was there then)
            if (!there && Date.now() - (pend.at || 0) > 3600000) pend = null;
        }
        if (!pend) {
            const stay = groupMembers(groupId).map(x => x.pk).filter(pk => !rm.includes(pk));
            if (stay.length + 1 > MOVE_MAX) throw new Error(`More than ${MOVE_MAX - 1} people would move. Make a new group and invite them instead.`);   // (+1: my own key)
            const secret = freeSecret(), gid = Crypto.deriveGroupId(secret);
            // the new secret for each member who stays, and for my own key too: my other devices move with me
            const keys = [...stay, me].map(pk => [pk.slice(0, 16), NostrTools.nip44.encrypt(secret, Crypto.dmKey(state.mySecretKey, pk))]);
            pend = g.pendingRemove = { secret, gid, rm, moved: stay.length, at: Date.now(), payload: { type: 'react', e: 'move', to: '', move: 1, gid, keys, rm, ...(anew ? { anew: 1 } : {}), from: state.myName } };
            saveState(true);
        }
        let moveId = there ? there.event.id : null;
        if (!moveId) {
            // (on no relay, and first tried a while ago: it goes out dated now. What was said in the group meanwhile was
            // said before the move. Should the first try turn up after all, the two say the same: one new key.)
            if (pend.payload.stamp && Date.now() - pend.payload.stamp.at * 1000 > 600000) delete pend.payload.stamp;
            const r = await publishToGroup(groupId, pend.payload);
            saveState();                                      // (the time it was given, kept with it: sent again it is the same message)
            if (!r.ok) throw new Error('The relays did not confirm, so nothing changed. Try again.');
            moveId = r.event.id;
        }
        const now = state.groups[groupId];
        if (now) {
            const names = andList(pend.rm.map(pk => nameIn(now, pk))), stamp = pend.payload.stamp;
            moveTo(now, pend.secret, pend.gid, { owner: me, rm: pend.rm, id: 'mv' + moveId, text: pend.payload.anew ? ANEW('You') : `You removed ${names}`, ts: stamp ? stamp.at * 1000 + stamp.ms : Date.now(),
                echo: { gid: groupId, secret: now.secret, payload: pend.payload, until: Date.now() + 90 * 86400000, last: Date.now() } });
        }
        if (!state.groups[pend.gid]) return null;             // (cannot be: the group is where the move put it, by this call or by the move read back meanwhile)
        // asked for more people than the try that was finished had named: they go now, from the group as it is
        const rest = rm.filter(pk => !pend.rm.includes(pk));
        if (rest.length) return removeMembers(pend.gid, rest);
        return { groupId: pend.gid, removed: pend.rm.length, moved: pend.moved || 0 };
    }
    /** Carry a custom group over to its new key: same name, history and timer; the removed are off its roster. */
    function moveTo(g, secret, gid, how) {
        const old = g.id;
        if (gid === old || state.publicRooms[gid] || roomId(gid) || (state.groups[gid] && state.groups[gid].secret !== secret)) return g;   // (v4.0: one id, one conversation: see placeOf)
        let ng = state.groups[gid];
        if (!ng) {
            const { listed, listedBy, listingAt, inviteEnc, closed, closedBy, pendingMove, pendingRemove, echo, seek, made, codes, _online, historyDone, loadingOlder, ...keep } = g;
            endCodes(codes);                                  // v4.2: a code leads to the key the group had: it ends with it
            ng = { ...keep, id: gid, secret, hasPassword: false, roster: { ...(g.roster || {}) }, messages: (g.messages || []).filter(m => !/^mvq/.test(m.id || '')) };
            ng.owner = how.owner;
            ng.movedFrom = old;
            // v4.0: the key it had until now, and those before it, kept for reading what was said under them (groupKeys, earlier)
            ng.prev = [{ gid: old, secret: g.secret, until: how.ts || Date.now() }, ...(Array.isArray(g.prev) ? g.prev : [])].slice(0, PREV_MAX);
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
        if (subscribed) rekeyed();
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
        if (force !== true) makersRead();                     // v4.0: first who made a group whose history is through just now: a move held for it goes by that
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
        if (c.gid === group.id || state.publicRooms[c.gid] || roomId(c.gid)) return;     // never onto itself, never onto a default room (v4.0: joined here or not)
        const owner = ownerOf(group);
        if (owner && owner !== meta.pubkey) return;                     // not the person who made the group: nothing changes
        const who = nameIn(group, meta.pubkey);                        // (v4.0: this device's name for whoever signed it, not what the move calls its sender)
        if (!owner) {
            // this device cannot tell yet who made the group (that line may still be on its way): wait for it
            const first = !group.pendingMove;
            // (v4.0: only what a move is made of is held: well-formed entries, each of a size a sealed key can have)
            const keys = c.keys.filter(k => Array.isArray(k) && /^[0-9a-f]{16}$/.test(k[0] || '') && typeof k[1] === 'string' && k[1].length < 600).map(k => [k[0], k[1]]);
            group.pendingMove = { meta: { id: meta.id, pubkey: meta.pubkey, ts: meta.ts }, c: { gid: c.gid, keys, rm, ...(c.anew === 1 ? { anew: 1 } : {}), from: who } };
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
            saveState(true); if (subscribed) rekeyed(); notifyUpdate();
            return;
        }
        const mine = c.keys.find(k => Array.isArray(k) && k[0] === me.slice(0, 16) && typeof k[1] === 'string' && k[1].length < 600);
        let secret = null;
        if (mine) { try { secret = NostrTools.nip44.decrypt(mine[1], Crypto.dmKey(state.mySecretKey, meta.pubkey)); } catch {} }
        if (mine && (!/^[0-9a-f]{64}$/.test(secret || '') || Crypto.deriveGroupId(secret) !== c.gid)) return;   // a key that does not open: not a real move
        if (mine && roomSecret(secret)) return;   // a default room's key (theirs are public): not a group of anyone's
        // v4.0: nor onto the id of another group of mine under another key (the group that was to move was deleted, and
        // its people were left talking in one this device no longer read)
        if (mine && state.groups[c.gid] && state.groups[c.gid].secret !== secret) return;
        if (!mine) {
            // the maker's app did not know this device was here
            group.closed = 'moved'; group.closedBy = who;
            addMessage(group, { id: 'mv' + meta.id, type: 'chat', system: true, text: `${who} gave this group a new key, and this device was not on the list. Ask ${who} to invite you again.`, from: '', ts: meta.ts, status: 'sent' });
            saveState(true); if (subscribed) rekeyed(); notifyUpdate();
            return;
        }
        const names = andList(rm.map(pk => nameIn(group, pk)));
        moveTo(group, secret, c.gid, { owner: meta.pubkey, rm, id: 'mv' + meta.id, ts: meta.ts, text: c.anew === 1 ? ANEW(meta.pubkey === me ? 'You' : who) : `${meta.pubkey === me ? 'You' : who} removed ${names}` });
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
            try { pack = NS.seal.group(state.mySecretKey, state.myPublicKey, e.gid, Crypto.groupKey(e.secret), e.payload, {}); } catch {}
            if (!pack) { delete g.echo; saveState(); continue; }
            echoing = true;
            sendPack(pack).then(r => { if (r.ok) { e.last = Date.now(); saveState(); } }).catch(() => {}).finally(() => { echoing = false; });
            return;                                                     // one a round
        }
    }

    async function acceptGroupInvite(gid) {
        const i = state.invites[gid];
        if (!i) return null;
        const r = joinBySecret(i.secret, i.name, { hasPassword: !!i.pw, inviteEnc: i.enc || null, listed: !!i.listed, ...(okPk(i.owner) ? { owner: i.owner } : {}), ...(TTLS.includes(i.ttl) && i.ttlAt > 0 ? { ttl: i.ttl, ttlAt: i.ttlAt } : {}) });   // throws at the group limit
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
    // (LISTING_KIND and LISTING_TAG: the host's, see readConfig)
    /** The one-time-style key a group is listed under: mine to update or withdraw, and nobody can tell it is mine. */
    const listingSk = (gid) => NS.seal.wrapSecret(state.mySecretKey, `listing|${gid}`);
    /** List (or, with unlist, withdraw) a group in the public directory. Work: the guide tier, so a flood costs. */
    async function publishListing(gid, { unlist = false } = {}) {
        const g = state.groups[gid];
        if (!g || !state.mySecretKey) return false;
        const content = unlist ? '' : JSON.stringify({ v: 1, name: g.name, secret: g.secret });
        // each new word on a listing is at least a second newer than the last: relays keep the newest (an unlisting must win)
        const at = Math.max(nowS(), (g.listingAt || 0) + 1);
        g.listingAt = at;
        saveState();
        const { ok } = await signAndSendWith({ kind: LISTING_KIND, created_at: at, tags: [['d', gid], ['t', LISTING_TAG]], content }, listingSk(gid), NS.guard.POW.guide);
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
     * v4.0: one row for each SECRET listed ({ gid, name, secret, at, joined, mine?, clash? }), no longer one for each id.
     * A listing under the id of another group, with a key of its own, used to take that group's row (the newest
     * won): whoever tapped Join got the other one, and the real group was gone from the list. Two such listings are
     * two rows now (tell them apart by `secret`: both have the same `gid`). `joined` is the group this very secret
     * opens being here; `clash`: its id is taken here under another secret, so joining it will be refused; and
     * nothing is listed under a main room's id at all.
     */
    async function fetchListings() {
        const latest = new Map();   // `${pubkey}|${gid}` → event
        await NS.pool.subOnce([{ kinds: [LISTING_KIND], '#t': [LISTING_TAG], limit: 300 }], (ev) => {
            const gid = (ev.tags || []).find(t => t[0] === 'd')?.[1];
            if (!/^[0-9a-f]{12}$/.test(gid || '') || ev.created_at > nowS() + 900) return;
            if (NS.guard.eventPow(ev) < NS.guard.POW.guide) return;
            const k = `${ev.pubkey}|${gid}`, was = latest.get(k);
            // the newest word of this lister; on a tie, a withdrawal wins
            if (!was || ev.created_at > was.created_at || (ev.created_at === was.created_at && !ev.content)) latest.set(k, ev);
        }, 8000, { fresh: true, all: true });
        const rows = new Map();                               // secret → its row
        const hidden = new Set(state.hiddenListings);
        const mine = myListings(latest);                      // v4.0
        for (const ev of latest.values()) {
            if (!ev.content) continue;
            let c;
            try { c = JSON.parse(ev.content); } catch { continue; }
            const gid = ev.tags.find(t => t[0] === 'd')[1];
            const secret = String(c && c.secret || '').toLowerCase();
            if (!/^[0-9a-f]{64}$/.test(secret) || Crypto.deriveGroupId(secret) !== gid) continue;
            if (roomSecret(secret) || roomId(gid) || hidden.has(gid)) continue;
            const name = plainName(c.name, 40);                // (v4.0: cleaned like every name)
            if (!name || NS.guard.checkLocal(name)) continue;
            const was = rows.get(secret), at = placeOf(secret);
            const own = mine.has(ev.id) || !!(was && was.mine);
            if (was && ev.created_at <= was.at / 1000) { if (own) was.mine = true; continue; }
            rows.set(secret, { gid, name, secret, at: ev.created_at * 1000, joined: !!(at.here && at.here.secret === secret && state.groups[at.here.id]), ...(at.clash ? { clash: true } : {}), ...(own ? { mine: true } : {}) });
        }
        return [...rows.values()].sort((a, b) => b.at - a.at).slice(0, 60);
    }
    /**
     * v4.0: which of the listings just read are this device's own, known by the key they are signed with (a listing's
     * key is made from the chat key and the group's id, so only this key's own apps can have signed it, and nobody
     * else can tell whose it is). A group was "listed by me" only on the device that had listed it: after a change of
     * phone its maker could not take it off the list, and, having no record of being its maker either, could not
     * remove anyone. Now, for each group I am in: a listing or a withdrawal signed with my key for it says I made it,
     * and whether it is on the list, as of the newest of the two.
     * latest: the newest listing event of each lister and group. → the ids of those that are mine
     */
    function myListings(latest) {
        const out = new Set();
        let changed = false;
        for (const ev of latest.values()) {
            const gid = ev.tags.find(t => t[0] === 'd')[1], g = state.groups[gid];
            if (!g || g.closed) continue;
            let own = false;
            try { own = NostrTools.getPublicKey(listingSk(gid)) === ev.pubkey; } catch {}
            if (!own) continue;
            out.add(ev.id);
            if (!okPk(g.owner)) { g.owner = state.myPublicKey; delete g.seek; delete g.made; makerDue.delete(gid); changed = true; }
            if ((g.listingAt || 0) > ev.created_at) continue;  // (older than a word on this listing this device has itself sent since)
            let on = false;
            try { on = !!ev.content && String(JSON.parse(ev.content).secret || '').toLowerCase() === g.secret; } catch {}
            if (!!g.listed !== on || !!g.listedBy !== on || g.listingAt !== ev.created_at) changed = true;
            g.listingAt = ev.created_at;
            if (on) { g.listed = true; g.listedBy = true; } else { g.listed = false; delete g.listedBy; }
        }
        if (changed) { saveState(true); notifyUpdate(); }
        return out;
    }
    /** Join a group from the public list. listing: a row of fetchListings (told apart by its `secret`: two rows can have one `gid`). */
    function joinListed(listing) {
        if (!listing || !/^[0-9a-f]{64}$/.test(listing.secret || '') || Crypto.deriveGroupId(listing.secret) !== listing.gid) throw new Error('That group listing is not valid');
        const r = joinBySecret(listing.secret, listing.name, { listed: true }, 'listing');
        // v4.0: should this be a group this very key put on the list (its maker, on a new phone), the list says so: one more look (myListings)
        if (subscribed) fetchListings().catch(() => {});
        return r;
    }
    function hideListing(gid, name = null) {
        if (!/^[0-9a-f]{12}$/.test(gid || '')) return;
        if (!state.hiddenListings.includes(gid)) state.hiddenListings.push(gid);
        if (name) state.hiddenNames = { ...(state.hiddenNames || {}), [gid]: asName(name, 40) };   // v4.2: so that it can be found again to show it
        saveState(true);
    }
    /** v4.2: the public groups hidden here: [{ gid, name (null: hidden before names were kept) }], the latest first; and one of them shown again. */
    const getHiddenListings = () => state.hiddenListings.slice().reverse().map(gid => ({ gid, name: (state.hiddenNames || {})[gid] || null }));
    function unhideListing(gid) {
        state.hiddenListings = state.hiddenListings.filter(x => x !== gid);
        if (state.hiddenNames) delete state.hiddenNames[gid];
        saveState(true); notifyUpdate();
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
    const leftNow = new Set();                                // groups and rooms left since the app was opened (see rekey)

    // ---------- v4.0: an id is a label, not proof ----------
    // A group's id is twelve characters of a 32-bit hash of its secret (kept as it is: ids are stored on every device
    // and travel in links and listings). A second secret with an id of one's choosing takes seconds to find. Wherever
    // the app asked "is this group here?" by its id alone, such a secret passed for a group or a main room this device
    // has: joined from a link or from the public list it took the room's place (the room went silent, what was typed
    // in it went out under the other key, leaving it removed the room), and a main room's own key, joined by a link,
    // came in as a "private group". Now the secret decides, and one id is one conversation on a device:
    //   - a main room's secret opens that room, whatever brought it in;
    //   - a secret whose id is a main room's (joined here or not), or that of a conversation here, under another
    //     secret is never opened: "That invite does not match a group this app can open.";
    //   - what is new comes in by a whole secret only, in small letters (64 hex: a shorter one made a group no key
    //     opens, and one in capitals is the same key under another id).
    /** SHA-256 of some words, in hex, at once (seal.js has it; crypto.subtle only answers later). */
    const sha256Hex = (words) => NS.seal.hex(NS.seal.sha256(new TextEncoder().encode(String(words))));
    let roomList = null, roomsFor = null;
    /** The host's main rooms, each with its secret and its id, whether this device is in them or not. */
    function mainRooms() {
        if (roomList && roomsFor === PUBLIC_ROOMS) return roomList;
        if (!NS.seal) return [];
        const list = [];
        for (const [key, room] of Object.entries(PUBLIC_ROOMS)) {
            if (!room || typeof room.passphrase !== 'string' || !room.passphrase) continue;
            const secret = sha256Hex(room.passphrase);
            list.push({ key, secret, id: Crypto.deriveGroupId(secret) });
        }
        roomList = list; roomsFor = PUBLIC_ROOMS;
        return list;
    }
    /** Is this id a main room's? */
    const roomId = (id) => mainRooms().some(r => r.id === id);
    /** Is this a main room's secret: one of the host's, or one this device still holds from an earlier list of them? */
    const roomSecret = (secret) => mainRooms().some(r => r.secret === secret) || Object.values(state.publicRoomSecrets || {}).includes(secret);
    /**
     * Where a secret leads on this device (secret: 64 hex, small letters):
     *   { room }   it is a main room's own (room: the room's key in the host's list)
     *   { here }   the conversation it opens is on this device (here: that conversation; for a group that has moved to a
     *              new key since, the group as it is now)
     *   { clash }  its id is taken, by a main room or by a conversation here, under another secret: it is never opened
     *   neither    nothing here answers to it: it can be joined
     * Always with `id`, the id that goes with the secret.
     */
    function placeOf(secret) {
        const id = Crypto.deriveGroupId(secret);
        const room = mainRooms().find(r => r.secret === secret);
        if (room) return { id, room: room.key };
        const conv = getGroupOrRoom(id);
        if (conv && conv.secret === secret) return { id, here: conv };
        if (conv || roomId(id) || roomSecret(secret)) return { id, clash: true };
        // a group that has moved on since (removing someone moves it): its old link leads to where it is now
        const now = state.groups[(state.movedGroups || {})[id]];
        if (now) {
            const was = (Array.isArray(now.prev) ? now.prev : []).find(x => x && x.gid === id);
            return was && was.secret !== secret ? { id, clash: true } : { id, here: now };   // (a move from before v4.0 left no key to compare: the id is all there is)
        }
        return { id };
    }
    const NO_MATCH = (what = 'invite') => new Error(`That ${what} does not match a group this app can open.`);
    /** A new group's secret: random, with an id that nothing on this device answers to (one in four thousand million is, and its group would be refused). */
    function freeSecret() {
        for (;;) {
            const secret = Crypto.randomHex(32), at = placeOf(secret);
            if (!at.room && !at.here && !at.clash && !(state.movedGroups || {})[at.id]) return secret;
        }
    }
    /**
     * One id, one conversation, in what this device holds, and a main room is never a "private group". Three things an
     * earlier version could leave behind are put right:
     *   - a group whose key is a main room's own (joined from a crafted link, under the room's id, or, with the key
     *     written in capitals, under another): what it holds was said in the room. Its messages go to the room (words
     *     only: a main room shows no photos, and none of the lines a group writes about itself), which is joined if it
     *     was not, and the copy goes;
     *   - a group under a main room's id with a key of its own (made to have that id): it goes;
     *   - a group beside a room of this device under one id: the same, by whether their keys are the same.
     * → was anything changed?
     */
    function foldCopies() {
        const rooms = mainRooms();
        let changed = false;
        for (const id of Object.keys(state.groups)) {
            const copy = state.groups[id];
            const key = copy && typeof copy.secret === 'string' ? copy.secret.toLowerCase() : '';
            const own = rooms.find(r => r.secret === key) || null;            // the main room this "group" really is
            const beside = state.publicRooms[id] || null;                     // a room of this device under the same id
            if (!own && !beside && !rooms.some(r => r.id === id)) continue;   // an ordinary group
            let room = null;
            if (own) {
                const r = PUBLIC_ROOMS[own.key];
                room = state.publicRooms[own.id] || (state.publicRooms[own.id] = { id: own.id, name: r.name, secret: own.secret, roster: {}, messages: [], connected: false, lastReadTs: 0,
                    createdAt: Number(copy.createdAt) || Date.now(), isPublic: true, roomKey: own.key, emoji: r.emoji });
            } else if (beside && key && beside.secret === key) room = beside;   // (a room the host no longer lists, kept twice)
            if (room) {
                if (!Array.isArray(room.messages)) room.messages = [];
                const ids = new Set(room.messages.map(m => m && m.id));
                for (const m of Array.isArray(copy.messages) ? copy.messages : []) {
                    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || m.system || m.type === 'image' || m.localId || ids.has(m.id)) continue;
                    room.messages.push(m); ids.add(m.id);
                }
                ordered(room.messages);
                trimTo(room.messages, CONFIG.MAX_IN_MEMORY);
                room.lastReadTs = Math.max(Number(room.lastReadTs) || 0, Number(copy.lastReadTs) || 0);
                if (!room.roster || typeof room.roster !== 'object') room.roster = {};
                for (const [pk, r] of Object.entries(copy.roster && typeof copy.roster === 'object' ? copy.roster : {})) if (!room.roster[pk] && r && typeof r === 'object') room.roster[pk] = r;
            }
            delete state.groups[id];
            if (state.activeGroupId === id) {
                const now = room ? room.id : (state.publicRooms[id] ? id : null);
                state.activeGroupId = now; state.activeIsPublic = !!now;
            }
            state.fullOnce = true;                            // (the room was not read while the copy stood in its place)
            changed = true;
        }
        return changed;
    }
    /**
     * One of the app's own lines in a custom group ("Ann joined the group"): said to the others, and shown here too once it
     * went out (v3.56: this device does not hear itself, so your own joining showed only after the next start).
     */
    function sayLine(groupId, what) {
        const text = `${state.myName} ${what} the group`, p = { type: 'chat', text, from: state.myName, system: true };
        publishToGroup(groupId, p).then((r) => {
            const g = state.groups[groupId];
            if (!r.ok || !g || !p.stamp) return;
            addMessage(g, { id: r.event.id, type: 'chat', system: true, mine: true, sealed: true, text, from: state.myName, fromPubkey: state.myPublicKey, ts: p.stamp.at * 1000 + p.stamp.ms, data: null, replyTo: null, status: 'sent' });
            saveState(); notifyUpdate();
        }).catch(() => {});
    }
    function makeGroup(id, name, secret, extra = {}) {
        return {
            id, name, secret,
            roster: { [state.myPublicKey]: { name: state.myName } },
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
        return enterRoom(roomKey, state.publicRoomSecrets[roomKey], quiet);
    }
    /** A main room on this device: joined if it was not, and opened. (v4.0: apart from joinPublicRoom, so that a room's own key met in a link or a listing opens the room at once: joinBySecret.) */
    function enterRoom(roomKey, secret, quiet = false) {
        const room = PUBLIC_ROOMS[roomKey];
        const groupId = Crypto.deriveGroupId(secret);
        state.publicRoomSecrets[roomKey] = secret;

        if (!state.publicRooms[groupId]) {
            state.publicRooms[groupId] = makeGroup(groupId, room.name, secret, { isPublic: true, roomKey, emoji: room.emoji });
            foldCopies();                                               // (v4.0: nothing kept as a "private group" stands beside it)
            if (subscribed) rekeyed(leftNow.delete(groupId));           // its history is in the mailbox already: look again with its key
            if (!quiet) { Notify.toast(`Joined ${room.name}!${MARK ? ` ${MARK}` : ''}`, 'success'); state.publicRooms[groupId].createdAt = tellMyself({ room: roomKey, on: 1 }); }   // (v4.2: my other devices too)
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
        const name = plainName(options.name, 40) || GROUP_NAME;   // (v3.56: spaces are no name)
        if (NS.guard.checkLocal(name)) throw new Error('Group name contains inappropriate content');

        const secret = freeSecret();
        const groupId = Crypto.deriveGroupId(secret);
        const extra = { hasPassword: false, owner: state.myPublicKey };   // v3.47: who made it (only they can remove people)
        // v3.46: a public group is listed in New for anyone to find and join (no password: anyone means anyone)
        if (options.listed) { extra.listed = true; extra.listedBy = true; options.password = null; }

        if (options.password) {
            if (String(options.password).length < 8) throw new Error('Use at least 8 characters for the password.');
            extra.hasPassword = true;
            extra.inviteEnc = PW2 + NostrTools.nip44.encrypt(secret, Crypto.groupKey(await stretched(options.password, groupId)));
        }

        state.groups[groupId] = makeGroup(groupId, name, secret, extra);
        sayLine(groupId, 'created');
        state.groups[groupId].createdAt = tellMyself({ g: noteOf(state.groups[groupId]) });     // v4.2
        state.activeGroupId = groupId;
        state.activeIsPublic = false;
        saveState(true);
        notifyUpdate();
        // v3.46: the public listing needs the guide tier of work (seconds on a phone): it goes out in the background
        const listing = extra.listed ? publishListing(groupId).catch(() => false) : null;
        return { groupId, invite: getInviteInfo(groupId), listing };
    }

    /**
     * Into the group a secret opens: joined if it is not on this device, opened if it is. what: the word for what brought
     * the secret ("invite", "listing"), for the message when it cannot be opened.
     * v4.0: the secret decides, never its id (placeOf): a main room's opens that room; one whose id is taken here under
     * another secret is refused; and only a whole secret is one.
     */
    function joinBySecret(secret, name = null, extra = {}, what = 'invite') {
        secret = String(secret || '').toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error('Invalid invite');
        const at = placeOf(secret);
        if (at.clash) throw NO_MATCH(what);
        if (at.room) return enterRoom(at.room, secret);
        // (v3.56: the link of a group that has moved on since, opened by someone who moved with it, leads to where it is now: at.here)
        const groupId = at.here ? at.here.id : at.id;
        if (!at.here) {
            if (Object.keys(state.groups).length >= CONFIG.MAX_GROUPS) throw new Error(`Max ${CONFIG.MAX_GROUPS} private groups`);
            const ex = { ...extra };
            if (!okPk(ex.owner)) delete ex.owner;                // v3.47: only a well-formed key
            // v4.0: who made the group goes on record once. Not named by what brought this device in: anyone can join a
            // listed group and say they made it, so there nobody is taken for its maker; elsewhere the group's own
            // history says, once it has been read through (seekMaker).
            if (!ex.owner && ex.listed) ex.owner = 'unknown';
            const g = state.groups[groupId] = makeGroup(groupId, asName(name, 40) || GROUP_NAME, secret, ex);   // (v4.0: a link's name is cleaned like every name)
            if (subscribed) rekeyed(leftNow.delete(groupId));
            seekMaker(g, subscribed);
            // (v4.3: not in a group anyone can find and read: it told whoever put its link up who had tapped it. A private
            // group is told who came in, always)
            if (!g.listed) sayLine(groupId, 'joined');
            g.createdAt = tellMyself({ g: noteOf(g) });       // v4.2
            Notify.toast('Joined the group! 🎉', 'success');
        }
        state.activeGroupId = groupId;
        state.activeIsPublic = !!state.publicRooms[groupId];
        saveState(true);
        notifyUpdate();
        return { groupId };
    }

    // ---- Invite links ----
    // open:      #i=<secret>.<b64name>
    // password:  #j=<groupId>.<b64(nip44enc(secret))>.<b64name>
    // legacy v2: #<hex-secret>  (still accepted, treated as open)
    /** v4.0: what an invite link starts with: the host's say (config.inviteBase), else this page's own address. */
    const inviteBase = () => { const b = ask(cfg.inviteBase); return typeof b === 'string' && b ? b : `${window.location.origin}${window.location.pathname}`; };
    /**
     * v4.3: the password of a group made from now on is worked on (PBKDF2, 200,000 rounds, mixed with the group's id)
     * before it becomes the key that locks the group's own: with one round of SHA-256 whoever had the link could try
     * the words of a dictionary in a second. Such a link starts with #k= (an app from before v4.3 says it cannot read
     * it); what it locks is kept and passed on with a mark in front, so that no app takes it for the old kind. Links
     * from before (#j=) keep opening, and a group that has one keeps giving it out.
     */
    const PW2 = 'k2:';
    const stretched = async (password, gid) => NS.meet.hex(await NS.meet.stretch(String(password), `${PREFIX} group password v2|${gid}`));
    function getInviteInfo(groupId) {
        const group = state.groups[groupId];
        if (!group) return null;
        const base = inviteBase();
        const o = okPk(group.owner) ? `.${group.owner}` : '';   // v3.47: who made it, so the one joining knows whose moves to follow
        if (group.hasPassword && String(group.inviteEnc || '').startsWith(PW2)) {
            return { url: `${base}#k=${group.id}.${b64u(group.inviteEnc.slice(PW2.length))}.${b64u(group.name)}${o}`, hasPassword: true };
        }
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
            if (!secret || !/^[0-9a-f]{64}$/i.test(secret)) return null;   // (v4.0: a whole secret only: a shorter one never opened anything)
            return { mode: 'open', secret: secret.toLowerCase(), name: nameB64 ? unb64u(nameB64) : null, owner: okPk(owner) };
        }
        if (hash.startsWith('j=') || hash.startsWith('k=')) {      // (k=, v4.3: the password is stretched: PW2)
            const [groupId, encB64, nameB64, owner] = hash.slice(2).split('.');
            const enc = encB64 ? unb64u(encB64) : null;
            if (!groupId || !enc) return null;
            return { mode: 'password', groupId, enc: hash[0] === 'k' ? PW2 + enc : enc, name: nameB64 ? unb64u(nameB64) : null, owner: okPk(owner) };
        }
        // v4.2: an invite code, in a link (#c=…) or by itself; a device's code (#link=…); a person's own link (#u=…)
        const code = NS.meet && (hash.startsWith('c=') ? NS.meet.tidy(hash.slice(2)) : /^[\s0-9A-Za-z-]{12,20}$/.test(hash) ? NS.meet.tidy(hash) : null);
        if (code) return { mode: 'code', code: NS.meet.show(code), name: null };
        if (hash.startsWith('link=')) return /^[\w-]{43}$/.test(hash.slice(5)) ? { mode: 'link', text: hash.slice(5), name: null } : null;
        if (hash.startsWith('u=')) {
            const [pk, nameB64] = hash.slice(2).split('.');
            return okPk(pk) && pk !== state.myPublicKey ? { mode: 'user', pk, name: asName(nameB64 ? unb64u(nameB64) : '', 24) || PERSON } : null;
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
        if (invite.mode === 'code') return acceptCode(invite.code);     // v4.2
        if (invite.mode === 'password') {
            if (!password) throw new Error('This group needs a password');
            const two = String(invite.enc || '').startsWith(PW2);
            const pwKeyHex = two ? await stretched(password, invite.groupId) : await Crypto.sha256(password);
            let secret = null;
            try { secret = String(NostrTools.nip44.decrypt(two ? invite.enc.slice(PW2.length) : invite.enc, Crypto.groupKey(pwKeyHex)) || '').toLowerCase(); } catch {}
            if (!secret || Crypto.deriveGroupId(secret) !== invite.groupId) throw new Error('Wrong password for this group');
            return joinBySecret(secret, invite.name, { hasPassword: true, inviteEnc: invite.enc, ...(okPk(invite.owner) ? { owner: invite.owner } : {}) });
        }
        throw new Error('Invalid invite link');
    }

    // ========== v4.2: MEETING POINTS ==========
    // Three things two devices do with nothing but the shared mailbox and something both know (meet.js):
    //   an invite code     XXXX-XXXX-XXXX, or a link holding it: a group's key waits in one box under a key made from the
    //                      code. It ends by itself, can be ended early, and can be good for one person only. (A plain
    //                      invite link holds the group's key itself, so whoever ever sees it can join for good.)
    //   linking a device   the old device shows a code holding 32 random bytes; what the new one needs waits under the key
    //                      made from them, for ten minutes, on our own relay alone
    //   a room from a name both sides make the room's key from the same words: nothing is created, listed or announced
    // To a relay such a box ("a drop") is one more sealed box in the mailbox. And picking one up asks for nothing in
    // particular: the mailbox is read a page at a time, as every device reads it, and the one box the key opens is found
    // here. So no relay can tell that an invite was used, or put the two people together.
    const NO_LINE = () => new Error('No connection right now. Try again when you are online.');
    const ENDED = () => new Error('This invite has ended or was already used.');
    const okKey = (k) => { try { NostrTools.getPublicKey(k); return true; } catch { return false; } };
    const dropKeys = (secret) => { const sealKey = Crypto.groupKey(secret); return { gid: Crypto.deriveGroupId(secret), sealKey, wrapKey: NS.seal.groupWrapKey(sealKey) }; };
    /** Put payloads where the holder of `secret` finds them, a box each. exp: when the relays may let go of them (the box says it roughly: seal.js outerEnd). → the boxes' ids, or null: they did not all go out (none is left behind then). */
    async function putDrop(secret, parts, { exp, keep = false, only = null }) {
        const k = dropKeys(secret), ids = [];
        for (let i = 0; i < parts.length; i++) {
            const wsk = await NS.meet.dropSigner(secret, okKey, i);
            const pack = NS.seal.group(state.mySecretKey, state.myPublicKey, k.gid, k.sealKey, parts[i], { wsk, exp });
            const r = await signAndSendWith(pack.wraps[0].tpl, wsk, NS.guard.POW.chat, { keep, ...(only ? { only } : {}) });
            ids.push(r.event.id);
            if (!r.ok) { burnDrop(secret, ids, only); return null; }
        }
        return ids;
    }
    /** Have the relays delete a drop's boxes: either side can (both can make the keys that signed them). ids: by box, in order; null where it is not known. only: where they are (none is asked to delete what it never had). One box a request, as requestDelete. */
    async function burnDrop(secret, ids, only = null) {
        for (let i = 0; i < ids.length; i++) {
            if (!ids[i]) continue;
            if (i) await sleep(150 + Math.random() * 350);
            try { NS.pool.paid(ids[i]); await signAndSendWith({ kind: 5, content: '', tags: [['e', ids[i]], ['k', String(NS.seal.KIND.WRAP)]], created_at: nowS() - Math.floor(Math.random() * 7200) }, await NS.meet.dropSigner(secret, okKey, i), NS.guard.POW.chat, { keep: true, ...(only ? { only } : {}) }); }
            catch (e) { console.warn(`${TAG} could not end it:`, e?.message || e); }
        }
    }
    /**
     * Look for a drop in the mailbox as far back as `since`. enough(parts): is that all of it.
     * → { state: 'found', parts: [{ c: payload, by: who sealed it, box }] } | { state: 'none' } | { state: 'unknown' } (nobody could be asked)
     * Our own relay has the last word where it can be reached: it honours an end and a deletion, which others may not.
     */
    async function takeDrop(secret, since, enough) {
        const k = dropKeys(secret), found = new Map();
        const look = (ev) => {
            if (!ev || found.has(ev.id)) return;
            const hit = NS.seal.trial(ev, [{ gid: k.gid, wrapKey: k.wrapKey }], null);
            if (!hit) return;
            let signed = false;
            try { signed = NostrTools.verifyEvent(ev); } catch { /* not signed */ }
            const r = signed ? NS.seal.unseal(hit.json, () => k.sealKey) : null;
            if (r && r.kind === NS.seal.KIND.GROUP && r.tags.some(t => t[0] === 'g' && t[1] === k.gid)) found.set(ev.id, { c: r.c, by: r.pubkey, box: ev.id });
        };
        const done = () => found.size > 0 && enough([...found.values()]);
        for (let i = 0; i < 60 && !NS.pool.isOpen(NS.pool.OWN); i++) await sleep(150);        // (opened from a link, the page has only just begun to dial)
        let asked = false;
        for (const url of [NS.pool.OWN, ...NS.pool.RELAYS.filter(u => u !== NS.pool.OWN)]) {
            if (!NS.pool.isOpen(url)) continue;
            const c = cursorAt(nowS() + AHEAD_S);
            let through = true;
            while (!c.end && !done()) if (!(await pageOf(url, NS.seal.MAILBOX, c, hourDown(since), PAGE, 10000, look))) { through = false; break; }
            if (done()) return { state: 'found', parts: [...found.values()] };
            if (through) { asked = true; if (url === NS.pool.OWN) break; }
        }
        return { state: asked ? 'none' : 'unknown' };
    }

    // ---- invite codes ----
    const CODES_MAX = 10, CODE_DAYS = [1, 7, 28];             // (no longer: a device reads the mailbox a month back)
    // (off: ended early. It stays on the list until its own end, unseen, or another tab's older save would bring it back)
    const keptCodes = (g) => { const now = Date.now(), list = (Array.isArray(g.codes) ? g.codes : []).filter(c => c && c.exp > now); if (g.codes && g.codes.length !== list.length) g.codes = list; return list; };
    const liveCodes = (g) => keptCodes(g).filter(c => !c.off);
    /** Another tab's copy of the group: its codes, and those ended there. → does what is stored lack one of mine, or that it has ended? */
    function mergeCodes(mine, theirs) {
        if (!mine.codes && !theirs.codes) return false;
        const list = keptCodes(mine).slice(), there = keptCodes(theirs);
        for (const c of there) { const m = list.find(x => x.code === c.code); if (!m) list.push(c); else if (c.off) m.off = 1; }
        mine.codes = list;
        return list.some(c => { const t = there.find(x => x.code === c.code); return !t || (c.off && !t.off); });
    }
    const codeUrl = (code) => `${inviteBase()}#c=${code}`;
    /** A code that lets people into a private group until it ends. → { code, url, exp (ms), once } */
    async function createInviteCode(groupId, { days = 7, once = false } = {}) {
        const g = state.groups[groupId];
        if (!g || g.closed) throw new Error('That group is not on this device any more');
        if (g.listed) throw new Error('Anyone can join a public group: its link is enough.');
        if (liveCodes(g).length >= CODES_MAX) throw new Error('This group has ten codes already. End one first.');
        const code = NS.meet.newCode(), secret = await NS.meet.codeSecret(code, PREFIX);
        const exp = nowS() + (CODE_DAYS.includes(days) ? days : 7) * DAY;
        const ids = await putDrop(secret, [{ type: 'code', ...noteOf(g), by: state.myName, exp, ...(once ? { once: 1 } : {}) }], { exp, keep: true });
        if (!ids) throw NO_LINE();
        const now = state.groups[groupId];                    // (it may have moved to a new key while the box was on its way: the code leads nowhere then)
        if (!now || now.secret !== g.secret) { burnDrop(secret, ids); throw new Error('The group has just changed. Try again.'); }
        const c = { code, exp: exp * 1000, once: !!once, box: ids[0], at: Date.now() };
        now.codes = [...keptCodes(now), c];
        saveState(true); notifyUpdate();
        return { code, url: codeUrl(code), exp: c.exp, once: c.once };
    }
    /** The codes of a group made on this device and still good, the one that ends first first. */
    const listInviteCodes = (groupId) => { const g = state.groups[groupId]; return g ? liveCodes(g).slice().sort((a, b) => a.exp - b.exp).map(c => ({ code: c.code, url: codeUrl(c.code), exp: c.exp, once: !!c.once })) : []; };
    /** End codes now: what they lead to is deleted from the relays. */
    async function endCodes(codes) {
        for (const c of Array.isArray(codes) ? codes : []) if (c && !c.off && c.exp > Date.now() && c.box) await burnDrop(await NS.meet.codeSecret(c.code, PREFIX), [c.box]);
    }
    async function revokeInviteCode(groupId, code) {
        const g = state.groups[groupId], c = g && liveCodes(g).find(x => x.code === code);
        if (!c) return false;
        c.off = 1;
        saveState(true); notifyUpdate();
        await endCodes([{ ...c, off: 0 }]);
        return true;
    }
    let peeked = null;                                        // the invite a code led to a moment ago: { code, d, at }
    async function readCode(code, afresh) {
        const c = NS.meet.tidy(code);
        if (!c) throw new Error('That is not an invite code.');
        if (peeked && peeked.code === c && !afresh && Date.now() - peeked.at < 120000) return peeked.d;
        const secret = await NS.meet.codeSecret(c, PREFIX);
        const got = await takeDrop(secret, nowS() - 28 * DAY - NS.seal.SKEW, () => true);
        if (got.state === 'unknown') throw NO_LINE();
        const d = got.state === 'found' ? got.parts.find(p => p.c.type === 'code' && /^[0-9a-f]{64}$/.test(p.c.secret || '') && Number(p.c.exp) > nowS()) : null;
        if (!d) throw ENDED();
        peeked = { code: c, d: { ...d, drop: secret }, at: Date.now() };
        return peeked.d;
    }
    /** What an invite opens, before saying yes to it: { name, by, joined: its id here, when I am in it already }. A code is looked up for that (the other links say it themselves). */
    async function peekInvite(invite) {
        if (!invite || invite.mode !== 'code') return { name: (invite && invite.name) || null, by: null, joined: null };
        const d = await readCode(invite.code, false), here = placeOf(d.c.secret).here;
        return { name: asName(d.c.name, 40) || GROUP_NAME, by: asName(d.c.by, 24) || null, joined: here ? here.id : null };
    }
    async function acceptCode(code) {
        const first = await readCode(code, false), here = placeOf(first.c.secret).here;
        if (here) return joinBySecret(first.c.secret);                    // (in it already: a code good for one person stays for that person)
        const d = first.c.once ? await readCode(code, true) : first;      // (one good for one person: is it still there?)
        const r = joinBySecret(d.c.secret, d.c.name, { ...(okPk(d.c.owner) ? { owner: d.c.owner } : {}), ...(d.c.pw && typeof d.c.enc === 'string' ? { hasPassword: true, inviteEnc: d.c.enc } : {}) });
        if (d.c.once) { peeked = null; burnDrop(d.drop, [d.box]); }
        return r;
    }

    // ---- a person's own link ----
    const getMyLink = () => `${inviteBase()}#u=${state.myPublicKey}.${b64u(state.myName)}`;

    // ---- linking a device ----
    const LINK_S = 600, LINK_CHUNK = 13400;                   // ten minutes; and what fits one box, in letters of base64
    let offer = null;                                         // what this device is showing: { tag, end(taken) }
    const linkTag = (secret) => NS.seal.hex(NS.seal.sha256(new TextEncoder().encode(`linked|${secret}`))).slice(0, 16);
    /**
     * On the device that has the chats: a code for the other one. What waits under it is a backup (exportBundle): the
     * chat key, the groups' keys, whom one talks to, the host's own settings. The messages are on the relays.
     * → { url, exp (ms), taken: a promise: true once the other device has it, false when it ended, cancel() }
     */
    async function linkOffer() {
        if (offer) offer.end(false);
        if (!NS.pool.isOpen(NS.pool.OWN)) throw NO_LINE();
        const text = NS.meet.newLinkSecret(), secret = await NS.meet.linkSecret(text, PREFIX), exp = nowS() + LINK_S;
        const packed = NS.meet.b64u(new TextEncoder().encode(JSON.stringify(exportBundle())));
        const of = Math.ceil(packed.length / LINK_CHUNK);
        const ids = await putDrop(secret, Array.from({ length: of }, (_, part) => ({ type: 'link', part, of, exp, d: packed.slice(part * LINK_CHUNK, (part + 1) * LINK_CHUNK) })), { exp: nowS() + 3600, only: [NS.pool.OWN] });   // (on the outside it ends like a message that lasts an hour)
        if (!ids) throw NO_LINE();
        const me = {};
        const taken = new Promise((resolve) => {
            const timer = setTimeout(() => me.end(false), LINK_S * 1000);
            me.end = (yes) => { clearTimeout(timer); if (offer === me) offer = null; if (!yes) burnDrop(secret, ids, [NS.pool.OWN]); resolve(yes); };
        });
        me.tag = linkTag(secret);
        offer = me;
        return { url: `${inviteBase()}#link=${text}`, exp: exp * 1000, taken, cancel: () => me.end(false) };
    }
    let linked = null;                                        // on the new device: what was found, until it is used: { json, secret, ids, sk, pk }
    /** On the new device: what is waiting there. → { name, groups: their names, mine: something of an earlier chat is on this device } */
    async function linkPeek(invite) {
        const secret = await NS.meet.linkSecret(invite && invite.text, PREFIX);
        if (!secret) throw new Error('That is not a code for moving your chats.');
        const parts = (list) => { const first = list.find(p => p.c.type === 'link' && Number.isInteger(p.c.of) && p.c.of > 0 && p.c.of < 200 && Number(p.c.exp) > nowS()); return first ? Array.from({ length: first.c.of }, (_, i) => list.find(p => p.c.type === 'link' && p.c.part === i && p.c.of === first.c.of && p.by === first.by && typeof p.c.d === 'string')) : [null]; };
        const got = await takeDrop(secret, nowS() - NS.seal.SKEW - LINK_S, (list) => parts(list).every(Boolean));
        if (got.state === 'unknown') throw NO_LINE();
        const all = got.state === 'found' ? parts(got.parts) : [];
        const gone = new Error('This code has ended or was already used. Show a new one on the other device.');
        if (!all.length || !all.every(Boolean)) throw gone;
        let json, b, sk, pk;
        try { json = new TextDecoder().decode(NS.meet.unb64u(all.map(p => p.c.d).join(''))); b = JSON.parse(json); sk = Crypto.hexToBytes(String(b.identity.sk).toLowerCase()); pk = NostrTools.getPublicKey(sk); } catch { throw gone; }
        // (sealed by the very key it carries: nobody else can have put it there)
        if (!all.every(p => p.by === pk) || b.app !== APP) throw gone;
        linked = { json, secret, ids: all.map(p => p.box), sk, pk };
        return { name: asName(b.identity.name, 24) || PERSON, groups: Object.values(b.groups || {}).map(g => asName(g && g.name, 40)).filter(Boolean), same: pk === state.myPublicKey,
            mine: Object.keys(state.groups).length > 0 || Object.values(state.dmThreads).some(t => !isRequest(t) && t.messages.length > 0) };
    }
    /** Use it here: as importing a backup (the caller loads the page again when this has answered). The other device is told, and the code ends. → as importBundle */
    async function linkApply() {
        const l = linked;
        if (!l) return { ok: false, error: 'nothing to use' };
        const r = importBundle(l.json);
        if (!r.ok) return r;
        linked = null;
        try {
            const pack = NS.seal.dm(l.sk, l.pk, l.pk, { type: 'react', e: 'sync', sync: 1, to: '', at: Date.now(), linked: linkTag(l.secret) }, { selfOnly: true });
            await Promise.race([Promise.all([signAndSendWith(pack.wraps[0].tpl, pack.wraps[0].sk, NS.guard.POW.chat), burnDrop(l.secret, l.ids, [NS.pool.OWN])]), sleep(6000)]);
        } catch (e) { console.warn(`${TAG} link:`, e?.message || e); }
        return r;
    }

    // ---- notes to my other devices ----
    // Every device of mine holds the same chat key, so a private message to myself reaches them all, and nobody else can
    // tell it from any other. One is written when I make, join or leave a group, or go into or out of a room: the
    // others do the same, quietly. The newest word on each group counts, whatever order the notes are read in: a leave
    // is remembered (leftKey) and so is when a group was joined (createdAt). An app from before v4.2 drops them.
    const noteOf = (g) => ({ secret: g.secret, name: g.name, ...(okPk(g.owner) ? { owner: g.owner } : {}), ...(g.hasPassword && g.inviteEnc ? { pw: 1, enc: g.inviteEnc } : {}), ...(g.listed ? { listed: 1 } : {}) });
    let noteAt = 0;
    /** → the time it says. (v4.3: each later than the one before it: left and back in one breath is read as that, never the other way round) */
    function tellMyself(what) {
        const at = noteAt = after(noteAt);
        if (!state.mySecretKey || !booted) return at;
        try {
            const pack = NS.seal.dm(state.mySecretKey, state.myPublicKey, state.myPublicKey, { type: 'react', e: 'sync', sync: 1, to: '', at, ...what }, { selfOnly: true });
            sendPack(pack, { keep: true }).catch(e => console.warn(`${TAG} note:`, e?.message || e));
        } catch (e) { console.warn(`${TAG} note:`, e?.message || e); }
        return at;
    }
    let noteTimer = null;
    function onNote(c, ts) {
        if (!c || c.type !== 'react' || c.sync !== 1) return;
        if (typeof c.linked === 'string') { if (offer && offer.tag === c.linked) offer.end(true); return; }
        const at = Math.min(Number(c.at) > 0 ? Number(c.at) : ts, ts + 1000);   // (never later than its box allows)
        const joinedAfter = (conv) => (Number(conv.createdAt) || 0) >= at;
        let changed = false, look = false;
        const put = (list, conv) => { list[conv.id] = conv; changed = look = true; };
        // (it is here: joined at this time too, all the same. Joined, left and joined again, and read out of order, the
        // leave would else count against the first of the two and take the group away)
        const again = (conv) => { if (conv && !joinedAfter(conv)) { conv.createdAt = at; saveState(); } };
        const drop = (list, id) => {
            if (list[id] && joinedAfter(list[id])) return;    // joined again here since
            if (list[id]) { delete list[id]; changed = true; if (state.activeGroupId === id) { state.activeGroupId = null; state.activeIsPublic = false; } }
            if (goneAt(leftKey(id)) < at) { markGone(leftKey(id), at); saveState(); }
        };
        if (c.g && typeof c.g === 'object' && /^[0-9a-f]{64}$/.test(c.g.secret || '')) {
            const place = placeOf(c.g.secret);
            if (place.here) { again(place.here); return; }
            if (place.room || place.clash || goneAt(leftKey(place.id)) >= at || Object.keys(state.groups).length >= CONFIG.MAX_GROUPS) return;
            const g = makeGroup(place.id, asName(c.g.name, 40) || GROUP_NAME, c.g.secret, { createdAt: at, ...(okPk(c.g.owner) ? { owner: c.g.owner } : c.g.listed ? { owner: 'unknown' } : {}), ...(c.g.pw && typeof c.g.enc === 'string' ? { hasPassword: true, inviteEnc: c.g.enc } : {}), ...(c.g.listed ? { listed: true } : {}) });
            put(state.groups, g);
            if (unsettled(g)) g.seek = 1;
        } else if (typeof c.leave === 'string' && /^[0-9a-f]{12}$/.test(c.leave)) drop(state.groups, c.leave);
        else if (typeof c.room === 'string' && has(PUBLIC_ROOMS, c.room)) {
            const r = mainRooms().find(x => x.key === c.room), room = PUBLIC_ROOMS[c.room];
            if (!r) return;
            if (c.on === 0) drop(state.publicRooms, r.id);
            else if (state.publicRooms[r.id]) again(state.publicRooms[r.id]);
            else if (goneAt(leftKey(r.id)) < at) { state.publicRoomSecrets[c.room] = r.secret; put(state.publicRooms, makeGroup(r.id, room.name, r.secret, { isPublic: true, roomKey: c.room, emoji: room.emoji, createdAt: at })); }
        } else if (c.named && typeof c.named === 'object') {
            const r = namedRoom(c.named);
            if (!r) return;
            if (c.on === 0) drop(state.publicRooms, r.id);
            else if (state.publicRooms[r.id]) again(state.publicRooms[r.id]);
            else if (!placeOf(r.secret).clash && goneAt(leftKey(r.id)) < at && namedCount() < NAMED_MAX) put(state.publicRooms, makeGroup(r.id, r.name, r.secret, { ...r, createdAt: at }));
        }
        if (!changed) return;
        saveState(); notifyUpdate();
        // (several may come together: the mailbox is looked through again once, with all the new keys)
        if (look && !noteTimer) noteTimer = setTimeout(() => { noteTimer = null; if (subscribed) rekeyed(); }, 400);
    }

    // ---------- v4.5: a face for a room ----------
    // In a room anyone can walk into whose words are gone after a while (one made from something on the page, with a
    // timer: the skating app's rink rooms) nobody writes under their chat key or their name. Each person has a key and
    // a name made for that room and that day, "a face": made from their chat key, so that every device of theirs has
    // the same one, and nobody else can tell whose it is or that two faces are one person. Until v4.5 the one chat key
    // signed what someone said in every room, so whoever read every rink room could note which rinks a key wrote at,
    // and when: the trail this app keeps of nobody.
    //   - A day begins at four in the morning by the device's own clock, when no rink is open.
    //   - What is said about a message (a reaction, a vote, an edit, an unsend) is said by the face of that message's
    //     day: an edit comes from the key that wrote, and a reaction is taken back by the key that gave it.
    //   - On this device my own faces are me: what they said is filed under my chat key, as everywhere else, so
    //     nothing that asks "is this mine?" needs to know of faces (handleGroupPayload).
    //   - A face has no mailbox: nobody is written to in private from such a room, and a block on a face ends with it.
    // The five main rooms and rooms opened by their words keep the chat key: there people know each other by the name
    // they chose, and write to each other in private.
    function facesOf(g) { return !!(g && g.isPublic && g.named && g.ttl); }
    const FACE_DAY_STARTS = 4 * 3600, faceCache = new Map();
    function faceDay(ms) { return Math.floor((ms / 1000 - new Date(ms).getTimezoneOffset() * 60 - FACE_DAY_STARTS) / 86400); }
    /** My face in a room on a day: { sk, pk, name, day }. The name is made like a newcomer's, so a face looks like anyone new. */
    function faceAt(group, day) {
        const k = `${state.myPublicKey}|${group.id}|${day}`;
        let f = faceCache.get(k);
        if (!f) {
            const sk = NS.seal.wrapSecret(state.mySecretKey, `face|${group.id}|${day}`), pk = NostrTools.getPublicKey(sk);
            const n = (i) => parseInt(pk.slice(i * 4, i * 4 + 4), 16);
            f = { sk, pk, day, name: ADJECTIVES[n(0) % ADJECTIVES.length] + NOUNS[n(1) % NOUNS.length] + (n(2) % 100) };
            faceCache.set(k, f);
            if (faceCache.size > 300) faceCache.delete(faceCache.keys().next().value);
        }
        return f;
    }
    /** Is this key one of my own faces in this room? → its day, or null. (Of the last days: nothing older still stands there.) */
    function myFaceDay(group, pk) {
        if (!state.mySecretKey) return null;
        const now = faceDay(Date.now());
        for (let d = now + 1; d >= now - 3; d--) if (faceAt(group, d).pk === pk) return d;
        return null;
    }
    /** Who I am in a room today, where rooms give faces: { name, pk }; null where I am myself. */
    function faceIn(groupId) {
        const g = getGroupOrRoom(groupId);
        if (!facesOf(g) || !state.mySecretKey) return null;
        const f = faceAt(g, faceDay(Date.now()));
        return { name: f.name, pk: f.pk };
    }
    /**
     * Seal something for a group or a room: as myself, or in a room of faces as the face it belongs to. wire: what
     * travels; opts: as seal.js group(); first: the caller's own payload, where its time is kept (stamped), and with it
     * the day of the face that said it: sent again, it is the same message from the same face.
     */
    function sealGroup(group, wire, opts, first = null) {
        const key = Crypto.groupKey(group.secret);
        const asMe = () => NS.seal.group(state.mySecretKey, state.myPublicKey, group.id, key, wire, opts);
        if (!facesOf(group)) return asMe();
        const stamp = first && first.stamp;
        let day = stamp && (Number.isInteger(stamp.face) || stamp.face === 'me') ? stamp.face : null;
        if (day === null) {
            const about = typeof wire.to === 'string' && wire.to ? msgById(group.messages, wire.to) : null;
            // (one of mine from before v4.5, or from a device that has not updated: it was written under the chat key, and
            // only that key can change it or take it back)
            if (about && about.mine && !about.localId && !Number.isInteger(about.face) && (wire.type === 'delete' || wire.edit === 1)) day = 'me';
            else day = about ? (Number.isInteger(about.face) ? about.face : faceDay(about.ts)) : faceDay((opts.at || nowS()) * 1000);
            if (stamp) stamp.face = day;
        }
        if (day === 'me') return asMe();
        const f = faceAt(group, day), p = { ...wire };
        // my own name never travels here: not as who writes, and not as whom a reply answers
        if (p.from !== undefined) p.from = f.name;
        if (p.fromName !== undefined) p.fromName = f.name;
        if (p.replyTo && typeof p.replyTo === 'object' && p.replyTo.from === state.myName) p.replyTo = { ...p.replyTo, from: f.name };
        // (and its echo here says what the others read)
        if (first) for (let i = group.messages.length - 1; i >= 0; i--) { const m = group.messages[i]; if (m.localId && m.payload === first) { m.from = f.name; m.face = day; break; } }
        return NS.seal.group(f.sk, f.pk, group.id, key, p, { ...opts, wrapBy: state.mySecretKey });
    }
    /**
     * Something that was given its time before v4.5 (it has a time and no face: it did not go out then, and is being sent
     * again now) was written under the chat key, and may be on a relay as that: it stays that. Under a face it would
     * stand there twice, the same words from the chat key and from the face, which says whose face it is.
     */
    function beforeFaces(group, first) {
        if (first && first.stamp && first.stamp.face === undefined && facesOf(group)) first.stamp.face = 'me';
    }
    /** Someone met only behind a face: a block on them is over when the face is (see Mutes.toggle, purgeExpired). */
    function onlyAFace(pk) {
        const rooms = Object.values(state.publicRooms);
        if (state.dmThreads[pk] || !rooms.some(r => facesOf(r) && r.roster && r.roster[pk])) return false;
        return ![...Object.values(state.groups), ...rooms.filter(r => !facesOf(r))].some(g => g.roster && g.roster[pk]);
    }

    // ---- rooms made from a name ----
    const NAMED_MAX = 30;
    const namedCount = () => Object.values(state.publicRooms).filter(r => r.named).length;
    const nameWords = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 80);
    const namedOf = (r) => ({ key: r.named, name: r.name, emoji: r.emoji, ...(r.ttl ? { ttl: r.ttl } : {}) });
    /** A room's own fields, from what it is made of: { key, name, emoji, ttl }. The key alone decides which room it is. */
    function namedRoom(o) {
        const key = o && typeof o.key === 'string' ? o.key.slice(0, 120) : '';
        if (!key) return null;
        const secret = sha256Hex(`${PREFIX}-room|${key}`);
        return { id: Crypto.deriveGroupId(secret), secret, name: asName(o.name, 40) || GROUP_NAME, isPublic: true, named: key, emoji: asText(o.emoji, 8) || '💬', ...(TTLS.includes(o.ttl) && o.ttl > 0 ? { ttl: o.ttl } : {}) };
    }
    /**
     * Into the room both sides can make from the same words, or the same thing on the page. o: { words } what someone
     * typed (small and capital letters, spaces and signs do not matter), or { key, name, emoji, ttl } from the host.
     * It is a public room like the main ones: whoever has the words can read it. ttl: what is said there ends after it,
     * and (v4.5) everyone in it writes under a key and a name made for that room and that day (facesOf).
     */
    function openRoom(o = {}) {
        const words = o.words !== undefined ? nameWords(o.words) : null;
        if (words !== null && words.length < 3) throw new Error('Use at least three letters.');
        const r = namedRoom(words !== null ? { key: `name|${words}`, name: asText(o.words, 40).trim() } : o);
        if (!r) throw new Error('That room has no name.');
        if (!state.publicRooms[r.id]) {
            if (placeOf(r.secret).clash) throw NO_MATCH('room');
            if (namedCount() >= NAMED_MAX) throw new Error('You are in a lot of rooms already. Leave one first.');
            state.publicRooms[r.id] = makeGroup(r.id, r.name, r.secret, r);
            if (subscribed) rekeyed(leftNow.delete(r.id));
            state.publicRooms[r.id].createdAt = tellMyself({ named: namedOf(r), on: 1 });
        }
        state.activeGroupId = r.id; state.activeIsPublic = true; state.activeDmRecipient = null;
        state.publicRooms[r.id].lastReadTs = Date.now();
        saveState(true); notifyUpdate();
        return { groupId: r.id };
    }

    // ---- read marks and drafts, for the screens ----
    /** Everything in it so far has been in front of the reader. */
    function markRead(kind, id) {
        const conv = kind === 'dm' ? state.dmThreads[id] : getGroupOrRoom(id);
        if (!conv) return;
        unnotify(kind === 'dm' ? 'dm' : 'group', id);         // v4.3
        const n = kind === 'dm' ? unreadOfThread(conv, id) : unreadOfGroup(conv);
        conv.lastReadTs = Math.max(conv.lastReadTs || 0, Date.now());
        if (n) { saveState(); notifyUpdate(); }
    }
    // What was begun in a box and not sent, by conversation. In a small record of its own: it changes with every letter,
    // and the saved chat is one large value that is written whole.
    let drafts = null, draftTimer = null;
    const draftsKey = () => `${CONFIG.STORAGE_KEY}_drafts`;
    const draftId = (kind, id) => `${(state.myPublicKey || '').slice(0, 16)}|${kind === 'dm' ? 'dm' : 'g'}:${id}`;
    function allDrafts() {
        if (!drafts) { try { const d = JSON.parse(localStorage.getItem(draftsKey()) || '{}'); drafts = d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { drafts = {}; } }
        return drafts;
    }
    const getDraft = (kind, id) => { const t = allDrafts()[draftId(kind, id)]; return typeof t === 'string' ? t : ''; };
    function setDraft(kind, id, text) {
        const all = allDrafts(), k = draftId(kind, id), t = String(text || '').slice(0, 2000);
        if ((all[k] || '') === t) return;
        delete all[k];
        if (t) all[k] = t;
        for (const old of Object.keys(all).slice(0, Math.max(0, Object.keys(all).length - 40))) delete all[old];
        const write = () => { draftTimer = null; try { if (Object.keys(all).length) localStorage.setItem(draftsKey(), JSON.stringify(all)); else localStorage.removeItem(draftsKey()); } catch { /* no room: kept for this visit */ } };
        clearTimeout(draftTimer);
        if (t) draftTimer = setTimeout(write, 400); else write();     // (sent, or emptied: gone from storage at once)
    }

    // ---------- v3.53: a group's link in a message shows as a card of that group ----------
    // Its name and the way in, and nothing else. It had people, messages and "last active" for an afternoon (v3.53.0); they
    // went on purpose (v3.54, the user: frictionless and stress free, as when typing, seen and online went in v3.48): a
    // number makes a quiet group look dead and gives its people something to keep up. So nothing inside the group is
    // looked at either: the card is made of the link alone, at once, with nothing asked of a relay.
    const bareUrl = (u) => u.origin + u.pathname.replace(/index\.html$/, '');
    /** The links to groups of this app in some words: [{ url, inv }], each group once. (v4.2: and invite codes', a person's own, a device's) */
    function groupLinks(text) {
        const src = String(text || ''), out = [];
        if (!src.includes('#')) return out;
        const here = [bareUrl(window.location)];
        try { here.push(bareUrl(new URL(ask(cfg.siteUrl)))); } catch {}            // the same app at its published address
        try { here.push(bareUrl(new URL(inviteBase()))); } catch {}               // v4.0: and wherever this host's own links start
        const seen = new Set();
        for (const m of src.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
            // closing punctuation is no part of the address. (v4.0: cut by a walk from the end. The pattern that did it
            // tried again from every character of a long run of punctuation that was not the end: a crafted message
            // cost millions of steps each time anything looked at it.)
            let end = m[0].length;
            while (end > 0 && '),.;:!?]}'.includes(m[0][end - 1])) end--;
            const url = m[0].slice(0, end);
            let u; try { u = new URL(url); } catch { continue; }
            if (!u.hash || !here.includes(bareUrl(u))) continue;
            const inv = parseInviteHash(u.hash);
            const key = inv && (inv.secret || inv.raw || inv.groupId || inv.code || inv.pk || inv.text);
            if (!inv || seen.has(key)) continue;
            seen.add(key); out.push({ url, inv });
        }
        return out;
    }
    const linkName = (inv) => plainName(inv.name, 40) || GROUP_NAME;   // (v4.0: cleaned like every name; starred where it is shown)
    function swapLinks(text, to) {
        let out = String(text || '');
        for (const l of groupLinks(out)) out = out.split(l.url).join(to(l.inv));
        return out;
    }
    /** Words for a place too small for a card (the chat list, a quote, a notification): a group's name, not its address. */
    const plainWords = (text) => swapLinks(text, (inv) => (inv.mode === 'code' ? 'Invite to a group' : inv.mode === 'user' ? `Link to ${inv.name}` : inv.mode === 'link' ? 'A link' : `Group: ${NS.guard.clean(linkName(inv))}`));
    /**
     * What the word filters are shown: the name a link's card will show, never the link. In a public room the words go to
     * a third party, and a group's link holds its key (it went along with the rest until v3.53).
     */
    const wordsToCheck = (text) => swapLinks(text, linkName).trim() || 'group';

    /**
     * The group a link leads to: { gid, name, joined (its id here, if I am in it), room (one of the main rooms: its key),
     * locked (its link needs a password) }, or null for a link that leads nowhere.
     */
    function groupOf(inv) {
        // (a link from before v3 is its secret, or what its secret is the hash of: acceptInvite)
        const raw = inv?.mode === 'open' ? inv.secret : inv?.mode === 'legacy' ? inv.raw : null;
        let secret = null;
        try { secret = !raw ? null : (/^[0-9a-f]{64}$/.test(raw) ? raw : (inv.mode === 'legacy' ? sha256Hex(raw) : null)); } catch {}
        const gid = secret ? Crypto.deriveGroupId(secret) : inv?.mode === 'password' && /^[0-9a-f]{12}$/.test(inv.groupId) ? inv.groupId : null;
        if (!gid) return null;
        // v4.0: "you are in it" is the conversation this very secret opens (placeOf), never one that only has its id. (A
        // link with a password says an id and nothing else until the password is given: the group here under that id.)
        const at = secret ? placeOf(secret) : null;
        const room = at && at.room ? at.room : null;
        const mine = (at ? at.here || (room ? state.publicRooms[gid] : null) : getGroupOrRoom(gid) || state.groups[(state.movedGroups || {})[gid]]) || null;
        return { gid, name: mine?.name || (room ? PUBLIC_ROOMS[room].name : NS.guard.clean(linkName(inv))), joined: mine?.id || null, room, locked: !mine && inv.mode === 'password' };
    }
    /**
     * v3.54: the links in some words that would let strangers into a private group, if said somewhere open to everyone.
     * Not one with a password (by itself it opens nothing), a main room's or a public group's, or one that already
     * stands in a place open to everyone here (it is out: asking again would only be in the way). → [{ gid, name }]
     * v4.2: an invite code is one too. And the link that moves somebody's chats to another device (all: true) has no
     * place in any message, wherever it is said: whoever opens it in time is that person.
     */
    function privateLinks(text) {
        const open = [...Object.values(state.publicRooms), ...Object.values(state.groups).filter(g => g.listed)];
        const isOut = (key) => open.some(c => (c.messages || []).some(m => !m.deleted && m.text && m.text.includes(key)));
        const out = [];
        for (const { inv } of groupLinks(text)) {
            if (inv.mode === 'link') { out.push({ gid: null, name: null, all: true }); continue; }
            if (inv.mode === 'code') { if (!isOut(inv.code)) out.push({ gid: null, name: 'the group it leads to' }); continue; }
            const g = inv.mode === 'password' ? null : groupOf(inv);
            if (g && !g.room && !state.groups[g.joined]?.listed && !isOut(inv.secret || inv.raw)) out.push({ gid: g.gid, name: g.name });
        }
        return out;
    }

    async function renameGroup(groupId, newName) {
        const group = state.groups[groupId];
        if (!group) throw new Error('Only private groups can be renamed');
        if (group.closed) throw new Error('This group is closed');
        const name = plainName(newName, 40);
        if (!name) throw new Error('Give the group a name');
        if (NS.guard.checkLocal(name)) throw new Error('That name won\'t fly here');
        if (name === group.name) return true;
        const was = { name: group.name, renamedAt: group.renamedAt }, mark = after(group.renamedAt);
        group.name = name;
        group.renamedAt = mark;
        saveState(true);
        notifyUpdate();
        const { ok } = await publishToGroup(groupId, { type: 'rename', name, from: state.myName });
        if (!ok) {                                            // v3.56: the name is everyone's: not one thing here and another for the others
            if (group.renamedAt === mark) { group.name = was.name; group.renamedAt = was.renamedAt; saveState(true); notifyUpdate(); }
            Notify.toast('Could not rename it. Try again when you are online.', 'error', 3500);
            return false;
        }
        if (group.listed && group.listedBy) publishListing(groupId).catch(() => {});   // v3.46: the directory shows the new name
        return ok;
    }

    function leaveGroup(groupId) {
        const isPublic = !!state.publicRooms[groupId];
        const group = isPublic ? state.publicRooms[groupId] : state.groups[groupId];
        if (!group) return;
        if (!isPublic && !group.closed && !group.listed) publishToGroup(groupId, { type: 'chat', text: `${state.myName} left the group`, from: state.myName, system: true });
        let at = Date.now();                                  // (when I left, as my other devices are told: see tellMyself)
        if (!isPublic) { endCodes(group.codes); at = tellMyself({ leave: groupId }); }   // v4.2: the codes I gave out end with it, and my other devices leave too
        else if (group.roomKey || group.named) at = tellMyself(group.roomKey ? { room: group.roomKey, on: 0 } : { named: { key: group.named }, on: 0 });
        if (isPublic) delete state.publicRooms[groupId];
        else delete state.groups[groupId];
        markGone(leftKey(groupId), at);                       // v4.0: so that another tab's older save does not bring it back (mergeFromOtherTab), nor the keys kept apart (restoreKeys)
        leftNow.add(groupId);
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
        unnotify('group', groupId);                           // v4.3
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
                // (v4.0: who made the group is on record with it (settleMaker): the "created the group" line can go with the rest)
                g.messages = []; g.lastReadTs = Date.now();
            }
        }
        markGone(goneKey(kind === 'dm' ? 'dm' : 'group', id));
        saveState(true);
        notifyUpdate();
    }

    function deleteDmThread(pubkey) {
        dropThread(pubkey);                                   // v4.0: its timer and its pin are kept: the other side still has them
        markGone(goneKey('dm', pubkey)); markGone(goneKey('x', pubkey));
        if (state.activeDmRecipient === pubkey) state.activeDmRecipient = null;
        saveState(true);
        notifyUpdate();
    }

    // ========== DM SURFACE ==========
    function startDm(pubkey, name = null, { accept = true } = {}) {
        if (!/^[0-9a-f]{64}$/i.test(pubkey || '') || pubkey === state.myPublicKey) return false;
        if (!state.dmThreads[pubkey]) {
            newThread(pubkey, name || lookupName(pubkey) || PERSON, { accepted: true });   // (v4.0: with the timer and the pin kept of that conversation, if any)
        } else if (name) {
            state.dmThreads[pubkey].name = asName(name) || state.dmThreads[pubkey].name;
        }
        // v3.46: starting a DM yourself accepts it; opening one from Pending to read it does not
        if (accept && isRequest(state.dmThreads[pubkey])) accepted(state.dmThreads[pubkey]);
        state.dmThreads[pubkey].lastReadTs = Date.now();
        state.activeDmRecipient = pubkey;
        unnotify('dm', pubkey);                               // v4.3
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
    // v4.0: "after the read mark" goes by when a message was seen here where its own time cannot say (seenAt): one dated
    // ahead of this device's clock is read once it was seen, and one that came late is new although its place is among
    // the old (those are looked for only in a conversation that has had one since it was last read: lateAt)
    function countSince(conv, ok) {
        const list = conv.messages, read = conv.lastReadTs || 0, from = afterTs(list, read);
        let n = 0;
        for (let i = from; i < list.length; i++) { const m = list[i]; if (!(m.got <= read) && ok(m)) n++; }
        if ((conv.lateAt || 0) > read) for (let i = 0; i < from; i++) { const m = list[i]; if (m.late && m.got > read && ok(m)) n++; }
        return n;
    }
    function unreadOfGroup(g) {
        return countSince(g, m => !m.mine && !m.system && !m.deleted && !m.flood && !Mutes.has(m.fromPubkey));
    }
    function mentionsOfGroup(g) {
        return countSince(g, m => m.mention && !m.mine && !m.deleted && !Mutes.has(m.fromPubkey));
    }
    function unreadOfThread(t, pubkey) {
        if (Mutes.has(pubkey)) return 0;
        return countSince(t, m => !m.mine && !m.deleted);
    }

    function previewOf(messages) {
        for (let i = messages.length - 1; i >= 0; i--) {
            const m = messages[i];
            if (m.system || Mutes.has(m.fromPubkey)) continue;
            const who = m.mine ? 'You: ' : '';
            if (m.deleted) return `${who}message deleted`;
            if (m.type === 'image') return `${who}📷 photo`;
            const card = hostCard(m.type);                    // v4.0: one of the host's cards says it in its own words
            if (card && typeof card.preview === 'string' && card.preview) return `${who}${card.preview}`;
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
                kind: 'dm', id: pubkey, name: t.name || PERSON, emoji: null,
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
    // v4.0: the copy-over is one tab's work at a time: a lease in storage, good for two minutes. It was written once, as
    // the run began, and never again: a run that took longer (a few hundred old messages do) was joined by a second
    // tab, which copied what the first was copying. And it was read and then written, so two tabs that looked in the
    // same instant both went ahead. Now it is renewed while the run goes on (at every copy, and every half minute),
    // and taken under a mark of this run's own that is looked at once more a moment later. The value stays a time in
    // ms (with the mark behind the point): a tab still on an earlier version reads it as the time it always was.
    const LEASE_MS = 120000;
    const copyLease = {
        mine: null,
        mark: () => `${Date.now()}.${Math.floor(Math.random() * 1e9)}`,
        /** → false: another tab holds it */
        take() {
            this.mine = null;
            try {
                if (Date.now() - Number(localStorage.getItem(CONFIG.MIGRATE_LOCK) || 0) < LEASE_MS) return false;
                localStorage.setItem(CONFIG.MIGRATE_LOCK, (this.mine = this.mark()));
            } catch { this.mine = null; }                     // (no storage to keep one in: the run goes ahead, as it always did)
            return true;
        },
        /** Is it still this run's? (With no storage: yes.) */
        held() { try { return !this.mine || localStorage.getItem(CONFIG.MIGRATE_LOCK) === this.mine; } catch { return true; } },
        renew() { try { if (this.mine && localStorage.getItem(CONFIG.MIGRATE_LOCK) === this.mine) localStorage.setItem(CONFIG.MIGRATE_LOCK, (this.mine = this.mark())); } catch {} },
        drop() { try { if (this.mine && localStorage.getItem(CONFIG.MIGRATE_LOCK) === this.mine) localStorage.removeItem(CONFIG.MIGRATE_LOCK); } catch {} this.mine = null; }
    };
    const READ_V = 2;                                         // which reading of the old events a device has done (maybeMigrate)
    let migrating = false;
    async function maybeMigrate() {
        if (migrating || !booted || !legacyOpen() || !state.mySecretKey) return;
        if (!NS.pool.isOpen(NS.pool.OWN)) return;          // works from, and checks against, our own relay
        if (!copyLease.take()) return;                           // another tab is at it
        migrating = true;
        const beat = setInterval(() => copyLease.renew(), 30000);
        const me = state.myPublicKey;
        try {
            await sleep(40 + Math.random() * 120);
            if (!copyLease.held()) return;                        // another tab took it in the same instant: it is that tab's
            const mig = state.migration[me] || (state.migration[me] = { done: [], deleted: [], wraps: {}, firstAt: 0, fetched: 0 });
            mig.wraps ||= {};
            const done = new Set(mig.done || []), tried = new Set();
            /**
             * Plan the copies of what has been read so far, send them, and count those our relay confirms.
             * last: the reading is over: what only this device still holds is copied too, and a copy that was not
             * confirmed on its page gets its second and last try of this run.
             * → false: stop here (the chat was switched off, or the chat key changed).
             */
            const step = async (last) => {
                if (!booted || state.myPublicKey !== me) return false;
                await drained();                               // every box read so far has been tried (copies made elsewhere count)
                const jobs = planCopies(done, mig, last).filter(j => last || !j.ids.some(id => tried.has(id)));
                jobs.forEach(j => j.ids.forEach(id => tried.add(id)));
                if (jobs.length) {
                    const confirmed = await runCopies(jobs, mig);
                    confirmed.forEach(id => done.add(id));
                    mig.done = [...done].slice(-5000);
                    if (confirmed.length && !mig.firstAt) mig.firstAt = Date.now();
                    saveState();
                }
                return booted && state.myPublicKey === me;
            };
            // v4.0: every old event is read once, a page at a time, and each page is planned and copied before the next
            // is asked for. The whole reading used to come first, up to 20 000 events of which the 4 000 read last
            // were remembered: the newest, read first, were the ones forgotten, and for this key's own posts in a
            // group nothing else stood in. A device that did its reading that way (no mark of this reading: READ_V)
            // reads once more; what it has copied already is passed over.
            if (!mig.fetched || mig.read !== READ_V) {
                if (!(await fetchLegacy(() => step(false)))) return;
                mig.fetched = Date.now(); mig.read = READ_V;
                saveState();
            }
            if (!(await step(true))) return;
            if (mig.firstAt && Date.now() - mig.firstAt > CONFIG.MIGRATE_DELAY && state.myPublicKey === me) await deleteOld(mig, done);
            saveState();
        } finally {
            clearInterval(beat);
            migrating = false;
            copyLease.drop();
        }
    }

    /**
     * Every old-style chat event on our relay, from the start (newest first, paged), handled like live ones.
     * each (v4.0): called after every page, before the next is asked for (→ false: stop).
     * → false: the relay did not answer, or it was stopped.
     */
    async function fetchLegacy(each = null) {
        let until = nowS() + 900;
        for (let page = 0; page < 40; page++) {
            let oldest = until;
            const r = await NS.pool.subOnce([{ kinds: [CONFIG.KINDS.DM, CONFIG.KINDS.GROUP], until, limit: 500 }],
                (ev) => { if (ev.created_at < oldest) oldest = ev.created_at; handleIncoming(ev); }, 15000, { only: [NS.pool.OWN], fresh: true, detail: true });
            if (!r.eose) return false;
            if (each && !(await each())) return false;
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
        const CH = NS.seal.PART, of = Math.ceil(b64.length / CH);
        if (!of || of > NS.seal.MAX_PARTS) return [];
        const me = state.myPublicKey, sk = state.mySecretKey;
        const label = `photo|${id}`;
        const packs = [];
        for (let part = 0; part < of; part++) {
            const payload = { type: 'attach', id, part, of, mime, data: b64.slice(part * CH, (part + 1) * CH), mid };
            if (!mine) payload.as = peer;
            packs.push(NS.seal.dm(sk, me, peer, payload, { p: NS.seal.BULK, label, at, part, min: NS.seal.FULL, selfOnly: !mine }));   // (v4.3: as partOpts)
        }
        const ann = { type: 'image', id, mid, of, mime };
        if (!mine) ann.as = peer;
        packs.push(NS.seal.dm(sk, me, peer, ann, { label, at, part: 'n', selfOnly: !mine }));
        return packs;
    }

    /**
     * The sealed copies still to make. → [{ ids: [what it covers: old ids / photo key], build: () => [packs] }]
     * v4.0: of what has been read and is still remembered (state.legacySeen), which holds only what is left to do: an
     * event leaves it once its copy is confirmed (runCopies), was made before, or it turns out to be nothing this key
     * can copy. Half a photo stays until the rest of it has been read. last: the reading of the old events is over, so
     * what only this device still holds is planned too (before that, a message whose own event is merely on a page not
     * read yet would be taken for one that has none).
     */
    function planCopies(done, mig, last = true) {
        const me = state.myPublicKey, sk = state.mySecretKey;
        const jobs = [];
        const covered = new Set();
        const skip = (id) => done.has(id) || state.carried.has(id);
        const forget = (ev) => { state.legacySeen.delete(ev.id); };
        const asked = new Set(mig.deleted || []), own = new Set();
        /** Copied before, and written by this key: on the list of what this key will ask the relays to delete (it is no longer remembered here, where deleteOld used to find it). */
        const past = (ev) => { if (ev.pubkey === me && done.has(ev.id) && !asked.has(ev.id)) own.add(ev.id); forget(ev); };
        const photos = new Map();
        for (const ev of [...state.legacySeen.values()]) {
            if (ev.kind === CONFIG.KINDS.DM) {
                const peer = peerOf(ev);
                if (!peer) { forget(ev); continue; }
                const mine = ev.pubkey === me;
                if (!mine && dmsOff() && !holdsInbox()) continue;              // not shown on this device: not copied either
                const plain = Crypto.decryptDm(ev.content, sk, peer);
                let c = null;
                try { c = plain && JSON.parse(plain); } catch {}
                if (!c || typeof c !== 'object') { forget(ev); continue; }     // not a message this key can read: nothing to copy
                if (c.type === 'attach') {
                    if (typeof c.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(c.id) || !(c.of >= 1 && c.of <= NS.seal.MAX_PARTS) || !(c.part >= 0 && c.part < c.of) || typeof c.data !== 'string' || !/^image\/(jpeg|png|webp)$/.test(c.mime || '')) { forget(ev); continue; }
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
                if (skip(ev.id)) { past(ev); continue; }
                const carrier = { type: 'legacy', ev: strip(ev) };
                jobs.push({ ids: [ev.id], own: mine ? [ev.id] : [], build: () => [NS.seal.dm(sk, me, peer, carrier, { selfOnly: !mine, at: ev.created_at })] });
            } else if (ev.kind === CONFIG.KINDS.GROUP) {
                if (ev.pubkey !== me) { forget(ev); continue; }              // each author copies their own posts
                const gid = (ev.tags || []).find(t => t[0] === 'g')?.[1];
                const g = gid && getGroupOrRoom(gid);
                if (!g || !Crypto.decryptForGroup(ev.content, g.secret)) continue;
                covered.add(ev.id);
                if (skip(ev.id)) { past(ev); continue; }
                const carrier = { type: 'legacy', ev: strip(ev) };
                jobs.push({ ids: [ev.id], own: [ev.id], build: () => [NS.seal.group(sk, me, gid, Crypto.groupKey(g.secret), carrier, { at: ev.created_at })] });
            } else forget(ev);
        }
        for (const ph of photos.values()) {
            if (Object.keys(ph.parts).length < ph.of) continue;                // incomplete on our relay (so far): the device's own copy (below) covers it
            ph.ids.forEach(id => covered.add(id));
            const pkey = `photo|${ph.peer}|${ph.id}`;
            if (skip(pkey)) { for (const id of ph.ids) { const ev = state.legacySeen.get(id); if (ev) past(ev); } continue; }
            const b64 = Array.from({ length: ph.of }, (_, i) => ph.parts[i]).join('');
            // the id this photo has on the devices that hold it: the one already filed under its attach id, else its last part's
            const known = state.dmThreads[ph.peer]?.messages?.find(m => m.attachId === ph.id)?.id;
            const mid = /^[0-9a-f]{64}$/.test(known || '') ? known : ph.last;
            jobs.push({ ids: [...ph.ids, pkey], own: ph.mine ? [...ph.ids] : [], build: () => photoPacks(ph.peer, ph.mine, ph.id, ph.mime, b64, ph.at, mid) });
        }
        if (own.size) mig.own = [...new Set([...(mig.own || []), ...own])].slice(-5000);
        if (!last) return jobs;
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
                const rec = { type: 'archive', name: t.name || PERSON, fromName: state.myName, m: archived(m) };
                jobs.push({ ids: [m.id], own: m.mine ? [m.id] : [], build: () => [NS.seal.dm(sk, me, peer, rec, { selfOnly: !m.mine, at: Math.floor(m.ts / 1000) })] });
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
                copyLease.renew();                            // v4.0: still at it (see maybeMigrate)
                let packs;
                try { packs = job.build(); } catch (e) { console.warn(`${TAG} copy skipped:`, e?.message || e); continue; }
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
                x.job.ids.forEach(id => { state.carried.add(id); state.legacySeen.delete(id); });   // (v4.0: copied: no longer remembered, see planCopies)
                // v4.0: the boxes of a copy are kept only for what this key wrote: they are looked at once more before
                // the old event is deleted (deleteOld), and nobody deletes what someone else wrote. They used to be
                // kept for every copied id, for good.
                x.job.own.forEach(id => { mig.wraps[id] = x.boxes.slice(0, 60); });
                capWraps(mig);
                // the old events this key wrote (their deletion comes later, maybe after a restart that no longer holds them)
                if (x.job.own.length) mig.own = [...new Set([...(mig.own || []), ...x.job.own])].slice(-5000);
            }
            saveState();
        }
        return confirmed;
    }
    /**
     * v4.0: the copy-over's list of boxes stays small: nothing for an old event whose deletion has been asked, at most
     * 1000 old events and 8000 boxes in all, the earliest out first. (One that falls out is copied again on a later
     * start, see deleteOld: nothing old is ever deleted without its copy having been seen twice.)
     */
    function capWraps(mig) {
        if (!mig || !mig.wraps || typeof mig.wraps !== 'object') return;
        for (const id of mig.deleted || []) delete mig.wraps[id];
        const ids = Object.keys(mig.wraps);
        let boxes = ids.reduce((n, id) => n + (Array.isArray(mig.wraps[id]) ? mig.wraps[id].length : 0), 0);
        for (let i = 0; i < ids.length && (ids.length - i > 1000 || boxes > 8000); i++) {
            boxes -= Array.isArray(mig.wraps[ids[i]]) ? mig.wraps[ids[i]].length : 0;
            delete mig.wraps[ids[i]];
        }
    }
    /** Which of these event ids our own relay holds right now. */
    async function onOwnRelay(ids) {
        const have = new Set();
        for (let i = 0; i < ids.length; i += 200) {
            const chunk = ids.slice(i, i + 200);
            if (chunk.length) await NS.pool.subOnce([{ ids: chunk }], (ev) => have.add(ev.id), 10000, { only: [NS.pool.OWN], fresh: true });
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
            const r = await signAndSend({ kind: 5, content: '', tags: chunk.map(id => ['e', id]), created_at: nowS() }, NS.guard.POW.chat);
            if (r.ok) chunk.forEach(id => asked.add(id));
            // and to the relays the app used before (v3.44: Damus), which may hold copies of the same old events
            try { await NS.pool.publishOnce(NS.pool.CLEANUP, r.event); } catch {}
            await sleep(300);
        }
        mig.deleted = [...asked].slice(-5000);
        capWraps(mig);                                        // v4.0: what was deleted needs no second look any more
    }

    // ========== PUBLIC SURFACE ==========
    let booted = false, pagehideHooked = false, storageHooked = false, bootTs = 0, subscribed = false, purgeTimer = null;
    let wasOnline = false, relayWatch = null;                 // (init: what the relays' state was last, and the one listener for it)

    /**
     * v3.8: two tabs of the site each hold the whole chat state and both
     * save it; without merging, the last writer silently dropped whatever
     * the other tab had received. Messages are unioned by id, read markers
     * take the latest, a group left in the other tab is left here too.
     */
    function mergeFromOtherTab(json) {
        if (frozen) return;                                   // v4.0: see freeze()
        let p;
        try { p = JSON.parse(json); } catch { return; }
        if (!p || typeof p !== 'object') return;
        if (p.threadsOwner && state.threadsOwner && p.threadsOwner !== state.threadsOwner) return;   // a different key's threads
        // v4.0: which of the two is the newer word. Until v4.0 a group that the other tab's save lacked was "left
        // there" and deleted here, and one it had was "joined there" and added: a save that was simply older (written
        // before this tab joined, or left, and arriving after) undid the join or the leave, key and all. Now a leave
        // is a mark with its time (gone['left:<id>']), every save says when it was made (savedAt), and:
        //   - a group their save lacks goes here only if their save says it was left there (after this copy of it was
        //     made or joined) or that it moved on there; otherwise their save never knew it, and it stays;
        //   - a group their save has is taken only if it was not left here after their copy of it was made or joined.
        // A save with no savedAt is from a tab still running an earlier version, which keeps no such marks: with it the
        // rules stay as they were (it would otherwise never see this tab act on its leaves).
        const dated = Number(p.savedAt) > 0;
        const theirGone = (key) => Number(p.gone?.[key]) || 0;
        let resub = false, rewrite = false;
        const far = new Map(), joined = [];
        const nowMs = Date.now();
        /** The unsent messages of one conversation, this tab's and that save's (see farEchoes). */
        const echoes = (key, mine, theirs) => {
            const there = (Array.isArray(theirs) ? theirs : []).filter(m => m && typeof m.localId === 'string' && typeof m.id === 'string');
            const here = new Set((mine || []).filter(m => m.localId).map(m => m.localId));
            for (const id of here) { noteMine(id); if (!there.some(m => m.localId === id)) rewrite = true; }   // one of this tab's is not in what is stored
            const others = there.filter(m => !here.has(m.localId));
            if (others.some(m => everMine.has(m.localId))) rewrite = true;   // one of this tab's that has gone out (or was deleted) since is still stored as unsent
            const keep = others.filter(m => !everMine.has(m.localId));
            if (keep.length) far.set(key, keep.slice(-50));
            return Array.isArray(theirs) ? theirs.filter(m => !(m && m.localId)) : [];
        };
        const mergeMsgs = (mine, theirs) => {
            (Array.isArray(theirs) ? theirs : []).forEach(m => {
                if (!m || typeof m.id !== 'string' || m.localId || msgById(mine, m.id)) return;
                if (m.ts > nowMs + AHEAD_MS) m.ts = nowMs;      // v4.0: (a tab on an earlier version still takes an old-style event's time as written)
                const echo = m.mine ? echoBy(mine, m.cid) || echoNear(mine, m.ts || 0, x => x.text === m.text) : null;   // v3.51: sent from that tab: my copy of it here is done too
                if (echo) removeMsg(mine, echo);
                insertByTs(mine, m);
            });
            trimTo(mine, CONFIG.MAX_IN_MEMORY);
        };
        const mergeGroups = (local, theirs) => {
            for (const [id, g] of Object.entries(theirs || {})) {
                if (!g || typeof g !== 'object') continue;
                if (!local[id]) {
                    if ((state.movedGroups || {})[id]) continue;                                 // v3.47: moved on here already
                    // v4.0: one id, one conversation (placeOf): never a "private group" under a main room's id or key, or beside the room
                    if (local === state.groups && (state.publicRooms[id] || roomId(id) || roomSecret(String(g.secret || '').toLowerCase()))) { rewrite = true; continue; }
                    if (goneAt(leftKey(id)) > (Number(g.createdAt) || 0)) { rewrite = true; continue; }   // v4.0: left here since their copy was made or joined
                    g.messages = echoes(`g:${id}`, null, g.messages);
                    local[id] = migrateGroupShape(g); ordered(local[id].messages); resub = true;   // joined there: its boxes may open here now
                    if (local === state.groups && unsettled(g)) joined.push(id);                 // v4.0: and who made it is asked of the read that follows (seekMaker)
                    continue;
                }
                const mine = local[id];
                if (typeof g.secret === 'string' && typeof mine.secret === 'string' && g.secret !== mine.secret) { rewrite = true; continue; }   // v4.0: another conversation that has this one's id: not this one
                echoes(`g:${id}`, mine.messages, g.messages);
                if (g.closed && !mine.closed) { mine.closed = g.closed; mine.closedBy = g.closedBy; resub = true; }   // v3.47
                // v4.0: who made it, as that tab has it on record: a key where this tab has none; "not known" where this tab is still asking
                if (okPk(g.owner) && !okPk(mine.owner)) mine.owner = g.owner;
                else if (g.owner === 'unknown' && unsettled(mine)) mine.owner = 'unknown';
                if (mine.seek && !unsettled(mine)) { delete mine.seek; delete mine.made; makerDue.delete(id); }
                if ((g.listingAt || 0) > (mine.listingAt || 0)) { mine.listingAt = g.listingAt; mine.listed = !!g.listed; if (g.listedBy) mine.listedBy = true; else delete mine.listedBy; }   // v4.0: listed, or taken off the list, there
                if (g.pendingRemove && !mine.pendingRemove) mine.pendingRemove = g.pendingRemove;   // v4.0: a removal tried in that tab is finished from this one with the same new key (removeMembers)
                else if (mine.pendingRemove && !g.pendingRemove) rewrite = true;                    // (v4.2: that tab saved in the same moment and did not know of it: what is stored must)
                if (mergeCodes(mine, g)) rewrite = true;                                            // v4.2
                if ((g.pinAt || 0) > (mine.pinAt || 0)) { mine.pin = g.pin || null; mine.pinAt = g.pinAt; }   // v3.48
                mergeMsgs(mine.messages, g.messages);
                readThere(mine, g);
                if ((g.renamedAt || 0) > (mine.renamedAt || 0)) { mine.name = g.name; mine.renamedAt = g.renamedAt; }
                timerThere(mine, g);                                                              // v3.46
                for (const [pk, m] of Object.entries(g.roster || {})) {
                    if (!m || typeof m !== 'object') continue;
                    const r = mine.roster[pk] || { name: m.name || PERSON };
                    if (m.name && (m.nameAt || 0) > (r.nameAt || 0)) { r.name = m.name; r.nameAt = m.nameAt; }   // v3.51: the newest name wins, as trackMember keeps it
                    mine.roster[pk] = r;
                }
            }
            for (const id of Object.keys(local)) {
                if ((theirs || {})[id]) continue;
                const g = local[id];
                const stale = g.movedFrom && (theirs || {})[g.movedFrom];                          // v3.47: that tab has not seen the move yet
                const leftThere = theirGone(leftKey(id)) > 0 && theirGone(leftKey(id)) >= (Number(g.createdAt) || 0);
                // (something of this tab's that has not gone out yet speaks for a group their save never knew. It does not
                // speak against a leave: "… created the group" still on its way kept a group here that was left there)
                if (stale || (!leftThere && g.messages.some(m => m.localId))) { rewrite = true; continue; }
                const movedThere = !!(p.movedGroups && p.movedGroups[id] && (p.groups || {})[p.movedGroups[id]]);
                if (!dated || leftThere || movedThere) delete local[id];                           // left elsewhere
                else rewrite = true;                                                               // (their save never knew it: the next save here tells it)
            }
        };
        mergeGroups(state.groups, p.groups);
        mergeGroups(state.publicRooms, p.publicRooms);
        if (foldCopies()) rewrite = true;                     // v4.0 (a room joined there under the id of something kept as a group here)
        for (const [pk, t] of Object.entries(p.dmThreads || {})) {
            if (!t || typeof t !== 'object') continue;
            if (!state.dmThreads[pk]) { t.messages = echoes(`dm:${pk}`, null, t.messages); state.dmThreads[pk] = t; ordered(t.messages); continue; }
            const mine = state.dmThreads[pk];
            echoes(`dm:${pk}`, mine.messages, t.messages);
            mergeMsgs(mine.messages, t.messages);
            readThere(mine, t);
            if (t.name && (t.nameAt || 0) >= (mine.nameAt || 0)) { mine.name = t.name; mine.nameAt = t.nameAt || 0; }
            if (t.accepted) accepted(mine);                                                   // v3.46
            timerThere(mine, t);
            if ((t.pinAt || 0) > (mine.pinAt || 0)) { mine.pin = t.pin || null; mine.pinAt = t.pinAt; }   // v3.48
        }
        // v4.0: what either tab keeps of a conversation that is not on this device: the newer word on its timer, and on
        // its pin. (A conversation that is here keeps its own.)
        state.kept ||= {};
        for (const [k, v] of Object.entries(p.kept && typeof p.kept === 'object' ? p.kept : {})) {
            if (!v || typeof v !== 'object') continue;
            const mine = state.kept[k] && typeof state.kept[k] === 'object' ? state.kept[k] : (state.kept[k] = {});
            timerThere(mine, v);
            if ((Number(v.pinAt) || 0) > (Number(mine.pinAt) || 0)) { mine.pin = v.pin || null; mine.pinAt = v.pinAt; }
            if (!Object.keys(mine).length) delete state.kept[k];
        }
        for (const pk of Object.keys(state.dmThreads)) delete state.kept[keptKey(pk)];
        capKept();
        for (const [pk, t] of Object.entries(state.dmThreads)) if (!(p.dmThreads || {})[pk] && t.messages.some(m => m.localId)) rewrite = true;
        state.publicRoomSecrets = { ...(p.publicRoomSecrets || {}), ...state.publicRoomSecrets };
        state.seededRooms = state.seededRooms || !!p.seededRooms;
        // v3.46: invites decided in the other tab are decided here too; new ones there arrive here as well
        if (p.invites && p.invites.owner === state.invitesOwner && p.invites.items && typeof p.invites.items === 'object') {
            if (!dated) state.invites = { ...p.invites.items };
            else {
                // v4.0: one by one, the newer word of the two (they were replaced wholesale: an older save took a newer
                // invite's place, or dropped one that came since). One that only this tab holds stays unless that tab
                // has dealt with it: joined (the group is here now, below) or declined (its mark, below).
                for (const [gid, i] of Object.entries(p.invites.items)) {
                    const mine = state.invites[gid];
                    if (i && typeof i === 'object' && (!mine || (i.ts || 0) > (mine.ts || 0))) state.invites[gid] = i;
                }
            }
        }
        // v3.51: what was cleared, deleted or declined in either tab is gone in both
        if (p.gone && typeof p.gone === 'object') for (const [k, ts] of Object.entries(p.gone)) if (Number.isFinite(Number(ts)) && Number(ts) > goneAt(k)) (state.gone ||= {})[k] = Number(ts);
        applyGone();
        for (const gid of Object.keys(state.invites)) if (state.groups[gid] || state.publicRooms[gid]) delete state.invites[gid];
        const invs = Object.keys(state.invites);
        if (invs.length > MAX_INVITES) invs.sort((x, y) => (state.invites[x].ts || 0) - (state.invites[y].ts || 0)).slice(0, invs.length - MAX_INVITES).forEach(k => delete state.invites[k]);
        if (Array.isArray(p.hiddenListings)) state.hiddenListings = [...new Set([...state.hiddenListings, ...p.hiddenListings])].slice(-200);
        if (p.movedGroups && typeof p.movedGroups === 'object') state.movedGroups = { ...p.movedGroups, ...(state.movedGroups || {}) };   // v3.47
        if (p.notif && typeof p.notif === 'object') {         // v3.48: the newer setting of each conversation
            const mine = state.notif || {};
            for (const [k, v] of Object.entries(p.notif)) if (v && typeof v === 'object' && (!mine[k] || (v.at || 0) > (mine[k].at || 0))) mine[k] = v;
            // (v4.0: a setting taken back to its default is kept, with its time (setNotif), so nothing has to be read
            // from one being absent: an older save that lacked a setting dropped it here, and one that still had a
            // setting brought it back. Only a tab on an earlier version still says "default" by dropping.)
            if (!dated) for (const k of Object.keys(mine)) if (!p.notif[k] && (mine[k].at || 0) < Date.now() - 5000) delete mine[k];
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
            if (Number(m.read) > (Number(mine.read) || 0)) mine.read = m.read;   // v4.0 (maybeMigrate)
            capWraps(mine);                                   // v4.0
        }
        if (state.activeGroupId && !getGroupOrRoom(state.activeGroupId)) { state.activeGroupId = null; state.activeIsPublic = false; }
        farEchoes = far;
        // v4.0: what is stored now is that tab's save. Where it lacks something only this tab holds (a message that
        // did not go out, a group made here since), this tab saves again: until v4.0 it did not while its own state
        // had not changed, and after a restart that message was never tried again.
        if (rewrite) { lastSavedBody = null; saveState(); }
        if (resub) rekeyed();
        for (const id of joined) seekMaker(state.groups[id], resub);
        notifyUpdate();
    }
    /** (mergeFromOtherTab) Read there: read here. v4.0: never further than now, and with what came late there (see seenAt). */
    function readThere(mine, theirs) {
        mine.lastReadTs = Math.min(Date.now(), Math.max(mine.lastReadTs || 0, Number(theirs.lastReadTs) || 0));
        if ((Number(theirs.lateAt) || 0) > (mine.lateAt || 0)) mine.lateAt = Math.min(Date.now(), Number(theirs.lateAt));
    }
    /** (mergeFromOtherTab) The newer word on a timer, with how it came to be known (set by someone, or heard: hearTtl). */
    function timerThere(mine, theirs) {
        if (!((Number(theirs.ttlAt) || 0) > (Number(mine.ttlAt) || 0))) return;
        mine.ttl = theirs.ttl || 0; mine.ttlAt = theirs.ttlAt;
        if (theirs.ttlHeard) mine.ttlHeard = 1; else delete mine.ttlHeard;
    }
    // v4.0: unsent messages, with two tabs open. Each tab shows and sends its own; neither takes the other's into its
    // conversations. So that what is stored holds them all whichever tab saved last, a tab carries the other tabs'
    // unsent messages along in its own saves (farEchoes: as last seen in storage, replaced at every save it hears of),
    // and never carries one of its own that has gone out or was deleted since (everMine: the local ids it has held).
    let farEchoes = new Map();                                // 'g:<group id>' | 'dm:<pubkey>' → [messages]
    const everMine = new Set();
    function noteMine(localId) {
        everMine.add(localId);
        if (everMine.size > 2000) everMine.delete(everMine.values().next().value);
    }
    /**
     * v4.0: another tab saved the block list. What it added is added here (a block made in one tab was dropped by the
     * next save of the other, which wrote its whole list without it). What it took off is taken off here when that
     * save was a taking off (it adds nothing to what was stored before it), not the save of a tab that had simply not
     * heard yet of someone muted here a moment ago. And when this tab holds someone that save lacks, it saves again.
     */
    const mutedHere = new Map();                              // pubkey → when it was muted or blocked in this tab
    function otherTabMutes(json, was) {
        const list = (v) => { try { const l = JSON.parse(v || '[]'); return Array.isArray(l) ? l.filter(x => typeof x === 'string') : []; } catch { return []; } };
        const theirs = new Set(list(json)), before = new Set(list(was)), now = Date.now();
        for (const pk of theirs) state.muted.add(pk);
        if (![...theirs].some(pk => !before.has(pk))) {
            for (const pk of before) if (!theirs.has(pk) && !(now - (mutedHere.get(pk) || 0) < 2000)) state.muted.delete(pk);
        }
        if ([...state.muted].some(pk => !theirs.has(pk))) Mutes.save();
        notifyUpdate();
    }

    /**
     * v4.0: another tab wrote the chat key. The same key under a new name: this tab takes the name. Another key (a
     * backup imported there, a new identity, a pasted key): this tab still runs as the old one, and its next save
     * would put the old key's conversations, and on a new name the old key itself, back over what that tab did. It
     * stops saving and says so; a reload (or the chat switched off and on) starts it from what is stored.
     */
    function otherTabIdentity(json) {
        let p;
        try { p = JSON.parse(json); } catch { return; }
        if (!p || typeof p.sk !== 'string' || !state.mySecretKey || frozen) return;
        if (p.sk.toLowerCase() === Crypto.bytesToHex(state.mySecretKey)) {
            if (typeof p.name === 'string' && p.name && p.name !== state.myName) { state.myName = p.name; notifyUpdate(); }
            return;
        }
        freeze();
        Notify.toast('The chat on this device was changed in another tab. Reload this page to carry on here.', 'info', 12000);
    }

    /**
     * Messages that never reached a relay (offline, timeout) go out again by themselves, newest last, within a day.
     * v4.0: photos too (the parts that did not go). It runs inside a round of sending again (sendAgain), so in one tab
     * at a time, and not only when the relays are back but every few minutes. A message is tried by itself at once
     * the first time; after each try that fails it rests twice as long as before (half a minute, up to ten), so a
     * line that comes and goes all day costs it a handful of tries, not one each time. A tap tries it whenever.
     */
    let resending = false;
    const autoTried = new Map();                              // an echo's local id → { n: tries so far, at: when the last one ended (this page's own clock) }
    const rested = (m) => { const t = autoTried.get(m.localId); return !t || performance.now() - t.at >= Math.min(30000 * 2 ** (t.n - 1), 600000); };
    async function resendUnsent() {
        if (resending || !booted || !NS.pool.connectedCount()) return;
        resending = true;
        try {
            const cutoff = Date.now() - 86400000;
            const jobs = [];
            const mine = (m) => m.localId && m.payload && m.status === 'failed' && m.ts > cutoff && rested(m);
            allGroupIds().forEach(id => (getGroupOrRoom(id)?.messages || []).forEach(m => { if (mine(m)) jobs.push(['group', id, m]); }));
            Object.entries(state.dmThreads).forEach(([pk, t]) => t.messages.forEach(m => { if (mine(m)) jobs.push(['dm', pk, m]); }));
            for (const [kind, id, m] of jobs.slice(0, 20)) {
                if (!booted || !mine(m)) continue;
                const localId = m.localId;
                m.status = 'pending';
                notifyUpdate();
                try { await retryNow(kind, id, m, localId); } catch (e) { if (m.status === 'pending') m.status = 'failed'; console.warn(`${TAG} resend:`, e?.message || e); }
                if (m.status === 'failed') autoTried.set(localId, { n: (autoTried.get(localId)?.n || 0) + 1, at: performance.now() }); else autoTried.delete(localId);
                if (autoTried.size > 300) autoTried.delete(autoTried.keys().next().value);
                await new Promise(r => setTimeout(r, 150));
            }
        } finally { resending = false; }
    }
    /**
     * What the engine sends again in each round of the outbox (pool.js round), inside its lease: what waited for the
     * own relay to be asked, and the messages that never went out. Those go when the relays are back after all of them
     * were gone (init, as ever) and every few minutes; not each time the own relay opens, which changes nothing for a
     * message that no relay at all would take.
     */
    async function sendAgain(why) {
        if (!booted) return;
        await heardOfEchoes();
        await runLater();
        if (why !== 'open') await resendUnsent();
    }
    /**
     * A message that did not go out is held by every tab that read it from what was saved. When one of them has sent it
     * since (or it was deleted there), the others still show their own copy as not delivered: each round, those are
     * brought in line with what that tab wrote down (echoNote), whether or not it is their turn to be tried.
     */
    async function heardOfEchoes() {
        const notes = (await kvGet('echoes')) || {};
        if (!Object.keys(notes).length) return;
        let changed = false;
        const look = (list) => {
            for (const m of (list || []).filter(x => x.localId && x.status === 'failed' && notes[x.localId])) {
                const told = notes[m.localId];
                if (told.sent && !msgById(list, told.sent)) settle(m, true, { id: told.sent }, null);
                else if (told.sent || told.gone) removeMsg(list, m);   // (as that tab sent it, it is in the list already; or it is gone)
                else continue;
                changed = true;
            }
        };
        allGroupIds().forEach(id => look(getGroupOrRoom(id)?.messages));
        Object.values(state.dmThreads).forEach(t => look(t && t.messages));
        if (changed) { saveState(); notifyUpdate(); }
    }
    async function init() {
        if (typeof NostrTools === 'undefined') { console.error(`${TAG} NostrTools not loaded`); return; }
        if (!NS.seal || !NS.pool || !NS.guard) { console.error(`${TAG} seal.js, pool.js or guard.js not loaded`); return; }
        if (booted) return;
        booted = true;
        hushed = false;                                       // v4.0: (see shutdown)
        // v4.0: from here on this page's chat is this host's (SealedChat.configure, at the end of this file, takes no other)
        NS._started = true;
        bootTs = Date.now();
        frozen = false;                                       // v4.0: what is stored is read afresh below, so it is this page's to save again
        loadState();
        initIdentity();
        adoptThreads();
        makersAtStart();                                      // v4.0: who made each group goes on record (before anything is read: a line read from now on no longer says)
        if (typeof cfg.onStart === 'function') cfg.onStart();   // v4.0: the host's own start (the skating app reads its saved sessions again here, as it always did)
        Mutes.load();

        for (const [key, room] of Object.entries(PUBLIC_ROOMS)) {
            if (!state.publicRoomSecrets[key]) state.publicRoomSecrets[key] = await Crypto.sha256(room.passphrase);
        }

        await seedDefaultRooms();
        // rooms carried over by a backup import (v3.9)
        for (const key of state.pendingRooms || []) { try { await joinPublicRoom(key, { quiet: true }); } catch {} }
        state.pendingRooms = [];

        // v4.0: hooked once. Every start added another listener (the pool cannot take one off), so once Chats had been
        // switched off and on, each change in the relays' state was handled twice, then three times.
        wasOnline = false;
        if (!relayWatch) NS.pool.onStatus(relayWatch = ({ connected }) => {
            const online = connected > 0;
            [...Object.values(state.groups), ...Object.values(state.publicRooms)].forEach(g => { g.connected = online; });
            // relays back: push what could not be sent while they were gone (v4.0: a round of sending again, see sendAgain)
            if (online && !wasOnline) setTimeout(() => { if (typeof NS.pool.round === 'function') NS.pool.round(); else resendUnsent(); }, 800);
            wasOnline = online;
            notifyUpdate();
        });
        else relayWatch({ connected: NS.pool.connectedCount() });   // (a later start takes the relays as they are, as the first did when it hooked)
        if (!storageHooked) {
            storageHooked = true;
            // another tab of this site saved: fold its messages in (never overwrite them later)
            window.addEventListener('storage', (e) => {
                if (!booted || !e.newValue) return;
                if (e.key === CONFIG.STORAGE_KEY) mergeFromOtherTab(e.newValue);
                else if (e.key === CONFIG.IDENTITY_KEY) otherTabIdentity(e.newValue);   // v4.0
                else if (e.key === CONFIG.MUTED_KEY && !frozen) otherTabMutes(e.newValue, e.oldValue);   // v4.0
            });
        }
        startOutbox();                                         // v4.0
        // v4.0: the table of what was looked at is made ready while the relays are dialled (and started afresh if the saved chat has no read mark of this key's)
        seenReady(!(state.sync && state.sync.pk === state.myPublicKey));
        NS.pool.start();

        resubscribe();
        subscribed = true;
        purgeExpired();
        if (!purgeTimer) purgeTimer = setInterval(() => { if (booted) { purgeExpired(); echoMoves(); } }, 30000);

        if (!pagehideHooked) {
            pagehideHooked = true;
            // Back from the background: sockets may be dead-but-open on phones; check them.
            // v4.0 (A5): and nothing more, as a rule. Every return to the tab asked every relay for the last days
            // again, photos included. A socket that turns out dead is replaced by the pool, which puts the lasting
            // question on the new one, and that relay is then read (readFrom: only what is lacking). After more than
            // two minutes away, the relays that can say what is lacking are asked that, on the sockets they have.
            document.addEventListener('visibilitychange', () => {
                if (!booted) return;
                if (document.visibilityState !== 'visible') { hiddenAt = performance.now(); flushSeen(); return; }
                const away = hiddenAt ? performance.now() - hiddenAt : 0;
                hiddenAt = 0;
                try { NS.pool.checkAlive(); } catch {}
                if (away > 120000) NS.pool.RELAYS.forEach(url => { if (NS.pool.isOpen(url) && !noNeg.has(url)) readFrom(url); });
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
        // v4.0: whoever listens (onUpdate) stays hooked, and hears nothing until the chat is started again. The listeners
        // were dropped here, so whatever had hooked itself once heard nothing ever again after Chats was switched off
        // and on in one visit (the skating app's feedback sheet no longer said that the dev had replied).
        hushed = true;
        try { NS.pool.unsub(SUB_MAIN); } catch {}
        try { NS.pool.unsub(SUB_LEGACY); } catch {}
        subscribed = false;
        // v4.0: no relay is read again by itself while the chat is off (a read under way ends at its next step), and what was looked at is written down
        reads.forEach(r => { clearTimeout(r.timer); r.timer = null; r.again = false; });
        flushSeen();
        if (!keepRelays) { try { NS.pool.stop(); } catch {} }
        booted = false;
        Notify.updateTitle(0);
    }

    /**
     * Hear of every change: cb(state) at once, and then after each change (once a frame at most).
     * v4.0: → a function that takes the listener off again. A listener stays through shutdown() and the next init()
     * (see shutdown), and the same function hooked twice is kept once.
     */
    function onUpdate(cb) {
        if (typeof cb !== 'function') return () => {};
        if (!state.callbacks.includes(cb)) state.callbacks.push(cb);
        cb(getState());
        return () => { const i = state.callbacks.indexOf(cb); if (i >= 0) state.callbacks.splice(i, 1); };
    }

    /** v4.0: the host's own fields for getState() (config.state; the skating app: how many sessions are saved). */
    function hostState() {
        const x = typeof cfg.state === 'function' ? cfg.state() : null;
        return x && typeof x === 'object' && !Array.isArray(x) ? x : {};
    }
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
            ...hostState(),                              // (first: the chat's own fields win)
            myName: state.myName, myPublicKey: state.myPublicKey,
            groups: { ...state.groups, ...state.publicRooms },
            privateGroups: state.groups, publicRooms: state.publicRooms,
            activeGroupId: state.activeGroupId, activeIsPublic: state.activeIsPublic,
            activeGroup, dmThreads: state.dmThreads,
            activeDmRecipient: state.activeDmRecipient, activeDmThread,
            totalDmUnread, totalGroupUnread, perGroupUnread,
            viewMode: state.activeDmRecipient ? 'dm' : 'group',
            mutedCount: state.muted.size,
            publicRoomSecrets: state.publicRoomSecrets,
            requestCount,
            activeIsRequest: !!(state.activeDmRecipient && isRequest(state.dmThreads[state.activeDmRecipient]))
        };
    }

    function getConnectionStatus() {
        return NS.pool.connectedCount() > 0 ? 'connected' : 'disconnected';
    }

    function getPublicRooms() { return PUBLIC_ROOMS; }

    function getIdentity() { return { sk: state.mySecretKey, pk: state.myPublicKey, name: state.myName }; }

    const api = {
        init, shutdown, setViewOpen, get booted() { return booted; },
        /** v4.0: has the mailbox been read through since the chat last asked the relays for it? (What arrives from then on is news: a time far back then says "late", see arrived.) */
        get caughtUp() { return subscribed && readGen === state.subGeneration; },
        /** v4.0: the group that is open, by id, or null: the same as getState().activeGroupId, without the counting getState() does */
        get activeGroupId() { return state.activeGroupId; },
        react, unsend, editMessage, loadOlder, REACTIONS,
        /** v3.45: the best-known display name for a key (rosters, DM threads), or null */
        nameOf: (pk) => lookupName(pk),
        // v3.46
        sendGroupImage, inviteCandidates, sendInvites, getRequests, acceptRequest, declineRequest, block,
        acceptGroupInvite, declineGroupInvite, fetchListings, joinListed, hideListing, unlistGroup, setDisappearing,
        // v3.47
        groupMembers, canRemove, removeMembers, startAfresh, isFlooding, faceIn, ownerOf: (gid) => ownerOf(state.groups[gid]), _echoMoves: echoMoves,
        // v3.48
        setGoing, sendPoll, vote, pin, unpin, pinOf, notifOf, setNotif, GOING, goingSlots,
        /** v3.51: a message in a conversation's list by its id (or an echo's local id), in O(1) */
        msgById,
        /** v4.0: words as the chat keeps them (cleaned, to a length), and a picture's kind and size from its own bytes */
        asText, photoSize,
        /** v4.0: a name as the chat keeps it (asName(name, length = 24)), and the tag that tells two people of one name apart ("#a1b2 c3d4") */
        asName, shortTag,
        ttlOf: (kind, id) => ((kind === 'dm' ? state.dmThreads[id] : state.groups[id])?.ttl || 0),
        isRequest: (pk) => isRequest(state.dmThreads[pk]),
        exportBundle, importBundle, saveBackup, restoreBackup,
        createGroup, joinPublicRoom, leaveGroup, renameGroup,
        parseInviteHash, acceptInvite, getInviteInfo,
        // v4.2: meeting points (codes that end, a second device, rooms made from a name), what the screens read and keep
        createInviteCode, listInviteCodes, revokeInviteCode, peekInvite, linkOffer, linkPeek, linkApply, openRoom, getMyLink,
        markRead, setDraft, getDraft, getHiddenListings, unhideListing,
        groupLinks, groupOf, plainWords, wordsToCheck, privateLinks,   // v3.53, v3.54: a group's link: its card, and where it is said
        sendMessage, shareTo, retryMessage, discard,
        startDm, sendDm, sendDmTo, sendDmImage, importIdentity, resetIdentity, closeDm, openConversation, deleteDmThread, clearHistory,
        getConversations, getRoster,
        setDisplayName, getIdentity,
        onUpdate, getState, getConnectionStatus, getPublicRooms,
        applyPrivacy,
        Crypto, Mutes,
        // v3.43: for the tests and for a look in the console (no keys in it)
        sealedState: () => ({ opened: state.opened.size, unopened: state.unopened.size, carried: state.carried.size, legacy: state.legacySeen.size, sync: state.sync, migration: JSON.parse(JSON.stringify(state.migration[state.myPublicKey] || null)), migrating, legacyOpen: legacyOpen() }),
        _migrate: () => maybeMigrate(),
        _purge: () => purgeExpired(),
        // v4.0: the transport, for the tests and for a look in the console: boxes with no work on them tried / left untried
        // this session, and the work the own relay asked for, by kind
        // (stage 3) and of catching up: which relays are being read, which do not reconcile, what waits to be written down
        _transport: () => ({ unmined: { tried: unminedTried, left: unminedLeft }, powAsk: { ...powAsk },
            reading: [...reads].filter(([, r]) => r.busy).map(([url]) => url), through: [...reads].filter(([, r]) => r.done === state.subGeneration).map(([url]) => url),
            noNeg: [...noNeg], plainSince: [...plainSince], known: got.size, held: heldOpen.length, firstRead })
    };

    /**
     * v4.0: the host's part of the API (config.extend) and the name the page knows the engine by (config.globals): as
     * this file loads, and again if the host hands its configuration in afterwards (SealedChat.configure: a page whose
     * host file arrived late).
     */
    function attach() {
        api.REACTIONS = REACTIONS;
        if (typeof cfg.extend === 'function') cfg.extend(api);
        const alias = cfg.globals && cfg.globals.engine;
        if (typeof alias === 'string' && alias) root[alias] = api;   // the name the page's other code knows it by
    }
    NS.engine = api;
    (NS._setup = NS._setup || []).push(() => { readConfig(); attach(); });
    // Every part offers the same way in for a configuration that comes after the code: until the chat is first started
    // (init), and never after, shut down or not. shutdown() closes the relays and keeps everything else: the chat key
    // and every conversation stay in memory for the next init(), which reads only what its storage keys hold. Under
    // another host's keys that is nothing, so the first host's key would be written into the second one's storage and
    // its conversations shown as the second one's. A page hosts one chat.
    NS.configure = NS.configure || function (config) {
        if (NS._started) throw new Error('SealedChat.configure: the chat has been started on this page; a configuration is taken only before that');
        NS.config = config || {};
        NS._setup.forEach(fn => fn());
    };
    attach();
    if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
