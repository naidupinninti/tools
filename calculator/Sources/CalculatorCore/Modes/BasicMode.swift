import Foundation

public struct BasicMode: Mode {
    public init() {}
    public let id = "basic"
    public let name = "Basic"
    public let summary = "Arithmetic with exact decimals"
    public let symbol = "plus.forwardslash.minus"

    public var layout: Layout {
        .keypad(KeypadLayout(rows: [
            [Key("C", action: .clear, a11y: "Clear", variant: .ctl), Key("(", variant: .fn), Key(")", variant: .fn), Key("÷", insert: "/", a11y: "Divide", variant: .op)],
            [Key("7"), Key("8"), Key("9"), Key("×", insert: "*", a11y: "Multiply", variant: .op)],
            [Key("4"), Key("5"), Key("6"), Key("−", insert: "-", a11y: "Subtract", variant: .op)],
            [Key("1"), Key("2"), Key("3"), Key("+", a11y: "Add", variant: .op)],
            [Key("0"), Key(".", a11y: "Decimal point"), Key("⌫", action: .back, a11y: "Delete", variant: .ctl), Key("=", action: .eval, a11y: "Equals", variant: .eq)],
        ], allowedCharacters: "0123456789+-*/%(). ×÷−"))
    }

    public func validate(_ input: ModeInput, settings: Settings) -> String? {
        let e = input.expr.trimmingCharacters(in: .whitespaces)
        if e.isEmpty { return "Enter an expression" }
        if e.range(of: #"^[0-9+\-*/%().\s×÷−]*$"#, options: .regularExpression) == nil {
            return "Only digits, + − × ÷ % and parentheses are allowed"
        }
        return nil
    }

    public func compute(_ input: ModeInput, settings: Settings) throws -> CalcResult {
        let v = try evaluateDecimal(try parseExpression(input.expr))
        return .success([OutputLine("Result", try formatDecimal(v, precision: settings.precision))])
    }
}
