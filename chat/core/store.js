/**
 * SealedChat.store: a small table store on IndexedDB, for what must outlive the page but is too much, or changes
 * too often, for the one big saved chat: the boxes still owed to the relay (the outbox) and the list of boxes this
 * device has already looked at (so catching up asks only for what is new).
 *
 * Best effort by design: every call resolves (never rejects). Where IndexedDB is missing or refuses (a private
 * window, a full disk, a browser that blocks it), the same tables live in memory for the session and the chat
 * works as it did before these tables existed.
 *
 *   const db = await SealedChat.store.open('sealed-chat-<app>');
 *   await db.put('seen', [{ id, ts }, ...]);        rows are plain objects; each table has a key field
 *   await db.get('outbox', id)   db.del('outbox', [ids])   db.all('outbox')   db.count('seen')
 *   await db.from('seen', ts)                       rows whose index (seen: ts) is at least ts
 *   await db.prune('seen', ts)                      drop rows whose index is below ts; → how many
 *   db.persistent                                   false when this is the in-memory stand-in
 */
(function (root) {
    'use strict';

    const NS = root.SealedChat = root.SealedChat || {};
    /** table → its key field and, for some, one field that can be asked by range */
    const TABLES = {
        outbox: { key: 'id' },                 // a signed box the own relay has not acknowledged (pool.js owe): { id, ev, at, n, tries, no, l }
        seen: { key: 'id', index: 'ts' },      // a box this device has looked at: { id, ts (its outside time), o: 1 when it opened } (engine.js noteSeen)
        kv: { key: 'k' }                       // small named values: { k, v }
    };
    const VERSION = 1;
    const list = (x) => (Array.isArray(x) ? x : [x]);

    /** The same tables in memory. */
    function memory() {
        const t = {};
        for (const name of Object.keys(TABLES)) t[name] = new Map();
        const key = (name) => TABLES[name].key, idx = (name) => TABLES[name].index;
        return {
            persistent: false,
            async put(name, rows) { for (const r of list(rows)) if (r && r[key(name)] != null) t[name].set(r[key(name)], r); return true; },
            async get(name, k) { return t[name].get(k) || null; },
            async del(name, keys) { for (const k of list(keys)) t[name].delete(k); return true; },
            async all(name) { return [...t[name].values()]; },
            async count(name) { return t[name].size; },
            async from(name, lo) { const f = idx(name); return [...t[name].values()].filter(r => r[f] >= lo); },
            async prune(name, below) { const f = idx(name); let n = 0; for (const [k, r] of t[name]) if (r[f] < below) { t[name].delete(k); n++; } return n; },
            async clear(name) { t[name].clear(); return true; },
            close() {}
        };
    }

    function wrap(db) {
        /** One transaction over one table; resolves what `work` left in `out.v`, or `fallback` on any error. */
        const run = (name, mode, work, fallback) => new Promise((resolve) => {
            let out = { v: fallback }, tx;
            try { tx = db.transaction(name, mode); } catch { resolve(fallback); return; }
            tx.oncomplete = () => resolve(out.v);
            tx.onerror = tx.onabort = () => resolve(fallback);
            try { work(tx.objectStore(name), out); } catch { try { tx.abort(); } catch { /* already over */ } resolve(fallback); }
        });
        const want = (req, out, map = (x) => x) => { req.onsuccess = () => { out.v = map(req.result); }; };
        return {
            persistent: true,
            put: (name, rows) => run(name, 'readwrite', (os, out) => { for (const r of list(rows)) if (r && r[TABLES[name].key] != null) os.put(r); out.v = true; }, false),
            get: (name, k) => run(name, 'readonly', (os, out) => want(os.get(k), out, (x) => x || null), null),
            del: (name, keys) => run(name, 'readwrite', (os, out) => { for (const k of list(keys)) os.delete(k); out.v = true; }, false),
            all: (name) => run(name, 'readonly', (os, out) => want(os.getAll(), out, (x) => x || []), []),
            count: (name) => run(name, 'readonly', (os, out) => want(os.count(), out, (x) => x || 0), 0),
            from: (name, lo) => run(name, 'readonly', (os, out) => want(os.index(TABLES[name].index).getAll(root.IDBKeyRange.lowerBound(lo)), out, (x) => x || []), []),
            prune: (name, below) => run(name, 'readwrite', (os, out) => {
                out.v = 0;
                const req = os.index(TABLES[name].index).openCursor(root.IDBKeyRange.upperBound(below, true));
                req.onsuccess = () => { const c = req.result; if (!c) return; c.delete(); out.v++; c.continue(); };
            }, 0),
            clear: (name) => run(name, 'readwrite', (os, out) => { os.clear(); out.v = true; }, false),
            close() { try { db.close(); } catch { /* closed */ } }
        };
    }

    /** Open (or make) the tables under `name`. Always resolves: the in-memory stand-in when the browser has none to give. */
    function open(name) {
        return new Promise((resolve) => {
            let done = false;
            const finish = (db) => { if (done) { if (db && db.persistent) db.close(); return; } done = true; resolve(db); };
            let idb = null;
            try { idb = root.indexedDB || null; } catch { /* refused outright */ }
            if (!idb) { finish(memory()); return; }
            let req;
            try { req = idb.open(name, VERSION); } catch { finish(memory()); return; }
            req.onupgradeneeded = () => {
                const db = req.result;
                for (const [table, def] of Object.entries(TABLES)) {
                    if (db.objectStoreNames.contains(table)) continue;
                    const os = db.createObjectStore(table, { keyPath: def.key });
                    if (def.index) os.createIndex(def.index, def.index);
                }
            };
            req.onsuccess = () => {
                const db = req.result;
                db.onversionchange = () => { try { db.close(); } catch { /* closing */ } };   // another tab is upgrading: let it
                finish(wrap(db));
            };
            req.onerror = () => finish(memory());
            req.onblocked = () => finish(memory());
            setTimeout(() => finish(memory()), 4000);         // a browser that never answers must not hold the chat up
        });
    }

    const api = { open, memory, TABLES };
    NS.store = api;
    if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
