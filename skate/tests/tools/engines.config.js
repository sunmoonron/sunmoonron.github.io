// v3.57: the same suite in the other two browser engines: Safari's (WebKit: an iPhone, a small iPhone, a Mac window)
// and Firefox's (Gecko).
//
//   skate/tests/tools/remote-test.sh engines [any `playwright test` arguments]          (npm run test:engines)
//
// Every browser on an iPhone is Safari's engine underneath, and until v3.57 nothing here had ever run in it: the four
// projects in playwright.config.js are all Chromium. The first run found no broken feature, but taps that opened nothing
// when the map's list was still filling in under the finger. Run it before a release that touches layout or gestures.
const path = require('path');
const { devices } = require('@playwright/test');
const base = require('../../../playwright.config.js');

const root = path.join(__dirname, '..', '..', '..');
const as = (device, theme, more = {}) => ({ use: { ...devices[device], theme, ...more } });
const wide = { viewport: { width: 1280, height: 800 } };

// What Playwright cannot do to WebKit: hand out the clipboard, change its mind about the location during a test, refuse a
// notification, press with real fingers (that one speaks Chromium's own protocol). Those tests stay with Chromium.
const CHROMIUM_ONLY = /copy its invite|the key to pass on|export makes a backup|a backup with a password|Notify: when the browser refuses|Use my location: a refusal|a finger on the list pulls the sheet up/;

module.exports = {
    ...base,
    testDir: path.join(root, 'skate', 'tests'),
    outputDir: path.join(root, 'test-results'),
    testIgnore: [/unit\//, /visual\.spec\.js/],          // no browser in the first; the pictures are Chromium's
    use: { ...base.use, permissions: [] },
    webServer: { ...base.webServer, cwd: root },
    projects: [
        { name: 'iphone-light', grepInvert: CHROMIUM_ONLY, ...as('iPhone 15', 'light') },
        { name: 'small-iphone-dark', grepInvert: CHROMIUM_ONLY, ...as('iPhone SE (3rd gen)', 'dark') },
        { name: 'safari-light', grepInvert: CHROMIUM_ONLY, ...as('Desktop Safari', 'light', wide) },
        { name: 'firefox-light', ...as('Desktop Firefox', 'light', wide) }
    ]
};
