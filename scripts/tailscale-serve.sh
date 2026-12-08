#!/bin/sh
# Share the running Linkgo page with your own devices over Tailscale.
#
#   sh scripts/tailscale-serve.sh           start sharing on your tailnet
#   sh scripts/tailscale-serve.sh status    show what is currently shared
#   sh scripts/tailscale-serve.sh stop      stop sharing
#
# The server keeps listening on 127.0.0.1:8791. Tailscale puts an HTTPS name in
# front of it that only devices signed in to your tailnet can reach, so nothing
# is published to the internet and Linkgo needs no login of its own.
set -e
cd "$(dirname "$0")/.."

PORT=${LINKGO_PORT:-8791}

find_tailscale() {
  # The macOS app only answers through its own binary path; a symlink into it
  # fails the bundle check, so prefer the real path when it exists.
  if [ -x "/Applications/Tailscale.app/Contents/MacOS/Tailscale" ]; then
    echo "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
  elif command -v tailscale >/dev/null 2>&1; then
    echo "tailscale"
  else
    echo ""
  fi
}

TS=$(find_tailscale)
if [ -z "$TS" ]; then
  echo "Tailscale is not installed." >&2
  echo "Install it from https://tailscale.com/download/mac, sign in, then run this again." >&2
  exit 1
fi

case "${1:-start}" in
  status)
    "$TS" serve status
    exit 0
    ;;
  stop)
    "$TS" serve reset
    echo "Stopped sharing Linkgo on the tailnet."
    exit 0
    ;;
  start) ;;
  *)
    echo "usage: sh scripts/tailscale-serve.sh [start|status|stop]" >&2
    exit 2
    ;;
esac

if ! "$TS" ip -4 >/dev/null 2>&1; then
  echo "Tailscale is not signed in yet." >&2
  "$TS" status 2>&1 | sed -n 's/^Log in at: /Sign in here: /p'
  echo "Sign in to Tailscale.app, then run this again." >&2
  exit 1
fi

if ! curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null; then
  echo "Linkgo is not running." >&2
  echo "Open Linkgo.app first, then run this again." >&2
  exit 1
fi

"$TS" serve --bg "$PORT"

echo
echo "Open the https:// address below in Safari on your phone, then use"
echo "Share > Add to Home Screen. Only devices on your tailnet can reach it."
echo
"$TS" serve status
