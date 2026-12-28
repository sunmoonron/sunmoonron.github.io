/**
 * Sealed chat from one file (v4.1).
 *
 *     <div id="chat"></div>
 *     <script src="/chat/sealed-chat.js"></script>
 *     // and in a script of the page's own:
 *     SealedChat.mount('#chat', { app: 'my-club', rooms: { lobby: { name: 'Lobby', passphrase: 'my-club-lobby-2027' } } });
 *
 * or with no script of the page's own (a JSON block is data, not code: the strictest policy lets it be):
 *
 *     <sealed-chat theme="auto">
 *         <script type="application/json">{ "app": "my-club", "rooms": { … } }</script>
 *     </sealed-chat>
 *     <script src="/chat/sealed-chat.js"></script>
 *
 * Until v4.1 a page had to fetch ten files in the right order, tell the engine who it is, mount the view, start the
 * engine and tie the two together. This file does that and nothing else: the engine is core/, the screens are ui/.
 * It does nothing at all until mount() is called or a <sealed-chat> is on the page.
 *
 * mount(target, options) → a promise of the chat, kept once it is up (a file that would not load is said in the
 * target, with "Try again"; options.onError hears of each such try):
 *     { engine, view, pool, open(kind, id), write(pubkey, name), share(dest, card), setTheme(name), setTextSize(size), destroy() }
 * There is one engine to a page, so one chat to a page: a second mount() gives back the first one's.
 *
 * options, all optional
 *   app, appName       the app's id (its own mailbox, storage and rooms' world are made from it) and its name in words
 *   rooms              { key: { name, passphrase, emoji, desc, autoJoin } }: the public rooms. A room is its passphrase
 *                      (the same phrase is the same room everywhere). They are there from the start (autoJoin: false: not)
 *   names, reactions, cards, stickers, listing, pow, words, inbox, mark, mailbox, ns, legacyUntil, siteUrl,
 *   inviteBase, backup, state, onStart, extend, globals
 *                      as core/engine.js lists them. `cards` takes both halves of a card in one: the engine's (clean, or
 *                      fields: { name: longest } in its place, preview, notify, going) and the view's (render, gist,
 *                      words, menu, links, cls)
 *   relays             a list of addresses, or { all, own, cleanup, auth } (default: three public ones)
 *   storage            what the names of everything kept on the device begin with (default: the app's id), or the names
 *                      themselves ({ chat, identity, muted, … })
 *   theme              'auto' (the default: as the device is set, and when that changes), 'light' or 'dark'
 *   textSize           'm' (the default), 'l' or 'xl'
 *   settings           { get, set, note, onChange, formatWhen, formatTime }: where the chat's settings are kept
 *                      (default: this device, beside the chat)
 *   labels, extras     as ui/view.js lists them
 *   toast(message, type, ms, onClick)   the page's own way to show a notice (default: the chat's own, inside the chat)
 *   onUnread(n), title(n)   how much is new, whenever that changes
 *   onOpen(kind, id)   a notification was clicked: bring the chat on screen (the conversation is opened by itself)
 *   immersive(on)      a conversation was opened, or left
 *   links              false: the page's address is not looked at for invites, a person's own link or a device's
 *                      (default: #i=…, #j=…, #c=…, #u=… and #link=… are)
 *   base               where core/ and ui/ are (default: beside this file)
 *   lib                the NostrTools bundle (default: ../assets/js/nostr.bundle.js from there; not fetched where the
 *                      page has NostrTools already)
 */
(function (root) {
    'use strict';
    const doc = root.document;
    if (!doc) return;
    const NS = (root.SealedChat = root.SealedChat || {});
    if (typeof NS.mount === 'function') return;              // (included twice)

    // Where this file came from, read as it loads. What stands after the "?" goes on every file it fetches, so a page
    // that raises one number (sealed-chat.js?v=3) fetches all of them afresh.
    const HERE = (doc.currentScript && doc.currentScript.src) || '';
    const dirOf = (u) => String(u).split(/[?#]/)[0].replace(/[^/]*$/, '');
    const QUERY = (/\?[^#]*/.exec(HERE) || [''])[0];
    const CORE = ['core/store.js', 'core/sync.js', 'core/guard.js', 'core/pool.js', 'core/seal.js', 'core/meet.js', 'core/engine.js', 'ui/kit.js', 'ui/qr.js', 'ui/view.js'];
    const SHEET = 'ui/chat.css';
    /** The options the engine's configuration takes as they are (core/engine.js, core/pool.js, core/guard.js, core/seal.js). */
    const PASSED = ['app', 'appName', 'mark', 'mailbox', 'rooms', 'names', 'reactions', 'legacyUntil', 'listing', 'pow', 'powWorker', 'words', 'inviteBase', 'siteUrl', 'inbox', 'backup', 'state', 'onStart', 'extend', 'globals'];

    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    const call = (fn, ...args) => (typeof fn === 'function' ? fn(...args) : undefined);
    const nsOf = (o) => (typeof o.ns === 'string' && o.ns) || String(o.app || 'sealed-chat').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'sealed-chat';
    /** What the names of the things kept on this device begin with. Never the ns by itself where a prefix was given: two apps at one address may share a mailbox, never a drawer. */
    const prefixOf = (o) => (typeof o.storage === 'string' && o.storage ? o.storage : nsOf(o));

    /* ---------- files ---------- */
    const files = new Map();                                 // address → its promise (two askers share one tag; one that failed can be asked for again)
    function fetchOnce(url, make) {
        let p = files.get(url);
        if (p) return p;
        p = new Promise((resolve, reject) => {
            const tag = make(url);
            tag.onload = () => resolve();
            tag.onerror = () => { tag.remove(); files.delete(url); reject(new Error(`could not load ${url.split('/').pop().split('?')[0]}`)); };
            doc.head.appendChild(tag);
        });
        files.set(url, p);
        return p;
    }
    const script = (url) => fetchOnce(url, (u) => { const t = doc.createElement('script'); t.src = u; t.async = false; return t; });   // (async = false: they run in the order they were asked for)
    const sheet = (url) => fetchOnce(url, (u) => { const t = doc.createElement('link'); t.rel = 'stylesheet'; t.href = u; return t; });
    async function load(o) {
        const base = o.base ? new URL(String(o.base).replace(/\/?$/, '/'), doc.baseURI).href : dirOf(HERE);
        const at = (f) => base + f + QUERY;
        const lib = o.lib ? new URL(o.lib, doc.baseURI).href : new URL('../assets/js/nostr.bundle.js', base).href + QUERY;
        const want = [];
        if (!root.NostrTools) want.push(script(lib));
        // (all asked for at once: one wait, not ten. All are waited for, so that a try after a failed one asks for just what is missing)
        for (const f of CORE) want.push(script(at(f)));
        want.push(sheet(at(SHEET)));
        const lost = (await Promise.allSettled(want)).find(r => r.status === 'rejected');
        if (lost) throw lost.reason;
        if (!root.NostrTools || !NS.engine || !NS.view || !NS.kit) throw new Error('something of the chat is missing after loading');
    }

    /* ---------- settings: a small store of the chat's own, where the page has none ---------- */
    function ownSettings(o) {
        const key = `${prefixOf(o)}_settings_v1`, heard = [];
        let hour24 = false;
        try { hour24 = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 === false; } catch { /* as below */ }
        const outside = isObj(o.words) && Array.isArray(o.words.remote) && o.words.remote.length > 0;
        const start = { timeFormat: hour24 ? '24h' : '12h', dmsAllowed: true, notifyDesktop: false, remoteModeration: outside ? true : null };   // (null: this app asks no outside word filter at all)
        const read = () => { try { const v = JSON.parse(root.localStorage.getItem(key) || '{}'); return isObj(v) ? v : {}; } catch { return {}; } };
        let kept = read();
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const put = (k, v, tell) => {
            if (same(get(k), v)) return;
            kept = { ...read(), [k]: v };                     // (another tab may have written meanwhile)
            try { root.localStorage.setItem(key, JSON.stringify(kept)); } catch { /* kept for this visit */ }
            if (tell) heard.forEach(fn => { try { fn(kept); } catch (e) { console.error(e); } });
        };
        const get = (k) => (Object.prototype.hasOwnProperty.call(kept, k) ? kept[k] : start[k]);
        const formatTime = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: get('timeFormat') === '24h' ? '2-digit' : 'numeric', minute: '2-digit', hour12: get('timeFormat') !== '24h' });
        const formatWhen = (ts) => { const d = new Date(ts); return d.toDateString() === new Date().toDateString() ? formatTime(ts) : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${formatTime(ts)}`; };
        return { get, set: (k, v) => put(k, v, true), note: (k, v) => put(k, v, false), onChange: (fn) => { heard.push(fn); }, formatTime, formatWhen };
    }

    /* ---------- cards: one description, two halves ---------- */
    /** fields: { title: 80, link: 300 } → the engine's `clean`: only these, each a string cut to its length. */
    const cleaner = (fields) => (d, text) => {
        if (!isObj(d)) return null;
        const out = {};
        for (const [k, n] of Object.entries(fields)) { const v = text(d[k], Number(n) || 100).replace(/[\u0000-\u001f\u007f]/g, ' ').trim(); if (v) out[k] = v; }
        return Object.keys(out).length ? out : null;
    };
    function halves(cards) {
        const engine = {}, view = {};
        for (const [type, c] of Object.entries(isObj(cards) ? cards : {})) {
            if (!isObj(c)) continue;
            engine[type] = { clean: typeof c.clean === 'function' ? c.clean : isObj(c.fields) ? cleaner(c.fields) : () => null, preview: c.preview, notify: c.notify, going: !!c.going };
            if (type === 'chat' || typeof c.render !== 'function') continue;
            view[type] = { cls: c.cls || '', rsvp: !!c.going, render: c.render, gist: c.gist || (() => c.preview || type), words: c.words, menu: c.menu, links: c.links };
        }
        return { engine, view };
    }

    /* ---------- the chat ---------- */
    let live = null;                                         // the mounted chat: { el, o, settings, promise, api, undo: [functions that take a listener off] }
    const reduce = (n) => (n > 0 ? n : 0);

    /** What the page says it is, as the engine takes it. What may differ after a second mount is asked of `live`, not kept. */
    function configOf(o) {
        const cfg = {};
        for (const k of PASSED) if (o[k] !== undefined) cfg[k] = o[k];
        const prefix = prefixOf(o);
        cfg.app = String(o.app || 'sealed-chat');
        // a room the page names is there from the start, unless it says otherwise (autoJoin: false: it waits under New)
        if (isObj(o.rooms)) cfg.rooms = Object.fromEntries(Object.entries(o.rooms).filter(([, r]) => isObj(r) && r.passphrase).map(([k, r]) => [k, { autoJoin: true, name: k, ...r }]));
        cfg.ns = nsOf(o);
        cfg.relays = Array.isArray(o.relays) ? { all: o.relays.slice() } : isObj(o.relays) ? o.relays : undefined;
        cfg.storage = isObj(o.storage) ? o.storage : { chat: `${prefix}_chat_v8`, identity: `${prefix}_identity_v1`, muted: `${prefix}_muted_v1`, migrateLock: `${prefix}_migrate_lock` };
        cfg.lib = () => { const t = [...doc.scripts].find(s => /nostr[^/]*\.js(\?|$)/.test(s.src)); return t ? t.src : null; };   // (the miner loads the file the page loaded)
        cfg.cards = halves(o.cards).engine;
        cfg.stickers = () => (live && live.o.stickers ? (typeof live.o.stickers === 'function' ? live.o.stickers() : live.o.stickers) : null);
        cfg.settings = { get: (k) => (live ? live.settings.get(k) : undefined), set: (k, v) => { if (live) live.settings.set(k, v); } };
        cfg.ui = {
            toast: (m, type, ms) => { if (!live) return; if (typeof live.o.toast === 'function') live.o.toast(m, type, ms); else NS.kit.toast(m, type, ms); },
            title: (n) => { if (live) call(live.o.title, reduce(n)); }
        };
        cfg.onOpen = (kind, id) => { if (!live) return; call(live.o.onOpen, kind, id); if (live.api) live.api.open(kind, id); };
        return cfg;
    }

    /** One line in the chat's place while there is no chat yet: that it is coming, or why it is not, and a way to try again. */
    function say(el, words, again) {
        hush(el);
        const p = doc.createElement('p');
        p.className = 'sealed-chat-wait';
        p.setAttribute('role', 'status');
        p.textContent = words;
        if (again) {
            const b = doc.createElement('button');
            b.type = 'button';
            b.textContent = 'Try again';
            b.addEventListener('click', again);
            p.append(' ', b);
        }
        el.append(p);
    }
    const hush = (el) => el.querySelectorAll(':scope > .sealed-chat-wait').forEach(n => n.remove());

    function mount(target, options = {}) {
        const el = typeof target === 'string' ? doc.querySelector(target) : target;
        if (!el || el.nodeType !== 1) return Promise.reject(new Error(`SealedChat.mount: there is no element ${typeof target === 'string' ? target : 'to put the chat in'}`));
        if (live) {
            if (live.el !== el) console.warn('[SealedChat] this page has its chat already: one page, one chat');
            return live.promise;
        }
        const o = isObj(options) ? options : {};
        const cfg = configOf(o);
        if (NS._started && NS.config && NS.config.app !== cfg.app) return Promise.reject(new Error(`SealedChat.mount: this page's chat was started as "${NS.config.app}"; another app needs the page to be loaded again`));
        const me = live = { el, o, settings: isObj(o.settings) ? o.settings : ownSettings(o), api: null, undo: [], promise: null };
        const here = () => live === me;                      // (not taken out again while it was loading)
        if (!NS._started) { if (typeof NS.configure === 'function') NS.configure(cfg); else NS.config = cfg; }
        el.classList.add('sc-embed');
        me.promise = new Promise((resolve) => {
            const go = async () => {
                say(el, 'Loading chat…');
                try {
                    await load(o);
                    if (!here()) return;
                    hush(el);
                    me.api = await start(me);
                    if (here()) resolve(me.api);
                } catch (e) {
                    if (!here()) return;
                    console.warn('[SealedChat]', e && e.message || e);
                    say(el, `The chat could not load (${e && e.message || 'something went wrong'}).`, go);
                    call(o.onError, e);
                }
            };
            go();
        });
        return me.promise;
    }

    async function start(me) {
        const { el, o } = me, engine = NS.engine, pool = NS.pool;
        const on = (what, type, fn, opts) => { what.addEventListener(type, fn, opts); me.undo.push(() => what.removeEventListener(type, fn, opts)); };
        let up = false;

        // light or dark: as the page says, or as the device is set
        const dark = root.matchMedia ? root.matchMedia('(prefers-color-scheme: dark)') : null;
        let theme = o.theme;
        const themeNow = () => (theme === 'dark' || theme === 'light' ? theme : dark && dark.matches ? 'dark' : 'light');

        const names = isObj(o.names) ? o.names : {}, labels = isObj(o.labels) ? o.labels : {};
        const view = NS.view.mount(el, {
            engine, settings: me.settings, stickers: () => call(NS.config.stickers) || null,
            toast: typeof o.toast === 'function' ? o.toast : null,
            theme: themeNow(), textSize: o.textSize, extras: o.extras,
            labels: { person: names.person || 'Guest', group: names.group || 'Group', ...labels },
            cards: halves(o.cards).view, saveAs: `${nsOf(o)}-backup`,
            host: {
                boot: async () => { await me.promise; }, booted: () => up,
                reveal() {}, open() { call(o.onOpen); }, onScreen: () => el.isConnected && el.getClientRects().length > 0,
                unread: (n) => { if (n !== me.unread) { me.unread = n; call(o.onUnread, reduce(n)); } },
                clearHash() { if (root.location.hash) root.history.replaceState(null, '', root.location.pathname + root.location.search); },
                immersive: typeof o.immersive === 'function' ? o.immersive : undefined
            }
        });
        me.undo.push(() => view.destroy());

        const redraw = () => { if (up) view.Render.chatUI(engine.getState()); };
        // a new time format, name or filter setting shows at once
        if (typeof me.settings.onChange === 'function') me.settings.onChange(() => { if (live === me) redraw(); });
        if (dark) on(dark, 'change', () => view.setTheme(themeNow()));
        // Escape closes the chat's topmost thing, while the chat is what the reader is in
        on(doc, 'keydown', (e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if ((view.hasOpenLayer() || el.contains(doc.activeElement)) && view.handleEscape()) e.preventDefault();
        });
        const api = {
            engine, view, pool,
            /** 'dm' and a person's key, or 'group' and a group's or room's id. */
            open(kind, id) { view.Actions.openConversation(kind, id); },
            /** A private conversation with someone, begun if there is none. */
            write(pubkey, name) { return view.Actions.startDm(pubkey, name); },
            /** One of the host's cards into a conversation: dest { kind, id, name }, card { type, text, data }. → did a relay take it? */
            share: (dest, card) => engine.shareTo(dest, card),
            setTheme(name) { theme = name; view.setTheme(themeNow()); },
            setTextSize(size) { me.settings.set('chatText', size); view.setTextSize(size); },
            destroy() { if (live === me) end(me); }
        };

        await engine.init();
        if (live !== me) return api;
        up = true;
        engine.setViewOpen(false);                           // (the view says when a conversation is on screen)
        me.undo.push(engine.onUpdate(view.Render.chatUI));
        const stickers = NS.config.stickers();
        if (stickers && typeof stickers.onReady === 'function') stickers.onReady(redraw);
        const net = () => { if (live === me) view.Render.netbar(pool.connectedCount() === 0); };
        if (!NS._netHooked) { NS._netHooked = true; pool.onStatus(() => { if (live && live.net) live.net(); }); }   // (the pool cannot take a listener off again: one, for whichever chat is up)
        me.net = net;
        // (nothing is connected in the first moment, and nothing is wrong either: said only when it stays so)
        me.wait = setTimeout(net, 4000);
        redraw();

        // a group's invite in the page's address, now or when a link to it is tapped
        if (o.links !== false) {
            const look = () => { const inv = engine.parseInviteHash(root.location.hash); if (inv) view.Actions.showInvite(inv); };
            on(root, 'hashchange', look);
            look();
        }
        return api;
    }

    /** The chat leaves the page: its markup, its listeners and its connections. What it keeps on the device stays, for the next time. */
    function end(me) {
        live = null;
        clearTimeout(me.wait);
        me.undo.splice(0).reverse().forEach(fn => { try { fn(); } catch (e) { console.warn('[SealedChat]', e && e.message || e); } });
        if (NS.engine) { try { NS.engine.shutdown(); } catch { /* it had not started */ } }
        hush(me.el);
        me.el.classList.remove('sc-embed');
        const layer = doc.getElementById('sc-layer');        // (where its menus and sheets stood: empty now)
        if (layer && !layer.querySelector('.modal-overlay:not(.hidden)')) layer.remove();
    }

    NS.mount = mount;

    /* ---------- <sealed-chat> ---------- */
    if (!root.customElements || root.customElements.get('sealed-chat')) return;
    root.customElements.define('sealed-chat', class extends root.HTMLElement {
        static get observedAttributes() { return ['theme', 'text-size']; }
        /** What the element was told: the JSON inside it, then its attributes. */
        options() {
            const block = this.querySelector(':scope > script[type="application/json"]');
            let o = {};
            if (block) { try { o = JSON.parse(block.textContent); } catch (e) { console.error('[SealedChat] <sealed-chat>: its settings are not valid JSON:', e.message); } }
            if (!isObj(o)) o = {};
            for (const [attr, key] of [['app', 'app'], ['app-name', 'appName'], ['theme', 'theme'], ['text-size', 'textSize'], ['base', 'base']]) if (this.hasAttribute(attr)) o[key] = this.getAttribute(attr);
            return { ...o, onUnread: (n) => this.dispatchEvent(new CustomEvent('unread', { detail: n })), onError: (e) => this.dispatchEvent(new CustomEvent('chat-error', { detail: e })) };
        }
        connectedCallback() {
            // (met while the page is still being read, it has nothing inside it yet)
            const up = () => { if (this.isConnected && !this.chat) this.chat = mount(this, this.options()); };
            if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', up, { once: true }); else up();
        }
        disconnectedCallback() {
            // (moved to another place on the page, it is back by the next step: only one that stays away is taken down)
            setTimeout(() => { if (this.isConnected || !this.chat) return; this.chat = null; if (live && live.el === this) end(live); }, 0);
        }
        attributeChangedCallback(name, was, now) {
            if (!live || live.el !== this || !live.api || was === now) return;
            if (name === 'theme') live.api.setTheme(now); else live.api.setTextSize(now);
        }
    });
})(typeof window !== 'undefined' ? window : globalThis);
