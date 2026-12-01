#!/bin/sh
# Rebuild Linkgo.app from webapp/launcher.applescript, with the Linkgo icon and an
# ad-hoc signature. Run from anywhere: sh webapp/build_app.sh

set -e
cd "$(dirname "$0")/.."

rm -rf Linkgo.app
osacompile -o Linkgo.app webapp/launcher.applescript

# osacompile names the executable "applet", so macOS privacy prompts asked whether
# "applet" could read your Downloads folder. Rename it and tell LaunchServices who
# it is, so the prompts say Linkgo.
mv Linkgo.app/Contents/MacOS/applet Linkgo.app/Contents/MacOS/Linkgo
plutil -replace CFBundleExecutable -string "Linkgo" Linkgo.app/Contents/Info.plist
plutil -replace CFBundleName -string "Linkgo" Linkgo.app/Contents/Info.plist
plutil -replace CFBundleDisplayName -string "Linkgo" Linkgo.app/Contents/Info.plist
plutil -replace CFBundleIdentifier -string "app.mmerghani.linkgo" Linkgo.app/Contents/Info.plist
plutil -replace CFBundleIconName -string "Linkgo" Linkgo.app/Contents/Info.plist
plutil -replace NSDownloadsFolderUsageDescription -string "Linkgo reads your Downloads folder so you can import music and video into your library." Linkgo.app/Contents/Info.plist

if [ -f webapp/Linkgo.icns ]; then
  cp webapp/Linkgo.icns Linkgo.app/Contents/Resources/Linkgo.icns
  plutil -replace CFBundleIconFile -string "Linkgo" Linkgo.app/Contents/Info.plist
  rm -f Linkgo.app/Contents/Resources/Assets.car
fi

codesign --force --deep --sign - Linkgo.app 2>/dev/null || true
echo "Built $PWD/Linkgo.app"
