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

struct ResultView: View {
    let result: CalcResult?
    var large = true

    var body: some View {
        Group {
            switch result {
            case .failure(let message)?:
                Text(message)
                    .foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .accessibilityLabel("Error: \(message)")
            case .success(let lines, _)?:
                VStack(alignment: .trailing, spacing: 4) {
                    ForEach(lines, id: \.self) { line in
                        HStack(alignment: .firstTextBaseline) {
                            Text(line.label).font(.callout).foregroundStyle(.secondary)
                            Spacer(minLength: 12)
                            Text(line.value)
                                .font(.system(size: large ? 26 : 20, weight: .semibold, design: .rounded))
                                .monospacedDigit()
                                .multilineTextAlignment(.trailing)
                                .textSelection(.enabled)
                                .minimumScaleFactor(0.5)
                                .lineLimit(2)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            case nil:
                Text(" ").font(.title3)
            }
        }
        .accessibilityIdentifier("result")
    }
}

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
                        } label: { Text("±").frame(minWidth: 32, minHeight: 32) }
                        .buttonStyle(.bordered)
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

    var body: some View {
        let state = model.state
        Form {
            Section {
                ForEach(layout.fields.filter { $0.visibleWhen(state.values) }, id: \.id) { f in
                    FieldControl(model: model, field: f, values: state.values)
                }
            }
            Section("Result") {
                ResultView(result: state.result, large: false)
            }
        }
        .formStyle(.grouped)
        .onAppear { if state.result == nil { model.recompute() } }
    }
}

struct KeypadModeView: View {
    @Bindable var model: CalculatorModel
    let layout: KeypadLayout
    @FocusState private var focused: Bool

    var body: some View {
        let state = model.state
        VStack(spacing: 12) {
            if !layout.fields.isEmpty {
                HStack {
                    ForEach(layout.fields, id: \.id) { f in
                        FieldControl(model: model, field: f, values: state.values)
                            .pickerStyle(.menu)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            VStack(alignment: .trailing, spacing: 6) {
                Text(state.expr.isEmpty ? "0" : state.expr)
                    .font(.system(size: 34, weight: .light, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(state.expr.isEmpty ? .secondary : .primary)
                    .lineLimit(2)
                    .minimumScaleFactor(0.4)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .accessibilityLabel("Expression")
                    .accessibilityValue(state.expr.isEmpty ? "empty" : state.expr)
                    .accessibilityIdentifier("expr")
                ResultView(result: state.result)
            }
            .padding(14)
            .background(.background.secondary, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(focused ? Color.accentColor : .clear, lineWidth: 2))

            Grid(horizontalSpacing: 8, verticalSpacing: 8) {
                ForEach(Array(layout.rows.enumerated()), id: \.offset) { _, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, key in
                            Button(key.label) { model.press(key) }
                                .buttonStyle(KeyButtonStyle(variant: key.variant))
                                .disabled(key.disabledWhen(state.values))
                                .accessibilityLabel(key.accessibilityLabel ?? key.label)
                                .accessibilityIdentifier("key.\(key.label)")
                                .gridCellColumns(key.span)
                                #if os(macOS)
                                .focusable(false)
                                #endif
                        }
                    }
                }
            }
            .frame(maxHeight: .infinity)
        }
        .padding()
        .background(.background)
        // Hardware keyboard (Mac, iPad, iPhone with keyboard): type, Return/= evaluates, Esc clears, Delete erases.
        .focusable()
        .focused($focused)
        .focusEffectDisabled()
        .onKeyPress(phases: .down) { press in
            switch press.key {
            case .return, KeyEquivalent("="): model.recompute(); return .handled
            case .escape: model.clear(); return .handled
            case .delete, .deleteForward: model.backspace(); return .handled
            default:
                guard press.modifiers.isDisjoint(with: [.command, .control]) else { return .ignored }
                let before = model.state.expr
                model.type(press.characters)
                return model.state.expr == before ? .ignored : .handled
            }
        }
        .pasteDestination(for: String.self) { strings in strings.forEach(model.type) }
        .onAppear { focused = true }
    }
}
