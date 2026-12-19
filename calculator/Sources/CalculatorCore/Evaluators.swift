import Foundation

// MARK: - Exact decimal arithmetic (Basic mode)

/// Evaluates + − × ÷ % and parentheses over Foundation.Decimal (38 significant digits).
public func evaluateDecimal(_ e: Expr) throws -> Decimal {
    switch e {
    case .number(let s):
        guard let d = Decimal(string: s, locale: posix) else { throw CalcError("Invalid number") }
        return d
    case .unary("-", let x):
        return -(try evaluateDecimal(x))
    case .percent(let x):
        return try evaluateDecimal(x) / 100
    case .binary(let op, let l, let r):
        let a = try evaluateDecimal(l), b = try evaluateDecimal(r)
        let v: Decimal
        switch op {
        case "+": v = a + b
        case "-": v = a - b
        case "*": v = a * b
        case "/":
            guard !b.isZero else { throw CalcError("Division by zero") }
            v = a / b
        case "%":
            guard !b.isZero else { throw CalcError("Division by zero") }
            // Truncated remainder (sign follows dividend), like C and JavaScript.
            let q = a / b
            v = a - b * rounded(q, scale: 0, q < 0 ? .up : .down)
        default: throw CalcError("Operator \(op) is not available in this mode")
        }
        if v.isNaN || v.magnitude > Decimal(string: "1e100")! { throw CalcError("Overflow") }
        return v
    default:
        throw CalcError("Only digits, + − × ÷ % and parentheses are allowed")
    }
}

// MARK: - Floating point (Scientific mode)

public struct ScientificContext: Sendable {
    public var angle: AngleUnit
    public var ans: Double
    public init(angle: AngleUnit, ans: Double = 0) { self.angle = angle; self.ans = ans }
}

private func checked(_ x: Double) throws -> Double {
    if x.isNaN { throw CalcError("Undefined result") }
    if !x.isFinite { throw CalcError("Overflow") }
    return x
}

/// Snap float noise at exact angles so sin(180°) = 0 and tan(45°) = 1.
private func snap(_ v: Double) -> Double {
    if abs(v) < 1e-15 { return 0 }
    let r = v.rounded()
    return abs(v - r) < 1e-15 ? r : v
}

public func evaluateDouble(_ e: Expr, _ ctx: ScientificContext) throws -> Double {
    let k = ctx.angle == .deg ? Double.pi / 180 : 1
    func ev(_ e: Expr) throws -> Double { try evaluateDouble(e, ctx) }

    switch e {
    case .number(let s):
        guard let d = Double(s) else { throw CalcError("Invalid number") }
        return d
    case .ident(let name):
        switch name {
        case "pi": return .pi
        case "e": return M_E
        case "ans": return ctx.ans
        default: throw CalcError("Unknown symbol \"\(name)\"")
        }
    case .unary(_, let x):
        return -(try ev(x))
    case .percent(let x):
        return try ev(x) / 100
    case .factorial(let x):
        let n = try ev(x)
        guard n >= 0, n == n.rounded() else { throw CalcError("Factorial needs a non-negative whole number") }
        guard n <= 170 else { throw CalcError("Overflow") }
        return (1...max(1, Int(n))).reduce(1.0) { $0 * Double($1) }
    case .binary(let op, let l, let r):
        let a = try ev(l), b = try ev(r)
        switch op {
        case "+": return try checked(a + b)
        case "-": return try checked(a - b)
        case "*": return try checked(a * b)
        case "/":
            guard b != 0 else { throw CalcError("Division by zero") }
            return try checked(a / b)
        case "%":
            guard b != 0 else { throw CalcError("Division by zero") }
            return a.truncatingRemainder(dividingBy: b)
        case "^":
            let v = Foundation.pow(a, b)
            if v.isNaN { throw CalcError("Complex result not supported") }
            return try checked(v)
        default: throw CalcError("Invalid expression")
        }
    case .call(let name, let args):
        let xs = try args.map(ev)
        func one() throws -> Double {
            guard xs.count == 1 else { throw CalcError("\(name)() takes 1 argument") }
            return xs[0]
        }
        func real(_ x: Double, _ lo: Double, _ hi: Double) throws -> Double {
            guard x >= lo, x <= hi else { throw CalcError("Complex result not supported") }
            return x
        }
        switch name {
        case "sin": return snap(Foundation.sin(try one() * k))
        case "cos": return snap(Foundation.cos(try one() * k))
        case "tan":
            let x = try one()
            if ctx.angle == .deg {
                let m = (x.truncatingRemainder(dividingBy: 180) + 180).truncatingRemainder(dividingBy: 180)
                if abs(m - 90) < 1e-12 { throw CalcError("Undefined result") }
            }
            return try checked(snap(Foundation.tan(x * k)))
        case "asin": return Foundation.asin(try real(try one(), -1, 1)) / k
        case "acos": return Foundation.acos(try real(try one(), -1, 1)) / k
        case "atan": return Foundation.atan(try one()) / k
        case "sqrt":
            let x = try one()
            guard x >= 0 else { throw CalcError("Complex result not supported") }
            return x.squareRoot()
        case "ln", "log":
            let x = try one()
            guard x > 0 else { throw CalcError("Undefined result") }
            return Foundation.log(x)
        case "log10":
            let x = try one()
            guard x > 0 else { throw CalcError("Undefined result") }
            return Foundation.log10(x)
        case "log2":
            let x = try one()
            guard x > 0 else { throw CalcError("Undefined result") }
            return Foundation.log2(x)
        case "exp": return try checked(Foundation.exp(try one()))
        case "abs": return abs(try one())
        default: throw CalcError("Unknown function \"\(name)\"")
        }
    }
}
