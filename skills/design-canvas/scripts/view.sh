#!/usr/bin/env bash
# Print what the person sees on an open design canvas: what is selected, the item
# they last pressed inside, and the items and board notes in view in reading order,
# with where each sits on their screen.
# Usage: view.sh <canvas-url>
#
# Read it when a message in the chat points at something on the canvas without
# naming it: "this one", "the left one", "these two", "the second version".
set -uo pipefail

die() { echo "design-canvas: $*" >&2; exit 1; }

url="${1:-}"
url="${url%/}"
[[ "$url" =~ ^http://(127\.0\.0\.1|localhost):[0-9]+$ ]] ||
  die "usage: view.sh <canvas-url>, such as http://127.0.0.1:4567/"

body="$(mktemp)"
trap 'rm -f "$body"' EXIT
status="$(curl -sS -o "$body" -w '%{http_code} %{content_type}' --max-time 10 \
  "$url/__design-canvas/agent/view" 2>/dev/null)" || status=""

case "${status%% *}" in
  200)
    # A canvas whose shell has no view answers with its own page.
    [[ "$status" == "200 text/html"* ]] &&
      die "the canvas at $url/ cannot say what it shows. Run the skill's scripts/update.sh on it and restart its dev server; until then, ask the person which item they mean."
    cat "$body"
    ;;
  "")
    die "the canvas at $url/ is not running. Ask the person which item they mean."
    ;;
  *)
    die "the canvas answered $status: $(head -c 200 "$body"). Ask the person which item they mean."
    ;;
esac
