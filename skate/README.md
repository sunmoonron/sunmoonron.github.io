# [toronto-skate](https://sunmoonron.github.io/skate/)

Toronto's public skating schedule with a community layer on top — group
chats, DMs, community-written guides, voting — running **entirely as a
static page**. No backend, no accounts, no database. City data comes from
JSON files committed by CI (and, since v3.1, cross-checked against
toronto.ca's *live* per-rink schedules); everything social rides on
[Nostr](https://nostr.com) relays over WebSockets — three public ones plus
the site's own; identity and history live in your browser's localStorage.

![The Map view: the rinks within 5 km of Nathan Phillips Square, nearest first](assets/img/toronto-skating-map.jpg)

To run it yourself:

- `node fetch-skate-data.js` (repo root) to grab the JSON files from the
  City of Toronto → `projects/data/`
- Host this folder as static files (GitHub Pages works as-is). Note that
  the community stack is loaded on demand from `../assets/js/nostr.bundle.js`
  — one level **above** this folder — so deploy the repo root, not just
  `/skate`.

---

## 1. The design in one paragraph

The app is three strictly separated layers. **Data** (`config.js`): every
repeated structure — tabs, filter chips, rooms, categories, menu labels,
routes — is a plain table in one object, `window.SkateConfig`. **Utilities**
(`ui.js`): parameterized DOM builders (chips, popovers, modals, delegation)
that turn those tables into markup. **Application** (`app.js`): a single
state object `S`, `Render.*` functions that iterate the config to generate
the UI, and `Actions.*` named intents wired through event-delegation
tables. Below that sits the network layer (the chat component in
[`/chat`](../chat/README.md) since v4.0, and `guides`) and the data layer
(`api`, `storage`, `settings`) which never touches the network layer.
Adding a room, a guide category, or a filter chip is a one-line config
edit; swapping the static config for an API payload before boot re-skins
the whole UI with zero markup changes.

```
┌────────────────────────── index.html (static shell, no inline JS) ─────┐
│                                                                        │
│  config.js ──► app.js ◄── ui.js          (presentation)                │
│  (data)        │  S / Render / Actions   (state → render → intents)    │
│                ▼                                                       │
│  /chat/ui  ◄── chat-host.js   guides.js   (social features)            │
│      │              │                                                  │
│      ▼              ▼                                                  │
│  /chat/core: engine, seal, guard (words + PoW), pool (relay pool)      │
│                                               │ WebSockets             │
│  api.js ◄── storage.js   settings.js          ▼                        │
│  (city data)  (cache)    (prefs)   nostr.mom / nos.lol / primal / own   │
└────────────────────────────────────────────────────────────────────────┘
```

Why this shape: the previous build kept all of this in a 1,700-line
`index.html` with hardcoded chip rows, three copies of the filter-group
logic, and user strings inside inline `onclick` handlers (which was an
actual XSS). Splitting data from rendering makes the repetition
declarative, kills the injection surface (all user content renders via
`textContent`-safe builders + delegation), and makes the HTML a ~500-line
shell whose only job is naming the mount points.

---

## 2. File-by-file

### Presentation layer

**`index.html`** — Static shell only; the only inline script registers the
service worker. The schedule panel (v3.2 "calm" layout) is: one search
field with Filters beside it, one switch (List · Calendar · Map), the
active-filter `#active-filters` pills, one `#status-data` line, the saved
countdown card, data warnings, then the list under day headers with a
"Show more" button, or the Map view in its place. Modal skeletons (first-visit setup,
filters sheet, what's-new, settings, QR, discover, invite, share),
the floating `#popover`, the pull-to-refresh indicator, and *empty
containers* that `app.js` populates from config at boot: `#view-tabs`,
`#filters-body`, `#rinks-list`, `#chat-filters`, `#guide-cat-filters`,
`#guide-cat-input`, `#settings-timefmt`, `#settings-theme`,
`#settings-sections`, `#settings-privacy`. The tab bar hides itself when
only the schedule is on. Script order at the bottom
matters: **config** → settings → favorites → api → time → geo → live →
weather → alerts → **ui** → calendar → map → tour → **app** → refresh.
The community stack (nostr bundle, `chat-host.js`, the files of
`/chat/core`, devchat, guides, profanity-list, and `/chat/ui` when the
Chats panel is first wanted) has no script tags: `app.js`
(`COMMUNITY_SCRIPTS`, `mountChat`) injects it the first time a community section,
an invite link or the feedback sheet needs it, so schedule-only visits
never download it, and switching both sections off closes the relay
sockets again. One exception since v3.32, stated in Settings: on a device
that already holds a chat key, and only while Allow DMs is on,
`projects/js/dmpeek.js` asks the site's own relay (no other) on arriving
and every ten minutes whether a DM is waiting: one read-only REQ, nothing
published, the count worked out on the device. A device with no chat key
still opens no socket at all. The `?v=` query params are the cache-busting mechanism —
bump them when you change a file, **including the lazy list in app.js**:
the service worker serves any `?v=` URL cache-first, so an unbumped
change never reaches returning visitors.

**`projects/js/config.js`** — `window.SkateConfig`, pure data, zero logic.
The tables and what consumes them:

| Table | Drives | Consumed by |
|---|---|---|
| `version`, `changelog` | The 🆕 What's new modal in Settings and the unseen-release dot on ⚙️ (this is the change ledger — there is no CHANGES.md) | `Render.bootstrap`, `Render.whatsNew` |
| `dataBase` | Optional alternate origin for the data JSONs (home server); `null` = committed copies | `SkateAPI.dataUrl` |
| `views` | The 3 tabs + which gets an unread badge | `Render.bootstrap`, keyboard `1..N` |
| `privacyToggles` | ✉️ Allow DMs / 🛡️ Cloud filter / notification buttons in Settings (👻 Invisible went in v3.48) | `Render.settings`, chat-v2, guides, moderation |
| `subTypes`, `cityOrder` | Age-group checkboxes under each category, and the city chip order in Filters | `Render.filters`, `P.subType`, `P.city` |
| `tourSteps` | Spotlight steps (selector, copy, `sec` for the auto-playing guide); hidden targets auto-skip | `tour.js` |
| `weatherSpots` | The pick-list behind the weather chip | `weather.js`, `Menus.weather` |
| `sourceInfo` | Per-source label, `verified` flag, `site` (the 🏛️ verify-link text) and footnote | `Render.programRow`, `officialSite` |
| `programTypes` | The categories in Filters (keyword matcher; `other` catches the rest) | `P.category`, `P.matchesTypes`, `Render.filters` |
| `activityTags` | Activity-name → colored badge (first keyword hit wins, so order matters) | `P.tagFor` |
| `days` | Day dropdown options | `Render.bootstrap` |
| `programActions` | The per-row button set (❤️ 📋) | `Render.programRow` |
| `chatFilters` | All/Groups/DMs/Muted chips, incl. their badge element ids | chips, `Render.conversations` |
| `rooms` | The default public rooms: name, passphrase, emoji, blurb, `autoJoin`, `defaultActive` | `chat-v2` (room list + first-run seeding) |
| `identity` | Adjective/noun pools for random display names | `chat-v2.initIdentity` |
| `guideCategories` | Guide chips, write-form select, category labels everywhere | `guides.js`, `app.js` |
| `timeFormats` | The 12h/24h segment in Settings | `Render.bootstrap`, settings |
| `actions` | Every context-menu label (with `{name}` templating + `danger` flag) | `Menus.*` via the `A()` resolver |
| `routes` | Hash prefixes `#p=` / `#guide=` → action names; anything else falls through to invite parsing | `Actions.route` |

`chat-v2.js` and `guides.js` read their tables from here **with inline
fallbacks**, so each module still works standalone if config is absent.

**`projects/js/ui.js`** — `window.SkateUI`, the consolidated utility belt:
`el(tag, attrs, children)` (a DOM builder where strings become text nodes —
user content can never inject markup; `html:` exists only for
caller-escaped strings), `escapeHtml`, `parseLocalDate` (avoids the
`new Date('YYYY-MM-DD')` UTC off-by-one), `mapsUrl`, `hueOf/hueDot/shortPk`
(deterministic per-pubkey color dot + `#abc123` tag so two "Skater"s are
visibly different people), `copyText` (Clipboard API with `execCommand`
fallback for iOS/http), `flash` (scroll-to + highlight), **`chips()`** (one
parameterized builder replacing the three hand-rolled filter-chip groups;
emits the exact `filter-chip`/`data-*` contract), `fillSelect`, `Popover`
(positioned context menus, closed on outside-click/scroll/resize),
`Modal` (open/close/any + overlay-click dismissal with an `onDismiss`
hook), and **`delegate(container, table)`** — one click listener per
container, a `[selector, handler]` table, first `closest()` match wins.
`toast(message, type, ms, onClick)` is the one-line notice. v3.57: it stands
at the bottom left, clear of every bar (it used to lie over the search box and
Filters and swallow their taps for 2 to 7 seconds); on whatever carries
`data-toast-floor` (a chat's message box); above a phone's keyboard; and at the
top left while a dialog is open, whose buttons are at the bottom.

**`projects/js/app.js`** — `window.SkateApp`, the application layer.
Internal structure:

- **`S`** — the single app-state object: the filters (`types` = per
  category `'all'` or a list of age sub-types, `cities`, `day`, `age`,
  `savedOnly`, `paidVisible`, `rinkScope`, `sort`, `nearRink`), the list
  `limit` ("Show more"), which guide/conversation is open, composer reply
  state, share context, pending deep-links, and the jump-pill
  bookkeeping. Types, cities, paid, scope and order persist via
  `SkateSettings`; day, age, saved-only and ended-shown are per visit.
  Module-owned state (messages, rosters, votes) stays in the modules; `S`
  is only what the *UI* needs to remember. **One key, one owner**: from
  v3.48 to v3.56 the search inside a chat kept its state in `S.search`, the
  schedule's search box; the next redraw of a chat set it to null and every
  filter threw from then on (it is `S.chatFind` now). The listeners of
  settings, alerts, geo, live and weather log what they catch, so a test's
  `noErrors()` sees it: that one had been caught in silence.
- **`P`** — program field helpers (the city JSON has inconsistent column
  names like `Activity` vs `Activity Title`) plus the classifiers:
  `category` (keyword table → hockey/leisure/…/other), `subType` (title
  words + age bounds → all/child/youth/adult/older/women — what the
  age-group checkboxes filter on), `city` (source-level label, else
  District) and `matchesTypes`. v3.47.2: `audience` (women, girls, ladies
  → 'women'; men, boys → 'men'; else, or both, 'open') and `ageGroup` (the
  age alone, whoever it is for). **Who** is a set of ticks per kind of
  skating that has more than one side (`S.who`, saved as `whoSel`): Open to
  all, Women & girls only, Men & boys only. Like the kinds of hockey: all on
  with the kind (nothing is left out), untick one to hide its sessions,
  untick all and the kind is off. Every session counts under its real age,
  whoever it is for (Adult includes women's shinny); counts come per side
  (`f.aud[side]`) and add up over the sides ticked. With a side unticked
  the sheet says whose ages these are (heading "Ages · women & girls only",
  a purple rule) and so do the pill and its menu's title. No tag on the
  cards (the user: the filter does that job). Saved before: only the old
  "Women & girls" age, or v3.47's switch on → Women & girls alone; that age
  with others → every side (`sanitizeWho`). v3.47's switch excluded women's
  sessions from the ages while off; the user wanted it inclusive.
- **`Render.*`** — DOM generation. `bootstrap()` builds everything the
  HTML used to hardcode; `pills` (active filters as removable pills, plus
  the standing ⭐ My rinks toggle), `filters` (the sheet, with live
  counts per category, age group and city), `status` (one line: count ·
  ✓/⚠️ freshness), `programs/programRow/showMore` (rows grouped under
  sticky day headers), `rinks` (map + nearest list + star toggles),
  `chatUI/conversations/activeChat/members/discoverRooms/sharePicker/
  mutedList/settings/notif`, `guides/guideDetail` (which builds the
  threaded comment tree: roots chronological, all descendants one visual
  level deep with a "↪ parent" marker, depth-first order). Renders are
  cheap full re-renders of a region; the one guard worth knowing is the
  **votes snapshot** — programs only re-render on chat updates when a
  vote actually changed, so typing in chat doesn't repaint the schedule.
  The schedule's list is the exception (v3.57, `drawRows`): each row's
  markup is compared with what it was and only the changed ones are made
  again, so an unfolded notice stays unfolded and a redraw is cheap. A card's
  buttons find their session through the card (`sessionOf`), never by an
  index. "Show all" (`S.flow`) makes 60 more as the end comes near.
- **Search (v3.57, `searchCheck`)** — title, kind, rink and its other names,
  street, area, city and postal code, folded to plain words (no accents,
  capitals, apostrophes). The words as typed first; if nothing at all reads
  like that, each on its own in any order. A search that finds nothing says
  why (`emptySearch`): the sessions are behind other filters (how many, one
  tap shows them for this visit), or the rink has none listed, with its
  page's own reason (`why` in rinks.json). The map's rink search says the same.
- **`Menus`** + **`A(id, vars)`** — context menus as ordered lists of
  action-ids; `A()` resolves the label template from `config.actions`,
  availability and handlers stay in code.
- **`Actions.*`** — every user intent as a named function
  (`applyFilters` over the pure `computeFiltered()`, `setType /
  toggleCity / setDay / setAge / setSort / setFlag / removePill /
  resetFilters`, `openRinks / useMyLocation / searchLocation /
  filterToRink / toggleMyRink`, `focusProgram` — which widens filters if a
  deep-linked program is hidden, then flashes it —, `openGuide`,
  `toggleGuideVote`, `sendCurrent`, `confirmInvite`, `route`, …). The
  delegation tables in `bind()` map `data-*` attributes to these.
- **`init()`** — boot sequence, see §3.

### Social / network layer

**Since v4.0 the chat is a component of its own, in [`/chat`](../chat/README.md)**
(what a relay sees, how it catches up, how to put it on another page). This
app is its first host: `projects/js/chat-host.js` says what the app is to it
(rooms, relays, storage keys, the cards of a shared session and a guide), and
the "Chats (v4.0 ...)" section of `app.js` mounts its view into the Chats
panel. `window.SkateChat`, `SkateNostr`, `SkateSeal` and `SkateMod` are the
component's parts under their old names.

The four files described next (`nostr-core.js`, `sealed.js`, `chat-v2.js`,
`moderation.js`, with `pow-worker.js`) are **frozen as v3.56 shipped them**:
nothing on the page loads them any more, but a tab opened before the update
still does, and `tests/chat-compat.spec.js` and `tests/chat-update.spec.js`
run them against the new ones. Delete them after 2027-01-31. What they say of
the format on the wire and of what is saved still holds; the code to change is
in `/chat/core`.

**`projects/js/nostr-core.js`** — `SkateNostr`, one shared relay pool for
the whole app (4 sockets total: `nostr.mom` (v3.44, in place of
`relay.damus.io`, which accepted sealed boxes but kept none), `nos.lol`,
`relay.primal.net` and the site's own `skate-relay.ronishbhatt.com` — a
strfry whose write policy admits only this app's kinds, each gated by the
same NIP-13 proof-of-work tiers the client mines, plus the site owner's
pin/mute lists; unmined events simply get an OK:false from it). Named
subscriptions replay automatically on
reconnect; exponential backoff (1s→30s); global event-id dedupe so the
same message from three relays renders once; `publish()` resolves `true`
once **any** relay ACKs (that's what the ✓/⏳/⚠ delivery ticks mean);
signature verification on every inbound event (v3.43: a sealed box, kind
1059/21059, is signed by a key used once, so only its id is checked; the
author's signature is checked inside); intentional-shutdown flag so
leaving doesn't spawn zombie reconnects. v3.43 options: `sub(..., { only:
[urls] })` asks those relays alone, `{ fresh: true }` dedupes within the
subscription instead of page-wide, `{ eoseAll: true }` reports every
relay's EOSE; `subOnce(..., { all: true })` waits for every relay asked
(an empty public relay used to end a history page early); `forget(ids)`
lets seen events through again.

**`projects/js/sealed.js`** (v3.43) — `SkateSeal`, the sealed chat format,
pure functions over `NostrTools`. Every chat event is a NIP-59 gift wrap:
a **kind 1059** box signed by a one-time key, its time drawn from the last
two days, tagged with one `p` shared by the whole app (`MAILBOX`; photo
parts go to `BULK` so the DM check can skip them). Inside, a **kind 13**
seal signed by the author, inside that the unsigned rumor (kind 14 DM to a
`p`, kind 42 post to a `g`) whose JSON is the app's payload, padded to a
fixed size so a box's size says nothing. DMs are NIP-44 to the recipient
(and a second copy to the sender); groups use the group key for the seal
and a key derived from it for the box. The last 16 bytes of each box's
NIP-44 nonce are an HMAC of the first 16 under the box's key, so a member
spots its own boxes for a few microseconds per group key and one ECDH for
DMs, and without the key nothing tells DMs, posts and groups apart.
(Presence pings, ephemeral **kind 21059**, went in v3.48: nothing is sent
or read for presence any more.) A box's one-time key is derived from the sender's key and the
message, so unsend can delete it (NIP-09) from any of the sender's devices
without anyone learning whose it was.

**`projects/js/chat-v2.js`** — `SkateChat`, the big one: groups, rooms,
DMs, presence, votes, invites, mutes, favorites.

- *Groups & rooms.* A group is a shared 32-byte secret. The group id is
  derived from the secret; message content is nip44-encrypted with a key
  derived from it, sealed (sealed.js) since v3.43; before, it went out as
  **kind 42** with a `#g` tag, which named the group. Public rooms
  are just groups whose secret is `sha256(passphrase)` of a passphrase
  printed in the config — public by construction, but identical
  machinery. Private groups get a **random** secret (this is why two
  strangers picking the same password no longer collide into one global
  group).
- *Invites.* Three hash formats: open `#i=<groupId>.<b64 secret>.<b64
  name>`; password `#j=<groupId>.<b64 nip44(secret, key(password))>.<b64
  name>` — the link alone mathematically cannot join a password group;
  and legacy bare 64-hex (treated as an open invite). All three open a
  confirmation modal; nothing autojoins from a URL.
- *First-run seeding.* On a device's first visit, every config room with
  `autoJoin: true` is joined silently and the `defaultActive` room
  (General Chat) becomes the open conversation. A persisted `seededRooms`
  flag makes this run exactly once, so leaving a room later is respected
  forever.
- *DMs.* Sealed since v3.43 (to them and a copy to me, so my own sent
  history survives a reinstall). Before: **kind 4** envelopes with nip44
  payloads indexed by `#p`, which showed every relay who wrote to whom.
- *Sealed reading (v3.43).* One subscription to the shared mailbox: every
  app reads every box and opens only its own (a queue works through them
  in 12 ms slices). A new device reads the last 30 days; after that each
  start re-reads from the last full read minus 3 days (box times are
  blurred by up to 2). The window counts as read only once our own relay
  has answered it, paging back past its 500-per-answer cap. Joining a
  group or changing key lets seen boxes through again (`rekey`).
- *Old-style events until the cut-off.* `SkateConfig.sealed.legacyUntil`
  (2027-02-01): apps that have not updated still send kinds 4/42/20104, so
  those are read from our own relay only, by kind, naming nobody.
- *Copy-over (v3.43).* Once per key on each device: every old chat event
  on our relay is read (naming nobody); each old DM this key sent or got
  and each old post it wrote is re-sent sealed with the original signed
  event inside (same id, time and signature; a DM I sent goes to them and
  me, one I got to me only); photos are put back together and re-sent in
  sealed parts under their old id; messages only this device holds get
  my own sealed record. A copy counts once it is read back from our relay.
  `MIGRATE_DELAY` (3 days) after the first confirmed copy, and after
  checking the copies again, the device asks the relays (NIP-09, signed by
  its key) to delete the old events it wrote, and nothing else. One tab at
  a time (`skate_migrate_lock`). Progress: `skate_chat_v8.migration`.
- *Presence: gone in v3.48.* Nobody is shown online, "here now" or last
  seen (the user: nobody needs that anxiety), and nothing is sent for it:
  no heartbeats, no goodbyes, no 👻 Invisible setting. Pings older apps
  still send (kind 21059 sealed, kind 20104 before v3.43) are neither asked
  for nor read. Rosters (members by name) come from what people write.
- *Time votes* were cut in v3.2; incoming `vote` payloads from older
  clients are ignored.
- *Edits (v3.45).* `editMessage()` sends `{type: 'react', e: 'edit',
  edit: 1, to, text}`: a reaction whose emoji is not on the palette, which
  every older app drops, so an edit never shows there as a new message.
  Only the author's own edit counts; the newest edit wins whatever order
  they arrive in; one that comes before its message waits for it
  (`pendingEdits`). The message keeps its id, and shows "edited".
- *Pending (v3.46).* A DM thread started by someone else is a request
  (`thread.request`) until this device answers in it or accepts it
  (`accepted`); threads saved before v3.46 count as accepted. Requests
  ring nothing (no notification, no unread count, nothing in dmpeek's
  badge), render photos as "hidden" and links as text, and are capped (50
  threads, 30 messages each). Block = mute + drop their requests and
  invites. Group invites are sealed DMs (no copy for the sender) encoded
  as an off-palette reaction (`{type: 'react', e: 'invite', invite: 1, g}`)
  that older apps drop; they wait in `state.invites` (newest per group, 30
  at most), are dropped with Allow DMs off, from blocked people, for groups
  already joined and for the default rooms.
- *Public groups (v3.46).* A custom group can be listed: an addressable
  **kind 30142** event (`d` = group id, `t` = `toronto-skating-group`,
  content `{v, name, secret}`) signed by a key derived from the lister's
  key and the group (`listing|<gid>`), so it cannot be tied to them, with
  20 bits of work (guide tier; our relay requires it). New lists them:
  work checked, id matches secret, clean name, the newest word per lister
  (an empty one withdraws only its own lister's listing). Hidden ones stay
  hidden on that device. Not moderated, and the app says so.
- *Photos in custom groups (v3.46).* Parts as off-palette reactions
  (`attach: 1`) under the group key in the photo mailbox; dropped in the
  five default rooms whoever sends them.
- *Disappearing messages (v3.46).* `setDisappearing()` sends an
  off-palette `ttlSet` reaction (newest wins, a line says who set it);
  while on, every payload carries `exp` and every box a NIP-40
  `expiration` tag (relays drop it then); devices sweep expired messages
  every 30 s. DMs and custom groups only.
- *Replies to several messages (v3.47).* A reply names what it answers by
  id only: `re`, 1 to 5 ids from the same conversation (`sanitizeRe`).
  Every reader draws the quotes from its own copy of each message
  (`Render.replyRefs`), never from words the replier sent, so a quote
  cannot be made up, an unsent or expired message stays gone and an edit
  shows as edited; anything not on the device reads "Earlier message".
  Apps before v3.47 get `replyTo: {id, from}` for the first one (no words).
  In the app: Reply on a message, "Add to reply" on more, ✕ on a line to
  take it out; a photo sent then is the reply (its ids ride the last part).
- *Removing people (v3.47).* A custom group is its secret, so removing
  someone moves the group to a new one. Only its maker can (`ownerOf`: the
  group's `owner`, set on creating and carried in invite links and invite
  DMs; else the single author of a "created the group" line). The maker
  posts one off-palette `move` reaction in the old group: the new group id,
  the new secret NIP-44-sealed to each member who stays (keyed by the first
  16 hex of their key; 50 at most, the maker's own key included so the
  maker's other devices move too) and the removed keys. A move onto a
  default room's key, onto the group itself, or onto a group the device is
  already in changes nothing there. Each app checks the
  sender is the maker, opens its own copy and carries the conversation over
  (`moveTo`: name, history, timer; the removed off the roster); a move from
  anyone else changes nothing. The removed get a line and a read-only group
  (`closed: 'removed'`); a member the maker's app did not know gets
  `closed: 'moved'` and is told to ask for a new invite. A move that comes
  in while the device is still reading back waits until the window is read
  (`heldMoves`), so the history it carries is whole. For 90 days the maker's
  app says the move again in the old group once a week (`echoMoves`), and
  v3.47's first start reads the whole month once (`fullOnce`), so members
  who were away still find it. Public groups cannot remove (anyone can join
  from the list). The removed keep what was said before; a member who
  stays away longer than the window stays behind and should be invited again.
- *v3.48: stickers, polls, going, pins, notifications, search, text size.*
  **Stickers** (`stickers.js`, `SkateStickers`): pictures in
  `assets/stickers/` (one WebP each, 320 px, about 20 KB) listed in
  `assets/stickers/stickers.json` (`id`, `label`, `emoji`, `v`), which the
  app reads: a new sticker is a picture and a line there, no code. To add
  one: draw it square on plain white (the first twelve came from Canva's AI,
  "Cora", one prompt each in one conversation so the jay stays the same
  bird), then on the server
  `nix-shell -p 'python3.withPackages (p: [ p.pillow ])' --run "python3 -I skate/tests/tools/sticker-prep.py add <id> '<Label>' '<emoji>' <picture>"`:
  the paper goes transparent, a white die-cut edge goes round the rest (so
  the dark letters read on a dark chat), the margins are trimmed, and the
  list gets the line (redoing an id raises its `v`, so phones fetch it
  again). `sticker-prep.py check` matches pictures and list; so does a test.
  The list is fetched with the app's version, so it changes with a release.
  *Packs (v3.49):* `stickers.json` names its packs (`id`, `name`, `tag`,
  `icon`), one tab each in the picker: the jay (no tag: "[LOL]"); Flake, a
  snowflake ("[Flake Chill]", frosty icy-blue letters); the Tower, a chibi
  Toronto tower with 90s cool ("[Tower Rad!]", hot pink and teal letters with
  a black outline); and a Toronto raccoon ("[Raccoon Mine!]", messy green and
  orange marker). Each pack has its own lettering, and the words sit somewhere
  different on each sticker (a speech bubble, a sign, the side, the trail of
  the action), never the same brown word over the head. Every pack has a
  "Let's skate!". `sticker-prep.py pack <id> '<Name>' '<Tag>' <icon>` makes a
  pack, `add … <pack>` puts a sticker in it, `remove <id>` takes out one that
  never shipped; the words in brackets must be unique across every pack (the
  tool and a test check). One Cora conversation per pack keeps its character
  the same; spell the words letter by letter in the prompt, or they come out
  scribbled. The tool reads each picture's own paper shade from its border, so
  a pale outline is not mistaken for background (Flake's first set leaked).
  The look follows what LINE and KakaoTalk users send most (LINE's 2025 usage
  review; the top packs Chiikawa, Milk & Mocha, Shimaenaga, Kakao's duck): a
  soft mochi jay, mostly white, a light blue cap that dips to a point so the
  face is a heart, a fluffy crest, a dark necklace, hatched pink blush, the
  whole body squashed, stretched or melted for the feeling, one short word in
  chunky letters, ice gags (an ice cube, a splat on the ice, an ice
  resurfacer: "Beep beep", never the trademark). Two drawn-in-code sets were
  turned down first. Every picture is fetched together when the chat code
  loads (the service worker keeps them), never one by one as messages show
  them, so the host cannot tell which sticker anyone looks at. A message
  carries only `sticker: '<id>'` plus its words in brackets, "[LOL]"
  (`SkateStickers.words`; v3.48.1, "😂 LOL" before), which an app shows where
  it cannot draw it (an app from before v3.48, an id its copy of the list
  lacks, a picture it cannot load): plainly a sticker, not typing, and one
  sticker per label (the tool and a test keep labels unique), so the words
  can stand for it later; a later pack names its own ("[Cat LOL]"). A sticker
  from the list with exactly its words skips the word filter (nothing
  typed; the third-party filter took "💫 Oof" for a swear, so Oof would not
  send in General, and it now never learns who sends stickers); other words
  under a sticker name are checked like any message.
  **Polls**: `{type: 'poll', poll: {q, opts (2-6),
  multi}}` with `Poll: <question>` as the words older apps show; votes,
  **I'm going** on a shared session and **pins** travel as off-palette
  reactions (`vote: 1, picks`, `going: 1, on`, `pin: 1, to, until, on`)
  that older apps drop. The newest vote of each person counts (several
  picks only where the poll allows); going is kept with the reactions under
  `__going` and never drawn as a chip; one pin per DM or custom group, the
  newest wins, `until` (unix s) or 0 for until unpinned; the default rooms
  take no pins. **Notifications** per conversation, this device only
  (`state.notif`): every message (DM default), mentions and replies (group
  default), or off for 8 hours, a week or for good; off also keeps it out
  of the unread totals. **Search** looks through the conversation's loaded
  messages on the device. **Chat text** size in Settings (`chatText`:
  m/l/xl → `body.chat-text-l/xl`). Several **joined/left** lines in a row
  are drawn as one (`Render.joinRun`).
- *Holding still (v3.48).* A room's member bar is remade only when what it
  shows changes (`Render.members` keeps a signature), and the chat header,
  hint and pinned line are written only when their words change. In v3.47
  every "here" or "bye" from anyone reordered the two names in the bar
  (online first, latest first), and a "bye" from someone who had only
  reacted took their chip away until their next "here": on a phone the
  names at the top of General kept flickering. Presence is gone, and a
  person's name is the one they wrote most recently (`trackMember` keeps
  `nameAt`), not the last to arrive: history comes newest first and from
  several relays, so a renamed person's old name used to come back.
- *Going at a time (v3.50).* "I'm going" stays one tap and asks nothing.
  Once you are going, a longer session offers Add your time: choices cut
  from the session itself (`SkateChat.goingSlots`: half hours up to two hours,
  hours up to twelve, longer steps past that, never more than twelve; none
  under 45 minutes or without an end time). Tap when you get there, then when
  you leave; or the whole time; or clear it ("Not sure when"). The going
  control carries `at: [from, to]` (minutes after midnight); a receiver keeps it
  only inside the session (`okAt`), and the newest word from each person wins
  (`goingAt[pk] = {at, ts}`), so a replay cannot undo a change. Older apps see
  plain going. The card lists each person with their span ("You 6–10 PM, Ann
  5–6 PM, Ben") and a strip of the session's times counts who is there in
  each, so spans of any length add up; the busiest is named. In a public room
  the picker says everyone there sees the time.
- *Where the thread stays (v3.49.1).* The scroll handler records whether
  the reader is at the bottom (within 4 px, `S.chatAtBottom`); a repaint
  follows new messages only then (it used to follow anyone within 80 px, so a
  small scroll up was pulled back down at the next update), never while a
  menu hangs from a message in the thread (moving the thread closed it), and
  always right after you send something (`S.followNext`). A photo decoding
  later only scrolls if you are still at the bottom. A message's menu opens
  from its bubble, not from the empty part of its row. Stickers keep their
  `<img>` through a repaint like photos (sending → sent flashed). The sticker
  picker is a column inside its popover: head and pack tabs stay, only the
  grid scrolls (a grid with its own height in a popover that also scrolled hid
  its last row on short windows). Menus and sheets are sized in `dvh` where
  the browser has it.
- *Lists, order and lookups (v3.51).* A conversation's messages are an array
  in time order (what the thread draws), kept so by binary insertion
  (`insertByTs`), not a sort per message. Beside it a `WeakMap` index finds any
  message by id, or an echo by its local id, at once (`SkateChat.msgById`): it
  is updated by insert, remove and trim, and rebuilds itself when its list was
  replaced, grew behind its back, or a message took its relay id in place
  (`renamed`). Unread counts start at the read mark (a binary search).
  Everything that travels is newest-wins by when it was written: reactions now
  too (`reactAt`; one taken back used to return when its older "on" came last,
  as history does), beside edits, votes, going, pins and names. What this app
  sends carries `ms` next to the sealed note's second, so a message, or a
  reaction and its undo, sent in the same second keep their order everywhere.
- *What comes in is cleaned (v3.51).* `cleanData` keeps only the fields a card
  is drawn from, as short strings (a time only when it is HH:MM), words to
  2000 characters, names to 24. Before, a shared session's `time` went into the
  page unescaped (anyone in General could run code in every reader's browser and
  read their chat key), and an `endTime` that was not text stopped the room
  drawing; a card's "Verify on …" named any link with the sender's own words
  (now the link's real host). The default rooms ignore renames and `system`
  lines sent into them (a system line shows no sender and has no mute). A
  stranger's `archive` record waits in Pending like a message. Someone muted
  cannot put invites in Pending or ring. Reactions are refused in a request
  (they told the sender you had read it, and accepted them) and in a closed
  group. A listed group's maker is only what its own record says: anyone can
  join one and post "created the group".
- *Group cards (v3.53, v3.54).* A link to a group of this app in a message
  (`#i=`, `#j=`, on this site's address only: `groupLinks`) is drawn as a card of
  that group (`Render.groupCard`), two a message at most, and its address is
  taken out of the words: the name, and Join or Open (`groupOf`). **No numbers
  and no "last active".** v3.53 counted people, messages and days for an
  afternoon; the user took them out the same day for the reason typing, seen and
  online went in v3.48: they make a quiet group look dead and give people
  something to keep up. So nothing is read for a card either: it is made of the
  link alone. Join on a card joins (only a password is asked for). In Pending a
  link stays text. Elsewhere (chat list, quotes, notifications) a link reads
  "Group: <name>" (`plainWords`), and the word filters, which are a third
  party's in public rooms and guides, get the name only (`wordsToCheck`): the
  link holds the group's key, and went along until then.
- *The edges of changing things (v3.56).* What is done here shows at once and
  is taken back if no relay takes it; each taking back undoes only itself
  (`after`: a time of its own for every change), so a first tap that fails late
  cannot undo the second. An unsend, a rename or an edit that did not go out is
  put back and said so: this phone never shows something the others do not see.
  A vote taken back is kept as "no picks", with its time, like a reaction (an
  older vote read later must not count again). A message that failed can be
  deleted (`discard`): gone at once, and unsent for everyone should it have
  landed, or be on its way, after all. Refused words (the send answers `null`)
  go back to the box with their reply, an edit stays an edit. The box belongs to
  its conversation (`boxFor`, `S.drafts`, memory only).
- *Leaving and coming back (v3.56).* Joining a group or main room left since the
  app was opened looks at every box again (`rekey(true)`): they were opened the
  first time, so it came back empty until a restart. Nothing said before you
  came back rings. A run of "joined" and "left" lines says where each person
  stands at the end ("Cal left and came back", `Render.joinRun`); your own lines
  say You, and show on your own phone at once (`sayLine`). The old link of a
  group that has moved leads whoever moved with it to where it is now.
- *A private group's link asks first (v3.54).* Whoever sees a group's link can
  join the group and read it. So posting one where everyone can read it (a main
  room, a public group, a guide or comment; a new message, an edit or a poll)
  asks once (`Actions.okToPost`): Keep it private is the default and leaves the
  words in the box. Not asked (`privateLinks`): a public group's link, one with a
  password (it opens nothing by itself), one that already stands in an open
  place, and anything said in a DM or a private group.
- *The page's policy (v3.52).* A Content Security Policy in `index.html`
  (GitHub Pages sends no headers of ours, so it is a `<meta>`, first in the
  head) is the second line behind the escaping: script files of this site run
  and nothing else does (no inline script, no handler attribute, no
  `javascript:`, no code made from text), frames, forms and `<base>` are off,
  and the page reaches only the addresses it names. So: **a new outside
  address goes into that line too**, `unit/wiring.spec.js` fails until it does
  (an address that is only ever a link goes on that test's list instead), and
  no inline `<script>` or `on…=` in markup. `lock.spec.js` writes real attack
  strings into the running page, with the policy and (to prove they are real)
  without it; also run by hand on WebKit and Firefox on 2026-12-18. The miner
  became a file (`pow-worker.js`; it was a blob: built from a string), and one
  that cannot start no longer leaves every send waiting: the work is done on
  the main thread. So is a message's own (a few hundred tries) when the miner
  is on a long job, listing a public group or publishing a guide (v3.54: all
  that was said meanwhile waited behind it). `gate.js` runs a build it has verified as a blob: script for
  the same reason. One address is one safe to a browser: every page under
  sunmoonron.github.io can read what this app keeps, so a page added there
  needs a policy as well (the root page has one; saved test pages must carry no
  code, a test checks).
- *Gone stays gone (v3.51).* Clearing a chat, deleting a conversation and
  declining a request or an invite note a time (`state.gone`; per chat key for
  DMs and invites). The relays still hold those boxes and every start reads the
  last days again, so without it they came back. Anything written after is new
  and shows; the other tab applies it too.
- *Sending again (v3.51).* A message is saved as it goes out, with its time on
  its own copy (`payload.stamp`, never sent). Retry, and the automatic resend
  after a reconnect or a restart, first ask the relays for its box (the box's
  one-time key is derived from the message): if one has it, it was delivered.
  Otherwise it goes again as the same message (same id, so nobody sees two), or
  as a new one once ten minutes have passed (an old time would land it above
  what people have already read, unseen).
- *The sticker picker's box (v3.51).* Every pack fills the same grid (three rows
  and a peek at the fourth, shrinking only on a short window), so changing packs
  moves nothing; a popover flipped above its button is held by its bottom edge
  (`Popover.open`), so one whose content changes height grows upward and stays on
  its button. The pack's name heads the picker and its tab is underlined in
  `--primary`; ← → step through the packs.
- *Painting the thread (v3.47.3).* `paintThread` keeps the element of every
  piece whose HTML did not change (keys: `m:<id>`, `a:<photo id>` for photos,
  day lines, the unread line), and a photo keeps its <img> even when its
  message changes (⏳ to ✓). A remade <img> is empty until it is decoded
  again, so rebuilding the list on each update made it jump: the flicker
  while a photo went out. A new photo keeps the thread at the bottom as it
  grows.
- *Photos in DMs (v3.45).* The 📷 button (DMs only) and a paste into the
  message box shrink the picture on the device (`SkateDev.shrink`, as the
  feedback sheet does) and send it with `sendDmImage()`.
- *Local-only niceties.* Favorites (`skate_favorites_v2`) and mutes
  (`skate_muted_v1`) never touch the network; muting filters messages,
  pings, and unread counts on your device only.
- *Persistence.* Everything lives under `skate_chat_v8` (messages capped
  at 200/group); a `v7` payload found at load is migrated in place,
  including rebuilding pubkey rosters from old messages.

**`projects/js/guides.js`** — `SkateGuides`, the community knowledge base
on standard public Nostr kinds:

- Guides are **kind 30023** (long-form, replaceable — edits by the same
  author replace in place) tagged `#t=tskate-guide` + a category tag.
- Comments are **kind 1111** tagging the guide root; replies add a second
  `e`-tag pointing at the parent comment — one subscription catches the
  whole tree because everything still tags the root.
- Votes are **kind 7 reactions**, `+` to vote and `-` to retract, counted
  as **latest-reaction-wins per pubkey**: every client, including a brand
  new visitor receiving events in arbitrary order, counts only people
  whose *newest* reaction is `+`. This needs zero relay cooperation
  (relays honor NIP-09 deletes inconsistently, which is why deletes were
  rejected as the mechanism). Equal timestamps — possible from legacy
  clients whose miner rewrote `created_at` (see moderation.js) — resolve
  deterministically in the retraction's favor so all clients converge.
- The interactions subscription re-issues (debounced) whenever the set of
  guide/comment ids grows, so votes on brand-new comments stream in live.
- Pinned guides come from **kind 30000/30001** lists signed by the site
  owner's pubkey.

**`projects/js/moderation.js`** — `SkateMod`, two unrelated jobs that both
gate publishing:

- *Profanity*: local word-boundary regex over `PROFANITY_LIST` (with leet
  normalization) as an instant hard block — the mandatory floor; remote
  APIs are consulted **only for public-room content and guides**, and
  only while the 🛡️ Cloud filter setting (`remoteModeration`, default on)
  is on — DMs and private groups are checked on-device only (privacy),
  and the composer says which applies right above the message box.
  `clean()` stars out matches when displaying others' messages.
- *Proof-of-work (NIP-13)*: spam costs CPU. Difficulty by event type:
  chat **8** bits, comment **12**, vote **16**, guide **20**. Mining runs
  in a Web Worker (main-thread fallback) using a **custom miner that
  never touches `created_at`** — the stock `nostr-tools` `minePow`
  rewrites `created_at` to "now" every second while mining, which
  destroyed the strictly-increasing timestamps that vote-retraction
  ordering depends on (a `+` and `-` mined in the same wall-clock second
  came out with equal timestamps, so other clients rejected the `-`).
  `eventPow()` on the receiving side honors only the difficulty the
  author *committed to* in the nonce tag, per NIP-13, so lucky hashes
  don't count.

### Data & preferences layer

**`projects/js/api.js`** — `SkateAPI`. Loads program data from
`projects/data/skating-programs.json` and caches metadata through
SkateStorage. Also exposes `getMetadata()` (the "Updated today/yesterday"
stamp) and `needsRefresh()`. **`dataUrl(file, bust)`** is the single
place every data consumer (programs, alerts, live check, rinks, meta)
builds its URL, so `configure({ dataBase })` (or `SkateConfig.dataBase`)
swaps the data origin for the whole app; any failure on the remote
origin falls back to the committed same-origin copies for the rest of the
session. (The old Firebase Storage branch and its `storageUrl` option were
removed in v2.2.)

**`projects/js/storage.js`** — `SkateStorage`, a lean localStorage cache
for the city data (`skate_` prefix): 1-hour TTL that also expires at the
next 8 AM (when CI refreshes), 2 MB size guard, quota-exceeded recovery,
and garbage collection on load. **Not** used for chat — chat has its own
persistence in `chat-v2.js`.

**`projects/js/settings.js`** — `SkateSettings`
(`skate_settings_v1`): `timeFormat` (12h/24h — every timestamp in the app
funnels through `formatClock/formatWhen`, so the toggle applies
everywhere at once), `displayName`, the persisted filter state, theme,
section visibility and privacy toggles (see the localStorage map). Fires
`onChange` so the UI repaints. `setAll({…}, { quiet })` (v3.57) changes several
at once: saved once, announced once or, for a caller that draws by itself, not
at all. One by one, a tap on Hockey drew the schedule eight times. (`experience` lingers from the retired
new-skater question and only grandfathers old installs past setup.)

**`projects/js/refresh.js`** — `SkateRefresh`, the cleverest small file:
lets any visitor request a city-data refresh *from a static page*. It
publishes a tiny Nostr note tagged `#toronto-skate-refresh` signed by a
throwaway key; a GitHub Action polls relays every ~30 min, sees the note,
refetches the city data, commits, and Pages redeploys. WebSockets aren't
subject to CORS, which is the whole trick. Asks "are you sure?" if the
data is under a week old.

**`projects/js/profanity-list.js`** — just `window.PROFANITY_LIST = [...]`.
Kept as a separate file so the word list never appears in readable source
diffs of logic files.

### v2.0 layer (alerts · geo · time · calendar)

**`projects/js/time.js`** — `SkateTime`. Every program time on the site
is *Toronto wall-clock*; this pins all comparisons to `America/Toronto`
via `Intl`, DST-safe, regardless of device timezone. `epoch(date, time)`
(memoized), `todayKey()`, and `status(p)` → `upcoming / soon / live /
ended` with minute counts — which powers the "Starts in 25m" / "On now ·
40m left" chips, the real end-time past filter (events vanish when they
*end*, not at midnight), and the date+time sort.

**`projects/js/alerts.js`** — `SkateAlerts`. Loads
`projects/data/alerts.json` (a CI snapshot of toronto.ca's live skate
alerts — that endpoint sends no CORS headers, so the browser can't fetch
it directly) and classifies per program: Status 0 closures flag a session
"likely cancelled" **only when the closed pad kinds cover every rink kind
at that location** (an outdoor pad hibernating for summer must not cancel
an indoor program — pad kinds come from rinks.json); Status 2 alerts stay
warnings unless the text clearly says the rink itself is closed and any
mentioned date range covers the program date. Deliberately deterministic:
every flag traces to a rule, and the full alert text is always shown so
the human decides.

Since v3.1 it also loads **`projects/data/live-check.json`** on the same
ticker: the pipeline's cross-check of every City session in the next two
weeks against toronto.ca's *live* per-location schedules (see the data
section). `liveFor(p)` / `isDropped(p)` expose the verdict, and
`forProgram()` returns a `closed` verdict with `live` set when the City
no longer lists a session or marks it cancelled — that outranks the
alert feed. Dropped sessions are struck out with a red flag, never count
as "upcoming", and carry a **Verify on toronto.ca ↗** link. The stats
line shows "· toronto.ca ✓ HH:MM"; a banner warns when the check is >8h
old.

**`projects/js/geo.js`** — `SkateGeo`. Loads `projects/data/rinks.json`
(all indoor + outdoor pads with coordinates), haversine distances, the
📍 locator (browser geolocation or Nominatim geocoding biased to the
Toronto viewbox; Canadian postal codes try Nominatim's exact postcode
search, then place the postal area from Photon's addresses, labelled
approximate), persisted user location, `nearest()` for the locator
modal and `distanceForProgram()` for the row badges / nearest sort.

**`projects/js/calendar.js`** — `SkateCalendar`, a pure renderer for the
week view: Monday→Sunday columns from the *current filtered* programs,
today highlighted and auto-scrolled into view, blocks styled by state
(paid gold, saved ring, alert struck, live pulsing). Click handling stays
in app.js via `data-pid` delegation. Careful: no `scroll-snap` on the
grid — a freshly created snap container re-snaps to its first column,
which silently undoes the scroll-to-today.

**`projects/js/live.js`** — `SkateLive` (v2.2). Live "spots left" for
paid venues, fetched by the BROWSER from DaySmart's CORS-open API (one
batched `filter[id__in]` request joined on the records' `ExternalId`,
TTL-throttled to 5 min, ≤60 ids). Renders as the 🎟 badge / "Registration
closed" chip on paid rows. Cross-origin failures are silent — the badge
just doesn't show.

### v3.0 layer (map · weather · tour · privacy)

**`projects/js/map.js`** — `SkateMap`. Interactive rink map: Leaflet is
VENDORED (`assets/vendor/leaflet/`) and lazy-injected on first open, so
non-map visitors download zero map bytes. OSM tiles (attributed); dark
mode re-inks tiles with a CSS filter. Pin popups come from app.js via
`configure({popupHtml,userPoint})` — same content/chrome split as the
calendar. Since v3.23 the map is a VIEW of the schedule (`#map-view`
inside the schedule panel; `S.mapMode`, never persisted), not a sheet:
the same search row, pills and day bar sit above it. Which rinks show
(`rinkFilter`: the cities, indoor/outdoor, the distance, the rink
search), what a pin looks like (`pinState`: its ice, filled when the
filters leave sessions there, a gold ring for "my rinks"), the "within N
km" ring (`radiusKm`) and how much of the canvas the pull-up rink list
covers (`inset`) all come from app.js. The rink list is `Sheet` in
app.js: over the map at three heights on a phone, a column beside it
when the view is 640px or wider.

**`projects/js/weather.js`** — `SkateWeather`. Open-Meteo current
conditions (30-min TTL, CC BY attribution) for the stats-line chip.
`spot()` is either a pick from `config.weatherSpots` (Scarborough, North
York, Markham, Mississauga… — chosen from the chip's popover, persisted
as `weatherSpot`) or, on 'auto', the user's saved 📍 location, falling
back to central Toronto.

**`projects/js/tour.js`** — `SkateTour`. Spotlight coach marks, two ways:
`start()` is the tap-through quick tour (runs once after first-visit
setup), `play()` the auto-advancing ~60-second guide with a progress bar
and Pause — both from Settings. Steps live in `config.tourSteps`
(missing/hidden targets auto-skip; `sec` sets the guide's dwell time).
Skip always outranks: first button in the card, Esc, tap on the backdrop.

**Markham (PerfectMind)** — `EXTERNAL_SOURCES['markham']` posts to the
city's own `ClassesV2` widget endpoint; records carry `ExtLocationKey`
(per-venue key) so one multi-venue calendar becomes many locations.
Adding a venue's coordinates = one line in `venues{}`. Privacy toggles
(✉️ DMs; 👻 invisible went with presence in v3.48) gate incoming DM
ingestion in chat-v2 via `SkateSettings`.

### v3.4 layer (the readable schedule)

**First visit.** No welcome form. `Actions.firstRun()` sets the defaults
once (cities `['Toronto']`, types leisure + figure, Guides and Chats off),
marks `setupDone`, and the spotlight tour starts after the first render
with Skip as the loudest button on its card. Community sections are
switched on in Settings.

**Top bar** carries the Paid switch (`#btn-paid`, gold when on), Refresh
(`#btn-refresh`, a silent `reloadData`; the City doorbell moved into the
status popover as "Ask for a fresh pull") and Settings. The toolbar's
third slot is a List / Calendar segmented switch (`#view-seg`,
`Actions.setCalMode`), so the current view is always visible.

**Pills.** A standing city pill comes first: tap it for a multi-select
popover (`Menus.cities`), its x clears to every city. Type pills work the
same way for age groups (`Menus.subTypes`): tap to pick Child & family,
Youth, Adult, Older adult; "Every age group" restores the whole type;
the Who ticks (v3.47.2) come before the ages, and with a side unticked
the pill reads "Hockey: Women & girls, …"; the x drops the type. The Where cities
also scope the Rinks list and the map pins (`rinkInScope`, passed to
`SkateMap.configure({ rinkFilter })`; "Show every city" is one tap in the
rinks view).

**Filters sheet.** Leisure, Figure and Hockey up front with an "Ages"
button that folds the age groups; the other types behind "More types";
When and Where; then a folded "More options" for age, ended sessions,
saved-only, dropped sessions and order. `S.expandedCats` and
`S.moreFilters` remember the folds for the session.

**Rows.** Two lines: title over the rink line, where the rink name is
the directions link (📍 name ↗), 📄 beside it opens the official page and
📝 (rare, `locationNotes`) toasts the rink note; city tag and distance
follow. Then a footer grid with the type badge (capitals + emoji), the
age pill and the price tag, ♡ and ⋯ on the right. Register/Details
appears as a third line only on paid rows that have it, the price note on
its own line. The ⋯ menu adds "Add this rink
to my rinks". The first card carries a one-time "tap ♡ to save" hint
(`heartHintDone` setting; a first save or "Got it" retires it).

**Calendar 2.0 (experimental).** Settings → Display → "Calendar 2.0"
swaps the week grid for `projects/js/calendar2.js`, a day planner: pick a
day, it is Morning / Afternoon / Evening, and every session is one plain
line (time, rink, kind · ages · price) with a heart. "By rink" groups the
lines under each rink, starred first and nearest next; today's ended
sessions fold away. Tap a line for the usual popover.

**One row per visible session.** Sources emit the same session under
several opaque ids (the City: one course number per pad at a two-pad
arena). `dedupePrograms()` in the pipeline collapses copies whose
source, location, date, start, end, title, ages and price match, keeps the
first row with `Copies`, and reports `counts.duplicatesRemoved` in
meta.json (shown in the status popover). `SkateAPI.dedupe()` applies the
same rule to whatever copy the browser loads, and a card at a multi-pad
arena with merged copies says "2 pads".

**toronto.ca is the ground truth.** City sessions the live cross-check
flags as missing or cancelled are hidden (`computeFiltered`,
`S.showDropped`, also excluded from the Filters counts), and live-only
sessions from `live-check.json`'s `extra[]` are merged into `S.programs`
as ordinary City rows (`mergeLiveExtras`, `LiveOnly: true`, address from a
sibling row or rinks.json). The status popover states both counts and
toggles the dropped ones back on. City locations that only exist in the
program rows (Scarborough Arena Gardens, Park Lawn Park) are geocoded
into `rinks.json` by the pipeline (`geocode-cache.json`).

**Rink alerts and multi-pad buildings.** A City alert that names one pad
of a building with several ("Rink 1 is temporarily closed", Don
Montgomery has two) is a warning flagged `padOnly`, never a cancellation:
the row says the session likely runs on the other pad and links the
City's text. Only whole-facility wording ("arena closed", "both rinks")
or a single-pad building can still produce "likely cancelled". The live
cross-check is independent of this: if toronto.ca's schedule drops a
session, it is hidden regardless of alerts.

**Settings** is three groups (Display, Learn and share, Community) with
one button style; modal overlays are neutral black so opening one dims
the page without shifting its hue.

### v3.5 layer (calendar that scales, one-tap calendar export)

**Calendar.** `calendar.js` renders a day strip (Mon 14 … Sun 20 with
counts; tap to scroll that column into view, the chip in view is
highlighted, today on wide screens) over the grid, a fading right edge
plus a visible scrollbar while columns hide off-screen, and week arrows
labelled "‹ Week" / "Week ›". Every session is its own block; the folded
"time blocks" for crowded days (v3.5–v3.5f) were tried and removed. The
minute re-render keeps the grid's scroll position (`S.calRenderedWeek`).
Text size never changes.

**Add to calendar** is one tap: Apple devices open a real https `.ics`
(`Actions.addToCalendar` → `openIcs`), Android opens the Google Calendar
template link, other desktops get the Google / Outlook / .ics popover.
The `.ics` files are pre-built per session by the home server (pipeline
`writeIcsFiles`, `ICS_DIR`; id = the favourites hash, mirrored in
`favouriteId`) and served at `https://skate-data.ronishbhatt.com/ics/<id>.ics`
as `text/calendar` with open CORS. Times are wall-clock with a
`VTIMEZONE` for America/Toronto, so Calendar shows "11:30 AM EDT" rather
than a GMT conversion. iOS opens the URL (it refuses top-level `data:`
URLs, which is why the old "Apple" option did nothing on phones); every
other platform fetches the file and saves it directly, no new tab, so the
same click can be repeated. Without the home server the client builds
the same file itself.

**Saved sessions** that have ended are removed on the minute tick
(`pruneEndedSaved`, `Favorites.remove` is silent), and the card above the
list shows every saved session on the soonest day, each row jumping to
its session.

**Data origin check.** `SkateAPI.pickOrigin()` fetches both `meta.json`
files before the first load and uses the committed copy when the home
server is unreachable or more than an hour behind it (a power cut leaves
the Dell serving whatever it last published; the GitHub cron keeps
moving). A manual Refresh re-checks.

**First visit** plays the auto-advancing guide (`SkateTour.play()`, pause
and skip on the card) instead of the tap-through tour.

### PWA (v2.2)

**`manifest.webmanifest` + `sw.js` + `assets/icons/`** — installable app
(CN-Tower-on-a-skate icon; the SVG master is rasterized to 512/192/180
PNGs). The service worker is deliberately boring: NETWORK-FIRST for every
same-origin GET with cache fallback — zero staleness while online, and
the last-loaded schedule stays browsable offline. Cross-origin requests
(relays, DaySmart, Nominatim) are never intercepted. Bump the `CACHE`
constant in sw.js on releases that must evict old assets.

### Styles

**`assets/css/style.css`** — the original base stylesheet. Deliberately
untouched: the refactor's contract is that every class/id/data-attribute
the old markup used still exists, so this file keeps working blind.

**`assets/css/style-v3.css`** — loaded last: everything from v2.0
onwards — alert banners, live chips, paid styling, the week calendar,
locator/my-rinks/what's-new, the v2.5 **"night rink" dark theme** (a full
token re-base under `body.dark-mode`, so any new light-hardcoded colour
needs an override here), the v3.0 weather/QR/map/winter/tour styles and
the v3.1 live-flag, verify-link, pull-to-refresh, privacy-line and guide
styles. Every new component gets its dark override in this file.

**`assets/css/style-additions.css`** — the v2 layer, loaded
*after* base so it wins ties: the panel accent system (ice-blue Programs /
violet Guides / amber Chats via `--acc-*` custom properties, 3px gradient
bars, tab underlines), the responsive layout overrides (**<768px** tabbed
via base styles; **768–1099px** re-tabbed, undoing base CSS's
all-panels-side-by-side desktop mode; **≥1100px** a deliberate 3-column
grid with Programs widest), clickability affordances (bordered icon
buttons with hover rings, member chips, `:focus-visible`), and all
new-component styles (conversation list, popover, reply bars, comment
threads, jump pill, hue dots), plus dark-mode fixes for colors the base
hardcoded. One landmine documented inline: never add an **unscoped**
`.view-panel { position: relative }` here — it overrides mobile's
`position: absolute` and collapses the scroll container (that was the
"can't scroll on my phone" bug).

### Data & other

**`projects/data/`** — `skating-programs.json` (the schedule: city
drop-ins **plus** external venues — five Canlan Sports rinks (York,
Etobicoke, Scarborough, Oakville, Oshawa) via the DaySmart API with live
prices; Markham, Vaughan, Brampton, Oakville and Burlington via their
PerfectMind booking calendars; Mississauga and Richmond Hill (Ed
Sackfield) via ActiveNet drop-in calendars; Oshawa's two city arenas via
its Intelligenz booking pages (kind `intelligenz`: a cookie-jar redirect
loop through the Queue-it gate, one server-rendered page per arena);
Whitchurch-Stouffville and Ajax from the PDFs their towns publish (kind
`pdf`: discovered from the listing page each run, `pdftotext -layout`,
a weekday-grid parser for Stouffville's sheet and a weekday-lines parser
for Ajax's flipbook, "Unavailable" dates honoured); Pickering from the
plain tables on pickering.ca (kind `html-grid`, `parseProgramTables`: a table per program with
its dates, cancellations at the foot, free until the fee list's own start
date); Moss Park Arena scraped from their site. Every scraped or PDF source is marked
`Unverified`. Researched and *not* wired: Richmond Hill's other arenas
only exist as weekly activity patterns, and Oshawa's Harman Park Arena
had no fall ice published (see `docs/data-sources/`)), `rinks.json` (every indoor/outdoor
pad with coordinates + kinds, feeds the locator and alert matching; `phone`
where one is officially posted: a City rink's from its live location file on
toronto.ca, behind it the City's open Facilities list, any other rink's from
the `VENUE_PHONES` table in the pipeline, copied by hand from the venue's own
page and read again from that page every week; never from a map listing.
A rink the City runs itself and posts no number for shows "Call 311" in the
app instead, the City's own advice: `cityLine` in config.js),
`phone-book.json` (what each phone source last said and when, so those reads
are not repeated every run; `node fetch-skate-data.js --phones-only` reads
them all again now),
`alerts.json` (toronto.ca service-alert snapshot — only rewritten when
content changes or the 2-hour heartbeat is due), **`live-check.json`**
(see below), `meta.json` (`lastUpdated` + per-source health). Written by
`fetch-skate-data.js` in CI; treated as read-only by the app.
External program records reuse the exact city field names plus
`Source / ExternalId / Paid / Price / RegistrationUrl / InfoUrl /
Unverified / Lat / Lng`, and since v3.57 `Holiday` and `StaleSince` when
nobody can vouch for a session (below) — adding a venue is a config entry in
`EXTERNAL_SOURCES` at the top of `fetch-skate-data.js` (an optional
`ANTHROPIC_API_KEY` secret upgrades the Moss Park scrape to an LLM parse;
the regex parser is the always-on fallback). `node fetch-skate-data.js
--only=stouffville,ajax` dry-runs the named sources and writes nothing —
the way to develop a parser. The two PDF sources need `pdftotext`
(poppler); the workflow apt-installs it, and without it they fail
cleanly and keep their previous rows like any other failed source.

**Holidays and pages that stop answering (v3.57) — the Christmas lesson.**
Weekly hours used to be repeated straight through the holidays: on 2026-12-23
the app listed shinny at Don Beer Arena and skating in Bolton on Christmas Day,
with "No public skate on December 25th" on the page. Now: a date the page calls
off is not listed (`offDates`: "No public skate on …", "No skate on stat
holidays"); a date it gives hours for is certain; any other session of a weekly
pattern that falls on a holiday (`holidayOf`: the public holidays, Easter's
days, Christmas Eve, Boxing Day, New Year's Eve) is kept with `Holiday: 'Christmas
Day'`. A town that posts several sheets at once (fall, holiday, winter) has all
of them read (`discover.all`), and on a day two of them cover the shorter one
wins. Some post the holidays on another page altogether: Aurora
(`holidayUrl`, `parseAuroraHoliday`) and Brampton (`holiday`); a town with
nothing listed for a holiday week is worth a look at its page. Rows kept because a source could not be read carry `StaleSince` after 36
hours. The app shows both as "Call to confirm" (`venueDoubt` in alerts.js), never
hidden, never plain. A rink with nothing listed carries its page's reason as
`why` (`addWhy`). Not to be trusted: a table a page hides (Brampton's outdoor
page has an old holiday table in an `ms-hide` block).

**What a rink says beside its schedule (`notices`, 2026-12-24).** The schedule
page holds the usual hours; what changes them is announced elsewhere, or in
words that only make sense that day. On Christmas Eve the app had Harbourfront
open until 10 (it closed at 5: on the day itself its page writes "Today" where
the date was), three Leaside skates cancelled in a news post, a skate in Whitby
on Christmas Day (the Town shuts every arena), the Bentway from noon (a banner:
"will open at 5pm today"), and George Bell's usual hours (its holiday skates were
a poster on Instagram). A source now lists where it announces changes, read after
its schedule by `withNotices`: `posts` (a WordPress news feed), `banner`, `town`
(a newsroom's "What's open and closed"), `list` (one place on a city's list of
holiday hours) and `hand` (dated sessions somebody read where no program can). The
texts are read by `noticeDays`, `townDays` and `listedPlace` in `skate-venues.js`.
A notice that cannot be read changes nothing. When a page names the holidays with
other hours, the ones it does not name are as usual.

**The live cross-check (`live-check.json`, v3.1) — the Malvern lesson.**
The City's open-data drop-in export is refreshed *weekly* and lags the
live registration system: on 2026-09-14 it still listed "Leisure Skate:
Adult" at Malvern five times that week while toronto.ca's own facility
page listed none, and a visitor travelled there for nothing. toronto.ca
renders its facility pages from per-location week feeds
(`/data/parks/live/locations/<id>/skate/info.json` → `weekN.json`,
served as UTF-16), so `fetchLiveCheck()` reads them for every City
location with sessions in the next 14 days and writes `flags`
(`"<LocationID>|<date>|<start>|<normalized title>"` → `missing` or
`cancelled` + the City's comment) plus `extra` (live-only sessions the
export lacks). It never flags on silence (an unreadable feed skips the
location), ignores sessions already over today, and rewrites the file
only on change or the 2-hour heartbeat. It runs in the full refresh and
in every light pass (`--alerts-only`). Since v3.4 the client treats it as
the ground truth: flagged sessions are hidden and `extra` sessions are
shown (see the v3.4 layer above).

**Workflow cadence, honestly.** `update-skating-data.yml` runs Sunday and
Friday mornings (the City refreshes its export mid-week). The listener
is scheduled `*/15`, but GitHub fires a low-traffic repo's cron only
about 7× a day (median gap ~3.3 h, worst ~7.5 h measured over two weeks,
every run successful) — so the alert and live-check stamps are hours
old, not minutes, and the client's stale banners are the honest signal.
A home-server daemon (§7) is the fix; the cron stays as the fallback.

**`../assets/js/nostr.bundle.js`** — the `nostr-tools` browser bundle
(keys, signatures, nip44 encryption, event hashing). Lives at the **repo
root**, shared with the parent site. Also `importScripts`-loaded into the
PoW worker.

**Change ledger** — `config.js` → `changelog` (rendered by the 🆕 What's
new modal in Settings, with a dot on ⚙️ for unseen releases). Root-cause
writeups live in the module headers.

---

## 3. Boot sequence & data flow

1. Scripts load in dependency order (see §2); nothing renders yet.
2. `SkateApp.init()` runs: `Render.bootstrap()` generates tabs/chips/
   options/segments from config → dark mode applied → `bind()` attaches
   all delegation tables → the first-visit setup sheet on a brand-new
   install.
3. `SkateAPI.getSkatingPrograms()` (cache-first) → `Actions.applyFilters()`
   → schedule renders. A pending `#p=` deep-link resolves here.
4. `SkateChat.init()`: load/migrate state → identity → derive room
   secrets → **seed default rooms if first run** → connect relays →
   subscribe (the sealed mailbox; until 2027-02 also the old kinds 42/4 on
   our relay). Every state change fans out
   through `onUpdate` → `Render.chatUI` (throttled to one repaint per
   animation frame).
5. `SkateGuides.load()`: subscribe kind 30023 by tag + owner pin lists;
   at EOSE, open the interactions sub (kinds 1111 + 7 by `#e`). Updates
   fan out to a rAF-debounced guides render.
6. `Actions.route()` handles the current hash and listens for changes.

Interaction flow is always the same shape: DOM event → delegation table →
`Actions.*` → module API (optimistic local update → PoW mine → sign →
publish → revert + toast on total relay failure) → module `notifyUpdate`
→ `Render.*`.

---

## 4. localStorage map

| Key | Owner | Contents |
|---|---|---|
| `skate_chat_v8` | chat-v2 | Groups, rooms, DM threads, secrets, active conversation, `seededRooms` flag (v7 migrates in place) |
| `skate_identity_v1` | chat-v2 | Your Nostr keypair + display name (this browser **is** your account) |
| `skate_favorites_v2` | chat-v2 | Saved program ids |
| `skate_muted_v1` | chat-v2 | Muted pubkeys (local only) |
| `skate_migrate_lock` | chat-v2 | v3.43: the tab copying old messages into sealed form, and since when (two minutes at most) |
| `skate_dmpeek_v2` | dmpeek | v3.43: what the DM check (Chats off) already looked at: box ids not ours, one line per message of ours (who, when), unsent ids |
| `skate_settings_v1` | settings | timeFormat, displayName, typeSel, cities, paidVisible, rinkScope, myRinks, sort, calMode, userLoc, theme, showGuides/showChats, setupDone, tourDone, dmsAllowed, chatText (v3.48), remoteModeration, weatherSpot, lastSeenVersion |
| `darkMode` | app | `'true'`/`'false'` |
| `skate_<dataset>` + `_meta` | storage | Cached city JSON with TTL |
| *(session)* `skate_seen_this_session` | app | Suppresses the guides-first redirect for returning "new skater" users within a tab session |

Clearing site data = a fresh identity. There is no recovery — that's the
tradeoff of accountless.

---

## 5. Extension recipes

- **Add a public room** — one entry in `config.rooms` with a *unique*
  passphrase. `autoJoin: true` if newcomers should be seeded into it
  (only affects devices that haven't seeded yet).
- **Change the first-visit defaults** — `Actions.firstRun()` in `app.js`
  (cities, types, which community sections start off).
- **Rink list rows** show address, indoor/outdoor and paid; the upcoming
  count lives on the Sessions button (disabled when there is nothing).
- **Add a guide category / activity category / age group / menu label**
  — add a row to the matching config table (`programTypes` keywords,
  `subTypes` — extend `P.subType` if a new group needs new words). The
  Filters sheet, pills and matchers follow.
- **Add a per-program button** — a row in `config.programActions` + a
  branch in the `program-list` delegation handler in `app.js`.
- **Add a price note** — `priceNote` (string or `price => string`) on the
  source in `fetch-skate-data.js` lands on each record as `PriceNote` and
  shows on the row, in shares and in calendar exports (Vaughan's
  "free for residents only" uses it).
- **Swap the data source** — set `SkateConfig.dataBase` (or call
  `SkateAPI.configure({ dataBase })` before boot) to another origin that
  serves the same five JSON files with CORS for this site; the committed
  copies remain the fallback and the offline copy. Or replace
  `window.SkateConfig` wholesale from a fetch — the renderers only ever
  read the object.
- **Add a Canlan facility** — one `EXTERNAL_SOURCES` entry (kind
  `daysmart`, its ice-rink `resourceIds` — their API ignores facility
  filters — coordinates, `registrationUrl`), a `SOURCES` line in
  `live.js` for live spots, and a `sourceInfo` row in config.
- **Add a PerfectMind city** — an `EXTERNAL_SOURCES` entry with `base`
  (org path included), `widgetId`/`calendarId` (from the city's booking
  page network calls), `windowDays` small enough that no window returns
  ~50 classes (their `ClassesV2` truncates windows silently and `page`
  skips ahead 14 days regardless — the fetcher uses the Date Range filter
  and re-fetches day by day when a window looks clipped), an `include`
  regex to keep only public skates, and `venues{}` for the rink
  inventory (coordinates also get learned from the feed's Address block).
- **Add an ActiveNet city** — kind `activenet` with the calendar id,
  category ids, centre ids and `programs` rules carrying price + ages
  (that API exposes neither).
- **Add a PDF-only town** — kind `pdf` with `discover` (listing page +
  one regex per hop to the PDF; `pdfUrl` as the fallback), `layout:
  'weekday-grid'` (a header row `Activity | Age | Monday … Sunday` per
  venue block, like Stouffville's sheet — tokens land in the column whose
  header centre is nearest, never in fixed slices) or `'weekday-lines'`
  (a weekday on its own line, then `time  activity  pad  Unavailable …`
  lines, like Ajax's), `programs` rules for names, ages, prices and
  `skip`, `venues{}` and `unverified: true`. Test with `--only=`; the
  season range on the sheet bounds the expansion, `grid.stopAt` ends the
  grid before the fee tables. `discover.all: true` when the town posts a
  sheet per season and one for the holidays: every match is read.
- **Add an Intelligenz booking site** — kind `intelligenz` with `base`,
  `venues{}` carrying each arena's `guid` (from its VenueClasses link),
  `activityMatch` to drop the yoga and pilates on the same page, and
  `programs` price rules; the fetcher keeps the Queue-it cookies across
  the redirect chain by itself.
- **Add a town with plain HTML tables** — kind `html-grid`, Pickering: `url`, `venues{}`
  (+ `venueAliases` for the short names the page uses), `programs` for
  names, ages and prices, and a small pure parser that turns the tables into
  weekly rules or dated ones (`dates: […]`) for `expandWeekly`.
- **Add a weather spot** — a row in `config.weatherSpots`.
- **Change relays** — `relays` in `chat-host.js` (chat/guides) and `RELAYS` in
  `refresh.js` (must overlap with what the GitHub Action polls). The
  site's own relay enforces the PoW table server-side: its policy lives
  in the dell-nix repo (`modules/relays.nix` AND `modules/strfry-node.nix`
  — keep both in sync with `pow` in `chat-host.js`).
- **Change spam economics** — `pow` in `chat-host.js`; bumping
  a number makes that event type cost more CPU for everyone, old clients
  included (receivers enforce it).

After any file change, **bump its `?v=` in `index.html`** or GitHub Pages
visitors will run the cached old copy.

---

## 6. Known limitations (by design)

- Identity is per-browser; multiple tabs share it, last write wins.
- Sealed chat (v3.43): every app downloads every sealed box in the window
  (photos included) and tries each with its keys, so bandwidth and phone
  CPU grow with the whole app's traffic, not one person's; fine at today's
  volume, the place to look if the chat gets busy (more mailbox tags would
  trade some privacy for less download). A relay still sees when an
  internet address sends or reads boxes, and how many boxes there are in
  total; it cannot see who, to whom, or what. Our relay keeps sealed boxes
  with no time limit (old-style kind-4 DMs are still pruned after 90 days:
  their content lives on in the sealed copies).
- Public relays may prune old events — history beyond the backfill window
  isn't guaranteed, and "Clear history" is per-device (Nostr has no
  global delete).
- Any current member of a private group can rename it (no owner concept
  on the wire); renames from muted users are ignored locally.
- Display names are self-asserted; the hue dot + `#pubkey` tag is the
  anti-impersonation signal, not the name.
- Vote retractions leave a `+`/`-` reaction history visible to other
  Nostr clients; the counts are correct everywhere, the history itself
  isn't secret.
- The live cross-check covers City of Toronto rinks only, for the next
  14 days; external venues are only as fresh as their own feeds (Canlan
  and Markham are official booking APIs, Moss Park is a scrape).

---

## 7. Home-server offload (built 2026-09-14)

**Live.** The Dell (NixOS, `dell-nix` repo, `modules/skate-data.nix`)
runs this same `fetch-skate-data.js` every 30 minutes and the light
alerts + toronto.ca cross-check pass every 10 minutes, as a sandboxed
system user on a shallow clone of this repo (pulled fresh each run;
nothing is ever pushed from there). The outputs are published to
`https://skate-data.ronishbhatt.com/projects/data/` through the existing
Cloudflare tunnel with `Access-Control-Allow-Origin: *` and
`Cache-Control: no-cache`. `config.js` sets `dataBase` to that origin;
`api.js` falls back to the committed same-origin copies for the rest of
the session on any failure, so the GitHub cron (still running) remains the
safety net and the offline copy. A reply from the home server that stalls
part-way counts as a failure after 10 seconds (`REMOTE_TIMEOUT_MS`, v3.40);
before that the schedule could sit on "Loading" indefinitely.

**When the home server is going to be away** (first prepared for a power cut
in its building on 2026-12-14, which was then called off). The schedule stays up from the committed copies; chat, DMs and
the ten-minute alert passes stop. Two things to do beforehand:
1. Tell visitors: an entry in `notices` in `config.js` (`from`/`until` for
   when it is mentioned at all, `start`/`end` for the downtime, and the words
   for `before`, `during`, `after`). The blue jay says the words for the hour
   on every visit, holds them up for 20 seconds (a scroll or a stray tap does
   not drop them; a line along the lower edge shows the time running out and
   a ✕ closes them), and keeps them in its menu ("Today's notice"). An
   installed copy on an older version shows nothing until it has taken the
   update: its Update bar, or closing and opening it again.
2. Keep the alerts fresh: that "GitHub cron" has run about twice a day in
   practice, not every 15 minutes, so the committed alerts would go hours
   stale. Start the listener by hand with the minutes to cover, and the one
   run repeats the alert pass every 10 minutes itself:
   `gh workflow run refresh-listener.yml -f cover_minutes=240`

What that changes in practice: dropped or added City sessions show up
within 10 minutes of toronto.ca changing, a rink alert reaches every open
page within about 15 minutes (10-minute pass + the client's 5-minute
TTL), and the schedule itself is at most 30 minutes behind the feeds. The
"✓ HH:MM" stamp still follows the heartbeat contract (it moves on change
or every 2 hours), so it can read up to 2 hours old while everything is
being checked every 10 minutes.

Operational notes (on the box): `systemctl status skate-data-full
skate-data-light`, `journalctl -u skate-data-full -n 50`, files in
`/var/lib/skate-data/www/projects/data`, last run stamp at
`/var/lib/skate-data/www/last-run.txt`. `OLLAMA_URL` points at the box's
own Ollama for the one scraped page; the regex parser remains the floor.
Not done: pushing the Dell's output back into this repo (no GitHub
credential lives on the box by design), so the committed copies still
refresh on GitHub's cron only.
