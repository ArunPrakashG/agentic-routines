#!/bin/sh
# A person is shown how to do something: the guide on the page, end to end. Usage: dev/e2e/e2e-guide.sh [--no-build]
# Pictures of it are left in the run's folder, for a person to look at.
set -e
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
DIR=$ROOT/.dev/e2e-guide-$(date +%s)
BUILD=; [ "$1" = "--no-build" ] && BUILD=--no-build
AR_DEV_DIR=$DIR AR_CDP_PORT=9343 AR_SITE_PORT=8777 AR_TMUX_PREFIX=gd "$ROOT/dev/env/up.sh" --headless --no-claude $BUILD >/dev/null
AGENTIC_ROUTINES_HOME=$DIR/store DEV_DIR=$DIR node "$ROOT/dev/e2e/e2e-guide.mjs" || code=$?
AR_TMUX_PREFIX=gd AR_CDP_PORT=9343 "$ROOT/dev/env/down.sh"
exit ${code:-0}
