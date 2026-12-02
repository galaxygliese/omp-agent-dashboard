#!/usr/bin/env bash
# Builds dist/OMP Agent Dashboard.app: compiled omp-dash server + native Swift shell.
set -euo pipefail
cd "$(dirname "$0")/.."

APP_NAME="OMP Agent Dashboard"
APP="dist/$APP_NAME.app"
VERSION=$(bun -e 'console.log(require("./package.json").version)')

echo "◆ installing dependencies"
bun install --frozen-lockfile >/dev/null 2>&1 || bun install >/dev/null

echo "◆ compiling server (omp-dash $VERSION)"
rm -rf "$APP" dist/omp-dash
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
bun build --compile --minify src/server/index.ts --outfile "$APP/Contents/Resources/omp-dash" >/dev/null

echo "◆ compiling macOS shell"
swiftc -O -swift-version 5 macos/main.swift -o "$APP/Contents/MacOS/OMPAgentDashboard" -framework Cocoa -framework WebKit
sed "s/__VERSION__/$VERSION/g" macos/Info.plist > "$APP/Contents/Info.plist"

echo "◆ rendering icon"
ICONSET=$(mktemp -d)/AppIcon.iconset
mkdir -p "$ICONSET"
swift macos/icon.swift "$ICONSET/icon_512x512@2x.png"
for s in 16 32 128 256 512; do
	sips -z $s $s "$ICONSET/icon_512x512@2x.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
	d=$((s * 2))
	[ $s -ne 512 ] && sips -z $d $d "$ICONSET/icon_512x512@2x.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

# Ad-hoc signature: required to run on Apple silicon; no Developer ID needed for a local build.
codesign --force --deep --sign - "$APP" >/dev/null 2>&1

echo "✔ built $APP"
