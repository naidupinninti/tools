#!/usr/bin/env bash
# Builds "dist.noindex/Naidu Calculator.app" (release, universal arm64+x86_64 when possible), ad-hoc signed.
# The ".noindex" folder keeps Spotlight/Launchpad from listing the build copy as a second app.
# Needs only Command Line Tools. Usage: scripts/build-mac.sh [--skip-tests] [--install]
#   --install  also replace "/Applications/Naidu Calculator.app" with the new build
set -euo pipefail
cd "$(dirname "$0")/.."

APP_NAME="${APP_NAME:-Naidu Calculator}"
OUT="dist.noindex"
APP="${OUT}/${APP_NAME}.app"
SKIP_TESTS=0; INSTALL=0
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=1 ;;
    --install) INSTALL=1 ;;
    *) echo "Unknown option: $arg (use --skip-tests, --install)"; exit 2 ;;
  esac
done
BUNDLE_ID="${BUNDLE_ID:-io.github.naidupinninti.calculator}"
VERSION="${VERSION:-1.0.0}"
BUILD="$(git rev-list --count HEAD 2>/dev/null || echo 1)"

# Command Line Tools sometimes fails to load the Swift Testing macro plugin on the first
# compiles after a change ("plugin for module 'TestingMacros' not found"); retrying clears it.
# Genuine test failures fail every attempt, so the build still stops on them.
if [[ $SKIP_TESTS == 0 ]]; then
  for attempt in 1 2 3; do
    swift test && break
    [[ $attempt == 3 ]] && { echo "Tests failed after 3 attempts"; exit 1; }
    echo "Retrying tests (attempt $((attempt + 1))/3; CLT macro-plugin flake)…"
  done
fi

swift build -c release --product CalculatorMac --arch arm64 --arch x86_64 2>/dev/null \
  || swift build -c release --product CalculatorMac
BIN="$(swift build -c release --product CalculatorMac --show-bin-path 2>/dev/null)/CalculatorMac"
[[ -x "$BIN" ]] || BIN="$(find .build -path '*release/CalculatorMac' -type f -perm -111 | head -1)"

rm -rf "$APP" dist   # also drop the old Spotlight-indexed "dist/" output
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
  <key>CFBundleName</key><string>${APP_NAME}</string>
  <key>CFBundleDisplayName</key><string>${APP_NAME}</string>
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

if [[ $INSTALL == 1 ]]; then
  DEST="/Applications/${APP_NAME}.app"
  osascript -e "quit app \"${APP_NAME}\"" 2>/dev/null || true
  rm -rf "$DEST"
  ditto "$APP" "$DEST"
  echo "Installed $DEST"
fi
