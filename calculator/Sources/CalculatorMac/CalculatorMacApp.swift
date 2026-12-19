import CalculatorCore
import CalculatorUI
import SwiftUI

@main
struct CalculatorMacApp: App {
    // App is instantiated once; the model is @Observable so a plain stored property suffices.
    private let model = CalculatorModel()

    var body: some Scene {
        Window("Naidu Calculator", id: "main") {
            CalculatorRootView(model: model)   // sizes itself per mode
        }
        .windowToolbarStyle(.unified(showsTitle: true))
        .windowResizability(.contentSize)
        .commands { ModeCommands(model: model) }

        Settings {
            CalculatorSettingsView(model: model)
                .frame(width: 420)
                .padding(.vertical)
        }
    }
}

/// Mode menu with ⌘1…⌘9, generated from the registry (no per-mode code).
struct ModeCommands: Commands {
    let model: CalculatorModel

    var body: some Commands {
        CommandMenu("Mode") {
            ForEach(Array(model.registry.modes.enumerated()), id: \.offset) { i, m in
                if i < 9 {
                    Button(m.name) { model.select(m.id) }
                        .keyboardShortcut(KeyEquivalent(Character(String(i + 1))), modifiers: .command)
                } else {
                    Button(m.name) { model.select(m.id) }
                }
            }
            Divider()
            Button(model.isFavorite(model.currentID) ? "Remove from Favorites" : "Add to Favorites") { model.toggleFavorite() }
                .keyboardShortcut("d", modifiers: .command)
        }
        CommandGroup(after: .pasteboard) {
            Button("Copy Result") {
                guard let value = model.state.result?.outputs?.first?.value else { return }
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(value, forType: .string)
            }
            .keyboardShortcut("c", modifiers: [.command, .shift])
        }
    }
}
