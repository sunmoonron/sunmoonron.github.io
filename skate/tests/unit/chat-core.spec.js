// v4.0: the chat's core (chat/core: pool.js, seal.js, guard.js, engine.js) as a thing of its own, in plain Node.
// Until v4.0 these four knew the skating app by name; now the page that hosts them says who it is (SealedChat.config,
// for this app: projects/js/chat-host.js). What must hold, and is checked here without a browser:
//   - what the skating app tells the core is, to the letter, what the old files held (labels, mailbox keys, storage
//     keys, relays, rooms): one changed character orphans every sealed box, every group id or everyone's saved chat;
//   - a box sealed by the live seal opens with the frozen v3.56 one and the other way round;
//   - group ids come out as they always did (the hash was borrowed from the saved-sessions module; the engine has its own copy now);
//   - the engine keeps every name of its API, and the host puts its own four back;
//   - the miner is started from inside the app's own folder (all its service worker answers for) and is the core's file;
//   - with no configuration at all the core still loads, under generic names, and takes a host that comes late;
//   - the page's rules hold over chat/core as they do over projects/js: no code made from text, no address the page
//     does not allow (unit/wiring.spec.js reads only projects/js, where the frozen copies still are).
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const nodeCrypto = require('crypto');
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');

const N = new Function(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'assets', 'js', 'nostr.bundle.js'), 'utf8') + '\n; return NostrTools;')();
globalThis.NostrTools = N;
const { seal: S, hostConfig, load, ROOT, CORE } = require('../seal');
// the frozen v3.56 seal, kept for tabs opened before v4.0 (it goes after 2027-01-31, and the checks against it with it)
const FROZEN_PATH = path.join(ROOT, 'skate', 'projects', 'js', 'sealed.js');
const FROZEN = fs.existsSync(FROZEN_PATH) ? require(FROZEN_PATH) : null;

const MAILBOX = 'aa6d5f74f41ae1b62ec9a51c24217cb772b39379550903b1738c6d3fcb66b217';
const BULK = 'b21288ff0751dbe72e4da29b29316e1045d253d25016e1ae71a024d97c4a8ffb';
const hex = (b) => Buffer.from(b).toString('hex');
const sha = (s) => nodeCrypto.createHash('sha256').update(s).digest();
const mac = (key, msg) => nodeCrypto.createHmac('sha256', Buffer.from(key)).update(msg).digest();
const person = () => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk) }; };
const groupKey = (secretHex) => { const sk = N.utils.hexToBytes(secretHex); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const signed = (w) => N.finalizeEvent({ ...w.tpl, tags: [...w.tpl.tags, ['nonce', '1', '8']] }, w.sk);
/** Plain data again: what chat-host.js hands over was made on a stand-in page of its own (../seal.js), with that page's Object and Array. */
const plain = (o) => JSON.parse(JSON.stringify(o));
/** The whole core afresh, as the skating app has it. */
const skatingCore = () => load(['guard.js', 'pool.js', 'seal.js', 'engine.js'], hostConfig());

test.describe('what the skating app tells the core', () => {
    test('is what the old files held: the names, the keys and the addresses that must never change', () => {
        const host = hostConfig(), c = plain(host);
        expect([c.app, c.appName, c.ns]).toEqual(['toronto-skating', 'Toronto Skating', 'skate']);
        expect(c.mailbox).toEqual({ main: MAILBOX, bulk: BULK });
        expect(c.storage).toEqual({ chat: 'skate_chat_v8', legacyChat: 'skate_chat_v7', identity: 'skate_identity_v1', muted: 'skate_muted_v1', migrateLock: 'skate_migrate_lock' });
        expect(c.relays).toEqual({
            all: ['wss://nostr.mom', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://skate-relay.ronishbhatt.com'],
            own: 'wss://skate-relay.ronishbhatt.com', cleanup: ['wss://relay.damus.io']
        });
        expect(c.listing).toEqual({ kind: 30142, tag: 'toronto-skating-group' });
        expect(c.pow).toEqual({ chat: 8, comment: 12, vote: 16, guide: 20 });
        expect(c.reactions).toEqual(['👍', '❤️', '😂', '🔥', '🙏', '⛸️']);
        expect([c.names.person, c.names.group]).toEqual(['Skater', 'Skating Group']);
        expect(c.words.remote).toEqual(['profanity.dev']);
        expect(c.globals).toEqual({ pool: 'SkateNostr', seal: 'SkateSeal', guard: 'SkateMod', engine: 'SkateChat' });
        // the rooms, the name pools and the cut-off date are the ones in the app's config.js
        const page = { window: {} };
        vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'skate', 'projects', 'js', 'config.js'), 'utf8'), page);
        const CFG = page.window.SkateConfig;
        expect(Object.keys(c.rooms)).toEqual(Object.keys(CFG.rooms));
        expect(Object.keys(c.rooms).sort()).toEqual(['figure', 'general', 'leisure', 'newbies', 'shinny']);
        expect(c.rooms.general.passphrase).toBe('toronto-skating-general-public-2025');   // a room's key is made from this
        expect(c.names.adjectives).toEqual(plain(CFG.identity.adjectives));
        expect(c.names.nouns).toEqual(plain(CFG.identity.nouns));
        expect(c.legacyUntil).toBe(CFG.sealed.legacyUntil);
        // what may change while the app runs is asked for each time (a test changes the inbox key under a running app)
        expect(host.inbox()).toBe(CFG.devPubkey);
        expect(['inviteBase', 'siteUrl', 'inbox', 'stickers', 'onOpen', 'onStart', 'state', 'extend', 'lib'].filter(k => typeof host[k] !== 'function')).toEqual([]);
        expect([typeof host.settings.get, typeof host.settings.set, typeof host.ui.toast, typeof host.ui.title, typeof host.backup.extras, typeof host.backup.restore, typeof host.words.list]).toEqual(Array(7).fill('function'));
    });

    test('a card keeps only the fields it is drawn from, as short words; a time only when it is one', () => {
        const c = hostConfig();
        const text = (v, n) => (typeof v === 'string' || typeof v === 'number' ? Array.from(String(v)).slice(0, n).join('') : '');   // the engine's asText
        expect(plain(c.cards.share.clean({
            activity: 'Leisure Skate', location: 'Rink One', date: 'Sat, Oct 24', time: '18:00', endTime: '22:00:00', programId: 'abc', official: 'https://www.toronto.ca/x',
            site: 'toronto.ca', note: 'x'.repeat(500), city: 'Oshawa', paid: 1, price: '12.5', hq: 1, ctx: 'v3.56', extra: 'no', nested: { a: 1 }
        }, text))).toEqual({
            activity: 'Leisure Skate', location: 'Rink One', date: 'Sat, Oct 24', programId: 'abc', official: 'https://www.toronto.ca/x',
            site: 'toronto.ca', note: 'x'.repeat(120), city: 'Oshawa', time: '18:00', endTime: '22:00:00', paid: true, price: 12.5, hq: 1, ctx: 'v3.56'
        });
        // what is not words is dropped: a time that is HTML, an end time that is a number, a price with no "paid", an object for a name
        expect(plain(c.cards.share.clean({ activity: { toString: null }, time: '<img src=x>', endTime: 5, price: 3, location: 'A\u0000B\n' }, text))).toEqual({ location: 'A B' });
        expect(plain(c.cards.guide.clean({ guideId: 'g1', title: 't'.repeat(200), category: 'tips', excerpt: 'e', activity: 'not a guide field' }, text)))
            .toEqual({ guideId: 'g1', title: 't'.repeat(140), category: 'tips', excerpt: 'e' });
        // a plain message carries the dev's two marks and nothing else
        expect(plain(c.cards.chat.clean({ hq: true, ctx: 'c'.repeat(300), activity: 'x', guideId: 'y' }, text))).toEqual({ hq: 1, ctx: 'c'.repeat(200) });
        expect(c.cards.chat.clean({ activity: 'x' }, text)).toBeNull();
        expect([c.cards.share.going, c.cards.share.preview, c.cards.share.notify]).toEqual([true, '📤 shared a program', 'shared a session']);
        expect([!!c.cards.guide.going, c.cards.guide.preview, c.cards.guide.notify]).toEqual([false, '📖 shared a guide', 'shared a guide']);
    });

    test('the miner is started from the app\'s own folder, where its service worker answers, and is the core\'s file', () => {
        // Chrome gives a worker the service worker of the worker's own address, not its page's (seen with a miner started
        // from /chat/core/: neither it nor the NostrTools file inside it reached sw.js). The app's page is /skate/ and
        // sw.js sits in it, so that folder is all it answers for: the miner has to start from inside it, as it did
        // until v4.0, to be kept cache-first like the rest of the chat.
        const page = new URL('https://site.example/skate/');
        const at = new URL(hostConfig().powWorker, page);
        expect([at.pathname, at.search]).toEqual(['/skate/projects/js/chat-miner.js', '?v=1']);
        expect(fs.existsSync(path.join(ROOT, 'skate', 'sw.js')) && at.pathname.startsWith(page.pathname)).toBe(true);
        // the file there loads the core's miner and is nothing else
        const code = fs.readFileSync(path.join(ROOT, at.pathname.slice(1)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '').trim();
        const loads = code.match(/^importScripts\('([^']+)'\);$/);
        expect(loads, code).not.toBeNull();
        const core = new URL(loads[1], at);
        expect(core.pathname).toBe('/chat/core/pow-worker.js');
        expect(fs.existsSync(path.join(CORE, 'pow-worker.js'))).toBe(true);
        // under the ?v= the core itself names it by (guard.js): a new version of the miner changes both, or this app
        // would keep the old one, cache-first
        const own = fs.readFileSync(path.join(CORE, 'guard.js'), 'utf8').match(/new URL\('pow-worker\.js(\?v=\d+)', HERE\)/);
        expect(own).not.toBeNull();
        expect(core.search).toBe(own[1]);
    });
});

test.describe('the seal, configured by its host', () => {
    test('the labels that enter an HMAC are the skating app\'s, to the letter (checked against node:crypto)', () => {
        const key = nodeCrypto.randomBytes(32), sk = N.generateSecretKey();
        // a group's box key
        expect(hex(S.groupWrapKey(new Uint8Array(key)))).toBe(hex(mac(key, 'skate-wrap-key')));
        // the one-time key of a box (the first try is a valid key but for about one in 2^128)
        expect(hex(S.wrapSecret(sk, 'abc|g'))).toBe(hex(mac(sk, 'skate-wrap|abc|g|0')));
        // "is this box mine?": the last 16 bytes of the nonce are an HMAC of the first 16 under 'skate-check'
        const r16 = nodeCrypto.randomBytes(16);
        const nonce = new Uint8Array(Buffer.concat([r16, mac(key, Buffer.concat([Buffer.from('skate-check'), r16])).subarray(0, 16)]));
        expect(S.matches(new Uint8Array(key), nonce)).toBe(true);
        nonce[31] ^= 1;
        expect(S.matches(new Uint8Array(key), nonce)).toBe(false);
        // and a real box carries such a nonce
        const a = person(), b = person();
        const w = S.dm(a.sk, a.pk, b.pk, { type: 'chat', text: 'x' }).wraps[0];
        const n = S.nonceOf(w.tpl.content), ck = N.nip44.getConversationKey(w.sk, b.pk);
        expect(hex(n.subarray(16))).toBe(hex(mac(ck, Buffer.concat([Buffer.from('skate-check'), Buffer.from(n.subarray(0, 16))])).subarray(0, 16)));
    });

    test('the two mailbox keys: the ones the app has always used, and what the default gives for its id', () => {
        expect([S.MAILBOX, S.BULK]).toEqual([MAILBOX, BULK]);
        // a host that names only its id gets keys made from it, the way these two were made
        const derived = load(['seal.js'], { app: 'toronto-skating' }).seal;
        expect([derived.MAILBOX, derived.BULK]).toEqual([MAILBOX, BULK]);
        const other = load(['seal.js'], { app: 'curling-club' }).seal;
        expect(other.MAILBOX).toBe(N.getPublicKey(new Uint8Array(sha('curling-club sealed mailbox v1'))));
        expect(other.BULK).toBe(N.getPublicKey(new Uint8Array(sha('curling-club sealed bulk v1'))));
        expect([other.MAILBOX, other.BULK]).not.toContain(MAILBOX);
        // a host's own keys win; one that is not a key falls back to the made one
        const own = load(['seal.js'], { app: 'curling-club', mailbox: { main: 'c'.repeat(64), bulk: 'not a key' } }).seal;
        expect(own.MAILBOX).toBe('c'.repeat(64));
        expect(own.BULK).toBe(other.BULK);
        // boxes go to them
        const a = person(), b = person();
        expect(other.dm(a.sk, a.pk, b.pk, { type: 'chat', text: 'x' }).wraps[0].tpl.tags[0]).toEqual(['p', other.MAILBOX]);
        expect(S.dm(a.sk, a.pk, b.pk, { type: 'chat', text: 'x' }).wraps[0].tpl.tags[0]).toEqual(['p', MAILBOX]);
    });

    test('a box sealed by the live seal opens with the frozen v3.56 one, and the other way round', () => {
        test.skip(!FROZEN, 'the frozen copy is gone (it was kept until 2027-01-31)');
        // (v4.0: the kinds are the same but for the presence kind, which the live seal no longer names: nothing has read it since v3.48)
        const { PRESENCE, ...kinds } = FROZEN.KIND;
        expect(PRESENCE).toBe(20104);
        expect([S.MAILBOX, S.BULK, S.KIND, S.BUCKETS, S.PART, S.MAX_PARTS, S.SKEW]).toEqual([FROZEN.MAILBOX, FROZEN.BULK, kinds, FROZEN.BUCKETS, FROZEN.PART, FROZEN.MAX_PARTS, FROZEN.SKEW]);
        const a = person(), b = person(), at = 1766000000;
        const open = (X, ev, who) => { const hit = X.trial(ev, [], who.sk); return hit && X.unseal(hit.json, (author) => N.nip44.getConversationKey(who.sk, author)); };

        // a DM: the same message (padding, id), the same one-time keys (so the same labels), the same size, the same mailbox
        for (const payload of [{ type: 'chat', text: 'see you at the rink at seven', fromName: 'A', toName: 'B' }, { type: 'react', to: 'f'.repeat(64), e: '👍', on: 1 }, { type: 'chat', text: '🛼'.repeat(900) }]) {
            const live = S.dm(a.sk, a.pk, b.pk, payload, { at }), old = FROZEN.dm(a.sk, a.pk, b.pk, payload, { at });
            expect(live.rumor).toEqual(old.rumor);
            expect(live.id).toBe(old.id);
            expect(live.wraps.map(w => [w.to, w.tpl.pubkey, w.tpl.kind, w.tpl.tags, w.tpl.content.length])).toEqual(old.wraps.map(w => [w.to, w.tpl.pubkey, w.tpl.kind, w.tpl.tags, w.tpl.content.length]));
            for (const [from, to] of [[live, FROZEN], [old, S]]) {
                const [theirs, mine] = from.wraps.map(signed);
                expect(open(to, theirs, b).c).toEqual(payload);
                expect(open(to, mine, a).c).toEqual(payload);
                expect(open(to, theirs, b).id).toBe(from.id);
                expect(to.trial(theirs, [], a.sk)).toBeNull();
            }
        }
        // a photo part goes to the second mailbox on both
        expect(S.dm(a.sk, a.pk, b.pk, { type: 'attach', id: 'abcdef12', part: 0, of: 1, mime: 'image/jpeg', data: 'AAAA' }, { p: S.BULK, at }).wraps[0].tpl.tags)
            .toEqual(FROZEN.dm(a.sk, a.pk, b.pk, { type: 'attach', id: 'abcdef12', part: 0, of: 1, mime: 'image/jpeg', data: 'AAAA' }, { p: FROZEN.BULK, at }).wraps[0].tpl.tags);

        // a group post: the same box key, found by the other's nonce check, opened by the other
        const gid = 'aaaaaaaaaaaa', k = groupKey(N.utils.bytesToHex(N.generateSecretKey()));
        expect(hex(S.groupWrapKey(k))).toBe(hex(FROZEN.groupWrapKey(k)));
        const post = { type: 'chat', text: 'hi room', from: 'A' };
        const liveG = S.group(a.sk, a.pk, gid, k, post, { at }), oldG = FROZEN.group(a.sk, a.pk, gid, k, post, { at });
        expect(liveG.rumor).toEqual(oldG.rumor);
        expect(liveG.wraps[0].tpl.pubkey).toBe(oldG.wraps[0].tpl.pubkey);
        for (const [from, to] of [[liveG, FROZEN], [oldG, S]]) {
            const ev = signed(from.wraps[0]), keys = [{ gid, wrapKey: to.groupWrapKey(k) }];
            expect(to.matches(keys[0].wrapKey, to.nonceOf(ev.content))).toBe(true);
            const hit = to.trial(ev, keys, b.sk);
            expect(hit && hit.gid).toBe(gid);
            expect(to.unseal(hit.json, () => k).c).toEqual(post);
        }
        // a presence ping (apps from before v3.48 still send them; v4.0: the live seal makes none and reads none, it only
        // knows one by its kind and by whose it is)
        const ping = signed(FROZEN.ping(b.sk, gid, k, { from: 'B', s: 'on' }));
        expect(ping.kind).toBe(S.KIND.PING);
        expect((S.trial(ping, [{ gid, wrapKey: S.groupWrapKey(k) }], null) || {}).gid).toBe(gid);
        expect([typeof S.ping, typeof S.unping]).toEqual(['undefined', 'undefined']);
        // the one-time key of a box, found again to unsend it
        expect(hex(S.wrapSecret(a.sk, `${liveG.id}|g`))).toBe(hex(FROZEN.wrapSecret(a.sk, `${liveG.id}|g`)));
    });

    test('another prefix finds none of this app\'s boxes (the prefix is what must never change), and none at all is "sealed"', () => {
        const a = person(), b = person();
        const other = load(['seal.js'], { ns: 'other', mailbox: { main: MAILBOX, bulk: BULK } }).seal;
        const gid = 'bbbbbbbbbbbb', k = groupKey(N.utils.bytesToHex(N.generateSecretKey()));
        const post = signed(S.group(a.sk, a.pk, gid, k, { type: 'chat', text: 'hi' }).wraps[0]);
        expect(S.trial(post, [{ gid, wrapKey: S.groupWrapKey(k) }], null)).not.toBeNull();
        expect(other.trial(post, [{ gid, wrapKey: other.groupWrapKey(k) }], null)).toBeNull();     // another box key
        expect(other.trial(post, [{ gid, wrapKey: S.groupWrapKey(k) }], null)).toBeNull();         // and another "is it mine" check
        const dm = signed(S.dm(a.sk, a.pk, b.pk, { type: 'chat', text: 'x' }).wraps[0]);
        expect(S.trial(dm, [], b.sk)).not.toBeNull();
        expect(other.trial(dm, [], b.sk)).toBeNull();
        // with no configuration the labels are generic
        const bare = load(['seal.js']).seal, key = nodeCrypto.randomBytes(32);
        expect(hex(bare.groupWrapKey(new Uint8Array(key)))).toBe(hex(mac(key, 'sealed-wrap-key')));
        expect(bare.MAILBOX).toBe(N.getPublicKey(new Uint8Array(sha('sealed-chat sealed mailbox v1'))));
    });
});

test.describe('the engine, configured by its host', () => {
    test('group ids: the engine\'s own copy of the hash gives what the saved-sessions module always gave', () => {
        const { Crypto } = skatingCore().engine;
        // fixed answers, worked out with favorites.js as it stood at v3.56
        const KNOWN = {
            '': 'ab3e7c0bac083bed8b4eccd832c69846',
            'a': '1a80b1b3df2aa039912487e914fe58df',
            'abc': '1cc93dbc89db3082cc41ce57cb734a94',
            'toronto-skating': 'ccf17d106e614b05818bed3b82cc096e',
            ['f'.repeat(64)]: '4a28ed64bb41c21631af5aec4b5e10c2',
            ['0'.repeat(64)]: '2305549e9c403c974d9d54f2523b048f',
            '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff': 'cdb58c7dfe2ef2bc1a09a7806f76821b',
            'Leisure Skate|Alpha Arena|2026-10-24|10:00': 'a4687e603ad30e9ce7896a2d2be7ac87',
            'ünïcödé ⛸️ 🛼': 'f93aa703d2690d040a0e336a167b978c',
            ['x'.repeat(1000)]: '6dbcf252fb786b83539168952c13d1a1'
        };
        for (const [input, out] of Object.entries(KNOWN)) expect(Crypto.hashSync(input), JSON.stringify(input.slice(0, 40))).toBe(out);
        // a main room's id: the first 12 of the hash of sha256(passphrase), as every device has it
        expect(Crypto.deriveGroupId(sha('toronto-skating-general-public-2025').toString('hex'))).toBe('95e63b24b253');
        expect(Crypto.deriveGroupId(sha('toronto-leisure-skate-public-2025').toString('hex'))).toBe('7933a66ae14a');
        // and against the module it was copied from, for a thousand secrets
        const page = { window: {} };
        vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'skate', 'projects', 'js', 'favorites.js'), 'utf8'), page);
        const theirs = page.window.SkateFavorites.hashSync;
        for (let i = 0; i < 1000; i++) {
            const secret = nodeCrypto.randomBytes(i % 7 === 0 ? 16 : 32).toString(i % 5 === 0 ? 'base64' : 'hex');
            expect(Crypto.hashSync(secret)).toBe(theirs(secret));
        }
    });

    test('keeps every name its API had, and the host puts its own four back', () => {
        const NAMES = ['init', 'shutdown', 'setViewOpen', 'booted', 'react', 'unsend', 'editMessage', 'loadOlder', 'REACTIONS', 'nameOf', 'sendGroupImage',
            'inviteCandidates', 'sendInvites', 'getRequests', 'acceptRequest', 'declineRequest', 'block', 'acceptGroupInvite', 'declineGroupInvite', 'fetchListings',
            'joinListed', 'hideListing', 'unlistGroup', 'setDisappearing', 'groupMembers', 'canRemove', 'removeMembers', 'ownerOf', '_echoMoves', 'setGoing', 'sendPoll',
            'vote', 'pin', 'unpin', 'pinOf', 'notifOf', 'setNotif', 'GOING', 'goingSlots', 'msgById', 'ttlOf', 'isRequest', 'exportBundle', 'importBundle', 'createGroup',
            'joinPublicRoom', 'leaveGroup', 'renameGroup', 'parseInviteHash', 'acceptInvite', 'getInviteInfo', 'groupLinks', 'groupOf', 'plainWords', 'wordsToCheck',
            'privateLinks', 'sendMessage', 'shareProgram', 'shareGuide', 'retryMessage', 'discard', 'startDm', 'sendDm', 'sendDmTo', 'sendDmImage', 'importIdentity',
            'resetIdentity', 'closeDm', 'openConversation', 'deleteDmThread', 'clearHistory', 'getConversations', 'getRoster', 'setDisplayName', 'getIdentity',
            'onUpdate', 'getState', 'getConnectionStatus', 'getPublicRooms', 'applyPrivacy', 'Notify', 'Favorites', 'Crypto', 'Mutes', 'sealedState', '_migrate', '_purge'];
        const HOSTS = ['shareProgram', 'shareGuide', 'Notify', 'Favorites'];
        const core = skatingCore(), api = core.engine;
        expect(NAMES.filter(n => !(n in api))).toEqual([]);
        expect(typeof api.shareTo).toBe('function');                    // what the host's two share functions are built on
        expect([typeof api.shareProgram, typeof api.shareGuide, typeof api.Notify.toast, typeof api.Notify.updateTitle, typeof api.Favorites.getId]).toEqual(['function', 'function', 'function', 'function', 'function']);
        expect(plain(api.REACTIONS)).toEqual(['👍', '❤️', '😂', '🔥', '🙏', '⛸️']);
        expect(Object.keys(api.getPublicRooms()).sort()).toEqual(['figure', 'general', 'leisure', 'newbies', 'shinny']);
        expect(api.booted).toBe(false);
        // the others of the core, as the host named them
        expect(plain([core.pool.OWN, core.pool.RELAYS.length, core.pool.CLEANUP])).toEqual(['wss://skate-relay.ronishbhatt.com', 4, ['wss://relay.damus.io']]);
        expect(core.guard.POW).toEqual({ chat: 8, comment: 12, vote: 16, guide: 20 });
        // with no host there is no skating in it: the same API less the host's four, generic reactions, no rooms
        const bare = load(['guard.js', 'pool.js', 'seal.js', 'engine.js']).engine;
        expect(NAMES.filter(n => !(n in bare))).toEqual(HOSTS);
        expect(bare.REACTIONS).not.toContain('⛸️');
        expect(bare.getPublicRooms()).toEqual({});
    });

    test('a session shared with no place named looks only at which group is open: nothing is counted, nothing is shown', async () => {
        // The old engine read its own state for this. A getState() in its place would also count every conversation's
        // unread and set the page's title once more.
        const titles = [], toasts = [];
        const api = load(['guard.js', 'pool.js', 'seal.js', 'engine.js'], hostConfig({ SkateUI: { toast: (m) => toasts.push(m), updateTitle: (n) => titles.push(n) } })).engine;
        expect(api.activeGroupId).toBeNull();
        const session = { Activity: 'Leisure Skate', LocationName: 'Alpha Arena', 'Start Date': '2026-10-24', 'Start Time': '10:00', 'End Time': '11:00' };
        expect(await api.shareProgram(session)).toBe(false);            // no group open: nowhere to share to, and not a word about it
        expect(await api.shareGuide({ guideId: 'g1', title: 'Sharpening' })).toBe(false);   // a guide never had the fallback
        expect([titles, toasts]).toEqual([[], []]);
        // the same answer as getState() gives (which does count, and tells the page's title)
        expect(api.getState().activeGroupId).toBe(api.activeGroupId);
        expect(titles).toEqual([0]);
    });

    test('a group\'s link, in and out, is the same as ever', () => {
        const api = skatingCore().engine;
        const secret = 'ab'.repeat(32), owner = 'cd'.repeat(32);
        expect(api.parseInviteHash(`#i=${secret}.${Buffer.from('Friday skate').toString('base64url')}.${owner}`)).toEqual({ mode: 'open', secret, name: 'Friday skate', owner });
        expect(api.parseInviteHash(`#${secret}`)).toEqual({ mode: 'legacy', raw: secret, name: null });
        expect(api.parseInviteHash('#i=nothex')).toBeNull();
        expect(api.goingSlots({ time: '18:00', endTime: '22:00' }).slots).toEqual([[1080, 1140], [1140, 1200], [1200, 1260], [1260, 1320]]);
    });
});

test.describe('the pool and the guard, configured by their host', () => {
    test('the pool takes its relays from the host; with none named, three public ones, the first as its own', () => {
        const mine = load(['pool.js'], { relays: { all: ['wss://a.example', 'wss://b.example'], own: 'wss://b.example', cleanup: ['wss://old.example', 'not a relay', 5] } }).pool;
        expect([mine.RELAYS, mine.OWN, mine.CLEANUP]).toEqual([['wss://a.example', 'wss://b.example'], 'wss://b.example', ['wss://old.example']]);
        const stray = load(['pool.js'], { relays: { all: ['wss://a.example'], own: 'wss://elsewhere.example' } }).pool;
        expect(stray.OWN).toBe('wss://a.example');                      // its own relay is one of the pool
        const bare = load(['pool.js']).pool;
        expect([bare.RELAYS, bare.OWN, bare.CLEANUP]).toEqual([['wss://nostr.mom', 'wss://nos.lol', 'wss://relay.primal.net'], 'wss://nostr.mom', []]);
        expect(bare.stopped).toBe(false);
    });

    test('the word filter asks only the outside filters its host allows, in the host\'s order; with no host, nobody', async () => {
        const realFetch = globalThis.fetch;
        const calls = [];
        let answers = [], asked = null;
        globalThis.fetch = async (url, init) => {
            calls.push([String(url), init ? init.method : 'GET']);
            asked = init;
            const r = answers.shift();
            if (r === undefined || r instanceof Error) throw r || new Error('unreachable');
            return { ok: true, json: async () => r, text: async () => String(r) };
        };
        try {
            const words = { list: () => ['badword'], remote: ['profanity.dev'] };
            const guard = load(['guard.js'], { words }).guard;
            // the local list is the floor, and never asks anyone
            expect(await guard.check('a b4dw0rd here')).toEqual({ ok: false, reason: 'local' });
            expect(guard.clean('one badword two')).toBe('one ******* two');
            expect(await guard.check('  ')).toEqual({ ok: false, reason: 'empty' });
            expect(await guard.check('private words', { remote: false })).toEqual({ ok: true });
            expect(calls).toEqual([]);
            // the first filter that answers decides
            answers = [{ isProfanity: false }];
            expect(await guard.check('hello there')).toEqual({ ok: true });
            answers = [{ isProfanity: true }];
            expect(await guard.check('hello there')).toEqual({ ok: false, reason: 'profanity.dev' });
            expect(calls).toEqual([['https://vector.profanity.dev', 'POST'], ['https://vector.profanity.dev', 'POST']]);
            // v4.3: it is told the words and nothing else: not the page they were typed on, no cookie, and nobody's name
            expect([asked.referrerPolicy, asked.credentials]).toEqual(['no-referrer', 'omit']);
            answers = [{ isProfanity: false }];
            expect(await guard.check('see you there @Ann Lee, and @ben! mail me at x@y.org', { names: ['Ann Lee', 'Ann', '', null, 'B(en'] })).toEqual({ ok: true });
            expect(JSON.parse(asked.body)).toEqual({ message: 'see you there @someone, and @someone! mail me at x@someone' });
            expect(guard.unnamed('@AnnLee @ann', ['Ann'])).toBe('@someone @someone');
            // it cannot be reached: allowed
            calls.length = 0; answers = [new Error('down')];
            expect(await guard.check('hello there')).toEqual({ ok: true });
            expect(calls.length).toBe(1);
            // a name the guard does not know is nobody (v4.3: PurgoMalum too, which was told the words in its address)
            calls.length = 0; answers = [{ isProfanity: false }];
            const one = load(['guard.js'], { words: { list: () => [], remote: ['constructor', 'purgomalum', 'nobody.example', 'profanity.dev'] } }).guard;
            expect(await one.check('hello there')).toEqual({ ok: true });
            expect(calls).toEqual([['https://vector.profanity.dev', 'POST']]);
            // no host: no list, and nothing typed leaves the device
            calls.length = 0;
            const bare = load(['guard.js']).guard;
            expect(await bare.check('a badword here')).toEqual({ ok: true });
            expect(calls).toEqual([]);
            expect(bare.POW).toEqual({ chat: 8, comment: 12, vote: 16, guide: 20 });
            expect(load(['guard.js'], { pow: { chat: 4, guide: 'lots', vote: 99 } }).guard.POW).toEqual({ chat: 4, comment: 12, vote: 16, guide: 20 });
        } finally { globalThis.fetch = realFetch; }
    });

    test('the miner still does its work where there is no worker (Node), and counts only committed bits', async () => {
        const guard = load(['guard.js'], hostConfig()).guard;
        const sk = N.generateSecretKey();
        const e = await guard.mine({ kind: 1, created_at: 1700000000, tags: [['t', 'x']], content: 'x', pubkey: N.getPublicKey(sk) }, 8);
        expect(e.created_at).toBe(1700000000);
        expect(e.tags[0]).toEqual(['t', 'x']);
        expect(guard.eventPow(e)).toBeGreaterThanOrEqual(8);
        expect(guard.eventPow({ id: '0000ffff', tags: [] })).toBe(16);
        expect(guard.eventPow({ id: '0000ffff', tags: [['nonce', '5', '8']] })).toBe(8);
    });
});

test.describe('no host at all', () => {
    test('the core loads in plain Node with no configuration, under generic names, and takes a host that comes late', () => {
        const script = `
            const before = new Set(Object.getOwnPropertyNames(globalThis));
            for (const f of ['guard.js', 'pool.js', 'seal.js', 'engine.js']) require('./chat/core/' + f);
            const C = globalThis.SealedChat, out = {};
            out.parts = ['guard', 'pool', 'seal', 'engine'].map(k => typeof C[k]);
            out.added = Object.getOwnPropertyNames(globalThis).filter(k => !before.has(k));
            out.relays = C.pool.RELAYS.length; out.own = C.pool.OWN;
            out.pow = C.guard.POW; out.reactions = C.engine.REACTIONS.length; out.rooms = Object.keys(C.engine.getPublicRooms());
            out.booted = C.engine.booted;
            // nothing above needed NostrTools; with it, the default mailbox can be made
            globalThis.NostrTools = new Function(require('fs').readFileSync('assets/js/nostr.bundle.js', 'utf8') + '\\n; return NostrTools;')();
            out.mailbox = C.seal.MAILBOX;
            // a host that comes after the code (a page whose host file was lost on the first try)
            C.configure({ app: 'late-app', ns: 'late', relays: { all: ['wss://a.example', 'wss://b.example'], own: 'wss://b.example' }, pow: { chat: 4 }, reactions: ['👍'],
                rooms: { hall: { name: 'Hall', passphrase: 'late-hall' } }, globals: { pool: 'LatePool', seal: 'LateSeal', guard: 'LateGuard', engine: 'LateChat' },
                extend(api) { api.hello = () => 'hi'; } });
            out.late = { same: [globalThis.LatePool === C.pool, globalThis.LateSeal === C.seal, globalThis.LateGuard === C.guard, globalThis.LateChat === C.engine],
                relays: C.pool.RELAYS, own: C.pool.OWN, pow: C.guard.POW.chat, reactions: C.engine.REACTIONS, rooms: Object.keys(C.engine.getPublicRooms()),
                hello: C.engine.hello(), mailbox: C.seal.MAILBOX };
            console.log(JSON.stringify(out));
        `;
        const out = JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: ROOT, encoding: 'utf8' }));
        expect(out.parts).toEqual(['object', 'object', 'object', 'object']);
        expect(out.added).toEqual(['SealedChat']);                      // one name on the page, and none of the skating app's
        expect([out.relays, out.own]).toEqual([3, 'wss://nostr.mom']);
        expect(out.pow).toEqual({ chat: 8, comment: 12, vote: 16, guide: 20 });
        expect(out.reactions).toBeGreaterThan(3);
        expect([out.rooms, out.booted]).toEqual([[], false]);
        expect(out.mailbox).toBe(N.getPublicKey(new Uint8Array(sha('sealed-chat sealed mailbox v1'))));
        expect(out.late).toEqual({
            same: [true, true, true, true], relays: ['wss://a.example', 'wss://b.example'], own: 'wss://b.example', pow: 4, reactions: ['👍'], rooms: ['hall'],
            hello: 'hi', mailbox: N.getPublicKey(new Uint8Array(sha('late-app sealed mailbox v1')))
        });
    });

    test('a page stood up by another spec in the same process (a global `window`) is where the core looks, and the tests\' helper with it', () => {
        // unit/alerts.spec.js sets global.window to load alerts.js. Whichever spec a worker happens to load first, the
        // core configured for the tests must be the skating app's: run both orders in a process of their own.
        const script = (first) => `
            ${first ? 'global.window = { SkateTime: {} };' : ''}
            globalThis.NostrTools = new Function(require('fs').readFileSync('assets/js/nostr.bundle.js', 'utf8') + '\\n; return NostrTools;')();
            const { seal, load } = require('./skate/tests/seal.js');
            ${first ? '' : 'global.window = { SkateTime: {} };'}
            const fresh = load(['seal.js', 'engine.js'], { app: 'toronto-skating', ns: 'skate' });
            console.log(JSON.stringify([seal.MAILBOX, fresh.seal.MAILBOX, typeof fresh.engine.shareTo, seal === fresh.seal]));
        `;
        for (const first of [true, false]) {
            expect(JSON.parse(execFileSync(process.execPath, ['-e', script(first)], { cwd: ROOT, encoding: 'utf8' })), first ? 'window first' : 'window later').toEqual([MAILBOX, MAILBOX, 'function', false]);
        }
    });

    // The core's files, whatever they are by now: the page's rules (unit/wiring.spec.js) are checked over projects/js
    // only, where this code lived until v4.0, so they are checked over chat/core here.
    const FILES = fs.readdirSync(CORE).filter(f => f.endsWith('.js')).sort();

    test('nothing of the skating app is named in the core outside its comments', () => {
        expect(['engine.js', 'guard.js', 'pool.js', 'pow-worker.js', 'seal.js'].filter(f => !FILES.includes(f))).toEqual([]);
        for (const f of FILES) {
            const code = fs.readFileSync(path.join(CORE, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
            expect(code.match(/skat|toronto|⛸/gi), f).toBeNull();
            // and the lock's rules hold here as in projects/js: no code made from text, no handlers in markup
            expect(code.match(/\beval\(|new Function\(|<[a-z][^>`]*\son[a-z]+=\\?["']|href=\\?["']javascript:/), f).toBeNull();
        }
    });

    test('every address the core names is one the skating page allows, and they are the five it always named', () => {
        // wiring.spec.js holds the page's policy against the addresses in projects/js. The two outside word filters and
        // the public relays are named here now (guard.js, pool.js): the frozen copies in projects/js still satisfy that
        // test, but they are no longer what runs. An address the core starts to name shows up here, and has to be in the
        // page's policy before any page that hosts the core under one can reach it.
        const html = fs.readFileSync(path.join(ROOT, 'skate', 'index.html'), 'utf8');
        const raw = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1];
        const policy = Object.fromEntries(raw.split(';').map(d => d.trim().split(/\s+/)).filter(d => d[0]).map(([k, ...v]) => [k, v]));
        const allowed = new Set([...policy['connect-src'], ...policy['img-src']].filter(x => /^\w+:\/\//.test(x)));
        const named = new Set();
        for (const f of FILES) for (const m of fs.readFileSync(path.join(CORE, f), 'utf8').matchAll(/['"`](https|wss):\/\/([a-z0-9.-]+\.[a-z]+)/g)) named.add(`${m[1]}://${m[2]}`);
        expect([...named].filter(a => !allowed.has(a)).sort(), 'named in chat/core, not allowed by the page (skate/index.html)').toEqual([]);
        // the word filter (guard.js) and the three default relays (pool.js)
        expect([...named].sort()).toEqual(['https://vector.profanity.dev', 'wss://nos.lol', 'wss://nostr.mom', 'wss://relay.primal.net']);
    });
});
