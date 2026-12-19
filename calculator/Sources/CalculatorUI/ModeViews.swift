import CalculatorCore
import SwiftUI

/// Renders any mode from its declared layout.
struct ModeView: View {
    @Bindable var model: CalculatorModel

    var body: some View {
        switch model.current.layout {
        case .keypad(let k): KeypadModeView(model: model, layout: k)
        case .form(let f): FormModeView(model: model, layout: f)
        }
    }
}

/// Operator glyphs drawn as SF Symbols for a cleaner look; anything else is shown as text.
private let keySymbols: [String: String] = [
    "⌫": "delete.left", "±": "plus.forwardslash.minus", "÷": "divide", "×": "multiply",
    "−": "minus", "+": "plus", "=": "equal", "%": "percent",
]

/// Pretty-print an expression for the display (the stored expression keeps ASCII operators).
func displayExpression(_ s: String) -> String {
    s.replacingOccurrences(of: "*", with: "×").replacingOccurrences(of: "/", with: "÷")
}

// MARK: - Keypad modes

struct KeypadMetrics {
    let spacing: CGFloat, padding: CGFloat, minKey: CGFloat, maxKey: CGFloat, maxMainFont: CGFloat
    /// Space kept for the display above the keys (more when option pickers are shown).
    let display: CGFloat, fields: CGFloat

    #if os(macOS)
    static let current = KeypadMetrics(spacing: 8, padding: 12, minKey: 48, maxKey: 120, maxMainFont: 80, display: 112, fields: 40)
    #else
    static let current = KeypadMetrics(spacing: 12, padding: 16, minKey: 36, maxKey: 96, maxMainFont: 88, display: 150, fields: 52)
    #endif

    /// Largest key that fits both the width and the height left after the display.
    func keySize(for layout: KeypadLayout, in available: CGSize) -> CGFloat {
        let cols = CGFloat(layout.columns), rows = CGFloat(layout.rows.count)
        let byWidth = (available.width - 2 * padding - (cols - 1) * spacing) / cols
        let reserved = display + (layout.fields.isEmpty ? 0 : fields + 56) + padding
        let byHeight = (available.height - reserved - (rows - 1) * spacing) / rows
        return max(minKey, min(byWidth, byHeight, maxKey)).rounded(.down)
    }
}

struct KeypadModeView: View {
    @Bindable var model: CalculatorModel
    let layout: KeypadLayout
    @FocusState private var focused: Bool

    var body: some View {
        // Keys scale with the space available (window size on Mac, screen on iPhone).
        GeometryReader { geo in
            let m = KeypadMetrics.current
            content(keySize: m.keySize(for: layout, in: geo.size), spacing: m.spacing,
                    mainFont: min(m.maxMainFont, max(40, geo.size.width * 0.17)))
        }
    }

    private func content(keySize: CGFloat, spacing: CGFloat, mainFont: CGFloat) -> some View {
        let state = model.state
        return VStack(spacing: 10) {
            DisplayView(state: state, mainFont: mainFont)
                .frame(maxHeight: .infinity, alignment: .bottom)
            if !layout.fields.isEmpty { optionPickers(state.values) }
            keyGrid(state.values, keySize: keySize, spacing: spacing)
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 12)
        // Hardware keyboard: type, Return/= evaluates, Esc clears, Delete erases.
        .focusable()
        .focused($focused)
        .focusEffectDisabled()
        .onKeyPress(phases: .down, action: handleKey)
        .modifier(PasteIntoKeypad(model: model))
        .defaultFocus($focused, true)
        .onAppear {
            focused = true
            // A freshly switched-in mode can miss the first focus pass; claim it again next turn.
            Task { @MainActor in focused = true }
        }
    }

    private func handleKey(_ press: KeyPress) -> KeyPress.Result {
        switch press.key {
        case .return, KeyEquivalent("="): model.evaluate(); return .handled
        case .escape: model.clear(); return .handled
        case .delete, .deleteForward: model.backspace(); return .handled
        default:
            guard press.modifiers.isDisjoint(with: [.command, .control]) else { return .ignored }
            let before = model.state
            model.type(press.characters)
            return model.state == before ? .ignored : .handled
        }
    }

    private func optionPickers(_ values: Values) -> some View {
        HStack(spacing: 8) {
            ForEach(layout.fields, id: \.id) { f in
                Picker(f.label, selection: Binding(get: { values[f.id] ?? "" }, set: { model.setValue(f.id, $0) })) {
                    ForEach(f.options(values), id: \.value) { Text($0.label).tag($0.value) }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .fixedSize()
                .accessibilityLabel(f.label)
                .accessibilityIdentifier("field.\(f.id)")
            }
            Spacer(minLength: 0)
        }
    }

    private func keyGrid(_ values: Values, keySize: CGFloat, spacing: CGFloat) -> some View {
        Grid(horizontalSpacing: spacing, verticalSpacing: spacing) {
            ForEach(Array(layout.rows.enumerated()), id: \.offset) { _, row in
                GridRow {
                    ForEach(Array(row.enumerated()), id: \.offset) { _, key in
                        KeyButton(model: model, key: key, size: keySize, spacing: spacing, disabled: key.disabledWhen(values))
                    }
                }
            }
        }
        .fixedSize()
    }
}

struct KeyButton: View {
    let model: CalculatorModel
    let key: Key
    let size: CGFloat
    let spacing: CGFloat
    let disabled: Bool

    var body: some View {
        let span = CGFloat(key.span)
        let width: CGFloat = size * span + spacing * (span - 1)
        Button { model.press(key) } label: { label }
            .buttonStyle(KeyButtonStyle(variant: key.variant, size: size))
            .frame(width: width, height: size)
            .disabled(disabled)
            .gridCellColumns(key.span)
            .accessibilityLabel(key.accessibilityLabel ?? key.label)
            .accessibilityIdentifier("key.\(key.label)")
            #if os(macOS)
            .focusable(false)
            #endif
    }

    @ViewBuilder private var label: some View {
        if let symbol = keySymbols[key.label] {
            Image(systemName: symbol).font(.system(size: size * 0.36, weight: .medium))
        } else {
            Text(key.label)
        }
    }
}

/// Big right-aligned number; after "=" the expression moves to a small line above the result.
struct DisplayView: View {
    let state: ModeState
    let mainFont: CGFloat
    @Environment(\.palette) private var palette

    private var lines: [OutputLine] { state.showingResult ? (state.result?.outputs ?? []) : [] }
    private var error: String? { state.showingResult ? state.result?.error : nil }
    private var mainText: String {
        if let v = lines.first?.value { return v }
        return state.expr.isEmpty ? "0" : displayExpression(state.expr)
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 2) {
            previousLine
            mainLine
            ForEach(Array(lines.dropFirst()), id: \.self) { extraLine($0) }
        }
        .padding(.horizontal, 6)
    }

    private var previousLine: some View {
        HStack(alignment: .firstTextBaseline) {
            if let label = lines.first?.label, !label.isEmpty {
                Text(label).font(.caption.weight(.semibold)).foregroundStyle(palette.displaySecondary)
            }
            Spacer(minLength: 8)
            Text(state.showingResult ? displayExpression(state.expr) : " ")
                .font(.system(size: mainFont * 0.38))
                .foregroundStyle(palette.displaySecondary)
                .lineLimit(1)
                .truncationMode(.head)
                .accessibilityIdentifier("expr.previous")
        }
    }

    @ViewBuilder private var mainLine: some View {
        if let error {
            Text(error)
                .font(.system(size: mainFont * 0.5))
                .foregroundStyle(palette.accent)
                .lineLimit(2)
                .minimumScaleFactor(0.4)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .accessibilityLabel("Error: \(error)")
                .accessibilityIdentifier("result")
        } else {
            Text(mainText)
                .font(.system(size: mainFont, weight: .light))
                .monospacedDigit()
                .foregroundStyle(palette.display)
                .lineLimit(1)
                .truncationMode(.head)
                .minimumScaleFactor(0.3)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .accessibilityIdentifier(state.showingResult ? "result" : "expr")
        }
    }

    private func extraLine(_ line: OutputLine) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(line.label).font(.caption.weight(.semibold)).foregroundStyle(palette.displaySecondary)
            Spacer(minLength: 8)
            Text(line.value)
                .font(.system(size: mainFont * 0.36))
                .foregroundStyle(palette.display)
                .monospacedDigit()
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .textSelection(.enabled)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Form modes

struct FieldControl: View {
    @Bindable var model: CalculatorModel
    let field: Field
    let values: Values

    var body: some View {
        let binding = Binding(get: { values[field.id] ?? "" }, set: { model.setValue(field.id, $0) })
        switch field.kind {
        case .select:
            Picker(field.label, selection: binding) {
                ForEach(field.options(values), id: \.value) { Text($0.label).tag($0.value) }
            }
            .accessibilityIdentifier("field.\(field.id)")
        case .number, .text:
            LabeledContent {
                HStack {
                    TextField(field.label, text: binding, prompt: Text(field.label))
                        .labelsHidden()
                        .multilineTextAlignment(.trailing)
                        .monospacedDigit()
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .keyboardType(field.kind == .number ? .decimalPad : .numbersAndPunctuation)
                        .textInputAutocapitalization(.never)
                        #endif
                        .accessibilityIdentifier("field.\(field.id)")
                    if field.kind == .number {
                        // iOS decimal pads have no minus key.
                        Button {
                            let v = binding.wrappedValue
                            binding.wrappedValue = v.hasPrefix("-") ? String(v.dropFirst()) : "-" + v
                        } label: { Image(systemName: "plus.forwardslash.minus").frame(width: 22, height: 22) }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("Toggle sign of \(field.label)")
                    }
                }
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(field.label)
                    if let hint = field.hint { Text(hint).font(.caption).foregroundStyle(.secondary) }
                }
            }
        }
    }
}

struct FormModeView: View {
    @Bindable var model: CalculatorModel
    let layout: FormLayout
    @Environment(\.palette) private var palette

    var body: some View {
        let state = model.state
        Form {
            Section {
                ForEach(layout.fields.filter { $0.visibleWhen(state.values) }, id: \.id) { f in
                    FieldControl(model: model, field: f, values: state.values)
                }
            }
            .listRowBackground(palette.card)

            Section("Result") {
                resultRows(state.result)
            }
            .listRowBackground(palette.card)
            .accessibilityIdentifier("result")
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
        .onAppear { if state.result == nil { model.recompute() } }
    }

    @ViewBuilder private func resultRows(_ result: CalcResult?) -> some View {
        switch result {
        case .failure(let message)?:
            Text(message).foregroundStyle(palette.accent).accessibilityLabel("Error: \(message)")
        case .success(let lines, _)?:
            ForEach(lines, id: \.self) { line in
                HStack(alignment: .firstTextBaseline) {
                    Text(line.label).foregroundStyle(palette.displaySecondary)
                    Spacer(minLength: 12)
                    Text(line.value)
                        .font(.system(size: 26, weight: .light))
                        .monospacedDigit()
                        .foregroundStyle(palette.display)
                        .minimumScaleFactor(0.5)
                        .lineLimit(1)
                        .textSelection(.enabled)
                }
                .accessibilityElement(children: .combine)
            }
        case nil:
            Text(" ")
        }
    }
}

/// ⌘V types pasted text into the keypad. `pasteDestination` needs iOS 27, so older iOS skips it.
private struct PasteIntoKeypad: ViewModifier {
    let model: CalculatorModel
    func body(content: Content) -> some View {
        #if os(macOS)
        content.pasteDestination(for: String.self) { strings in strings.forEach(model.type) }
        #else
        if #available(iOS 27.0, *) {
            content.pasteDestination(for: String.self) { strings in strings.forEach(model.type) }
        } else {
            content
        }
        #endif
    }
}
