import Foundation

// Decimal-safe financial math. All money values use Foundation.Decimal.

private let maxAbs = Decimal(string: "1e15")!

func number(_ v: String?, _ name: String, min: Decimal? = nil, positive: Bool = false, whole: Bool = false) throws -> Decimal {
    guard let d = parseDecimal(v ?? "") else { throw CalcError("\(name): enter a number") }
    if d.magnitude > maxAbs { throw CalcError("\(name): value too large") }
    if let min, d < min { throw CalcError("\(name): must be ≥ \(min)") }
    if positive && d <= 0 { throw CalcError("\(name): must be greater than 0") }
    if whole && rounded(d, scale: 0) != d { throw CalcError("\(name): must be a whole number") }
    return d
}

func cashFlows(_ v: String?) throws -> [Decimal] {
    let parts = (v ?? "").split(whereSeparator: { $0 == "," || $0 == ";" || $0.isWhitespace }).map(String.init)
    if parts.count < 2 { throw CalcError("Cash flows: enter at least 2 values (CF0, CF1, …)") }
    if parts.count > 600 { throw CalcError("Cash flows: at most 600 periods") }
    return try parts.enumerated().map { try number($0.element, "Cash flow \($0.offset)") }
}

public enum Finance {
    public static func emi(principal p: Decimal, annualRatePercent: Decimal, months n: Int) -> (payment: Decimal, total: Decimal, interest: Decimal) {
        let r = annualRatePercent / 1200
        let payment: Decimal
        if r.isZero {
            payment = p / Decimal(n)
        } else {
            let f = pow(1 + r, n)
            payment = p * r * f / (f - 1)
        }
        let total = payment * Decimal(n)
        return (payment, total, total - p)
    }

    /// Integer period counts stay exact in Decimal; a fractional remainder uses Double for that part only.
    public static func compound(principal p: Decimal, annualRatePercent: Decimal, perYear: Int, years: Decimal) -> (amount: Decimal, interest: Decimal) {
        let rate = annualRatePercent / 100 / Decimal(perYear)
        let periods = years * Decimal(perYear)
        let whole = rounded(periods, scale: 0, .down)
        var growth = pow(1 + rate, NSDecimalNumber(decimal: whole).intValue)
        let frac = periods - whole
        if !frac.isZero {
            let g = Foundation.pow(NSDecimalNumber(decimal: 1 + rate).doubleValue, NSDecimalNumber(decimal: frac).doubleValue)
            growth *= Decimal(g)
        }
        let amount = p * growth
        return (amount, amount - p)
    }

    public static func npv(ratePercent: Decimal, flows: [Decimal]) throws -> Decimal {
        let onePlusR = 1 + ratePercent / 100
        guard onePlusR > 0 else { throw CalcError("Rate must be greater than −100%") }
        var total = Decimal(0), factor = Decimal(1)
        for cf in flows {
            total += cf / factor
            factor *= onePlusR
        }
        return total
    }

    /// Bisection after bracketing on a coarse grid: robust, no derivative blow-ups.
    public static func irr(flows: [Decimal]) throws -> Decimal {
        guard flows.contains(where: { $0 > 0 }), flows.contains(where: { $0 < 0 }) else {
            throw CalcError("IRR needs both positive and negative cash flows")
        }
        func f(_ r: Decimal) throws -> Decimal { try npv(ratePercent: r, flows: flows) }
        let grid: [Decimal] = [-99.99, -90, -75, -50, -25, -10, 0, 5, 10, 20, 35, 50, 75, 100, 200, 500, 1000, 10_000, 1_000_000]
        var bracket: (Decimal, Decimal)?
        for i in 0..<(grid.count - 1) {
            let a = try f(grid[i]), b = try f(grid[i + 1])
            if a.isZero { return grid[i] }
            if (a < 0) != (b < 0) { bracket = (grid[i], grid[i + 1]); break }
        }
        guard var (lo, hi) = bracket else { throw CalcError("IRR did not converge (no sign change found)") }
        var flo = try f(lo)
        let eps = Decimal(string: "1e-12")!
        for _ in 0..<200 {
            let mid = (lo + hi) / 2
            let fm = try f(mid)
            if fm.magnitude < eps || (hi - lo).magnitude < eps { return mid }
            if (fm < 0) == (flo < 0) { lo = mid; flo = fm } else { hi = mid }
        }
        return (lo + hi) / 2
    }
}

public struct FinancialMode: Mode {
    public init() {}
    public let id = "financial"
    public let name = "Financial"
    public let summary = "Loan EMI, compound interest, NPV, IRR"
    public let symbol = "banknote"

    static func calc(_ c: String...) -> @Sendable (Values) -> Bool { { c.contains($0["calc"] ?? "") } }

    public var layout: Layout {
        .form(FormLayout(fields: [
            Field(id: "calc", label: "Calculation", kind: .select, default: "emi", options: [
                Option("emi", "Loan / EMI"), Option("compound", "Compound interest"),
                Option("npv", "Net present value (NPV)"), Option("irr", "Internal rate of return (IRR)"),
            ]),
            Field(id: "principal", label: "Principal", kind: .number, default: "100000", visibleWhen: Self.calc("emi", "compound")),
            Field(id: "rate", label: "Annual rate (%)", kind: .number, default: "8.5", visibleWhen: Self.calc("emi", "compound")),
            Field(id: "months", label: "Tenure (months)", kind: .number, default: "240", visibleWhen: Self.calc("emi")),
            Field(id: "perYear", label: "Compounding", kind: .select, default: "12", options: [
                Option("1", "Yearly"), Option("4", "Quarterly"), Option("12", "Monthly"), Option("365", "Daily"),
            ], visibleWhen: Self.calc("compound")),
            Field(id: "years", label: "Years", kind: .number, default: "10", visibleWhen: Self.calc("compound")),
            Field(id: "discount", label: "Discount rate (%)", kind: .number, default: "10", visibleWhen: Self.calc("npv")),
            Field(id: "flows", label: "Cash flows (CF0, CF1, …)", kind: .text, default: "-1000, 300, 400, 500",
                  visibleWhen: Self.calc("npv", "irr"), hint: "CF0 is at time 0 (usually negative)"),
        ]))
    }

    public func validate(_ input: ModeInput, settings: Settings) throws -> String? {
        let v = input.values
        switch v["calc"] {
        case "emi":
            _ = try number(v["principal"], "Principal", positive: true)
            _ = try number(v["rate"], "Annual rate", min: 0)
            let m = try number(v["months"], "Tenure", min: 1, whole: true)
            return m > 1200 ? "Tenure: at most 1200 months" : nil
        case "compound":
            _ = try number(v["principal"], "Principal", min: 0)
            _ = try number(v["rate"], "Annual rate", min: 0)
            let y = try number(v["years"], "Years", min: 0)
            if y > 200 { return "Years: at most 200" }
            return ["1", "4", "12", "365"].contains(v["perYear"] ?? "") ? nil : "Choose a compounding frequency"
        case "npv":
            _ = try number(v["discount"], "Discount rate")
            _ = try cashFlows(v["flows"])
            return nil
        case "irr":
            _ = try cashFlows(v["flows"])
            return nil
        default:
            return "Choose a calculation"
        }
    }

    public func compute(_ input: ModeInput, settings: Settings) throws -> CalcResult {
        let v = input.values
        switch v["calc"] {
        case "emi":
            let months = NSDecimalNumber(decimal: try number(v["months"], "Tenure")).intValue
            let r = Finance.emi(principal: try number(v["principal"], "Principal"), annualRatePercent: try number(v["rate"], "Rate"), months: months)
            return .success([
                OutputLine("Monthly payment", try formatMoney(r.payment)),
                OutputLine("Total interest", try formatMoney(r.interest)),
                OutputLine("Total paid", try formatMoney(r.total)),
            ])
        case "compound":
            let r = Finance.compound(principal: try number(v["principal"], "Principal"), annualRatePercent: try number(v["rate"], "Rate"),
                                     perYear: Int(v["perYear"] ?? "") ?? 12, years: try number(v["years"], "Years"))
            return .success([OutputLine("Future value", try formatMoney(r.amount)), OutputLine("Interest earned", try formatMoney(r.interest))])
        case "npv":
            let n = try Finance.npv(ratePercent: try number(v["discount"], "Discount rate"), flows: try cashFlows(v["flows"]))
            return .success([OutputLine("NPV", try formatMoney(n))])
        case "irr":
            let r = try Finance.irr(flows: try cashFlows(v["flows"]))
            return .success([OutputLine("IRR", try formatDecimal(r, precision: min(settings.precision, 8)) + " %")])
        default:
            return .failure("Choose a calculation")
        }
    }
}
