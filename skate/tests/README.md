# Smoke suite

Browser tests for the Toronto Skating app, run with Playwright against the same
static server the dev preview uses, plus a `unit` project that checks the alert
logic in plain Node. Everything is hermetic:

- **Data** comes from `fixtures.js` (`buildData()`): a dozen synthetic sessions
  around a frozen clock (Saturday 2026-10-24, 1 pm Toronto) covering an ended
  session, one on now, a likely-cancelled one, warning / ended / long-ended
  alerts, a dropped-by-the-City session, a paid PickupHub row with live spots,
  an unverified arena with rentals, a Mississauga rink. Both data origins
  (home server and committed copies) are answered from it.
- **Network**: weather, map tiles and the home server's other files are
  aborted; the geocoders answer a fixed M1J; every relay is a mocked WebSocket
  (EOSE to each REQ, OK to each EVENT), so chat tests send, settle, react and
  unsend offline. The service worker is blocked except in its own test.
- **Settings** are seeded once per browser context (tour done, hints seen,
  Toronto + leisure/figure/other, community off unless a spec turns it on);
  the theme comes from the project.
- **Console and page errors** fail a test (`app.noErrors()`).

## Running

Every test runs on the home server (see the next section). Nothing is run on
the laptop: `npm test` and its neighbours hand the work over.

```bash
npm test                         # every spec: the unit project + four browser projects (desktop/phone × light/dark)
npm test -- skate/tests/top.spec.js   # one file (any `playwright test` arguments pass through)
npm run test:unit                # the pipeline and alert logic only, no browser, a few seconds
npm run test:visual              # the picture tests
npm run test:visual:update       # new picture baselines, made on the server and copied back here to commit
npm run test:live                # the check of the published site, from the server
```

On a machine without the server: `npm install`, `npx playwright install
chromium`, then `npm run test:here` (the picture tests skip themselves there)
or `npm run test:headed` to watch one project.

### The whole suite, off the laptop

`npm test` starts eight browsers at once. On a laptop that drove the load
average to 190 for six minutes: the machine crawled and its Wi-Fi dropped. The
whole suite runs on the home server instead (48 cores, about two and a half
minutes), from the working tree as it stands, uncommitted work included:

```bash
skate/tests/tools/remote-test.sh                           # everything
skate/tests/tools/remote-test.sh skate/tests/top.spec.js   # any `playwright test` arguments pass through
skate/tests/tools/remote-test.sh live                      # the check of the published site, from the server
```

It copies the tree to `~/skate-tests` on the server (ssh name `dell7920`, or
`SKATE_TEST_HOST`) and runs Playwright there inside `tools/shell.nix`: the same
Chromium build as here (nixpkgs has to carry the Playwright version that
`package-lock.json` pins; the shell says so when they drift apart), with Inter
standing in for the system font. Nothing outside that folder is touched and
nothing is pushed. When a run fails, its `test-results` folder (expected,
actual and difference pictures, traces) is copied back to `./test-results`.

Visual baselines live in `__screenshots__/<project>/visual.spec.js/`. They are
the server's rendering (Linux, the fonts in `tools/shell.nix`), so the picture
tests skip themselves on any other machine. They are compared at 2 % pixel
tolerance with animations disabled. After a change that is *meant* to move
pixels (the CSS consolidation, a redesign), look at the difference pictures in
`./test-results`, then re-baseline deliberately (the new pictures are made on
the server and copied back to commit):

```bash
npm run test:visual:update
```

## What is covered

| Spec | Covers |
|---|---|
| `schedule.spec.js` | boot without community code, search, filters sheet, pills, Free only, end-of-day, saved ♡ across reload, card menu (title, ✕, Escape), every alert level, unverified / price / rentals / live spots, cities, calendar, the Update bar and ↻ self-update, the service worker's cache-first assets, phone layout invariants, the install hint |
| `rinks.spec.js` | pins and rows, counts that agree across kind and city filters, alerts and facts per row, tapping a row opens its pin, a postal code and the You marker, the green rink pill |
| `settings.spec.js` | theme, 24-hour time, Chats on/off (code loads on demand, sockets close), privacy toggles (v3.48: Allow DMs; Invisible is gone), Notify refusal path, backup export and import on a fresh profile |
| `community.spec.js` | rooms, send → settle, react, unsend, private group + invite + leave, the feedback sheet, the guides tab |
| `sealed.spec.js` | v3.43 sealed chat between separate browsers on a relay world that keeps events and applies our relay's write policy (`relay-world.js`): DMs, group posts, reactions, unsends, photos, presence, a group joined late, Allow DMs off, key changes, feedback to the dev; that no relay holds or is asked anything naming anyone; old-version apps; the copy-over of old messages, the delayed deletion, and a new device restoring all of it; our relay down; paging past a full answer; the cut-off date |
| `chat-update.spec.js` | v4.0: the update on one phone. The engine as v3.56 shipped it fills the storage (groups, a password, links, a private conversation with a timer, photos, a poll, a pin, someone blocked, a request, a message that did not go out), the app as it is now opens it and everything is the same, and a tab still on the old version saves over it and takes nothing away |
| `chat-compat.spec.js` | v4.0: an app on v3.56 (`old-stack.js`) and one on this version talk, both ways: messages, reactions, replies, edits, unsends, stickers, photos, groups, timers, polls, "I'm going", invites, removals, the rooms. If it fails, phones that have not updated have stopped understanding ones that have |
| `chat-transport.spec.js` | v4.0: the relays misbehaving: down, slow, silent, refusing, asking for more work, lying; the outbox (what our relay has not taken is offered again), catching up box by box (`relay-world.js` answers NIP-77), two tabs, an unsend from another device, a device away for weeks |
| `chat-trust.spec.js` | v4.0: nothing is lost (a reset before the chat was opened, a backup, a full store, two tabs, a removal tried twice) and nobody is believed without reason (who made a group, times to come, names with hidden characters, ids that are made to match, crowds of strangers). Helpers in `trust-tools.js` |
| `chat-core.spec.js`, `chat-load.spec.js` | v4.0: the component in this app: what is fetched, when and once, and "Try again" when a file is lost |
| `chat-embed.spec.js` | v4.1: the chat from one file (`/chat/sealed-chat.js`) on pages that are not this app: a line of script, `<sealed-chat>` with none, a card of the page's own, a lost file, taken off the page and put back, beside this app at one address, and the demo page, all under a strict policy |
| `chat-kit.spec.js`, `chat-layers.spec.js`, `chat-list.spec.js`, `chat-thread.spec.js`, `chat-composer.spec.js`, `chat-menus.spec.js`, `chat-a11y.spec.js` | v4.0: the chat's screens: its menus, sheets, question and Undo; the list; the conversation; the message box; a message's menu, photos and gestures; the keyboard and a screen reader. `chat-list` also mounts the view on a bare page |
| `chat-faces.spec.js` | v4.5: a face for a room: in a rink room a reader cannot tell one person's words in two rooms, or on two days, are one person's, and a relay holds neither key nor name; her own devices know her (mine, edit, unsend, reactions); the screens say who you are there, and offer nobody to write to in private |
| `chat-find.spec.js` | v4.4: search in every conversation at once: what is found, what is left out, to the message and back |
| `chat-privacy.spec.js` | v4.3: what the outside of the traffic says, read from what a relay received: rough end times, a photo's parts apart, every wording taken back, one quiet request for each deletion, nobody's name to the word filter, no activity times kept, public groups joined without a word and started afresh, notifications taken back, a flood in one line, stretched passwords; an app on v3.56 beside it wherever something new travels |
| `chat-meet.spec.js`, `chat-bring.spec.js` | v4.2: invite codes, a second device, rooms made from a name, and the notes a person's devices leave each other: through the engine's calls (with an app on v3.56 beside them that must notice nothing), and clicked through on a phone and on a computer |
| `chat-store.spec.js`, `unit/meet`, `unit/qr`, `unit/sync`, `unit/negentropy`, `unit/pool`, `unit/miner`, `unit/chat-core`, `unit/chat-trust` | v4.0: the engine's parts by themselves (`qr`, v4.2: the codes, letter for letter as a scanner read them back) |
| `tools/chat-tour.spec.js` | v4.0: no test: a picture of every chat screen in all four setups, with `SKATE_TOUR=<label>` |
| `chat-features.spec.js` | v3.45, between separate browsers: who reacted (hover card that follows a redraw, the message menu, a held chip on a touch screen while a tap still toggles), editing (through the menu, everywhere with "edited", not by anyone else, an edit read before its message, the old-app-safe shape, an edit not following you into another conversation), a DM photo from the camera button, links, the "New messages" line |
| `chat-v346.spec.js` | v3.46, between separate browsers: Pending (a stranger waits, rings nothing, no photo or live link; accept, delete, block; threads from before stay put), invites (picked from General, waiting in Pending, history on joining; Allow DMs off gets none; none into a default room), public groups (listed, joined, hidden, unlisted; forged, unmined and foreign unlistings ignored), photos in custom groups only, disappearing messages (relays told, gone after), notification previews, the All/Free switch centred and the dark New button readable |
| `chat-v347.spec.js` | v3.47, between separate browsers: one reply answering several messages (picked in the menu, ✕ takes one out, sent as ids only; quotes from each reader's own copy, so an edit shows, an unsent message reads unsent, a made-up quote or one from another conversation shows no words; a photo as the reply), removing people from a custom group (only its maker; the others move by themselves with the history, even one who was away and comes back; the removed one gets a read-only group and hears nothing new; a forged move changes nothing; a member the maker never saw is told to ask again; public groups cannot remove; a move onto General, onto itself or onto another group of mine changes nothing there; the maker's other device follows; v3.47.3 a photo going out keeps the thread still: photos already there and the new one keep their elements from ⏳ to ✓) |
| `chat-v348.spec.js` | v3.48, between separate browsers: stickers (the picker lists `stickers.json` with a tab per pack, the pack last opened first, its button's jay centred; a raccoon sticker travels as "[Raccoon Mine!]"; only the name travels with "[LOL]", the picture shows without a bubble; an unknown name, or a picture that cannot load, shows its words; in General every sticker sends though the word filter flags everything, and the filter is never asked, while typed words still are; every listed sticker has its 320 px WebP, every picture is listed, every pack is real with its icon and a "Let's skate!", the bracket words unique across packs), a busy room holding still (a renamed person's older name never comes back; five updates and "here"/"bye" pings change nothing in the member bar or header), polls (made in the poll maker, one tap to vote, results both sides, a change of mind, several picks, forged picks ignored), I'm going on a shared session (both ways, not a reaction chip), pins (24 hours / until unpinned, both sides, unpinned from the other side, one that ran out is gone, none in General even if sent), notifications per chat (off for 8 hours rings nothing; back after), search in a chat (all marked, latest first, ↑ ↓, none), chat text size from Settings, joins in a row as one line |
| `chat-v351.spec.js` | v3.51: messages by time and by id (a reaction taken back stays back when its older "on" comes last; a like and its undo, and two messages, in the same second keep their order by `ms`; a late reaction to an unsent message adds nothing; a request keeps its newest 30 in order, each once, however its 40 boxes are shuffled or copied; a sent message is found by its relay id); the sticker picker (the same popover and grid size for every pack, held on its button, the pack named at the top and underlined in the app's blue, ← →); what a message carries is only words (a shared session's HTML "time" and a non-text end time, its link named by its real host; a rename and a system line sent into General; a stranger's archive record waits in Pending; no reaction in a request; a muted person's invite; a room behind an open DM stays unread); gone stays gone after a reload (a declined request, a cleared General, with new messages still coming); a message a relay took without answering (`world.silent`), or cut off by a reload, is found and marked sent, not sent twice. Each fails on v3.50.2 |
| `chat-v353.spec.js` | Group cards (v3.53, v3.54): a link posted in General is a card with the group's name and one button, and nothing else on it, no box fetched for it; one tap joins, then it says Open. The key is on no screen, in no chat list, in nothing asked of a relay, in nothing sent to the word filter. Also a password, a main room under a false name, a name that is HTML, the same link on another site, three links, a stranger's link in Pending. A private group's link asks before it goes to a main room, a public group, an edit there or a guide (Enter, Escape and a tap beside it keep it private, the words stay); a public group's, a locked one, one already out, a DM and a private group do not ask |
| `chat-v356.spec.js` | v3.56, the edges: leave a group (and General) and come back without a restart, everything there in order, "left and came back" for the others, a member again; runs of joins and leaves by person; refused words and edits back in the box with their reply, drafts kept apart per conversation; a first tap that fails late after two that worked (a reaction, a vote, going, a pin); a vote taken back against an older one read later; an unsend, a rename with no relay answering; a failed message deleted, also one that landed or is being tried again; no Edit on a sticker; the old link of a moved group; a link of a group you are in |
| `lock.spec.js` | v3.52: the page's policy. Seven kinds of HTML that run code by themselves (handlers, frames, `javascript:`), code made from text and an inline script: none runs; a picture, a sheet, a request, a beacon, a form and a `<base>` for another address: none gets out. Each works on the same page with the policy taken out. Under it the miner's worker runs, a photo made on the device shows, the map asks for tiles; a miner that cannot start still mines, and a message does not wait behind a long job |
| `unit/sealed.spec.js` | sealed.js in Node: SHA-256/HMAC against node:crypto, who can open what, same-size boxes, the largest photo part under 64 KB, forged and altered seals refused |
| `cards.spec.js` | a session card's rink line: the name opens the official page, Directions (with the distance inside it) and Call sit on one line under it, Call dials the rink's own number where one is posted and 311 on a City-run rink with none (the button says 311; a board's arena with no number gets no button), a "Call to confirm" notice carries the same number, the ☆ and the My rinks pill, the pills in one row on a phone, the phone Map view |
| `notice.spec.js` | a notice for a stretch of time (config.js `notices`, made for planned downtime of the home server): the blue jay says the words for the hour (before, during, after) on every visit and keeps them first in its menu while they apply; the words are held (a scroll, a stray tap or a tap on them does not drop them, a line shows their 20 seconds running out, the ✕ closes them, a held line goes by itself when its time is up, an ordinary line still goes at the first scroll); nothing outside those hours; it waits for an open sheet to close; the shipped notices are well formed and dash-free |
| `bird.spec.js` | the blue jay beside the title: a tap offers a tip, the weather, a fact or a feed in a bubble; it flies to what it points at and home again, hushes on a scroll, and never flies with "reduce motion" on |
| `colors.spec.js` | one job per colour in light and dark: every label on a card at WCAG AA (4.5:1), neutral age chips, titles the one blue anchor, a drawn pin instead of an emoji, soft tag colours per kind; v3.55: every button and link in the schedule, the four calendars, the map, the filters, the chats, a conversation with cards and polls, and every window reads at 4.5:1 or better, in both themes |
| `daybar.spec.js` | the bar that stays above the list: the day (the When choices), its date (a calendar for a day or a range), the count and the weather; Refresh and Settings under ⋮; the All / Free switch; pills in their kind's colours |
| `dmpeek.spec.js` | the DM count while Chats is off: a device with a chat key and Allow DMs on asks the site's own relay one read-only question and shows the count chat would show; without a key or with Allow DMs off nothing is asked; nothing is published; no other relay is contacted |
| `map.spec.js` | the Map view: one switch for List, Calendar and Map, counts that follow the filters, the question on the first look, the distance chips and the ring, the rink list as a sheet on phones |
| `outdoor.spec.js` | outdoor rinks: the Outdoor tag, indoor sessions first in a day with a line to jump to the outdoor ones, Ice: Both / Indoor / Outdoor in Filters, and an old open-ended closure read as "Call to confirm" |
| `top.spec.js` | the Top button: there only after a screen of scrolling, the blue jay on a chip of ice, wings beating while the list scrolls, one tap back to the top |
| `weather.spec.js` | the weather after a failed request: the last good reading kept for up to three hours, and the next try waiting instead of asking every minute |
| `visual.spec.js` | screenshots of the schedule, filters sheet, rinks sheet and settings per project |
| `status.spec.js` | the status line in two parts and the Data status sheet behind "checked": the City's own checks, a row per source worded by how its last read went (read, not read since, not open yet, opens on a date, closed for the season, out of season, no public skating, entered by hand, its page edited since), sources that are one place merged into one row, the city filter narrowing it, a file from before v3.12, hostile text in the file, a 320 px phone |
| `distance.spec.js` | Within N km (Filters chips, the pill and its menu, a reload, forgetting the spot, asking for a spot first), the ▾ beside Calendar and its four calendars with their colours, the planner's by-distance bands and radius chips, by distance with no spot |
| `homepage.spec.js` | the site's front page (the Nostr timeline viewer at `/`): its script loads, the page's content security policy holds, no handler attributes, hostile profile and note text shows as text, relays and saved state are validated |
| `filters.spec.js` | the Free only switch in the Filters header (a real switch, one control, fits on a phone), the Your age box; nothing in the data is ever dropped from Filters (an age group with none left stays, at 0): a city with only paid sessions stays listed (at 0) with Free only on and can still be picked, and in the city pill's menu; every kind of skating stays listed at 0 |
| `hockey.spec.js` | Hockey by kind (v3.14): Pickup (shinny) and Stick & puck as ticks under Hockey (both always offered (0 when a city has none of one), both on with Hockey, untick one to hide it, untick both and Hockey is off, the first tick turns Hockey on), ages that follow the kinds ticked (empty ones hidden, one with nothing left let go), the pill's ticks, the numbers following the cities and Free only, a pick at 0 kept, stored junk ignored; v3.47.2 Who (Open to all, Women & girls only, Men & boys only) as ticks like the kinds: all on by default so nothing is left out, ages counting everyone by real age, women and girls only one untick away with the sheet, pill and menu saying so (readable in both themes), untick all and Hockey is off, the pill's menu ticks, filters saved with the old age group or v3.47's switch coming back right, kept after a reload, dropped with Hockey, no tag on cards |
| `prompts.spec.js` | the Update bar not fooled by a script the app loads later (and still shown for a real release), the install card's buttons readable (contrast 4.5:1 or more), a filter that needs a spot asking inside Rinks & map with nothing over the search box |
| `search.spec.js` | the Rinks & map search: the best match first (name, other name, area, street; nearest inside each), one list while searching, rows, pins and the city picker kept between letters, the 80-row limit and its hint, one pass per frame; and three iPhone habits: no field under 16px on a touch screen, the rinks sheet held sideways, the page put back after a rotation or the keyboard (not under the keyboard, not when pinched in) |
| `places.spec.js` | a rink's other names in both searches and beside its name, the City's second id for one rink, a seasonal rink that is not open (and its free skates waiting for it), a City notice an arena has outlived shown as a note, the weather note on outdoor rinks that post their own hours, the natural ice list (no file, last winter's list, nearest first, hostile names) |
| `unit/sources.spec.js` | the pipeline's v3.12 plumbing: season phases (in, lead-in, out), one source's run in every state (ok, pending, dormant, failed with what is kept), venue sessions into records, YZD's hand-entered hours (and the page list that says when YZD edited its page afterwards: an edit, a whole-site republish, a list that cannot be read, last winter's hours), the rinks the City lists twice folded against the published rink list, aliases, the outlived notice |
| `unit/network.spec.js` | the updater and its own network: telling "this machine is offline" from "that site failed", waiting for the network and reading again, a second try at the end of the run, a last read standing in for three hours at most, several unrelated silent sites counted as our outage (one booking service down for five cities is not), errors with no message |
| `unit/calendar.spec.js` | monthly calendar pictures (Ford Performance Centre): finding the picture on the page (`unit/venues/fpc-programs.html`), a reading believed only when every date sits on its weekday, one model call per picture (cached by its bytes), a misread retried after a day, the next month not up yet, no key and no reading |
| `unit/titles.spec.js` | every session title in the live data (`unit/titles.json`) lands in a sensible kind: nothing but breakdancing under Other, every hockey title Pickup or Stick & puck, 55+ skates as leisure |
| `unit/wiring.spec.js` | every source the updater reads has a label, a site and a city in the app, its city in the city order, Toronto ones in a status group, no stale app entries |
| `unit/towns.spec.js` | Aurora's skating page, Newmarket's public skating and shinny PDFs, Whitby's arena tables and U of T's Varsity Arena grids (`unit/towns/`, as served on 2026-11-24): times, seasons, cancelled days (applied to every session marked ">"), dated one-offs, free holiday skates, ages from labels and birth years, the PDF addresses found on the schedules page, junk read quickly as nothing |
| `unit/natural.spec.js` | the natural ice stage against the City's page as served on 2026-11-21 (`unit/natural-ice-page.html`): 48 parks with ids (five through web-archive links), the season on the page against today's winter, pages that are refused |
| `unit/venues.spec.js` | the venue page readers (`skate-venues.js`) against excerpts of each venue's real page in season, before it and after it (`unit/venues/`) |
| `lending.spec.js` | free skates: no file, before the season, in season (chip only on sessions the van overlaps, the line under a day, a rink's next visit, the Free skates page), 24-hour clock, a malformed file |
| `unit/phones.spec.js` | phone numbers: one plain number kept in one spelling, the City's rows by location id, the City's live location files read once a day (a failed file keeps its last number, a bad day changes nothing), numbers found in a page's text (a fax line and an extension are not numbers to call), a venue's number proved on its own page or as the first number after the venue's words on a shared page, a page that answers with something else saying nothing, the weekly re-read of each page once, the City's number winning over a venue's, and the shape of the venue table |
| `unit/lending.spec.js` | the pipeline's reader for the City's lending-van schedule against that page as it stood on four days over two seasons (`unit/lending-pages.json`): every row read, the year decided by the weekday, every time spelling, the page's own typos, and joining stops to rinks |
| `gate.spec.js` | the members' entrance (`projects/js/gate.js`) against a stand-in relay and a stand-in app: an ordinary visit never loads it or connects anywhere; a key that is not on the list gets a card and nothing is kept; only a build signed by the pinned release key runs (not one signed by another key, altered, of the wrong kind, or older than one already run); a refused device is wiped |
| `unit/alerts.spec.js` | the app's alert classifier and the pipeline's alert reader against `unit/alert-corpus.json`: every alert the City's feed carried from July to November 2026, the 35 with real sentences hand-labelled and paired with the answer Claude Haiku 5.5 gave. Word rules alone, readings attached, the season rule for ten years ahead, part-of-day alerts, the reader's verification (verbatim evidence, dates and times backed by the text, no secrets in logs), indoor/outdoor inference |

| `list.spec.js` | v3.57: the schedule's list, its search box and its filters together: with a rink typed and a chat redrawing itself, Filters opens and Hockey is added; the ways a rink can be typed; a search that finds nothing says why (in the list and on the map); no notice over a bar's buttons, a dialog's or the message box; one tap is one drawing, only changed cards are made again, "Show all" comes in as it is scrolled to; a session opened from the map past every filter; "Call to confirm" for a holiday and for a page not read for days |
| `fuzz.spec.js` | v3.57: the bug hunt, seeded: random runs through the schedule's controls, and through anything on screen that can be tapped or typed in, with the same questions after every step (did anything throw, does the list hold what an independent recount says, do the numbers agree, does anything lie over the buttons, is there an "undefined" on screen, does everything close again). A failure prints its seed and its steps. Three of each per project in the suite; `FUZZ_RUNS`, `FUZZ_STEPS`, `FUZZ_SEED` and `FUZZ_DATA` (a folder with the live JSON files) for a deeper hunt |
| `unit/holidays.spec.js` | v3.57: the week of Christmas 2026 on the real pages: days a page calls off, holiday hours, several sheets at once, the holidays by rule for years ahead, rows kept after a failed read, a rink's reason for having nothing |

**Safari and Firefox.** The four projects are all Chromium. `npm run
test:engines` runs the same suite in Safari's engine (an iPhone, a small
iPhone, a Mac window) and Firefox's (`tools/engines.config.js`, which also
lists the few tests only Chromium can do). Worth it before a release that
touches layout, gestures or the search box: everyone on an iPhone is in that
engine. There, bring something on screen and tap it with `app.tap('#id')`, not
`page.click`: that engine scrolls on a thread of its own.

A misread alert in the wild belongs in `unit/alert-corpus.json`: add it, label
what it means (`gold`), and both the word rules and the reader are held to it.

Real touch events are generated for the phone projects (`hasTouch`), so the
touch-target lock in `SkateUI.delegate` and the sheet's checkbox guard run as
they do on a phone. What the suite cannot do is run Samsung Internet itself:
for that, USB-debug a real phone through `chrome://inspect`.
