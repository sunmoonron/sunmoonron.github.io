/**
 * SealedChat.kit: the handful of DOM helpers the chat view is written against.
 *
 * The view (view.js) never touches the page directly: it asks the kit for elements, menus, sheets, questions and
 * notices. Everything the kit puts on the page lives in one layer element (#sc-layer, above the page) or in the
 * chat's own root, carries the chat's theme, and is cleaned up by the kit: a host page needs to provide nothing.
 *
 * Everything user-written goes into the page as text (el(), textContent) or through escapeHtml(); nothing here
 * ever builds markup from a message.
 *
 *   Popover   a menu hung from what was tapped; on a touch device (or a narrow window) the same menu is a sheet
 *             that rises from the bottom, with rows big enough for a thumb. Its rows stand in blocks ({ sep } starts
 *             a new one: what cannot be taken back goes last and apart), and its head can hold an element of the
 *             caller's in place of a title (who wrote a message, and when)
 *   Modal     the chat's larger sheets (New, invite people, make a poll, ...), by element id
 *   confirm   one question with two answers, for what cannot be undone; → Promise<boolean>
 *   prompt    one question with a field to answer in (a group's new name); → Promise<string | null>
 *   toast     a short notice inside the chat; with { action, onAction } it carries one button
 *   undoable  "Done. Undo" for five seconds, then the real thing happens
 *   viewer    a photo, large: two fingers, a tap, the wheel or + and - bring it closer; Save, Close, Escape
 *   avatar    a letter on one of eight colours: a circle is a person, a rounded square is a place
 *   icon      the few line drawings the chat uses (a plus, a cross, an arrow), as markup
 *   handleEscape()  closes the topmost thing the kit has open and says whether it did
 *
 * chat/ui/chat.css styles all of it, under .sc-root (the layer carries that class, as the chat's own element does).
 *
 * Focus: what opens takes the keyboard, Tab stays inside a sheet, arrow keys move in a menu, and closing gives the
 * keyboard back to what opened it.
 */
(function (root) {
    'use strict';

    const NS = root.SealedChat = root.SealedChat || {};
    const doc = root.document;
    if (!doc) { if (typeof module !== 'undefined') module.exports = null; return; }   // (loaded in Node by a test: nothing to do)

    const $ = (id) => doc.getElementById(id);
    const $$ = (sel) => doc.querySelectorAll(sel);
    const focusIn = (node) => { try { node.focus({ preventScroll: true }); } catch { /* not focusable after all */ } };
    const STOPS = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const shown = (n) => n.offsetParent !== null || n.getClientRects().length > 0;

    /* ---------- text ---------- */
    function escapeHtml(s) {
        return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    /* ---------- who is who ---------- */
    /** A colour that stays with a key, so two people with the same name still look different. */
    function hueOf(pubkey) { return pubkey ? (parseInt(String(pubkey).slice(0, 6), 16) % 360) || 0 : 200; }
    function hueDot(pubkey) { return `<span class="hue-dot" style="--sc-hue:${hueOf(pubkey)}"></span>`; }
    function shortPk(pubkey) { return pubkey ? '#' + String(pubkey).slice(0, 6) : ''; }
    /** The letter (or two) a person or a group is drawn with: the first of each of the first two words. */
    function initials(name) {
        const parts = String(name || '').trim().split(/\s+/).map(w => Array.from(w).find(ch => /[\p{L}\p{N}]/u.test(ch)) || '').filter(Boolean);
        return (parts.slice(0, 2).join('') || '?').toUpperCase();
    }
    /** One of eight colours (1 to 8) that stays with a key: a person, a group. */
    function tintOf(key) {
        const n = parseInt(String(key || '').slice(0, 6), 16);
        return (Number.isFinite(n) ? n % 8 : 0) + 1;
    }
    /**
     * v4.0: a face for a person or a place: one letter on the key's own colour. A circle is a person; `square` makes
     * the rounded square of a place (a group, a room); `glyph` puts a room's own emoji on a plain tile instead of a
     * letter. The letter comes from the name and the glyph from the caller: both go in as text, escaped here.
     * opts: { square, glyph, cls } (or just the extra classes, as a string).
     */
    function avatar(key, name, opts = {}) {
        const o = typeof opts === 'string' ? { cls: opts } : (opts || {});
        const cls = 'sc-av' + (o.square ? ' sc-av-sq' : '') + (o.glyph ? ' sc-av-room' : ` sc-c${tintOf(key)}`) + (o.cls ? ' ' + o.cls : '');
        return `<span class="${cls}" aria-hidden="true">${escapeHtml(o.glyph || Array.from(initials(name))[0])}</span>`;
    }

    /* ---------- the chat's few drawings (24 by 24, drawn with the text's own colour) ---------- */
    const ICONS = {
        back: '<path d="M15 5l-7 7 7 7"/>',
        next: '<path d="M9 5l7 7-7 7"/>',
        down: '<path d="M5 9l7 7 7-7"/>',
        set: '<path d="M4 7h8M18 7h2M4 17h2M12 17h8"/><circle cx="15" cy="7" r="2.6"/><circle cx="9" cy="17" r="2.6"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        x: '<path d="M6 6l12 12M18 6L6 18"/>',
        send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
        check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
        search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
        belloff: '<path d="M6 17h12l-1.5-2.5V11a4.5 4.5 0 0 0-9 0v3.5z"/><path d="M10.5 20h3M4 4l16 16"/>',
        pin: '<path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/>',
        photo: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M5 17l4.5-4.5 3.5 3.5 2.5-2.5L20 17"/>',
        sticker: '<path d="M5 6.5A1.5 1.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5V13l-6 6H6.5A1.5 1.5 0 0 1 5 17.5z"/><path d="M19 13h-4.5a1.5 1.5 0 0 0-1.5 1.5V19M9 10v.01M14 10v.01"/>',
        poll: '<path d="M4 7l1.5 1.5L8 6M4 16l1.5 1.5L8 15M11 7.5h9M11 16.5h9"/>',
        tray: '<path d="M4 13l2.5-7h11L20 13v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18z"/><path d="M4 13h4.5a3.5 3.5 0 0 0 7 0H20"/>',
        more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
        calendar: '<rect x="4" y="5.5" width="16" height="14" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
        reply: '<path d="M10 6l-6 6 6 6"/><path d="M4 12h9a7 7 0 0 1 7 7"/>'
    };
    /** One of the drawings above as markup (fixed text, nothing of a message in it); '' for a name there is none for. */
    function icon(name, cls = '') {
        const d = Object.prototype.hasOwnProperty.call(ICONS, name) ? ICONS[name] : '';
        return d ? `<svg class="sc-i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${d}</svg>` : '';
    }

    /* ---------- building elements (strings become text, never markup) ---------- */
    function el(tag, attrs = {}, children = []) {
        const node = doc.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
            if (v == null) continue;
            if (k === 'class') node.className = v;
            else if (k === 'dataset') Object.assign(node.dataset, v);
            else if (k === 'html') node.innerHTML = v;            // only what the caller escaped itself
            else if (k.startsWith('on')) node[k] = v;
            else node.setAttribute(k, v);
        }
        for (const c of [].concat(children)) {
            if (c == null) continue;
            node.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c);
        }
        return node;
    }

    /** v4.0: a touch-first device (its main pointer is a finger), however wide its window: Enter makes a new line there, and no field takes the keyboard by itself. */
    function touch() {
        try { return root.matchMedia('(pointer: coarse)').matches; } catch { return false; }
    }
    /** A touch-first device, or a window too narrow for a hanging menu: menus rise from the bottom there. */
    function coarse() {
        try { return touch() || root.innerWidth < 600; } catch { return false; }
    }
    const calm = () => { try { return root.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

    /* ---------- the layer: what floats above the page lives here ---------- */
    let layerNode = null, wired = false;
    function layer() {
        if (layerNode && layerNode.isConnected) return layerNode;
        layerNode = $('sc-layer') || el('div', { id: 'sc-layer', class: 'sc-root sc-layer' });
        if (!layerNode.isConnected) doc.body.appendChild(layerNode);
        listen();
        return layerNode;
    }
    /** The kit's listeners on the page, hung once, by whatever needs them first. */
    function listen() { if (!wired) { wired = true; wire(); } }
    /** Carry the chat's theme (light or dark, text size) to what floats above it. */
    function themeLayer(from) {
        const l = layer();
        if (!from) return;
        for (const a of ['data-sc-theme', 'data-sc-text']) { const v = from.getAttribute(a); if (v) l.setAttribute(a, v); else l.removeAttribute(a); }
    }

    /* ---------- notices ---------- */
    let snackHome = null;                                     // where the chat's own notices stand (the view says, once it has mounted)
    /**
     * The one box the chat's notices stand in, put where they can be seen now: inside the chat (toastsIn), or on the
     * layer while one of the chat's sheets is open (a notice inside the chat would lie behind the sheet). The box
     * moves with whatever notices it holds. It carries data-toast-floor: a host whose own notices stand at the bottom
     * of the page can put them on top of it, not over it (the skating app does).
     */
    function snackBox() {
        const c = $('sc-toasts') || el('div', { id: 'sc-toasts', class: 'sc-toasts', role: 'status', 'aria-live': 'polite', 'data-toast-floor': '' });
        let home = typeof snackHome === 'function' ? snackHome() : snackHome;
        if (!home || !home.isConnected || !shown(home) || Modal.any()) home = layer();
        if (c.parentNode !== home) home.appendChild(c);
        return c;
    }
    /** A sheet opened or closed, or the chat changed screens: notices that are up go where they can still be seen. */
    const rehomeNotices = () => { const c = $('sc-toasts'); if (c && c.childElementCount) snackBox(); };
    /**
     * Notices show inside this element (the chat) rather than over the whole page. A function is asked each time (a
     * chat with two screens says which one is in front).
     */
    function toastsIn(node) { snackHome = node || null; }
    /**
     * A short notice. opts (or a function, which makes the words themselves tappable): { action: 'Undo', onAction }
     * puts one button in it; sticky keeps it until it is dismissed. An error stays at least seven seconds and is
     * announced at once.
     * → the notice's element (remove() takes it away early).
     */
    function toast(message, type = 'info', duration = 4000, opts = null) {
        const o = typeof opts === 'function' ? { onClick: opts } : (opts || {});
        const node = el('div', { class: `sc-toast sc-toast-${type}` + (o.onClick ? ' toast-click' : ''), ...(type === 'error' ? { role: 'alert' } : {}) });
        const words = el('span', { class: 'toast-words' }, [String(message)]);
        if (o.onClick) words.onclick = () => { node.remove(); o.onClick(); };
        node.appendChild(words);
        if (o.action && o.onAction) node.appendChild(el('button', { class: 'toast-action', type: 'button', onclick: () => { node.remove(); o.onAction(); } }, [o.action]));
        // (a notice with a button of its own goes by itself when its time is up: one thing to tap, not two)
        else node.appendChild(el('button', { class: 'toast-x', type: 'button', 'aria-label': 'Dismiss', onclick: () => node.remove() }, ['✕']));
        const box = snackBox();
        while (box.children.length >= 3) box.firstElementChild.remove();   // three at most: the oldest makes room
        box.appendChild(node);
        setTimeout(() => node.classList.add('show'), 10);
        const ms = type === 'error' ? Math.max(duration, 7000) : duration;   // an error is given time to be read
        if (!o.sticky && ms > 0) setTimeout(() => { node.classList.remove('show'); setTimeout(() => node.remove(), 300); }, ms);
        return node;
    }

    /**
     * Do something that can still be taken back: say it is done, offer Undo for a few seconds, and only then make it
     * so. commit() runs when the time is up (or at once when the page is being left: see flushUndo); undo() when Undo
     * is tapped. → { cancel(), flush() }
     */
    const pending = new Set();
    function undoable(message, commit, { ms = 5000, undo = null, label = 'Undo' } = {}) {
        listen();                                             // (the page going away is heard even if no menu or sheet was ever opened)
        let over = false;
        const job = {
            flush() { if (over) return; over = true; clearTimeout(timer); pending.delete(job); note.remove(); try { commit(); } catch (e) { console.warn('[SealedChat] could not finish:', e && e.message || e); } },
            cancel() { if (over) return; over = true; clearTimeout(timer); pending.delete(job); note.remove(); if (undo) { try { undo(); } catch { /* nothing to put back */ } } }
        };
        const note = toast(message, 'info', ms + 400, { action: label, onAction: () => job.cancel() });
        const timer = setTimeout(() => job.flush(), ms);
        pending.add(job);
        return job;
    }
    /** Everything still waiting on an Undo happens now (the page is closing, or the chat is being switched off). */
    function flushUndo() { [...pending].forEach(j => j.flush()); }

    /** Put text on the clipboard and say so. `tell(message, type, ms)`: another way to say it (a host's own notices). */
    function copyText(text, okMsg = 'Copied', tell = toast) {
        const say = (m, t) => tell(m, t, t === 'error' ? 4000 : 2000);
        const fallback = () => {
            try {
                const ta = el('textarea');
                ta.value = text;
                ta.style.cssText = 'position:fixed;opacity:0';
                doc.body.appendChild(ta);
                ta.select();
                const ok = doc.execCommand('copy');
                ta.remove();
                ok ? say(okMsg, 'success') : say('Could not copy. Press and hold to copy it yourself.', 'error');
            } catch { say('Could not copy', 'error'); }
        };
        if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) root.navigator.clipboard.writeText(text).then(() => say(okMsg, 'success')).catch(fallback);
        else fallback();
    }

    /**
     * Bring an element into view and let it glow once (a still outline for people who asked for less motion).
     * v4.0: it is brought there at once. A glide kept sending scroll events for half a second, and a menu opened
     * meanwhile closed on them; the glow is what says where the reader landed.
     */
    function flash(node) {
        if (!node) return;
        Popover.hush();
        node.scrollIntoView({ block: 'center', behavior: 'auto' });
        node.classList.add('flash');
        node.addEventListener('animationend', () => node.classList.remove('flash'), { once: true });
        setTimeout(() => node.classList.remove('flash'), 2500);   // (no animation ran: reduced motion, or a hidden tab)
    }

    /* ---------- a row of filter chips ---------- */
    function chips(container, items, { attr, active, onPick, extra }) {
        container.innerHTML = '';
        items.forEach(it => {
            const on = it.id === active;
            const btn = el('button', {
                class: 'sc-chip' + (on ? ' active' : ''), type: 'button', 'aria-pressed': on ? 'true' : 'false',
                dataset: { [attr]: it.id },
                ...(it.chipId ? { id: it.chipId } : {})
            });
            btn.append(doc.createTextNode(it.label));
            if (it.badgeId) btn.appendChild(el('span', { class: 'sc-chip-badge hidden', id: it.badgeId }));
            if (extra) extra(btn, it);
            container.appendChild(btn);
        });
        container.onclick = (e) => {
            const chip = e.target.closest('.sc-chip');
            if (!chip || !container.contains(chip)) return;
            container.querySelectorAll('.sc-chip').forEach(c => { c.classList.toggle('active', c === chip); c.setAttribute('aria-pressed', c === chip ? 'true' : 'false'); });
            onPick(chip.dataset[attr]);
        };
    }

    /* ---------- the dimmed page behind a sheet ---------- */
    /* v4.0: only a tap that began on the dimmed page closes what lies over it. A sheet opened by a finger held still
     * (a photo's menu) comes up under that finger: the tap that ends the hold lands on the dimmed page, and closed
     * the sheet the moment it had opened. */
    function backdrop(on, onTap = null) {
        let b = $('sc-backdrop');
        if (!b) { b = el('div', { id: 'sc-backdrop', class: 'sc-backdrop hidden' }); layer().appendChild(b); }
        b.classList.toggle('hidden', !on);
        b.__down = false;
        b.onpointerdown = on ? () => { b.__down = true; } : null;
        b.onclick = on && onTap ? (e) => { e.stopPropagation(); if (!b.__down) return; b.__down = false; onTap(); } : null;
    }

    /* ---------- menus ---------- */
    const now = () => (root.performance && root.performance.now ? root.performance.now() : Date.now());
    const Popover = {
        anchor: null, anchorAt: null, opener: null, sheet: false, width: 0,
        /* v4.0: until this moment a scroll closes no menu. A menu just opened is given 300 ms (what it hangs from may
         * still be settling: a message that was sent a moment ago goes to the bottom of its thread), and whoever
         * scrolls something itself says so first (hush). The menu follows what it hangs from meanwhile. */
        quietUntil: 0,
        keyed: false,                                         // v4.0: a row is being picked with a key: a menu it opens has the keyboard too
        hush(ms = 200) { Popover.quietUntil = Math.max(Popover.quietUntil, now() + ms); },
        node() {
            let p = $('sc-popover');
            if (!p) { p = el('div', { id: 'sc-popover', class: 'sc-menu hidden', role: 'menu' }); layer().appendChild(p); }
            return p;
        },
        /** Where a hanging menu stands: under what it hangs from, or above it where there is no room below. (A sheet stands at the bottom by itself.) */
        place() {
            const anchor = Popover.anchor, p = $('sc-popover');
            if (!anchor || !p || Popover.sheet || !anchor.isConnected) return;
            const r = anchor.getBoundingClientRect();
            Popover.anchorAt = { x: r.left, y: r.top };
            const vv = root.visualViewport, vw = root.innerWidth, vh = vv ? vv.height + vv.offsetTop : root.innerHeight, top0 = vv ? vv.offsetTop : 0;
            const pw = Math.min(Popover.width || 260, vw - 16);
            p.style.width = Popover.width ? pw + 'px' : '';
            p.style.maxWidth = Popover.width ? pw + 'px' : '';
            p.style.left = Math.min(Math.max(8, r.left), vw - pw - 8) + 'px';
            p.style.top = (r.bottom + 6) + 'px'; p.style.bottom = '';
            // (as wide as its words made it, which may be more than was reckoned with: it stays inside the window)
            const ph = p.offsetHeight, wide = p.offsetWidth;
            if (wide > pw) p.style.left = Math.max(8, Math.min(Math.max(8, r.left), vw - wide - 8)) + 'px';
            if (r.bottom + 6 + ph > vh - 8) {
                // above what it hangs from, held by its bottom edge so a panel that changes height grows upward
                if (r.top - ph - 6 >= top0 + 8) { p.style.top = 'auto'; p.style.bottom = (root.innerHeight - r.top + 6) + 'px'; }
                else p.style.top = Math.max(top0 + 8, r.top - ph - 6) + 'px';
            }
        },
        /** v4.0: what the menu hangs from was drawn again (a message whose "Sending…" became a tick): it hangs from the new one. */
        moveTo(anchor) {
            if (!Popover.isOpen() || !anchor) return;
            Popover.anchor = anchor;
            const r = anchor.getBoundingClientRect();
            Popover.anchorAt = { x: r.left, y: r.top };
            Popover.place();
        },
        close() {
            const p = $('sc-popover');
            if (!p || p.classList.contains('hidden')) return;
            p.classList.add('hidden');
            p.classList.remove('as-sheet');
            p.removeAttribute('aria-modal');
            p.innerHTML = '';
            p.style.width = ''; p.style.maxWidth = ''; p.style.bottom = ''; p.style.left = ''; p.style.top = '';
            if (Popover.sheet) backdrop(false);
            const back = Popover.opener;
            Popover.anchor = null; Popover.opener = null; Popover.sheet = false;
            // the keyboard goes back to what opened the menu
            if (back && back.isConnected && (doc.activeElement === doc.body || doc.activeElement === null || p.contains(doc.activeElement))) focusIn(back);
        },
        /**
         * items: [{ label, danger?, cls?, onClick, hint? }] as buttons, { node } for a whole panel, { reactions, active,
         * onPick } for a row of emoji, { heading } for a quiet section title, { sep: true } between rows that stand
         * apart. title heads the menu beside its close button. opts: { width, sheet: false (never a bottom sheet),
         * role: 'dialog' (a panel, not a list of commands), focus: true (the keyboard moves in: it was opened with a
         * key), head: an element that stands in the head in place of the title's words }.
         * v4.0: rows that follow one another stand together as one block (.popover-group), and { sep } starts the next:
         * on a sheet each block is a rounded card of rows, in a hanging menu a fine line parts them. So the row that
         * cannot be taken back stands last and apart. And the head can be the caller's own (a message's menu says who
         * wrote it, when, and how it begins): the title is then what the menu is called to a screen reader only.
         */
        open(anchor, items, title = '', opts = {}) {
            if (!items || !items.some(it => it && !it.sep)) return;
            const p = Popover.node();
            const opener = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : anchor;
            p.innerHTML = '';
            // v4.0: over a dimmed page it is a sheet, and a dialog everything else waits behind: a person who listens to the
            // page was left on the message the sheet had just covered
            const asSheet = opts.sheet !== false && coarse();
            const panel = asSheet || opts.role === 'dialog' || items.some(it => it.node);
            p.setAttribute('role', panel ? 'dialog' : 'menu');
            if (asSheet) p.setAttribute('aria-modal', 'true'); else p.removeAttribute('aria-modal');
            if (title) p.setAttribute('aria-label', title); else p.removeAttribute('aria-label');
            const head = opts.head && opts.head.nodeType === 1 ? opts.head : null;
            p.appendChild(el('div', { class: 'sc-grab', 'aria-hidden': 'true' }));   // (the line a sheet is pulled by; a hanging menu shows none)
            p.appendChild(el('div', { class: 'popover-head' + (head ? ' has-peek' : '') }, [
                head ? el('div', { class: 'popover-peek' }, [head]) : el('span', { class: 'popover-title', title: title || '' }, [title || '']),
                el('button', { class: 'popover-close', type: 'button', 'aria-label': 'Close', title: 'Close', html: icon('x', 'sc-i-s'), onclick: (e) => { e.stopPropagation(); Popover.close(); } })
            ]));
            let block = null;                                 // the rows that stand together
            const rows = () => block || (block = p.appendChild(el('div', { class: 'popover-group', role: 'group' })));
            items.forEach(it => {
                if (!it) return;
                if (it.sep) { block = null; return; }
                if (it.node) { block = null; p.appendChild(it.node); return; }
                if (it.heading) { block = null; p.appendChild(el('div', { class: 'popover-heading', role: 'presentation' }, [it.heading])); return; }
                if (it.reactions) {
                    block = null;
                    const row = el('div', { class: 'popover-reacts', role: 'group', 'aria-label': 'React' });
                    it.reactions.forEach(emoji => {
                        const on = !!(it.active && it.active.includes(emoji));
                        row.appendChild(el('button', {
                            class: 'react-pick' + (on ? ' active' : ''), type: 'button', title: `React ${emoji}`, 'aria-label': `React ${emoji}`, 'aria-pressed': on ? 'true' : 'false',
                            onclick: (e) => { e.stopPropagation(); Popover.close(); it.onPick(emoji); }
                        }, [emoji]));
                    });
                    p.appendChild(row);
                    return;
                }
                const b = el('button', {
                    class: 'popover-item' + (it.danger ? ' danger' : '') + (it.cls ? ' ' + it.cls : ''), type: 'button', ...(panel ? {} : { role: 'menuitem' }),
                    // (a press of Enter or the space bar comes as a click no pointer made)
                    onclick: (e) => { e.stopPropagation(); if (it.keep !== true) Popover.close(); Popover.keyed = e.detail === 0; try { it.onClick(e); } finally { Popover.keyed = false; } }
                }, [it.label]);
                if (it.hint) b.appendChild(el('span', { class: 'popover-hint' }, [it.hint]));
                rows().appendChild(b);
            });
            p.classList.remove('hidden');
            Popover.opener = opener;
            Popover.anchor = anchor;
            const r = anchor.getBoundingClientRect();
            Popover.anchorAt = { x: r.left, y: r.top };
            Popover.width = opts.width || 0;
            Popover.quietUntil = now() + 300;                 // (see quietUntil, above)
            Popover.sheet = asSheet;
            p.classList.toggle('as-sheet', Popover.sheet);
            if (Popover.sheet) {
                // from the bottom of what is visible (the on-screen keyboard may be up: CSS keeps it above the safe area)
                p.style.left = ''; p.style.top = ''; p.style.bottom = ''; p.style.width = ''; p.style.maxWidth = '';
                backdrop(true, () => Popover.close());
                // v4.0: on a phone the sheet rises where the on-screen keyboard is while it is up, and stood behind it. The
                // field that has the keyboard lets go of it. It is not handed back when the sheet closes (the keyboard
                // would come up again by itself): what is done next takes it if it needs it, as Reply does.
                const typing = doc.activeElement;
                if (touch() && typing && /^(INPUT|TEXTAREA)$/.test(typing.tagName) && !p.contains(typing)) { typing.blur(); if (Popover.opener === typing) Popover.opener = null; }
            } else Popover.place();
            // the keyboard moves into the menu when it was opened with the keyboard (a click keeps the page's focus where it
            // was), and into a sheet always
            if (Popover.sheet || opts.focus === true || Popover.keyed || (opener && opener === anchor && doc.activeElement === anchor && anchor.matches(':focus-visible'))) {
                const all = [...p.querySelectorAll('button:not([disabled])')];
                const first = all.find(b => !b.classList.contains('popover-close')) || all[0];
                if (first) focusIn(first);
            }
        },
        isOpen() { const p = $('sc-popover'); return !!p && !p.classList.contains('hidden'); }
    };

    /** The listeners the layer needs from the page: a tap elsewhere, keys, a scroll, a resize. */
    function wire() {
        doc.addEventListener('click', (e) => { if (Popover.isOpen() && !Popover.sheet && !(e.target instanceof Element && e.target.closest('#sc-popover'))) Popover.close(); }, true);
        doc.addEventListener('keydown', (e) => {
            if (!Popover.isOpen()) return;
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
            const p = $('sc-popover');
            if (e.target instanceof Element && e.target.closest('[role="tablist"], input, textarea, select')) return;   // (a panel with keys of its own)
            const stops = [...p.querySelectorAll('button:not([disabled]), a[href]')].filter(b => shown(b) && !b.classList.contains('popover-close'));
            if (!stops.length) return;
            e.preventDefault();
            e.stopPropagation();                              // v4.0: (the thread under the menu has arrow keys of its own: each press moved in both)
            const at = stops.indexOf(doc.activeElement);
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? stops.length - 1 : e.key === 'ArrowDown' ? (at + 1) % stops.length : (at <= 0 ? stops.length - 1 : at - 1);
            stops[next].focus();
        }, true);
        /* v4.0: Tab stays inside whatever is on top: a menu that is a sheet, else the sheet opened last. It is heard on the
         * page, not on the sheet: a keyboard that had fallen to the page (the button that had it went, or was switched
         * off) walked on through the page behind, and the sheet never heard of it. */
        doc.addEventListener('keydown', (e) => {
            if (e.key !== 'Tab' || (Popover.isOpen() && !Popover.sheet)) return;
            const m = Popover.isOpen() ? $('sc-popover') : Modal.any();
            if (!m) return;
            const stops = [...m.querySelectorAll(STOPS)].filter(shown);
            if (!stops.length) return;
            const first = stops[0], last = stops[stops.length - 1], out = !m.contains(doc.activeElement);
            if (e.shiftKey && (out || doc.activeElement === first)) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && (out || doc.activeElement === last)) { e.preventDefault(); first.focus(); }
        }, true);
        // a scroll that moves what the menu hangs from closes it; a scroll inside the menu, or under a bottom sheet, does not
        root.addEventListener('scroll', (e) => {
            if (!Popover.isOpen() || Popover.sheet || (e.target instanceof Element && e.target.closest('#sc-popover'))) return;
            const a = Popover.anchor, at = Popover.anchorAt;
            if (a && at && a.isConnected) {
                const r = a.getBoundingClientRect();
                if (Math.abs(r.left - at.x) < 8 && Math.abs(r.top - at.y) < 8) return;
            }
            // v4.0: not the reader's doing (the menu has only just opened, or the chat scrolled something itself): the menu
            // stays, and goes along with what it hangs from. A reader who tapped a message the moment it was sent had the
            // menu shut in their face: the thread was still settling under it.
            if (now() < Popover.quietUntil) { Popover.place(); return; }
            Popover.close();
        }, true);
        root.addEventListener('resize', () => { if (Popover.isOpen() && !Popover.sheet) Popover.close(); });
        // What still waits on an Undo is done when the page goes: closed, or put away (a phone tells a page it is hidden,
        // and often nothing more before it is gone).
        root.addEventListener('pagehide', flushUndo);
        doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') flushUndo(); });
    }

    /* ---------- sheets ---------- */
    const opened = [];                                        // { id, back }: the latest last
    /**
     * Where the keyboard goes in a sheet: what the sheet marks (data-first), else its first field or button (on a phone a
     * field would raise the on-screen keyboard by itself: the first button). Marked, not focused by the caller a moment
     * later: that took the keyboard back from whoever had gone on to the next field meanwhile.
     */
    const firstStop = (m) => {
        const stops = [...m.querySelectorAll(STOPS)].filter(shown);
        return stops.find(n => n.hasAttribute('data-first')) || (coarse() ? stops.find(n => !/^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName)) : null) || stops[0] || null;
    };
    const Modal = {
        onDismiss: null,
        open(id) {
            const m = $(id);
            if (!m) return;
            listen();                                         // (Tab is heard on the page: see wire)
            Modal.bind(m);
            // (v4.2: over whatever is open already. They stand in the page in an order of their own: one opened from another could land under it)
            if (m.classList.contains('hidden')) { const z = opened.length ? Math.max(...opened.map(o => o.z)) + 1 : 10; m.style.zIndex = z > 10 ? z : ''; opened.push({ id, back: doc.activeElement, z }); }
            m.classList.remove('hidden');
            rehomeNotices();
            // the keyboard moves into the sheet (its first field or button), unless the caller puts it somewhere itself
            setTimeout(() => {
                if (m.classList.contains('hidden') || m.contains(doc.activeElement)) return;
                const first = firstStop(m);
                if (first) focusIn(first);
            }, 40);
        },
        close(id) {
            const m = $(id);
            if (!m) return;
            m.classList.add('hidden');
            rehomeNotices();
            const i = opened.map(o => o.id).lastIndexOf(id);
            if (i < 0) return;
            const [{ back }] = opened.splice(i, 1);
            const under = Modal.any(), can = back && back.isConnected;
            if (!under) { if (can) focusIn(back); return; }
            // v4.0: a sheet is still open under it (it was a question asked over that sheet): the keyboard goes back into
            // that sheet, to the button that asked if it can still have it. It fell to the page, and the next Tab walked there.
            if (can && under.contains(back) && !back.disabled && shown(back)) focusIn(back);
            if (!under.contains(doc.activeElement)) { const first = firstStop(under); if (first) focusIn(first); }
        },
        /** The sheet on top: the one opened last, whatever order they stand in on the page. */
        any() {
            for (let i = opened.length - 1; i >= 0; i--) { const m = $(opened[i].id); if (m && !m.classList.contains('hidden')) return m; }
            return [...$$('.modal-overlay')].reverse().find(m => !m.classList.contains('hidden') && (m.closest('#sc-layer') || m.dataset.sc === '1')) || null;
        },
        /** A sheet's own wiring, once: a tap on the dimmed page around it closes it, it says it is a dialog. (Tab stays inside: see wire.) */
        bind(m) {
            if (m.__scBound) return;
            m.__scBound = true;
            m.dataset.sc = '1';
            if (!m.getAttribute('role')) { m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); }
            const title = m.querySelector('h3, h2');
            if (title && !m.getAttribute('aria-labelledby') && !m.getAttribute('aria-label')) { if (!title.id) title.id = `${m.id}-h`; m.setAttribute('aria-labelledby', title.id); }
            m.addEventListener('click', (e) => {
                if (e.target !== m || m.dataset.stay === '1') return;
                Modal.close(m.id);
                if (Modal.onDismiss) Modal.onDismiss(m.id);
            });
        },
        /** (the skating app's helper has this name: binds every sheet the kit can see) */
        bindOverlays(onDismiss) { if (onDismiss) Modal.onDismiss = onDismiss; layer().querySelectorAll('.modal-overlay').forEach(m => Modal.bind(m)); }
    };

    /* ---------- one question, two answers ---------- */
    let asking = null;
    /**
     * confirm({ title, text, ok: 'Leave', cancel: 'Stay', danger: true }) → Promise<boolean>. Cancel has the keyboard
     * first, so a stray Enter changes nothing; Escape and a tap outside are "no".
     */
    function confirm(q) {
        if (asking) asking(false);
        let m = $('sc-confirm');
        if (!m) {
            // (the answer that does the thing stands first and widest, the way out under it: both under a thumb)
            m = el('div', { id: 'sc-confirm', class: 'modal-overlay sc-sheet sc-confirm hidden', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'sc-confirm-title', 'aria-describedby': 'sc-confirm-text' }, [
                el('div', { class: 'sc-sheet-box sc-confirm-box' }, [
                    el('h3', { id: 'sc-confirm-title' }),
                    el('p', { id: 'sc-confirm-text' }),
                    el('div', { class: 'sc-confirm-row' }, [
                        el('button', { id: 'sc-confirm-ok', type: 'button', class: 'sc-btn sc-btn-wide' }),
                        el('button', { id: 'sc-confirm-cancel', type: 'button', class: 'sc-btn sc-btn-wide' })
                    ])
                ])
            ]);
            layer().appendChild(m);
            m.dataset.stay = '1';                             // (its own handler answers "no")
            Modal.bind(m);
            m.addEventListener('click', (e) => { if (e.target === m && asking) asking(false); });
        }
        $('sc-confirm-title').textContent = q.title || 'Are you sure?';
        $('sc-confirm-text').textContent = q.text || '';
        $('sc-confirm-text').classList.toggle('hidden', !q.text);
        const ok = $('sc-confirm-ok'), no = $('sc-confirm-cancel');
        ok.textContent = q.ok || 'Yes';
        no.textContent = q.cancel || 'Cancel';
        ok.classList.toggle('sc-btn-dfill', q.danger !== false);
        ok.classList.toggle('sc-btn-p', q.danger === false);
        return new Promise((resolve) => {
            asking = (yes) => { asking = null; Modal.close('sc-confirm'); resolve(!!yes); };
            ok.onclick = () => asking && asking(true);
            no.onclick = () => asking && asking(false);
            Modal.open('sc-confirm');
            setTimeout(() => focusIn(no), 50);
        });
    }

    /* ---------- one question, answered in a field ---------- */
    let asked = null;
    /**
     * v4.0: prompt({ title, text, value, label, placeholder, ok: 'Save', cancel, maxlength }) → Promise of what was
     * typed (trimmed), or null for Cancel, Escape and a tap outside. The field has the keyboard, Enter answers, and
     * there is no answering with nothing. In place of the browser's own prompt(), which a page cannot style, which
     * some in-app browsers never show, and which stops the page while it is up.
     */
    function prompt(q) {
        if (asked) asked(null);
        let m = $('sc-prompt');
        if (!m) {
            m = el('div', { id: 'sc-prompt', class: 'modal-overlay sc-sheet sc-confirm hidden', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sc-prompt-title' }, [
                el('div', { class: 'sc-sheet-box sc-confirm-box' }, [
                    el('h3', { id: 'sc-prompt-title' }),
                    el('p', { id: 'sc-prompt-text' }),
                    el('input', { id: 'sc-prompt-input', class: 'sc-input', type: 'text', autocomplete: 'off' }),
                    el('div', { class: 'sc-confirm-row' }, [
                        el('button', { id: 'sc-prompt-ok', type: 'button', class: 'sc-btn sc-btn-p sc-btn-wide' }),
                        el('button', { id: 'sc-prompt-cancel', type: 'button', class: 'sc-btn sc-btn-wide' })
                    ])
                ])
            ]);
            layer().appendChild(m);
            m.dataset.stay = '1';
            Modal.bind(m);
            m.addEventListener('click', (e) => { if (e.target === m && asked) asked(null); });
        }
        const field = $('sc-prompt-input'), ok = $('sc-prompt-ok'), no = $('sc-prompt-cancel');
        $('sc-prompt-title').textContent = q.title || '';
        $('sc-prompt-text').textContent = q.text || '';
        $('sc-prompt-text').classList.toggle('hidden', !q.text);
        field.value = q.value || '';
        field.placeholder = q.placeholder || '';
        field.setAttribute('aria-label', q.label || q.title || '');
        if (q.maxlength) field.maxLength = q.maxlength; else field.removeAttribute('maxlength');
        ok.textContent = q.ok || 'Save';
        no.textContent = q.cancel || 'Cancel';
        const check = () => { ok.disabled = !field.value.trim(); };
        check();
        return new Promise((resolve) => {
            asked = (text) => { asked = null; Modal.close('sc-prompt'); resolve(typeof text === 'string' ? text : null); };
            const answer = () => { if (asked && field.value.trim()) asked(field.value.trim()); };
            field.oninput = check;
            field.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); answer(); } };
            ok.onclick = answer;
            no.onclick = () => asked && asked(null);
            Modal.open('sc-prompt');
            setTimeout(() => { focusIn(field); try { field.select(); } catch { /* nothing to select */ } }, 50);
        });
    }

    /* ---------- a photo, large ----------
     * v4.0: it can be looked at closely. Two fingers pull it larger (six times at most) around the point between
     * them, one finger moves it about once it is larger, a tap or a click steps between whole and close up; the wheel
     * and the + and - keys do the same for a mouse and a keyboard (0: whole again, the arrows move it). Nothing glides:
     * it is where the fingers put it. Save hands the picture to the phone's own share sheet where there is one (that
     * is where "Save image" lives on a phone) and is a plain download elsewhere. */
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    /** A data: picture as a file, for the share sheet (made here: the page's policy lets no fetch() reach a data: address). */
    function fileOf(dataUrl, name) {
        const m = /^data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
        if (!m || typeof root.File !== 'function') return null;
        const bin = root.atob(m[2]), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new root.File([bytes], name, { type: m[1] });
    }
    const viewer = {
        at: { s: 1, x: 0, y: 0 },                             // how the picture stands: how much larger, and moved by how far
        letGo() {},
        /** The picture drawn `s` times larger and moved by x, y from the middle; never so far that it leaves the screen. */
        set(s, x = 0, y = 0) {
            const img = $('sc-viewer-img'), v = $('sc-viewer');
            if (!img || !v) return;
            const stage = img.parentNode;
            s = clamp(s, 1, 6);
            const mx = Math.max(0, (img.offsetWidth * s - stage.clientWidth) / 2), my = Math.max(0, (img.offsetHeight * s - stage.clientHeight) / 2);
            viewer.at = { s, x: s === 1 ? 0 : clamp(x, -mx, mx), y: s === 1 ? 0 : clamp(y, -my, my) };
            img.style.transform = s === 1 ? '' : `translate(${viewer.at.x}px, ${viewer.at.y}px) scale(${s})`;
            v.classList.toggle('zoomed', s > 1);
        },
        /** `s` times larger, with the point (px, py) of the screen staying under the finger that is on it. */
        zoomAt(s, px, py) {
            const img = $('sc-viewer-img');
            if (!img) return;
            const r = img.parentNode.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, a = viewer.at;
            s = clamp(s, 1, 6);
            viewer.set(s, px - cx - (px - cx - a.x) * (s / a.s), py - cy - (py - cy - a.y) * (s / a.s));
        },
        open(src, { alt = 'Photo', name = 'photo' } = {}) {
            if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src || '') && !/^blob:/.test(src || '')) return;
            let v = $('sc-viewer');
            if (!v) {
                v = el('div', { id: 'sc-viewer', class: 'modal-overlay hidden sc-viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo' }, [
                    el('div', { class: 'sc-viewer-bar' }, [
                        el('a', { id: 'sc-viewer-save', class: 'sc-btn', download: 'photo.jpg' }, ['Save']),
                        el('button', { id: 'sc-viewer-close', class: 'sc-btn', type: 'button', 'aria-label': 'Close the photo' }, ['Close'])
                    ]),
                    el('div', { class: 'sc-viewer-stage' }, [el('img', { id: 'sc-viewer-img', alt: '', draggable: 'false' })])
                ]);
                layer().appendChild(v);
                v.dataset.stay = '1';
                Modal.bind(v);
                const stage = v.querySelector('.sc-viewer-stage'), img = $('sc-viewer-img');
                $('sc-viewer-close').onclick = () => viewer.close();
                // Save: the share sheet on a touch device that can take a picture; the link's own download everywhere else
                $('sc-viewer-save').onclick = (e) => {
                    const nav = root.navigator, link = e.currentTarget;
                    if (!touch() || !nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return;
                    let file = null;
                    try { file = fileOf(link.getAttribute('href'), link.getAttribute('download')); if (!file || !nav.canShare({ files: [file] })) return; } catch { return; }
                    e.preventDefault();
                    nav.share({ files: [file] }).catch((err) => { if (err && err.name !== 'AbortError') toast('Could not open the share sheet. Press and hold the photo to save it.', 'error'); });
                };
                // fingers and the mouse on the picture
                const pts = new Map();
                let grip = null, moved = false;
                const hold = () => {                          // what is held now: where the fingers are, and how the picture stood
                    const f = [...pts.values()], a = viewer.at;
                    grip = f.length === 2 ? { two: true, d: Math.hypot(f[0].x - f[1].x, f[0].y - f[1].y) || 1, mx: (f[0].x + f[1].x) / 2, my: (f[0].y + f[1].y) / 2, s: a.s, x: a.x, y: a.y }
                        : f.length === 1 ? { two: false, mx: f[0].x, my: f[0].y, s: a.s, x: a.x, y: a.y } : null;
                };
                stage.addEventListener('pointerdown', (e) => {
                    if (e.pointerType === 'mouse' && e.button !== 0) return;
                    if (!pts.size) moved = false;
                    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
                    hold();
                });
                stage.addEventListener('pointermove', (e) => {
                    if (!pts.has(e.pointerId) || !grip) return;
                    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
                    const f = [...pts.values()];
                    if (grip.two && f.length === 2) {
                        const r = stage.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
                        const d = Math.hypot(f[0].x - f[1].x, f[0].y - f[1].y) || 1, mx = (f[0].x + f[1].x) / 2, my = (f[0].y + f[1].y) / 2;
                        const sNow = clamp(grip.s * d / grip.d, 1, 6);
                        moved = true;
                        viewer.set(sNow, mx - cx - (grip.mx - cx - grip.x) * (sNow / grip.s), my - cy - (grip.my - cy - grip.y) * (sNow / grip.s));
                    } else if (!grip.two && f.length === 1) {
                        const dx = f[0].x - grip.mx, dy = f[0].y - grip.my;
                        if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
                        if (grip.s > 1 && moved) viewer.set(grip.s, grip.x + dx, grip.y + dy);
                    }
                });
                const lift = (e) => { if (!pts.delete(e.pointerId)) return; hold(); if (!pts.size && viewer.at.s < 1.05) viewer.set(1); };
                viewer.letGo = () => { pts.clear(); grip = null; moved = false; };     // (a new photo, or this one put away: no finger is on it)
                stage.addEventListener('pointerup', lift);
                stage.addEventListener('pointercancel', lift);
                stage.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') lift(e); });
                stage.addEventListener('wheel', (e) => { e.preventDefault(); viewer.zoomAt(viewer.at.s * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY); }, { passive: false });
                // a tap or a click: on the picture, whole or close up; beside it, the photo is put away. (Not the lift that ends a drag.)
                v.addEventListener('click', (e) => {
                    if (moved) { moved = false; return; }
                    if (e.target === img) viewer.zoomAt(viewer.at.s > 1 ? 1 : 2.5, e.clientX, e.clientY);
                    else if (e.target === v || e.target === stage) viewer.close();
                });
                // (heard on the page, while the photo is up: a click on the picture leaves the keyboard on nothing)
                doc.addEventListener('keydown', (e) => {
                    if (!viewer.isOpen() || e.ctrlKey || e.metaKey || e.altKey) return;
                    const a = viewer.at, step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
                    if (e.key === '+' || e.key === '=') viewer.set(a.s * 1.5, a.x * 1.5, a.y * 1.5);
                    else if (e.key === '-' || e.key === '_') viewer.set(a.s / 1.5, a.x / 1.5, a.y / 1.5);
                    else if (e.key === '0') viewer.set(1);
                    else if (step && a.s > 1) viewer.set(a.s, a.x + step[0], a.y + step[1]);
                    else return;
                    e.preventDefault();
                });
            }
            const img = $('sc-viewer-img');
            img.src = src; img.alt = alt;
            viewer.letGo();
            viewer.set(1);
            const ext = (/^data:image\/(\w+)/.exec(src) || [])[1] || 'jpg';
            const save = $('sc-viewer-save');
            save.href = src; save.download = `${String(name).replace(/[^\w.-]+/g, '-').slice(0, 40) || 'photo'}.${ext === 'jpeg' ? 'jpg' : ext}`;
            Modal.open('sc-viewer');
            setTimeout(() => focusIn($('sc-viewer-close')), 50);
        },
        close() { const v = $('sc-viewer'); if (v && !v.classList.contains('hidden')) { Modal.close('sc-viewer'); viewer.set(1); $('sc-viewer-img').removeAttribute('src'); } },
        isOpen() { const v = $('sc-viewer'); return !!v && !v.classList.contains('hidden'); }
    };

    /**
     * Escape: the topmost thing the kit has open closes, and nothing else. → true when something did.
     * (The view asks this first, then closes its own search, reply or conversation.)
     */
    function handleEscape() {
        if (Popover.isOpen()) { Popover.close(); return true; }
        if (asking) { asking(false); return true; }
        if (asked) { asked(null); return true; }
        if (viewer.isOpen()) { viewer.close(); return true; }
        const top = Modal.any();
        if (top) { Modal.close(top.id); if (Modal.onDismiss) Modal.onDismiss(top.id); return true; }
        return false;
    }
    const hasOpenLayer = () => Popover.isOpen() || !!asking || !!asked || viewer.isOpen() || !!Modal.any();

    /**
     * A picked or pasted picture made small enough to send: a JPEG of at most 1024 px a side, smaller and coarser if
     * it must be to fit `maxChars` of base64. Drawing it again also leaves behind what a camera wrote into the file
     * (the place, the time, the phone). → Promise of a data: URL; rejects with words a person can read.
     */
    function shrink(file, maxChars = 420000) {
        return new Promise((resolve, reject) => {
            if (!file || !/^image\//.test(file.type || '')) { reject(new Error('That file is not a picture.')); return; }
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                URL.revokeObjectURL(url);
                if (!img.width || !img.height) { reject(new Error('That picture is empty.')); return; }
                for (const [maxSide, q] of [[1024, 0.72], [900, 0.62], [720, 0.55], [600, 0.45], [420, 0.4]]) {
                    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
                    const c = doc.createElement('canvas');
                    c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
                    const x = c.getContext('2d');
                    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);          // (a see-through picture gets paper behind it, not black)
                    x.drawImage(img, 0, 0, c.width, c.height);
                    const dataUrl = c.toDataURL('image/jpeg', q);
                    if (dataUrl.length - dataUrl.indexOf(',') - 1 <= maxChars) { resolve(dataUrl); return; }
                }
                reject(new Error('That picture is too large even after shrinking. Try a crop.'));
            };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a picture this browser can read.')); };
            img.src = url;
        });
    }

    /**
     * One listener per container; the table maps a closest()-selector to a handler, the first match wins.
     * On a phone the page can move between finger-down and the click (a keyboard closing, a list redrawn):
     * what was under the finger when the touch began is what gets the tap.
     * v4.0: own: a selector for what keeps its own ground. A browser takes a finger's press for the nearest button within
     * a finger's width, and what stands beside that button and only listens through this table (a message's bubble) lost
     * taps on itself: a tap on a one-line message sent a reaction, or opened its writer's menu. A finger whose own point
     * lies on such a thing taps that thing. A mouse is taken at its word.
     */
    function delegate(container, table, { own = null } = {}) {
        let down = null;
        container.addEventListener('pointerdown', (e) => {
            down = e.pointerType === 'touch' ? { el: e.target, t: Date.now(), own: false } : null;
            if (!down || !own) return;
            const at = doc.elementFromPoint(e.clientX, e.clientY), mine = at && container.contains(at) ? at.closest(own) : null;
            if (mine && container.contains(mine) && !mine.contains(e.target)) { down.el = at; down.own = true; }
        }, { passive: true });
        container.onclick = (e) => {
            let target = e.target;
            if (down && Date.now() - down.t < 800 && down.el !== target && down.el.isConnected && container.contains(down.el) && (down.own || (!down.el.contains(target) && !target.contains(down.el)))) target = down.el;
            down = null;
            for (const [sel, handler] of table) {
                const hit = target.closest(sel);
                if (hit && container.contains(hit)) return handler(hit, e);
            }
        };
    }

    const api = {
        $, $$, escapeHtml, hueOf, hueDot, shortPk, initials, tintOf, avatar, icon, el, coarse, touch, calm, layer, themeLayer,
        toast, toastsIn, placeNotices: rehomeNotices, undoable, flushUndo, copyText, flash, chips, backdrop, Popover, Modal, confirm, prompt, viewer, handleEscape, hasOpenLayer, delegate, shrink
    };
    NS.kit = api;
    if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
