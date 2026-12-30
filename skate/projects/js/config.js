/**
 * SkateConfig — the single source of truth for every repeated structure
 * in the app. Pure data, zero logic.
 *
 * The rendering pipeline (app.js) iterates these tables to generate the
 * tabs, filter chips, select options, rooms, categories, context-menu
 * items and routes that used to be hardcoded across index.html and three
 * JS files. Swap any table here (or replace the whole object from an API
 * response before app.js boots) and the UI follows — no markup edits.
 *
 * Contract note: every class / id / data-attribute emitted from these
 * tables is byte-identical to the previous hardcoded markup, so existing
 * CSS and any external scripts keep working untouched.
 */
// Shared by the Leisure filter chip and the Leisure badge (see programTypes).
// Never a bare "unsupervised": Toronto's "Shinny: Adult (Unsupervised)" is hockey.
const LEISURE_WORDS = [
    'leisure', 'public skat', 'recreational skat', 'recreation skat', 'fun skate',
    'skating - unsupervised', 'skating - adult only', 'skating - older adult',
    'senior skate', 'older adult skate', 'adult skate fit', 'sensory skate',
    'parent & tot skate', 'parent and tot skate', 'skate 19+', 'family skate', 'daytime skate',
    // v3.15.1: King's and Whitby's "55+ Skate" (it was filed under Other, shown as Ice Breakdancing)
    '55+ skate', '55+ skating', 'seniors skate', 'seniors\' skate',
    // Stouffville "Adult/Senior Free Skate", Ajax/Oshawa "Adult Skate" / "Parent & Tot", Pickering "Parent & Child Skate"
    'free skate', 'adult skate', 'parent & tot', 'parent and tot', 'parent & child skate',
    // Toronto's board-run arenas (v3.7): Grossman "Pleasure Skate", Leaside "Community Skate", Bolton "Adults Only Skate"
    'pleasure skat', 'community skat', 'adults only skat',
    // v3.12: McCormick's "Adult Skating"
    'adult skating'
];

window.SkateConfig = {

    /* ---------- Release info (powers the version chip + What's new) ---------- */
    version: '4.5',
    // The site owner's Nostr public key (hex): the dev inbox, the guides pin/mute lists.
    ownerPubkey: 'a685bc7d6cf040b05d7c028407f21a5acf27f0e8bff7feb481d80975aeb27257',
    // Where "Report a bug or feedback" goes: the personal site / relay key
    // (npub1p07dm5lcx2gn6qq8t7fyduh5tsmz64r823h9j0kgutcas757tg7s096ykw).
    devPubkey: '0bfcddd3f832913d00075f9246f2f45c362d5467546e593ec8e2f1d87a9e5a3d',
    // Members' entrance (projects/js/gate.js): where the members' app is fetched after a key
    // has been proved, and the release key that app must be signed with to be run at all.
    // The superadmin is devPubkey above unless `admins: [hex, …]` is listed here.
    gate: {
        url: 'wss://skate-data.ronishbhatt.com/hq',
        key: 'c8bf4b0e42568811edf18e40188746bf0c9fe2f5f2805736fe50ac8a893933e8'
    },
    // v3.37: the line to call about a rink the City runs itself and posts no number for (46 of them on 2026-12-09,
    // nearly all park rinks). The City's Drop-in Skating page: "To check if a rink is open on a warm day, check the rink
    // status or call 311." Its 311 page: open 24 hours a day, 7 days a week; outside Toronto, 416-392-2489.
    // `operators`: rinks.json's operator values for a rink the City's own parks department runs. An arena run by a
    // board or a company answers its own phone, and never gets this line.
    cityLine: { text: '311', href: 'tel:311', outside: '416-392-2489', operators: ['', 'City of Toronto', 'PFR'] },
    // v3.38: a note for a stretch of time, said by the blue jay (app.js: noticeNow). For planned downtime of the
    // server at home: chat, DMs and the ten-minute closure checks live there; the schedule itself does not.
    //   from … until: when the jay mentions it at all (a little before, a little after)
    //   start … end:  the downtime itself. The words change at each: `before`, `during`, `after`.
    //                 Each is the words, or [words, a last sentence said in bold] (v3.41).
    // The jay holds the words up for 20 seconds on every visit while they apply (v3.39), and its menu has them.
    // Times carry their offset, so they mean the same instant wherever the visitor is. An entry past its `until`
    // does nothing and can be deleted whenever. No dashes in the words (the app's rule for its text).
    // (2026-12-14: the first notice, for a power cut in the server's building from 10 am to 1 pm, was taken out the
    // same morning: the cut was called off. Its shape, for the next one:
    //   { id: 'power-2026-12-14',
    //     from: '2026-12-14T08:00:00-05:00', start: '2026-12-14T10:00:00-05:00', end: '2026-12-14T13:00:00-05:00', until: '2026-12-14T13:45:00-05:00',
    //     before: ['Heads up: our server loses power today, 10 am to 1 pm. Skating times stay up.', 'Chat will be off and closure notices may lag, so check the rink\'s page before you go.'],
    //     during: [...], after: [...] } )
    notices: [],
    changelog: [
        {
            v: '4.5', date: '2026-12-29', items: [
                'In a rink chat you now have a new name every day, and nothing ties it to your name anywhere else. Before, someone who read every rink chat could have worked out which rinks you write at.',
                'For the same reason, nobody can be written to in private from a rink chat. To be reached, post your link there: it is in the chat\'s settings.'
            ]
        },
        {
            v: '4.4', date: '2026-12-27', items: [
                'Search all your chats at once: the magnifying glass at the top of the list. It finds conversations by name and messages by their words, and a tap takes you to the message. Everything is looked up on your own device.'
            ]
        },
        {
            v: '4.3', date: '2026-12-27', items: [
                'Unsending a message takes back every wording it had, not only the last one. The same goes for a vote or an "I\'m going" you changed.',
                'The servers that pass messages on can tell even less: not when a disappearing message was written, and not which pieces belong to one photo.',
                'Joining or leaving a public group is nobody\'s business any more: no line says so. Private groups still say who came in.',
                'A notification goes away when its message is unsent or read. Where messages disappear, it says "New message" and nothing else.',
                'Someone who floods a room is folded into one line you can open.',
                'Taking a group off the public list? You can start it afresh, so that whoever found it while it was public reads no further.',
                'The word filter for public rooms never sees who you are talking to, and one of the two services it asked is gone.',
                'New group passwords need 8 letters or more, and are far harder to guess. Links you already gave out keep working.'
            ]
        },
        {
            v: '4.2', date: '2026-12-27', items: [
                'Got a new phone? Chat settings, Move to a new phone: scan the code with it and your name, groups and private chats are there too. Use both if you like, groups you join on one show up on the other.',
                'Invite people with a code. It works for a day, a week or four weeks, for everyone or for one person, and you can end it whenever you want.',
                'Show a QR code for a group, or for yourself: whoever scans yours can write to you.',
                'Every rink has a chat of its own, for "how is the ice right now?". Tap the dots on a session, then Rink chat. What is said there is gone after a day.',
                'Open a room by its name: everyone who types the same words lands in the same room.',
                'Tap a group\'s name to see who is in it and everything you can do there. The row of names over the messages is gone.',
                'New is shorter, and the chat\'s settings now hold notifications, blocked people and hidden groups.',
                'The chat says when it is still getting messages, and no longer says "Offline" while it starts.',
                'Fixed: messages you read beside the schedule on a computer stayed marked as new.'
            ]
        },
        {
            v: '4.1', date: '2026-12-27', items: [
                'Joining a group from an invite link opens that group, whatever you were reading when you tapped it.',
                'The chat can be put on other websites now. Try it on a page of its own: sunmoonron.github.io/chat/demo.html'
            ]
        },
        {
            v: '4.0', date: '2026-12-23', items: [
                'Chats have a new look. Your own conversations come first and the rooms below them, people have faces and colours, and dark mode is properly dark.',
                'On a phone, a tap on a message opens its menu from the bottom of the screen. Swipe a message to the right to answer it, and tap a photo to see it large or save it.',
                'You can write more than one line, look at a photo before it goes, and send it with a note.',
                'Unsending a message or leaving a room happens at once, with Undo for five seconds, in place of a question every time.',
                'A message or a photo that could not go out says so, with Try again and Delete under it, and goes out by itself when you are back online.',
                'Back after a long break? Everything that waited for you is there now. Before, anything older than a month could be missed.',
                'Fixed: starting over with a new chat identity before opening Chats could lose your groups.',
                'Fixed: ordinary messages such as "Meet at 455 King" are no longer stopped by the word filter.',
                'Nobody can pass as the person who made your group, or date a message ahead to keep it on top.'
            ]
        },
        {
            v: '3.58', date: '2026-12-23', items: [
                'Filters opens faster on phones, and every tap in it answers sooner.',
                'The calendars say why a search finds nothing, as the list does.',
                'The Coliseum says when its next free skate is expected instead of coming up empty.',
                'A session saved to your calendar carries its "Call to confirm" with it.',
                'Newmarket\'s Magna Centre is one rink on the map, not two. If you had starred either, your star is on it.'
            ]
        },
        {
            v: '3.57', date: '2026-12-23', items: [
                'Christmas week is right again. Rinks that are closed on December 25, 26 or January 1 no longer list a session that day, and holiday hours show where a rink posted them: Harbourfront, the YZD hangar, Evergreen, Brampton\'s outdoor rinks and more. Where a rink\'s page says nothing about a holiday, the session says "Call to confirm".',
                'Moss Park, Ajax, Newmarket and Pickering are back. They had moved to new pages or new holiday sheets.',
                'Fixed: with a rink typed in the search box, ticking a filter such as Hockey could do nothing, and Filters sometimes did not open.',
                'Notices such as "added to your rinks" come up at the bottom left now. They used to lie over the search box and Filters, and your taps went nowhere until they left.',
                'Filters and stars answer three to five times faster on a phone, and "Show all" no longer freezes the list.',
                'Search takes words in any order ("hockey moss park"), with or without an apostrophe. When it finds nothing it says why: your other filters hide it, with a button to show it, or what the rink\'s own page says, as for the Ford Performance Centre until its next calendar is up.',
                'A line you unfolded on a card stays unfolded, and the map\'s credits open in a new tab instead of taking you off the site.'
            ]
        },
        {
            v: '3.56', date: '2026-12-18', items: [
                'Leave a group or a main room and come back: your chat is there again at once (it was empty until the app was restarted), and the others read that you are back, not "joined · left".',
                'Half-written words stay in their own chat. They used to stay in the box when you went to another one, so private words could end up in General.',
                'A message or an edit the word filter refuses comes back to the box instead of disappearing.',
                'A message that did not go out can be deleted. If unsending fails, the app says so instead of showing it as unsent.',
                'Quick double taps on a reaction, a vote, "I\'m going" or a pin end up the way you left them, and a vote you took back stays taken back.'
            ]
        },
        {
            v: '3.55', date: '2026-12-18', items: [
                'Easier to read: every button and link in the app now has words that stand out, in the light and the dark theme. Before, many buttons in the light theme were white on pale teal.',
                'Fixed: in the dark theme, the Update button on "A newer version of the app is ready" was black on black.'
            ]
        },
        {
            v: '3.54', date: '2026-12-18', items: [
                'Group cards are just the group\'s name and a button now. No people count, no message count, no "last active": a quiet group is fine, and there is nothing to keep up with.',
                'Join on a card takes you straight in. Only a group with a password still asks for it.',
                'Posting a private group\'s link where everyone can read it (a main room, a public group, a guide) asks first, because anyone with that link can join and read. Keep it private, and your words stay in the box.',
                'Messages no longer wait on "sending" while a new public group or a guide is being published.',
                'Fixed: in the light theme the words on "Join group" and a few other buttons were white on white.'
            ]
        },
        {
            v: '3.53', date: '2026-12-18', items: [
                'A link to a group chat now shows as a card: the group\'s name, how many people and messages it has, when it was last active, and a button to join or open it. In General, in other groups and in private chats.',
                'Your phone counts those numbers by itself, from the link. Nobody in the group is told, and our server cannot tell which group you are looking at.',
                'Posting a group link in a public room: the outside word filter now sees only the group\'s name, never the link.'
            ]
        },
        {
            v: '3.52', date: '2026-12-18', items: [
                'A second lock for your chats: the page now runs only the app\'s own files and talks only to the addresses it needs. If something harmful ever slipped into a message, it could not run or send anything away.',
                'Tidier: no more chart and clock icons on polls, the time you will be there, and disappearing messages.',
                'A message can no longer hang on "sending" when the browser fails to start one of the app\'s helper files.'
            ]
        },
        {
            v: '3.51', date: '2026-12-18', items: [
                'Security: a shared session could carry hidden code that ran for everyone who opened the chat. What a message carries is now only ever shown as words. Nobody can rename General or the other main rooms, or post there as if they were the app.',
                'Stickers: every pack opens in the same size box and stays on its button, with the chosen pack underlined and named at the top. The arrow keys step through the packs.',
                'What you clear, delete or decline stays gone. A cleared chat, a deleted conversation and a declined invite used to come back after a restart.',
                'Reactions stay right: one you took back no longer comes back, and things sent in the same second keep their order.',
                'A message cut off while sending goes out again once, never twice.',
                'Reacting to a chat request no longer accepts it, someone you muted cannot invite you to groups, and a room behind an open DM is not marked as read.',
                'Faster in busy rooms: a message is found and put in its place in a few steps, not by going through them all.'
            ]
        },
        {
            v: '3.50.2', date: '2026-12-18', items: [
                'Fixed: a busy room like General no longer flashes in the chat list when your mouse rests on it. Only a conversation that changed is drawn again.'
            ]
        },
        {
            v: '3.50.1', date: '2026-12-18', items: [
                'Fixed: the app kept saying a newer version was ready, every time you came back to it, when you already had it. A sticker picture was being counted as part of the app.'
            ]
        },
        {
            v: '3.50', date: '2026-12-17', items: [
                'I\'m going, at a time if you like: going is still one tap. Then, on a longer session, 🕒 Add your time lets you say when you\'ll be there, from times that fit that session (6 to 10, or just 5 to 6). Not sure? Leave it, or clear it later.',
                'Everyone\'s times add up in a little strip under the session, with the busiest hour named.'
            ]
        },
        {
            v: '3.49.1', date: '2026-12-17', items: [
                'Fixed: scrolling up a little in a chat no longer pulls you back down. The chat follows new messages only while you are at the bottom, and what you send always shows.',
                'Clicking the empty space beside a message no longer opens its menu; only the message itself does.',
                'The sticker picker fits a short window: the packs stay at the top and every sticker scrolls into view.',
                'A message\'s menu no longer closes by itself when a new message comes in, and a sticker you send no longer flickers as it goes out.'
            ]
        },
        {
            v: '3.49', date: '2026-12-17', items: [
                'Three new sticker packs: Flake the snowflake, the Tower, and a Toronto raccoon, each with its own jokes and its own lettering. Pick a pack along the top of the sticker picker.',
                'A "Let\'s skate!" sticker in every pack, the blue jay\'s too.'
            ]
        },
        {
            v: '3.48.1', date: '2026-12-17', items: [
                'Stickers send in General again. The word filter was checking a sticker\'s words, and it took "Oof" for a swear. Stickers are never typed, so they skip it now.',
                'Where a sticker cannot be shown, its words now come in brackets, like [LOL], so nobody mistakes them for something typed.',
                'The sticker button\'s jay sits in the middle of its circle.'
            ]
        },
        {
            v: '3.48', date: '2026-12-17', items: [
                'Blue-jay stickers: twelve of our own little jay, from LOL and YAY! to Brrr in an ice cube, Oof on the ice and Beep beep on an ice resurfacer. Tap the jay next to the message box. More can be added any time.',
                'Polls: Make a poll from a chat\'s menu (⋯). One tap to vote, and the results show as you go.',
                'I\'m going: under a session someone shares, one tap says you are coming, and everyone sees who is.',
                'Pin a message at the top of a DM or your group: for 24 hours, 7 days, or until unpinned.',
                'Notifications per chat: every message, only mentions and replies, or off for 8 hours, a week, or for good.',
                'Search a chat (from its menu), right on your device.',
                'Chat text size in Settings: Normal, Large or Larger.',
                'Several people joining or leaving in a row now read as one line.',
                'Gone: the "online" dots and "here now". Nobody sees when you are around, and the app no longer sends anything to say so.',
                'Fixed: on a phone, the names at the top of a busy room (like General) kept flickering.'
            ]
        },
        {
            v: '3.47.3', date: '2026-12-17', items: [
                'Fixed: sending a photo made the chat flicker. Messages that did not change now stay put, photos included.'
            ]
        },
        {
            v: '3.47.2', date: '2026-12-17', items: [
                'Women & girls, inclusive again: under a kind of skating that has them, three ticks like Pickup and Stick & puck: Open to all, Women & girls only, Men & boys only. All on by default, so nothing is left out, and each age group counts everyone of that age (Adult includes women\'s shinny). Untick the others to see only women\'s and girls\' sessions at the ages you tick; Filters says when you have.'
            ]
        },
        {
            v: '3.47', date: '2026-12-17', items: [
                'Reply to several messages at once: Reply on one, then Add to reply on up to four more, and answer them all with one message or one photo.',
                'A quote in a reply now always shows what was really said, from your own copy. If the message was unsent or has disappeared, the quote says so instead of keeping the words.',
                'Remove people from a group you made. Everyone else moves to a new key for the group by itself; whoever you remove keeps what was said before but sees nothing new.'
            ]
        },
        {
            v: '3.46', date: '2026-12-17', items: [
                'A new Pending tab: a conversation started by someone you have not talked to, and an invite to a group, wait there until you say yes. They ring nothing, and their photos and links stay off until you accept. Block stops someone for good.',
                'Invite people to your groups from the group menu: anyone you message, or have seen in the rooms. People who switched off private messages never get invites.',
                'New groups can be public: listed in New for anyone to find and join. They are not moderated, and it says so. Private groups stay invite only.',
                'Photos in your own groups (not in the five main rooms).',
                'Disappearing messages for a DM or your own group: after an hour, a day or a week, for everyone in it, and the relays drop them too.',
                'Notifications can leave out who wrote and what (Settings, Previews off). Backups can have a password.',
                'Fixed: the All and Free switch sat off-centre on some iPhones, and the New button was hard to see in dark mode.'
            ]
        },
        {
            v: '3.45', date: '2026-12-17', items: [
                'See who reacted: point at a reaction on a computer, hold it on a phone, or tap the message.',
                'Edit your own messages from the message menu. Others see the new words and a small "edited".',
                'Send photos in private messages with the camera button, or paste one on a computer.',
                'Web addresses in messages are now links.',
                'Opening a conversation with unread messages starts at a "New messages" line.'
            ]
        },
        {
            v: '3.44', date: '2026-12-17', items: [
                'Chat now keeps its backup copies on nostr.mom in place of Damus. Damus accepted the sealed messages but did not keep them; nostr.mom keeps them, as do nos.lol, Primal and our own relay.'
            ]
        },
        {
            v: '3.43', date: '2026-12-16', items: [
                'Chats and private messages are now sealed. Every message, reaction, photo and "here now" signal travels in a sealed box that looks like every other one, so no relay, ours included, can see who wrote it, who it is for, which group it belongs to, or how many messages any one person sends. Only the people in the conversation can open it.',
                'Your earlier messages are kept. Your device copies them into sealed form, checks the copies are safely stored, and only a few days later removes the old, unsealed versions from the relays. Our relay now keeps messages with no time limit (it used to clear them after 90 days).',
                'A friend whose app has not updated yet still reaches you until February 1. Your new messages reach them as soon as their app updates.'
            ]
        },
        {
            v: '3.42', date: '2026-12-14', items: [
                'The power cut announced for today was called off, so the blue jay\'s notice about it is gone. Chat, messages and closure notices are running as usual.'
            ]
        },
        {
            v: '3.41', date: '2026-12-14', items: [
                'The last sentence of the blue jay\'s notice, the part to act on, is now in bold.'
            ]
        },
        {
            v: '3.40', date: '2026-12-14', items: [
                'If the schedule stops arriving part of the way from our server (a power cut there, a bad connection), the app no longer sits on "Loading" for as long as the browser will wait. After 10 seconds it shows the copy kept with the site.'
            ]
        },
        {
            v: '3.39', date: '2026-12-14', items: [
                'The blue jay\'s notice now stays put. For 20 seconds a scroll or a stray tap no longer makes it vanish, a thin line along its lower edge shows the time running out, and a ✕ closes it for whoever has read it. It is also said on every visit while it applies, not once, so the app on your home screen says it too.'
            ]
        },
        {
            v: '3.38', date: '2026-12-14', items: [
                'The blue jay can now pass on a notice for a set stretch of time, such as planned downtime of our server, and keeps it in its menu while it applies.'
            ]
        },
        {
            v: '3.37', date: '2026-12-09', items: [
                'A City rink with no number of its own, which is most park rinks, now has a "Call 311" button, and a "Call to confirm" notice there offers it too. It is the City\'s own advice for checking on a rink, the line is open day and night, and the button always says 311 so it is never taken for the rink\'s own line. Outside Toronto, 311 reaches your own town: dial 416-392-2489 instead.'
            ]
        },
        {
            v: '3.36', date: '2026-12-09', items: [
                'Call buttons on many more cards: 129 of 199 rinks have a number now, up from 47. A City rink shows the number that is on its toronto.ca page today (12 more rinks, and 3 corrected). Rinks the City does not run, from Brampton to Oshawa and the private ones in Toronto, show the number posted on their own official page: 70 so far, and each is read again from that page every week.',
                'Why some cards still have no Call button: the City posts no number for most of its park rinks, and we do not copy numbers from map listings. The ones we looked up there were not in any City record, and two were 311\'s own lines. For a City park rink the City\'s advice is to check the rink status or call 311.',
                'Fixed: the Ed Sackfield Arena (Richmond Hill) name opened a page the city had moved.'
            ]
        },
        {
            v: '3.35', date: '2026-12-04', items: [
                'The one-week note that a rink\'s name now opens its official page was easy to miss: the blue jay drops what it is saying the moment anything scrolls, and it had one try a visit. It now waits until you stop scrolling and tries up to three times.'
            ]
        },
        {
            v: '3.34', date: '2026-12-04', items: [
                'The blue jay on the Top button beats its wings for as long as you scroll, up or down, and holds them out again when you stop.'
            ]
        },
        {
            v: '3.33', date: '2026-12-04', items: [
                'The "Top" button is no longer an arrow in a pill. It is the blue jay heading up on a six-sided chip of ice. Tap it and the bird flies off the chip while the list goes back to the top, where the jay on its twig gives a little hop.'
            ]
        },
        {
            v: '3.32', date: '2026-12-04', items: [
                'A DM no longer goes unseen while Chats is switched off. If you have used chat on this device and Allow DMs is on, a count appears on the ⋮ button, with a "Chats" line in its menu that switches Chats on and opens the messages. A reply from the dev to your feedback shows on the Feedback line.',
                'What that costs, said plainly: with Chats off the app used to make no connection at all. Now, only on a device that has used chat and only while Allow DMs is on, it asks our own relay every few minutes whether a DM is waiting. It sends nothing else, asks no other server, and works out the count on your device. Switch Allow DMs off and nothing is asked. Settings says the same.'
            ]
        },
        {
            v: '3.31', date: '2026-12-04', items: [
                'A "↑ Top" button appears at the lower right once you have scrolled the schedule a screen or more. After a jump down to the outdoor rinks you are one tap from the top again.'
            ]
        },
        {
            v: '3.30', date: '2026-12-04', items: [
                'For a week, visitors who knew the old cards are told once that a rink\'s name now opens its official page (the "toronto.ca" chip moved there) and that Directions has its own button. The blue jay says it on the first rink in view, and a first tap on a name offers both the page and Directions.'
            ]
        },
        {
            v: '3.29', date: '2026-12-04', items: [
                'On a session card, how far the rink is now sits inside the Directions button ("Directions · 2.3 km"), and Directions and Call share one line across the card. On a phone the distance, or Call, used to fall onto a line of its own.',
                'The "Within N km" pill now stands right after the city pill, so on a phone you can see a distance is in force without sliding the pills.',
                'In the Map view on a phone the blue jay no longer vanishes with the page header: it perches between the address box and Filters.',
                'Asked where the stars are (the My rinks pill, before you have starred a rink), the blue jay flies straight to one. It used to swoop down the page and back up first.',
                'The ☆ on a card lines up with the first letter of the session\'s title.'
            ]
        },
        {
            v: '3.28', date: '2026-12-04', items: [
                'Session cards, as testers asked: the rink\'s name now opens its official page (it used to open Google Maps, and the page hid behind a small chip). Under the name there is a Directions button and, where the City lists a phone number, a Call button. A "Call to confirm" notice carries the number too. The City lists numbers for most of its arenas, for few outdoor rinks, and none outside Toronto yet.',
                'My rinks is easier to find. A ☆ before every rink\'s name adds it with one tap, and the My rinks pill now leads the pills, even before you have starred a rink.',
                'On a phone the pills are one row that slides sideways, instead of two or three rows.',
                '"Outdoor rinks" under the day is now a blue button, and the free-skates line sits beside it instead of above it. A day with several places to borrow skates shows the first one and "+N more".',
                'The four calendars (week, by time, by rink, by distance) are tabs under the List, Calendar, Map switch while a calendar is on. They used to sit behind a small ▾.',
                'The map on a phone: the page header and the day line step aside in the Map view, so the map is about 100 px taller (the day is still in Filters, and a chosen day shows as a pill). Zoomed out, the pins are small dots that grow as you zoom in.',
                'Fixed: an error that could leave the map blank when your spot or the distance was changed while the list was showing.'
            ]
        },
        {
            v: '3.27', date: '2026-11-28', items: [
                'An alert shows the same way in every view. The day calendars used to put "In 1h 17m" or "On now" where the alert belonged, so a rink the list warned about looked fine there. They now say both, the week calendar tags warnings too, and on the map a rink\'s dot wears a small badge: amber for an alert, red when its sessions are likely cancelled.',
                'The ✕ in the search box no longer drops a little when you press it.'
            ]
        },
        {
            v: '3.26', date: '2026-11-28', items: [
                'When the City says which pad of an outdoor rink is closed ("Leisure Closed, Hockey Pad Open"), the sessions on that pad are marked likely cancelled and the ones on the other pad are not. Before, every session there, the leisure skate included, was told it likely ran on the other pad.',
                'When a notice does not say which pad is closed, the banner now says the session may be affected. It used to say the session likely runs.',
                'A "Closed for the Season" notice the City posted in the last 48 hours marks that rink\'s sessions as likely cancelled. A rink still marked closed for the season says so first, whatever else is posted there.',
                'The pill now reads "Indoor + Outdoor".'
            ]
        },
        {
            v: '3.25', date: '2026-11-27', items: [
                'When the blue jay shows where the map takes your address, it now swoops down over the map and back up before it lands on the box, and only then says its line.'
            ]
        },
        {
            v: '3.24', date: '2026-11-27', items: [
                'The blue jay is slimmer, and its crest lies back in one piece instead of standing up in two spikes. The crest now lifts when something catches its eye.',
                'On the map, the box at the top now says it takes your address. The first time you put the "where from?" question away, the blue jay flies to that box and says so, once.'
            ]
        },
        {
            v: '3.23', date: '2026-11-27', items: [
                'The map is a view now: List, Calendar and Map are one switch, and the separate "Rinks & map" button is gone. The map uses the same search row, pills and filters as the list. Each rink counts the sessions that match what you have chosen, and a rink with none for that day or kind is a hollow dot.',
                'On a phone the rink list is a sheet over the lower part of the map, with two rinks showing at a glance. Drag it up for the whole list or down to a strip, or tap its grip. Tap a rink and the map goes to it. Tap a dot and its rink comes to the top of the list. On a wide screen the list sits beside the map.',
                'The first time you open the map it asks where from: Use my location, or type an address. It then draws a 5 km ring around you and lists the rinks inside it, nearest first. The 2, 5, 10 and 20 km buttons on the list change the ring, and they are the same filter as the "Within" pill.',
                'Dots are the colour of their ice: steel for indoor rinks, ice blue for outdoor ones, like the Indoor + outdoor pill, which now filters the map too. A gold ring marks your rinks.'
            ]
        },
        {
            v: '3.22', date: '2026-11-27', items: [
                'The blue jay is redrawn from the real bird: a dull blue back, brighter barred wings and tail, the white wing bar and tail corners, the black necklace, a swept-back crest.',
                'It moves like a bird now: its head darts and holds, it blinks, flicks its tail, shifts its feet, and looks toward where you tap. Its crest lifts when something catches its eye.',
                'The weather no longer goes blank or keeps asking when the service says "too many requests": the last reading stays for up to three hours, and the next try waits.'
            ]
        },
        {
            v: '3.21', date: '2026-11-27', items: [
                'The blue jay has a life of its own: now and then it flies an arc across the top and lands somewhere, hops, preens, looks behind it or sings. It shivers when it is very cold, sleeps at night, and cheers when you save a session.',
                'Its menu has Sit still, for anyone who would rather it did not move.'
            ]
        },
        {
            v: '3.20', date: '2026-11-27', items: [
                'A blue jay perches beside the title. Tap it for a tip, the temperature in its own words, a blue jay fact, or to feed it. In the first-time guide it flies from step to step, then home to its perch.',
                'The Indoor + outdoor pill has a colour of its own: steel for indoor, ice for outdoor, a blend of the two for both.'
            ]
        },
        {
            v: '3.19', date: '2026-11-27', items: [
                'The City\'s Skate Lending Library stops are listed: 20 dates in December, with a free-skates tag on the sessions at each rink while the van is there.',
                'Indoor or outdoor is a pill beside your city now, always in view. In Filters it has a section of its own, with Distance and Order, right under Your age.',
                'A closure notice with no end date reads as a likely cancellation for 48 hours, then as Call to confirm. A notice that says when it ends is taken at its word.',
                'Shorter cards: notes that only repeated the price, "free" or "outdoor" are gone.'
            ]
        },
        {
            v: '3.18', date: '2026-11-27', items: [
                'Outdoor rinks open: their sessions carry an Outdoor tag. Each day lists its indoor sessions first, then its outdoor rinks, with a line at the top of the day to jump to them. Filters has Ice: Indoor + outdoor, Indoor, or Outdoor.',
                'An old closure notice no longer reads as a cancellation. When the City posted "closed" a while ago, named no end and still lists the session, the card says Call to confirm.',
                'Coca-Cola Coliseum\'s free community skates are listed (December 11 and 18, 6:00 to 8:30 pm), with skates and helmets lent on site.'
            ]
        },
        {
            v: '3.17.3', date: '2026-11-25', items: [
                'No red dot on ⋮ or Settings any more. A new version still shows its update banner.'
            ]
        },
        {
            v: '3.17.2', date: '2026-11-25', items: [
                'The calendar choice left Settings: the ▾ beside Calendar picks the week grid or a day planner view.',
                'Session times are a little lighter, so the title leads.'
            ]
        },
        {
            v: '3.17.1', date: '2026-11-24', items: [
                'Session titles are icy blue again: the one coloured thing on each card, so your eye lands on it first.'
            ]
        },
        {
            v: '3.17', date: '2026-11-24', items: [
                'Calmer colours, each with one job: blue for what you can tap or have chosen, gold for money, green for free or on now, red for cancelled, amber for a warning.',
                'The kinds of skating keep softer colours of their own, on their tags, pills and calendar blocks, with tag text easier to read in light mode.',
                'Age chips are grey, the rink pin is plain, and the coloured strip along the top is gone.'
            ]
        },
        {
            v: '3.16.5', date: '2026-11-24', items: [
                'The "tap ♡ to save" tip no longer sits on the first session. It shows once, after you have scrolled past a few.',
                'The day bar\'s words are easier to tap, and it never hides what has keyboard focus.'
            ]
        },
        {
            v: '3.16.4', date: '2026-11-24', items: [
                'Notices that do not affect skating (a building notice, an old closure) fold to one line. Tap one to read it.',
                'No more Home Screen card in the list. Add to Home Screen is in Settings.'
            ]
        },
        {
            v: '3.16.3', date: '2026-11-24', items: [
                'The day bar drops its ▾ arrows. The day, the date, the count and the weather are still each a tap away.'
            ]
        },
        {
            v: '3.16.2', date: '2026-11-24', items: [
                'The count and the weather sit at the right end of the day bar, always; the line above it is gone.',
                'A day you picked is named on the bar even when nothing is left on it (TUESDAY · NOV 24), never ANY DAY.',
                'Filter pills for a day, dates, an age and the like are a filled blue; the city pill keeps its colour.'
            ]
        },
        {
            v: '3.16.1', date: '2026-11-24', items: [
                'The bar above the list looks like the day headers again (TOMORROW · WEDNESDAY, NOV 25). Tap the day or the date. Once you scroll, the count and the weather drop into its right end.',
                'All is gold, like the prices of paid sessions; Free is green.',
                '⋮ is narrower and holds Feedback, Refresh and Settings.',
                'The city pill is back to its own colour.'
            ]
        },
        {
            v: '3.16', date: '2026-11-24', items: [
                'A simpler top: Feedback, a Free switch that says All or Free inside it, and ⋯ for Refresh and Settings.',
                'One bar stays at the top as you scroll: tap the day for another day, tap the date for a calendar (one day or a range), tap the count for the data options. The weather sits beside it.',
                'The "checked" time left the page. It is in the count\'s menu, beside Data status.',
                'Filter pills wear their colours: Leisure green, Figure purple, Hockey red, and Other a blend of the kinds it holds.',
                'Your age takes two lines in Filters instead of three.'
            ]
        },
        {
            v: '3.15.3', date: '2026-11-24', items: [
                'Distance and Order are out in Filters again, under Where, instead of folded under More options.',
                'Varsity Arena shows its price as $0–22.73: free for U of T members and students, a day pass for anyone else. A venue that does not publish its fee says Paid instead of $?.',
                'Every paid session\'s button looks the same: Details, for a venue\'s own page, is gold like Register.',
                'The status line warns only when toronto.ca or a city\'s own site is behind. A rink\'s own page being behind is in Data status, where it always was.'
            ]
        },
        {
            v: '3.15.2', date: '2026-11-24', items: [
                'Canlan\'s five rinks (York, Etobicoke, Scarborough, Oakville, Oshawa) now show their stick & puck, shinny and holiday skates too, not only public skating: about 150 more sessions a month, most of them stick & puck.',
                'Free only is a switch at the top of Filters now, beside the close button, and says how many paid sessions it hides.',
                'Age groups no longer disappear from Filters when your city or Free only leaves none of them: Figure\'s Adult group is back, at 0 when there is nothing for adults where you are looking.',
                'Your age is a box of its own instead of a box in the middle of a sentence.',
                'When the City lists one session twice with two end times (a holiday change), only the newer listing is shown.',
            ]
        },
        {
            v: '3.15.1', date: '2026-11-24', items: [
                'King\'s and Whitby\'s 55+ Skate sessions count as leisure skating now. They were filed under Other, as Ice Breakdancing.',
                'With Free only on, a kind of skating whose sessions are all paid says so in Filters, for example Stick & puck "+4 paid" beside a 0. In Toronto the only stick & puck is at U of T\'s Varsity Arena, which needs a day pass, so Free only hides it.',
            ]
        },
        {
            v: '3.15', date: '2026-11-24', items: [
                'King Township (the Zancor Centre, the Trisan Centre and the Nobleton Arena), Whitby (the Iroquois Park Sports Centre, the McKinney Centre and the Fieldgate Sports Complex, with the days the Town cancels) and U of T\'s Varsity Arena (drop-in skate, stick n puck, shinny, hockey, figure and family skating; non-members need a day pass) are in.',
                'Pickup (shinny) and Stick & puck always show under Hockey now. With only Toronto picked, Stick & puck reads 0 (the City has none) instead of the choice disappearing.',
                'Every city and every kind of skating stays in Filters again. In 3.14 a city with nothing left under your other filters dropped out of the list (with Free only on, Richmond Hill, Mississauga and others vanished); now it stays, at 0, and can still be picked.',
            ]
        },
        {
            v: '3.14', date: '2026-11-24', items: [
                'Aurora and Newmarket are in. Aurora: the Aurora Family Leisure Complex and the Aurora Recreation Complex (public, adult, senior and sensory skating, parent and child stick & puck, shinny), with the days the Town cancels. Newmarket: the Magna Centre and the Ray Twinney Recreation Complex (public skating, parent and tot, adult, figure, and shinny by age).',
                'Hockey\'s two kinds are ticks again, like everything else in Filters: Hockey on ticks Pickup (shinny) and Stick & puck; untick one to hide its sessions. The age groups under it count the kinds ticked, and an age group with nothing in them is not shown.',
                'The numbers in Filters now follow your cities, Free only, the day, the search box, your rinks and the distance: each one counts what you would actually see. Something you picked that has nothing left stays, at 0, so you can untick it.',
            ]
        },
        {
            v: '3.12.3', date: '2026-11-23', items: [
                'Ford Performance Centre\'s free Saturday community skates are in: 5:15 to 7:15 pm, courtesy of Ford, helmets required for 6 and under. The arena posts its month only as a picture, so the app now reads each new picture and checks every date against its weekday before listing anything.',
                'Hockey\'s kind is one tap: Any, Pickup (shinny) or Stick & puck. The age groups under it count only that kind, and an age group with nothing in it is not shown.',
                'A rink page that was edited after its hours were typed in no longer puts a warning on the schedule. The Data status page notes it quietly while the hours are checked again.',
            ]
        },
        {
            v: '3.12.2', date: '2026-11-23', items: [
                'Hockey now splits into Pickup (shinny) and Stick & puck. Under Filters, open Hockey to choose a kind, an age group or both ("Stick & puck, Youth"); the Hockey pill does the same. Your choice is remembered. Markham\'s Stick & Ring sessions are ringette, so they moved there.',
                'The "A newer version of the app is ready" bar no longer comes back every time you return to the tab. A part of the site that loads later was being counted as a new version.',
                'On Android phones in light mode, the button on the "Put Toronto Skating on your Home Screen" card was white text on a white button. It is a solid button now, readable in both themes.',
                'When a filter or the by distance calendar needs a spot, the question now shows inside Rinks & map, above the list, instead of a notice that covered the search box for a few seconds.',
                'YZD\'s Hangar Skate: its whole season is listed now (Dec 19 to Feb 15), not just the next four weeks. Its page gives no Christmas Day closure, so the Friday evening of Dec 25 is listed like the others. Outdoor ice, weather permitting: check its site before going.',
            ]
        },
        {
            v: '3.12.1', date: '2026-11-21', items: [
                'Searching in Rinks & map puts the best match first. Type "scarborough" and the rinks named for it lead (Scarborough Arena Gardens, Scarborough Village), then rinks with it elsewhere in the name, then a rink known by that name, then the rest of the area. It used to open on whichever rink in the district came first in the alphabet. Inside each group the nearest is first once you have set a spot.',
                'Typing there is much lighter. Rows are kept and moved, not rebuilt on every letter; the map waits until you pause, then adds or removes only the pins that changed and jumps there without the slow glide. A list longer than 80 rinks says so and asks for another letter.',
                'On an iPhone, tapping a search box or any other field no longer zooms the page in and leaves it there. Every field is now large enough that iOS has no reason to zoom, upright or sideways. A quick double tap on a button no longer zooms either; pinching still does.',
                'After the phone is turned sideways and back, or the keyboard closes, the app puts the page back in place by itself. And with the phone held sideways, Rinks & map shows the map and the list side by side: the list used to get a sliver under the map.',
                'Fewer false alarms on the Data status page. The server that reads the schedules is on Wi-Fi, and a few seconds without it in the middle of an update used to mark every remaining source as behind until the next update. It now waits for the connection, reads the source again, and gives any source that failed a second try before saying so.',
                'YZD\'s Hangar Skate hours are typed in by hand, because its site does not allow them to be read. The app now notices when YZD edits that page afterwards and says "its page was edited" on the Data status page until the hours have been checked again.',
            ]
        },
        {
            v: '3.12', date: '2026-11-21', items: [
                'Data status. The line under the filters is now two buttons. Tap "✓ checked" for a page listing every place the schedule comes from, when it was last read and how that went: the City\'s weekly file, its closure notices and live check, each board-run arena, the other Toronto rinks, then every other city. It follows your cities: with only Toronto picked you see Toronto\'s sources, with all cities you see everything, group by group. A source that could not be read no longer puts a banner on the schedule: the line turns to ⚠️ and says how many are behind.',
                'Winter-only rinks, each read from its own page and listed only once that page says so: Harbourfront Centre, The Bentway, Evergreen Brick Works, Mattamy Athletic Centre\'s community skates, YZD\'s Hangar Skate, Mississauga\'s Celebration Square and Brampton\'s sixteen outdoor rinks. Until they open they read "Not open yet" or "Opens Dec 12" in Rinks & map and on the status page, in the venue\'s own words. Out of season they are not read at all, so nothing fails all summer.',
                'All eight of Toronto\'s board-run arenas are accounted for. George Bell Arena\'s free weekly skates are in. McCormick is closed for renovations (its board is planning on September 2027), and Ted Reeve and North Toronto Memorial offer no public skating on their indoor ice. The status page says so for each, and their pages are re-read in case that changes.',
                'Other names. College Park is also the Barbara Ann Scott Ice Trail, Toronto Metropolitan University Square is Lake Devo, Alexandra Park is the Harry Gairey rink, and so on for about twenty-five places. Either name finds the rink in both search boxes, and the other name shows in brackets beside it.',
                'Eleven outdoor rinks were listed twice: the City files the rink and its park under separate numbers, a short walk apart, and only one of the two ever had sessions. Each is one rink now, so "No sessions" twins are gone from Rinks & map.',
                'Within 2, 5, 10 or 20 km. A new filter under Filters, More options: only sessions that close to your spot, with a pill you can tap to change or clear. Nearest first only reorders the list; this one narrows it. If no spot is set yet it asks for one and then applies by itself.',
                'A calendar picker. The ▾ beside Calendar chooses between the week grid and three day views: by time of day, by rink, and the new by distance, which sorts the day into bands around you (within 2 km, 2 to 5, 5 to 10, 10 to 20, farther). Each calendar has its own colour on the button, so you can tell which one you are in.',
                'Natural ice. Rinks & map has a new link listing the 48 parks where neighbours flood and shovel a rink in cold spells, nearest first once you set a spot. It has no hours and no open or closed on purpose: nobody reports either. The City still shows last winter\'s approved list and posts this winter\'s in December; the page here says which one it is and switches by itself.',
                'Two notices that were wrong on the page. Harbourfront\'s free-rental Saturdays showed under each Saturday before its rink had opened: they now wait for the rink. And George Bell\'s sessions would have read "Likely cancelled" because the City\'s page still carries its 2025 "Under construction" notice: since the arena\'s own site lists skating again, that notice shows as a grey note with both sides stated.',
            ]
        },
        {
            v: '3.11.2', date: '2026-11-21', items: [
                'The search box and the Filters button no longer run into each other on narrow phones or with large text (it showed up in Brave).',
                'A place typed in the schedule search, such as Scarborough, a street or a rink, carries over when you open Rinks & map: the list and the map open already narrowed to it.',
                'If the home server sends back a broken file, the app now falls back to the published copy by itself.',
            ]
        },
        {
            v: '3.11.1', date: '2026-11-19', items: [
                'Clearer notes when the City marks outdoor rinks closed for the season. It posts one such notice on every location in a district, indoor arenas included, so an open arena\'s sessions read "Still marked closed for the season". They now say "Only outdoor rinks are closed for the season. Indoor skating here is not affected", and Rinks & map no longer flags those arenas.',
                'At a place with both kinds of ice, the note names the one that is closed. At an outdoor rink before opening day it reads "Closed-for-the-season notice still up", which is what it is.',
            ]
        },
        {
            v: '3.11', date: '2026-11-13', items: [
                'Free skates: the City\'s Skate Lending Library is in the app. It is a van, run with Desjardins, that brings free skates, helmets and skating aids to one outdoor rink a day. When it is at a rink, the sessions it overlaps carry a ⛸ Free skates chip with the hours, the day\'s heading says where the van is, and Rinks & map shows each rink\'s next visit.',
                'The City has not posted this winter\'s stops yet (the van starts November 20). They will appear by themselves: the City\'s page is read several times a day.',
                'Rinks & map has a new link, "No skates? Where to borrow them free". It lists the van\'s stops and other free options, each checked on its own page: Harbourfront\'s free-rental Saturdays, The Bentway\'s free-rental Thursdays from January, College Park\'s opening day, and Burlington\'s Skate Hub.',
            ]
        },
        {
            v: '3.10.2', date: '2026-11-12', items: [
                'Rinks & map has one search box. Type a rink, an area like Scarborough, a street or a postal code: the list and the map narrow together as you type, and the map moves to what matched. The same text can be used as the spot to measure distances from, with one tap on the line under the box.',
                'Typing in that box no longer stutters. Each keystroke used to recount every session once per rink.',
                'Tidier controls there: a quiet clear ✕ that only appears once you have typed, "Forget this spot" as a small link, and a close button that no longer looks like a fourth filter.',
            ]
        },
        {
            v: '3.10.1', date: '2026-11-12', items: [
                'When the home server that feeds the app its freshest data is unreachable, alerts, rinks and live spots now come from the backup copy on the first paint. Before, a visit during an outage showed no alerts for up to a minute and no rink details at all. Once the server is back, an open app returns to it within ten minutes.',
            ]
        },
        {
            v: '3.10', date: '2026-11-11', items: [
                'Rink alerts are now read for meaning instead of matched on keywords. Each alert the City posts is read once into plain facts (is skating off, is it one pad of several, which days, which hours) and checked against the alert\'s own words before it reaches the app. A washroom or elevator notice is a grey building notice, not a rink alert. "Arenas both are closed" strikes the session through. A delayed opening counts as closed until opening day. An alert about the 11:30 skate no longer touches the evening one, and reduced hours are a warning, not a cancellation.',
                'Last season\'s "Closed for the Season" notices no longer strike through the new season. The City leaves them up all summer and lifts each one when the rink reopens, so on upcoming sessions they are a grey note, and yellow on the day itself if the notice is still up. A rink closed for the rest of the current season still shows as cancelled.',
                'Thirteen outdoor rinks that were listed as indoor (the Etobicoke park rinks, Earlscourt Park, the North Toronto outdoor rink) are tagged outdoor, so the Indoor/Outdoor switch and its counts are right for them.',
                'Fixed in the fallback rules: "November 2025" was read as November 20, reopening "tomorrow" was missed, and a closure label on a building notice could cancel sessions the text said would go ahead.',
            ]
        },
        {
            v: '3.9', date: '2026-10-24', items: [
                'Rink alerts: an alert that names its own end (a reopening date, "until", "today", one dated closure) is over after that day. For four days it shows as a grey heads-up worth a call, then says nothing. Alerts with no end ("closed for repairs until further notice") stay as long as the City posts them. A likely-cancelled session now strikes through its time and countdown too.',
                'Phones: taps no longer land on the row below. Pull-to-refresh ignores touches that start on a button and no longer twitches on finger jitter; the Filters sheet keeps its scroll position and honours the row under your finger; long menus (weather, cities) scroll instead of closing; the sheet fits browsers with a bottom address bar.',
                'Rinks & map: a city picker, the list follows the Indoor/Outdoor switch and the two counts agree, the map jumps to your location the first time you share it, and the "only this rink" pill is green.',
                'Settings → Identity: Export for another device copies and downloads a backup (chat key, settings, saved sessions, my rinks, muted people, private groups) to paste into Import elsewhere.',
                'The feedback button shows the dev an unread badge and a tap-to-open toast, with a nudge to switch notifications on. At the end of the day the list says so and offers tomorrow.',
            ]
        },
        {
            v: '3.8', date: '2026-10-09', items: [
                'The community code (chat, guides, the feedback sheet: about 360 KB) is no longer part of every visit. It loads the first time you switch a section on, follow an invite or open the feedback sheet, and the app keeps it cached so later loads are instant and always the latest version. A schedule-only visit opens no connections at all, and switching both sections off closes them.',
                'Chats: react to messages (👍 ❤️ 😂 🔥 🙏 ⛸️), unsend your own, load earlier history, @mention people (they get a highlight and, if they turned Notify on in Settings, a system notification while the tab is in the background), multi-line messages with Shift+Enter, day separators and grouped messages, an offline banner, and "here now" counts that mean people in that room right now.',
                'Under the hood: messages that could not be sent go out by themselves when the relays are back, two tabs of the site no longer overwrite each other\'s history, chat storage sheds old photos before it runs out of room, and phones that come back from the background re-check their connections.',
                'Every ⋯ menu has a header with what it is about and a ✕ to close it (on a phone there was nowhere to tap away). The ↻ button now also checks whether the app itself is out of date and reloads it; an installed app that has sat open for a while shows an Update bar instead of running old code forever.',
                'Rink alerts that name their own end ("re-opening on Monday, September 28") no longer mark later sessions as likely cancelled; they show as a note that the City has not cleared the alert yet.',
            ]
        },
        {
            v: '3.7', date: '2026-10-07', items: [
                'Three more Toronto arenas: Larry Grossman Forest Hill Memorial Arena ($3 pleasure skate, October to April), Leaside Memorial Community Gardens (free adults-only and all-ages skates, figure ticket ice) and William H. Bolton Arena (free public, adults-only and parent-and-tot skates). These are board-run City arenas with no live feed, so their schedules are read from their own websites, like Moss Park.',
                'Skate rentals: a ⛸ Rentals chip on sessions at rinks whose own website says they rent skates (with the price when posted), and No rentals where the site says so. Rinks & map lists rentals, admission and helmet rules per rink. Every fact is a sentence quoted from the venue site (hover or tap the chip to read it), re-checked monthly; anything a site does not say stays blank.',
                'Leaside\'s figure skating ticket ice and adult shinny now come from PickupHub, the arena\'s registration system: exact dates and pads, spots left (say 20/22), Full, and when registration opens, refreshed every ten minutes.',
                'Rinks & map: tap a rink in the list and the map flies to its pin and opens it. Your saved location is a pulsing You marker, and the map opens centred on it.',
            ]
        },
        {
            v: '3.6', date: '2026-09-25', items: [
                'Filters: an Other group (Ice Breakdancing, Adaptive, Ringette, Speed) sits with Leisure, Figure and Hockey, and first-time visitors start with Toronto, Leisure, Figure and Other. Adaptive programs are caught properly now ("Adapted Leisure Skate", "Sensory Skate", "Sledge Shinny" used to land under Leisure or Hockey).',
                'Your age is its own filter section, no longer folded away, and the pill reads "19 years old" (the sessions a 19-year-old can join) so it cannot be mistaken for an age group.',
                'The top-bar switch says Show paid. The status line says "checked 8:11 AM" so nobody reads it as the clock. The official-page link on every card is a visible toronto.ca (or venue) chip.',
                'Rinks and map: a Clear button forgets your saved location. On phones a one-time card explains how to add the app to your Home Screen; it also lives in Settings next to the QR code. If an already-installed copy shows a blurred top edge on iOS 26, remove the icon and add it again (iOS reads the setting only when the icon is created).',
                'Report bug or feedback sits in the top bar beside Show paid (both stacked to fit). The sheet opens with three quick templates (wrong time or rink, something broke, an idea), takes a pasted or dropped screenshot on a computer, and keeps the technical context out of your view; the dev sees it. Private, over the site\'s own relay, kept 90 days.',
                'Installed iOS app: iOS 26 paints a frosted band under the status bar that no setting turns off, so the top bar now starts below it and the band blurs a flat colour instead of the title.',
                'Private threads follow the key: importing or resetting the identity archives the old key\'s threads and starts the new key clean (the relay replays its last 30 days). Settings shows which key the device holds and whether the dev inbox is on; Reset identity keeps saved sessions and settings.',
                'The dev inbox receives even when Allow DMs is off in Privacy (importing the dev key switches it on and says so).',
                'Paid sessions now show by default with their price; the top-bar switch is a green Free only. The Filters sheet has the same switch.',
                'A rink alert that names one pad and a building notice that names the same pad no longer add up to "likely cancelled": the session runs on the other pad. Building-wide closures do cancel. Stale "cancelled today" notices only count on the day they were posted.'
            ]
        },
        {
            v: '3.5', date: '2026-09-15', items: [
                'Calendar: a tap-to-jump day strip with counts (and a visible way to swipe on phones) and week arrows that say Week. Every session is its own block.',
                'Add to calendar just opens your calendar: iPhone, iPad and Mac get a real .ics from the home server (Apple Calendar), Android gets Google Calendar, other desktops still pick. Saved sessions vanish once they have ended, and the reminder card lists every saved session of that day.',
                'First visit now plays the 54-second guide (pause and skip on the card). The weather emoji is back.',
                'Rink list rows show the street address, so Baycrest Arena and Bayview Arena stop looking like twins.',
                'Rink alerts that name one pad of a two-pad building ("Rink 1 is closed") now say the session likely runs on the other pad instead of "likely cancelled". Thanks to a skater who called Don Montgomery to check.',
                'Data resilience: the app checks which copy is fresher (home server or GitHub) before loading, so a power cut at home never serves stale data.',
                'Session cards are two lines again: the rink name is the directions link (📍), the ℹ️ beside it opens the official page, and the type badge got its capitals and emoji back with the ages as a pill. A one-time hint on the heart shows that sessions can be saved.',
                'Calendar: the lit day chip follows the day you are looking at (today on wide screens) instead of sticking to Monday. The Schedule label only shows when Guides or Chats are on.',
                'The calendar legend lists only the types and states in the week on screen. (The folded "time blocks" of crowded days were tried and removed: every session is a block again.)',
                'Filters sits beside the search box. A Show all button ends the list. Bigger ♡ and ⋯. The rink note moved onto the rink line (📝) and the official-page icon is a plain 📄.',
                'Postal codes work in the locator: exact when OpenStreetMap knows the code, otherwise the postal area, marked approximate. The guide has a Back button. The saved-day card shows time ranges, durations, distance and any rink alert.',
                'Fixed: the page flickering with black patches in Safari (the heart nudge animated a shadow; it now animates a ring that costs the browser nothing). Settings writes that change nothing no longer re-render the schedule.',
                'Calendar 2.0 (experimental, Settings → Display): a day planner anyone can read. Pick a day; it is split into Morning, Afternoon and Evening, and every session is one plain line: time, rink, then kind, ages and price, with a heart to save it. By rink groups the same lines under each rink, yours first. Ended sessions fold away.',
                'The official-page link on each card is a small globe in the text colour instead of an emoji. The Filters sheet applies every change immediately; its big button is now Done, and the x closes it the same way.'
            ]
        },
        {
            v: '3.4', date: '2026-09-14', items: [
                'Calmer first visit: no welcome form. New visitors start on Toronto leisure and figure skating, get the 20-second tour with a big Skip, and can turn Guides and Chats on in Settings whenever they like.',
                'Filters, redesigned: three main types with an obvious Ages button under each, the day and city chips, then a More section for age, ended sessions, saved-only and order. Selected chips are readable in dark mode again.',
                'Top bar now holds Refresh and the Paid switch. The third button is a List / Calendar switch, so it is always clear which view you are in and how to get back.',
                'Sessions read cleaner: fewer icons, plain "Map" and "toronto.ca" links, prices as price tags, notes that wrap, and alert text that is never cut off.',
                'The city pill is a picker: tap it to choose one or more cities, tap the x to go back to all. The map and rink list follow the same city choice.',
                'Rinks and map: your rinks sit in their own section at the top with a count, and any session card can add its rink to your list from the more menu.',
                'toronto.ca is the ground truth now: a City session that toronto.ca no longer lists is hidden instead of flagged, and sessions toronto.ca lists that the weekly export lacks are added. The counts live in the status line popover.',
                'Settings regrouped into Display, Learn and share, and Community, with one button style throughout. Modals dim the page without changing its colour.',
                'Type labels: Adapted is now Adaptive, and the leftover category is Ice Breakdancing.'
            ]
        },
        {
            v: '3.3', date: '2026-09-14', items: [
                '🏙️ Four more towns: Stouffville (Clippers Sports Complex + Stouffville Arena), Ajax (Community Centre), Oshawa\'s city arenas (Delpark Homes Centre, Donevan Recreation Complex) and Pickering (Chestnut Hill Developments Rec Complex, Don Beer Arena) — Pickering\'s public skates are free',
                '📄 Stouffville and Ajax publish their schedules as PDFs and Pickering as a web table, so those rows are marked unverified and drop the dates their towns list as cancelled; Oshawa comes from its booking system',
                '🏷️ Vaughan\'s note now says what the city says: fees are resident prices with a 20% non-resident surcharge — ask at the desk'
            ]
        },
        {
            v: '3.2', date: '2026-09-14', items: [
                '🧘 A calmer schedule: one search box, three buttons (Filters · Rinks & map · Week), your active filters as removable pills, and one quiet status line — instead of eight rows of controls',
                '🎛️ Filters that remember: pick Leisure → adult / older adult / child & family / youth, same for Hockey, Figure and the rest; choose cities (Toronto, Markham, Vaughan, Mississauga…), a day, your rinks, paid venues, and the order — all saved on this device',
                '🗺️ Rinks & map is one view now: use your current location or type an address, see the nearest rinks listed beside the map with distances and session counts, star the ones that are yours',
                '📅 Sessions are grouped under day headers (Today, Tomorrow, …) so rows carry less text',
                '🏙️ City labels everywhere, and Vaughan sessions say plainly that they are free for Vaughan residents only',
                '🧹 Cut: the vote button, the new-skater question, desktop notifications, the winter banner, the muted list in Settings, the version chip and name pill up top. What\'s new lives in Settings; the tab bar hides when only the schedule is on'
            ]
        },
        {
            v: '3.1', date: '2026-09-14', items: [
                '🔎 Live cross-check against toronto.ca: every City session in the next two weeks is now verified against that rink\'s LIVE schedule on toronto.ca. The City\'s weekly data export lags its live system — a Malvern "Leisure Skate" the City had dropped stayed listed for days and someone travelled for nothing. Dropped sessions are struck out with a red flag, and every City row links to its toronto.ca page so you can verify yourself',
                '📆 Add to calendar opens your calendar app: Google Calendar, Outlook, or an .ics for Apple — rink address, price and links pre-filled',
                '🌡️ Weather chip: tap it to pick a spot (Scarborough, North York, Markham, Mississauga…) or follow your 📍 location',
                '🗺️ Map button right in the schedule toolbar — pins, distances from your chosen spot, free scroll and pinch',
                '🛡️ Moderation is your choice: the third-party profanity check for public rooms and guides can be switched off in Settings (the on-device word list always runs). Public rooms say so above the message box; DMs and private groups never leave your device',
                '👻 Invisible mode now truly hides you — sending a message no longer flips you back to "online" for everyone else',
                '📱 Pull down to refresh in the installed / home-screen app',
                '💲 Paid-only rinks (e.g. Markham) no longer read "0 sessions" while Paid is off — pickers show "N paid", and picking such a rink turns Paid on for you',
                '🎟 Fixed the "-1 spots left" badge on Canlan sessions',
                '🏒 More rinks: Canlan Etobicoke, Scarborough, Oakville & Oshawa (paid public skates), and six more cities via their official feeds — Mississauga (10 arenas), Brampton (7), Oakville (7), Burlington (7), Vaughan (5, free!) and Richmond Hill\'s Ed Sackfield Arena. Markham no longer loses sessions to a booking-page quirk, shows the adult price instead of the family ticket, and all six Markham venues are on the map at their real coordinates',
                '▶️ New auto-playing 60-second guide with highlighted regions, next to the quick tour — Skip is always one tap away',
                '⚡ The site\'s own relay joins the pool alongside the public ones, gated by the same proof-of-work — chats and guides no longer depend on public relays alone'
            ]
        },
        {
            v: '3.0', date: '2026-08-04', items: [
                '🗺️ Interactive rink map — every rink as a pin, free scroll & pinch, distances from your 📍 spot, tap a pin for sessions/alerts/actions (find it via Near me)',
                '🏒 New city: Markham! Angus Glen drop-in skating (official booking data, prices & real age limits included) — more Markham venues are one config line away',
                '🌡️ Live temperature chip in the schedule header (feels-like included) so you dress right — follows your saved location',
                '🌳 Winter-ready: when the city\'s outdoor rinks come back (Nov–Apr), a banner appears and the map grows an Outdoor filter — it wakes up on its own',
                '💲 Shared sessions in chat now show a Paid badge with the exact price — nobody shows up surprised',
                '👻 Privacy: go Invisible (never listed as online) and switch DMs off entirely — both in Settings',
                '📱 QR code in Settings to beam the site to any phone; plus a replayable 20-second tour for newcomers (big Skip, promise)',
                '🔍 Fine print added: what gets checked by third-party moderation (public rooms only — DMs never leave your device) and data attributions'
            ]
        },
        {
            v: '2.9', date: '2026-08-04', items: [
                'Service alerts are now genuinely live on every open page: tabs, phones and installed bookmarks re-check every ~5 minutes AND the instant you come back to the app — no more "loaded this morning, blind all day"',
                'The alert checker runs twice as often (every 15 min) and stamps a heartbeat, so the site can tell "no alerts" apart from "checker is down"',
                'You can SEE alert freshness now: "· alerts 1:13 PM" next to the update stamp, and a loud warning banner if the feed hasn\'t checked in for hours',
                'Alert matching hardened against the city renaming categories (today\'s cancellation used a different label than July\'s did)'
            ]
        },
        {
            v: '2.8', date: '2026-07-17', items: [
                'Desktop no longer has a dead strip to the right of Chats — all three columns stretch to fill the window',
                'Short messages ("ok", "see you") now sit under the sender\'s name like every other message, not beside it',
                'Small chat consistency pass: nameless senders show as "Skater" instead of a lone dot, and the "new messages" pill clears the taller message box'
            ]
        },
        {
            v: '2.7', date: '2026-07-17', items: [
                'Phone chat fixes: tapping the message box no longer zooms the page (and crops the send arrow)',
                'The group name isn\'t covered by "#CODE • connected · N here now" anymore — status sits neatly under the title',
                'Busy rooms show 2 members + a "+N more" button instead of flooding the screen with name chips'
            ]
        },
        {
            v: '2.6', date: '2026-07-17', items: [
                'Theme defaults to Auto again — dark mode passed inspection 😎',
                'Fixed: sharing a session into a group chat now appears in YOUR chat instantly too (it was only visible to everyone else — classic missing local echo)',
                '"N paid hidden" is honest now: it respects every filter, so Hockey-only or a paid-free day shows no phantom hint (the Paid toggle hides too when it would do nothing)',
                'Cancelling the "refresh again?" prompt no longer claims anything was refreshed',
                'Share moved into the 📋 menu (one less icon per row) and only appears when Chats are enabled'
            ]
        },
        {
            v: '2.5', date: '2026-07-17', items: [
                'Dark mode got a real design: a "night rink" theme — deep ice-blue surfaces with actual depth, glowing cyan accents, calm chips, native dark controls and scrollbars',
                'The site now defaults to light; Auto (follow your device) and Dark are one tap away in Settings → Appearance',
                'Your phone\'s status bar / browser chrome now matches the theme'
            ]
        },
        {
            v: '2.4', date: '2026-07-17', items: [
                'Dark mode actually looks good now — titles, filter pills, tags and badges all re-tuned for contrast instead of glowing pastels',
                'New visitors start schedule-only: Guides & Chats are opt-in on the welcome screen (nothing connects to the network until you say so)',
                'Settings got a clear split: app preferences up top, community features boxed in an orange "powered by Nostr ⚡" card',
                'Rink pickers now show session counts — each location in My rinks says how many upcoming sessions it has, and "All rinks (N)" counts active locations (both follow the Paid toggle)',
                'Clearer words: "Calendar" instead of "Week", "Show past", and 📍 is back on "Near me"'
            ]
        },
        {
            v: '2.3', date: '2026-07-17', items: [
                'Cleaner look for every age: buttons say what they do in words (Refresh, List/Week, Near me…) instead of mystery icons',
                'Countdown card for your saved sessions — "starts in 2h 15m" ticks live at the top of the schedule; tap it to jump there',
                'Calendar legend now explains the colors and states in plain words',
                'Filters got smarter: empty categories (Speed, Ringette… until outdoor season) hide themselves; the Paid toggle only appears when your current rink view actually has paid sessions; Saved shows a live count',
                'Age picker spells out the ranges: Kids (≤12), Teens (13–17), Adults (18+), Seniors (60+)',
                'Dark mode moved into Settings as Auto / Light / Dark (follows your device on Auto)',
                'Vote button no longer vanishes without a group — it now explains how voting works',
                'Home-screen app polish: safe-area padding for notches, and the sort dropdown no longer gets cut off on phones'
            ]
        },
        {
            v: '2.2', date: '2026-07-17', items: [
                '🎟 LIVE spots-left on paid sessions (e.g. "197/200 spots" at Canlan York) — fetched straight from the venue\'s registration system every few minutes',
                '📲 Install as an app! Add to your home screen (CN-Tower-on-a-skate icon 😌) — the last-loaded schedule even works offline at the rink',
                '👶🧒🧑🧓 Age filter got quick picks: Kids / Teens / Adults / Seniors, plus an exact-age option',
                '🔎 Search now also matches street addresses and postal codes',
                '🚑 If the schedule data ever goes stale (auto-updater down) or a venue feed fails, a warning banner now says so instead of quietly showing old times',
                '🪶 Schedule-only setups (Guides & Chats hidden) now skip the chat network entirely — fewer connections, less data',
                '🧹 Fixed: setup-screen checkboxes were huge and squished their text off-centre; page title unified to "Toronto Skating"'
            ]
        },
        {
            v: '2.1', date: '2026-07-16', items: [
                '🏒→🚫 Ball hockey (a gym sport!) no longer clutters the ice-skating list',
                '🎨 Calendar sessions are now color-coded by type — same colors as the list badges (hockey red, figure blue, leisure green…)',
                '👤 Age labels make sense now: "Adults 19+", "Ages 8–12", "Up to 12" — and the age filter works on every row',
                '🪖 Moss Park Arena ℹ️ note: CSA-approved helmet mandatory, kids ≤7 accompanied by an adult',
                '👁️ Guides & Chats can be hidden — toggle them in ⚙️ Settings; new visitors get a one-time setup screen'
            ]
        },
        {
            v: '2.0', date: '2026-07-16', items: [
                '🚨 Live service alerts from toronto.ca — sessions at closed rinks are flagged, other alerts show a warning with the city\'s note',
                '🏒 New venues: Moss Park Arena (free public skate) and Canlan York (NFP Athletic Centre, $5 public skate)',
                '💰 Paid sessions toggle — hidden by default, gold-highlighted with the price when shown',
                '🗓️ Week calendar view — plan your week; saved sessions glow',
                '📍 Closest-rink finder — share location or type an address/postal code',
                '⭐ My rinks — pick your usual spots and filter everything to them',
                '⏱️ Times now follow Toronto time on any device; "Starts in 25m" / "On now · 40m left" chips; ended sessions auto-hide',
                '❓ Scraped schedules (Moss Park) are marked UNVERIFIED — call/check the website before heading out'
            ]
        },
        {
            v: '1.0', date: '2026-06-20', items: [
                'City drop-in schedule, guides, group chats & DMs, favourites, dark mode'
            ]
        }
    ],

    /* ---------- Top-level views (tabs + panels) ----------
       visKey = the SkateSettings boolean that shows/hides the section
       (Programs has none — the schedule is always on). */
    views: [
        { id: 'programs', label: 'Schedule' },
        { id: 'guides',   label: 'Guides', visKey: 'showGuides' },
        { id: 'chats',    label: 'Chats', badgeId: 'chats-badge', visKey: 'showChats' }
    ],

    // Settings → Sections toggle buttons (independent, not radio)
    sectionToggles: [
        { id: 'showGuides', seg: 'Guides' },
        { id: 'showChats',  seg: 'Chats' }
    ],

    // Settings → Privacy toggle buttons (nostr box). `on` = the settings
    // value that renders the button ACTIVE (DMs are opt-out false). v3.48: Invisible went with presence.
    // v3.48: chat text size (Settings → Display)
    chatTextSizes: [{ id: 'm', seg: 'Normal' }, { id: 'l', seg: 'Large' }, { id: 'xl', seg: 'Larger' }],
    privacyToggles: [
        { id: 'dmsAllowed',       seg: 'Allow DMs',   on: true, default: true },
        // third-party profanity APIs for PUBLIC rooms + guides (the on-device
        // word list is mandatory and always runs; private text never leaves)
        { id: 'remoteModeration', seg: 'Cloud filter', on: true, default: true },
        // v3.8: system notifications for DMs and @mentions while the tab is in the background
        { id: 'notifyDesktop',    seg: 'Notify',       on: true, default: false },
        // v3.46: what a notification shows: off = "New message" only, no name, no words
        { id: 'notifyPreview',    seg: 'Previews',     on: true, default: true }
    ],

    // Canonical URL the QR code + share links point at (location.href
    // would leak localhost/dev paths into shared codes).
    siteUrl: 'https://sunmoonron.github.io/skate/',

    // Alternate origin for the data JSONs (skating-programs, rinks, alerts,
    // live-check, meta): the home server refreshes them every 10 to 30
    // minutes (dell-nix modules/skate-data.nix) instead of GitHub's few
    // cron runs a day. SkateAPI falls back to the committed same-origin
    // copies on any failure (see api.js), so the GitHub cron stays the
    // safety net. null = committed copies only.
    dataBase: 'https://skate-data.ronishbhatt.com/projects/data',

    /* ---------- Weather chip spots (tap the chip to pick) ---------- */
    // 'auto' = your saved 📍 location when set, otherwise central Toronto.
    weatherSpots: [
        { id: 'toronto',      label: 'Downtown Toronto', lat: 43.6532, lng: -79.3832 },
        { id: 'scarborough',  label: 'Scarborough',      lat: 43.7764, lng: -79.2318 },
        { id: 'northyork',    label: 'North York',       lat: 43.7615, lng: -79.4111 },
        { id: 'etobicoke',    label: 'Etobicoke',        lat: 43.6205, lng: -79.5132 },
        { id: 'eastyork',     label: 'East York',        lat: 43.6913, lng: -79.3277 },
        { id: 'markham',      label: 'Markham',          lat: 43.8561, lng: -79.3370 },
        { id: 'vaughan',      label: 'Vaughan',          lat: 43.8372, lng: -79.5083 },
        { id: 'richmondhill', label: 'Richmond Hill',    lat: 43.8828, lng: -79.4403 },
        { id: 'mississauga',  label: 'Mississauga',      lat: 43.5890, lng: -79.6441 },
        { id: 'brampton',     label: 'Brampton',         lat: 43.7315, lng: -79.7624 },
        { id: 'pickering',    label: 'Pickering / Ajax', lat: 43.8384, lng: -79.0868 },
        { id: 'oshawa',       label: 'Oshawa',           lat: 43.8971, lng: -78.8658 },
        { id: 'oakville',     label: 'Oakville',         lat: 43.4675, lng: -79.6877 },
        { id: 'burlington',   label: 'Burlington',       lat: 43.3255, lng: -79.7990 }
    ],

    /* ---------- Quick tour (spotlight steps; missing/hidden targets auto-skip) ---------- */
    // `sec` = how long the auto-playing guide lingers on the step.
    tourSteps: [
        { sel: '#search-input',          title: 'Search',                text: 'Type a rink, a city or a session name. Results filter as you type.', sec: 4 },
        { sel: '#btn-filters',           title: 'Filters',               text: 'Leisure, figure and hockey with their age groups, a day, cities, your rinks and the order. Your picks are remembered on this device.', sec: 6 },
        { sel: '#active-filters',        title: 'Your active filters',   text: 'Each pill is one filter. Tap the x to remove it. Tap the city pill to pick other cities.', sec: 5 },
        { sel: '#btn-rinks',             title: 'The map',               text: 'Every rink on a map, with the same filters as the list. Set your spot to see what is within 2, 5 or 10 km, and star the rinks that are yours.', sec: 6 },
        { sel: '#view-seg',              title: 'List, calendar, map',     text: 'The same sessions as a list, a calendar or a map. With Calendar on, four tabs appear under it: the week, or one day by time, by rink or by distance.', sec: 5 },
        { sel: '#btn-free',              title: 'Free only',             text: 'All shows everything with its price. Slide it to Free to keep only the free sessions.', sec: 4 },
        { sel: '#day-bar',               title: 'Day and dates',         text: 'Tap the day for another day, or the date for a calendar: one day, or a range. The count at its right end has the data options.', sec: 6 },
        { sel: '#program-list .program-item', title: 'A session',        text: 'Time, rink, ages and price. The rink\'s name opens its official page, the one the staff go by. Directions is under it, with Call where the City lists a number. The star adds the rink to My rinks; the heart saves the session.', sec: 7 },
        { sel: '#program-list .btn-copy', title: 'More',                 text: 'Copy the details, add the session to your calendar, share it into a chat, or add this rink to your rinks.', sec: 5 },
        { sel: '#weather-chip',          title: 'Dress for it',          text: 'Live temperature. Tap it to pick a spot, from Scarborough to Mississauga.', sec: 4 },
        { sel: '#btn-more',              title: 'More',                  text: 'Feedback, Refresh, and Settings: theme, time format, sharing, the community sections and privacy. Enjoy the ice.', sec: 4 }
    ],


    /* ---------- Programs panel ---------- */
    // Filter chips. `keywords` drive the generic matcher; `special` ids get
    // custom handling ('all' = no filter, 'favorites' = saved list).
    // Age/audience sub-types inside each category (classified from the
    // session's title and age bounds — see P.subType in app.js). Order = UI order.
    subTypes: [
        { id: 'all',   label: 'All ages' },
        { id: 'child', label: 'Child & family' },
        { id: 'youth', label: 'Youth' },
        { id: 'adult', label: 'Adult' },
        { id: 'older', label: 'Older adult 55+' },
        { id: 'women', label: 'Women & girls' }      // v3.47: not offered as an age group any more; a switch under them (app.js womenOn)
    ],
    // v3.12.2: hockey also splits by kind, read from the session's title: stick & puck
    // (practice with a stick and a puck, no game) or pickup (shinny, pick-up games).
    // It combines with the age groups: "Stick & puck, Youth".
    hockeyKinds: [
        { id: 'pickup',    label: 'Pickup (shinny)', short: 'Pickup' },
        { id: 'stickpuck', label: 'Stick & puck',    short: 'Stick & puck' },
        { id: 'other',     label: 'Other hockey',    short: 'Other' }
    ],
    // City order in the Filters sheet (anything else sorts after, A–Z).
    cityOrder: ['Toronto', 'Markham', 'Vaughan', 'Richmond Hill', 'Stouffville', 'Aurora', 'Newmarket', 'King', 'Mississauga', 'Brampton', 'Oakville', 'Burlington', 'Pickering', 'Ajax', 'Whitby', 'Oshawa'],

    // Activity categories (Filters → Type). The keyword matcher classifies
    // each session; sessions matching nothing fall into 'other'.
    programTypes: [
        // Leisure keywords cover every city's naming: Toronto "Leisure Skate",
        // Canlan/Brampton "Public Skate", Markham "Recreational Skate",
        // Oakville "Recreation Skate", Mississauga "Fun Skate" / "Adult &
        // Older Adult Skate", Vaughan "Skating - Unsupervised", Burlington
        // "Skate 19+" / "Sensory Skate", Richmond Hill "Public Skating".
        { id: 'leisure',   label: 'Leisure',   keywords: LEISURE_WORDS },
        { id: 'hockey',    label: 'Hockey',    keywords: ['shinny', 'hockey', 'stick'] },
        { id: 'figure',    label: 'Figure',    keywords: ['figure', 'ticket ice'] },
        { id: 'speed',     label: 'Speed',     keywords: ['speed'] },
        { id: 'adapted',   label: 'Adaptive',  keywords: ['adapted', 'adaptive', 'sensory', 'sledge'] },
        { id: 'ringette',  label: 'Ringette',  keywords: ['ringette', 'stick & ring', 'stick and ring'] },
        { id: 'other',     label: 'Ice Breakdancing', keywords: [] }   // everything that is none of the above
    ],

    // Activity → badge tag. First keyword hit wins (order matters).
    // `emoji` shows on the row badge only (the legend and pills stay plain).
    // Order matters: the first keyword hit wins, so the adaptive programs
    // ("Adapted Leisure Skate with Family", "Sensory Skate", "Sledge Shinny")
    // are tested before leisure and hockey would claim them.
    activityTags: [
        { keywords: ['adapted', 'adaptive', 'sensory', 'sledge'], cls: 'adapted', label: 'Adaptive', emoji: '♿' },
        { keywords: ['ringette', 'stick & ring', 'stick and ring'], cls: 'ringette', label: 'Ringette', emoji: '🥏' },
        { keywords: ['shinny', 'hockey', 'stick'], cls: 'hockey',  label: 'Hockey',   emoji: '🏒' },
        { keywords: ['figure', 'ticket ice'],    cls: 'figure',   label: 'Figure',   emoji: '⛸️' },
        { keywords: ['speed'],                   cls: 'speed',    label: 'Speed',    emoji: '⛸️' },
        { keywords: LEISURE_WORDS,               cls: 'leisure',  label: 'Leisure',  emoji: '⛸️' },
        { keywords: ['breakdanc', 'break danc'], cls: 'other',    label: 'Breakdancing', emoji: '🕺' }
    ],

    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],

    // Sort orders for the programs list. 'near' needs a saved location —
    // picking it without one opens the locator first. Labels stay short
    // so the select never truncates on narrow phones.
    sortOptions: [
        { id: 'time', label: 'Soonest', title: 'Order by start time' },
        { id: 'near', label: 'Nearest', title: 'Order by distance from your location' }
    ],

    // Appearance (Settings): Auto follows the device's light/dark preference.
    themes: [
        { id: 'system', seg: 'Auto' },
        { id: 'light',  seg: 'Light' },
        { id: 'dark',   seg: 'Dark' }
    ],

    /* ---------- Per-location footnotes (keyed by city Location ID) ---------- */
    // Shown as a tappable ℹ️ next to the location name.
    locationNotes: {
        '712': 'Don Montgomery has a live rink-info TV on site. The lobby screen shows today\'s actual ice times, worth a glance when you arrive.',
        '3491': 'Moss Park Arena: a CSA-approved helmet is mandatory for all public skaters, and kids 7 and under must be accompanied on the ice by an adult.'
    },

    /* ---------- Data-source hints (keyed by program.Source) ---------- */
    // `site` = the short name shown on the per-row "verify" link.
    sourceInfo: {
        'city':        { city: 'Toronto', label: 'City of Toronto', verified: true, site: 'toronto.ca' },
        'canlan-york': { city: 'Toronto', label: 'Canlan Sports (York)', verified: true, site: 'Canlan',
                         note: 'Third-party paid venue. Register on their site; sessions can sell out or change.' },
        'canlan-etobicoke':   { city: 'Toronto', label: 'Canlan Sports (Etobicoke)', verified: true, site: 'Canlan',
                         note: 'Third-party paid venue. Register on their site; sessions can sell out or change.' },
        'canlan-scarborough': { city: 'Toronto', label: 'Canlan Sports (Scarborough)', verified: true, site: 'Canlan',
                         note: 'Third-party paid venue. Register on their site; sessions can sell out or change.' },
        'canlan-oakville':    { city: 'Oakville', label: 'Canlan Sports (Oakville)', verified: true, site: 'Canlan',
                         note: 'Third-party paid venue. Register on their site; Senior Skate is listed at $0.' },
        'canlan-oshawa':      { city: 'Oshawa', label: 'Canlan Sports (Oshawa)', verified: true, site: 'Canlan',
                         note: 'Third-party paid venue. Register on their site; sessions can sell out or change.' },
        'markham':     { city: 'Markham', main: true, label: 'City of Markham', verified: true, site: 'markham.ca',
                         note: 'Official Markham booking data. Prices vary by age ($0 for some groups); most drop-ins open for booking 21 hours before the start.' },
        'vaughan':     { city: 'Vaughan', main: true, label: 'City of Vaughan', verified: true, site: 'vaughan.ca',
                         note: 'Official Vaughan booking data. Drop-in skating and shinny are free for Vaughan residents (proof of address). The city adds a 20% non-resident surcharge to its fees, so non-residents should ask at the desk. Ticket Ice figure skating $10.50.' },
        'richmondhill': { city: 'Richmond Hill', main: true, label: 'City of Richmond Hill', verified: true, site: 'richmondhill.ca',
                         note: 'Official Richmond Hill calendar (Ed Sackfield Arena). Adult $5.90 skate, $8.70 shinny, figure and stick and puck; tickets at the arena desk from 30 minutes before.' },
        'brampton':    { city: 'Brampton', main: true, label: 'City of Brampton', verified: true, site: 'brampton.ca',
                         note: 'Official Brampton booking data. Adult $2.96 plus tax, child and youth $2.15, residents 65 and over free; registration opens 25 hours ahead for residents.' },
        'oakville':    { city: 'Oakville', main: true, label: 'Town of Oakville', verified: true, site: 'oakville.ca',
                         note: 'Official Oakville booking data. Adult $5.38, child, youth and 65 plus $4.31 (plus tax); members $0.' },
        'burlington':  { city: 'Burlington', main: true, label: 'City of Burlington', verified: true, site: 'burlington.ca',
                         note: 'Official Burlington booking data. Flat $3.50 per skate; pass holders $0.' },
        'mississauga': { city: 'Mississauga', main: true, label: 'City of Mississauga', verified: true, site: 'mississauga.ca',
                         note: 'Official Mississauga drop-in calendar. Adult $5.21, child, youth and 55 plus $4.17 including tax (by-law rates, tickets at the door 30 minutes before); residents 65 and over and kids 3 and under free.' },
        'mosspark':    { city: 'Toronto', label: 'mossparkarena.com', place: 'Moss Park Arena', verified: false, site: 'mossparkarena.com',
                         note: 'Schedule read from their website. There is no live feed for this arena.' },
        // v3.7: the other board-run City arenas, each read from its own site (no live feed)
        'grossman':    { city: 'Toronto', label: 'Larry Grossman Forest Hill Memorial Arena', verified: false, site: 'larrygrossmanforesthillarena.com',
                         note: 'Schedule read from the arena board\'s website, no live feed. $3 per person at the door; skate rentals $6 per pair; helmets mandatory under 6.' },
        'leaside-public':    { city: 'Toronto', label: 'Leaside Memorial Community Gardens', verified: false, site: 'leasidegardens.com',
                         note: 'Schedule read from the arena\'s website, no live feed. Free drop-in, adults 18+ (Rink A).' },
        'leaside-community': { city: 'Toronto', label: 'Leaside Memorial Community Gardens', verified: false, site: 'leasidegardens.com',
                         note: 'Schedule read from the arena\'s website, no live feed. Free all-ages skate (Rink B); helmets mandatory for 12 and under.' },
        'leaside-pickuphub': { city: 'Toronto', label: 'PickupHub (Leaside Gardens)', verified: true, site: 'pickuphub.net',
                         note: 'Leaside\'s registration system. $11.50 per skater, HST included; sessions fill up and a waitlist opens on PickupHub.' },
        'bolton-public': { city: 'Toronto', label: 'William H. Bolton Arena', verified: false, site: 'billboltonarena.ca',
                         note: 'Schedule read from the arena\'s website, no live feed. Free leisure skating; no skate or helmet rentals.' },
        'bolton-adult':  { city: 'Toronto', label: 'William H. Bolton Arena', verified: false, site: 'billboltonarena.ca',
                         note: 'Schedule read from the arena\'s website, no live feed. Free adults-only (18+) skate; no skate or helmet rentals.' },
        'bolton-tots':   { city: 'Toronto', label: 'William H. Bolton Arena', verified: false, site: 'billboltonarena.ca',
                         note: 'Schedule read from the arena\'s website, no live feed. Free parent and tots skate (4 and under); no skate or helmet rentals.' },
        'aurora':      { city: 'Aurora', main: true, label: 'Town of Aurora', verified: false, site: 'aurora.ca',
                         note: 'Weekly drop-ins read from the Town\'s skating page (Aurora Family Leisure Complex and Aurora Recreation Complex), with the dates it cancels. Public skating $3.37, shinny $7.23 per person, goalies free.' },
        'newmarket':   { city: 'Newmarket', main: true, label: 'Town of Newmarket', verified: false, site: 'newmarket.ca', place: 'Town of Newmarket',
                         note: 'Read from the Town\'s public skating and shinny schedules (PDFs) for the Magna Centre and the Ray Twinney Recreation Complex. Pay at the Customer Service kiosk before the program.' },
        'newmarket-shinny': { city: 'Newmarket', main: true, label: 'Town of Newmarket (shinny)', verified: false, site: 'newmarket.ca' },
        'king':        { city: 'King', main: true, label: 'Township of King', verified: true, site: 'king.ca',
                         note: 'Official King booking data (PerfectMind) for the Zancor Centre, the Trisan Centre and the Nobleton Arena, with each session\'s own fee.' },
        'whitby':      { city: 'Whitby', main: true, label: 'Town of Whitby', verified: false, site: 'whitby.ca',
                         note: 'Weekly drop-ins read from the Town\'s skating page (Iroquois Park Sports Centre, McKinney Centre, Fieldgate Sports Complex), with the dates it cancels. Adult skate $5.12, shinny $7.69, HST extra.' },
        'uoft':        { city: 'Toronto', label: 'Varsity Arena (U of T)', verified: false, site: 'kpe.utoronto.ca',
                         note: 'Drop-in skate, stick n puck, shinny, hockey and figure skating read from U of T\'s drop-in ice page, term by term. Free for U of T members and students; anyone else buys a $22.73 day pass.' },
        'stouffville': { city: 'Stouffville', main: true, label: 'Whitchurch-Stouffville', verified: false, site: 'townofws.ca',
                         note: 'Weekly schedule read from the Town\'s drop-in PDF, no live feed. Adult $5.50 skate, $7.50 shinny and stick and puck, youth and 60 plus less; cash, debit or credit at the door.' },
        'ajax':        { city: 'Ajax', main: true, label: 'Town of Ajax', verified: false, site: 'ajax.ca',
                         note: 'Weekly schedule read from the Town\'s skating PDF, no live feed. Adult $5.25 skate, $7.90 shinny; youth and 65 plus $3.50 and $5.65. Check ajax.ca/skating for cancellations.' },
        'oshawa':      { city: 'Oshawa', main: true, label: 'City of Oshawa', verified: true, site: 'oshawa.ca',
                         note: 'Official Oshawa booking data (activeOshawa). Adult $5.25 skate, $8.50 shinny, child and youth $3.50, family $10.75; pay at the desk, drop in only.' },
        'pickering':   { city: 'Pickering', main: true, label: 'City of Pickering', verified: false, site: 'pickering.ca',
                         note: 'Weekly schedule read from pickering.ca, no live feed. Public skating is free at both arenas; the cancellation dates the City lists are already removed.' },
        // v3.12: the other four board-run arenas. `status` is a standing line for the Data status page.
        'georgebell':  { city: 'Toronto', label: 'George Bell Arena', verified: false, site: 'georgebellarena.com',
                         note: 'Schedule read from the arena board\'s website, no live feed. Free public skating; day-use lockers.' },
        'mccormick':   { city: 'Toronto', label: 'McCormick Arena', verified: false, site: 'mccormickarena.com',
                         note: 'Schedule read from the arena board\'s website, no live feed.',
                         status: 'Closed for renovations. The board is planning on a September 2027 reopening (its minutes of September 23, 2026). Its schedule page is read, so sessions return here by themselves.' },
        'northtoronto': { city: 'Toronto', label: 'North Toronto Memorial Arena', verified: false, site: 'ntarena.ca',
                         status: 'The indoor pad has no public skating. The outdoor rink beside it, in Eglinton Park, is in the City\'s schedule as North Toronto Memorial Community Centre.' },
        'tedreeve':    { city: 'Toronto', label: 'Ted Reeve Community Arena', verified: false, site: 'tedreevearena.com' },
        // v3.12: seasonal rinks that publish their own hours. `outdoor` softens the card's caution to a weather note.
        'harbourfront': { city: 'Toronto', label: 'Harbourfront Centre Rink', verified: false, site: 'harbourfrontcentre.com', outdoor: true,
                         note: 'Hours read from Harbourfront Centre\'s own page. Free; skate rentals on site.' },
        'bentway':     { city: 'Toronto', label: 'The Bentway Skate Trail', verified: false, site: 'thebentway.ca', outdoor: true,
                         note: 'Hours read from The Bentway\'s own page. Free, no reservation; skate rentals on site.' },
        'evergreen':   { city: 'Toronto', label: 'Evergreen Brick Works', verified: false, site: 'evergreen.ca', outdoor: true,
                         note: 'Dates and hours read from Evergreen\'s own page. Free; skate rentals on site.' },
        'mattamy':     { city: 'Toronto', label: 'Mattamy Athletic Centre', verified: false, site: 'mattamyathleticcentre.ca',
                         note: 'Dates read from the arena\'s own page. Free community skates, no skate rentals; CSA helmets required under 6; the first 200 skaters.' },
        'fordperformance': { city: 'Toronto', label: 'Ford Performance Centre', verified: false, site: 'lakeshorearena.ca',
                         note: 'Read from the monthly calendar picture on the arena\'s page, each date checked against its weekday. Free community skates courtesy of Ford; CSA helmets required for 6 and under, strongly recommended for 7 and older.' },
        'coliseum':    { city: 'Toronto', label: 'Coca-Cola Coliseum', verified: false, site: 'explace.on.ca',
                         note: 'Free community skates, a few evenings a year, entered by hand from Exhibition Place\'s page. Skates and helmets are lent on site, first come, first served.' },
        'yzd':         { city: 'Toronto', label: 'YZD Hangar Skate', verified: false, site: 'yzd.ca', outdoor: true,
                         note: 'Hours entered by hand from yzd.ca, which does not allow them to be read automatically. Free.' },
        'mississauga-square': { city: 'Mississauga', label: 'Celebration Square Rink', verified: false, site: 'mississauga.ca', outdoor: true,
                         note: 'Hours read from the City of Mississauga\'s venue page. Free; skate rentals on site.' },
        'brampton-outdoor': { city: 'Brampton', label: 'Brampton outdoor rinks', verified: false, site: 'brampton.ca', outdoor: true,
                         note: 'Hours and each rink\'s open or closed status read from the City of Brampton\'s outdoor skating page. Free, no registration.' }
    },

    // `main: true` = a city's own site: the status line warns only when one of these (or toronto.ca) is behind.
    // v3.12: where a source sits on the Data status page. Toronto has three groups (the
    // City itself is built in); every other source is listed under its city. `sourceRows`
    // merges sources that are one place read three ways.
    sourceGroups: [
        { id: 'boards', label: 'Toronto arenas run by their own boards',
          keys: ['mosspark', 'grossman', 'leaside-public', 'leaside-community', 'leaside-pickuphub', 'bolton-public', 'bolton-adult', 'bolton-tots', 'georgebell', 'mccormick', 'northtoronto', 'tedreeve'] },
        { id: 'more', label: 'Other Toronto rinks',
          keys: ['harbourfront', 'bentway', 'evergreen', 'mattamy', 'yzd', 'coliseum', 'fordperformance', 'uoft', 'canlan-york', 'canlan-etobicoke', 'canlan-scarborough'] }
    ],
    sourceRows: { 'newmarket-shinny': 'newmarket', 'leaside-public': 'leaside', 'leaside-community': 'leaside', 'bolton-public': 'bolton', 'bolton-adult': 'bolton', 'bolton-tots': 'bolton' },

    // v3.12: "Within N km" (a radius around your spot) and the bands of the by-distance calendar
    radiusOptions: [2, 5, 10, 20],
    // v3.32: with the Chats section off, a device that holds a chat key (and has Allow DMs on) asks the site's OWN relay,
    // and no other, whether a DM is waiting: once on arriving, then every `everyMin` minutes while the page is in view.
    // Read-only (app.js: dmPeekRun, projects/js/dmpeek.js). Remove this entry and the check never runs.
    dmPeek: { relay: 'wss://skate-relay.ronishbhatt.com', everyMin: 10 },
    // v3.43 sealed chat (projects/js/sealed.js): until this moment the app still reads old-style chat events (DMs kind 4,
    // group posts kind 42, presence 20104) from apps that have not updated yet, from our own relay only and without
    // naming anyone, and copies each device's old messages into sealed form. After it, only sealed boxes are read.
    sealed: { legacyUntil: '2027-02-01T00:00:00-05:00' },
    // v3.12: the four calendars. Each has its own colour (style-v3.css). v3.28: they are tabs under the switch (`short`).
    calTypes: [
        { id: 'week',     label: 'Week grid',           short: 'Week' },
        { id: 'time',     label: 'Day, by time of day', short: 'By time' },
        { id: 'rink',     label: 'Day, by rink',        short: 'By rink' },
        { id: 'distance', label: 'Day, by distance',    short: 'By distance' }
    ],

    // Per-program action buttons, in render order. Share lives inside the
    // 📋 popover now (and only when Chats are enabled) — one less mystery
    // icon on every row.
    programActions: [
        { act: 'fav',   cls: 'btn-favorite' },
        { act: 'copy',  cls: 'btn-copy', title: 'More: copy, calendar, share, add this rink to your rinks', text: '⋯' }
    ],

    /* ---------- Chats panel ---------- */
    chatFilters: [
        { id: 'all',    label: 'All' },
        { id: 'groups', label: 'Groups', badgeId: 'cf-groups-badge' },
        { id: 'dms',    label: 'DMs',    badgeId: 'cf-dms-badge' },
        { id: 'muted',  label: 'Blocked',  chipId: 'cf-muted', dynamic: true },
        // v3.46: new conversations from people you have not talked to, and group invites, wait here (shown when there are some)
        { id: 'pending', label: 'Pending', chipId: 'cf-pending', dynamic: true }
    ],

    // Default public rooms. autoJoin rooms are seeded once on first run
    // (leaving one later is respected — seeding never repeats).
    rooms: {
        general: { name: 'General Chat',    passphrase: 'toronto-skating-general-public-2025', emoji: '💬', desc: 'Help, tips & chill',            autoJoin: true, defaultActive: true },
        leisure: { name: 'Leisure Skating', passphrase: 'toronto-leisure-skate-public-2025',   emoji: '⛸️', desc: 'Casual skating & fun',          autoJoin: true },
        shinny:  { name: 'Shinny Hockey',   passphrase: 'toronto-shinny-hockey-public-2025',   emoji: '🏒', desc: 'Drop-in hockey games',          autoJoin: true },
        figure:  { name: 'Figure Skating',  passphrase: 'toronto-figure-skate-public-2025',    emoji: '⛸️', desc: 'Spins, jumps & grace',          autoJoin: true },
        newbies: { name: 'New Skaters',     passphrase: 'toronto-new-skaters-public-2026',     emoji: '🐣', desc: 'First laps, zero judgement',    autoJoin: true }
    },

    // Random identity name pools.
    identity: {
        adjectives: ['Swift', 'Gliding', 'Frozen', 'Quick', 'Cool', 'Icy', 'Smooth', 'Fast', 'Chill', 'Frosty'],
        nouns: ['Skater', 'Penguin', 'Blade', 'Tiger', 'Bear', 'Fox', 'Wolf', 'Hawk', 'Star', 'Flash']
    },

    /* ---------- Guides panel ---------- */
    guideCategories: {
        start:     { name: 'Getting started',   emoji: '🐣' },
        gear:      { name: 'Gear & equipment',  emoji: '🛼' },
        rinks:     { name: 'Rinks & locations', emoji: '🏟️' },
        technique: { name: 'Technique',         emoji: '🌀' },
        etiquette: { name: 'Ice etiquette',     emoji: '🤝' },
        site:      { name: 'Using this site',   emoji: '🧭' },
        bugs:      { name: 'Bug reports',       emoji: '🐛' },
        ideas:     { name: 'Suggestions',       emoji: '💡' }
    },

    /* ---------- Settings segments ---------- */
    timeFormats: [
        { id: '12h', label: '12h · 2:30 PM' },
        { id: '24h', label: '24h · 14:30' }
    ],

    /* ---------- Context-menu action labels ----------
       Menus in app.js are ordered lists of these action ids; labels live
       here so wording is data, availability/handlers stay in code. */
    actions: {
        reply:        { label: 'Reply' },
        replyAdd:     { label: 'Add to reply' },        // v3.47: a reply in progress answers more than one message
        replyOut:     { label: 'Take out of reply' },
        copyText:     { label: 'Copy text' },
        openProgram:  { label: 'Open in the schedule' },
        openGuide:    { label: 'Open guide' },
        retry:        { label: 'Retry send' },
        discard:      { label: 'Delete', danger: true },
        message:      { label: 'Message {name}' },
        mute:         { label: 'Mute {name}', danger: true },
        unmute:       { label: 'Unmute {name}' },
        copyInvite:   { label: 'Copy invite link' },
        rinkChat:     { label: 'Rink chat' },                // v4.2
        rename:       { label: 'Rename group' },
        clearHistory: { label: 'Clear history on this device' },
        leaveGroup:   { label: 'Leave group', danger: true },
        leaveRoom:    { label: 'Leave room',  danger: true },
        deleteThread: { label: 'Delete conversation', danger: true },
        copyDetails:  { label: 'Copy details' },
        copyLink:     { label: 'Copy link' },
        addCalendar:  { label: 'Add to calendar' },
        calGoogle:    { label: 'Google Calendar ↗' },
        calOutlook:   { label: 'Outlook.com ↗' },
        calIcs:       { label: 'Apple or other (.ics file)' },
        openOfficial: { label: 'Verify on {site} ↗' },
        addRink:      { label: 'Add {rink} to my rinks' },
        removeRink:   { label: 'Remove {rink} from my rinks' },
        shareChat:    { label: 'Share to chat' },
        unsend:       { label: 'Unsend', danger: true },
        edit:         { label: 'Edit' },
        invitePeople: { label: 'Invite people' },
        pin:          { label: 'Pin to the top' },          // v3.48
        unpin:        { label: 'Unpin' },
        notifs:       { label: 'Notifications: {when}' },
        makePoll:     { label: 'Make a poll' },
        searchChat:   { label: 'Search this chat' },
        removePeople: { label: 'Remove people', danger: true },   // v3.47: only the one who made the group
        disappearing: { label: 'Disappearing messages: {when}' },
        unlist:       { label: 'Take off the public list' },
        blockUser:    { label: 'Block {name}', danger: true },
        loadEarlier:  { label: 'Load earlier messages' }
    },

    /* ---------- Hash routes (#p=…, #guide=…, invite fallback) ---------- */
    routes: [
        { prefix: 'p=',     action: 'focusProgram' },
        { prefix: 'guide=', action: 'openGuide' },
        { fallback: true,   action: 'invite' }
    ]
};

if (typeof module !== 'undefined') module.exports = window.SkateConfig;
