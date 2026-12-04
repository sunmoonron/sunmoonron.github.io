// v3.28: a rink's phone number comes from the City's Parks and Recreation Facilities list (one row per location).
// Only a plain ten-digit number becomes a Call button; a failed read must not cost the rink list.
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
