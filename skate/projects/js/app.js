/**
 * SkateApp — the application layer, extracted from index.html.
 *
 * Architecture (state-driven):
 *   SkateConfig (data)  →  Render.* (pure-ish DOM generation)  →  Actions.*
 *   (named intents)  →  module APIs (SkateChat / SkateGuides / SkateAPI)
 *
 * - `S` is the single app-state object (filters, paging, UI flags, pending
 *   deep-links, composer reply state). Module state lives in the modules.
 * - Every repeated structure (tabs, chips, options, rooms, categories,
 *   menu labels, routes) renders by iterating SkateConfig — replace that
 *   object with an API payload and the UI follows.
 * - All user content renders via SkateUI.el()/escapeHtml; interactions go
 *   through delegation tables — no user string ever sits in a handler.
 * - Markup contract (classes / ids / data-attributes) is byte-identical
 *   to the previous inline version, so style.css keeps targeting cleanly.
 */
window.SkateApp = (() => {
    'use strict';

    const { $, $$, escapeHtml, parseLocalDate, mapsUrl, hueOf, hueDot, shortPk,
            el, copyText, flash, chips, fillSelect, Popover, Modal, delegate } = SkateUI;
    const CFG = window.SkateConfig;

    /** Persisted type selection → sane shape ({cat: 'all' | [sub…]}). */
    function sanitizeTypes(raw) {
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        const cats = new Set(CFG.programTypes.map(t => t.id)), subs = new Set(CFG.subTypes.map(t => t.id));
        Object.entries(raw).forEach(([cat, sel]) => {
            if (!cats.has(cat)) return;
            if (sel === 'all') out[cat] = 'all';
            else if (Array.isArray(sel)) {
                // v3.47: "Women & girls" is no longer an age group but a side under Who (sanitizeWho picks it up)
                const v = sel.filter(x => subs.has(x) && x !== 'women');
                if (v.length) out[cat] = v; else if (sel.includes('women')) out[cat] = 'all';
            }
        });
        return out;
    }
    /**
     * v3.47.2: Who, per kind of skating: the sides ticked ({cat: ['open', 'women', 'men']}; none saved = every side).
     * A filter saved with only the old "Women & girls" age group ticked, or with v3.47's switch on, comes back as
     * Women & girls alone; one with other ages ticked too keeps every side (that tick used to add sessions, not narrow).
     */
    function sanitizeWho(raw, womenOnly, typesRaw) {
        const out = {}, cats = new Set(CFG.programTypes.map(t => t.id)), sides = ['open', 'women', 'men'];
        if (raw && typeof raw === 'object') Object.entries(raw).forEach(([c, v]) => { if (cats.has(c) && Array.isArray(v)) { const w = sides.filter(x => v.includes(x)); if (w.length) out[c] = w; } });
        if (womenOnly && typeof womenOnly === 'object') Object.entries(womenOnly).forEach(([c, on]) => { if (on === true && cats.has(c) && !out[c]) out[c] = ['women']; });
        if (typesRaw && typeof typesRaw === 'object') Object.entries(typesRaw).forEach(([c, sel]) => { if (Array.isArray(sel) && sel.length === 1 && sel[0] === 'women' && cats.has(c) && !out[c]) out[c] = ['women']; });
        return out;
    }
    /** Persisted hockey kind → null (any kind) or [one kind] (v3.12.3: one at a time; "other" is never a choice). */
    function sanitizeKinds(raw) {
        if (!Array.isArray(raw)) return null;
        const v = [...new Set(raw.filter(x => x !== 'other' && CFG.hockeyKinds.some(k => k.id === x)))];
        return v.length === 1 ? v : null;
    }

    const S = {
        drafts: new Map(), boxFor: null, stickerPack: null,   // v3.49: the sticker pack last opened in the picker (this page load only)
        chatAtBottom: null,  // v3.49.1: is the reader at the bottom of the thread (null: not scrolled yet)
        followNext: false,   // v3.49.1: the next paint goes to the bottom (you just sent something)
        programs: [], filtered: [], limit: 30, paidMatching: 0,
        flow: false,                   // v3.57: "Show all" was tapped: more cards are made as the end of the list comes near (flowMore)
        facts: null,   // v3.7 venue-facts.json (rentals / admission / helmets per rink key)
        lending: null, // v3.11 lending.json (free skates: the City's lending van + other confirmed options)
        search: '', showPast: false, age: null, savedOnly: false,
        chatFind: null,                // the search inside a conversation ({ conv, q, hits, at }): its own key, never S.search
        // v3.2 filters. Persisted: types {cat: 'all' | [subtype…]} ({} = every
        // type), cities ([] = everywhere), paidVisible, rinkScope, sort.
        // Session-only: day, age, savedOnly, showPast, nearRink.
        types: sanitizeTypes(SkateSettings.get('typeSel')),
        who: sanitizeWho(SkateSettings.get('whoSel'), SkateSettings.get('womenOnly'), SkateSettings.get('typeSel')),   // v3.47.2: {cat: [sides ticked]}
        kinds: sanitizeKinds(SkateSettings.get('hockeyKinds')),   // v3.12.2: null = every kind of hockey
        cities: Array.isArray(SkateSettings.get('cities')) ? SkateSettings.get('cities').filter(c => typeof c === 'string') : [],
        day: '',                       // '' | 'today' | 'tomorrow' | 'weekend' | weekday name
        ice: ['indoor', 'outdoor'].includes(SkateSettings.get('ice')) ? SkateSettings.get('ice') : 'all',   // v3.18: indoor arenas, outdoor rinks, or both
        dateFrom: null, dateTo: null,  // v3.16: one day or a range from the date picker (YYYY-MM-DD; not kept between visits)
        barDay: null,                  // v3.16: the day the bar names (the one at the top of the list)
        calRenderedWeek: null,         // to keep the grid's scroll position across the minute re-render
        heartHint: false,              // first card carries the one-time "tap ♡ to save" nudge (Render.programs decides)
        cal2Day: null,                 // Calendar 2.0's selected day (today until tapped)
        cal2By: ['time', 'rink', 'distance'].includes(SkateSettings.get('cal2By')) ? SkateSettings.get('cal2By') : 'time',   // the day planner's grouping: time of day | rink | distance (v3.12)
        radius: CFG.radiusOptions.includes(SkateSettings.get('radius')) ? SkateSettings.get('radius') : null,   // v3.12: only sessions within N km of the reader's spot (null = any distance)
        radiusWanted: null,            // a radius picked before any spot was set: applied once one is
        statusAll: false,              // Data status sheet: every city for one look, whatever the filter says
        cal2ShowEnded: false,          // Calendar 2.0: today's ended sessions unfolded
        paidVisible: !SkateSettings.get('freeOnly'),   // everything shows with its price unless Free only is on
        rinkScope: SkateSettings.get('rinkScope') || 'all',
        sort: SkateSettings.get('sort') || 'time',
        calMode: !!SkateSettings.get('calMode'),
        mapMode: false,                // v3.23: the Map view (List | Calendar | Map); never kept, so a visit that does not want the map loads none of it
        filterGen: 0,                  // counts every pass of the filters: what was worked out for one pass is stale after the next
        calWeekOffset: 0,
        showDropped: false,            // include City sessions toronto.ca no longer lists (hidden by default: toronto.ca is the ground truth)
        moreFilters: false,            // Filters sheet: the collapsed "More options" section
        nearRink: null,                // {key, name} — "Sessions" from the Rinks view
        expandedCats: {},              // Filters sheet: which categories show their age groups
        activeGuideId: null, guideCat: '',
        chatOpen: false, chatFilter: 'all',
        replyTos: [],                  // v3.47: what the reply being written answers ({id, who, what}, up to 5)
        guideReply: null,              // guide comment reply {id, name}
        shareCtx: null,                // {type:'program'|'guide', payload}
        pendingInvite: null,
        pendingGuideOpen: null,
        pendingProgramFocus: null,
        lastRenderedConv: null,        // autofocus + jump-pill reset key
        jumpBase: 0, lastVisibleCount: 0
    };

    const identity = () => SkateChat.getIdentity();
    const baseUrl = () => `${window.location.origin}${window.location.pathname}`;
    const fmtClock = t => SkateSettings.formatClock(t);

    /* ================= Program field helpers ================= */
    const catMemo = new Map();       // title → kind of skating: under 200 titles, asked for 13,000 sessions at every drawing
    const P = {
        activity: p => p.Activity || p['Activity Title'] || '',
        location: p => p.LocationName || p['Location Name'] || '',
        dateStr:  p => p['Start Date Time'] || p['Start Date'] || '',
        time:     p => p['Start Time'] || '',
        endTime:  p => p['End Time'] || '',
        id:       p => SkateFavorites.getId(p),

        /**
         * Stable location key shared with rinks.json:
         * city → String(Location ID); external without a city id →
         * 'ext-<source>' (matches the synthetic rinks.json entries);
         * last resort → normalized name.
         */
        locKey(p) {
            if (p.ExtLocationKey) return p.ExtLocationKey;   // multi-venue sources (per-venue key)
            if (p['Location ID'] != null) return String(p['Location ID']);
            if (p.Source && p.Source !== 'city') return 'ext-' + p.Source;
            return 'name:' + P.location(p).toLowerCase();
        },

        /** Category id from the keyword table ('hockey', 'leisure', …) or 'other'. */
        category(p) {
            const title = P.activity(p);
            let c = catMemo.get(title);
            if (c === undefined) {
                const a = title.toLowerCase(), hit = CFG.activityTags.find(t => t.keywords.some(k => a.includes(k)));
                catMemo.set(title, c = hit ? hit.cls : 'other');
            }
            return c;
        },

        /**
         * Audience sub-type from the title words + age bounds:
         * 'women' | 'older' | 'child' | 'youth' | 'adult' | 'all'. Drives the
         * age-group checkboxes under each category in Filters.
         */
        subType(p) { return P.audience(p) === 'women' ? 'women' : P.ageGroup(p); },
        /**
         * v3.47.2: who a session is for, from its title: 'women' (women, girls, ladies), 'men' (men, boys) or 'open'
         * (everyone; a title that names both is everyone's too).
         */
        audience(p) {
            const a = P.activity(p).toLowerCase();
            const w = /women|girls|ladies|female/.test(a), m = /\bmen\b|\bmens\b|\bboys?\b|\bmale\b/.test(a);
            return w && !m ? 'women' : m && !w ? 'men' : 'open';
        },
        /** v3.47: the age group alone, whoever the session is for: 'older' | 'child' | 'youth' | 'adult' | 'all'. */
        ageGroup(p) {
            const a = ' ' + P.activity(p).toLowerCase() + ' ';
            const min = P.age(p['Age Min']), max = P.age(p['Age Max']);
            if (/older adult|senior|\b5[05]\+|\b6[05]\+/.test(a) || (min != null && min >= 50)) return 'older';
            if (/child|\btot\b|parent|family|\bkids?\b|preschool|under 4/.test(a) || (max != null && max <= 12)) return 'child';
            if (/youth|teen|junior/.test(a) || (min != null && min >= 13 && max != null && max <= 19)) return 'youth';
            if (/adult|\b1[689]\+/.test(a) || (min != null && min >= 16)) return 'adult';
            return 'all';
        },

        /** Municipality label for the Where filter (source-level, else District). */
        city(p) { return CFG.sourceInfo[p.Source || 'city']?.city || p.District || 'Toronto'; },

        /** Type filter: {} = everything; per category 'all' or a list of sub-types. */
        matchesTypes(p, types = S.types, kinds = S.kinds, who = S.who) {
            if (!Object.keys(types).length) return true;
            const cat = P.category(p), sel = types[cat];
            if (!sel) return false;
            // v3.47.2: who it is for (every side, unless some were unticked), then its real age, whoever it is for
            if (who && Array.isArray(who[cat]) && !who[cat].includes(P.audience(p))) return false;
            if (sel !== 'all' && !sel.includes(P.ageGroup(p))) return false;
            // v3.12.2: hockey can also be narrowed by kind, together with the ages
            return !(cat === 'hockey' && Array.isArray(kinds) && kinds.length && !kinds.includes(P.hockeyKind(p)));
        },

        /** v3.12.2: hockey by kind, from the title: 'stickpuck' | 'pickup' | 'other'. */
        hockeyKind(p) {
            const a = P.activity(p).toLowerCase();
            if (/stick\W*(?:and|n)?\W*puck/.test(a)) return 'stickpuck';      // "Stick & Puck", "stick and puck", "stick 'n' puck"
            if (/shinny|pick\W?up|drop\W?in hockey/.test(a)) return 'pickup';
            return 'other';
        },

        /** Config-driven activity badge (first keyword table hit wins). */
        tagFor(p) {
            const a = P.activity(p).toLowerCase();
            const hit = CFG.activityTags.find(t => t.keywords.some(k => a.includes(k)));
            return hit ? `<span class="tag ${hit.cls}">${hit.emoji ? hit.emoji + ' ' : ''}${hit.label}</span>` : '';
        },

        /** Same keyword table → css class for the calendar's color coding. */
        typeCls(p) {
            const a = P.activity(p).toLowerCase();
            const hit = CFG.activityTags.find(t => t.keywords.some(k => a.includes(k)));
            return hit ? hit.cls : null;
        },

        /** "13" → 13, null/"None"/undefined → null. Data is normalized at
         *  fetch time; stay defensive for older cached datasets. */
        age(v) {
            const n = parseInt(v, 10);
            return Number.isFinite(n) ? n : null;
        },

        ageBadge(p) {
            let min = P.age(p['Age Min']), max = P.age(p['Age Max']);
            if (min === 0) min = null;   // "0+" is just everyone
            if (min != null && max != null) return `<span class="age-badge">Ages ${min}–${max}</span>`;
            if (min != null) return `<span class="age-badge">${min >= 18 ? 'Adults' : 'Ages'} ${min}+</span>`;
            if (max != null) return `<span class="age-badge">Up to ${max}</span>`;
            return '<span class="age-badge all-ages">All Ages</span>';
        }
    };

    /* ---------- Official pages ("verify before you go") ----------
       City rows link to the toronto.ca location page — the same live
       schedule the rink staff go by (the Open Data export lags it);
       external venues link to their own site. */
    const TORONTO_LOC_URL = 'https://www.toronto.ca/explore-enjoy/parks-recreation/places-spaces/parks-and-recreation-facilities/location/?id=';
    const httpOnly = u => (/^https?:\/\//i.test(u || '') ? u : null);
    const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, '') || 'the link'; } catch { return 'the link'; } };   // v3.51
    function officialUrl(p) {
        if (!p) return null;
        if (!p.Source || p.Source === 'city') return p['Location ID'] != null ? TORONTO_LOC_URL + encodeURIComponent(p['Location ID']) : null;
        return httpOnly(p.InfoUrl);
    }
    function officialSite(p) { return CFG.sourceInfo[p?.Source || 'city']?.site || 'venue site'; }

    /* ---------- Venue facts (v3.7) ----------
     * What a rink's own website says about skate rentals, admission and
     * helmets, read and verified by the pipeline (every fact carries the
     * sentence it came from). Keyed like rinks.json. Unknown = shown as nothing. */
    function factsFor(key) { return (S.facts && S.facts.venues && S.facts.venues[key]) || null; }
    function factsBits(f) {
        const bits = [];
        const unit = (u) => (u && u !== 'unknown') ? ` ${u}` : '';
        if (f.rentals) {
            // a "price" of 0 is a free day or a condition, never the price of a rental: say rentals exist, not "$0"
            if (f.rentals.available === 'yes') bits.push(`Skate rentals${f.rentals.price > 0 ? ` $${fmtPrice(f.rentals.price)}${unit(f.rentals.unit)}` : ''}`);
            else if (f.rentals.available === 'no') bits.push('No skate rentals');
        }
        if (f.admission) bits.push(f.admission.unit === 'free' ? 'Free skating' : `Skating $${fmtPrice(f.admission.price)}${unit(f.admission.unit)}`);
        if (f.helmets) {
            if (f.helmets.rule === 'required') bits.push('Helmets required');
            else if (f.helmets.rule === 'required under age') bits.push(f.helmets.maxAge != null ? `Helmets required for ages ${f.helmets.maxAge} and under` : 'Helmets required for children');
            else if (f.helmets.rule === 'recommended') bits.push('Helmets recommended');
        }
        return bits;
    }
    /* ---------- Free skates (v3.11) ----------
     * lending.json from the pipeline: the City's Skate Lending Library van
     * (one rink a day, free skates, helmets and skating aids) plus a few other
     * free options read on their own pages. Indexed once per load, so a card,
     * a day heading and a rink row each cost one Map lookup. */
    let lendIx = null;
    function setLending(data) {
        S.lending = data || null;
        lendIx = null;
        if (!data || !data.van) return;
        // only well-formed entries get in: this file is read from the network
        const byDay = new Map(), byRink = new Map();
        const YMD = /^\d{4}-\d{2}-\d{2}$/, HM = /^\d{2}:\d{2}$/;
        const ok = (s) => s && typeof s === 'object' && YMD.test(s.date || '') && HM.test(s.from || '') && HM.test(s.to || '') && typeof s.place === 'string';
        const stops = (Array.isArray(data.van.stops) ? data.van.stops : []).filter(ok).sort((a, b) => (a.date + a.from < b.date + b.from ? -1 : 1));
        for (const s of stops) {
            if (!byDay.has(s.date)) byDay.set(s.date, []);
            byDay.get(s.date).push(s);
            if (s.rink) { if (!byRink.has(s.rink)) byRink.set(s.rink, []); byRink.get(s.rink).push(s); }
        }
        const okAlso = (a) => a && typeof a === 'object' && typeof a.place === 'string' && typeof a.what === 'string' && YMD.test(a.start || '') && YMD.test(a.end || '') &&
            (a.date === undefined || YMD.test(a.date)) && (a.days === undefined || (Array.isArray(a.days) && a.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6))) &&
            (a.from === undefined || (HM.test(a.from) && HM.test(a.to || '')));
        lendIx = { stops, byDay, byRink, also: (Array.isArray(data.also) ? data.also : []).filter(okAlso) };
    }
    /** "4–8 PM", "10 AM–4 PM", or "16:00–20:00" on a 24-hour clock. */
    function lendHours(from, to) {
        if (SkateSettings.get('timeFormat') === '24h') return `${from}–${to}`;
        const part = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return { n: `${h % 12 === 0 ? 12 : h % 12}${m ? ':' + String(m).padStart(2, '0') : ''}`, half: h >= 12 ? 'PM' : 'AM' }; };
        const a = part(from), b = part(to);
        return a.half === b.half ? `${a.n}–${b.n} ${b.half}` : `${a.n} ${a.half}–${b.n} ${b.half}`;
    }
    const lendWeekday = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
    const lendDate = (day) => parseLocalDate(day).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
    const lendShort = (day) => parseLocalDate(day).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
    /** Is one of the "also free" entries on, that day? */
    function lendAlsoOn(a, day) {
        if (day < a.start || day > a.end) return false;
        if (a.rink && rinkShut(a.rink)) return false;   // v3.12: Harbourfront's free Saturdays wait for Harbourfront to open
        if (a.date) return a.date === day;
        return !a.days || a.days.includes(lendWeekday(day));
    }
    /** Free skates during THIS session at ITS rink, or null. */
    function lendFor(p) {
        if (!lendIx) return null;
        const key = P.locKey(p), day = P.dateStr(p).slice(0, 10), st = p['Start Time'] || '', en = p['End Time'] || '';
        const during = (from, to) => !st || !en || !from || !to || (from < en && st < to);
        const stop = (lendIx.byDay.get(day) || []).find(s => s.rink === key && during(s.from, s.to));
        if (stop) return { text: `Free skates ${lendHours(stop.from, stop.to)}`, title: `The City's Skate Lending Library van is at this rink ${lendHours(stop.from, stop.to)}: free skates, helmets and skating aids. No reservation.` };
        const also = lendIx.also.find(a => a.rink === key && lendAlsoOn(a, day) && during(a.from, a.to));
        return also ? { text: 'Free skates', title: `${also.what}.` } : null;
    }
    /** Everything free on a given day, van first: [{ place, hours }]. */
    function lendOn(day) {
        if (!lendIx) return [];
        const out = (lendIx.byDay.get(day) || []).map(s => ({ place: s.place, hours: lendHours(s.from, s.to) }));
        for (const a of lendIx.also) if (a.days && lendAlsoOn(a, day)) out.push({ place: a.place, hours: a.from && a.to ? lendHours(a.from, a.to) : '' });
        for (const a of lendIx.also) if (a.date && lendAlsoOn(a, day)) out.push({ place: a.place, hours: a.from && a.to ? lendHours(a.from, a.to) : '' });
        return out;
    }
    /** For a rink's row: its next lending visit, as words. */
    function lendNextAt(key, today = SkateTime.todayKey()) {
        if (!lendIx) return null;
        const next = (lendIx.byRink.get(key) || []).find(s => s.date >= today);
        if (next) return `Free skates ${next.date === today ? 'today' : lendDate(next.date)}, ${lendHours(next.from, next.to)}`;
        const also = lendIx.also.find(a => a.rink === key && a.end >= today && !a.date);
        return also && !rinkShut(key) ? 'Free skates to borrow' : null;   // v3.12: not while the rink itself is shut
    }

    function factsTitle(f, field) {
        let host = ''; try { host = new URL(f.url).hostname.replace(/^www\./, ''); } catch { /* no url */ }
        const when = f.checkedAt ? new Date(f.checkedAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : '';
        const q = f[field] && f[field].quote ? `\n“${f[field].quote}”` : '';
        return `${factsBits(f).join(' · ')}\nFrom ${host || 'the venue site'}${when ? `, checked ${when}` : ''}.${q}`;
    }
    /** Same, for a rinks.json entry (map popups / locator). */
    function officialUrlForRink(r) {
        if (!r) return null;
        if (r.source === 'city' && /^\d+$/.test(String(r.locationid))) return TORONTO_LOC_URL + r.locationid;
        return httpOnly(r.website);
    }

    /** 7.5 → "7.50", 5 → "5", null → "?" — prices read like a price tag. */
    function fmtPrice(n) { return n == null ? '?' : Number(n).toFixed(2).replace(/\.00$/, ''); }
    /** v3.15.3: a paid session's price as people read it: "$5.90", "$0–22.73" when it depends on who you are
     *  (U of T: free for members, a day pass for anyone else), or "Paid" when the venue does not publish one. */
    function priceLabel(p) {
        if (p.Price == null || !Number.isFinite(Number(p.Price))) return 'Paid';
        const min = p.PriceMin != null && Number.isFinite(Number(p.PriceMin)) && Number(p.PriceMin) < Number(p.Price) ? `${fmtPrice(p.PriceMin)}–` : '';
        return `$${min}${fmtPrice(p.Price)}`;
    }

    /** "Ages 13–18" / "Adults 19+" / "Up to 12" / "All ages" as plain text. */
    function ageText(p) {
        let min = P.age(p['Age Min']), max = P.age(p['Age Max']);
        if (min === 0) min = null;
        if (min != null && max != null) return `Ages ${min}–${max}`;
        if (min != null) return `${min >= 18 ? 'Adults' : 'Ages'} ${min}+`;
        if (max != null) return `Up to ${max}`;
        return 'All ages';
    }

    function programText(p) {
        const date = P.dateStr(p) ? parseLocalDate(P.dateStr(p)).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' }) : '';
        const off = officialUrl(p);
        const city = P.city(p);
        return `${P.activity(p)}\n${P.location(p)}${city !== 'Toronto' ? ', ' + city : ''}\n${date}${P.time(p) ? ' at ' + fmtClock(P.time(p)) : ''}` +
            (p.Paid ? `\nPaid${p.Price != null ? ', ' + priceLabel(p) : ''}` : (p.PriceNote ? `\n${p.PriceNote}` : '')) +
            (off ? `\nVerify: ${off}` : '') +
            `\n\n${baseUrl()}#p=${P.id(p)}`;
    }

    /* ---------- Add to calendar (opens the calendar app) ----------
       One event description shared by every target: Google / Outlook get
       a deep link that opens their app or site with the fields filled;
       Apple and everything else take an .ics. Times are converted from
       Toronto wall-clock to UTC so any device lands on the right hour. */
    function calEvent(p) {
        const st = SkateTime.status(p);
        if (!st.startEpoch) return null;
        const addr = [p.Address, p.PostalCode].filter(Boolean).join(', ');
        const town = p.Source && p.Source !== 'city' && p.District ? p.District : 'Toronto';
        const off = officialUrl(p), doubt = SkateAlerts.forProgram(p);
        const details = [
            `${P.activity(p)} · ${ageText(p)}`,
            addr ? `${P.location(p)}, ${addr}` : P.location(p),
            p.Paid ? `Paid session${p.Price != null ? ` · ${priceLabel(p)}` : ''}${p.RegistrationUrl ? ` · ${p.RegistrationUrl === p.InfoUrl ? 'Details' : 'Register'}: ${p.RegistrationUrl}` : ''}` : (p.PriceNote || 'Free drop-in'),
            doubt && doubt.own ? `${doubt.lead}: ${doubt.text}` : p.Unverified ? 'Unverified schedule (read from the venue site). Confirm with the venue.' : '',
            off ? `Verify on ${officialSite(p)}: ${off}` : '',
            `Toronto Skating: ${baseUrl()}#p=${P.id(p)}`
        ].filter(Boolean).join('\n');
        return {
            title: `${P.activity(p)} at ${P.location(p)}`,
            start: st.startEpoch, end: st.endEpoch,
            date: P.dateStr(p).slice(0, 10), startTime: P.time(p), endTime: P.endTime(p),
            location: `${P.location(p)}${addr ? ', ' + addr : ''}, ${town}, ON`,
            details, uid: P.id(p)
        };
    }
    const utcStamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

    function googleCalUrl(ev) {
        const q = new URLSearchParams({ action: 'TEMPLATE', text: ev.title, dates: `${utcStamp(ev.start)}/${utcStamp(ev.end)}`, details: ev.details, location: ev.location, ctz: 'America/Toronto' });
        return `https://calendar.google.com/calendar/render?${q}`;
    }
    function outlookCalUrl(ev) {
        const q = new URLSearchParams({ rru: 'addevent', subject: ev.title, startdt: new Date(ev.start).toISOString(), enddt: new Date(ev.end).toISOString(), body: ev.details, location: ev.location });
        return `https://outlook.live.com/calendar/0/action/compose?${q}`;
    }
    // VTIMEZONE for America/Toronto so Calendar apps show the wall-clock time,
    // not a "(GMT)" conversion. Wall-clock DTSTART/DTEND come straight from the
    // program's date + time strings; only DTSTAMP is UTC.
    const VTIMEZONE = [
        'BEGIN:VTIMEZONE', 'TZID:America/Toronto',
        'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'TZNAME:EST', 'END:STANDARD',
        'BEGIN:DAYLIGHT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'TZNAME:EDT', 'END:DAYLIGHT',
        'END:VTIMEZONE'
    ];
    const localStamp = (dateKey, hhmm) => `${dateKey.replace(/-/g, '')}T${String(hhmm || '00:00').replace(':', '').padStart(4, '0')}00`;
    function icsText(ev) {
        const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
        const endDate = ev.endTime && ev.endTime <= ev.startTime ? SkateTime.addDays(ev.date, 1) : ev.date;   // crosses midnight
        return [
            'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Toronto Skating//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
            ...VTIMEZONE,
            'BEGIN:VEVENT',
            `UID:${ev.uid}@toronto-skating`,
            `DTSTAMP:${utcStamp(Date.now())}`,
            `DTSTART;TZID=America/Toronto:${localStamp(ev.date, ev.startTime)}`,
            `DTEND;TZID=America/Toronto:${ev.endTime ? localStamp(endDate, ev.endTime) : localStamp(ev.date, ev.startTime)}`,
            `SUMMARY:${esc(ev.title)}`,
            `LOCATION:${esc(ev.location)}`,
            `DESCRIPTION:${esc(ev.details)}`,
            `URL:${baseUrl()}#p=${ev.uid}`,
            'END:VEVENT', 'END:VCALENDAR'
        ].join('\r\n');
    }
    const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = () => /Android/i.test(navigator.userAgent);
    const isApple = () => isIOS() || (/Macintosh/.test(navigator.userAgent) && !isAndroid());

    /** The home server pre-builds one .ics per session under the favourites id (dell-nix skate-data). */
    function icsUrl(p) {
        const base = SkateAPI.icsBase ? SkateAPI.icsBase() : null;
        return base ? `${base}/${P.id(p)}.ics` : null;
    }

    /** A readable file name: "Leisure Skate - Malvern Recreation Centre - Sep 15.ics". */
    function icsFileName(p) {
        const day = P.dateStr(p) ? parseLocalDate(P.dateStr(p)).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : '';
        return `${P.activity(p)} - ${P.location(p)}${day ? ' - ' + day : ''}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) + '.ics';
    }
    function saveBlob(blob, name) {
        const a = el('a', { href: URL.createObjectURL(blob), download: name });
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }

    const isStandalone = () => window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);

    /**
     * The .ics path, without new tabs where the platform allows it:
     *  - iPhone/iPad in Safari: navigate this tab to the https file; Safari
     *    shows the "Add All" preview and Done brings the page back.
     *  - The home-screen app: any file outside the app would open Safari, so
     *    hand the file to the share sheet instead (Calendar, Files, Mail…);
     *    if the share sheet is unavailable, fall back to opening Safari.
     *  - Everything else: fetch the file and save it, no tab at all.
     * data: and blob: pages are refused as top-level pages on iOS, which is
     * why the home server builds real https files.
     */
    async function openIcs(p) {
        const url = icsUrl(p);
        if (isIOS()) {
            if (isStandalone()) {
                try {
                    const blob = url ? await (await fetch(url, { cache: 'no-store' })).blob() : new Blob([icsText(calEvent(p))], { type: 'text/calendar' });
                    const file = new File([blob], icsFileName(p), { type: 'text/calendar' });
                    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: `${P.activity(p)} at ${P.location(p)}` }); return; }
                } catch (e) { if (e && e.name === 'AbortError') return; /* sheet dismissed */ }
                if (url) { window.open(url, '_blank', 'noopener'); return; }
                return downloadIcs(p);
            }
            if (url) { window.location.assign(url); return; }
            return downloadIcs(p);
        }
        if (url) {
            try {
                const r = await fetch(url, { cache: 'no-store' });
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                saveBlob(await r.blob(), icsFileName(p));
                SkateUI.toast('Calendar file saved. Open it to add the session.', 'success', 2500);
                return;
            } catch (e) { /* home server unreachable: build the file here */ }
        }
        downloadIcs(p);
    }

    function downloadIcs(p) {
        const ev = calEvent(p);
        if (!ev) return SkateUI.toast('This session has no date to add', 'error');
        const blob = new Blob([icsText(ev)], { type: 'text/calendar;charset=utf-8' });
        if (isIOS()) {
            const url = URL.createObjectURL(blob);
            window.open(url, '_blank');
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            return;
        }
        saveBlob(blob, icsFileName(p));
        SkateUI.toast('Calendar file saved. Open it to add the session.', 'success', 2500);
    }
    function openCalendarLink(p, kind) {
        const ev = calEvent(p);
        if (!ev) return SkateUI.toast('This session has no date to add', 'error');
        window.open(kind === 'outlook' ? outlookCalUrl(ev) : googleCalUrl(ev), '_blank', 'noopener');
    }

    /* ================= Render pipeline ================= */
    const Render = {};

    /** Generate every previously-hardcoded repeated structure from config. */
    Render.bootstrap = function () {
        // View tabs (rebuilt whenever section visibility changes)
        Render.tabs();
        $('view-tabs').onclick = e => {
            const t = e.target.closest('.view-tab');
            if (t) Actions.switchView(t.dataset.view);
        };

        // v3.17.3: no dot for an unseen release: the update banner already says when a new version arrives


        // Chat filter chips (muted chip starts hidden, like before)
        chips($('chat-filters'), CFG.chatFilters, {
            attr: 'cf', active: 'all',
            onPick: id => { S.chatFilter = id; if (chatBooted) Render.conversations(SkateChat.getState()); },
            extra: (btn, it) => { if (it.dynamic) btn.classList.add('hidden'); }
        });

        // Guide category chips + write-form select
        const cats = CFG.guideCategories;
        const catItems = [{ id: '', label: 'All' }, ...Object.entries(cats).map(([k, c]) => ({ id: k, label: `${c.emoji} ${c.name}` }))];
        chips($('guide-cat-filters'), catItems, {
            attr: 'cat', active: '',
            onPick: id => { S.guideCat = id; Render.guides(); }
        });
        fillSelect($('guide-cat-input'), Object.entries(cats).map(([k, c]) => ({ value: k, label: `${c.emoji} ${c.name}` })), v => v.label);

        // Settings segments
        const seg = (host, items, attr) => {
            host.innerHTML = '';
            items.forEach(it => host.appendChild(el('button', { dataset: { [attr]: it.id } }, [it.seg || it.label])));
        };
        seg($('settings-timefmt'), CFG.timeFormats, 'fmt');
        seg($('settings-chattext'), CFG.chatTextSizes, 'ctext');   // v3.48
        seg($('settings-theme'), CFG.themes, 'theme');
        seg($('settings-sections'), CFG.sectionToggles, 'vis');
        seg($('settings-privacy'), CFG.privacyToggles, 'priv');

        Render.pills();
    };

    Render.switchView = function (view) {
        $$('.view-tab').forEach(t => t.classList.toggle('active', t.dataset.view === view));
        $$('.view-panel').forEach(p => p.classList.remove('active'));
        $(view + '-panel').classList.add('active');
        mapChrome();          // Guides and Chats keep the page header whatever the schedule was showing
    };

    /* ---------- Section visibility (Settings → Sections) ---------- */
    const viewVisible = v => !v.visKey || SkateSettings.get(v.visKey) !== false;

    /** All tabs are always in the DOM (their badge elements are referenced
     *  elsewhere) — hidden sections just get the .hidden class. */
    Render.tabs = function () {
        const tabs = $('view-tabs');
        const current = document.querySelector('.view-panel.active')?.id.replace('-panel', '') || 'programs';
        tabs.innerHTML = '';
        CFG.views.forEach(v => {
            const btn = el('button', {
                class: 'view-tab' + (v.id === current ? ' active' : '') + (viewVisible(v) ? '' : ' hidden'),
                dataset: { view: v.id }
            }, [v.label + (v.badgeId ? ' ' : '')]);
            if (v.badgeId) btn.appendChild(el('span', { class: 'badge hidden', id: v.badgeId }, ['0']));
            tabs.appendChild(btn);
        });
    };

    /* ---------- Rink scope (personalization) ---------- */
    /** Upcoming sessions at a location split by Paid, ignoring sessions the
     *  City's live schedule dropped — so a paid-only rink (Markham, Canlan)
     *  can say "12 paid" instead of a misleading "0 sessions". */
    // v3.10.2: every rink's count from ONE pass over the schedule, kept for the minute.
    // It used to be one full pass per rink row, so each keystroke in the rink search
    // walked the schedule up to 80 times (the lag while typing).
    let rinkCountCache = { stamp: '', map: new Map() };
    function rinkCounts(nowMs = Date.now()) {
        const stamp = `${S.programs.length}|${Math.floor(nowMs / 60000)}|${SkateAlerts.liveCheckedAt || ''}`;
        if (rinkCountCache.stamp === stamp) return rinkCountCache.map;
        const map = new Map();
        S.programs.forEach(p => {
            if (SkateTime.status(p, nowMs).phase === 'ended' || SkateAlerts.isDropped(p)) return;
            const k = P.locKey(p);
            let e = map.get(k);
            if (!e) map.set(k, e = { free: 0, paid: 0 });
            if (p.Paid) e.paid++; else e.free++;
        });
        rinkCountCache = { stamp, map };
        return map;
    }
    const NO_SESSIONS = Object.freeze({ free: 0, paid: 0 });
    function upcomingSplit(key, nowMs = Date.now()) {
        return rinkCounts(nowMs).get(key) || NO_SESSIONS;
    }
    /**
     * v3.23: the Map view counts with the filters. For each rink, the sessions the list would show
     * there: the kinds, the age, the day or dates, saved only, ended or not. What picks a PLACE is
     * left out (the search text, "only this rink", my rinks, the distance, the cities): the map
     * decides which rinks show by itself, and a rink must not read "none" because another one was picked.
     * One pass over the schedule per pass of the filters.
     */
    let matchCache = { gen: -1, map: new Map() };
    function matchCounts() {
        if (matchCache.gen === S.filterGen) return matchCache.map;
        const c = filterChecks({ place: false });
        const map = new Map();
        S.programs.forEach(p => {
            if (!c.rest(p) || !c.type(p)) return;
            const k = P.locKey(p);
            let e = map.get(k);
            if (!e) map.set(k, e = { free: 0, paid: 0 });
            if (p.Paid) e.paid++; else e.free++;
        });
        matchCache = { gen: S.filterGen, map };
        return map;
    }
    const matchSplit = (key) => matchCounts().get(key) || NO_SESSIONS;
    /**
     * v3.27: one answer per rink to "is there an alert?", and the same answer everywhere (its row beside
     * the map, its dot, its popup). It is what the LIST shows: the sessions that match the filters at that
     * rink, on the first day that has any. Every one of them likely cancelled → 'closed'; any warning or
     * cancellation among them → 'warn'. A rink with nothing listed falls back to the notices in force
     * there today. → { level: 'closed'|'warn', label, day, n, closed } or null.
     */
    let rinkAlertCache = { gen: -1, map: new Map() };
    function rinkAlertMap() {
        if (rinkAlertCache.gen === S.filterGen) return rinkAlertCache.map;
        const c = filterChecks({ place: false });
        const first = new Map();     // rink → the sessions of its first day
        S.programs.forEach(p => {
            if (!c.rest(p) || !c.type(p) || (p.Paid && !S.paidVisible)) return;
            const k = P.locKey(p), day = P.dateStr(p).slice(0, 10);
            const e = first.get(k);
            if (!e || day < e.day) first.set(k, { day, list: [p] });
            else if (day === e.day) e.list.push(p);
        });
        const map = new Map();
        first.forEach((e, k) => {
            let closed = 0, warn = 0, words = '';
            e.list.forEach(p => {
                const v = SkateAlerts.forProgram(p);
                if (!v || v.level === 'note') return;
                if (v.level === 'closed') closed++; else { warn++; if (!words) words = SkateAlerts.label(v); }
            });
            const n = e.list.length;
            map.set(k, !(closed || warn) ? null : {
                level: closed === n ? 'closed' : 'warn', day: e.day, n, closed,
                label: closed === n ? 'Likely cancelled' : closed ? `${closed} of ${n} likely cancelled` : words
            });
        });
        rinkAlertCache = { gen: S.filterGen, map };
        return map;
    }
    function rinkAlert(key) {
        const map = rinkAlertMap();
        if (map.has(key)) return map.get(key);
        const notices = SkateAlerts.forLocation(key);          // nothing listed there: what the City has posted for today
        return notices.length ? { level: 'warn', day: SkateTime.todayKey(), n: 0, closed: 0, label: 'Rink alert', said: notices.map(a => a.Reason).filter(Boolean).join(', ') } : null;
    }
    /** "today", "tomorrow" or "on Dec 3": the day an alert state is about. */
    const alertDay = (ymd) => { const t = SkateTime.todayKey(); return ymd === t ? 'today' : ymd === SkateTime.addDays(t, 1) ? 'tomorrow' : `on ${mdLabel(ymd)}`; };
    /** How many sessions the list would show at this rink right now (paid ones only when Paid is on). */
    const matchShown = (key) => { const m = matchSplit(key); return S.paidVisible ? m.free + m.paid : m.free; };

    /* ---------- Other names of a rink (v3.12) ----------
     * rinks.json carries `aka`: "College Park" is also the Barbara Ann Scott Ice
     * Trail. Both find the rink in either search box; the first one is shown
     * beside the name. One lowercase string per rink, built once per rink list. */
    let akaSrc = null;
    const akaCache = new Map();
    function akaOf(key) {
        if (akaSrc !== SkateGeo.rinks) { akaSrc = SkateGeo.rinks; akaCache.clear(); }
        let hit = akaCache.get(key);
        if (hit === undefined) {
            const r = SkateGeo.rinkByLocation(key);
            const list = r && Array.isArray(r.aka) ? r.aka.filter(x => typeof x === 'string' && x.trim()) : [];
            hit = { first: list[0] || '', hay: list.join(' | ').toLowerCase() };
            akaCache.set(key, hit);
        }
        return hit;
    }
    /** "Opens Dec 12" / "Not open yet" / "Closed for the season" for a seasonal rink that is not open, else ''. */
    function seasonWord(r, today = SkateTime.todayKey()) {
        const s = r && r.seasonal;
        if (!s || typeof s !== 'object' || s.state === 'ok' || s.state === 'failed') return '';
        if (s.state === 'pending') return (/^\d{4}-\d{2}-\d{2}$/.test(s.from || '') && s.from > today) ? `Opens ${parseLocalDate(s.from).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}` : 'Not open yet';
        if (s.state === 'closed') return 'Closed for the season';
        if (s.state === 'shut') return 'Closed right now';
        if (s.state === 'dormant') return 'Out of season';
        return '';
    }
    /** A rink that has a season and is not open right now (free-skate lines for it stay hidden). */
    const rinkShut = (key) => !!seasonWord(SkateGeo.rinkByLocation(key));

    /* ---------- Active filters as removable pills ---------- */
    const SUB_LABEL = id => (CFG.subTypes.find(x => x.id === id) || {}).label || id;
    const CAT_LABEL = id => (CFG.programTypes.find(x => x.id === id) || {}).label || id;
    const DAY_LABEL = d => d === 'today' ? 'Today' : d === 'tomorrow' ? 'Tomorrow' : d === 'weekend' ? 'Weekend' : (d || '').slice(0, 3);

    /** Everything currently narrowing the list, in pill form (key → label). */
    function activeFilterPills() {
        const pills = [];
        Object.entries(S.types).forEach(([cat, sel]) => {
            if (OTHER_GROUP.includes(cat)) return;   // folded into the one Other pill below
            const parts = [];
            if (cat === 'hockey' && Array.isArray(S.kinds) && S.kinds.length) parts.push(S.kinds.length === 1 ? KIND_OF(S.kinds[0]).short : `${KIND_OF(S.kinds[0]).short} +${S.kinds.length - 1}`);
            if (sel !== 'all') parts.push(sel.length === 1 ? SUB_LABEL(sel[0]) : `${SUB_LABEL(sel[0])} +${sel.length - 1}`);
            if (whoNarrowed(cat)) { const w = whoOf(cat); parts.unshift(w.length === 1 ? AUD_OF(w[0]).short : `${AUD_OF(w[0]).short} +${w.length - 1}`); }   // v3.47.2: some sides unticked
            pills.push({ key: `type:${cat}`, label: `${CAT_LABEL(cat)}${parts.length ? ': ' + parts.join(', ') : ''}`, ages: subsPresentFor(cat).length > 1 || audsPresent(cat).length > 1 || (cat === 'hockey' && kindsPresent().length > 1) });
        });
        const present = otherMembersAll();
        const onMembers = present.filter(c => S.types[c]);
        if (onMembers.length) {
            const partial = onMembers.length < present.length;
            const label = !partial ? 'Other' : onMembers.length <= 2 ? `Other: ${onMembers.map(CAT_LABEL).join(', ')}` : `Other: ${onMembers.length} of ${present.length}`;
            pills.push({ key: `type:${OTHER_KEY}`, label, ages: present.length > 1 });
        }
        if (S.day) pills.push({ key: 'day', label: DAY_LABEL(S.day) });
        if (S.dateFrom) pills.push({ key: 'dates', label: rangeLabel(S.dateFrom, S.dateTo) });
        if (S.age !== null) pills.push({ key: 'age', label: `${S.age} years old` });
        if (S.savedOnly) pills.push({ key: 'saved', label: 'Saved only' });
        if (S.nearRink) pills.push({ key: 'near', label: `Only ${S.nearRink.name}` });
        if (S.showPast) pills.push({ key: 'past', label: 'Ended shown' });
        if (S.showDropped) pills.push({ key: 'dropped', label: 'Dropped shown' });
        if (S.sort === 'near') pills.push({ key: 'sort', label: 'Nearest first' });
        if (S.radius && SkateGeo.getUserLocation()) pills.push({ key: 'radius', label: `Within ${S.radius} km`, menu: 'radius' });
        return pills;
    }

    // v3.16: the colours of the kinds folded into Other (as on the cards), warm to cool
    const OTHER_HUES = { speed: '#a68b52', other: '#b98a52', ringette: '#b35f9a', adapted: '#8a6cb8' };   // v3.17: the softer kind colours
    /** Other's pill: a blend of the kinds it holds right now (one kind = its colour alone). */
    function paintOther(b) {
        const on = Object.keys(OTHER_HUES).filter(c => S.types[c]);
        const cols = (on.length ? on : Object.keys(OTHER_HUES)).map(c => OTHER_HUES[c]);
        const stops = (f) => (cols.length === 1 ? [cols[0], cols[0]] : cols).map(f).join(', ');
        b.style.setProperty('--mix-bg', `linear-gradient(100deg, ${stops(c => `color-mix(in srgb, ${c} var(--tint), var(--bg-white))`)})`);
        b.style.setProperty('--mix-line', `linear-gradient(100deg, ${stops(c => c)})`);
    }

    /** "Toronto" / "Toronto + 2" / "All cities" for the standing city pill. */
    function cityPillLabel() {
        if (!S.cities.length) return 'All cities';
        const [first, ...rest] = S.cities;
        return rest.length ? `${first} + ${rest.length}` : first;
    }

    /* ---------- v3.38: a notice for a stretch of time (CFG.notices), said by the blue jay ----------
     * For planned downtime of the server at home (first: a power cut in its building, 2026-12-14). The schedule stays
     * up from the copies kept with the site; chat and DMs do not, and closure checks may run behind. Nothing is added
     * to the screen: the jay says the words for the hour (before, during, after), and "Today's notice" in its menu
     * says them again.
     * v3.39: it holds them up for NOTICE_HOLD seconds (a scroll or a stray tap no longer drops them: see bird.js say),
     * and says them on every visit while they apply, not once on a device: the first telling was gone at the first
     * scroll, and an installed copy that shares its storage with the browser never said it at all.
     */
    const NOTICE_HOLD = 20;
    function noticeNow(now = Date.now()) {
        for (const n of CFG.notices || []) {
            const at = (k) => Date.parse(n[k]);
            if (!(now >= at('from') && now < at('until'))) continue;
            const phase = now < at('start') ? 'before' : now < at('end') ? 'during' : 'after';
            // v3.41: the words, or [words, a last sentence the jay says in bold]
            const [text, strong] = Array.isArray(n[phase]) ? n[phase] : [n[phase], ''];
            if (text) return { key: `${n.id}:${phase}`, text, strong: strong || '' };
        }
        return null;
    }
    let noticeSaid = '', noticeTimer = 0, noticeArmed = false;      // said: the words already said since this page was opened
    const noticeDue = () => { const n = noticeNow(); return n && n.key !== noticeSaid ? n : null; };
    /** Have the jay say it, `delay` ms from now, unless the visitor is in the middle of something: then a little later. */
    function noticeSoon(delay) {
        clearTimeout(noticeTimer);
        noticeArmed = false;
        if (!noticeDue()) return;
        noticeArmed = true;
        noticeTimer = setTimeout(() => {
            noticeArmed = false;
            const n = noticeDue();
            if (!n || !window.SkateBird || typeof SkateBird.say !== 'function') return;
            if (Modal.any() || SkateTour.running || SkateBird.pointing || !SkateBird.atHome || document.visibilityState !== 'visible') { noticeSoon(4000); return; }
            noticeSaid = n.key;
            SkateBird.say(n.text, { hold: NOTICE_HOLD, strong: n.strong });
        }, delay);
    }
    /** The schedule is being scrolled: a telling that is waiting its turn waits until the scrolling stops. */
    function noticeWait() { if (noticeArmed) noticeSoon(2500); }

    /** v3.28: on a phone the pills are one row that slides sideways; a fade on the right edge says there are more that way. */
    function pillsEdge() {
        const w = $('active-filters');
        if (w) w.classList.toggle('more', w.scrollWidth - w.clientWidth - w.scrollLeft > 6);
    }

    Render.pills = function () {
        const wrap = $('active-filters');
        wrap.innerHTML = '';
        // v3.28: My rinks leads the pills and is there before any rink is starred (it was third, and only once you had one,
        // so nobody found it). A standing toggle, not a removable pill: regulars flip it daily. Empty, it shows how to add one.
        const mine = (SkateSettings.get('myRinks') || []).length;
        const mineOn = S.rinkScope === 'mine' && mine > 0;
        wrap.appendChild(el('button', {
            class: 'pill toggle' + (mineOn ? ' active' : '') + (mine ? '' : ' none'), dataset: { pill: 'mine' }, 'aria-pressed': mineOn ? 'true' : 'false',
            title: !mine ? 'Star the rinks you go to. Tap to see how.' : mineOn ? 'Showing only your rinks. Tap for every rink.' : 'Tap to show only your rinks'
        }, [`${mineOn ? '★' : '☆'} My rinks${mine ? ` (${mine})` : ''}`]));
        // Standing city picker: always there. Tap = choose cities, x = every city.
        const cityPill = el('button', {
            class: 'pill city' + (S.cities.length ? ' on' : ''), dataset: { pill: 'cities' },
            title: S.cities.length ? 'Tap to change cities. The x shows every city.' : 'Tap to choose cities'
        }, [el('span', { class: 'pill-label' }, [cityPillLabel()]), el('span', { class: 'pill-caret', 'aria-hidden': 'true' }, ['▾'])]);
        if (S.cities.length) cityPill.appendChild(el('span', { class: 'pill-x', role: 'button', 'aria-label': 'Show every city', title: 'Show every city' }, ['✕']));
        wrap.appendChild(cityPill);
        // v3.19: indoor or outdoor is always in view beside the city (it decides most of the list): tap = choose, x = both
        const icePill = el('button', {
            class: 'pill ice' + (S.ice !== 'all' ? ` on ${S.ice}` : ''), dataset: { pill: 'ice' },
            title: S.ice !== 'all' ? 'Tap to change. The x shows indoor and outdoor.' : 'Tap to choose indoor or outdoor ice'
        }, [el('span', { class: 'pill-label' }, [S.ice === 'indoor' ? 'Indoor' : S.ice === 'outdoor' ? 'Outdoor' : 'Indoor + Outdoor']), el('span', { class: 'pill-caret', 'aria-hidden': 'true' }, ['▾'])]);
        if (S.ice !== 'all') icePill.appendChild(el('span', { class: 'pill-x', role: 'button', 'aria-label': 'Show indoor and outdoor', title: 'Show indoor and outdoor' }, ['✕']));
        wrap.appendChild(icePill);
        const pills = activeFilterPills();
        pills.forEach(pl => {
            // v3.16: a kind's pill wears its colour from the cards; Other blends the kinds it holds
            const kind = pl.key.startsWith('type:') ? pl.key.slice(5) : '';
            const kindCls = kind ? ` type k-${kind === OTHER_KEY ? 'mix' : kind}` : '';
            if (pl.ages) {
                // type pill: tap = choose age groups, x = drop the type
                const b = el('button', { class: 'pill' + kindCls, dataset: { pill: pl.key }, title: 'Tap to choose age groups. The x removes this type.' }, [
                    el('span', { class: 'pill-label' }, [pl.label]),
                    el('span', { class: 'pill-caret', 'aria-hidden': 'true' }, ['▾']),
                    el('span', { class: 'pill-x', role: 'button', 'aria-label': `Remove ${pl.label}`, title: 'Remove this type' }, ['✕'])
                ]);
                if (kind === OTHER_KEY) paintOther(b);
                wrap.appendChild(b);
                return;
            }
            if (pl.menu === 'radius') {
                // v3.12: tap = pick another distance, x = any distance
                wrap.appendChild(el('button', { class: 'pill radius', dataset: { pill: pl.key }, title: 'Tap to change the distance. The x shows every distance.' }, [
                    el('span', { class: 'pill-label' }, [pl.label]),
                    el('span', { class: 'pill-caret', 'aria-hidden': 'true' }, ['▾']),
                    el('span', { class: 'pill-x', role: 'button', 'aria-label': 'Any distance', title: 'Any distance' }, ['✕'])
                ]));
                return;
            }
            const plain = el('button', { class: 'pill' + (pl.key === 'near' ? ' rink' : '') + kindCls, dataset: { pill: pl.key }, title: 'Remove this filter' }, [
                pl.label, el('span', { class: 'pill-x', 'aria-hidden': 'true' }, ['✕'])
            ]);
            if (kind === OTHER_KEY) paintOther(plain);
            wrap.appendChild(plain);
        });
        // v3.29: "Within N km" stands beside the city it narrows (both say where). It was the last pill of all, off the
        // edge of a phone's one row, so a distance in force could not be seen without sliding the row.
        const radiusPill = wrap.querySelector('.pill.radius');
        if (radiusPill) cityPill.after(radiusPill);
        const n = pills.length + (S.rinkScope === 'mine' && mine ? 1 : 0) + (S.cities.length ? 1 : 0) + (S.ice !== 'all' ? 1 : 0);
        $('filters-count').textContent = String(n);
        $('filters-count').classList.toggle('hidden', !n);
        $('btn-filters').classList.toggle('active', !!n);
        // v3.23: List | Calendar | Map. The map sits on top of whichever of the other two was showing.
        const onList = !S.mapMode && !S.calMode, onCal = !S.mapMode && S.calMode;
        $('btn-list').classList.toggle('active', onList);
        $('btn-list').setAttribute('aria-pressed', onList ? 'true' : 'false');
        $('btn-cal').classList.toggle('active', onCal);
        $('btn-cal').setAttribute('aria-pressed', onCal ? 'true' : 'false');
        $('btn-rinks').classList.toggle('active', S.mapMode);
        $('btn-rinks').setAttribute('aria-pressed', S.mapMode ? 'true' : 'false');
        // v3.12: which calendar the button opens, as a colour. v3.28: with a calendar on, all four are tabs under the switch.
        const ct = calType();
        $('view-seg').dataset.cal = ct;
        $('btn-cal').title = `Calendar: ${(CFG.calTypes.find(t => t.id === ct) || {}).label || 'week grid'}`;
        const tabs = $('cal-tabs');
        tabs.classList.toggle('hidden', !onCal);
        const tabSig = onCal ? ct : '';
        if (tabs.dataset.sig !== tabSig) {
            tabs.dataset.sig = tabSig;
            tabs.innerHTML = onCal ? CFG.calTypes.map(t => `<button type="button" class="cal-tab cal-tab-${t.id}${t.id === ct ? ' active' : ''}" data-cal-type="${t.id}" aria-pressed="${t.id === ct ? 'true' : 'false'}" title="${escapeHtml(t.label)}">${escapeHtml(t.short || t.label)}</button>`).join('') : '';
        }
        pillsEdge();
        $('btn-free').setAttribute('aria-checked', S.paidVisible ? 'false' : 'true');
        $('btn-free').title = S.paidVisible ? 'Showing everything with prices. Tap for free sessions only.' : 'Showing free sessions only. Tap to show paid ones too.';
    };

    /* ---------- Filters sheet ---------- */
    /** Counts by category / sub-type / city over the dataset (dropped City sessions excluded unless shown). */
    /**
     * The Filters sheet's numbers (v3.14: they follow your other filters). The kinds and their
     * ages count what they would show with your cities, Free only, the day, the search, your
     * rinks, the distance and your age as they are now; the cities count with your kinds and
     * the rest. `paid` is how many paid sessions Free only hides. Cached per filter state.
     */
    let facetMemo = null;
    const facetKey = () => [S.programs.length, S.programs.length ? S.programs[0]._id : '', JSON.stringify(S.types), JSON.stringify(S.kinds), S.cities.join(','),
        S.day, S.dateFrom, S.dateTo, S.ice, S.age, S.savedOnly ? SkateFavorites.count() : '', S.rinkScope, (SkateSettings.get('myRinks') || []).join(','), S.nearRink ? S.nearRink.key : '',
        S.radius, (SkateGeo.getUserLocation() || {}).ts, S.search, S.showPast, S.showDropped, S.paidVisible, SkateAlerts.checkedAt, Math.floor(Date.now() / 60000)].join('\u0001');
    function filterFacets() {
        const key = facetKey();
        if (facetMemo && facetMemo.key === key) return facetMemo.f;
        const c = filterChecks();
        const cats = {}, cities = {};
        let paid = 0;
        for (const p of S.programs) {
            if (!c.rest(p)) continue;
            const t = c.type(p), ci = c.city(p), pv = c.paid(p);
            if (ci && pv) {
                const k = P.category(p), ag = P.ageGroup(p), au = P.audience(p);
                const f = (cats[k] ||= { n: 0, subs: {} });
                f.n++;
                f.subs[ag] = (f.subs[ag] || 0) + 1;
                // v3.47.2: each side (Who) on its own, so every number can follow the sides ticked
                const fa = ((f.aud ||= {})[au] ||= { n: 0, subs: {} });
                fa.n++;
                fa.subs[ag] = (fa.subs[ag] || 0) + 1;
                if (k === 'hockey') {
                    const kd = P.hockeyKind(p);
                    (f.kinds ||= {})[kd] = (f.kinds[kd] || 0) + 1;
                    (fa.kinds ||= {})[kd] = (fa.kinds[kd] || 0) + 1;
                    const by = ((fa.subsBy ||= {})[kd] ||= {});           // the ages inside each kind
                    by[ag] = (by[ag] || 0) + 1;
                }
            }
            else if (ci && !pv) {                                    // v3.15.1: what Free only is hiding, per kind
                const k = P.category(p), f = (cats[k] ||= { n: 0, subs: {} });
                f.paidHidden = (f.paidHidden || 0) + 1;
                if (k === 'hockey') { const kd = P.hockeyKind(p); (f.kindsPaid ||= {})[kd] = (f.kindsPaid[kd] || 0) + 1; }
            }
            if (t && pv) { const city = P.city(p); cities[city] = (cities[city] || 0) + 1; }
            if (t && ci && p.Paid) paid++;
        }
        const f = { cats, cities, paid };
        facetMemo = { key, f };
        return f;
    }
    /** Cities as offered: those with sessions under your other filters, and any already picked. */
    /* v3.15: what the data holds at all, whatever the filters. Every city and every kind of skating in
       it is always offered (at 0 when your other filters leave nothing there): hiding them made
       Richmond Hill, Mississauga and the rest vanish from the city list whenever Free only was on. */
    let inDataMemo = null;
    const inData = () => {
        if (!inDataMemo || inDataMemo.of !== S.programs) {
            const cities = new Set(), cats = new Set(), ages = new Map(), kindAges = new Map(), auds = new Map();
            const add = (m, k, v) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
            S.programs.forEach(p => {
                const c = P.category(p), ag = P.ageGroup(p), au = P.audience(p);
                cities.add(P.city(p)); cats.add(c); add(auds, c, au);
                add(ages, `${c}|${au}`, ag);                                  // v3.47.2: the ages each side of a kind has
                if (c === 'hockey') add(kindAges, `${P.hockeyKind(p)}|${au}`, ag);
            });
            inDataMemo = { of: S.programs, cities, cats, ages, kindAges, auds };
        }
        return inDataMemo;
    };
    /** Cities as offered: every city in the data (and any picked), each with what your other filters leave there. */
    const citiesShown = (f) => { const o = {}; [...inData().cities, ...S.cities].forEach(c => { o[c] = f.cities[c] || 0; }); return o; };
    const cityKeys = (cities) => Object.keys(cities).sort((a, b) => {
        const ia = CFG.cityOrder.indexOf(a), ib = CFG.cityOrder.indexOf(b);
        return ((ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)) || a.localeCompare(b);
    });
    /** The age groups a kind of skating has in the data at all (v3.15.2: not only those left after your other filters). */
    const subsPresentFor = (cat) => { const d = inData(), all = new Set(); AUD.forEach(a => (d.ages.get(`${cat}|${a.id}`) || []).forEach(x => all.add(x))); return CFG.subTypes.map(x => x.id).filter(id => id !== 'women' && all.has(id)); };
    /* v3.47.2: Who, per kind of skating: open to all, women & girls only, men & boys only. Ticks like the kinds of
       hockey: every side the data has is offered and on with the kind; untick one to hide its sessions; the ages
       count the sides ticked, each session under its real age, whoever it is for. */
    const AUD = [{ id: 'open', label: 'Open to all', short: 'Open' }, { id: 'women', label: 'Women & girls only', short: 'Women & girls' }, { id: 'men', label: 'Men & boys only', short: 'Men & boys' }];
    const AUD_OF = (id) => AUD.find(a => a.id === id) || AUD[0];
    const audsPresent = (cat) => AUD.map(a => a.id).filter(id => (inData().auds.get(cat) || new Set()).has(id));
    const whoNarrowed = (cat) => Array.isArray(S.who?.[cat]);
    const whoOf = (cat) => (whoNarrowed(cat) ? S.who[cat] : audsPresent(cat));
    /** Counts over the sides ticked: one side (of the hockey kind picked, if one is), one kind, every age group. */
    const whoCount = (cat, f, a) => { const fa = f.aud?.[a], kd = cat === 'hockey' ? kindNow() : ''; return fa ? (kd ? ((fa.kinds || {})[kd] || 0) : fa.n) : 0; };
    const kindCount = (cat, f, kd) => whoOf(cat).reduce((n, a) => n + ((f.aud?.[a]?.kinds || {})[kd] || 0), 0);
    const everyCount = (cat, f) => whoOf(cat).reduce((n, a) => n + whoCount(cat, f, a), 0);
    /* v3.12.2: the kinds of hockey in this dataset, in their set order */
    const KIND_OF = (id) => CFG.hockeyKinds.find(k => k.id === id) || { id, label: id, short: id };
    /* v3.15: the kinds of hockey in the data at all, whatever the other filters: both are always offered
       under Hockey (with Toronto alone, Stick & puck reads 0; hiding it made the choice vanish). */
    let kindsMemo = null;
    const kindsPresent = () => {
        if (!kindsMemo || kindsMemo.of !== S.programs) {
            const seen = new Set();
            for (const p of S.programs) { if (P.category(p) === 'hockey') { seen.add(P.hockeyKind(p)); if (seen.has('pickup') && seen.has('stickpuck')) break; } }
            kindsMemo = { of: S.programs, list: CFG.hockeyKinds.map(k => k.id).filter(id => id !== 'other' && seen.has(id)) };
        }
        return kindsMemo.list;
    };
    /** The one hockey kind picked, or '' for any (v3.12.3). */
    const kindNow = () => (S.types.hockey && Array.isArray(S.kinds) && S.kinds.length === 1 ? S.kinds[0] : '');
    /** A category's age counts: for hockey with one kind ticked, the ages inside that kind. */
    const ageCounts = (cat, facet) => {
        const out = {}, kd = cat === 'hockey' ? kindNow() : '';   // v3.47.2: summed over the sides ticked (Who)
        whoOf(cat).forEach(a => { const fa = facet.aud?.[a]; Object.entries((fa && (kd ? (fa.subsBy || {})[kd] : fa.subs)) || {}).forEach(([ag, n]) => { out[ag] = (out[ag] || 0) + n; }); });
        return out;
    };
    /** The age groups worth offering: those with sessions (in the kind picked), and any already picked. */
    const agesShown = (cat, facet) => {
        // v3.15.2: every age group the kind has in the data (for hockey with one kind ticked, that kind's),
        // whatever your other filters leave: Figure's Adult group vanished whenever Toronto or Free only left none.
        // Only a group the kind never has is not offered; one already picked always is.
        const d = inData(), kd = cat === 'hockey' ? kindNow() : '', known = new Set();   // v3.47.2: the ages of the sides ticked (Who)
        whoOf(cat).forEach(a => ((kd ? d.kindAges.get(`${kd}|${a}`) : d.ages.get(`${cat}|${a}`)) || []).forEach(x => known.add(x)));
        const sel = S.types[cat];
        return CFG.subTypes.filter(x => x.id !== 'women' && (known.has(x.id) || (Array.isArray(sel) && sel.includes(x.id))));
    };
    const subMenuTitle = (cat) => {
        const w = whoNarrowed(cat) ? whoOf(cat) : null;           // v3.47.1: one side left: the title says whose ages these are
        if (w && w.length === 1) return `${CAT_LABEL(cat)}: ${AUD_OF(w[0]).label.toLowerCase()}`;
        return cat === 'hockey' && kindsPresent().length > 1 ? 'Hockey: kind and age' : CAT_LABEL(cat) + ': age groups';
    };

    // The everyday kinds sit first; everything else is one "Other" group
    // (its members stay separate categories in S.types, the group is just
    // how the sheet and the pill present them).
    const MAIN_TYPES = ['leisure', 'figure', 'hockey'];
    const OTHER_GROUP = ['other', 'adapted', 'ringette', 'speed'];
    const OTHER_KEY = '__other';
    const otherMembersPresent = () => { const f = filterFacets().cats; return OTHER_GROUP.filter(c => f[c]); };
    /* v3.14: the Other kinds in the data at all, whatever the other filters. Turning Other on or off
       moves all of them, so a city picked later never finds half of Other switched off. */
    let otherAllMemo = null;
    const otherMembersAll = () => {
        if (!otherAllMemo || otherAllMemo.of !== S.programs) { const seen = new Set(S.programs.map(p => P.category(p))); otherAllMemo = { of: S.programs, list: OTHER_GROUP.filter(c => seen.has(c)) }; }
        return otherAllMemo.list;
    };

    Render.filters = function () {
        const f = filterFacets();
        const body = $('filters-body');
        body.innerHTML = '';
        const section = (title) => { const sec = el('div', { class: 'fsec' }); if (title) sec.appendChild(el('h4', {}, [title])); body.appendChild(sec); return sec; };
        const check = (label, on, dataset, cls = '') => {
            const input = el('input', { type: 'checkbox', dataset });
            input.checked = !!on;
            return el('label', { class: 'fcheck' + cls }, [input, el('span', { class: 'fcheck-label' }, [label])]);
        };
        const count = (n) => el('span', { class: 'fcount' }, [String(n)]);
        const chip = (label, on, dataset) => el('button', { class: 'fchip' + (on ? ' active' : ''), dataset, 'aria-pressed': on ? 'true' : 'false' }, Array.isArray(label) ? label : [label]);
        const foldBtn = (key, open, label) => el('button', { class: 'ftoggle' + (open ? ' open' : ''), dataset: { expand: key }, 'aria-expanded': open ? 'true' : 'false' }, [label, el('span', { class: 'caret', 'aria-hidden': 'true' }, ['▾'])]);

        /** A label that says what Free only hides there ("Stick & puck +4 paid"), so a 0 is not a mystery (v3.15.1). */
        const withPaid = (text, m) => (!S.paidVisible && m ? el('span', {}, [text, el('span', { class: 'fpaid' }, [`+${m} paid`])]) : text);
        /** One category row (+ its age groups) appended to `host`. */
        const typeRow = (cat, host) => {
            const facet = f.cats[cat.id] || (S.types[cat.id] || inData().cats.has(cat.id) ? { n: 0, subs: {} } : null);   // v3.15: always offered, 0 if nothing is left
            if (!facet) return;                                     // nothing of it under your other filters (v3.14: picked ones stay, at 0)
            const sel = S.types[cat.id];
            const subsPresent = agesShown(cat.id, facet);
            const ageN = ageCounts(cat.id, facet);
            const kindsHere = cat.id === 'hockey' ? CFG.hockeyKinds.filter(k => kindsPresent().includes(k.id)) : [];
            const hasKinds = kindsHere.length > 1, hasAges = subsPresent.length > 1;
            const audsHere = audsPresent(cat.id), hasWho = audsHere.length > 1;   // v3.47.2: Who (open to all, women & girls, men & boys)
            const hasSubs = hasAges || hasKinds || hasWho;
            const what = hasKinds ? (hasAges ? 'Kind & ages' : 'Kind') : hasWho ? (hasAges ? 'Who & ages' : 'Who') : 'Ages';
            const pick = S.expandedCats[cat.id];   // undefined = auto, true/false = the reader's last tap
            const narrowed = !!sel && (sel !== 'all' || (hasKinds && Array.isArray(S.kinds)) || whoNarrowed(cat.id));
            const open = hasSubs && (pick === true || (pick !== false && narrowed));
            const row = el('div', { class: `fcat type-${cat.id}` + (sel ? ' on' : '') });
            row.appendChild(check(withPaid(cat.label, facet.paidHidden), !!sel, { type: cat.id }, ' cat'));
            row.appendChild(count(facet.n));
            if (hasSubs) row.appendChild(el('button', { class: 'fexpand' + (open ? ' open' : ''), dataset: { expand: cat.id }, title: open ? `Hide the ${what.toLowerCase()}` : `Choose ${what.toLowerCase()}`, 'aria-expanded': open ? 'true' : 'false' }, [what + ' ', el('span', { class: 'caret', 'aria-hidden': 'true' }, ['▾'])]));
            else row.appendChild(el('span', { class: 'fexpand-spacer', 'aria-hidden': 'true' }));   // keeps the counts in one column
            host.appendChild(row);
            if (hasSubs) {
                // v3.47.1/2: with a side unticked, the ages are of the sides left, and the sheet says so (their heading, the rule)
                const wSel = !!sel && whoNarrowed(cat.id) ? whoOf(cat.id) : null;
                const whoNote = !wSel ? '' : wSel.length === 1 ? ` · ${AUD_OF(wSel[0]).label.toLowerCase()}` : ` · ${wSel.map(a => AUD_OF(a).short.toLowerCase()).join(' + ')}`;
                const ageHead = `${cat.id === 'hockey' && kindNow() ? `Ages in ${KIND_OF(kindNow()).label.toLowerCase()}` : 'Ages'}${whoNote}`;
                const subs = el('div', { class: 'fsubs' + (open ? '' : ' hidden') + (wSel ? ' who-on' : '') });
                if (hasKinds) {
                    // v3.14: ticks like everything else. Hockey on ticks both; untick one to hide its sessions.
                    subs.appendChild(el('div', { class: 'fsubs-head' }, ['Kind']));
                    kindsHere.forEach(k => {
                        const c = check(withPaid(k.label, (facet.kindsPaid || {})[k.id]), !!sel && (!Array.isArray(S.kinds) || S.kinds.includes(k.id)), { kind: k.id });
                        c.appendChild(count(kindCount(cat.id, facet, k.id)));      // v3.47.2: of the sides ticked
                        subs.appendChild(c);
                    });
                }
                if (hasWho) {
                    // v3.47.2: who it is for, ticks like Kind: every side on with the kind; untick one to hide its sessions
                    subs.appendChild(el('div', { class: 'fsubs-head' }, ['Who']));
                    audsHere.forEach(a => {
                        const c = check(AUD_OF(a).label, !!sel && whoOf(cat.id).includes(a), { who: a, whoCat: cat.id });
                        c.appendChild(count(whoCount(cat.id, facet, a)));
                        subs.appendChild(c);
                    });
                }
                if (hasAges && (hasKinds || hasWho)) subs.appendChild(el('div', { class: 'fsubs-head' + (wSel ? ' who' : '') }, [ageHead]));
                if (hasAges) subsPresent.forEach(x => {
                    const on = sel === 'all' || (Array.isArray(sel) && sel.includes(x.id));
                    const c = check(x.label, !!sel && on, { type: cat.id, sub: x.id });
                    c.appendChild(count(ageN[x.id] || 0));
                    subs.appendChild(c);
                });
                host.appendChild(subs);
            }
        };

        // WHAT: leisure, figure, hockey, then Other (one row that groups the rest)
        const t = section('What kind of skating');
        CFG.programTypes.filter(c => MAIN_TYPES.includes(c.id)).forEach(c => typeRow(c, t));
        const members = CFG.programTypes.filter(c => OTHER_GROUP.includes(c.id) && (f.cats[c.id] || S.types[c.id] || inData().cats.has(c.id)));
        if (members.length) {
            const onMembers = members.filter(c => S.types[c.id]);
            const anyOn = onMembers.length > 0, allOn = onMembers.length === members.length;
            const pickO = S.expandedCats[OTHER_KEY];
            const open = pickO === true || (pickO !== false && anyOn && !allOn);
            const row = el('div', { class: `fcat type-other group` + (anyOn ? ' on' : '') });
            const box = check('Other', anyOn, { type: OTHER_KEY }, ' cat');
            box.querySelector('input').indeterminate = anyOn && !allOn;
            box.title = members.map(c => c.label).join(', ');
            row.appendChild(box);
            row.appendChild(count(members.reduce((n, c) => n + (f.cats[c.id] ? f.cats[c.id].n : 0), 0)));
            row.appendChild(el('button', { class: 'fexpand' + (open ? ' open' : ''), dataset: { expand: OTHER_KEY }, title: open ? 'Hide the kinds' : 'Choose kinds', 'aria-expanded': open ? 'true' : 'false' }, ['Kinds ', el('span', { class: 'caret', 'aria-hidden': 'true' }, ['▾'])]));
            t.appendChild(row);
            const subs = el('div', { class: 'fsubs' + (open ? '' : ' hidden') });
            members.forEach(c => { const cb = check(c.label, !!S.types[c.id], { type: c.id }); cb.appendChild(count(f.cats[c.id] ? f.cats[c.id].n : 0)); subs.appendChild(cb); });
            t.appendChild(subs);
        }

        // YOUR AGE: visible, not folded — the most-asked question after "when"
        const ageSec = section('Your age');
        const ageInput = el('input', { type: 'number', min: '0', max: '120', id: 'f-age', placeholder: 'Any age', inputmode: 'numeric', 'aria-label': 'Your age in years', title: 'Keeps only the sessions a person of this age can join' });
        if (S.age !== null) ageInput.value = S.age;
        ageSec.appendChild(el('div', { class: 'fage-row' }, [
            el('label', { class: 'fage-box', for: 'f-age' }, [ageInput, el('span', { class: 'fage-unit', 'aria-hidden': 'true' }, ['years old'])]),
            ...(S.age !== null ? [el('button', { class: 'flink', dataset: { clearAge: '1' } }, ['Any age'])] : [])
        ]));

        // v3.19: indoor or outdoor, how far, and the order: sections of their own up here (they were three rows
        // at the foot of Where, under the long list of cities), each a single line of equal choices
        const iceRow = el('div', { class: 'fchips fone fice' });
        [['all', 'Both'], ['indoor', 'Indoor'], ['outdoor', 'Outdoor']].forEach(([id, label]) => iceRow.appendChild(chip(label, S.ice === id, { ice: id })));
        section('Indoor or outdoor').appendChild(iceRow);
        const hasSpot = !!SkateGeo.getUserLocation();
        const far = el('div', { class: 'fchips fone fradius' });
        far.appendChild(chip('Any', !S.radius || !hasSpot, { radius: '' }));
        CFG.radiusOptions.forEach(km => far.appendChild(chip(`${km} km`, hasSpot && S.radius === km, { radius: String(km) })));
        section('Distance from you').appendChild(far);
        const ordSec = section('Order');
        const ord = el('div', { class: 'fchips fone forder' });
        CFG.sortOptions.forEach(x => ord.appendChild(chip(x.label, S.sort === x.id, { sort: x.id })));
        ordSec.appendChild(ord);
        if (S.sort === 'near' && !hasSpot) ordSec.appendChild(el('p', { class: 'settings-hint' }, ['Nearest needs your location. Set it under Rinks and map.']));

        // WHEN
        const w = section('When');
        const days = el('div', { class: 'fchips' });
        [['', 'Any day'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['weekend', 'Weekend'], ...CFG.days.map(d => [d, d.slice(0, 3)])]
            .forEach(([id, label]) => days.appendChild(chip(label, S.day === id && !(id === '' && S.dateFrom), { day: id })));
        if (S.dateFrom) days.appendChild(chip(`${rangeLabel(S.dateFrom, S.dateTo)} ✕`, true, { dates: 'clear' }));   // v3.16: from the bar's date picker
        w.appendChild(days);

        // WHERE
        const where = section('Where');
        const cityRow = el('div', { class: 'fchips' });
        cityRow.appendChild(chip('All cities', !S.cities.length, { city: '' }));
        const shownCities = citiesShown(f);
        cityKeys(shownCities).forEach(c => cityRow.appendChild(chip(`${c} · ${shownCities[c]}`, S.cities.includes(c), { city: c })));
        where.appendChild(cityRow);
        const mine = (SkateSettings.get('myRinks') || []).length;
        const mineRow = check(`My rinks only${mine ? ` (${mine})` : ''}`, S.rinkScope === 'mine', { flag: 'mine' });
        mineRow.appendChild(el('button', { class: 'flink', dataset: { open: 'rinks' } }, [mine ? 'Edit' : 'Pick rinks']));
        where.appendChild(mineRow);
        // v3.15.2: Free only is the switch in the sheet's header; it says how many paid sessions it hides
        $('f-free').checked = !S.paidVisible;
        $('f-free-sub').textContent = !S.paidVisible && f.paid ? `${f.paid} paid hidden` : '';
        $('f-free-sub').classList.toggle('hidden', !(!S.paidVisible && f.paid));

        // MORE: ended, saved-only, dropped (folded unless something in it is set)
        const inUse = S.showPast || S.savedOnly || S.showDropped;
        const openMore = S.moreFilters || inUse;
        const m = section('');
        m.appendChild(foldBtn('__filters', openMore, `${openMore ? 'Fewer' : 'More'} options: ended sessions, saved`));
        const mbody = el('div', { class: 'fmore' + (openMore ? '' : ' hidden') });
        mbody.appendChild(check('Include sessions that already ended', S.showPast, { flag: 'past' }));
        mbody.appendChild(check('Only sessions I saved', S.savedOnly, { flag: 'saved' }));
        const dropped = SkateAlerts.liveStats?.missing || 0;
        if (dropped) mbody.appendChild(check(`Include the ${dropped} City session${dropped === 1 ? '' : 's'} toronto.ca no longer lists`, S.showDropped, { flag: 'dropped' }));
        m.appendChild(mbody);

        Render.filtersCount();
    };

    /** (v3.58: the list as it stands. It was worked out a second time for this one number: most of the time Filters took to open.) */
    Render.filtersCount = function () {
        const n = S.filtered.length;
        $('btn-filters-apply').textContent = `Done · ${n} session${n === 1 ? '' : 's'}`;
    };

    /**
     * Calendar legend in words, limited to what the rendered week shows:
     * a reader with Leisure + Figure on should not see Hockey in the key.
     * `res` = SkateCalendar.render's result ({ types, states, total }).
     */
    Render.calLegend = function (res, mode = 'grid') {
        const present = res?.types || [], st = res?.states || {};
        const types = CFG.activityTags.filter(t => present.includes(t.cls)).map(t =>
            `<span class="legend-item"><span class="legend-dot ${t.cls}"></span>${escapeHtml(t.label)}</span>`
        ).join('');
        const states = [
            st.saved && '<span class="legend-item"><span class="legend-sample sample-saved"></span>saved</span>',
            st.paid && '<span class="legend-item"><span class="legend-sample sample-paid"></span>paid ($)</span>',
            st.closed && '<span class="legend-item"><span class="legend-sample sample-cancelled">✕</span>likely cancelled</span>',
            st.warning && '<span class="legend-item"><span class="legend-sample sample-warning"></span>service alert</span>',
            st.unverified && '<span class="legend-item"><span class="legend-sample sample-unverified"></span>unverified</span>'
        ].filter(Boolean).join('');
        const why = S.filtered.length ? '' : emptySearch();        // v3.58: a search that finds nothing says why here too, as the list does
        $('cal-legend').innerHTML =
            (types ? `<span class="legend-group">${types}</span>` : '') +
            (states ? `<span class="legend-group">${states}</span>` : '') +
            `<span class="legend-hint${why ? ' why' : ''}">${!res?.total ? why || 'Nothing here with these filters.'
                : mode === 'planner' ? 'Every line is one session: the time, the rink, then kind, ages and price. Tap a line for details, the heart to save it.'
                : 'Tap a session for details and actions.'}</span>`;
    };

    /**
     * "Next saved session" countdown card — the schedule's answer to a
     * fridge note. Shows the soonest saved session that hasn't ended
     * (live ones first), ticking via the 1-minute refresh.
     */
    Render.savedNext = function () {
        const card = $('saved-next');
        const nowMs = Date.now();
        const rows = [];
        S.programs.forEach(p => {
            if (!SkateFavorites.has(p)) return;
            if (SkateAlerts.isDropped(p)) return;           // the City dropped it: no countdown to nothing
            const st = SkateTime.status(p, nowMs);
            if (st.phase === 'ended' || st.phase === 'undated') return;
            rows.push({ p, st });
        });
        if (!rows.length) { card.classList.add('hidden'); return; }
        rows.sort((a, b) => (a.st.phase === 'live' ? 0 : 1) - (b.st.phase === 'live' ? 0 : 1) || a.st.startEpoch - b.st.startEpoch);
        // every saved session on the soonest day, in order (the fridge note for that day)
        const day = P.dateStr(rows[0].p).slice(0, 10);
        const todayKey = SkateTime.todayKey(), tomorrowKey = SkateTime.addDays(todayKey, 1);
        const dayLabel = day === todayKey ? 'Today' : day === tomorrowKey ? 'Tomorrow'
            : parseLocalDate(day).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
        const onDay = rows.filter(r => P.dateStr(r.p).slice(0, 10) === day).sort((a, b) => a.st.startEpoch - b.st.startEpoch).slice(0, 5);
        // right column: what matters most right now (a cancelled rink beats a countdown)
        const state = (p, st) => {
            const a = SkateAlerts.forProgram(p);
            if (a && a.level === 'closed') return { cls: ' is-alert', txt: 'Likely cancelled' };
            if (st.phase === 'live') return { cls: ' is-live', txt: `On now · ${SkateTime.fmtMins(st.minsLeft)} left` };
            const soon = st.minsToStart < 24 * 60 ? `Starts in ${SkateTime.fmtMins(st.minsToStart)}` : '';
            return a && a.level !== 'note' ? { cls: ' is-warn', txt: `${soon ? soon + ' · ' : ''}rink alert` } : { cls: '', txt: soon };
        };
        const toMins = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
        const durOf = (p) => {
            const a = toMins(P.time(p)), b = toMins(P.endTime(p));
            return a == null || b == null ? '' : SkateTime.fmtMins(((b - a) + 1440) % 1440);
        };
        const count = onDay.length === rows.length
            ? `${rows.length} session${rows.length === 1 ? '' : 's'}`
            : `${onDay.length} of ${rows.length} saved`;
        card.classList.remove('hidden');
        card.classList.toggle('is-live', onDay[0].st.phase === 'live');
        card.innerHTML = `
            <div class="saved-next-head"><span class="saved-next-label">Saved · ${escapeHtml(dayLabel)}</span><span class="saved-next-count">${count}</span></div>
            ${onDay.map(({ p, st }) => {
                const { cls, txt } = state(p, st);
                const km = SkateGeo.distanceForProgram(p);
                const small = [durOf(p), km != null ? SkateGeo.fmtKm(km) : ''].filter(Boolean).join(' · ');
                const end = P.endTime(p);
                return `<button class="saved-row${cls}" data-pid="${P.id(p)}" title="Jump to this session">
                <span class="saved-row-when">${fmtClock(P.time(p))}${end ? '–' + fmtClock(end) : ''}${small ? `<small>${escapeHtml(small)}</small>` : ''}</span>
                <span class="saved-row-title"><span class="legend-dot ${P.typeCls(p) || ''}"></span>${escapeHtml(P.activity(p))} · ${escapeHtml(P.location(p))}</span>
                <span class="saved-row-state">${escapeHtml(txt)}</span>
            </button>`; }).join('')}`;
    };

    /** Saved sessions that have ended leave the list on their own (quietly). */
    function pruneEndedSaved(nowMs) {
        S.programs.forEach(p => {
            if (SkateFavorites.has(p) && SkateTime.status(p, nowMs).phase === 'ended') SkateFavorites.remove(p);
        });
    }

    /* ---------- Programs ---------- */
    /**
     * Data-health banners above the list: the whole site is CI-committed
     * static data, so if GitHub Actions ever silently dies, THIS is how
     * anyone finds out. Escalates loudly past 8 days (data refreshes
     * weekly, so >8d means at least one missed run), and surfaces any
     * external source that failed at the last pipeline run.
     */
    // Alert feed counts as delayed past this age. Budget: 15-min cron
    // (delayed up to ~1h under GitHub load) + 2h heartbeat + Pages deploy.
    const ALERTS_STALE_MS = 3.5 * 3600 * 1000;
    // The toronto.ca live-schedule cross-check runs on the same ticks; the
    // City can drop a session any time, so past this age the flags may lag.
    const LIVE_STALE_MS = 8 * 3600 * 1000;

    Render.dataWarnings = function (metadata, now) {
        const wrap = $('data-warnings');
        wrap.innerHTML = '';

        // Service-alert feed gone quiet? Say so BEFORE someone travels on
        // "no alerts shown" — that silence might be a dead checker, not a
        // healthy rink. (Aug 4 lesson.)
        if (SkateAlerts.loaded && SkateAlerts.checkedAt) {
            const ageMs = now - new Date(SkateAlerts.checkedAt);
            if (ageMs > ALERTS_STALE_MS) {
                const hrs = Math.round(ageMs / 3600000);
                wrap.innerHTML += `<div class="alert-banner warning">
                    <strong>Rink alerts were last checked about ${hrs} hours ago.</strong>
                    The checker may be delayed, so a rink could be closed without a banner here.
                    Confirm with the venue before travelling.
                </div>`;
            }
        }

        if (SkateAlerts.loaded && SkateAlerts.liveCheckedAt) {
            const ageMs = now - new Date(SkateAlerts.liveCheckedAt);
            if (ageMs > LIVE_STALE_MS) {
                const hrs = Math.round(ageMs / 3600000);
                wrap.innerHTML += `<div class="alert-banner warning">
                    <strong>The toronto.ca cross-check last ran about ${hrs} hours ago.</strong>
                    A session the City has since dropped could still be listed here. Use the toronto.ca link on a row to verify before travelling.
                </div>`;
            }
        }

        if (!metadata) return;

        if (metadata.lastUpdated) {
            const daysAgo = Math.floor((now - new Date(metadata.lastUpdated)) / 86400000);
            if (daysAgo > 8) {
                wrap.innerHTML += `<div class="alert-banner closed">
                    <strong>The schedule data is ${daysAgo} days old.</strong>
                    The auto-updater may be down, so sessions shown here could have changed.
                    Tap Refresh up top, and double-check with the venue before travelling.
                </div>`;
            }
        }

        // v3.12: a source that could not be read no longer gets a banner each. The "checked"
        // part of the status line turns to ⚠️ with a count, and its sheet names every source.
    };

    /* v3.57: the list is drawn row by row. It used to be emptied and rebuilt whole each time (every tap, every star, once a
     * minute): a notice someone had unfolded folded itself again, whatever the mouse rested on flashed, and with "Show all"
     * a phone stood still for eight seconds each time. Now a row whose markup has not changed is left alone, and only the
     * others are made. The same idea as keepRows in the chat, for a list too long to build twice.
     */
    /**
     * v3.57: a search that found nothing: why. Sessions that match but sit behind the other filters are counted, one tap
     * away; a rink with nothing listed says what its own page gives as the reason (rinks.json `why`: "Its December 2026
     * calendar has no skates left: …"). "No sessions match" for the Ford Performance Centre looked like a page nobody read.
     */
    function emptySearch() {
        if (!S.search && !S.nearRink) return '';
        const finds = searchCheck(S.search), now = Date.now(), what = S.nearRink ? S.nearRink.name : `“${S.search}”`;
        const n = S.programs.filter(p => (!finds || finds(p)) && (!S.nearRink || P.locKey(p) === S.nearRink.key) && !SkateAlerts.isDropped(p) && SkateTime.status(p, now).phase !== 'ended').length;
        if (n) return `${n} session${n === 1 ? '' : 's'} for ${escapeHtml(what)}, but your other filters hide ${n === 1 ? 'it' : 'them'}. <button class="flink" data-search-only="1">Show ${n === 1 ? 'it' : 'them'}</button>`;
        const q = foldText(S.search);
        const rinks = S.nearRink ? [SkateGeo.rinkByLocation(S.nearRink.key)].filter(Boolean) : q ? SkateGeo.rinks.filter(r => rinkMatchesQuery(r, q)) : [];
        if (!rinks.length || rinks.length > 4) return '';
        const site = (r) => { const m = /^https?:\/\/(?:www\.)?([^/]+)/.exec(r.website || ''); return m ? ` <a class="verify-link" href="${escapeHtml(r.website)}" target="_blank" rel="noopener">${escapeHtml(m[1])} ↗</a>` : ''; };
        return rinks.map(r => `<strong>${escapeHtml(r.name)}</strong> has no drop-in sessions listed right now.${typeof r.why === 'string' && r.why ? ` ${escapeHtml(r.why)}` : ''}${site(r)}`).join('<br><br>');
    }
    let drawn = [];                       // what the list holds: { key, html, node } per row, in order
    const sessionOf = new WeakMap();      // a card on screen → its session (asked again at each drawing: a kept card may be from data since reloaded)
    function drawRows(list, rows) {
        const make = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content; };
        const whole = !drawn.length || drawn[0].node.parentNode !== list || list.childElementCount !== drawn.length;      // the first drawing, or something else was written here ("Loading…")
        if (whole) {
            list.replaceChildren(make(rows.map(r => r.html).join('')));
            rows.forEach((r, i) => { r.node = list.children[i]; });
        } else {
            const old = new Map(drawn.map(r => [r.key, r]));
            const fresh = rows.filter(r => { const was = old.get(r.key); if (was && was.html === r.html) { r.node = was.node; return false; } return true; });
            if (fresh.length) { const made = [...make(fresh.map(r => r.html).join('')).children]; fresh.forEach((r, i) => { r.node = made[i]; }); }
            const stay = new Set(rows.map(r => r.node));
            drawn.forEach(r => { if (!stay.has(r.node)) r.node.remove(); });
            let at = list.firstElementChild;
            rows.forEach(r => { if (r.node === at) at = at.nextElementSibling; else list.insertBefore(r.node, at); });
        }
        rows.forEach(r => { if (r.p) sessionOf.set(r.node, r.p); });
        drawn = rows;
    }
    /** "Show all": the rest comes in as it is scrolled to. Drawing 4,000 cards at once (11,000 with every city) froze a phone for ten seconds. */
    const FLOW_STEP = 60, FLOW_AHEAD = 2000;       // cards at a time; how far above the end (px) the next ones are made
    function flowMore() {
        if (!S.flow || S.calMode || S.mapMode || S.limit >= S.filtered.length) return;
        const end = $('show-more').getBoundingClientRect();
        if (end.height && end.top > innerHeight + FLOW_AHEAD) return;
        S.limit += FLOW_STEP;
        Render.programs();
    }

    Render.programs = function () {
        const { filtered } = S;
        const chatState = (window.SkateChat && SkateChat.booted) ? SkateChat.getState() : null;   // v3.8: the chat code may not be loaded
        const now = new Date();
        Render.dataWarnings(SkateAPI.getMetadata(), now);
        Render.status();
        Render.pills();
        pruneEndedSaved(now.getTime());
        Render.savedNext();
        Render.installHint();
        $('btn-clear-location').classList.toggle('hidden', !SkateGeo.getUserLocation());

        // list ↔ week (the Week button); v3.23: the map takes the place of both
        $('calendar-wrap').classList.toggle('hidden', !S.calMode || S.mapMode);
        $('program-list').classList.toggle('hidden', S.calMode || S.mapMode);
        $('show-more').classList.toggle('hidden', S.calMode || S.mapMode);
        if (S.mapMode) { Render.dayBar(); Render.rinks(); SkateMap.syncPins(); return; }
        if (S.calMode) return Render.calendar();

        const list = $('program-list');
        if (!filtered.length) {
            const paidOnly = !S.paidVisible && S.paidMatching > 0;
            const why = S.savedOnly ? '' : emptySearch();
            const empty = why ? why : S.savedOnly ? 'Nothing saved yet. Tap ♡ on any session to keep it here.'
                : (S.day === 'today' && !S.search && !S.nearRink) ? 'No more sessions today. <button class="flink" data-day-tomorrow="1">See tomorrow</button>'
                : paidOnly ? `All ${S.paidMatching} matching session${S.paidMatching === 1 ? ' is' : 's are'} at paid venues. Switch Free only off in the top bar to show them.`
                : S.rinkScope === 'mine' ? 'Nothing at your rinks with these filters. Tap the My rinks pill to see every rink.'
                : 'No sessions match. Try fewer filters, or tap the city pill to add cities.';
            list.innerHTML = `<li class="loading">${empty}</li>`;
            list.dataset.firstDay = ''; Render.dayBar(null);
            const tmr = list.querySelector('[data-day-tomorrow]');
            if (tmr) tmr.onclick = () => Actions.setDay('tomorrow');
            Render.showMore(0);
            return;
        }

        // the heart nudge rides the first card until a first save or "Got it";
        // anyone who already has saved sessions never sees it
        if (!SkateSettings.get('heartHintDone') && SkateFavorites.count()) SkateSettings.set('heartHintDone', true);
        S.heartHint = false;   // v3.16.5: no tip on the first card any more; it waits until someone has scrolled a while (maybeHeartTip)

        // rows grouped under day headers — the date leaves the row
        const items = filtered.slice(0, S.limit);
        const todayKey = SkateTime.todayKey(), tomorrowKey = SkateTime.addDays(todayKey, 1);
        // v3.18: with both kinds of ice listed, each day is its indoor sessions, then its outdoor rinks
        const grouped = iceGrouped();
        const inDay = new Map(), outDay = new Map();
        if (grouped) filtered.forEach(p => { const m = isOutdoor(p) ? outDay : inDay, d = P.dateStr(p).slice(0, 10); m.set(d, (m.get(d) || 0) + 1); });
        let lastDay = null, outHead = false;
        const rows = [], times = new Map();
        const add = (key, html, p) => { const n = times.get(key) || 0; times.set(key, n + 1); rows.push({ key: n ? `${key}~${n}` : key, html, p }); };
        items.forEach((p, i) => {
            const d = P.dateStr(p).slice(0, 10);
            const nOut = grouped && inDay.get(d) ? (outDay.get(d) || 0) : 0;   // a day with both kinds
            if (d !== lastDay) {
                lastDay = d; outHead = false;
                const dt = d ? parseLocalDate(d).toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric' }) : 'Undated';
                const rel = d === todayKey ? 'Today' : d === tomorrowKey ? 'Tomorrow' : '';
                // v3.11: where skates can be borrowed free that day
                const free = d ? lendOn(d) : [];
                // v3.28: one chip however many places lend that day (the first, then "+N more"): it never stacks
                const freeAll = free.map(f => f.place + (f.hours ? ' ' + f.hours : '')).join(', ');
                const freeLine = free.length
                    ? `<button type="button" class="day-lend" data-lending="1" title="Where to borrow skates free that day: ${escapeHtml(freeAll)}" aria-label="Free skates to borrow: ${escapeHtml(freeAll)}. Opens the list."><span class="dj-main">⛸ Free skates${free[0].hours ? ' ' + escapeHtml(free[0].hours) : ''}<span class="dj-place"> · ${escapeHtml(free[0].place)}</span></span>${free.length > 1 ? `<span class="dj-more">+${free.length - 1} more</span>` : ''}</button>` : '';
                // v3.16: the first day's name is on the bar above the list (its free-skates line stays)
                const first = i === 0;
                // v3.28: a blue chip, not a grey line: it is a button (it jumps down to that day's outdoor rinks)
                const outLine = nOut ? `<button type="button" class="day-out" data-out-day="${escapeHtml(d)}" title="This day's outdoor rinks are listed after its indoor sessions. Tap to jump there.">Outdoor rinks: ${nOut}<span class="dj-long"> session${nOut === 1 ? '' : 's'}</span> ↓</button>` : '';
                const jumps = freeLine || outLine ? `<span class="day-jumps${freeLine && outLine ? ' two' : ''}">${freeLine}${outLine}</span>` : '';
                add(`day:${d}`, `<li class="day-head${d === todayKey ? ' today' : ''}${first ? ' first' : ''}${first && !jumps ? ' bare' : ''}" data-day="${escapeHtml(d)}"><span class="dh-text">${rel ? `<strong>${rel}</strong> · ` : ''}${escapeHtml(dt)}</span>${jumps}</li>`);
            }
            if (nOut && !outHead && isOutdoor(p)) { outHead = true; add(`out:${d}`, `<li class="out-head" data-day="${escapeHtml(d)}">Outdoor rinks · ${nOut} session${nOut === 1 ? '' : 's'}</li>`); }
            add(P.id(p), Render.programRow(p, i, chatState, now), p);
        });
        drawRows(list, rows);
        list.dataset.firstDay = items.length ? P.dateStr(items[0]).slice(0, 10) : '';
        spyDay();
        topButton();                    // a new list starts wherever the panel stands
        Render.showMore(filtered.length - items.length);
    };

    /**
     * One quiet line in two parts (v3.12): the count (tap → options) and
     * "✓ checked 9:14 PM" (tap → the Data status sheet). The second part turns
     * to ⚠️ when the checks are late or a source in the chosen cities could not
     * be read, with how many.
     */
    Render.status = function () {
        const now = Date.now();
        const meta = SkateAPI.getMetadata();
        const n = S.filtered.length;
        const stamps = [SkateAlerts.checkedAt, SkateAlerts.liveCheckedAt].filter(Boolean).map(x => new Date(x).getTime());
        // toronto.ca itself: its closure notices, its live schedule, its weekly file
        const cityStale = !!((SkateAlerts.checkedAt && now - new Date(SkateAlerts.checkedAt) > ALERTS_STALE_MS) ||
                      (SkateAlerts.liveCheckedAt && now - new Date(SkateAlerts.liveCheckedAt) > LIVE_STALE_MS) ||
                      (meta?.lastUpdated && (now - new Date(meta.lastUpdated)) / 86400000 > 7));
        const behind = sourcesBehind(cityStale);
        // v3.16: when things were checked is in the count's menu now; the count itself warns only when toronto.ca or a city's own site is behind
        S.behind = behind;
        S.checkedAt = stamps.length ? Math.max(...stamps) : (meta?.lastUpdated ? new Date(meta.lastUpdated).getTime() : null);
        const sd = $('status-data');
        sd.textContent = `${behind ? '⚠️ ' : ''}${n} session${n === 1 ? '' : 's'}`;
        if (!S.paidVisible && S.paidMatching) sd.appendChild(el('span', { class: 'sd-paid' }, [` · ${S.paidMatching} paid hidden`]));
        sd.classList.toggle('stale', !!behind);
        sd.title = behind ? `${behind} source${behind === 1 ? '' : 's'} behind. Tap, then Data status.` : 'How many sessions match. Tap for options.';
        Render.dayBar();
        if (!$('status-modal').classList.contains('hidden')) Render.dataStatus();   // the open sheet follows the minute tick
    };

    /* ---------- Data status (v3.12) ----------
     * Every source the app reads, as rows: what it is, how its last read went,
     * when. Grouped (the City, Toronto's board-run arenas, other Toronto rinks,
     * then each other city) and narrowed to the cities in the Where filter.
     * meta.json carries a state per source (see the pipeline): older files
     * only say ok or not, which still reads correctly here.
     */
    const stDayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' });
    const stWhen = (iso) => {
        const d = new Date(iso);
        if (!iso || isNaN(d)) return '';
        const sameDay = stDayKey.format(d) === SkateTime.todayKey();
        const day = sameDay ? '' : d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'America/Toronto' }) + ', ';
        return day + SkateSettings.formatTime(d.getTime());
    };
    const stDay = (ymd) => (/^\d{4}-\d{2}-\d{2}$/.test(ymd || '') ? parseLocalDate(ymd).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', ...(ymd.slice(0, 4) !== SkateTime.todayKey().slice(0, 4) ? { year: 'numeric' } : {}) }) : '');
    const ST_RANK = { failed: 7, changed: 6, new: 5, pending: 4, closed: 3, dormant: 2, none: 1, ok: 0 };
    const plural = (n, word) => `${Number(n).toLocaleString('en-CA')} ${word}${n === 1 ? '' : 's'}`;
    const endDot = (s) => (/[.!?]$/.test(s) ? s : s + '.');   // "…11:00 a.m." already ends in a full stop

    /** How a source's last read went, from a file of any age: its own state, else ok / failed. */
    const stateOf = (s) => (!s || typeof s !== 'object') ? 'new' : (typeof s.state === 'string' && s.state in ST_RANK) ? s.state : (s.ok === false ? 'failed' : 'ok');
    /**
     * For the status line: the sources everyone relies on that are behind, in the chosen cities.
     * v3.15.3: only toronto.ca (`cityStale`: its notices, live check or weekly file are old) and each
     * other city's own site (`main` in CFG.sourceInfo). An arena's or a rink's own page being behind
     * is in the Data status sheet only: its sessions already say "Unverified", and a warning on
     * everyone's line for one rink's page worried people for nothing. One pass, no rows built.
     */
    function sourcesBehind(cityStale = false) {
        const wanted = (city) => !S.cities.length || S.cities.includes(city);
        const fromCity = cityStale && wanted('Toronto') ? 1 : 0;
        const sources = (SkateAPI.getMetadata() || {}).sources;
        if (!sources || typeof sources !== 'object') return fromCity;
        const rows = new Set();
        for (const key of Object.keys(sources)) {
            if (!(CFG.sourceInfo[key] || {}).main) continue;
            const state = stateOf(sources[key]);
            // a page that is only watched (no skating there) changing its wording hides nothing: not "behind".
            // v3.12.3: nor does a page edited after its hours were typed in: the hours still show, and a
            // warning on everyone's schedule for an edit that is usually a photo or a typo alarmed people.
            if (state !== 'failed' && !(state === 'changed' && sources[key].manual)) continue;
            if (!wanted(CFG.sourceInfo[key].city || 'Toronto')) continue;
            rows.add(CFG.sourceRows[key] || key);
        }
        return fromCity + rows.size;
    }

    /** v3.12.1: the day a hand-entered source's page was edited after its hours were typed in ('' when it was not). */
    const editedOn = (s) => (s && typeof s.edited === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.edited)) ? s.edited : '';

    /** One source (or several that are one place) → a row. */
    function sourceRow(keys, sources, fallbackAt, today) {
        const infos = keys.map(k => CFG.sourceInfo[k] || {});
        const info = infos[0];
        const parts = keys.map(k => {
            const s = sources[k];
            const state = stateOf(s);
            if (state === 'new') return { state, count: 0 };
            return { ...s, state, count: Number.isFinite(s.count) ? s.count : 0, at: s.at || fallbackAt };
        });
        const worst = parts.slice().sort((a, b) => ST_RANK[b.state] - ST_RANK[a.state])[0];
        const count = parts.reduce((n, x) => n + x.count, 0);
        const at = parts.map(x => x.at).filter(Boolean).sort().pop() || '';
        const str = (x, max = 220) => (typeof x === 'string' ? x.slice(0, max) : '');
        const quote = str(worst.quote, 170), note = str(worst.note, 320);
        const says = quote ? `Its page says: “${quote}”` : note;
        const lines = [];
        let tone = 'ok', head = '';
        switch (worst.state) {
            case 'failed':
                tone = 'warn';
                head = worst.okAt ? `not read since ${stWhen(worst.okAt)}` : 'could not be read';
                lines.push(count ? `Showing the ${plural(count, 'session')} from the last good read.` : 'Nothing from it is listed until it reads again.');
                if (worst.error) lines.push(`Last try ${stWhen(worst.at)}: ${str(worst.error, 140)}`);
                break;
            case 'changed':
                // hand-entered hours are hidden until they are checked again (sessions missing: a warning);
                // a place with no public skating whose page changed its wording hides nothing (a note)
                tone = worst.manual ? 'warn' : 'wait'; head = 'its page changed';
                lines.push(note || 'Its page no longer says what it did. It needs a look.');
                break;
            case 'new':
                tone = 'wait'; head = 'not read yet';
                lines.push('New in the app. The next data update reads it.');
                break;
            case 'pending': {
                tone = 'wait';
                const from = worst.season && worst.season.from;
                head = from && from > today ? `opens ${stDay(from)}` : 'not open yet';
                if (says) lines.push(says);
                if (count) lines.push(`${plural(count, 'session')} already listed.`);
                break;
            }
            case 'closed':
                tone = 'off'; head = 'closed for the season';
                if (says) lines.push(says);
                break;
            case 'dormant':
                tone = 'off'; head = 'out of season';
                lines.push(worst.resumes ? `Not read again until ${stDay(worst.resumes)}, a few weeks before it usually opens.` : 'Not read until a few weeks before it usually opens.');
                break;
            case 'none':
                tone = 'off'; head = 'no public skating';
                if (quote) lines.push(`Its site says: “${quote}”`);
                break;
            default:
                head = `read ${stWhen(at)}`;
                lines.push(count ? plural(count, 'session') : 'No sessions listed right now.');
                if (note) lines.push(note);
        }
        // v3.12.1: the site's own page list says the page was edited after the hours were typed in
        const edited = worst.state === 'failed' || worst.state === 'changed' ? '' : editedOn(worst);
        if (edited) {     // a note, not a warning (v3.12.3)
            tone = 'wait'; head = 'its page was edited';
            lines.unshift(`Its page was edited on ${stDay(edited)}, after these hours were entered, so they are being checked again. Its own site has the final word.`);
        }
        if (worst.manual && worst.state !== 'changed') lines.push(`Hours entered by hand on ${stDay(str(worst.manual, 10))} (its site does not allow them to be read automatically). Its page is still checked each time.`);
        infos.forEach(i => { if (i.status && !lines.includes(i.status)) lines.push(i.status); });
        if (tone !== 'ok' && tone !== 'warn' && at && worst.state !== 'new' && worst.state !== 'dormant') lines.push(endDot(`Checked ${stWhen(at)}`));
        return { kind: 'source', id: keys.join('+'), city: info.city || 'Toronto', name: info.place || info.label || keys[0], site: info.site || '', tone, head, lines, state: worst.state };
    }

    /** Every row the Data status sheet can show, in order, each tagged with its group and city. */
    function statusRows(nowMs = Date.now(), { all = false } = {}) {
        const meta = SkateAPI.getMetadata() || {};
        const sources = (meta.sources && typeof meta.sources === 'object') ? meta.sources : {};
        const today = SkateTime.todayKey();
        const rows = [];
        const add = (group, groupLabel, row) => rows.push({ ...row, group, groupLabel });

        // -- the City of Toronto: its open data, its closure notices, its live schedule, its lending van
        if (meta.lastUpdated) {
            const old = (nowMs - new Date(meta.lastUpdated)) / 86400000 > 7;
            const cityCount = meta.counts && Number.isFinite(meta.counts.cityPrograms) ? meta.counts.cityPrograms : null;
            const lines = [cityCount != null ? `${plural(cityCount, 'session')} in the City's weekly file.` : ''];
            if (meta.city && meta.city.modified) lines.push(endDot(`The City last refreshed that file ${stWhen(meta.city.modified)}`));
            add('city', 'City of Toronto', { kind: 'city', id: 'city-schedule', city: 'Toronto', name: 'Drop-in schedule', site: 'toronto.ca open data', tone: old ? 'warn' : 'ok', head: `read ${stWhen(meta.lastUpdated)}`, lines: lines.filter(Boolean) });
        }
        if (SkateAlerts.loaded && SkateAlerts.checkedAt) {
            const st = SkateAlerts.stats(nowMs);
            const lines = [`${plural(st.total, 'notice')} on file${st.recent ? `, ${st.recent} posted in the last day` : ''}. Each is shown with the City's own words and the day it was posted.`];
            if (SkateAlerts.reader) lines.push(alertReaderLine(SkateAlerts.reader));
            add('city', 'City of Toronto', { kind: 'city', id: 'city-alerts', city: 'Toronto', name: 'Rink closures and notices', site: 'toronto.ca', tone: nowMs - new Date(SkateAlerts.checkedAt) > ALERTS_STALE_MS ? 'warn' : 'ok', head: `checked ${stWhen(SkateAlerts.checkedAt)}`, lines });
        }
        if (SkateAlerts.loaded && SkateAlerts.liveCheckedAt) {
            const ls = SkateAlerts.liveStats;
            add('city', 'City of Toronto', { kind: 'city', id: 'city-live', city: 'Toronto', name: 'Live schedule cross-check', site: 'toronto.ca', tone: nowMs - new Date(SkateAlerts.liveCheckedAt) > LIVE_STALE_MS ? 'warn' : 'ok', head: `checked ${stWhen(SkateAlerts.liveCheckedAt)}`,
                lines: [ls ? `${plural(ls.missing, 'session')} hidden because toronto.ca no longer lists ${ls.missing === 1 ? 'it' : 'them'}, ${ls.extra} added from it.` : 'Each City session in the next two weeks is checked against the rink\'s own page.'] });
        }
        if (S.lending && S.lending.van && S.lending.checkedAt) {
            const stops = lendIx ? lendIx.stops.filter(x => x.date >= today).length : 0;
            add('city', 'City of Toronto', { kind: 'city', id: 'city-lending', city: 'Toronto', name: 'Free skates van', site: 'toronto.ca', tone: stops ? 'ok' : 'wait', head: `checked ${stWhen(S.lending.checkedAt)}`,
                lines: [stops ? `${plural(stops, 'upcoming stop')} posted.${/^\d{4}-\d{2}-\d{2}$/.test(S.lending.van.asOf || '') ? ` The City's list as it stood on ${stDay(S.lending.van.asOf)}: its events server answers only to its own pages, so the list is saved by hand.` : ''}` : 'The City has not posted this winter\'s stops yet.'] });
        }

        // -- everything else: Toronto's two groups in their set order, then one group per city
        const rowKeys = (keys) => {                       // keys → [[k, k, …], …] merged by CFG.sourceRows, order kept
            const seen = new Map();
            keys.forEach(k => { const id = CFG.sourceRows[k] || k; if (!seen.has(id)) seen.set(id, []); seen.get(id).push(k); });
            return [...seen.values()];
        };
        const known = new Set(), placed = new Set();
        Object.keys(CFG.sourceInfo).forEach(k => { if (k !== 'city') known.add(k); });
        Object.keys(sources).forEach(k => known.add(k));
        CFG.sourceGroups.forEach(g => rowKeys(g.keys.filter(k => known.has(k))).forEach(keys => {
            keys.forEach(k => placed.add(k));
            add(g.id, g.label, sourceRow(keys, sources, meta.lastUpdated, today));
        }));
        const rest = rowKeys([...known].filter(k => !placed.has(k))).map(keys => sourceRow(keys, sources, meta.lastUpdated, today));
        rest.sort((a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name));
        rest.forEach(r => add(`city:${r.city}`, r.city, r));

        return (all || !S.cities.length) ? rows : rows.filter(r => S.cities.includes(r.city));
    }

    Render.dataStatus = function () {
        const box = $('status-body');
        const keep = box.scrollTop;
        const rows = statusRows(Date.now(), { all: S.statusAll });
        const mark = { ok: '✓', warn: '⚠', wait: '◌', off: '–' };
        const scoped = S.cities.length && !S.statusAll;
        let html = '<p class="st-lead">Sources are re-read every 30 minutes, and the City\'s closure notices every 10. Each row is one place the schedule comes from.</p>';
        if (S.cities.length) {
            html += scoped
                ? `<p class="st-scope">Showing your cities: <strong>${escapeHtml(S.cities.join(', '))}</strong>. <button type="button" class="flink" data-st-all="1">Show every city</button></p>`
                : `<p class="st-scope">Showing every city. <button type="button" class="flink" data-st-all="0">Only ${escapeHtml(cityPillLabel())}</button></p>`;
        }
        const warn = rows.filter(r => r.tone === 'warn').length;
        if (warn) html += `<p class="st-sum warn">${warn === 1 ? 'One source needs' : `${warn} sources need`} attention. Their sessions may be missing or out of date.</p>`;
        let group = null;
        rows.forEach(r => {
            if (r.group !== group) {
                if (group !== null) html += '</ul>';
                group = r.group;
                html += `<h4>${escapeHtml(r.groupLabel)}</h4><ul class="st-list">`;
            }
            html += `<li class="st-row st-${r.tone}" data-st="${escapeHtml(r.id)}"><span class="st-mark" aria-hidden="true">${mark[r.tone] || '·'}</span><div class="st-main">` +
                `<div class="st-top"><strong>${escapeHtml(r.name)}</strong><span class="st-head">${escapeHtml(r.head)}</span></div>` +
                r.lines.map(l => `<div class="st-line">${escapeHtml(l)}</div>`).join('') +
                (r.site ? `<div class="st-site">${escapeHtml(r.site)}</div>` : '') + '</div></li>';
        });
        if (group !== null) html += '</ul>';
        if (!rows.length) html += '<p class="settings-hint">Nothing to show yet: the schedule is still loading.</p>';
        html += '<div class="st-actions"><button type="button" class="btn-secondary btn-small" data-st-refresh="1">Refresh now</button><button type="button" class="btn-secondary btn-small" data-st-city="1">Ask for a fresh pull from the City</button></div>';
        box.innerHTML = html;
        box.scrollTop = keep;
    };

    Render.showMore = function (left) {
        const wrap = $('show-more');
        if (S.flow && left > 0) { wrap.innerHTML = `<span class="btn-more-left">${left} more as you scroll</span>`; return; }
        wrap.innerHTML = left > 0
            ? `<button class="btn-more" data-more="30">Show ${Math.min(30, left)} more <span class="btn-more-left">· ${left} left</span></button>` +
              (left > 30 ? `<button class="btn-more all" data-more="all">Show all ${left}</button>` : '')
            : '';
    };

    /** Settings → Display → Calendar 2.0 (the day planner), or any planner view picked from the ▾ beside Calendar. */
    const cal2Active = () => SkateSettings.get('cal2') === true;
    /** v3.12: which calendar the Calendar button shows: 'week' (the grid) | 'time' | 'rink' | 'distance' (the planner's three views). */
    const calType = () => (cal2Active() ? S.cal2By : 'week');

    function setCalNav(dayMode) {
        $('btn-cal-prev').textContent = dayMode ? '‹ Day' : '‹ Week';
        $('btn-cal-next').textContent = dayMode ? 'Day ›' : 'Week ›';
        $('btn-cal-prev').title = $('btn-cal-prev').ariaLabel = dayMode ? 'Previous day' : 'Previous week';
        $('btn-cal-next').title = $('btn-cal-next').ariaLabel = dayMode ? 'Next day' : 'Next week';
    }

    Render.calendar = function () {
        if (cal2Active()) return Render.calendar2();
        setCalNav(false);
        const view = $('calendar-view');
        const prevGrid = view.querySelector('.cal-grid');
        const sameWeek = S.calRenderedWeek === S.calWeekOffset;
        const keepScroll = sameWeek && prevGrid ? prevGrid.scrollLeft : null;
        const res = SkateCalendar.render(view, S.filtered, {
            weekOffset: S.calWeekOffset,
            fmtClock,
            idFor: p => P.id(p),
            isSaved: p => SkateFavorites.has(p),
            alertFor: p => SkateAlerts.forProgram(p),
            alertLabel: a => SkateAlerts.label(a),
            statusFor: p => SkateTime.status(p),
            typeFor: p => P.typeCls(p)
        });
        // the minute tick re-renders: never yank the reader back to today's column
        if (keepScroll != null) {
            const grid = view.querySelector('.cal-grid');
            if (grid) { grid.scrollLeft = keepScroll; SkateCalendar.syncDayStrip(view); }
        }
        S.calRenderedWeek = S.calWeekOffset;
        $('cal-label').textContent = `${res.label} · ${res.total} session${res.total === 1 ? '' : 's'}`;
        Render.calLegend(res);
    };

    /** Calendar 2.0: the day planner (SkateCalendar2), same popover as the grid. */
    Render.calendar2 = function () {
        const view = $('calendar-view');
        const todayKey = SkateTime.todayKey();
        if (!S.cal2Day) S.cal2Day = todayKey;
        const tor = new Date().toLocaleTimeString('en-CA', { timeZone: 'America/Toronto', hour12: false, hour: '2-digit', minute: '2-digit' });
        const nowMinutes = (+tor.slice(0, 2)) * 60 + (+tor.slice(3, 5));
        const mine = new Set(SkateSettings.get('myRinks') || []);
        const res = SkateCalendar2.render(view, S.filtered, {
            day: S.cal2Day, todayKey, nowMinutes, by: S.cal2By, showEnded: S.cal2ShowEnded,
            hasLocation: !!SkateGeo.getUserLocation(), radius: S.radius, radiusOptions: CFG.radiusOptions, bands: CFG.radiusOptions,
            fmtClock, fmtKm: SkateGeo.fmtKm, fmtMins: SkateTime.fmtMins, fmtPrice, priceLabel, ageText,
            kindLabel: p => { const cls = P.typeCls(p); return (CFG.activityTags.find(t => t.cls === cls) || {}).label || 'Skate'; },
            distanceFor: p => SkateGeo.distanceForProgram(p),
            idFor: p => P.id(p),
            isSaved: p => SkateFavorites.has(p),
            alertFor: p => SkateAlerts.forProgram(p),
            alertLabel: a => SkateAlerts.label(a),
            statusFor: p => SkateTime.status(p),
            typeFor: p => P.typeCls(p),
            rinkKey: p => P.locKey(p),
            rinkInfo: (key, p) => ({ mine: mine.has(key), dist: SkateGeo.distanceForProgram(p) })
        });
        S.calRenderedWeek = null;   // the classic grid must not restore a stale scroll when switched back
        setCalNav(true);
        $('cal-label').textContent = `${res.label} · ${res.total} session${res.total === 1 ? '' : 's'}`;
        Render.calLegend(res, 'planner');
    };

    /**
     * v3.28: a rink's phone number, where one is officially posted (rinks.json `phone`). v3.36: a City rink's is the
     * one on its toronto.ca page, any other rink's the one on its own official page (most arenas; few park rinks).
     * → { text: '416-396-4037', href: 'tel:+14163964037' } or null.
     * v3.37: a rink the City runs itself and posts no number for (most park rinks) gets the City's own line,
     * CFG.cityLine: its skating page says "check the rink status or call 311". → { text: '311', href: 'tel:311', line: true }.
     * The button then always says 311, so it is never taken for the rink's own number.
     */
    function phoneOf(rink) {
        const raw = rink && typeof rink.phone === 'string' ? rink.phone.trim() : '';
        const digits = raw.replace(/\D/g, '');
        if (digits.length === 10 || (digits.length === 11 && digits[0] === '1')) {
            const ten = digits.slice(-10);
            return { text: `${ten.slice(0, 3)}-${ten.slice(3, 6)}-${ten.slice(6)}`, href: `tel:+1${ten}` };
        }
        const line = CFG.cityLine;
        return rink && line && rink.source === 'city' && line.operators.includes(rink.operator || '')
            ? { text: line.text, href: line.href, line: true } : null;
    }

    Render.programRow = function (p, idx, chatState, now) {
        const pid = P.id(p);
        const activity = P.activity(p) || 'Unknown';
        const location = P.location(p);
        const time = P.time(p), endTime = P.endTime(p);

        // Live status vs *Toronto* time: Starts in Xm / On now · Xm left / Ended
        const st = SkateTime.status(p, now.getTime());
        let statusChip = '', rowStateCls = '';
        if (st.phase === 'soon') {
            statusChip = `<span class="happening-now">Starts in ${SkateTime.fmtMins(st.minsToStart)}</span>`;
            rowStateCls = ' happening-soon';
        } else if (st.phase === 'live') {
            statusChip = `<span class="happening-now live">On now · ${SkateTime.fmtMins(st.minsLeft)} left</span>`;
            rowStateCls = ' happening-soon is-live';
        } else if (st.phase === 'ended') {
            statusChip = '<span class="ended-chip">Ended</span>';
            rowStateCls = ' is-ended';
        }

        // Service alert for this location (toronto.ca snapshot), or the live-schedule
        // verdict (only rendered when the reader asked to see dropped sessions)
        const alert = SkateAlerts.forProgram(p);
        const off = officialUrl(p);
        const site = officialSite(p);
        let verify = off ? ` <a class="verify-link" href="${escapeHtml(off)}" target="_blank" rel="noopener">Check ${escapeHtml(site)} ↗</a>` : '';
        let alertHtml = '';
        if (alert && alert.live) {
            alertHtml = `<div class="alert-banner closed live-flag"><strong>${escapeHtml(alert.reason)}.</strong> ${escapeHtml(alert.text)}${verify}</div>`;
        } else if (alert && alert.level === 'note') {
            // a grey heads-up, not about this session: an alert that ended in the last few days (v3.9),
            // a building notice, an alert for other hours, last season's closure notice (v3.10)
            // v3.16.4: folded to one line (tap to read): a notice that does not touch this session must not push the next sessions off a phone's screen
            alertHtml = `<details class="alert-banner note fold"><summary><strong>${escapeHtml(alert.lead || 'Heads-up')}</strong></summary><div class="fold-body">${escapeHtml(alert.text)}${verify}</div></details>`;
        } else if (alert) {
            const closed = alert.level === 'closed';
            // v3.28: a notice that says "call to confirm" carries the number to call: the rink's, or (v3.37) 311 for a rink the City posts none for
            const askTel = alert.kind === 'unconfirmed' ? phoneOf(SkateGeo.rinkByLocation(P.locKey(p))) : null;
            if (askTel) verify += ` <a class="verify-link" href="${askTel.href}">Call ${escapeHtml(askTel.text)}</a>`;
            const lead = alert.lead || (closed ? 'Likely cancelled, rink alert'
                : alert.padOnly ? 'One pad is closed here. This session may be affected'
                : 'Service alert at this rink');
            const body = [alert.reason, alert.text].filter(Boolean).map(escapeHtml).join('. ');
            alertHtml = `<div class="alert-banner ${closed ? 'closed' : 'warning'}"><strong>${escapeHtml(lead)}.</strong> ${body}${verify}</div>`;
        }

        // Schedules read from a PDF or website have no live feed: say so, calmly.
        // v3.12: an outdoor rink's own hours are as official as it gets; what they cannot know is tomorrow's weather.
        const outdoorSrc = !!CFG.sourceInfo[p.Source]?.outdoor;
        const unverifiedHtml = p.Unverified && !(alert && alert.own) ? `<div class="alert-banner unverified"><strong>${outdoorSrc ? 'Outdoor ice' : 'Unverified'}.</strong> ${outdoorSrc ? `Hours read from ${escapeHtml(site)}. It closes in warm, wet or very cold weather. Check before you go` : `Read from ${escapeHtml(site)}, no live feed. Check before you go`}${p.InfoUrl ? `: <a href="${escapeHtml(p.InfoUrl)}" target="_blank" rel="noopener">${escapeHtml(site)} ↗</a>` : '.'}</div>` : '';

        // Price as a price tag; notes (residents-only, age tiers) as a wrapping line
        const srcInfo = CFG.sourceInfo[p.Source];
        const price = p.Paid
            ? `<span class="price-badge paid" title="${escapeHtml(srcInfo?.note || 'Paid venue')}">${escapeHtml(priceLabel(p))}</span>`
            : '<span class="price-badge free">Free</span>';
        // the City lists a session once per pad; merged copies at a multi-pad arena = both pads
        const rinkRec = SkateGeo.rinkByLocation(P.locKey(p));
        const padsBadge = (p.Copies > 1 && rinkRec && rinkRec.pads > 1)
            ? `<span class="pads-badge" title="Listed ${p.Copies} times by the venue: the session runs on ${Math.min(p.Copies, rinkRec.pads)} pads at once">${Math.min(p.Copies, rinkRec.pads)} pads</span>` : '';
        const noteBadge = p.PriceNote ? `<span class="note-badge">${escapeHtml(p.PriceNote)}</span>` : '';
        // v3.7: skate rentals, as the rink's own site states them (the sentence is the tooltip; tap opens the page)
        const facts = factsFor(P.locKey(p));
        const factsBadge = (facts && facts.rentals && facts.rentals.available === 'yes')
            ? `<a class="facts-badge yes" href="${escapeHtml(facts.rentals.url || facts.url || '#')}" target="_blank" rel="noopener" title="${escapeHtml(factsTitle(facts, 'rentals'))}">⛸ Rentals${facts.rentals.price != null ? ` $${fmtPrice(facts.rentals.price)}` : ''}</a>`
            : (facts && facts.rentals && facts.rentals.available === 'no')
                ? `<span class="facts-badge no" title="${escapeHtml(factsTitle(facts, 'rentals'))}">No rentals</span>`
                : '';
        // v3.11: free skates at this rink during this session (the City's lending van, or another confirmed free option)
        const lend = lendFor(p);
        const lendBadge = lend ? `<button type="button" class="facts-badge lend" data-lending="1" title="${escapeHtml(lend.title)}">⛸ ${escapeHtml(lend.text)}</button>` : '';
        // Venues without online booking (PDF/HTML towns) link their schedule page instead.
        const registerLink = (p.Paid && p.RegistrationUrl)
            ? (p.RegistrationUrl === p.InfoUrl
                ? `<a class="row-link strong" href="${escapeHtml(p.RegistrationUrl)}" target="_blank" rel="noopener" title="The venue's own page: its schedule and how to pay">Details ↗</a>`
                : `<a class="row-link strong" href="${escapeHtml(p.RegistrationUrl)}" target="_blank" rel="noopener" title="The venue's registration page">Register ↗</a>`)
            : '';

        // Live spots (fetched from the venue's registration API in-browser).
        // DaySmart semantics (verified 2026-09-14): open_slots -1 = no cap,
        // registration_status ∈ open | upcoming | full | closed | null.
        const live = p.Paid ? SkateLive.forProgram(p) : null;
        let spotsBadge = '';
        if (live && st.phase !== 'ended') {
            // counts read by the home server (PickupHub) carry their snapshot time; DaySmart's are fetched live here
            const src = live.snapshotAt
                ? `From the venue's registration system, as of ${SkateSettings.formatTime(new Date(live.snapshotAt).getTime())}`
                : 'Live from the venue\'s registration system';
            const opens = live.opensAt ? new Date(live.opensAt) : null;
            const opensTxt = opens && !isNaN(opens) ? opens.toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/\.m\./g, 'm').replace(' a m', ' am').replace(' p m', ' pm') : '';
            if (live.status === 'full') {
                spotsBadge = `<span class="spots-badge full" title="${escapeHtml(src)}. The venue reports this session as full${p.RegistrationUrl ? ', a waitlist may be open on their site' : ''}.">Full</span>`;
            } else if (live.status === 'closed') {
                spotsBadge = `<span class="spots-badge closed-reg" title="${escapeHtml(src)}. Online registration for this session is closed.">Registration closed</span>`;
            } else if (live.status === 'upcoming') {
                spotsBadge = `<span class="spots-badge closed-reg" title="${escapeHtml(src)}. Online registration has not opened yet.">Registration opens ${opensTxt ? escapeHtml(opensTxt) : 'later'}</span>`;
            } else if (live.open != null) {
                spotsBadge = `<span class="spots-badge${live.open <= 20 ? ' low' : ''}" title="${escapeHtml(src)}">${live.open}${live.capacity ? '/' + live.capacity : ''} spots left</span>`;
            } else if (live.unlimited && live.status === 'open') {
                spotsBadge = `<span class="spots-badge" title="${escapeHtml(src)}. No capacity limit set by the venue.">Registration open</span>`;
            }
        }

        const km = SkateGeo.distanceForProgram(p);
        // v3.29: how far it is rides inside the Directions button ("Directions · 2.3 km"), and the row of buttons runs under
        // the card's header, across its whole width. Beside the time column it had half a phone's width: the distance,
        // or Call, fell onto a line of its own.
        const dist = km != null ? `<span class="go-dist"> · ${SkateGeo.fmtKm(km)}</span>` : '';
        const note = CFG.locationNotes[String(p['Location ID'] ?? '')];
        const noteBtn = note ? `<button class="loc-note where-note" data-note="${escapeHtml(note)}" title="${escapeHtml(note)}" aria-label="Rink note">📝</button>` : '';

        const isFavorite = SkateFavorites.has(p);
        const actionHtml = CFG.programActions.map(a => {
            let title = a.title || '', text = a.text || '', extraCls = '';
            if (a.act === 'fav') {
                title = isFavorite ? 'Remove from saved' : 'Save this session';
                text = isFavorite ? '♥' : '♡';
                extraCls = isFavorite ? ' active' : (idx === 0 && S.heartHint ? ' nudge' : '');
            }
            return `<button data-act="${a.act}" class="${a.cls}${extraCls}" title="${title}" aria-label="${title}">${text}</button>`;
        }).join('');

        const city = P.city(p);
        const cityTag = city !== 'Toronto' ? `<span class="city-tag">${escapeHtml(city)}</span>` : '';
        // v3.28, as testers asked: the rink's name opens its official page (it opened Google Maps, and the page hid behind a
        // small "toronto.ca" chip). Under it, in the chip's place: Directions, and Call where the City lists a number.
        // A ☆ before the name adds the rink to My rinks (it was two taps deep, under ⋯).
        const rinkKey = P.locKey(p);
        const aka = akaOf(rinkKey).first;   // v3.12: "College Park (Barbara Ann Scott Ice Trail)"
        const nameHtml = `${escapeHtml(location)}${aka ? ` <span class="where-aka">(${escapeHtml(aka)})</span>` : ''}`;
        const whereHtml = !location ? ''
            : off ? `<a class="where-link" href="${escapeHtml(off)}" target="_blank" rel="noopener" title="Official page on ${escapeHtml(site)}: the schedule the staff go by. Verify there before you go.">${nameHtml} ↗</a>`
            : `<span class="where-link plain">${nameHtml}</span>`;
        const isMine = !!rinkKey && (SkateSettings.get('myRinks') || []).includes(rinkKey);
        const starBtn = location && rinkKey
            ? `<button type="button" class="where-star${isMine ? ' on' : ''}" data-rink-star="${escapeHtml(rinkKey)}" aria-pressed="${isMine ? 'true' : 'false'}" title="${isMine ? 'One of your rinks. Tap to remove it.' : 'Add this rink to My rinks'}" aria-label="${isMine ? `Remove ${escapeHtml(location)} from My rinks` : `Add ${escapeHtml(location)} to My rinks`}">${isMine ? '★' : '☆'}</button>`
            : '';
        const tel = phoneOf(rinkRec);
        const goHtml = location
            ? `<div class="program-go"><a class="go-btn dir" href="${mapsUrl(location, city)}" target="_blank" rel="noopener" title="Directions in Google Maps"><svg class="pin" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>Directions${dist}</a>${tel ? `<a class="go-btn call${tel.line ? ' line' : ''}" href="${tel.href}" ${tel.line
                ? `title="The City posts no number for this rink. ${escapeHtml(tel.text)} is the City of Toronto's line, open day and night. Outside Toronto, dial ${escapeHtml(CFG.cityLine.outside)}." aria-label="Call ${escapeHtml(tel.text)}, the City of Toronto's line, about ${escapeHtml(location)}"`
                : `title="Call ${escapeHtml(location)}: ${escapeHtml(tel.text)}" aria-label="Call ${escapeHtml(location)}, ${escapeHtml(tel.text)}"`}><svg class="pin" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>${tel.line
                ? `<span class="call-line">Call ${escapeHtml(tel.text)}</span>`
                : `<span class="call-word">Call</span><span class="call-num">${escapeHtml(tel.text)}</span>`}</a>` : ''}${noteBtn}</div>`
            : '';
        // One-time nudge on the first card: people miss that the heart saves.
        const hint = (idx === 0 && S.heartHint)
            ? '<div class="heart-hint" role="note"><span>Try it: tap <b>♡</b> to save a session. Saved sessions come back as a reminder card up top.</span><button class="heart-hint-x" data-hint-x="1">Got it</button></div>'
            : '';

        return `
            <li class="program-item${rowStateCls}${p.Paid ? ' is-paid' : ''}${isFavorite ? ' is-saved' : ''}${alert ? (alert.level === 'closed' ? ' has-alert-closed' : alert.level === 'note' ? ' has-alert-note' : ' has-alert') : ''}" data-pid="${pid}">
                <div class="program-header">
                    <div class="program-main">
                        <div class="program-title">${escapeHtml(activity)}</div>
                        <div class="program-where"><span class="where-name">${starBtn}${whereHtml}</span>${cityTag}</div>
                    </div>
                    <div class="program-meta">
                        <div class="program-time">${fmtClock(time)}${endTime ? '–' + fmtClock(endTime) : ''}</div>
                        ${statusChip}
                    </div>
                </div>
                ${goHtml}
                ${alertHtml}${unverifiedHtml}
                <div class="program-footer">
                    <div class="program-badges">${P.tagFor(p)}${P.ageBadge(p)}${isOutdoor(p) ? '<span class="ice-badge" title="Outdoor ice. It can close in warm, wet or very cold weather.">Outdoor</span>' : ''}${price}${padsBadge}${factsBadge}${lendBadge}${spotsBadge}</div>
                    <div class="program-actions">${actionHtml}</div>
                    <div class="program-links">${registerLink}</div>
                    ${noteBadge ? `<div class="program-note">${noteBadge}</div>` : ''}
                    ${hint}
                </div>
            </li>`;
    };

    Render.chatUI = function (chatState) {
        const totalUnread = (chatState.totalGroupUnread || 0) + (chatState.totalDmUnread || 0);
        $('chats-badge').textContent = totalUnread;
        $('chats-badge').classList.toggle('hidden', !totalUnread);
        Render.dmBadges();              // v3.32: the same count where there is no Chats tab to carry it
        Render.conversations(chatState);
        Render.activeChat(chatState);
        Render.discoverRooms(chatState);
    };

    Render.convRow = function (c) {
        const li = el('li', {
            class: 'conv-item' + (c.unread ? ' unread' : '') + (c.muted ? ' is-muted' : ''),
            dataset: { kind: c.kind, id: c.id }
        });
        const icon = el('span', { class: 'conv-icon' });
        if (c.kind === 'dm') icon.innerHTML = hueDot(c.id);
        else icon.textContent = c.emoji || '👥';

        const info = el('div', { class: 'conv-info' }, [
            el('strong', {}, [c.name + (c.muted ? ' (muted)' : '')]),
            el('span', { class: 'conv-preview' }, [c.preview || ''])
        ]);

        const meta = el('div', { class: 'conv-meta' }, [
            el('span', { class: 'conv-time' }, [c.lastTs ? SkateSettings.formatWhen(c.lastTs) : ''])
        ]);
        if (c.unread) meta.appendChild(el('span', { class: 'dm-unread-badge' + (c.mentions ? ' mention' : ''), title: c.mentions ? `${c.mentions} mention${c.mentions === 1 ? '' : 's'} of you` : '' }, [c.mentions ? `@ ${c.unread}` : String(c.unread)]));
        li.append(icon, info, meta);
        return li;
    };

    /** v3.46: what waits in Pending: group invites first, then conversations started by people you have not talked to. */
    function renderPending(list) {
        const req = SkateChat.getRequests();
        if (!req.count) {
            list.appendChild(el('li', { class: 'conv-empty' }, ['Nothing waiting. New conversations from people you have not talked to, and invites to groups, wait here until you say yes.']));
            return;
        }
        const btn = (label, data, cls = '') => el('button', { class: 'btn-small pending-btn' + (cls ? ' ' + cls : ''), type: 'button', dataset: data }, [label]);
        req.invites.forEach(i => {
            list.appendChild(el('li', { class: 'conv-item pending-item', dataset: { invite: i.gid } }, [
                el('span', { class: 'conv-icon' }, [i.listed ? '🌐' : '📨']),
                el('div', { class: 'conv-info' }, [
                    el('strong', {}, [i.name]),
                    el('span', { class: 'conv-preview' }, [`Invite from ${i.fromName} · ${i.listed ? 'public group' : 'private group'} · ${SkateSettings.formatWhen(i.ts)}`]),
                    el('div', { class: 'pending-actions' }, [btn('Join', { inviteJoin: i.gid }, 'btn-primary'), btn('Decline', { inviteNo: i.gid }), btn('Block', { block: i.from, name: i.fromName }, 'danger')])
                ])
            ]));
        });
        req.dms.forEach(d => {
            list.appendChild(el('li', { class: 'conv-item pending-item', dataset: { kind: 'dm', id: d.pk } }, [
                el('span', { class: 'conv-icon', html: hueDot(d.pk) }),
                el('div', { class: 'conv-info' }, [
                    el('strong', {}, [`${d.name} `, el('span', { class: 'pk-tag' }, [shortPk(d.pk)])]),
                    el('span', { class: 'conv-preview' }, [`${d.count} message${d.count === 1 ? '' : 's'} · tap to read`]),
                    el('div', { class: 'pending-actions' }, [btn('Accept', { reqYes: d.pk }, 'btn-primary'), btn('Delete', { reqNo: d.pk }), btn('Block', { block: d.pk, name: d.name }, 'danger')])
                ])
            ]));
        });
    }

    /**
     * v3.50.2: put these rows in a list, keeping each old row whose key and markup are unchanged. The lists were emptied and
     * rebuilt on every chat update (a busy room updates all the time): the row under a resting pointer was a new element
     * each time and lost its hover for a moment, so General flashed under the mouse. Clicks are delegated (by data-*),
     * so a kept row behaves exactly like a new one.
     */
    function keepRows(box, fresh, keyOf) {
        fresh.forEach((n, i) => { n.__key = keyOf(n, i); n.__html = n.outerHTML; });
        const old = new Map();
        for (const n of box.children) if (n.__key != null) old.set(n.__key, n);
        const nodes = fresh.map(n => { const was = old.get(n.__key); return was && was.__html === n.__html ? was : n; });
        nodes.forEach((node, i) => { const cur = box.children[i]; if (cur !== node) box.insertBefore(node, cur || null); });
        while (box.children.length > nodes.length) box.lastElementChild.remove();
    }

    Render.conversations = function (chatState) {
        const all = SkateChat.getConversations();
        // v3.46: the last thing in Pending was handled: back to everything (an empty Pending tab says nothing)
        if (S.chatFilter === 'pending' && !(chatState.requestCount || 0)) {
            S.chatFilter = 'all';
            $$('#chat-filters .filter-chip').forEach(c => c.classList.toggle('active', c.dataset.cf === 'all'));
        }
        const f = S.chatFilter;
        const shown = all.filter(c => {
            if (f === 'groups') return c.kind === 'group';
            if (f === 'dms') return c.kind === 'dm' && !c.muted;
            if (f === 'muted') return c.muted;
            return !c.muted; // 'all' keeps muted threads tucked away
        });

        const list = $('conversation-list');
        const pendingN = chatState.requestCount || 0;
        const frag = document.createDocumentFragment();   // v3.50.2: built aside, then only what changed goes in
        if (f === 'pending') renderPending(frag);
        else if (!shown.length) {
            const li = el('li', { class: 'conv-empty' });
            if (f === 'muted') li.textContent = 'Nothing muted.';
            else if (f === 'dms') li.textContent = 'No DMs yet. Tap someone\'s name in any chat to message them.';
            else {
                li.append(
                    el('p', {}, ['No conversations yet.']),
                    el('button', { class: 'btn-primary btn-small', onclick: () => Modal.open('discover-modal') }, ['Browse rooms'])
                );
            }
            frag.appendChild(li);
        } else {
            shown.forEach(c => frag.appendChild(Render.convRow(c)));
        }
        keepRows(list, [...frag.children], (n, i) => (n.dataset.kind ? `${f}|${n.dataset.kind}:${n.dataset.id}` : n.dataset.invite ? `${f}|i:${n.dataset.invite}` : `${f}|${i}`));

        const sum = kind => all.filter(c => c.kind === kind).reduce((s, c) => s + c.unread, 0);
        const gUnread = sum('group'), dUnread = sum('dm');
        $('cf-groups-badge').textContent = gUnread; $('cf-groups-badge').classList.toggle('hidden', !gUnread);
        $('cf-dms-badge').textContent = dUnread; $('cf-dms-badge').classList.toggle('hidden', !dUnread);
        const mutedThreads = all.filter(c => c.muted).length;
        $('cf-muted').classList.toggle('hidden', !mutedThreads && f !== 'muted');
        $('cf-muted').textContent = `Muted${mutedThreads ? ` (${mutedThreads})` : ''}`;
        // v3.46: the Pending tab shows up when something waits there
        $('cf-pending').classList.toggle('hidden', !pendingN && f !== 'pending');
        $('cf-pending').textContent = `Pending${pendingN ? ` (${pendingN})` : ''}`;
        $('cf-pending').classList.toggle('has-pending', !!pendingN);

        $('chats-list-mode').classList.toggle('hidden', S.chatOpen);
        $('chats-convo-mode').classList.toggle('hidden', !S.chatOpen);
    };

    /**
     * v3.48: a poll: each answer a button with its bar (share of the voters) and count, yours ticked; who picked what
     * in each answer's title. A poll waiting in Pending, or in a closed group, cannot be voted on.
     */
    Render.poll = function (m, opts) {
        const p = m.data, votes = m.votes || {}, me = opts.me;
        const counts = p.opts.map(() => 0), who = p.opts.map(() => []);
        Object.entries(votes).forEach(([pk, v]) => (v.picks || []).forEach(i => { if (i < counts.length) { counts[i]++; who[i].push(pk); } }));
        const voters = Object.values(votes).filter(v => v.picks?.length).length, mine = new Set(votes[me]?.picks || []);
        const nameOf = (pk) => (pk === me ? 'You' : (opts.nameOf ? opts.nameOf(pk) : 'Skater'));
        const off = !!(opts.request || m.localId || opts.closed);
        const rows = p.opts.map((o, i) => {
            const pct = voters ? Math.round(counts[i] / voters * 100) : 0;
            return `<button class="poll-opt${mine.has(i) ? ' mine' : ''}" type="button" data-vote="${i}"${off ? ' disabled' : ''} aria-pressed="${mine.has(i)}" title="${escapeHtml(who[i].map(nameOf).join(', ') || 'No votes yet')}"><span class="poll-bar" style="width:${pct}%"></span><span class="poll-label">${mine.has(i) ? '✓ ' : ''}${escapeHtml(o)}</span><span class="poll-n">${counts[i]}</span></button>`;
        }).join('');
        return `<div class="poll"><div class="poll-q">${escapeHtml(p.q)}</div>${rows}<div class="poll-foot">${voters} ${voters === 1 ? 'vote' : 'votes'}${p.multi ? ' · pick any' : ' · pick one'}</div></div>`;
    };
    /** v3.50: minutes after midnight on the reader's clock: 6 PM, 6:30 PM (or 6 with suffix off), 18:00. */
    const minClock = (v, suffix = true) => {
        const h = Math.floor(v / 60) % 24, mm = v % 60;
        if (SkateSettings.get('timeFormat') === '24h') return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        const h12 = h % 12 === 0 ? 12 : h % 12;
        return `${h12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${suffix ? (h >= 12 ? ' PM' : ' AM') : ''}`;
    };
    /** v3.50: a span: 6–8 PM, 11 AM–1 PM, 18:00–20:00. */
    const minSpan = ([f, t]) => {
        if (SkateSettings.get('timeFormat') === '24h') return `${minClock(f)}–${minClock(t)}`;
        const pm = (v) => Math.floor(v / 60) % 24 >= 12;
        return `${minClock(f, pm(f) !== pm(t))}–${minClock(t)}`;
    };
    /**
     * v3.48: "I'm going" under a shared session, and who is. v3.50: with when, if they said: their hours next to their
     * name, and a strip of the session's times showing how many will be there in each (the busiest named).
     */
    Render.going = function (m, opts) {
        if (m.localId || opts.request) return '';
        const pks = (m.reacts && m.reacts[SkateChat.GOING]) || [], me = opts.me, mine = pks.includes(me);
        const at = (pk) => m.goingAt?.[pk]?.at || null;
        const nameOf = (pk) => (pk === me ? 'You' : (opts.nameOf ? opts.nameOf(pk) : 'Skater'));
        const who = (pk) => nameOf(pk) + (at(pk) ? ' ' + minSpan(at(pk)) : '');
        const order = [...pks].sort((x, y) => (x === me ? -1 : y === me ? 1 : (at(x)?.[0] ?? 9999) - (at(y)?.[0] ?? 9999)));
        const names = order.slice(0, 4).map(who).join(', ') + (pks.length > 4 ? ` and ${pks.length - 4} more` : '');
        const myAt = mine ? at(me) : null;
        const slots = SkateChat.goingSlots ? SkateChat.goingSlots(m.data) : null;
        // the time is never asked for: going is one tap, and a time can be added after (or never)
        const timeBtn = mine && slots && !opts.closed ? `<button class="going-time${myAt ? ' set' : ''}" type="button" data-going-time="1" aria-label="${myAt ? escapeHtml(`Your time: ${minSpan(myAt)}. Change it`) : 'Add the time you will be there (optional)'}">${escapeHtml(myAt ? minSpan(myAt) : 'Add your time')}</button>` : '';
        let strip = '';
        if (slots && pks.some(at)) {
            const counts = slots.slots.map(([f, t]) => pks.filter(pk => { const a = at(pk); return !!a && a[0] < t && a[1] > f; }).length);
            // the busiest stretch is named only when people overlap (two or more at once), as the whole run of it
            const most = Math.max(...counts);
            let r0 = -1, r1 = -1;
            if (most >= 2) { r0 = counts.indexOf(most); r1 = r0; while (r1 + 1 < counts.length && counts[r1 + 1] === most) r1++; }
            const peak = r0 >= 0 ? minSpan([slots.slots[r0][0], slots.slots[r1][1]]) : null;
            strip = `<div class="going-strip" role="img" aria-label="${escapeHtml(peak ? `Busiest ${peak}: ${most} there` : 'Who will be there when')}">${counts.map((n, i) => `<i class="${n ? 'n' : ''}${most >= 2 && n === most ? ' top' : ''}" style="height:${n ? Math.round(35 + 65 * n / most) : 14}%" title="${escapeHtml(`${minSpan(slots.slots[i])}: ${n} going`)}"></i>`).join('')}</div>${peak ? `<div class="going-best">Busiest ${escapeHtml(peak)}: ${most} there</div>` : ''}`;
        }
        return `<div class="going-row"><button class="going-btn${mine ? ' on' : ''}" type="button" data-going="${mine ? 0 : 1}"${opts.closed ? ' disabled' : ''} aria-pressed="${mine}">${mine ? '✓ Going' : "I'm going"}</button>${timeBtn}${pks.length ? `<span class="going-who">${pks.length} going: ${escapeHtml(names)}</span>` : ''}</div>${strip}`;
    };
    /**
     * v3.53: a group's link in a message, as a card: what it is called and the way in. No numbers and no "last active"
     * (v3.54): see chat-v2.js groupLinks.
     */
    Render.groupCard = function (inv, i) {
        const g = SkateChat.groupOf(inv);
        if (!g) return '';
        const mark = g.name.split(/\s+/).map(w => Array.from(w)[0] || '').filter(ch => /[\p{L}\p{N}]/u.test(ch)).slice(0, 2).join('').toUpperCase() || '#';
        const kind = (g.room ? 'Main room' : 'Group chat') + (g.joined ? ' · you are in it' : g.locked ? ' · needs a password' : '');
        return `<div class="gcard" role="group" aria-label="${escapeHtml(`${g.name}. ${kind}`)}"><div class="gcard-top"><span class="gcard-mark" style="--hue:${hueOf(g.gid)}" aria-hidden="true">${escapeHtml(mark)}</span><span class="gcard-who"><strong class="gcard-name">${escapeHtml(g.name)}</strong><span class="gcard-kind">${kind}</span></span></div><button class="gcard-go${g.joined ? ' in' : ''}" type="button" data-gcard="${i}">${g.joined ? 'Open' : 'Join'}</button></div>`;
    };
    /** What a message says in one short line (a reply chip, a quote). */
    function gistOf(m) {
        if (m.sticker && window.SkateStickers && SkateStickers.has(m.sticker)) return `${SkateStickers.words(m.sticker)} sticker`;
        if (m.type === 'poll' && m.data?.q) return `Poll: ${m.data.q}`.slice(0, 120);
        const t = m.type === 'image' ? '📷 Photo' : m.type === 'share' ? `📍 ${m.data?.activity || 'A session'}` : m.type === 'guide' ? `📘 ${m.data?.title || 'A guide'}` : SkateChat.plainWords(m.text);   // (v3.53: a group's link by its name)
        return t.replace(/\s+/g, ' ').slice(0, 120);
    }
    /**
     * v3.47: what a reply answers, drawn from this device's own copy of each message and never from words the
     * replier sent (older apps sent a few): a quote cannot be made up, an unsent or expired message stays gone,
     * an edit shows as edited. Whatever is not here reads "Earlier message".
     */
    Render.replyRefs = function (m, pool) {
        const ids = Array.isArray(m.re) && m.re.length ? m.re : (m.replyTo ? [m.replyTo.id || ''] : []);
        if (!ids.length) return '';
        const lines = ids.slice(0, 5).map(id => {
            const t = id && pool && pool.get(id);
            if (!t) return '<div class="reply-ref gone">↩ <em>Earlier message</em></div>';
            if (t.deleted) return '<div class="reply-ref gone">↩ <em>Message unsent</em></div>';
            if (!t.mine && t.fromPubkey && SkateChat.Mutes.has(t.fromPubkey)) return '<div class="reply-ref gone">↩ <em>From someone you muted</em></div>';
            return `<div class="reply-ref" data-ref="${escapeHtml(t.id)}">↩ <strong>${escapeHtml(t.mine ? 'You' : (t.from || 'Skater'))}</strong> ${escapeHtml(gistOf(t))}</div>`;
        });
        return lines.length > 1 ? `<div class="reply-refs">${lines.join('')}</div>` : lines.join('');
    };

    /** @name tokens: yours glows, everyone else's is tinted (text is already escaped). */
    function highlightMentions(html, myName) {
        const mine = (myName || '').toLowerCase();
        return html.replace(/@([\w.-]{2,24})/g, (tok, n) => n.toLowerCase() === mine ? `<mark class="mention me">${tok}</mark>` : `<span class="mention">${tok}</span>`);
    }

    /**
     * v3.45: message text as HTML: escaped, @mentions marked, and http(s) addresses made
     * tappable. A link always shows its whole address (no hidden target), opens in a new
     * tab, and tells the site nothing about where it came from.
     */
    function richText(text, myName, cards = null) {
        const src = String(text || '');
        const out = [];
        const re = /\bhttps?:\/\/[^\s<>"'`]+/gi;
        let last = 0, m;
        while ((m = re.exec(src))) {
            const url = m[0].replace(/[),.;:!?\]}]+$/, '');   // closing punctuation stays text
            let ok = false;
            try { const u = new URL(url); ok = u.protocol === 'https:' || u.protocol === 'http:'; } catch { /* not an address */ }
            if (!ok) continue;
            out.push(highlightMentions(escapeHtml(src.slice(last, m.index)), myName));
            if (cards && cards.has(url)) { last = m.index + url.length; re.lastIndex = last; continue; }   // v3.53: it is shown as a card below
            out.push(`<a class="msg-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer nofollow ugc">${escapeHtml(url)}</a>`);
            last = m.index + url.length;
            re.lastIndex = last;
        }
        out.push(highlightMentions(escapeHtml(src.slice(last)), myName));
        return out.join('');
    }

    /**
     * v3.45: the card that says who reacted. It hangs from a chip; when the thread redraws under it (a new
     * message, a reaction), it moves to the redrawn chip with the new names, or goes if the chip is gone.
     */
    const ReactTip = {
        el: null, at: null,
        node() {
            if (!this.el) {
                this.el = document.createElement('div');
                this.el.className = 'react-tip hidden';
                this.el.id = 'react-tip';
                this.el.setAttribute('role', 'tooltip');
                document.body.appendChild(this.el);
            }
            return this.el;
        },
        show(chip) {
            const who = chip.dataset.who, tip = this.node();
            if (!who) return;
            this.at = { mid: chip.closest('.chat-msg')?.dataset.mid, emoji: chip.dataset.react };
            tip.textContent = `${chip.dataset.react} ${who}`;
            tip.classList.remove('hidden');
            const r = chip.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
            tip.style.left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8) + 'px';
            tip.style.top = (r.top - h - 6 >= 8 ? r.top - h - 6 : r.bottom + 6) + 'px';
        },
        hide() { if (this.el) this.el.classList.add('hidden'); this.at = null; },
        refresh() {
            if (!this.el || this.el.classList.contains('hidden') || !this.at) return;
            const chip = this.at.mid && [...document.querySelectorAll(`.chat-msg[data-mid="${CSS.escape(this.at.mid)}"] .react-chip`)].find(c => c.dataset.react === this.at.emoji);
            if (chip) this.show(chip); else this.hide();
        }
    };

    const ttlLabel = (s) => ({ 3600: '1 hour', 86400: '1 day', 604800: '1 week' }[s] || 'off');

    /** "You, Ann and Ben" (at most eight names, then "and N more"). */
    function namesList(names) {
        const shown = names.slice(0, 8), more = names.length - shown.length;
        if (more > 0) return `${shown.join(', ')} and ${more} more`;
        return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : (shown[0] || '');
    }
    /** Who reacted, by name: you first, then everyone else in the order they reacted. */
    function reactorNames(pks, me, nameOf) {
        const mine = pks.includes(me);
        const others = pks.filter(pk => pk !== me).map(pk => nameOf(pk));
        return (mine ? ['You'] : []).concat(others);
    }

    Render.msg = function (m, isDm, opts = {}) {
        let cls = 'chat-msg';
        if (m.mine) cls += ' mine';
        if (m.system) cls += ' system';
        if (m.type === 'share') cls += ' share';
        if (m.type === 'guide') cls += ' share guide-share';
        if (opts.cont) cls += ' cont';
        if (m.mention) cls += ' mentions-me';
        if (m.deleted) {
            return `<div class="${cls} deleted" data-mid="${escapeHtml(m.id)}"><div class="bubble">Message unsent</div></div>`;
        }
        // v3.48: a sticker (only its name travelled) is a picture from this app's own copy, with no bubble; a name this
        // copy does not list (yet) shows the words it came with
        const stkUrl = m.sticker && window.SkateStickers ? SkateStickers.url(m.sticker) : null;
        if (stkUrl) cls += ' sticker-msg';

        // v3.46: in a request (someone you have not accepted), links stay text and photos stay hidden
        // v3.53: a link to a group of this app shows as a card of that group (two at most), and its long address goes
        const links = m.type === 'chat' && !m.system && !stkUrl && !opts.request ? SkateChat.groupLinks(m.text).slice(0, 2) : [];
        const cards = links.map((l, i) => ({ url: l.url, html: Render.groupCard(l.inv, i) })).filter(c => c.html);
        let content = opts.request ? highlightMentions(escapeHtml(m.text || ''), opts.myName) : richText(m.system ? sysWords(m) : m.text || '', opts.myName, cards.length ? new Set(cards.map(c => c.url)) : null);
        if (cards.length) { cls += ' has-gcard'; content = `${content.trim() ? `<div class="gcard-words">${content.trim()}</div>` : ''}${cards.map(c => c.html).join('')}`; }
        if (m.type === 'share' && m.data) {
            const loc = m.data.location;
            const town = String(m.data.city || 'Toronto').slice(0, 40);   // rode the wire — clamp it
            const locLink = loc ? `<a href="${mapsUrl(loc, town)}" target="_blank" rel="noopener" title="Directions in Google Maps">${escapeHtml(loc)} ↗</a>` : '';
            const from = escapeHtml(fmtClock(m.data.time)), to = escapeHtml(fmtClock(m.data.endTime));   // v3.51: escaped like the rest (a "time" sent by anyone was put into the page as it was)
            content = `<strong>${escapeHtml(m.data.activity)}</strong><br>${locLink}<br>${escapeHtml(m.data.date || '')}${from ? ' · ' + from : ''}${to ? '–' + to : ''}`;
            // Paid heads-up on shared cards (price sanitized — it rode the wire)
            if (m.data.paid) {
                const p = Number(m.data.price);
                const priceTxt = Number.isFinite(p) && p > 0 && p < 1000 ? `$${p % 1 ? p.toFixed(2) : p}` : 'fee applies';
                content += `<br><span class="share-paid-badge" title="This venue charges. Check their site for exact rates by age.">Paid session · ${priceTxt}</span>`;
            }
            if (m.data.note) content += `<br><span class="share-note">${escapeHtml(String(m.data.note).slice(0, 120))}</span>`;
            const offUrl = httpOnly(m.data.official);
            // v3.51: the link names where it really goes (the sender's own words used to name it)
            if (offUrl) content += `<br><a class="share-official" href="${escapeHtml(offUrl)}" target="_blank" rel="noopener">Verify on ${escapeHtml(hostOf(offUrl))} ↗</a>`;
            if (m.data.programId) content += `<br><span class="share-open" data-open-program="${escapeHtml(m.data.programId)}">Open in Programs →</span>`;
        } else if (m.type === 'image' && opts.request) {
            content = '<span class="msg-hidden-photo">📷 Photo hidden until you accept</span>';
        } else if (m.type === 'image' && m.data && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(m.data.src || '')) {
            content = `<img class="msg-img" src="${m.data.src}" alt="photo" loading="lazy">`;
        } else if (m.type === 'guide' && m.data) {
            const cat = CFG.guideCategories[m.data.category];
            content = `<strong>${escapeHtml(m.data.title)}</strong>` +
                (cat ? `<br><span class="guide-cat">${cat.emoji} ${escapeHtml(cat.name)}</span>` : '') +
                (m.data.excerpt ? `<br><em>“${escapeHtml(m.data.excerpt)}”</em>` : '') +
                `<br><span class="share-open" data-open-guide="${escapeHtml(m.data.guideId || '')}">Read the guide →</span>`;
        }
        if (stkUrl) content = `<img class="sticker" src="${stkUrl}" alt="${escapeHtml(SkateStickers.label(m.sticker))} sticker" data-words="${escapeHtml(m.text || '')}" width="160" height="160" decoding="async" draggable="false">`;
        else if (m.type === 'poll' && m.data?.opts) content = Render.poll(m, opts);
        if (m.type === 'share' && m.data) content += Render.going(m, opts);

        const tick = !m.mine ? '' :
            m.status === 'pending' ? '<span class="msg-tick pending" title="Sending…">⏳</span>' :
            m.status === 'failed' ? (m.payload ? '<span class="msg-tick failed" title="Not delivered. Tap the message to retry.">⚠ retry</span>' : '<span class="msg-tick failed" title="Not delivered. Send the photo again.">⚠ not sent</span>') :
            '<span class="msg-tick" title="Delivered to relays">✓</span>';

        const sender = (!m.mine && !m.system && !opts.cont)
            ? `<div class="sender" ${m.fromPubkey ? `data-pk="${m.fromPubkey}"` : ''} data-name="${escapeHtml(m.from || 'Skater')}" title="Tap for message / mute">${!isDm ? hueDot(m.fromPubkey) : ''}${escapeHtml(m.from || 'Skater')}</div>`
            : '';
        // v3.8: reaction chips under the bubble; yours are outlined, tap to toggle
        const reacts = Object.entries(m.reacts || {}).filter(([e, pks]) => pks && pks.length && !String(e).startsWith('__'));   // (__going is not a reaction)
        const reactsHtml = reacts.length
            ? `<div class="reacts">${reacts.map(([emoji, pks]) => {
                const mine = opts.me && pks.includes(opts.me);
                // v3.45: who reacted, for the hover card and screen readers (hold the chip on a phone)
                const who = namesList(reactorNames(pks, opts.me, opts.nameOf || ((pk) => 'Skater ' + pk.slice(0, 4))));
                return `<button class="react-chip${mine ? ' mine' : ''}" type="button" data-react="${escapeHtml(emoji)}" data-who="${escapeHtml(who)}" aria-label="${escapeHtml(`${emoji} from ${who}. ${mine ? 'Tap to take yours back.' : 'Tap to add yours.'}`)}">${emoji} ${pks.length}</button>`;
            }).join('')}</div>`
            : '';

        return `
            <div class="${cls}" data-mid="${escapeHtml(m.id)}"${m.localId ? ` data-local="${m.localId}"` : ''}>
                ${sender}
                <div class="bubble">${Render.replyRefs(m, opts.pool)}${content}${m.system ? '' : `<span class="msg-time">${SkateSettings.formatWhen(m.ts)}${m.edited ? '<span class="msg-edited"> · edited</span>' : ''}${tick}</span>`}</div>
                ${reactsHtml}
            </div>`;
    };

    /** Today / Yesterday / Tue, Oct 7 (with the year once it differs). */
    function dayLabel(ts) {
        const d = new Date(ts), today = new Date(), yest = new Date();
        yest.setDate(today.getDate() - 1);
        if (d.toDateString() === today.toDateString()) return 'Today';
        if (d.toDateString() === yest.toDateString()) return 'Yesterday';
        return d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
    }

    /**
     * A thread as HTML: a "Load earlier" button, a separator per day, and
     * consecutive messages from one person within five minutes grouped
     * under one name.
     */
    /**
     * v3.47.3: paint the thread without remaking what did not change. A piece whose HTML is the same keeps its very
     * element, and a photo keeps its element even when its message changes (the ⏳ becoming ✓): a remade <img> is
     * empty until it is decoded again (slow on a phone), so every update while a photo went out made the thread jump.
     * A new photo grows as it decodes; if the reader was at the bottom, the thread stays there.
     */
    /** v3.48: change a node only when its words (or markup) differ: an update that rewrites the same thing still repaints. */
    const setText = (node, text) => { if (node.textContent !== text || node.__html !== undefined) { node.textContent = text; node.__html = undefined; } };
    const setHtml = (node, html) => { if (node.__html !== html) { node.innerHTML = html; node.__html = html; } };
    function paintThread(box, items, stick) {
        const old = new Map();
        for (const node of box.children) if (node.__key) old.set(node.__key, node);
        const keep = new Set(items.filter(it => old.get(it.key)?.__html === it.html).map(it => old.get(it.key)));
        const imgs = new Map();
        for (const node of box.children) if (!keep.has(node)) node.querySelectorAll('img.msg-img, img.sticker').forEach(im => imgs.set(im.getAttribute('src'), im));
        const nodes = items.map(({ key, html }) => {
            const was = old.get(key);
            if (was && keep.has(was)) return was;
            const t = document.createElement('template');
            t.innerHTML = html;
            const node = t.content.firstElementChild;
            node.__key = key; node.__html = html;
            // v3.49.1: a sticker keeps its <img> too (yours went ⏳ to ✓ and its picture flashed while it was decoded again)
            node.querySelectorAll('img.msg-img, img.sticker').forEach(im => {
                const src = im.getAttribute('src'), had = imgs.get(src);
                if (had) { im.replaceWith(had); imgs.delete(src); }
                else if (stick && im.classList.contains('msg-img')) im.addEventListener('load', () => { if (S.chatAtBottom !== false) box.scrollTop = box.scrollHeight; }, { once: true });
            });
            return node;
        });
        nodes.forEach((node, i) => { const cur = box.children[i]; if (cur !== node) box.insertBefore(node, cur || null); });
        while (box.children.length > nodes.length) box.lastElementChild.remove();
    }

    function renderThread(visible, isDm, conv, chatState, unreadFrom = 0) {
        const parts = [];
        const me = chatState.myPublicKey;
        const pool = { get: (id) => SkateChat.msgById(conv?.messages, id) };   // v3.47: what replies quote, by id (v3.51: the chat's own index, no map built per draw)
        // a reactor's name: the room's roster, the DM thread's name, any name known elsewhere, else a short tag
        const nameOf = (pk) => (conv?.roster?.[pk]?.name) || (isDm && pk === chatState.activeDmRecipient ? conv?.name : null) || SkateChat.nameOf(pk) || `Skater ${pk.slice(0, 4)}`;
        // v3.45: a "New messages" line above the first one that arrived since this conversation was last read
        // (none when everything here is new: the line would only say what the top of the thread already does)
        let lineAt = -1;
        if (unreadFrom > 0) {
            lineAt = visible.findIndex(m => !m.mine && !m.system && !m.deleted && m.ts > unreadFrom);
            if (lineAt <= 0) lineAt = -1;
        }
        if (visible.length && conv && !conv.historyDone) {
            parts.push({ key: 'le', html: `<div class="load-earlier-wrap"><button class="load-earlier" type="button" data-load-earlier${conv.loadingOlder ? ' disabled' : ''}>${conv.loadingOlder ? 'Loading…' : CFG.actions.loadEarlier.label}</button></div>` });
        }
        let prevDay = null, prevKey = null, prevTs = 0;
        for (let i = 0; i < visible.length; i++) {
            const m = visible[i];
            const day = new Date(m.ts).toDateString();
            if (day !== prevDay) { parts.push({ key: 'd:' + day, html: `<div class="chat-day"><span>${escapeHtml(dayLabel(m.ts))}</span></div>` }); prevDay = day; prevKey = null; }
            const key = m.system ? null : (m.mine ? 'me' : (m.fromPubkey || m.from || 'them'));
            if (i === lineAt) { parts.push({ key: 'u', html: '<div class="chat-unread" id="chat-unread-line"><span>New messages</span></div>' }); prevKey = null; }
            // v3.48: people joining or leaving in a row read as one line ("Ann, Ben and 3 others joined")
            if (isJoinLine(m)) {
                let j = i;
                while (j + 1 < visible.length && j + 1 !== lineAt && isJoinLine(visible[j + 1]) && new Date(visible[j + 1].ts).toDateString() === day) j++;
                if (j > i) { parts.push({ key: 'j:' + m.id, html: Render.joinRun(visible.slice(i, j + 1)) }); prevKey = null; prevTs = visible[j].ts; i = j; continue; }
            }
            const cont = !!key && key === prevKey && (m.ts - prevTs) < 5 * 60000;
            // (a photo is keyed by its photo id, the same while it goes out and once it is sent)
            parts.push({ key: m.attachId ? 'a:' + m.attachId : 'm:' + m.id, html: Render.msg(m, isDm, { cont, me, myName: chatState.myName, nameOf, pool, request: isDm && chatState.activeIsRequest, closed: !isDm && !!conv?.closed }) });
            prevKey = key; prevTs = m.ts;
        }
        return parts;
    }
    const JOIN_LINE = / (joined|left) the group$/;
    const isJoinLine = (m) => !!(m && m.system && !m.deleted && JOIN_LINE.test(m.text || ''));
    /** The app's own lines as this reader would say them: mine are "You joined the group" (v3.56). */
    const sysWords = (m) => (m.mine ? String(m.text || '').replace(/^.* (joined|left|created) the group$/, 'You $1 the group') : String(m.text || ''));
    /** Who, in a few words: "Ann", "Ann and Ben", "Ann, Ben and Cal", "Ann, Ben and 3 others". */
    function fewNames(list) {
        const u = [...new Set(list)];
        if (u.length < 2) return u[0] || 'Someone';
        if (u.length <= 3) return `${u.slice(0, -1).join(', ')} and ${u[u.length - 1]}`;
        return `${u.slice(0, 2).join(', ')} and ${u.length - 2} others`;
    }
    /** v3.48: a run of "joined" / "left" lines as one ("Ann, Ben and 3 others joined · Cal left"); every line is in its title. */
    Render.joinRun = function (run) {
        // v3.56: person by person, in the order it happened, and what is said is where they stand at the end. It was everyone
        // who joined, then everyone who left: someone who left and came back read "Cal joined · Cal left", as if gone
        const who = new Map();
        run.forEach(m => {
            const x = JOIN_LINE.exec(m.text), name = m.text.slice(0, x.index), pk = m.fromPubkey || name;
            const p = who.get(pk) || { first: x[1] };
            p.name = m.mine ? 'You' : name; p.last = x[1];
            who.set(pk, p);
        });
        const bits = [];
        for (const [first, last, words] of [['joined', 'joined', 'joined'], ['left', 'joined', 'left and came back'], ['joined', 'left', 'joined and left'], ['left', 'left', 'left']]) {
            const names = [...who.values()].filter(p => p.first === first && p.last === last).map(p => p.name);
            if (names.length) bits.push(`${fewNames(names)} ${words}`);
        }
        return `<div class="chat-msg system join-run" data-mid="${escapeHtml(run[0].id)}" title="${escapeHtml(run.map(m => m.text).join('\n'))}"><div class="bubble">${escapeHtml(bits.join(' · '))}</div></div>`;
    };

    Render.activeChat = function (chatState) {
        if (!S.chatOpen) return;
        const { activeGroup, viewMode, activeDmThread, activeDmRecipient } = chatState;
        const msgs = $('chat-messages');
        // v3.49.1: follow new messages only while the reader is right at the bottom. "Near" (80 px) pulled anyone who had
        // scrolled up a little straight back down at the next update; the scroll handler now says where the reader is.
        const gap = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight;
        // v3.49.1: and not under an open menu: a message's menu closes when what it hangs from moves, so a new message
        // arriving while you reacted pulled the thread and shut the menu (the pill says what came instead)
        const menuOnThread = Popover.isOpen() && !!Popover.anchor && msgs.contains(Popover.anchor);
        const nearBottom = !menuOnThread && (S.followNext || (S.chatAtBottom === false ? gap < 2 : gap < 80));
        S.followNext = false;                // (set when you send something: your own message always shows)

        let convKey = null, visible = [];

        const hint = $('chat-privacy-hint');
        const cloud = SkateSettings.get('remoteModeration') !== false;
        // v3.48: write only what changed (every update used to rewrite the header, the hint and the member chips)
        const hintAs = (text, cls) => { if (text !== null && hint.textContent !== text) hint.textContent = text; if (hint.className !== cls) hint.className = cls; };
        if (viewMode === 'dm' && activeDmThread) {
            hintAs('Private message. Sealed: no relay can see who it is from or to, or read it. Never sent to any third party (on-device word filter only).', 'chat-privacy-hint private');
        } else if (activeGroup && activeGroup.listed) {
            hintAs('Public group: anyone can find it in New, join and read everything here. Nobody moderates it.' + (cloud ? ' Messages are checked by a third-party profanity filter before sending.' : ''), 'chat-privacy-hint public');
        } else if (activeGroup && !activeGroup.isPublic) {
            hintAs('Private group. Never sent to any third party (on-device word filter only).', 'chat-privacy-hint private');
        } else if (activeGroup) {
            hintAs(cloud
                ? 'Public room. Messages are checked by a third-party profanity filter before sending (switch it off in Settings).'
                : 'Public room. On-device word filter only (the cloud check is off in Settings).', 'chat-privacy-hint public');
        } else {
            hintAs(null, 'chat-privacy-hint hidden');
        }
        if (viewMode === 'dm' && activeDmThread) {
            convKey = 'dm:' + activeDmRecipient;
            setHtml($('chat-title'), `${hueDot(activeDmRecipient)}${escapeHtml(activeDmThread.name)} <span class="pk-tag" title="Identity tag: the same tag is the same person, whatever they rename themselves">${shortPk(activeDmRecipient)}</span>`);
            const dttl = SkateChat.ttlOf('dm', activeDmRecipient);
            setText($('chat-status-text'), (chatState.activeIsRequest ? 'Waiting in Pending' : SkateChat.Mutes.has(activeDmRecipient) ? 'Muted. You will not be pinged.' : 'Private message') + (dttl ? ` · disappears after ${ttlLabel(dttl)}` : ''));
            $('members-bar').classList.add('hidden');
            visible = activeDmThread.messages || [];
            paintThread(msgs, visible.length
                ? renderThread(visible, true, activeDmThread, chatState, S.unreadMark?.key === convKey ? S.unreadMark.ts : 0)
                : [{ key: 'empty', html: '<div class="chat-empty"><p>Start a private conversation. It reaches them even if they are offline now.</p></div>' }], nearBottom || convKey !== S.lastRenderedConv);
            $('chat-input').placeholder = `Message ${activeDmThread.name}…`;
            $('btn-chat-photo').classList.toggle('hidden', !!chatState.activeIsRequest);
        } else if (activeGroup) {
            convKey = 'g:' + activeGroup.id;
            setText($('chat-title'), `${activeGroup.emoji || (activeGroup.hasPassword ? '🔐' : activeGroup.isPublic ? '🌐' : '🔒')} ${activeGroup.name || 'Skating Group'}`);
            const status = SkateChat.getConnectionStatus();
            const shut = !activeGroup.isPublic && !!activeGroup.closed;   // v3.47: removed, or moved on without this device
            const gttl = activeGroup.isPublic || shut ? 0 : SkateChat.ttlOf('group', activeGroup.id);
            setText($('chat-status-text'), `#${activeGroup.id.slice(0, 6).toUpperCase()} • ${shut ? 'closed' : status}${gttl ? ` · disappears after ${ttlLabel(gttl)}` : ''}`);

            visible = (activeGroup.messages || []).filter(m => m.mine || !SkateChat.Mutes.has(m.fromPubkey));
            paintThread(msgs, visible.length
                ? renderThread(visible, false, activeGroup, chatState, S.unreadMark?.key === convKey ? S.unreadMark.ts : 0)
                : [{ key: 'empty', html: '<div class="chat-empty"><p>No messages yet. Say hi.</p></div>' }], nearBottom || convKey !== S.lastRenderedConv);

            if (shut) $('members-bar').classList.add('hidden'); else Render.members(activeGroup.id);
            $('chat-input').placeholder = 'Type a message…';
            $('btn-chat-photo').classList.toggle('hidden', !!activeGroup.isPublic);   // v3.46: photos in DMs and custom groups, never the default rooms
        } else {
            // conversation vanished (left the group elsewhere) — back to list
            S.chatOpen = false;
            Render.conversations(chatState);
            return;
        }

        ReactTip.refresh();
        // v3.46: a conversation waiting in Pending: read it, then accept, block or delete before you can answer
        const reqBar = $('chat-request-bar');
        const isReq = viewMode === 'dm' && !!chatState.activeIsRequest;
        reqBar.classList.toggle('hidden', !isReq);
        // v3.47: a group I was removed from (or that moved on without this device): read only, with a way to delete it
        const closed = viewMode !== 'dm' && activeGroup && !activeGroup.isPublic ? activeGroup.closed : null;
        $('chat-closed-bar').classList.toggle('hidden', !closed);
        if (closed) $('chat-closed-text').textContent = closed === 'removed'
            ? `${activeGroup.closedBy || 'Someone'} removed you from this group. What was said before stays here; nothing new reaches you.`
            : `This group has a new key and this device was not given it. Ask ${activeGroup.closedBy || 'the person who made it'} to invite you again.`;
        if (closed && (S.replyTos.length || S.editing)) Actions.clearReply();
        $('chat-input-bar').classList.toggle('hidden', isReq || !!closed);
        // v3.48: the pinned message (DMs and your own groups), stickers anywhere you can write, search kept across updates
        const pk_ = viewMode === 'dm' ? activeDmRecipient : activeGroup?.id, kind_ = viewMode === 'dm' ? 'dm' : 'group';
        Render.pinBar(kind_, pk_, viewMode === 'dm' ? activeDmThread : activeGroup);
        $('btn-chat-sticker').classList.toggle('hidden', !!isReq || !!closed || !window.SkateStickers);
        if (window.SkateStickers && !$('btn-chat-sticker').dataset.drawn && SkateStickers.has('love')) {
            $('btn-chat-sticker').innerHTML = `<img src="${SkateStickers.url('love')}" alt="" width="28" height="28" draggable="false">`;
            $('btn-chat-sticker').dataset.drawn = '1';
        }
        if (S.chatFind && S.chatFind.conv === convKey) Actions.searchMark(false); else if (S.chatFind) Actions.closeSearch();
        if (isReq) $('chat-request-text').textContent = `${activeDmThread.name || 'Someone'} wants to message you. Photos and links stay off until you accept.`;
        // scroll position + jump-to-latest pill
        S.lastVisibleCount = visible.length;
        if (convKey !== S.lastRenderedConv) {
            boxFor(convKey);           // v3.56 (however this conversation came to be open)
            S.lastRenderedConv = convKey;
            S.chatAtBottom = null;     // v3.49.1: where the reader is in this one is not known until they scroll
            membersExpanded = false;   // fresh conversation → collapsed member bar
            S.jumpBase = visible.length;
            msgs.scrollTop = msgs.scrollHeight;
            // v3.45: with a "New messages" line, start from it (a little of what came before shows above it)
            const line = $('chat-unread-line');
            if (line && line.offsetTop > msgs.clientHeight * 0.6) msgs.scrollTop = Math.max(0, line.offsetTop - 48);
            $('jump-pill').classList.add('hidden');
        } else if (nearBottom) {
            msgs.scrollTop = msgs.scrollHeight;
            S.jumpBase = visible.length;
            $('jump-pill').classList.add('hidden');
        } else {
            const fresh = visible.length - S.jumpBase;
            if (fresh > 0) {
                $('jump-pill').textContent = `↓ ${fresh} new message${fresh > 1 ? 's' : ''}`;
                $('jump-pill').classList.remove('hidden');
            }
        }
    };

    // Busy rooms were flooding the bar (and phones) with chips — show a
    // couple, tuck the rest behind "+N more". Collapses again per convo.
    let membersExpanded = false;
    const MEMBERS_CAP = 2;

    Render.members = function (groupId) {
        const roster = SkateChat.getRoster(groupId);
        $('members-bar').classList.remove('hidden');
        const ml = $('members-list');
        // v3.48: remade only when what it shows changed. It was remade on every update, and in v3.47 every "here" or
        // "bye" from anyone reordered it (online first, the latest first) or took a chip away and put it back: on a phone
        // the two names in the bar kept flickering.
        const sig = JSON.stringify([groupId, membersExpanded, roster.map(r => [r.pubkey, r.name, r.muted])]);
        if (ml.__sig === sig) return;
        ml.__sig = sig;
        ml.classList.toggle('expanded', membersExpanded);
        ml.innerHTML = '';
        if (!roster.length) {
            ml.appendChild(el('span', { class: 'members-solo' }, ['Just you so far. Messages wait here for whoever joins.']));
            return;
        }
        const shown = membersExpanded ? roster : roster.slice(0, MEMBERS_CAP);
        shown.forEach(r => {
            const chip = el('button', {
                class: 'member-chip' + (r.muted ? ' is-muted' : ''),
                dataset: { pk: r.pubkey, name: r.name },
                title: `${r.name}: message or mute`
            });
            chip.innerHTML = `${hueDot(r.pubkey)}${escapeHtml(r.name)}${r.muted ? ' 🔇' : ''}`;
            ml.appendChild(chip);
        });
        if (roster.length > MEMBERS_CAP) {
            const more = el('button', {
                class: 'members-more-btn',
                title: membersExpanded ? 'Collapse the member list' : 'Show every member'
            }, [membersExpanded ? 'Show less' : `+${roster.length - MEMBERS_CAP} more`]);
            more.onclick = (e) => {
                e.stopPropagation();
                membersExpanded = !membersExpanded;
                Render.members(groupId);
            };
            ml.appendChild(more);
        }
    };

    Render.discoverRooms = function (chatState) {
        const rooms = SkateChat.getPublicRooms();
        const joinedIds = Object.keys(chatState.publicRooms || {});
        const wrap = $('discover-rooms');
        const cards = [];                                  // v3.50.2: kept when unchanged (see keepRows)
        Object.entries(rooms).forEach(([key, room]) => {
            const secret = chatState.publicRoomSecrets?.[key];
            const roomId = secret ? SkateChat.Crypto.deriveGroupId(secret) : null;
            const isJoined = roomId && joinedIds.includes(roomId);

            const card = el('div', { class: 'room-card' + (isJoined ? ' joined' : ''), dataset: { room: key } });
            card.innerHTML = `
                <span class="room-emoji">${room.emoji}</span>
                <div class="room-info">
                    <div class="room-name">${escapeHtml(room.name)}</div>
                    <div class="room-desc">${escapeHtml(room.desc)}</div>
                    ${isJoined ? '<div class="room-members">✓ Joined</div>' : ''}
                </div>
                <span class="room-cta">${isJoined ? 'Open →' : 'Join →'}</span>`;
            if (isJoined && roomId) {
                card.appendChild(el('button', {
                    class: 'btn-icon room-leave', title: `Leave ${room.name}`,
                    dataset: { leave: roomId, roomName: room.name }
                }, ['✕']));
            }
            cards.push(card);
        });
        keepRows(wrap, cards, (n) => n.dataset.room);
    };

    Render.sharePicker = function (ctx) {
        $('share-title').textContent = ctx.type === 'guide' ? 'Share the guide to…' : 'Share the session to…';
        const list = $('share-dest-list');
        list.innerHTML = '';
        const convs = SkateChat.getConversations().filter(c => !(c.kind === 'dm' && c.muted));
        $('share-empty').classList.toggle('hidden', !!convs.length);
        convs.forEach(c => {
            const li = el('li', { class: 'conv-item share-dest', dataset: { kind: c.kind, id: c.id, name: c.name } });
            const icon = el('span', { class: 'conv-icon' });
            if (c.kind === 'dm') icon.innerHTML = hueDot(c.id); else icon.textContent = c.emoji || '👥';
            li.append(icon, el('div', { class: 'conv-info' }, [el('strong', {}, [c.name])]));
            list.appendChild(li);
        });
    };

    Render.settings = function () {
        const fmt = SkateSettings.get('timeFormat');
        const theme = themeSetting();   // resolved: unchosen 'system' shows as Light
        $$('#settings-timefmt button').forEach(b => b.classList.toggle('active', b.dataset.fmt === fmt));
        $$('#settings-chattext button').forEach(b => b.classList.toggle('active', b.dataset.ctext === (SkateSettings.get('chatText') || 'm')));   // v3.48
        $$('#settings-theme button').forEach(b => b.classList.toggle('active', b.dataset.theme === theme));
        $$('#settings-sections button').forEach(b => b.classList.toggle('active', SkateSettings.get(b.dataset.vis) !== false));
        // privacy toggles: 'active' means the setting equals its `on` value
        $$('#settings-privacy button').forEach(b => {
            const def = CFG.privacyToggles.find(t => t.id === b.dataset.priv);
            const val = SkateSettings.get(def.id);
            const effective = val == null ? !!def.default : val;
            b.classList.toggle('active', effective === def.on);
        });
    };

    /* ---------- Weather chip (Open-Meteo) ---------- */
    Render.weather = function () {
        const chip = $('weather-chip');
        const w = SkateWeather.current;
        if (!w) { chip.classList.add('hidden'); return; }
        chip.classList.remove('hidden');
        const label = /^my location$/i.test(w.label || '') ? 'near you' : (w.label || '');
        chip.textContent = `${w.emoji} ${w.temp}°`;
        chip.appendChild(el('span', { class: 'wx-spot' }, [` · ${label.length > 18 ? label.slice(0, 17) + '…' : label}`]));
        const old = Date.now() - w.at > 45 * 60000 ? ` As of ${SkateSettings.formatTime(w.at)}.` : '';      // v3.22: a kept reading says its time
        chip.title = `${w.text} in ${w.label}: ${w.temp}°C, feels like ${w.feels}°C.${old} Tap to pick another spot (Open-Meteo).`;
    };

    /* ---------- Rinks and map: one view for the map, distances and your rinks ---------- */
    /** Municipality of a rinks.json entry: Toronto for City rinks, else the feed's city or district. */
    function rinkCity(r) {
        return r.source === 'city' ? 'Toronto' : (CFG.sourceInfo[r.externalSource]?.city || r.district || 'Toronto');
    }
    /** The Where cities apply to the rink list and the map too (your rinks always show). */
    function rinkInScope(r) {
        if (!S.cities.length) return true;       // v3.23: the city pill is the only say (the sheet had a picker of its own)
        return S.cities.includes(rinkCity(r)) || (SkateSettings.get('myRinks') || []).includes(String(r.locationid));
    }

    /** Lower case, no accents or punctuation: "Étienne-Brûlé" is found by "etienne brule". */
    const foldText = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’‘`´]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();      // "Joshua's", "Joshua’s" and "joshuas" are one word
    const rinkHay = new WeakMap();   // rink → its searchable text, built once
    /** The rink search: every word typed must appear in the name, area, city, address or postal code. */
    function rinkMatchesQuery(r, q) {
        if (!q) return true;
        let hay = rinkHay.get(r);
        if (!hay) rinkHay.set(r, hay = `${foldText(`${r.name} ${Array.isArray(r.aka) ? r.aka.join(' ') : ''} ${r.district || ''} ${rinkCity(r)} ${r.address || ''} ${r.postal || ''}`)} ${foldText(r.postal).replace(/ /g, '')}`);
        return q.split(' ').every(word => hay.includes(word));
    }
    const rinksQuery = () => foldText($('rinks-search').value);
    /** v3.23: the distance in force on the map: the "Within N km" filter, once there is a spot to measure from. */
    const mapRadius = () => (S.radius && SkateGeo.getUserLocation() ? S.radius : null);
    /**
     * What the map and the list both show. v3.23: the same filters as the schedule decide it: the cities,
     * indoor or outdoor (the pill) and the distance. A name typed in the search looks past the distance:
     * someone looking for one rink by name wants to find it wherever it is.
     */
    function rinkShown(r, q = rinksQuery(), user = SkateGeo.getUserLocation()) {
        if (!rinkInScope(r) || !rinkMatchesQuery(r, q)) return false;
        if (S.ice !== 'all' && !(r.kinds || []).includes(S.ice)) return false;
        if (!q && S.radius && user) {
            if (r.lat == null) return false;
            if (SkateGeo.distanceKm(user, { lat: r.lat, lng: r.lng }) > S.radius) return false;
        }
        return true;
    }

    /**
     * v3.12.1: how well a rink answers the search, lower first. A rink whose NAME holds the
     * words comes before one that is merely in that area: typing "scarborough" used to open
     * on Agincourt Recreation Centre (A to Z inside the district) with Scarborough Arena
     * Gardens further down. Assumes rinkMatchesQuery(r, q) is already true.
     */
    function rinkRank(r, q) {
        if (!q) return 0;
        const words = q.split(' ');
        const name = foldText(r.name);
        if (name === q) return 0;
        if (name.startsWith(q)) return 1;
        if (words.every(w => name.includes(w))) return name.split(' ').some(part => part.startsWith(words[0])) ? 2 : 3;
        const aka = Array.isArray(r.aka) ? foldText(r.aka.join(' ')) : '';
        if (aka && words.every(w => aka.includes(w))) return 4;                    // its other name
        const area = foldText(`${r.district || ''} ${rinkCity(r)}`);
        if (words.every(w => area.includes(w))) return 5;                          // in that district or city
        return 6;                                                                  // its street, its postal code, or words spread over several of these
    }

    /* v3.12.1: rows are built once and kept. A keystroke in the search only decides which rows
       show and in what order, then moves the existing nodes; a row is rebuilt only when what
       it says has changed (its signature). Before, every letter rebuilt up to 80 rows. */
    const rinkRowCache = new Map();    // rink key → { sig, node }
    let rinkRowsFor = null;            // the rink list the cache belongs to
    let rinkScopeSig = '', rinkListQuery = null;
    let rinkListSig = null;            // what the list shows now, in order: unchanged → the DOM is not touched
    let rinkRowBuilds = 0;             // rows (re)built so far: a rebuilt row means the DOM must take it
    function rinkRowNode(r, mine) {
        const key = String(r.locationid);
        const sp = upcomingSplit(key);                             // everything coming up here
        const m = matchSplit(key);                                 // v3.23: what the filters leave of it
        const sessions = S.paidVisible ? m.free + m.paid : m.free;
        const flag = rinkAlert(key);                               // v3.27: the alert the list shows for this rink's next sessions
        const starred = mine.has(key);
        const season = seasonWord(r);                              // v3.12: a seasonal rink that is not open right now
        const also = Array.isArray(r.aka) && typeof r.aka[0] === 'string' ? r.aka[0] : '';
        const meta = [
            r.km != null ? SkateGeo.fmtKm(r.km) : null,
            r.address || null,
            (r.kinds || []).map(k => k === 'indoor' ? 'indoor' : 'outdoor').join(' + ') || null,
            r.paid ? 'paid' : null,
            lendNextAt(key),                                      // v3.11: the lending van's next visit here
            ...(factsFor(key) ? factsBits(factsFor(key)) : [])   // v3.7: rentals / admission / helmets from the rink's site
        ].filter(Boolean).join(' · ');
        const total = sp.free + sp.paid;
        const label = sessions ? `${sessions} session${sessions === 1 ? '' : 's'}` : (m.paid ? `${m.paid} paid` : (total ? 'None match' : 'No sessions'));
        const seasonTitle = season ? ((r.seasonal && typeof r.seasonal.quote === 'string' && r.seasonal.quote) ? `Its page says: “${r.seasonal.quote.slice(0, 170)}”` : season) : '';
        const akaTitle = also ? (r.aka.length > 1 ? `Also known as ${r.aka.join(', ')}` : `Also known as ${also}`) : '';
        const flagWhen = flag ? alertDay(flag.day) : '';
        const alertText = !flag ? '' : flag.level === 'closed' ? `likely closed${flagWhen === 'today' ? '' : ' ' + flagWhen.replace(/^on /, '')}` : 'alert';
        const alertTitle = !flag ? '' : `${flag.label}${flag.n ? `, ${flagWhen}` : ''}${flag.said ? `: ${flag.said}` : ''}. The sessions in the list say more.`;
        const dead = !sessions && !m.paid;
        const why = !total && typeof r.why === 'string' ? r.why : '';     // v3.57: what its own page gives as the reason
        const sig = [r.name, also, akaTitle, season, seasonTitle, meta, why, label, total, dead ? 1 : 0, starred ? 1 : 0, alertText, alertTitle].join('\u0001');
        const hit = rinkRowCache.get(key);
        if (hit && hit.sig === sig) return hit.node;

        // The whole row shows the rink on the map (the delegate lets the
        // sessions and star buttons win first); Enter/Space does the same.
        const node = el('div', { class: 'rink-row' + (starred ? ' starred' : '') + (flag ? ' has-alert' : ''), dataset: { mapFocus: key }, role: 'button', tabindex: '0', title: 'Show on the map' });
        node.onkeydown = (e) => {
            if (e.target !== node || (e.key !== 'Enter' && e.key !== ' ')) return;
            e.preventDefault();
            SkateMap.focusRink(key);
            node.classList.add('focused'); setTimeout(() => node.classList.remove('focused'), 1600);
        };
        node.appendChild(el('div', { class: 'rink-info' }, [
            el('strong', {}, [r.name,
                ...(also ? [el('span', { class: 'rink-aka', title: akaTitle }, [` (${also})`])] : []),
                ...(season ? [el('span', { class: 'rink-season', title: seasonTitle }, [season])] : []),
                ...(flag ? [el('span', { class: 'rink-alert' + (flag.level === 'closed' ? ' shut' : ''), title: alertTitle }, [alertText])] : [])]),
            el('span', { class: 'rink-meta' }, [meta]),
            ...(why ? [el('span', { class: 'rink-meta rink-why' }, [why])] : [])
        ]));
        const sessionsBtn = el('button', {
            class: 'btn-small rink-sessions', dataset: { locFilter: key, locName: r.name },
            title: !dead ? 'Show only this rink\'s sessions'
                : total ? `None of the ${total} session${total === 1 ? '' : 's'} coming up here match${total === 1 ? 'es' : ''} your filters` : 'No drop-in sessions listed for this rink'
        }, [label]);
        if (dead) sessionsBtn.disabled = true;
        node.appendChild(el('div', { class: 'rink-actions' }, [
            sessionsBtn,
            el('button', { class: 'btn-small star' + (starred ? ' starred' : ''), dataset: { locStar: key }, title: starred ? 'Remove from my rinks' : 'Add to my rinks', 'aria-label': starred ? 'Remove from my rinks' : 'Add to my rinks' }, [starred ? '★' : '☆'])
        ]));
        rinkRowCache.set(key, { sig, node });
        rinkRowBuilds++;
        return node;
    }
    /**
     * Build, a few milliseconds at a time, the rows the list has not had to show yet, so that
     * the first letter typed (which can bring in a hundred rinks from further down) finds
     * them ready. Stops when the sheet closes or the data changes.
     */
    let rinkWarmTimer = 0;
    function warmRinkRows() {
        clearTimeout(rinkWarmTimer);
        const rinks = SkateGeo.rinks;
        let i = 0;
        const step = () => {
            if (!S.mapMode || rinks !== SkateGeo.rinks) return;
            const user = SkateGeo.getUserLocation(), mine = new Set(SkateSettings.get('myRinks') || []);
            const t0 = performance.now();
            while (i < rinks.length && performance.now() - t0 < 6) {
                const r = rinks[i++];
                if (rinkRowCache.has(String(r.locationid))) continue;
                rinkRowNode({ ...r, km: user && r.lat != null ? SkateGeo.distanceKm(user, { lat: r.lat, lng: r.lng }) : null }, mine);
            }
            if (i < rinks.length) rinkWarmTimer = setTimeout(step, 80);
        };
        rinkWarmTimer = setTimeout(step, 500);
    }

    /** v3.23: the question on the map: the first look ("find rinks near you"), or what a filter needs a spot for. */
    const ASK_KM = 5;      // the distance the first answer starts with
    function askState() {
        if (SkateGeo.getUserLocation()) return null;
        if (S.rinksAsk) return { title: 'Where from?', text: S.rinksAsk, skip: 'Not now' };
        if (!SkateSettings.get('mapAsked')) return {
            title: 'Find rinks near you',
            text: `Share your location, or type an address, to see the rinks within ${ASK_KM} km, nearest first. You can change the distance after.`,
            skip: 'Not now, show every rink'
        };
        return null;
    }
    let askShown = null;   // was the question up at the last look? (null: the view has just opened)
    Render.mapAsk = function () {
        const box = $('map-ask'), ask = askState();
        box.classList.toggle('hidden', !ask);
        $('map-view').classList.toggle('asking', !!ask);
        // while it is up the list steps down to a strip; answered or put away, the list comes back up
        if (S.mapMode && askShown !== !!ask) { if (ask || askShown !== null) Sheet.set(ask ? 'min' : 'peek'); askShown = !!ask; }
        if (!ask) { $('map-ask-err').classList.add('hidden'); return; }
        $('map-ask-title').textContent = ask.title;
        $('map-ask-text').textContent = ask.text;
        $('btn-ask-skip').textContent = ask.skip;
    };

    Render.rinks = function () {
        const user = SkateGeo.getUserLocation();
        Render.mapAsk();
        $('locator-status').textContent = user ? `Distances from ${user.label}` : '';   // v3.23: nothing to say without a spot (the box and Near me say it)
        const wrap = $('rinks-list');
        const scope = $('rinks-scope');
        // The distance, as chips on the sheet: the same filter as the "Within N km" pill and the Filters sheet.
        const far = $('map-radius');
        const farSig = [S.radius || 0, S.radiusWanted || 0, user ? 1 : 0].join('|');
        if (far.dataset.sig !== farSig) {
            far.dataset.sig = farSig;
            far.innerHTML = '';
            // with the count before it, the line reads "25 rinks within [Any] [2] [5] [10] [20] km"
            far.appendChild(el('span', { class: 'map-radius-lead' }, ['within']));
            const chipOf = (label, on, km, say, wanted) => el('button', { class: 'fchip' + (on ? ' active' : '') + (wanted ? ' wanted' : ''), type: 'button', dataset: { mapRadius: km }, 'aria-pressed': on ? 'true' : 'false', 'aria-label': say, title: say }, [label]);
            far.appendChild(chipOf('Any', !mapRadius() && !S.radiusWanted, '', 'Any distance'));
            CFG.radiusOptions.forEach(km => far.appendChild(chipOf(String(km), mapRadius() === km, String(km), `Within ${km} km`, !user && S.radiusWanted === km)));
            far.appendChild(el('span', { class: 'map-radius-lead' }, ['km']));
        }
        if (!SkateGeo.loaded || !SkateGeo.rinks.length) {
            wrap.innerHTML = '';
            scope.innerHTML = '';
            rinkScopeSig = ''; rinkListSig = null;
            wrap.appendChild(el('p', { class: 'settings-hint' }, ['Rink list still loading, one second.']));
            return;
        }
        if (rinkRowsFor !== SkateGeo.rinks) { rinkRowsFor = SkateGeo.rinks; rinkRowCache.clear(); }   // new data: nothing kept
        const q = rinksQuery();
        const mine = new Set(SkateSettings.get('myRinks') || []);
        const kind = S.ice;             // v3.23: indoor or outdoor is the pill's choice, here as in the list
        const within = q ? null : mapRadius();
        const rows = SkateGeo.rinks
            .filter(r => rinkShown(r, q, user))
            .map(r => ({ ...r, city: rinkCity(r), km: user && r.lat != null ? SkateGeo.distanceKm(user, { lat: r.lat, lng: r.lng }) : null, rank: rinkRank(r, q) }));
        rows.sort(q
            ? (a, b) => (a.rank - b.rank) ||                                           // searching: the best match first,
                ((a.km ?? Infinity) - (b.km ?? Infinity)) || a.name.localeCompare(b.name)   // then nearest, then A–Z
            : (a, b) =>
                (mine.has(String(b.locationid)) - mine.has(String(a.locationid))) ||   // browsing: yours first
                ((a.km ?? Infinity) - (b.km ?? Infinity)) ||                            // then nearest
                a.name.localeCompare(b.name));                                          // then A–Z

        // The count line: how many rinks, of which ice and how far. It is the number of pins on the map (both follow
        // the same test); which cities is the city pill's business, above the map (v3.23: the sheet's own picker is gone).
        const scopeSig = [rows.length, kind].join('\u0001');
        if (scopeSig !== rinkScopeSig || !scope.firstChild) {
            rinkScopeSig = scopeSig;
            scope.innerHTML = '';
            scope.appendChild(el('span', { id: 'rinks-count', dataset: { n: String(rows.length) } }, [`${rows.length} ${kind !== 'all' ? kind + ' ' : ''}rink${rows.length === 1 ? '' : 's'}`]));
        }
        // a name typed in the box looks past the distance: the chips step back while it does
        far.classList.toggle('paused', !!q && !!mapRadius());
        far.title = q && mapRadius() ? 'A name typed in the box is looked for at any distance' : '';

        // What the list shows, in order: rows (kept nodes) and two small headings.
        const built = rinkRowBuilds;
        const parts = [];
        const yours = q ? [] : rows.filter(r => mine.has(String(r.locationid)));   // a search is one list, best match first
        const others = q ? rows : rows.filter(r => !mine.has(String(r.locationid)));
        if (yours.length) {
            parts.push({ head: `Your rinks (${yours.length})` });
            yours.forEach(r => parts.push({ key: String(r.locationid), node: rinkRowNode(r, mine) }));
            if (others.length) parts.push({ head: 'Other rinks' });
        }
        others.slice(0, RINK_ROWS_MAX).forEach(r => parts.push({ key: String(r.locationid), node: rinkRowNode(r, mine) }));
        if (others.length > RINK_ROWS_MAX) parts.push({ hint: `${q ? 'The best' : 'The first'} ${RINK_ROWS_MAX} of ${others.length}. ${q ? 'Keep typing' : 'Type a name or an area'} to narrow it down.` });
        // v3.57: "No rink matches that" was also said of a rink in a town not picked, and of an outdoor one with Indoor on
        const behind = q && !rows.length ? SkateGeo.rinks.filter(r => rinkMatchesQuery(r, q)).length : 0;
        if (behind) parts.push({ key: `behind:${behind}`, node: el('p', { class: 'settings-hint' }, [
            `${behind} rink${behind === 1 ? ' matches' : 's match'}, but your other filters hide ${behind === 1 ? 'it' : 'them'}. `,
            el('button', { class: 'flink', type: 'button', dataset: { rinksAny: '1' } }, [`Show ${behind === 1 ? 'it' : 'them'}`])]) });
        else if (!rows.length) parts.push({ hint: q ? 'No rink matches that. If it is an address or a postal code, use the line under the box to measure distances from it.'
            : within ? `No rink within ${within} km of that spot${kind !== 'all' ? ` is ${kind}` : ''}. Try a longer distance.` : 'No rink matches that.' });
        // Another letter of a word that still matches the same rinks in the same order changes
        // nothing on screen: then nothing is moved, and the browser has no layout to redo.
        const listSig = parts.map(x => x.key || x.head || x.hint).join('\u0001');
        if (listSig !== rinkListSig || built !== rinkRowBuilds || !wrap.firstChild) {
            rinkListSig = listSig;
            fillRinkList(wrap, parts);
        }
        if (q !== rinkListQuery) { rinkListQuery = q; $('sheet-body').scrollTop = 0; }   // a new search starts at its best match
    };
    const RINK_ROWS_MAX = 80;
    /**
     * Put the list on screen in two steps: the rows that fit a phone's list now, the rest a
     * moment later in small batches. A keystroke that swaps eighty rows for eighty others
     * then paints sixteen before the next letter, not eighty. A newer list cancels an older fill.
     */
    let rinkFillTimer = 0;
    function fillRinkList(wrap, parts) {
        clearTimeout(rinkFillTimer);
        const nodeOf = (x) => x.node || (x.head ? el('div', { class: 'rinks-head' }, [x.head]) : el('p', { class: 'settings-hint' }, [x.hint]));
        const put = (from, to) => { const f = document.createDocumentFragment(); for (let i = from; i < Math.min(to, parts.length); i++) f.appendChild(nodeOf(parts[i])); return f; };
        const FIRST = 16, BATCH = 32;
        wrap.textContent = '';              // the kept rows are only moved, never rebuilt
        wrap.appendChild(put(0, FIRST));
        let at = FIRST;
        const more = () => {
            wrap.appendChild(put(at, at + BATCH));
            at += BATCH;
            if (at < parts.length) rinkFillTimer = setTimeout(more, 50);
        };
        if (at < parts.length) rinkFillTimer = setTimeout(more, 140);
    }

    /* ---------- What's new ---------- */
    Render.whatsNew = function () {
        $('whatsnew-list').innerHTML = CFG.changelog.map(c => `
            <div class="wn-entry">
                <h4>v${escapeHtml(c.v)} <span class="wn-date">${escapeHtml(c.date)}</span></h4>
                <ul>${c.items.map(i => `<li>${escapeHtml(i)}</li>`).join('')}</ul>
            </div>`).join('');
    };

    /* ---------- Guides ---------- */
    let guidesRenderQueued = false;
    function scheduleGuidesRender() {
        if (guidesRenderQueued) return;
        guidesRenderQueued = true;
        // rAF never fires in a background tab: a timer covers that case
        let done = false;
        const run = () => {
            if (done) return;
            done = true;
            guidesRenderQueued = false;
            Render.guides();
            if (S.pendingGuideOpen && SkateGuides.get(S.pendingGuideOpen)) {
                const gid = S.pendingGuideOpen;
                S.pendingGuideOpen = null;
                Actions.openGuide(gid);
            }
        };
        const fallback = setTimeout(run, document.visibilityState === 'hidden' ? 30 : 400);
        requestAnimationFrame(() => { clearTimeout(fallback); run(); });
    }

    Render.guides = function () {
        if (!window.SkateGuides) return;   // the community code is not loaded (yet)
        if (S.activeGuideId) return Render.guideDetail();
        const guides = SkateGuides.list(S.guideCat || null);
        if (!SkateGuides.loaded && !guides.length) {
            $('guides-list').innerHTML = '<div class="loading">Loading guides from the network…</div>';
            return;
        }
        if (!guides.length) {
            $('guides-list').innerHTML = '<div class="chat-empty"><p>No guides here yet. Be the first to write one.</p></div>';
            return;
        }
        const myPk = SkateChat.getState().myPublicKey;
        $('guides-list').innerHTML = guides.map(g => {
            const cat = CFG.guideCategories[g.category] || {};
            return `
            <div class="guide-card ${g.pinned ? 'pinned' : ''}" data-guide="${g.id}">
                <div class="guide-card-top">
                    ${g.pinned ? '<span class="pin-badge">📌 Pinned</span>' : ''}
                    <span class="guide-cat">${cat.emoji || ''} ${escapeHtml(cat.name || '')}</span>
                </div>
                <h4>${escapeHtml(g.title)}</h4>
                <p class="guide-preview">${escapeHtml(g.body.slice(0, 140))}${g.body.length > 140 ? '…' : ''}</p>
                <div class="guide-card-bottom">
                    <span>${hueDot(g.author)}${escapeHtml(g.authorName || 'Skater')} · ${new Date(g.ts).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}</span>
                    <span>
                        <button class="btn-guide-vote ${SkateGuides.hasVoted(g.id, myPk) ? 'voted' : ''}" data-vote="${g.id}" title="${SkateGuides.hasVoted(g.id, myPk) ? 'Remove your vote' : 'Vote useful'}">⛸️ ${g.votes}</button>
                        💬 ${g.comments.length}
                    </span>
                </div>
            </div>`;
        }).join('');
    };

    Render.guideDetail = function () {
        const g = SkateGuides.get(S.activeGuideId);
        if (!g) { S.activeGuideId = null; return Render.guides(); }
        const cat = CFG.guideCategories[g.category] || {};
        const myPk = SkateChat.getState().myPublicKey;
        const voted = SkateGuides.hasVoted(g.id, myPk);
        $('guide-detail-content').innerHTML = `
            <div class="guide-card-top">
                ${g.pinned ? '<span class="pin-badge">📌 Pinned</span>' : ''}
                <span class="guide-cat">${cat.emoji || ''} ${escapeHtml(cat.name || '')}</span>
            </div>
            <h3>${escapeHtml(g.title)}</h3>
            <p class="guide-byline">${hueDot(g.author)}${escapeHtml(g.authorName || 'Skater')} <span class="pk-tag">${shortPk(g.author)}</span> · ${new Date(g.ts).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })}</p>
            <div class="guide-body" id="guide-body-text">${escapeHtml(g.body).replace(/\n/g, '<br>')}</div>
            <div class="guide-detail-actions">
                <button class="btn-guide-vote big ${voted ? 'voted' : ''}" data-vote="${g.id}" title="${voted ? 'Remove your vote' : 'Vote useful'}">Useful (${g.votes})</button>
                <button data-guide-copy="${g.id}" title="Copy a link to this guide">Copy link</button>
                <button data-guide-share="${g.id}" title="Share this guide (or a highlighted part) into a chat">Share to chat</button>
            </div>
            <p class="guides-sub">Tip: highlight a sentence before tapping Share to quote just that part.</p>`;

        // comment tree: roots chronological, replies nested one visual level
        const comments = g.comments || [];
        const byId = Object.fromEntries(comments.map(c => [c.id, c]));
        const children = {};
        const roots = [];
        comments.forEach(c => {
            if (c.parentId && byId[c.parentId]) (children[c.parentId] ||= []).push(c);
            else roots.push(c);
        });
        const nodeHtml = (c, depth, parentName) => {
            const cVoted = SkateGuides.hasVoted(c.id, myPk);
            return `
            <li class="comment ${depth ? 'reply' : ''}" data-cid="${c.id}">
                ${depth ? `<span class="reply-to">↪ ${escapeHtml(parentName)}</span>` : ''}
                <div class="comment-head">${hueDot(c.author)}<strong>${escapeHtml(c.authorName)}</strong> <span class="dm-time">${SkateSettings.formatWhen(c.ts)}</span></div>
                <div class="comment-text">${escapeHtml(c.text)}</div>
                <div class="comment-actions">
                    <button class="btn-cvote ${cVoted ? 'voted' : ''}" data-vote="${c.id}" title="${cVoted ? 'Remove your vote' : 'Upvote this comment'}">⛸️ ${c.votes || ''}</button>
                    <button class="btn-creply" data-reply-comment="${c.id}" data-name="${escapeHtml(c.authorName)}">↩ Reply</button>
                </div>
            </li>`;
        };
        const walk = (c, depth, parentName) => {
            let html = nodeHtml(c, depth, parentName);
            (children[c.id] || []).sort((a, b) => a.ts - b.ts)
                .forEach(ch => { html += walk(ch, 1, c.authorName); });
            return html;
        };
        $('guide-comments-title').textContent = `Comments (${comments.length})`;
        $('guide-comments-list').innerHTML = roots.length
            ? roots.map(r => walk(r, 0, null)).join('')
            : '<li class="comment-none">No comments yet. Start the thread.</li>';
    };

    /* ================= Menus (labels from config, availability in code) ================= */
    function A(id, vars = {}) {
        const def = CFG.actions[id];
        const label = def.label.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
        return { label, danger: !!def.danger };
    }

    const Menus = {
        user(pubkey, name) {
            const items = [];
            if (pubkey && pubkey !== SkateChat.getState().myPublicKey) {
                items.push({ ...A('message', { name }), onClick: () => Actions.startDm(pubkey, name) });
                const muted = SkateChat.Mutes.has(pubkey);
                items.push({ ...A(muted ? 'unmute' : 'mute', { name }), onClick: () => SkateChat.Mutes.toggle(pubkey, name) });
            }
            return items;
        },

        message(m, chatState) {
            const items = [];
            const isDm = chatState.viewMode === 'dm';
            const convId = isDm ? chatState.activeDmRecipient : chatState.activeGroup?.id;
            const kind = isDm ? 'dm' : 'group';
            if (m.deleted) return items;
            const open = !(isDm && chatState.activeIsRequest) && !(!isDm && chatState.activeGroup?.closed);   // v3.51: a conversation that takes something new
            if (!m.system && !m.localId && open) {
                items.push({ reactions: SkateChat.REACTIONS, active: Object.keys(m.reacts || {}).filter(e => (m.reacts[e] || []).includes(chatState.myPublicKey)), onPick: (emoji) => SkateChat.react(kind, convId, m.id, emoji) });
            }
            // v3.45: who reacted with what (on a phone this is where the names are; a computer also shows them on hover)
            const reacted = Object.entries(m.reacts || {}).filter(([e, pks]) => pks && pks.length && !String(e).startsWith('__'));
            if (reacted.length) {
                const conv = isDm ? chatState.activeDmThread : chatState.activeGroup;
                const nameOf = (pk) => (conv?.roster?.[pk]?.name) || (isDm && pk === convId ? conv?.name : null) || SkateChat.nameOf(pk) || `Skater ${pk.slice(0, 4)}`;
                items.push({ node: el('div', { class: 'popover-who' }, reacted.map(([emoji, pks]) =>
                    el('div', { class: 'popover-who-row' }, [el('span', { class: 'popover-who-emoji' }, [emoji]), el('span', {}, [namesList(reactorNames(pks, chatState.myPublicKey, nameOf))])]))) });
            }
            if (!m.system && !m.localId && !(isDm && chatState.activeIsRequest) && !(!isDm && chatState.activeGroup?.closed)) {
                const inReply = S.replyTos.some(r => r.id === m.id);   // v3.47: one reply, up to 5 messages
                items.push({ ...A(inReply ? 'replyOut' : S.replyTos.length ? 'replyAdd' : 'reply'), onClick: () => Actions.setReply(m) });
            }
            // v3.48: pin it at the top (DMs and your own groups, never the default rooms)
            if (!m.system && !m.localId && !(isDm && chatState.activeIsRequest) && !(!isDm && (chatState.activeGroup?.isPublic || chatState.activeGroup?.closed))) {
                const cur = SkateChat.pinOf(kind, convId);
                if (cur && cur.to === m.id) items.push({ ...A('unpin'), onClick: () => SkateChat.unpin(kind, convId) });
                else items.push({ ...A('pin'), onClick: () => Actions.pickPin(kind, convId, m.id) });
            }
            if (m.text) items.push({ ...A('copyText'), onClick: () => copyText(m.text) });
            if (m.type === 'share' && m.data?.programId) items.push({ ...A('openProgram'), onClick: () => { Actions.switchView('programs'); Actions.focusProgram(m.data.programId); } });
            if (m.type === 'guide' && m.data?.guideId) items.push({ ...A('openGuide'), onClick: () => Actions.openGuide(m.data.guideId) });
            if (m.mine && m.status === 'failed' && m.localId && m.payload) {
                items.push({ ...A('retry'), onClick: () => SkateChat.retryMessage(isDm ? 'dm' : 'group', convId, m.localId) });
            }
            if (m.mine && m.status === 'failed' && m.localId) items.push({ ...A('discard'), onClick: () => SkateChat.discard(kind, convId, m.localId) });   // v3.56
            if (m.mine && !m.localId && !m.system && m.type === 'chat' && !m.sticker && open) items.push({ ...A('edit'), onClick: () => Actions.startEdit(m, kind, convId) });
            if (m.mine && !m.localId && !m.system) {
                items.push({ ...A('unsend'), onClick: () => { if (confirm('Unsend this message for everyone?')) SkateChat.unsend(kind, convId, m.id); } });
            }
            if (!m.mine && !m.system && !isDm) items.push(...Menus.user(m.fromPubkey, m.from || 'Skater'));
            if (!m.mine && isDm) {
                const muted = SkateChat.Mutes.has(convId);
                items.push({ ...A(muted ? 'unmute' : 'mute', { name: '' }), label: muted ? '🔊 Unmute' : '🔇 Mute', danger: !muted,
                    onClick: () => SkateChat.Mutes.toggle(convId, chatState.activeDmThread?.name) });
            }
            return items;
        },

        conversation() {
            const s = SkateChat.getState();
            const items = [];
            if (s.viewMode === 'dm' && s.activeDmRecipient) {
                const pk = s.activeDmRecipient, name = s.activeDmThread?.name || 'Skater';
                const muted = SkateChat.Mutes.has(pk);
                if (!s.activeIsRequest) items.push({ ...A('disappearing', { when: ttlLabel(SkateChat.ttlOf('dm', pk)) }), onClick: () => Actions.pickTimer('dm', pk) });
                items.push({ ...A('notifs', { when: notifLabel('dm', pk) }), onClick: () => Actions.pickNotif('dm', pk) });   // v3.48
                if (!s.activeIsRequest) items.push({ ...A('makePoll'), onClick: () => Actions.openPoll('dm', pk) });
                items.push({ ...A('searchChat'), onClick: () => Actions.openSearch() });
                items.push({ ...A(muted ? 'unmute' : 'mute', { name }), danger: false, onClick: () => SkateChat.Mutes.toggle(pk, name) });
                items.push({ ...A('clearHistory'), onClick: () => { if (confirm('Clear this conversation on this device?')) SkateChat.clearHistory('dm', pk); } });
                items.push({ ...A('deleteThread'), onClick: () => { if (confirm('Delete this DM thread from this device?')) { SkateChat.deleteDmThread(pk); Actions.backToList(); } } });
            } else if (s.activeGroup) {
                const g = s.activeGroup;
                items.push({ ...A('notifs', { when: notifLabel('group', g.id) }), onClick: () => Actions.pickNotif('group', g.id) });   // v3.48
                if (!g.closed) items.push({ ...A('makePoll'), onClick: () => Actions.openPoll('group', g.id) });
                items.push({ ...A('searchChat'), onClick: () => Actions.openSearch() });
                if (!g.isPublic && !g.closed) {
                    items.push({ ...A('invitePeople'), onClick: () => Actions.openInvitePicker(g.id) });
                    if (SkateChat.canRemove(g.id)) items.push({ ...A('removePeople'), onClick: () => Actions.openRemovePicker(g.id) });   // v3.47: the one who made it
                    items.push({ ...A('disappearing', { when: ttlLabel(SkateChat.ttlOf('group', g.id)) }), onClick: () => Actions.pickTimer('group', g.id) });
                    if (g.listed && g.listedBy) items.push({ ...A('unlist'), onClick: async () => {
                        if (!confirm('Take this group off the public list? People already in it stay; new people can only join with the link or an invite.')) return;
                        SkateUI.toast(await SkateChat.unlistGroup(g.id) ? 'Taken off the public list.' : 'The relays did not confirm. Try again.', 'info', 3000);
                    } });
                    items.push({ ...A('copyInvite'), onClick: () => {
                        const inv = SkateChat.getInviteInfo(g.id);
                        if (inv) copyText(inv.url, inv.hasPassword ? 'Invite copied. They will also need the password.' : 'Invite link copied');
                    } });
                    items.push({ ...A('rename'), onClick: async () => {
                        const name = prompt('New group name:', g.name);
                        if (name === null) return;
                        try { await SkateChat.renameGroup(g.id, name); } catch (e) { SkateUI.toast(e.message, 'error'); }
                    } });
                }
                items.push({ ...A('clearHistory'), onClick: () => { if (confirm('Clear messages on this device? Others keep theirs.')) SkateChat.clearHistory('group', g.id); } });
                items.push({ ...A(g.isPublic ? 'leaveRoom' : 'leaveGroup'), onClick: () => {
                    if (confirm(`Leave ${g.name}?`)) { SkateChat.leaveGroup(g.id); Actions.backToList(); }
                } });
            }
            return items;
        },

        programCopy(p, anchor = null) {
            const items = [
                { ...A('copyDetails'), onClick: () => copyText(programText(p)) },
                { ...A('copyLink'), onClick: () => copyText(`${baseUrl()}#p=${P.id(p)}`, 'Link copied') },
                { ...A('addCalendar'), onClick: () => {
                    // the list re-renders every minute, so the anchor may be detached: find it fresh
                    const at = (anchor && document.contains(anchor)) ? anchor : (document.querySelector(`.program-item[data-pid="${P.id(p)}"] .btn-copy`) || document.body);
                    Actions.addToCalendar(p, at);
                } }
            ];
            // This rink → My rinks, right from the card (no scrolling up to the list)
            const key = P.locKey(p);
            if (key && !key.startsWith('name:')) {
                const mine = (SkateSettings.get('myRinks') || []).includes(key);
                items.push({ ...A(mine ? 'removeRink' : 'addRink', { rink: P.location(p) }), onClick: () => {
                    Actions.toggleMyRink(key);
                    SkateUI.toast(mine ? `${P.location(p)} removed from your rinks` : `${P.location(p)} added to your rinks`, 'success', 2200);
                } });
            }
            const off = officialUrl(p);
            if (off) items.push({ ...A('openOfficial', { site: officialSite(p) }), onClick: () => window.open(off, '_blank', 'noopener') });
            // Share rides the community stack: only offered when Chats are on
            if (SkateSettings.get('showChats') !== false) {
                items.push({ ...A('shareChat'), onClick: () => Actions.openSharePicker({ type: 'program', payload: p }) });
            }
            return items;
        },

        /** Add-to-calendar targets — each opens the calendar app with the event filled in. */
        calendar(p) {
            return [
                { ...A('calGoogle'),  onClick: () => openCalendarLink(p, 'google') },
                { ...A('calOutlook'), onClick: () => openCalendarLink(p, 'outlook') },
                { ...A('calIcs'),     onClick: () => openIcs(p) }
            ];
        },

        /** Status line: freshness details, the dropped-session switch, refresh, the City doorbell. */
        status() {
            const meta = SkateAPI.getMetadata();
            const fmt = x => x ? new Date(x).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never';
            const st = SkateAlerts.liveStats;
            // v3.12: when each source was read lives on its own sheet (the "checked" part of the line)
            const items = [
                { label: `Schedule data: ${fmt(meta?.lastUpdated)}${meta?.counts?.duplicatesRemoved ? ` · ${meta.counts.duplicatesRemoved} duplicate row${meta.counts.duplicatesRemoved === 1 ? '' : 's'} merged` : ''}`, onClick: () => Actions.openStatus() },
                { label: S.behind ? `⚠️ Data status: ${S.behind} source${S.behind === 1 ? '' : 's'} behind` : `Data status: checked ${S.checkedAt ? SkateSettings.formatTime(S.checkedAt) : 'each source'}`, onClick: () => Actions.openStatus() }
            ];
            if (st?.missing) items.push({ label: S.showDropped ? 'Hide the sessions toronto.ca no longer lists' : `Show the ${st.missing} session${st.missing === 1 ? '' : 's'} toronto.ca no longer lists`, onClick: () => Actions.setFlag('dropped', !S.showDropped) });
            items.push({ label: 'Refresh now', onClick: () => Actions.refreshPrograms() });
            items.push({ label: 'Ask for a fresh pull from the City', onClick: () => Actions.requestCityRefresh() });
            if (!S.paidVisible && S.paidMatching) items.push({ label: `Show ${S.paidMatching} paid sessions`, onClick: () => Actions.setFlag('free', false) });
            return items;
        },

        /** v3.16: the day part of the bar: the When choices from Filters. */
        when() {
            const cur = S.dateFrom ? null : S.day;
            return [['', 'Any day'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['weekend', 'Weekend'], ...CFG.days.map(d => [d, d])]
                .map(([id, label]) => ({ label: `${cur === id ? '✓ ' : '\u2007\u2007 '}${label}`, onClick: () => Actions.setDay(id) }));
        },

        /** v3.12: the ▾ beside Calendar. Four calendars, each with its own colour. */

        /** v3.12: the Within N km pill. */
        /** v3.19: the standing indoor/outdoor pill. */
        ice() {
            return [['all', 'Indoor + Outdoor'], ['indoor', 'Indoor only'], ['outdoor', 'Outdoor only']]
                .map(([id, label]) => ({ label: `${S.ice === id ? '✓ ' : '\u2007\u2007 '}${label}`, onClick: () => Actions.setIce(id) }));
        },
        radius() {
            const items = [{ label: `${S.radius ? '\u2007\u2007 ' : '✓ '}Any distance`, onClick: () => Actions.setRadius(null) }];
            CFG.radiusOptions.forEach(km => items.push({ label: `${S.radius === km ? '✓ ' : '\u2007\u2007 '}Within ${km} km`, onClick: () => Actions.setRadius(km) }));
            return items;
        },

        /** Age-group picker behind a type pill (multi-select; stays open while you pick). */
        subTypes(cat) {
            const f = filterFacets().cats[cat];
            if (!f) return [];
            const sel = S.types[cat];
            const reopen = () => { const a = $('active-filters').querySelector(`.pill.type[data-pill="type:${cat}"]`); if (a) Popover.open(a, Menus.subTypes(cat), subMenuTitle(cat)); };
            const items = [];
            const ks = cat === 'hockey' ? kindsPresent() : [];      // v3.12.2: the kinds first, then the ages
            const cur = kindNow();
            if (ks.length > 1) {          // v3.14: ticks, both on with Hockey; untick one to hide it
                ks.forEach(id => { const on = !cur || cur === id; items.push({ label: `${on ? '✓ ' : '\u2007\u2007 '}${KIND_OF(id).label} · ${kindCount(cat, f, id)}`, onClick: () => { Actions.setKind(id, !on); reopen(); } }); });
            }
            // v3.47.2: Who, ticks like the kinds (every side on with the kind; untick one to hide its sessions)
            const as = audsPresent(cat);
            if (as.length > 1) as.forEach((a, i) => { const on = !!sel && whoOf(cat).includes(a); items.push({ label: `${on ? '✓ ' : '\u2007\u2007 '}${AUD_OF(a).label} · ${whoCount(cat, f, a)}`, cls: i === 0 && ks.length > 1 ? 'popover-sep' : '', onClick: () => { Actions.setWho(cat, a, !on); reopen(); } }); });
            const n = ageCounts(cat, f);
            items.push({ label: `${sel === 'all' ? '✓ ' : '\u2007\u2007 '}Every age group · ${everyCount(cat, f)}`, cls: ks.length > 1 || as.length > 1 ? 'popover-sep' : '', onClick: () => { Actions.setType(cat, null, true); reopen(); } });
            agesShown(cat, f).forEach(x => {
                const on = sel === 'all' || (Array.isArray(sel) && sel.includes(x.id));
                items.push({ label: `${on ? '✓ ' : '\u2007\u2007 '}${x.label} · ${n[x.id] || 0}`, onClick: () => { Actions.setType(cat, x.id, !on); reopen(); } });
            });
            return items;
        },

        /** The Other pill: its kinds, each a toggle (stays open while you pick). */
        otherTypes() {
            const f = filterFacets().cats;
            const present = otherMembersAll();                      // v3.15.2: none of them vanishes under your other filters
            const reopen = () => { const a = $('active-filters').querySelector(`.pill.type[data-pill="type:${OTHER_KEY}"]`); if (a) Popover.open(a, Menus.otherTypes(), 'Other kinds'); };
            const allOn = otherMembersAll().every(c => S.types[c]);
            const items = [{ label: `${allOn ? '✓ ' : '\u2007\u2007 '}Everything in Other`, onClick: () => { Actions.setType(OTHER_KEY, null, true); reopen(); } }];
            present.forEach(c => items.push({
                label: `${S.types[c] ? '✓ ' : '\u2007\u2007 '}${CAT_LABEL(c)} · ${f[c] ? f[c].n : 0}`,
                onClick: () => { Actions.setType(c, null, !S.types[c]); reopen(); }
            }));
            return items;
        },

        /** City picker behind the standing city pill (multi-select; stays open while you pick). */
        cities() {
            const f = citiesShown(filterFacets());
            const reopen = () => { const a = $('active-filters').querySelector('.pill.city'); if (a) Popover.open(a, Menus.cities(), 'Cities'); };
            const items = [{ label: `${S.cities.length ? '\u2007\u2007 ' : '✓ '}All cities`, onClick: () => { Actions.setCities([]); } }];
            cityKeys(f).forEach(c => items.push({
                label: `${S.cities.includes(c) ? '✓ ' : '\u2007\u2007 '}${c} · ${f[c]}`,
                onClick: () => { Actions.toggleCity(c); reopen(); }
            }));
            return items;
        },

        /** Weather chip: current reading + the spot picker. */
        weather() {
            const w = SkateWeather.current;
            const cur = SkateWeather.selectedId();
            const user = SkateGeo.getUserLocation();
            const items = [];
            if (w) items.push({ label: `${w.emoji} ${w.text}, ${w.temp}°C, feels like ${w.feels}°C (Open-Meteo)`, onClick: () => SkateWeather.load(true) });
            items.push({ label: `${cur === 'auto' ? '✓ ' : '\u2007\u2007'}${user ? user.label : 'Toronto (or your location once set)'}`, onClick: () => Actions.pickWeatherSpot('auto') });
            SkateWeather.spots().forEach(sp => items.push({ label: `${cur === sp.id ? '✓ ' : '\u2007\u2007'}${sp.label}`, onClick: () => Actions.pickWeatherSpot(sp.id) }));
            return items;
        },

        /** Tapping a session block in the week calendar. */
        calBlock(p, anchor = null) {
            const fav = SkateFavorites.has(p);
            const items = [
                { label: fav ? 'Remove from saved' : 'Save this session', onClick: () => { Actions.toggleSaved(p); } },
                { label: 'Show in the list', onClick: () => {
                    S.calMode = false;
                    SkateSettings.set('calMode', false);
                    Actions.focusProgram(P.id(p));
                } }
            ];
            if (p.Paid && p.RegistrationUrl) {
                items.push({ label: 'Register on the venue site ↗', onClick: () => window.open(p.RegistrationUrl, '_blank', 'noopener') });
            }
            // programCopy already appends the chats-gated "Share to chat…"
            items.push(...Menus.programCopy(p, anchor));
            return items;
        }
    };

    /* ================= Actions (named intents) ================= */
    const Actions = {};

    Actions.switchView = view => {
        Render.switchView(view);
        if (view === 'chats' && !chatBooted) Render.chatLoading();
        if (chatBooted) SkateChat.setViewOpen(chatsViewOnScreen());
    };

    /** The filter pipeline, pure: state → sorted array (also sets S.paidMatching). */
    /**
     * Every filter as its own check (v3.14). The list needs all of them; each part of the
     * Filters sheet counts with all of them but its own (filterFacets).
     */
    /* v3.57: what the search box looks through: a session's name and kind, its rink (its other names too), street, area,
     * city and postal code, all as plain words: no capitals, accents or punctuation. "Joshua’s Creek" typed on an iPhone,
     * which curls the apostrophe, used to find nothing. The words are looked for together as typed; when nothing at all
     * reads like that, each on its own, in any order ("moss park hockey", "arena moss"), as the map's rink search does.
     */
    const foldMemo = new Map(), hayMemo = new WeakMap();
    const fold = (v) => { const k = String(v || ''); let f = foldMemo.get(k); if (f === undefined) { f = foldText(k); foldMemo.set(k, f); } return f; };      // a few hundred different texts, 13,000 sessions
    function searchHay(p) {
        const aka = akaOf(P.locKey(p)).hay, was = hayMemo.get(p);
        if (was && was.aka === aka) return was.text;
        const text = [P.activity(p), CAT_LABEL(P.category(p)), P.location(p), aka, p.Address, p.District, P.city(p), p.PostalCode, String(p.PostalCode || '').replace(/\s+/g, '')].map(fold).join('\n');
        hayMemo.set(p, { aka, text });
        return text;
    }
    let wordsMemo = { q: null };
    /** The search text → a check for one session (null: nothing to look for). */
    function searchCheck(text) {
        const q = foldText(text);
        if (!q) return null;
        if (wordsMemo.q !== q || wordsMemo.of !== S.programs || wordsMemo.rinks !== SkateGeo.rinks) wordsMemo = { q, of: S.programs, rinks: SkateGeo.rinks, together: S.programs.some(p => searchHay(p).includes(q)) };
        if (wordsMemo.together) return (p) => searchHay(p).includes(q);
        const words = q.split(' ');
        return (p) => { const hay = searchHay(p); return words.every(w => hay.includes(w)); };
    }

    function filterChecks(opts = {}) {
        const place = opts.place !== false;   // v3.23: false = leave out what picks a place (search text, one rink, my rinks, the distance)
        const mine = new Set(SkateSettings.get('myRinks') || []);
        const nowMs = Date.now();
        const todayKey = SkateTime.todayKey(), tomorrowKey = SkateTime.addDays(todayKey, 1);
        const finds = searchCheck(S.search);
        const dayIsRel = ['today', 'tomorrow', 'weekend'].includes(S.day);
        // v3.12: only what is within N km of the reader's spot. One distance per rink, not per session.
        const radius = S.radius && SkateGeo.getUserLocation() ? S.radius : null;
        const kmByRink = new Map();
        const kmOf = (p) => {
            const k = P.locKey(p);
            let d = kmByRink.get(k);
            if (d === undefined) { d = SkateGeo.distanceForProgram(p); kmByRink.set(k, d); }
            return d;
        };
        const rest = (p) => {
            if (!S.showDropped && SkateAlerts.isDropped(p)) return false;   // toronto.ca is the ground truth
            if (S.savedOnly && !SkateFavorites.has(p)) return false;
            if (place && S.rinkScope === 'mine' && mine.size && !mine.has(P.locKey(p))) return false;
            if (place && S.nearRink && P.locKey(p) !== S.nearRink.key) return false;
            if (place && radius != null) { const d = kmOf(p); if (d == null || d > radius) return false; }
            if (place && finds && !finds(p)) return false;
            if (S.ice !== 'all' && (S.ice === 'outdoor') !== isOutdoor(p)) return false;                              // v3.18
            if (S.dateFrom) { const d = P.dateStr(p).slice(0, 10); if (d < S.dateFrom || d > S.dateTo) return false; }   // v3.16
            if (S.day) {
                const d = P.dateStr(p).slice(0, 10), dow = p['Day of Week'];
                if (S.day === 'today' && d !== todayKey) return false;
                if (S.day === 'tomorrow' && d !== tomorrowKey) return false;
                if (S.day === 'weekend' && dow !== 'Saturday' && dow !== 'Sunday') return false;
                if (!dayIsRel && dow !== S.day) return false;
            }
            // Parsed bounds so a stray "None"/"" can never silently exclude a row
            if (S.age !== null && !(S.age >= (P.age(p['Age Min']) ?? 0) && S.age <= (P.age(p['Age Max']) ?? 999))) return false;
            // Past filter on the real END time in Toronto — an event disappears
            // the minute it ends (not at midnight), and in-progress ones stay.
            if (!S.showPast && SkateTime.status(p, nowMs).phase === 'ended') return false;
            return true;
        };
        return {
            rest,
            type: (p) => P.matchesTypes(p),
            city: (p) => !S.cities.length || S.cities.includes(P.city(p)),
            paid: (p) => S.paidVisible || !p.Paid
        };
    }

    function computeFiltered() {
        const c = filterChecks();
        let result = S.programs.filter(p => c.rest(p) && c.type(p) && c.city(p));

        // Paid exclusion runs LAST so the "N paid hidden" hint reflects every
        // other active filter — no phantom counts.
        S.paidMatching = result.filter(p => p.Paid).length;
        if (!S.paidVisible) result = result.filter(p => !p.Paid);

        // Order by actual start instant (date+time, Toronto); "nearest" needs a saved point, and rinks with no place come last.
        // v3.18: otherwise, within a day, the indoor sessions first (short slots at set times), then the outdoor rinks:
        // those are open most of the day, so by start time alone they would bury everything else.
        // v3.58: what each session is ordered by is worked out once, not at each of the 50,000 comparisons.
        const near = S.sort === 'near' && !!SkateGeo.getUserLocation(), days = !near && S.ice === 'all';
        const keyed = result.map(p => ({
            p, at: SkateTime.sortEpoch(p),
            first: near ? (SkateGeo.distanceForProgram(p) ?? Infinity) : days ? P.dateStr(p).slice(0, 10) + (isOutdoor(p) ? '1' : '0') : 0
        }));
        keyed.sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0) || (a.at - b.at));
        return keyed.map(k => k.p);
    }
    /** v3.18: is this session on outdoor ice? Every rink is indoor or outdoor, never both. */
    function isOutdoor(p) {
        const r = SkateGeo.rinkByLocation(P.locKey(p));
        return r && Array.isArray(r.kinds) && r.kinds.length ? r.kinds.includes('outdoor') : !!(CFG.sourceInfo[p.Source] || {}).outdoor;
    }
    /** Are the day's sessions listed indoor first, then outdoor? (Both kinds shown, ordered by time.) */
    const iceGrouped = () => S.ice === 'all' && !(S.sort === 'near' && SkateGeo.getUserLocation());
    Actions.setIce = function (v) { S.ice = ['indoor', 'outdoor'].includes(v) ? v : 'all'; filtersChanged(); };
    /** The day's outdoor sessions sit after its indoor ones: bring them into view. */
    Actions.jumpOutdoor = function (day) {
        const i = S.filtered.findIndex(p => P.dateStr(p).slice(0, 10) === day && isOutdoor(p));
        if (i < 0) return;
        if (i >= S.limit) { S.limit = i + 30; Render.programs(); }
        const head = [...$('program-list').querySelectorAll('.out-head')].find(h => h.dataset.day === day);
        if (head) head.scrollIntoView({ block: 'start' });
    };

    /**
     * @param keepLimit true for background re-runs (the 1-minute status
     * ticker) — keeps however many rows the reader expanded to.
     */
    Actions.applyFilters = function (keepLimit = false) {
        S.filterGen++;
        S.filtered = computeFiltered();
        if (!keepLimit) { S.limit = 30; S.flow = false; }
        Render.programs();
        if (!$('filters-modal').classList.contains('hidden')) Render.filtersCount();       // the minute passed with the sheet open
    };

    /* ---------- Filters sheet + pills ---------- */
    function persistFilters() {
        if (!S.types.hockey) S.kinds = null;                   // v3.12.2: a kind only ever narrows hockey
        // v3.47: the switch only ever narrows a kind of skating that is on
        S.who = Object.fromEntries(Object.entries(S.who || {}).filter(([c, w]) => Array.isArray(w) && S.types[c]));   // v3.47.2: Who only ever narrows a kind that is on
        // v3.57: one change, not eleven, and quiet: whoever changed a filter redraws once by itself.
        // (womenOnly is v3.47's switch: read once into Who, then gone.)
        SkateSettings.setAll({ whoSel: S.who, womenOnly: null, hockeyKinds: S.kinds, typeSel: S.types, cities: S.cities, freeOnly: !S.paidVisible,
            rinkScope: S.rinkScope, sort: S.sort, radius: S.radius, ice: S.ice }, { quiet: true });
    }
    /** Re-render after a filter change: sheet (if open) + list. */
    function filtersChanged() {
        persistFilters();
        Actions.applyFilters();
        if (!$('filters-modal').classList.contains('hidden')) rerenderFilters();       // after the list: its count is the list's
    }
    /** Re-render the sheet without the rows jumping under the finger. */
    function rerenderFilters() {
        const body = $('filters-body');
        const keep = body.scrollTop;
        Render.filters();
        body.scrollTop = keep;
    }

    Actions.openFilters = function () { Render.filters(); Modal.open('filters-modal'); };
    Actions.closeFilters = function () { Modal.close('filters-modal'); };

    /** Category checkbox (sub=null) or one age group under it. */
    Actions.setType = function (cat, sub, on) {
        const types = { ...S.types };
        if (cat === OTHER_KEY) {
            otherMembersAll().forEach(c => { if (on) types[c] = 'all'; else delete types[c]; });
        } else if (!sub) {
            if (on) types[cat] = 'all'; else delete types[cat];
        } else {
            // the age groups on offer (v3.12.3: for hockey with a kind picked, the ones in that kind)
            const fc = filterFacets().cats[cat];
            const present = fc ? agesShown(cat, fc).map(x => x.id) : [];
            let sel = types[cat] === 'all' ? [...present] : Array.isArray(types[cat]) ? [...types[cat]] : [];
            sel = on ? [...new Set([...sel, sub])] : sel.filter(x => x !== sub);
            if (!sel.length) delete types[cat];
            else if (present.every(x => sel.includes(x))) types[cat] = 'all';
            else types[cat] = sel;
        }
        S.types = types;
        if (sub) S.expandedCats[cat] = true;
        filtersChanged();
    };
    /**
     * v3.47.2: Who, for one kind of skating: a tick like a kind of hockey's. The kind on = every side ticked; untick
     * one and the others show; untick all and the kind is off; with the kind off, the first side ticked turns it on
     * with just that side. An age ticked that the sides left have none of is dropped (the list is never empty for a
     * reason nobody sees).
     */
    Actions.setWho = function (cat, side, on) {
        const present = audsPresent(cat);
        if (!present.includes(side)) return;
        let sel = !S.types[cat] ? [] : [...whoOf(cat)];
        sel = on ? [...new Set([...sel, side])] : sel.filter(x => x !== side);
        const types = { ...S.types }, who = { ...(S.who || {}) };
        if (!sel.length) { delete types[cat]; delete who[cat]; }
        else {
            if (!types[cat]) types[cat] = 'all';
            if (present.every(x => sel.includes(x))) delete who[cat]; else who[cat] = present.filter(x => sel.includes(x));
        }
        S.who = who;
        if (Array.isArray(types[cat])) {
            S.types = types;
            const fc = filterFacets().cats[cat];
            const keep = new Set(fc ? agesShown(cat, fc).map(x => x.id) : []);
            const left = types[cat].filter(x => keep.has(x));
            types[cat] = left.length ? left : 'all';
        }
        S.types = types;
        S.expandedCats[cat] = true;
        filtersChanged();
    };
    /**
     * The kind of hockey (v3.12.3): one tap picks one, or Any (null). Either way Hockey is on:
     * picking a kind means "show me that hockey". An age group picked before that has no
     * sessions in the new kind is dropped, so the list is never empty for a reason nobody sees.
     */
    Actions.setKind = function (kind, on) {
        if (kind === 'other' || !CFG.hockeyKinds.some(x => x.id === kind)) return;
        // v3.14: a tick like an age group's. Hockey on = both ticked; untick one and only the other shows;
        // untick both and Hockey is off; with Hockey off, the first one ticked turns it on with just that one.
        const present = kindsPresent();
        let sel = !S.types.hockey ? [] : kindNow() ? [kindNow()] : [...present];
        sel = on ? [...new Set([...sel, kind])] : sel.filter(x => x !== kind);
        const types = { ...S.types };
        if (!sel.length) { delete types.hockey; S.kinds = null; S.types = types; filtersChanged(); return; }
        if (!types.hockey) types.hockey = 'all';
        const k = sel.length === 1 && present.length > 1 ? sel[0] : null;
        S.kinds = k ? [k] : null;
        if (k && Array.isArray(types.hockey)) {
            const f = filterFacets().cats.hockey, n = {};               // v3.47.2: the ages in that kind, of the sides ticked
            whoOf('hockey').forEach(a => Object.entries(f?.aud?.[a]?.subsBy?.[k] || {}).forEach(([ag, c]) => { n[ag] = (n[ag] || 0) + c; }));
            const left = types.hockey.filter(x => n[x]);
            types.hockey = left.length ? left : 'all';
        }
        S.types = types;
        S.expandedCats.hockey = true;
        filtersChanged();
    };
    Actions.toggleCity = function (c) {
        S.cities = S.cities.includes(c) ? S.cities.filter(x => x !== c) : [...S.cities, c];
        filtersChanged();
    };
    Actions.setCities = function (list) { S.cities = list; filtersChanged(); };
    Actions.setDay = function (d) { S.day = d || ''; S.dateFrom = null; S.dateTo = null; filtersChanged(); };
    /** v3.16: one day or a range from the bar's date picker (no `from` = any date). It replaces the When choice. */
    Actions.setDates = function (from, to) {
        const ok = (k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k);
        if (ok(from)) { S.dateFrom = from; S.dateTo = ok(to) && to >= from ? to : from; S.day = ''; }
        else { S.dateFrom = null; S.dateTo = null; }
        filtersChanged();
    };

    /* ---------- v3.16: the day bar: the day at the top of the list, the dates you picked, the count, the weather ---------- */
    const mdLabel = (k) => parseLocalDate(k).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
    const wdLabel = (k) => parseLocalDate(k).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
    /** "Tue, Nov 24" for one day; "Nov 24 – 30" or "Nov 28 – Dec 3" for a range. */
    function rangeLabel(from, to) {
        if (!to || from === to) return wdLabel(from);
        return from.slice(0, 7) === to.slice(0, 7) ? `${mdLabel(from)} – ${Number(to.slice(8, 10))}` : `${mdLabel(from)} – ${mdLabel(to)}`;
    }
    function setBarBtn(btn, text, on) {
        if (!btn) return;
        if (btn.firstChild && btn.firstChild.nodeType === 3) btn.firstChild.nodeValue = text;
        else btn.insertBefore(document.createTextNode(text), btn.firstChild);
        btn.classList.toggle('on', !!on);
    }
    /** The bar's two left items: the day (or the When choice in force) and its date (or the dates picked). */
    Render.dayBar = function (day) {
        if (day !== undefined) S.barDay = day || null;
        const todayKey = SkateTime.todayKey(), tomorrowKey = SkateTime.addDays(todayKey, 1);
        // the day the bar is about: the one at the top of the list; with nothing listed (today's sessions all over,
        // say), the day you picked, else today. v3.16.2: never "Any day".
        const d = ((S.calMode || S.mapMode) ? null : S.barDay) || S.dateFrom || todayKey;
        const anyDay = S.mapMode && !S.day && !S.dateFrom;   // v3.23: the map counts every day coming up, and says so
        const oneDay = !!S.dateFrom && S.dateFrom === S.dateTo;
        const rel = d === todayKey ? 'Today' : d === tomorrowKey ? 'Tomorrow' : '';
        const weekday = parseLocalDate(d).toLocaleDateString('en-CA', { weekday: 'long' });
        // a day you picked is named by its weekday ("Tuesday · Nov 24"); otherwise Today, Tomorrow or the weekday
        const when = anyDay ? 'Any day'
            : S.day ? (S.day === 'today' ? 'Today' : S.day === 'tomorrow' ? 'Tomorrow' : S.day === 'weekend' ? 'Weekend' : S.day)
            : oneDay ? weekday : (rel || weekday);
        setBarBtn($('db-when'), when, !!S.day);
        // "Wednesday, Nov 25" when the first part says Today, Tomorrow or a When choice; "Nov 26" when it already names the weekday
        let long, short = mdLabel(d);
        if (S.dateFrom) long = short = oneDay ? mdLabel(S.dateFrom) : rangeLabel(S.dateFrom, S.dateTo);
        else if (anyDay) long = short = `from ${short}`;
        else long = (S.day || rel) ? parseLocalDate(d).toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric' }) : short;
        const db = $('db-date');
        db.querySelector('.db-long').textContent = long;
        db.querySelector('.db-short').textContent = short;
        db.classList.toggle('on', !!S.dateFrom);
        $('day-bar').classList.toggle('today', d === todayKey && !S.day && !S.dateFrom && !anyDay);
    };
    /** Which day is at the top of the list, under the bar: the last separator that has gone under it. */
    let spyRaf = 0;
    function spyDay() {
        spyRaf = 0;
        const list = $('program-list'), bar = $('day-bar');
        if (!bar || !bar.offsetParent || S.calMode || !list || !list.offsetParent) return;
        // the line is the bar's bottom edge; at the very end of the list (where the last day's separator
        // can never reach the bar) it is the bottom of what you can see
        let sc = list.parentElement;
        while (sc && sc !== document.body && !(/(auto|scroll)/.test(getComputedStyle(sc).overflowY) && sc.scrollHeight > sc.clientHeight + 1)) sc = sc.parentElement;
        if (!sc || sc === document.body) sc = document.scrollingElement || document.documentElement;
        const atEnd = sc.scrollTop > 0 && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2;
        const limit = atEnd ? (sc === (document.scrollingElement || document.documentElement) ? innerHeight : sc.getBoundingClientRect().bottom) : bar.getBoundingClientRect().bottom + 1;
        let day = list.dataset.firstDay || null;
        for (const h of list.querySelectorAll('.day-head[data-day]:not(.first)')) {
            if (h.getBoundingClientRect().top > limit) break;
            day = h.dataset.day;
        }
        if (day !== S.barDay) Render.dayBar(day);
    }
    /** v3.16.5: the one-time "tap ♡ to save" tip, once someone has scrolled past a few sessions (just in time, not up front). */
    function maybeHeartTip() {
        if (SkateSettings.get('heartHintDone') || S.calMode) return;
        const items = $('program-list')?.querySelectorAll('.program-item');
        if (!items || items.length < 6 || !$('day-bar')) return;
        if (items[3].getBoundingClientRect().bottom > $('day-bar').getBoundingClientRect().bottom) return;   // the 4th session is still in view
        SkateSettings.set('heartHintDone', true);
        SkateUI.toast('Tip: tap ♡ on a session to save it. Saved sessions come back up top.', 'info', 7000);
    }
    /** v3.31: "↑ Top" shows once the schedule has been scrolled about a screen (a jump down to the outdoor rinks, a long day); never on the map, which does not scroll. */
    let topLifted = false;                // "Top" was tapped: when the list arrives, the bird on its twig gives a little hop
    function topButton() {
        const b = $('btn-top'), panel = $('programs-panel');
        if (!b || !panel) return;
        const show = !S.mapMode && panel.scrollTop >= Math.max(480, panel.clientHeight * 0.9);
        if (show) {
            // v3.33: the button is the blue jay itself: the site's own drawing goes in the first time it shows
            const jay = b.querySelector('.tt-jay');
            if (jay && !jay.firstChild) jay.innerHTML = (window.SkateBird && SkateBird.SVG) || '<span class="tt-arrow">↑</span>';
        } else if (!b.classList.contains('hidden') && b.classList.contains('go') && panel.scrollTop > 4) {
            return;                       // tapped and on its way up: it stays until its bird has flown (the click's timer puts it away)
        }
        if (!show) b.classList.remove('go');
        b.classList.toggle('hidden', !show);
        if (topLifted && panel.scrollTop < 4) {
            topLifted = false;
            if (window.SkateBird && typeof SkateBird.cheer === 'function') SkateBird.cheer();
        }
    }
    // v3.34: the jay on the "Top" button beats its wings for as long as the schedule is being scrolled, up or down, and
    // holds them out again a moment after it stops (style-v3.css: .to-top.flap). The two beats it gave every few
    // seconds were over before anyone saw them.
    let flapTimer = 0;
    function topFlap(e) {
        if (e.target !== $('programs-panel')) return;         // the schedule itself: not the pills sliding sideways, not a list inside a sheet
        noticeWait();                                         // v3.38: see noticeSoon
        const b = $('btn-top');
        if (!b) return;
        b.classList.add('flap');
        clearTimeout(flapTimer);
        flapTimer = setTimeout(() => b.classList.remove('flap'), 380);
    }
    document.addEventListener('scroll', (e) => { topFlap(e); if (!spyRaf) spyRaf = requestAnimationFrame(() => { spyDay(); maybeHeartTip(); topButton(); flowMore(); }); }, { capture: true, passive: true });

    /** Sessions per day under every filter but the day ones: what the date picker marks and counts. */
    function sessionsByDay() {
        const keep = [S.day, S.dateFrom, S.dateTo, S.paidMatching];
        S.day = ''; S.dateFrom = null; S.dateTo = null;
        let list = [];
        try { list = computeFiltered(); } finally { [S.day, S.dateFrom, S.dateTo, S.paidMatching] = keep; }
        const m = new Map();
        list.forEach(p => { const d = P.dateStr(p).slice(0, 10); if (d) m.set(d, (m.get(d) || 0) + 1); });
        return m;
    }
    /** v3.16: a month calendar under the bar's date: tap a day, tap another for a range, then Show. */
    Actions.openDates = function () {
        const counts = sessionsByDay();
        const today = SkateTime.todayKey();
        const keys = [...counts.keys()].sort();
        const first = S.showPast && keys.length && keys[0] < today ? keys[0] : today;
        const last = keys.length && keys[keys.length - 1] > today ? keys[keys.length - 1] : SkateTime.addDays(today, 30);
        let pick = S.dateFrom ? { from: S.dateFrom, to: S.dateTo } : null;
        let month = (S.dateFrom || today).slice(0, 7);
        const shift = (m, n) => { const x = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`; };
        const total = (a, b) => { let n = 0; counts.forEach((c, k) => { if (k >= a && k <= b) n += c; }); return n; };
        const box = el('div', { class: 'dp' });
        const draw = () => {
            box.innerHTML = '';
            const y = Number(month.slice(0, 4)), mo = Number(month.slice(5, 7)) - 1;
            box.appendChild(el('div', { class: 'dp-head' }, [
                el('button', { type: 'button', class: 'dp-nav', dataset: { nav: '-1' }, 'aria-label': 'Previous month', disabled: month <= first.slice(0, 7) ? '' : null }, ['‹']),
                el('strong', { class: 'dp-month' }, [new Date(y, mo, 1).toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })]),
                el('button', { type: 'button', class: 'dp-nav', dataset: { nav: '1' }, 'aria-label': 'Next month', disabled: month >= last.slice(0, 7) ? '' : null }, ['›'])
            ]));
            const grid = el('div', { class: 'dp-grid' });
            ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].forEach(w => grid.appendChild(el('span', { class: 'dp-wd', 'aria-hidden': 'true' }, [w])));
            const lead = new Date(y, mo, 1).getDay(), days = new Date(y, mo + 1, 0).getDate();
            for (let i = 0; i < lead; i++) grid.appendChild(el('span', { class: 'dp-pad' }, []));
            for (let n = 1; n <= days; n++) {
                const k = `${month}-${String(n).padStart(2, '0')}`, c = counts.get(k) || 0;
                const cls = ['dp-day'];
                if (k === today) cls.push('today');
                if (!c) cls.push('none');
                if (pick && k >= pick.from && k <= pick.to) cls.push('sel', k === pick.from ? 'start' : '', k === pick.to ? 'end' : '');
                grid.appendChild(el('button', {
                    type: 'button', class: cls.filter(Boolean).join(' '), dataset: { d: k }, disabled: k < first || k > last ? '' : null,
                    'aria-label': `${parseLocalDate(k).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })}, ${c} session${c === 1 ? '' : 's'}`
                }, [String(n)]));
            }
            box.appendChild(grid);
            const n = pick ? total(pick.from, pick.to) : 0;
            box.appendChild(el('p', { class: 'dp-hint' }, [pick ? (pick.from === pick.to ? `${rangeLabel(pick.from)}. Tap another day for a range.` : rangeLabel(pick.from, pick.to)) : 'Tap a day, then another for a range.']));
            box.appendChild(el('div', { class: 'dp-foot' }, [
                el('button', { type: 'button', class: 'btn-small dp-any', dataset: { any: '1' } }, ['Any date']),
                el('button', { type: 'button', class: 'btn-primary dp-go', dataset: { go: '1' }, disabled: pick ? null : '' }, [pick ? `Show ${n.toLocaleString('en-CA')} session${n === 1 ? '' : 's'}` : 'Show'])
            ]));
        };
        box.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (!b || b.disabled) return;
            if (b.dataset.nav) { month = shift(month, Number(b.dataset.nav)); draw(); return; }
            if (b.dataset.any) { Popover.close(); Actions.setDates(null); return; }
            if (b.dataset.go) { Popover.close(); if (pick) Actions.setDates(pick.from, pick.to); return; }
            const k = b.dataset.d;
            if (!k) return;
            pick = (!pick || pick.from !== pick.to || k < pick.from) ? { from: k, to: k } : { from: pick.from, to: k };
            draw();
        });
        draw();
        Popover.open($('db-date'), [{ node: box }], 'One day, or a range', { width: 300 });
    };
    Actions.setAge = function (v) { const n = parseInt(v, 10); S.age = Number.isFinite(n) ? n : null; filtersChanged(); };
    Actions.setSort = function (id) {
        S.sort = id;
        if (id === 'near' && !SkateGeo.getUserLocation()) {
            Modal.close('filters-modal');
            Actions.openRinks({ ask: 'Nearest first needs a spot to measure from.' });
        }
        filtersChanged();
    };
    /** v3.12: the Data status sheet (the "checked" part of the status line). */
    Actions.openStatus = function () {
        S.statusAll = false;
        Render.dataStatus();
        $('status-body').scrollTop = 0;
        Modal.open('status-modal');
    };
    /** v3.12: only sessions within `km` of the reader's spot (null = any distance). Needs a spot: asks for one first. */
    Actions.setRadius = function (km) {
        const v = CFG.radiusOptions.includes(km) ? km : null;
        if (v && !SkateGeo.getUserLocation()) {
            S.radiusWanted = v;
            Modal.close('filters-modal');
            Actions.openRinks({ ask: `Within ${v} km needs a starting point. The filter applies as soon as it is set.` });
            return;
        }
        S.radius = v; S.radiusWanted = null;
        filtersChanged();
    };
    /** saved / past / mine / paid switches (Filters sheet + status popover + pills). */
    Actions.setFlag = function (flag, on) {
        if (flag === 'saved') S.savedOnly = !!on;
        else if (flag === 'past') S.showPast = !!on;
        else if (flag === 'paid') S.paidVisible = !!on;
        else if (flag === 'free') S.paidVisible = !on;
        else if (flag === 'dropped') S.showDropped = !!on;
        else if (flag === 'mine') {
            const keys = SkateSettings.get('myRinks') || [];
            if (on && !keys.length) { Modal.close('filters-modal'); Actions.openRinks(); return; }
            S.rinkScope = on ? 'mine' : 'all';
            if (on && !S.paidVisible) {
                // every one of my rinks paid-only? show them rather than an empty list
                const splits = keys.map(k => upcomingSplit(k));
                if (splits.some(sp => sp.paid > 0) && splits.every(sp => sp.free === 0)) ensurePaidVisibleFor(keys.find(k => upcomingSplit(k).paid > 0), 'Your rinks');
            }
        }
        filtersChanged();
    };
    Actions.resetFilters = function () {
        S.types = {}; S.who = {}; S.cities = []; S.day = ''; S.age = null; S.savedOnly = false;
        S.showPast = false; S.nearRink = null; S.rinkScope = 'all'; S.sort = 'time'; S.paidVisible = true;
        S.showDropped = false; S.moreFilters = false; S.expandedCats = {}; S.radius = null; S.radiusWanted = null; S.dateFrom = null; S.dateTo = null; S.ice = 'all';
        filtersChanged();
    };
    /** Tapping a pill removes that one filter (or toggles ⭐ My rinks). */
    Actions.removePill = function (key) {
        if (key === 'mine') return Actions.setFlag('mine', S.rinkScope !== 'mine');
        if (key === `type:${OTHER_KEY}`) { const t = { ...S.types }; OTHER_GROUP.forEach(c => delete t[c]); S.types = t; }
        else if (key.startsWith('type:')) { const t = { ...S.types }; delete t[key.slice(5)]; S.types = t; }
        else if (key.startsWith('city:')) S.cities = S.cities.filter(c => c !== key.slice(5));
        else if (key === 'day') S.day = '';
        else if (key === 'dates') { S.dateFrom = null; S.dateTo = null; }
        else if (key === 'ice') S.ice = 'all';
        else if (key === 'age') S.age = null;
        else if (key === 'saved') S.savedOnly = false;
        else if (key === 'near') S.nearRink = null;
        else if (key === 'paid') S.paidVisible = true;
        else if (key === 'past') S.showPast = false;
        else if (key === 'dropped') S.showDropped = false;
        else if (key === 'cities') S.cities = [];
        else if (key === 'sort') S.sort = 'time';
        else if (key === 'radius') S.radius = null;
        filtersChanged();
    };
    Actions.setCalMode = function (on) {
        S.calMode = !!on;
        SkateSettings.setAll({ calMode: S.calMode }, { quiet: true });
        if (S.mapMode) return setMapMode(false);   // v3.23: List and Calendar are also the way out of the Map view
        Render.programs();
    };
    /** v3.12: pick a calendar (and show it): v3.28, from the tabs under the switch. 'week' is the grid; the rest are the day planner's views. */
    Actions.setCalType = function (type) {
        if (!CFG.calTypes.some(t => t.id === type)) return;
        if (type !== 'week') S.cal2By = type;
        S.calMode = true;
        SkateSettings.setAll({ cal2: type !== 'week', cal2By: S.cal2By, calMode: true }, { quiet: true });
        if (S.mapMode) return setMapMode(false, { keepScroll: false });
        Render.programs();
    };

    /** Calendar 2.0: pick a day on the strip. */
    Actions.cal2SetDay = function (day) {
        S.cal2Day = day;
        Render.calendar();
    };

    /** Calendar 2.0: show or hide today's ended sessions. */
    Actions.cal2ToggleEnded = function () {
        S.cal2ShowEnded = !S.cal2ShowEnded;
        Render.calendar();
    };

    /** One tap, the right app: Apple devices get the .ics (Calendar), Android gets Google Calendar, other desktops pick. */
    Actions.addToCalendar = function (p, anchor) {
        if (isApple()) return openIcs(p);
        if (isAndroid()) return openCalendarLink(p, 'google');
        const at = (anchor && document.contains(anchor)) ? anchor : (document.querySelector(`.program-item[data-pid="${P.id(p)}"] .btn-copy`) || document.body);
        Popover.open(at, Menus.calendar(p), 'Add to calendar');
    };

    /** Everything the search finds, whatever the other filters say (this visit only, like a saved session's: the saved filters stay). */
    Actions.searchOnly = function () {
        S.types = {}; S.kinds = null; S.who = {}; S.cities = []; S.day = ''; S.dateFrom = S.dateTo = null; S.age = null;
        S.paidVisible = true; S.rinkScope = 'all'; S.radius = null; S.ice = 'all';
        Actions.applyFilters();
    };
    /** The same on the map: every town, indoor and outdoor, for the name typed in its box. */
    Actions.rinksAnywhere = function () {
        S.cities = []; S.ice = 'all';
        Actions.applyFilters();
    };

    Actions.focusProgram = function (pid) {
        const find = () => S.filtered.findIndex(p => P.id(p) === pid);
        let idx = find();
        if (idx === -1) {
            // widen the net: clear every filter, include past + paid, all rinks
            // (session-only — the persisted prefs are untouched)
            // v3.57: every one of them. The distance, indoor / outdoor, the dates, the kind of hockey and Who were left on,
            // and a session they hid was "not in the current schedule anymore".
            S.types = {}; S.kinds = null; S.who = {}; S.cities = []; S.search = ''; S.day = ''; S.dateFrom = S.dateTo = null; S.age = null; S.savedOnly = false;
            S.showPast = true; S.showDropped = true; S.paidVisible = true; S.rinkScope = 'all'; S.nearRink = null; S.radius = null; S.ice = 'all';
            $('search-input').value = '';
            $('btn-search-clear').classList.add('hidden');
            Actions.applyFilters();
            idx = find();
        }
        if (idx === -1) return SkateUI.toast('That session is not in the current schedule anymore', 'error');
        if (idx >= 240) {
            // weeks away: that day alone (its date is a pill with an x), not the thousands of cards before it
            S.day = ''; S.dateFrom = S.dateTo = P.dateStr(S.filtered[idx]).slice(0, 10);
            Actions.applyFilters();
            idx = find();
        }
        if (S.calMode) { S.calMode = false; }
        if (idx >= S.limit) S.limit = idx + 1;
        if (S.mapMode) setMapMode(false, { keepScroll: false });      // from the map there was no list to show it in
        Render.programs();
        requestAnimationFrame(() => flash(document.querySelector(`.program-item[data-pid="${pid}"]`)));
    };

    Actions.pickWeatherSpot = function (id) {
        SkateWeather.setSpot(id).then(() => Render.weather());
    };

    /** Picking a paid-only rink (Markham, Canlan) with Paid off would show
     *  nothing — turn Paid on for them and say so. */
    function ensurePaidVisibleFor(key, what) {
        if (S.paidVisible) return;
        const sp = upcomingSplit(key);
        if (sp.free === 0 && sp.paid > 0) {
            S.paidVisible = true;
            SkateSettings.setAll({ freeOnly: false }, { quiet: true });      // (every caller filters and draws next)
            SkateUI.toast(`${what || 'That rink'} only has paid sessions. Paid is now on so they show.`, 'info', 4000);
        }
    }

    /** v3.58: a rink that was listed twice is one now, under one of its two ids: a star given to the other moves along. */
    function tidyMyRinks() {
        const was = (SkateSettings.get('myRinks') || []).map(String);
        const now = [...new Set(was.map(id => { const r = SkateGeo.rinkByLocation(id); return r && r.locationid != null ? String(r.locationid) : id; }))];
        SkateSettings.setAll({ myRinks: now }, { quiet: true });
    }
    Actions.toggleMyRink = function (key) {
        const mine = new Set(SkateSettings.get('myRinks') || []);
        mine.has(key) ? mine.delete(key) : mine.add(key);
        if (!mine.size && S.rinkScope === 'mine') S.rinkScope = 'all';
        SkateSettings.setAll({ myRinks: [...mine], rinkScope: S.rinkScope }, { quiet: true });      // drawn once, below
        if (mine.has(key)) ensurePaidVisibleFor(key);
        if (S.mapMode) SkateMap.refresh();     // the pin's ring and its popup; the list follows with the filters below
        Actions.applyFilters(true);
    };
    /**
     * v3.28: the My rinks pill before any rink is starred. It shows where the stars are: the blue jay lands on the
     * first ☆ in view (a card's in the list, a row's on the map) and says the line; where no star is in view
     * (a calendar, or a list scrolled away) the line comes up as a notice instead.
     */
    Actions.myRinksHelp = function () {
        const line = 'Tap a ☆ beside a rink to add it to My rinks. This pill then shows only your rinks.';
        const stars = S.calMode && !S.mapMode ? [] : [...document.querySelectorAll(S.mapMode ? '#rinks-list .btn-small.star' : '#program-list .where-star')];
        const star = stars.find(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.top > 70 && r.bottom < innerHeight - 8; });
        if (star && window.SkateBird && typeof SkateBird.point === 'function' && SkateBird.point(star, line, { direct: true })) return;   // v3.29: straight to the ☆, no swoop
        SkateUI.toast(line, 'info', 6000);
    };

    /* ---------- Rinks & map ---------- */
    /** The search box's two helpers: the clear ✕, and "measure distances from what I typed". */
    function syncRinkSearch() {
        const raw = $('rinks-search').value.trim();
        $('btn-rinks-search-clear').classList.toggle('hidden', !$('rinks-search').value);
        const from = $('btn-locator-search');
        from.classList.toggle('hidden', raw.length < 3);
        from.textContent = raw.length >= 3 ? `📍 Measure distances from “${raw.length > 30 ? raw.slice(0, 29) + '…' : raw}”` : '';
    }
    let rinkMapTimer = 0, rinkListFrame = 0;
    /**
     * Typing in the rink search. The list follows on the next frame (several letters inside one
     * frame cost one pass, and rows are moved, not rebuilt); the map waits for a pause, then
     * only adds or removes the pins that changed and jumps to them without an animation, so
     * it never fights the keyboard (v3.12.1: it used to rebuild every pin, redraw the list a
     * second time and fly there, at every pause).
     */
    Actions.rinkSearchTyped = function () {
        syncRinkSearch();
        if (!rinkListFrame) rinkListFrame = requestAnimationFrame(() => { rinkListFrame = 0; Render.rinks(); });
        clearTimeout(rinkMapTimer);
        rinkMapTimer = setTimeout(() => { SkateMap.syncPins(); SkateMap.fitPins({ animate: false }); }, 300);
    };
    Actions.clearRinkSearch = function (focus = true) {
        $('rinks-search').value = '';
        Actions.rinkSearchTyped();
        if (focus) $('rinks-search').focus();
    };

    /* ---------- The rink list as a sheet over the map (v3.23) ----------
     * On a phone the list sits over the bottom of the map at one of three heights: a strip (the count
     * and the distance chips), a peek (two or three rinks, the map above) and nearly all of it. Drag the
     * grip, the header or (until it is all the way up) the list itself; or tap the grip. On a wide screen
     * the list is a column beside the map and none of this runs. The height is one CSS variable on
     * #map-view: the sheet and the map's own corner controls both read it. */
    const Sheet = (() => {
        const STOPS = ['min', 'peek', 'full'];
        let stop = 'peek';
        const view = () => $('map-view'), box = () => $('map-sheet');
        const over = () => !view().classList.contains('hidden') && getComputedStyle(box()).position === 'absolute';
        let twoRows = 0;      // as last measured: the height that shows the header and the first two rinks
        function heights() {
            const H = view().clientHeight || 0;
            // the peek: two rinks at a glance and the map above them. Never more than 58% of the view (a small phone
            // then shows one rink and the start of the next); before anything is measured, a little under half.
            const peek = Math.round(twoRows ? Math.max(150, Math.min(twoRows, H * 0.58)) : Math.max(170, Math.min(H * 0.46, 280)));
            return { min: 60, peek, full: Math.max(H - 8, peek) };               // min: the grip and the count line
        }
        const paint = (h) => view().style.setProperty('--sheet-h', `${Math.round(h)}px`);
        let measureTimer = 0;
        /** How tall are the header and the first two rows, really? (Names wrap, a set spot adds a line: 150 to 280px.) */
        function measure() {
            const rows = $('rinks-list').querySelectorAll('.rink-row');
            if (!over() || rows.length < 2) return;
            const need = rows[1].offsetTop + rows[1].offsetHeight + 8;           // from the sheet's top edge to under the second row
            view().dataset.rows2 = String(need);                                 // (the tests wait for this before they look at heights)
            if (Math.abs(need - twoRows) < 4) return;
            const before = heights().peek;
            twoRows = need;
            if (stop !== 'peek' || view().classList.contains('dragging')) return;
            paint(heights().peek);
            if (Math.abs(heights().peek - before) > 12) SkateMap.reframe();      // the ring, if there is one, back in what still shows
        }
        function set(name) {
            stop = STOPS.includes(name) ? name : 'peek';
            view().dataset.stop = stop;
            $('sheet-grip').setAttribute('aria-expanded', stop === 'full' ? 'true' : 'false');
            if (over()) paint(heights()[stop]); else view().style.removeProperty('--sheet-h');
            // measured a moment later: rows just put on the page have not been given their real height yet
            clearTimeout(measureTimer);
            if (stop === 'peek') measureTimer = setTimeout(measure, 90);
        }
        /** How much of the map's bottom the list covers right now (0 beside the map). */
        const inset = () => (over() ? heights()[stop] : 0);
        function bind() {
            let drag = null;
            const start = (e) => {
                if (!over() || (e.pointerType === 'mouse' && e.button !== 0)) return;
                if (e.target.closest('select, input')) return;                              // a field on the sheet is typed in, not dragged
                // all the way up the list scrolls like any list; a mouse has its wheel at every height
                if (e.target.closest('.sheet-body') && (stop === 'full' || e.pointerType !== 'touch')) return;
                drag = { id: e.pointerId, y0: e.clientY, h0: box().getBoundingClientRect().height, moved: false, y: e.clientY, t: e.timeStamp, v: 0 };
                // followed on the window: a mouse leaves the sheet's edge before the sheet has moved under it
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', end);
                window.addEventListener('pointercancel', end);
            };
            const move = (e) => {
                if (!drag || e.pointerId !== drag.id) return;
                const dy = drag.y0 - e.clientY;
                if (!drag.moved) {
                    if (Math.abs(dy) < 6) return;                                            // still a tap
                    drag.moved = true;
                    view().classList.add('dragging');
                }
                const hs = heights();
                paint(Math.max(hs.min, Math.min(hs.full, drag.h0 + dy)));
                const dt = e.timeStamp - drag.t;
                if (dt > 0) drag.v = (drag.y - e.clientY) / dt;                              // pixels a millisecond, up is positive
                drag.y = e.clientY; drag.t = e.timeStamp;
            };
            const end = (e) => {
                if (!drag || e.pointerId !== drag.id) return;
                const d = drag; drag = null;
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', end);
                window.removeEventListener('pointercancel', end);
                view().classList.remove('dragging');
                if (!d.moved) return;                                                        // a tap: its click does the rest
                const hs = heights(), h = box().getBoundingClientRect().height;
                const to = Math.abs(d.v) > 0.45
                    ? (d.v > 0 ? (STOPS.find(n => hs[n] > h + 1) || 'full') : ([...STOPS].reverse().find(n => hs[n] < h - 1) || 'min'))   // a flick: the next stop that way
                    : STOPS.reduce((best, n) => (Math.abs(hs[n] - h) < Math.abs(hs[best] - h) ? n : best), 'peek');                  // let go: the nearest one
                set(to);
                // the drag must not also press what was under the finger when it ended
                const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
                box().addEventListener('click', swallow, { capture: true, once: true });
                setTimeout(() => box().removeEventListener('click', swallow, true), 350);
            };
            box().addEventListener('pointerdown', start);
            $('sheet-grip').addEventListener('click', () => set(stop === 'peek' ? 'full' : 'peek'));
            $('sheet-grip').addEventListener('keydown', (e) => {
                if (e.key === 'ArrowUp') { e.preventDefault(); set(stop === 'min' ? 'peek' : 'full'); }
                else if (e.key === 'ArrowDown') { e.preventDefault(); set(stop === 'full' ? 'peek' : 'min'); }
            });
            // the phone turned, the window resized, the keyboard came or went: the layout and the heights are worked out again
            const again = () => { if (S.mapMode) { fit(); SkateMap.resize(); } };
            if (window.ResizeObserver) new ResizeObserver(again).observe(view()); else window.addEventListener('resize', again);
        }
        /** Beside the map or over it? Decided by the room the view itself has (the schedule can be one column of three). */
        function fit(name) {
            const w = view().clientWidth, was = view().classList.contains('wide');
            if (w) view().classList.toggle('wide', w >= 640);
            set(name || stop);
            if (w && was !== view().classList.contains('wide')) SkateMap.reframe();   // the phone was turned: the ring back in view
        }
        return { set, fit, inset, bind, get stop() { return stop; } };
    })();

    /**
     * v3.23: the Map view on or off. The list (or the calendar) stays as it was underneath and comes
     * back where it was left. `render: false` when the caller is about to run the filters anyway.
     */
    let listScrollKept = 0;
    /**
     * v3.28: on a phone the Map view takes the page header and the day line off the screen (style-v3.css: body.map-mode
     * hides the day line, body.map-tight the header). The header stays while the blue jay may still fly from it to
     * the address box with its one tip: until that tip has been given, or a spot is set (then it never comes).
     * Decided as the map opens, not while it is being used: a header that vanished mid-use would shift the map.
     */
    const phoneWidth = () => window.matchMedia('(max-width: 640px)');     // the width at which the stylesheet puts the header away
    function mapChrome() {
        const on = S.mapMode && $('programs-panel').classList.contains('active');
        const tight = on && (!!SkateSettings.get('mapTipDone') || !!SkateGeo.getUserLocation());
        document.body.classList.toggle('map-mode', on);
        document.body.classList.toggle('map-tight', tight);
        // v3.29: the blue jay does not vanish with the header. While the header is away it perches in the search row,
        // between the address box and Filters, and goes back to its twig beside the title when the header returns.
        const jay = $('jay'), row = document.querySelector('#programs-panel .search-row'), brand = document.querySelector('.top-brand');
        if (!jay || !row || !brand) return;
        const away = tight && phoneWidth().matches;
        if (away && jay.parentElement !== row) row.insertBefore(jay, $('btn-filters'));
        else if (!away && jay.parentElement !== brand) brand.insertBefore(jay, brand.firstChild);
    }
    try { phoneWidth().addEventListener('change', () => mapChrome()); } catch (e) { /* an old browser without it: the bird moves the next time the map opens */ }

    function setMapMode(on, { render = true, keepScroll = true } = {}) {
        on = !!on;
        if (on === S.mapMode) return;
        const panel = $('programs-panel');
        if (on) listScrollKept = panel.scrollTop;
        S.mapMode = on;
        panel.classList.toggle('map-on', on);
        mapChrome();
        topButton();
        $('map-view').classList.toggle('hidden', !on);
        if (on) { panel.scrollTop = 0; askShown = null; Sheet.fit('peek'); }
        else { clearTimeout(spotTipTimer); if (window.SkateBird && SkateBird.pointing) SkateBird.hush(); }
        if (render) Render.programs();
        if (!on) panel.scrollTop = keepScroll && render ? listScrollKept : 0;
    }

    Actions.openRinks = async function (opts = {}) {
        S.rinksAsk = typeof opts.ask === 'string' ? opts.ask : '';
        // What is typed in the schedule's search box carries over when it names a place
        // ("Scarborough", a street, a rink): the map opens already narrowed to it.
        // (read from the box itself: the schedule search is debounced, so S.search can lag a fast tap)
        const carried = ($('search-input').value || '').trim();
        const carry = carried && SkateGeo.rinks.some(r => rinkMatchesQuery(r, foldText(carried)));
        $('rinks-search').value = carry ? carried : '';
        syncRinkSearch();
        const was = S.mapMode;
        setMapMode(true);
        if (was) Render.rinks();   // already on the map: only the question changed
        warmRinkRows();     // v3.12.1: the rest of the rows, built while nobody is typing
        try {
            await SkateMap.open(opts);   // lazy-loads Leaflet into the view
            if (S.rinksAsk && !SkateGeo.getUserLocation() && !(window.matchMedia && matchMedia('(pointer: coarse)').matches)) $('map-ask-input').focus();   // a phone's keyboard opens on the reader's own tap
            spotTip(1300);               // v3.24: for whoever put the question away before the blue jay knew to help
        } catch (e) {
            const canvas = $('map-canvas');
            if (canvas && !canvas.querySelector('.leaflet-pane')) canvas.innerHTML = '<div class="loading">The map could not load.</div>';
            Sheet.set('full');
            SkateUI.toast('The map could not load. The rink list still works.', 'error');
        }
    };
    Actions.closeRinks = function () { setMapMode(false); };

    /** A pin was tapped: its row comes to the top of the list (and the list comes up if it was put away). */
    function pinTapped(key) {
        const row = $('rinks-list').querySelector(`.rink-row[data-map-focus="${String(key).replace(/["\\]/g, '\\$&')}"]`);
        if (!row) return;
        if (Sheet.stop === 'min') Sheet.set('peek');
        const body = $('sheet-body');
        body.scrollTop += row.getBoundingClientRect().top - body.getBoundingClientRect().top - 4;
        row.classList.add('focused'); setTimeout(() => row.classList.remove('focused'), 1600);
    }

    /** After the user's point changes: distances everywhere, map dot, list order. */
    function locationChanged() {
        // v3.12: a radius picked before there was a spot starts counting now; no spot, no radius
        if (SkateGeo.getUserLocation()) {
            S.rinksAsk = '';
            SkateSettings.set('mapAsked', true);      // v3.23: a spot was set once: the map's first question is answered for good
            if (S.radiusWanted) { S.radius = S.radiusWanted; S.radiusWanted = null; SkateSettings.set('radius', S.radius); }
        }
        else if (S.radius) { S.radius = null; SkateSettings.set('radius', null); }
        SkateWeather.load(true);
        Actions.applyFilters(true);                   // distances everywhere; on the map: the rink list, its pins, the You marker and the ring
        if (S.mapMode) SkateMap.refresh();            // then the pins anew, for the distances in their popups (after the list: it settles how much map shows)
    }

    /** The map's question said why it could not be answered (location refused, address not found). */
    function askError(text) {
        const box = $('map-ask-err');
        box.textContent = text || '';
        box.classList.toggle('hidden', !text);
    }
    /** The first look starts with a distance (the ring is the point of it); a filter's own question keeps its own. */
    function armAskRadius() {
        if (S.rinksAsk || S.radius || S.radiusWanted) return false;
        S.radiusWanted = ASK_KM;
        return true;
    }

    Actions.useMyLocation = async function (opts = {}) {
        const btn = $('btn-share-location'), ask = $('btn-ask-locate');
        const armed = opts.fromAsk ? armAskRadius() : false;
        btn.disabled = ask.disabled = true; btn.textContent = ask.textContent = 'Locating…';
        askError('');
        try {
            const loc = await SkateGeo.locateMe();
            SkateGeo.setUserLocation(loc);
            locationChanged();
        } catch (e) {
            if (armed) S.radiusWanted = null;
            $('locator-status').textContent = e.message;
            askError(e.message);
        }
        btn.disabled = ask.disabled = false; btn.textContent = 'Near me'; ask.textContent = 'Use my location';
    };
    /** The map's question, answered with an address or a postal code. */
    Actions.askGo = async function () {
        const text = $('map-ask-input').value.trim();
        if (text.length < 3) { askError('Type an address, an intersection or a postal code.'); $('map-ask-input').focus(); return; }
        const armed = armAskRadius(), go = $('btn-ask-go');
        go.disabled = true;
        askError('');
        try {
            const loc = await SkateGeo.geocode(text);
            SkateGeo.setUserLocation(loc);
            $('map-ask-input').value = '';
            locationChanged();
        } catch (e) {
            if (armed) S.radiusWanted = null;
            askError(e.message);
        }
        go.disabled = false;
    };
    /** "Not now": every rink, and the question does not come back by itself. */
    Actions.askSkip = function () {
        SkateSettings.set('mapAsked', true);
        S.rinksAsk = ''; S.radiusWanted = null;
        Render.rinks();
        spotTip(450);
    };
    /**
     * v3.24: with the question put away, nothing said that the box at the top is where an address goes.
     * The blue jay says it, once: it lands on the box and holds up one line. Not while the question is
     * up, not once a spot is set, not if the reader is already typing there.
     */
    let spotTipTimer = 0;
    function spotTip(delay) {
        clearTimeout(spotTipTimer);
        if (SkateSettings.get('mapTipDone') || !window.SkateBird || typeof SkateBird.point !== 'function') return;
        spotTipTimer = setTimeout(() => {
            const box = document.querySelector('.search-row .rinks-search-box');
            if (!S.mapMode || !box || SkateGeo.getUserLocation() || askState() || SkateSettings.get('mapTipDone')) return;
            if (document.activeElement === $('rinks-search') || $('rinks-search').value) return;
            // v3.25: it gets there by a swoop over the middle of the map that shows, and the tip counts as given
            // only once its line is up (a tap while it is still flying means nobody read it)
            const stage = $('map-stage').getBoundingClientRect();
            const via = { x: stage.left + stage.width * 0.58, y: stage.top + Math.max(70, (stage.height - Sheet.inset()) * 0.5) };
            SkateBird.point(box, 'Type your address or postal code here to see what is near you.', { via, onShown: () => SkateSettings.set('mapTipDone', true) });
        }, delay);
    }

    /** Forget the saved location: distances, Nearest order and the weather spot fall back. */
    Actions.clearLocation = function () {
        SkateGeo.setUserLocation(null);
        S.sort = S.sort === 'near' ? 'time' : S.sort;
        persistFilters();
        locationChanged();
        $('locator-status').textContent = 'Location cleared. Distances are off until you set one again.';
    };

    /* ---------- Add to Home Screen (phones) ---------- */
    const isMobileBrowser = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
    let deferredInstall = null;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });

    /** One-time card above the list on phones (browser, not the installed app). */
    // v3.16.4: no install card in the list any more (on a phone it pushed the first sessions off the screen);
    // Settings keeps "Add to Home Screen" (Actions.openInstall)
    Render.installHint = function () {
        const box = $('install-hint');
        if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
    };

    Actions.openInstall = function () {
        SkateSettings.set('installSeen', true);
        Render.installHint();
        const body = $('install-body');
        if (isStandalone()) {
            body.innerHTML = '<p>You are already using the installed app.</p>';
        } else if (isIOS()) {
            body.innerHTML = `<ol class="install-steps"><li>Tap the <strong>Share</strong> button in Safari (the square with an arrow, bottom of the screen).</li><li>Scroll and choose <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong>.</li></ol>
                <p class="settings-hint">Added it a while ago and the top of the app looks blurred? Remove the icon and add it again: iOS reads the app's settings only when the icon is created.</p>`;
        } else if (deferredInstall) {
            body.innerHTML = '<p>Your browser can install it directly.</p><button class="btn-primary" id="btn-install-now">Install</button>';
            $('btn-install-now').onclick = async () => { const ev = deferredInstall; deferredInstall = null; try { await ev.prompt(); } catch {} Modal.close('install-modal'); };
        } else if (isMobileBrowser()) {
            body.innerHTML = '<ol class="install-steps"><li>Open the browser menu (the three dots).</li><li>Choose <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li><li>Confirm.</li></ol>';
        } else {
            body.innerHTML = '<p>On your phone, open this site in Safari or Chrome and choose <strong>Add to Home Screen</strong>. The QR code in Settings gets you there.</p>';
        }
        Modal.close('settings-modal');
        Modal.open('install-modal');
    };

    /** Measure distances from what is typed in the rink search (an address, a postal code, a neighbourhood). */
    Actions.searchLocation = async function () {
        const btn = $('btn-locator-search');
        const text = $('rinks-search').value.trim();
        if (!text) return;
        btn.disabled = true;
        $('locator-status').textContent = 'Searching…';
        try {
            const loc = await SkateGeo.geocode(text);
            SkateGeo.setUserLocation(loc);
            // the text was a place, not a rink filter: show every rink again, nearest first
            $('rinks-search').value = '';
            syncRinkSearch();
            locationChanged();
        } catch (e) {
            $('locator-status').textContent = e.message;
        }
        btn.disabled = false;
    };

    Actions.filterToRink = function (key, name) {
        S.nearRink = { key, name };
        // widen anything that would hide this rink's sessions
        if (S.rinkScope === 'mine' && !(SkateSettings.get('myRinks') || []).includes(key)) S.rinkScope = 'all';
        const rink = SkateGeo.rinkByLocation(key);
        if (rink && rink.paid) { S.paidVisible = true; SkateSettings.set('freeOnly', false); }
        ensurePaidVisibleFor(key, name);
        setMapMode(false, { render: false });      // v3.23: out of the Map view, to that rink's sessions from the top
        Actions.applyFilters();
        SkateUI.toast(`Showing only ${name}. Tap the pill's x to clear.`, 'info', 3500);
    };

    /* ---------- Section visibility + first-visit setup ---------- */
    let chatBooted = false;   // guards the badge refresh before SkateChat.init()

    /* ---------- The community code (v3.8: loaded only when wanted) ----------
     * nostr.bundle.js alone is 250 KB; with the chat, guides, moderation and
     * dev-chat modules the stack is ~360 KB that a schedule-only visit never
     * needs. The scripts are injected on demand (fetched in parallel, run in
     * order), the service worker keeps every versioned file cache-first, so
     * the first enable downloads once and every later load is instant and
     * always the version index.html names. */
    const COMMUNITY_SCRIPTS = [
        '../assets/js/nostr.bundle.js?v=1',
        'projects/js/moderation.js?v=10',
        'projects/js/nostr-core.js?v=8',
        'projects/js/sealed.js?v=2',
        'projects/js/chat-v2.js?v=33',
        'projects/js/stickers.js?v=4',
        'projects/js/devchat.js?v=11',
        'projects/js/guides.js?v=7',
        'projects/js/profanity-list.js?v=1'
    ];
    const loadedScripts = new Map();   // src -> promise: two callers asking at once share one <script>, a failure can be retried
    function loadScript(src) {
        let p = loadedScripts.get(src);
        if (p) return p;
        p = new Promise((resolve, reject) => {
            const tag = document.createElement('script');
            tag.src = src;
            tag.async = false;   // dynamic scripts with async=false run in insertion order
            tag.dataset.lazy = '1';   // v3.12.2: loaded by the app, not by index.html: not part of the release identity
            tag.onload = () => resolve();
            tag.onerror = () => { tag.remove(); loadedScripts.delete(src); reject(new Error(`could not load ${src.split('/').pop().split('?')[0]}`)); };
            document.head.appendChild(tag);
        });
        loadedScripts.set(src, p);
        return p;
    }
    const communityLoaded = () => !!(window.NostrTools && window.SkateMod && window.SkateNostr && window.SkateSeal && window.SkateChat && window.SkateGuides && window.SkateDev);   // each module attaches itself to window
    let communityCodePromise = null;
    function loadCommunityCode() {
        if (communityLoaded()) return Promise.resolve();
        if (communityCodePromise) return communityCodePromise;
        S.communityState = 'loading';
        Render.chatLoading();
        communityCodePromise = Promise.all(COMMUNITY_SCRIPTS.map(src =>
            loadScript(src).catch(e => { if (/profanity/.test(src)) return; throw e; })   // the word list degrades gracefully
        )).then(() => {
            if (!communityLoaded()) throw new Error('community modules missing after load');
            S.communityState = 'ready';
            SkateDev.bind();
        }).catch(e => {
            communityCodePromise = null;
            S.communityState = 'failed';
            S.communityError = e.message;
            Render.chatLoading();
            throw e;
        });
        return communityCodePromise;
    }
    /** Just the signing library (the City-refresh doorbell signs a throwaway note). */
    const ensureNostrTools = () => window.NostrTools ? Promise.resolve() : loadScript(COMMUNITY_SCRIPTS[0]);

    /* ---------- v3.32: a DM count while the Chats section is off ----------
     * With Chats off nothing of the chat is loaded and no relay is connected, so a DM, or the dev's reply to a feedback
     * message, sat unseen until Chats was opened again. Now a count shows on the ⋮ button, as "Chats (n new)" in its
     * menu (which switches Chats on and opens them), on the Feedback line for the dev's replies, and beside the Chats
     * switch in Settings.
     * The rule (decided with the user, 2026-12-04; Settings says it in words): the check runs only on a device that
     * holds a chat key (the person has opened chat here before) and only while Allow DMs is on. It is one read-only
     * question to the site's own relay, on arriving and then every CFG.dmPeek.everyMin minutes while the page is in
     * view (projects/js/dmpeek.js: fetched only then). Allow DMs off, or no key: no connection at all, as before.
     * With the chat itself up (a section is on) the same count comes from the chat's own state and nothing is asked.
     */
    const DM_PEEK_SCRIPT = 'projects/js/dmpeek.js?v=3';
    const SEAL_SCRIPT = COMMUNITY_SCRIPTS.find(s => s.includes('/sealed.js'));
    /** v3.43: the peek opens sealed boxes: the nostr bundle and sealed.js, fetched only when there is a box to try. */
    const ensureSealTools = async () => { await ensureNostrTools(); if (!window.SkateSeal) await loadScript(SEAL_SCRIPT); };
    let dmPeeked = null, dmPeekAt = 0, dmPeekBusy = false;
    const devInboxKey = () => CFG.devPubkey || CFG.ownerPubkey || '';
    /** The chat key on this device, if any: one read of localStorage. */
    function chatKeyHere() {
        try {
            const id = JSON.parse(localStorage.getItem('skate_identity_v1') || 'null');
            return id && /^[0-9a-f]{64}$/.test(id.pk || '') && /^[0-9a-f]{64}$/.test(id.sk || '') ? id : null;
        } catch { return null; }
    }
    /** May the relay be asked? Not while the chat is up (it counts for itself), not without a key, not with Allow DMs off (the dev's own inbox apart: it exists to receive). */
    function dmPeekWanted() {
        if (chatBooted || communityBootPromise || !CFG.dmPeek || !CFG.dmPeek.relay) return false;
        const id = chatKeyHere();
        return !!id && (SkateSettings.get('dmsAllowed') !== false || id.pk === devInboxKey());
    }
    async function dmPeekRun() {
        if (dmPeekBusy || !dmPeekWanted() || document.visibilityState !== 'visible' || navigator.onLine === false) return;
        dmPeekBusy = true;
        dmPeekAt = Date.now();
        try {
            await loadScript(DM_PEEK_SCRIPT);
            const legacy = Date.now() < Date.parse((CFG.sealed && CFG.sealed.legacyUntil) || '2027-02-01T00:00:00-05:00');
            const res = await window.SkateDmPeek.count({ relay: CFG.dmPeek.relay, dev: devInboxKey(), tools: ensureSealTools, legacy });
            if (res && dmPeekWanted()) { dmPeeked = res; Render.dmBadges(); }      // (null = the relay could not be asked: what was shown stays)
        } catch (e) { /* no count this round */ }
        dmPeekBusy = false;
    }
    /** New DMs right now: { chats, dev, from } from the chat's own state when it is up, else from the last look at the relay. */
    function dmCounts() {
        if (chatBooted && window.SkateChat) {
            const st = SkateChat.getState(), dev = devInboxKey(), mine = SkateChat.getIdentity().pk;
            const unread = (t) => (t && t.messages ? t.messages.filter(m => !m.mine && !m.deleted && m.ts > (t.lastReadTs || 0)).length : 0);
            const total = st.totalDmUnread || 0;
            const devN = mine === dev ? total : Math.min(total, unread((st.dmThreads || {})[dev]));
            const from = Object.entries(st.dmThreads || {}).filter(([pk, t]) => pk !== dev && unread(t) > 0).map(([pk]) => pk);
            return { chats: total - devN, dev: devN, from, ownerUp: mine === dev };
        }
        return dmPeeked && dmPeekWanted() ? { chats: dmPeeked.chats, dev: dmPeeked.dev, from: dmPeeked.from, ownerUp: false } : { chats: 0, dev: 0, from: [], ownerUp: false };
    }
    /** The count on the ⋮ button, the "Chats" line of its menu, the Feedback line and the Chats switch in Settings. */
    Render.dmBadges = function () {
        const c = dmCounts(), hidden = SkateSettings.get('showChats') === false;
        // with Chats on its own tab carries the badge: the ⋮ button and its menu line are for when there is no tab to look at
        const n = hidden ? c.chats + c.dev : 0;
        const badge = $('more-badge');
        badge.textContent = n > 99 ? '99+' : String(n);
        badge.classList.toggle('hidden', !n);
        $('btn-more').setAttribute('aria-label', `More: feedback, refresh, settings${n ? `. ${n} new message${n === 1 ? '' : 's'}` : ''}`);
        const line = $('btn-dms');
        line.classList.toggle('hidden', !(hidden && c.chats));
        $('dms-badge').textContent = `${c.chats > 99 ? '99+' : c.chats} new`;
        if (!c.ownerUp) {                                 // (on the dev's own device, with the chat up, devchat.js keeps this badge itself)
            const fb = $('feedback-badge');
            fb.textContent = String(c.dev);
            fb.classList.toggle('hidden', !c.dev);
        }
        const sw = document.querySelector('#settings-sections button[data-vis="showChats"]');
        if (sw) sw.textContent = `Chats${hidden && c.chats + c.dev ? ` (${c.chats + c.dev})` : ''}`;
    };
    /** "Chats (n new)" in the ⋮ menu: the section comes on (it says so, and how to hide it again) and the messages open. */
    Actions.openNewDms = async function () {
        const c = dmCounts();
        if (c.from.length === 1) return Actions.jumpToConversation('dm', c.from[0]);
        Actions.ensureSectionVisible('showChats');
        try { await Actions.bootCommunity(); } catch { return; }
        Actions.switchView('chats');
    };

    /* ---------- Members' entrance (v3.11) ----------
     * projects/js/gate.js is fetched only for the #hq link, or on a device that
     * has been let in before. An ordinary visit never downloads it and never
     * contacts the members' server. */
    const GATE_SCRIPT = 'projects/js/gate.js?v=5';
    /** Let in before, with the key now on this device? Reads two localStorage entries, nothing else. */
    function gateKnown() {
        try {
            const id = JSON.parse(localStorage.getItem('skate_identity_v1') || 'null');
            if (!id || !id.pk) return false;
            // the site owner's own key(s): always, on any device that holds one
            const admins = (CFG.gate && Array.isArray(CFG.gate.admins) && CFG.gate.admins.length) ? CFG.gate.admins : [CFG.devPubkey];
            if (admins.includes(id.pk)) return true;
            const st = JSON.parse(localStorage.getItem('skate_gate_v1') || 'null');
            return !!(st && ((st.members && st.members[id.pk]) || st.invited === id.pk));
        } catch { return false; }
    }
    Actions.openGate = async function (opts) {
        const quiet = !!(opts && opts.quiet);
        try { await ensureNostrTools(); await loadScript(GATE_SCRIPT); }
        catch { if (!quiet) SkateUI.toast('Could not load that part of the site. Try again online.', 'error', 3500); return; }
        return window.SkateGate.open({ quiet });
    };

    /** Loading / failed / connecting placeholder in the Chats list until the stack is up. */
    Render.chatLoading = function () {
        if (chatBooted) return;
        const list = $('conversation-list');
        if (!list) return;
        list.innerHTML = '';
        const li = el('li', { class: 'conv-empty community-loading' });
        if (S.communityState === 'failed') {
            li.append(
                el('p', {}, [`Chat could not load${S.communityError ? ` (${S.communityError})` : ''}. Check your connection.`]),
                el('button', { class: 'btn-primary btn-small', onclick: () => Actions.bootCommunity().catch(() => {}) }, ['Try again'])
            );
        } else {
            li.append(el('p', {}, [S.communityState === 'loading' ? 'Loading chat… the first time takes a moment; after that it is instant.' : 'Connecting…']));
        }
        list.appendChild(li);
    };

    /**
     * Boot the community stack (code → relays → chat → guides) once, and only
     * when a community section is on (or a deep link asks for it). A
     * schedule-only visit downloads none of it and opens zero websockets
     * (v3.32: but for the DM check on a device that holds a chat key and has
     * Allow DMs on: one read-only question to the site's own relay, see dmPeekRun).
     */
    let communityBootPromise = null, guidesHooked = false;
    const chatsViewOnScreen = () => S.chatOpen && document.querySelector('.view-panel.active')?.id === 'chats-panel';
    Actions.bootCommunity = function () {
        if (communityBootPromise) return communityBootPromise;
        communityBootPromise = (async () => {
            try {
                await loadCommunityCode();
                SkateMod.resetLocal();     // un-latch, in case anything checked before the word list arrived
                await SkateChat.init();    // identity, state, relays, subscriptions
                chatBooted = true;
                SkateChat.setViewOpen(chatsViewOnScreen());
                SkateChat.onUpdate(Render.chatUI);
                SkateStickers.onReady(() => Render.chatUI(SkateChat.getState()));   // v3.48: stickers already on screen become pictures
                if (!netbarHooked) { netbarHooked = true; SkateNostr.onStatus(st => Render.netbar(st.connected)); }
                SkateDev.attach();
                if (SkateSettings.get('showGuides') !== false) {
                    SkateGuides.load();
                    if (!guidesHooked) { guidesHooked = true; SkateGuides.onUpdate(scheduleGuidesRender); }
                }
                Render.chatUI(SkateChat.getState());
            } catch (e) {
                communityBootPromise = null;
                console.warn('[community] boot failed:', e.message);
                Render.chatLoading();
                throw e;
            }
        })();
        return communityBootPromise;
    };

    /** Offline banner in the conversation view: no relay reachable right now. */
    let netbarHooked = false;
    Render.netbar = function (connected) {
        const bar = $('chat-netbar');
        if (bar) bar.classList.toggle('hidden', !(chatBooted && connected === 0));
    };

    /** A notification or deep link lands in a conversation: section on, Chats view, thread open. */
    Actions.jumpToConversation = async function (kind, id) {
        Actions.ensureSectionVisible('showChats');
        try { await Actions.bootCommunity(); } catch { return; }
        Actions.switchView('chats');
        Actions.openConversation(kind, id);
    };

    /** Settings → Notify: ask the browser once; iPhones cannot do this for a website. */
    Actions.enableNotifications = async function () {
        if (typeof Notification === 'undefined') {
            SkateSettings.set('notifyDesktop', false);
            SkateUI.toast('This browser cannot show notifications for a website (iPhone Safari only allows them for installed apps with push, which this site does not use).', 'info', 6000);
            Render.settings();
            return;
        }
        let perm = Notification.permission;
        if (perm === 'default') { try { perm = await Notification.requestPermission(); } catch { perm = 'denied'; } }
        if (perm !== 'granted') {
            SkateSettings.set('notifyDesktop', false);
            SkateUI.toast('Notifications are blocked for this site. Allow them in the browser\'s site settings, then switch Notify on again.', 'error', 5000);
        } else {
            SkateUI.toast('You will be notified of DMs and @mentions while this tab is in the background.', 'success', 4000);
        }
        Render.settings();
    };

    /** Both sections off (and nothing else needs the relays): goodbye, sockets closed, badge cleared. */
    Actions.shutdownCommunity = function () {
        if (!chatBooted) { communityBootPromise = null; return; }
        try { SkateGuides.stop(); } catch {}
        try { SkateChat.shutdown(); } catch {}
        chatBooted = false;
        communityBootPromise = null;
        S.communityState = 'ready';
        dmPeeked = null;                // v3.32: the chat is down again: the count goes, and the relay is asked afresh
        Render.dmBadges();
        setTimeout(dmPeekRun, 1500);
        $('chats-badge').classList.add('hidden');
        Render.netbar(1);
        Render.chatLoading();
    };

    /** First visit not yet handled? (Existing users are grandfathered.) */
    const setupPending = () =>
        !SkateSettings.get('setupDone') && !SkateSettings.get('experience') && !SkateSettings.get('displayName');

    /**
     * Community boots only when a section is on AND the visitor has had
     * their say. Deep links that need chat call bootCommunity() directly.
     */
    const communityWanted = () =>
        !setupPending() &&
        (SkateSettings.get('showGuides') !== false || SkateSettings.get('showChats') !== false);

    Actions.applyVisibility = function () {
        const guidesOn = SkateSettings.get('showGuides') !== false;
        document.body.classList.toggle('hide-guides', !guidesOn);
        document.body.classList.toggle('hide-chats', SkateSettings.get('showChats') === false);
        Render.tabs();
        if (chatBooted) {
            Render.chatUI(SkateChat.getState());   // repopulate the rebuilt badge
            // guides follow their own switch while the stack is up
            if (guidesOn) { SkateGuides.load(); if (!guidesHooked) { guidesHooked = true; SkateGuides.onUpdate(scheduleGuidesRender); } }
            else SkateGuides.stop();
            SkateChat.setViewOpen(chatsViewOnScreen());
        }
        if (communityWanted()) Actions.bootCommunity().catch(() => {});   // late enable → load + boot now
        else Actions.shutdownCommunity();                                 // both off → silence
        // never leave the user staring at a hidden panel
        const active = document.querySelector('.view-panel.active');
        if (active && ((active.id === 'guides-panel' && SkateSettings.get('showGuides') === false) ||
                       (active.id === 'chats-panel' && SkateSettings.get('showChats') === false))) {
            Actions.switchView('programs');
        }
    };

    /** Deep links (shared guides, group invites, DMs) re-enable a hidden
     *  section — following a link is an explicit request to see it. */
    Actions.ensureSectionVisible = function (visKey) {
        if (SkateSettings.get(visKey) === false) {
            SkateSettings.set(visKey, true);
            Actions.applyVisibility();
            SkateUI.toast(`${visKey === 'showGuides' ? 'Guides' : 'Chats'} switched on. Hide it again in Settings.`, 'info', 3500);
        }
    };

    /**
     * First visit, v3.4: no welcome form. The visitor lands on Toronto
     * leisure and figure skating (the two kinds most people mean by "public
     * skating"), community sections stay off until chosen in Settings, and
     * the spotlight tour starts after the first render with Skip up front.
     * Returns true on a brand-new install.
     */
    /** ♡ from a row or a calendar block; the first save retires the heart nudge. */
    Actions.toggleSaved = function (p) {
        if (SkateFavorites.toggle(p)) { SkateSettings.set('heartHintDone', true); if (window.SkateBird && SkateBird.cheer) SkateBird.cheer(); }   // v3.21: the blue jay cheers
        Render.programs();
    };

    Actions.firstRun = function () {
        if (SkateSettings.get('setupDone')) return false;
        if (SkateSettings.get('experience') || SkateSettings.get('displayName')) {
            SkateSettings.set('setupDone', true);   // existing user: nothing changes
            return false;
        }
        SkateSettings.set('showGuides', false);
        SkateSettings.set('showChats', false);
        S.cities = ['Toronto'];
        S.types = { leisure: 'all', figure: 'all', other: 'all', adapted: 'all', ringette: 'all', speed: 'all' };
        persistFilters();
        SkateSettings.set('setupDone', true);
        return true;
    };

    /* ---------- What's new ---------- */
    /* ---------- QR share (vendored generator, lazy-injected) ---------- */
    let qrLibReady = null;
    Actions.openQr = async function () {
        Modal.open('qr-modal');
        $('qr-url').textContent = CFG.siteUrl;
        if (!qrLibReady) {
            qrLibReady = new Promise((resolve, reject) => {
                const s = el('script', { src: 'assets/vendor/qrcode.js' });
                s.onload = resolve;
                s.onerror = () => reject(new Error('QR generator failed to load'));
                document.head.appendChild(s);
            }).catch(e => { qrLibReady = null; throw e; });
        }
        try {
            await qrLibReady;
            const qr = window.qrcode(0, 'M');
            qr.addData(CFG.siteUrl);
            qr.make();
            // generous white quiet zone so it scans off dark-mode screens
            $('qr-holder').innerHTML = qr.createImgTag(6, 12);
        } catch (e) {
            $('qr-holder').innerHTML = '<p class="settings-hint">Could not build the QR code. The Copy link button still works.</p>';
        }
    };

    /** How the pipeline read the alerts on file, for the freshness menu (v3.10). */
    function alertReaderLine(r) {
        const counts = `${r.read} read for meaning, ${r.rules} plain status notices${r.waiting ? `, ${r.waiting} waiting` : ''}`;
        return r.error ? `Alert reading: reader offline (${r.error}), word rules cover the gap · ${counts}`
            : `Alert reading: ${r.by} · ${counts}`;
    }

    /** Popup body for a rink pin (SkateMap calls this per open). */
    function mapPopupHtml(r) {
        const key = String(r.locationid);
        const user = SkateGeo.getUserLocation();
        const km = user && r.lat != null ? SkateGeo.distanceKm(user, { lat: r.lat, lng: r.lng }) : null;
        const sp = upcomingSplit(key), m = matchSplit(key);      // v3.23: what is coming up here, and what the filters leave of it
        const sessions = S.paidVisible ? m.free + m.paid : m.free;
        const total = sp.free + sp.paid;
        const flag = rinkAlert(key);                              // v3.27: the same alert state as the list, the row and the dot
        const flagTxt = !flag ? '' : flag.level === 'closed' ? `likely cancelled ${alertDay(flag.day)}`
            : `${flag.label.charAt(0).toLowerCase()}${flag.label.slice(1)}${flag.n && flag.day !== SkateTime.todayKey() ? ` (${alertDay(flag.day)})` : ''}`;
        const mine = (SkateSettings.get('myRinks') || []).includes(key);
        const kinds = (r.kinds || []).map(k => k === 'indoor' ? 'indoor' : 'outdoor').join(' · ');
        const city = rinkCity(r);
        const offR = officialUrlForRink(r);
        const sessionsTxt = sessions ? `${sessions} upcoming session${sessions === 1 ? '' : 's'}`
            : m.paid ? `${m.paid} paid session${m.paid === 1 ? '' : 's'} (the switch at the top is on Free)`
            : total ? `none of the ${total} session${total === 1 ? '' : 's'} coming up here match${total === 1 ? 'es' : ''} your filters` : 'no drop-ins listed';
        return `<div class="map-pop">
            <strong>${escapeHtml(r.name)}</strong>
            <span class="map-pop-meta">${city !== 'Toronto' ? escapeHtml(city) + ' · ' : ''}${kinds}${r.paid ? ' · paid' : ''}${km != null ? ` · ${SkateGeo.fmtKm(km)}` : ''}${offR ? ` · <a href="${escapeHtml(offR)}" target="_blank" rel="noopener">official page ↗</a>` : ''}</span>
            <span class="map-pop-meta">${sessionsTxt}${flag ? ` · <span class="map-pop-alert${flag.level === 'closed' ? ' shut' : ''}">${escapeHtml(flagTxt)}</span>` : ''}</span>
            <span class="map-pop-actions">
                ${(sessions || m.paid) ? `<button class="btn-small" data-map-sessions="${escapeHtml(key)}" data-map-name="${escapeHtml(r.name)}">Show sessions</button>` : ''}
                <button class="btn-small${mine ? ' starred' : ''}" data-map-star="${escapeHtml(key)}">${mine ? '★ One of my rinks' : '☆ Add to my rinks'}</button>
            </span>
        </div>`;
    }

    /* ---------- Free skates page (v3.11) ---------- */
    const LEND_DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
    Render.lending = function () {
        const box = $('lending-body'), L = S.lending, today = SkateTime.todayKey();
        if (!L || !L.van) { box.innerHTML = '<p class="settings-hint">This could not be loaded right now. Try again in a moment.</p>'; return; }
        const v = L.van, link = (url, text) => httpOnly(url) ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${text} ↗</a>` : '';
        const upcoming = (lendIx ? lendIx.stops : []).filter(s => s.date >= today).slice(0, 40);
        let html = `<p class="lend-lead"><strong>${escapeHtml(v.name || 'Skate Lending Library')}</strong> · ${escapeHtml(v.by || '')}. A van brings free ${escapeHtml(v.lends || 'skates')} to one rink a day. ${escapeHtml(v.terms || '')}</p>`;
        if (upcoming.length) {
            html += '<ul class="lend-list">' + upcoming.map(s => `<li${s.date === today ? ' class="today"' : ''}><span class="lend-when">${s.date === today ? 'Today' : escapeHtml(lendDate(s.date))} · ${escapeHtml(lendHours(s.from, s.to))}</span><span class="lend-where">${escapeHtml(s.place || '')}${s.address ? `<em>${escapeHtml(s.address)}</em>` : ''}${s.note ? `<em>${escapeHtml(s.note)}</em>` : ''}</span></li>`).join('') + '</ul>';
        } else if (v.status === 'soon' || (v.startsOn && v.startsOn > today)) {
            html += `<p class="lend-note">${v.startsOn ? `The van starts on ${escapeHtml(lendDate(v.startsOn))}. ` : ''}The City has not posted this winter's stops yet. They will appear here, and on the sessions at each rink, as soon as it does.</p>`;
        } else {
            html += '<p class="lend-note">No upcoming stops are posted right now.</p>';
        }
        html += `<p class="lend-source">${link(v.url, 'The City\'s schedule page')}</p>`;
        const also = (lendIx ? lendIx.also : []).filter(a => a.end >= today);
        if (also.length) {
            html += '<h4>Also free</h4><ul class="lend-list also">' + also.map((a) => {
                const hours = a.from && a.to ? ` ${lendHours(a.from, a.to)}` : '';
                const when = a.date ? `${lendDate(a.date)}${hours ? ' ·' + hours : ''}`
                    : a.days ? `${a.days.map(d => LEND_DAYS[d]).join(', ')}${hours}, ${a.start > today ? `${lendShort(a.start)} to ${lendShort(a.end)}` : `until ${lendShort(a.end)}`}`
                    : 'All season';
                const shut = a.rink ? seasonWord(SkateGeo.rinkByLocation(a.rink)) : '';   // v3.12
                return `<li><span class="lend-where">${escapeHtml(a.place)}${a.address ? `<em>${escapeHtml(a.address)}</em>` : ''}</span><span class="lend-what">${escapeHtml(a.what || '')}. <span class="lend-when">${escapeHtml(when)}.</span>${shut ? ` <strong class="lend-shut">The rink: ${escapeHtml(shut.toLowerCase())}.</strong>` : ''} ${link(a.url, 'Details')}</span></li>`;
            }).join('') + '</ul>';
        }
        const checked = L.checkedAt ? new Date(L.checkedAt) : null;
        const asOf = /^\d{4}-\d{2}-\d{2}$/.test(v.asOf || '') ? v.asOf : '';       // v3.19: the City's list is a copy saved that day (its events server answers only to its own pages)
        html += `<p class="settings-hint">${asOf ? `This is the City's list as it stood on ${escapeHtml(lendDate(asOf))}. ` : ''}Stops move with the weather and the ice: check the linked page before you go.${!asOf && checked && !isNaN(checked) ? ` Last checked ${escapeHtml(checked.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }))}.` : ''}</p>`;
        box.innerHTML = html;
    };
    Actions.openLending = async function () {
        if (!S.lending) { try { setLending(await SkateAPI.getLending()); } catch {} }
        Render.lending();
        Modal.open('lending-modal');
    };

    /* ---------- Natural ice (v3.12) ----------
     * natural-ice.json: the parks the City approved for rinks that neighbours
     * flood and shovel themselves. A plain list, nearest first when a spot is
     * set. No hours and no open or closed: nobody reports either, and a status
     * nobody keeps would be wrong most days. */
    Render.natural = function (data) {
        const box = $('natural-body');
        const num = (x) => typeof x === 'number' && Number.isFinite(x);
        const ok = (p) => p && typeof p === 'object' && typeof p.name === 'string' && p.name.trim() && /^\d{1,6}$/.test(String(p.id ?? ''));
        const parks = data && Array.isArray(data.parks) ? data.parks.filter(ok).slice(0, 400) : [];
        if (!parks.length) { box.innerHTML = '<p class="settings-hint">This could not be loaded right now. Try again in a moment.</p>'; return; }
        const user = SkateGeo.getUserLocation();
        const rows = parks.map(p => ({ id: String(p.id), name: p.name, address: typeof p.address === 'string' ? p.address : '',
            km: user && num(p.lat) && num(p.lng) ? SkateGeo.distanceKm(user, { lat: p.lat, lng: p.lng }) : null }));
        rows.sort((a, b) => ((a.km ?? Infinity) - (b.km ?? Infinity)) || a.name.localeCompare(b.name));
        const season = typeof data.season === 'string' && /^\d{4}\/\d{4}$/.test(data.season) ? data.season : '';
        let html = `<p class="lend-lead"><strong>${rows.length} parks</strong> where neighbours flood and shovel a rink when it stays cold. The City approves the spot and lends the hoses; volunteers do the rest. No staff, no boards, no change room.</p>`;
        html += '<p class="lend-note">Nobody reports whether there is ice, so this list has no hours and no open or closed. The City\'s guide says a rink needs about five days at −4 °C or colder and then a week of flooding, and a thaw undoes it. Go by the weather, and look before you lace up.</p>';
        if (season && data.current === false) html += `<p class="lend-note nat-last"><strong>This is last winter's list (${escapeHtml(season)}).</strong> ${typeof data.next === 'string' && data.next ? escapeHtml(data.next.slice(0, 200)) + ' ' : ''}The new list replaces this one here by itself.</p>`;
        else if (season) html += `<p class="lend-note">Approved by the City for ${escapeHtml(season)}.</p>`;
        html += `<p class="settings-hint">${user ? `Nearest to ${escapeHtml(user.label || 'your spot')} first.` : 'In A to Z order. Set a spot under Rinks and map to see the nearest first.'}</p>`;
        html += '<ul class="lend-list nat-list">' + rows.map(p => `<li><span class="lend-where">${escapeHtml(p.name)}<em>${escapeHtml(p.address)}${p.km != null ? `${p.address ? ' · ' : ''}${SkateGeo.fmtKm(p.km)}` : ''}</em></span>` +
            `<span class="nat-links"><a href="${mapsUrl(`${p.name}${p.address ? ', ' + p.address : ''}`, 'Toronto')}" target="_blank" rel="noopener">Map ↗</a>` +
            `<a href="${TORONTO_LOC_URL}${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Park page ↗</a></span></li>`).join('') + '</ul>';
        const checked = data.checkedAt ? new Date(data.checkedAt) : null;
        html += `<p class="lend-source">${httpOnly(data.url) ? `<a href="${escapeHtml(data.url)}" target="_blank" rel="noopener">The City's natural ice rinks page ↗</a>` : ''}${checked && !isNaN(checked) ? ` Read ${escapeHtml(checked.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }))}.` : ''}</p>`;
        box.innerHTML = html;
    };
    Actions.openNatural = async function () {
        $('natural-body').innerHTML = '<p class="settings-hint">Loading…</p>';
        Modal.open('natural-modal');
        let data = null;
        try { data = await SkateAPI.getNaturalIce(); } catch { /* the sheet says so */ }
        Render.natural(data);
    };

    Actions.openWhatsNew = function () {
        Render.whatsNew();
        SkateSettings.set('lastSeenVersion', CFG.version);
        Modal.open('whatsnew-modal');
    };

    Actions.openGuide = async function (id) {
        Actions.ensureSectionVisible('showGuides');
        Actions.switchView('guides');
        try { await Actions.bootCommunity(); } catch { return; }
        const g = SkateGuides.get(id);
        if (!g) {
            S.pendingGuideOpen = id;
            if (SkateGuides.loaded) SkateUI.toast('That guide is not on the relays yet', 'info', 3000);
            return;
        }
        S.pendingGuideOpen = null;
        S.activeGuideId = id;
        Actions.clearGuideReply();
        $('guides-home').classList.add('hidden');
        $('guide-write').classList.add('hidden');
        $('guide-detail').classList.remove('hidden');
        Render.guideDetail();
    };

    Actions.closeGuide = function () {
        S.activeGuideId = null;
        Actions.clearGuideReply();
        $('guide-detail').classList.add('hidden');
        $('guides-home').classList.remove('hidden');
        Render.guides();
    };

    Actions.toggleGuideVote = async function (targetId, btn) {
        btn.disabled = true;
        try {
            const ok = await SkateGuides.vote(targetId, identity());
            if (!ok) SkateUI.toast('The vote did not reach the relays. Try again.', 'error');
        } catch (e) { SkateUI.toast(e.message, 'error'); }
        btn.disabled = false;
        Render.guides();
    };

    Actions.setGuideReply = function (id, name) {
        S.guideReply = { id, name };
        $('guide-reply-label').textContent = `↩ Replying to ${name}`;
        $('guide-reply-bar').classList.remove('hidden');
        $('guide-comment-input').focus();
    };
    Actions.clearGuideReply = function () {
        S.guideReply = null;
        $('guide-reply-bar').classList.add('hidden');
    };

    Actions.submitGuideComment = async function () {
        const text = $('guide-comment-input').value;
        if (!text.trim() || !S.activeGuideId) return;
        const fine = Actions.okToPost(text, 'Guides are');    // v3.54
        if (fine !== true && !await fine) return;
        const btn = $('btn-guide-comment');
        btn.disabled = true; btn.textContent = '…';
        try {
            const ok = await SkateGuides.comment(S.activeGuideId, text, identity(), S.guideReply?.id || null);
            if (ok) { $('guide-comment-input').value = ''; Actions.clearGuideReply(); Render.guideDetail(); }
            else SkateUI.toast('The comment did not reach the relays', 'error');
        } catch (e) { SkateUI.toast(e.message, 'error'); }
        btn.disabled = false; btn.textContent = '➤';
    };

    Actions.submitGuide = async function () {
        const fine = Actions.okToPost(`${$('guide-title-input').value} ${$('guide-body-input').value}`, 'Guides are');   // v3.54
        if (fine !== true && !await fine) return;
        const btn = $('btn-guide-submit');
        btn.disabled = true; btn.textContent = 'Proving you are human…';
        try {
            const ok = await SkateGuides.postGuide({
                title: $('guide-title-input').value,
                category: $('guide-cat-input').value,
                body: $('guide-body-input').value
            }, identity());
            if (ok) {
                SkateUI.toast('Guide published', 'success');
                $('guide-title-input').value = ''; $('guide-body-input').value = '';
                $('guide-write').classList.add('hidden');
                $('guides-home').classList.remove('hidden');
                Render.guides();
            } else SkateUI.toast('The relays did not accept it. Try again.', 'error');
        } catch (e) { SkateUI.toast(e.message, 'error'); }
        btn.disabled = false; btn.textContent = 'Publish guide';
    };

    Actions.shareGuideFromDetail = function (g) {
        // If the reader highlighted a passage inside the guide body, quote it
        let excerpt = '';
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.rangeCount) {
            const body = $('guide-body-text');
            if (body && body.contains(sel.getRangeAt(0).commonAncestorContainer)) {
                excerpt = sel.toString().trim().slice(0, 200);
            }
        }
        if (!excerpt) excerpt = g.body.slice(0, 140).trim();
        Actions.openSharePicker({ type: 'guide', payload: { guideId: g.id, title: g.title, category: g.category, excerpt } });
    };

    /* ---------- Chats ---------- */
    Actions.focusChatInput = () => setTimeout(() => $('chat-input').focus(), 60);

    /** v3.45: where reading stopped in a conversation, kept for its "New messages" line while it stays open. */
    function markUnread(kind, id) {
        const st = SkateChat.getState();
        const conv = kind === 'dm' ? st.dmThreads[id] : st.groups[id];
        S.unreadMark = { key: (kind === 'dm' ? 'dm:' : 'g:') + id, ts: conv ? (conv.lastReadTs || 0) : 0 };
    }
    /**
     * v3.56: the box belongs to the conversation it was typed in: going to another one keeps the words for when you come
     * back, and brings back what was begun there. They used to stay in the box, so half a private message could end up
     * in General. Kept in memory only.
     */
    function boxFor(key) {
        if (!key || S.boxFor === key) return;
        if (S.editing) Actions.clearReply();
        const input = $('chat-input');
        if (S.boxFor) { if (input.value.trim()) S.drafts.set(S.boxFor, input.value); else S.drafts.delete(S.boxFor); }
        S.boxFor = key;
        input.value = S.drafts.get(key) || '';
        S.drafts.delete(key);
        input.dispatchEvent(new Event('input'));              // (its height follows its words)
    }
    /** Words that did not go out, back where they were written: in the box if it is still open and empty, else kept for it. */
    function giveBack(key, text, replies = []) {
        const input = $('chat-input');
        if (S.boxFor !== key) { if (!S.drafts.get(key)) S.drafts.set(key, text); return; }
        if (input.value.trim() || S.editing) return;
        input.value = text;
        input.dispatchEvent(new Event('input'));
        if (replies.length && !S.replyTos.length) { S.replyTos = replies; Render.replyBar(); }
    }
    Actions.openConversation = function (kind, id) {
        S.chatOpen = true;
        Actions.clearReply();
        markUnread(kind, id);
        SkateChat.openConversation(kind, id);
        boxFor(`${kind === 'dm' ? 'dm' : 'g'}:${id}`);
        SkateChat.setViewOpen(chatsViewOnScreen());
        Actions.focusChatInput();
    };

    Actions.startDm = async function (pubkey, name) {
        await Actions.bootCommunity();
        Actions.clearReply();                    // a reply or an edit in progress belongs to the conversation being left
        markUnread('dm', pubkey);
        if (SkateChat.startDm(pubkey, name)) {
            boxFor('dm:' + pubkey);
            Actions.ensureSectionVisible('showChats');
            S.chatOpen = true;
            Actions.switchView('chats');
            Actions.focusChatInput();
        }
    };

    Actions.backToList = function () {
        const s = SkateChat.getState();
        if (s.viewMode === 'dm') SkateChat.closeDm();
        S.chatOpen = false;
        SkateChat.setViewOpen(false);
        S.lastRenderedConv = null;
        Actions.clearReply();
        Render.chatUI(SkateChat.getState());
    };

    /**
     * v3.47: one reply can answer up to 5 messages. Reply on a message starts it; on more ("Add to reply") adds
     * them; ✕ on a chip, or the menu on one already in, takes it out. Only ids go out (chat-v2.js sanitizeRe).
     */
    /** v3.48: the pinned message's bar: who said it and what (from this device's copy); hidden when it is not here or ran out. */
    Render.pinBar = function (kind, id, conv) {
        const bar = $('chat-pin-bar');
        const p = id && conv && !conv.isPublic ? SkateChat.pinOf(kind, id) : null;
        const hit = p && SkateChat.msgById(conv.messages, p.to), t = hit && hit.id === p.to && !hit.deleted ? hit : null;
        bar.classList.toggle('hidden', !t);
        if (!t) return;
        bar.dataset.mid = t.id;
        setText($('chat-pin-text'), `${t.mine ? 'You' : (t.from || 'Skater')}: ${gistOf(t)}`);
        setText($('chat-pin-until'), p.until ? `until ${new Date(p.until * 1000).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : '');
    };
    /** v3.48: pin a message for a day, a week, or until someone unpins it. */
    Actions.pickPin = function (kind, convId, mid) {
        const node = document.querySelector(`.chat-msg[data-mid="${CSS.escape(mid)}"] .bubble`) || $('btn-chat-menu');
        const now = Math.floor(Date.now() / 1000);
        const go = async (until) => { if (!await SkateChat.pin(kind, convId, mid, until)) SkateUI.toast('The relays did not confirm. Try again.', 'error', 3000); };
        Popover.open(node, [
            { label: 'Pin for 24 hours', onClick: () => go(now + 86400) },
            { label: 'Pin for 7 days', onClick: () => go(now + 7 * 86400) },
            { label: 'Pin until unpinned', onClick: () => go(0) }
        ], 'Pin to the top');
    };
    /** v3.48: notifications for this conversation (on this device only). */
    const notifLabel = (kind, id) => {
        const n = SkateChat.notifOf(kind, id);
        if (n.mode === 'off') return n.until ? `off until ${new Date(n.until).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'off';
        return n.mode === 'all' ? 'every message' : 'mentions and replies';
    };
    Actions.pickNotif = function (kind, id) {
        const n = SkateChat.notifOf(kind, id), tick = (on) => (on ? '✓ ' : '\u2007\u2007 ');
        const set = (mode, until = 0) => SkateChat.setNotif(kind, id, mode, until);
        const items = [{ label: `${tick(n.mode === 'all')}Every message`, onClick: () => set('all') }];
        if (kind !== 'dm') items.push({ label: `${tick(n.mode === 'mentions')}Mentions and replies to you`, onClick: () => set('mentions') });
        items.push(
            { label: `${tick(n.mode === 'off' && !!n.until)}Off for 8 hours`, onClick: () => set('off', Date.now() + 8 * 3600000) },
            { label: `${tick(false)}Off for 1 week`, onClick: () => set('off', Date.now() + 7 * 86400000) },
            { label: `${tick(n.mode === 'off' && !n.until)}Off`, onClick: () => set('off') }
        );
        Popover.open($('btn-chat-menu'), items, 'Notifications');
    };
    /** v3.48: make a poll: a question and 2 to 6 answers (one pick each, unless it allows more). */
    let pollFor = null;
    Actions.openPoll = function (kind, id) {
        pollFor = { kind, id };
        $('poll-q').value = '';
        $('poll-multi').checked = false;
        const box = $('poll-opts');
        box.innerHTML = '';
        Actions.pollAdd(); Actions.pollAdd();
        Actions.pollCheck();
        Modal.open('poll-modal');
        setTimeout(() => $('poll-q').focus(), 60);
    };
    Actions.pollAdd = function () {
        const box = $('poll-opts'), n = box.children.length;
        if (n >= 6) return;
        box.appendChild(el('input', { type: 'text', class: 'poll-opt-in', maxlength: '60', placeholder: `Answer ${n + 1}`, 'aria-label': `Answer ${n + 1}`, autocomplete: 'off' }));
        $('btn-poll-add').classList.toggle('hidden', box.children.length >= 6);
    };
    Actions.pollCheck = function () {
        const opts = [...$$('#poll-opts input')].map(i => i.value.trim()).filter(Boolean);
        $('btn-poll-send').disabled = !$('poll-q').value.trim() || new Set(opts).size < 2;
    };
    Actions.sendPoll = async function () {
        if (!pollFor) return;
        const q = $('poll-q').value.trim(), opts = [...$$('#poll-opts input')].map(i => i.value.trim()).filter(Boolean);
        const ok = pollFor.kind === 'dm' || okInChat([q, ...opts].join(' '), SkateChat.getState().groups[pollFor.id]);   // v3.54
        if (ok !== true && !await ok) return;
        const re = S.replyTos.map(r => r.id);
        Modal.close('poll-modal');
        if (re.length) Actions.clearReply();
        S.followNext = true;
        if (!await SkateChat.sendPoll(pollFor.kind, pollFor.id, q, opts, $('poll-multi').checked, re.length ? re : null)) SkateUI.toast('The poll did not reach the relays. Try again.', 'error', 3000);
    };
    /**
     * v3.48: search this conversation, on this device: every match marked, one at a time in view (↑ earlier, ↓ later).
     * v3.57: its state is S.chatFind. It used to be S.search, which is the schedule's search box: the first redraw of a
     * chat after a rink had been typed there "closed" the search it took for its own and set the box's text to null.
     * From then on every filter threw before it did anything: results stood still and Filters did not open.
     */
    Actions.openSearch = function () {
        const st = SkateChat.getState();
        S.chatFind = { conv: st.viewMode === 'dm' ? 'dm:' + st.activeDmRecipient : 'g:' + st.activeGroup?.id, q: '', hits: [], at: -1 };
        $('chat-search-bar').classList.remove('hidden');
        $('chat-search-input').value = '';
        $('chat-search-count').textContent = '';
        setTimeout(() => $('chat-search-input').focus(), 30);
    };
    Actions.closeSearch = function () {
        S.chatFind = null;
        $('chat-search-bar').classList.add('hidden');
        $$('#chat-messages .search-match, #chat-messages .search-hit').forEach(n => n.classList.remove('search-match', 'search-hit'));
    };
    Actions.searchRun = function () {
        if (!S.chatFind) return;
        const q = $('chat-search-input').value.trim().toLowerCase();
        S.chatFind.q = q;
        const st = SkateChat.getState();
        const list = (st.viewMode === 'dm' ? st.activeDmThread?.messages : st.activeGroup?.messages) || [];
        S.chatFind.hits = q.length < 2 ? [] : list.filter(m => !m.deleted && !m.system && `${m.text || ''} ${gistOf(m)} ${m.data?.activity || ''} ${(m.data?.opts || []).join(' ')}`.toLowerCase().includes(q)).map(m => m.id);
        S.chatFind.at = S.chatFind.hits.length - 1;          // the latest first
        Actions.searchMark(true);
    };
    Actions.searchStep = function (d) {
        if (!S.chatFind || !S.chatFind.hits.length) return;
        S.chatFind.at = Math.min(S.chatFind.hits.length - 1, Math.max(0, S.chatFind.at + d));
        Actions.searchMark(true);
    };
    Actions.searchMark = function (scroll) {
        const sr = S.chatFind;
        if (!sr) return;
        $$('#chat-messages .search-match, #chat-messages .search-hit').forEach(n => n.classList.remove('search-match', 'search-hit'));
        const n = sr.hits.length;
        $('chat-search-count').textContent = sr.q.length < 2 ? '' : n ? `${sr.at + 1} of ${n}` : 'None here';
        sr.hits.forEach((id, i) => {
            const node = document.querySelector(`#chat-messages .chat-msg[data-mid="${CSS.escape(id)}"]`);
            if (!node) return;
            node.classList.add(i === sr.at ? 'search-hit' : 'search-match');
            if (i === sr.at && scroll) node.scrollIntoView({ block: 'center' });
        });
    };
    /**
     * v3.50: when you'll be there, for someone already going, and only if they want to say. The choices are cut from the
     * session itself (SkateChat.goingSlots): tap when you'll get there, then when you'll leave (one tap is that hour
     * alone); or the whole session; or, unsure after all, clear it. Spans of any length add up in the strip under the card.
     */
    Actions.pickGoing = function (btn) {
        const st = SkateChat.getState(), mid = btn.closest('.chat-msg')?.dataset.mid;
        const kind = st.viewMode === 'dm' ? 'dm' : 'group', convId = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
        const m = findMessage(st, mid), slots = m && SkateChat.goingSlots(m.data);
        if (!m || !slots) return;
        const me = st.myPublicKey, mineAt = m.goingAt?.[me]?.at || null;
        const pub = kind === 'group' && !!(st.activeGroup?.isPublic || st.activeGroup?.listed);
        const set = (at) => { Popover.close(); SkateChat.setGoing(kind, convId, mid, true, at); };
        let lo = -1, hi = -1;
        if (mineAt) slots.slots.forEach(([f, t], i) => { if (f >= mineAt[0] && t <= mineAt[1]) { if (lo < 0) lo = i; hi = i; } });
        const grid = el('div', { class: 'going-slots', role: 'group', 'aria-label': 'Times' });
        const go = el('button', { class: 'going-go', type: 'button' });
        const paint = () => {
            [...grid.children].forEach((b, i) => { const on = lo >= 0 && i >= lo && i <= hi; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
            const r = lo >= 0 ? [slots.slots[lo][0], slots.slots[hi][1]] : null;
            go.textContent = r ? `Save: ${minSpan(r)}` : 'Tap when you get there';
            go.disabled = !r;
        };
        slots.slots.forEach((sl, i) => {
            const b = el('button', { class: 'going-slot', type: 'button', title: minSpan(sl) }, [minClock(sl[0])]);
            b.onclick = (e) => {
                e.stopPropagation();
                if (lo < 0) { lo = hi = i; }                       // the first tap: that time
                else if (i === lo && i === hi) { lo = hi = -1; }   // the same again: none
                else if (i < lo) lo = i;                           // earlier: you come sooner
                else if (i > hi) hi = i;                           // later: you stay longer
                else if (i === lo) lo++;                           // an end of it: a step shorter
                else if (i === hi) hi--;
                else { lo = hi = i; }                              // inside it: start over from there
                paint();
            };
            grid.appendChild(b);
        });
        go.onclick = (e) => { e.stopPropagation(); if (lo >= 0) set([slots.slots[lo][0], slots.slots[hi][1]]); };
        const all = el('button', { class: 'going-all', type: 'button' }, [`The whole time · ${minSpan([slots.start, slots.end])}`]);
        all.onclick = (e) => { e.stopPropagation(); set([slots.start, slots.end]); };
        const wrap = el('div', { class: 'going-pick' }, [
            el('div', { class: 'going-hint' }, ['Optional. Tap when you get there, then when you leave.']),
            grid, go, all
        ]);
        if (mineAt) {
            const clear = el('button', { class: 'going-clear', type: 'button' }, ['Not sure when (clear my time)']);
            clear.onclick = (e) => { e.stopPropagation(); set(null); };
            wrap.appendChild(clear);
        }
        if (pub) wrap.appendChild(el('div', { class: 'going-note' }, ['A public room: everyone here sees when you will be there.']));
        paint();
        Popover.open(btn, [{ node: wrap }], 'When will you be there?');
    };
    /**
     * v3.48: the sticker picker, from assets/stickers/stickers.json. v3.49: a tab per pack along the top (its own sticker as
     * the tab), the pack's stickers below; the pack last opened comes up first until the page is reloaded.
     */
    Actions.openStickers = function () {
        if (SkateStickers.state === 'loading') { SkateUI.toast('The stickers are on their way. Try again in a moment.', 'info', 2500); return; }
        const packs = SkateStickers.packs;
        if (!packs.length) { SkateUI.toast('The stickers could not load. Try again online.', 'error', 3000); return; }
        if (!packs.some(p => p.id === S.stickerPack)) S.stickerPack = packs[0].id;
        const tabs = el('div', { class: 'sticker-packs', role: 'tablist', 'aria-label': 'Sticker packs' });
        const grid = el('div', { class: 'sticker-grid', role: 'tabpanel', id: 'sticker-grid' });
        const titleOf = (pack) => (packs.length > 1 ? `${pack.name} stickers` : 'Stickers');
        // v3.51: every pack shows in the same box (CSS gives the grid one height), so switching packs moves nothing;
        // the pack's name heads the picker and its tab is underlined, as tabs are elsewhere in the app
        const show = (pid, focus = false) => {
            S.stickerPack = pid;
            const pack = packs.find(p => p.id === pid) || packs[0];
            [...tabs.children].forEach(t => {
                const on = t.dataset.pack === pack.id;
                t.classList.toggle('on', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1;
                if (on && focus) t.focus();
            });
            grid.setAttribute('aria-label', `${pack.name} stickers`);
            const head = $('popover').querySelector('.sticker-picker') && $('popover').querySelector('.popover-title');
            if (head) { head.textContent = titleOf(pack); head.title = titleOf(pack); }
            grid.replaceChildren(...pack.stickers.map(st => {
                const b = el('button', { class: 'sticker-pick', type: 'button', title: st.label, 'aria-label': `Send the ${st.label} sticker`, html: `<img src="${SkateStickers.url(st.id)}" alt="" width="68" height="68" decoding="async" draggable="false">` });
                b.onclick = (e) => { e.stopPropagation(); Popover.close(); Actions.sendSticker(st.id); };
                return b;
            }));
            grid.scrollTop = 0;
        };
        if (packs.length > 1) packs.forEach(p => {
            const icon = p.icon && SkateStickers.packOf(p.icon) === p.id ? p.icon : p.stickers[0].id;
            const t = el('button', { class: 'sticker-pack', type: 'button', role: 'tab', title: p.name, 'aria-label': `${p.name} stickers`, 'aria-controls': 'sticker-grid', dataset: { pack: p.id }, html: `<img src="${SkateStickers.url(icon)}" alt="" width="40" height="40" decoding="async" draggable="false">` });
            t.onclick = (e) => { e.stopPropagation(); show(p.id); };
            tabs.appendChild(t);
        });
        // ← and → step through the packs, as in any row of tabs
        tabs.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const i = packs.findIndex(p => p.id === S.stickerPack), n = packs.length;
            show(packs[(i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n].id, true);
        });
        const wrap = el('div', { class: 'sticker-picker' });
        if (tabs.children.length) wrap.appendChild(tabs);
        wrap.appendChild(grid);
        show(S.stickerPack);
        Popover.open($('btn-chat-sticker'), [{ node: wrap }], titleOf(packs.find(p => p.id === S.stickerPack) || packs[0]));
    };
    Actions.sendSticker = async function (id) {
        const st = SkateChat.getState(), re = S.replyTos.map(r => r.id);
        if (re.length) Actions.clearReply();
        const fallback = SkateStickers.words(id);   // "[LOL]": what an app shows where it cannot draw the sticker (v3.48.1)
        S.followNext = true;
        if (st.viewMode === 'dm') await SkateChat.sendDm(fallback, re.length ? re : null, { sticker: id });
        else await SkateChat.sendMessage(fallback, re.length ? re : null, { sticker: id });
    };
    /** v3.48: chat text size (Settings → Display). */
    Actions.applyChatText = function () {
        const v = SkateSettings.get('chatText') || 'm';
        document.body.classList.toggle('chat-text-l', v === 'l');
        document.body.classList.toggle('chat-text-xl', v === 'xl');
    };

    Actions.setReply = function (m) {
        if (S.editing) Actions.cancelEdit();
        if (!m || m.system || m.localId) return;
        if (S.replyTos.some(r => r.id === m.id)) { Actions.unReply(m.id); return; }
        if (S.replyTos.length >= 5) { SkateUI.toast('One reply can answer up to 5 messages.', 'info', 2500); return; }
        S.replyTos.push({ id: m.id, who: m.mine ? 'You' : (m.from || 'Skater'), what: gistOf(m) });
        Render.replyBar();
        Actions.focusChatInput();
    };
    Actions.unReply = function (id) {
        S.replyTos = S.replyTos.filter(r => r.id !== id);
        if (S.replyTos.length) Render.replyBar(); else Actions.clearReply();
    };
    Render.replyBar = function () {
        const n = S.replyTos.length, chips = $('chat-reply-chips');
        chips.innerHTML = '';
        if (!n) { $('chat-reply-bar').classList.add('hidden'); chips.classList.add('hidden'); return; }
        $('chat-reply-label').textContent = n === 1 ? `↩ Replying to ${S.replyTos[0].who}: ${S.replyTos[0].what.slice(0, 60)}` : `↩ Replying to ${n} messages`;
        if (n > 1) S.replyTos.forEach(r => chips.appendChild(el('span', { class: 'reply-chip' }, [
            el('span', { class: 'reply-chip-text' }, [`${r.who}: ${r.what}`]),
            el('button', { class: 'reply-chip-x', type: 'button', title: 'Take this one out', 'aria-label': `Take ${r.who}'s message out of the reply`, dataset: { unreply: r.id } }, ['✕'])
        ])));
        chips.classList.toggle('hidden', n < 2);
        $('chat-reply-bar').classList.remove('hidden');
    };
    Actions.clearReply = function () {
        S.replyTos = [];
        $('chat-reply-chips').innerHTML = '';
        $('chat-reply-chips').classList.add('hidden');
        if (S.editing) { S.editing = null; $('chat-input').value = S.draftBeforeEdit || ''; S.draftBeforeEdit = ''; }
        $('chat-reply-bar').classList.add('hidden');
    };
    /** v3.45: edit my message in the box below; Send saves it, ✕ puts back what was being typed. */
    Actions.startEdit = function (m, kind, convId) {
        if (S.replyTos.length) Actions.clearReply();
        if (!S.editing) S.draftBeforeEdit = $('chat-input').value;
        S.editing = { id: m.id, kind, convId };
        $('chat-reply-label').textContent = '✏️ Editing your message';
        $('chat-reply-bar').classList.remove('hidden');
        const input = $('chat-input');
        input.value = m.text || '';
        input.dispatchEvent(new Event('input'));
        Actions.focusChatInput();
        setTimeout(() => input.setSelectionRange(input.value.length, input.value.length), 70);
    };
    Actions.cancelEdit = () => Actions.clearReply();

    /** v3.46: disappearing messages for this DM or custom group (everyone in it gets the same timer). */
    Actions.pickTimer = function (kind, id) {
        const cur = SkateChat.ttlOf(kind, id);
        const opts = [[0, 'Off: keep messages'], [3600, 'After 1 hour'], [86400, 'After 1 day'], [604800, 'After 1 week']];
        Popover.open($('btn-chat-menu'), opts.map(([sec, label]) => ({
            label: (sec === cur ? '✓ ' : '') + label,
            onClick: async () => {
                if (sec === cur) return;
                const ok = await SkateChat.setDisappearing(kind, id, sec);
                SkateUI.toast(ok ? (sec ? `New messages here disappear ${label.toLowerCase()}, for everyone in it.` : 'Disappearing messages are off here.') : 'The relays did not confirm. Try again.', ok ? 'success' : 'error', 3500);
            }
        })), 'Disappearing messages');
    };

    /** v3.46: pick people to invite to a custom group (my DMs, people seen in rooms and my other groups). */
    let invitePick = { gid: null, chosen: new Set(), all: [], mode: 'invite' };
    const INVITE_HINT = 'Each invite waits in their Pending until they say yes. People who switched off private messages do not get it. Anyone who joins can read what the group has said so far.';
    Actions.openInvitePicker = function (gid) {
        invitePick = { gid, chosen: new Set(), all: SkateChat.inviteCandidates(gid), mode: 'invite' };
        $('invite-pick-title').textContent = 'Invite people';
        $('invite-pick-hint').textContent = INVITE_HINT;
        $('invite-pick-search').value = '';
        Render.invitePicker();
        Modal.open('invite-pick-modal');
    };
    Render.invitePicker = function () {
        const q = $('invite-pick-search').value.trim().toLowerCase();
        const list = $('invite-pick-list');
        list.innerHTML = '';
        const shown = invitePick.all.filter(c => !q || c.name.toLowerCase().includes(q));
        const removing = invitePick.mode === 'remove';
        if (!shown.length) list.appendChild(el('li', { class: 'conv-empty' }, [invitePick.all.length ? 'Nobody by that name.' : removing ? 'Nobody else is in this group yet.' : 'Nobody to invite yet. People you message, and people seen in the rooms, show up here.']));
        shown.forEach(c => {
            const id = `inv-${c.pk.slice(0, 16)}`;
            const box = el('input', { type: 'checkbox', id, dataset: { pk: c.pk } });
            box.checked = invitePick.chosen.has(c.pk);
            list.appendChild(el('li', { class: 'invite-pick-row' }, [
                box,
                el('label', { for: id }, [el('span', { html: hueDot(c.pk) }), el('strong', {}, [c.name]), ' ', el('span', { class: 'pk-tag' }, [shortPk(c.pk)]), el('span', { class: 'invite-where' }, [c.where])])
            ]));
        });
        const n = invitePick.chosen.size;
        $('btn-invite-send').disabled = !n;
        $('btn-invite-send').classList.toggle('danger', removing);
        $('btn-invite-send').textContent = removing ? (n ? `Remove ${n}` : 'Remove') : (n ? `Send ${n} invite${n === 1 ? '' : 's'}` : 'Send invites');
    };
    /** v3.47: pick people to remove from a group I made (everyone else moves to its new key by themselves). */
    Actions.openRemovePicker = function (gid) {
        invitePick = { gid, chosen: new Set(), all: SkateChat.groupMembers(gid).map(x => ({ ...x, where: '' })), mode: 'remove' };
        $('invite-pick-title').textContent = 'Remove people';
        $('invite-pick-hint').textContent = 'Everyone else moves to a new key for this group by itself. Whoever you remove keeps what was already said but sees nothing new. Old invite links stop working.';
        $('invite-pick-search').value = '';
        Render.invitePicker();
        Modal.open('invite-pick-modal');
    };

    /** v3.46: New → Create a group: private (invite only) or public (listed for anyone). */
    Actions.setGroupVis = function (vis) {
        S.groupVis = vis === 'public' ? 'public' : 'private';
        $$('#group-vis button').forEach(b => { const on = b.dataset.gvis === S.groupVis; b.classList.toggle('active', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
        $('group-password-input').classList.toggle('hidden', S.groupVis === 'public');
        $('group-vis-hint').textContent = S.groupVis === 'public'
            ? 'Public: listed below for anyone using the app to find, join and read. Nobody moderates it. No password.'
            : 'Private: only people you invite, or send the link to, can join. With a password, the link alone will not get anyone in.';
    };
    /** v3.46: the public groups list in New (one question to the relays, naming nobody). */
    Actions.loadPublicGroups = async function () {
        const wrap = $('discover-public');
        wrap.innerHTML = '<p class="settings-hint">Looking for public groups…</p>';
        if (!chatBooted) { wrap.innerHTML = '<p class="settings-hint">Open Chats to see public groups.</p>'; return; }
        let listings = [];
        try { listings = await SkateChat.fetchListings(); } catch { /* none */ }
        S.listings = listings;
        wrap.innerHTML = '';
        if (!listings.length) { wrap.appendChild(el('p', { class: 'settings-hint' }, ['No public groups yet. Make the first one above.'])); return; }
        listings.forEach(l => {
            wrap.appendChild(el('div', { class: 'room-card public-group-card', dataset: { listing: l.gid } }, [
                el('span', { class: 'room-emoji' }, ['🌐']),
                el('div', { class: 'room-info' }, [el('div', { class: 'room-name' }, [l.name]), el('div', { class: 'room-desc' }, [`Listed ${SkateSettings.formatWhen(l.at)} · not moderated`])]),
                l.joined ? el('span', { class: 'room-cta' }, ['✓ Joined']) : el('button', { class: 'btn-small btn-primary', type: 'button', dataset: { listJoin: l.gid } }, ['Join']),
                el('button', { class: 'btn-icon room-leave', type: 'button', title: 'Hide this group on this device', 'aria-label': `Hide ${l.name}`, dataset: { listHide: l.gid } }, ['✕'])
            ]));
        });
    };

    Actions.sendCurrent = async function () {
        const input = $('chat-input');
        const text = input.value;
        if (!text.trim()) return;
        const at = SkateChat.getState(), ok = at.viewMode === 'dm' || okInChat(text, at.activeGroup);   // v3.54
        if (ok !== true && !await ok) { input.focus(); return; }   // (kept private: the words stay in the box, ready to change)
        if (S.editing) {
            const ed = S.editing, draft = S.draftBeforeEdit || '', was = findMessage(at, ed.id)?.text;
            S.editing = null;
            input.value = draft;
            S.draftBeforeEdit = '';
            input.style.height = '';
            $('chat-reply-bar').classList.add('hidden');
            if (text.trim() === String(was || '').trim()) return;
            if (await SkateChat.editMessage(ed.kind, ed.convId, ed.id, text)) return;
            // v3.56: refused, or it did not go out: the new words are still there to change (not if something else was begun meanwhile)
            const key = `${ed.kind === 'dm' ? 'dm' : 'g'}:${ed.convId}`, m = S.boxFor === key ? findMessage(SkateChat.getState(), ed.id) : null;
            if (!m || S.editing || S.replyTos.length || input.value !== draft) return;
            if (m.deleted) return giveBack(key, text);
            Actions.startEdit(m, ed.kind, ed.convId);
            input.value = text;
            input.dispatchEvent(new Event('input'));
            return;
        }
        input.value = '';
        input.style.height = '';
        const replies = S.replyTos.slice(), reply = replies.map(r => r.id);
        Actions.clearReply();
        const s = SkateChat.getState(), key = s.viewMode === 'dm' ? 'dm:' + s.activeDmRecipient : 'g:' + s.activeGroup?.id;
        S.followNext = true;                 // v3.49.1: what you send shows, wherever you had scrolled to
        const r = s.viewMode === 'dm' ? await SkateChat.sendDm(text, reply.length ? reply : null) : await SkateChat.sendMessage(text, reply.length ? reply : null);
        if (r === null) giveBack(key, text, replies);         // v3.56: refused: your words come back (they were gone)
    };

    function findMessage(chatState, mid) {
        const pool = chatState.viewMode === 'dm'
            ? chatState.activeDmThread?.messages
            : chatState.activeGroup?.messages;
        return SkateChat.msgById(pool, mid);
    }

    Actions.scrollToMsg = function (mid) {
        const node = document.querySelector(`.chat-msg[data-mid="${CSS.escape(mid)}"]`);
        if (!node) return SkateUI.toast('That message isn\'t loaded anymore', 'info', 2000);
        flash(node);
    };

    /* ---------- Share picker ---------- */
    Actions.openSharePicker = async function (ctx) {
        try { await Actions.bootCommunity(); } catch { return; }
        S.shareCtx = ctx;
        Render.sharePicker(ctx);
        Modal.open('share-modal');
    };
    Actions.doShare = async function (dest) {
        const ctx = S.shareCtx;
        if (!ctx) return;
        Modal.close('share-modal');
        S.shareCtx = null;
        if (ctx.type === 'program') await SkateChat.shareProgram(ctx.payload, dest);
        else await SkateChat.shareGuide(ctx.payload, dest);
    };

    /* ---------- Invites + router ---------- */
    let lastRoutedHash = null;
    Actions.route = async function () {
        const hash = window.location.hash.slice(1);
        if (!hash || hash === lastRoutedHash) return;
        lastRoutedHash = hash;
        if (hash === 'hq') { Actions.openGate(); return; }
        // an invite link needs the chat code to be parsed (and then joined)
        if (/^(i=|j=)/.test(hash) || /^[0-9a-f]{32,}$/i.test(hash)) {
            try { await loadCommunityCode(); } catch { SkateUI.toast('Could not load the chat code for this invite. Try again online.', 'error', 4000); return; }
        }
        for (const r of CFG.routes) {
            if (r.prefix && hash.startsWith(r.prefix)) {
                const arg = hash.slice(r.prefix.length);
                if (r.action === 'focusProgram') {
                    Actions.switchView('programs');
                    if (S.programs.length) Actions.focusProgram(arg);
                    else S.pendingProgramFocus = arg;
                } else if (r.action === 'openGuide') {
                    Actions.openGuide(arg);
                }
                return;
            }
        }
        const invite = SkateChat.parseInviteHash(hash);
        if (invite) Actions.showInvite(invite);
    };

    Actions.clearHash = function () {
        lastRoutedHash = null;
        history.replaceState(null, '', baseUrl());
    };

    Actions.showInvite = function (invite) {
        const g = window.SkateChat && SkateChat.booted ? SkateChat.groupOf(invite) : null;
        if (g && g.joined) {                                  // v3.56: the link of a group you are in: straight to it (it asked you to join again)
            Actions.clearHash();
            Actions.ensureSectionVisible('showChats');
            Actions.switchView('chats');
            return Actions.openConversation('group', g.joined);
        }
        S.pendingInvite = invite;
        $('invite-name').textContent = invite.name || 'Skating Group';
        $('invite-error').textContent = '';
        $('invite-pw-input').value = '';
        $('invite-pw-field').classList.toggle('hidden', invite.mode !== 'password');
        Modal.open('invite-modal');
        if (invite.mode === 'password') setTimeout(() => $('invite-pw-input').focus(), 60);
    };

    Actions.confirmInvite = async function () {
        const inv = S.pendingInvite;
        if (!inv) return;
        const btn = $('btn-invite-join');
        btn.disabled = true;
        try {
            // invite link on a chats-hidden install: make chats visible and
            // wait for the community stack before joining
            Actions.ensureSectionVisible('showChats');
            await Actions.bootCommunity();
            await SkateChat.acceptInvite(inv, $('invite-pw-input').value || null);
            S.pendingInvite = null;
            Modal.close('invite-modal');
            Actions.clearHash();
            Actions.ensureSectionVisible('showChats');
            S.chatOpen = true;
            Actions.switchView('chats');
            Actions.focusChatInput();
        } catch (e) {
            $('invite-error').textContent = e.message || 'Could not join';
        }
        btn.disabled = false;
    };

    /** v3.53: a group's card: one tap and you are in (v3.54: no second window asking the same; only a password has to be asked for). */
    Actions.openGroupCard = async function (inv) {
        const g = SkateChat.groupOf(inv);
        if (!g) return;
        if (g.locked) return Actions.showInvite({ ...inv, name: g.name });
        if (!g.joined) {
            try { await (g.room ? SkateChat.joinPublicRoom(g.room) : SkateChat.acceptInvite({ ...inv, name: g.name })); }
            catch (e) { return SkateUI.toast(e.message || 'Could not join', 'error'); }
        }
        Actions.openConversation('group', g.joined || g.gid);
    };

    /* ---------- v3.54: a private group's link, about to be said where everyone can read it ---------- */
    let posting = null;                                       // whoever waits for the answer
    function answerPost(yes) { const then = posting; posting = null; Modal.close('linkwarn-modal'); if (then) then(yes); }
    /**
     * May these words be posted in a place open to everyone (`place`: "General Chat is", "Guides are")? true at once when
     * there is nothing to ask; else a promise of the answer. Whoever sees a group's link can join it and read it, so a
     * private group's is asked about, once, in plain words. Keeping it private leaves what was written where it was.
     */
    Actions.okToPost = function (text, place) {
        const names = SkateChat.privateLinks(text).map(l => l.name);
        if (!names.length) return true;
        answerPost(false);
        const all = names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
        $('linkwarn-text').textContent = `${place} open to everyone. With this link, anyone could join ${all} and read ${names.length < 2 ? 'its' : 'their'} messages.`;
        Modal.open('linkwarn-modal');
        setTimeout(() => $('btn-linkwarn-no').focus(), 60);   // (a second Enter keeps it private)
        return new Promise((r) => { posting = r; });
    };
    /** The same for a conversation: only the main rooms and public groups are open to everyone. */
    const okInChat = (text, conv) => (conv && (conv.isPublic || conv.listed) ? Actions.okToPost(text, `${conv.name} is`) : true);
    Actions.dismissInvite = function () {
        S.pendingInvite = null;
        Modal.close('invite-modal');
        Actions.clearHash();
    };

    Actions.openSettings = function () {
        $('settings-name').value = (window.SkateChat && SkateChat.getState().myName) || SkateSettings.get('displayName') || '';
        $('btn-play-guide').textContent = `Watch the ${SkateTour.duration()}-second guide`;
        Render.settings();
        Render.identityLine();
        Modal.open('settings-modal');
    };

    /* ---------- Pull-to-refresh (the installed app has no browser reload) ----------
       Touch-only. Pull the schedule panel down while it sits at the top:
       an indicator grows, arms at THRESHOLD, and releasing runs the same
       full reload as the Refresh button (schedule + alerts + live check +
       spots). Passive listeners — nothing here can jank scrolling. */
    function initPullToRefresh() {
        const panel = $('programs-panel'), ind = $('ptr');
        if (!panel || !ind || !('ontouchstart' in window)) return;
        const THRESHOLD = 68;
        const text = ind.querySelector('.ptr-text');
        let startY = null, pulling = false, armed = false, busy = false;
        const setPull = (px) => { ind.style.height = `${px}px`; ind.classList.toggle('visible', px > 0); };
        // A touch that starts on a control is a tap, never a pull: growing the
        // indicator on finger jitter shifted the whole column under the finger,
        // and Android then clicked whatever had slid under it (v3.9).
        const SLOP = 14;
        panel.addEventListener('touchstart', (e) => {
            if (busy || S.mapMode || panel.scrollTop > 0 || Modal.any() || SkateTour.running || e.target.closest('button, a, input, label, select, textarea, [role="button"], .pill, .fchip')) { startY = null; return; }
            startY = e.touches[0].clientY; pulling = false; armed = false;
        }, { passive: true });
        panel.addEventListener('touchmove', (e) => {
            if (startY === null || busy) return;
            const dy = e.touches[0].clientY - startY;
            if (dy <= SLOP || panel.scrollTop > 0) { if (pulling) { pulling = false; armed = false; setPull(0); } return; }
            pulling = true;
            const px = Math.min(104, (dy - SLOP) * 0.45);
            setPull(px);
            armed = px >= THRESHOLD;
            text.textContent = armed ? 'Release to refresh' : 'Pull to refresh';
            ind.classList.toggle('armed', armed);
        }, { passive: true });
        const end = async () => {
            if (startY === null) return;
            startY = null;
            if (!pulling) return;
            pulling = false;
            if (!armed) { setPull(0); return; }
            armed = false; busy = true;
            ind.classList.add('busy'); text.textContent = 'Refreshing…'; setPull(52);
            try {
                await Actions.reloadData();
                SkateUI.toast('Schedule, alerts and spots refreshed', 'success', 2000);
            } catch (e) {
                SkateUI.toast('Refresh failed: ' + e.message, 'error');
            } finally {
                busy = false;
                ind.classList.remove('busy', 'armed');
                setPull(0);
            }
        };
        panel.addEventListener('touchend', end, { passive: true });
        panel.addEventListener('touchcancel', end, { passive: true });
    }

    /* ---------- Appearance (Settings → Auto / Light / Dark) ---------- */
    const systemDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

    /**
     * Current theme setting — DEFAULTS TO AUTO (follow the device) now
     * that dark earned its keep. Pre-2.3 `darkMode` key migrates once.
     */
    function themeSetting() {
        let t = SkateSettings.get('theme');
        if (!t) {
            t = localStorage.getItem('darkMode') === 'true' ? 'dark' : 'system';
            SkateSettings.set('theme', t);
        }
        return t;
    }

    Actions.applyTheme = function () {
        const t = themeSetting();
        const dark = t === 'dark' || (t === 'system' && !!systemDark?.matches);
        document.body.classList.toggle('dark-mode', dark);
        // keep the browser/OS chrome (PWA status bar, mobile URL bar) in step
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.content = dark ? '#17222d' : '#ffffff';   // = the top bar, so the status bar and the bar read as one slab
    };
    if (systemDark?.addEventListener) {
        systemDark.addEventListener('change', () => { if (themeSetting() === 'system') Actions.applyTheme(); });
    }

    /** Settings → Identity key: which key this device holds, and whether it is the dev inbox key. */
    Render.identityLine = function () {
        const line = $('identity-line');
        if (!line) return;
        const pk = (window.SkateChat && SkateChat.getIdentity().pk) || (() => { try { return JSON.parse(localStorage.getItem('skate_identity_v1') || '{}').pk; } catch { return null; } })();
        if (!pk) { line.textContent = 'This device has no chat key yet; one is created the first time a community feature or the feedback sheet opens.'; return; }
        const dev = pk === (CFG.devPubkey || CFG.ownerPubkey);
        let npub = pk;
        try { npub = NostrTools.nip19.npubEncode(pk); } catch {}
        line.textContent = `This device: ${npub.slice(0, 12)}…${npub.slice(-6)} · dev inbox ${dev ? 'on' : 'off'}` + (!dev && SkateSettings.get('dmsAllowed') === false ? ' · Allow DMs is off (Privacy above)' : '');
    };

    /** Silent full data reload (programs + alerts + spots) — shared by the
     *  Refresh button and the resume-from-background path. */
    Actions.reloadData = async function () {
        SkateAPI._skatingPrograms = null;
        S.programs = (await SkateAPI.getSkatingPrograms(true)) || [];   // force: bypass HTTP cache
        mergedExtraSig = null; mergeLiveExtras();
        SkateAlerts.load(true);             // force (still ≥60s-gapped internally)
        SkateLive.load(S.programs, true);
        S.facts = await SkateAPI.getVenueFacts(true);
        setLending(await SkateAPI.getLending(true));
        Actions.applyFilters(true);
    };

    Actions.refreshPrograms = async function () {
        const btn = $('btn-refresh');
        btn.disabled = true; btn.classList.add('spinning');
        $('status-data').textContent = 'Refreshing…';
        try {
            await Actions.reloadData();
            // v3.8a: "refresh" also means the app itself. An installed app can sit open for
            // weeks running old code; if the site has moved on, reload it (unless a message is half-typed).
            const upd = await Actions.checkForUpdate({ force: true });
            if (upd && !unsavedDraft()) {
                SkateUI.toast(`Updating the app to ${upd.version ? 'v' + upd.version : 'the latest version'}…`, 'info', 1500);
                setTimeout(() => location.reload(), 900);
                return;
            }
            SkateUI.toast(upd ? 'Schedule refreshed. Finish your message, then tap Update at the top.' : 'Schedule, alerts and spots refreshed', 'success', upd ? 4000 : 2000);
        } catch (e) { SkateUI.toast('Refresh failed: ' + e.message, 'error'); }
        finally { Render.status(); btn.disabled = false; btn.classList.remove('spinning'); }
    };

    /* ---------- v3.8a: is the deployed site newer than the code running here? ----------
     * The ?v= tokens in index.html are the release identity: every change bumps
     * one. The running page's tokens are compared with a fresh copy of
     * index.html (never from any cache). On a mismatch the ↻ button reloads
     * the app; a page that has been open a while shows an Update bar instead,
     * so nobody keeps an old build just because they never closed the tab. */
    // v3.12.2: the members' entrance (gate.js) was missing here. A device that has been in
    // loads it quietly a moment after start, so every check said "a newer version is ready".
    // Anything the app adds later is also marked data-lazy and skipped, whatever its name.
    const LAZY_BASENAMES = new Set([...COMMUNITY_SCRIPTS, GATE_SCRIPT].map(s => s.split('/').pop().split('?')[0]));
    // v3.50.1: and only scripts and stylesheets are the app. A sticker's picture carries ?v= too (the jay on the sticker
    // button, every sticker in a chat): once a chat had been opened, every check on returning to the tab said "a newer
    // version is ready" with the version already running.
    const signatureOf = (html) => {
        const found = new Set();
        for (const t of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="[^"]*\?v=\d+"[^>]*>/gi)) {
            if (/\sdata-lazy\b/i.test(t[0])) continue;
            const base = /\b(?:src|href)="([^"]*\?v=\d+)"/i.exec(t[0])[1].split('/').pop();
            if (!LAZY_BASENAMES.has(base.split('?')[0])) found.add(base);
        }
        return [...found].sort().join('|');
    };
    let runningSignature = null, lastUpdateCheck = 0, updateSnoozedUntil = 0;
    const pageLoadedAt = Date.now();
    const unsavedDraft = () => !!(($('chat-input') && $('chat-input').value.trim()) || ($('devchat-input') && $('devchat-input').value.trim()) || ($('guide-body-input') && $('guide-body-input').value.trim()));
    Actions.checkForUpdate = async function ({ force = false } = {}) {
        const now = Date.now();
        if (!force && now - lastUpdateCheck < 10 * 60000) return null;
        lastUpdateCheck = now;
        if (runningSignature === null) runningSignature = signatureOf(document.documentElement.outerHTML);
        try {
            const r = await fetch(`./?fresh=${now}`, { cache: 'no-store' });
            if (!r.ok) return null;
            const html = await r.text();
            const remote = signatureOf(html);
            if (!remote || remote === runningSignature) { Render.updateBar(null); return null; }
            let version = '';
            const cfg = html.match(/config\.js\?v=(\d+)/);
            if (cfg) {
                try { version = (((await (await fetch(`projects/js/config.js?v=${cfg[1]}`, { cache: 'no-store' })).text()).match(/version:\s*'([^']+)'/) || [])[1]) || ''; } catch {}
            }
            const upd = { version, signature: remote };
            if (!force && now < updateSnoozedUntil) return upd;
            Render.updateBar(upd);
            return upd;
        } catch { return null; }   // offline or blocked: nothing to say
    };

    Render.updateBar = function (upd) {
        const bar = $('update-bar');
        if (!bar) return;
        if (!upd) { bar.classList.add('hidden'); return; }
        $('update-text').textContent = `A newer version of the app is ready${upd.version ? ` (v${upd.version})` : ''}.`;
        bar.classList.remove('hidden');
    };

    /** The doorbell: asks the CI to re-pull the City's export (status popover). */
    Actions.requestCityRefresh = async function () {
        try {
            await ensureNostrTools();                               // the doorbell signs a throwaway note
            const res = await SkateRefresh.requestCityRefresh();   // toasts on queued/failed itself
            if (res === 'cancelled') SkateUI.toast('No pull requested. Showing the latest published schedule.', 'info', 2500);
        } catch (e) { SkateUI.toast('Could not send the request: ' + e.message, 'error'); }
    };

    /* ================= Bindings ================= */
    function bind() {
        // ---- Search (as you type, debounced; ✕ clears) ----
        let searchTimer = null;
        const runSearch = () => {
            S.search = $('search-input').value.trim();
            $('btn-search-clear').classList.toggle('hidden', !S.search);
            Actions.applyFilters();
        };
        $('search-input').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 250); };
        $('search-input').onkeydown = e => { if (e.key === 'Enter') { clearTimeout(searchTimer); runSearch(); $('search-input').blur(); } };
        $('btn-search-clear').onclick = () => { $('search-input').value = ''; runSearch(); };

        // ---- Toolbar ----
        $('btn-filters').onclick = Actions.openFilters;
        $('btn-rinks').onclick = () => { if (!S.mapMode) Actions.openRinks(); };
        $('btn-list').onclick = () => Actions.setCalMode(false);
        $('btn-cal').onclick = () => Actions.setCalMode(true);
        delegate($('cal-tabs'), [['[data-cal-type]', (b) => Actions.setCalType(b.dataset.calType)]]);
        delegate($('cal-legend'), [['[data-search-only]', () => Actions.searchOnly()]]);
        $('active-filters').addEventListener('scroll', pillsEdge, { passive: true });
        window.addEventListener('resize', pillsEdge);
        $('btn-refresh').onclick = () => Actions.refreshPrograms();
        $('btn-free').onclick = () => Actions.setFlag('free', S.paidVisible);
        $('btn-dms').onclick = () => Actions.openNewDms();                     // v3.32: "Chats (n new)" in the ⋮ menu
        // v3.31: back to the top of the schedule (gliding there unless the device asks for less motion).
        // v3.33: the bird on the button flies up off its chip of ice as the list goes; then the button is put away.
        $('btn-top').onclick = () => {
            const b = $('btn-top'), calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            topLifted = true;
            $('programs-panel').scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
            if (calm) { b.classList.add('hidden'); return; }
            b.classList.add('go');
            setTimeout(() => { b.classList.add('hidden'); b.classList.remove('go'); }, 540);
        };

        // ---- Pills (the city pill opens a picker; its x clears to every city) ----
        delegate($('active-filters'), [
            ['.pill.ice .pill-x', (x, e) => { e.stopPropagation(); Actions.setIce('all'); }],
            ['.pill.ice', (b, e) => { e.stopPropagation(); Popover.open(b, Menus.ice(), 'Indoor or outdoor'); }],
            ['.pill.city .pill-x', (x, e) => { e.stopPropagation(); Actions.setCities([]); }],
            ['.pill.city', (b, e) => { e.stopPropagation(); Popover.open(b, Menus.cities(), 'Cities'); }],
            ['.pill.type .pill-x', (x, e) => { e.stopPropagation(); Actions.removePill(x.closest('.pill').dataset.pill); }],
            ['.pill.type', (b, e) => { e.stopPropagation(); const cat = b.dataset.pill.slice(5); Popover.open(b, cat === OTHER_KEY ? Menus.otherTypes() : Menus.subTypes(cat), cat === OTHER_KEY ? 'Other kinds' : subMenuTitle(cat)); }],
            ['.pill.radius .pill-x', (x, e) => { e.stopPropagation(); Actions.setRadius(null); }],
            ['.pill.radius', (b, e) => { e.stopPropagation(); Popover.open(b, Menus.radius(), 'How far from your spot'); }],
            ['.pill.toggle.none', (b, e) => { e.stopPropagation(); Actions.myRinksHelp(); }],
            ['.pill', (b) => Actions.removePill(b.dataset.pill)]
        ]);

        // ---- Status line + weather ----
        $('status-data').onclick = (e) => { e.stopPropagation(); Popover.open($('status-data'), Menus.status(), 'Sessions shown'); };
        // v3.16: the bar's day and date
        $('db-when').onclick = (e) => { e.stopPropagation(); Popover.open($('db-when'), Menus.when(), 'Day'); };
        $('db-date').onclick = (e) => { e.stopPropagation(); Actions.openDates(); };
        // v3.16: Feedback, Refresh, Members and Settings under ⋮
        {
            const more = $('btn-more'), menu = $('more-menu');
            const setMore = (open) => { menu.classList.toggle('hidden', !open); more.setAttribute('aria-expanded', open ? 'true' : 'false'); };
            more.onclick = (e) => { e.stopPropagation(); setMore(menu.classList.contains('hidden')); };
            menu.addEventListener('click', (e) => { if (e.target.closest('.more-item')) setMore(false); });
            document.addEventListener('click', (e) => { if (!e.target.closest('.more-wrap')) setMore(false); }, true);
            document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.classList.contains('hidden')) setMore(false); });
        }
        $('btn-status-close').onclick = () => Modal.close('status-modal');
        delegate($('status-body'), [
            ['[data-st-all]', (b) => { S.statusAll = b.dataset.stAll === '1'; Render.dataStatus(); }],
            ['[data-st-refresh]', () => { Modal.close('status-modal'); Actions.refreshPrograms(); }],
            ['[data-st-city]', () => { Modal.close('status-modal'); Actions.requestCityRefresh(); }]
        ]);
        $('weather-chip').onclick = (e) => { e.stopPropagation(); Popover.open($('weather-chip'), Menus.weather(), 'Weather'); };
        delegate($('saved-next'), [['.saved-row', (b) => Actions.focusProgram(b.dataset.pid)]]);

        // ---- Filters sheet ----
        $('btn-filters-close').onclick = Actions.closeFilters;
        $('f-free').onchange = (e) => Actions.setFlag('free', e.target.checked);   // v3.15.2: the header switch
        $('btn-filters-apply').onclick = Actions.closeFilters;
        $('btn-filters-reset').onclick = Actions.resetFilters;
        let sheetTap = null;   // the row under the finger when the touch began (Android hit-test drift guard)
        $('filters-body').addEventListener('pointerdown', (e) => { const row = e.target.closest('.fcheck'); sheetTap = row ? { row, t: Date.now() } : null; }, { passive: true });
        $('filters-body').addEventListener('change', (e) => {
            let t = e.target;
            if (sheetTap && Date.now() - sheetTap.t < 800 && t.type === 'checkbox' && !sheetTap.row.contains(t) && sheetTap.row.isConnected) {
                // the page moved between finger-down and the click: undo the stray toggle, apply the intended one
                t.checked = !t.checked;
                const want = sheetTap.row.querySelector('input[type="checkbox"]');
                if (want) { want.checked = !want.checked; t = want; }
            }
            sheetTap = null;
            if (t.id === 'f-age') return Actions.setAge(t.value);
            if (t.dataset.flag) return Actions.setFlag(t.dataset.flag, t.checked);
            if (t.dataset.who) return Actions.setWho(t.dataset.whoCat, t.dataset.who, t.checked);   // v3.47.2
            if (t.dataset.kind) return Actions.setKind(t.dataset.kind, t.checked);
            if (t.dataset.type) return Actions.setType(t.dataset.type, t.dataset.sub || null, t.checked);
        });
        delegate($('filters-body'), [
            ['[data-clear-age]', () => Actions.setAge('')],
            ['.fexpand, .ftoggle', (b) => {
                const k = b.dataset.expand;
                if (k === '__filters') S.moreFilters = !S.moreFilters;
                else S.expandedCats[k] = b.getAttribute('aria-expanded') !== 'true';   // explicit: closes even with a partial pick
                rerenderFilters();
            }],
            ['.fchip[data-day]', (b) => Actions.setDay(b.dataset.day)],
            ['.fchip[data-dates]', () => Actions.setDates(null)],
            ['.fchip[data-ice]', (b) => Actions.setIce(b.dataset.ice)],
            ['.fchip[data-city]', (b) => (b.dataset.city ? Actions.toggleCity(b.dataset.city) : Actions.setCities([]))],
            ['.fchip[data-sort]', (b) => Actions.setSort(b.dataset.sort)],
            ['.fchip[data-radius]', (b) => Actions.setRadius(b.dataset.radius ? Number(b.dataset.radius) : null)],
            ['.flink[data-open]', () => { Modal.close('filters-modal'); Actions.openRinks(); }]
        ]);

        // ---- Week calendar ----
        const calStep = (n) => {
            if (cal2Active()) S.cal2Day = SkateTime.addDays(S.cal2Day || SkateTime.todayKey(), n);
            else S.calWeekOffset += n;
            Render.calendar();
        };
        $('btn-cal-prev').onclick = () => calStep(-1);
        $('btn-cal-next').onclick = () => calStep(1);
        $('btn-cal-today').onclick = () => { S.calWeekOffset = 0; S.cal2Day = SkateTime.todayKey(); Render.calendar(); };
        delegate($('calendar-view'), [
            ['[data-cal2-radius]', (b) => Actions.setRadius(b.dataset.cal2Radius ? Number(b.dataset.cal2Radius) : null)],
            ['[data-cal2-locate]', async (b) => {
                b.disabled = true; b.textContent = 'Locating…';
                try { SkateGeo.setUserLocation(await SkateGeo.locateMe()); locationChanged(); }
                catch (e) { Actions.openRinks({ ask: `${e.message} Type an address or a postal code instead.` }); }
            }],
            ['[data-cal2-place]', () => Actions.openRinks({ ask: 'Distances need a starting point.' })],
            ['[data-cal2-ended]', (b, e) => { e.stopPropagation(); Actions.cal2ToggleEnded(); }],
            ['[data-cal2-fav]', (b, e) => { e.stopPropagation(); const p = S.filtered.find(x => P.id(x) === b.dataset.cal2Fav); if (p) Actions.toggleSaved(p); }],
            ['[data-cal2-day]', (b) => Actions.cal2SetDay(b.dataset.cal2Day)],
            ['.cal-daychip', (b) => SkateCalendar.scrollToDate($('calendar-view'), b.dataset.scrollDate)],
            ['.cal-block', (block, e) => {
                e.stopPropagation();
                const p = S.filtered.find(x => P.id(x) === block.dataset.pid);
                if (p) Popover.open(block, Menus.calBlock(p, block), p.Activity || p['Course Title'] || 'Session');
            }]
        ]);

        // ---- List rows + show more ----
        delegate($('program-list'), [
            ['.loc-note', (n, e) => { e.stopPropagation(); SkateUI.toast(n.dataset.note, 'info', 6000); }],
            ['.day-out', (b) => Actions.jumpOutdoor(b.dataset.outDay)],
            ['[data-search-only]', () => Actions.searchOnly()],
            ['[data-rink-star]', (b, e) => {
                e.stopPropagation();
                const key = b.dataset.rinkStar, was = (SkateSettings.get('myRinks') || []).includes(key);
                const name = (SkateGeo.rinkByLocation(key) || {}).name || 'That rink';
                Actions.toggleMyRink(key);
                SkateUI.toast(was ? `${name} removed from your rinks` : `${name} added to your rinks. The My rinks pill shows only yours.`, 'success', was ? 2200 : 3600);
            }],
            ['.heart-hint-x', (b, e) => { e.stopPropagation(); SkateSettings.set('heartHintDone', true); Render.programs(); }],
            ['button[data-act]', (btn) => {
                const p = sessionOf.get(btn.closest('.program-item'));
                if (!p) return;
                const act = btn.dataset.act;
                if (act === 'fav') Actions.toggleSaved(p);
                else if (act === 'copy') Popover.open(btn, Menus.programCopy(p, btn), p.Activity || p['Course Title'] || 'Session');
            }]
        ]);
        delegate($('show-more'), [['button[data-more]', (b) => {
            if (b.dataset.more === 'all') { S.flow = true; S.limit += FLOW_STEP; } else S.limit += 30;
            Render.programs();
        }]]);

        // ---- The Map view ----
        $('btn-share-location').onclick = () => Actions.useMyLocation();
        $('btn-clear-location').onclick = Actions.clearLocation;
        $('btn-ask-locate').onclick = () => Actions.useMyLocation({ fromAsk: true });
        $('map-ask-form').onsubmit = (e) => { e.preventDefault(); Actions.askGo(); };
        $('btn-ask-skip').onclick = Actions.askSkip;
        // the distance chips on the sheet: the same filter as the "Within N km" pill
        delegate($('map-radius'), [['button[data-map-radius]', (b) => {
            const km = b.dataset.mapRadius ? Number(b.dataset.mapRadius) : null;
            Actions.setRadius(km && km === mapRadius() ? null : km);      // the one in force, tapped again, lets go of it
        }]]);
        Sheet.bind();
        $('btn-install').onclick = Actions.openInstall;
        // The feedback sheet rides the chat stack: load it on first use.
        Actions.openDevChat = async () => {
            try { await loadCommunityCode(); } catch { SkateUI.toast('Could not load the chat code. Check your connection and try again.', 'error', 4000); return; }
            SkateDev.open();
        };
        $('btn-devchat').onclick = Actions.openDevChat;
        $('btn-feedback').onclick = Actions.openDevChat;
        $('devchat-link').onclick = Actions.openDevChat;
        // v3.9: one backup to carry everything to another browser or phone. v3.46: optionally locked with a password
        // (PBKDF2-SHA-256, 310 000 rounds, then AES-GCM): the file alone gives nobody the chat key
        const BackupLock = {
            b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); },
            unb64(s) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); },
            async key(pw, salt, iter) {
                const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
                return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
            },
            async lock(json, pw) {
                const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iter = 310000;
                const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.key(pw, salt, iter), new TextEncoder().encode(json)));
                return JSON.stringify({ app: 'toronto-skating', locked: 1, kdf: 'pbkdf2-sha256', iter, salt: this.b64(salt), iv: this.b64(iv), data: this.b64(data) });
            },
            /** the backup's text, or throws (a wrong password fails the AES-GCM check) */
            async unlock(o, pw) {
                const iter = Number(o.iter);
                if (o.kdf !== 'pbkdf2-sha256' || !(iter >= 100000 && iter <= 5000000)) throw new Error('not a backup this app can open');
                const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: this.unb64(o.iv) }, await this.key(pw, this.unb64(o.salt), iter), this.unb64(o.data));
                return new TextDecoder().decode(plain);
            }
        };
        const deliverBackup = (json, locked) => {
            try {
                const a = document.createElement('a');
                a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
                a.download = `toronto-skating-backup-${new Date().toISOString().slice(0, 10)}${locked ? '-locked' : ''}.json`;
                document.body.appendChild(a); a.click(); a.remove();
            } catch {}
            copyText(json, locked
                ? 'Locked backup copied (and downloaded). On the other device: Settings → Import, paste it, then type the password.'
                : 'Backup copied (and downloaded). On the other device: Settings → Import, paste it. It holds your private chat key: keep it to yourself.');
        };
        let backupMode = null;   // { kind: 'export', json } | { kind: 'import', locked }
        const finishImport = (text) => {
            const res = SkateChat.importBundle(text);
            if (!res.ok) { SkateUI.toast(`That backup could not be used: ${res.error}`, 'error', 5000); return; }
            SkateUI.toast('Backup imported. Reloading…', 'success', 1500);
            setTimeout(() => location.reload(), 900);
        };
        const openBackupPw = (mode) => {
            backupMode = mode;
            const exp = mode.kind === 'export';
            $('backup-pw-title').textContent = exp ? 'Protect the backup' : 'Unlock the backup';
            $('backup-pw-hint').textContent = exp
                ? 'The backup holds your private chat key. With a password, the file is useless to anyone who finds it without the password. There is no way to recover a forgotten one.'
                : 'This backup is locked. Type the password it was exported with.';
            $('backup-pw-input').value = ''; $('backup-pw-again').value = ''; $('backup-pw-error').textContent = '';
            $('backup-pw-input').autocomplete = exp ? 'new-password' : 'current-password';
            $('backup-pw-again').classList.toggle('hidden', !exp);
            $('btn-backup-pw-skip').classList.toggle('hidden', !exp);
            $('btn-backup-pw-ok').textContent = exp ? 'Export with password' : 'Unlock and import';
            Modal.open('backup-pw-modal');
            setTimeout(() => $('backup-pw-input').focus(), 60);
        };
        $('btn-backup-pw-close').onclick = () => { backupMode = null; Modal.close('backup-pw-modal'); };
        $('btn-backup-pw-skip').onclick = () => { const m = backupMode; backupMode = null; Modal.close('backup-pw-modal'); if (m && m.kind === 'export') deliverBackup(m.json, false); };
        $('btn-backup-pw-ok').onclick = async () => {
            const m = backupMode, pw = $('backup-pw-input').value;
            if (!m) return;
            const err = (t) => { $('backup-pw-error').textContent = t; };
            if (m.kind === 'export') {
                if (pw.length < 8) return err('At least 8 characters, please.');
                if (pw !== $('backup-pw-again').value) return err('The two passwords are not the same.');
                $('btn-backup-pw-ok').disabled = true;
                try { const locked = await BackupLock.lock(m.json, pw); backupMode = null; Modal.close('backup-pw-modal'); deliverBackup(locked, true); }
                catch (e) { err('This browser could not lock the backup: ' + (e.message || e)); }
                finally { $('btn-backup-pw-ok').disabled = false; }
                return;
            }
            $('btn-backup-pw-ok').disabled = true;
            let text;
            try { text = await BackupLock.unlock(m.locked, pw); }
            catch { $('btn-backup-pw-ok').disabled = false; return err('That password does not open this backup.'); }
            $('btn-backup-pw-ok').disabled = false;
            backupMode = null;
            Modal.close('backup-pw-modal');
            finishImport(text);
        };
        $('backup-pw-input').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('btn-backup-pw-ok').click(); } };
        $('btn-export-bundle').onclick = async () => {
            try { await loadCommunityCode(); } catch { SkateUI.toast('Could not load the chat code. Try again online.', 'error', 3000); return; }
            if (!window.SkateChat.booted) await Actions.bootCommunity().catch(() => {});
            openBackupPw({ kind: 'export', json: JSON.stringify(SkateChat.exportBundle()) });
        };
        $('btn-import-key').onclick = async () => {
            try { await loadCommunityCode(); } catch { SkateUI.toast('Could not load the chat code. Try again online.', 'error', 3000); return; }
            const v = prompt('Paste a backup from Export (to move your settings, saved sessions and chat identity here), or the dev key (nsec or 64-character hex).');
            if (!v) return;
            if (/^\s*\{/.test(v)) {
                let o = null;
                try { o = JSON.parse(v); } catch { /* importBundle says why */ }
                if (o && o.app === 'toronto-skating' && o.locked === 1) { openBackupPw({ kind: 'import', locked: o }); return; }   // v3.46
                finishImport(v);
                return;
            }
            const pk = SkateChat.importIdentity(v);   // works before the chat stack boots: the key is saved, init picks it up
            if (!pk) { SkateUI.toast('That is not a valid key. It should start with nsec1 or be 64 hex characters.', 'error', 5000); return; }
            const dev = pk === (CFG.devPubkey || CFG.ownerPubkey);
            let note = '';
            if (dev && SkateSettings.get('dmsAllowed') === false) { SkateSettings.set('dmsAllowed', true); note = ' Allow DMs was off on this device; it is on now so the inbox can receive.'; }
            Render.identityLine();
            SkateUI.toast(dev ? 'Dev inbox is on for this device.' + note : `Identity set (${pk.slice(0, 8)}…), but that is not the dev inbox key.`, dev ? 'success' : 'info', note ? 7000 : 5000);
            Actions.bootCommunity().then(() => { if (chatBooted) Render.chatUI(SkateChat.getState()); }).catch(() => {});
        };
        $('btn-reset-key').onclick = async () => {
            if (!confirm('Start a fresh chat identity on this device? Saved sessions, filters and settings stay. Chat names and private threads start over.')) return;
            try { await loadCommunityCode(); } catch { SkateUI.toast('Could not load the chat code. Try again online.', 'error', 3000); return; }
            const pk = SkateChat.resetIdentity();
            Render.identityLine();
            SkateUI.toast(`New identity: ${pk.slice(0, 8)}…`, 'success', 3500);
            if (chatBooted) Render.chatUI(SkateChat.getState());
        };
        $('btn-install-close').onclick = () => Modal.close('install-modal');
        delegate($('install-hint'), [
            ['[data-install="how"]', Actions.openInstall],
            ['[data-install="later"]', () => { SkateSettings.set('installSeen', true); Render.installHint(); }]
        ]);
        $('btn-update-now').onclick = () => { $('update-text').textContent = 'Updating…'; location.reload(); };
        $('btn-update-later').onclick = () => { updateSnoozedUntil = Date.now() + 6 * 3600000; Render.updateBar(null); };
        // an app left open: look again when it comes back to the foreground after 30 min, and twice a day regardless
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && Date.now() - pageLoadedAt > 30 * 60000) Actions.checkForUpdate().catch(() => {});
        });
        setInterval(() => Actions.checkForUpdate().catch(() => {}), 12 * 3600000);
        $('btn-locator-search').onclick = Actions.searchLocation;
        $('rinks-search').oninput = Actions.rinkSearchTyped;
        $('btn-rinks-search-clear').onclick = () => Actions.clearRinkSearch();
        $('rinks-search').onkeydown = (e) => {
            if (e.key === 'Escape' && $('rinks-search').value) { e.stopPropagation(); Actions.clearRinkSearch(); return; }
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const raw = $('rinks-search').value.trim();
            const postal = /^[a-z]\d[a-z]\s?(\d[a-z]\d)?$/i.test(raw);
            // a postal code, or text no rink matches, is a place to measure from; otherwise Enter just puts the keyboard away
            if (raw.length >= 3 && (postal || !$('rinks-list').querySelector('.rink-row'))) Actions.searchLocation();
            else $('rinks-search').blur();
        };
        delegate($('rinks-list'), [
            ['[data-loc-filter]', (b) => Actions.filterToRink(b.dataset.locFilter, b.dataset.locName)],
            ['[data-rinks-any]', () => Actions.rinksAnywhere()],
            ['[data-loc-star]', (b) => Actions.toggleMyRink(b.dataset.locStar)],
            // v3.7b: anywhere on the row flies the map to the rink's pin and opens it
            ['[data-map-focus]', (b) => {
                if (Sheet.stop === 'full') Sheet.set('peek');     // v3.23: a list pulled all the way up steps aside for the map
                SkateMap.focusRink(b.dataset.mapFocus);
                const row = b.closest('.rink-row');
                if (row) { row.classList.add('focused'); setTimeout(() => row.classList.remove('focused'), 1600); }
            }]
        ]);
        // popup buttons render inside the Leaflet container → one delegate
        delegate($('map-canvas'), [
            ['[data-map-sessions]', (b) => Actions.filterToRink(b.dataset.mapSessions, b.dataset.mapName)],
            ['[data-map-star]', (b) => {
                Actions.toggleMyRink(b.dataset.mapStar);
                const mine = (SkateSettings.get('myRinks') || []).includes(b.dataset.mapStar);
                SkateUI.toast(mine ? 'Added to your rinks' : 'Removed from your rinks', 'success', 2000);
            }]
        ]);

        // ---- Settings ----
        $('btn-settings').onclick = Actions.openSettings;
        // members' entrance: the button exists only on a device that has been let in
        $('btn-gate').onclick = () => Actions.openGate();
        if (gateKnown()) {
            $('btn-gate').classList.remove('hidden');
            (window.requestIdleCallback || ((fn) => setTimeout(fn, 1500)))(() => Actions.openGate({ quiet: true }));
        }
        $('btn-settings-close').onclick = () => Modal.close('settings-modal');
        // v3.17.2: no calendar switch in Settings any more: the ▾ beside Calendar picks the week grid or a day planner view
        $('btn-whatsnew').onclick = () => { Modal.close('settings-modal'); Actions.openWhatsNew(); };
        $('btn-whatsnew-close').onclick = () => Modal.close('whatsnew-modal');
        // v3.11: free skates. The chip on a session, the line under a day heading and the
        // link in Rinks & map all carry data-lending; caught first so the card behind stays shut.
        $('btn-lending-close').onclick = () => Modal.close('lending-modal');
        // v3.12: natural ice, the second link in Rinks & map
        $('btn-natural').onclick = () => Actions.openNatural();
        $('btn-natural-close').onclick = () => Modal.close('natural-modal');
        document.addEventListener('click', (e) => {
            const hit = e.target.closest && e.target.closest('[data-lending]');
            if (!hit) return;
            e.preventDefault(); e.stopPropagation();
            Actions.openLending();
        }, true);
        $('btn-show-qr').onclick = () => Actions.openQr();
        $('btn-qr-close').onclick = () => Modal.close('qr-modal');
        const copySite = () => copyText(CFG.siteUrl, 'Site link copied. Send it anywhere.');
        $('btn-copy-site').onclick = copySite;
        $('btn-qr-copy').onclick = copySite;
        $('btn-start-tour').onclick = () => { Modal.close('settings-modal'); Actions.switchView('programs'); SkateTour.start(); };
        $('btn-play-guide').onclick = () => { Modal.close('settings-modal'); Actions.switchView('programs'); SkateTour.play(); };
        $('btn-save-name').onclick = async () => {
            // the chat code validates names (word list); load it if this device never chatted
            try { await loadCommunityCode(); } catch { SkateUI.toast('Could not load the chat code to check the name. Try again online.', 'error', 3000); return; }
            if (!window.SkateChat.booted) { await Actions.bootCommunity().catch(() => {}); }
            if (SkateChat.setDisplayName($('settings-name').value)) SkateUI.toast('Name updated', 'success', 2000);
            else SkateUI.toast('That name will not work. Try another.', 'error', 2500);
        };
        delegate($('settings-timefmt'), [
            ['button[data-fmt]', (b) => { SkateSettings.set('timeFormat', b.dataset.fmt); Render.settings(); }]
        ]);
        delegate($('settings-chattext'), [                   // v3.48
            ['button[data-ctext]', (b) => { SkateSettings.set('chatText', b.dataset.ctext); Actions.applyChatText(); Render.settings(); }]
        ]);
        delegate($('settings-theme'), [
            ['button[data-theme]', (b) => { SkateSettings.set('theme', b.dataset.theme); Actions.applyTheme(); Render.settings(); }]
        ]);
        delegate($('settings-sections'), [
            ['button[data-vis]', (b) => {
                SkateSettings.set(b.dataset.vis, SkateSettings.get(b.dataset.vis) === false);
                Actions.applyVisibility();
                Render.settings();
            }]
        ]);
        delegate($('settings-privacy'), [
            ['button[data-priv]', (b) => {
                const def = CFG.privacyToggles.find(t => t.id === b.dataset.priv);
                const cur = SkateSettings.get(def.id);
                const effective = cur == null ? !!def.default : cur;
                SkateSettings.set(def.id, !effective);
                if (chatBooted) SkateChat.applyPrivacy();
                if (def.id === 'notifyDesktop' && !effective) Actions.enableNotifications();
                Render.settings();
            }]
        ]);

        // ---- Chats — list ----
        $('btn-discover').onclick = () => { Modal.open('discover-modal'); Actions.loadPublicGroups(); };
        delegate($('conversation-list'), [
            // v3.46: Pending's buttons
            ['[data-invite-join]', async (b, e) => {
                e.stopPropagation();
                try {
                    const r = await SkateChat.acceptGroupInvite(b.dataset.inviteJoin);
                    if (r && r.groupId) { S.chatFilter = 'all'; Actions.openConversation('group', r.groupId); }
                } catch (err) { SkateUI.toast(err.message, 'error', 3500); }
            }],
            ['[data-invite-no]', (b, e) => { e.stopPropagation(); SkateChat.declineGroupInvite(b.dataset.inviteNo); }],
            ['[data-req-yes]', (b, e) => { e.stopPropagation(); SkateChat.acceptRequest(b.dataset.reqYes); SkateUI.toast('Accepted. It is in your conversations now.', 'success', 2500); }],
            ['[data-req-no]', (b, e) => { e.stopPropagation(); SkateChat.declineRequest(b.dataset.reqNo); }],
            ['[data-block]', (b, e) => {
                e.stopPropagation();
                if (confirm(`Block ${b.dataset.name || 'this person'}? Their requests and invites go, nothing new from them reaches you, and their messages in rooms are hidden. You can unblock them in Settings (muted people).`)) SkateChat.block(b.dataset.block);
            }],
            ['.conv-item[data-invite]', () => { /* an invite card: its buttons do the work */ }],
            ['.conv-item', (row) => Actions.openConversation(row.dataset.kind, row.dataset.id)]
        ]);

        // ---- Chats — conversation ----
        $('btn-back').onclick = Actions.backToList;
        $('btn-chat-menu').onclick = e => {
            e.stopPropagation();
            const s = SkateChat.getState();
            Popover.open($('btn-chat-menu'), Menus.conversation(), s.viewMode === 'dm' ? (s.activeDmThread?.name || 'Conversation') : (s.activeGroup?.name || 'Conversation'));
        };
        $('btn-send').onclick = Actions.sendCurrent;
        $('chat-input').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); Actions.sendCurrent(); } };
        $('chat-input').oninput = () => { const ta = $('chat-input'); ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; };
        $('btn-reply-cancel').onclick = Actions.clearReply;
        // v3.48: stickers, polls, pins, search
        $('btn-chat-sticker').onclick = () => { if (window.SkateStickers) Actions.openStickers(); };
        $('btn-poll-close').onclick = () => Modal.close('poll-modal');
        $('btn-poll-add').onclick = () => { Actions.pollAdd(); Actions.pollCheck(); };
        $('poll-modal').addEventListener('input', () => Actions.pollCheck());
        $('btn-poll-send').onclick = () => Actions.sendPoll();
        $('btn-pin-jump').onclick = () => { const mid = $('chat-pin-bar').dataset.mid; if (mid) Actions.scrollToMsg(mid); };
        $('btn-pin-x').onclick = () => { const st = SkateChat.getState(); SkateChat.unpin(st.viewMode === 'dm' ? 'dm' : 'group', st.viewMode === 'dm' ? st.activeDmRecipient : st.activeGroup?.id); };
        $('chat-search-input').addEventListener('input', () => Actions.searchRun());
        $('chat-search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); Actions.searchStep(e.shiftKey ? 1 : -1); } else if (e.key === 'Escape') Actions.closeSearch(); });
        $('btn-search-prev').onclick = () => Actions.searchStep(-1);
        $('btn-search-next').onclick = () => Actions.searchStep(1);
        $('btn-search-close').onclick = () => Actions.closeSearch();
        $('chat-reply-chips').addEventListener('click', (e) => { const b = e.target.closest('[data-unreply]'); if (b) Actions.unReply(b.dataset.unreply); });   // v3.47
        // v3.46: a conversation waiting in Pending
        const reqPk = () => SkateChat.getState().activeDmRecipient;
        $('btn-req-accept').onclick = () => { const pk = reqPk(); if (pk) SkateChat.acceptRequest(pk); Actions.focusChatInput(); };
        $('btn-closed-delete').onclick = () => {                   // v3.47
            const g = SkateChat.getState().activeGroup;
            if (g && confirm(`Delete ${g.name} from this device?`)) { SkateChat.leaveGroup(g.id); Actions.backToList(); }
        };
        $('btn-req-delete').onclick = () => { const pk = reqPk(); if (pk && confirm('Delete this request? Nothing is sent to them.')) { SkateChat.declineRequest(pk); Actions.backToList(); } };
        $('btn-req-block').onclick = () => {
            const st = SkateChat.getState(), pk = st.activeDmRecipient;
            if (pk && confirm(`Block ${st.activeDmThread?.name || 'this person'}? Nothing new from them reaches you, and their messages in rooms are hidden.`)) { SkateChat.block(pk); Actions.backToList(); }
        };
        // v3.46: the invite picker
        $('btn-invite-pick-close').onclick = () => Modal.close('invite-pick-modal');
        $('invite-pick-search').oninput = () => Render.invitePicker();
        $('invite-pick-list').addEventListener('change', (e) => {
            const box = e.target.closest('input[type=checkbox]');
            if (!box) return;
            const most = invitePick.mode === 'remove' ? 20 : 25;
            if (box.checked && invitePick.chosen.size >= most) { box.checked = false; SkateUI.toast(`Up to ${most} at a time.`, 'info', 2500); return; }
            if (box.checked) invitePick.chosen.add(box.dataset.pk); else invitePick.chosen.delete(box.dataset.pk);
            Render.invitePicker();
        });
        $('btn-invite-send').onclick = async () => {
            const btn = $('btn-invite-send');
            if (invitePick.mode === 'remove') {                  // v3.47
                const chosen = [...invitePick.chosen];
                const names = invitePick.all.filter(x => invitePick.chosen.has(x.pk)).map(x => x.name);
                const list = names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
                if (!confirm(`Remove ${list}?\n\nEveryone else moves to a new key for this group by itself. ${list} will keep what was said before but see nothing new.`)) return;
                btn.disabled = true; btn.textContent = 'Removing…';
                try {
                    const r = await SkateChat.removeMembers(invitePick.gid, chosen);
                    Modal.close('invite-pick-modal');
                    if (r) SkateUI.toast(`Removed. ${r.moved ? `${r.moved} ${r.moved === 1 ? 'person moves' : 'people move'} to the new key with you.` : 'Nobody else was in it.'}`, 'success', 4000);
                } catch (e) { SkateUI.toast(e.message, 'error', 4000); Render.invitePicker(); }
                return;
            }
            btn.disabled = true; btn.textContent = 'Sending…';
            const n = await SkateChat.sendInvites(invitePick.gid, [...invitePick.chosen]);
            Modal.close('invite-pick-modal');
            SkateUI.toast(n ? `Invite${n === 1 ? '' : 's'} sent (${n}). They wait in Pending until each person says yes.` : 'The invites did not reach the relays. Try again.', n ? 'success' : 'error', 4000);
        };
        // v3.46: New: private or public, and the public groups list
        $$('#group-vis button').forEach(b => { b.onclick = () => Actions.setGroupVis(b.dataset.gvis); });
        Actions.setGroupVis('private');
        delegate($('discover-public'), [
            ['[data-list-join]', async (b) => {
                const l = (S.listings || []).find(x => x.gid === b.dataset.listJoin);
                try {
                    const { groupId } = SkateChat.joinListed(l);
                    Modal.close('discover-modal');
                    S.chatOpen = true;
                    Actions.switchView('chats');
                    Actions.openConversation('group', groupId);
                } catch (err) { SkateUI.toast(err.message, 'error', 3500); }
            }],
            ['[data-list-hide]', (b) => { SkateChat.hideListing(b.dataset.listHide); b.closest('.public-group-card')?.remove(); }]
        ]);
        // v3.45: a photo in a DM (shrunk on the device first, like the feedback sheet's), from the button or a paste
        const photoTarget = () => {
            const st = SkateChat.getState();
            if (st.viewMode === 'dm') return st.activeDmRecipient && !st.activeIsRequest ? { kind: 'dm', id: st.activeDmRecipient, st } : null;
            return st.activeGroup && !st.activeGroup.isPublic ? { kind: 'group', id: st.activeGroup.id, st } : null;   // v3.46: custom groups, not the default rooms
        };
        const sendPhoto = async (file) => {
            const t = photoTarget();
            if (!file || !t) return;
            if (!/^image\//.test(file.type)) { SkateUI.toast('Photos only. For a video, paste a link.', 'info', 3000); return; }
            let dataUrl;
            try { dataUrl = await SkateDev.shrink(file); } catch (e) { SkateUI.toast(e.message, 'error', 4000); return; }
            const re = S.replyTos.map(r => r.id);              // v3.47: a photo answers what the reply bar holds
            if (re.length) Actions.clearReply();
            S.followNext = true;
            const ok = t.kind === 'dm'
                ? await SkateChat.sendDmImage(t.id, dataUrl, { toName: t.st.activeDmThread?.name, fromName: t.st.myName, re })
                : await SkateChat.sendGroupImage(t.id, dataUrl, re);
            if (!ok) SkateUI.toast('The photo did not reach the relays. Try again.', 'error', 3500);
        };
        $('btn-chat-photo').onclick = () => $('chat-photo-file').click();
        $('chat-photo-file').onchange = (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; sendPhoto(f); };
        $('chat-input').addEventListener('paste', (e) => {
            if (!photoTarget()) return;
            const item = [...(e.clipboardData?.items || [])].find(i => i.kind === 'file' && /^image\//.test(i.type));
            if (item) { e.preventDefault(); sendPhoto(item.getAsFile()); }
        });
        // v3.45: who reacted. A pointer that hovers gets a card above the chip; a finger holding a chip gets it too
        // (a quick tap still adds or takes back your reaction)
        const showTip = (chip) => ReactTip.show(chip);
        const hideTip = () => ReactTip.hide();
        const msgsEl = $('chat-messages');
        // v3.48: a sticker whose picture cannot be had (offline, never fetched) shows the words it came with
        msgsEl.addEventListener('error', (e) => {
            const im = e.target;
            if (!(im instanceof HTMLImageElement) || !im.classList.contains('sticker')) return;
            const words = document.createElement('span');
            words.className = 'sticker-words';
            words.textContent = im.dataset.words || im.alt;
            im.closest('.chat-msg')?.classList.remove('sticker-msg');
            im.replaceWith(words);
        }, true);
        msgsEl.addEventListener('mouseover', (e) => { const chip = e.target.closest('.react-chip'); if (chip && matchMedia('(hover: hover)').matches) showTip(chip); });
        msgsEl.addEventListener('mouseout', (e) => { if (e.target.closest('.react-chip') && !e.relatedTarget?.closest?.('.react-chip')) hideTip(); });
        msgsEl.addEventListener('scroll', hideTip, { passive: true });
        let holdTimer = null;
        msgsEl.addEventListener('touchstart', (e) => {
            S.heldChip = null;                       // a hold only swallows the tap that ends it
            const chip = e.target.closest('.react-chip');
            if (!chip) return;
            clearTimeout(holdTimer);
            holdTimer = setTimeout(() => { S.heldChip = chip; showTip(chip); setTimeout(hideTip, 2600); }, 450);
        }, { passive: true });
        const letGo = () => clearTimeout(holdTimer);
        msgsEl.addEventListener('touchend', letGo, { passive: true });
        msgsEl.addEventListener('touchmove', letGo, { passive: true });
        $('jump-pill').onclick = () => {
            const msgs = $('chat-messages');
            msgs.scrollTop = msgs.scrollHeight;
            S.jumpBase = S.lastVisibleCount;
            $('jump-pill').classList.add('hidden');
        };
        $('chat-messages').addEventListener('scroll', () => {
            const msgs = $('chat-messages');
            S.chatAtBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 4;   // v3.49.1
            if (S.chatAtBottom) {
                S.jumpBase = S.lastVisibleCount;
                $('jump-pill').classList.add('hidden');
            }
        }, { passive: true });
        delegate($('members-list'), [
            ['.member-chip', (chip, e) => { e.stopPropagation(); Popover.open(chip, Menus.user(chip.dataset.pk, chip.dataset.name), chip.dataset.name || 'Skater'); }]
        ]);
        delegate($('chat-messages'), [
            ['a', () => { /* links behave like links */ }],
            // v3.48: a vote on a poll, "I'm going" on a shared session (before the message's own menu)
            ['[data-vote]', (b, e) => {
                e.stopPropagation();
                const st = SkateChat.getState(), node = b.closest('.chat-msg'), mid = node?.dataset.mid;
                const kind = st.viewMode === 'dm' ? 'dm' : 'group', convId = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
                const m = findMessage(st, mid);
                if (!m || m.type !== 'poll' || b.disabled) return;
                const i = Number(b.dataset.vote), mine = new Set(m.votes?.[st.myPublicKey]?.picks || []);
                const picks = m.data.multi ? (mine.has(i) ? [...mine].filter(x => x !== i) : [...mine, i]) : (mine.has(i) ? [] : [i]);
                SkateChat.vote(kind, convId, mid, picks);
            }],
            ['[data-going-time]', (b, e) => { e.stopPropagation(); Actions.pickGoing(b); }],   // v3.50: the optional time
            ['[data-going]', (b, e) => {
                e.stopPropagation();
                if (b.disabled) return;
                const st = SkateChat.getState(), mid = b.closest('.chat-msg')?.dataset.mid;
                const kind = st.viewMode === 'dm' ? 'dm' : 'group', convId = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
                SkateChat.setGoing(kind, convId, mid, b.dataset.going === '1');   // one tap, never a forced choice
            }],
            ['[data-load-earlier]', async (b, e) => {
                e.stopPropagation();
                const st = SkateChat.getState();
                const kind = st.viewMode === 'dm' ? 'dm' : 'group';
                const id = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
                const msgs = $('chat-messages');
                const h = msgs.scrollHeight, top = msgs.scrollTop;
                const added = await SkateChat.loadOlder(kind, id);
                S.jumpBase += added;   // older history is not "new messages"
                requestAnimationFrame(() => requestAnimationFrame(() => { msgs.scrollTop = top + (msgs.scrollHeight - h); }));
                if (!added) SkateUI.toast('That is all the history the relays still hold.', 'info', 2500);
            }],
            ['[data-gcard]', (b, e) => {                       // v3.53: the card of a group
                e.stopPropagation();
                const st = SkateChat.getState(), row = b.closest('.chat-msg'), m = row && findMessage(st, row.dataset.local || row.dataset.mid);
                const link = m && SkateChat.groupLinks(m.text)[Number(b.dataset.gcard)];
                if (link) Actions.openGroupCard(link.inv);
            }],
            ['[data-react]', (chip, e) => {
                e.stopPropagation();
                if (S.heldChip === chip) { S.heldChip = null; return; }   // v3.45: it was held to see who reacted
                const st = SkateChat.getState();
                const kind = st.viewMode === 'dm' ? 'dm' : 'group';
                const id = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
                const mid = chip.closest('.chat-msg')?.dataset.mid;
                if ((kind === 'dm' && st.activeIsRequest) || (kind === 'group' && st.activeGroup?.closed)) return;   // v3.51
                if (mid) SkateChat.react(kind, id, mid, chip.dataset.react);
            }],
            ['[data-open-program]', (n) => { Actions.switchView('programs'); Actions.focusProgram(n.dataset.openProgram); }],
            ['[data-open-guide]', (n) => Actions.openGuide(n.dataset.openGuide)],
            ['.reply-ref[data-ref]', (n) => Actions.scrollToMsg(n.dataset.ref)],
            ['.sender[data-pk]', (n, e) => { e.stopPropagation(); Popover.open(n, Menus.user(n.dataset.pk, n.dataset.name), n.dataset.name || 'Skater'); }],
            // v3.49.1: a message's menu opens from the message itself; the empty row beside it is just space
            ['.chat-msg .bubble', (bubble, e) => {
                const msgEl = bubble.closest('.chat-msg');
                const st = SkateChat.getState();
                const m = msgEl && findMessage(st, msgEl.dataset.local || msgEl.dataset.mid);
                if (!m) return;
                e.stopPropagation();
                Popover.open(bubble, Menus.message(m, st), m.mine ? 'Your message' : `${m.from || 'Skater'}'s message`);
            }]
        ]);

        // ---- Discover modal ----
        $('btn-discover-close').onclick = () => Modal.close('discover-modal');
        delegate($('discover-rooms'), [
            ['[data-leave]', (leave) => {
                if (confirm(`Leave ${leave.dataset.roomName}?`)) SkateChat.leaveGroup(leave.dataset.leave);
            }],
            ['.room-card', async (card) => {
                try {
                    await SkateChat.joinPublicRoom(card.dataset.room);
                    Modal.close('discover-modal');
                    S.chatOpen = true;
                    Actions.switchView('chats');
                    Actions.focusChatInput();
                } catch (err) { SkateUI.toast(err.message, 'error'); }
            }]
        ]);
        $('btn-create-group').onclick = async () => {
            try {
                const name = $('group-name-input').value.trim();
                const listed = S.groupVis === 'public';
                const password = listed ? null : ($('group-password-input').value.trim() || null);
                if (!name) return SkateUI.toast('Give your group a name first', 'error', 2000);
                const { invite, listing } = await SkateChat.createGroup({ name, password, listed });
                if (listing) listing.then(ok => SkateUI.toast(ok ? `${name} is on the public list now.` : `${name} is made, but the public list did not take it. Rename it later to try again.`, ok ? 'success' : 'info', 4500));
                $('group-name-input').value = ''; $('group-password-input').value = '';
                Modal.close('discover-modal');
                S.chatOpen = true;
                Actions.switchView('chats');
                if (invite) copyText(invite.url, invite.hasPassword
                    ? 'Group created and the invite link copied. Friends will also need the password.'
                    : 'Group created and the invite link copied.');
            } catch (e) { SkateUI.toast(e.message, 'error'); }
        };
        $('btn-join-link').onclick = () => {
            const raw = $('join-link-input').value.trim();
            if (!raw) return;
            const hashPart = raw.includes('#') ? raw.slice(raw.indexOf('#') + 1) : raw;
            const inv = SkateChat.parseInviteHash(hashPart);
            if (!inv) return SkateUI.toast('That does not look like a valid invite link', 'error');
            $('join-link-input').value = '';
            Modal.close('discover-modal');
            Actions.showInvite(inv);
        };

        // ---- Invite modal ----
        $('btn-invite-join').onclick = Actions.confirmInvite;
        $('invite-pw-input').onkeypress = e => { if (e.key === 'Enter') Actions.confirmInvite(); };
        $('btn-invite-cancel').onclick = Actions.dismissInvite;
        $('btn-invite-close').onclick = Actions.dismissInvite;
        $('btn-linkwarn-no').onclick = () => answerPost(false);
        $('btn-linkwarn-post').onclick = () => answerPost(true);

        // ---- Share modal ----
        $('btn-share-close').onclick = () => { S.shareCtx = null; Modal.close('share-modal'); };
        $('btn-share-discover').onclick = () => { Modal.close('share-modal'); Modal.open('discover-modal'); };
        delegate($('share-dest-list'), [
            ['.share-dest', (row) => Actions.doShare({ kind: row.dataset.kind, id: row.dataset.id, name: row.dataset.name })]
        ]);

        // ---- Guides ----
        delegate($('guides-list'), [
            ['[data-vote]', (v, e) => { e.stopPropagation(); Actions.toggleGuideVote(v.dataset.vote, v); }],
            ['[data-guide]', (card) => Actions.openGuide(card.dataset.guide)]
        ]);
        delegate($('guide-detail-content'), [
            ['[data-vote]', (v) => Actions.toggleGuideVote(v.dataset.vote, v)],
            ['[data-guide-copy]', (n) => copyText(`${baseUrl()}#guide=${n.dataset.guideCopy}`, 'Guide link copied')],
            ['[data-guide-share]', (n) => {
                const g = SkateGuides.get(n.dataset.guideShare);
                if (g) Actions.shareGuideFromDetail(g);
            }]
        ]);
        delegate($('guide-comments-list'), [
            ['[data-vote]', (v) => Actions.toggleGuideVote(v.dataset.vote, v)],
            ['[data-reply-comment]', (n) => Actions.setGuideReply(n.dataset.replyComment, n.dataset.name)]
        ]);
        $('btn-guide-reply-cancel').onclick = Actions.clearGuideReply;
        $('btn-guide-back').onclick = Actions.closeGuide;
        $('btn-write-guide').onclick = () => { $('guides-home').classList.add('hidden'); $('guide-write').classList.remove('hidden'); };
        $('btn-write-back').onclick = () => { $('guide-write').classList.add('hidden'); $('guides-home').classList.remove('hidden'); };
        $('btn-guide-submit').onclick = Actions.submitGuide;
        $('btn-guide-comment').onclick = Actions.submitGuideComment;
        $('guide-comment-input').onkeypress = e => { if (e.key === 'Enter') Actions.submitGuideComment(); };

        Modal.bindOverlays((id) => {
            if (id === 'invite-modal') { S.pendingInvite = null; Actions.clearHash(); }
            if (id === 'linkwarn-modal') answerPost(false);
        });

        // Keyboard: 1-N switch views, Esc walks back (popover → modal → conversation)
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                if (Popover.isOpen()) return Popover.close();
                if (posting) return answerPost(false);        // (it may stand over the poll maker)
                const modal = Modal.any();
                if (modal) {
                    modal.classList.add('hidden');
                    if (modal.id === 'invite-modal') { S.pendingInvite = null; Actions.clearHash(); }
                    return;
                }
                if (S.chatOpen && $('chats-panel').classList.contains('active')) return Actions.backToList();
                return;
            }
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
            const n = parseInt(e.key);
            const visibleViews = CFG.views.filter(viewVisible);
            if (n >= 1 && n <= visibleViews.length) Actions.switchView(visibleViews[n - 1].id);
        });
    }

    /* ---------- toronto.ca as the ground truth ----------
       The weekly export lags the live system both ways: it keeps sessions
       the City dropped (hidden via isDropped) and lacks sessions the City
       added. The pipeline lists those extras in live-check.json; here they
       become ordinary City rows, borrowing the rink's address from a
       sibling row or rinks.json. */
    let mergedExtraSig = null;
    const normKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    function parseAgeText(t) {
        const s = String(t || '').toLowerCase();
        let m;
        if ((m = s.match(/(\d+)\s*(?:years?)?\s*(?:to|-)\s*(\d+)/))) return { min: +m[1], max: +m[2] };
        if ((m = s.match(/(\d+)\s*(?:years?)?\s*(?:and over|and up|\+)/))) return { min: +m[1], max: null };
        if ((m = s.match(/(\d+)\s*(?:years?)?\s*(?:and under)/))) return { min: null, max: +m[1] };
        return { min: null, max: null };
    }
    function mergeLiveExtras() {
        const extra = SkateAlerts.liveExtra || [];
        const sig = extra.map(x => `${x.LocationID}|${x.date}|${x.start}|${x.title}`).join(';');
        if (sig === mergedExtraSig) return false;
        mergedExtraSig = sig;
        S.programs = S.programs.filter(p => !p.LiveOnly);
        const have = new Set(S.programs.filter(p => !p.Source || p.Source === 'city')
            .map(p => `${p['Location ID']}|${P.dateStr(p).slice(0, 10)}|${P.time(p)}|${normKey(P.activity(p))}`));
        extra.forEach(x => {
            if (!x || !x.date || !x.start) return;
            if (have.has(`${x.LocationID}|${x.date}|${x.start}|${normKey(x.title)}`)) return;
            const sibling = S.programs.find(p => (!p.Source || p.Source === 'city') && String(p['Location ID']) === String(x.LocationID));
            const rink = SkateGeo.rinkByLocation(x.LocationID);
            const age = parseAgeText(x.age);
            S.programs.push({
                _id: `live-${x.LocationID}-${x.date}-${x.start}`,
                'Location ID': x.LocationID,
                'Course Title': x.title, Activity: x.title, Section: 'Skating - Drop-In', Category: 'Skating - Drop-In',
                LocationName: sibling?.LocationName || rink?.name || `Location ${x.LocationID}`,
                LocationType: sibling?.LocationType || 'arena',
                Address: sibling?.Address || rink?.address || '', District: sibling?.District || rink?.district || '',
                PostalCode: sibling?.PostalCode || rink?.postal || '',
                Accessibility: sibling?.Accessibility || '', TTCInfo: sibling?.TTCInfo || '', Intersection: sibling?.Intersection || '',
                'Age Min': age.min, 'Age Max': age.max,
                'Start Time': x.start, 'End Time': x.end || '',
                'Day of Week': parseLocalDate(x.date).toLocaleDateString('en-CA', { weekday: 'long' }),
                'Start Date': x.date, 'End Date': x.date, 'First Date': x.date, 'Last Date': x.date,
                Source: 'city', LiveOnly: true
            });
        });
        return true;
    }

    /* ---------- iPhone: put the page back where it belongs (v3.12.1) ----------
     * The app is a fixed shell: the page itself never scrolls, only the panels in it.
     * iOS Safari leaves the page scrolled all the same in two cases: after the phone is
     * turned sideways and back (its toolbars return and the page stays shifted up), and
     * after the keyboard closes. It can also scroll one of the shell's own boxes to bring
     * a field into view. With nothing to scroll, the reader cannot drag any of it back.
     * So whenever the viewport changes and nobody is typing, the page and the shell's
     * boxes go back to zero. Left alone: a field under the keyboard (there iOS scrolled
     * on purpose) and a page the reader has pinched into (that view is theirs).
     */
    const SHELL_BOXES = ['html', 'body', '.app', '.main-content'];      // these never scroll; the panels inside them do
    function settleViewport() {
        const a = document.activeElement;
        const typing = !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
        const vv = window.visualViewport;
        if (vv && vv.scale > 1.02) return false;                                    // pinched in
        if (typing && vv && vv.height < window.innerHeight - 80) return false;      // the keyboard is up
        let moved = false;
        for (const sel of SHELL_BOXES) {
            const box = document.querySelector(sel);
            if (box && (box.scrollTop || box.scrollLeft)) { box.scrollTop = 0; box.scrollLeft = 0; moved = true; }
        }
        if (window.scrollX || window.scrollY || (vv && (vv.offsetTop > 0.5 || vv.offsetLeft > 0.5))) { window.scrollTo(0, 0); moved = true; }
        return moved;
    }
    /** After the phone is turned: make WebKit lay the page out again against the viewport it has now. */
    function nudgeLayout() {
        if (!window.matchMedia || !matchMedia('(pointer: coarse)').matches) return;
        const de = document.documentElement;
        de.style.height = '100.01%';        // nothing to see: a tenth of a pixel, for one frame
        requestAnimationFrame(() => { de.style.height = ''; settleViewport(); });
    }
    function watchViewport() {
        let timers = [], nudge = 0;
        // iOS reports the new size before it has finished moving its toolbars: look again a few times
        const soon = () => { timers.forEach(clearTimeout); timers = [50, 250, 600, 1200].map(ms => setTimeout(settleViewport, ms)); };
        const turned = () => { soon(); clearTimeout(nudge); nudge = setTimeout(nudgeLayout, 350); };
        window.addEventListener('orientationchange', turned);
        if (window.screen && screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', turned);
        window.addEventListener('resize', soon);
        window.addEventListener('pageshow', soon);
        if (window.visualViewport) window.visualViewport.addEventListener('resize', soon);
        document.addEventListener('focusout', () => setTimeout(settleViewport, 150));   // the keyboard went away
    }

    /* ================= Boot ================= */
    async function init() {
        Render.bootstrap();
        Actions.applyTheme();
        Actions.applyChatText();                 // v3.48
        watchViewport();
        // installed iPhone/iPad copies only: the bar's content starts below iOS 26's
        // status-bar band (see the CSS). A Mac web app also reports standalone, and an
        // iPad reports itself as a Mac, so touch capability is the tie-breaker.
        const touchApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1 && 'ontouchend' in document);
        document.documentElement.classList.toggle('ios-standalone', touchApple && isStandalone());
        bind();

        // Everyone lands on the schedule (the first tab), on every device.
        // Brand-new visitors get ONE lightweight setup screen (sections +
        // rinks, all skippable); existing users are grandfathered past it.
        // Favorites are loaded here, not in the community boot — the ❤️
        // hearts must work even on a schedule-only (no chat/guides) visit.
        SkateFavorites.load();
        const freshInstall = Actions.firstRun();
        Actions.applyVisibility();   // also kicks off bootCommunity() if a section is visible
        initPullToRefresh();
        // v3.38: a notice for right now, if config.js has one. The jay's menu offers it for as long as it applies, and a
        // page left open is looked at again every minute (the hour turns: other words, or none).
        // (bird.js loads after this file: the hook is hung on the bird as soon as there is one)
        (function hang(tries) {
            if (window.SkateBird) SkateBird.news = () => noticeNow();
            else if (tries > 0) setTimeout(() => hang(tries - 1), 250);
        })(40);
        noticeSoon(2600);
        setInterval(() => { if (!noticeArmed) noticeSoon(1500); }, 60000);

        // Rink map + service alerts load in parallel with programs;
        // whichever lands last re-renders so badges/distances appear.
        SkateGeo.load();
        SkateAlerts.load();
        SkateWeather.load();
        SkateGeo.onUpdate(() => {
            tidyMyRinks();
            if (S.programs.length) Actions.applyFilters(true);
            if (S.mapMode) { Render.rinks(); SkateMap.refresh(); }
        });
        SkateAlerts.onUpdate(() => { if (S.programs.length) { mergeLiveExtras(); Actions.applyFilters(true); } });
        SkateLive.onUpdate(() => { if (S.programs.length) Render.programs(); });
        SkateWeather.onUpdate(Render.weather);
        Render.weather();                                   // v3.22: the reading kept from last time shows at once, whatever the request does

        // Map popups pull their content/actions from app-side data
        SkateMap.configure({
            popupHtml: mapPopupHtml,
            userPoint: () => SkateGeo.getUserLocation(),
            rinkFilter: (r) => rinkShown(r), // the pins follow the cities, indoor or outdoor, the distance AND the rink search
            // v3.23: a pin is the colour of its ice, filled when the list would show sessions there, ringed in gold when it is yours
            pinState: (r) => {
                const key = String(r.locationid);
                const flag = rinkAlert(key);                         // v3.27: a small badge on the dot, amber for an alert, red when its sessions are likely cancelled
                return { kind: (r.kinds || []).includes('outdoor') ? 'outdoor' : 'indoor', on: matchShown(key) > 0, mine: (SkateSettings.get('myRinks') || []).includes(key), alert: flag ? flag.level : null };
            },
            radiusKm: mapRadius,             // the ring around your spot
            inset: () => ({ bottom: Sheet.inset() }),   // how much of the map the pulled-up list covers
            onPin: pinTapped
        });

        try {
            const programs = await SkateAPI.getSkatingPrograms();
            S.programs = programs || [];
            mergeLiveExtras();
            Actions.applyFilters();
            SkateLive.load(S.programs);   // live venue spots (TTL-throttled)
            // v3.7: rentals / helmets per rink; never delays the schedule
            SkateAPI.getVenueFacts().then(f => { S.facts = f; if (S.programs.length) Render.programs(); });
            // v3.11: free skates; like the facts, it never delays the schedule
            SkateAPI.getLending().then(l => { setLending(l); if (l && S.programs.length) Render.programs(); }).catch(() => {});
            if (S.pendingProgramFocus) { Actions.focusProgram(S.pendingProgramFocus); S.pendingProgramFocus = null; }
            // Brand-new visitor: the spotlight tour, Skip front and centre.
            if (freshInstall && !SkateSettings.get('tourDone')) setTimeout(() => SkateTour.play(), 700);
        } catch (e) {
            $('program-list').innerHTML = '<li class="loading">Could not load the schedule. Pull to refresh or try again later.</li>';
        }

        // Keep "Starts in Xm / On now · Xm left" honest and let just-ended
        // sessions drop off — re-filter once a minute, preserving the page.
        // Same tick refreshes live venue spots AND service alerts (both
        // self-throttle: spots 5 min, alerts ~5 min) — an open tab is never
        // more than minutes behind the deployed alert snapshot.
        setInterval(() => {
            if (S.programs.length && document.visibilityState !== 'hidden') {
                Actions.applyFilters(true);
                SkateLive.load(S.programs);
                SkateAlerts.load();
                SkateWeather.load();   // 30-min TTL inside
            }
        }, 60000);

        // Resume-from-background (phone unlock, PWA/bookmark reopen, bfcache
        // restore): the Aug 4 incident's second half — a page loaded in the
        // morning silently showed morning alerts all day. On wake: force-pull
        // alerts + spots, recompute status chips; after 24h+ asleep, reload
        // the whole dataset too (the schedule itself may have shifted).
        const bootAt = Date.now();
        let lastFullReload = bootAt;
        const resumeFreshness = () => {
            if (!S.programs.length || document.visibilityState === 'hidden') return;
            SkateAlerts.load(true);           // ≥60s-gapped internally, so tab-flapping is harmless
            SkateLive.load(S.programs);
            Actions.applyFilters(true);       // "Starts in Xm" chips recompute instantly
            if (Date.now() - lastFullReload > 24 * 3600 * 1000) {
                lastFullReload = Date.now();
                Actions.reloadData().catch(() => {});
            }
        };
        document.addEventListener('visibilitychange', resumeFreshness);
        window.addEventListener('pageshow', (e) => { if (e.persisted) resumeFreshness(); });

        // Community stack (chat + guides + relays) boots only when a
        // community section is visible; deep links await it via route paths.
        if (communityWanted()) await Actions.bootCommunity();
        SkateSettings.onChange(() => { Render.programs(); if (chatBooted) Render.chatUI(SkateChat.getState()); else Render.dmBadges(); });
        // v3.32: is a DM waiting while Chats is off? Asked a moment after arriving (the schedule goes first), then every
        // few minutes while the page is in view, and on coming back to it after that long.
        if (CFG.dmPeek) {
            const every = Math.max(1, Number(CFG.dmPeek.everyMin) || 10) * 60000;
            setTimeout(dmPeekRun, 4000);
            setInterval(dmPeekRun, every);
            document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - dmPeekAt > every) dmPeekRun(); });
        }

        Actions.route();
        window.addEventListener('hashchange', Actions.route);
    }

    return { init, S, Render, Actions, officialUrl, officialSite, rinkCity, settleViewport };
})();

SkateApp.init();

// PWA install + offline (no-op where unsupported / file://). v3.52: here, not inline in the page: the page's policy runs no inline script
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
