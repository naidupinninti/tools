#!/bin/bash
# Builds and ad-hoc signs build/BlinkBreak.app (Apple silicon and Intel).
set -euo pipefail
cd "$(dirname "$0")"

# Ignore any inherited SDKROOT, which may point to an SDK that is missing.
unset SDKROOT
SDK="$(xcrun --sdk macosx --show-sdk-path)"

APP="build/BlinkBreak.app"
rm -rf build
mkdir -p "$APP/Contents/MacOS"

for arch in arm64 x86_64; do
    xcrun --sdk macosx swiftc -O -swift-version 5 \
        -sdk "$SDK" -target "$arch-apple-macosx13.0" \
        Sources/*.swift -o "build/BlinkBreak-$arch"
done

lipo -create build/BlinkBreak-arm64 build/BlinkBreak-x86_64 \
    -output "$APP/Contents/MacOS/BlinkBreak"
rm build/BlinkBreak-arm64 build/BlinkBreak-x86_64

cp Info.plist "$APP/Contents/Info.plist"
codesign --force --sign - "$APP"
codesign --verify --strict "$APP"
echo "Built $PWD/$APP"
