# Sealed chat

A chat you can put on any static page: public rooms, private groups and private messages, with photos, stickers,
polls, replies, reactions and disappearing messages. There is no server of its own and no account: it talks to
ordinary Nostr relays, and a relay that carries it learns almost nothing.

It was built for [Toronto Skating](https://sunmoonron.github.io/skate/) and still runs there; this folder is the
same code with nothing of that app in it.

**[Try it](https://sunmoonron.github.io/chat/demo.html)**: a bare page with nothing but the chat on it.

- `sealed-chat.js` the one file a page includes. It loads the rest.
- `core/` the engine: relays (`pool.js`), sealing (`seal.js`), the word filter and proof of work (`guard.js`), what is
  kept beside the saved chat (`store.js`), catching up (`sync.js`), keys two people can both make (`meet.js`), and the
  chat itself (`engine.js`). No DOM.
- `ui/` the interface: one view (`view.js`), its stylesheet (`chat.css`), the small kit of menus, sheets and notices it
  draws with (`kit.js`), and QR codes (`qr.js`).
- `demo.html`, `demo.js` the page above.

## Putting it on a page

Copy two things to your site, keeping where they stand to each other: this folder as `/chat`, and
`/assets/js/nostr.bundle.js` (the only library it needs). Then:

```html
<div id="chat"></div>
<script src="/chat/sealed-chat.js"></script>
```
```js
SealedChat.mount('#chat', {
  app: 'my-club',
  rooms: { lobby: { name: 'Lobby', passphrase: 'my-club-lobby-2027' } }
});
```

or, with no script of your own (the settings are a block of JSON, which even the strictest policy lets be):

```html
<sealed-chat>
  <script type="application/json">
    { "app": "my-club", "rooms": { "lobby": { "name": "Lobby", "passphrase": "my-club-lobby-2027" } } }
  </script>
</sealed-chat>
<script src="/chat/sealed-chat.js"></script>
```

**A room is its passphrase.** Two pages that name the same `app` and the same phrase are in the same room, and anyone who
reads your page can read its rooms: they are public. Private groups and private messages are not.

`mount()` gives a promise of the chat: `{ engine, view, pool, open(kind, id), write(pubkey, name), share(dest, card),
setTheme(name), setTextSize(size), destroy() }`. `<sealed-chat>` has the same promise as `element.chat`, takes `app`,
`app-name`, `theme`, `text-size` and `base` as attributes, and fires `unread` (`event.detail` is how many) and
`chat-error`. There is one engine to a page, so one chat to a page. It takes the size your page gives its element, and
one of its own if your page says nothing.

| option | what it is | left out |
|---|---|---|
| `app`, `appName` | the app's id, and its name in words. The id makes its mailbox, its storage and its database, so never change it once people use it | `sealed-chat` |
| `rooms` | `{ key: { name, passphrase, emoji, desc, autoJoin } }`. `autoJoin: false`: it waits under New instead of being there from the start | none |
| `relays` | a list of `wss://` addresses, or `{ all, own, cleanup, auth }`. `own` is the one that keeps everything, if you run one | three public ones |
| `theme`, `textSize` | `auto`, `light` or `dark`; `m`, `l` or `xl` | `auto`, `m` |
| `words` | `{ list: () => [words], allow: [words], remote: [names] }`. The list is checked on the device, everywhere; `remote: ['profanity.dev']` has that service look at what is typed in public rooms (never private ones), with every `@name` taken out first | no filter |
| `names` | `{ adjectives, nouns, person, group }`: what a newcomer is called until they pick a name | English ones |
| `reactions`, `labels`, `extras` | the emoji to react with; the words of the menus; more under the `+` beside the message box | the chat's own |
| `cards` | message types of your own (below) | none |
| `stickers` | a sticker registry: `{ state, packs, has, url, label, words, packOf }` | no stickers |
| `storage` | what everything kept on the device is named after, or the names one by one | the app's id |
| `settings` | `{ get, set, note, onChange, formatWhen, formatTime }`, to keep the chat's settings with yours | its own store |
| `toast`, `onUnread`, `title`, `onOpen`, `onError`, `immersive` | your page's side of it: show a notice, hear how much is new, bring the chat on screen, hear of a file that would not load, a conversation opened or left | the chat's own, or nothing |
| `links` | `false`: the page's address is not looked at for invites (`#i=…`, `#k=…`, `#j=…`, `#c=…`), a person's own link (`#u=…`) or a device's (`#link=…`) | on |
| `base`, `lib` | where this folder is, and the NostrTools bundle | beside `sealed-chat.js` |

The rest of what the engine takes (`mailbox`, `ns`, `listing`, `pow`, `inbox`, `legacyUntil`, `backup` and so on) is
listed at the top of `core/engine.js` and may be given here too. What stands after the `?` in the address of
`sealed-chat.js` goes on every file it fetches: raise one number to have browsers fetch them all afresh.

The skating app is the larger example. It fetches the chat only when someone wants it and shares the page with a
schedule, so it does by hand what `sealed-chat.js` does (`skate/projects/js/chat-host.js`, and "Chats (v4.0 ...)" in
`skate/projects/js/app.js`).

### A card of your own

A message type your page draws, sent with `chat.share(...)`. Someone on a page that does not know the type sees `text`.

```js
SealedChat.mount('#chat', {
  app: 'my-club',
  cards: {
    match: {
      fields: { title: 80, when: 30 },              // all that is let in when one arrives, and how long each may be
      preview: 'A match', notify: 'shared a match', // its words in the list, and in a notification
      render: (m) => `<b>${escapeHtml(m.data.title)}</b> ${escapeHtml(m.data.when)}`
    }
  }
}).then(chat => chat.share({ kind: 'group', id }, { type: 'match', text: 'A match on Sunday', data: { title, when } }));
```

What arrives was written by a stranger: **escape everything `render` puts in the page.**

### Its colours and sizes

Every colour is a custom property (`--sc-...`, at the top of `ui/chat.css`) on the chat's own element, with a light and
a dark set. Many take your page's own variable first where it has one (`--primary`, `--bg-white`, `--text`,
`--border` ...), so a page that has those needs nothing more. `--sc-scale` is the text size: every size in the sheet is
multiplied by it. Nothing in the sheet reaches outside the chat's element and its layer (`#sc-layer`, where menus and
sheets are drawn).

## What a relay sees

Every chat event (a private message, a post in a group or room, a reaction, an edit, an unsend, a part of a photo,
a vote, an invite) leaves the device as one sealed box:

```
box    kind 1059, signed by a key used once, tagged with one mailbox key the whole app shares,
       its time drawn from the last two days
 └ seal   kind 13, signed by the author, encrypted to the reader (or under the group's key)
    └ note   unsigned: kind 14 (private message) or 42 (group post), the app's JSON,
             padded to one of seven sizes
```

So a relay holds a stream of same-shaped boxes in one mailbox. It does not see who wrote a box, who it is for, which
group it belongs to, what it says, or how many boxes any one person has sent or received. Nobody is ever asked for
"my messages": every device reads the whole mailbox and opens what its keys open. A device recognises its own boxes
without decrypting the rest: half of each box's nonce is a keyed checksum of the other half, so "is this mine?" is one
HMAC per group key and one key agreement for private messages.

What the outside still shows, said plainly:

- the address a box came from, and when it arrived (the box's own time is blurred; the moment of arrival is not);
- how many boxes one connection sent. Someone who also posts in a public room (whose key is public by design) can be
  tied to their connection by that relay, for as long as the connection lasts;
- that a box will end, for disappearing messages, and roughly when: the box says a time on a coarse grid (15 minutes to 6
  hours) and up to two steps late, drawn for each box. The real end travels inside, and devices go by that;
- a relay that reads a public room (its key is public) can still tie what was said there to the connection it came
  over, a face included: faces hide a person from the room's readers, not from the wire;
- which boxes were later deleted. An unsend is one request for each box, signed by that box's own key, sent a moment apart
  with a time from the last two hours. It covers every wording a message had, and a changed vote or "I'm going" deletes the
  one before it;
- a private message is two boxes sent close together (one for them, one for your other devices), and a photo is a run of
  boxes in the second mailbox. Each part has a key of its own and all are one size, so only the moment ties them together.

There is no forward secrecy: keys are long-lived, relays keep boxes, and a key stolen later opens what was said
before. "Disappearing", "unsend" and "remove someone" are requests that this app and honest relays honour, not
guarantees against a relay or a reader that kept a copy.

## Catching up

A device keeps a list of the boxes it has already looked at (their ids and times, in IndexedDB) and reconciles that
list with the relay's using [NIP-77](https://github.com/nostr-protocol/nips/blob/master/77.md) (negentropy): a few
short messages establish exactly which boxes are missing, and only those are fetched. A device that was away for a
summer gets everything it missed; one that was away for a minute downloads nothing twice. Relays without NIP-77 are
read the old way, by time window.

Boxes the main relay has not acknowledged wait in an outbox on the device and are sent again until it has them.

## Meeting points

Three things two devices can do with nothing but the shared mailbox and something they both know. One side seals a box
under a key made from that something; the other makes the same key and finds the box among everyone else's while reading
the mailbox a page at a time, as every device does. To a relay it is one more box, and picking it up asks for nothing in
particular, so **no relay can tell that an invite was used, or by whom**.

- **An invite code** (`XXXX-XXXX-XXXX`, or a link `#c=…` holding it) leads to a group's key without containing it: 60
  random bits, stretched (PBKDF2-SHA-256, 200,000 rounds) into the key of one box. The box carries an end of its own (a
  day, a week, four weeks), can be deleted early by either side, and is deleted after one use if it was made for one
  person. A plain invite link (`#i=…`) holds the group's key itself, so whoever ever sees it can join for good.
- **A second device** (`#link=…`, shown as a QR code): 32 random bytes. What waits under them is a backup, for ten
  minutes, on the main relay alone, and it is deleted once it has been used. From then on the devices keep each other in
  step with private messages to themselves: a group joined, made or left, a room gone into or out of.
- **A room from its name**: both sides hash the same words, or the same thing on the page (the skating app: a rink), into
  a room's key. Nothing is created, listed or announced. Anyone who knows or guesses the words can read it.

**A face for a room.** In a room the page opens with a timer (`ttl`), nobody writes under their chat key or their name.
Each person has a key and a name made for that room and that day, derived from their chat key (an HMAC, so every device
of theirs has the same, and nobody else can tell whose it is). A reader of every such room cannot tell that two faces
are one person, or who that person is in the main rooms. A day starts at four in the morning by the device's clock.
What is said about a message (a reaction, an edit, an unsend) comes from the face of that message's day, so an edit is
by the key that wrote. A face has no mailbox: nobody is written to in private, or invited, from such a room, and a block
on a face ends with it. The main rooms, rooms opened by their words, groups and private messages keep the chat key.

From the page: `chat.engine.openRoom({ key, name, emoji, ttl })` opens the room of something on it (`ttl` in seconds:
3600, 86400 or 604800, after which what was said there is gone).

## On the device

- The chat key, group secrets and recent messages are in the page's `localStorage` (names set by `storage` in the
  options); the outbox and the list of seen boxes are in IndexedDB. Nothing is encrypted at rest: any script the
  page runs can read them. **Put the chat only on pages whose scripts you trust, and give the page a strict
  Content Security Policy** (below).
- A backup is one JSON file (optionally locked with a password: PBKDF2-SHA-256, 310,000 rounds, then AES-GCM). The chat's
  own settings save one and put it back. A page with a place of its own for that calls `chat.engine.saveBackup(password)`
  and `chat.engine.restoreBackup(text, password)` (then loads itself again).
- Search looks through what is on the device, and asks nobody.
- Photos are re-encoded on the device before they are sent (no camera data leaves with them).
- Words typed in public rooms can be checked by an outside word filter if the host turns that on; private
  conversations are checked on the device only.

## What the page must allow

The chat needs, in Content-Security-Policy terms: `script-src` and `style-src` for where its files are served
(`'unsafe-inline'` for styles: it sets a few style attributes, never inline scripts), `worker-src` for the same
place (the proof-of-work miner), `connect-src` for each relay (`wss://…`), and `img-src data: blob:` for photos. It
uses no cookies, no fonts or scripts from elsewhere, no analytics and no link previews.

A page that sets no policy works too, but then anything injected into that page can read the chat. `demo.html` has the
whole line to copy. And mind what else stands at your address: to a browser, every page of one address (one scheme, host
and port) shares one storage, so a careless script on any of them can read the chat's key.

## The relay's side

Any relay that keeps kind 1059 works. The relay this was built against (a strfry) also checks, in its write
policy: the kind, a little proof of work (NIP-13, 8 bits on a box), that a box names exactly one of the app's two
mailbox keys, and a size limit. A second site that wants its own mailbox on such a relay needs its two mailbox keys
added there; sharing a mailbox with another site works without any change, and makes the crowd each box hides in
larger.

## What travels (for people changing the code)

Older versions of the app stay in use for a long time. The rule that has kept them working: **a new thing travels in
a form an older app drops without showing anything.**

| what | how it travels |
|---|---|
| a message | note content `{ type: 'chat', text, from \| fromName, toName, re: [ids], replyTo, sticker, exp, ms }` |
| a poll | `{ type: 'poll', text: 'Poll: …', poll: { q, opts, multi } }` (older apps show the text) |
| a card the host owns | `{ type: '<host type>', text, data }`; the host registers what `data` may hold |
| a reaction | `{ type: 'react', to, e: '<emoji on the palette>', on }` |
| an edit, a vote, "I'm going", a pin, a timer, a photo part in a group, an invite, a group moving to a new key, a note to one's own devices (`sync`) | `{ type: 'react', e: '<a word, not on the palette>', <word>: 1, … }`: older apps drop a reaction they do not know |
| an unsend | `{ type: 'delete', to }`, then deletion requests (NIP-09) for the boxes, signed by their own one-time keys |
| a photo | parts `{ type: 'attach', id, part, of, mime, data }` in the second mailbox, then `{ type: 'image', id, mid }` |
| a group's invite link | `#i=<secret>.<name>.<maker>`; with a password `#k=<id>.<locked secret>.<name>.<maker>`, the lock being PBKDF2-SHA-256 (200,000 rounds) of the password and the id. `#j=` (one round of SHA-256) is how it was before v4.3, and still opens |
| a group's public listing | kind 30142, addressable, signed by a key made for that listing, with 20 bits of work |
| what waits at a meeting point | a group box under the key made from the code: `{ type: 'code', secret, name, by, exp, once }`, or parts `{ type: 'link', part, of, exp, d }`. No older app has the key |

Things that must never change for an app that is already in use, because they enter a key, a hash or a stored id:
the two mailbox keys, the labels inside `core/seal.js` (they come from `ns` in the options), the size buckets, how a
group's id is made from its secret, the room passphrases, and the names of the storage keys.

`skate/tests/chat-compat.spec.js` runs the engine exactly as an earlier release shipped it against the current one,
both ways, through a relay simulated in the test: if it fails, phones that have not updated have stopped
understanding ones that have.
