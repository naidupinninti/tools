import CalculatorCore
import SwiftUI

/// Entry view for both apps. iPhone: mode chips + sheet settings. Mac: sidebar + Settings window.
public struct CalculatorRootView: View {
    @Bindable var model: CalculatorModel

    public init(model: CalculatorModel) { self.model = model }

    public var body: some View {
        content
            .preferredColorScheme(model.settings.theme.colorScheme)
            #if os(macOS)
            // preferredColorScheme doesn't reach every AppKit-backed surface; set the app appearance too.
            .onChange(of: model.settings.theme, initial: true) { _, theme in
                NSApp?.appearance = switch theme {
                case .system: nil
                case .light: NSAppearance(named: .aqua)
                case .dark: NSAppearance(named: .darkAqua)
                }
            }
            #endif
    }

    @ViewBuilder private var content: some View {
        #if os(macOS)
        NavigationSplitView {
            List(selection: Binding(get: { model.currentID }, set: { if let id = $0 { model.select(id) } })) {
                if !model.favoriteModes.isEmpty {
                    Section("Favorites") { rows(model.favoriteModes) }
                }
                Section(model.favoriteModes.isEmpty ? "Modes" : "All modes") { rows(model.otherModes) }
            }
            .navigationSplitViewColumnWidth(min: 180, ideal: 200)
        } detail: {
            ModeView(model: model)
                .id(model.currentID)
                .navigationTitle(model.current.name)
                .navigationSubtitle(model.current.summary)
                .toolbar { favoriteButton }
        }
        #else
        NavigationStack {
            VStack(spacing: 0) {
                ModePicker(model: model)
                ModeView(model: model).id(model.currentID)
            }
            .navigationTitle(model.current.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { favoriteButton }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { model.showSettings = true } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel("Settings")
                        .accessibilityIdentifier("settings")
                }
            }
            .sheet(isPresented: $model.showSettings) {
                NavigationStack {
                    CalculatorSettingsView(model: model)
                        .navigationTitle("Settings")
                        .toolbar { Button("Done") { model.showSettings = false } }
                }
                .presentationDetents([.medium])
            }
        }
        #endif
    }

    private func rows(_ modes: [any Mode]) -> some View {
        ForEach(modes, id: \.id) { m in
            Label(m.name, systemImage: m.symbol)
                .tag(m.id)
                .accessibilityIdentifier("mode.\(m.id)")
        }
    }

    private var favoriteButton: some View {
        let fav = model.isFavorite(model.currentID)
        return Button { model.toggleFavorite() } label: {
            Image(systemName: fav ? "star.fill" : "star").foregroundStyle(fav ? .yellow : .secondary)
        }
        .accessibilityLabel(fav ? "Remove \(model.current.name) from favorites" : "Add \(model.current.name) to favorites")
        .accessibilityIdentifier("favorite")
    }
}

#if os(iOS)
/// Horizontally scrolling mode chips; favorites first.
struct ModePicker: View {
    @Bindable var model: CalculatorModel

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(model.orderedModes, id: \.id) { m in
                        let selected = m.id == model.currentID
                        Button { model.select(m.id) } label: {
                            HStack(spacing: 4) {
                                if model.isFavorite(m.id) { Image(systemName: "star.fill").font(.caption2) }
                                Text(m.name)
                            }
                            .padding(.horizontal, 14)
                            .frame(minHeight: 36)
                            .background(selected ? Color.accentColor : Color.primary.opacity(0.07), in: Capsule())
                            .foregroundStyle(selected ? .white : .primary)
                        }
                        .buttonStyle(.plain)
                        .id(m.id)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                        .accessibilityIdentifier("mode.\(m.id)")
                    }
                }
                .padding(.horizontal)
                .padding(.vertical, 8)
            }
            .onAppear { proxy.scrollTo(model.currentID, anchor: .center) }
        }
    }
}
#endif

public struct CalculatorSettingsView: View {
    @Bindable var model: CalculatorModel
    public init(model: CalculatorModel) { self.model = model }

    public var body: some View {
        Form {
            Picker("Theme", selection: $model.settings.theme) {
                Text("System").tag(Theme.system)
                Text("Light").tag(Theme.light)
                Text("Dark").tag(Theme.dark)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("settings.theme")

            Stepper(value: $model.settings.precision, in: Settings.precisionRange) {
                LabeledContent("Precision", value: "\(model.settings.precision) digits")
            }
            .accessibilityIdentifier("settings.precision")

            Picker("Angle unit", selection: $model.settings.angle) {
                Text("Degrees").tag(AngleUnit.deg)
                Text("Radians").tag(AngleUnit.rad)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("settings.angle")
        }
        .formStyle(.grouped)
    }
}
