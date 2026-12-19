import CalculatorCore
import SwiftUI

/// Entry view for both apps: one compact calculator; the mode menu sits top-right.
public struct CalculatorRootView: View {
    @Bindable var model: CalculatorModel
    @Environment(\.colorScheme) private var systemScheme

    public init(model: CalculatorModel) { self.model = model }

    private var scheme: ColorScheme { model.settings.theme.colorScheme ?? systemScheme }

    public var body: some View {
        let palette = Palette.forScheme(scheme)
        VStack(spacing: 0) {
            #if os(iOS)
            topBar
            #endif
            ModeView(model: model)
                .id(model.currentID)
        }
        #if os(macOS)
        .frame(width: macSize.width, height: macSize.height)
        // The menu lives in the window's title bar, level with the traffic lights.
        .toolbar {
            ToolbarItem(placement: .primaryAction) { ModeMenu(model: model, inToolbar: true) }
        }
        .modifier(TransparentToolbar())
        #endif
        .background(palette.background.ignoresSafeArea())
        .environment(\.palette, palette)
        .tint(palette.accent)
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
        #else
        .sheet(isPresented: $model.showSettings) {
            NavigationStack {
                CalculatorSettingsView(model: model)
                    .navigationTitle("Settings")
                    .toolbar { Button("Done") { model.showSettings = false } }
            }
            .presentationDetents([.medium])
        }
        #endif
    }

    #if os(iOS)
    private var topBar: some View {
        HStack {
            Text(model.current.name)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
                .accessibilityIdentifier("modeName")
            Spacer()
            ModeMenu(model: model)
        }
        .padding(.horizontal, 16)
        .frame(height: 48)
    }
    #endif

    #if os(macOS)
    /// Window size follows the mode's layout (the window uses .contentSize resizability).
    private var macSize: CGSize {
        switch model.current.layout {
        case .keypad(let k):
            let cols = CGFloat(k.columns), rows = CGFloat(k.rows.count)
            let key = MacMetrics.keySize(columns: k.columns)
            let width = cols * key + (cols - 1) * MacMetrics.spacing + 2 * MacMetrics.padding
            let fields: CGFloat = k.fields.isEmpty ? 0 : 40
            // Modes with option fields tend to show several result lines (e.g. HEX/OCT/BIN).
            let display: CGFloat = k.fields.isEmpty ? 112 : 168
            let height = fields + display + rows * key + (rows - 1) * MacMetrics.spacing + MacMetrics.padding
            return CGSize(width: width, height: height)
        case .form:
            return CGSize(width: 360, height: 480)
        }
    }
    #endif
}

#if os(macOS)
/// Let the calculator background show through the title bar (macOS 15+; older systems keep the default bar).
struct TransparentToolbar: ViewModifier {
    func body(content: Content) -> some View {
        if #available(macOS 15.0, *) {
            content.toolbarBackgroundVisibility(.hidden, for: .windowToolbar)
        } else {
            content
        }
    }
}
#endif

enum MacMetrics {
    static let key: CGFloat = 48
    static let spacing: CGFloat = 8
    static let padding: CGFloat = 12
    /// Narrowest window that still shows the full title ("Naidu Calculator") beside the traffic lights and menu button.
    static let minWidth: CGFloat = 280

    /// Keys grow when a narrow keypad (e.g. 4 columns) would make the window thinner than `minWidth`.
    static func keySize(columns: Int) -> CGFloat {
        let c = CGFloat(columns)
        return max(key, ((minWidth - 2 * padding - (c - 1) * spacing) / c).rounded(.down))
    }
}

/// The top-right button: choose a calculator type, manage favorites, open settings.
struct ModeMenu: View {
    @Bindable var model: CalculatorModel
    /// In the Mac title bar the system draws the round button; elsewhere we draw it.
    var inToolbar = false
    @Environment(\.palette) private var palette

    var body: some View {
        let selection = Binding(get: { model.currentID }, set: { model.select($0) })
        Menu {
            if !model.favoriteModes.isEmpty {
                Picker("Favorites", selection: selection) {
                    ForEach(model.favoriteModes, id: \.id) { m in Label(m.name, systemImage: m.symbol).tag(m.id) }
                }
                .pickerStyle(.inline)
            }
            Picker(model.favoriteModes.isEmpty ? "Calculator type" : "All types", selection: selection) {
                ForEach(model.otherModes, id: \.id) { m in Label(m.name, systemImage: m.symbol).tag(m.id) }
            }
            .pickerStyle(.inline)
            Divider()
            let fav = model.isFavorite(model.currentID)
            Button { model.toggleFavorite() } label: {
                Label(fav ? "Remove from Favorites" : "Add to Favorites", systemImage: fav ? "star.slash" : "star")
            }
            #if os(macOS)
            SettingsLink { Label("Settings…", systemImage: "gearshape") }
            #else
            Button { model.showSettings = true } label: { Label("Settings…", systemImage: "gearshape") }
            #endif
        } label: {
            if inToolbar {
                CalculatorGlyph()
            } else {
                CalculatorGlyph()
                    .foregroundStyle(palette.display)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(palette.function))
                    .overlay(Circle().stroke(Color.white.opacity(0.12)))
                    .contentShape(Circle())
            }
        }
        .menuIndicator(.hidden)
        .modifier(PlainMenuButton(enabled: !inToolbar))
        .fixedSize()
        .accessibilityLabel("Calculator type: \(model.current.name)")
        .accessibilityIdentifier("modeMenu")
        .help("Choose calculator type")
    }
}

/// Outside the toolbar, drop the default bordered menu chrome so our round glyph button shows as drawn.
struct PlainMenuButton: ViewModifier {
    let enabled: Bool
    func body(content: Content) -> some View {
        if enabled { content.menuStyle(.button).buttonStyle(.plain) } else { content }
    }
}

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
