// v3.28: a rink's phone number comes from the City's Parks and Recreation Facilities list (one row per location).
// Only a plain ten-digit number becomes a Call button; a failed read must not cost the rink list.
// v3.36: the City's live location file is read first (daily; it is what toronto.ca shows), and a rink the City
// gives no number for takes the one on its venue's own official page, read again from that page every week.
const { test, expect } = require('@playwright/test');
const path = require('path');
const pipe = require(path.join(__dirname, '..', '..', '..', 'fetch-skate-data.js'));

test.describe('phone numbers', () => {
    test('one plain number is kept, in one spelling; anything else is nothing', () => {
        expect(['416-396-4037', '416 396-4037', '(416) 396-4037', '416.396.4037', '1-416-396-4037', ' 416-396-4037 '].map(pipe.cleanPhone)).toEqual(Array(6).fill('416-396-4037'));
        expect(['None', '', null, undefined, '416-395-7584 ext 222', '416-395-7584 x222', '416-396-4037 / 416-396-4038', '311', 'call the centre', '416-396-40371'].map(pipe.cleanPhone)).toEqual(Array(10).fill(''));
    });

    test('the City\'s rows give a number per location id, the first one listed', () => {
        const rows = [
            { LOCATIONID: 100, ASSET_NAME: 'ALPHA ARENA', PHONE: '416-555-0100' },
            { LOCATIONID: 100, ASSET_NAME: 'ALPHA ARENA POOL', PHONE: '416-555-0199' },
            { LOCATIONID: 200, ASSET_NAME: 'BETA PARK', PHONE: 'None' },
            { LOCATIONID: 300, ASSET_NAME: 'GAMMA CC', PHONE: '416 555-0300' },
            { LOCATIONID: 'None', PHONE: '416-555-0000' },
            { PHONE: '416-555-0001' }
        ];
        expect(pipe.phonesByLocation(rows)).toEqual({ '100': '416-555-0100', '300': '416-555-0300' });
        expect(pipe.phonesByLocation(null)).toEqual({});
    });

    test('City rinks take their number (a folded rink from either of its ids); other towns\' rinks and stale numbers do not', () => {
        const rinks = [
            { locationid: '100', source: 'city' },
            { locationid: '200', source: 'city', phone: '416-555-9999' },                 // the City no longer lists one: it goes
            { locationid: '900', source: 'city', alsoIds: ['300'] },                      // listed twice by the City, folded: the other id has the number
            { locationid: 'ext-somewhere', source: 'external', phone: '905-555-0000' }
        ];
        const n = pipe.applyPhones(rinks, { '100': '416-555-0100', '300': '416-555-0300', 'ext-somewhere': '905-555-1111' });
        expect(n).toBe(2);
        expect(rinks.map(r => r.phone || null)).toEqual(['416-555-0100', null, '416-555-0300', null]);
    });
});

test.describe('numbers from the pages they are posted on (v3.36)', () => {
    const T0 = Date.parse('2026-12-09T12:00:00Z'), HOUR = 3600e3, DAY = 24 * HOUR;

    test('every number in a page\'s text is found, in one spelling; a fax line and an extension are not numbers to call', () => {
        const t = 'Tel: (905) 637-3555 Fax: (905) 637-4965 or 905.840.4041, +1 416-412-0404 and 905 640-1900. Staff: 416-251-5219 Ext. 1225. '
            + 'Rink line 905-615-3200 ext. R-I-N-K (7465). King City, Ontario L7B 1A1 (905) 833-5321';
        expect(pipe.phonesInText(t).map(f => f.phone)).toEqual(['905-637-3555', '905-840-4041', '416-412-0404', '905-640-1900', '905-833-5321']);
        expect(pipe.phonesInText('')).toEqual([]);
        expect(pipe.phonesInText(null)).toEqual([]);
        expect(pipe.phonesInText('2026-12-22 10:00, order 12345678901234, 1-800 only, 8:30 a.m. to 8:30 p.m')).toEqual([]);
    });

    test('a venue\'s own page: the number anywhere on it. A page of several venues: the first number after the venue\'s words', () => {
        const own = 'Century Gardens Recreation Centre Location 340 Vodden Street East 905.874.2814 Hours of Operation';
        expect(pipe.phoneOnPage(own, '905-874-2814')).toBe(true);
        expect(pipe.phoneOnPage(own, '905-874-2815')).toBe(false);
        expect(pipe.phoneOnPage('Nelson Arena Tel: 905-637-2552 Fax: 905-637-4960', '905-637-4960')).toBe(false);   // a fax line is not the number
        expect(pipe.phoneOnPage('Just a moment... Checking your browser before accessing the site.', '905-874-2814')).toBe(null);   // not the venue's page: it says nothing
        const list = 'Glen Abbey Community Centre - 1415 Third Line Get directions to Glen Abbey Community Centre - 1415 Third Line Phone: 905-815-5950 Amenities include a pool. '
            + 'Joshua\u2019s  Creek Arenas - 1663 North Service Road East Phone: 905-815-6111 Amenities. River Oaks Community Centre - 2400 Sixth Line Phone: 905-338-4186';
        expect(pipe.phoneOnPage(list, '905-815-5950', 'Glen Abbey Community Centre')).toBe(true);
        expect(pipe.phoneOnPage(list, '905-815-6111', "Joshua's Creek Arenas")).toBe(true);            // the page's curly apostrophe and double space
        expect(pipe.phoneOnPage(list, '905-338-4186', 'Glen Abbey Community Centre')).toBe(false);     // on the page, but another venue's
        expect(pipe.phoneOnPage(list, '905-815-5950', 'River Oaks Community Centre')).toBe(false);
        expect(pipe.phoneOnPage(list, '905-815-5950', 'Kinoak Arena')).toBe(null);                     // the venue is not on this page at all: it says nothing
        expect(pipe.phoneOnPage('McKinney Centre ' + 'x'.repeat(300) + ' 905-668-7765', '905-668-7765', 'McKinney Centre')).toBe(false);   // too far below the words
        // the Town names two lines for McKinney: the first one is the one to call
        const whitby = 'The McKinney Centre is open Monday to Sunday. Contact the administrative office at 905.668.7765 or the centre during evenings and weekends at 905.655.2203.';
        expect(pipe.phoneOnPage(whitby, '905-668-7765', 'McKinney Centre')).toBe(true);
        expect(pipe.phoneOnPage(whitby, '905-655-2203', 'McKinney Centre')).toBe(false);
    });

    test('the City\'s live files are read once a day, sooner for a new id; a file that fails keeps its last number; a bad day changes nothing', async () => {
        const files = { '31': { phone: '416-392-7686' }, '87': { phone: null }, '664': { phone: '416 395-7880' }, '70': { phone: '416-392-7804 ext 2' } };
        let calls = [];
        const get = async (url) => {
            const id = /locations\/(\d+)\/info\.json$/.exec(url)[1];
            calls.push(id);
            if (!files[id]) throw new Error('HTTP 404');
            return JSON.stringify(files[id]);
        };
        const ids = ['31', '87', '664', '808'];
        const first = await pipe.cityLivePhones(ids, undefined, { now: T0, get });
        expect(first.phones).toEqual({ '31': '416-392-7686', '664': '416-395-7880' });
        expect(first.fresh).toBe(true);
        expect(first.at).toBe('2026-12-09T12:00:00.000Z');
        expect(calls.slice().sort()).toEqual(['31', '664', '808', '87']);

        calls = [];
        const second = await pipe.cityLivePhones(ids, first, { now: T0 + 23 * HOUR, get });
        expect(calls).toEqual([]);                                   // inside the day: nothing asked
        expect(second.phones).toEqual(first.phones);
        expect(second.fresh).toBe(false);

        const third = await pipe.cityLivePhones([...ids, '70'], first, { now: T0 + HOUR, get });
        expect(third.fresh).toBe(true);                              // a rink id the last reading never asked about
        expect(third.phones['70']).toBeUndefined();                  // a number that needs an extension is not a number to call

        delete files['31'];                                          // its file cannot be read today
        files['664'] = { phone: '416-395-0000' };                    // the City changed this one
        const nextDay = await pipe.cityLivePhones(ids, first, { now: T0 + 25 * HOUR, get });
        expect(nextDay.phones).toEqual({ '31': '416-392-7686', '664': '416-395-0000' });

        const down = await pipe.cityLivePhones(ids, first, { now: T0 + 25 * HOUR, get: async () => { throw new Error('ENOTFOUND'); } });
        expect(down.failed).toBe(true);
        expect(down.phones).toEqual(first.phones);
        expect(down.at).toBe(first.at);                              // not stamped: the next run tries again
    });

    test('venue pages are read again once a week, each page once; shown, not shown and not readable are told apart', async () => {
        const table = {
            a: ['905-555-0001', 'https://town.example/arenas', 'Alpha Arena'],
            b: ['905-555-0002', 'https://town.example/arenas', 'Beta Arena'],
            c: ['905-555-0003', 'https://shut.example/c'],
            d: ['905-555-0004', 'https://own.example/d']
        };
        const pages = {
            'https://town.example/arenas': '<h2>Alpha Arena</h2><p>12 Main St</p><p>Phone: 905.555.0001</p><h2>Beta Arena</h2><p>Phone: (905) 555-0009</p>',
            'https://own.example/d': '<p>Call us: 905-555-0004</p><!-- old line: 905-555-9999 -->'
        };
        let calls = [];
        const get = async (url) => { calls.push(url); if (!pages[url]) throw new Error('HTTP 403'); return pages[url]; };
        const oks = (r) => Object.fromEntries(Object.entries(r.seen).map(([id, s]) => [id, s.ok]));

        const one = await pipe.checkVenuePhones(table, undefined, { now: T0, get, pause: 0 });
        expect(calls).toEqual(['https://town.example/arenas', 'https://shut.example/c', 'https://own.example/d']);
        expect(oks(one)).toEqual({ a: true, b: false, c: null, d: true });
        expect(one.unread).toEqual(['https://shut.example/c']);
        // the contradicted number is withheld; the unreadable one rests on the hand check
        expect(pipe.venuePhones(table, one.seen)).toEqual({ a: '905-555-0001', c: '905-555-0003', d: '905-555-0004' });
        expect(pipe.venuePhones(table, undefined)).toEqual({ a: '905-555-0001', b: '905-555-0002', c: '905-555-0003', d: '905-555-0004' });

        calls = [];
        const two = await pipe.checkVenuePhones(table, one, { now: T0 + 6 * DAY, get, pause: 0 });
        expect(calls).toEqual([]);                                   // inside the week: nothing asked
        expect(two.seen).toEqual(one.seen);

        table.b = ['905-555-0009', 'https://town.example/arenas', 'Beta Arena'];     // the entry is corrected by hand
        const three = await pipe.checkVenuePhones(table, one, { now: T0 + DAY, get, pause: 0 });
        expect(calls).toEqual(['https://town.example/arenas']);      // read at once, and only its page
        expect(oks(three)).toEqual({ a: true, b: true, c: null, d: true });
        expect(three.at).toBe(one.at);                               // the weekly round keeps its own date

        // a page that answers with something else (a browser check, a moved page) says nothing: the earlier readings stand
        const real = pages['https://town.example/arenas'];
        pages['https://town.example/arenas'] = '<h1>Just a moment...</h1><p>Checking your browser.</p>';
        const odd = await pipe.checkVenuePhones(table, three, { now: T0 + 8 * DAY, get, pause: 0 });
        expect(oks(odd)).toEqual({ a: true, b: true, c: null, d: true });
        expect(odd.seen.a.at).toBe('2026-12-09T12:00:00.000Z');
        expect(odd.unread).toContain('https://town.example/arenas');
        pages['https://town.example/arenas'] = real;

        calls = [];
        pages['https://shut.example/c'] = '<p>Tel 905-555-0003</p>';
        delete pages['https://own.example/d'];                       // down this week
        delete table.a;                                              // an entry taken out of the table
        const week = await pipe.checkVenuePhones(table, three, { now: T0 + 8 * DAY, get, pause: 0 });
        expect(calls.length).toBe(3);
        expect(oks(week)).toEqual({ b: true, c: true, d: true });
        expect(week.seen.d.at).toBe('2026-12-09T12:00:00.000Z');     // what its page said before still stands, with that date
        expect(week.seen.c.at).toBe('2026-12-17T12:00:00.000Z');
    });

    test('a venue\'s own number goes to any rink the City gives none for; the City\'s number wins where it has one', () => {
        const rinks = [
            { locationid: '100', source: 'city' },
            { locationid: '475', source: 'city' },                                        // a City rink its operator answers for
            { locationid: 'ext-a', source: 'external' },
            { locationid: 'ext-b', source: 'external', phone: '905-555-7777' }             // nothing vouches for it any more
        ];
        const n = pipe.applyPhones(rinks, { '100': '416-555-0100' }, { '100': '416-555-9999', '475': '416-251-5219', 'ext-a': '905-555-0001' });
        expect(n).toBe(3);
        expect(rinks.map(r => r.phone || null)).toEqual(['416-555-0100', '416-251-5219', '905-555-0001', null]);
    });

    test('the venue table: one plain number, an https page, and words to look after wherever one page serves two numbers', () => {
        const byPage = {};
        for (const [id, [phone, page, near]] of Object.entries(pipe.VENUE_PHONES)) {
            expect(pipe.cleanPhone(phone), id).toBe(phone);
            expect(page, id).toMatch(/^https:\/\/[a-z0-9.-]+\//);
            (byPage[page] = byPage[page] || []).push({ id, phone, near });
        }
        expect(Object.keys(pipe.VENUE_PHONES).length).toBeGreaterThan(60);
        for (const [page, list] of Object.entries(byPage)) {
            if (new Set(list.map(x => x.phone)).size > 1) list.forEach(x => expect(x.near, `${x.id} shares ${page}`).toBeTruthy());
        }
    });
});
