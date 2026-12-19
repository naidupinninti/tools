import CalculatorCore
import SwiftUI

extension Theme {
    var colorScheme: ColorScheme? {
        switch self { case .system: nil; case .light: .light; case .dark: .dark }
    }
}

/// Colours for the calculator look: dark graphite with orange operators (light variant for light mode).
struct Palette {
    let background, display, displaySecondary: Color
    let digit, digitText, function, functionText, control, controlText, accent, accentText: Color
    let card: Color

    static func forScheme(_ scheme: ColorScheme) -> Palette {
        let orange = Color(red: 1.0, green: 0.584, blue: 0.0)
        return scheme == .dark
            ? Palette(background: Color(white: 0.12), display: .white, displaySecondary: Color(white: 0.6),
                      digit: Color(white: 0.36), digitText: .white,
                      function: Color(white: 0.22), functionText: .white,
                      control: Color(white: 0.55), controlText: .white,
                      accent: orange, accentText: .white, card: Color(white: 0.17))
            : Palette(background: Color(white: 0.95), display: .black, displaySecondary: Color(white: 0.45),
                      digit: .white, digitText: .black,
                      function: Color(white: 0.86), functionText: .black,
                      control: Color(white: 0.78), controlText: .black,
                      accent: orange, accentText: .white, card: .white)
    }

    func fill(_ v: Key.Variant) -> Color {
        switch v { case .num: digit; case .fn: function; case .ctl: control; case .op, .eq: accent }
    }
    func text(_ v: Key.Variant) -> Color {
        switch v { case .num: digitText; case .fn: functionText; case .ctl: controlText; case .op, .eq: accentText }
    }
}

struct PaletteKey: EnvironmentKey { static let defaultValue = Palette.forScheme(.dark) }
extension EnvironmentValues {
    var palette: Palette {
        get { self[PaletteKey.self] }
        set { self[PaletteKey.self] = newValue }
    }
}

/// Round key (pill when it spans several columns), with a subtle glassy highlight like the reference.
struct KeyButtonStyle: ButtonStyle {
    let variant: Key.Variant
    let size: CGFloat
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.palette) private var palette

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: fontSize(configuration), weight: .regular))
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .padding(.horizontal, 4)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .foregroundStyle(palette.text(variant))
            .background {
                Capsule(style: .continuous)
                    .fill(palette.fill(variant))
                    .overlay(Capsule(style: .continuous).fill(
                        LinearGradient(colors: [.white.opacity(0.10), .clear], startPoint: .top, endPoint: .center)))
                    .overlay(Capsule(style: .continuous).fill(Color.white.opacity(configuration.isPressed ? 0.25 : 0)))
            }
            .opacity(isEnabled ? 1 : 0.3)
            .contentShape(Capsule())
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }

    private func fontSize(_ c: Configuration) -> CGFloat {
        // Word keys (sin, AND, ans…) get a smaller font than single glyphs.
        let base = size * 0.42
        return variant == .fn ? base * 0.72 : base
    }
}

/// Small calculator glyph for the mode-menu button (drawn, so it never depends on an SF Symbol name).
struct CalculatorGlyph: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .stroke(lineWidth: 1.6)
            .frame(width: 14, height: 18)
            .overlay(alignment: .top) {
                VStack(spacing: 2) {
                    RoundedRectangle(cornerRadius: 1).frame(width: 8, height: 3)
                    ForEach(0..<3, id: \.self) { _ in
                        HStack(spacing: 2) { ForEach(0..<3, id: \.self) { _ in Circle().frame(width: 2.2, height: 2.2) } }
                    }
                }
                .padding(.top, 3)
            }
    }
}
