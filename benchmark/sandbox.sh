#!/bin/sh
# Run a command without network, and with writes limited to $BENCH_WORK and benchmark/ output.
# The corpus contains code written by AI models, so never run it outside a sandbox or container.
# Usage: BENCH_WORK=/some/dir ./sandbox.sh python run.py ...
set -eu
here=$(cd "$(dirname "$0")" && pwd -P)
: "${BENCH_WORK:?set BENCH_WORK to an empty scratch directory}"
mkdir -p "$BENCH_WORK/tmp"; BENCH_WORK=$(cd "$BENCH_WORK" && pwd -P); export BENCH_WORK
export TMPDIR="$BENCH_WORK/tmp"
if ! command -v sandbox-exec >/dev/null; then
  echo "sandbox-exec not found (it is macOS only). Use a container with --network none and set BENCH_UNSANDBOXED=1." >&2
  [ "${BENCH_UNSANDBOXED:-}" = 1 ] || exit 1
  exec "$@"
fi
exec sandbox-exec -p "(version 1)(allow default)(deny network*)(deny file-write*)
(allow file-write* (subpath \"$BENCH_WORK\") (subpath \"$here/corpus\") (subpath \"$here/results\") (subpath \"/dev\"))
(deny file-read* (subpath \"$HOME/.ssh\") (subpath \"$HOME/.aws\") (subpath \"$HOME/.config\") (subpath \"$HOME/.claude\") (subpath \"$HOME/Library\") (subpath \"$HOME/Documents\") (subpath \"$HOME/Desktop\") (subpath \"$HOME/Downloads\") (literal \"$HOME/.npmrc\") (literal \"$HOME/.netrc\"))" "$@"
