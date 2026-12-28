// chat/ui/kit.js in a bare page, with the chat's own sheet and nothing else (chat/ui/chat.css: no rule of any host):
// menus (hung from what was tapped on a computer, a sheet from the bottom on a phone; their rows in blocks, their head
// the caller's own where it gives one), the keyboard inside them, the question sheet, the question with a field, Undo
// notices (and where they stand), the photo viewer (closer, further, moved about, saved), faces and icons, and Escape
// closing one thing at a time.
const { test, expect } = require('@playwright/test');

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>kit</title>
<link rel="stylesheet" href="/chat/ui/chat.css">
<style>body{margin:0} #chat{position:relative;height:300px}</style>
</head><body><button id="opener">open</button><input id="field"><div id="chat" class="sc-root"></div><script src="/chat/ui/kit.js"></script></body></html>`;

test.describe('the chat\'s own menus, sheets and notices', () => {
    async function open(page, context) {
        await context.route('**/skate/__kit__', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: PAGE }));
        await page.goto('/skate/__kit__');
        await page.waitForFunction(() => window.SealedChat && SealedChat.kit);
    }
    const menu = (page, opts = {}) => page.evaluate((o) => {
        const K = SealedChat.kit; window.__picked = [];
        K.Popover.open(document.getElementById('opener'), [
            { reactions: ['👍', '❤️'], active: ['❤️'], onPick: (e) => window.__picked.push(e) },
            { heading: 'This message' },
            { label: 'Reply', onClick: () => window.__picked.push('reply') },
            { label: 'Copy', onClick: () => window.__picked.push('copy') },
            { label: 'Unsend', danger: true, onClick: () => window.__picked.push('unsend') }
        ], 'Ann\'s message', o);
    }, opts);

    test('a menu: its rows, its title, a pick closes it and runs once; a tap elsewhere and Escape close it', async ({ page, context }, info) => {
        await open(page, context);
        const phone = /phone/.test(info.project.name);
        await menu(page);
        const pop = page.locator('#sc-popover');
        await expect(pop).toBeVisible();
        await expect(pop.locator('.popover-title')).toHaveText('Ann\'s message');
        await expect(pop.locator('.popover-item')).toHaveText(['Reply', 'Copy', 'Unsend']);
        await expect(pop.locator('.popover-item.danger')).toHaveText('Unsend');
        await expect(pop.locator('.react-pick')).toHaveCount(2);
        await expect(pop.locator('.react-pick.active')).toHaveAttribute('aria-pressed', 'true');
        // a phone gets a sheet from the bottom with the page dimmed behind it; a computer a menu hung from the button
        expect(await pop.evaluate(p => p.classList.contains('as-sheet'))).toBe(phone);
        await expect(page.locator('#sc-backdrop')).toHaveCount(phone ? 1 : 0);
        await pop.locator('.popover-item', { hasText: 'Copy' }).click();
        await expect(pop).toBeHidden();
        expect(await page.evaluate(() => window.__picked)).toEqual(['copy']);
        await menu(page);
        await pop.locator('.react-pick').first().click();
        expect(await page.evaluate(() => window.__picked)).toEqual(['👍']);
        await menu(page);
        if (phone) await page.locator('#sc-backdrop').click({ position: { x: 20, y: 20 } }); else await page.mouse.click(600, 500);
        await expect(pop).toBeHidden();
        await menu(page);
        expect(await page.evaluate(() => SealedChat.kit.handleEscape())).toBe(true);
        await expect(pop).toBeHidden();
        expect(await page.evaluate(() => SealedChat.kit.handleEscape())).toBe(false);
        expect(await page.evaluate(() => window.__picked)).toEqual([]);
    });

    test('with the keyboard: the menu takes the focus when opened from a focused button, arrows move through its rows, and closing gives the focus back', async ({ page, context }, info) => {
        test.skip(/phone/.test(info.project.name), 'a keyboard');
        await open(page, context);
        await page.keyboard.press('Tab');
        await expect(page.locator('#opener')).toBeFocused();
        await menu(page);
        const pop = page.locator('#sc-popover');
        await expect(pop.locator('.react-pick').first()).toBeFocused();
        await page.keyboard.press('End');
        await expect(pop.locator('.popover-item', { hasText: 'Unsend' })).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(pop.locator('.popover-item', { hasText: 'Copy' })).toBeFocused();
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowUp');                 // round the top to the last row
        await expect(pop.locator('.popover-item', { hasText: 'Unsend' })).toBeFocused();
        await page.evaluate(() => SealedChat.kit.handleEscape());
        await expect(page.locator('#opener')).toBeFocused();
    });

    test('the question sheet: Cancel has the keyboard first, each answer resolves it, Escape and a new question answer the old one "no"', async ({ page, context }) => {
        await open(page, context);
        const ask = () => page.evaluate(() => { window.__answer = 'waiting'; SealedChat.kit.confirm({ title: 'Leave Rink crew?', text: 'You will need a new invite to come back.', ok: 'Leave', cancel: 'Stay' }).then(a => { window.__answer = a; }); });
        await ask();
        await expect(page.locator('#sc-confirm')).toBeVisible();
        await expect(page.locator('#sc-confirm-title')).toHaveText('Leave Rink crew?');
        await expect(page.locator('#sc-confirm-text')).toHaveText('You will need a new invite to come back.');
        await expect(page.locator('#sc-confirm-ok')).toHaveText('Leave');
        await expect(page.locator('#sc-confirm-cancel')).toBeFocused();
        await page.locator('#sc-confirm-ok').click();
        await expect(page.locator('#sc-confirm')).toBeHidden();
        expect(await page.evaluate(() => window.__answer)).toBe(true);
        await ask();
        await page.locator('#sc-confirm-cancel').click();
        expect(await page.evaluate(() => window.__answer)).toBe(false);
        await ask();
        expect(await page.evaluate(() => SealedChat.kit.handleEscape())).toBe(true);
        expect(await page.evaluate(() => window.__answer)).toBe(false);
        await expect(page.locator('#sc-confirm')).toBeHidden();
        // a second question while one is open: the first is answered no
        await page.evaluate(() => { window.__first = 'waiting'; SealedChat.kit.confirm({ title: 'One?' }).then(a => { window.__first = a; }); SealedChat.kit.confirm({ title: 'Two?' }); });
        await expect(page.locator('#sc-confirm-title')).toHaveText('Two?');
        expect(await page.evaluate(() => window.__first)).toBe(false);
    });

    test('Undo: the real thing happens only when the time is up; Undo stops it; leaving the page does it at once', async ({ page, context }) => {
        await open(page, context);
        await page.evaluate(() => { window.__log = []; SealedChat.kit.toastsIn(document.getElementById('chat')); window.__job = SealedChat.kit.undoable('Left General Chat.', () => window.__log.push('left'), { ms: 700, undo: () => window.__log.push('undone') }); });
        const note = page.locator('#chat #sc-toasts .sc-toast');
        await expect(note).toContainText('Left General Chat.');
        await expect(note.locator('.toast-action')).toHaveText('Undo');
        expect(await page.evaluate(() => window.__log)).toEqual([]);
        await expect.poll(() => page.evaluate(() => window.__log)).toEqual(['left']);
        await expect(note).toHaveCount(0);
        await page.evaluate(() => { window.__log = []; SealedChat.kit.undoable('Request deleted.', () => window.__log.push('deleted'), { ms: 5000, undo: () => window.__log.push('undone') }); });
        await page.locator('#sc-toasts .toast-action').click();
        expect(await page.evaluate(() => window.__log)).toEqual(['undone']);
        await page.waitForTimeout(300);
        await page.evaluate(() => { window.__log = []; SealedChat.kit.undoable('Unsent.', () => window.__log.push('unsent'), { ms: 60000 }); SealedChat.kit.flushUndo(); });
        expect(await page.evaluate(() => window.__log)).toEqual(['unsent']);
        await expect(page.locator('#sc-toasts .sc-toast')).toHaveCount(0);
        // a page put away (a phone often says no more than "hidden" before it is gone): what waits is done then, not lost
        await page.evaluate(() => {
            window.__log = []; SealedChat.kit.undoable('Unsent.', () => window.__log.push('unsent'), { ms: 60000 });
            Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
            document.dispatchEvent(new Event('visibilitychange'));
        });
        expect(await page.evaluate(() => window.__log)).toEqual(['unsent']);
    });

    test('a notice: words as text (never markup), an error is announced at once, three at most', async ({ page, context }) => {
        await open(page, context);
        await page.evaluate(() => { for (let i = 1; i <= 5; i++) SealedChat.kit.toast(i === 5 ? '<img src=x onerror=alert(1)> not sent' : 'note ' + i, i === 5 ? 'error' : 'info', 60000); });
        const notes = page.locator('#sc-toasts .sc-toast');
        await expect(notes).toHaveCount(3);
        await expect(notes.last()).toHaveAttribute('role', 'alert');
        await expect(notes.last().locator('.toast-words')).toHaveText('<img src=x onerror=alert(1)> not sent');
        expect(await page.locator('#sc-toasts img').count()).toBe(0);
        await notes.last().locator('.toast-x').click();
        await expect(notes).toHaveCount(2);
    });

    test('a sheet says it is a dialog, keeps Tab inside, closes on a tap outside, and Escape closes the topmost thing only', async ({ page, context }, info) => {
        await open(page, context);
        await page.evaluate(() => {
            const K = SealedChat.kit;
            const sheet = K.el('div', { id: 'poll-modal', class: 'modal-overlay hidden' }, [K.el('div', { class: 'modal' }, [K.el('h3', {}, ['Make a poll']), K.el('input', { id: 'poll-q', type: 'text' }), K.el('button', { id: 'btn-poll-send', type: 'button' }, ['Send poll'])])]);
            K.layer().appendChild(sheet);
            window.__dismissed = [];
            K.Modal.onDismiss = (id) => window.__dismissed.push(id);
            K.Modal.open('poll-modal');
        });
        const sheet = page.locator('#poll-modal');
        await expect(sheet).toBeVisible();
        await expect(sheet).toHaveAttribute('role', 'dialog');
        await expect(sheet).toHaveAttribute('aria-modal', 'true');
        expect(await sheet.evaluate(m => document.getElementById(m.getAttribute('aria-labelledby')).textContent)).toBe('Make a poll');
        if (!/phone/.test(info.project.name)) {
            await expect(page.locator('#poll-q')).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(page.locator('#btn-poll-send')).toBeFocused();
            await page.keyboard.press('Tab');                 // round to the first: never out to the page behind
            await expect(page.locator('#poll-q')).toBeFocused();
        }
        // a menu over the sheet: Escape closes the menu, the next one the sheet
        await menu(page, { sheet: false });
        expect(await page.evaluate(() => SealedChat.kit.handleEscape())).toBe(true);
        await expect(page.locator('#sc-popover')).toBeHidden();
        await expect(sheet).toBeVisible();
        expect(await page.evaluate(() => [SealedChat.kit.hasOpenLayer(), SealedChat.kit.handleEscape(), SealedChat.kit.hasOpenLayer()])).toEqual([true, true, false]);
        await expect(sheet).toBeHidden();
        await page.evaluate(() => SealedChat.kit.Modal.open('poll-modal'));
        await sheet.click({ position: { x: 5, y: 5 } });
        await expect(sheet).toBeHidden();
        expect(await page.evaluate(() => window.__dismissed)).toEqual(['poll-modal', 'poll-modal']);
    });

    test('a sheet opened from another lies over it, whatever their order on the page, and Escape puts the one on top away (v4.2)', async ({ page, context }) => {
        await open(page, context);
        await page.evaluate(() => {
            const K = SealedChat.kit;
            K.layer().insertAdjacentHTML('beforeend', ['one', 'two', 'three'].map(n => `<div class="modal-overlay sc-sheet hidden" id="${n}"><div class="sc-sheet-box"><div class="sc-sheet-h"><h3>${n}</h3></div><button type="button">${n}</button></div></div>`).join(''));
            K.Modal.open('three');
        });
        const top = () => page.evaluate(() => { const e = document.elementFromPoint(innerWidth / 2, innerHeight - 4) || document.body, m = e.closest('.modal-overlay'); return m && m.id; });
        const act = (what, id) => page.evaluate(([w, i]) => { SealedChat.kit.Modal[w](i); }, [what, id]);
        expect(await top()).toBe('three');
        await act('open', 'one'); expect(await top()).toBe('one');
        await act('open', 'two'); expect(await top()).toBe('two');
        // one from the middle goes, and another is opened over the rest
        await act('close', 'one'); expect(await top()).toBe('two');
        await act('open', 'one'); expect(await top()).toBe('one');
        for (const next of ['two', 'three', null]) { expect(await page.evaluate(() => SealedChat.kit.handleEscape())).toBe(true); expect(await top()).toBe(next); }
        // and alone again it stands where a sheet always stood
        await act('open', 'two');
        expect(await page.locator('#two').evaluate(m => getComputedStyle(m).zIndex)).toBe('10');
    });

    test('a photo opens large only when it is a picture this app made (a data: image), with Save and Close', async ({ page, context }) => {
        await open(page, context);
        const src = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 40; c.height = 30; c.getContext('2d').fillRect(0, 0, 40, 30); return c.toDataURL('image/png'); });
        await page.evaluate(() => SealedChat.kit.viewer.open('https://evil.example/x.png'));
        await expect(page.locator('#sc-viewer')).toHaveCount(0);
        await page.evaluate((s) => SealedChat.kit.viewer.open(s, { alt: 'Photo from Ben', name: 'Ben at Greenwood' }), src);
        await expect(page.locator('#sc-viewer')).toBeVisible();
        await expect(page.locator('#sc-viewer-img')).toHaveAttribute('alt', 'Photo from Ben');
        await expect(page.locator('#sc-viewer-save')).toHaveAttribute('download', 'Ben-at-Greenwood.png');
        expect(await page.evaluate(() => SealedChat.kit.handleEscape())).toBe(true);
        await expect(page.locator('#sc-viewer')).toBeHidden();
    });

    test('a picked picture is made small enough to send (1024 px at most, a JPEG), and what is not a picture is refused in words', async ({ page, context }) => {
        await open(page, context);
        const out = await page.evaluate(async () => {
            const c = document.createElement('canvas'); c.width = 3000; c.height = 2000;
            const x = c.getContext('2d');
            for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${i * 37 % 360} 70% 50%)`; x.fillRect((i * 97) % 3000, (i * 53) % 2000, 300, 200); }
            const blob = await new Promise(r => c.toBlob(r, 'image/png'));
            const url = await SealedChat.kit.shrink(new File([blob], 'rink.png', { type: 'image/png' }));
            const img = new Image(); await new Promise(r => { img.onload = r; img.src = url; });
            const small = await SealedChat.kit.shrink(new File([blob], 'rink.png', { type: 'image/png' }), 40000);
            const bad = await SealedChat.kit.shrink(new File(['hello'], 'note.txt', { type: 'text/plain' })).then(() => 'ok', e => e.message);
            const broken = await SealedChat.kit.shrink(new File(['not a png'], 'x.png', { type: 'image/png' })).then(() => 'ok', e => e.message);
            const tiny = await SealedChat.kit.shrink(new File([blob], 'rink.png', { type: 'image/png' }), 500).then(() => 'ok', e => e.message);
            return { head: url.slice(0, 23), w: img.width, h: img.height, chars: url.length - url.indexOf(',') - 1, smallChars: small.length - small.indexOf(',') - 1, bad, broken, tiny };
        });
        expect(out.head).toBe('data:image/jpeg;base64,');
        expect([out.w, out.h]).toEqual([1024, 683]);
        expect(out.chars).toBeLessThanOrEqual(420000);
        expect(out.smallChars).toBeLessThanOrEqual(40000);
        expect(out.bad).toBe('That file is not a picture.');
        expect(out.broken).toBe('That file is not a picture this browser can read.');
        expect(out.tiny).toBe('That picture is too large even after shrinking. Try a crop.');
    });

    test('letters for a face: the first of the first two words, whatever the alphabet', async ({ page, context }) => {
        await open(page, context);
        expect(await page.evaluate(() => ['Ann', 'ann lee', 'Rink crew of six', '  ', '⛸️ Skate night', 'Élodie', '张伟'].map(n => SealedChat.kit.initials(n)))).toEqual(['A', 'AL', 'RC', '?', 'SN', 'É', '张']);
        // v4.0: a face is one letter on one of eight colours that stays with the key: a circle for a person, a rounded
        // square for a place, a room's own emoji on a plain tile. Whatever the name holds goes in as text.
        expect(await page.evaluate(() => SealedChat.kit.avatar('ff0000', '<b>x'))).toBe('<span class="sc-av sc-c1" aria-hidden="true">B</span>');
        expect(await page.evaluate(() => SealedChat.kit.avatar('00000b', 'rink crew', { square: true }))).toBe('<span class="sc-av sc-av-sq sc-c4" aria-hidden="true">R</span>');
        expect(await page.evaluate(() => SealedChat.kit.avatar('ab', 'General', { square: true, glyph: '<i>', cls: 'sc-av-s' }))).toBe('<span class="sc-av sc-av-sq sc-av-room sc-av-s" aria-hidden="true">&lt;i&gt;</span>');
        expect(await page.evaluate(() => [SealedChat.kit.tintOf('ff0007'), SealedChat.kit.tintOf(''), SealedChat.kit.tintOf('zz')])).toEqual([8, 1, 1]);
    });

    test('an icon is one of the kit\'s own drawings, as markup with nothing to run in it; a name it has none for is nothing', async ({ page, context }) => {
        await open(page, context);
        const out = await page.evaluate(() => {
            const K = SealedChat.kit, box = document.createElement('div');
            box.innerHTML = ['set', 'plus', 'x', 'back', 'next', 'tray', 'belloff', 'more'].map(n => K.icon(n)).join('');
            return { n: box.querySelectorAll('svg.sc-i[aria-hidden="true"]').length, small: K.icon('next', 'sc-i-s').includes('class="sc-i sc-i-s"'), none: [K.icon('nope'), K.icon('constructor'), K.icon('__proto__')], bad: /<script|\son\w+=|href=/i.test(box.innerHTML) };
        });
        expect(out).toEqual({ n: 8, small: true, none: ['', '', ''], bad: false });
        // (v4.0, later: an arrow for "answer this", a calendar for what a host adds to "+")
        expect(await page.evaluate(() => ['reply', 'calendar'].map(n => /^<svg class="sc-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><(path|rect) /.test(SealedChat.kit.icon(n))))).toEqual([true, true]);
    });

    test('a question with a field: the field has the keyboard and the old words, Enter answers with what was typed, nothing is no answer, Cancel and Escape are "no"', async ({ page, context }) => {
        await open(page, context);
        const ask = (q) => page.evaluate((x) => { window.__said = 'waiting'; SealedChat.kit.prompt(x).then(a => { window.__said = a; }); }, q);
        await ask({ title: 'Rename group', label: 'Group name', value: 'Rink crew', ok: 'Save', maxlength: 40 });
        const field = page.locator('#sc-prompt-input');
        await expect(page.locator('#sc-prompt')).toBeVisible();
        await expect(page.locator('#sc-prompt')).toHaveAttribute('role', 'dialog');
        await expect(page.locator('#sc-prompt-title')).toHaveText('Rename group');
        await expect(field).toHaveValue('Rink crew');
        await expect(field).toBeFocused();
        await expect(field).toHaveAttribute('aria-label', 'Group name');
        await expect(field).toHaveAttribute('maxlength', '40');
        await field.fill('   ');
        await expect(page.locator('#sc-prompt-ok')).toBeDisabled();
        await field.press('Enter');
        expect(await page.evaluate(() => window.__said)).toBe('waiting');     // nothing typed: still asking
        await field.fill('  Night crew ');
        await field.press('Enter');
        await expect(page.locator('#sc-prompt')).toBeHidden();
        expect(await page.evaluate(() => window.__said)).toBe('Night crew');
        await ask({ title: 'Rename group', value: 'Night crew' });
        await page.locator('#sc-prompt-cancel').click();
        expect(await page.evaluate(() => window.__said)).toBe(null);
        await ask({ title: 'Rename group', value: 'Night crew' });
        expect(await page.evaluate(() => [SealedChat.kit.hasOpenLayer(), SealedChat.kit.handleEscape(), SealedChat.kit.hasOpenLayer()])).toEqual([true, true, false]);
        expect(await page.evaluate(() => window.__said)).toBe(null);
        await ask({ title: 'Rename group', value: 'Night crew' });
        await page.locator('#sc-prompt-ok').click();
        expect(await page.evaluate(() => window.__said)).toBe('Night crew');
    });

    test('with the chat\'s own sheet and no other: a menu on a phone is a sheet at the bottom with rows for a thumb, on a computer it hangs under what was tapped; a sheet is at the bottom on a phone and in the middle on a computer', async ({ page, context }, info) => {
        await open(page, context);
        const phone = /phone/.test(info.project.name);
        await menu(page);
        const m = await page.evaluate(() => {
            const p = document.getElementById('sc-popover').getBoundingClientRect(), o = document.getElementById('opener').getBoundingClientRect();
            const h = (sel) => Math.round(document.querySelector('#sc-popover ' + sel).getBoundingClientRect().height);
            return { left: Math.round(p.left), right: Math.round(innerWidth - p.right), bottom: Math.round(innerHeight - p.bottom), under: Math.round(p.top - o.bottom), row: h('.popover-item'), react: h('.react-pick'), grab: getComputedStyle(document.querySelector('#sc-popover .sc-grab')).display,
                layer: getComputedStyle(document.getElementById('sc-layer')).pointerEvents, fixed: getComputedStyle(document.getElementById('sc-popover')).position };
        });
        expect([m.layer, m.fixed]).toEqual(['none', 'fixed']);          // the layer takes no taps itself: only what stands in it
        if (phone) {
            expect([m.left, m.right, m.bottom, m.grab]).toEqual([0, 0, 0, 'block']);
            expect(m.row).toBeGreaterThanOrEqual(48);
            expect(m.react).toBeGreaterThanOrEqual(44);
        } else {
            expect(m.grab).toBe('none');
            expect(m.under).toBeGreaterThanOrEqual(0);
            expect(m.under).toBeLessThanOrEqual(12);
            expect(m.row).toBeGreaterThanOrEqual(36);
        }
        await page.evaluate(() => SealedChat.kit.handleEscape());
        // the question sheet, which is a sheet like the others
        await page.evaluate(() => { SealedChat.kit.confirm({ title: 'Leave Rink crew?', text: 'To come back, someone has to invite you again.', ok: 'Leave group', cancel: 'Stay' }); });
        await expect(page.locator('#sc-confirm')).toBeVisible();
        const q = await page.evaluate(() => {
            const b = document.querySelector('#sc-confirm .sc-sheet-box').getBoundingClientRect(), ok = document.getElementById('sc-confirm-ok').getBoundingClientRect(), no = document.getElementById('sc-confirm-cancel').getBoundingClientRect();
            return { bottom: Math.round(innerHeight - b.bottom), mid: Math.round(b.left + b.width / 2 - innerWidth / 2), okFirst: ok.bottom <= no.top, tall: Math.min(ok.height, no.height), wide: Math.round(ok.width - no.width), fill: getComputedStyle(document.getElementById('sc-confirm-ok')).backgroundColor };
        });
        expect(Math.abs(q.mid)).toBeLessThanOrEqual(1);
        expect(q.okFirst).toBe(true);                                 // the answer that does it stands first, the way out under it
        expect(q.tall).toBeGreaterThanOrEqual(48);
        expect(q.wide).toBe(0);
        expect(q.fill).toBe('rgb(185, 69, 69)');                      // red: it cannot be taken back
        if (phone) expect(q.bottom).toBe(0); else expect(q.bottom).toBeGreaterThan(40);
    });

    test('a tablet (touch, and wide): the menu\'s sheet stands in the middle at the bottom, no wider than the other sheets', async ({ page, context }) => {
        // (a touch-first device, whatever the test browser is: the kit asks the browser this one question)
        await page.addInitScript(() => { const real = window.matchMedia.bind(window); window.matchMedia = (q) => (/pointer:\s*coarse/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : real(q)); });
        await page.setViewportSize({ width: 900, height: 700 });
        await open(page, context);
        await menu(page);
        const at = await page.evaluate(() => {
            const p = document.getElementById('sc-popover'), r = p.getBoundingClientRect();
            return { sheet: p.classList.contains('as-sheet'), wide: Math.round(r.width), left: Math.round(r.left), right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom), dimmed: !!document.querySelector('#sc-backdrop:not(.hidden)') };
        });
        expect([at.sheet, at.dimmed, at.bottom]).toEqual([true, true, 0]);
        expect(at.wide).toBe(560);                                    // (it was the whole 900 px of the window: rows a hand's width from their words)
        expect(Math.abs(at.left - at.right)).toBeLessThanOrEqual(1);
        // the question sheet beside it: the same width, the same middle
        await page.evaluate(() => { SealedChat.kit.handleEscape(); SealedChat.kit.confirm({ title: 'Leave Rink crew?', ok: 'Leave group', cancel: 'Stay' }); });
        const box = await page.locator('#sc-confirm .sc-sheet-box').boundingBox();
        expect(Math.round(box.width)).toBeLessThanOrEqual(560);
        expect(Math.abs(box.x + box.width / 2 - 450)).toBeLessThanOrEqual(1);
    });

    test('a notice stands where it can be seen: inside the chat, and on the layer while a sheet is open over it (it moves with its Undo)', async ({ page, context }) => {
        await open(page, context);
        await page.evaluate(() => {
            const K = SealedChat.kit;
            K.layer().appendChild(K.el('div', { id: 'poll-modal', class: 'modal-overlay sc-sheet hidden' }, [K.el('div', { class: 'sc-sheet-box' }, [K.el('h3', {}, ['Make a poll']), K.el('button', { id: 'x', type: 'button' }, ['x'])])]));
            K.toastsIn(() => document.getElementById('chat'));
            window.__log = [];
            K.undoable('Left General Chat', () => window.__log.push('left'), { ms: 60000, undo: () => window.__log.push('undone') });
        });
        const box = page.locator('#sc-toasts');
        expect(await box.evaluate(b => [b.parentElement.id, b.hasAttribute('data-toast-floor')])).toEqual(['chat', true]);
        await page.evaluate(() => SealedChat.kit.Modal.open('poll-modal'));
        expect(await box.evaluate(b => b.parentElement.id)).toBe('sc-layer');
        await expect(box.locator('.sc-toast')).toHaveText('Left General ChatUndo');
        // it is on top of the sheet, and its Undo still answers
        expect(await page.evaluate(() => { const r = document.querySelector('#sc-toasts .toast-action').getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).className; })).toBe('toast-action');
        await page.evaluate(() => SealedChat.kit.Modal.close('poll-modal'));
        expect(await box.evaluate(b => b.parentElement.id)).toBe('chat');
        await box.locator('.toast-action').click();
        expect(await page.evaluate(() => window.__log)).toEqual(['undone']);
    });

    test('a menu\'s rows stand in blocks and { sep } starts the next one; its head can be the caller\'s own element, and the title then names it to a screen reader only', async ({ page, context }, info) => {
        await open(page, context);
        const phone = /phone/.test(info.project.name);
        await page.evaluate(() => {
            const K = SealedChat.kit; window.__picked = [];
            const head = K.el('div', { class: 'msg-peek' }, [K.el('p', { class: 'msg-peek-who' }, [K.el('b', {}, ['<i>Ann</i>']), K.el('time', {}, ['Today, 2:20 PM · Sent'])]), K.el('p', { class: 'msg-peek-what sc-clip' }, ['Leaving at 2:15 now'])]);
            K.Popover.open(document.getElementById('opener'), [
                { reactions: ['👍', '❤️'], active: [], onPick: (e) => window.__picked.push(e) },
                { label: 'Reply', onClick: () => window.__picked.push('reply') },
                { label: 'Copy text', onClick: () => window.__picked.push('copy') },
                { sep: true },
                { label: 'Unsend', danger: true, onClick: () => window.__picked.push('unsend') }
            ], 'Your message', { head });
        });
        const pop = page.locator('#sc-popover');
        await expect(pop).toBeVisible();
        expect(await pop.locator('.popover-group').evaluateAll(gs => gs.map(g => [g.getAttribute('role'), ...[...g.children].map(b => b.textContent)]))).toEqual([['group', 'Reply', 'Copy text'], ['group', 'Unsend']]);
        // the head is the caller's element, as it was built (its words are text, never markup); the title names the menu, and is not drawn
        expect(await pop.evaluate(p => [p.getAttribute('aria-label'), p.querySelectorAll('.popover-title').length, p.querySelector('.popover-head').classList.contains('has-peek'), p.querySelector('.popover-peek .msg-peek-who b').textContent, p.querySelectorAll('.popover-peek i').length, p.querySelector('.popover-close').getAttribute('aria-label')])).toEqual(['Your message', 0, true, '<i>Ann</i>', 0, 'Close']);
        // each reaction has a name of its own
        expect(await pop.locator('.react-pick').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label')))).toEqual(['React 👍', 'React ❤️']);
        const look = await page.evaluate(() => { const g = [...document.querySelectorAll('#sc-popover .popover-group')], r = (n) => n.getBoundingClientRect(), s = (n) => getComputedStyle(n); return { apart: Math.round(r(g[1]).top - r(g[0]).bottom), radius: s(g[0]).borderRadius, line: s(g[1]).borderTopWidth, row: Math.round(r(g[0].firstElementChild).height), red: s(g[1].firstElementChild).color }; });
        if (phone) expect(look).toMatchObject({ apart: 12, radius: '14px', red: 'rgb(185, 69, 69)' }); else expect(look).toMatchObject({ line: '1px', red: 'rgb(185, 69, 69)' });
        if (phone) expect(look.row).toBeGreaterThanOrEqual(50);
        // arrows still go through every row, across the blocks; a pick still closes it and runs once
        await page.evaluate(() => document.querySelector('#sc-popover .react-pick').focus());
        await page.keyboard.press('End');
        await expect(pop.locator('.popover-item', { hasText: 'Unsend' })).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(pop.locator('.popover-item', { hasText: 'Copy text' })).toBeFocused();
        await pop.locator('.popover-item', { hasText: 'Unsend' }).click();
        await expect(pop).toBeHidden();
        expect(await page.evaluate(() => window.__picked)).toEqual(['unsend']);
        // nothing but a break is no menu
        await page.evaluate(() => SealedChat.kit.Popover.open(document.getElementById('opener'), [{ sep: true }], 'Nothing'));
        await expect(pop).toBeHidden();
    });

    test('a sheet that came up under a finger is not closed by the tap that ends that press: only a tap that began on the dimmed page closes it', async ({ page, context }, info) => {
        test.skip(!/phone/.test(info.project.name), 'a sheet from the bottom: a phone');
        await open(page, context);
        await menu(page);
        const pop = page.locator('#sc-popover');
        await expect(pop).toBeVisible();
        await page.evaluate(() => document.getElementById('sc-backdrop').click());           // (a click with no press before it on the dimmed page)
        await expect(pop).toBeVisible();
        await page.locator('#sc-backdrop').click({ position: { x: 20, y: 20 } });
        await expect(pop).toBeHidden();
        // (and the next sheet starts afresh: the press that closed the last one does not count for it)
        await menu(page);
        await page.evaluate(() => document.getElementById('sc-backdrop').click());
        await expect(pop).toBeVisible();
    });

    test('a menu that rises as a sheet on a touch screen takes the keyboard off the field that had it, and does not hand it back; a hanging menu leaves the field alone', async ({ page, context }, info) => {
        await open(page, context);
        const phone = /phone/.test(info.project.name);
        // (where the keyboard is: in the menu, or the id or kind of what has it)
        const has = () => page.evaluate(() => { const a = document.activeElement, p = document.getElementById('sc-popover'); return p && p.contains(a) ? 'the menu' : a.id || a.tagName; });
        await page.locator('#field').focus();
        expect(await has()).toBe('field');
        await menu(page);
        await expect(page.locator('#sc-popover')).toBeVisible();
        // (a phone's keyboard is where the sheet rises: the sheet stood behind it. The sheet has the keyboard now: see the next test.)
        expect(await has()).toBe(phone ? 'the menu' : 'field');
        await page.evaluate(() => SealedChat.kit.handleEscape());
        await expect(page.locator('#sc-popover')).toBeHidden();
        expect(await has()).toBe(phone ? 'BODY' : 'field');
    });

    test('a menu that is a sheet takes the keyboard when it opens, says it is a dialog that everything else waits behind, keeps Tab inside, and gives the keyboard back to what opened it; a hanging menu is a menu as before', async ({ page, context }, info) => {
        await open(page, context);
        const phone = /phone/.test(info.project.name);
        const pop = page.locator('#sc-popover');
        // opened by a tap or a click on the page's own button (not reached with a key)
        await page.locator('#opener').click();
        await menu(page);
        await expect(pop).toBeVisible();
        const said = await pop.evaluate(p => [p.getAttribute('role'), p.getAttribute('aria-modal'), p.getAttribute('aria-label'), p.querySelector('.popover-item').getAttribute('role'), p.contains(document.activeElement)]);
        if (!phone) {
            // hung from the button: a list of commands, and the keyboard stays where the click left it
            expect(said).toEqual(['menu', null, 'Ann\'s message', 'menuitem', false]);
            return;
        }
        // a sheet over a dimmed page: a dialog, modal, with the keyboard on its first control; its rows are plain buttons
        expect(said).toEqual(['dialog', 'true', 'Ann\'s message', null, true]);
        expect(await page.evaluate(() => document.activeElement.textContent)).toBe('👍');
        // Tab goes round inside it, forwards and backwards, and never out to the page behind
        const stops = await pop.evaluate(p => p.querySelectorAll('button').length);
        const walk = [];
        for (let i = 0; i < stops + 2; i++) { await page.keyboard.press('Tab'); walk.push(await pop.evaluate(p => p.contains(document.activeElement))); }
        expect(walk.every(Boolean)).toBe(true);
        await pop.locator('.popover-close').focus();
        await page.keyboard.press('Shift+Tab');
        await expect(pop.locator('.popover-item', { hasText: 'Unsend' })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(pop.locator('.popover-close')).toBeFocused();
        // put away: the keyboard is back on the button that opened it
        await page.evaluate(() => SealedChat.kit.handleEscape());
        await expect(pop).toBeHidden();
        await expect(page.locator('#opener')).toBeFocused();
        expect(await pop.evaluate(p => p.getAttribute('aria-modal'))).toBe(null);
    });

    test('a question asked over a sheet gives the keyboard back to the sheet when it goes, and Tab never walks the page behind an open sheet', async ({ page, context }, info) => {
        await open(page, context);
        const phone = /phone/.test(info.project.name);
        await page.evaluate(() => {
            const K = SealedChat.kit;
            K.layer().appendChild(K.el('div', { id: 'pick-modal', class: 'modal-overlay sc-sheet hidden' }, [K.el('div', { class: 'sc-sheet-box' }, [
                K.el('h3', {}, ['Remove people']), K.el('input', { id: 'pick-search', type: 'search' }), K.el('button', { id: 'pick-go', type: 'button' }, ['Remove 1']), K.el('button', { id: 'pick-x', type: 'button' }, ['Close'])
            ])]));
            K.Modal.open('pick-modal');
        });
        await expect(page.locator('#pick-modal')).toBeVisible();
        const where = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
        const ask = () => page.evaluate(() => { window.__a = 'waiting'; SealedChat.kit.confirm({ title: 'Remove Cal?', ok: 'Remove', cancel: 'Cancel' }).then(a => { window.__a = a; }); });
        // the button that asks has the keyboard; the question takes it (Cancel first)
        await page.locator('#pick-go').focus();
        await ask();
        await expect(page.locator('#sc-confirm-cancel')).toBeFocused();
        // with the question up, Tab is the question's: never the sheet under it, never the page
        await page.keyboard.press('Tab');
        expect(await where()).toBe('sc-confirm-ok');
        await page.keyboard.press('Tab');
        expect(await where()).toBe('sc-confirm-cancel');
        // "no" (Escape): the question goes, the sheet stays, and the keyboard is back on the button that asked
        expect(await page.evaluate(() => SealedChat.kit.handleEscape())).toBe(true);
        await expect(page.locator('#sc-confirm')).toBeHidden();
        await expect(page.locator('#pick-modal')).toBeVisible();
        expect(await page.evaluate(() => window.__a)).toBe(false);
        expect(await where()).toBe('pick-go');
        // Tab goes round inside the sheet
        const walk = [];
        for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); walk.push(await where()); }
        expect(walk).toEqual(['pick-x', 'pick-search', 'pick-go', 'pick-x']);
        // the button that asked is switched off when the question goes: the sheet's first stop has the keyboard, not the page
        // (on a phone its first button: a field would bring the on-screen keyboard up by itself)
        await page.locator('#pick-go').focus();
        await ask();
        await expect(page.locator('#sc-confirm-cancel')).toBeFocused();
        await page.evaluate(() => { document.getElementById('pick-go').disabled = true; });
        await page.locator('#sc-confirm-cancel').click();
        expect(await where()).toBe(phone ? 'pick-x' : 'pick-search');
        await page.evaluate(() => { document.getElementById('pick-go').disabled = false; });
        // a keyboard that fell to the page all the same is brought back by the next Tab, at either end of the sheet
        await page.evaluate(() => document.activeElement.blur());
        expect(await where()).toBe('BODY');
        await page.keyboard.press('Tab');
        expect(await where()).toBe('pick-search');
        await page.evaluate(() => document.getElementById('opener').focus());           // (a button of the page, behind the sheet)
        expect(await where()).toBe('opener');
        await page.keyboard.press('Shift+Tab');
        expect(await where()).toBe('pick-x');
        // the last sheet closed: the keyboard is the page's again, and Tab is the browser's own
        await page.evaluate(() => SealedChat.kit.handleEscape());
        await expect(page.locator('#pick-modal')).toBeHidden();
        await page.evaluate(() => document.getElementById('opener').focus());
        await page.keyboard.press('Tab');
        expect(await where()).toBe('field');
    });

    test('while a menu is open the arrow keys are the menu\'s alone, wherever the keyboard is; a menu opened with the keyboard from a row of another takes the keyboard too', async ({ page, context }, info) => {
        test.skip(/phone/.test(info.project.name), 'a keyboard');
        await open(page, context);
        const pop = page.locator('#sc-popover');
        // the button the keyboard is on hears keys of its own (as a thread of messages does: Up and Down go from message to message)
        await page.evaluate(() => { window.__heard = []; document.getElementById('opener').addEventListener('keydown', (e) => window.__heard.push(e.key)); });
        const twoMenus = () => page.evaluate(() => {
            const K = SealedChat.kit, from = document.getElementById('chat');            // (hung from something that cannot have the keyboard: a bubble)
            window.__picked = [];
            K.Popover.open(from, [
                { label: 'Reply', onClick: () => window.__picked.push('reply') },
                { label: 'Pin to the top', onClick: () => K.Popover.open(from, [{ label: 'Pin for 24 hours', onClick: () => window.__picked.push('day') }, { label: 'Pin for 7 days', onClick: () => window.__picked.push('week') }], 'Pin to the top') }
            ], 'Your message');
        });
        await page.keyboard.press('Tab');
        await expect(page.locator('#opener')).toBeFocused();
        await twoMenus();
        await expect(pop).toBeVisible();
        await expect(page.locator('#opener')).toBeFocused();
        // Down: into the menu, and the button under the keyboard never hears of it
        await page.keyboard.press('ArrowDown');
        await expect(pop.locator('.popover-item', { hasText: 'Reply' })).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(pop.locator('.popover-item', { hasText: 'Pin to the top' })).toBeFocused();
        expect(await page.evaluate(() => window.__heard.filter(k => /^Arrow|^Home$|^End$/.test(k)))).toEqual([]);
        // Enter on a row that opens the next menu: that one has the keyboard, on its first row
        await page.keyboard.press('Enter');
        await expect(pop.locator('.popover-item', { hasText: 'Pin for 24 hours' })).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(pop.locator('.popover-item', { hasText: 'Pin for 7 days' })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(pop).toBeHidden();
        expect(await page.evaluate(() => window.__picked)).toEqual(['week']);
        expect(await page.evaluate(() => window.__heard.filter(k => /^Arrow|^Home$|^End$/.test(k)))).toEqual([]);
        // the same row picked with the mouse: the next menu leaves the keyboard where it was
        await twoMenus();
        await pop.locator('.popover-item', { hasText: 'Pin to the top' }).click();
        await expect(pop.locator('.popover-item', { hasText: 'Pin for 24 hours' })).toBeVisible();
        expect(await pop.evaluate(p => p.contains(document.activeElement))).toBe(false);
        await page.evaluate(() => SealedChat.kit.handleEscape());
        // with no menu open the keys are the page's own again
        await page.locator('#opener').focus();
        await page.keyboard.press('ArrowDown');
        expect(await page.evaluate(() => window.__heard.includes('ArrowDown'))).toBe(true);
    });

    test('a finger\'s tap that lands on something marked as its own is that thing\'s, though the browser aimed the press at a button beside it; a tap on the button is the button\'s, and a mouse is taken at its word', async ({ page, context }) => {
        await open(page, context);
        const got = await page.evaluate(() => {
            const K = SealedChat.kit, chat = document.getElementById('chat');
            const thread = (id, opts) => {
                const box = K.el('div', { id }, [
                    K.el('div', { class: 'bubble' }, [K.el('span', { class: 'words' }, ['how is the ice at Greenwood? ']), K.el('a', { class: 'link', href: '#rink' }, ['the rink'])]),
                    K.el('button', { class: 'chip', type: 'button' }, ['🔥 1'])
                ]);
                chat.appendChild(box);
                box.addEventListener('click', (e) => e.preventDefault());                 // (the link leads nowhere in this test)
                const seen = [];
                K.delegate(box, [['.link', () => seen.push('link')], ['.chip', () => seen.push('chip')], ['.bubble', () => seen.push('bubble')]], opts);
                const at = (sel) => { const r = box.querySelector(sel).getBoundingClientRect(); return [r.left + 3, r.top + 3]; };
                // a press as the browser hands it over: aimed at `target`, with the finger's own place on `where`
                const tap = (target, where, kind = 'touch') => { const [x, y] = at(where), t = box.querySelector(target); t.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, pointerType: kind, isPrimary: true, bubbles: true, clientX: x, clientY: y })); t.click(); };
                return { seen, tap };
            };
            const a = thread('t1', { own: '.bubble' }), b = thread('t2');
            a.tap('.chip', '.words');                  // the finger is on the words, the browser aimed at the button under them
            a.tap('.chip', '.chip');                   // the finger is on the button
            a.tap('.link', '.words');                  // aimed at a link inside the same bubble: that is the browser's to say
            a.tap('.chip', '.words', 'mouse');         // a mouse points at one thing
            a.tap('.words', '.words');                 // nothing was aimed elsewhere
            b.tap('.chip', '.words');                  // a list that marks nothing as its own: as before
            return [a.seen, b.seen];
        });
        expect(got).toEqual([['bubble', 'chip', 'link', 'chip', 'bubble'], ['chip']]);
    });

    test('the photo, closer: a tap steps between whole and close up, it is never larger than six times nor moved off the screen, the keys and the wheel work, and a new photo starts whole', async ({ page, context }) => {
        await open(page, context);
        const src = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; c.getContext('2d').fillRect(0, 0, 300, 200); return c.toDataURL('image/png'); });
        await page.evaluate((s) => SealedChat.kit.viewer.open(s, { alt: 'Photo from Ben', name: 'photo-2026-10-24' }), src);
        await expect(page.locator('#sc-viewer')).toBeVisible();
        const at = () => page.evaluate(() => { const i = document.getElementById('sc-viewer-img'), t = getComputedStyle(i).transform, m = t === 'none' ? { a: 1, e: 0, f: 0 } : new DOMMatrixReadOnly(t); return [Math.round(m.a * 100) / 100, Math.round(m.e), Math.round(m.f), document.getElementById('sc-viewer').classList.contains('zoomed')]; });
        expect(await at()).toEqual([1, 0, 0, false]);
        expect(await page.evaluate(() => { const s = getComputedStyle(document.querySelector('#sc-viewer .sc-viewer-stage')); return [s.touchAction, s.overflowX, document.getElementById('sc-viewer-img').getAttribute('draggable')]; })).toEqual(['none', 'hidden', 'false']);
        await page.locator('#sc-viewer-img').click();
        const closeUp = await at();           // (around the point that was tapped: its middle, to within what an engine rounds a tap to)
        expect([closeUp[0], Math.abs(closeUp[1]) <= 2, Math.abs(closeUp[2]) <= 2, closeUp[3]]).toEqual([2.5, true, true, true]);
        await page.locator('#sc-viewer-img').click();
        expect(await at()).toEqual([1, 0, 0, false]);
        // never larger than six times, never smaller than whole, never dragged off the screen
        const limits = await page.evaluate(() => {
            const V = SealedChat.kit.viewer, img = document.getElementById('sc-viewer-img'), st = img.parentNode, out = {};
            V.set(40); out.most = V.at.s;
            V.set(3, 99999, -99999); out.far = [V.at.x === Math.max(0, (img.offsetWidth * 3 - st.clientWidth) / 2), V.at.y === -Math.max(0, (img.offsetHeight * 3 - st.clientHeight) / 2)];
            V.set(0.2, 50, 50); out.least = [V.at.s, V.at.x, V.at.y];
            return out;
        });
        expect(limits).toEqual({ most: 6, far: [true, true], least: [1, 0, 0] });
        // the keys (heard wherever the keyboard is while the photo is up), and the wheel around the pointer
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        await page.keyboard.press('Equal');
        expect((await at())[0]).toBe(1.5);
        await page.keyboard.press('Digit0');
        expect(await at()).toEqual([1, 0, 0, false]);
        const wheel = await page.evaluate(() => { const st = document.querySelector('#sc-viewer .sc-viewer-stage'), r = st.getBoundingClientRect(), e = new WheelEvent('wheel', { deltaY: -400, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }); st.dispatchEvent(e); return [e.defaultPrevented, SealedChat.kit.viewer.at.s > 2]; });
        expect(wheel).toEqual([true, true]);
        // put away and opened again: whole
        await page.evaluate((s) => { SealedChat.kit.viewer.close(); SealedChat.kit.viewer.open(s); }, src);
        expect(await at()).toEqual([1, 0, 0, false]);
        // Save: a download by its name; on a touch device that can share a file, the share sheet instead
        await expect(page.locator('#sc-viewer-save')).toHaveAttribute('download', 'photo.png');
        await page.evaluate(() => {
            window.__shared = [];
            const real = window.matchMedia.bind(window);
            window.matchMedia = (q) => (/pointer:\s*coarse/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : real(q));
            Object.defineProperty(navigator, 'canShare', { value: (d) => !!(d && d.files && d.files.length), configurable: true });
            Object.defineProperty(navigator, 'share', { value: async (d) => { window.__shared.push(d.files.map(f => [f.name, f.type, f.size > 50])); }, configurable: true });
        });
        expect(await page.evaluate(() => { const a = document.getElementById('sc-viewer-save'), e = new MouseEvent('click', { bubbles: true, cancelable: true }); a.dispatchEvent(e); return [e.defaultPrevented, window.__shared]; })).toEqual([true, [[['photo.png', 'image/png', true]]]]);
        // (a phone that cannot share a file keeps the download)
        await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true }));
        expect(await page.evaluate(() => { const a = document.getElementById('sc-viewer-save'), e = new MouseEvent('click', { bubbles: true, cancelable: true }); a.addEventListener('click', (x) => x.preventDefault(), { once: true }); a.dispatchEvent(e); return window.__shared.length; })).toBe(1);
    });

    test('a row of chips: one is chosen, and says so to a screen reader too', async ({ page, context }) => {
        await open(page, context);
        await page.evaluate(() => {
            const K = SealedChat.kit, row = K.el('div', { id: 'chips' });
            document.getElementById('chat').appendChild(row);
            window.__picked = [];
            K.chips(row, [{ id: 'all', label: 'All' }, { id: 'dms', label: 'DMs', badgeId: 'dms-n' }, { id: 'pending', label: 'Pending', chipId: 'cf-p' }], { attr: 'cf', active: 'all', onPick: (id) => window.__picked.push(id) });
        });
        const chips = page.locator('#chips .sc-chip');
        await expect(chips).toHaveText(['All', 'DMs', 'Pending']);
        expect(await chips.evaluateAll(els => els.map(e => [e.dataset.cf, e.getAttribute('aria-pressed'), e.classList.contains('active')]))).toEqual([['all', 'true', true], ['dms', 'false', false], ['pending', 'false', false]]);
        await page.locator('#cf-p').click();
        expect(await chips.evaluateAll(els => els.map(e => e.getAttribute('aria-pressed')))).toEqual(['false', 'false', 'true']);
        expect(await page.evaluate(() => [window.__picked, document.getElementById('dms-n').className])).toEqual([['pending'], 'sc-chip-badge hidden']);
    });
});
