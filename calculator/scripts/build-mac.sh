#!/usr/bin/env bash
# Builds dist/Calculator.app (release, universal arm64+x86_64 when possible), ad-hoc signed.
# Needs only Command Line Tools. Usage: scripts/build-mac.sh [--skip-tests]
set -euo pipefail
cd "$(dirname "$0")/.."

APP=dist/Calculator.app
BUNDLE_ID="${BUNDLE_ID:-io.github.naidupinninti.calculator}"
VERSION="${VERSION:-1.0.0}"
BUILD="$(git rev-list --count HEAD 2>/dev/null || echo 1)"

# Command Line Tools sometimes fails to load the Swift Testing macro plugin on the first
# compile after a change ("plugin for module 'TestingMacros' not found"); one retry clears it.
if [[ "${1:-}" != "--skip-tests" ]]; then
  swift test || { echo "Retrying tests once (CLT macro-plugin flake)…"; swift test; }
fi

swift build -c release --product CalculatorMac --arch arm64 --arch x86_64 2>/dev/null \
  || swift build -c release --product CalculatorMac
BIN="$(swift build -c release --product CalculatorMac --show-bin-path 2>/dev/null)/CalculatorMac"
[[ -x "$BIN" ]] || BIN="$(find .build -path '*release/CalculatorMac' -type f -perm -111 | head -1)"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/Calculator"

# Icon: render macOS variant → iconset → .icns
TMP="$(mktemp -d)"
swift scripts/make-icon.swift "$TMP/icon-1024.png" mac >/dev/null
ICONSET="$TMP/AppIcon.iconset"; mkdir "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$TMP/icon-1024.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$TMP/icon-1024.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$TMP"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Calculator</string>
  <key>CFBundleDisplayName</key><string>Calculator</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
  <key>CFBundleExecutable</key><string>Calculator</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleVersion</key><string>${BUILD}</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.utilities</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticTermination</key><true/>
</dict></plist>
PLIST

# Ad-hoc signature: runs on this Mac. Distributing to other Macs needs a Developer ID + notarization.
codesign --force --deep --sign - --options runtime "$APP"
codesign --verify --strict "$APP"
echo "Built $APP ($(lipo -archs "$APP/Contents/MacOS/Calculator"))"
