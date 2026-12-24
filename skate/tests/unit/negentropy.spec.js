// The test relay's negentropy answer, checked against the library the app itself uses (NostrTools.nip77): the app's
// side of a reconciliation must come out with exactly the ids it lacks, and the ones only it has.
const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const { N, negIdList, negVarInt } = require('../relay-world');

const id = (n) => crypto.createHash('sha256').update('box ' + n).digest('hex');

test('a varint is base 128 with the high bit on every byte but the last', () => {
    expect(negVarInt(0)).toEqual([0]);
    expect(negVarInt(1)).toEqual([1]);
    expect(negVarInt(127)).toEqual([127]);
    expect(negVarInt(128)).toEqual([0x81, 0x00]);
    expect(negVarInt(300)).toEqual([0x82, 0x2c]);
    expect(negVarInt(16384)).toEqual([0x81, 0x80, 0x00]);
});

for (const [have, relay] of [[0, 5], [3, 5], [5, 5], [40, 300], [300, 40], [0, 0]]) {
    test(`a device holding ${have} boxes and a relay holding ${relay} (some shared) learn exactly what each lacks`, () => {
        const { Negentropy, NegentropyStorageVector } = N.nip77;
        const shared = Math.min(have, relay) > 2 ? Math.floor(Math.min(have, relay) / 2) : 0;
        const mine = Array.from({ length: have }, (_, i) => ({ ts: 1000 + i, id: id(i < shared ? 's' + i : 'm' + i) }));
        const theirs = Array.from({ length: relay }, (_, i) => ({ ts: 1000 + i, id: id(i < shared ? 's' + i : 'r' + i) }));
        const storage = new NegentropyStorageVector();
        mine.forEach(x => storage.insert(x.ts, x.id));
        storage.seal();
        const ne = new Negentropy(storage, 60000);
        ne.initiate();
        const need = [], extra = [];
        const sorted = [...theirs].sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : 1));
        const next = ne.reconcile(negIdList(sorted.map(x => x.id)), (x) => extra.push(x), (x) => need.push(x));
        expect(next).toBe(null);                              // one round: nothing more to say
        const mineIds = new Set(mine.map(x => x.id)), theirIds = new Set(theirs.map(x => x.id));
        expect(need.sort()).toEqual([...theirIds].filter(x => !mineIds.has(x)).sort());
        expect(extra.sort()).toEqual([...mineIds].filter(x => !theirIds.has(x)).sort());
    });
}
