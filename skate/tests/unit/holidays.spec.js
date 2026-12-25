// v3.57: the week of Christmas 2026. Weekly hours were repeated straight through the holidays, even where the page itself
// called the day off ("No public skate on December 25th"); several towns had posted separate fall, holiday and winter
// sheets and only the first was read; two pages had been rebuilt. These are those pages, as served on 2026-12-23.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const pipe = require(path.join(__dirname, '..', '..', '..', 'fetch-skate-data.js'));
const V = require(path.join(__dirname, '..', '..', '..', 'skate-venues.js'));
const file = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
const TODAY = '2026-12-23', ctx = { today: TODAY, daysAhead: 14 };
const S = pipe.EXTERNAL_SOURCES;
const on = (list, date) => list.filter(s => (s['Start Date'] || s.date) === date);
const line = (r) => `${r['Start Date']} ${r['Start Time']}-${r['End Time']} ${r.Activity}`;

test.describe('the holiday calendar', () => {
    test('Ontario\'s holidays, the moving ones worked out, and the two eves', () => {
        const names = (list) => list.map(d => (V.holidayOf(d) || {}).name || null);
        expect(names(['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01'])).toEqual(['Christmas Eve', 'Christmas Day', 'Boxing Day', 'New Year\'s Eve', 'New Year\'s Day']);
        expect(names(['2027-02-15', '2027-03-26', '2027-03-28', '2027-05-24', '2027-07-01', '2027-08-02', '2027-09-06', '2027-10-11'])).toEqual(['Family Day', 'Good Friday', 'Easter Sunday', 'Victoria Day', 'Canada Day', 'the August civic holiday', 'Labour Day', 'Thanksgiving']);
        expect(names(['2026-02-16', '2026-04-03', '2026-05-18', '2026-09-07', '2026-10-12'])).toEqual(['Family Day', 'Good Friday', 'Victoria Day', 'Labour Day', 'Thanksgiving']);
        expect(names(['2026-12-23', '2026-12-28', '2027-01-02', '2027-03-29', 'nonsense', ''])).toEqual(Array(6).fill(null));
        expect(V.holidayOf('2026-12-24').stat).toBe(false);          // an eve is a working day: "no skate on stat holidays" does not close it
        expect(V.holidayOf('2026-12-26').stat).toBe(true);
    });

    test('what a page calls off, and nothing after it', () => {
        const at = (m, d) => V.inSeason(m, d, TODAY);
        const off = (t) => { const o = V.offDates(t, at); return [[...o.dates].sort(), o.stat]; };
        expect(off('Fridays 5:40pm-7:15pm - Starts October 2nd,2026 No public skate on December 25th and January 1st Saturdays 7:40pm-8:30pm - Starts October 3rd, 2026 No public skate on December 26th')).toEqual([['2026-12-25', '2026-12-26', '2027-01-01'], false]);
        expect(off('same days and times as above. No skating on Thursday March 18/27 It is mandatory for all public skaters')).toEqual([['2027-03-18'], false]);
        expect(off('Mondays 11:40am-1:00pm Starts September 28th, 2026 No Skate on Stat Holidays Parent & Tots')).toEqual([[], true]);
        expect(off('All programming is cancelled on December 24, 25 and 26. Capacity limit for skates may apply.')).toEqual([['2026-12-24', '2026-12-25', '2026-12-26'], false]);
        expect(off('Tuesday public skating resumes on September 8th, 2026. Helmets are not required on January 5')).toEqual([[], false]);
        expect(off('')).toEqual([[], false]);
    });
});

test.describe('weekly hours on a holiday', () => {
    const page = (text) => `<div class="entry-content"><p>${text}</p></article>`;
    const read = (key, text) => pipe.fetchScraped(key, S[key], { get: async () => page(text), today: TODAY });

    test('the Bolton arena: the days its page calls off are not listed', async () => {
        const text = 'General Public Free Skate Fridays 5:40pm-7:15pm - Starts October 2nd,2026 No public skate on December 25th and January 1st Saturdays 7:40pm-8:30pm - Starts October 3rd, 2026 No public skate on December 26th '
            + 'Adults Only Free Skate 18 + Mondays 11:40am-1:00pm Starts September 28th, 2026 No Skate on Stat Holidays Parent & Tots(4 and under) Free Skate Tuesdays 9:00am-10:00am Starts September 29, 2026 No Skate on Stat Holidays';
        expect((await read('bolton-public', text)).map(line)).toEqual(['2027-01-02', '2027-01-09', '2027-01-16'].flatMap((sat, i) => [`${sat} 19:40-20:30 Public Skating (Free)`, `${['2027-01-08', '2027-01-15'][i]} 17:40-19:15 Public Skating (Free)`]).filter(x => !x.startsWith('undefined')).sort());
        expect(on(await read('bolton-adult', text), '2026-12-28').length).toBe(1);
        const feb = await pipe.fetchScraped('bolton-adult', S['bolton-adult'], { get: async () => page(text), today: '2027-02-10' });
        expect(on(feb, '2027-02-15')).toEqual([]);                    // Family Day, a Monday
        expect(on(feb, '2027-02-22').length).toBe(1);
    });

    test('a page that says nothing about the holiday: listed, and marked as not vouched for', async () => {
        const rows = await read('grossman', 'Monday – 2pm – 3:50pm Tuesday – 2pm – 3:50pm Wednesday – 2pm – 3:50pm Thursday – 2pm – 3:50pm Friday – 2pm – 3:50pm Saturday – 7:30pm – 10pm Sunday – 2:15pm-4:15pm Additional hours may be added during holidays.');
        expect(on(rows, '2026-12-25').map(r => r.Holiday)).toEqual(['Christmas Day']);
        expect(on(rows, '2026-12-31').map(r => r.Holiday)).toEqual(['New Year\'s Eve']);
        expect(on(rows, '2026-12-28').map(r => 'Holiday' in r)).toEqual([false]);
    });

    test('Moss Park at its new address', async () => {
        const rows = await read('mosspark', 'Moss Park Arena offers free public skating two times a week • Tuesday: 12 – 1 pm • Thursdays: 1 – 2 pm Public skating will be running from September 2026 to April 2027 same days and times as above. No skating on Thursday March 18/27 It is mandatory for all public skaters to wear a helmet. Telephone : +1 416-392-1060');
        expect(rows.slice(0, 3).map(line)).toEqual(['2026-12-24 13:00-14:00 Public Skating (Free)', '2026-12-29 12:00-13:00 Public Skating (Free)', '2026-12-31 13:00-14:00 Public Skating (Free)']);
        expect(S.mosspark.url).toBe('https://mossparkarena.com/programs/skating/public-skating/');
        const march = await pipe.fetchScraped('mosspark', S.mosspark, { get: async () => page('Tuesday: 12 – 1 pm Thursdays: 1 – 2 pm No skating on Thursday March 18/27'), today: '2027-03-10' });
        expect(on(march, '2027-03-18')).toEqual([]);
        expect(on(march, '2027-03-25').length).toBe(1);
        expect(await pipe.fetchScraped('mosspark', S.mosspark, { get: async () => page('Tuesday: 12 – 1 pm'), today: '2027-06-01' })).toEqual([]);     // its season is September to April
    });

    test('rows kept after a failed read: dated once they are stale, never vouched for on a holiday; bookings are', () => {
        const row = (d) => ({ 'Start Date': d, Activity: 'Shinny Hockey' });
        const H = 3600000;
        const kept = pipe.keptAfterFailure([row('2026-12-25'), row('2026-12-28')], S.pickering, '2026-12-19T04:44:00Z', 100 * H);
        expect(kept.map(r => [r.StaleSince, r.Holiday])).toEqual([['2026-12-18', 'Christmas Day'], ['2026-12-18', undefined]]);
        expect(pipe.keptAfterFailure([row('2026-12-28')], S.pickering, '2026-12-23T04:44:00Z', 5 * H)[0].StaleSince).toBeUndefined();
        expect(pipe.keptAfterFailure([row('2027-01-01')], S['canlan-oakville'], '2026-12-23T04:44:00Z', 5 * H)[0].Holiday).toBeUndefined();
        expect(pipe.keptAfterFailure([{ ...row('2026-12-28'), StaleSince: '2026-12-01' }], S.pickering, '2026-12-23T04:44:00Z', 5 * H)[0].StaleSince).toBeUndefined();
    });
});

test.describe('several sheets at once', () => {
    const sheets = (key, files, today = TODAY) => pipe.expandWeekly(S[key], key, files.flatMap(f => pipe.readSheet(file(f), S[key])), today);

    test('Ajax: the holiday sheet\'s own dates, its cancelled days, youth shinny by grade, then the winter sheet', () => {
        const rows = sheets('ajax', ['towns/ajax-holiday-2026.txt', 'towns/ajax-winter-2027.txt']);
        expect(on(rows, '2026-12-23').map(line)).toEqual(['2026-12-23 08:00-09:20 Youth Shinny (Grades 5 - 8)', '2026-12-23 09:30-10:50 Youth Shinny (Grades 1 - 4)', '2026-12-23 11:00-12:20 Youth Shinny (Grades 9 - 12)',
            '2026-12-23 13:15-15:05 Public Skating', '2026-12-23 16:15-18:05 Public Skating', '2026-12-23 22:15-23:15 Adult Shinny']);
        for (const d of ['2026-12-24', '2026-12-25', '2026-12-26', '2027-01-01']) expect(on(rows, d), d).toEqual([]);
        const girls = on(rows, '2026-12-31').find(r => /Grades 5/.test(r.Activity));
        expect([girls.Activity, girls['Age Min'], girls['Age Max'], girls.Price]).toEqual(['Girls Only Youth Shinny (Grades 5 - 8)', 10, 14, 5.65]);
        expect(rows.some(r => /youth/i.test(r.Activity) && r['Age Min'] === 18)).toBe(false);
        // prices change with the sheet: $5.25 and $7.90 in December, $5.75 and $8.25 from January
        const price = (d, a) => on(rows, d).find(r => r.Activity === a).Price;
        expect([price('2026-12-27', 'Public Skating'), price('2026-12-23', 'Adult Shinny'), price('2027-01-03', 'Public Skating'), price('2027-01-05', 'Adult Shinny')]).toEqual([5.25, 7.90, 5.75, 8.25]);
        const feb = pipe.expandWeekly(S.ajax, 'ajax', pipe.readSheet(file('towns/ajax-winter-2027.txt'), S.ajax), '2027-02-08');
        expect(on(feb, '2027-02-15').map(r => r.Activity)).toEqual([]);          // "Parent & Tot … Unavailable Feb. 15"
        expect(on(feb, '2027-02-12').map(r => r.Activity)).toEqual(['Public Skating']);      // Sledge Shinny and Ticket Ice are off that Friday
    });

    test('Newmarket: fall is over, the holiday week has its own dates, winter follows', () => {
        const rows = sheets('newmarket', ['towns/newmarket-public.txt', 'towns/newmarket-holiday-2026.txt', 'towns/newmarket-winter-2027.txt']);
        expect(rows.filter(r => r['Start Date'] < '2027-01-04').map(line)).toEqual(['2026-12-23 13:00-14:50 Public Skating', '2026-12-27 13:00-14:50 Public Skating', '2026-12-28 15:00-16:50 Public Skating',
            '2026-12-29 15:00-16:50 Public Skating', '2026-12-30 15:00-16:50 Public Skating', '2027-01-02 18:00-19:20 Public Skating', '2027-01-02 19:30-20:50 Public Skating']);
        expect(new Set(rows.filter(r => r['Start Date'] < '2027-01-04').map(r => r.LocationName))).toEqual(new Set(['Magna Centre']));
        expect(rows.some(r => 'Holiday' in r)).toBe(false);                      // the sheet names each of those dates
        expect(on(rows, '2027-01-09').map(line)).toEqual(['2027-01-09 18:00-19:20 Public Skating', '2027-01-09 19:30-20:50 Public Skating']);
        expect(on(rows, '2027-01-05').some(r => r.LocationName === 'Ray Twinney Recreation Complex')).toBe(true);
        const shinny = sheets('newmarket-shinny', ['towns/newmarket-shinny.txt', 'towns/newmarket-shinny-winter-2027.txt']);
        expect(shinny.length).toBeGreaterThan(20);
        expect(shinny.every(r => r['Start Date'] >= '2027-01-04')).toBe(true);
    });

    test('a day two sheets cover goes to the one for the shorter time', () => {
        const rule = (doc, start) => ({ venue: 'Magna Centre', activity: 'Public Skating', weekday: 'Monday', start, end: '20:00', from: doc.from, to: doc.to, doc });
        const rows = pipe.expandWeekly(S.newmarket, 'newmarket', [rule({ from: '2026-09-01', to: '2027-03-31' }, '18:00'), rule({ from: '2026-12-21', to: '2027-01-03' }, '15:00')], TODAY);
        expect(rows.map(r => `${r['Start Date']} ${r['Start Time']}`)).toEqual(['2026-12-28 15:00', '2027-01-04 18:00', '2027-01-11 18:00', '2027-01-18 18:00']);
    });
});

test.describe('pages that changed shape', () => {
    test('Pickering: a table per program, dates in place of weekdays, cancellations at the foot, free until its fees start', () => {
        const rows = pipe.expandWeekly(S.pickering, 'pickering', pipe.parseProgramTables(file('towns/pickering-2026-12-23.html'), S.pickering, TODAY), TODAY);
        expect(rows.filter(r => r['Start Date'] <= '2026-12-30').map(line)).toEqual(['2026-12-23 11:00-13:00 Public Skate', '2026-12-23 11:00-13:00 Shinny Hockey', '2026-12-28 11:00-13:00 Public Skate', '2026-12-28 11:00-13:00 Shinny Hockey',
            '2026-12-29 11:00-13:00 Public Skate', '2026-12-30 11:00-13:00 Public Skate', '2026-12-30 11:00-13:00 Shinny Hockey']);
        for (const d of ['2026-12-25', '2027-01-01']) expect(on(rows, d), `${d}: this is where shinny was still listed`).toEqual([]);
        expect(on(rows, '2027-01-08').map(r => r.Activity)).toEqual(['Shinny Hockey']);       // "Cancelled: Fridays; Jan 8": the public skate that night is off
        expect(on(rows, '2027-01-15').map(r => r.Activity).sort()).toEqual(['Public Skate', 'Shinny Hockey']);
        const at = (d, a) => on(rows, d).find(r => r.Activity === a);
        expect([at('2026-12-23', 'Public Skate').Paid, at('2026-12-23', 'Shinny Hockey').Price, at('2027-01-03', 'Public Skate').Paid]).toEqual([false, 5.15, false]);
        expect([at('2027-01-05', 'Daytime Skate').Price, at('2027-01-05', 'Parent & Child Skate').Price, at('2027-01-04', 'Shinny Hockey').Price]).toEqual([4.69, 4.69, 7]);
        expect(at('2027-01-04', 'Shinny Hockey')).toMatchObject({ 'Age Min': 16, LocationName: 'Don Beer Arena', Paid: true });
        expect(at('2027-01-05', 'Daytime Skate').LocationName).toBe('Chestnut Hill Developments Recreation Complex');
    });

    test('Whitby: its one-off holiday skates, free ones free, and a date with the wrong year read by its weekday', () => {
        const rows = pipe.expandWeekly(S.whitby, 'whitby', pipe.parseWhitbyPage(file('towns/whitby-2026-12-23.html'), S.whitby), TODAY);
        const free = rows.filter(r => r.Activity === 'Free Holiday Skate');
        expect(free.map(r => `${r['Start Date']} ${r['Start Time']} ${r.LocationName}`)).toEqual(['2026-12-23 13:00 Iroquois Park Sports Centre', '2026-12-29 14:00 Fieldgate Sports Complex', '2026-12-31 12:30 Iroquois Park Sports Centre', '2027-01-03 11:15 McKinney Centre']);
        expect(free.every(r => r.Paid === false && /^Free, sponsored by/.test(r.PriceNote) && !('Holiday' in r))).toBe(true);
        expect(rows.filter(r => r.Activity === 'Recreational Holiday Skate').map(r => r['Start Date'])).toEqual(['2026-12-28', '2026-12-30']);
        // its table does not call off the Friday lunch skate on Christmas Day: listed, not vouched for
        expect(on(rows, '2026-12-25').map(r => [r.Activity, r.Holiday])).toEqual([['Adult Skate', 'Christmas Day']]);
        expect(on(rows, '2026-12-24').some(r => r.Activity === 'Recreational Public Skate')).toBe(false);      // "December 24, 31" in its last column
    });

    test('Harbourfront: holiday hours under their weekday, one of them past midnight', () => {
        const r = V.READERS.harbourfront(file('venues/harbourfront-2026-12-23.html'), ctx);
        expect(r.state).toBe('open');
        const day = (d) => on(r.sessions, d).map(s => [s.start, s.end, s.note, s.unsure]);
        expect(day('2026-12-24')).toEqual([['10:00', '17:00', 'Christmas Eve hours', undefined]]);
        expect(day('2026-12-25')).toEqual([['10:00', '17:00', 'Christmas Day hours', undefined]]);
        expect(day('2026-12-31')).toEqual([['10:00', '23:59', 'New Year\'s Eve hours, open until 1:00am', undefined]]);
        expect(day('2026-12-26')).toEqual([['10:00', '23:00', undefined, undefined]]);          // the page names the 24th, 25th and 31st: this one is as usual
        expect(day('2026-12-28')).toEqual([['10:00', '22:00', undefined, undefined]]);
    });

    test('Harbourfront on the day itself: "Today" is written where the date was', () => {
        const page = file('venues/harbourfront-2026-12-24.html');
        const day = (html, today, d) => on(V.READERS.harbourfront(html, { today, daysAhead: 14 }).sessions, d).map(s => [s.start, s.end, s.note, s.unsure]);
        expect(page).not.toContain('December 24<');                             // the date is gone from the page
        expect(day(page, '2026-12-24', '2026-12-24')).toEqual([['10:00', '17:00', 'Christmas Eve hours', undefined]]);
        expect(day(page, '2026-12-24', '2026-12-25')).toEqual([['10:00', '17:00', 'Christmas Day hours', undefined]]);
        expect(day(page, '2026-12-24', '2026-12-31')).toEqual([['10:00', '23:59', 'New Year\'s Eve hours, open until 1:00am', undefined]]);
        // the next days, as the page will write them
        const xmas = page.replace('>Today<', '>Thursday, December 24<').replace('>Friday, December 25<', '>Today<');
        expect(day(xmas, '2026-12-25', '2026-12-25')).toEqual([['10:00', '17:00', 'Christmas Day hours', undefined]]);
        const eve = page.replace('>Friday, December 25<', '>Tomorrow<');
        expect(day(eve, '2026-12-24', '2026-12-25')).toEqual([['10:00', '17:00', 'Christmas Day hours', undefined]]);
        // the same page still served the morning after: Thursday's "Today" says nothing about Friday
        expect(day(page.replace(/<div class="rink-day-exception"><div class="rink-exception-date">Friday, December 25[\s\S]*?<\/div><\/div>/, ''), '2026-12-25', '2026-12-25')).toEqual([['10:00', '23:00', undefined, 'Christmas Day']]);
    });

    test('Evergreen: hours in the group titles, a remark beside a date, and today\'s closure notice', () => {
        const r = V.READERS.evergreen(file('venues/evergreen-2026-12-23.html'), ctx);
        expect(r.state).toBe('open');
        expect(on(r.sessions, '2026-12-23')).toEqual([]);                       // "Our skating rink is closed today, Dec 23rd"
        expect(on(r.sessions, '2026-12-25')).toEqual([]);
        expect(on(r.sessions, '2026-12-26')).toEqual([{ date: '2026-12-26', start: '10:00', end: '17:00', note: 'Free rentals available!' }]);
        expect(r.sessions.length).toBeGreaterThanOrEqual(9);
        const undatedNotice = file('venues/evergreen-2026-12-23.html').replace(/closed today, Dec 23rd/, 'closed today');
        expect(on(V.READERS.evergreen(undatedNotice, ctx).sessions, '2026-12-23')).toEqual([]);
        expect(on(V.READERS.evergreen(undatedNotice, ctx).sessions, '2026-12-24').length).toBe(1);
    });

    test('Gore Meadows: an accordion of weeks titled with their dates', () => {
        const r = V.READERS.bramptonGoreMeadows(file('venues/brampton-gore-meadows-2026-12-23.html'), ctx);
        expect(r.state).toBe('open');
        expect(r.season).toEqual({ from: '2026-12-21', to: '2026-12-27' });
        expect(r.sessions.length).toBeGreaterThan(20);
        expect(r.sessions.every(s => s.date <= '2027-01-03')).toBe(true);
        expect(new Set(r.sessions.map(s => s.activity.split(' –')[0]))).toEqual(new Set(['Shinny Drop-In', 'Public Skate', 'Family Public Skate']));
    });

    test('Brampton\'s holiday hours: a window per rink and date, and the rink\'s day is cut to it', async () => {
        const h = V.READERS.bramptonHoliday(file('venues/brampton-holiday-hours-2026-12-23.html'), ctx);
        expect(h.state).toBe('open');
        expect(on(h.sessions, '2026-12-25').map(s => [s.venue, s.start, s.end])).toHaveLength(4);
        const row = (name) => `<tr><td>${name}</td><td>10 a.m. to 10 p.m.</td><td>Open</td><td>-</td></tr>`;
        const table = `<table><tr><th>Rink</th><th>Hours of Operation</th><th>Rink Status</th><th>Reason</th></tr>${row('Gage Park Outdoor Skating Recreational Trail')}${row('Boreham Park')}</table>`;
        const pages = { [S['brampton-outdoor'].url]: table, [S['brampton-outdoor'].holiday.url]: file('venues/brampton-holiday-hours-2026-12-23.html') };
        const out = await pipe.fetchVenue('brampton-outdoor', { ...S['brampton-outdoor'], also: [], retryMs: 0 }, { get: async (u) => pages[u], reader: async (n, body, c) => V.READERS[n](body, c), today: TODAY });
        const xmas = on(out.records, '2026-12-25').map(r => [r.LocationName, r['Start Time'], r['End Time'], r.Holiday || null]);
        // the City names the four rinks with holiday hours: Boreham is not one of them and keeps its own
        expect(xmas).toEqual([['Boreham Park Rink', '10:00', '22:00', null], ['Gage Park Skating Trail', '12:00', '19:00', null]]);
        // the holiday page down: the rinks stay listed, not vouched for
        const down = await pipe.fetchVenue('brampton-outdoor', { ...S['brampton-outdoor'], also: [], retryMs: 0 }, { get: async (u) => { if (u !== S['brampton-outdoor'].url) throw new Error('HTTP 503'); return table; }, reader: async (n, body, c) => V.READERS[n](body, c), today: TODAY });
        expect(on(down.records, '2026-12-25').map(r => r.Holiday)).toEqual(['Christmas Day', 'Christmas Day']);
    });

    test('Ford Performance: a month with no skates left says so', async () => {
        const events = ['05', '12', '19'].map(d => ({ day: +d, weekday: 'Saturday', title: 'Free Community Skate Courtesy of Ford', start: '17:15', end: '19:15' }));
        const run = (today) => pipe.fetchCalendarImage('fordperformance', S.fordperformance, { get: async () => '<a href="https://www.lakeshorearena.ca/wp-content/uploads/2026/11/December-1.png">x</a>', getBuf: async () => Buffer.from('png'), read: async () => ({ heading: 'December 2026', month: 12, year: 2026, events, notes: [] }), today, store: path.join(require('os').tmpdir(), `cal-${process.pid}-${today}.json`) });
        expect(await run('2026-12-23')).toMatchObject({ records: [], state: 'ok', note: 'Its December 2026 calendar has no skates left: the last one was on Dec 19. The next calendar is not up yet.' });
        expect((await run('2026-12-10')).records.length).toBe(2);
        expect((await run('2027-01-04')).state).toBe('pending');
    });

    test('YZD in the holidays: noon to five every day, Fridays too; and a semicolon in a calendar file is escaped', () => {
        const rows = pipe.manualRecords('yzd', S.yzd, TODAY);
        expect(on(rows, '2026-12-25').map(r => [r['Start Time'], r['End Time'], r.Holiday])).toEqual([['12:00', '17:00', undefined]]);
        expect(on(rows, '2027-01-08').map(r => [r['Start Time'], r['End Time']])).toEqual([['18:00', '22:00']]);
        expect(on(rows, '2027-01-05')).toEqual([]);
        expect(pipe.icsEsc('Pad 1; bring skates, helmet\nand a friend')).toBe('Pad 1\\; bring skates\\, helmet\\nand a friend');
    });
});

test.describe('Aurora: the weeks between two terms are on a page of their own', () => {
    const { rules, days } = pipe.parseAuroraHoliday(file('towns/aurora-holiday-2026.html'), S.aurora);
    const at = (date) => rules.filter(r => r.dates[0] === date).sort((a, b) => (a.start < b.start ? -1 : 1)).map(r => `${r.start}-${r.end} ${r.activity} @${r.venue.includes('Family') ? 'AFLC' : 'ARC'} ${r.price === 0 ? 'free' : r.price ?? '?'}`);
    test('both arenas, a row a day; the pool\'s, the gym\'s and the desk\'s tables are not ice', () => {
        expect(rules).toHaveLength(39);
        expect(rules.some(r => /swim|lane|aqua/i.test(r.activity))).toBe(false);
        expect(at('2026-12-29')).toEqual(['10:30-11:30 Senior Skate @ARC 3.37', '11:45-13:15 Adult Shinny @ARC 7.23', '15:45-16:45 Youth Shinny (14-15yrs) @ARC 7.23', '16:45-17:45 Parent & Child Stick & Puck @ARC ?']);
        expect(at('2026-12-24')).toEqual(['07:30-09:00 Men’s Shinny @ARC 7.23', '10:00-12:00 Public Skate @ARC free']);        // "*Free skate sponsored by Desjardins Days."
        // "11:30 a.m. 12:30 p.m." (their "to" is missing), and a note standing before the first starred line
        expect(at('2026-12-31')).toEqual(['07:30-09:00 Men’s Shinny @AFLC 7.23', '10:00-11:00 Public Skate @AFLC free', '11:30-12:30 Public Skate @AFLC free']);
        for (const shut of ['2026-12-25', '2027-01-01']) expect(at(shut)).toEqual([]);
        expect(rules.find(r => /16-17yrs/.test(r.activity))).toMatchObject({ ageMin: 16, ageMax: 17 });
        for (const v of Object.values(days)) expect([v.length, v[0], v[13]]).toEqual([14, '2026-12-19', '2027-01-01']);
    });
    test('on its days that page is the one that counts; before and after, the term\'s hours; when it cannot be read, they stand', async () => {
        const term = file('towns/aurora.html'), hol = file('towns/aurora-holiday-2026.html');
        const read = (today, holiday) => pipe.fetchAurora('aurora', { ...S.aurora, daysAhead: 21 }, { today, get: async (url) => { if (url !== S.aurora.holidayUrl) return term; if (!holiday) throw new Error('HTTP 503'); return holiday; } });
        const rows = await read('2026-12-14', hol);
        expect(on(rows, '2026-12-18').length).toBeGreaterThan(0);                       // the last week of fall, as before
        const mondays = on(rows, '2026-12-28').map(r => `${r['Start Time']} ${r.Activity}`).sort();
        expect(mondays).toEqual(['09:30 Parent & Child Stick & Puck', '11:45 Adult Shinny', '15:30 Youth Shinny (16-17yrs)', '16:30 Youth Shinny (11-13yrs)']);
        expect(on(rows, '2026-12-20').map(r => `${r['Start Time']} ${r.LocationName.includes('Family') ? 'AFLC' : 'ARC'}`).sort()).toEqual(['09:00 ARC', '10:00 ARC', '13:00 AFLC', '14:00 AFLC']);      // both pages have that Sunday: once
        expect(on(rows, '2026-12-31').map(r => r.Paid).sort()).toEqual([false, false, true]);
        expect(rows.some(r => 'Holiday' in r && r['Start Date'] < '2027-01-02')).toBe(false);     // the page names these days: certain
        expect(on(rows, '2027-01-02').length).toBeGreaterThan(0);                       // winter begins
        const alone = await read('2026-12-14', null);
        expect(on(alone, '2026-12-18').length).toBe(on(rows, '2026-12-18').length);
        expect(on(alone, '2026-12-28')).toEqual([]);
    });
    test('another page, junk, nothing: no rules, quickly', () => {
        const t0 = Date.now();
        for (const html of [null, '', '<h4>A.F.L.C.</h4><p>See you soon</p>', '<h4>A.R.C. - Holiday</h4>' + '<table><tr><td>'.repeat(40000)]) expect(pipe.parseAuroraHoliday(html, S.aurora)).toEqual({ rules: [], days: {} });
        expect(Date.now() - t0).toBeLessThan(3000);
    });
});

test.describe('what else a rink says: news, a banner, a town\'s notice, a city\'s list (Christmas Eve 2026)', () => {
    const EVE = '2026-12-24';
    const row = (date, start, end, more = {}) => ({ 'Start Date': date, 'Start Time': start, 'End Time': end, LocationName: 'x', PriceNote: '', ...more });
    const pages = (map) => async (url) => { for (const [k, v] of Object.entries(map)) if (url.includes(k)) { if (v instanceof Error) throw v; return v; } throw new Error(`HTTP 404 ${url}`); };
    const brief = (r) => r.records.map(p => `${p['Start Date']} ${p['Start Time']}-${p['End Time']}${p.Holiday ? ' ?' : ''}`);

    test('Leaside: three skates cancelled by a news post, one confirmed by it', async () => {
        const get = pages({ 'wp-json': file('venues/leaside-posts-2026-12-24.json') });
        const adults = ['2026-12-24', '2026-12-29', '2026-12-31', '2027-01-05', '2027-01-07'].map((d, i) => row(d, '11:00', '12:00', i === 0 || i === 2 ? { Holiday: 'x' } : {}));
        const a = await pipe.withNotices('leaside-public', S['leaside-public'], adults, EVE, { get });
        expect(brief(a)).toEqual(['2027-01-05 11:00-12:00', '2027-01-07 11:00-12:00']);
        expect(a.said).toEqual(['Thursday 11am adult public skating is cancelled on December 24th and 31st.', 'Tuesday 11am adult public skating is cancelled on December 22nd and 29th.']);
        const all = await pipe.withNotices('leaside-community', S['leaside-community'], [row('2026-12-26', '17:15', '19:15', { Holiday: 'Boxing Day' }), row('2027-01-02', '17:15', '19:15')], EVE, { get });
        expect(brief(all)).toEqual(['2026-12-26 17:15-19:15', '2027-01-02 17:15-19:15']);       // "from December 22nd through January 2nd:" is not a cancellation
    });
    test('two winters of that arena\'s posts: tournaments, a commercial shoot, another year\'s holidays', () => {
        const posts = JSON.parse(file('venues/leaside-posts-2026-12-24.json'));
        const of = (date) => { const p = posts.find(q => q.date.startsWith(date)), t = [p.title, p.content].map(c => V.lines(c.rendered).map(l => (/[.!?:]$/.test(l) ? l : l + '.')).join(' ')).join(' '); return Object.fromEntries([...V.noticeDays(t, { today: date, resolve: (m, d) => V.sinceWritten(m, d, date) })].map(([d, w]) => [d, w.off ? 'off' : 'on'])); };
        expect(of('2026-03-18')).toEqual({ '2026-03-21': 'off' });                               // "And we look forward to welcoming back our community skaters on March 28th"
        expect(of('2026-02-26')).toEqual({ '2026-02-28': 'off' });
        expect(of('2025-01-28')).toEqual({ '2025-02-02': 'off' });
        expect(of('2024-12-19')).toEqual({ '2024-12-22': 'on', '2024-12-29': 'on', '2025-01-05': 'on', '2024-12-24': 'off', '2024-12-26': 'off', '2024-12-31': 'off', '2025-01-02': 'off' });
        expect(of('2024-11-21')).toEqual({ '2024-11-26': 'off', '2024-11-28': 'on' });
        expect(of('2026-09-17')).toEqual({});                                                    // a job posting
    });

    test('the Bentway: opens at 5 that day because of the weather, on a banner; forgotten the next morning, it means nothing', async () => {
        const get = pages({ 'thebentway.ca': file('venues/bentway-home-2026-12-24.html') }), rows = [row(EVE, '12:00', '21:00'), row('2026-12-25', '12:00', '21:00')];
        const r = await pipe.withNotices('bentway', S.bentway, rows, EVE, { get });
        expect(brief(r)).toEqual(['2026-12-24 17:00-21:00', '2026-12-25 12:00-21:00']);
        expect(r.records[0].PriceNote).toContain('will open at 5pm today (Dec 24), due to weather');
        expect(brief(await pipe.withNotices('bentway', S.bentway, rows.slice(1), '2026-12-25', { get }))).toEqual(['2026-12-25 12:00-21:00']);
        const day = (text, today = EVE) => Object.fromEntries([...V.noticeDays(text, { today })].map(([d, { quote, ...w }]) => [d, w]));
        expect(day('The rink is closed today due to rain.')).toEqual({ [EVE]: { off: true } });
        expect(day('The rink will be closed tomorrow.')).toEqual({ '2026-12-25': { off: true } });
        expect(day('The skate trail will close early at 6pm tonight.')).toEqual({ [EVE]: { until: '18:00' } });
        expect(day('Opening of the rink is delayed until 2 p.m. today.')).toEqual({ [EVE]: { from: '14:00' } });
        for (const none of ['Skate rentals are closed today.', 'The rink is open today!', 'The pool is closed today.', 'The rink may close without notice in warm weather.', 'Skating lessons are cancelled today.', '']) expect(day(none)).toEqual({});
    });

    test('Whitby: the Town shuts every arena on Christmas Day and New Year\'s Day; the library\'s days and the pool\'s are theirs', async () => {
        const get = pages({ '/newsroom/': '<a href="/news/posts/calling-all-holiday-homes/">x</a><a href="/news/posts/2026-holiday-season-what-s-open-and-closed/">x</a>', 'open-and-closed': file('towns/whitby-open-closed-2026.html') });
        const at = (LocationName) => ({ LocationName });
        const rows = [row('2026-12-25', '12:00', '14:00', { ...at('Fieldgate Sports Complex'), Holiday: 'Christmas Day' }), row('2026-12-27', '13:00', '14:15', at('Fieldgate Sports Complex')), row('2026-12-31', '12:00', '14:00', { ...at('Iroquois Park Sports Centre'), Holiday: 'New Year\'s Eve' }),
            row('2026-12-31', '15:00', '16:30', at('Iroquois Park Sports Centre')), row('2026-12-31', '20:00', '22:00', at('Iroquois Park Sports Centre')), row('2026-12-31', '20:00', '22:00', at('McKinney Centre')), row('2027-01-01', '12:00', '14:00', at('Fieldgate Sports Complex')), row('2027-01-08', '12:00', '14:00', at('Fieldgate Sports Complex'))];
        const r = await pipe.withNotices('whitby', S.whitby, rows, EVE, { get });
        expect(brief(r)).toEqual(['2026-12-27 13:00-14:15', '2026-12-31 12:00-14:00 ?', '2026-12-31 20:00-22:00', '2027-01-08 12:00-14:00']);      // Iroquois closes at 4 that day; McKinney is not named
        expect(r.records[2].LocationName).toBe('McKinney Centre');
        expect(r.records[1].PriceNote).toBe('The town\'s notice for that day: “All Town recreation programs will be cancelled.”');      // still on the skating page: both are said
        // no such post (or last winter's): nothing changes
        expect((await pipe.withNotices('whitby', S.whitby, rows, EVE, { get: pages({ '/newsroom/': '<p>news</p>' }) })).records).toHaveLength(rows.length);
        expect((await pipe.withNotices('whitby', S.whitby, rows, '2027-12-24', { get })).records).toHaveLength(rows.length);
    });

    test('Celebration Square: on the City\'s own holiday list, open 10 to 10', async () => {
        const list = file('towns/mississauga-holiday-hours-2026.html'), rows = [row('2026-12-25', '10:00', '22:00', { Holiday: 'Christmas Day' }), row('2026-12-28', '10:00', '22:00')];
        expect(brief(await pipe.withNotices('mississauga-square', S['mississauga-square'], rows, EVE, { get: pages({ 'holiday-hours': list }) }))).toEqual(['2026-12-25 10:00-22:00', '2026-12-28 10:00-22:00']);
        const V1 = (html, today = EVE) => V.listedPlace(html, /celebration square.*rink/i, { today });
        expect(V1(list)).toMatchObject({ start: '10:00', end: '22:00' });
        expect(V1(list, '2028-12-24')).toBe(null);                                               // last winter's list
        expect(V1('<p>Outdoor rinks 2026</p>')).toBe(null);
    });

    test('George Bell: a poster on Instagram, entered by hand, replaces those days and no others', async () => {
        const cfg = S.georgebell, weekly = [['2026-12-24', '15:00', '16:00'], ['2026-12-24', '16:00', '17:00'], ['2026-12-26', '19:00', '20:00'], ['2026-12-29', '15:00', '16:00'], ['2026-12-31', '15:00', '16:00'], ['2027-01-02', '19:00', '20:00']].map(([d, s, e]) => row(d, s, e));
        const r = await pipe.withNotices('georgebell', cfg, weekly, EVE, { get: pages({}) });
        expect(r.records.map(p => `${p['Start Date']} ${p['Start Time']}-${p['End Time']} ${p.Activity || ''}`.trim())).toEqual(['2026-12-24 10:00-12:00 Family Skate: All Ages', '2026-12-26 19:00-20:00', '2026-12-29 15:00-16:00 Public Skating: Adults',
            '2026-12-31 12:00-14:00 Family Skate: All Ages', '2027-01-01 14:00-16:00 Family Skate: All Ages', '2027-01-02 19:00-20:00']);
        const jan1 = r.records.find(p => p['Start Date'] === '2027-01-01');
        expect(jan1).toMatchObject({ Source: 'georgebell', 'Location ID': 3488, Paid: false, LocationName: 'George Bell Arena', 'Day of Week': 'Friday' });
        expect('Holiday' in jan1).toBe(false);
        // over: nothing of it is left in January
        expect((await pipe.withNotices('georgebell', cfg, [row('2027-01-05', '15:00', '16:00')], '2027-01-03', { get: pages({}) })).records).toHaveLength(1);
    });

    test('McCormick: a construction site this winter says so, unless it lists skates again', () => {
        const why = (programs) => { const r = [{ locationid: String(S.mccormick.locationId), name: 'McCormick Arena' }]; pipe.addWhy(r, programs, { mccormick: { state: 'closed', note: 'No new schedule is posted.' } }, { mccormick: S.mccormick }); return r[0].why; };
        expect(why([])).toContain('closed for construction');
        expect(why([{ Source: 'mccormick', 'Location ID': S.mccormick.locationId }])).toBeUndefined();
    });

    test('a notice that cannot be read changes nothing', async () => {
        const rows = [row(EVE, '11:00', '12:00', { Holiday: 'Christmas Eve' })];
        for (const get of [pages({ 'wp-json': new Error('HTTP 503') }), pages({ 'wp-json': '<html>not json</html>' }), pages({ 'wp-json': '[]' }), pages({ 'wp-json': '[null,{"date":"x"}]' })]) expect(brief(await pipe.withNotices('leaside-public', S['leaside-public'], rows, EVE, { get }))).toEqual(['2026-12-24 11:00-12:00 ?']);
        const t0 = Date.now();
        V.noticeDays('the rink is closed on December 24 '.repeat(20000), { today: EVE }); V.townDays('<p>all town facilities will be closed on December 24. '.repeat(20000), { today: EVE }); V.listedPlace('<p>celebration square rink<p>open'.repeat(20000), /celebration/i, { today: EVE });
        expect(Date.now() - t0).toBeLessThan(4000);
    });
});

