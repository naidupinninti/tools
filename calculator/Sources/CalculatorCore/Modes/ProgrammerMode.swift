import Foundation

/// Integer engine: hand-written Pratt parser; every operation is checked against the word size.
/// Precedence (low→high, as in C): |  ^  &  << >>  + -  * / %  unary(- ~). `^` is XOR.
public enum IntEngine {
    enum Tok: Equatable { case num(UInt64), op(String), lparen, rparen }

    public struct Output: Equatable {
        /// Bit pattern, masked to the word size.
        public let bits: UInt64
        public let overflowed: Bool
    }

    static let precedence: [String: Int] = ["|": 1, "^": 2, "&": 3, "<<": 4, ">>": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6]

    static func tokenize(_ src: String, base: Int) throws -> [Tok] {
        guard src.count <= 200 else { throw CalcError("Expression too long") }
        let c = Array(src)
        var out: [Tok] = [], i = 0
        while i < c.count {
            let ch = c[i]
            if ch.isWhitespace { i += 1; continue }
            if ch == "(" { out.append(.lparen); i += 1; continue }
            if ch == ")" { out.append(.rparen); i += 1; continue }
            if i + 1 < c.count, (ch == "<" && c[i + 1] == "<") || (ch == ">" && c[i + 1] == ">") {
                out.append(.op(String([ch, ch]))); i += 2; continue
            }
            let mapped: Character = ch == "×" ? "*" : ch == "÷" ? "/" : ch == "−" ? "-" : ch
            if "+-*/%&|^~".contains(mapped) { out.append(.op(String(mapped))); i += 1; continue }

            var b = base
            if i + 1 < c.count, c[i] == "0", let p = c[i + 1].lowercased().first, "xbo".contains(p) {
                b = p == "x" ? 16 : p == "b" ? 2 : 8
                i += 2
            }
            let start = i
            while i < c.count, c[i].isASCII, c[i].isLetter || c[i].isNumber {
                guard c[i].hexDigitValue.map({ $0 < b }) == true else {
                    throw CalcError("Digit \"\(c[i])\" is not valid in base \(b)")
                }
                i += 1
            }
            guard i > start else { throw CalcError("Unexpected \"\(ch)\"") }
            guard let v = UInt64(String(c[start..<i]), radix: b) else { throw CalcError("Number too large for 64 bits") }
            out.append(.num(v))
        }
        return out
    }

    /// Evaluate with signed (two's complement) or unsigned semantics at `bits` width.
    public static func evaluate(_ src: String, base: Int, bits: Int, signed: Bool) throws -> Output {
        signed ? try run(Int64.self, src, base, bits) : try run(UInt64.self, src, base, bits)
    }

    private static func run<T: FixedWidthInteger>(_: T.Type, _ src: String, _ base: Int, _ bits: Int) throws -> Output {
        let toks = try tokenize(src, base: base)
        guard !toks.isEmpty else { throw CalcError("Enter an expression") }
        var p = 0
        var overflow = false
        let mask: UInt64 = bits == 64 ? .max : (1 << UInt64(bits)) - 1

        /// Truncate to the word size (sign-extending for signed types); flag if the value changed.
        func wrap(_ v: T, flag: Bool = true) -> T {
            let pattern = UInt64(truncatingIfNeeded: v) & mask
            let w: T
            if T.isSigned, bits < 64, pattern & (1 << UInt64(bits - 1)) != 0 {
                w = T(truncatingIfNeeded: pattern | ~mask)
            } else {
                w = T(truncatingIfNeeded: pattern)
            }
            if flag && w != v { overflow = true }
            return w
        }
        func checked(_ r: (partialValue: T, overflow: Bool)) -> T {
            if r.overflow { overflow = true }
            return wrap(r.partialValue)
        }

        func primary() throws -> T {
            guard p < toks.count else { throw CalcError("Incomplete expression") }
            let t = toks[p]; p += 1
            switch t {
            case .num(let v):
                // A literal is a bit pattern; values above the unsigned max for the width overflow.
                if v & ~mask != 0 { overflow = true }
                return wrap(T(truncatingIfNeeded: v & mask), flag: false)
            case .lparen:
                let v = try expr(0)
                guard p < toks.count, toks[p] == .rparen else { throw CalcError("Missing )") }
                p += 1
                return v
            case .op("-"): return checked(T.zero.subtractingReportingOverflow(try primary()))
            case .op("~"): return wrap(~(try primary()), flag: false)
            case .op("+"): return try primary()
            default: throw CalcError("Invalid expression")
            }
        }

        func apply(_ op: String, _ a: T, _ b: T) throws -> T {
            switch op {
            case "+": return checked(a.addingReportingOverflow(b))
            case "-": return checked(a.subtractingReportingOverflow(b))
            case "*": return checked(a.multipliedReportingOverflow(by: b))
            case "/":
                guard b != 0 else { throw CalcError("Division by zero") }
                return checked(a.dividedReportingOverflow(by: b))
            case "%":
                guard b != 0 else { throw CalcError("Division by zero") }
                return checked(a.remainderReportingOverflow(dividingBy: b))
            case "&": return a & b
            case "|": return a | b
            case "^": return a ^ b
            case "<<", ">>":
                guard b >= 0, b <= 64 else { throw CalcError("Shift amount must be 0–64") }
                if op == ">>" { return a >> b }
                let shifted = a << b
                if b > 0 && (b >= T.bitWidth || (shifted >> b) != a) { overflow = true }
                return wrap(shifted)
            default: throw CalcError("Unknown operator \(op)")
            }
        }

        func expr(_ minPrec: Int) throws -> T {
            var lhs = try primary()
            while p < toks.count, case .op(let op) = toks[p], let prec = precedence[op], prec >= minPrec {
                p += 1
                lhs = try apply(op, lhs, try expr(prec + 1))
            }
            return lhs
        }

        let v = try expr(0)
        if p != toks.count { throw CalcError(toks[p] == .rparen ? "Unbalanced )" : "Invalid expression") }
        return Output(bits: UInt64(truncatingIfNeeded: v) & mask, overflowed: overflow)
    }
}

public struct ProgrammerMode: Mode {
    public init() {}
    public let id = "programmer"
    public let name = "Programmer"
    public let summary = "Hex / dec / oct / bin and bitwise ops"
    public let symbol = "chevron.left.forwardslash.chevron.right"

    static let bases = ["hex": 16, "dec": 10, "oct": 8, "bin": 2]

    static func digit(_ d: String) -> Key {
        Key(d, disabledWhen: { v in
            guard let base = bases[v["base"] ?? "dec"], let n = Character(d).hexDigitValue else { return false }
            return n >= base
        })
    }

    public var layout: Layout {
        .keypad(KeypadLayout(
            fields: [
                Field(id: "base", label: "Input base", kind: .select, default: "dec",
                      options: [Option("hex", "HEX"), Option("dec", "DEC"), Option("oct", "OCT"), Option("bin", "BIN")]),
                Field(id: "bits", label: "Word size", kind: .select, default: "32",
                      options: ["8", "16", "32", "64"].map { Option($0, "\($0)-bit") }),
                Field(id: "signed", label: "Sign", kind: .select, default: "signed",
                      options: [Option("signed", "Signed"), Option("unsigned", "Unsigned")]),
            ],
            rows: [
                [Self.digit("A"), Self.digit("B"), Key("AND", insert: "&", variant: .fn), Key("OR", insert: "|", variant: .fn), Key("AC", action: .clear, a11y: "All clear", variant: .ctl)],
                [Self.digit("C"), Self.digit("D"), Key("XOR", insert: "^", variant: .fn), Key("NOT", insert: "~", variant: .fn), Key("⌫", action: .back, a11y: "Delete", variant: .ctl)],
                [Self.digit("E"), Self.digit("F"), Key("<<", a11y: "Shift left", variant: .fn), Key(">>", a11y: "Shift right", variant: .fn), Key("mod", insert: "%", a11y: "Modulo", variant: .fn)],
                [Self.digit("7"), Self.digit("8"), Self.digit("9"), Key("(", variant: .fn), Key(")", variant: .fn)],
                [Self.digit("4"), Self.digit("5"), Self.digit("6"), Key("×", insert: "*", a11y: "Multiply", variant: .op), Key("÷", insert: "/", a11y: "Integer divide", variant: .op)],
                [Self.digit("1"), Self.digit("2"), Self.digit("3"), Key("+", a11y: "Add", variant: .op), Key("−", insert: "-", a11y: "Subtract", variant: .op)],
                [Self.digit("0"), Key("=", action: .eval, a11y: "Equals", variant: .eq, span: 4)],
            ],
            allowedCharacters: "0123456789abcdefABCDEFxXoObB+-*/%&|^~<>() ×÷−", continuation: .expression))
    }

    public func validate(_ input: ModeInput, settings: Settings) -> String? {
        if input.expr.trimmingCharacters(in: .whitespaces).isEmpty { return "Enter an expression" }
        if Self.bases[input.values["base"] ?? ""] == nil { return "Choose a base" }
        if !["8", "16", "32", "64"].contains(input.values["bits"] ?? "") { return "Choose a word size" }
        return nil
    }

    static func group(_ s: String, _ n: Int) -> String {
        var out = ""
        for (i, ch) in s.enumerated() {
            if i > 0 && (s.count - i) % n == 0 { out.append(" ") }
            out.append(ch)
        }
        return out
    }

    public func compute(_ input: ModeInput, settings: Settings) throws -> CalcResult {
        let bits = Int(input.values["bits"] ?? "32") ?? 32
        let signed = input.values["signed"] != "unsigned"
        let r = try IntEngine.evaluate(input.expr, base: Self.bases[input.values["base"] ?? "dec"] ?? 10, bits: bits, signed: signed)
        let dec: String
        if signed, bits < 64, r.bits & (1 << UInt64(bits - 1)) != 0 {
            dec = String(Int64(bitPattern: r.bits | ~((1 << UInt64(bits)) - 1)))
        } else if signed && bits == 64 {
            dec = String(Int64(bitPattern: r.bits))
        } else {
            dec = String(r.bits)
        }
        let bin = String(r.bits, radix: 2)
        let binWidth = min(bits, max(8, (bin.count + 3) / 4 * 4))
        var lines = [
            OutputLine("DEC", dec),
            OutputLine("HEX", Self.group(String(r.bits, radix: 16, uppercase: true), 4)),
            OutputLine("OCT", String(r.bits, radix: 8)),
            OutputLine("BIN", Self.group(String(repeating: "0", count: max(0, binWidth - bin.count)) + bin, 4)),
        ]
        if r.overflowed { lines.append(OutputLine("Note", "Overflow: wrapped to \(bits)-bit \(signed ? "signed" : "unsigned")")) }
        return .success(lines)
    }
}
