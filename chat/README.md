# Sealed chat

A chat you can put on any static page: public rooms, private groups and private messages, with photos, stickers,
polls, replies, reactions and disappearing messages. There is no server of its own and no account: it talks to
ordinary Nostr relays, and a relay that carries it learns almost nothing.

It was built for [Toronto Skating](https://sunmoonron.github.io/skate/) and still runs there; this folder is the
same code with nothing of that app in it.

- `core/` the engine: relays (`pool.js`), sealing (`seal.js`), the word filter and proof of work (`guard.js`), what is
  kept beside the saved chat (`store.js`), catching up (`sync.js`), and the chat itself (`engine.js`). No DOM.
- `ui/` the interface: one view (`view.js`), its stylesheet (`chat.css`), and the small kit of menus, sheets and notices
  it draws with (`kit.js`).

## Putting it on a page

1. Set `window.SealedChat = { config: { ... } }`: what this app is called, its relays, its rooms, where it keeps things.
   Every entry is optional and listed at the top of `core/engine.js`.
2. Load, in this order: the NostrTools bundle (`assets/js/nostr.bundle.js`), `core/store.js`, `core/sync.js`,
   `core/guard.js`, `core/pool.js`, `core/seal.js`, `core/engine.js`, `ui/kit.js`, `ui/view.js`, and `ui/chat.css`.
3. `const chat = SealedChat.view.mount(element, { engine: SealedChat.engine, settings, host, ... })`, then
   `await SealedChat.engine.init()` and `SealedChat.engine.onUpdate(chat.Render.chatUI)`. What the view can be handed is
   listed at the top of `ui/view.js`.

The skating app is the worked example: `skate/projects/js/chat-host.js` is its configuration and the section "Chats
(v4.0 ...)" of `skate/projects/js/app.js` mounts the view. `skate/tests/chat-list.spec.js` mounts it on a bare page. A
single file that does all three steps, and a demo page, are planned.

There is one engine to a page, so one chat to a page.

### Its colours and sizes

Every colour is a custom property (`--sc-...`, at the top of `ui/chat.css`) on the chat's own element, with a light and
a dark set; dark is the attribute `data-sc-theme="dark"` (`chat.setTheme('dark')`). Many take the page's own variable
first where it has one (`--primary`, `--bg-white`, `--text` ...). `--sc-scale` is the text size: every size in the
sheet is multiplied by it. Nothing in the sheet reaches outside the chat's element and its layer (`#sc-layer`, where
menus and sheets are drawn).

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
- that a box has an end time, for disappearing messages;
- which boxes were later deleted (an unsend is a deletion request for specific boxes);
- a private message is two boxes sent close together (one for them, one for your other devices) and a photo is a
  run of parts.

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

## On the device

- The chat key, group secrets and recent messages are in the page's `localStorage` (names set by `storage` in the
  options); the outbox and the list of seen boxes are in IndexedDB. Nothing is encrypted at rest: any script the
  page runs can read them. **Put the chat only on pages whose scripts you trust, and give the page a strict
  Content Security Policy** (below).
- A backup is one JSON file (optionally locked with a password: PBKDF2-SHA-256, then AES-GCM).
- Photos are re-encoded on the device before they are sent (no camera data leaves with them).
- Words typed in public rooms can be checked by an outside word filter if the host turns that on; private
  conversations are checked on the device only.

## What the page must allow

The chat needs, in Content-Security-Policy terms: `script-src` and `style-src` for where its files are served
(`'unsafe-inline'` for styles: it sets a few style attributes, never inline scripts), `worker-src` for the same
place (the proof-of-work miner), `connect-src` for each relay (`wss://…`), and `img-src data: blob:` for photos. It
uses no cookies, no fonts or scripts from elsewhere, no analytics and no link previews.

A page that sets no policy works too, but then anything injected into that page can read the chat.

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
| an edit, a vote, "I'm going", a pin, a timer, a photo part in a group, an invite, a group moving to a new key | `{ type: 'react', e: '<a word, not on the palette>', <word>: 1, … }`: older apps drop a reaction they do not know |
| an unsend | `{ type: 'delete', to }`, then deletion requests (NIP-09) for the boxes, signed by their own one-time keys |
| a photo | parts `{ type: 'attach', id, part, of, mime, data }` in the second mailbox, then `{ type: 'image', id, mid }` |
| a group's public listing | kind 30142, addressable, signed by a key made for that listing, with 20 bits of work |

Things that must never change for an app that is already in use, because they enter a key, a hash or a stored id:
the two mailbox keys, the labels inside `core/seal.js` (they come from `ns` in the options), the size buckets, how a
group's id is made from its secret, the room passphrases, and the names of the storage keys.

`skate/tests/chat-compat.spec.js` runs the engine exactly as an earlier release shipped it against the current one,
both ways, through a relay simulated in the test: if it fails, phones that have not updated have stopped
understanding ones that have.
