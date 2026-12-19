import CalculatorCore
import CalculatorUI
import SwiftUI

@main
struct CalculatorApp: App {
    private let model: CalculatorModel

    init() {
        // UI tests launch with a clean slate.
        if ProcessInfo.processInfo.arguments.contains("--reset-prefs") {
            UserDefaults.standard.removeObject(forKey: PrefsStore.key)
        }
        model = CalculatorModel()
    }

    var body: some Scene {
        WindowGroup {
            CalculatorRootView(model: model)
        }
    }
}
