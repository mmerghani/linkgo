#!/usr/bin/env bash
# Linkgo installer — one line, no clone, no uv sync by hand:
#
#   curl -fsSL https://raw.githubusercontent.com/mmerghani/linkgo/main/install.sh | bash
#
# What it does:
#   1. downloads the Linkgo source for the newest release into
#      ~/Library/Application Support/Linkgo/app
#   2. creates that project's Python environment with uv (installing uv if needed)
#   3. lets spotDL fetch its own FFmpeg when the system has none
#   4. downloads Linkgo.app, checks it against the release checksum, and puts it in
#      /Applications (or ~/Applications when /Applications is not writable)
#   5. opens it
#
# Overrides, mostly for testing:
#   LINKGO_VERSION=0.1.0      install a specific release instead of the newest
#   LINKGO_SUPPORT_DIR=...    where the source and environment go
#   LINKGO_APPS_DIR=...       where Linkgo.app goes
#   LINKGO_SKIP_APP=1         install only the source and environment
#   LINKGO_NO_OPEN=1          install everything but do not launch the app

set -euo pipefail

REPO="${LINKGO_REPO:-mmerghani/linkgo}"
VERSION="${LINKGO_VERSION:-}"
SUPPORT="${LINKGO_SUPPORT_DIR:-$HOME/Library/Application Support/Linkgo}"
APPS_DIR="${LINKGO_APPS_DIR:-/Applications}"
SKIP_APP="${LINKGO_SKIP_APP:-}"

say() { printf '%s\n' "$*"; }
fail() { printf 'error: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || fail "Linkgo.app is macOS only. The server itself runs anywhere — see docs/installation.md."

if [ -z "$VERSION" ]; then
  VERSION=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" \
    | sed -n 's/.*"tag_name": *"v\{0,1\}\([^"]*\)".*/\1/p' | head -1)
  VERSION="${VERSION:-0.1.0}"
fi

BASE="https://github.com/$REPO/releases/download/v$VERSION"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

say "Installing Linkgo $VERSION"

if ! command -v uv >/dev/null 2>&1; then
  say "Installing uv (the Python toolchain Linkgo uses)"
  curl -fsSL https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
fi
command -v uv >/dev/null 2>&1 || fail "uv installed but is not on PATH; open a new terminal and run this again."

say "Fetching Linkgo source"
curl -fL "https://github.com/$REPO/archive/refs/tags/v$VERSION.tar.gz" -o "$TMP/src.tar.gz" \
  || fail "could not download the source for v$VERSION"

mkdir -p "$SUPPORT"
# Keep the existing environment across updates so only changed packages reinstall.
if [ -d "$SUPPORT/app/.venv" ]; then mv "$SUPPORT/app/.venv" "$TMP/venv"; fi
rm -rf "$SUPPORT/app"
mkdir -p "$SUPPORT/app"
tar -xzf "$TMP/src.tar.gz" -C "$SUPPORT/app" --strip-components=1
if [ -d "$TMP/venv" ]; then mv "$TMP/venv" "$SUPPORT/app/.venv"; fi

say "Creating the Python environment (a minute on the first install)"
if ! (cd "$SUPPORT/app" && uv sync --frozen --quiet --python 3.13); then
  (cd "$SUPPORT/app" && uv sync --frozen --quiet) || fail "uv could not create the environment; run 'uv sync' in $SUPPORT/app to see why."
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  say "No system FFmpeg — letting spotDL fetch its own copy"
  "$SUPPORT/app/.venv/bin/spotdl" --download-ffmpeg \
    || say "warning: could not fetch FFmpeg. Install it later with: brew install ffmpeg"
fi

if [ -n "$SKIP_APP" ]; then
  say "Source and environment installed in $SUPPORT/app (app bundle skipped)"
  exit 0
fi

say "Downloading Linkgo.app"
curl -fL "$BASE/Linkgo-$VERSION.zip" -o "$TMP/Linkgo.zip" \
  || fail "no Linkgo-$VERSION.zip asset on the v$VERSION release"
curl -fL "$BASE/SHA256SUMS" -o "$TMP/SHA256SUMS" \
  || fail "no SHA256SUMS asset on the v$VERSION release"

EXPECTED=$(awk '$2 ~ /Linkgo-.*\.zip$/ {print $1; exit}' "$TMP/SHA256SUMS")
[ -n "$EXPECTED" ] || fail "SHA256SUMS does not list the app bundle"
ACTUAL=$(shasum -a 256 "$TMP/Linkgo.zip" | awk '{print $1}')
[ "$EXPECTED" = "$ACTUAL" ] || fail "checksum mismatch: expected $EXPECTED, got $ACTUAL"
say "Checksum ok: $ACTUAL"

mkdir -p "$APPS_DIR" 2>/dev/null || true
TARGET="$APPS_DIR/Linkgo.app"
if [ ! -d "$APPS_DIR" ] || [ ! -w "$APPS_DIR" ]; then
  APPS_DIR="$HOME/Applications"
  TARGET="$APPS_DIR/Linkgo.app"
  mkdir -p "$APPS_DIR"
fi
rm -rf "$TARGET"
ditto -x -k "$TMP/Linkgo.zip" "$APPS_DIR"
xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true

say ""
say "Linkgo $VERSION is installed."
say "  app:      $TARGET"
say "  source:   $SUPPORT/app"
if [ -n "${LINKGO_NO_OPEN:-}" ]; then
  say "Installed. Open $TARGET when you want it."
else
  say "Opening it — the page comes up in your browser on 127.0.0.1:8791."
  open "$TARGET"
fi
