// v3.56, on the relay world (relay-world.js): the edges of making, changing and taking things back. Someone who leaves
// and comes back is back (their history with them, on their own phone and in what the others read); words that were
// refused are still there; a quick second tap is not undone by the first one failing late; what could not be unsent does
// not look unsent; a message that never went out can be deleted; half-written words stay in their own conversation.
const { test, expect, prepare, NOW_ISO } = require('./fixtures');
const { world, N } = require('./relay-world');
globalThis.NostrTools = N;
const S = require('./seal').seal;   // chat/core/seal.js, configured as the app configures it

const hex = (b) => Buffer.from(b).toString('hex');
const person = (name) => { const sk = N.generateSecretKey(); return { sk, pk: N.getPublicKey(sk), name }; };
const inject = (w, pack) => { const x = pack.wraps[0]; w.inject(N.finalizeEvent({ ...x.tpl, tags: [...x.tpl.tags, ['nonce', '1', '8']] }, x.sk)); };
const groupKey = (h) => { const sk = N.utils.hexToBytes(h); return N.nip44.getConversationKey(sk, N.getPublicKey(sk)); };
const NOW = new Date(NOW_ISO).getTime();

test.describe('chat v3.56: the edges', () => {
    test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-light', 'runs once'); });
    test.setTimeout(120000);
    const contexts = [];
    test.afterEach(async () => { while (contexts.length) await contexts.pop().close().catch(() => {}); });
    async function device(browser, w, who) {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage();
        const app = await prepare(page, context, { settings: { showChats: true } });
        await w.attach(context, who.name);
        await context.addInitScript((id) => { if (!localStorage.getItem('skate_identity_v1')) localStorage.setItem('skate_identity_v1', id); }, JSON.stringify({ sk: hex(who.sk), pk: who.pk, name: who.name }));
        await app.open();
        await page.waitForFunction(() => window.SkateChat && SkateChat.booted && SkateNostr.isOpen(SkateNostr.OWN), null, { timeout: 25000 });
        const gen = await page.evaluate(() => Object.values(SkateChat.getState().publicRooms).find(r => r.roomKey === 'general').id);
        const d = { context, page, app, gen };
        d.open = async (k, i) => { await app.view('chats'); await page.evaluate(([a, b]) => SkateApp.Actions.openConversation(a, b), [k, i]); await expect(page.locator('#chats-convo-mode')).toBeVisible(); };
        d.msgs = (i) => page.evaluate((x) => ((SkateChat.getState().groups[x] || SkateChat.getState().dmThreads[x])?.messages || []), i);
        d.box = page.locator('#chat-input');
        d.idOf = async (i, text) => { let id; await expect.poll(async () => { id = (await d.msgs(i)).find(m => m.text === text)?.id; return id; }, { timeout: 15000 }).toMatch(/^[0-9a-f]{64}$/); return id; };
        return d;
    }
    /** The frozen clocks of all the phones, moved on together (each thing done then has a time of its own). */
    const clock = (...ds) => { let t = 0; return async (s = 1) => { t += s * 1000; for (const d of ds) await d.page.clock.setFixedTime(new Date(NOW + t)); }; };
    const noAnswer = (d, on) => d.page.evaluate((x) => { if (x) { window.__pub = SkateNostr.publish; SkateNostr.publish = async () => false; } else SkateNostr.publish = window.__pub; }, on);
    const row = (d, text) => d.page.locator('#chat-messages .chat-msg', { hasText: text });

    test('leave a group and come back: everything is there again, your own words too, at once; the others read that you are back, not "joined · left"; General the same', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A), b = await device(browser, w, B), tick = clock(a, b);
        const g = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: 'Crew' }); return { gid: r.groupId, url: r.invite.url }; });
        for (const t of ['one', 'two']) { await tick(); await a.page.evaluate((x) => SkateChat.sendMessage(x), t); }
        const join = () => b.page.evaluate((u) => SkateChat.acceptInvite(SkateChat.parseInviteHash(new URL(u).hash)), g.url);
        const leave = (i) => b.page.evaluate((x) => SkateChat.leaveGroup(x), i);
        const texts = async (d, i) => (await d.msgs(i)).map(m => m.text);
        const heard = (text, n) => expect.poll(async () => (await texts(a, g.gid)).filter(t => t === text).length, { timeout: 15000 }).toBe(n);
        // the maker's own line, on the maker's own phone, without a restart
        await a.open('group', g.gid);
        await expect(a.page.locator('.chat-msg.system', { hasText: 'You created the group' })).toHaveCount(1, { timeout: 15000 });

        await tick(); await join(); await heard('Ben joined the group', 1);
        await b.open('group', g.gid);
        await expect(b.page.locator('.chat-msg.system', { hasText: 'You joined the group' })).toHaveCount(1, { timeout: 15000 });
        await expect.poll(() => texts(b, g.gid), { timeout: 15000 }).toEqual(expect.arrayContaining(['one', 'two']));
        await tick(); await b.page.evaluate(() => SkateChat.sendMessage('from Ben'));
        await heard('from Ben', 1);
        await tick(); await leave(g.gid); await heard('Ben left the group', 1);
        await tick(); await join(); await heard('Ben joined the group', 2);

        // Ben has it all back, in order, without a restart, and it rings and counts as nothing new
        await expect.poll(() => texts(b, g.gid), { timeout: 15000 }).toEqual(['Ann created the group', 'one', 'two', 'Ben joined the group', 'from Ben', 'Ben left the group', 'Ben joined the group']);
        expect(await b.page.evaluate((i) => SkateChat.getState().perGroupUnread[i], g.gid)).toBe(0);
        // Ann reads where he stands now, and he is a member
        const line = a.page.locator('#chat-messages .chat-msg.system').last();
        await expect(line).toHaveText('Ben left and came back');
        await expect(line).toHaveAttribute('title', 'Ben left the group\nBen joined the group');
        expect(await a.page.evaluate((i) => SkateChat.groupMembers(i).map(m => m.name), g.gid)).toEqual(['Ben']);
        // in and out again in one go: said as that, and he is not one any more
        await tick(); await a.page.evaluate(() => SkateChat.sendMessage('three'));
        await heard('three', 1);
        await tick(); await leave(g.gid); await heard('Ben left the group', 2);
        await tick(); await join(); await heard('Ben joined the group', 3);
        await tick(); await leave(g.gid); await heard('Ben left the group', 3);
        await expect(line).toHaveText('Ben left');
        expect(await a.page.evaluate((i) => SkateChat.groupMembers(i).length, g.gid)).toBe(0);

        // a main room is the same
        await tick(); await b.open('group', b.gen); await b.page.evaluate(() => SkateChat.sendMessage('hello all'));
        await b.idOf(b.gen, 'hello all');
        await leave(b.gen);
        await b.page.evaluate(() => SkateChat.joinPublicRoom('general'));
        await expect.poll(() => texts(b, b.gen), { timeout: 15000 }).toContain('hello all');
        await a.app.noErrors(); await b.app.noErrors();
    });

    test('joins and leaves in a row, several people: each one said once, by where they stand at the end', async ({ browser }) => {
        const a = await device(browser, world(), person('Ann'));
        const said = (lines) => a.page.evaluate((ls) => { const d = document.createElement('div'); d.innerHTML = SkateApp.Render.joinRun(ls.map(([who, what, mine], i) => ({ id: 'x' + i, system: true, mine: !!mine, fromPubkey: who.repeat(8), text: `${who} ${what} the group` }))); return d.textContent.trim(); }, lines);
        expect(await said([['Cal', 'joined'], ['Cal', 'left'], ['Cal', 'joined']])).toBe('Cal joined');
        expect(await said([['Cal', 'joined'], ['Cal', 'left']])).toBe('Cal joined and left');
        expect(await said([['Cal', 'left'], ['Cal', 'joined']])).toBe('Cal left and came back');
        expect(await said([['Cal', 'joined'], ['Dee', 'joined'], ['Eve', 'left'], ['Cal', 'left'], ['Fay', 'joined']])).toBe('Dee and Fay joined · Cal joined and left · Eve left');
        expect(await said([['Ann', 'joined', true], ['Dee', 'joined']])).toBe('You and Dee joined');
    });

    test('refused words come back to the box, with the reply they were; an edit too; another conversation never gets them', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        await a.context.route('https://vector.profanity.dev/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ isProfanity: /rude/.test(r.request().postData() || '') }) }));
        await a.open('group', a.gen);
        await a.box.fill('fine words'); await a.box.press('Enter');
        const id = await a.idOf(a.gen, 'fine words');
        await row(a, 'fine words').locator('.bubble').click();
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Reply' }).click();
        await a.box.fill('something rude I typed for a while'); await a.box.press('Enter');
        await expect(a.box).toHaveValue('something rude I typed for a while');
        await expect(a.page.locator('#chat-reply-bar')).toBeVisible();          // still an answer
        await a.box.fill('something nice instead'); await a.box.press('Enter');
        await a.idOf(a.gen, 'something nice instead');
        await expect(a.box).toHaveValue('');
        expect((await a.msgs(a.gen)).find(m => m.text === 'something nice instead').re).toEqual([id]);
        // an edit: still editing, the new words in the box; ✕ gives back what was being typed before it
        await a.box.fill('half a thought');
        const edit = () => a.page.evaluate(([i, m]) => SkateApp.Actions.startEdit(SkateChat.getState().groups[i].messages.find(x => x.id === m), 'group', i), [a.gen, id]);
        await edit();
        await a.page.waitForTimeout(150);                       // (the caret is put at the end a moment after)
        await a.box.fill('rude new words'); await a.box.press('Enter');
        await expect(a.box).toHaveValue('rude new words');
        await expect(a.page.locator('#chat-reply-label')).toContainText('Editing');
        expect((await a.msgs(a.gen)).find(m => m.id === id).text).toBe('fine words');
        await a.page.click('#btn-reply-cancel');
        await expect(a.box).toHaveValue('half a thought');

        // half a thought is for General: a DM opens with an empty box, and each keeps its own
        await a.page.evaluate((pk) => SkateChat.startDm(pk, 'Ben'), B.pk);
        await a.open('dm', B.pk);
        await expect(a.box).toHaveValue('');
        await a.box.fill('just between us');
        await a.open('group', a.gen);
        await expect(a.box).toHaveValue('half a thought');
        await a.open('dm', B.pk);
        await expect(a.box).toHaveValue('just between us');
        await a.box.press('Enter');
        await a.idOf(B.pk, 'just between us');
        await a.open('group', a.gen); await a.open('dm', B.pk);
        await expect(a.box).toHaveValue('');
        await a.app.noErrors();
    });

    test('quick taps: one that fails late takes back only itself (a reaction, a vote, going, a pin); a vote taken back stays taken back whatever is read later', async ({ browser }) => {
        const w = world(), A = person('Ann'), B = person('Ben');
        const a = await device(browser, w, A);
        const g = await a.page.evaluate(async () => {
            const r = await SkateChat.createGroup({ name: 'Crew' });
            await SkateChat.sendMessage('hello'); await SkateChat.sendPoll('group', r.groupId, 'Which rink?', ['One', 'Two']);
            await SkateChat.shareProgram({ Activity: 'Leisure Skate', LocationName: 'Test Square', 'Start Date Time': '2026-10-25T10:00:00', 'Start Time': '10:00', 'End Time': '22:00' }, { kind: 'group', id: r.groupId, name: 'Crew' });
            return { gid: r.groupId, secret: SkateChat.getState().groups[r.groupId].secret };
        });
        const ids = await a.page.evaluate((i) => { const l = SkateChat.getState().groups[i].messages, of = (f) => l.find(f).id; return { msg: of(m => m.text === 'hello'), poll: of(m => m.type === 'poll'), share: of(m => m.type === 'share') }; }, g.gid);
        // the first of three taps is answered last, with a no
        const taps = (fn) => a.page.evaluate(async ([src, gid, id]) => {
            const tap = new Function('gid', 'id', 'n', `return (${src})(gid, id, n)`), real = SkateNostr.publish; let n = 0;
            SkateNostr.publish = (ev) => (++n === 1 ? new Promise(r => setTimeout(() => r(false), 900)) : real(ev));
            const all = [];
            for (let i = 1; i <= 3; i++) { all.push(tap(gid, id, i)); await new Promise(r => setTimeout(r, 120)); }
            const said = await Promise.all(all); SkateNostr.publish = real; return said;
        }, [fn.toString(), g.gid, fn.target]);
        const run = async (target, fn) => { fn.target = target; expect(await taps(fn)).toEqual([false, true, true]); return (await a.msgs(g.gid)).find(m => m.id === target); };
        expect((await run(ids.msg, (gid, id) => SkateChat.react('group', gid, id, '🔥'))).reacts?.['🔥']).toEqual([A.pk]);                        // on, off, on
        expect((await run(ids.poll, (gid, id, n) => SkateChat.vote('group', gid, id, n === 2 ? [] : [1]))).votes[A.pk].picks).toEqual([1]);      // two, none, two
        expect((await run(ids.share, (gid, id, n) => SkateChat.setGoing('group', gid, id, n !== 2))).reacts.__going).toEqual([A.pk]);
        await run(ids.msg, (gid, id, n) => (n === 2 ? SkateChat.unpin('group', gid) : SkateChat.pin('group', gid, id)));
        expect(await a.page.evaluate((i) => SkateChat.pinOf('group', i)?.to, g.gid)).toBe(ids.msg);

        // Ben votes, takes it back, and the older vote is read again after that (history comes in any order)
        const ben = (picks, at) => inject(w, S.group(B.sk, B.pk, g.gid, groupKey(g.secret), { type: 'react', e: 'vote', vote: 1, to: ids.poll, picks, from: 'Ben' }, { at: Math.floor(NOW / 1000) + at }));
        const picks = async () => (await a.msgs(g.gid)).find(m => m.id === ids.poll).votes[B.pk]?.picks;
        ben([0], 10); await expect.poll(picks, { timeout: 15000 }).toEqual([0]);
        ben([], 30); await expect.poll(picks, { timeout: 15000 }).toEqual([]);
        ben([0], 20);
        inject(w, S.group(B.sk, B.pk, g.gid, groupKey(g.secret), { type: 'chat', text: 'after it', from: 'Ben' }, { at: Math.floor(NOW / 1000) + 40 }));
        await expect.poll(async () => (await a.msgs(g.gid)).some(m => m.text === 'after it'), { timeout: 15000 }).toBe(true);
        expect(await picks()).toEqual([]);
        await a.open('group', g.gid);
        await expect(a.page.locator('.poll-foot')).toHaveText('1 vote · pick one');       // Ann's; a vote taken back is no voter
        await a.app.noErrors();
    });

    test('no relay answers: an unsend is not shown as done, it says so and can be tried again; a message that did not go out can be deleted, one that did after all, or is being tried again that moment, is unsent for everyone; a sticker has no Edit', async ({ browser }) => {
        const w = world(), a = await device(browser, w, person('Ann'));
        await a.open('group', a.gen);
        await a.page.evaluate(() => SkateChat.sendMessage('take this back'));
        const id = await a.idOf(a.gen, 'take this back');
        await noAnswer(a, true);
        expect(await a.page.evaluate(([i, m]) => SkateChat.unsend('group', i, m), [a.gen, id])).toBe(false);
        await expect(a.page.locator('.toast', { hasText: 'the others still see it' })).toBeVisible();
        await expect(row(a, 'take this back')).toBeVisible();
        // what never went out: Delete in its menu
        await a.page.evaluate(() => SkateChat.sendMessage('never left'));
        await row(a, 'never left').locator('.bubble').click();
        await expect(a.page.locator('#sc-popover .popover-item', { hasText: 'Retry send' })).toBeVisible();
        await a.page.locator('#sc-popover .popover-item', { hasText: 'Delete' }).click();
        await expect(row(a, 'never left')).toHaveCount(0);
        await noAnswer(a, false);
        expect(await a.page.evaluate(([i, m]) => SkateChat.unsend('group', i, m), [a.gen, id])).toBe(true);
        await expect(row(a, 'take this back')).toHaveCount(0);
        // taken by the relay, which never said so: deleting it finds it there, and takes it back from everyone
        w.silent = true;
        expect(await a.page.evaluate(() => SkateChat.sendMessage('it did leave'))).toBe(false);
        w.silent = false;
        const local = (await a.msgs(a.gen)).find(m => m.text === 'it did leave').localId;
        expect(await a.page.evaluate(([i, l]) => SkateChat.discard('group', i, l), [a.gen, local])).toBe(true);
        expect((await a.msgs(a.gen)).some(m => m.text === 'it did leave' || m.localId)).toBe(false);
        expect((await a.msgs(a.gen)).filter(m => m.deleted).length).toBe(2);            // this one and the first: "Message unsent"
        // and one the app is sending again by itself at that very moment
        await noAnswer(a, true);
        await a.page.evaluate(() => SkateChat.sendMessage('going again'));
        await noAnswer(a, false);
        const again = (await a.msgs(a.gen)).find(m => m.text === 'going again').localId;
        await a.page.evaluate(([i, l]) => { SkateChat.retryMessage('group', i, l); return SkateChat.discard('group', i, l); }, [a.gen, again]);
        expect((await a.msgs(a.gen)).some(m => m.text === 'going again' || m.localId)).toBe(false);
        expect((await a.msgs(a.gen)).filter(m => m.deleted).length).toBe(3);
        // a sticker is a picture: editing its words would change nothing anyone sees
        await a.page.evaluate(() => SkateChat.sendMessage('[LOL]', null, { sticker: 'lol' }));
        const st = a.page.locator('.sticker-msg').last();
        await expect(st).toHaveAttribute('data-mid', /^[0-9a-f]{64}$/, { timeout: 15000 });
        await st.locator('.bubble').click();
        await expect(a.page.locator('#sc-popover .popover-item', { hasText: 'Unsend' })).toBeVisible();
        await expect(a.page.locator('#sc-popover .popover-item', { hasText: 'Edit' })).toHaveCount(0);
        await a.app.noErrors();
    });

    test('the old link of a group that has moved, opened by someone who moved with it, leads to where it is now', async ({ browser }) => {
        const w = world(), a = await device(browser, w, person('Ann')), X = person('Xan');
        const r = await a.page.evaluate(async (pk) => {
            const g = await SkateChat.createGroup({ name: 'Crew' }), old = SkateChat.parseInviteHash(new URL(g.invite.url).hash);
            SkateChat.getState().groups[g.groupId].roster[pk] = { name: 'Xan', last: Date.now() };
            await SkateChat.removeMembers(g.groupId, [pk]);
            const now = Object.keys(SkateChat.getState().privateGroups), back = await SkateChat.acceptInvite(old);
            return { was: g.groupId, now, back: back.groupId, after: Object.keys(SkateChat.getState().privateGroups) };
        }, X.pk);
        expect(r.now).toHaveLength(1);
        expect(r.now[0]).not.toBe(r.was);
        expect(r.back).toBe(r.now[0]);
        expect(r.after).toEqual(r.now);
    });

    test('a group: spaces are no name; a new name that did not go out is taken back; its link, opened when you are in it, opens it', async ({ browser }) => {
        const w = world(), a = await device(browser, w, person('Ann'));
        const g = await a.page.evaluate(async () => { const r = await SkateChat.createGroup({ name: '   ' }); return { gid: r.groupId, url: r.invite.url }; });
        const name = () => a.page.evaluate((i) => SkateChat.getState().groups[i].name, g.gid);
        expect(await name()).toBe('Skating Group');
        await noAnswer(a, true);
        expect(await a.page.evaluate((i) => SkateChat.renameGroup(i, 'Night Crew'), g.gid)).toBe(false);
        expect(await name()).toBe('Skating Group');
        await expect(a.page.locator('.toast', { hasText: 'Could not rename it' })).toBeVisible();
        await noAnswer(a, false);
        expect(await a.page.evaluate((i) => SkateChat.renameGroup(i, 'Night Crew'), g.gid)).toBe(true);
        expect(await name()).toBe('Night Crew');
        await a.open('group', a.gen);
        await a.page.evaluate((h) => { location.hash = h; }, new URL(g.url).hash);
        await expect(a.page.locator('#chat-title')).toContainText('Night Crew', { timeout: 15000 });
        await expect(a.page.locator('#invite-modal')).toBeHidden();
        expect(await a.page.evaluate(() => location.hash)).toBe('');
        await a.app.noErrors();
    });
});
