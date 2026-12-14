/**
 * API Module - Loads the CI-committed skating data from projects/data/.
 *
 * Data is refreshed by GitHub Actions (weekly full run + the 30-min
 * refresh-listener); the browser just fetches the static JSON. The old
 * Firebase Storage path and the locations/facilities loaders were dead
 * weight (nothing called them; the files were stale in the repo) and
 * were removed in v2.2.
 */

const SkateAPI = {
    // Local static data files (relative to skate/index.html)
    LOCAL_DATA_PATH: 'projects/data',

    // Optional alternate origin for the data JSONs (v3.1). The planned home
    // server (Dell) can serve fresher copies of the same files; the
    // committed same-origin copies stay the fallback (and the offline copy —
    // sw.js never caches cross-origin). Set via SkateConfig.dataBase or
    // SkateAPI.configure({ dataBase: 'https://…/skate-data' }) before boot.
    // Any failure on the remote origin falls back to same-origin, and the
    // remote gets another look every REPROBE_MS (v3.10.1): a session opened
    // during an outage returns to the fresher copies once the server is back.
    _dataBase: (typeof window !== 'undefined' && window.SkateConfig?.dataBase) || null,
    _remoteBroken: false,
    _brokenAt: 0,
    REPROBE_MS: 10 * 60000,

    configure({ dataBase } = {}) {
        if (dataBase !== undefined) this._dataBase = dataBase ? String(dataBase).replace(/\/+$/, '') : null;
        this._remoteBroken = false;
        this._originPromise = null;
    },

    /**
     * URL for a data file (relative path like 'projects/data/alerts.json' or
     * a bare filename), with the caller's cache-bust token. Every data
     * consumer (programs, alerts, rinks, meta, live check) routes through
     * here so a single setting swaps the data source for the whole app.
     */
    dataUrl(file, bust = Math.floor(Date.now() / 600000)) {
        const name = String(file).replace(/^projects\/data\//, '');
        const base = (this._dataBase && !this._remoteBroken) ? this._dataBase : this.LOCAL_DATA_PATH;
        return `${base}/${name}?t=${bust}`;
    },

    /**
     * v3.5: pick the origin with the newer meta.json before the first load.
     * The home server can be off (power cut) or up-but-stale (its pipeline
     * failing), and a static site cannot tell those apart from "fresh"
     * without looking. Both metas are ~1 KB; unreachable remote → local;
     * remote more than an hour behind the committed copy → local.
     */
    _originPromise: null,
    /**
     * One shared check for every loader. v3.10.1: this used to be a flag, so a
     * loader that asked while the check was still running got "already checked"
     * and went straight to a home server that was down (2026-11-12: no alerts,
     * no rinks on a fresh visit while the server was off the network).
     */
    pickOrigin() {
        if (!this._dataBase) return Promise.resolve();
        if (this._remoteBroken) {
            if (Date.now() - this._brokenAt < this.REPROBE_MS) return Promise.resolve();
            this._remoteBroken = false;          // it failed a while ago: look again, it may be back
            this._originPromise = null;
        }
        if (!this._originPromise) this._originPromise = this._probeOrigin();
        return this._originPromise;
    },
    async _probeOrigin() {
        const t = Date.now();
        const stamp = async (base) => {
            try {
                const opts = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? { signal: AbortSignal.timeout(6000) } : {};
                const r = await fetch(`${base}/meta.json?t=${t}`, opts);
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                const j = await r.json();
                return j && j.lastUpdated ? new Date(j.lastUpdated).getTime() : null;
            } catch { return null; }
        };
        const [remote, local] = await Promise.all([stamp(this._dataBase), stamp(this.LOCAL_DATA_PATH)]);
        if (!remote) return this._fallbackLocal('meta.json unreachable');
        if (local && local - remote > 60 * 60000) this._fallbackLocal(`its copy is ${Math.round((local - remote) / 60000)} min behind the committed one`);
    },

    /** Where the home server publishes per-session .ics files (null when using the committed copies). */
    icsBase() {
        return (this._dataBase && !this._remoteBroken) ? this._dataBase.replace(/\/projects\/data$/, '') + '/ics' : null;
    },

    // v3.40: how long the home server gets to deliver one file before the committed copy is read instead. A server
    // that loses its power mid-reply, a tunnel that is flapping, or a proxy on the visitor's side takes the request
    // and then says nothing. With no limit the schedule sat on "Loading…" for as long as the browser cared to wait
    // (seen 2026-12-14: the small files arrived, the big one never did). The committed copy gets no limit: it is
    // the last resort.
    REMOTE_TIMEOUT_MS: 10000,
    _remoteOpts() {
        const remote = !!this._dataBase && !this._remoteBroken;
        return (remote && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? { signal: AbortSignal.timeout(this.REMOTE_TIMEOUT_MS) } : {};
    },

    /** Remote data origin failed → same-origin for the rest of the session. */
    _fallbackLocal(reason) {
        if (this._dataBase && !this._remoteBroken) {
            this._remoteBroken = true;
            this._brokenAt = Date.now();
            console.warn(`[SkateAPI] data origin ${this._dataBase} failed (${reason}) — using committed copies`);
        }
    },

    /**
     * One data JSON for the loaders that run beside the schedule (alerts, live
     * check, rinks, live spots). Waits for the origin choice, and if the home
     * server fails anyway, reads the committed copy in the same call. A loader
     * never has to know which origin answered.
     */
    async fetchJson(file, bust = Math.floor(Date.now() / 600000)) {
        await this.pickOrigin();
        const get = async () => {
            const res = await fetch(this.dataUrl(file, bust), this._remoteOpts());
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
        };
        try {
            return await get();
        } catch (e) {
            if (!this._dataBase || this._remoteBroken) throw e;   // that was the committed copy: a real failure
            this._fallbackLocal(`${String(file).replace(/^.*\//, '')}: ${e.message}`);
            return get();
        }
    },

    // Cached data
    _skatingPrograms: null,
    _metadata: null,

    /**
     * Fetch a JSON data file.
     * Cache-busted in 10-minute buckets: without a query param the
     * browser's HTTP cache (heuristic locally, max-age=600 on GH Pages)
     * can keep serving pre-update data even across reloads. `force`
     * (the 🔄 button) busts with a unique value.
     */
    async fetchData(filename, force = false) {
        const bust = force ? Date.now() : Math.floor(Date.now() / 600000);
        let url = this.dataUrl(filename, bust);
        console.log(`[SkateAPI] Loading: ${url}`);

        // The body is read inside the try: a large file can start arriving (status
        // 200) and then break part-way, and that must fall back like any other failure.
        const read = async (u) => {
            const response = await fetch(u, this._remoteOpts());      // v3.40: the home server gets ten seconds, body included
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.json();
        };
        try {
            return await read(url);
        } catch (e) {
            // remote origin down, CORS-blocked or cut off mid-download → the committed copy, once
            if (this._dataBase && !this._remoteBroken) {
                this._fallbackLocal(e.message);
                url = this.dataUrl(filename, bust);
                try { return await read(url); }
                catch (e2) { throw new Error(`Failed to load ${filename}: ${e2.message}`); }
            }
            throw new Error(`Failed to load ${filename}: ${e.message}`);
        }
    },

    /**
     * Get skating programs — the main method the UI calls.
     */
    async getSkatingPrograms(force = false) {
        if (this._skatingPrograms) {
            console.log(`[SkateAPI] Using memory cache: ${this._skatingPrograms.length} programs`);
            return this._skatingPrograms;
        }

        try {
            if (force) { this._originPromise = null; this._remoteBroken = false; }   // a manual refresh re-checks which origin is fresher
            await this.pickOrigin();
            const data = await this.fetchData('skating-programs.json', force);

            this._metadata = data.metadata;
            // Safety net: one row per visible session, whatever copy this is (home
            // server, GitHub fallback, an older pipeline). Same identity rule as the
            // pipeline's dedupePrograms; copies fold into the first row's Copies.
            this._skatingPrograms = SkateAPI.dedupe(data.programs || []);

            console.log(`[SkateAPI] Loaded ${this._skatingPrograms.length} skating programs`);
            console.log(`[SkateAPI] Data last updated: ${this._metadata?.lastUpdated}`);

            // just the metadata (small) so the stale banner has a date before the first load
            try { localStorage.setItem('skate_meta_v1', JSON.stringify(this._metadata)); } catch { /* private mode */ }

            return this._skatingPrograms;

        } catch (error) {
            console.error('[SkateAPI] Failed to load skating programs:', error);
            throw new Error(
                'Skating data not found. If you are self-hosting, run "node fetch-skate-data.js" first.'
            );
        }
    },

    /**
     * Get metadata about the data
     */
    dedupe(list) {
        const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const seen = new Map(), out = [];
        for (const p of list) {
            const loc = p.ExtLocationKey || (p['Location ID'] != null ? String(p['Location ID']) : `name:${norm(p.LocationName)}`);
            const k = [p.Source || 'city', loc, String(p['Start Date'] || p['Start Date Time'] || '').slice(0, 10), p['Start Time'] || '', p['End Time'] || '',
                norm(p.Activity || p['Course Title']), p['Age Min'] ?? '', p['Age Max'] ?? '', p.Paid ? 1 : 0, p.Price ?? ''].join('|');
            const first = seen.get(k);
            if (first) { first.Copies = Math.max(first.Copies || 1, 1) + 1; continue; }
            seen.set(k, p);
            out.push(p);
        }
        return out;
    },

    /**
     * v3.7: venue facts (skate rentals, admission, helmet rules) the pipeline
     * read and verified from each rink's own website. Small, optional, and
     * never a reason to demote the data origin: a missing file on one origin
     * just means trying the other, then an empty set. Never throws.
     */
    _venueFacts: null,
    async getVenueFacts(force = false) {
        if (this._venueFacts && !force) return this._venueFacts;
        const bust = force ? Date.now() : Math.floor(Date.now() / 600000);
        const tries = [this.dataUrl('venue-facts.json', bust), `${this.LOCAL_DATA_PATH}/venue-facts.json?t=${bust}`];
        for (const url of [...new Set(tries)]) {
            try {
                const r = await fetch(url);
                if (!r.ok) continue;
                const j = await r.json();
                if (j && j.venues) { this._venueFacts = j; return j; }
            } catch { /* next origin */ }
        }
        this._venueFacts = this._venueFacts || { venues: {} };
        return this._venueFacts;
    },

    /**
     * v3.11: lending.json, where skates can be borrowed free (the City's lending
     * van schedule and a few other confirmed options). Same origins and the
     * same patience as the venue facts; a missing file is simply "nothing".
     */
    /** v3.12: the parks the City approved for volunteer-built natural ice (natural-ice.json), or null. Same two origins as lending. */
    _natural: null,
    async getNaturalIce(force = false) {
        if (this._natural && !force) return this._natural;
        const bust = force ? Date.now() : Math.floor(Date.now() / 600000);
        const tries = [this.dataUrl('natural-ice.json', bust), `${this.LOCAL_DATA_PATH}/natural-ice.json?t=${bust}`];
        for (const url of [...new Set(tries)]) {
            try {
                const r = await fetch(url);
                if (!r.ok) continue;
                const j = await r.json();
                if (j && Array.isArray(j.parks)) { this._natural = j; return j; }
            } catch { /* next origin */ }
        }
        return this._natural;
    },

    _lending: null,
    async getLending(force = false) {
        if (this._lending && !force) return this._lending;
        const bust = force ? Date.now() : Math.floor(Date.now() / 600000);
        const tries = [this.dataUrl('lending.json', bust), `${this.LOCAL_DATA_PATH}/lending.json?t=${bust}`];
        for (const url of [...new Set(tries)]) {
            try {
                const r = await fetch(url);
                if (!r.ok) continue;
                const j = await r.json();
                if (j && j.van && Array.isArray(j.van.stops)) { this._lending = j; return j; }
            } catch { /* next origin */ }
        }
        return this._lending;
    },

    getMetadata() {
        if (this._metadata) return this._metadata;
        try { return JSON.parse(localStorage.getItem('skate_meta_v1')); } catch { return null; }
    },

};

// Export for browser
if (typeof window !== 'undefined') {
    window.SkateAPI = SkateAPI;
}
