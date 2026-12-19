import Foundation

public struct ScientificMode: Mode {
    public init() {}
    public let id = "scientific"
    public let name = "Scientific"
    public let summary = "Trig, logs, powers, factorial"
    public let symbol = "function"

    public var layout: Layout {
        .keypad(KeypadLayout(rows: [
            [Key("sin", insert: "sin(", variant: .fn), Key("cos", insert: "cos(", variant: .fn), Key("tan", insert: "tan(", variant: .fn), Key("π", a11y: "Pi", variant: .fn), Key("e", a11y: "Euler's number", variant: .fn)],
            [Key("asin", insert: "asin(", variant: .fn), Key("acos", insert: "acos(", variant: .fn), Key("atan", insert: "atan(", variant: .fn), Key("ln", insert: "ln(", a11y: "Natural log", variant: .fn), Key("log", insert: "log10(", a11y: "Log base 10", variant: .fn)],
            [Key("x²", insert: "^2", a11y: "Square", variant: .fn), Key("xʸ", insert: "^", a11y: "Power", variant: .fn), Key("√", insert: "sqrt(", a11y: "Square root", variant: .fn), Key("n!", insert: "!", a11y: "Factorial", variant: .fn), Key("mod", insert: "%", a11y: "Modulo", variant: .fn)],
            [Key("⌫", action: .back, a11y: "Delete", variant: .ctl), Key("AC", action: .clear, a11y: "All clear", variant: .ctl), Key("(", variant: .ctl), Key(")", variant: .ctl), Key("÷", insert: "/", a11y: "Divide", variant: .op)],
            [Key("7"), Key("8"), Key("9"), Key("ans", a11y: "Previous answer", variant: .fn), Key("×", insert: "*", a11y: "Multiply", variant: .op)],
            [Key("4"), Key("5"), Key("6"), Key("±", action: .negate, a11y: "Change sign", variant: .fn), Key("−", insert: "-", a11y: "Subtract", variant: .op)],
            [Key("1"), Key("2"), Key("3"), Key(".", a11y: "Decimal point"), Key("+", a11y: "Add", variant: .op)],
            [Key("0", span: 3), Key("=", action: .eval, a11y: "Equals", variant: .eq, span: 2)],
        ], allowedCharacters: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ+-*/%^!().,π√×÷− ", continuation: .symbol("ans")))
    }

    public func validate(_ input: ModeInput, settings: Settings) -> String? {
        if input.expr.trimmingCharacters(in: .whitespaces).isEmpty { return "Enter an expression" }
        if input.expr.range(of: #"[=;\[\]{}"'`]"#, options: .regularExpression) != nil {
            return "Assignments and strings are not allowed"
        }
        return nil
    }

    public func compute(_ input: ModeInput, settings: Settings) throws -> CalcResult {
        let ans = input.values["ans"].flatMap(Double.init) ?? 0
        let v = try evaluateDouble(try parseExpression(input.expr), ScientificContext(angle: settings.angle, ans: ans))
        let shown = try formatDouble(v, precision: settings.precision)
        return .success([OutputLine(settings.angle.rawValue.uppercased(), shown)], ans: String(v))
    }
}
