// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Calculator",
    platforms: [.macOS(.v14), .iOS(.v17)],
    products: [
        .library(name: "CalculatorCore", targets: ["CalculatorCore"]),
        .library(name: "CalculatorUI", targets: ["CalculatorUI"]),
        .executable(name: "CalculatorMac", targets: ["CalculatorMac"]),
    ],
    targets: [
        // Pure logic, no UI imports: modes, registry, parser, preferences.
        .target(name: "CalculatorCore"),
        // Shared SwiftUI for iPhone and Mac.
        .target(name: "CalculatorUI", dependencies: ["CalculatorCore"]),
        // macOS app entry point (bundled into Calculator.app by scripts/build-mac.sh).
        .executableTarget(name: "CalculatorMac", dependencies: ["CalculatorUI"]),
        .testTarget(name: "CalculatorCoreTests", dependencies: ["CalculatorCore"]),
        // Model behaviour the views rely on (mode switching, favorites, persistence, keyboard filtering).
        .testTarget(name: "CalculatorUITests", dependencies: ["CalculatorUI", "CalculatorCore"]),
    ]
)
