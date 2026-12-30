/**
 * SealedChat.view — the chat's whole interface as one piece that a page mounts (v4.0).
 *
 * Until v4.0 all of this stood inside the skating app: its markup in the page, its code in app.js (drawing, menus,
 * actions, handlers), its rules in the site's three stylesheets. It is the same code, moved, with every reach into
 * the app turned into something the app hands over. Nothing here names the skating app or any of its globals: the
 * engine, the page's helpers, the settings, the stickers, the cards of the app's own message types and every step
 * that leaves the chat come in through `options`.
 *
 *     const chat = SealedChat.view.mount(panelElement, options);
 *     chat.Render.chatUI(engine.getState());        // draw (the host hangs this on the engine's updates)
 *     chat.Actions.openConversation('dm', pubkey);  // every chat action by name
 *     chat.state                                     // the view's own state: what is open, replies, drafts, the search
 *     chat.destroy();                                // takes its markup out of the page again
 *
 * mount() puts the chat's markup into `panelElement` (the list of conversations, and the conversation) and its
 * sheets (New, invite or remove people, poll, group invite, the question about a private link, share, chat settings)
 * into the kit's layer, with the ids the tests and the host know, and hangs every handler on them. chat/ui/chat.css
 * styles them: the host loads that sheet (after its own) and chat/ui/kit.js before it mounts. mount() asks the engine
 * nothing and connects to nothing: drawing starts with the first Render.chatUI(state).
 *
 * v4.0: the chat draws its own layers. Menus, sheets, the question sheet, notices and Undo all come from the
 * component's own kit (SealedChat.kit, chat/ui/kit.js), on every page: a menu is #sc-popover (a sheet from the bottom
 * on a phone), never the page's own menu; a sheet is the kit's to open and close; what cannot be undone is asked in
 * the kit's question sheet, never in the browser's confirm() or prompt(); what can be undone is done at once with
 * "Undo" for five seconds. The page hands over no helpers of its own.
 *
 *     chat.handleEscape()      Escape: the topmost thing of the chat's closes, and nothing else (a menu, then a
 *                              sheet, then the search, then an edit or a reply, then the conversation) → did it
 *                              use the key. The view listens for no key itself: the host's own Escape handling asks.
 *     chat.hasOpenLayer()      is a menu, sheet or question of the chat's open (it lies over the page: ask it first)
 *     chat.flushUndo()         what still waits on an Undo is done now: call it before the engine is shut down
 *     chat.setTheme('dark' | 'light')    which set of colours (data-sc-theme on the chat's element and on the layer)
 *     chat.setTextSize('m' | 'l' | 'xl') how large every word of the chat is (data-sc-text)
 *
 * v4.0: in a conversation. A message's menu is headed by the message (who, when to the minute, how it fared) and
 * ends, apart, with what takes something away; a tap on a photo opens it large, and its menu opens from the line
 * under it or a finger held on it; on a touch screen a message drawn to the right is answered. To a screen reader
 * the thread is a log whose new arrivals are said once, in a note beside it, and every message has a name; for a
 * keyboard the thread is one stop for Tab, with Up and Down between messages and Enter for the menu. (Search this
 * file for messageMenu, tabStops and hear.)
 *
 * options
 *   engine     the chat engine's API object (the skating app: window.SkateChat). Looked up at each use, never copied.
 *   settings   { get(key), set(key, value), note(key, value), onChange(fn), formatWhen(ts), formatTime(ts) }. Read
 *              here: formatWhen, get('timeFormat') ('24h' or not), get('remoteModeration') (false: the third-party
 *              word filter is off; null: this app has none), get('displayName') (set once a name was chosen) and get('chatText'). Written
 *              here: 'chatText' (the text size, from the chat's settings sheet) and, with note() where the host has
 *              one (a write nobody is told about), 'chatHello': the day the first-visit line was shown.
 *   stickers   () => the sticker registry ({ state, packs, has, url, label, words, packOf }), or null while there is none
 *   toast      (message, type, ms, onClick) => the host's own way to show a plain notice. Given, the chat's plain
 *              notices go there (one stack on the page); a notice with a button (Undo) is always the chat's own.
 *   theme      'dark' or 'light' to start with, and textSize 'm', 'l' or 'xl' (setTheme and setTextSize change them)
 *   labels     actions  {id: {label, danger}}: the menus' words ('{name}' and '{when}' are filled in here). A row the
 *                       host has no words for takes the view's own (v4.1: it has words for all of them)
 *              filters  [{id, label, chipId, badgeId, dynamic}]: the chips over the list of conversations
 *              person   what someone with no name is called
 *              group    what a group with no name is called
 *              (v4.1: all of it optional, options.labels too)
 *   saveAs     v4.4: the name of a backup's file ("my-club-backup"). Given: the chat's own settings offer to save one and
 *              to put one back. Left out: the page has a place of its own for that (the skating app's Settings).
 *   cards      {type: card}: the message types the host owns and draws (the skating app: a shared session, a shared
 *              guide). Only types the chat does not draw itself (never 'chat', 'image' or 'poll').
 *                cls            classes for the message's row
 *                render(m, ctx) the HTML inside the bubble. The host escapes everything it puts there: a message's
 *                               fields are whatever its sender wrote. ctx: { me, myName, nameOf(pk), request, closed }
 *                gist(m)        the message in one short line (a reply's quote, the pinned line)
 *                words(m)       more words for the search inside a conversation to look through
 *                menu(m)        extra items for the message's menu: [{label, danger, onClick}]
 *                links          [[selector, (node, event) => {}]]: taps on things inside the card
 *                rsvp           true: "I'm going" stands under it
 *   extras     [{ label, icon, onPick(conv), when(conv) }]: what the host adds to the "+" beside the message box,
 *              after Photo, Sticker and Poll (the skating app could offer a session there). `icon` is the name of
 *              one of the kit's drawings; conv is { kind: 'dm' | 'group', id, name, open: anyone can read it };
 *              when() → false leaves it out of that conversation. Default: none.
 *   host       every step that leaves the chat:
 *                boot()           a promise, kept once the engine is up (code loaded, relays asked)
 *                booted()         is it up right now
 *                reveal()         the chat's section comes back on, if the reader had switched it off
 *                open()           the chat's panel comes on screen
 *                onScreen()       can the chat's panel be seen
 *                inFront()        v4.2, optional: is it the screen in front, rather than a column beside the page's own
 *                                 things? (Escape leaves a conversation only then.) Left out: whenever it can be seen
 *                unread(n)        the unread total, for the page's own badges
 *                clearHash()      the page's address lets go of the invite it carried
 *                immersive(on)    v4.0, optional: a conversation is open (true) or was left (false). A host with
 *                                 bars of its own around the chat puts them away on a phone meanwhile, so the
 *                                 conversation has the whole screen: its own back arrow leads out.
 *
 * Seams: where the screen is ready for something the engine does not offer yet, a small function does today's
 * simple thing and names what the engine will offer (search this file for "seam:").
 */
(function (root) {
    'use strict';

    /* ---------- The markup ----------
     * Fixed text: nothing in it comes from a message or a person, and it carries no handler (a page's policy would
     * refuse one). The ids are the ones the tests and the host know. `I` draws one of the kit's icons.
     * v4.0: the list has the new look (a bar, the first-visit line, sections, rows that are buttons, New low on the
     * right). So has the conversation: a bar that says who or where this is and who can read it (a tap on it opens
     * the conversation's options), the thread with its way back to the newest message inside its own box, and a
     * message box that everything extra stacks above (what is being answered, a photo that waits for Send, what "+"
     * offers), so its row of "+", field and Send never moves. All of it on the chat's own classes (sc-*) instead of
     * the skating app's generic ones, which that app's sheets would style too. */
    const panelHtml = (I) => `
                <!-- List mode -->
                <div id="chats-list-mode" class="chats-list-mode">
                    <div class="sc-bar chats-list-header">
                        <h3 class="sc-bar-title">Chats</h3>
                        <button class="sc-ib" id="btn-chat-find" type="button" title="Search your chats" aria-label="Search your chats" aria-expanded="false" aria-controls="chat-find">${I('search')}</button>
                        <button class="sc-ib" id="btn-chat-settings" type="button" title="Chat settings" aria-label="Chat settings">${I('set')}</button>
                    </div>
                    <!-- v4.4: looking through every conversation at once, on this device (Render.found) -->
                    <div class="sc-hello sc-find hidden" id="chat-find" role="search">
                        <input type="search" class="sc-input" id="chat-find-input" placeholder="Search your chats" aria-label="Search your chats" autocomplete="off" enterkeyhint="search">
                        <button class="sc-ib" id="btn-chat-find-x" type="button" title="Close search" aria-label="Close search">${I('x')}</button>
                    </div>
                    <!-- v4.0: the name you post under, said on the first visit, with a way to change it in place -->
                    <div class="sc-hello hidden" id="chat-hello">
                        <span id="chat-hello-face"></span>
                        <p class="sc-clip">You are <b id="chat-hello-name"></b> here.</p>
                        <button class="sc-word" id="btn-hello-change" type="button">Change</button>
                    </div>
                    <div class="sc-hello sc-hello-edit hidden" id="chat-hello-edit">
                        <input type="text" class="sc-input" id="chat-hello-input" maxlength="24" aria-label="Your name in chats" autocomplete="off" enterkeyhint="done">
                        <button class="sc-btn sc-btn-p sc-btn-s" id="btn-hello-save" type="button">Save</button>
                        <button class="sc-word sc-word-quiet" id="btn-hello-cancel" type="button">Cancel</button>
                        <p class="sc-hint sc-error hidden" id="chat-hello-error" role="alert"></p>
                    </div>
                    <!-- Filter chips: generated from the labels the host hands over (options.labels.filters) -->
                    <div class="sc-chips" id="chat-filters"></div>
                    <div class="chat-netbar hidden" id="chat-listbar" role="status"></div>
                    <ul class="conversation-list" id="conversation-list"></ul>
                    <div class="sc-toast-slot" id="chat-list-toasts"></div>
                    <button class="sc-fab" id="btn-discover" type="button">${I('plus')}New</button>
                </div>

                <!-- Conversation mode -->
                <div id="chats-convo-mode" class="chats-convo-mode hidden">
                    <!-- v4.0: back, then who or where this is: a face, the name, and one plain line about who can read it. The
                         whole of it is one button (it opens the conversation's options, as the dots at the end do). -->
                    <div class="sc-bar chat-header">
                        <button class="sc-ib" id="btn-back" type="button" title="All conversations" aria-label="Back to chats">${I('back')}</button>
                        <h3 class="sc-bar-h">
                            <button class="sc-bar-main" id="chat-title" type="button" title="Conversation options" aria-haspopup="true">
                                <span class="sc-bar-face" id="chat-face"></span>
                                <span class="sc-bar-txt">
                                    <span class="sc-bar-name"><span id="chat-name">…</span>${I('next', 'sc-i-s')}</span>
                                    <span class="sc-bar-sub" id="chat-status-text">--</span>
                                </span>
                            </button>
                        </h3>
                        <button class="sc-ib" id="btn-chat-menu" type="button" title="Conversation options" aria-label="Conversation options" aria-haspopup="true">${I('more')}</button>
                    </div>

                    <!-- v3.48: search this conversation, on this device -->
                    <div class="chat-search-bar hidden" id="chat-search-bar" role="search">
                        <input type="search" id="chat-search-input" placeholder="Search this chat" aria-label="Search this chat" autocomplete="off" enterkeyhint="search">
                        <span id="chat-search-count" class="chat-search-count" aria-live="polite"></span>
                        <button class="sc-ib" id="btn-search-prev" type="button" title="Earlier match" aria-label="Earlier match">↑</button>
                        <button class="sc-ib" id="btn-search-next" type="button" title="Later match" aria-label="Later match">↓</button>
                        <button class="sc-ib" id="btn-search-close" type="button" title="Close search" aria-label="Close search">${I('x')}</button>
                    </div>
                    <!-- v3.48: a pinned message -->
                    <div class="chat-pin-bar hidden" id="chat-pin-bar">
                        <button class="chat-pin-main" id="btn-pin-jump" type="button" title="Show the pinned message">${I('pin')}<span class="sc-clip"><b>Pinned</b><span id="chat-pin-text"></span> <span class="chat-pin-until" id="chat-pin-until"></span></span></button>
                        <button class="sc-ib" id="btn-pin-x" type="button" title="Unpin" aria-label="Unpin">${I('x')}</button>
                    </div>
                    <!-- one slim line: messages are being fetched, or there is no connection (paintLine). v4.2: who is in it is no
                         longer a bar on every screen: it is in the sheet the name above opens -->
                    <div class="chat-netbar hidden" id="chat-netbar" role="status"></div>

                    <!-- v4.0: the thread, and the way back to its newest message: a six-sided chip of ice, inside the thread's own
                         box, so it can never sit on the message box. (Who can read a public room is said once, as a note at the
                         end of its thread: see privacyNote. It was a bar over the message box, on every screen.) -->
                    <!-- v4.0: to a screen reader the thread is a log. It does not read itself out as it is redrawn (aria-live="off":
                         a message drawn again would be said again): what has just arrived is said once, in the note under it. -->
                    <div class="sc-thread">
                        <div class="chat-messages" id="chat-messages" role="log" aria-label="Messages" aria-live="off"></div>
                        <button class="sc-jump jump-pill hidden" id="jump-pill" type="button" aria-label="Jump to the latest message">${I('down')}<span class="sc-jump-new hidden" id="jump-new" aria-hidden="true"></span></button>
                        <!-- shows under a message that a finger is drawing to the right: let go, and it is answered -->
                        <span class="sc-swipe hidden" id="chat-swipe" aria-hidden="true">${I('reply')}</span>
                    </div>
                    <!-- v4.0: the chat's own notices (Undo) rise from here, just over whatever stands below. While one is up the
                         thread makes room for it (.sc-has-toast, set in bind): its last message is never under the notice. -->
                    <div class="sc-toast-slot" id="chat-toasts"></div>
                    <div class="sc-sr" id="chat-live" role="status" aria-live="polite" aria-atomic="true"></div>

                    <!-- v3.46: a conversation from someone not yet accepted (Pending): read it, then decide -->
                    <!-- data-toast-floor: a host whose notices stand at the bottom of the page puts them on top of this bar, not over it -->
                    <div class="chat-request-bar hidden" id="chat-request-bar" role="region" aria-label="Message request" data-toast-floor>
                        <p id="chat-request-text"></p>
                        <div class="pending-actions">
                            <button class="sc-btn sc-btn-p" id="btn-req-accept" type="button">Accept</button>
                            <button class="sc-btn" id="btn-req-delete" type="button">Delete</button>
                            <button class="sc-btn sc-btn-d" id="btn-req-block" type="button">Block</button>
                        </div>
                    </div>
                    <!-- v3.47: a group this device was removed from, or that moved on without it: read only -->
                    <div class="chat-request-bar hidden" id="chat-closed-bar" role="region" aria-label="Group closed" data-toast-floor>
                        <p id="chat-closed-text"></p>
                        <div class="pending-actions">
                            <button class="sc-btn" id="btn-closed-delete" type="button">Delete this chat</button>
                        </div>
                    </div>
                    <!-- v4.0: the message box. Its last row ("+", the field, Send) never moves: whatever is added stacks above it. -->
                    <div class="sc-composer chat-input-bar" id="chat-input-bar" data-toast-floor>
                        <!-- what is being answered, or the message being edited -->
                        <div class="sc-ctx hidden" id="chat-reply-bar">
                            <div class="sc-ctx-main">
                                <p class="sc-ctx-h sc-clip" id="chat-reply-label"></p>
                                <p class="sc-ctx-l sc-clip hidden" id="chat-reply-what"></p>
                                <div class="reply-chips hidden" id="chat-reply-chips"></div>
                            </div>
                            <button class="sc-ib" id="btn-reply-cancel" type="button" title="Cancel" aria-label="Cancel reply">${I('x')}</button>
                        </div>
                        <!-- a photo that waits for Send -->
                        <div class="sc-staged hidden" id="chat-staged">
                            <div class="sc-thumb"><img id="chat-staged-img" alt="The photo you picked"><button id="btn-staged-x" type="button" title="Remove photo" aria-label="Remove photo">${I('x')}</button></div>
                            <p id="chat-staged-words"></p>
                        </div>
                        <!-- what "+" offers: a photo (never in a public room), a sticker, a poll, and what the host adds -->
                        <div class="sc-tray hidden" id="chat-tray" role="group" aria-label="Add to your message">
                            <button class="hidden" id="btn-chat-photo" type="button">${I('photo')}<span>Photo</span></button>
                            <button class="hidden" id="btn-chat-sticker" type="button"><span class="sc-tray-pic" id="chat-sticker-pic">${I('sticker')}</span><span>Sticker</span></button>
                            <button class="hidden" id="btn-chat-poll" type="button">${I('poll')}<span>Poll</span></button>
                        </div>
                        <input type="file" id="chat-photo-file" accept="image/*" hidden>
                        <p class="sc-count hidden" id="chat-count" role="status"></p>
                        <div class="sc-composer-row">
                            <button class="sc-ib sc-plus" id="btn-chat-plus" type="button" title="Add a photo, sticker or poll" aria-label="Add a photo, sticker or poll" aria-expanded="false" aria-controls="chat-tray">${I('plus')}</button>
                            <textarea class="sc-field" id="chat-input" rows="1" placeholder="Type a message…" enterkeyhint="send" aria-label="Message" dir="auto"></textarea>
                            <button class="sc-send" id="btn-send" type="button" title="Send" aria-label="Send" disabled>${I('send')}</button>
                        </div>
                    </div>
                </div>
`;

    /* The chat's sheets. They go into the kit's layer (above the page), not into the panel: the kit opens and closes
     * them, keeps the keyboard inside the one that is open, and says they are dialogs. */
    const sheetsHtml = (I) => [
        // New: the main rooms, a new group (private or public), the public groups, a link
        `
    <div class="modal-overlay sc-sheet hidden" id="discover-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3>New</h3>
                <button class="sc-ib" id="btn-discover-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <!-- v4.2: rows that open in place, one at a time (openFold), where there was one long page of everything -->
            <div class="sc-group" id="new-folds">
                <button class="sc-item sc-fold" type="button" data-fold="group" aria-expanded="true" aria-controls="fold-group"><span class="sc-item-l">New group</span>${I('down')}</button>
                <div class="sc-form create-group-card" id="fold-group">
                    <input type="text" class="sc-input" id="group-name-input" placeholder="Group name" aria-label="Group name" maxlength="40">
                    <div class="sc-choice group-vis" id="group-vis" role="radiogroup" aria-label="Who can join">
                        <button type="button" data-gvis="private" class="active" role="radio" aria-checked="true"><span class="sc-item-l">Private<small>Only people you invite can read it</small></span>${I('check')}</button>
                        <button type="button" data-gvis="public" role="radio" aria-checked="false"><span class="sc-item-l">Public<small>Listed for anyone to find, read and join. Nobody moderates it</small></span>${I('check')}</button>
                    </div>
                    <input type="text" class="sc-input" id="group-password-input" placeholder="Password, 8 letters or more (optional)" aria-label="Password, 8 letters or more (optional)" autocomplete="off">
                    <button class="sc-btn sc-btn-p sc-btn-wide" id="btn-create-group" type="button">Create group</button>
                </div>
                <button class="sc-item sc-fold" type="button" data-fold="join" aria-expanded="false" aria-controls="fold-join"><span class="sc-item-l">Join with a link or a code</span>${I('down')}</button>
                <div class="sc-form hidden" id="fold-join">
                    <input type="text" class="sc-input" id="join-link-input" placeholder="Paste a link, or type a code" aria-label="Invite link or code" autocomplete="off" autocapitalize="characters" spellcheck="false">
                    <button class="sc-btn sc-btn-p sc-btn-wide" id="btn-join-link" type="button">Join</button>
                </div>
                <button class="sc-item sc-fold" type="button" data-fold="find" aria-expanded="false" aria-controls="fold-find"><span class="sc-item-l">Find rooms and public groups</span>${I('down')}</button>
                <div class="sc-form hidden" id="fold-find">
                    <div id="discover-rooms"></div>
                    <h4 class="sc-label">Public groups</h4>
                    <p class="sc-hint public-disclaimer">Made by people here and open to anyone. Nobody moderates them. ✕ hides one on this device.</p>
                    <div id="discover-public"></div>
                </div>
                <button class="sc-item sc-fold" type="button" data-fold="name" aria-expanded="false" aria-controls="fold-name"><span class="sc-item-l">Open a room by its name</span>${I('down')}</button>
                <div class="sc-form hidden" id="fold-name">
                    <p class="sc-hint">Everyone who types the same words lands in the same room. Anyone who guesses them can read it.</p>
                    <input type="text" class="sc-input" id="room-name-input" placeholder="A few words you all know" aria-label="The room's name" maxlength="40" autocomplete="off">
                    <button class="sc-btn sc-btn-p sc-btn-wide" id="btn-open-room" type="button">Open</button>
                </div>
            </div>
        </div>
    </div>
`,
        // v4.2: a link as a code to scan, with the link itself to copy (a group's, or one's own)
        `
    <div class="modal-overlay sc-sheet hidden" id="chat-qr-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3 id="chat-qr-title"></h3>
                <button class="sc-ib" id="btn-chat-qr-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <div class="sc-qr-box" id="chat-qr-picture"></div>
            <p class="sc-hint" id="chat-qr-words"></p>
            <button class="sc-btn sc-btn-p sc-btn-wide" id="btn-chat-qr-copy" type="button">Copy the link</button>
        </div>
    </div>
`,
        // v4.2: invite codes: they end by themselves, and can be ended
        `
    <div class="modal-overlay sc-sheet hidden" id="code-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3>Invite with a code</h3>
                <button class="sc-ib" id="btn-code-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <div class="sc-code-new hidden" id="code-new">
                <p class="sc-code" id="code-text"></p>
                <p class="sc-hint" id="code-words"></p>
                <div class="sc-pair">
                    <button class="sc-btn sc-btn-p" id="btn-code-copy" type="button">Copy the link</button>
                    <button class="sc-btn" id="btn-code-qr" type="button">Show QR code</button>
                </div>
            </div>
            <div id="code-form">
                <p class="sc-hint">A code stops working by itself. The group's own link never does, so use a code when you are less sure who will see it.</p>
                <h4 class="sc-label" id="code-days-label">It works for</h4>
                <div class="sc-seg" id="code-days" role="radiogroup" aria-labelledby="code-days-label">
                    <button type="button" role="radio" data-days="1" aria-checked="false">1 day</button>
                    <button type="button" role="radio" data-days="7" class="active" aria-checked="true">1 week</button>
                    <button type="button" role="radio" data-days="28" aria-checked="false">4 weeks</button>
                </div>
                <label class="sc-check"><input type="checkbox" id="code-once"><span>Good for one person only</span></label>
                <button class="sc-btn sc-btn-p sc-btn-wide" id="btn-code-make" type="button">Make a code</button>
            </div>
            <div class="hidden" id="code-live">
                <h4 class="sc-label">Codes that still work</h4>
                <div class="sc-group" id="code-list"></div>
            </div>
        </div>
    </div>
`,
        // v4.2: one's chats on another device: the code on the one that has them, and what the other one says it found
        `
    <div class="modal-overlay sc-sheet hidden" id="link-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3 id="link-title">Move to a new phone</h3>
                <button class="sc-ib" id="btn-link-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <div class="sc-qr-box hidden" id="link-picture"></div>
            <p id="link-words" role="status"></p>
            <p class="sc-hint" id="link-hint"></p>
            <div class="sc-pair">
                <button class="sc-btn sc-btn-p hidden" id="btn-link-yes" type="button"></button>
                <button class="sc-btn" id="btn-link-no" type="button"></button>
            </div>
        </div>
    </div>
`,
        // v3.46: pick people to invite to a group (v3.47: or to remove from it)
        `
    <div class="modal-overlay sc-sheet hidden" id="invite-pick-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3 id="invite-pick-title">Invite people</h3>
                <button class="sc-ib" id="btn-invite-pick-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <input type="search" class="sc-input" id="invite-pick-search" placeholder="Search names" aria-label="Search names" autocomplete="off">
            <ul class="invite-pick-list" id="invite-pick-list"></ul>
            <p class="sc-hint" id="invite-pick-hint">Each invite waits in their Pending until they say yes. People who switched off private messages do not get it. Anyone who joins can read what the group has said so far.</p>
            <button class="sc-btn sc-btn-p sc-btn-wide" id="btn-invite-send" type="button" disabled>Send invites</button>
        </div>
    </div>
`,
        // v3.48: make a poll
        `
    <div class="modal-overlay sc-sheet hidden" id="poll-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3>Make a poll</h3>
                <button class="sc-ib" id="btn-poll-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <input type="text" class="sc-input" id="poll-q" data-first maxlength="140" placeholder="Ask something, like: Which rink on Saturday?" aria-label="Question" autocomplete="off">
            <div id="poll-opts" class="poll-opts-edit"></div>
            <button class="sc-btn sc-btn-s" id="btn-poll-add" type="button">+ Add an answer</button>
            <label class="sc-check"><input type="checkbox" id="poll-multi"><span>People can pick more than one</span></label>
            <button class="sc-btn sc-btn-p sc-btn-wide" id="btn-poll-send" type="button" disabled>Send poll</button>
        </div>
    </div>
`,
        // An invite to a group, to say yes to (nothing is ever joined from a link alone)
        `
    <div class="modal-overlay sc-sheet hidden" id="invite-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3>Group invite</h3>
                <button class="sc-ib" id="btn-invite-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <p>You've been invited to join:</p>
            <p class="invite-name" id="invite-name"></p>
            <div class="sc-field-row hidden" id="invite-pw-field">
                <span>This group is password-protected</span>
                <input type="password" class="sc-input" id="invite-pw-input" placeholder="Group password" aria-label="Group password" autocomplete="off">
            </div>
            <p class="sc-hint sc-error invite-error" id="invite-error" role="alert"></p>
            <div class="settings-inline">
                <button class="btn-primary" id="btn-invite-join" type="button">Join group</button>
                <button id="btn-invite-cancel" type="button">Not now</button>
            </div>
        </div>
    </div>
`,
        // v4.4: a backup, for a page that has no place of its own for one (options.saveAs)
        `
    <div class="modal-overlay sc-sheet hidden" id="sc-backup-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3 id="sc-backup-title"></h3>
                <button class="sc-ib" id="btn-sc-backup-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <p id="sc-backup-words"></p>
            <div class="sc-form" id="sc-backup-form">
                <input type="password" class="sc-input" id="sc-backup-pw" data-first placeholder="Password, 8 letters or more" aria-label="Password" autocomplete="new-password">
                <input type="password" class="sc-input" id="sc-backup-pw2" placeholder="The same once more" aria-label="The same password once more" autocomplete="new-password">
            </div>
            <p class="sc-hint sc-error" id="sc-backup-error" role="alert"></p>
            <div class="sc-pair">
                <button class="sc-btn sc-btn-p" id="btn-sc-backup-ok" type="button"></button>
                <button class="sc-btn" id="btn-sc-backup-no" type="button"></button>
            </div>
        </div>
    </div>
`,
        // v3.54: a private group's link, about to be posted where everyone can read it (Actions.okToPost)
        `
    <div class="modal-overlay sc-sheet hidden" id="linkwarn-modal" role="alertdialog" aria-modal="true" aria-labelledby="linkwarn-title" aria-describedby="linkwarn-text">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h"><h3 id="linkwarn-title">Post this link here?</h3></div>
            <p id="linkwarn-text"></p>
            <div class="settings-inline">
                <button class="btn-primary" id="btn-linkwarn-no" type="button" data-first>Keep it private</button>
                <button id="btn-linkwarn-post" type="button">Post it</button>
            </div>
        </div>
    </div>
`,
        // Where to share to (the host's card: a session, a guide)
        `
    <div class="modal-overlay sc-sheet hidden" id="share-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3 id="share-title">Share to…</h3>
                <button class="sc-ib" id="btn-share-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <ul class="conversation-list share-dest-list" id="share-dest-list"></ul>
            <div class="chat-empty hidden" id="share-empty">
                <p>No conversations yet. Join a room or start a group first.</p>
                <button class="sc-btn sc-btn-p" id="btn-share-discover" type="button">Browse rooms</button>
            </div>
        </div>
    </div>
`,
        // v4.0: the chat's own settings. For now your name and the size of the words; more of it comes with its own stage.
        `
    <div class="modal-overlay sc-sheet hidden" id="chat-settings-modal">
        <div class="sc-sheet-box">
            <div class="sc-sheet-h">
                <h3>Chat settings</h3>
                <button class="sc-ib" id="btn-chat-settings-close" type="button" aria-label="Close">${I('x')}</button>
            </div>
            <div class="sc-group">
                <div class="sc-item">
                    <label class="sc-item-l" for="chat-name-input">Your name</label>
                    <input type="text" class="sc-input" id="chat-name-input" maxlength="24" autocomplete="off" enterkeyhint="done">
                    <button class="sc-btn sc-btn-p sc-btn-s" id="btn-chat-name-save" type="button">Save</button>
                    <p class="sc-hint sc-error hidden" id="chat-name-error" role="alert"></p>
                </div>
                <div class="sc-item">
                    <span class="sc-item-l" id="chat-text-label">Text size</span>
                    <span class="sc-seg" id="chat-text-size" role="radiogroup" aria-labelledby="chat-text-label">
                        <button type="button" role="radio" data-size="m">Normal</button>
                        <button type="button" role="radio" data-size="l">Large</button>
                        <button type="button" role="radio" data-size="xl">Larger</button>
                    </span>
                </div>
                <!-- v4.2: the rest of the chat's own settings -->
                <div class="sc-item sc-flat hidden" id="set-notify-row">
                    <span class="sc-item-l" id="set-notify-label">Notifications<small>When you are written to or mentioned, while this page is open behind others</small></span>
                    <button class="sc-switch" id="set-notify" type="button" role="switch" aria-checked="false" aria-labelledby="set-notify-label"></button>
                </div>
            </div>
            <div class="sc-group">
                <button class="sc-item" id="btn-set-link" type="button"><span class="sc-item-l">Your link<small>Whoever opens it can write to you. The first message waits in Pending</small></span>${I('next')}</button>
                <button class="sc-item" id="btn-set-move" type="button"><span class="sc-item-l">Move to a new phone<small>Shows a code to scan with it. Groups you join later follow you to every device</small></span>${I('next')}</button>
                <button class="sc-item hidden" id="btn-set-save" type="button"><span class="sc-item-l">Save a backup<small>One file with your name, groups and the people you talk with</small></span>${I('next')}</button>
                <button class="sc-item hidden" id="btn-set-restore" type="button"><span class="sc-item-l">Restore a backup</span>${I('next')}</button>
                <input type="file" class="hidden" id="set-restore-file" accept=".json,application/json" tabindex="-1" aria-hidden="true">
            </div>
            <div class="sc-group">
                <button class="sc-item sc-fold" type="button" data-fold="blocked" aria-expanded="false" aria-controls="fold-blocked"><span class="sc-item-l">Blocked people</span>${I('down')}</button>
                <div class="sc-form sc-rows hidden" id="fold-blocked"></div>
                <button class="sc-item sc-fold" type="button" data-fold="hidden" aria-expanded="false" aria-controls="fold-hidden"><span class="sc-item-l">Hidden groups</span>${I('down')}</button>
                <div class="sc-form sc-rows hidden" id="fold-hidden"></div>
            </div>
            <div class="sc-group hidden" id="set-filter-row">
                <div class="sc-item sc-flat">
                    <span class="sc-item-l" id="set-filter-label">Word filter in public rooms<small>Has another site check what you write there for rude words first. Never your private chats</small></span>
                    <button class="sc-switch" id="set-filter" type="button" role="switch" aria-checked="true" aria-labelledby="set-filter-label"></button>
                </div>
            </div>
        </div>
    </div>
`
    ];

    /* ---------- Words ----------
     * v4.1: every row of every menu, and the chips over the list, as the chat says them where the page has no words of
     * its own (options.labels). A page other than the skating app had to hand over the whole table, or read "copyText". */
    const ACTIONS = {
        reply: { label: 'Reply' }, replyAdd: { label: 'Add to reply' }, replyOut: { label: 'Take out of reply' },
        copyText: { label: 'Copy text' }, viewPhoto: { label: 'View photo' }, edit: { label: 'Edit' },
        pin: { label: 'Pin to the top' }, unpin: { label: 'Unpin' },
        retry: { label: 'Try again' }, discard: { label: 'Delete', danger: true }, unsend: { label: 'Unsend', danger: true },
        message: { label: 'Message {name}' }, blockUser: { label: 'Block {name}', danger: true }, unblockUser: { label: 'Unblock {name}' },
        notifs: { label: 'Notifications: {when}' }, makePoll: { label: 'Make a poll' }, searchChat: { label: 'Search this chat' },
        invitePeople: { label: 'Invite people' }, inviteCode: { label: 'Invite with a code' }, showQr: { label: 'Show QR code' }, removePeople: { label: 'Remove people', danger: true },
        disappearing: { label: 'Disappearing messages: {when}' }, copyInvite: { label: 'Copy invite link' }, rename: { label: 'Rename group' },
        unlist: { label: 'Take off the public list' }, clearHistory: { label: 'Clear history on this device' },
        leaveGroup: { label: 'Leave group', danger: true }, leaveRoom: { label: 'Leave room', danger: true },
        deleteThread: { label: 'Delete conversation', danger: true }, loadEarlier: { label: 'Load earlier messages' }
    };
    const FILTERS = [
        { id: 'all', label: 'All' }, { id: 'groups', label: 'Groups', badgeId: 'cf-groups-badge' }, { id: 'dms', label: 'Private', badgeId: 'cf-dms-badge' },
        { id: 'muted', label: 'Blocked', chipId: 'cf-muted', dynamic: true }, { id: 'pending', label: 'Pending', chipId: 'cf-pending', dynamic: true }
    ];

    function mount(rootElement, options) {
        // v4.0: the component's own kit, on every page (the skating app handed its own helpers in until now)
        const kit = root.SealedChat && root.SealedChat.kit;
        if (!kit) throw new Error('SealedChat.view: chat/ui/kit.js must be loaded before the view is mounted');
        const { engine, settings, host } = options;
        // v4.1: words for all of it are the view's own; a host hands over the ones it says differently
        const labels = { person: 'Guest', group: 'Group', filters: FILTERS, ...options.labels };
        const { $, $$, el, escapeHtml, delegate, chips, flash, hueDot, shortPk, Popover, Modal } = kit;
        /**
         * A notice. A plain one goes to the host's own stack where it has one (options.toast: one stack on the page);
         * one with a button of its own, or one that stays, is the chat's (kit.toast, inside the chat).
         */
        const toast = (message, type = 'info', ms = 4000, opts = null) => {
            const own = !!opts && typeof opts === 'object' && !!(opts.action || opts.sticky);
            if (options.toast && !own) return options.toast(message, type, ms, typeof opts === 'function' ? opts : (opts && opts.onClick) || null);
            return kit.toast(message, type, ms, opts);
        };
        const copyText = (text, okMsg) => kit.copyText(text, okMsg, toast);
        const stickers = () => (options.stickers ? options.stickers() : null) || null;
        // A message type the host draws. Only a type it really listed: a message's type is whatever its sender wrote, and
        // "constructor" or "toString" must not find something on every object and be taken for a card.
        const hostCards = options.cards || {};
        const cardOf = (m) => (m && typeof m.type === 'string' && Object.prototype.hasOwnProperty.call(hostCards, m.type) ? hostCards[m.type] : null);
        const ANON = labels.person, GROUP = labels.group;
        /** A flag nothing on screen depends on, kept by the host: written without telling anyone where the host can. */
        const remember = (key, value) => (typeof settings.note === 'function' ? settings.note(key, value) : settings.set(key, value));

        /* ---------- The markup goes in ----------
         * The element the chat is mounted in carries .sc-root from here on (chat.css styles nothing outside it); the
         * sheets go into the kit's layer, which carries it too. */
        const before = rootElement.childNodes.length;
        rootElement.classList.add('sc-root');
        rootElement.insertAdjacentHTML('beforeend', panelHtml(kit.icon));
        const panelNodes = [...rootElement.childNodes].slice(before);
        const modalNodes = sheetsHtml(kit.icon).map((html) => {
            const t = document.createElement('template');
            t.innerHTML = html;
            const node = t.content.firstElementChild;
            kit.layer().appendChild(node);
            return node;
        });
        $('invite-name').textContent = GROUP;
        /** Light or dark, on the chat's own element and on what floats above the page. */
        function setTheme(theme) {
            rootElement.setAttribute('data-sc-theme', theme === 'dark' ? 'dark' : 'light');
            kit.themeLayer(rootElement);
        }
        /** How large every word of the chat is: 'm', 'l' or 'xl'. */
        function setTextSize(size) {
            const v = size === 'l' || size === 'xl' ? size : 'm';
            if (v === 'm') rootElement.removeAttribute('data-sc-text'); else rootElement.setAttribute('data-sc-text', v);
            kit.themeLayer(rootElement);
        }
        setTheme(options.theme);
        setTextSize(options.textSize || settings.get('chatText'));

        /* ---------- The view's own state ----------
         * These fields sat in the app's state object until v4.0. The search in a conversation shared a name there with
         * the schedule's search text (each could wipe the other); here it is the chat's alone. */
        const S = {
            drafts: new Map(), boxFor: null,   // v3.56: what was begun in each conversation, and whose words the box holds now
            stickerPack: null,   // v3.49: the sticker pack last opened in the picker (this page load only)
            chatAtBottom: null,  // v3.49.1: is the reader at the bottom of the thread (null: not scrolled yet)
            followNext: false,   // v3.49.1: the next paint goes to the bottom (you just sent something)
            chatOpen: false, chatFilter: 'all',
            replyTos: [],                  // v3.47: what the reply being written answers ({id, who, what}, up to 5)
            editing: null, draftBeforeEdit: '',   // v3.45: the message being edited ({id, kind, convId}), and what the box held before
            shareCtx: null,                // {type:'program'|'guide', payload}
            pendingInvite: null,
            lastRenderedConv: null,        // autofocus + jump-pill reset key
            jumpBase: 0, lastVisibleCount: 0,
            unreadMark: null,              // v3.45: where reading stopped in the open conversation ({key, ts})
            chatFind: null,                // v3.48: the search in the open conversation ({conv, q, hits, at}). Never named "search": that is the host's own search box in more than one app (v3.57)
            finding: null,                 // v4.4: the words being looked for in every conversation (null: the list is the list)
            groupVis: 'private',           // v3.46: New → Create a group: private or public
            listings: [],                  // v3.46: the public groups last listed in New
            heldChip: null,                // v3.45: the reaction chip a finger is holding (the tap that ends a hold is no reaction)
            naming: false,                 // v4.0: the first-visit line's own field is open
            // v4.0, the conversation:
            staged: new Map(),             // a photo picked or pasted in a conversation, waiting there for Send (key → data: URL)
            ghosts: [],                    // words on their way that the engine has not echoed yet ({ id, key, text, ts }: see ghostsFor)
            noteFor: null,                 // the public conversation whose "who can read this" note is up for this visit (privacyNote)
            menuFor: null,                 // the message whose menu is open, and the bubble it hangs from ({ m, anchor })
            unfolded: new Set(),           // runs of messages that came in a flood and were opened to read (the first one's id)
            jumpRoom: false,               // the open conversation is one anyone can walk into: what is new there is a dot, never a number
            immersive: false,              // the host was told a conversation is open (host.immersive)
            saidFull: false,               // the "no room left" notice has been shown this visit (see fullNote)
            heldPhoto: null,               // the photo a finger held until its menu opened (the tap that ends that hold opens no photo)
            swipedAt: 0,                   // when a message was last drawn aside by a finger (a tap that follows at once is none)
            paging: false                  // older messages the reader asked for are being fetched (they are not news: see hear)
        };
        /** Is the open conversation in front of the reader? (The engine counts what arrives there as read.) */
        const onScreen = () => S.chatOpen && host.onScreen();
        const fromHtml = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; };

        const tickNow = () => (root.performance && root.performance.now ? root.performance.now() : Date.now());
        const lineSince = tickNow();       // (see paintLine)
        let offline = false, lineTimer = null;

        /* ================= Render ================= */
        const Render = {}, Actions = {};
        const redraw = () => { if (host.booted()) Render.chatUI(engine.getState()); };

        /* ---------- v4.0: done at once, with a moment to take it back ----------
         * What can be undone is not asked about: unsending a message, leaving a room, deleting a request, declining an
         * invite. It shows as done at once, a notice offers Undo for five seconds, and only when that notice ends is
         * the engine told (at once if the page is put away or closed first: the kit sees to that). Until then the
         * thing is "in limbo": the engine still has it, and the screens here leave it out. */
        const limbo = { unsent: new Map(), left: new Map(), reqs: new Map(), invites: new Map() };
        function later(map, id, words, commit, extra = null, undone = null) {
            const was = map.get(id);
            if (was) { was.quiet = true; was.job.cancel(); }
            const entry = { ...(extra || {}), quiet: false };
            entry.job = kit.undoable(words, () => { map.delete(id); commit(entry); redraw(); }, { undo: () => { if (map.get(id) === entry) map.delete(id); if (undone && !entry.quiet) undone(); if (!entry.quiet) redraw(); } });
            map.set(id, entry);
            redraw();
        }
        /* v4.0: an unsend is a wish that outlives the page. The screen says "Message unsent" at the tap, and the others are
         * told when Undo has had its five seconds: a tab closed in between told nobody, and the message stood there again
         * at the next start, as sent. So the wish is written down at the tap (chatUnsendLater, with the host's settings),
         * struck out by Undo or once the others have been told, and what is still written is done by the next page that
         * has the chat open. One that could not go out while nobody was looking stays written, and keeps reading as unsent.
         * (Another tab leaves a wish alone while its Undo may still be on offer in the tab that made it.) */
        const WISHES = 'chatUnsendLater', WISH_YOUNG = 8000, WISH_OLD = 7 * 86400000;
        const wishes = () => { const l = settings.get(WISHES); return Array.isArray(l) ? l.filter(x => x && typeof x.id === 'string' && typeof x.convId === 'string') : []; };
        const wish = (kind, convId, id) => remember(WISHES, [...wishes().filter(x => x.id !== id), { kind, convId, id, at: Date.now() }].slice(-50));
        const unwish = (id) => { const l = wishes(); if (l.some(x => x.id === id)) remember(WISHES, l.filter(x => x.id !== id)); };
        const telling = new Set();         // the wishes on their way to the engine now
        let wishTimer = null;
        const wishLater = (ms) => { clearTimeout(wishTimer); wishTimer = setTimeout(finishWishes, ms); };
        /** Tell the others. late: not at the end of a notice someone is looking at, but later on, by itself. */
        async function tellUnsend(x, late = false) {
            if (telling.has(x.id)) return;
            telling.add(x.id);
            limbo.unsent.set(x.id, { told: true, quiet: true, job: { cancel() {}, flush() {} } });   // (it reads as unsent meanwhile)
            const alone = late || document.visibilityState === 'hidden';
            let ok = false;
            try { ok = await engine.unsend(x.kind, x.convId, x.id, { again: true, quiet: alone }); } catch { ok = false; }
            telling.delete(x.id);
            if (ok || !alone) { unwish(x.id); limbo.unsent.delete(x.id); }   // (someone is looking, and the engine has said that it did not work: the message is back)
            else wishLater(20000);
            redraw();
        }
        function finishWishes() {
            const list = wishes();
            if (!list.length || !host.booted()) return;
            const st = engine.getState(), up = engine.getConnectionStatus() === 'connected' && document.visibilityState !== 'hidden';
            let wait = 0;
            for (const x of list) {
                const e = limbo.unsent.get(x.id);
                if (telling.has(x.id) || (e && !e.told)) continue;       // (its Undo is on offer here)
                const age = Date.now() - x.at;
                if (!(age < WISH_OLD)) { unwish(x.id); limbo.unsent.delete(x.id); continue; }
                if (!e && age < WISH_YOUNG) { wait = Math.max(wait, WISH_YOUNG - age); continue; }
                const conv = x.kind === 'dm' ? st.dmThreads[x.convId] : st.groups[x.convId], m = conv && engine.msgById(conv.messages, x.id);
                if (!m || !m.mine || m.localId) continue;                // (not on this device, or not yet)
                if (!e) limbo.unsent.set(x.id, { told: true, quiet: true, job: { cancel() {}, flush() {} } });
                if (up) tellUnsend(x, true); else wait = wait || 3000;
            }
            if (wait) wishLater(wait);
        }

        /** Something in limbo is wanted after all (it was opened, joined again, written to): it is simply back. */
        function unLimbo(map, id) { const e = map.get(id); if (e) { e.quiet = true; e.job.cancel(); } }
        /** What a request held when it was put away: a message that comes after that keeps it (see Actions.deleteRequest). */
        const reqSig = (threads, pk) => { const l = threads && threads[pk] && threads[pk].messages; return l && l.length ? `${l.length}|${l[l.length - 1].id || l[l.length - 1].ts}` : ''; };
        /** How many things wait in Pending, less what was just put away with Undo still on offer. */
        function waiting(chatState) {
            let n = chatState.requestCount || 0;
            if (!n || (!limbo.reqs.size && !limbo.invites.size)) return n;
            const req = engine.getRequests();
            n -= req.dms.filter(d => limbo.reqs.has(d.pk)).length + req.invites.filter(i => limbo.invites.has(i.gid)).length;
            return Math.max(0, n);
        }

        Render.chatUI = function (chatState) {
            if (wishes().some(x => !limbo.unsent.has(x.id))) finishWishes();   // v4.0: unsent on a page that was closed first (see WISHES)
            // a request put away a moment ago that has had a new message since: it is a request again (nothing unread is dropped)
            for (const [pk, e] of [...limbo.reqs]) if (reqSig(chatState.dmThreads, pk) !== e.sig) unLimbo(limbo.reqs, pk);
            const totalUnread = (chatState.totalGroupUnread || 0) + (chatState.totalDmUnread || 0);
            host.unread(totalUnread);       // v4.0: the page's own badges (its Chats tab; v3.32: the same count where there is no tab to carry it)
            Render.conversations(chatState);
            Render.activeChat(chatState);
            Render.discoverRooms(chatState);
            fullNote(chatState);
            if (!S.caughtOnce) paintLine();
        };
        /**
         * seam: a "storage is full" notice. The engine will say when this device could not keep everything
         * (engine.storageFull(), or state.storageFull: true); today it does not say, and nothing shows. Said once a
         * visit, in a notice of the chat's own that stays until it is dismissed: by then older messages are gone, and
         * that is not something to learn from a line that fades in four seconds.
         */
        function fullNote(chatState) {
            const full = engine.storageFull ? !!engine.storageFull() : !!(chatState && chatState.storageFull);
            if (!full || S.saidFull) return;
            S.saidFull = true;
            toast('This device has no room left for the chat. Older messages here were dropped to make room.', 'info', 0, { sticky: true });
        }

        /* ---------- v4.0: the list ----------
         * Two quiet sections: "Yours" (private messages and your own groups) above "Rooms" (the main rooms and public
         * groups, which strangers fill). A row is a real button: a face, the name, who spoke last and what, when; a
         * number where something new is yours, an @ for a mention, and for a room only a plain dot, never a number. */
        const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const clockOf = (d) => {
            const h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
            if (settings.get('timeFormat') === '24h') return `${String(h).padStart(2, '0')}:${m}`;
            return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h >= 12 ? 'PM' : 'AM'}`;
        };
        /** When a conversation last spoke, short: 2:30 PM today, Mon within the week, Dec 20 before that (with the year once it is another). */
        function listTime(ts) {
            const d = new Date(ts || NaN), now = new Date();
            if (Number.isNaN(d.getTime())) return '';
            if (d.toDateString() === now.toDateString()) return clockOf(d);
            const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
            if (days > 0 && days < 7) return DAYS[d.getDay()];
            return `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() !== now.getFullYear() ? `, ${d.getFullYear()}` : ''}`;
        }
        /** A place anyone can walk into (a main room, a public group): it goes under "Rooms" and never shows a number. */
        const isRoom = (c) => c.kind === 'group' && !!(c.isPublic || c.listed);
        /** seam: the dot for a room with something new. The engine will say which rooms (state.roomDots: id → true); today a room has something new when anything in it is unread. */
        const roomHasNew = (c, chatState) => (chatState && chatState.roomDots ? !!chatState.roomDots[c.id] : c.unread > 0);
        /** seam: the longer tag that tells two people of one name apart. The engine will offer shortTag(pk); today it is the first six characters of the key. */
        const tagOf = (pk) => (engine.shortTag ? engine.shortTag(pk) : shortPk(pk));
        /* seam: drafts kept across a reload. The engine will offer getDraft(kind, id) and setDraft(kind, id, text); today
         * what was begun in a conversation is kept here, for as long as the page lives. */
        const keyOf = (kind, id) => `${kind === 'dm' ? 'dm' : 'g'}:${id}`;
        const partsOf = (key) => { const i = key.indexOf(':'); return [key.slice(0, i) === 'dm' ? 'dm' : 'group', key.slice(i + 1)]; };
        const draftGet = (key) => (engine.getDraft ? engine.getDraft(...partsOf(key)) : S.drafts.get(key)) || '';
        function draftSet(key, text) {
            if (engine.setDraft) engine.setDraft(...partsOf(key), text || '');
            else if (text) S.drafts.set(key, text); else S.drafts.delete(key);
        }
        /** What was begun in a conversation and not sent, for its row (the conversation whose words the box holds is asked of the box). */
        function draftOf(kind, id) {
            const key = keyOf(kind, id);
            const words = (S.boxFor === key ? (S.editing ? S.draftBeforeEdit || '' : $('chat-input').value) : draftGet(key)).trim();
            return words || (S.staged.has(key) ? 'Photo' : '');   // (v4.0: a photo picked there and not sent yet is begun too)
        }
        /** The last thing said in a conversation that its row may show: by the engine's own rule, not the app's own lines and nobody you blocked. */
        function lastSaid(c, chatState) {
            const conv = c.kind === 'dm' ? (chatState.dmThreads || {})[c.id] : (chatState.groups || {})[c.id];
            const list = (conv && conv.messages) || [];
            for (let i = list.length - 1; i >= 0; i--) { const m = list[i]; if (!m.system && !engine.Mutes.has(m.fromPubkey)) return m; }
            return null;
        }
        const badge = (text, label) => el('span', { class: 'sc-badge', role: 'img', 'aria-label': label }, [text]);

        Render.convRow = function (c, chatState = engine.getState()) {
            const room = isRoom(c);
            const quiet = engine.notifOf(c.kind, c.id).mode === 'off';
            const li = el('li', { class: 'conv-item' + (c.unread ? ' unread' : '') + (c.muted ? ' is-muted' : ''), dataset: { kind: c.kind, id: c.id } });
            // a circle is a person, a rounded square is a place: a main room wears its own emoji, a group its letter
            const face = c.kind === 'dm' ? kit.avatar(c.id, c.name) : kit.avatar(c.id, c.name, c.isPublic ? { square: true, glyph: c.emoji || '💬' } : { square: true });
            // who spoke: "You" as the engine says it, and in a group the name of whoever said the last thing
            const said = lastSaid(c, chatState), text = c.preview || '', mine = !!(said && said.mine) && text.startsWith('You: ');
            const who = mine ? 'You' : (said && c.kind !== 'dm' ? said.from || ANON : '');
            const draft = draftOf(c.kind, c.id);
            const prev = draft
                ? [el('b', { class: 'sc-draft' }, ['Draft:']), ` ${draft.replace(/\s+/g, ' ').slice(0, 60)}`]
                : who ? [el('b', {}, [`${who}:`]), ` ${mine ? text.slice(5) : text}`] : [text];
            let end = null;
            if (room) {
                if (!quiet && roomHasNew(c, chatState)) end = c.mentions ? badge('@', 'You were mentioned') : el('span', { class: 'sc-dot', role: 'img', 'aria-label': 'Something new' });
            } else if (c.unread) {
                end = badge(c.mentions ? `@ ${c.unread}` : String(c.unread), `${c.unread} new${c.mentions ? ', you were mentioned' : ''}`);
            }
            const when = el('span', { class: 'sc-row-time conv-time', html: (quiet ? `<span role="img" aria-label="Notifications off">${kit.icon('belloff', 'sc-i-s')}</span>` : '') + escapeHtml(room && !said ? '' : listTime(c.lastTs)) });
            li.appendChild(el('button', { class: 'sc-row' + (end ? ' sc-is-unread' : ''), type: 'button' }, [
                fromHtml(face),
                el('span', { class: 'sc-row-main conv-info' }, [
                    el('strong', { class: 'sc-row-name sc-clip' }, [c.name + (c.muted ? ' (blocked)' : '')]),
                    when,
                    el('span', { class: 'sc-row-prev sc-clip conv-preview' }, prev),
                    end ? el('span', { class: 'sc-row-end' }, [end]) : null
                ])
            ]));
            return li;
        };
        const section = (words, key) => el('li', { class: 'sc-sec', dataset: { key: `sec-${key}` } }, [words]);
        /** Pending, as a row at the top when something waits there: what waits, in words. */
        function pendingRow() {
            const req = engine.getRequests();
            const inv = req.invites.filter(i => !limbo.invites.has(i.gid)).length, dms = req.dms.filter(d => !limbo.reqs.has(d.pk)).length;
            const say = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
            const words = [inv ? say(inv, 'an invite', 'invites') : '', dms ? say(dms, 'a message request', 'message requests') : ''].filter(Boolean).join(' and ');
            return el('li', { class: 'sc-row-li', dataset: { key: 'pending' } }, [
                el('button', { class: 'sc-row', type: 'button', dataset: { openPending: '1' } }, [
                    el('span', { class: 'sc-av sc-av-sq sc-av-room', 'aria-hidden': 'true', html: kit.icon('tray') }),
                    el('span', { class: 'sc-row-main' }, [
                        el('strong', { class: 'sc-row-name sc-clip' }, ['Pending']),
                        el('span', { class: 'sc-row-time', html: kit.icon('next', 'sc-i-s') }),
                        el('span', { class: 'sc-row-prev sc-clip' }, [words.charAt(0).toUpperCase() + words.slice(1)])
                    ])
                ])
            ]);
        }

        /** v3.46: what waits in Pending: group invites first, then conversations started by people you have not talked to. */
        function renderPending(list) {
            const req = engine.getRequests();
            const invites = req.invites.filter(i => !limbo.invites.has(i.gid)), dms = req.dms.filter(d => !limbo.reqs.has(d.pk));
            if (!invites.length && !dms.length) {
                list.appendChild(el('li', { class: 'conv-empty' }, ['Nothing waiting. New conversations from people you have not talked to, and invites to groups, wait here until you say yes.']));
                return;
            }
            const btn = (label, data, cls = '') => el('button', { class: 'sc-btn sc-btn-s pending-btn' + (cls ? ' ' + cls : ''), type: 'button', dataset: data }, [label]);
            invites.forEach(i => {
                list.appendChild(el('li', { class: 'conv-item pending-item', dataset: { invite: i.gid } }, [
                    fromHtml(kit.avatar(i.gid, i.name, { square: true })),
                    el('div', { class: 'conv-info' }, [
                        el('strong', {}, [i.name]),
                        el('span', { class: 'conv-preview' }, [`Invite from ${i.fromName} · ${i.listed ? 'public group' : 'private group'} · ${listTime(i.ts)}`]),
                        el('div', { class: 'pending-actions' }, [btn('Join', { inviteJoin: i.gid }, 'sc-btn-p'), btn('Decline', { inviteNo: i.gid }), btn('Block', { block: i.from, name: i.fromName }, 'sc-btn-d')])
                    ])
                ]));
            });
            dms.forEach(d => {
                list.appendChild(el('li', { class: 'conv-item pending-item', dataset: { kind: 'dm', id: d.pk } }, [
                    fromHtml(kit.avatar(d.pk, d.name)),
                    el('div', { class: 'conv-info' }, [
                        // (the part that opens it to read is a button; its answers stand beside it)
                        el('button', { class: 'sc-row', type: 'button' }, [
                            el('strong', {}, [`${d.name} `, el('span', { class: 'pk-tag' }, [tagOf(d.pk)])]),
                            el('span', { class: 'conv-preview' }, [`${d.count} message${d.count === 1 ? '' : 's'} · tap to read`])
                        ]),
                        el('div', { class: 'pending-actions' }, [btn('Accept', { reqYes: d.pk }, 'sc-btn-p'), btn('Delete', { reqNo: d.pk }), btn('Block', { block: d.pk, name: d.name }, 'sc-btn-d')])
                    ])
                ]));
            });
        }

        /**
         * v3.50.2: put these rows in a list, keeping each old row whose key and markup are unchanged. The lists were emptied and
         * rebuilt on every chat update (a busy room updates all the time): the row under a resting pointer was a new element
         * each time and lost its hover for a moment, so General flashed under the mouse. Clicks are delegated (by data-*),
         * so a kept row behaves exactly like a new one.
         */
        function keepRows(box, fresh, keyOf) {
            fresh.forEach((n, i) => { n.__key = keyOf(n, i); n.__html = n.outerHTML; });
            const old = new Map();
            for (const n of box.children) if (n.__key != null) old.set(n.__key, n);
            const nodes = fresh.map(n => { const was = old.get(n.__key); return was && was.__html === n.__html ? was : n; });
            nodes.forEach((node, i) => { const cur = box.children[i]; if (cur !== node) box.insertBefore(node, cur || null); });
            while (box.children.length > nodes.length) box.lastElementChild.remove();
        }
        /** The chip of the list that is shown wears the mark. */
        const markFilter = () => $$('#chat-filters .sc-chip').forEach(c => { const on = c.dataset.cf === S.chatFilter; c.classList.toggle('active', on); c.setAttribute('aria-pressed', on ? 'true' : 'false'); });

        /**
         * v4.4: what was found, in the list's own place: conversations by their name, then messages, the newest first. All of
         * it is on this device and stays there. Not looked through: what waits in Pending, people who are blocked, what
         * was unsent, and what came in a flood.
         */
        const FOUND_MOST = 60;
        Render.found = function (frag, all, chatState) {
            const q = S.finding.toLowerCase(), named = all.filter(c => !c.muted && c.name.toLowerCase().includes(q)), hits = [];
            for (const c of all) {
                if (c.muted) continue;
                const conv = c.kind === 'dm' ? chatState.dmThreads[c.id] : chatState.groups[c.id];
                for (const m of (conv && conv.messages) || []) if (!m.deleted && !m.system && !m.flood && !(m.fromPubkey && engine.Mutes.has(m.fromPubkey)) && wordsOf(m).toLowerCase().includes(q)) hits.push([c, m]);
            }
            hits.sort((a, b) => b[1].ts - a[1].ts);
            if (named.length) { frag.appendChild(section('Chats', 'found-chats')); named.forEach(c => frag.appendChild(Render.convRow(c, chatState))); }
            if (hits.length) frag.appendChild(section(hits.length > FOUND_MOST ? `Messages, the newest ${FOUND_MOST}` : 'Messages', 'found-messages'));
            hits.slice(0, FOUND_MOST).forEach(([c, m]) => {
                const face = c.kind === 'dm' ? kit.avatar(c.id, c.name) : kit.avatar(c.id, c.name, c.isPublic ? { square: true, glyph: c.emoji || '💬' } : { square: true });
                frag.appendChild(el('li', { class: 'sc-row-li sc-hit', dataset: { kind: c.kind, id: c.id, mid: m.id } }, [el('button', { class: 'sc-row', type: 'button' }, [
                    fromHtml(face),
                    el('span', { class: 'sc-row-main' }, [
                        el('strong', { class: 'sc-row-name sc-clip' }, [c.name]),
                        el('span', { class: 'sc-row-time' }, [listTime(m.ts)]),
                        el('span', { class: 'sc-row-prev sc-clip' }, [el('b', {}, [`${m.mine ? 'You' : m.from || c.name}: `]), ...around(m, q)])
                    ])
                ])]));
            });
            if (!named.length && !hits.length) frag.appendChild(el('li', { class: 'conv-empty' }, [`Nothing found for "${S.finding}". Only what is on this device is looked through.`]));
        };
        /** A message's words around the ones that were looked for, those marked. */
        function around(m, q) {
            const has = (t) => t.toLowerCase().includes(q), text = (has(gistOf(m)) ? gistOf(m) : wordsOf(m)).replace(/\s+/g, ' ').trim(), at = text.toLowerCase().indexOf(q);
            if (at < 0) return [text.slice(0, 80)];
            const from = at > 24 ? text.lastIndexOf(' ', at - 16) + 1 : 0;
            return [`${from ? '…' : ''}${text.slice(from, at)}`, el('mark', {}, [text.slice(at, at + q.length)]), text.slice(at + q.length, at + q.length + 80)];
        }
        Actions.openFind = function () {
            S.finding = '';
            $('chat-find').classList.remove('hidden');
            $('btn-chat-find').setAttribute('aria-expanded', 'true');
            $('chat-find-input').value = '';
            redraw();
            $('chat-find-input').focus();
        };
        Actions.closeFind = function () {
            if (S.finding === null) return;
            const had = $('chat-find').contains(document.activeElement);
            S.finding = null;
            $('chat-find').classList.add('hidden');
            $('btn-chat-find').setAttribute('aria-expanded', 'false');
            redraw();
            if (had) $('btn-chat-find').focus();
        };
        /** A message that was found: its conversation, at that message, with the search in the conversation standing ready to go on. */
        Actions.openFound = function (kind, id, mid) {
            const q = S.finding;
            Actions.openConversation(kind, id);
            if ($('chat-input') === document.activeElement) $('chat-input').blur();
            // (after the thread has been drawn and has put itself where it opens: at its newest)
            requestAnimationFrame(() => requestAnimationFrame(() => {
                Actions.openSearch(false);
                $('chat-search-input').value = q || '';
                Actions.searchRun();
                if (!S.chatFind) return;
                const at = S.chatFind.hits.indexOf(mid);
                if (at >= 0) { S.chatFind.at = at; Actions.searchMark(true); }
            }));
        };

        Render.conversations = function (chatState) {
            const all = engine.getConversations().filter(c => !(c.kind === 'group' && limbo.left.has(c.id)));   // (a room just left, Undo still on offer)
            const pendingN = waiting(chatState);
            // v3.46: the last thing in Pending was handled: back to everything (an empty Pending tab says nothing)
            if (S.chatFilter === 'pending' && !pendingN) { S.chatFilter = 'all'; markFilter(); }
            const f = S.chatFilter;
            const shown = all.filter(c => {
                if (f === 'groups') return c.kind === 'group';
                if (f === 'dms') return c.kind === 'dm' && !c.muted;
                if (f === 'muted') return c.muted;
                return !c.muted; // 'all' keeps muted threads tucked away
            });

            const list = $('conversation-list');
            const frag = document.createDocumentFragment();   // v3.50.2: built aside, then only what changed goes in
            const looking = !!S.finding && S.finding.length > 1;
            $('chats-list-mode').classList.toggle('sc-finding', S.finding !== null);
            if (looking) Render.found(frag, all, chatState);
            else if (f === 'pending') renderPending(frag);
            else {
                if (pendingN && f === 'all') frag.appendChild(pendingRow());
                if (!shown.length) {
                    const li = el('li', { class: 'conv-empty' });
                    if (f === 'muted') li.textContent = 'Nobody is blocked.';
                    else if (f === 'dms') li.textContent = 'No DMs yet. Tap someone\'s name in any chat to message them.';
                    else {
                        li.append(
                            el('p', {}, ['No conversations yet.']),
                            el('button', { class: 'sc-btn sc-btn-p sc-btn-s', type: 'button', onclick: () => Actions.openNew('find') }, ['Browse rooms'])
                        );
                    }
                    frag.appendChild(li);
                } else if (f === 'all' || f === 'groups') {
                    const yours = shown.filter(c => !isRoom(c)), all5 = shown.filter(isRoom);
                    // the rooms where someone has spoken first. (A room nobody has spoken in is as new as the day it was
                    // joined: for someone new here four empty ones stood above the one with people in it.)
                    const spoken = all5.map(c => !!lastSaid(c, chatState)), rooms = [...all5.filter((c, i) => spoken[i]), ...all5.filter((c, i) => !spoken[i])];
                    if (yours.length) { frag.appendChild(section('Yours', 'yours')); yours.forEach(c => frag.appendChild(Render.convRow(c, chatState))); }
                    if (rooms.length) { frag.appendChild(section('Rooms', 'rooms')); rooms.forEach(c => frag.appendChild(Render.convRow(c, chatState))); }
                } else {
                    shown.forEach(c => frag.appendChild(Render.convRow(c, chatState)));
                }
            }
            keepRows(list, [...frag.children], (n, i) => (looking ? `find|${n.dataset.mid || n.dataset.key || `${n.dataset.kind}:${n.dataset.id}`}` : n.dataset.key ? `${f}|${n.dataset.key}` : n.dataset.kind ? `${f}|${n.dataset.kind}:${n.dataset.id}` : n.dataset.invite ? `${f}|i:${n.dataset.invite}` : `${f}|${i}`));

            // numbers on the chips only for what is yours (a room's chatter is no count of yours)
            const sum = (pick) => all.filter(pick).reduce((s, c) => s + c.unread, 0);
            const gUnread = sum(c => c.kind === 'group' && !isRoom(c)), dUnread = sum(c => c.kind === 'dm');
            $('cf-groups-badge').textContent = gUnread; $('cf-groups-badge').classList.toggle('hidden', !gUnread);
            $('cf-dms-badge').textContent = dUnread; $('cf-dms-badge').classList.toggle('hidden', !dUnread);
            const mutedThreads = all.filter(c => c.muted).length;
            $('cf-muted').classList.toggle('hidden', !mutedThreads && f !== 'muted');
            $('cf-muted').textContent = `Blocked${mutedThreads ? ` (${mutedThreads})` : ''}`;
            // v3.46: the Pending tab shows up when something waits there
            $('cf-pending').classList.toggle('hidden', !pendingN && f !== 'pending');
            $('cf-pending').textContent = `Pending${pendingN ? ` (${pendingN})` : ''}`;
            $('cf-pending').classList.toggle('has-pending', !!pendingN);

            $('chats-list-mode').classList.toggle('hidden', S.chatOpen);
            $('chats-convo-mode').classList.toggle('hidden', !S.chatOpen);
            wholeScreen(S.chatOpen);
            kit.placeNotices();                              // (an Undo notice still up goes with the reader, from the conversation to the list)
            Render.hello(chatState);
        };
        /**
         * v4.0: a conversation is open, or was left: the host is told, each time it changes (host.immersive). On a phone
         * the skating app puts its own top bar and tabs away meanwhile: with them, under 300 px were left for the
         * messages. The conversation's own back arrow leads out.
         */
        function wholeScreen(on) {
            if (S.immersive === !!on) return;
            S.immersive = !!on;
            if (!on) { fitKeyboard(); setTray(false); S.noteFor = null; }
            if (typeof host.immersive === 'function') host.immersive(S.immersive);
        }

        /* ---------- v4.0: your name, said on the first visit ----------
         * A newcomer posts under a name the app made up and was never shown it. One line under "Chats" says it, with
         * Change beside it (a field opens in place). It goes once a name has been chosen, and after the day it was
         * first shown: the name is also in the chat's settings sheet. */
        const helloDue = () => {
            if (settings.get('displayName')) return false;
            const day = settings.get('chatHello');
            return !day || day === new Date().toDateString();
        };
        Render.hello = function (chatState) {
            const name = (chatState && chatState.myName) || '';
            const show = !!name && !S.naming && helloDue();
            const line = $('chat-hello');
            if (line.classList.contains('hidden') === show) line.classList.toggle('hidden', !show);
            if (!show) return;
            setText($('chat-hello-name'), name);
            setHtml($('chat-hello-face'), kit.avatar(chatState.myPublicKey, name, 'sc-av-xs'));
        };
        /** The day the line was first in front of someone is written down (helloSeen, in bind: only once it really is on screen). */
        const helloWasSeen = () => { if (!settings.get('chatHello') && helloDue()) remember('chatHello', new Date().toDateString()); };
        let helloSeen = null;
        /** A new name, from the first-visit line or from chat settings. → did the engine take it (it says no to nothing, and to words its filter refuses) */
        function saveName(value, errorNode) {
            const up = host.booted();
            const ok = up && engine.setDisplayName(String(value || ''));
            errorNode.textContent = ok ? '' : up ? 'That name will not work. Try another.' : 'The chat is still starting. Try again in a moment.';
            errorNode.classList.toggle('hidden', !!ok);
            if (ok) toast(`You are ${engine.getState().myName} here now.`, 'success', 2500);
            return !!ok;
        }
        Actions.changeName = function () {
            S.naming = true;
            $('chat-hello').classList.add('hidden');
            $('chat-hello-error').classList.add('hidden');
            $('chat-hello-edit').classList.remove('hidden');
            const field = $('chat-hello-input');
            field.value = (host.booted() && engine.getState().myName) || '';
            field.focus();
            field.select();
        };
        Actions.cancelName = function () {
            if (!S.naming) return;
            S.naming = false;
            $('chat-hello-edit').classList.add('hidden');
            if (host.booted()) Render.hello(engine.getState());
            if (!$('chat-hello').classList.contains('hidden')) $('btn-hello-change').focus();
        };
        /** v4.0: the chat's own settings. For now a sheet with your name and the size of the words. */
        const paintTextSize = () => {
            const cur = rootElement.getAttribute('data-sc-text') || 'm';
            $$('#chat-text-size button').forEach(b => { const on = b.dataset.size === cur; b.classList.toggle('active', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
        };
        Actions.openChatSettings = function () {
            $('chat-name-input').value = (host.booted() && engine.getState().myName) || '';
            $('chat-name-error').classList.add('hidden');
            paintTextSize();
            paintSettings();
            Modal.open('chat-settings-modal');
        };

        /**
         * v3.48: a poll: each answer a button with its bar (share of the voters) and count, yours ticked; who picked what
         * in each answer's title. A poll waiting in Pending, or in a closed group, cannot be voted on.
         */
        Render.poll = function (m, opts) {
            const p = m.data, votes = m.votes || {}, me = opts.me;
            const counts = p.opts.map(() => 0), who = p.opts.map(() => []);
            Object.entries(votes).forEach(([pk, v]) => (v.picks || []).forEach(i => { if (i < counts.length) { counts[i]++; who[i].push(pk); } }));
            const voters = Object.values(votes).filter(v => v.picks?.length).length, mine = new Set(votes[me]?.picks || []);
            const nameOf = (pk) => (pk === me ? 'You' : (opts.nameOf ? opts.nameOf(pk) : ANON));
            const off = !!(opts.request || m.localId || opts.closed);
            const rows = p.opts.map((o, i) => {
                const pct = voters ? Math.round(counts[i] / voters * 100) : 0;
                return `<button class="poll-opt${mine.has(i) ? ' mine' : ''}" type="button" data-vote="${i}"${off ? ' disabled' : ''} aria-pressed="${mine.has(i)}" title="${escapeHtml(who[i].map(nameOf).join(', ') || 'No votes yet')}"><span class="poll-bar" style="width:${pct}%"></span><span class="poll-label">${mine.has(i) ? '✓ ' : ''}${escapeHtml(o)}</span><span class="poll-n">${counts[i]}</span></button>`;
            }).join('');
            return `<div class="poll"><div class="poll-q">${escapeHtml(p.q)}</div>${rows}<div class="poll-foot">${voters} ${voters === 1 ? 'vote' : 'votes'}${p.multi ? ' · pick any' : ' · pick one'}</div></div>`;
        };
        /** v3.50: minutes after midnight on the reader's clock: 6 PM, 6:30 PM (or 6 with suffix off), 18:00. */
        const minClock = (v, suffix = true) => {
            const h = Math.floor(v / 60) % 24, mm = v % 60;
            if (settings.get('timeFormat') === '24h') return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
            const h12 = h % 12 === 0 ? 12 : h % 12;
            return `${h12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${suffix ? (h >= 12 ? ' PM' : ' AM') : ''}`;
        };
        /** v3.50: a span: 6–8 PM, 11 AM–1 PM, 18:00–20:00. */
        const minSpan = ([f, t]) => {
            if (settings.get('timeFormat') === '24h') return `${minClock(f)}–${minClock(t)}`;
            const pm = (v) => Math.floor(v / 60) % 24 >= 12;
            return `${minClock(f, pm(f) !== pm(t))}–${minClock(t)}`;
        };
        /**
         * v3.48: "I'm going" under a shared session, and who is. v3.50: with when, if they said: their hours next to their
         * name, and a strip of the session's times showing how many will be there in each (the busiest named).
         */
        Render.going = function (m, opts) {
            if (m.localId || opts.request) return '';
            const pks = (m.reacts && m.reacts[engine.GOING]) || [], me = opts.me, mine = pks.includes(me);
            const at = (pk) => m.goingAt?.[pk]?.at || null;
            const nameOf = (pk) => (pk === me ? 'You' : (opts.nameOf ? opts.nameOf(pk) : ANON));
            const who = (pk) => nameOf(pk) + (at(pk) ? ' ' + minSpan(at(pk)) : '');
            const order = [...pks].sort((x, y) => (x === me ? -1 : y === me ? 1 : (at(x)?.[0] ?? 9999) - (at(y)?.[0] ?? 9999)));
            const names = order.slice(0, 4).map(who).join(', ') + (pks.length > 4 ? ` and ${pks.length - 4} more` : '');
            const myAt = mine ? at(me) : null;
            const slots = engine.goingSlots ? engine.goingSlots(m.data) : null;
            // the time is never asked for: going is one tap, and a time can be added after (or never)
            const timeBtn = mine && slots && !opts.closed ? `<button class="going-time${myAt ? ' set' : ''}" type="button" data-going-time="1" aria-label="${myAt ? escapeHtml(`Your time: ${minSpan(myAt)}. Change it`) : 'Add the time you will be there (optional)'}">${escapeHtml(myAt ? minSpan(myAt) : 'Add your time')}</button>` : '';
            let strip = '';
            if (slots && pks.some(at)) {
                const counts = slots.slots.map(([f, t]) => pks.filter(pk => { const a = at(pk); return !!a && a[0] < t && a[1] > f; }).length);
                // the busiest stretch is named only when people overlap (two or more at once), as the whole run of it
                const most = Math.max(...counts);
                let r0 = -1, r1 = -1;
                if (most >= 2) { r0 = counts.indexOf(most); r1 = r0; while (r1 + 1 < counts.length && counts[r1 + 1] === most) r1++; }
                const peak = r0 >= 0 ? minSpan([slots.slots[r0][0], slots.slots[r1][1]]) : null;
                strip = `<div class="going-strip" role="img" aria-label="${escapeHtml(peak ? `Busiest ${peak}: ${most} there` : 'Who will be there when')}">${counts.map((n, i) => `<i class="${n ? 'n' : ''}${most >= 2 && n === most ? ' top' : ''}" style="height:${n ? Math.round(35 + 65 * n / most) : 14}%" title="${escapeHtml(`${minSpan(slots.slots[i])}: ${n} going`)}"></i>`).join('')}</div>${peak ? `<div class="going-best">Busiest ${escapeHtml(peak)}: ${most} there</div>` : ''}`;
            }
            return `<div class="going-row"><button class="going-btn${mine ? ' on' : ''}" type="button" data-going="${mine ? 0 : 1}"${opts.closed ? ' disabled' : ''} aria-pressed="${mine}">${mine ? '✓ Going' : "I'm going"}</button>${timeBtn}${pks.length ? `<span class="going-who">${pks.length} going: ${escapeHtml(names)}</span>` : ''}</div>${strip}`;
        };
        /**
         * v3.53: a group's link in a message, as a card: what it is called and the way in. No numbers and no "last active"
         * (v3.54): see chat-v2.js groupLinks.
         */
        Render.groupCard = function (inv, i) {
            // v4.2: an invite code's link says nothing by itself (what it leads to is looked up when it is opened); a person's own link says whose it is
            const g = inv.mode === 'code' ? { name: 'Invite to a group', kind: 'It ends by itself', mark: '#', tint: inv.code, go: 'Open' }
                : inv.mode === 'user' ? { name: inv.name, kind: `Private message · ${tagOf(inv.pk)}`, tint: inv.pk, go: 'Write' } : engine.groupOf(inv);
            if (!g) return '';
            const mark = g.mark || g.name.split(/\s+/).map(w => Array.from(w)[0] || '').filter(ch => /[\p{L}\p{N}]/u.test(ch)).slice(0, 2).join('').toUpperCase() || '#';
            const kind = escapeHtml(g.kind || (g.room ? 'Main room' : 'Group chat') + (g.joined ? ' · you are in it' : g.locked ? ' · needs a password' : ''));
            return `<div class="gcard" role="group" aria-label="${escapeHtml(g.name)}. ${kind}"><div class="gcard-top"><span class="gcard-mark sc-c${kit.tintOf(g.tint || g.gid)}" aria-hidden="true">${escapeHtml(mark)}</span><span class="gcard-who"><strong class="gcard-name">${escapeHtml(g.name)}</strong><span class="gcard-kind">${kind}</span></span></div><button class="gcard-go${g.joined ? ' in' : ''}" type="button" data-gcard="${i}">${g.go || (g.joined ? 'Open' : 'Join')}</button></div>`;
        };
        /** What a message says in one short line (a reply chip, a quote). */
        function gistOf(m) {
            if (m.sticker && stickers() && stickers().has(m.sticker)) return `${stickers().words(m.sticker)} sticker`;
            if (m.type === 'poll' && m.data?.q) return `Poll: ${m.data.q}`.slice(0, 120);
            const card = cardOf(m);                              // v4.0: a message type of the host's says itself in a line (a shared session, a shared guide)
            const t = m.type === 'image' ? '📷 Photo' : card && card.gist ? card.gist(m) : engine.plainWords(m.text);   // (v3.53: a group's link by its name)
            return t.replace(/\s+/g, ' ').slice(0, 120);
        }
        /**
         * v3.47: what a reply answers, drawn from this device's own copy of each message and never from words the
         * replier sent (older apps sent a few): a quote cannot be made up, an unsent or expired message stays gone,
         * an edit shows as edited. Whatever is not here reads "Earlier message".
         */
        Render.replyRefs = function (m, pool) {
            const ids = Array.isArray(m.re) && m.re.length ? m.re : (m.replyTo ? [m.replyTo.id || ''] : []);
            if (!ids.length) return '';
            const lines = ids.slice(0, 5).map(id => {
                const t = id && pool && pool.get(id);
                if (!t) return '<div class="reply-ref gone">↩ <em>Earlier message</em></div>';
                if (t.deleted || limbo.unsent.has(t.id)) return '<div class="reply-ref gone">↩ <em>Message unsent</em></div>';
                if (!t.mine && t.fromPubkey && engine.Mutes.has(t.fromPubkey)) return '<div class="reply-ref gone">↩ <em>From someone you muted</em></div>';
                return `<div class="reply-ref" data-ref="${escapeHtml(t.id)}">↩ <strong>${escapeHtml(t.mine ? 'You' : (t.from || ANON))}</strong> ${escapeHtml(gistOf(t))}</div>`;
            });
            return lines.length > 1 ? `<div class="reply-refs">${lines.join('')}</div>` : lines.join('');
        };

        /** @name tokens: yours glows, everyone else's is tinted (text is already escaped). */
        function highlightMentions(html, myName) {
            const mine = (myName || '').toLowerCase();
            return html.replace(/@([\w.-]{2,24})/g, (tok, n) => n.toLowerCase() === mine ? `<mark class="mention me">${tok}</mark>` : `<span class="mention">${tok}</span>`);
        }

        /**
         * v3.45: message text as HTML: escaped, @mentions marked, and http(s) addresses made
         * tappable. A link always shows its whole address (no hidden target), opens in a new
         * tab, and tells the site nothing about where it came from.
         */
        function richText(text, myName, cards = null) {
            const src = String(text || '');
            const out = [];
            const re = /\bhttps?:\/\/[^\s<>"'`]+/gi;
            let last = 0, m;
            while ((m = re.exec(src))) {
                const url = m[0].replace(/[),.;:!?\]}]+$/, '');   // closing punctuation stays text
                let ok = false;
                try { const u = new URL(url); ok = u.protocol === 'https:' || u.protocol === 'http:'; } catch { /* not an address */ }
                if (!ok) continue;
                out.push(highlightMentions(escapeHtml(src.slice(last, m.index)), myName));
                if (cards && cards.has(url)) { last = m.index + url.length; re.lastIndex = last; continue; }   // v3.53: it is shown as a card below
                out.push(`<a class="msg-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer nofollow ugc">${escapeHtml(url)}</a>`);
                last = m.index + url.length;
                re.lastIndex = last;
            }
            out.push(highlightMentions(escapeHtml(src.slice(last)), myName));
            return out.join('');
        }

        /**
         * v3.45: the card that says who reacted. It hangs from a chip; when the thread redraws under it (a new
         * message, a reaction), it moves to the redrawn chip with the new names, or goes if the chip is gone.
         */
        const ReactTip = {
            el: null, at: null,
            node() {
                if (!this.el) {
                    this.el = document.createElement('div');
                    this.el.className = 'react-tip hidden';
                    this.el.id = 'react-tip';
                    this.el.setAttribute('role', 'tooltip');
                    kit.layer().appendChild(this.el);   // v4.0: on the chat's own layer (its rules, its theme)
                }
                return this.el;
            },
            show(chip) {
                const who = chip.dataset.who, tip = this.node();
                if (!who) return;
                this.at = { mid: chip.closest('.chat-msg')?.dataset.mid, emoji: chip.dataset.react };
                tip.textContent = `${chip.dataset.react} ${who}`;
                tip.classList.remove('hidden');
                const r = chip.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
                tip.style.left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8) + 'px';
                tip.style.top = (r.top - h - 6 >= 8 ? r.top - h - 6 : r.bottom + 6) + 'px';
            },
            hide() { if (this.el) this.el.classList.add('hidden'); this.at = null; },
            refresh() {
                if (!this.el || this.el.classList.contains('hidden') || !this.at) return;
                const chip = this.at.mid && [...document.querySelectorAll(`.chat-msg[data-mid="${CSS.escape(this.at.mid)}"] .react-chip`)].find(c => c.dataset.react === this.at.emoji);
                if (chip) this.show(chip); else this.hide();
            }
        };

        const ttlLabel = (s) => ({ 3600: '1 hour', 86400: '1 day', 604800: '1 week' }[s] || 'off');

        /** "You, Ann and Ben" (at most eight names, then "and N more"). */
        function namesList(names) {
            const shown = names.slice(0, 8), more = names.length - shown.length;
            if (more > 0) return `${shown.join(', ')} and ${more} more`;
            return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : (shown[0] || '');
        }
        /** Who reacted, by name: you first, then everyone else in the order they reacted. */
        function reactorNames(pks, me, nameOf) {
            const mine = pks.includes(me);
            const others = pks.filter(pk => pk !== me).map(pk => nameOf(pk));
            return (mine ? ['You'] : []).concat(others);
        }

        /** v4.0: one to three emoji and nothing else are drawn large (a heart sent on its own is a heart, not small print). */
        const EMOJI_ONLY = /^(?:(?:\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}])?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}])?)*|[\u{1F1E6}-\u{1F1FF}]{2})\s*){1,3}$/u;
        /** A photo this device still holds, as the picture it can show (a data: image and nothing else), or ''. */
        const PHOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
        const photoOf = (m) => (m && m.type === 'image' && m.data && PHOTO.test(m.data.src || '') ? m.data.src : '');
        /** seam: a message that reached this device long after it was written. The engine will mark it (msg.late: true); today none is marked, and nothing says "sent earlier". */
        const isLate = (m) => m.late === true;
        /** v4.0: the time of day on the reader's clock. (The line that heads each day carries the date: a message used to print both, every time.) */
        const clockAt = (ts) => clockOf(new Date(ts));

        /**
         * v4.0: one message, as one flat element of the thread. What it holds, in order: who is speaking (a face and the
         * name with the time: only on the first of what someone says in a row, in a room or a group); the bubble (what it
         * answers, its words with their line breaks, "edited"); the reactions; and its own time line (yours: the time
         * and a tick once it is sent, "Sending…" until then, "Not sent" with a way to try again or delete it). The
         * thread's rules show the time line only under the last of a run, as the name line stands only over the first:
         * each message is marked with its place by paintThread (run-first, run-mid, run-last, run-alone), outside this
         * markup, so a message is the same element after the next one arrives.
         * To a screen reader a message is an article with a name of its own: who said it (your own say "You", which
         * nothing on screen says), when, and how it begins, with how it fared where that is not "sent".
         */
        Render.msg = function (m, isDm, opts = {}) {
            const card = cardOf(m);              // v4.0: a message type the host draws (the skating app: a shared session, a shared guide)
            let cls = 'chat-msg';
            if (m.mine) cls += ' mine';
            if (m.system) cls += ' system';
            if (card && card.cls) cls += ' ' + card.cls;
            if (opts.cont) cls += ' cont';
            if (m.mention) cls += ' mentions-me';
            const name = m.from || ANON, clock = escapeHtml(clockAt(m.ts));
            const who = (!m.mine && !m.system && !isDm && !opts.cont)
                ? `<span class="msg-face">${kit.avatar(m.fromPubkey, name, 'sc-av-s')}</span><div class="msg-who"><button class="sender sc-n${kit.tintOf(m.fromPubkey)}" type="button"${m.fromPubkey ? ` data-pk="${escapeHtml(m.fromPubkey)}"` : ''} data-name="${escapeHtml(name)}" title="Message or block"><bdi>${escapeHtml(name)}</bdi></button><time>${clock}</time></div>`
                : '';
            // v4.0: what a screen reader is told of it (see above), and the "You" that only it hears
            const told = (what, how = '') => (m.system ? '' : ` role="article" aria-label="${escapeHtml(`${m.mine ? 'You' : name}, ${clockAt(m.ts)}: ${what}${how}`)}"`);
            const you = m.mine && !m.system ? '<span class="sc-sr">You</span>' : '';
            if (m.deleted || opts.unsent) {
                return `<div class="${cls} deleted" data-mid="${escapeHtml(m.id)}"${told('Message unsent')}>${you}${who}<div class="bubble">Message unsent</div></div>`;
            }
            // v3.48: a sticker (only its name travelled) is a picture from this app's own copy, with no bubble; a name this
            // copy does not list (yet) shows the words it came with
            const stkUrl = m.sticker && stickers() ? stickers().url(m.sticker) : null;
            if (stkUrl) cls += ' sticker-msg';

            // v3.46: in a request (someone you have not accepted), links stay text and photos stay hidden
            // v3.53: a link to a group of this app shows as a card of that group (two at most), and its long address goes
            const links = m.type === 'chat' && !m.system && !stkUrl && !opts.request ? engine.groupLinks(m.text).slice(0, 2) : [];
            const cards = links.map((l, i) => ({ url: l.url, html: Render.groupCard(l.inv, i) })).filter(c => c.html);
            // v4.0: the words stand in an element of their own that keeps their line breaks and reads right to left where
            // the words do (a list or an address typed on three lines reached everyone as one run-on line)
            const words = (html) => (html ? `<span class="msg-text" dir="auto">${html}</span>` : '');
            const said = opts.request ? highlightMentions(escapeHtml(m.text || ''), opts.myName) : richText(m.system ? sysWords(m) : m.text || '', opts.myName, cards.length ? new Set(cards.map(c => c.url)) : null);
            let content = words(said);
            if (cards.length) { cls += ' has-gcard'; content = `${said.trim() ? `<div class="gcard-words">${words(said.trim())}</div>` : ''}${cards.map(c => c.html).join('')}`; }
            else if (m.type === 'chat' && !m.system && !stkUrl && EMOJI_ONLY.test(String(m.text || '').trim())) cls += ' emoji-only';
            if (card && m.data) {
                content = card.render(m, opts);   // v4.0: the host's own markup for its card (it escapes what it puts there)
            } else if (m.type === 'image' && opts.request) {
                content = '<span class="msg-hidden-photo">📷 Photo hidden until you accept</span>';
            } else if (photoOf(m)) {
                content = `<img class="msg-img" src="${m.data.src}" alt="Photo" loading="lazy">`;
            } else if (m.type === 'image') {
                // v4.0: a photo this device no longer keeps (it keeps the newest few of a conversation) says so: it was an empty bubble
                content = '<span class="msg-old-photo">Photo. No longer kept on this device.</span>';
            }
            if (m.type === 'image') cls += ' photo-msg';
            if (stkUrl) content = `<img class="sticker" src="${stkUrl}" alt="${escapeHtml(stickers().label(m.sticker))} sticker" data-words="${escapeHtml(m.text || '')}" width="160" height="160" decoding="async" draggable="false">`;
            else if (m.type === 'poll' && m.data?.opts) content = Render.poll(m, opts);
            if (card && card.rsvp && m.data) content += Render.going(m, opts);
            if (m.edited) content += '<span class="msg-edited">edited</span>';
            if (isLate(m)) content += '<span class="msg-late">sent earlier</span>';

            // its own time line. Mine says how it fared: "Sending…" as a word (it was an hourglass), a tick once it is sent
            // (it means sent, never read), and for one that did not go out a row of its own with what can be done about it.
            let foot = '';
            if (m.mine && m.status === 'pending') {
                cls += ' is-pending';
                foot = '<div class="msg-time"><span class="msg-tick pending">Sending…</span></div>';
            } else if (m.mine && m.status === 'failed') {
                cls += ' is-failed';
                // (a photo that did not go out is not kept to send again: it can only be deleted, and picked again)
                foot = `<div class="msg-fail"><span class="msg-tick failed">Not sent.</span>${m.localId && m.payload ? '<button type="button" data-retry="1">Try again</button><span aria-hidden="true">·</span>' : ''}${m.localId ? '<button type="button" data-discard="1">Delete</button>' : ''}</div>`;
            } else if (!m.system) {
                foot = `<div class="msg-time"><time>${clock}</time>${m.mine ? `<span class="msg-tick" role="img" aria-label="Sent">${kit.icon('check')}</span>` : ''}</div>`;
            }
            // v3.8: reaction chips under the bubble; yours are outlined, tap to toggle
            const reacts = Object.entries(m.reacts || {}).filter(([e, pks]) => pks && pks.length && !String(e).startsWith('__'));   // (__going is not a reaction)
            const reactsHtml = reacts.length
                ? `<div class="reacts">${reacts.map(([emoji, pks]) => {
                    const mine = opts.me && pks.includes(opts.me);
                    // v3.45: who reacted, for the hover card and screen readers (hold the chip on a phone)
                    const who = namesList(reactorNames(pks, opts.me, opts.nameOf || ((pk) => ANON + ' ' + pk.slice(0, 4))));
                    return `<button class="react-chip${mine ? ' mine' : ''}" type="button" data-react="${escapeHtml(emoji)}" data-who="${escapeHtml(who)}" aria-label="${escapeHtml(`${emoji} from ${who}. ${mine ? 'Tap to take yours back.' : 'Tap to add yours.'}`)}">${emoji} ${pks.length}</button>`;
                }).join('')}</div>`
                : '';

            const how = (m.mine && m.status === 'pending' ? '. Sending' : m.mine && m.status === 'failed' ? '. Not sent' : '') + (m.edited ? '. Edited' : '');
            return `<div class="${cls}" data-mid="${escapeHtml(m.id)}"${m.localId ? ` data-local="${escapeHtml(m.localId)}"` : ''}${told(gistOf(m), how)}>${you}${who}<div class="bubble">${Render.replyRefs(m, opts.pool)}${content}</div>${reactsHtml}${foot}</div>`;
        };

        /** Today / Yesterday / Tue, Oct 7 (with the year once it differs). */
        function dayLabel(ts) {
            const d = new Date(ts), today = new Date(), yest = new Date();
            yest.setDate(today.getDate() - 1);
            if (d.toDateString() === today.toDateString()) return 'Today';
            if (d.toDateString() === yest.toDateString()) return 'Yesterday';
            return d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
        }

        /**
         * A thread as HTML: a "Load earlier" button, a separator per day, and
         * consecutive messages from one person within five minutes grouped
         * under one name.
         */
        /**
         * v3.47.3: paint the thread without remaking what did not change. A piece whose HTML is the same keeps its very
         * element, and a photo keeps its element even when its message changes (the ⏳ becoming ✓): a remade <img> is
         * empty until it is decoded again (slow on a phone), so every update while a photo went out made the thread jump.
         * A new photo grows as it decodes; if the reader was at the bottom, the thread stays there.
         */
        /** v3.48: change a node only when its words (or markup) differ: an update that rewrites the same thing still repaints. */
        const setText = (node, text) => { if (node.textContent !== text || node.__html !== undefined) { node.textContent = text; node.__html = undefined; } };
        const setHtml = (node, html) => { if (node.__html !== html) { node.innerHTML = html; node.__html = html; } };
        function paintThread(box, items, stick) {
            const old = new Map();
            for (const node of box.children) if (node.__key) old.set(node.__key, node);
            const keep = new Set(items.filter(it => old.get(it.key)?.__html === it.html).map(it => old.get(it.key)));
            const imgs = new Map();
            for (const node of box.children) if (!keep.has(node)) node.querySelectorAll('img.msg-img, img.sticker').forEach(im => imgs.set(im.getAttribute('src'), im));
            const nodes = items.map(({ key, html }) => {
                const was = old.get(key);
                if (was && keep.has(was)) return was;
                const t = document.createElement('template');
                t.innerHTML = html;
                const node = t.content.firstElementChild;
                node.__key = key; node.__html = html;
                // v3.49.1: a sticker keeps its <img> too (yours went ⏳ to ✓ and its picture flashed while it was decoded again)
                node.querySelectorAll('img.msg-img, img.sticker').forEach(im => {
                    const src = im.getAttribute('src'), had = imgs.get(src);
                    if (had) { im.replaceWith(had); imgs.delete(src); }
                    else if (stick && im.classList.contains('msg-img')) im.addEventListener('load', () => { if (S.chatAtBottom !== false) threadTo(box.scrollHeight); }, { once: true });
                });
                return node;
            });
            nodes.forEach((node, i) => { const cur = box.children[i]; if (cur !== node) box.insertBefore(node, cur || null); });
            while (box.children.length > nodes.length) box.lastElementChild.remove();
            // v4.0: each message's place in what its speaker says in a row (the first carries the name, the last the time,
            // and the corners between them close up). A mark on the element, not part of the markup compared above: the
            // message before a new one changes its place, and stays the very element it was (a photo is not drawn again).
            nodes.forEach((node, i) => {
                const want = items[i].run ? 'run-' + items[i].run : '';
                if ((node.__run || '') === want) return;
                if (node.__run) node.classList.remove(node.__run);
                if (want) node.classList.add(want);
                node.__run = want;
            });
        }
        /**
         * v4.0: the chat moves its own thread (to the newest message, to where reading stopped): at once, never as a
         * glide, and it says so first, so that a menu open over the thread does not take it for the reader scrolling
         * away and close.
         */
        function threadTo(top) {
            const msgs = $('chat-messages');
            Popover.hush();
            msgs.scrollTop = top;
        }

        /* ---------- v4.0: the thread under the keyboard ----------
         * The thread is one stop for Tab: a message (the newest, until the reader goes to another one). What a message
         * holds to press (a name, a reaction, a poll's answers, a link) is reached with Tab from that message and
         * passed over in every other, so Tab does not walk through each name of a long thread on its way to the
         * message box. Up and Down go from message to message (see bind). These marks are put on the elements after
         * they are drawn, never into the markup paintThread compares: a message stays the element it was. */
        const INNER = 'a[href], button, input, select, textarea, [tabindex]';
        const threadRows = () => [...$('chat-messages').children].filter(n => n.classList.contains('chat-msg'));
        let stop = null;                   // the message Tab stops at
        const reach = (row, on) => { row.tabIndex = on ? 0 : -1; row.querySelectorAll(INNER).forEach(c => { if (on) c.removeAttribute('tabindex'); else c.tabIndex = -1; }); };
        function stopAt(row) {
            if (stop === row) return;
            if (stop && stop.isConnected) reach(stop, false);
            stop = row || null;
            if (stop) reach(stop, true);
        }
        /** What in the thread has the keyboard, before a draw: the key of its piece (a message, "Load earlier"), and which of that piece's own controls (-1: the message itself). */
        function heldRow() {
            const a = document.activeElement, box = $('chat-messages');
            if (!a || a === box || !box.contains(a)) return null;
            let piece = a;
            while (piece.parentNode !== box) piece = piece.parentNode;
            return { key: piece.__key, inner: a === piece ? -1 : [...piece.querySelectorAll(INNER)].indexOf(a) };
        }
        let owed = null;                   // a place that had the keyboard and cannot take it back yet (a button that is busy for a moment)
        /**
         * After a draw: new rows are marked, and Tab's stop is the message the reader is on, else the newest. What had
         * the keyboard and was drawn again has it back: a message (a reaction arrived, its "Sending…" became a tick),
         * one of its controls, or "Load earlier messages" (it is busy while it loads: the keyboard is back on it when
         * it is done, or on the first message when there is nothing earlier left to load). A message that went while
         * the keyboard was on it (deleted, unsent by its writer) leaves the keyboard on the newest one, not on nothing.
         */
        function tabStops(held) {
            const box = $('chat-messages'), rows = threadRows();
            for (const r of rows) if (!r.__reach) { r.__reach = true; reach(r, false); }
            const a = document.activeElement, want = held || owed;
            owed = null;
            let at = a && a !== box && box.contains(a) && a.closest ? a.closest('.chat-msg') : null;
            if (!at && want && (!a || a === document.body)) {
                const piece = [...box.children].find(n => n.__key === want.key) || (want.key === 'le' ? rows[0] : rows[rows.length - 1]) || null;
                const isRow = !!piece && piece.classList.contains('chat-msg');
                const c = piece && piece.__key === want.key && want.inner >= 0 ? piece.querySelectorAll(INNER)[want.inner] : null;
                if (isRow) { at = piece; stopAt(at); }
                if (c && c.disabled) owed = want;
                else if (c || isRow) { try { (c || piece).focus({ preventScroll: true }); } catch { /* it is gone again */ } }
            }
            stopAt(at || rows[rows.length - 1] || null);
        }

        /* ---------- v4.0: what has just arrived, said to a screen reader ----------
         * The thread does not read itself out (see its markup). When something from someone else arrives in the
         * conversation that is open and in front, a hidden note says it once: "Ben: see you at 6". Not what was there
         * when the conversation was opened, not the older messages the reader asked for, not a backlog that arrives in
         * one go, and never the reader's own. */
        let heard = null, saying = [], sayTimer = null;        // the open conversation's { key, ids }; what waits to be said
        function hear(convKey, visible, fresh, isDm, conv) {
            const live = $('chat-live');
            if (fresh || !heard || heard.key !== convKey) { heard = { key: convKey, ids: new Set(visible.map(m => m.id)) }; saying = []; setText(live, ''); return; }
            const news = visible.filter(m => !heard.ids.has(m.id));
            if (!news.length) return;
            news.forEach(m => heard.ids.add(m.id));
            // (in front of the reader: drawn on screen, in a tab that shows. On a wide window the chat is a column beside the
            // host's own things and is seen without being "the screen in front": what counts here is that it is drawn.)
            if (S.paging || news.length > 8 || !$('chats-convo-mode').getClientRects().length || document.visibilityState !== 'visible') return;
            news.forEach(m => { if (!m.mine && !m.system && !m.deleted && !m.localId) saying.push(`${m.from || (isDm && conv && conv.name) || ANON}: ${gistOf(m)}`); });
            if (!saying.length || sayTimer) return;
            // (emptied now and filled a moment later: the same words twice in a row are said twice)
            live.textContent = '';
            sayTimer = setTimeout(() => { sayTimer = null; const note = $('chat-live'); if (note) note.textContent = saying.splice(0).slice(-3).join('. '); }, 60);
        }

        function renderThread(visible, isDm, conv, chatState, unreadFrom = 0) {
            const parts = [];
            const me = chatState.myPublicKey;
            const pool = { get: (id) => engine.msgById(conv?.messages, id) };   // v3.47: what replies quote, by id (v3.51: the chat's own index, no map built per draw)
            // a reactor's name: the room's roster, the DM thread's name, any name known elsewhere, else a short tag
            const nameOf = (pk) => (conv?.roster?.[pk]?.name) || (isDm && pk === chatState.activeDmRecipient ? conv?.name : null) || engine.nameOf(pk) || `${ANON} ${pk.slice(0, 4)}`;
            // v3.45: a "New messages" line above the first one that arrived since this conversation was last read
            // (none when everything here is new: the line would only say what the top of the thread already does)
            let lineAt = -1;
            if (unreadFrom > 0) {
                lineAt = visible.findIndex(m => !m.mine && !m.system && !m.deleted && m.ts > unreadFrom);
                if (lineAt <= 0) lineAt = -1;
            }
            // (v4.2: not over a group made today: nothing was said before "created the group")
            const born = visible[0] && visible[0].system && / created the group$/.test(visible[0].text || '') && Date.now() - visible[0].ts < 86400000;
            if (visible.length && conv && !conv.historyDone && !born) {
                parts.push({ key: 'le', html: `<div class="load-earlier-wrap"><button class="load-earlier" type="button" data-load-earlier${conv.loadingOlder ? ' disabled' : ''}>${conv.loadingOlder ? 'Loading…' : escapeHtml(A('loadEarlier').label)}</button></div>` });
            }
            const myFace = isDm ? null : faceOf(conv), hereIAm = myFace ? myFace.name : chatState.myName;   // (v4.5: the name the others call me by here)
            let prevDay = null, prevKey = null, prevTs = 0, floodOpenTo = -1;
            for (let i = 0; i < visible.length; i++) {
                const m = visible[i];
                const day = new Date(m.ts).toDateString();
                if (day !== prevDay) { parts.push({ key: 'd:' + day, html: `<div class="chat-day"><span>${escapeHtml(dayLabel(m.ts))}</span></div>` }); prevDay = day; prevKey = null; }
                const key = m.system ? null : (m.mine ? 'me' : (m.fromPubkey || m.from || 'them'));
                if (i === lineAt) { parts.push({ key: 'u', html: '<div class="chat-unread" id="chat-unread-line"><span>New messages</span></div>' }); prevKey = null; }
                // v3.48: people joining or leaving in a row read as one line ("Ann, Ben and 3 others joined")
                if (isJoinLine(m)) {
                    let j = i;
                    while (j + 1 < visible.length && j + 1 !== lineAt && isJoinLine(visible[j + 1]) && new Date(visible[j + 1].ts).toDateString() === day) j++;
                    if (j > i) { parts.push({ key: 'j:' + m.id, html: Render.joinRun(visible.slice(i, j + 1)) }); prevKey = null; prevTs = visible[j].ts; i = j; continue; }
                }
                // v4.0 (seam, see isFlood): what one person sent in a flood reads as one quiet line, until it is opened
                if (isFlood(m) && i > floodOpenTo) {
                    let j = i;
                    while (j + 1 < visible.length && j + 1 !== lineAt && isFlood(visible[j + 1]) && visible[j + 1].fromPubkey === m.fromPubkey && new Date(visible[j + 1].ts).toDateString() === day) j++;
                    if (j > i && S.unfolded.has(m.id)) floodOpenTo = j;       // (opened to read: its messages stand as any others do)
                    else if (j > i) { parts.push({ key: 'f:' + m.id, html: Render.floodRun(visible.slice(i, j + 1)) }); prevKey = null; prevTs = visible[j].ts; i = j; continue; }
                }
                const cont = !!key && key === prevKey && (m.ts - prevTs) < 5 * 60000;
                // (a photo is keyed by its photo id, the same while it goes out and once it is sent)
                parts.push({ key: m.attachId ? 'a:' + m.attachId : 'm:' + m.id, said: !m.system, cont, html: Render.msg(m, isDm, { cont, me, myName: hereIAm, nameOf, pool, request: isDm && chatState.activeIsRequest, closed: !isDm && !!conv?.closed, unsent: limbo.unsent.has(m.id) }) });
                prevKey = key; prevTs = m.ts;
            }
            // v4.0: each message's place in what its speaker says in a row (within five minutes of each other, nothing in
            // between): the first, one in the middle, the last, or one alone. paintThread marks the elements with it.
            parts.forEach((p, i) => {
                if (!p.said) return;
                const next = parts[i + 1], more = !!(next && next.said && next.cont);
                p.run = p.cont ? (more ? 'mid' : 'last') : (more ? 'first' : 'alone');
            });
            return parts;
        }
        /* seam: a flood folded into one line. The engine will mark what came in a flood (msg.flood: true) and say who is
         * at it right now (engine.isFlooding(pk)); today nothing is marked, so nothing folds. A run of such messages
         * from one person reads as one quiet line that a tap opens. It gives no number: how much someone writes is
         * never counted on screen. */
        const isFlood = (m) => !!(m && m.flood === true && !m.mine && !m.system && !m.deleted);
        const flooding = (pk) => (engine.isFlooding ? !!engine.isFlooding(pk) : false);
        Render.floodRun = function (run) {
            const m = run[0], words = `${m.from || ANON} ${flooding(m.fromPubkey) ? 'is sending' : 'sent'} a lot at once.`;
            return `<div class="chat-msg system flood-run" data-mid="${escapeHtml(m.id)}"><button class="flood-open" type="button" data-unfold="${escapeHtml(m.id)}">${escapeHtml(words)} <b>Show</b></button></div>`;
        };
        const JOIN_LINE = / (joined|left) the group$/;
        const isJoinLine = (m) => !!(m && m.system && !m.deleted && JOIN_LINE.test(m.text || ''));
        /** The app's own lines as this reader would say them: mine are "You joined the group" (v3.56). */
        const sysWords = (m) => (m.mine ? String(m.text || '').replace(/^.* (joined|left|created) the group$/, 'You $1 the group') : String(m.text || ''));
        /** Who, in a few words: "Ann", "Ann and Ben", "Ann, Ben and Cal", "Ann, Ben and 3 others". */
        function fewNames(list) {
            const u = [...new Set(list)];
            if (u.length < 2) return u[0] || 'Someone';
            if (u.length <= 3) return `${u.slice(0, -1).join(', ')} and ${u[u.length - 1]}`;
            return `${u.slice(0, 2).join(', ')} and ${u.length - 2} others`;
        }
        /** v3.48: a run of "joined" / "left" lines as one ("Ann, Ben and 3 others joined · Cal left"); every line is in its title. */
        Render.joinRun = function (run) {
            // v3.56: person by person, in the order it happened, and what is said is where they stand at the end. It was everyone
            // who joined, then everyone who left: someone who left and came back read "Cal joined · Cal left", as if gone
            const who = new Map();
            run.forEach(m => {
                const x = JOIN_LINE.exec(m.text), name = m.text.slice(0, x.index), pk = m.fromPubkey || name;
                const p = who.get(pk) || { first: x[1] };
                p.name = m.mine ? 'You' : name; p.last = x[1];
                who.set(pk, p);
            });
            const bits = [];
            for (const [first, last, words] of [['joined', 'joined', 'joined'], ['left', 'joined', 'left and came back'], ['joined', 'left', 'joined and left'], ['left', 'left', 'left']]) {
                const names = [...who.values()].filter(p => p.first === first && p.last === last).map(p => p.name);
                if (names.length) bits.push(`${fewNames(names)} ${words}`);
            }
            return `<div class="chat-msg system join-run" data-mid="${escapeHtml(run[0].id)}" title="${escapeHtml(run.map(m => m.text).join('\n'))}"><div class="bubble">${escapeHtml(bits.join(' · '))}</div></div>`;
        };

        /** v4.5: who I am in this room today, where rooms give everyone a new name each day (the engine's faceIn): { name, pk }, or null. */
        function faceOf(g) { return g && g.id && engine.faceIn ? engine.faceIn(g.id) : null; }
        /** v4.0: one plain line under the name: who can read this, and whether what is said here goes away by itself. No ids, no "connected". (v4.2: short enough to be one line on a phone, with a timer too) */
        function headerLine(kind, conv, timer, muted) {
            const who = kind === 'dm' ? `Private${muted ? ' · blocked' : ''}` : conv.isPublic ? `Public room${timer ? '' : ': anyone can read'}` : conv.listed ? `Public group${timer ? '' : ': anyone can join'}` : 'Private group';
            return who + (timer ? ` · messages last ${ttlLabel(timer)}` : '');
        }
        /**
         * v4.0: who can read a public room, and that a third party checks what is posted there. It was a bar over the
         * message box, on every screen; the line under the name says the short of it always, and the whole sentence
         * stands once, as a note at the end of the thread, the first time each room or public group is opened on this
         * device. It stays for that visit. (Which ones have said it is a flag kept by the host: nothing else hangs on it.)
         */
        function privacyNote(conv, convKey) {
            if (S.noteFor !== convKey) S.noteFor = null;              // (another conversation now: the note that was up has been read)
            if (!conv || !(conv.isPublic || conv.listed)) return null;
            const face = faceOf(conv), told = face ? `face:${conv.id}` : conv.id;   // (v4.5: a room that gives faces says so once, also where its first note was read before it did)
            if (!S.noteFor) {
                const seen = settings.get('chatPublicSeen') || {};
                if (seen[told] || !$('chats-convo-mode').getClientRects().length) return null;   // (said before; or drawn where nobody sees it yet)
                S.noteFor = convKey;
                remember('chatPublicSeen', { ...seen, [told]: 1 });
            }
            const said = settings.get('remoteModeration'), cloud = said !== false && said !== null;
            const words = conv.listed
                ? 'Public group: anyone can find it in New, join and read everything here. Nobody moderates it.' + (cloud ? ' What you write is checked for rude words by another site first.' : '')
                // (null, v4.1: this app asks no outside filter at all, so there is nothing to say of one, or of a setting for it)
                : said === null ? 'Public room: anyone can read what is said here.'
                : cloud ? 'Public room: anyone can read it. What you write is checked for rude words by another site first. You can switch that off in the chat\'s settings.' : 'Public room: anyone can read it. Rude words are looked for on this device only.';
            const who = face ? ` Your name here is ${face.name}. It changes every day, and nobody in the room can tell it is you.` : '';
            return { key: 'privacy', html: `<p class="chat-privacy-hint public" id="chat-privacy-hint">${escapeHtml(words + who)}</p>` };
        }
        /**
         * seam: the echo shown before the public filter has answered. The engine will show what you send in a public
         * room at once; today it waits for the third-party word filter first (up to five seconds on a weak
         * connection), and meanwhile the words are neither in the box nor in the thread. Until the engine's own echo
         * is there, the view draws one of its own ("Sending…"); it goes the moment the engine's is in the list, or
         * the send is refused (the words then come back to the box, as they always did).
         */
        function ghostsFor(convKey, list, chatState) {
            if (!S.ghosts.length) return [];
            // (the engine's own echo of the same words has come: this one has done its work)
            S.ghosts = S.ghosts.filter(g => g.key !== convKey || !list.some(m => m.mine && m.ts >= g.ts - 1000 && m.text === g.text));
            return S.ghosts.filter(g => g.key === convKey).map(g => ({ id: g.id, localId: g.id, type: 'chat', text: g.text, from: chatState.myName, fromPubkey: chatState.myPublicKey, mine: true, ts: g.ts, status: 'pending' }));
        }
        const show = (node, on) => { if (node.classList.contains('hidden') === !!on) node.classList.toggle('hidden', !on); };

        Render.activeChat = function (chatState) {
            if (!S.chatOpen) return;
            const { activeGroup, viewMode, activeDmThread, activeDmRecipient } = chatState;
            const msgs = $('chat-messages');
            // v3.49.1: follow new messages only while the reader is right at the bottom. "Near" (80 px) pulled anyone who had
            // scrolled up a little straight back down at the next update; the scroll handler now says where the reader is.
            const gap = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight;
            // v3.49.1: and not under an open menu: a message's menu closes when what it hangs from moves, so a new message
            // arriving while you reacted pulled the thread and shut the menu (the chip says what came instead)
            const menuOnThread = Popover.isOpen() && !!Popover.anchor && msgs.contains(Popover.anchor);
            const nearBottom = !menuOnThread && (S.followNext || (S.chatAtBottom === false ? gap < 2 : gap < 80));
            S.followNext = false;                // (set when you send something: your own message always shows)

            const isDm = viewMode === 'dm' && !!activeDmThread;
            const conv = isDm ? activeDmThread : activeGroup;
            if (!conv) {
                // conversation vanished (left the group elsewhere) — back to list
                S.chatOpen = false;
                Render.conversations(chatState);
                return;
            }
            const kind = isDm ? 'dm' : 'group', id = isDm ? activeDmRecipient : activeGroup.id;
            const convKey = keyOf(kind, id), fresh = convKey !== S.lastRenderedConv;
            const room = !isDm && !!(activeGroup.isPublic || activeGroup.listed);       // (anyone can walk in: no photo box in a main room, never a number on what is new)
            const shut = !isDm && !activeGroup.isPublic && !!activeGroup.closed;      // v3.47: removed, or moved on without this device
            const unreadFrom = S.unreadMark?.key === convKey ? S.unreadMark.ts : 0;
            let visible, empty;

            // v3.48: write only what changed (every update used to rewrite the header and the member chips)
            // v4.0: the bar: a face (a circle is a person, a rounded square is a place), the name, one plain line
            if (isDm) {
                setHtml($('chat-face'), kit.avatar(id, conv.name, 'sc-av-s'));
                setText($('chat-name'), conv.name || ANON);
                setText($('chat-status-text'), headerLine('dm', conv, engine.ttlOf('dm', id), engine.Mutes.has(id)));
                visible = conv.messages || [];
                empty = 'Start a private conversation. It reaches them even if they are offline now.';
            } else {
                setHtml($('chat-face'), kit.avatar(id, conv.name || GROUP, conv.isPublic ? { square: true, glyph: conv.emoji || '💬', cls: 'sc-av-s' } : { square: true, cls: 'sc-av-s' }));
                setText($('chat-name'), conv.name || GROUP);
                setText($('chat-status-text'), headerLine('group', conv, shut ? 0 : conv.isPublic ? conv.ttl || 0 : engine.ttlOf('group', id)));
                visible = (conv.messages || []).filter(m => m.mine || !engine.Mutes.has(m.fromPubkey));
                empty = conv.isPublic && conv.ttl ? `Nothing here right now. What you write stays for ${ttlLabel(conv.ttl)}.` : 'No messages yet. Say hi.';
            }
            const ghosts = ghostsFor(convKey, visible, chatState);
            if (ghosts.length) visible = visible.concat(ghosts);
            if (msgs.classList.contains('is-dm') !== isDm) msgs.classList.toggle('is-dm', isDm);   // (a private conversation names nobody: its rules differ)
            const parts = visible.length ? renderThread(visible, isDm, conv, chatState, unreadFrom) : [{ key: 'empty', html: `<div class="chat-empty"><p>${empty}</p></div>` }];
            const note = privacyNote(isDm ? null : conv, convKey);
            if (!isDm && !shut) { const bring = bringNote(conv, visible); if (bring) parts.push(bring); }
            if (note) parts.push(note);
            const held = heldRow();              // (the message that has the keyboard, if one has: see tabStops)
            paintThread(msgs, parts, nearBottom || fresh);
            // v4.0: a menu that hung from a message which was just drawn again (its "Sending…" became a tick) hangs from the
            // new one; if the message is gone, so is its menu
            if (S.menuFor && Popover.isOpen() && Popover.anchor === S.menuFor.anchor && !S.menuFor.anchor.isConnected) {
                const mid = S.menuFor.m.localId || S.menuFor.m.id;
                const row = [...msgs.children].find(n => n.dataset && (n.dataset.local === mid || n.dataset.mid === mid));
                const bubble = row && row.querySelector('.bubble');
                if (bubble) { S.menuFor.anchor = bubble; Popover.moveTo(bubble); } else { S.menuFor = null; Popover.close(); }
            }
            tabStops(held);
            hear(convKey, visible, fresh, isDm, conv);

            ReactTip.refresh();
            // v3.46: a conversation waiting in Pending: read it, then accept, block or delete before you can answer
            const isReq = isDm && !!chatState.activeIsRequest;
            show($('chat-request-bar'), isReq);
            // v3.47: a group I was removed from (or that moved on without this device): read only, with a way to delete it
            const closed = shut ? activeGroup.closed : null;
            show($('chat-closed-bar'), !!closed);
            if (closed) setText($('chat-closed-text'), closed === 'removed'
                ? `${activeGroup.closedBy || 'Someone'} removed you from this group. What was said before stays here; nothing new reaches you.`
                : `This group has a new key and this device was not given it. Ask ${activeGroup.closedBy || 'the person who made it'} to invite you again.`);
            if (closed && (S.replyTos.length || S.editing)) Actions.clearReply();
            const canWrite = !isReq && !closed;
            show($('chat-input-bar'), canWrite);
            if (!canWrite) setTray(false);
            // v3.48: the pinned message (DMs and your own groups), search kept across updates
            Render.pinBar(kind, id, conv);
            if (S.chatFind && S.chatFind.conv === convKey) Actions.searchMark(false); else if (S.chatFind) Actions.closeSearch();
            if (isReq) setText($('chat-request-text'), `${conv.name || 'Someone'} wants to message you. Photos and links stay off until you accept.`);
            // v4.0: what "+" offers here: a photo in private messages and your own groups (v3.46: never a main room), a
            // sticker anywhere you can write (v3.48), a poll, and what the host adds
            const here = { kind, id, name: conv.name || (isDm ? ANON : GROUP), open: room };
            show($('btn-chat-photo'), canWrite && (isDm || !activeGroup.isPublic));
            show($('btn-chat-sticker'), canWrite && !!stickers());
            show($('btn-chat-poll'), canWrite);
            $$('#chat-tray [data-extra]').forEach(b => { const x = extras[Number(b.dataset.extra)]; show(b, canWrite && !!x && (typeof x.when !== 'function' || x.when(here) !== false)); });
            if (stickers() && !$('btn-chat-sticker').dataset.drawn && stickers().has('love')) {
                // (the tile wears one of the stickers themselves: a picture, as every sticker is)
                $('chat-sticker-pic').innerHTML = `<img src="${stickers().url('love')}" alt="" width="32" height="32" draggable="false">`;
                $('btn-chat-sticker').dataset.drawn = '1';
            }
            // scroll position, and the way back to the newest message
            S.lastVisibleCount = visible.length;
            S.jumpRoom = room;
            if (fresh) {
                boxFor(convKey);           // v3.56 (however this conversation came to be open)
                S.lastRenderedConv = convKey;
                S.chatAtBottom = null;     // v3.49.1: where the reader is in this one is not known until they scroll
                S.jumpBase = visible.length;
                threadTo(msgs.scrollHeight);
                // v3.45: with a "New messages" line, start from it (a little of what came before shows above it).
                // v4.0: what stands under that line is what is new: the chip that leads to the newest message says so
                const line = $('chat-unread-line');
                if (line && line.offsetTop > msgs.clientHeight * 0.6) {
                    threadTo(Math.max(0, line.offsetTop - 48));
                    S.chatAtBottom = false;    // (the reader starts up the thread, at the line: the thread does not follow what comes until they go down)
                    const at = visible.findIndex(m => !m.mine && !m.system && !m.deleted && m.ts > unreadFrom);
                    if (at > 0) S.jumpBase = at;
                }
                grow();
            } else if (nearBottom) {
                threadTo(msgs.scrollHeight);
                S.jumpBase = visible.length;
            }
            paintComposer(convKey, isDm, conv, chatState);
            paintJump();
        };

        /**
         * v4.0: the way back to the newest message: a six-sided chip of ice (the skating app's own way to the top of
         * its schedule is one), at the foot of the thread. It is there when the reader is more than a screen up, and
         * whenever something new stands below; then it wears a dot in a room, and a number only where the messages
         * are yours (a private conversation, a group of your own).
         */
        function paintJump() {
            const msgs = $('chat-messages'), chip = $('jump-pill'), mark = $('jump-new');
            const gap = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight;
            const fresh = Math.max(0, S.lastVisibleCount - S.jumpBase);
            const on = S.chatOpen && gap >= 4 && (fresh > 0 || gap > msgs.clientHeight);
            show(chip, on);
            if (!on) return;
            const cls = 'sc-jump-new' + (!fresh ? ' hidden' : S.jumpRoom ? ' sc-dot' : ' sc-badge');
            if (mark.className !== cls) mark.className = cls;
            setText(mark, fresh && !S.jumpRoom ? (fresh > 99 ? '99+' : String(fresh)) : '');
            const label = !fresh ? 'Jump to the latest message' : S.jumpRoom ? 'Jump to the latest message. There are new messages' : `Jump to the latest message. ${fresh} new message${fresh > 1 ? 's' : ''}`;
            if (chip.getAttribute('aria-label') !== label) { chip.setAttribute('aria-label', label); chip.title = label; }
        }

        /**
         * v4.2: who is in it, as rows of the conversation's sheet (they were a bar over every thread). A tap on someone:
         * write to them, or block them. A few at first, everyone at a tap; never how many.
         */
        function peopleNode(g) {
            const box = el('div', { class: 'sc-people', id: 'members-list' }), roster = engine.getRoster(g.id), maker = engine.ownerOf ? engine.ownerOf(g.id) : null, me = engine.getState(), face = faceOf(g);
            const row = (tag, face, name, small, more) => el(tag, { class: 'sc-item' + (more && more.cls ? ` ${more.cls}` : ''), ...(more && more.attrs) }, [fromHtml(face), el('span', { class: 'sc-item-l' }, [name, small ? el('small', {}, [small]) : null])]);
            const draw = (all) => {
                box.replaceChildren(face
                    ? row('div', kit.avatar(face.pk, face.name, 'sc-av-s'), 'You', `Today your name here is ${face.name}`)
                    : row('div', kit.avatar(me.myPublicKey, me.myName, 'sc-av-s'), 'You', maker === me.myPublicKey ? 'You made this group' : null));
                (all ? roster : roster.slice(0, 5)).forEach(r => {
                    const b = row('button', kit.avatar(r.pubkey, r.name, 'sc-av-s'), r.name, r.muted ? 'Blocked' : maker === r.pubkey ? 'Made this group' : null, { cls: 'member-chip' + (r.muted ? ' is-muted' : ''), attrs: { type: 'button', dataset: { pk: r.pubkey, name: r.name } } });
                    b.onclick = (e) => { e.stopPropagation(); Popover.open(Popover.anchor || $('btn-chat-menu'), Menus.user(r.pubkey, r.name, !!face), r.name || ANON, e.detail === 0 ? { focus: true } : {}); };
                    box.appendChild(b);
                });
                if (!roster.length) box.appendChild(el('p', { class: 'sc-hint' }, [g.isPublic ? 'Whoever writes here shows up here.' : 'Just you so far.']));
                if (!all && roster.length > 5) { const m = el('button', { class: 'sc-item sc-word members-more-btn', type: 'button' }, ['Show everyone']); m.onclick = (e) => { e.stopPropagation(); draw(true); }; box.appendChild(m); }
            };
            draw(false);
            return box;
        }

        Render.discoverRooms = function (chatState) {
            const rooms = engine.getPublicRooms();
            const joinedIds = Object.keys(chatState.publicRooms || {});
            const wrap = $('discover-rooms');
            const cards = [];                                  // v3.50.2: kept when unchanged (see keepRows)
            Object.entries(rooms).forEach(([key, room]) => {
                const secret = chatState.publicRoomSecrets?.[key];
                const roomId = secret ? engine.Crypto.deriveGroupId(secret) : null;
                const isJoined = roomId && joinedIds.includes(roomId) && !limbo.left.has(roomId);

                const card = el('div', { class: 'room-card' + (isJoined ? ' joined' : ''), dataset: { room: key } });
                card.innerHTML = `
                <span class="room-emoji">${room.emoji}</span>
                <div class="room-info">
                    <div class="room-name">${escapeHtml(room.name)}</div>
                    <div class="room-desc">${escapeHtml(room.desc)}</div>
                </div>
                <span class="room-cta">${isJoined ? 'Open' : 'Join'}</span>`;
                if (isJoined && roomId) {
                    card.appendChild(el('button', {
                        class: 'room-leave', type: 'button', title: `Leave ${room.name}`, 'aria-label': `Leave ${room.name}`,
                        dataset: { leave: roomId, roomName: room.name }
                    }, ['✕']));
                }
                cards.push(card);
            });
            keepRows(wrap, cards, (n) => n.dataset.room);
        };

        Render.sharePicker = function (ctx) {
            $('share-title').textContent = ctx.type === 'guide' ? 'Share the guide to…' : 'Share the session to…';
            const list = $('share-dest-list');
            list.innerHTML = '';
            const convs = engine.getConversations().filter(c => !(c.kind === 'dm' && c.muted));
            $('share-empty').classList.toggle('hidden', !!convs.length);
            convs.forEach(c => {
                const li = el('li', { class: 'conv-item share-dest', dataset: { kind: c.kind, id: c.id, name: c.name } });
                const face = c.kind === 'dm' ? kit.avatar(c.id, c.name, 'sc-av-s') : kit.avatar(c.id, c.name, c.isPublic ? { square: true, glyph: c.emoji || '💬', cls: 'sc-av-s' } : { square: true, cls: 'sc-av-s' });
                li.appendChild(el('button', { class: 'sc-row', type: 'button' }, [fromHtml(face), el('span', { class: 'sc-row-main conv-info' }, [el('strong', { class: 'sc-row-name sc-clip' }, [c.name])])]));
                list.appendChild(li);
            });
        };

        /* ================= The message box (v4.0) =================
         * One field that grows with its words (five lines, then it scrolls), a "+" for what else can be sent, and Send,
         * which is on only when there is something to send. Whatever is added stacks above that row: what is being
         * answered or edited, a photo that waits for Send, what "+" offers. */
        const LIMIT = 500;                 // (the engine cuts a message there: nothing longer is sent from here, so nothing is cut without a word)
        const extras = Array.isArray(options.extras) ? options.extras.filter(x => x && typeof x.label === 'string' && typeof x.onPick === 'function') : [];
        /** The field is as tall as its words, up to five lines. */
        function grow() {
            const ta = $('chat-input');
            if (!ta.getClientRects().length) { ta.style.height = ''; return; }      // (not on screen: nothing to measure; it is measured when it is)
            ta.style.height = 'auto';
            const cs = getComputedStyle(ta), most = Math.round((parseFloat(cs.lineHeight) || 22) * 5 + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0));
            ta.style.height = Math.min(ta.scrollHeight, most) + 'px';
            ta.style.overflowY = ta.scrollHeight > most + 1 ? 'auto' : 'hidden';
        }
        /**
         * Send is on only with something to send: words that fit, or a photo that waits. While a message is being edited
         * it saves instead (a tick). From 450 characters on, a small line counts down; past the limit the words stay
         * as they are and Send is off (a long paste lost its end at 500 without a word).
         */
        function sendState() {
            const n = $('chat-input').value.trim().length, left = LIMIT - n, count = $('chat-count');
            const say = n >= LIMIT - 50 ? (left >= 0 ? `${left} left` : `${-left} too many`) : '';
            setText(count, say);
            show(count, !!say);
            if (count.classList.contains('over') !== left < 0) count.classList.toggle('over', left < 0);
            const photo = !S.editing && !!S.boxFor && S.staged.has(S.boxFor);
            const can = left >= 0 && (n > 0 || photo), btn = $('btn-send'), save = S.editing ? '1' : '';
            if (btn.disabled === can) btn.disabled = !can;
            if (btn.dataset.save !== save) {
                btn.dataset.save = save;
                btn.innerHTML = kit.icon(save ? 'check' : 'send');
                btn.title = save ? 'Save' : 'Send';
                btn.setAttribute('aria-label', btn.title);
            }
        }
        /** The words in the box changed (typed, or put there): its height, the counter and Send follow. */
        function boxChanged() { grow(); sendState(); }
        /** What "+" offers, open or put away. */
        const trayOpen = () => !$('chat-tray').classList.contains('hidden');
        function setTray(open) {
            if (trayOpen() === !!open) return;
            $('chat-tray').classList.toggle('hidden', !open);
            const plus = $('btn-chat-plus');
            plus.classList.toggle('sc-is-open', !!open);
            plus.setAttribute('aria-expanded', open ? 'true' : 'false');
            plus.innerHTML = kit.icon(open ? 'x' : 'plus');
            plus.title = open ? 'Close' : 'Add a photo, sticker or poll';
            plus.setAttribute('aria-label', plus.title);
        }
        /** The box as it stands for the open conversation: its photo that waits, what it asks for, Send. */
        function paintComposer(convKey, isDm, conv, chatState) {
            const photo = S.staged.get(convKey) || '', box = $('chat-staged'), img = $('chat-staged-img');
            show(box, !!photo);
            if (photo && img.getAttribute('src') !== photo) img.setAttribute('src', photo);
            if (!photo && img.hasAttribute('src')) img.removeAttribute('src');
            if (photo) setText($('chat-staged-words'), `It goes when you tap Send. ${isDm ? `Only ${conv.name || ANON} will see it.` : conv.listed ? `Everyone in ${conv.name || GROUP} will see it.` : `Only people in ${conv.name || GROUP} will see it.`}`);
            // what the empty field says: who you are here until you have picked a name (a newcomer posts under one the app made up), then where this goes
            const face = isDm ? null : faceOf(conv);
            const ask = photo ? 'Add a note…' : isDm ? `Message ${conv.name || ANON}…` : face ? `Message as ${face.name}…` : !settings.get('displayName') && chatState.myName ? `Message as ${chatState.myName}…` : `Message ${conv.name || GROUP}…`;
            const input = $('chat-input');
            if (input.placeholder !== ask) input.placeholder = ask;
            sendState();
        }

        /* ---------- v4.0: the on-screen keyboard ----------
         * A phone's keyboard does not make the page smaller: it covers the lower half, and the browser slides the page up
         * to keep the field in sight. The conversation's bar (back, the name) slid off the top with it. While one of
         * the conversation's fields has the keyboard, the conversation stands in what is really visible instead: its
         * bar at the top of that, the message box on the keyboard, the thread between them (still at its newest
         * message, if that is where the reader was). Where the browser makes the page itself smaller there is
         * nothing to do, and nothing is done. */
        const vv = root.visualViewport || null;
        let threadSize = null;             // (watches the thread's own height: see bind)
        let noticeWatch = null;            // (watches for a notice over the thread: see bind)
        function fitKeyboard() {
            const box = $('chats-convo-mode'), a = document.activeElement;
            const typing = !!a && box.contains(a) && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT');
            const up = !!vv && S.chatOpen && typing && vv.scale < 1.02 && root.innerHeight - vv.height > 80;
            if (!up) {
                if (!box.classList.contains('sc-kb')) return;
                box.classList.remove('sc-kb');
                for (const p of ['left', 'top', 'width', 'height']) box.style[p] = '';
                return;
            }
            // where the chat stands in the page (its left edge and its width stay), cut to what the keyboard leaves
            const r = rootElement.getBoundingClientRect(), top = Math.max(r.top, vv.offsetTop), tall = vv.offsetTop + vv.height - top;
            if (tall < 160) return;
            const atEnd = S.chatAtBottom !== false;
            box.classList.add('sc-kb');
            Object.assign(box.style, { left: `${r.left}px`, top: `${top}px`, width: `${r.width}px`, height: `${tall}px` });
            if (atEnd) threadTo($('chat-messages').scrollHeight);
        }

        /* ================= Menus (labels from the host, availability in code) ================= */
        /* v4.0: the rows the view added after its first host wrote its table of words: a host that has words for them is
         * heard (the skating app has "Block {name}"), and one that has none still gets the row. */
        const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
        function A(id, vars = {}) {
            const def = (has(labels.actions, id) && labels.actions[id]) || (has(ACTIONS, id) && ACTIONS[id]) || { label: id };
            const label = String(def.label || id).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
            return { label, danger: !!def.danger };
        }

        const Menus = {
            /**
             * What can be done about a person: write to them, or block them. v4.0: "Block" (it was "Mute" here, "Block"
             * in Pending and "Notifications" for silence: one thing under three names). Blocking is asked about once;
             * taking it back is one tap, from the same place.
             */
            user(pubkey, name, face = false) {
                const items = [];
                if (pubkey && pubkey !== engine.getState().myPublicKey) {
                    // v4.5: in a room where everyone has a new name each day (faceOf) there is nobody to write to in private
                    if (face) items.push({ node: el('p', { class: 'sc-hint popover-note' }, ['Names here change every day, so nobody can be written to in private. To be reached, post your link: it is in the chat\'s settings.']) });
                    else items.push({ ...A('message', { name }), onClick: () => Actions.startDm(pubkey, name) });
                    if (engine.Mutes.has(pubkey)) items.push({ ...A('unblockUser', { name }), onClick: () => engine.Mutes.toggle(pubkey, name) });
                    else items.push({ ...A('blockUser', { name }), onClick: () => Actions.block(pubkey, name) });
                }
                return items;
            },

            /**
             * A message's menu (v4.0, as designed): the reactions, who reacted, then what is done most (Reply, Copy, Pin,
             * Edit), and last and apart what takes something away or concerns the person: Unsend on your own (done at
             * once, with Undo), Message and Block on someone else's.
             */
            message(m, chatState) {
                const items = [];
                const isDm = chatState.viewMode === 'dm';
                const convId = isDm ? chatState.activeDmRecipient : chatState.activeGroup?.id;
                const kind = isDm ? 'dm' : 'group';
                if (m.deleted || limbo.unsent.has(m.id)) return items;
                const conv = isDm ? chatState.activeDmThread : chatState.activeGroup;
                const open = !(isDm && chatState.activeIsRequest) && !(!isDm && conv?.closed);   // v3.51: a conversation that takes something new
                const live = !m.system && !m.localId;             // (everyone has it: it can be reacted to, answered, pinned)
                if (live && open) {
                    items.push({ reactions: engine.REACTIONS, active: Object.keys(m.reacts || {}).filter(e => (m.reacts[e] || []).includes(chatState.myPublicKey)), onPick: (emoji) => engine.react(kind, convId, m.id, emoji) });
                }
                // v3.45: who reacted with what (on a phone this is where the names are; a computer also shows them on hover)
                const reacted = Object.entries(m.reacts || {}).filter(([e, pks]) => pks && pks.length && !String(e).startsWith('__'));
                if (reacted.length) {
                    const nameOf = (pk) => (conv?.roster?.[pk]?.name) || (isDm && pk === convId ? conv?.name : null) || engine.nameOf(pk) || `${ANON} ${pk.slice(0, 4)}`;
                    items.push({ node: el('div', { class: 'popover-who' }, reacted.map(([emoji, pks]) =>
                        el('div', { class: 'popover-who-row' }, [el('span', { class: 'popover-who-emoji' }, [emoji]), el('span', {}, [namesList(reactorNames(pks, chatState.myPublicKey, nameOf))])]))) });
                }
                if (live && open) {
                    const inReply = S.replyTos.some(r => r.id === m.id);   // v3.47: one reply, up to 5 messages
                    items.push({ ...A(inReply ? 'replyOut' : S.replyTos.length ? 'replyAdd' : 'reply'), onClick: () => Actions.setReply(m) });
                }
                if (m.text) items.push({ ...A('copyText'), onClick: () => copyText(m.text) });
                // v4.0: a tap on a photo opens it large; with the keyboard, this row does
                if (photoOf(m) && !(isDm && chatState.activeIsRequest)) items.push({ ...A('viewPhoto'), onClick: () => Actions.viewPhoto(m) });
                // v3.48: pin it at the top (DMs and your own groups, never the default rooms)
                if (live && open && !(!isDm && conv?.isPublic)) {
                    const cur = engine.pinOf(kind, convId);
                    if (cur && cur.to === m.id) items.push({ ...A('unpin'), onClick: () => engine.unpin(kind, convId) });
                    else items.push({ ...A('pin'), onClick: () => Actions.pickPin(kind, convId, m.id) });
                }
                const card = cardOf(m);              // v4.0: what the host adds for a message type of its own (open the session, open the guide)
                if (card && card.menu) items.push(...card.menu(m));
                const lost = m.mine && m.status === 'failed' && !!m.localId;
                if (lost && m.payload) items.push({ ...A('retry'), onClick: () => engine.retryMessage(kind, convId, m.localId) });
                if (m.mine && live && m.type === 'chat' && !m.sticker && open) items.push({ ...A('edit'), onClick: () => Actions.startEdit(m, kind, convId) });
                // last, and apart
                const last = [];
                if (lost) last.push({ ...A('discard'), onClick: () => Actions.discardMessage(kind, convId, m.localId) });   // v3.56 (v4.0: with a way to have the words back)
                if (m.mine && live) last.push({ ...A('unsend'), onClick: () => Actions.unsend(kind, convId, m.id) });       // v4.0: at once, with Undo (it was a question)
                if (!m.mine && !m.system && !isDm) last.push(...Menus.user(m.fromPubkey, m.from || ANON, !!faceOf(conv)));
                if (!m.mine && !m.system && isDm) {
                    const name = conv?.name || ANON;
                    if (engine.Mutes.has(convId)) last.push({ ...A('unblockUser', { name }), onClick: () => engine.Mutes.toggle(convId, name) });
                    else last.push({ ...A('blockUser', { name }), onClick: () => Actions.block(convId, name) });
                }
                if (last.length) items.push({ sep: true }, ...last);
                return items;
            },

            conversation() {
                const s = engine.getState();
                const items = [];
                if (s.viewMode === 'dm' && s.activeDmRecipient) {
                    const pk = s.activeDmRecipient, name = s.activeDmThread?.name || ANON;
                    const muted = engine.Mutes.has(pk);
                    if (!s.activeIsRequest) items.push({ ...A('disappearing', { when: ttlLabel(engine.ttlOf('dm', pk)) }), onClick: () => Actions.pickTimer('dm', pk) });
                    items.push({ ...A('notifs', { when: notifLabel('dm', pk) }), onClick: () => Actions.pickNotif('dm', pk) });   // v3.48
                    if (!s.activeIsRequest) items.push({ ...A('makePoll'), onClick: () => Actions.openPoll('dm', pk) });
                    items.push({ ...A('searchChat'), onClick: () => Actions.openSearch() });
                    // (v4.0: last and apart, what takes something away. And the person is blocked or unblocked here under the
                    // same name, and with the same question, as from one of their messages: it was "Mute" in this menu.)
                    items.push({ sep: true });
                    items.push({ ...A('clearHistory'), onClick: async () => {
                        if (await kit.confirm({ title: 'Clear this conversation?', text: `Its messages are taken off this device. ${name} keeps theirs.`, ok: 'Clear', cancel: 'Keep' })) engine.clearHistory('dm', pk);
                    } });
                    if (muted) items.push({ ...A('unblockUser', { name }), onClick: () => engine.Mutes.toggle(pk, name) });
                    else items.push({ ...A('blockUser', { name }), onClick: () => Actions.block(pk, name) });
                    items.push({ ...A('deleteThread'), onClick: async () => {
                        if (await kit.confirm({ title: `Delete the conversation with ${name}?`, text: 'It is taken off this device. Nothing is sent to them.', ok: 'Delete', cancel: 'Keep' })) { engine.deleteDmThread(pk); Actions.backToList(); }
                    } });
                } else if (s.activeGroup) {
                    const g = s.activeGroup;
                    // v4.2: who is in it, then bringing people in, then how it behaves, and last what takes something away
                    if (!g.closed) items.push({ heading: g.isPublic || g.listed ? 'People here' : 'People' }, { node: peopleNode(g) });
                    if (!g.isPublic && !g.closed) {
                        items.push({ ...A('invitePeople'), onClick: () => Actions.openInvitePicker(g.id) });
                        if (!g.listed && engine.createInviteCode) items.push({ ...A('inviteCode'), onClick: () => Actions.openCodes(g.id) });
                        items.push({ ...A('copyInvite'), onClick: () => {
                            const inv = engine.getInviteInfo(g.id);
                            if (inv) copyText(inv.url, inv.hasPassword ? 'Invite copied. They will also need the password.' : 'Invite link copied');
                        } });
                        items.push({ ...A('showQr'), onClick: () => Actions.showGroupQr(g.id) }, { sep: true });
                    }
                    items.push({ ...A('notifs', { when: notifLabel('group', g.id) }), onClick: () => Actions.pickNotif('group', g.id) });   // v3.48
                    if (!g.closed) items.push({ ...A('makePoll'), onClick: () => Actions.openPoll('group', g.id) });
                    items.push({ ...A('searchChat'), onClick: () => Actions.openSearch() });
                    if (!g.isPublic && !g.closed) {
                        items.push({ ...A('disappearing', { when: ttlLabel(engine.ttlOf('group', g.id)) }), onClick: () => Actions.pickTimer('group', g.id) });
                        if (g.listed && g.listedBy) items.push({ ...A('unlist'), onClick: async () => {
                            if (!await kit.confirm({ title: 'Take it off the public list?', text: 'People already in it stay. New people can only join with the link or an invite.', ok: 'Take it off', cancel: 'Keep it listed', danger: false })) return;
                            if (!await engine.unlistGroup(g.id)) return toast('That did not go through. Try again when you are online.', 'info', 3500);
                            toast('Taken off the public list.', 'info', 3000);
                            // v4.3: said plainly: whoever found it while it was public has its key, and can read on
                            if (!engine.startAfresh || !engine.canRemove(g.id)) return;
                            if (!await kit.confirm({ title: 'Start it afresh as well?', text: 'Anyone who found the group while it was public can still read along. Started afresh, only the people who have written in it come with you. Everyone else needs a new invite.', ok: 'Start afresh', cancel: 'Leave it as it is', danger: false })) return;
                            try { const r = await engine.startAfresh(g.id); if (r && r.groupId) { Actions.openConversation('group', r.groupId); toast('Done. Only the people in it now can read on.', 'success', 3500); } }
                            catch (e) { toast(e.message, 'error', 4000); }
                        } });
                        items.push({ ...A('rename'), onClick: async () => {
                            const name = await kit.prompt({ title: 'Rename group', label: 'Group name', value: g.name, placeholder: 'Group name', ok: 'Save', maxlength: 40 });
                            if (name === null) return;
                            try { await engine.renameGroup(g.id, name); } catch (e) { toast(e.message, 'error'); }
                        } });
                    }
                    items.push({ sep: true });       // (v4.0: last and apart, what takes something away)
                    if (!g.isPublic && !g.closed && engine.canRemove(g.id)) items.push({ ...A('removePeople'), onClick: () => Actions.openRemovePicker(g.id) });   // v3.47: the one who made it
                    items.push({ ...A('clearHistory'), onClick: async () => {
                        if (await kit.confirm({ title: 'Clear the messages here?', text: 'They are taken off this device. Others keep theirs.', ok: 'Clear', cancel: 'Keep' })) engine.clearHistory('group', g.id);
                    } });
                    // v4.0: a main room is joined again with one tap: leaving it asks nothing and offers Undo. A group of
                    // your own is asked about: to come back someone has to let you in again (or it has to be listed still).
                    items.push({ ...A(g.isPublic ? 'leaveRoom' : 'leaveGroup'), onClick: async () => {
                        if (g.isPublic) return Actions.leaveRoom(g.id, g.name);
                        const text = g.listed
                            ? 'You stop getting its messages and it leaves your list. You can join again from New for as long as it is listed.'
                            : 'You stop getting its messages and it leaves your list. To come back, someone in the group has to invite you again.';
                        if (await kit.confirm({ title: `Leave ${g.name}?`, text, ok: 'Leave group', cancel: 'Stay' })) { engine.leaveGroup(g.id); Actions.backToList(); }
                    } });
                }
                return items;
            },
        };

        /* ================= Actions (named intents) ================= */
        /**
         * The message box takes the keyboard: a moment after a conversation opens, so that typing can begin at once.
         * v4.0, two things it no longer does. On a touch device it does not take it by itself: the keyboard came up
         * over half the thread each time a conversation was opened only to be read (`asked`: the reader tapped Reply,
         * Edit or Accept, and does want to write). And it takes it from nobody: if the reader has gone to another
         * field in that moment (the schedule's search box), or a sheet has opened, they are left where they are.
         */
        Actions.focusChatInput = function (asked = false) {
            if (!asked && kit.touch()) return;
            const input = $('chat-input'), was = document.activeElement;
            const take = () => {
                const a = document.activeElement;
                // (v4.0: or on anything it was not on when this was asked for: someone who went straight to a message with
                // the keyboard had it taken away again a moment later)
                const busy = !!a && a !== input && ((a !== was && a !== document.body) || a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable
                    || (typeof a.closest === 'function' && !!a.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')));
                if (busy || !S.chatOpen || kit.hasOpenLayer() || !input.getClientRects().length) return false;
                input.focus({ preventScroll: true });
                return document.activeElement === input;
            };
            // (at once: a phone raises its keyboard only for a focus that comes with the tap itself. And once it has the
            // keyboard there is no second try a moment later: that one took it back from wherever the reader went next.)
            if (asked && take()) return;
            setTimeout(take, 60);
        };

        /** v3.45: where reading stopped in a conversation, kept for its "New messages" line while it stays open. */
        function markUnread(kind, id) {
            const st = engine.getState();
            const conv = kind === 'dm' ? st.dmThreads[id] : st.groups[id];
            S.unreadMark = { key: (kind === 'dm' ? 'dm:' : 'g:') + id, ts: conv ? (conv.lastReadTs || 0) : 0 };
        }
        /**
         * v3.56: the box belongs to the conversation it was typed in: going to another one keeps the words for when you come
         * back, and brings back what was begun there. They used to stay in the box, so half a private message could end up
         * in General. Kept in memory only.
         */
        function boxFor(key) {
            if (!key || S.boxFor === key) return;
            if (S.editing) Actions.clearReply();
            setTray(false);                                       // (what "+" offered was offered in the conversation that is being left)
            const input = $('chat-input');
            if (S.boxFor) draftSet(S.boxFor, input.value.trim() ? input.value : '');
            S.boxFor = key;
            input.value = draftGet(key);
            if (!engine.setDraft) draftSet(key, '');              // (kept here only: it lives in the box now. An engine that keeps drafts holds it until it is sent)
            input.dispatchEvent(new Event('input'));              // (its height follows its words)
        }
        /** Words that did not go out, back where they were written: in the box if it is still open and empty, else kept for it. */
        function giveBack(key, text, replies = []) {
            const input = $('chat-input');
            if (S.boxFor !== key) { if (!draftGet(key)) draftSet(key, text); return; }
            if (input.value.trim() || S.editing) return;
            input.value = text;
            input.dispatchEvent(new Event('input'));
            if (replies.length && !S.replyTos.length) { S.replyTos = replies; Render.replyBar(); }
        }
        Actions.openConversation = function (kind, id) {
            if (kind !== 'dm') unLimbo(limbo.left, id);          // v4.0: a room just left, opened again: it was never left
            S.chatOpen = true;
            Actions.clearReply();
            markUnread(kind, id);
            engine.openConversation(kind, id);
            boxFor(`${kind === 'dm' ? 'dm' : 'g'}:${id}`);
            engine.setViewOpen(onScreen());
            Actions.focusChatInput();
        };

        Actions.startDm = async function (pubkey, name) {
            await host.boot();
            Actions.clearReply();                    // a reply or an edit in progress belongs to the conversation being left
            markUnread('dm', pubkey);
            if (engine.startDm(pubkey, name)) {
                boxFor('dm:' + pubkey);
                host.reveal();
                S.chatOpen = true;
                host.open();
                Actions.focusChatInput();
            }
        };

        /**
         * seam: mark a conversation read from the view. The engine will offer markRead(kind, id); today it counts what
         * arrives in the open conversation as read by itself (setViewOpen), and nothing more is done here.
         */
        function markRead(kind, id) { if (engine.markRead && id) engine.markRead(kind, id); }

        Actions.backToList = function () {
            const s = engine.getState();
            // (left at the bottom of the thread: everything in it was in front of the reader)
            if (S.chatOpen && S.chatAtBottom !== false) markRead(s.viewMode === 'dm' ? 'dm' : 'group', s.viewMode === 'dm' ? s.activeDmRecipient : s.activeGroup && s.activeGroup.id);
            if (s.viewMode === 'dm') engine.closeDm();
            S.chatOpen = false;
            engine.setViewOpen(false);
            S.lastRenderedConv = null;
            Actions.clearReply();
            Render.chatUI(engine.getState());
        };

        /* ---------- v4.0: done at once, Undo for five seconds (see `limbo`, above) ---------- */
        Actions.unsend = function (kind, convId, id) {
            wish(kind, convId, id);                                      // (before anything else: the page may be gone the next moment)
            later(limbo.unsent, id, 'Message unsent', () => { tellUnsend({ kind, convId, id }); }, null, () => unwish(id));
        };
        Actions.leaveRoom = function (gid, name) {
            const s = engine.getState();
            if (S.chatOpen && s.viewMode !== 'dm' && s.activeGroup && s.activeGroup.id === gid) Actions.backToList();
            later(limbo.left, gid, `Left ${name || 'the room'}`, () => { engine.leaveGroup(gid); });
        };
        Actions.deleteRequest = function (pk) {
            const s = engine.getState();
            if (S.chatOpen && s.viewMode === 'dm' && s.activeDmRecipient === pk) Actions.backToList();
            // seam: the engine will take "up to here" (declineRequest(pk, { upTo })). Today it drops the whole
            // conversation, so one that got a new message while Undo was on offer is kept: nothing unread is thrown away.
            later(limbo.reqs, pk, 'Request deleted', (e) => {
                if (engine.isRequest(pk) && reqSig(engine.getState().dmThreads, pk) === e.sig) engine.declineRequest(pk);
            }, { sig: reqSig(s.dmThreads, pk) });
        };
        Actions.declineInvite = function (gid) {
            later(limbo.invites, gid, 'Invite declined', () => { engine.declineGroupInvite(gid); });
        };
        /**
         * v4.0: "Delete" on a message that did not go out. It is not held back for five seconds like the others: the
         * engine tries a message that failed again by itself, and one that was deleted here must not go out in that
         * moment. So it is deleted at once, and Undo gives back what it held: its words to the message box, its photo
         * to wait above the box again (where Send sends it). What cannot be given back that way (a sticker, a poll)
         * just goes, as before.
         */
        Actions.discardMessage = function (kind, convId, localId) {
            const st = engine.getState();
            const list = (kind === 'dm' ? st.dmThreads[convId] : st.groups[convId])?.messages;
            const m = engine.msgById(list, localId);
            if (!m || m.localId !== localId) return;
            const key = keyOf(kind, convId), words = m.type === 'chat' && !m.sticker ? String(m.text || '') : '', photo = photoOf(m);
            engine.discard(kind, convId, localId);
            if (!words.trim() && !photo) return;
            kit.toast('Message deleted', 'info', 5000, { action: 'Undo', onAction: () => {
                if (photo && !S.staged.has(key)) S.staged.set(key, photo);
                if (words.trim()) takeBack(key, words);
                redraw();
            } });
        };
        /** Words that were deleted, wanted after all: in the box of their conversation, ahead of whatever was begun there since. */
        function takeBack(key, words) {
            if (S.boxFor !== key) { const kept = draftGet(key); draftSet(key, kept ? `${words}\n${kept}` : words); return; }
            if (S.editing) { S.draftBeforeEdit = S.draftBeforeEdit ? `${words}\n${S.draftBeforeEdit}` : words; return; }
            const input = $('chat-input');
            input.value = input.value.trim() ? `${words}\n${input.value}` : words;
            input.dispatchEvent(new Event('input'));
        }
        /** Block someone: asked once, there is no list to take it back from yet. */
        Actions.block = async function (pk, name, after = null) {
            const who = name || 'this person';
            if (!pk || !await kit.confirm({ title: `Block ${who}?`, text: 'Their requests and invites go, nothing new from them reaches you, and their messages in rooms are hidden.', ok: 'Block', cancel: 'Cancel' })) return;
            engine.block(pk);
            if (after) after();
        };

        /**
         * v3.47: one reply can answer up to 5 messages. Reply on a message starts it; on more ("Add to reply") adds
         * them; ✕ on a chip, or the menu on one already in, takes it out. Only ids go out (chat-v2.js sanitizeRe).
         */
        /** v3.48: the pinned message's bar: who said it and what (from this device's copy); hidden when it is not here or ran out. */
        Render.pinBar = function (kind, id, conv) {
            const bar = $('chat-pin-bar');
            const p = id && conv && !conv.isPublic ? engine.pinOf(kind, id) : null;
            const hit = p && engine.msgById(conv.messages, p.to), t = hit && hit.id === p.to && !hit.deleted ? hit : null;
            bar.classList.toggle('hidden', !t);
            if (!t) return;
            bar.dataset.mid = t.id;
            setText($('chat-pin-text'), `${t.mine ? 'You' : (t.from || ANON)}: ${gistOf(t)}`);
            setText($('chat-pin-until'), p.until ? `until ${new Date(p.until * 1000).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : '');
        };
        /** v3.48: pin a message for a day, a week, or until someone unpins it. */
        Actions.pickPin = function (kind, convId, mid) {
            const node = document.querySelector(`.chat-msg[data-mid="${CSS.escape(mid)}"] .bubble`) || $('btn-chat-menu');
            const now = Math.floor(Date.now() / 1000);
            const go = async (until) => { if (!await engine.pin(kind, convId, mid, until)) toast('The relays did not confirm. Try again.', 'error', 3000); };
            Popover.open(node, [
                { label: 'Pin for 24 hours', onClick: () => go(now + 86400) },
                { label: 'Pin for 7 days', onClick: () => go(now + 7 * 86400) },
                { label: 'Pin until unpinned', onClick: () => go(0) }
            ], 'Pin to the top');
        };
        /** v3.48: notifications for this conversation (on this device only). */
        const notifLabel = (kind, id) => {
            const n = engine.notifOf(kind, id);
            if (n.mode === 'off') return n.until ? `off until ${new Date(n.until).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'off';
            return n.mode === 'all' ? 'every message' : 'mentions and replies';
        };
        Actions.pickNotif = function (kind, id) {
            const n = engine.notifOf(kind, id), tick = (on) => (on ? '✓ ' : '\u2007\u2007 ');
            const set = (mode, until = 0) => engine.setNotif(kind, id, mode, until);
            const items = [{ label: `${tick(n.mode === 'all')}Every message`, onClick: () => set('all') }];
            if (kind !== 'dm') items.push({ label: `${tick(n.mode === 'mentions')}Mentions and replies to you`, onClick: () => set('mentions') });
            items.push(
                { label: `${tick(n.mode === 'off' && !!n.until)}Off for 8 hours`, onClick: () => set('off', Date.now() + 8 * 3600000) },
                { label: `${tick(false)}Off for 1 week`, onClick: () => set('off', Date.now() + 7 * 86400000) },
                { label: `${tick(n.mode === 'off' && !n.until)}Off`, onClick: () => set('off') }
            );
            Popover.open($('btn-chat-menu'), items, 'Notifications');
        };
        /** v3.48: make a poll: a question and 2 to 6 answers (one pick each, unless it allows more). */
        let pollFor = null;
        Actions.openPoll = function (kind, id) {
            pollFor = { kind, id };
            $('poll-q').value = '';
            $('poll-multi').checked = false;
            const box = $('poll-opts');
            box.innerHTML = '';
            Actions.pollAdd(); Actions.pollAdd();
            Actions.pollCheck();
            Modal.open('poll-modal');                         // (v4.0: the question has the keyboard: data-first)
        };
        Actions.pollAdd = function () {
            const box = $('poll-opts'), n = box.children.length;
            if (n >= 6) return;
            box.appendChild(el('input', { type: 'text', class: 'poll-opt-in sc-input', maxlength: '60', placeholder: `Answer ${n + 1}`, 'aria-label': `Answer ${n + 1}`, autocomplete: 'off' }));
            $('btn-poll-add').classList.toggle('hidden', box.children.length >= 6);
        };
        Actions.pollCheck = function () {
            const opts = [...$$('#poll-opts input')].map(i => i.value.trim()).filter(Boolean);
            $('btn-poll-send').disabled = !$('poll-q').value.trim() || new Set(opts).size < 2;
        };
        Actions.sendPoll = async function () {
            if (!pollFor) return;
            const q = $('poll-q').value.trim(), opts = [...$$('#poll-opts input')].map(i => i.value.trim()).filter(Boolean);
            const ok = okInChat([q, ...opts].join(' '), pollFor.kind === 'dm' ? null : engine.getState().groups[pollFor.id]);   // v3.54
            if (ok !== true && !await ok) return;
            const re = S.replyTos.map(r => r.id);
            Modal.close('poll-modal');
            if (re.length) Actions.clearReply();
            S.followNext = true;
            if (!await engine.sendPoll(pollFor.kind, pollFor.id, q, opts, $('poll-multi').checked, re.length ? re : null)) toast('The poll did not reach the relays. Try again.', 'error', 3000);
        };
        /** All the words a message can be found by. */
        const wordsOf = (m) => `${m.text || ''} ${gistOf(m)} ${cardOf(m)?.words?.(m) || ''} ${(m.data?.opts || []).join(' ')}`;
        /** v3.48: search this conversation, on this device: every match marked, one at a time in view (↑ earlier, ↓ later). */
        Actions.openSearch = function (typing = true) {
            const st = engine.getState();
            S.chatFind = { conv: st.viewMode === 'dm' ? 'dm:' + st.activeDmRecipient : 'g:' + st.activeGroup?.id, q: '', hits: [], at: -1 };
            $('chat-search-bar').classList.remove('hidden');
            $('chat-search-input').value = '';
            $('chat-search-count').textContent = '';
            if (typing) setTimeout(() => $('chat-search-input').focus(), 30);
        };
        Actions.closeSearch = function () {
            S.chatFind = null;
            $('chat-search-bar').classList.add('hidden');
            $$('#chat-messages .search-match, #chat-messages .search-hit').forEach(n => n.classList.remove('search-match', 'search-hit'));
        };
        Actions.searchRun = function () {
            if (!S.chatFind) return;
            const q = $('chat-search-input').value.trim().toLowerCase();
            S.chatFind.q = q;
            const st = engine.getState();
            const list = (st.viewMode === 'dm' ? st.activeDmThread?.messages : st.activeGroup?.messages) || [];
            S.chatFind.hits = q.length < 2 ? [] : list.filter(m => !m.deleted && !m.system && wordsOf(m).toLowerCase().includes(q)).map(m => m.id);
            S.chatFind.at = S.chatFind.hits.length - 1;          // the latest first
            Actions.searchMark(true);
        };
        Actions.searchStep = function (d) {
            if (!S.chatFind || !S.chatFind.hits.length) return;
            S.chatFind.at = Math.min(S.chatFind.hits.length - 1, Math.max(0, S.chatFind.at + d));
            Actions.searchMark(true);
        };
        Actions.searchMark = function (scroll) {
            const sr = S.chatFind;
            if (!sr) return;
            $$('#chat-messages .search-match, #chat-messages .search-hit').forEach(n => n.classList.remove('search-match', 'search-hit'));
            const n = sr.hits.length;
            $('chat-search-count').textContent = sr.q.length < 2 ? '' : n ? `${sr.at + 1} of ${n}` : 'None here';
            sr.hits.forEach((id, i) => {
                const node = document.querySelector(`#chat-messages .chat-msg[data-mid="${CSS.escape(id)}"]`);
                if (!node) return;
                node.classList.add(i === sr.at ? 'search-hit' : 'search-match');
                if (i === sr.at && scroll) node.scrollIntoView({ block: 'center' });
            });
        };
        /**
         * v3.50: when you'll be there, for someone already going, and only if they want to say. The choices are cut from the
         * session itself (engine.goingSlots): tap when you'll get there, then when you'll leave (one tap is that hour
         * alone); or the whole session; or, unsure after all, clear it. Spans of any length add up in the strip under the card.
         */
        Actions.pickGoing = function (btn) {
            const st = engine.getState(), mid = btn.closest('.chat-msg')?.dataset.mid;
            const kind = st.viewMode === 'dm' ? 'dm' : 'group', convId = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
            const m = findMessage(st, mid), slots = m && engine.goingSlots(m.data);
            if (!m || !slots) return;
            const me = st.myPublicKey, mineAt = m.goingAt?.[me]?.at || null;
            const pub = kind === 'group' && !!(st.activeGroup?.isPublic || st.activeGroup?.listed);
            const set = (at) => { Popover.close(); engine.setGoing(kind, convId, mid, true, at); };
            let lo = -1, hi = -1;
            if (mineAt) slots.slots.forEach(([f, t], i) => { if (f >= mineAt[0] && t <= mineAt[1]) { if (lo < 0) lo = i; hi = i; } });
            const grid = el('div', { class: 'going-slots', role: 'group', 'aria-label': 'Times' });
            const go = el('button', { class: 'going-go', type: 'button' });
            const paint = () => {
                [...grid.children].forEach((b, i) => { const on = lo >= 0 && i >= lo && i <= hi; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
                const r = lo >= 0 ? [slots.slots[lo][0], slots.slots[hi][1]] : null;
                go.textContent = r ? `Save: ${minSpan(r)}` : 'Tap when you get there';
                go.disabled = !r;
            };
            slots.slots.forEach((sl, i) => {
                const b = el('button', { class: 'going-slot', type: 'button', title: minSpan(sl) }, [minClock(sl[0])]);
                b.onclick = (e) => {
                    e.stopPropagation();
                    if (lo < 0) { lo = hi = i; }                       // the first tap: that time
                    else if (i === lo && i === hi) { lo = hi = -1; }   // the same again: none
                    else if (i < lo) lo = i;                           // earlier: you come sooner
                    else if (i > hi) hi = i;                           // later: you stay longer
                    else if (i === lo) lo++;                           // an end of it: a step shorter
                    else if (i === hi) hi--;
                    else { lo = hi = i; }                              // inside it: start over from there
                    paint();
                };
                grid.appendChild(b);
            });
            go.onclick = (e) => { e.stopPropagation(); if (lo >= 0) set([slots.slots[lo][0], slots.slots[hi][1]]); };
            const all = el('button', { class: 'going-all', type: 'button' }, [`The whole time · ${minSpan([slots.start, slots.end])}`]);
            all.onclick = (e) => { e.stopPropagation(); set([slots.start, slots.end]); };
            const wrap = el('div', { class: 'going-pick' }, [
                el('div', { class: 'going-hint' }, ['Optional. Tap when you get there, then when you leave.']),
                grid, go, all
            ]);
            if (mineAt) {
                const clear = el('button', { class: 'going-clear', type: 'button' }, ['Not sure when (clear my time)']);
                clear.onclick = (e) => { e.stopPropagation(); set(null); };
                wrap.appendChild(clear);
            }
            if (pub) wrap.appendChild(el('div', { class: 'going-note' }, ['A public room: everyone here sees when you will be there.']));
            paint();
            Popover.open(btn, [{ node: wrap }], 'When will you be there?');
        };
        /**
         * v3.48: the sticker picker, from assets/stickers/stickers.json. v3.49: a tab per pack along the top (its own sticker as
         * the tab), the pack's stickers below; the pack last opened comes up first until the page is reloaded.
         */
        Actions.openStickers = function () {
            if (stickers().state === 'loading') { toast('The stickers are on their way. Try again in a moment.', 'info', 2500); return; }
            const packs = stickers().packs;
            if (!packs.length) { toast('The stickers could not load. Try again online.', 'error', 3000); return; }
            if (!packs.some(p => p.id === S.stickerPack)) S.stickerPack = packs[0].id;
            const tabs = el('div', { class: 'sticker-packs', role: 'tablist', 'aria-label': 'Sticker packs' });
            const grid = el('div', { class: 'sticker-grid', role: 'tabpanel', id: 'sticker-grid' });
            const titleOf = (pack) => (packs.length > 1 ? `${pack.name} stickers` : 'Stickers');
            // v3.51: every pack shows in the same box (CSS gives the grid one height), so switching packs moves nothing;
            // the pack's name heads the picker and its tab is underlined, as tabs are elsewhere in the app
            const show = (pid, focus = false) => {
                S.stickerPack = pid;
                const pack = packs.find(p => p.id === pid) || packs[0];
                [...tabs.children].forEach(t => {
                    const on = t.dataset.pack === pack.id;
                    t.classList.toggle('on', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1;
                    if (on && focus) t.focus();
                });
                grid.setAttribute('aria-label', `${pack.name} stickers`);
                const menu = Popover.node(), head = menu.querySelector('.sticker-picker') && menu.querySelector('.popover-title');
                if (head) { head.textContent = titleOf(pack); head.title = titleOf(pack); }
                grid.replaceChildren(...pack.stickers.map(st => {
                    const b = el('button', { class: 'sticker-pick', type: 'button', title: st.label, 'aria-label': `Send the ${st.label} sticker`, html: `<img src="${stickers().url(st.id)}" alt="" width="68" height="68" decoding="async" draggable="false">` });
                    b.onclick = (e) => { e.stopPropagation(); Popover.close(); Actions.sendSticker(st.id); };
                    return b;
                }));
                grid.scrollTop = 0;
            };
            if (packs.length > 1) packs.forEach(p => {
                const icon = p.icon && stickers().packOf(p.icon) === p.id ? p.icon : p.stickers[0].id;
                const t = el('button', { class: 'sticker-pack', type: 'button', role: 'tab', title: p.name, 'aria-label': `${p.name} stickers`, 'aria-controls': 'sticker-grid', dataset: { pack: p.id }, html: `<img src="${stickers().url(icon)}" alt="" width="40" height="40" decoding="async" draggable="false">` });
                t.onclick = (e) => { e.stopPropagation(); show(p.id); };
                tabs.appendChild(t);
            });
            // ← and → step through the packs, as in any row of tabs
            tabs.addEventListener('keydown', (e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                const i = packs.findIndex(p => p.id === S.stickerPack), n = packs.length;
                show(packs[(i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n].id, true);
            });
            const wrap = el('div', { class: 'sticker-picker' });
            if (tabs.children.length) wrap.appendChild(tabs);
            wrap.appendChild(grid);
            show(S.stickerPack);
            // (v4.0: it hangs from "+", which stays where it is: the Sticker choice it was opened from has been put away again)
            Popover.open($('btn-chat-plus'), [{ node: wrap }], titleOf(packs.find(p => p.id === S.stickerPack) || packs[0]));
        };
        Actions.sendSticker = async function (id) {
            const st = engine.getState(), re = S.replyTos.map(r => r.id);
            if (re.length) Actions.clearReply();
            setTray(false);
            const fallback = stickers().words(id);   // "[LOL]": what an app shows where it cannot draw the sticker (v3.48.1)
            S.followNext = true;
            if (st.viewMode === 'dm') await engine.sendDm(fallback, re.length ? re : null, { sticker: id });
            else await engine.sendMessage(fallback, re.length ? re : null, { sticker: id });
        };

        Actions.setReply = function (m) {
            if (S.editing) Actions.cancelEdit();
            if (!m || m.system || m.localId) return;
            if (S.replyTos.some(r => r.id === m.id)) { Actions.unReply(m.id); return; }
            if (S.replyTos.length >= 5) { toast('One reply can answer up to 5 messages.', 'info', 2500); return; }
            S.replyTos.push({ id: m.id, who: m.mine ? 'You' : (m.from || ANON), what: gistOf(m) });
            Render.replyBar();
            Actions.focusChatInput(true);        // (asked for: a reply is about to be written, on a phone too)
        };
        /** v4.0: a message drawn to the right by a finger is answered: it joins the reply being written, and is never taken out of it that way. */
        Actions.replyWith = function (m) {
            if (m && S.replyTos.some(r => r.id === m.id)) { Actions.focusChatInput(true); return; }
            Actions.setReply(m);
        };
        Actions.unReply = function (id) {
            S.replyTos = S.replyTos.filter(r => r.id !== id);
            if (S.replyTos.length) Render.replyBar(); else Actions.clearReply();
        };
        /**
         * What is being answered (or edited), over the field it belongs to: one line when it is one message, a line
         * each when it is several (✕ takes one out). v4.0: it is part of the message box, with nothing between it and
         * the field, and its way out says what it cancels.
         */
        function ctxBar(head, tail, what, cancel) {
            $('chat-reply-label').replaceChildren(el('b', {}, [head]), ...(tail ? [tail] : []));
            setText($('chat-reply-what'), what || '');
            show($('chat-reply-what'), !!what);
            const x = $('btn-reply-cancel');
            x.title = cancel; x.setAttribute('aria-label', cancel);
            $('chat-reply-bar').classList.remove('hidden');
        }
        Render.replyBar = function () {
            const n = S.replyTos.length, chips = $('chat-reply-chips');
            chips.innerHTML = '';
            if (!n) { $('chat-reply-bar').classList.add('hidden'); chips.classList.add('hidden'); return; }
            if (n > 1) S.replyTos.forEach(r => chips.appendChild(el('span', { class: 'reply-chip' }, [
                el('span', { class: 'reply-chip-text' }, [el('b', {}, [r.who]), `: ${r.what}`]),
                el('button', { class: 'reply-chip-x', type: 'button', title: 'Take this one out', 'aria-label': `Take ${r.who}'s message out of the reply`, dataset: { unreply: r.id } }, ['✕'])
            ])));
            chips.classList.toggle('hidden', n < 2);
            ctxBar(n === 1 ? `↩ Replying to ${S.replyTos[0].who}` : `↩ Replying to ${n} messages`, n === 1 ? `: ${S.replyTos[0].what.slice(0, 60)}` : '', '', 'Cancel reply');
        };
        Actions.clearReply = function () {
            S.replyTos = [];
            $('chat-reply-chips').innerHTML = '';
            $('chat-reply-chips').classList.add('hidden');
            if (S.editing) { S.editing = null; $('chat-input').value = S.draftBeforeEdit || ''; S.draftBeforeEdit = ''; }
            $('chat-reply-bar').classList.add('hidden');
            boxChanged();
        };
        /** v3.45: edit my message in the box below; Send saves it, ✕ puts back what was being typed. */
        Actions.startEdit = function (m, kind, convId) {
            if (S.replyTos.length) Actions.clearReply();
            if (!S.editing) S.draftBeforeEdit = $('chat-input').value;
            S.editing = { id: m.id, kind, convId };
            $('chat-reply-chips').classList.add('hidden');
            ctxBar('✏️ Editing your message', '', String(m.text || '').replace(/\s+/g, ' ').slice(0, 120), 'Cancel edit');
            setTray(false);
            const input = $('chat-input');
            input.value = m.text || '';
            input.dispatchEvent(new Event('input'));
            Actions.focusChatInput(true);        // (asked for)
            // the caret stands after the last word, set now and not a moment later: what the reader selects or types in that
            // moment is theirs (a caret put there 70 ms on undid a "select all", and the new words were added to the old)
            try { input.setSelectionRange(input.value.length, input.value.length); } catch { /* not a field that has a caret */ }
        };
        Actions.cancelEdit = () => Actions.clearReply();

        /** v3.46: disappearing messages for this DM or custom group (everyone in it gets the same timer). */
        Actions.pickTimer = function (kind, id) {
            const cur = engine.ttlOf(kind, id);
            const opts = [[0, 'Off: keep messages'], [3600, 'After 1 hour'], [86400, 'After 1 day'], [604800, 'After 1 week']];
            Popover.open($('btn-chat-menu'), opts.map(([sec, label]) => ({
                label: (sec === cur ? '✓ ' : '') + label,
                onClick: async () => {
                    if (sec === cur) return;
                    const ok = await engine.setDisappearing(kind, id, sec);
                    toast(ok ? (sec ? `New messages here disappear ${label.toLowerCase()}, for everyone in it.` : 'Disappearing messages are off here.') : 'The relays did not confirm. Try again.', ok ? 'success' : 'error', 3500);
                }
            })), 'Disappearing messages');
        };

        /** v3.46: pick people to invite to a custom group (my DMs, people seen in rooms and my other groups). */
        let invitePick = { gid: null, chosen: new Set(), all: [], mode: 'invite' };
        const INVITE_HINT = 'Each invite waits in their Pending until they say yes. People who switched off private messages do not get it. Anyone who joins can read what the group has said so far.';
        Actions.openInvitePicker = function (gid) {
            invitePick = { gid, chosen: new Set(), all: engine.inviteCandidates(gid), mode: 'invite' };
            $('invite-pick-title').textContent = 'Invite people';
            $('invite-pick-hint').textContent = INVITE_HINT;
            $('invite-pick-search').value = '';
            Render.invitePicker();
            Modal.open('invite-pick-modal');
        };
        Render.invitePicker = function () {
            const q = $('invite-pick-search').value.trim().toLowerCase();
            const list = $('invite-pick-list');
            list.innerHTML = '';
            const shown = invitePick.all.filter(c => !q || c.name.toLowerCase().includes(q));
            const removing = invitePick.mode === 'remove';
            if (!shown.length) list.appendChild(el('li', { class: 'conv-empty' }, [invitePick.all.length ? 'Nobody by that name.' : removing ? 'Nobody else is in this group yet.' : 'Nobody to invite yet. People you message, and people seen in the rooms, show up here.']));
            shown.forEach(c => {
                const id = `inv-${c.pk.slice(0, 16)}`;
                const box = el('input', { type: 'checkbox', id, dataset: { pk: c.pk } });
                box.checked = invitePick.chosen.has(c.pk);
                list.appendChild(el('li', { class: 'invite-pick-row' }, [
                    box,
                    el('label', { for: id }, [el('span', { html: hueDot(c.pk) }), el('strong', {}, [c.name]), ' ', el('span', { class: 'pk-tag' }, [tagOf(c.pk)]), el('span', { class: 'invite-where' }, [c.where])])
                ]));
            });
            const n = invitePick.chosen.size;
            $('btn-invite-send').disabled = !n;
            $('btn-invite-send').classList.toggle('sc-btn-dfill', removing);
            $('btn-invite-send').classList.toggle('sc-btn-p', !removing);
            $('btn-invite-send').textContent = removing ? (n ? `Remove ${n}` : 'Remove') : (n ? `Send ${n} invite${n === 1 ? '' : 's'}` : 'Send invites');
        };
        /** v3.47: pick people to remove from a group I made (everyone else moves to its new key by themselves). */
        Actions.openRemovePicker = function (gid) {
            invitePick = { gid, chosen: new Set(), all: engine.groupMembers(gid).map(x => ({ ...x, where: '' })), mode: 'remove' };
            $('invite-pick-title').textContent = 'Remove people';
            $('invite-pick-hint').textContent = 'Everyone else moves to a new key for this group by itself. Whoever you remove keeps what was already said but sees nothing new. Old invite links stop working.';
            $('invite-pick-search').value = '';
            Render.invitePicker();
            Modal.open('invite-pick-modal');
        };

        /** v3.46: New → Create a group: private (invite only) or public (listed for anyone). */
        Actions.setGroupVis = function (vis) {
            S.groupVis = vis === 'public' ? 'public' : 'private';
            $$('#group-vis button').forEach(b => { const on = b.dataset.gvis === S.groupVis; b.classList.toggle('active', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
            $('group-password-input').classList.toggle('hidden', S.groupVis === 'public');
        };
        /** v3.46: the public groups list in New (one question to the relays, naming nobody). */
        Actions.loadPublicGroups = async function () {
            const wrap = $('discover-public');
            wrap.innerHTML = '<p class="sc-hint">Looking for public groups…</p>';
            if (!host.booted()) { wrap.innerHTML = '<p class="sc-hint">Open Chats to see public groups.</p>'; return; }
            let listings = [];
            try { listings = await engine.fetchListings(); } catch { /* none */ }
            S.listings = listings;
            wrap.innerHTML = '';
            if (!listings.length) { wrap.appendChild(el('p', { class: 'sc-hint' }, ['No public groups yet. You can make the first one.'])); return; }
            listings.forEach(l => {
                wrap.appendChild(el('div', { class: 'room-card public-group-card', dataset: { listing: l.gid } }, [
                    el('span', { class: 'room-emoji' }, ['🌐']),
                    el('div', { class: 'room-info' }, [el('div', { class: 'room-name' }, [l.name]), el('div', { class: 'room-desc' }, [`Listed ${settings.formatWhen(l.at)} · not moderated`])]),
                    // (v4.0: a row is told apart by its secret: two listings can have one id, and Join must join the one tapped)
                    l.joined ? el('span', { class: 'room-cta' }, ['✓ Joined']) : el('button', { class: 'sc-btn sc-btn-p sc-btn-s', type: 'button', dataset: { listJoin: l.secret } }, ['Join']),
                    el('button', { class: 'room-leave', type: 'button', title: 'Hide this group on this device', 'aria-label': `Hide ${l.name}`, dataset: { listHide: l.gid, name: l.name } }, ['✕'])
                ]));
            });
        };

        /** v4.0: a photo that waited above the box goes out (to the conversation it was picked in), answering what the reply bar held. */
        async function sendPhoto(key, dataUrl, re) {
            const [kind, id] = partsOf(key), st = engine.getState();
            const ok = kind === 'dm'
                ? await engine.sendDmImage(id, dataUrl, { toName: st.dmThreads[id]?.name, fromName: st.myName, re })
                : await engine.sendGroupImage(id, dataUrl, re);
            if (!ok) toast('The photo did not reach the relays. Try again.', 'error', 3500);
            return ok;
        }
        let ghostN = 0;
        Actions.sendCurrent = async function () {
            const input = $('chat-input');
            const text = input.value, words = text.trim();
            const at = engine.getState();
            const waits = (st) => (S.editing ? null : S.staged.get(st.viewMode === 'dm' ? 'dm:' + st.activeDmRecipient : 'g:' + st.activeGroup?.id) || null);
            if (!words && !waits(at)) return;
            // v4.0: too long to go out whole: it stays in the box, as it is (the counter says by how much). It was cut at 500 without a word.
            if (words.length > LIMIT) { input.focus(); return; }
            const ok = !words || okInChat(text, at.viewMode === 'dm' ? null : at.activeGroup);   // v3.54
            if (ok !== true && !await ok) { input.focus(); return; }   // (kept private: the words stay in the box, ready to change)
            if (S.editing) {
                const ed = S.editing, draft = S.draftBeforeEdit || '', was = findMessage(at, ed.id)?.text;
                S.editing = null;
                input.value = draft;
                S.draftBeforeEdit = '';
                $('chat-reply-bar').classList.add('hidden');
                boxChanged();
                if (words === String(was || '').trim()) return;
                if (await engine.editMessage(ed.kind, ed.convId, ed.id, text)) return;
                // v3.56: refused, or it did not go out: the new words are still there to change (not if something else was begun meanwhile)
                const key = `${ed.kind === 'dm' ? 'dm' : 'g'}:${ed.convId}`, m = S.boxFor === key ? findMessage(engine.getState(), ed.id) : null;
                if (!m || S.editing || S.replyTos.length || input.value !== draft) return;
                if (m.deleted) return giveBack(key, text);
                Actions.startEdit(m, ed.kind, ed.convId);
                input.value = text;
                input.dispatchEvent(new Event('input'));
                return;
            }
            const s = engine.getState(), dm = s.viewMode === 'dm', key = dm ? 'dm:' + s.activeDmRecipient : 'g:' + s.activeGroup?.id;
            const photo = waits(s);
            if (photo) S.staged.delete(key);
            setTray(false);
            input.value = '';
            if (engine.setDraft && S.boxFor) draftSet(S.boxFor, '');   // (seam: sent, so no longer a draft)
            const replies = S.replyTos.slice(), reply = replies.map(r => r.id);
            Actions.clearReply();                // (the box is empty again: its height, the counter and Send follow)
            S.followNext = true;                 // v3.49.1: what you send shows, wherever you had scrolled to
            // v4.0: a photo that waited goes first (it answers what the reply bar held), the words after it as a message of
            // their own, which every app can read. Nothing is waited for between the two: the engine sends words to the
            // conversation that is open when it is asked, and the reader may be in another one a moment later.
            const going = photo ? sendPhoto(key, photo, reply) : null;
            if (photo) redraw();                 // (the photo left the box, whatever comes of it)
            if (words) {
                // (seam, see ghostsFor: in a place a third party's word filter reads first, the words show as on their way at once)
                const open = !dm && !!s.activeGroup && !!(s.activeGroup.isPublic || s.activeGroup.listed);
                const ghost = open && settings.get('remoteModeration') !== false ? { id: `ghost_${++ghostN}`, key, text: words, ts: Date.now() } : null;
                if (ghost) { S.ghosts.push(ghost); redraw(); S.followNext = true; }
                const re = !photo && reply.length ? reply : null;
                const r = dm ? await engine.sendDm(text, re) : await engine.sendMessage(text, re);
                if (ghost && S.ghosts.includes(ghost)) { S.ghosts = S.ghosts.filter(g => g !== ghost); redraw(); }
                if (r === null) giveBack(key, text, photo ? [] : replies);   // v3.56: refused: your words come back (they were gone)
            }
            if (going) await going;
        };

        function findMessage(chatState, mid) {
            const pool = chatState.viewMode === 'dm'
                ? chatState.activeDmThread?.messages
                : chatState.activeGroup?.messages;
            return engine.msgById(pool, mid);
        }
        /** The conversation that is open: { kind: 'dm' | 'group', id, name, open: anyone can read it }, or null. */
        function openConv() {
            if (!S.chatOpen || !host.booted()) return null;
            const s = engine.getState();
            if (s.viewMode === 'dm') return s.activeDmRecipient ? { kind: 'dm', id: s.activeDmRecipient, name: s.activeDmThread?.name || ANON, open: false } : null;
            return s.activeGroup ? { kind: 'group', id: s.activeGroup.id, name: s.activeGroup.name || GROUP, open: !!(s.activeGroup.isPublic || s.activeGroup.listed) } : null;
        }
        /** v4.0: the last thing you said here that can still be changed (your own words, sent, where something new can still be said). */
        function lastOfMine() {
            const c = openConv();
            if (!c) return null;
            const s = engine.getState(), conv = c.kind === 'dm' ? s.activeDmThread : s.activeGroup;
            if (!conv || (c.kind === 'dm' && s.activeIsRequest) || (c.kind !== 'dm' && conv.closed)) return null;
            const list = conv.messages || [];
            for (let i = list.length - 1; i >= 0; i--) {
                const m = list[i];
                if (m.mine && !m.localId && !m.system && !m.deleted && m.type === 'chat' && !m.sticker && !limbo.unsent.has(m.id)) return { m, kind: c.kind, id: c.id };
            }
            return null;
        }

        /* ---------- v4.0: a message's menu, and a photo opened large ---------- */
        /**
         * The head of a message's menu: who wrote it, when (to the minute: inside a run of messages the thread shows
         * the time once), how it fared if it is yours, and how it begins. Built as text, never as markup.
         */
        function peekOf(m, conv, isDm, convId) {
            const fared = m.mine ? (m.status === 'pending' ? 'Sending' : m.status === 'failed' ? 'Not sent' : 'Sent') : '';
            const when = [`${dayLabel(m.ts)}, ${clockAt(m.ts)}`, m.system ? '' : fared, m.edited ? 'Edited' : ''].filter(Boolean).join(' · ');
            const who = m.mine ? 'You' : (m.from || (isDm && conv ? conv.name : '') || ANON);
            return el('div', { class: 'msg-peek' }, [
                el('p', { class: 'msg-peek-who' }, [el('b', m.mine || m.system ? {} : { class: `sc-n${kit.tintOf(m.fromPubkey || (isDm ? convId : ''))}` }, [el('bdi', {}, [who])]), el('time', {}, [when])]),
                el('p', { class: 'msg-peek-what sc-clip', dir: 'auto' }, [m.system ? sysWords(m) : gistOf(m)])
            ]);
        }
        /**
         * Open the menu of the message in this row of the thread, hung from its bubble (a sheet on a phone).
         * `focus`: it was opened with the keyboard, which then moves into it. → did a menu open
         */
        function messageMenu(row, { focus = false } = {}) {
            const st = engine.getState();
            const m = row && findMessage(st, row.dataset.local || row.dataset.mid);
            if (!m) return false;                             // (not the engine's yet: words still on their way to it)
            const items = Menus.message(m, st);
            if (!items.length) return false;
            const isDm = st.viewMode === 'dm', conv = isDm ? st.activeDmThread : st.activeGroup;
            const bubble = row.querySelector('.bubble') || row;
            Popover.open(bubble, items, m.mine ? 'Your message' : `${m.from || ANON}'s message`, { head: peekOf(m, conv, isDm, isDm ? st.activeDmRecipient : null), ...(focus ? { focus: true } : {}) });
            S.menuFor = Popover.isOpen() && Popover.anchor === bubble ? { m, anchor: bubble } : null;   // (see Render.activeChat: the menu follows its message when that is drawn again)
            return !!S.menuFor;
        }
        Actions.openMessageMenu = (row, opts) => messageMenu(row, opts);
        /** A photo of the open conversation, large (the kit's viewer: closer with two fingers or a tap, Save, Close, Escape). */
        Actions.viewPhoto = function (m) {
            const src = photoOf(m);
            if (!src) return;
            const d = new Date(m.ts || Date.now()), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            kit.viewer.open(src, { alt: m.mine ? 'Photo you sent' : `Photo from ${m.from || ANON}`, name: `photo-${day}` });
        };

        Actions.scrollToMsg = function (mid) {
            const node = document.querySelector(`.chat-msg[data-mid="${CSS.escape(mid)}"]`);
            if (!node) return toast('That message isn\'t loaded anymore', 'info', 2000);
            flash(node);
        };

        /* ---------- Share picker ---------- */
        Actions.openSharePicker = async function (ctx) {
            try { await host.boot(); } catch { return; }
            S.shareCtx = ctx;
            Render.sharePicker(ctx);
            Modal.open('share-modal');
        };
        Actions.doShare = async function (dest) {
            const ctx = S.shareCtx;
            if (!ctx) return;
            Modal.close('share-modal');
            S.shareCtx = null;
            if (ctx.type === 'program') await engine.shareProgram(ctx.payload, dest);
            else await engine.shareGuide(ctx.payload, dest);
        };

        Actions.showInvite = function (invite) {
            const g = engine.booted ? engine.groupOf(invite) : null;
            if (g && g.joined) {                                  // v3.56: the link of a group you are in: straight to it (it asked you to join again)
                host.clearHash();
                host.reveal();
                host.open();
                return Actions.openConversation('group', g.joined);
            }
            // v4.2: a person's own link, and the code another device of one's own shows
            if (invite.mode === 'user') return Actions.meetPerson(invite);
            if (invite.mode === 'link') return Actions.openLinked(invite);
            S.pendingInvite = invite;
            $('invite-name').textContent = invite.mode === 'code' ? 'Looking for this invite…' : invite.name || GROUP;
            $('invite-error').textContent = '';
            $('btn-invite-join').disabled = invite.mode === 'code';
            // (a code says nothing by itself: what it leads to is looked up first, so that nobody joins blind)
            if (invite.mode === 'code') Promise.resolve(host.boot()).then(() => engine.peekInvite(invite)).then((d) => {
                if (S.pendingInvite !== invite) return;
                if (d.joined) { Actions.dismissInvite(); host.reveal(); host.open(); return Actions.openConversation('group', d.joined); }
                $('invite-name').textContent = d.by ? `${d.name} (from ${d.by})` : d.name;
                $('btn-invite-join').disabled = false;
            }).catch((e) => { if (S.pendingInvite !== invite) return; $('invite-name').textContent = ''; $('invite-error').textContent = e.message || 'Could not look it up'; });
            $('invite-pw-input').value = '';
            $('invite-pw-field').classList.toggle('hidden', invite.mode !== 'password');
            $('invite-pw-input').toggleAttribute('data-first', invite.mode === 'password');
            Modal.open('invite-modal');
        };

        Actions.confirmInvite = async function () {
            const inv = S.pendingInvite;
            if (!inv) return;
            const btn = $('btn-invite-join');
            btn.disabled = true;
            try {
                // invite link on a chats-hidden install: make chats visible and
                // wait for the community stack before joining
                host.reveal();
                await host.boot();
                const got = await engine.acceptInvite(inv, $('invite-pw-input').value || null);
                S.pendingInvite = null;
                Modal.close('invite-modal');
                host.clearHash();
                host.reveal();
                S.chatOpen = true;
                host.open();
                // (v4.1: the group just joined, whatever was open: from inside a private conversation that one stayed on screen)
                if (got && got.groupId) Actions.openConversation('group', got.groupId); else Actions.focusChatInput();
            } catch (e) {
                $('invite-error').textContent = e.message || 'Could not join';
            }
            btn.disabled = false;
        };

        /** v3.53: a group's card: one tap and you are in (v3.54: no second window asking the same; only a password has to be asked for). */
        Actions.openGroupCard = async function (inv) {
            if (inv.mode === 'code' || inv.mode === 'user') return Actions.showInvite(inv);      // v4.2
            const g = engine.groupOf(inv);
            if (!g) return;
            if (g.locked) return Actions.showInvite({ ...inv, name: g.name });
            if (!g.joined) {
                try { await (g.room ? engine.joinPublicRoom(g.room) : engine.acceptInvite({ ...inv, name: g.name })); }
                catch (e) { return toast(e.message || 'Could not join', 'error'); }
            }
            Actions.openConversation('group', g.joined || g.gid);
        };

        /* ---------- v3.54: a private group's link, about to be said where everyone can read it ---------- */
        let posting = null;                                       // whoever waits for the answer
        function answerPost(yes) { const then = posting; posting = null; Modal.close('linkwarn-modal'); if (then) then(yes); }
        /**
         * May these words be posted in a place open to everyone (`place`: "General Chat is", "Guides are")? true at once when
         * there is nothing to ask; else a promise of the answer. Whoever sees a group's link can join it and read it, so a
         * private group's is asked about, once, in plain words. Keeping it private leaves what was written where it was.
         */
        Actions.okToPost = function (text, place) {
            const links = engine.privateLinks(text), names = links.map(l => l.name);
            if (!links.length) return true;
            // v4.2: the link that moves one's own chats: nowhere at all, a private conversation included
            if (links.some(l => l.all)) { toast('Not sent: that link would hand all your chats to whoever opens it. Open it on your other device.', 'error', 7000); return false; }
            answerPost(false);
            const all = names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
            $('linkwarn-text').textContent = `${place} open to everyone. With this link, anyone could join ${all} and read ${names.length < 2 ? 'its' : 'their'} messages.`;
            Modal.open('linkwarn-modal');                     // ("Keep it private" has the keyboard, data-first: a second Enter keeps it private)
            return new Promise((r) => { posting = r; });
        };
        /** The same for a conversation: only the main rooms and public groups are open to everyone. */
        const okInChat = (text, conv) => (conv && (conv.isPublic || conv.listed) || engine.privateLinks(text).some(l => l.all) ? Actions.okToPost(text, conv ? `${conv.name} is` : '') : true);
        Actions.dismissInvite = function () {
            S.pendingInvite = null;
            Modal.close('invite-modal');
            host.clearHash();
        };

        /* ================= v4.2: bringing people in, and one's own chats elsewhere ================= */
        /** Rows that open in place (New, the chat's settings): one at a time in each group of them. */
        const FOLD_FIRST = { group: 'group-name-input', join: 'join-link-input', name: 'room-name-input' };
        function openFold(btn, on = btn.getAttribute('aria-expanded') !== 'true', focus = false) {
            btn.parentNode.querySelectorAll('.sc-fold').forEach(b => { const open = b === btn && on; b.setAttribute('aria-expanded', open ? 'true' : 'false'); $(b.getAttribute('aria-controls')).classList.toggle('hidden', !open); });
            const id = btn.dataset.fold;
            if (on && id === 'find') Actions.loadPublicGroups();       // (asked of the relays when it is wanted, not each time New is opened)
            if (on && focus && FOLD_FIRST[id] && !kit.touch()) $(FOLD_FIRST[id]).focus({ preventScroll: true });
        }
        Actions.openNew = function (which = 'group') {
            openFold($('new-folds').querySelector(`[data-fold="${which}"]`), true);
            Modal.open('discover-modal');
        };
        /** A link, as a code to scan and to copy. */
        Actions.showQr = function ({ title, url, words, copied = 'Link copied' }) {
            $('chat-qr-title').textContent = title;
            const pic = root.SealedChat.qr ? root.SealedChat.qr.picture(url, title) : null;
            $('chat-qr-picture').replaceChildren(...(pic ? [pic] : []));
            $('chat-qr-words').textContent = words;
            $('btn-chat-qr-copy').onclick = () => copyText(url, copied);
            Modal.open('chat-qr-modal');
        };
        Actions.showGroupQr = function (gid) {
            const inv = engine.getInviteInfo(gid), g = engine.getState().groups[gid];
            if (inv && g) Actions.showQr({ title: g.name, url: inv.url, words: inv.hasPassword ? 'Point a phone\'s camera at it to open the group. They also need the password.' : 'Point a phone\'s camera at it to join the group.', copied: 'Invite link copied' });
        };
        const dayOf = (ts) => new Date(ts).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
        const copyCode = (url) => copyText(url, 'Link with the code copied');
        /** Invite codes of a group: making one, and those that still work. */
        Actions.openCodes = function (gid) {
            S.codesFor = gid;
            $('code-new').classList.add('hidden'); $('code-form').classList.remove('hidden');
            $('code-once').checked = false;
            pickDays(7);
            paintCodes();
            Modal.open('code-modal');
        };
        function pickDays(n) { S.codeDays = n; $$('#code-days button').forEach(b => { const on = Number(b.dataset.days) === n; b.classList.toggle('active', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); }); }
        function paintCodes() {
            const list = engine.listInviteCodes(S.codesFor);
            $('code-live').classList.toggle('hidden', !list.length);
            $('code-list').replaceChildren(...list.map(c => el('div', { class: 'sc-item sc-flat', dataset: { code: c.code } }, [
                el('span', { class: 'sc-item-l' }, [el('b', { class: 'sc-code-s' }, [c.code]), el('small', {}, [`Until ${dayOf(c.exp)}${c.once ? ', for one person' : ''}`])]),
                el('button', { class: 'sc-word', type: 'button', onclick: () => copyCode(c.url) }, ['Copy']),
                el('button', { class: 'sc-word sc-word-d', type: 'button', onclick: async (e) => { e.currentTarget.disabled = true; await engine.revokeInviteCode(S.codesFor, c.code); toast('That code no longer works.', 'info', 2500); if ($('code-text').textContent === c.code) { $('code-new').classList.add('hidden'); $('code-form').classList.remove('hidden'); } paintCodes(); } }, ['End it'])
            ])));
        }
        async function makeCode() {
            const b = $('btn-code-make');
            b.disabled = true; b.textContent = 'Making it…';
            try {
                const c = await engine.createInviteCode(S.codesFor, { days: S.codeDays, once: $('code-once').checked });
                $('code-text').textContent = c.code;
                $('code-words').textContent = c.once ? `The first person to use it can join, until ${dayOf(c.exp)}.` : `Anyone with this code can join until ${dayOf(c.exp)}.`;
                $('btn-code-copy').onclick = () => copyCode(c.url);
                $('btn-code-qr').onclick = () => { const g = engine.getState().groups[S.codesFor]; Actions.showQr({ title: g ? g.name : c.code, url: c.url, words: $('code-words').textContent, copied: 'Link with the code copied' }); };
                $('code-new').classList.remove('hidden'); $('code-form').classList.add('hidden');
                paintCodes();
            } catch (e) { toast(e.message, 'error'); }
            b.disabled = false; b.textContent = 'Make a code';
        }
        /** A group with nobody in it yet: the ways to bring people in, where their first words will be. */
        function bringNote(conv, visible) {
            if (conv.isPublic || conv.listed || visible.some(m => !m.system) || (engine.groupMembers ? engine.groupMembers(conv.id).length : 1)) return null;
            return { key: 'bring', html: `<div class="sc-bring"><h3>Bring your people in</h3><p>Send them the link, or let them scan the code when you are together.</p><button class="sc-btn sc-btn-p sc-btn-wide" type="button" data-bring="people">Invite people</button><button class="sc-btn sc-btn-wide" type="button" data-bring="link">Copy the link</button><button class="sc-btn sc-btn-wide" type="button" data-bring="qr">Show QR code</button></div>` };
        }
        function bring(how) {
            const g = engine.getState().activeGroup;
            if (!g) return;
            if (how === 'people') return Actions.openInvitePicker(g.id);
            if (how === 'qr') return Actions.showGroupQr(g.id);
            const inv = engine.getInviteInfo(g.id);
            if (inv) copyText(inv.url, inv.hasPassword ? 'Invite copied. They will also need the password.' : 'Invite link copied');
        }
        /** Someone's own link was opened: write to them? */
        Actions.meetPerson = async function (who) {
            host.clearHash();
            if (await kit.confirm({ title: `Write to ${who.name}?`, text: `Your first message waits until they accept it. ${tagOf(who.pk)}`, ok: 'Write', cancel: 'Not now', danger: false })) Actions.startDm(who.pk, who.name);
        };
        const linkUi = ({ title = 'Move to a new phone', url = null, words, hint = '', yes = null, no = 'Close', calm = false }) => {
            $('link-title').textContent = title;
            const pic = url && root.SealedChat.qr ? root.SealedChat.qr.picture(url, 'Code to scan with your new phone') : null;
            $('link-picture').replaceChildren(...(pic ? [pic] : [])); $('link-picture').classList.toggle('hidden', !pic);
            $('link-words').textContent = words; $('link-hint').textContent = hint;
            const y = $('btn-link-yes'), n = $('btn-link-no');
            y.classList.toggle('hidden', !yes); y.classList.toggle('sc-btn-p', !calm); y.disabled = false; if (yes) { y.textContent = yes[0]; y.onclick = yes[1]; }
            n.textContent = no; n.onclick = () => { Modal.close('link-modal'); Actions.dismissed('link-modal'); };
        };
        /** On the device that has the chats: a code for the new one. */
        Actions.moveChats = async function () {
            linkUi({ words: 'Getting a code ready…', no: 'Cancel' });
            Modal.open('link-modal');
            try {
                const o = await engine.linkOffer();
                if ($('link-modal').classList.contains('hidden')) return o.cancel();
                S.offer = o;
                linkUi({ url: o.url, words: 'Scan this with the camera of your new phone.', hint: 'It works for ten minutes, once. It brings your name, your groups and the people you talk with; the messages follow by themselves. Keep it to yourself: whoever scans it has your chats.', yes: ['Copy it as a link', () => copyText(o.url, 'Copied. Open it on your other device within ten minutes.')], no: 'Cancel', calm: true });
                const taken = await o.taken;
                if (S.offer !== o) return;
                S.offer = null;
                if (taken) linkUi({ words: 'Done. Your chats are on your other device too.', hint: 'You can use both. Groups you join on one show up on the other.' });
                else if (!$('link-modal').classList.contains('hidden')) linkUi({ words: 'That code has ended.', yes: ['Show a new one', () => Actions.moveChats()] });
            } catch (e) { linkUi({ words: e.message, yes: ['Try again', () => Actions.moveChats()] }); }
        };
        /** On the new device: the link was opened, or the code scanned. Nothing is touched before "Use them here". */
        Actions.openLinked = async function (inv) {
            host.clearHash(); host.reveal(); host.open();
            linkUi({ title: 'Your chats', words: 'Looking for your chats…', no: 'Not now' });
            Modal.open('link-modal');
            try {
                await host.boot();
                const d = await engine.linkPeek(inv);
                if (d.same) return linkUi({ title: 'Your chats', words: `These are ${d.name}'s chats, and they are on this device already.` });
                const some = d.groups.slice(0, 3), list = d.groups.length > 3 ? `${some.join(', ')} and others` : namesList(some);
                linkUi({ title: 'Your chats', words: `${d.name}'s chats${list ? `, with ${list}` : ''}.`, hint: d.mine ? 'This device has chats of its own. Its groups stay. Its name and its private conversations are replaced, and cannot be brought back.' : 'You write as this name here from now on.',
                    yes: ['Use them here', async () => {
                        $('btn-link-yes').disabled = true; $('btn-link-yes').textContent = 'One moment…';
                        const r = await engine.linkApply();
                        if (!r.ok) return linkUi({ title: 'Your chats', words: 'That did not work. Nothing was changed.', hint: r.error || '' });
                        root.location.reload();
                    }], no: 'Not now' });
            } catch (e) { linkUi({ title: 'Your chats', words: e.message }); }
        };
        /**
         * v4.4: a backup, as a file: saved under a password or without one, and put back. (Here for pages that have no place of
         * their own for it. "Move to a new phone" is the quicker way while the old one is at hand; this is for when it is not.)
         */
        let backing = null;                                       // { file: the text of a backup that wants its password }, or {} while one is saved
        const backupError = (t) => { $('sc-backup-error').textContent = t; };
        function backupSheet(saving) {
            $('sc-backup-title').textContent = saving ? 'Save a backup' : 'Restore a backup';
            $('sc-backup-words').textContent = saving ? 'Whoever has the file can read your chats and write as you, so give it a password. Nobody can bring back a forgotten one.' : 'This backup has a password.';
            for (const id of ['sc-backup-pw', 'sc-backup-pw2']) $(id).value = '';
            $('sc-backup-pw').placeholder = saving ? 'Password, 8 letters or more' : 'Password';
            $('sc-backup-pw').autocomplete = saving ? 'new-password' : 'current-password';
            $('sc-backup-pw2').classList.toggle('hidden', !saving);
            $('btn-sc-backup-ok').textContent = saving ? 'Save it' : 'Open it';
            $('btn-sc-backup-no').textContent = saving ? 'No password' : 'Cancel';
            backupError('');
            Modal.open('sc-backup-modal');
        }
        Actions.saveBackup = function () { backing = {}; backupSheet(true); };
        async function saveFile(password) {
            const text = await engine.saveBackup(password), a = el('a', { download: `${options.saveAs}-${new Date().toISOString().slice(0, 10)}.json` });
            a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 60000);
            Modal.close('sc-backup-modal'); backing = null;
            toast(password ? 'Backup saved.' : 'Backup saved. It has no password: keep it to yourself.', 'success', 4000);
        }
        /** The text of a backup's file: put back at once, or once its password is known; the page then starts again from it. */
        Actions.restoreBackup = async function (text, password = null) {
            const r = await engine.restoreBackup(text, password);
            if (r.ok) { Modal.close('sc-backup-modal'); toast('Your chats are back. One moment…', 'success', 2000); setTimeout(() => root.location.reload(), 700); return true; }
            if (r.wrong) backupError('That password does not open it.');
            else if (r.locked) { backing = { file: text }; backupSheet(false); }
            else toast(`That file could not be used: ${r.error}.`, 'error', 5000);
            return false;
        };
        async function backupGo() {
            const pw = $('sc-backup-pw').value, b = $('btn-sc-backup-ok');
            if (!backing) return;
            if (!backing.file) {
                if (pw.length < 8) return backupError('At least 8 letters, please.');
                if (pw !== $('sc-backup-pw2').value) return backupError('The two are not the same.');
            } else if (!pw) return backupError('Type its password.');
            b.disabled = true; backupError('');
            try { if (backing.file) await Actions.restoreBackup(backing.file, pw); else await saveFile(pw); }
            catch (e) { backupError(e.message || 'That did not work.'); }
            b.disabled = false;
        }
        function bindBackup() {
            for (const id of ['btn-set-save', 'btn-set-restore']) $(id).classList.toggle('hidden', !options.saveAs);
            $('btn-set-save').onclick = () => { Modal.close('chat-settings-modal'); Actions.saveBackup(); };
            $('btn-set-restore').onclick = () => $('set-restore-file').click();
            $('set-restore-file').addEventListener('change', async (e) => {
                const f = e.target.files && e.target.files[0];
                e.target.value = '';
                if (!f) return;
                if (f.size > 20000000) return toast('That file is too large to be a backup.', 'error', 4000);
                const text = await f.text();
                Modal.close('chat-settings-modal');
                if (await kit.confirm({ title: 'Use this backup here?', text: 'Your name and private conversations on this device are replaced by the ones in it. Its groups are added to yours.', ok: 'Use it', cancel: 'Not now', danger: false })) Actions.restoreBackup(text);
            });
            $('btn-sc-backup-close').onclick = () => { backing = null; Modal.close('sc-backup-modal'); };
            $('btn-sc-backup-no').onclick = () => { if (backing && !backing.file) saveFile(null).catch(e => backupError(e.message)); else { backing = null; Modal.close('sc-backup-modal'); } };
            $('btn-sc-backup-ok').onclick = backupGo;
            for (const id of ['sc-backup-pw', 'sc-backup-pw2']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); backupGo(); } });
        }
        /** The chat's own settings, as they are now. */
        function paintSettings() {
            const can = 'Notification' in root, on = can && root.Notification.permission === 'granted' && !!settings.get('notifyDesktop'), filter = settings.get('remoteModeration');
            $('set-notify-row').classList.toggle('hidden', !can);
            $('set-notify').setAttribute('aria-checked', on ? 'true' : 'false');
            $('set-filter-row').classList.toggle('hidden', filter === null);
            $('set-filter').setAttribute('aria-checked', filter !== false ? 'true' : 'false');
            const up = host.booted(), rows = (box, list, none, make) => box.replaceChildren(...(list.length ? list.map(make) : [el('p', { class: 'sc-hint' }, [none])]));
            rows($('fold-blocked'), up ? engine.Mutes.list() : [], 'Nobody is blocked.', p => el('div', { class: 'sc-item sc-flat' }, [fromHtml(kit.avatar(p.pubkey, p.name, 'sc-av-s')), el('span', { class: 'sc-item-l sc-clip' }, [p.name, ' ', el('span', { class: 'pk-tag' }, [tagOf(p.pubkey)])]), el('button', { class: 'sc-word', type: 'button', onclick: () => { engine.Mutes.toggle(p.pubkey, p.name); paintSettings(); } }, ['Unblock'])]));
            rows($('fold-hidden'), up && engine.getHiddenListings ? engine.getHiddenListings() : [], 'No groups are hidden.', g => el('div', { class: 'sc-item sc-flat' }, [el('span', { class: 'sc-item-l sc-clip' }, [g.name || 'A public group']), el('button', { class: 'sc-word', type: 'button', onclick: () => { engine.unhideListing(g.gid); paintSettings(); } }, ['Show again'])]));
        }
        async function flipNotify() {
            if ($('set-notify').getAttribute('aria-checked') === 'true') settings.set('notifyDesktop', false);
            else {
                const p = root.Notification.permission === 'granted' ? 'granted' : await root.Notification.requestPermission();
                if (p !== 'granted') toast('Your browser does not allow notifications for this page. You can change that in its own settings.', 'error', 5000);
                else settings.set('notifyDesktop', true);
            }
            paintSettings();
        }
        function bindMeeting() {
            for (const box of [$('new-folds'), ...$$('#chat-settings-modal .sc-group')]) box.addEventListener('click', (e) => { const b = e.target.closest('.sc-fold'); if (b) openFold(b, undefined, true); });
            $('btn-chat-qr-close').onclick = () => Modal.close('chat-qr-modal');
            $('btn-code-close').onclick = () => Modal.close('code-modal');
            $('code-days').addEventListener('click', (e) => { const b = e.target.closest('button[data-days]'); if (b) pickDays(Number(b.dataset.days)); });
            $('btn-code-make').onclick = makeCode;
            $('btn-link-close').onclick = () => { Modal.close('link-modal'); Actions.dismissed('link-modal'); };
            $('btn-set-move').onclick = () => { Modal.close('chat-settings-modal'); Actions.moveChats(); };
            $('btn-set-link').onclick = () => { Modal.close('chat-settings-modal'); Actions.showQr({ title: 'Your link', url: engine.getMyLink(), words: 'Whoever opens it can write to you. Their first message waits in Pending, and you can block anyone.' }); };
            $('set-notify').onclick = flipNotify;
            $('set-filter').onclick = () => { settings.set('remoteModeration', settings.get('remoteModeration') === false); paintSettings(); };
            const byName = () => {
                try { const { groupId } = engine.openRoom({ words: $('room-name-input').value }); $('room-name-input').value = ''; Modal.close('discover-modal'); Actions.openConversation('group', groupId); }
                catch (e) { toast(e.message, 'error', 3000); }
            };
            $('btn-open-room').onclick = byName;
            const enter = (id, go) => $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); go(); } });
            enter('room-name-input', byName);
            enter('join-link-input', () => $('btn-join-link').click());
            enter('group-name-input', () => $('btn-create-group').click());
        }

        /* ================= Bindings =================
         * They stood in the app's bind(), which runs once at the page's start. The chat's markup is not there then any
         * more: these are hung by mount(), once it is. */
        function bind() {
            // Chat filter chips (muted chip starts hidden, like before)
            chips($('chat-filters'), labels.filters, {
                attr: 'cf', active: 'all',
                onPick: id => { S.chatFilter = id; if (host.booted()) Render.conversations(engine.getState()); },
                extra: (btn, it) => { if (it.dynamic) btn.classList.add('hidden'); }
            });

            // ---- Chats — list ----
            $('btn-discover').onclick = () => Actions.openNew();
            // v4.4: search in every conversation
            let findSoon = null;
            $('btn-chat-find').onclick = () => (S.finding === null ? Actions.openFind() : Actions.closeFind());
            $('btn-chat-find-x').onclick = () => Actions.closeFind();
            $('chat-find-input').addEventListener('input', () => { clearTimeout(findSoon); findSoon = setTimeout(() => { if (S.finding !== null) { S.finding = $('chat-find-input').value.trim(); redraw(); } }, 120); });
            $('chat-find-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && kit.touch()) e.target.blur(); });
            // v4.0: the chat's own settings (your name, the size of the words), and the first-visit line
            $('btn-chat-settings').onclick = () => Actions.openChatSettings();
            $('btn-chat-settings-close').onclick = () => Modal.close('chat-settings-modal');
            const nameFromSheet = () => saveName($('chat-name-input').value, $('chat-name-error'));
            $('btn-chat-name-save').onclick = nameFromSheet;
            $('chat-name-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); nameFromSheet(); } });
            $('chat-text-size').addEventListener('click', (e) => {
                const b = e.target.closest('button[data-size]');
                if (!b) return;
                setTextSize(b.dataset.size);
                settings.set('chatText', b.dataset.size);       // (the host keeps it, and may have more to do with it)
                paintTextSize();
            });
            const nameFromLine = () => { if (saveName($('chat-hello-input').value, $('chat-hello-error'))) Actions.cancelName(); };
            $('btn-hello-change').onclick = () => Actions.changeName();
            $('btn-hello-save').onclick = nameFromLine;
            $('btn-hello-cancel').onclick = () => Actions.cancelName();
            $('chat-hello-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); nameFromLine(); } });
            delegate($('conversation-list'), [
                // v4.0: Pending, as a row at the top of the list: the same list its chip shows
                ['[data-open-pending]', () => { S.chatFilter = 'pending'; markFilter(); Render.conversations(engine.getState()); }],
                ['.sc-hit', (li) => Actions.openFound(li.dataset.kind, li.dataset.id, li.dataset.mid)],   // v4.4
                // v3.46: Pending's buttons
                ['[data-invite-join]', async (b, e) => {
                    e.stopPropagation();
                    try {
                        const r = await engine.acceptGroupInvite(b.dataset.inviteJoin);
                        if (r && r.groupId) { S.chatFilter = 'all'; Actions.openConversation('group', r.groupId); }
                    } catch (err) { toast(err.message, 'error', 3500); }
                }],
                ['[data-invite-no]', (b, e) => { e.stopPropagation(); Actions.declineInvite(b.dataset.inviteNo); }],
                ['[data-req-yes]', (b, e) => { e.stopPropagation(); engine.acceptRequest(b.dataset.reqYes); toast('Accepted. It is in your conversations now.', 'success', 2500); }],
                ['[data-req-no]', (b, e) => { e.stopPropagation(); Actions.deleteRequest(b.dataset.reqNo); }],
                ['[data-block]', (b, e) => { e.stopPropagation(); Actions.block(b.dataset.block, b.dataset.name); }],
                ['.conv-item[data-invite]', () => { /* an invite card: its buttons do the work */ }],
                ['.conv-item', (row) => Actions.openConversation(row.dataset.kind, row.dataset.id)]
            ]);

            // ---- Chats — conversation ----
            $('btn-back').onclick = Actions.backToList;
            // v4.0: the conversation's options open from its name (the whole of the bar's middle is that button) as from the dots
            const convMenu = (from) => (e) => {
                e.stopPropagation();
                const s = engine.getState();
                const dm = s.viewMode === 'dm', conv = dm ? s.activeDmThread : s.activeGroup, id = dm ? s.activeDmRecipient : conv && conv.id, name = (conv && conv.name) || 'Conversation';
                // (its head says what it is, in the words under the name: v4.2)
                const face = dm ? kit.avatar(id, name) : kit.avatar(id, name, conv && conv.isPublic ? { square: true, glyph: conv.emoji || '💬' } : { square: true });
                const head = conv ? el('div', { class: 'sc-id' }, [fromHtml(face), el('div', { class: 'sc-id-main' }, [el('b', { class: 'sc-clip' }, [name, dm ? el('span', { class: 'pk-tag' }, [tagOf(id)]) : null]), el('small', {}, [$('chat-status-text').textContent])])]) : null;
                Popover.open(from, Menus.conversation(), name, { ...(head ? { head } : {}), width: 320 });
            };
            $('btn-chat-menu').onclick = convMenu($('btn-chat-menu'));
            $('chat-title').onclick = convMenu($('chat-title'));
            // v4.0: Send leaves the keyboard in the message box. On a phone it is the only way to send (Enter is a new line
            // there), and each tap on it put the on-screen keyboard away: one more tap before every next message. The press
            // takes nothing from the box when the box has it; with a keyboard under the hands the box is ready again anyway.
            $('btn-send').addEventListener('mousedown', (e) => { if (document.activeElement === $('chat-input')) e.preventDefault(); });
            $('btn-send').onclick = () => {
                const field = $('chat-input'), had = document.activeElement === field;
                Actions.sendCurrent();
                if ((had || !kit.touch()) && document.activeElement !== field) field.focus({ preventScroll: true });
            };
            /* v4.0: Enter. With a keyboard under the hands it sends, and Shift+Enter makes a new line. On a touch device
             * it makes a new line (there is no Shift to hold: a second line could not be typed at all) and the Send
             * button sends; Ctrl or Cmd with Enter sends anywhere. Never while an input method is still putting a word
             * together: the Enter that picks a Japanese, Chinese or Korean word sent the half-written message. And with
             * an empty box, Up brings back the last thing you said, to change it. */
            const box = $('chat-input');
            box.setAttribute('enterkeyhint', kit.touch() ? 'enter' : 'send');
            box.onkeydown = (e) => {
                if (e.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter' && !e.shiftKey && (e.ctrlKey || e.metaKey || !kit.touch())) { e.preventDefault(); Actions.sendCurrent(); return; }
                if (e.key === 'ArrowUp' && !box.value && !S.editing && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                    const m = lastOfMine();
                    if (m) { e.preventDefault(); Actions.startEdit(m.m, m.kind, m.id); }
                }
            };
            box.oninput = () => {
                boxChanged();
                if (engine.setDraft && S.boxFor && !S.editing) draftSet(S.boxFor, box.value);   // (seam: an engine that keeps drafts hears every change)
            };
            $('btn-reply-cancel').onclick = Actions.clearReply;
            // v4.0: "+": what else can be sent from here. Each of them puts the row of choices away again.
            $('btn-chat-plus').onclick = () => setTray(!trayOpen());
            $('btn-chat-poll').onclick = () => { setTray(false); const c = openConv(); if (c) Actions.openPoll(c.kind, c.id); };
            extras.forEach((x, i) => {
                const pic = kit.icon(typeof x.icon === 'string' ? x.icon : '') || kit.icon('plus');
                $('chat-tray').appendChild(el('button', { type: 'button', class: 'hidden', dataset: { extra: String(i) }, html: pic, onclick: () => { setTray(false); const c = openConv(); if (c) x.onPick(c); } }, [el('span', {}, [x.label])]));
            });
            $('btn-staged-x').onclick = () => { if (S.boxFor && S.staged.delete(S.boxFor)) redraw(); };
            // the message box grew or shrank (a second line, what "+" offers, a reply, a photo that waits), or the window did: a
            // thread that stood at its newest message still does
            if (typeof ResizeObserver === 'function') {
                threadSize = new ResizeObserver(() => { if (S.chatOpen && S.chatAtBottom !== false) threadTo($('chat-messages').scrollHeight); });
                threadSize.observe($('chat-messages'));
            }
            // v4.0: a notice of the chat's own (Undo) stands over the foot of the thread for a few seconds: the thread makes
            // room for it meanwhile, and a thread that stood at its newest message still does (the notice lay on that message)
            if (typeof MutationObserver === 'function') {
                let foot = '';
                noticeWatch = new MutationObserver(() => {
                    const on = !!$('chat-toasts').querySelector('.sc-toast'), box = $('chat-messages').parentNode, stack = on ? $('chat-toasts').querySelector('.sc-toasts') : null;
                    // (room for as many as stand there: two unsent one after the other, and the older notice lay on the
                    // newest message, its Undo right where that message is tapped)
                    const need = stack ? `${stack.offsetHeight + 22}px` : '';
                    if (box.classList.contains('sc-has-toast') === on && need === foot) return;
                    foot = need;
                    if (need) box.style.setProperty('--sc-foot', need); else box.style.removeProperty('--sc-foot');
                    box.classList.toggle('sc-has-toast', on);
                    if (S.chatOpen && S.chatAtBottom !== false) threadTo($('chat-messages').scrollHeight);
                });
                noticeWatch.observe($('chat-toasts'), { childList: true, subtree: true });
            }
            // the conversation stands in what the keyboard leaves of the screen (fitKeyboard)
            if (vv) { vv.addEventListener('resize', fitKeyboard); vv.addEventListener('scroll', fitKeyboard); }
            $('chats-convo-mode').addEventListener('focusin', () => setTimeout(fitKeyboard, 0));
            $('chats-convo-mode').addEventListener('focusout', () => setTimeout(fitKeyboard, 120));
            // v3.48: stickers, polls, pins, search
            $('btn-chat-sticker').onclick = () => { setTray(false); if (stickers()) Actions.openStickers(); };
            $('btn-poll-close').onclick = () => Modal.close('poll-modal');
            $('btn-poll-add').onclick = () => { Actions.pollAdd(); Actions.pollCheck(); };
            $('poll-modal').addEventListener('input', () => Actions.pollCheck());
            $('btn-poll-send').onclick = () => Actions.sendPoll();
            $('btn-pin-jump').onclick = () => { const mid = $('chat-pin-bar').dataset.mid; if (mid) Actions.scrollToMsg(mid); };
            $('btn-pin-x').onclick = () => { const st = engine.getState(); engine.unpin(st.viewMode === 'dm' ? 'dm' : 'group', st.viewMode === 'dm' ? st.activeDmRecipient : st.activeGroup?.id); };
            $('chat-search-input').addEventListener('input', () => Actions.searchRun());
            // (Escape is not handled here: there is one rule for it, handleEscape, and the search is one of its steps)
            $('chat-search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); Actions.searchStep(e.shiftKey ? 1 : -1); } });
            $('btn-search-prev').onclick = () => Actions.searchStep(-1);
            $('btn-search-next').onclick = () => Actions.searchStep(1);
            $('btn-search-close').onclick = () => Actions.closeSearch();
            $('chat-reply-chips').addEventListener('click', (e) => { const b = e.target.closest('[data-unreply]'); if (b) Actions.unReply(b.dataset.unreply); });   // v3.47
            // v3.46: a conversation waiting in Pending
            const reqPk = () => engine.getState().activeDmRecipient;
            $('btn-req-accept').onclick = () => { const pk = reqPk(); if (pk) engine.acceptRequest(pk); Actions.focusChatInput(true); };
            $('btn-closed-delete').onclick = async () => {             // v3.47
                const g = engine.getState().activeGroup;
                if (g && await kit.confirm({ title: `Delete ${g.name}?`, text: 'It is taken off this device. Nothing is sent to anyone.', ok: 'Delete this chat', cancel: 'Keep' })) { engine.leaveGroup(g.id); Actions.backToList(); }
            };
            $('btn-req-delete').onclick = () => { const pk = reqPk(); if (pk) Actions.deleteRequest(pk); };   // v4.0: at once, with Undo
            $('btn-req-block').onclick = () => {
                const st = engine.getState(), pk = st.activeDmRecipient;
                Actions.block(pk, st.activeDmThread?.name, () => Actions.backToList());
            };
            // v3.46: the invite picker
            $('btn-invite-pick-close').onclick = () => Modal.close('invite-pick-modal');
            $('invite-pick-search').oninput = () => Render.invitePicker();
            $('invite-pick-list').addEventListener('change', (e) => {
                const box = e.target.closest('input[type=checkbox]');
                if (!box) return;
                const most = invitePick.mode === 'remove' ? 20 : 25;
                if (box.checked && invitePick.chosen.size >= most) { box.checked = false; toast(`Up to ${most} at a time.`, 'info', 2500); return; }
                if (box.checked) invitePick.chosen.add(box.dataset.pk); else invitePick.chosen.delete(box.dataset.pk);
                Render.invitePicker();
            });
            $('btn-invite-send').onclick = async () => {
                const btn = $('btn-invite-send');
                if (invitePick.mode === 'remove') {                  // v3.47
                    const chosen = [...invitePick.chosen];
                    const names = invitePick.all.filter(x => invitePick.chosen.has(x.pk)).map(x => x.name);
                    const list = names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
                    if (!await kit.confirm({ title: `Remove ${list}?`, text: `${list} will keep what was said before but see nothing new. Old invite links stop working.`, ok: 'Remove', cancel: 'Cancel' })) return;
                    btn.disabled = true; btn.textContent = 'Removing…';
                    try {
                        const r = await engine.removeMembers(invitePick.gid, chosen);
                        Modal.close('invite-pick-modal');
                        if (r) toast(`Removed. ${r.moved ? `${r.moved} ${r.moved === 1 ? 'person moves' : 'people move'} to the new key with you.` : 'Nobody else was in it.'}`, 'success', 4000);
                    } catch (e) { toast(e.message, 'error', 4000); Render.invitePicker(); }
                    return;
                }
                btn.disabled = true; btn.textContent = 'Sending…';
                const n = await engine.sendInvites(invitePick.gid, [...invitePick.chosen]);
                Modal.close('invite-pick-modal');
                toast(n ? `Invite${n === 1 ? '' : 's'} sent (${n}). They wait in Pending until each person says yes.` : 'The invites did not reach the relays. Try again.', n ? 'success' : 'error', 4000);
            };
            // v3.46: New: private or public, and the public groups list
            $$('#group-vis button').forEach(b => { b.onclick = () => Actions.setGroupVis(b.dataset.gvis); });
            Actions.setGroupVis('private');
            delegate($('discover-public'), [
                ['[data-list-join]', async (b) => {
                    const l = (S.listings || []).find(x => x.secret === b.dataset.listJoin);
                    try {
                        const { groupId } = engine.joinListed(l);
                        Modal.close('discover-modal');
                        S.chatOpen = true;
                        host.open();
                        Actions.openConversation('group', groupId);
                    } catch (err) { toast(err.message, 'error', 3500); }
                }],
                ['[data-list-hide]', (b) => { engine.hideListing(b.dataset.listHide, b.dataset.name); b.closest('.public-group-card')?.remove(); }]
            ]);
            // v3.45: a photo in a DM, from the button or a paste. v4.0: shrunk on the device first by the chat's own kit
            // (kit.shrink: it was the skating app's feedback sheet that did it). And it is not sent the moment it is picked
            // any more: it waits above the box, to be looked at, taken away again, or sent with Send. A screenshot on the
            // clipboard and one stray Ctrl+V posted the picture, and Unsend cannot take back what someone has seen.
            const photoTarget = () => {
                const st = engine.getState();
                if (st.viewMode === 'dm') return st.activeDmRecipient && !st.activeIsRequest ? { kind: 'dm', id: st.activeDmRecipient } : null;
                return st.activeGroup && !st.activeGroup.isPublic && !st.activeGroup.closed ? { kind: 'group', id: st.activeGroup.id } : null;   // v3.46: custom groups, not the default rooms
            };
            const stagePhoto = async (file) => {
                const t = photoTarget();
                if (!file || !t) return;
                if (!/^image\//.test(file.type)) { toast('Photos only. For a video, paste a link.', 'info', 3000); return; }
                let dataUrl;
                try { dataUrl = await kit.shrink(file); } catch (e) { toast(e.message, 'error', 4000); return; }
                S.staged.set(keyOf(t.kind, t.id), dataUrl);      // (it belongs to the conversation it was picked in, as the words in the box do)
                redraw();
            };
            $('btn-chat-photo').onclick = () => { setTray(false); $('chat-photo-file').click(); };
            $('chat-photo-file').onchange = (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; stagePhoto(f); };
            $('chat-input').addEventListener('paste', (e) => {
                if (!photoTarget()) return;
                const item = [...(e.clipboardData?.items || [])].find(i => i.kind === 'file' && /^image\//.test(i.type));
                if (item) { e.preventDefault(); stagePhoto(item.getAsFile()); }
            });
            // v3.45: who reacted. A pointer that hovers gets a card above the chip; a finger holding a chip gets it too
            // (a quick tap still adds or takes back your reaction)
            const showTip = (chip) => ReactTip.show(chip);
            const hideTip = () => ReactTip.hide();
            const msgsEl = $('chat-messages');
            // v3.48: a sticker whose picture cannot be had (offline, never fetched) shows the words it came with
            msgsEl.addEventListener('error', (e) => {
                const im = e.target;
                if (!(im instanceof HTMLImageElement) || !im.classList.contains('sticker')) return;
                const words = document.createElement('span');
                words.className = 'sticker-words';
                words.textContent = im.dataset.words || im.alt;
                im.closest('.chat-msg')?.classList.remove('sticker-msg');
                im.replaceWith(words);
            }, true);
            msgsEl.addEventListener('mouseover', (e) => { const chip = e.target.closest('.react-chip'); if (chip && matchMedia('(hover: hover)').matches) showTip(chip); });
            msgsEl.addEventListener('mouseout', (e) => { if (e.target.closest('.react-chip') && !e.relatedTarget?.closest?.('.react-chip')) hideTip(); });
            msgsEl.addEventListener('scroll', hideTip, { passive: true });
            let holdTimer = null;
            msgsEl.addEventListener('touchstart', (e) => {
                S.heldChip = null;                       // a hold only swallows the tap that ends it
                const chip = e.target.closest('.react-chip');
                if (!chip) return;
                clearTimeout(holdTimer);
                holdTimer = setTimeout(() => { S.heldChip = chip; showTip(chip); setTimeout(hideTip, 2600); }, 450);
            }, { passive: true });
            const letGo = () => clearTimeout(holdTimer);
            msgsEl.addEventListener('touchend', letGo, { passive: true });
            msgsEl.addEventListener('touchmove', letGo, { passive: true });
            $('jump-pill').onclick = () => {
                threadTo($('chat-messages').scrollHeight);
                S.jumpBase = S.lastVisibleCount;
                S.chatAtBottom = true;
                paintJump();
            };
            $('chat-messages').addEventListener('scroll', () => {
                const msgs = $('chat-messages');
                S.chatAtBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 4;   // v3.49.1
                if (S.chatAtBottom) S.jumpBase = S.lastVisibleCount;
                paintJump();                     // v4.0: more than a screen up, the way back down is offered
            }, { passive: true });
            delegate($('chat-messages'), [
                ['a', () => { /* links behave like links */ }],
                ['[data-bring]', (b, e) => { e.stopPropagation(); bring(b.dataset.bring); }],   // v4.2
                // v3.48: a vote on a poll, "I'm going" on a shared session (before the message's own menu)
                ['[data-vote]', (b, e) => {
                    e.stopPropagation();
                    const st = engine.getState(), node = b.closest('.chat-msg'), mid = node?.dataset.mid;
                    const kind = st.viewMode === 'dm' ? 'dm' : 'group', convId = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
                    const m = findMessage(st, mid);
                    if (!m || m.type !== 'poll' || b.disabled) return;
                    const i = Number(b.dataset.vote), mine = new Set(m.votes?.[st.myPublicKey]?.picks || []);
                    const picks = m.data.multi ? (mine.has(i) ? [...mine].filter(x => x !== i) : [...mine, i]) : (mine.has(i) ? [] : [i]);
                    engine.vote(kind, convId, mid, picks);
                }],
                ['[data-going-time]', (b, e) => { e.stopPropagation(); Actions.pickGoing(b); }],   // v3.50: the optional time
                ['[data-going]', (b, e) => {
                    e.stopPropagation();
                    if (b.disabled) return;
                    const st = engine.getState(), mid = b.closest('.chat-msg')?.dataset.mid;
                    const kind = st.viewMode === 'dm' ? 'dm' : 'group', convId = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
                    engine.setGoing(kind, convId, mid, b.dataset.going === '1');   // one tap, never a forced choice
                }],
                ['[data-load-earlier]', async (b, e) => {
                    e.stopPropagation();
                    const st = engine.getState();
                    const kind = st.viewMode === 'dm' ? 'dm' : 'group';
                    const id = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
                    const msgs = $('chat-messages');
                    const h = msgs.scrollHeight, top = msgs.scrollTop;
                    S.paging = true;       // (v4.0: nor are they news to a screen reader: drawn once before this is over, see hear)
                    let added = 0;
                    try {
                        added = await engine.loadOlder(kind, id);
                        S.jumpBase += added;   // older history is not "new messages"
                        redraw();
                    } finally { S.paging = false; }
                    requestAnimationFrame(() => requestAnimationFrame(() => { msgs.scrollTop = top + (msgs.scrollHeight - h); }));
                    // (v4.0, transport: only when the history has really ended. When it could not be asked, or more may lie
                    // further back, the engine keeps the button and says so itself)
                    if (!added && (kind === 'dm' ? st.dmThreads[id] : st.activeGroup)?.historyDone) toast('That is all the history the relays still hold.', 'info', 2500);
                }],
                ['[data-gcard]', (b, e) => {                       // v3.53: the card of a group
                    e.stopPropagation();
                    const st = engine.getState(), row = b.closest('.chat-msg'), m = row && findMessage(st, row.dataset.local || row.dataset.mid);
                    const link = m && engine.groupLinks(m.text)[Number(b.dataset.gcard)];
                    if (link) Actions.openGroupCard(link.inv);
                }],
                ['[data-react]', (chip, e) => {
                    e.stopPropagation();
                    if (S.heldChip === chip) { S.heldChip = null; return; }   // v3.45: it was held to see who reacted
                    const st = engine.getState();
                    const kind = st.viewMode === 'dm' ? 'dm' : 'group';
                    const id = kind === 'dm' ? st.activeDmRecipient : st.activeGroup?.id;
                    const mid = chip.closest('.chat-msg')?.dataset.mid;
                    if ((kind === 'dm' && st.activeIsRequest) || (kind === 'group' && st.activeGroup?.closed)) return;   // v3.51
                    if (mid) engine.react(kind, id, mid, chip.dataset.react);
                }],
                ...Object.values(hostCards).flatMap(c => c.links || []),   // v4.0: taps inside a card of the host's (open the session, read the guide)
                ['.reply-ref[data-ref]', (n) => Actions.scrollToMsg(n.dataset.ref)],
                ['.sender[data-pk]', (n, e) => { e.stopPropagation(); Popover.open(n, Menus.user(n.dataset.pk, n.dataset.name, !!faceOf(engine.getState().activeGroup)), n.dataset.name || ANON); }],
                // v4.0: a message that did not go out says so under itself, with what can be done about it (it was a small
                // "retry" inside the time, and the way to it was the message's menu)
                ['[data-retry]', (b, e) => { e.stopPropagation(); const c = openConv(), local = b.closest('.chat-msg')?.dataset.local; if (c && local) engine.retryMessage(c.kind, c.id, local); }],
                ['[data-discard]', (b, e) => { e.stopPropagation(); const c = openConv(), local = b.closest('.chat-msg')?.dataset.local; if (c && local) Actions.discardMessage(c.kind, c.id, local); }],   // (v4.0: with Undo)
                ['[data-unfold]', (b, e) => { e.stopPropagation(); S.unfolded.add(b.dataset.unfold); redraw(); }],   // (seam: a flood, opened to read)
                // v4.0: a tap on a photo opens it large (not the tap that ends a hold on it: the hold opened its menu)
                ['img.msg-img', (img, e) => {
                    e.stopPropagation();
                    if (S.heldPhoto === img) { S.heldPhoto = null; return; }
                    const row = img.closest('.chat-msg'), m = row && findMessage(engine.getState(), row.dataset.local || row.dataset.mid);
                    if (m) Actions.viewPhoto(m);
                }],
                // ... so the line under a message (its time, and how it fared) opens its menu too: for a photo, that is the way in by tap
                ['.chat-msg > .msg-time', (line, e) => { if (messageMenu(line.closest('.chat-msg'))) e.stopPropagation(); }],
                // v3.49.1: a message's menu opens from the message itself; the empty row beside it is just space
                ['.chat-msg .bubble', (bubble, e) => {
                    // (v4.0: not at the end of a drag that marked some of its words: they are being copied, not tapped)
                    // (a second quick tap of a finger marks a word by itself: that is no drag)
                    const sel = root.getSelection && !(e.detail > 1 && kit.touch()) ? root.getSelection() : null;
                    if (sel && !sel.isCollapsed && sel.anchorNode && bubble.contains(sel.anchorNode)) return;
                    if (messageMenu(bubble.closest('.chat-msg'))) e.stopPropagation();
                }]
            ], { own: '.chat-msg .bubble' });

            /* v4.0: a finger on a message. Drawn to the right, the message is answered: the reply bar takes it, as "Reply"
             * in its menu does (56 px is far enough; less, and nothing happens). Held still on a photo for half a
             * second, it opens the photo's menu (a tap on a photo opens the photo). Both are read from a finger's own
             * pointer events, never a mouse's. The thread still scrolls up and down under the same finger (touch-action:
             * pan-y in chat.css): the browser takes the gesture away the moment it is a scroll, and nothing is done.
             * For people who asked for less motion the message does not slide: only the arrow shows, once far enough. */
            const SWIPE = 56, hint = $('chat-swipe');
            const tick = () => (root.performance && root.performance.now ? root.performance.now() : Date.now());   // (a clock that only runs forward)
            let finger = null;             // { id, row, x, y, dx, swipe, m, hold }
            const answerable = (row) => {
                const st = engine.getState(), m = row && findMessage(st, row.dataset.local || row.dataset.mid);
                if (!m || m.system || m.localId || m.deleted || limbo.unsent.has(m.id)) return null;
                return (st.viewMode === 'dm' ? st.activeIsRequest : st.activeGroup && st.activeGroup.closed) ? null : m;
            };
            const menuIsOn = (row) => !!S.menuFor && Popover.isOpen() && S.menuFor.anchor === (row.querySelector('.bubble') || row);
            const liftFinger = (answer) => {
                const f = finger;
                finger = null;
                if (!f) return;
                clearTimeout(f.hold);
                if (!f.swipe) return;
                hint.classList.add('hidden');
                hint.classList.remove('on');
                if (f.row.style.transform) {
                    f.row.style.transition = 'transform .16s ease-out';
                    f.row.style.transform = '';
                    setTimeout(() => { f.row.style.transition = ''; }, 200);
                }
                S.swipedAt = tick();
                if (answer && f.dx >= SWIPE && f.m) Actions.replyWith(f.m);
            };
            msgsEl.addEventListener('pointerdown', (e) => {
                S.heldPhoto = null;
                liftFinger(false);
                if (e.pointerType !== 'touch' || !e.isPrimary || !(e.target instanceof Element)) return;
                const row = e.target.closest('.chat-msg');
                if (!row || row.parentNode !== msgsEl) return;
                const img = e.target.closest('img.msg-img');
                finger = { id: e.pointerId, row, x: e.clientX, y: e.clientY, dx: 0, swipe: false, m: null, hold: null };
                if (img) finger.hold = setTimeout(() => { if (finger && finger.row === row && !finger.swipe && row.isConnected && (menuIsOn(row) || messageMenu(row))) S.heldPhoto = img; }, 500);
            }, { passive: true });
            msgsEl.addEventListener('pointermove', (e) => {
                const f = finger;
                if (!f || e.pointerId !== f.id) return;
                const dx = e.clientX - f.x, dy = e.clientY - f.y;
                if (!f.swipe) {
                    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) clearTimeout(f.hold);                  // (it moved: this is no hold)
                    if (Math.abs(dy) > 14 && Math.abs(dy) >= Math.abs(dx)) { liftFinger(false); return; }   // up or down: the thread's own
                    if (!(dx > 14 && dx > Math.abs(dy) * 1.5)) return;
                    f.m = answerable(f.row);
                    if (!f.m) { liftFinger(false); return; }
                    f.swipe = true;
                    hideTip();
                    clearTimeout(holdTimer);
                }
                f.dx = dx;
                const calm = kit.calm(), pull = Math.max(0, Math.min(dx, 110)), far = dx >= SWIPE;
                if (!calm) f.row.style.transform = `translateX(${Math.round(pull * 0.6)}px)`;
                const box = hint.parentNode.getBoundingClientRect(), b = (f.row.querySelector('.bubble') || f.row).getBoundingClientRect();
                hint.style.top = `${Math.round(b.top + b.height / 2 - box.top - 16)}px`;
                hint.style.opacity = calm ? (far ? '1' : '0') : String(Math.min(1, pull / SWIPE));
                hint.classList.remove('hidden');
                hint.classList.toggle('on', far);
            }, { passive: true });
            msgsEl.addEventListener('pointerup', (e) => { if (finger && e.pointerId === finger.id) liftFinger(true); }, { passive: true });
            msgsEl.addEventListener('pointercancel', (e) => { if (finger && e.pointerId === finger.id) liftFinger(false); }, { passive: true });
            // (the tap a browser may still send at the end of such a drag is no tap on the message)
            msgsEl.addEventListener('click', (e) => { if (S.swipedAt && tick() - S.swipedAt < 400) { S.swipedAt = 0; e.stopPropagation(); e.preventDefault(); } }, true);
            // Where the browser's own long press comes first (an Android phone brings up its menu for a picture, "Open image
            // in new tab"): the chat's menu in its place. Only under a finger: a mouse's second button keeps the browser's own
            // menu for a picture (Copy image, Save image as), and the photo's menu is one click away, on the line under it.
            msgsEl.addEventListener('contextmenu', (e) => {
                const img = finger && e.target instanceof Element ? e.target.closest('img.msg-img') : null, row = img && img.closest('.chat-msg');
                if (!row) return;
                e.preventDefault();
                if (menuIsOn(row) || messageMenu(row)) S.heldPhoto = img;
            });

            /* v4.0: the thread under the keyboard (one stop for Tab: see tabStops). Up and Down go from message to message,
             * Home and End to the first and the newest, and Enter, the space bar or the menu key open the message's menu,
             * with the keyboard in it. Up from the first message leads to "Load earlier messages", Down from there back. */
            msgsEl.addEventListener('keydown', (e) => {
                if (e.altKey || e.ctrlKey || e.metaKey || !(e.target instanceof Element) || Popover.isOpen()) return;   // (a menu is open: the keys are its own)
                const row = e.target.closest('.chat-msg'), onRow = e.target === row;
                const up = e.key === 'ArrowUp', down = e.key === 'ArrowDown';
                if (!row) {
                    const first = down && e.target.closest('.load-earlier-wrap') ? threadRows()[0] : null;
                    if (first) { e.preventDefault(); stopAt(first); first.focus(); }
                    return;
                }
                if (up || down || (onRow && (e.key === 'Home' || e.key === 'End'))) {
                    const all = threadRows(), i = all.indexOf(row);
                    const to = e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : all[i + (down ? 1 : -1)];
                    e.preventDefault();
                    if (to) { stopAt(to); to.focus(); }
                    else if (up) { const more = msgsEl.querySelector('.load-earlier:not([disabled])'); if (more) more.focus(); }
                    return;
                }
                if (onRow && (e.key === 'Enter' || e.key === ' ' || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) { e.preventDefault(); messageMenu(row, { focus: true }); }
            });

            bindMeeting();
            bindBackup();
            // ---- Discover modal ----
            $('btn-discover-close').onclick = () => Modal.close('discover-modal');
            delegate($('discover-rooms'), [
                ['[data-leave]', (leave) => Actions.leaveRoom(leave.dataset.leave, leave.dataset.roomName)],   // v4.0: at once, with Undo
                ['.room-card', async (card) => {
                    try {
                        // (a room left a moment ago, Undo still on offer: tapping it again is that Undo)
                        const secret = engine.getState().publicRoomSecrets?.[card.dataset.room];
                        if (secret) unLimbo(limbo.left, engine.Crypto.deriveGroupId(secret));
                        await engine.joinPublicRoom(card.dataset.room);
                        Modal.close('discover-modal');
                        S.chatOpen = true;
                        host.open();
                        Actions.focusChatInput();
                    } catch (err) { toast(err.message, 'error'); }
                }]
            ]);
            $('btn-create-group').onclick = async () => {
                try {
                    const name = $('group-name-input').value.trim();
                    const listed = S.groupVis === 'public';
                    const password = listed ? null : ($('group-password-input').value.trim() || null);
                    if (!name) return toast('Give your group a name first', 'error', 2000);
                    const { listing } = await engine.createGroup({ name, password, listed });
                    if (listing) listing.then(ok => toast(ok ? `${name} is on the public list now.` : `${name} is made, but the public list did not take it. Rename it later to try again.`, ok ? 'success' : 'info', 4500));
                    $('group-name-input').value = ''; $('group-password-input').value = '';
                    Modal.close('discover-modal');
                    S.chatOpen = true;
                    host.open();
                    // (v4.2: the ways to bring people in stand in the empty group itself, bringNote. The link was put on the
                    // clipboard unasked, over whatever was there)
                } catch (e) { toast(e.message, 'error'); }
            };
            $('btn-join-link').onclick = () => {
                const raw = $('join-link-input').value.trim();
                if (!raw) return;
                const hashPart = raw.includes('#') ? raw.slice(raw.indexOf('#') + 1) : raw;
                const inv = engine.parseInviteHash(hashPart);
                if (!inv) return toast('That does not look like an invite link or a code', 'error');
                $('join-link-input').value = '';
                Modal.close('discover-modal');
                Actions.showInvite(inv);
            };

            // ---- Invite modal ----
            $('btn-invite-join').onclick = Actions.confirmInvite;
            $('invite-pw-input').onkeypress = e => { if (e.key === 'Enter') Actions.confirmInvite(); };
            $('btn-invite-cancel').onclick = Actions.dismissInvite;
            $('btn-invite-close').onclick = Actions.dismissInvite;
            $('btn-linkwarn-no').onclick = () => answerPost(false);
            $('btn-linkwarn-post').onclick = () => answerPost(true);

            // ---- Share modal ----
            $('btn-share-close').onclick = () => { S.shareCtx = null; Modal.close('share-modal'); };
            $('btn-share-discover').onclick = () => { Modal.close('share-modal'); Actions.openNew('find'); };
            delegate($('share-dest-list'), [
                ['.share-dest', (row) => Actions.doShare({ kind: row.dataset.kind, id: row.dataset.id, name: row.dataset.name })]
            ]);

            // v4.0: the sheets are the kit's: a tap beside one, or Escape, closes it, the keyboard stays inside it, and
            // what that means for the chat is said in Actions.dismissed
            Modal.bindOverlays((id) => Actions.dismissed(id));
            // the chat's own notices (Undo) stand inside the chat, over whatever is at the bottom of the screen in front
            kit.toastsIn(() => $(S.chatOpen ? 'chat-toasts' : 'chat-list-toasts'));
            // seam: a conversation read from the view (see markRead): back in front of the reader, at the bottom of its thread
            document.addEventListener('visibilitychange', onVisible);
            // the first-visit line counts as shown on the day it is really on screen (the chat may be drawn for days
            // behind another tab of the page before anyone looks at it)
            if (typeof IntersectionObserver === 'function') {
                helloSeen = new IntersectionObserver((seen) => { if (seen.some(x => x.isIntersecting)) helloWasSeen(); });
                helloSeen.observe($('chat-hello'));
            }
        }
        function onVisible() {
            if (document.visibilityState === 'visible') finishWishes();
            if (document.visibilityState !== 'visible' || !onScreen() || S.chatAtBottom === false || !host.booted()) return;
            const s = engine.getState();
            markRead(s.viewMode === 'dm' ? 'dm' : 'group', s.viewMode === 'dm' ? s.activeDmRecipient : s.activeGroup && s.activeGroup.id);
        }

        /* ================= What the host asks of the view (v4.0) ================= */
        /** A window of the chat was closed from outside its own buttons (Escape, a tap beside it): what that means here. */
        Actions.dismissed = function (id) {
            if (id === 'invite-modal') { S.pendingInvite = null; host.clearHash(); }
            if (id === 'linkwarn-modal') answerPost(false);          // (Escape, or a tap beside it: "keep it private")
            if (id === 'share-modal') S.shareCtx = null;
            if (id === 'link-modal' && S.offer) { S.offer.cancel(); S.offer = null; }   // v4.2: put away: the code ends with it
        };
        /**
         * v4.0: Escape. One rule: the topmost thing closes, and nothing else. A menu, the question, a photo, then the
         * topmost sheet (the kit's); then the first-visit line's field; then, when the chat is what the reader is in,
         * the search, what "+" offers, an edit or a reply; and last the conversation itself, if the chat is the page's
         * screen in front.
         * → true when the key was used. The view listens for no key by itself: the host's own Escape handling calls this.
         */
        function handleEscape() {
            if (kit.handleEscape()) return true;
            // (what is open in place answers only when the reader is in the chat: it may be a column beside the page's own things)
            const front = typeof host.inFront === 'function' ? host.inFront() : host.onScreen(), here = front || rootElement.contains(document.activeElement);
            if (here && S.naming) { Actions.cancelName(); return true; }
            if (here && !S.chatOpen && S.finding !== null) { Actions.closeFind(); return true; }     // v4.4
            if (!S.chatOpen) return false;
            if (here && S.chatFind) { Actions.closeSearch(); return true; }
            if (here && trayOpen()) { setTray(false); return true; }                 // (what "+" offers)
            if (here && (S.editing || S.replyTos.length)) { Actions.clearReply(); return true; }
            if (front) { Actions.backToList(); return true; }
            return false;
        }
        /** Are there words in the message box? (The app does not reload itself over a half-typed message.) */
        Actions.hasDraft = () => !!$('chat-input').value.trim() || S.staged.size > 0 || [...S.drafts.values()].some(t => String(t || '').trim());
        /** One line in place of the conversations: the host's "connecting…" and "could not load, try again". */
        Render.notice = function (node) {
            const list = $('conversation-list');
            list.innerHTML = '';
            list.appendChild(node);
        };
        /** The offline banner in the conversation view: no relay reachable right now (the host says when). */
        /**
         * One slim line over the list and over the thread: there is no connection, or this start's messages are still
         * being fetched (so "No messages yet" is not taken for the truth too early). v4.2: it said "Offline" in the first
         * second of every start, while the page was dialling, and nothing at all while the messages came in.
         */
        function paintLine() {
            const getting = !offline && host.booted() && engine.caughtUp === false && !S.caughtOnce, wait = (ms) => { clearTimeout(lineTimer); lineTimer = setTimeout(paintLine, ms); };
            if (host.booted() && engine.caughtUp === true) S.caughtOnce = true;
            const young = tickNow() - lineSince < 3500;
            if (young && (offline || getting)) wait(3600 - (tickNow() - lineSince)); else if (getting) wait(1000);
            const words = offline ? (young ? 'Connecting…' : 'No connection. What you send waits here and goes out by itself.') : getting ? 'Getting messages…' : '';
            for (const id of ['chat-netbar', 'chat-listbar']) { const n = $(id); if (!n) continue; setText(n, words); n.classList.toggle('hidden', !words); n.classList.toggle('sc-is-calm', !!words && (!offline || young)); }
        }
        Render.netbar = function (off) { offline = !!off; paintLine(); };

        bind();

        return {
            Render, Actions, state: S,
            handleEscape,
            /** Is a menu, a sheet or a question of the chat's open? (It lies over the page: Escape is the chat's then.) */
            hasOpenLayer: () => kit.hasOpenLayer(),
            /** What still waits on an Undo is done now (the host is about to switch the chat off). */
            flushUndo: () => kit.flushUndo(),
            setTheme, setTextSize,
            /** Takes the chat's markup out of the page again. What was typed, and which conversation was open, go with it. */
            destroy() {
                kit.flushUndo();                              // (what still waited on an Undo is done)
                kit.handleEscape();
                S.chatOpen = false;
                wholeScreen(false);                           // (the host's own bars come back)
                if (vv) { vv.removeEventListener('resize', fitKeyboard); vv.removeEventListener('scroll', fitKeyboard); }
                if (threadSize) threadSize.disconnect();
                if (noticeWatch) noticeWatch.disconnect();
                document.removeEventListener('visibilitychange', onVisible);
                if (helloSeen) helloSeen.disconnect();
                clearTimeout(sayTimer);
                clearTimeout(wishTimer);
                clearTimeout(lineTimer);
                if (S.offer) S.offer.cancel();
                kit.toastsIn(null);
                ReactTip.hide();
                if (ReactTip.el) { ReactTip.el.remove(); ReactTip.el = null; }
                panelNodes.forEach((n) => n.remove());
                modalNodes.forEach((n) => n.remove());
                rootElement.classList.remove('sc-root');
                rootElement.removeAttribute('data-sc-theme'); rootElement.removeAttribute('data-sc-text');
            }
        };
    }

    (root.SealedChat = root.SealedChat || {}).view = { mount };
})(typeof window !== 'undefined' ? window : globalThis);
