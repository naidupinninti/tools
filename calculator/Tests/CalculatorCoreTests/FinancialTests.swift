import Foundation
import Testing
@testable import CalculatorCore

@Suite struct FinancialTests {
    let m = FinancialMode()

    @Test func emiStandardLoan() {
        let o = outputs(m, ["calc": "emi", "principal": "100000", "rate": "8.5", "months": "240"])
        #expect(o["Monthly payment"] == "867.82")
        #expect(o["Total paid"] == "208,277.58")
        #expect(o["Total interest"] == "108,277.58")
    }
    @Test func emiZeroRate() { #expect(first(m, ["calc": "emi", "principal": "1200", "rate": "0", "months": "12"]) == "100.00") }
    @Test func emiOneMonth() { #expect(first(m, ["calc": "emi", "principal": "1000", "rate": "12", "months": "1"]) == "1,010.00") }
    @Test func emiValidation() {
        #expect(error(m, ["calc": "emi", "principal": "abc", "rate": "5", "months": "12"]).contains("Principal"))
        #expect(error(m, ["calc": "emi", "principal": "0", "rate": "5", "months": "12"]).contains("greater than 0"))
        #expect(error(m, ["calc": "emi", "principal": "1000", "rate": "-1", "months": "12"]).contains("rate"))
        #expect(error(m, ["calc": "emi", "principal": "1000", "rate": "5", "months": "12.5"]).contains("whole"))
        #expect(error(m, ["calc": "emi", "principal": "1000", "rate": "5", "months": "5000"]).contains("1200"))
        #expect(error(m, ["calc": "emi", "principal": "9999999999999999", "rate": "5", "months": "12"]).contains("too large"))
    }
    @Test func compoundInterest() {
        #expect(first(m, ["calc": "compound", "principal": "1000", "rate": "5", "perYear": "1", "years": "10"]) == "1,628.89")
        #expect(first(m, ["calc": "compound", "principal": "1000", "rate": "12", "perYear": "12", "years": "1"]) == "1,126.83")
        #expect(outputs(m, ["calc": "compound", "principal": "1000", "rate": "0", "perYear": "12", "years": "5"])["Interest earned"] == "0.00")
        // Fractional periods (1.5 yearly periods) fall back to Double for the fraction only.
        #expect(first(m, ["calc": "compound", "principal": "1000", "rate": "10", "perYear": "1", "years": "1.5"]) == "1,153.69")
    }
    @Test func npv() { #expect(first(m, ["calc": "npv", "discount": "10", "flows": "-1000, 300, 400, 500"]) == "-21.04") }
    @Test func npvValidation() {
        #expect(error(m, ["calc": "npv", "discount": "10", "flows": "-1000"]).contains("at least 2"))
        #expect(error(m, ["calc": "npv", "discount": "10", "flows": "-1000, abc"]).contains("Cash flow 1"))
        #expect(error(m, ["calc": "npv", "discount": "-100", "flows": "-1, 2"]).contains("100%"))
    }
    @Test func irrSimple() { #expect(first(m, ["calc": "irr", "flows": "-100, 110"]) == "10 %") }
    @Test func irrNegative() { #expect(first(m, ["calc": "irr", "flows": "-100, 50"]) == "-50 %") }
    @Test func irrZeroesNPV() throws {
        let flows: [Decimal] = [-1000, 300, 400, 500]
        let r = try Finance.irr(flows: flows)
        #expect(abs(NSDecimalNumber(decimal: r).doubleValue - 8.896) < 0.01)
        #expect(try Finance.npv(ratePercent: r, flows: flows).magnitude < Decimal(string: "1e-6")!)
    }
    @Test func irrNeedsSignChange() { #expect(error(m, ["calc": "irr", "flows": "100, 200"]).contains("positive and negative")) }
}
