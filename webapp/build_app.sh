#!/bin/sh
# Rebuild Linkgo.app from webapp/launcher.applescript, with the Linkgo icon and an
# ad-hoc signature. Run from anywhere: sh webapp/build_app.sh

set -e
cd "$(dirname "$0")/.."

rm -rf Linkgo.app
osacompile -o Linkgo.app webapp/launcher.applescript

if [ -f webapp/Linkgo.icns ]; then
  cp webapp/Linkgo.icns Linkgo.app/Contents/Resources/Linkgo.icns
  plutil -replace CFBundleIconFile -string "Linkgo" Linkgo.app/Contents/Info.plist
  rm -f Linkgo.app/Contents/Resources/Assets.car
fi

codesign --force --deep --sign - Linkgo.app 2>/dev/null || true
echo "Built $PWD/Linkgo.app"
