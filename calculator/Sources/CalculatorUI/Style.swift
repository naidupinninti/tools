import CalculatorCore
import SwiftUI

extension Theme {
    var colorScheme: ColorScheme? {
        switch self { case .system: nil; case .light: .light; case .dark: .dark }
    }
}

struct KeyButtonStyle: ButtonStyle {
    let variant: Key.Variant
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: variant == .fn ? 17 : 22, weight: variant == .eq ? .semibold : .regular, design: .rounded))
            .frame(maxWidth: .infinity, minHeight: 44, maxHeight: .infinity)
            .foregroundStyle(foreground)
            .background(background.opacity(configuration.isPressed ? 0.6 : 1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .opacity(isEnabled ? 1 : 0.35)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .contentShape(Rectangle())
    }

    private var background: Color {
        switch variant {
        case .num: Color.primary.opacity(0.07)
        case .fn, .ctl: Color.primary.opacity(0.13)
        case .op: Color.accentColor.opacity(0.22)
        case .eq: Color.orange
        }
    }
    private var foreground: Color {
        switch variant {
        case .eq: .white
        case .ctl: .red
        case .op: .accentColor
        default: .primary
        }
    }
}
