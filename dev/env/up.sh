#!/bin/sh
# Starts the local test environment in tmux. Nothing outside the state folder is
# touched: the browser, the routine store and the agent config all live there.
#   dev/env/up.sh [--headless] [--no-claude] [--no-build]
# AR_DEV_DIR moves the state folder, AR_CHROME picks the browser, AR_MODEL the agent's model.
# AR_SHARED_STORE points the routine store (and so the hosts) somewhere shared; AR_TMUX_PREFIX renames the tmux sessions (default br), so two checkouts can run side by side.
# AR_EXT is the folder of another build of the extension, and AR_CHROME_FLAGS are more flags for the browser.
# AR_PREFS names a Preferences file for the browser's profile, for checks that need a setting such as asking where to save.
# AR_TLS_HOST and AR_TLS_PORT make https://$AR_TLS_HOST/ in that browser reach 127.0.0.1:$AR_TLS_PORT, with the
# certificate errors ignored, for checks that need an https site (routines from Git only install for https).
set -e
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
DEV=${AR_DEV_DIR:-$ROOT/.dev}
P=${AR_TMUX_PREFIX:-br}
HEADLESS=; CLAUDE=1; BUILD=1
for a in "$@"; do
  case "$a" in
    --headless) HEADLESS=--headless=new ;;
    --no-claude) CLAUDE= ;;
    --no-build) BUILD= ;;
    *) echo "unknown flag: $a" >&2; exit 2 ;;
  esac
done

# Tests drive whatever answers on this port, so it has to be ours.
CDP_PORT=${AR_CDP_PORT:-9333}
if curl -s --max-time 1 "127.0.0.1:$CDP_PORT/json/version" >/dev/null; then
  echo "Port $CDP_PORT already has a browser on it. Set AR_CDP_PORT to another port." >&2
  exit 1
fi

SITE_PORT=${AR_SITE_PORT:-8765}
if curl -s --max-time 1 -o /dev/null "127.0.0.1:$SITE_PORT/"; then
  echo "Port $SITE_PORT already has a server on it. Set AR_SITE_PORT to another port." >&2
  exit 1
fi

# Branded Chrome ignores --load-extension, so this needs Chromium.
TLS=
if [ -n "$AR_TLS_HOST" ]; then TLS="--ignore-certificate-errors '--host-resolver-rules=MAP $AR_TLS_HOST 127.0.0.1:${AR_TLS_PORT:?}'"; fi
CHROME=${AR_CHROME:-$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | sort -V | tail -1)}
[ -x "$CHROME" ] || { echo "No Chromium found. Run: npx playwright install chromium" >&2; exit 1; }
NODE=$(command -v node)
CLI=$ROOT/packages/cli/dist/index.js
EXT=${AR_EXT:-$ROOT/packages/extension/.output/chrome-mv3}

if [ -n "$BUILD" ]; then
  (cd "$ROOT" && WXT_API_URL=${WXT_API_URL:-http://127.0.0.1:${AR_API_PORT:-8787}} pnpm -r build >/dev/null)
fi
[ -f "$CLI" ] && [ -d "$EXT" ] || { echo "Nothing built. Run without --no-build." >&2; exit 1; }

"$(dirname "$0")/down.sh"

# AR_SHARED_STORE shares one routine store between browsers, as two profiles of one person do.
STORE=${AR_SHARED_STORE:-$DEV/store}
# A reused profile keeps the old background script after a rebuild, so each build gets its own.
BHOME=$DEV/home-$(sha256sum "$EXT/background.js" | cut -c1-8)
PROFILE=$BHOME/.config/chromium
mkdir -p "$PROFILE" "$STORE" "$DEV/workspace"
if [ -n "$AR_PREFS" ]; then mkdir -p "$PROFILE/Default" && cp "$AR_PREFS" "$PROFILE/Default/Preferences"; fi
cp -r "$ROOT"/dev/fixtures/* "$DEV/workspace/"

# Real setup against the throwaway home, with no agent on PATH to edit.
env HOME="$BHOME" AGENTIC_ROUTINES_HOME="$STORE" PATH="$(dirname "$NODE"):/usr/bin:/bin" "$NODE" "$CLI" setup >/dev/null

touch "$DEV/.started"
tmux new-session -d -s "$P-site" "python3 -m http.server $SITE_PORT --bind 127.0.0.1 --directory '$ROOT/dev/site'"
tmux new-session -d -s "$P-chrome" "env HOME='$BHOME' AGENTIC_ROUTINES_HOME='$STORE' DISPLAY='$DISPLAY' WAYLAND_DISPLAY='$WAYLAND_DISPLAY' XDG_RUNTIME_DIR='$XDG_RUNTIME_DIR' PATH='$(dirname "$NODE"):/usr/bin:/bin' '$CHROME' $HEADLESS $AR_CHROME_FLAGS $TLS --user-data-dir='$PROFILE' --load-extension='$EXT' --disable-extensions-except='$EXT' --remote-debugging-port=$CDP_PORT --password-store=basic --no-first-run --no-default-browser-check --window-size=1280,900 http://127.0.0.1:$SITE_PORT/ > '$DEV/chrome.log' 2>&1"

i=0; until curl -s 127.0.0.1:$CDP_PORT/json/version >/dev/null || [ $i -gt 100 ]; do i=$((i+1)); sleep 0.2; done
# Only a host from this browser counts: a crash leaves the old one's file behind.
host_up() { [ -n "$(find "$STORE/hosts" -name '*.json' -newer "$DEV/.started" 2>/dev/null)" ]; }
i=0; until host_up || [ $i -gt 300 ]; do i=$((i+1)); sleep 0.2; done
host_up || { echo "Native host did not start. See $DEV/chrome.log and $STORE/host.log" >&2; exit 1; }

if [ -n "$CLAUDE" ]; then
  cat > "$DEV/mcp.json" <<JSON
{ "mcpServers": { "agentic-routines": { "type": "stdio", "command": "$NODE", "args": ["$CLI", "mcp"], "env": { "AGENTIC_ROUTINES_HOME": "$STORE" } } } }
JSON
  # Your own login, but only this server and none of your user settings or hooks.
  # Default permissions, because auto mode opens a dialog that edits your real settings.
  tmux new-session -d -s "$P-claude" -c "$DEV/workspace" -x 120 -y 40 "'$(command -v claude)' --mcp-config '$DEV/mcp.json' --strict-mcp-config --setting-sources project,local --permission-mode default --allowedTools mcp__agentic-routines --model '${AR_MODEL:-sonnet}'"
fi

echo "Site     http://127.0.0.1:$SITE_PORT/ (tmux: $P-site)"
echo "Browser  CDP on $CDP_PORT (tmux: $P-chrome)"
[ -n "$CLAUDE" ] && echo "Agent    tmux attach -t $P-claude"
echo "State    $DEV"
