import Foundation

let posix = Locale(identifier: "en_US_POSIX")

/// Parse a plain decimal literal ("-12.5", "1e3" when allowExponent). Never locale-dependent.
public func parseDecimal(_ s: String, allowExponent: Bool = false) -> Decimal? {
    let t = s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: "")
    let pattern = allowExponent ? #"^-?\d+(\.\d+)?([eE][-+]?\d+)?$"# : #"^-?\d+(\.\d+)?$"#
    guard t.range(of: pattern, options: .regularExpression) != nil else { return nil }
    return Decimal(string: t, locale: posix)
}

func rounded(_ d: Decimal, scale: Int, _ mode: NSDecimalNumber.RoundingMode = .plain) -> Decimal {
    var src = d, out = Decimal()
    NSDecimalRound(&out, &src, scale, mode)
    return out
}

/// Position of the most significant digit (floor(log10|d|)) for non-zero d.
func magnitude(_ d: Decimal) -> Int {
    // Decimal = significand × 10^exponent; digits in significand give the magnitude.
    let a = d.magnitude
    let digits = a.significand.description.filter(\.isNumber).count
    return digits - 1 + Int(a.exponent)
}

func trimZeros(_ s: String) -> String {
    guard s.contains(".") else { return s }
    var t = s
    while t.hasSuffix("0") { t.removeLast() }
    if t.hasSuffix(".") { t.removeLast() }
    return t
}

/// Decimal → `precision` significant digits; exponent form outside [1e-9, 1e15).
public func formatDecimal(_ d: Decimal, precision: Int) throws -> String {
    if d.isNaN { throw CalcError("Overflow") }
    if d.isZero { return "0" }
    let p = max(1, min(precision, 34))
    var mag = magnitude(d)
    var r = rounded(d, scale: p - 1 - mag)
    if r.isZero { return "0" }
    mag = magnitude(r) // rounding may carry (9.99 → 10.0)
    if mag >= 15 || mag < -9 {
        // pow(Decimal, Int) needs a non-negative exponent: divide or multiply accordingly.
        let scaled = mag >= 0 ? r / pow(Decimal(10), mag) : r * pow(Decimal(10), -mag)
        let m = rounded(scaled, scale: p - 1)
        return "\(trimZeros(plain(m)))e\(mag >= 0 ? "+" : "-")\(abs(mag))"
    }
    r = rounded(r, scale: max(0, p - 1 - mag))
    return trimZeros(plain(r))
}

/// Double → same rules as formatDecimal, so modes display consistently.
public func formatDouble(_ x: Double, precision: Int) throws -> String {
    if x.isNaN { throw CalcError("Undefined result") }
    if !x.isFinite { throw CalcError("Overflow") }
    if x == 0 { return "0" }
    let p = max(1, min(precision, 17))
    let s = String(format: "%.\(p - 1)e", locale: posix, x)
    guard let d = Decimal(string: s, locale: posix) else { throw CalcError("Overflow") }
    return try formatDecimal(d, precision: p)
}

/// Plain (non-exponent) string for a Decimal.
func plain(_ d: Decimal) -> String { NSDecimalNumber(decimal: d).description(withLocale: posix) }

/// Money: fixed `dp` places, half-up, thousands separators.
public func formatMoney(_ d: Decimal, dp: Int = 2) throws -> String {
    if d.isNaN { throw CalcError("Overflow") }
    let r = rounded(d, scale: dp)
    let neg = r < 0
    var s = plain(r.magnitude)
    var (i, f) = (s, "")
    if let dot = s.firstIndex(of: ".") { i = String(s[..<dot]); f = String(s[s.index(after: dot)...]) }
    f = String((f + String(repeating: "0", count: dp)).prefix(dp))
    var grouped = ""
    for (n, c) in i.reversed().enumerated() {
        if n > 0 && n % 3 == 0 { grouped.append(",") }
        grouped.append(c)
    }
    s = String(grouped.reversed()) + (dp > 0 ? "." + f : "")
    return (neg && !r.isZero ? "-" : "") + s
}
