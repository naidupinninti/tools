import Testing
@testable import CalculatorCore

@Suite struct BasicTests {
    let m = BasicMode()

    @Test(arguments: [
        ("1+2", "3"), ("0.1+0.2", "0.3"), ("2*(3+4)", "14"), ("10/4", "2.5"), ("-5+2", "-3"),
        ("50%", "0.5"), ("200*10%", "20"), ("50%%", "0.005"), ("-25%", "-0.25"), ("(50+50)%", "1"), ("1/3", "0.3333333333"), ("1.1*1.1", "1.21"), ("2(3)", "6"),
        ("12×3÷4−1", "8"), ("999999999*999999999", "9.99999998e+17"), ("123456789*1000", "123456789000"),
    ])
    func arithmetic(_ expr: String, _ want: String) { #expect(first(m, expr: expr) == want) }

    @Test func exactWithHighPrecision() { #expect(first(m, expr: "0.1*3", [:], S(precision: 15)) == "0.3") }
    @Test func precision() { #expect(first(m, expr: "2/3", [:], S(precision: 4)) == "0.6667") }
    @Test func divisionByZero() { #expect(error(m, expr: "5/0") == "Division by zero") }
    @Test func percentAloneIsInvalid() { #expect(error(m, expr: "%") == "Invalid expression") }
    @Test func exactContinuationValue() {
        // `ans` carries the full value, so continuing after "=" loses nothing to display rounding.
        #expect(run(m, ModeInput(expr: "1/3"), settings: S()) == .success([OutputLine("", "0.3333333333")], ans: "0.33333333333333333333333333333333333333"))
    }
    @Test func invalidSyntax() { #expect(error(m, expr: "2*(3") == "Missing )") }
    @Test func unbalanced() { #expect(error(m, expr: "2)") == "Unbalanced )") }
    @Test func empty() { #expect(error(m, expr: "  ") == "Enter an expression") }
    @Test func doubleDot() { #expect(error(m, expr: "1.2.3").contains("Invalid number")) }
    @Test func rejectsLettersAndCode() {
        #expect(error(m, expr: "alert(1)").contains("Only digits"))
        #expect(error(m, expr: "2^3").contains("Only digits"))
    }
    @Test func overflow() {
        let big = "1" + String(repeating: "0", count: 60)
        #expect(error(m, expr: "\(big)*\(big)") == "Overflow")
    }
    @Test func tooLong() { #expect(error(m, expr: String(repeating: "1+", count: 300) + "1") == "Expression too long") }
    @Test func deepNesting() {
        #expect(error(m, expr: String(repeating: "(", count: 150) + "1" + String(repeating: ")", count: 150)).contains("nested"))
    }
}
