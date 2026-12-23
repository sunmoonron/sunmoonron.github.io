#!/usr/bin/env bash
# Run the tests on the home server instead of on this laptop. Every test: one file or all of them, the picture
# tests included. Nothing is run here.
#
# The full suite is about a thousand browser tests. On a laptop, eight workers at once drove the load average
# to 190: the machine crawled and its Wi-Fi dropped for the six minutes it took. The server has 48 idle cores.
#
#   skate/tests/tools/remote-test.sh                          the whole suite
#   skate/tests/tools/remote-test.sh skate/tests/top.spec.js  one file (any `playwright test` arguments pass through)
#   skate/tests/tools/remote-test.sh skate/tests/visual.spec.js --update-snapshots
#                                                             new picture baselines, made there and copied back here to commit
#   skate/tests/tools/remote-test.sh engines                  the suite in Safari's and Firefox's engines (tools/engines.config.js;
#                                                             --project=iphone-light and the like pass through)
#   skate/tests/tools/remote-test.sh live                     the check of the published site (tools/live-smoke.js), from the server
#
# What it does: copies the working tree as it is right now (uncommitted work included) to a folder in the
# server's home, and runs `npx playwright test` there inside skate/tests/tools/shell.nix. It stops with the
# suite's own exit code. Nothing on the server outside that folder is touched, and nothing is pushed anywhere.
#
# The picture tests (skate/tests/visual.spec.js) compare against baselines made on the server, with its fonts:
# they skip themselves anywhere else. When a run fails, its test-results folder (the expected, actual and
# difference pictures, the traces) is copied back to ./test-results so they can be opened here.
#
#   SKATE_TEST_HOST     ssh name of the server            (default: dell7920)
#   SKATE_TEST_DIR      folder in its home                (default: skate-tests)
#   SKATE_TEST_WORKERS  browsers at once                  (default: 16: the server has other work to do)
#   SKATE_TEST_PORT     port of the test web server       (default: 8618). Two runs side by side need a folder and a
#                       port each: SKATE_TEST_DIR=skate-tests-2 SKATE_TEST_PORT=8619 … --shard=2/2
set -euo pipefail

HOST="${SKATE_TEST_HOST:-dell7920}"
DIR="${SKATE_TEST_DIR:-skate-tests}"
WORKERS="${SKATE_TEST_WORKERS:-16}"
PORT="${SKATE_TEST_PORT:-8618}"

cd "$(git rev-parse --show-toplevel)"

# The tree as it stands, minus what the tests do not need (history, installed packages, old results) and
# minus the untracked personal files that sit in the repo's root. Files gone here are removed from the copy too,
# or a deleted spec would keep running there.
rsync -az --delete \
    --exclude '/.git/' --exclude '/node_modules/' --exclude '/test-results/' --exclude '/playwright-report/' \
    --exclude '/.claude/' --exclude '.DS_Store' \
    --exclude '/demo-night-qr.pdf' --exclude '/open-data-submissions-*.md' \
    ./ "$HOST:$DIR/"

# Packages are installed once and again only when package-lock.json changes.
deps='if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci --no-audit --no-fund --silent; fi'

# `live`: look at the published site from the server. A laptop's own web traffic can pass through things the visitors'
# does not (a debugging proxy left running made the 10 MB schedule stall here, with the site itself healthy).
if [ "${1:-}" = "live" ]; then
    exec ssh "$HOST" "cd '$DIR' && nix-shell skate/tests/tools/shell.nix --run \"
        set -o pipefail
        $deps
        node skate/tests/tools/live-smoke.js 2>&1 | sed -u '/Skipping host requirements validation/d'
    \""
fi

# `engines`: Safari's engine (an iPhone, a small one, a Mac window) and Firefox's, instead of Chromium.
nix="skate/tests/tools/shell.nix"; config=""
if [ "${1:-}" = "engines" ]; then shift; nix+=" --arg engines true"; config=" --config skate/tests/tools/engines.config.js"; fi

args=""
for a in "$@"; do args+=" $(printf '%q' "$a")"; done

# `nice`: the server's own jobs go first. One dot a test, then the failures in full (pass --reporter=line or =list to
# see every title). The line Playwright prints at each browser start about host requirements is dropped: on NixOS that
# check is switched off on purpose. So is the test web server's line for every file it serves.
status=0
ssh "$HOST" "cd '$DIR' && nix-shell $nix --run \"
    set -o pipefail
    $deps
    SKATE_TEST_PORT=$PORT nice -n 10 npx playwright test$config --workers=$WORKERS --reporter=dot$args 2>&1 | sed -u -e '/Skipping host requirements validation/d' -e '/\[WebServer\] 127\.0\.0\.1 /{s/\[WebServer\] 127\.0\.0\.1 .*//;/^\$/d;}'
\"" || status=$?

# New baselines are made on the server: bring them home, where they are committed.
case " $* " in *" --update-snapshots"*|*" -u "*)
    rsync -az "$HOST:$DIR/skate/tests/__screenshots__/" skate/tests/__screenshots__/
    echo "picture baselines copied back to skate/tests/__screenshots__/" ;;
esac
# A failed run: its pictures and traces, to look at here.
if [ "$status" -ne 0 ]; then
    rsync -az --delete "$HOST:$DIR/test-results/" test-results/ 2>/dev/null && echo "the failed run's files are in ./test-results" || true
fi
exit "$status"
