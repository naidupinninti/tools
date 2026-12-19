@testable import CalculatorCore

func S(precision: Int = 10, angle: AngleUnit = .deg) -> Settings { Settings(theme: .system, precision: precision, angle: angle) }

func outputs(_ m: any Mode, expr: String = "", _ values: Values = [:], _ s: Settings = S()) -> [OutputLine] {
    let r = run(m, ModeInput(expr: expr, values: values), settings: s)
    guard let o = r.outputs else { return [OutputLine("ERROR", r.error ?? "?")] }
    return o
}
func first(_ m: any Mode, expr: String = "", _ values: Values = [:], _ s: Settings = S()) -> String {
    outputs(m, expr: expr, values, s)[0].value
}
func error(_ m: any Mode, expr: String = "", _ values: Values = [:], _ s: Settings = S()) -> String {
    run(m, ModeInput(expr: expr, values: values), settings: s).error ?? "NO ERROR"
}
extension [OutputLine] {
    subscript(label: String) -> String? { first { $0.label == label }?.value }
}
