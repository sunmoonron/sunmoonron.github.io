# The browser test suite on NixOS (the home server), so a laptop does not have to carry it:
#   nix-shell skate/tests/tools/shell.nix --run "npx playwright test"
# skate/tests/tools/remote-test.sh copies the working tree over and runs exactly that.
#
# Playwright's own downloaded browsers do not start on NixOS. nixpkgs builds the same ones
# (playwright-driver.browsers) for exactly one Playwright version, and that version has to be the one in
# package-lock.json: the shell says so when the two drift apart.
# `--arg engines true` adds the other two: Safari's (WebKit) and Firefox's (tools/engines.config.js).
{ pkgs ? import <nixpkgs> { }, engines ? false }:
let
  browsers = pkgs.playwright-driver.browsers.override { withFirefox = engines; withWebkit = engines; };
  # The tests measure text (does a word fit its button, is a row one line), and the server has a single font.
  # Inter stands in for the system font of a Mac or an iPhone (the nearest free face to it); an emoji font and
  # symbol fonts sit behind it for ☆ ↗ ⛸ and the like.
  fontDirs = pkgs.makeFontsConf { fontDirectories = [ pkgs.inter pkgs.noto-fonts-color-emoji pkgs.noto-fonts pkgs.dejavu_fonts ]; };
  fonts = pkgs.writeText "skate-tests-fonts.conf" ''
    <?xml version="1.0"?>
    <!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
    <fontconfig>
      <!-- before the stock rules, or theirs (DejaVu Sans first) would stand ahead of these -->
      <alias binding="strong"><family>sans-serif</family><prefer><family>Inter</family></prefer></alias>
      <alias binding="strong"><family>system-ui</family><prefer><family>Inter</family></prefer></alias>
      <alias binding="strong"><family>ui-sans-serif</family><prefer><family>Inter</family></prefer></alias>
      <include ignore_missing="yes">${fontDirs}</include>
    </fontconfig>
  '';
in
pkgs.mkShell {
  packages = [ pkgs.nodejs_22 pkgs.python3 pkgs.fontconfig ];
  PLAYWRIGHT_BROWSERS_PATH = "${browsers}";
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
  PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
  FONTCONFIG_FILE = "${fonts}";
  shellHook = ''
    want=$(node -p "require('./package-lock.json').packages['node_modules/@playwright/test'].version" 2>/dev/null || true)
    if [ -n "$want" ] && [ "$want" != "${pkgs.playwright-driver.version}" ]; then
      echo "skate tests: package-lock.json pins Playwright $want, this nixpkgs builds browsers for ${pkgs.playwright-driver.version}: they must match" >&2
    fi
  '';
}
