// chat/core/store.js in a real browser: the tables keep what they are given across a reload, answer by range, prune,
// and fall back to memory (same answers, nothing kept) where the browser gives no IndexedDB.
const { test, expect } = require('@playwright/test');

const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>store</title></head><body><script src="/chat/core/store.js"></script></body></html>';

test.describe('the chat\'s table store', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });

    async function open(page, context, { noIdb = false } = {}) {
        await context.route('**/skate/__store__', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: PAGE }));
        if (noIdb) await context.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { get() { throw new Error('refused'); } }); });
        await page.goto('/skate/__store__');
        await page.waitForFunction(() => window.SealedChat && SealedChat.store);
    }

    test('rows are kept across a reload, found by key, listed, counted, asked by range and pruned', async ({ page, context }) => {
        await open(page, context);
        const first = await page.evaluate(async () => {
            const db = await SealedChat.store.open('sealed-chat-test');
            await db.clear('seen'); await db.clear('outbox'); await db.clear('kv');
            await db.put('seen', Array.from({ length: 50 }, (_, i) => ({ id: 'id' + String(i).padStart(3, '0'), ts: 1000 + i })));
            await db.put('outbox', { id: 'box1', ev: { kind: 1059, content: 'x' }, at: 5, tries: 0 });
            await db.put('kv', { k: 'last', v: 42 });
            return { persistent: db.persistent, count: await db.count('seen'), from: (await db.from('seen', 1040)).map(r => r.id), one: await db.get('outbox', 'box1'), none: await db.get('outbox', 'nope') };
        });
        expect(first.persistent).toBe(true);
        expect(first.count).toBe(50);
        expect(first.from).toEqual(['id040', 'id041', 'id042', 'id043', 'id044', 'id045', 'id046', 'id047', 'id048', 'id049']);
        expect(first.one).toEqual({ id: 'box1', ev: { kind: 1059, content: 'x' }, at: 5, tries: 0 });
        expect(first.none).toBe(null);
        await page.reload();
        await page.waitForFunction(() => window.SealedChat && SealedChat.store);
        const second = await page.evaluate(async () => {
            const db = await SealedChat.store.open('sealed-chat-test');
            const before = await db.count('seen');
            const pruned = await db.prune('seen', 1045);
            await db.del('outbox', ['box1']);
            // the same row put twice is one row; a row without its key is passed over
            await db.put('seen', [{ id: 'id049', ts: 2000 }, { ts: 5 }, null]);
            return { before, pruned, after: await db.count('seen'), left: (await db.all('seen')).map(r => [r.id, r.ts]).sort(), outbox: await db.count('outbox'), kv: await db.get('kv', 'last') };
        });
        expect(second.before).toBe(50);
        expect(second.pruned).toBe(45);
        expect(second.after).toBe(5);
        expect(second.left).toEqual([['id045', 1045], ['id046', 1046], ['id047', 1047], ['id048', 1048], ['id049', 2000]]);
        expect(second.outbox).toBe(0);
        expect(second.kv).toEqual({ k: 'last', v: 42 });
    });

    test('with no IndexedDB the same calls work from memory, and say so', async ({ page, context }) => {
        await open(page, context, { noIdb: true });
        const r = await page.evaluate(async () => {
            const db = await SealedChat.store.open('sealed-chat-test-2');
            await db.put('seen', [{ id: 'a', ts: 1 }, { id: 'b', ts: 2 }, { id: 'c', ts: 3 }]);
            const from = (await db.from('seen', 2)).map(x => x.id).sort();
            const pruned = await db.prune('seen', 3);
            return { persistent: db.persistent, from, pruned, count: await db.count('seen'), get: await db.get('seen', 'c'), none: await db.get('seen', 'a') };
        });
        expect(r).toEqual({ persistent: false, from: ['b', 'c'], pruned: 2, count: 1, get: { id: 'c', ts: 3 }, none: null });
    });

    test('a call on a table that does not exist answers its fallback, it does not throw', async ({ page, context }) => {
        await open(page, context);
        const r = await page.evaluate(async () => {
            const db = await SealedChat.store.open('sealed-chat-test-3');
            return [await db.all('nope').catch(() => 'threw'), await db.count('nope').catch(() => 'threw'), await db.put('nope', { id: 1 }).catch(() => 'threw')];
        });
        expect(r).toEqual([[], 0, false]);
    });
});
