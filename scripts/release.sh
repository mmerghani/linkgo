#!/bin/sh
# Build the downloadable release bundle.
#
#   sh scripts/release.sh 0.1.0
#
# Produces dist/Linkgo-<version>.zip (the app bundle) and dist/SHA256SUMS, then
# prints the commands that tag and publish it. install.sh downloads exactly these
# two assets.
set -e
cd "$(dirname "$0")/.."

VERSION=${1:?usage: sh scripts/release.sh <version>   (for example 0.1.0)}

case "$VERSION" in
  v*) echo "pass the version without the leading v: 0.1.0" >&2; exit 1 ;;
esac

sh webapp/build_app.sh

rm -rf dist
mkdir -p dist
# ditto keeps the bundle's executable bit and extended attributes, which plain
# zip does not; losing either stops the app from launching after download.
ditto -c -k --sequesterRsrc --keepParent Linkgo.app "dist/Linkgo-$VERSION.zip"
( cd dist && shasum -a 256 "Linkgo-$VERSION.zip" > SHA256SUMS )

cat dist/SHA256SUMS
cat <<EOF

Built dist/Linkgo-$VERSION.zip and dist/SHA256SUMS.

Publish:
  git tag v$VERSION
  git push origin v$VERSION
  gh release create v$VERSION dist/Linkgo-$VERSION.zip dist/SHA256SUMS \\
    --title "Linkgo $VERSION" --notes-file release-notes/$VERSION.md
EOF
