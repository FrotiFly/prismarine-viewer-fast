#!/usr/bin/env bash
# The screenshot tests' commands (README.md; `npm run shots -- <command>` runs this): src/cli.ts, with
#   test, bench           under xvfb-run when there is no display (the renderer's WebGL needs an X display)
#   snapshot <name>       copy the viewer as it is now to work/viewer-<name> (prints the path), so that a
#                         long run draws with one fixed state of the code while the checkout changes:
#                         VIEWER_DIR=<that path> npm run shots -- test --label <name>
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TSX="$HERE/node_modules/.bin/tsx"
cd "$HERE"
case "${1:-}" in
  snapshot)
    SRC="${VIEWER_DIR:-$(cd "$HERE/../.." && pwd)}"
    DEST="${SHOTS_WORK:-$HERE/work}/viewer-${2:?snapshot needs a name}"
    rm -rf "$DEST"
    mkdir -p "$DEST"
    # node_modules and the generated assets are linked, not copied; this harness is left out
    rsync -a --exclude node_modules --exclude public --exclude .git --exclude test/screenshots --exclude game-data "$SRC/" "$DEST/"
    ln -s "$SRC/node_modules" "$DEST/node_modules"
    ln -s "$SRC/public" "$DEST/public"
    [ -d "$SRC/game-data" ] && ln -s "$SRC/game-data" "$DEST/game-data"
    echo "$DEST"
    ;;
  test | bench | bench-render)
    if [ -z "${DISPLAY:-}" ]; then
      exec xvfb-run -a -s "-ac -screen 0 1280x720x24" "$TSX" src/cli.ts "$@"
    fi
    exec "$TSX" src/cli.ts "$@"
    ;;
  *)
    exec "$TSX" src/cli.ts "$@"
    ;;
esac
