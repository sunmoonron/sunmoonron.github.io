// The update itself, on one phone: a chat lived in on the version before (the engine exactly as v3.56 shipped it, which
// is what v3.57 and v3.58 ran too: old-stack.js) is opened by the app as it is now, on the same storage. Everything is
// there, and stays there when a tab still running the old version saves over it, and when the app is opened again.
// chat-compat.spec.js is the other half: two people, one on each version, talking.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
const { oldDevice } = require('./old-stack');

const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };

test.describe('the update, on a phone with a chat on it', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(240000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });

    /** All of a chat that a person would miss, the same way from either version: no times, nothing only one of them keeps. */
    const everything = (page) => page.evaluate(() => {
        const st = SkateChat.getState(), out = { me: [st.myPublicKey, st.myName], groups: {}, rooms: [], dms: {}, waiting: [], muted: SkateChat.Mutes.list().map(x => x.pubkey).sort() };
        const line = (m) => [m.localId ? 'not sent' : m.id, m.type, m.deleted ? '(unsent)' : m.text, !!m.mine, !!m.edited, Object.entries(m.reacts || {}).map(([e, pks]) => `${e}${pks.length}`).sort().join(' '),
            m.type === 'image' && !m.deleted ? (m.data && m.data.src ? m.data.src.length : 'no pixels') : '', m.type === 'poll' ? Object.keys(m.votes || {}).length : 0, (m.re || []).length];
        for (const [id, g] of Object.entries(st.privateGroups)) {
            out.groups[id] = { name: g.name, secret: g.secret, locked: !!g.hasPassword, link: SkateChat.getInviteInfo(id).url.split('#')[1], ttl: SkateChat.ttlOf('group', id) || 0, pin: (SkateChat.pinOf('group', id) || {}).to || null,
                notif: SkateChat.notifOf('group', id).mode, people: SkateChat.groupMembers(id).map(m => m.name).sort(), maker: SkateChat.ownerOf(id), says: g.messages.map(line) };
        }
        for (const [id, g] of Object.entries(st.groups)) if (g.isPublic) out.rooms.push([g.name, g.messages.filter(m => !m.system).map(m => m.text).join(' / ')]);
        for (const [pk, t] of Object.entries(st.dmThreads)) if (!SkateChat.isRequest(pk)) out.dms[pk] = { name: t.name, ttl: SkateChat.ttlOf('dm', pk) || 0, says: t.messages.map(line) };
        const req = SkateChat.getRequests();
        out.waiting = [...req.dms.map(d => `message from ${d.name}`), ...req.invites.map(i => `invite to ${i.name}`)].sort();
        out.rooms.sort();
        return out;
    });

    test('everything the old version kept is there after the update: groups with their keys and links, private conversations, photos, reactions, polls, a pin, a timer, who is blocked, what waits in Pending, what did not go out; and an old tab that saves over it afterwards takes nothing away', async ({ browser }) => {
        const w = world();
        const A = person('Ann'), B = person('Ben'), X = person('Xan'), Y = person('Yuri');
        const old = await oldDevice(browser, w, A), ben = await oldDevice(browser, w, B), xan = await oldDevice(browser, w, X);
        contexts.push(old.context, ben.context, xan.context);
        const a = old.page, b = ben.page;
        let clock = new Date(NOW_ISO).getTime();
        const step = async (...pages) => { clock += 2000; for (const p of pages) await p.clock.setFixedTime(new Date(clock)); };
        const say = (p, gid, text) => p.evaluate(([g, t]) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage(t); }, [gid, text]);
        const has = (p, kind, id, text) => async () => p.evaluate(([k, i, t]) => { const s = SkateChat.getState(), c = k === 'dm' ? s.dmThreads[i] : s.groups[i]; return !!c && c.messages.some(m => m.text === t && !m.localId); }, [kind, id, text]);
        const idOf = (p, kind, id, text) => p.evaluate(([k, i, t]) => { const s = SkateChat.getState(), c = k === 'dm' ? s.dmThreads[i] : s.groups[i]; return c.messages.find(m => m.text === t).id; }, [kind, id, text]);
        const photo = (p, call, to) => p.evaluate(async ([fn, id]) => {
            const c = document.createElement('canvas'); c.width = 900; c.height = 600; const x = c.getContext('2d');
            for (let i = 0; i < 900; i += 6) { x.fillStyle = `hsl(${(i * 7) % 360} 70% ${40 + (i % 40)}%)`; x.fillRect(i, 0, 6, 600); }
            return SkateChat[fn](id, c.toDataURL('image/jpeg', 0.6));
        }, [call, to]);

        // ---- a chat lived in, on the old version ----
        const crew = await a.evaluate(async () => (await SkateChat.createGroup({ name: 'Rink crew' })).groupId);
        await step(a, b);
        const locked = await a.evaluate(async () => (await SkateChat.createGroup({ name: 'Locked room', password: 'hunter2!' })).groupId);
        const link = await a.evaluate((g) => SkateChat.getInviteInfo(g).url, crew);
        await b.evaluate((u) => SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash.slice(1))), link);
        await step(a, b);
        expect(await say(a, crew, 'welcome all')).toBe(true);
        await step(a, b);
        expect(await say(b, crew, 'thanks! seven on Sunday?')).toBe(true);
        await expect.poll(has(a, 'group', crew, 'thanks! seven on Sunday?'), { timeout: 20000 }).toBe(true);
        await step(a, b);
        await b.evaluate(([g, id]) => SkateChat.react('group', g, id, '❤️'), [crew, await idOf(b, 'group', crew, 'welcome all')]);
        await a.evaluate(([g, id]) => SkateChat.editMessage('group', g, id, 'welcome, all of you'), [crew, await idOf(a, 'group', crew, 'welcome all')]);
        await step(a, b);
        expect(await photo(b, 'sendGroupImage', crew)).toBe(true);
        await a.evaluate((g) => SkateChat.sendPoll('group', g, 'Which rink?', ['Greenwood', 'Harbourfront']), crew);
        await a.evaluate(([g, id]) => SkateChat.pin('group', g, id, 0), [crew, await idOf(a, 'group', crew, 'thanks! seven on Sunday?')]);
        await a.evaluate((g) => SkateChat.setNotif('group', g, 'all'), crew);
        await expect.poll(() => a.evaluate((g) => SkateChat.getState().groups[g].messages.filter(m => m.type === 'image' && m.data && m.data.src).length, crew), { timeout: 30000 }).toBe(1);
        await expect.poll(() => a.evaluate((g) => SkateChat.getState().groups[g].messages.some(m => Object.keys(m.reacts || {}).length), crew), { timeout: 20000 }).toBe(true);
        // Ben, in private: both ways, a photo, one taken back, a timer of a week from then on
        await step(a, b);
        expect(await b.evaluate((pk) => { SkateChat.startDm(pk); return SkateChat.sendDm('hi Ann'); }, A.pk)).toBe(true);
        await expect.poll(() => a.evaluate((pk) => SkateChat.isRequest(pk), B.pk), { timeout: 20000 }).toBe(true);
        await a.evaluate((pk) => SkateChat.acceptRequest(pk), B.pk);
        for (const t of ['hi Ben', 'wrong number', 'bring your spare guards']) { await step(a, b); expect(await a.evaluate(([pk, x]) => { SkateChat.startDm(pk); return SkateChat.sendDm(x); }, [B.pk, t])).toBe(true); }
        await a.evaluate(([pk, id]) => SkateChat.unsend('dm', pk, id), [B.pk, await idOf(a, 'dm', B.pk, 'wrong number')]);
        await step(a, b);
        expect(await photo(a, 'sendDmImage', B.pk)).toBe(true);
        await step(a, b);
        await a.evaluate((pk) => SkateChat.setDisappearing('dm', pk, 604800), B.pk);
        // General, a room left for good, someone blocked, a stranger and an invite that wait
        const gen = await a.evaluate(() => Object.entries(SkateChat.getState().groups).find(([, g]) => g.name === 'General Chat')[0]);
        await step(a, b);
        expect(await say(a, gen, 'is Greenwood open?')).toBe(true);
        await a.evaluate(() => { const s = SkateChat.getState(); SkateChat.leaveGroup(Object.entries(s.groups).find(([, g]) => g.name === 'Figure Skating')[0]); });
        await a.evaluate((pk) => SkateChat.Mutes.toggle(pk, 'Yuri'), Y.pk);
        await step(a, xan.page);
        expect(await xan.page.evaluate((pk) => { SkateChat.startDm(pk); return SkateChat.sendDm('hello, are you the one with the skates?'); }, A.pk)).toBe(true);
        await expect.poll(() => a.evaluate(() => SkateChat.getRequests().dms.length), { timeout: 20000 }).toBe(1);
        // one that did not go out: the phone was in a lift
        await step(a);
        const up = w.down ? w.down.slice() : [];
        for (const url of await a.evaluate(() => SkateNostr.RELAYS)) { w.down.push(url); w.drop(url); }
        await a.evaluate((g) => { SkateChat.openConversation('group', g); return SkateChat.sendMessage('from the lift'); }, crew);
        await expect.poll(() => a.evaluate((g) => SkateChat.getState().groups[g].messages.some(m => m.localId && m.status === 'failed'), crew), { timeout: 30000 }).toBe(true);
        await a.waitForTimeout(900);                                    // (a save waits half a second)
        const before = await everything(a);
        // (what the fixture is worth: every part of it is really there)
        expect(Object.values(before.groups).map(g => g.name).sort()).toEqual(['Locked room', 'Rink crew']);
        expect(before.groups[crew]).toMatchObject({ maker: A.pk, notif: 'all', people: ['Ben'], locked: false });
        expect(before.groups[crew].pin).toBeTruthy();
        expect(before.groups[crew].says.map(l => l[2])).toEqual(expect.arrayContaining(['welcome, all of you', 'thanks! seven on Sunday?', 'from the lift']));
        expect(before.groups[locked].locked).toBe(true);
        expect(before.dms[B.pk].ttl).toBe(604800);
        expect(before.dms[B.pk].says.map(l => l[2])).toEqual(expect.arrayContaining(['hi Ann', 'hi Ben', '(unsent)', 'bring your spare guards']));
        expect([before.muted, before.waiting, before.rooms.length]).toEqual([[Y.pk], ['message from Xan'], 4]);

        // ---- the update: the same phone, the same storage, with nothing in reach at first ----
        await a.close();
        const p = await old.context.newPage();
        const app = await prepare(p, old.context, { settings: { showChats: true } });
        await w.attach(old.context, 'Ann');                             // (after prepare, which brings relays of its own that say yes to everything)
        clock += 60000;
        await p.clock.setFixedTime(new Date(clock));
        await app.open();
        await p.waitForFunction(() => window.SkateChat && SkateChat.booted, null, { timeout: 25000 });
        expect(await everything(p)).toEqual(before);
        // the relays come back: what did not go out goes, and nothing else changes
        w.down.length = 0; w.down.push(...up);
        const sent = (e) => { const c = JSON.parse(JSON.stringify(e)); c.groups[crew].says = c.groups[crew].says.map(l => (l[2] === 'from the lift' ? ['sent', ...l.slice(1)] : l)); return c; };
        await expect.poll(has(b, 'group', crew, 'from the lift'), { timeout: 60000 }).toBe(true);
        await expect.poll(async () => sent(await everything(p)), { timeout: 30000 }).toEqual(sent(before));

        // ---- a tab still on the old version is opened beside it, says something, and saves over what is stored ----
        const tab = await old.context.newPage();
        await tab.clock.setFixedTime(new Date(clock + 4000));
        await tab.goto('/skate/__old__');
        await tab.waitForFunction(() => window.__ready && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
        expect(sent(await everything(tab))).toEqual(sent(before));     // (the old version reads what the new one saved)
        expect(await say(tab, crew, 'said in the old tab')).toBe(true);
        await tab.waitForTimeout(900);
        await expect.poll(has(p, 'group', crew, 'said in the old tab'), { timeout: 20000 }).toBe(true);
        const withOld = (e) => { const c = sent(e); c.groups[crew].says = c.groups[crew].says.filter(l => l[2] !== 'said in the old tab'); return c; };
        expect(withOld(await everything(p))).toEqual(sent(before));
        await tab.close();

        // ---- and the app opened again: the same, and the keys are kept a second time, apart from the messages ----
        await p.waitForTimeout(900);
        await p.reload();
        await p.waitForFunction(() => window.SkateChat && SkateChat.booted, null, { timeout: 25000 });
        expect(withOld(await everything(p))).toEqual(sent(before));
        const keys = await p.evaluate(() => { const k = JSON.parse(localStorage.getItem('skate_chat_v8_keys')); return { sk: k.identity.sk === JSON.parse(localStorage.getItem('skate_identity_v1')).sk, groups: Object.values(k.groups).map(g => [g.name, g.secret]).sort() }; });
        expect(keys).toEqual({ sk: true, groups: Object.values(before.groups).map(g => [g.name, g.secret]).sort() });
        await p.screenshot({ path: test.info().outputPath('after-the-update.png') });
        await app.noErrors();
        for (const d of [ben, xan]) expect(d.errors).toEqual([]);
    });
});
