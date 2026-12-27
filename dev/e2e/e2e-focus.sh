#!/bin/sh
# Nothing an agent or a routine does may take the window, or the workspace, from the person. Needs a Hyprland session to
# run in: a second Hyprland starts inside it on a hidden workspace, with one window for the person and one for the browser,
# and every change of focus in there is counted. Skipped anywhere else.
# Usage: dev/e2e/e2e-focus.sh [--no-build]     AR_EXT=<folder> tries another build of the extension.
set -e
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
command -v Hyprland >/dev/null && command -v foot >/dev/null && command -v wlrctl >/dev/null && [ -n "$HYPRLAND_INSTANCE_SIGNATURE" ] || { echo "· focus: skipped, this needs a Hyprland session and foot"; exit 0; }
DIR=$ROOT/.dev/e2e-focus-$(date +%s)
BUILD=; [ "$1" = "--no-build" ] && BUILD=--no-build
mkdir -p "$DIR"

cat > "$DIR/hyprland.lua" <<LUA
hl.config({
  misc = { focus_on_activate = true, disable_hyprland_logo = true, disable_splash_rendering = true },
  animations = { enabled = false },
  ecosystem = { no_update_news = true, no_donation_nag = true },
  xwayland = { enabled = false },
})
LUA
cat > "$DIR/start.sh" <<SH
#!/bin/sh
unset DISPLAY HYPRLAND_INSTANCE_SIGNATURE
export HYPRLAND_NO_SD_NOTIFY=1 HYPRLAND_NO_SD_VARS=1 HYPRLAND_NO_CRASHREPORTER=1
echo \$\$ > "$DIR/hyprland.pid"
exec Hyprland --config "$DIR/hyprland.lua" > "$DIR/hyprland.log" 2>&1
SH
chmod +x "$DIR/start.sh"
hyprctl dispatch "hl.dsp.exec_cmd(\"$DIR/start.sh\", { workspace = \"special:ar-focus silent\", no_initial_focus = true, float = true })" >/dev/null
stop() {
  AR_TMUX_PREFIX=pf AR_CDP_PORT=9341 "$ROOT/dev/env/down.sh"
  [ -f "$DIR/hyprland.pid" ] && kill "$(cat "$DIR/hyprland.pid")" 2>/dev/null
  true
}
trap stop EXIT

# The one it started is the instance with its pid.
i=0; NEST=; while [ -z "$NEST" ] && [ $i -lt 50 ]; do i=$((i+1)); sleep 0.2; NEST=$(hyprctl instances -j | jq -r --arg p "$(cat "$DIR/hyprland.pid" 2>/dev/null)" '.[] | select((.pid|tostring) == $p) | "\(.instance) \(.wl_socket)"'); done
[ -n "$NEST" ] || { echo "The test Hyprland did not start. See $DIR/hyprland.log" >&2; exit 1; }
SIG=${NEST% *}; SOCK=${NEST#* }
# A window on a hidden workspace is not drawn, and is as small as its tile, so the test one gets an output of its own.
hyprctl -i "$SIG" output create headless >/dev/null
hyprctl -i "$SIG" output remove "$(hyprctl -i "$SIG" monitors -j | jq -r '.[] | select(.name | startswith("HEADLESS") | not) | .name')" >/dev/null

DISPLAY= WAYLAND_DISPLAY=$SOCK AR_CHROME_FLAGS=--ozone-platform=wayland AR_DEV_DIR=$DIR AR_CDP_PORT=9341 AR_SITE_PORT=8775 AR_TMUX_PREFIX=pf "$ROOT/dev/env/up.sh" --no-claude $BUILD >/dev/null
AGENTIC_ROUTINES_HOME=$DIR/store DEV_DIR=$DIR HYPR_SIG=$SIG HYPR_SOCK=$SOCK node "$ROOT/dev/e2e/e2e-focus.mjs" || code=$?
exit ${code:-0}
