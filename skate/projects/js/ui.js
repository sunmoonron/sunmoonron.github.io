/**
 * SkateUI — reusable, parameterized DOM + formatting utilities.
 *
 * Consolidates what used to be ~12 near-duplicate blocks in the inline
 * app script: three hand-rolled filter-chip groups, two popover builders,
 * scattered modal open/close calls, repeated escape/clipboard/date code.
 *
 * Everything renders through either `el()` (textContent-safe DOM building
 * for user-generated strings) or template literals passed through
 * `escapeHtml` — no user string ever lands in an inline handler.
 */
window.SkateUI = (() => {
    'use strict';

    const $ = id => document.getElementById(id);
    const $$ = sel => document.querySelectorAll(sel);

    /* ---------- text / formatting ---------- */
    function escapeHtml(s) {
        return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
    function parseLocalDate(str) {
        if (!str) return new Date(9999, 0, 1);
        const m = String(str).match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
        return new Date(str);
    }
    /** Google Maps search for a venue; `town` is the municipality (external
     *  venues sit in Stouffville, Oshawa, Vaughan… — not Toronto). */
    function mapsUrl(location, town = 'Toronto') {
        return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(location + ', ' + town + ', ON');
    }

    /* ---------- identity visuals ---------- */
    /** Deterministic hue per pubkey — tiny colored dot so "Skater" ≠ "Skater". */
    function hueOf(pubkey) {
        if (!pubkey) return 200;
        return parseInt(pubkey.slice(0, 6), 16) % 360;
    }
    function hueDot(pubkey) {
        return `<span class="hue-dot" style="--hue:${hueOf(pubkey)}"></span>`;
    }
    function shortPk(pubkey) { return pubkey ? '#' + pubkey.slice(0, 6) : ''; }

    /* ---------- DOM builder (textContent-safe) ---------- */
    /**
     * el('button', { class:'x', dataset:{pk}, onclick, title }, ['text', node])
     * Strings become text nodes — user content can never inject markup.
     */
    function el(tag, attrs = {}, children = []) {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
            if (v == null) continue;
            if (k === 'class') node.className = v;
            else if (k === 'dataset') Object.assign(node.dataset, v);
            else if (k === 'html') node.innerHTML = v;            // caller-escaped only
            else if (k.startsWith('on')) node[k] = v;
            else node.setAttribute(k, v);
        }
        for (const c of [].concat(children)) {
            if (c == null) continue;
            node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
        }
        return node;
    }

    /* ---------- clipboard (with execCommand fallback) ---------- */
    /* ---------- toasts (moved out of chat-v2 in v3.8: the schedule never needs the chat code) ---------- */
    function toastContainer() {
        let c = document.getElementById('toast-container');
        if (c) return c;
        c = document.createElement('div');
        c.id = 'toast-container';
        c.setAttribute('role', 'status');       // screen readers announce toasts
        c.setAttribute('aria-live', 'polite');
        document.body.appendChild(c);
        return c;
    }
    /* Where notices go (v3.57). They used to come up at the top right, on top of the search box, Filters and List /
       Calendar / Map, and held every tap there for as long as they stayed (2 to 7 seconds): "Filters sometimes does not
       open". Now they stand at the bottom left, beside the blue jay's ride to the top; on the message box in a chat (on
       whatever carries data-toast-floor); above a phone's keyboard; and at the top left over a dialog, whose buttons are
       at the bottom. Looked at again while one is up, since a dialog can open under it. */
    let toastWatch = 0;
    function placeToasts() {
        const c = document.getElementById('toast-container');
        if (!c || !c.childElementCount) { clearInterval(toastWatch); toastWatch = 0; return; }
        c.classList.toggle('over', !!Modal.any());
        const vv = window.visualViewport;
        const keyboard = vv && vv.scale < 1.02 ? innerHeight - vv.height - vv.offsetTop : 0;
        const floors = [...$$('[data-toast-floor]')].map(n => n.getBoundingClientRect()).filter(r => r.height > 0).map(r => innerHeight - r.top);
        c.style.setProperty('--floor', `${Math.max(0, Math.round(Math.max(keyboard, ...floors)))}px`);
    }
    for (const what of ['click', 'keydown']) document.addEventListener(what, () => { if (toastWatch) requestAnimationFrame(placeToasts); }, true);      // a tap or Escape opened or closed a dialog under it
    function toast(message, type = 'info', duration = 4000, onClick = null) {
        const node = document.createElement('div');
        node.className = `toast toast-${type}` + (onClick ? ' toast-click' : '');
        node.innerHTML = `<span></span><button aria-label="Dismiss">✕</button>`;
        node.querySelector('span').textContent = message;
        node.onclick = (e) => { node.remove(); if (onClick && e.target.tagName === 'SPAN') onClick(); };      // a tap anywhere on it puts it away
        const c = toastContainer();
        if (c.childElementCount > 1) c.firstElementChild.remove();       // five rinks starred in a row are not five notices: the last two
        c.appendChild(node);
        placeToasts();
        if (!toastWatch) toastWatch = setInterval(placeToasts, 200);
        setTimeout(() => node.classList.add('show'), 10);
        setTimeout(() => { node.classList.remove('show'); setTimeout(() => node.remove(), 300); }, duration);
    }
    /** "(3) Toronto Skating" while there are unread chat messages. */
    function updateTitle(unread) {
        document.title = unread > 0 ? `(${unread}) Toronto Skating` : 'Toronto Skating';
    }

    function copyText(text, okMsg = 'Copied! 📋') {
        const toast = (m, t) => SkateUI.toast(m, t, t === 'error' ? 4000 : 2000);
        const fallback = () => {
            try {
                const ta = el('textarea');
                ta.value = text;
                ta.style.cssText = 'position:fixed;opacity:0';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                ta.remove();
                ok ? toast(okMsg, 'success') : toast('Could not copy — long-press to copy manually', 'error');
            } catch { toast('Could not copy', 'error'); }
        };
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).then(() => toast(okMsg, 'success')).catch(fallback);
        } else fallback();
    }

    /* ---------- scroll-to + flash highlight ---------- */
    function flash(node) {
        if (!node) return;
        node.scrollIntoView({ block: 'center', behavior: 'smooth' });
        node.classList.add('flash');
        node.addEventListener('animationend', () => node.classList.remove('flash'), { once: true });
    }

    /* ---------- filter-chip groups ----------
       One parameterized builder replaces the three hand-rolled groups
       (program types, chat filters, guide categories). Emits the exact
       markup contract: <button class="filter-chip" data-<attr>="id">. */
    function chips(container, items, { attr, active, onPick, extra }) {
        container.innerHTML = '';
        items.forEach(it => {
            const btn = el('button', {
                class: 'filter-chip' + (it.id === active ? ' active' : ''),
                dataset: { [attr]: it.id },
                ...(it.chipId ? { id: it.chipId } : {})
            });
            btn.append(document.createTextNode(it.label));
            if (it.badgeId) btn.appendChild(el('span', { class: 'chip-badge hidden', id: it.badgeId }));
            if (extra) extra(btn, it);
            container.appendChild(btn);
        });
        container.onclick = e => {
            const chip = e.target.closest('.filter-chip');
            if (!chip) return;
            $$(`#${container.id} .filter-chip`).forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            onPick(chip.dataset[attr]);
        };
    }

    function fillSelect(select, values, labelFn = v => v) {
        values.forEach(v => select.appendChild(el('option', typeof v === 'object' ? { value: v.value } : {}, [labelFn(v)])));
    }

    /* ---------- popover (context menus) ---------- */
    const Popover = {
        close() {
            const p = $('popover');
            p.classList.add('hidden');
            p.innerHTML = '';
            p.style.width = ''; p.style.maxWidth = ''; p.style.bottom = '';
        },
        /** items: [{label, danger?, cls?, onClick}] — built with textContent, never innerHTML.
         *  title: what the menu is about (a session, a person, a room) — it heads the
         *  menu beside the ✕, so the close button is not a lone glyph in space. */
        open(anchor, items, title = '', opts = {}) {
            if (!items.length) return;
            const p = $('popover');
            p.innerHTML = '';
            p.appendChild(el('div', { class: 'popover-head' }, [
                el('span', { class: 'popover-title', title: title || '' }, [title || '']),
                el('button', { class: 'popover-close', type: 'button', 'aria-label': 'Close menu', title: 'Close', onclick: (e) => { e.stopPropagation(); Popover.close(); } }, ['✕'])
            ]));
            items.forEach(it => {
                if (it.node) { p.appendChild(it.node); return; }   // v3.16: a whole panel (the date picker)
                if (it.reactions) {   // v3.8: a row of emoji, each its own button
                    const row = el('div', { class: 'popover-reacts' });
                    it.reactions.forEach(emoji => row.appendChild(el('button', {
                        class: 'react-pick' + (it.active && it.active.includes(emoji) ? ' active' : ''), type: 'button', title: `React ${emoji}`,
                        onclick: (e) => { e.stopPropagation(); Popover.close(); it.onPick(emoji); }
                    }, [emoji])));
                    p.appendChild(row);
                    return;
                }
                p.appendChild(el('button', {
                    class: 'popover-item' + (it.danger ? ' danger' : '') + (it.cls ? ' ' + it.cls : ''),
                    onclick: (e) => { e.stopPropagation(); Popover.close(); it.onClick(); }
                }, [it.label]));
            });
            p.classList.remove('hidden');
            const r = anchor.getBoundingClientRect();
            Popover.anchor = anchor; Popover.anchorAt = { x: r.left, y: r.top };      // v3.28: where what it hangs from stood (see the scroll rule below)
            const pw = Math.min(opts.width || 240, window.innerWidth - 16);
            p.style.width = opts.width ? pw + 'px' : '';
            p.style.maxWidth = opts.width ? pw + 'px' : '';   // the sheet's 240px cap is for menus
            p.style.left = Math.min(Math.max(8, r.left), window.innerWidth - pw - 8) + 'px';
            p.style.top = (r.bottom + 6) + 'px'; p.style.bottom = '';
            const ph = p.offsetHeight;
            if (r.bottom + 6 + ph > window.innerHeight - 8) {
                // above it: v3.51, held by its bottom edge just over what it hangs from, so a panel whose height changes
                // inside (a sticker pack of fewer stickers) grows and shrinks upward and never drifts off its button
                if (r.top - ph - 6 >= 8) { p.style.top = 'auto'; p.style.bottom = (window.innerHeight - r.top + 6) + 'px'; }
                else p.style.top = Math.max(8, r.top - ph - 6) + 'px';
            }
        },
        isOpen() { return !$('popover').classList.contains('hidden'); }
    };
    document.addEventListener('click', e => {
        if (!e.target.closest('#popover')) Popover.close();
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && Popover.isOpen()) Popover.close(); });
    // scrolling the page closes the menu; scrolling inside a long menu must not (v3.9)
    // v3.28: …and only a scroll that moves what the menu hangs from. A scroll is announced a frame or more after it
    // happens, so a pill brought into view from the edge of its sliding row and then tapped had its menu closed by
    // the notice of the scroll that came before the tap. That notice finds the pill where the menu was hung: it stays.
    window.addEventListener('scroll', (e) => {
        if (!Popover.isOpen() || (e.target instanceof Element && e.target.closest('#popover'))) return;
        const a = Popover.anchor, at = Popover.anchorAt;
        if (a && at && a.isConnected) {
            const r = a.getBoundingClientRect();
            if (Math.abs(r.left - at.x) < 8 && Math.abs(r.top - at.y) < 8) return;
        }
        Popover.close();
    }, true);
    window.addEventListener('resize', Popover.close);

    /* ---------- modals ---------- */
    const Modal = {
        open(id) { $(id).classList.remove('hidden'); },
        close(id) { $(id).classList.add('hidden'); },
        any() { return [...$$('.modal-overlay')].find(m => !m.classList.contains('hidden')) || null; },
        /** Click-outside closes any modal except onboarding; onDismiss(id) hook. */
        bindOverlays(onDismiss) {
            $$('.modal-overlay').forEach(m => m.addEventListener('click', e => {
                if (e.target === m && m.id !== 'onboarding-modal') {
                    m.classList.add('hidden');
                    if (onDismiss) onDismiss(m.id);
                }
            }));
        }
    };

    /* ---------- event delegation ----------
       One listener per container; the table maps a closest()-selector to a
       handler. First match wins. Handlers receive (hitElement, event). */
    function delegate(container, table) {
        // v3.9: on phones the page can move between finger-down and the click
        // (a keyboard closing, a list re-rendering): act on the element that
        // was under the finger when the touch began, not on what slid under it.
        let down = null;
        container.addEventListener('pointerdown', e => { down = e.pointerType === 'touch' ? { el: e.target, t: Date.now() } : null; }, { passive: true });
        container.onclick = e => {
            let target = e.target;
            if (down && Date.now() - down.t < 800 && down.el !== target && down.el.isConnected && container.contains(down.el) && !down.el.contains(target) && !target.contains(down.el)) target = down.el;
            down = null;
            for (const [sel, handler] of table) {
                const hit = target.closest(sel);
                if (hit && container.contains(hit)) return handler(hit, e);
            }
        };
    }

    return { $, $$, escapeHtml, parseLocalDate, mapsUrl, hueOf, hueDot, shortPk, el, copyText, flash, chips, fillSelect, Popover, Modal, delegate, toast, updateTitle };
})();

if (typeof module !== 'undefined') module.exports = window.SkateUI;
