# Naidu Calculator — native iPhone & Mac app

One SwiftUI app that morphs into **Basic**, **Scientific**, **Financial** (EMI, compound interest, NPV, IRR),
**Programmer** (hex/dec/oct/bin, bitwise, 8–64-bit) and **Unit Converter** modes.
Last mode, favorites and settings (theme, precision, angle unit) persist in `UserDefaults`.

Round-key, dark-graphite look with orange operators (light variant follows the theme setting).
Choose the calculator type from the round button at the **top right** (favorites first); it also holds
Add to Favorites and Settings.

Keypad behaviour: `%` is percent (`200×10%` = 20), `±` flips the sign of the current number, and after `=`
an operator continues from the result while a digit starts a new calculation.

| | Mac | iPhone / iPad |
|---|---|---|
| UI | Resizable window (opens at the compact mode size; keys scale up), round type button top right plus a **Calculator Type** menu-bar menu, ⌘1…⌘5 modes, ⌘D favorite, ⌘, settings, ⇧⌘C copy result | Full-screen keypad, type menu top right, decimal pad with ± in forms |
| Keyboard | Type expressions, Return/= evaluate, Esc clear, Delete erase, ⌘V paste | Same with a hardware keyboard |
| Build | `scripts/build-mac.sh` (Command Line Tools only) | `cd iOS && xcodegen` → open in Xcode (needs full Xcode) |

## Layout
```
Sources/CalculatorCore/   pure Swift: Mode protocol, Registry, parser, evaluators, modes, Prefs
Sources/CalculatorUI/     shared SwiftUI (adapts per platform); never references a specific mode
Sources/CalculatorMac/    macOS entry point + menu commands
iOS/                      XcodeGen spec, iOS entry point, asset catalog, XCUITests
Tests/                    Swift Testing: per-mode edge cases, registry extensibility, prefs, model
scripts/                  build-mac.sh, make-icon.swift
```

## Add a calculator mode
1. Create `Sources/CalculatorCore/Modes/<Name>Mode.swift` conforming to `Mode`
   (`id`, `name`, `summary`, `symbol`, `layout` = `.keypad` or `.form`, `validate`, `compute`).
2. Add it to the array in `Sources/CalculatorCore/Modes.swift`.
3. Add tests. No UI changes; `RegistryTests` proves a dummy mode works and that the UI names no mode.

## Correctness & safety
- Expressions are parsed by a hand-written recursive-descent parser (no `NSExpression`, no eval); only a fixed function table is callable.
- Basic, Financial and Units use `Foundation.Decimal` (0.1 + 0.2 = 0.3, money rounds half-up).
  Scientific uses `Double`. Programmer uses checked fixed-width integers and reports overflow.
- Division by zero, overflow, complex/undefined results, bad input and oversized expressions return messages instead of crashing.
- Stored preferences are validated on load.

## Build & test
```sh
swift test                       # all unit + model tests
scripts/build-mac.sh             # → "dist.noindex/Naidu Calculator.app" (universal, ad-hoc signed)
scripts/build-mac.sh --install   # …and replace "/Applications/Naidu Calculator.app" with it

# iPhone (needs Xcode from the App Store):
brew install xcodegen
cd iOS && xcodegen && open Calculator.xcodeproj
# Simulator tests:
xcodebuild test -project Calculator.xcodeproj -scheme Calculator -destination 'platform=iOS Simulator,name=iPhone 16'
```
To run on your own iPhone: Xcode → target *Calculator* → Signing & Capabilities → pick your team (a free Apple ID works;
the install then expires after 7 days) → select your iPhone → Run. Change the bundle ID if Xcode says it's taken.

With only Command Line Tools, the first `swift test` after a change occasionally fails with
"plugin for module 'TestingMacros' not found"; rerunning passes (`build-mac.sh` retries up to 3 times).

The Mac build is ad-hoc signed, so it runs on the Mac that built it. Sharing it with other Macs needs a Developer ID
certificate and notarization.
