// The demo page's own script: what a page that uses the chat writes (sealed-chat.js does the rest), and its theme switch.
(function () {
    'use strict';
    // Its own app id: its own rooms, its own place on this device and its own mailbox on the relays. It shares nothing
    // with the skating app, which lives at the same address.
    const chat = SealedChat.mount('#chat', {
        app: 'sealed-chat-demo',
        appName: 'Sealed chat demo',
        rooms: { lobby: { name: 'Demo lobby', passphrase: 'sealed-chat-demo-lobby-2026', emoji: '👋', desc: 'Say hello', autoJoin: true, defaultActive: true } },
        words: { list: () => window.PROFANITY_LIST }          // checked on the device; nothing typed goes to anyone else
    });

    const device = window.matchMedia('(prefers-color-scheme: dark)'), buttons = [...document.querySelectorAll('#theme button')];
    let picked = 'auto';
    const paint = () => { document.documentElement.dataset.theme = picked === 'auto' ? (device.matches ? 'dark' : 'light') : picked; };
    buttons.forEach(b => b.addEventListener('click', () => {
        picked = b.dataset.theme;
        buttons.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        paint();
        chat.then(c => c.setTheme(picked));
    }));
    device.addEventListener('change', paint);
    paint();
})();
