import Testing
@testable import CalculatorCore

@Suite struct ScientificTests {
    let m = ScientificMode()
    let rad = S(angle: .rad)

    @Test(arguments: [
        ("sin(30)", "0.5"), ("cos(60)", "0.5"), ("tan(45)", "1"), ("sin(180)", "0"), ("cos(90)", "0"),
        ("asin(1)", "90"), ("atan(1)", "45"), ("sqrt(16)", "4"), ("2^10", "1024"), ("2^-1", "0.5"),
        ("-2^2", "-4"), ("2^3^2", "512"), ("5!", "120"), ("0!", "1"), ("ln(e)", "1"), ("log10(1000)", "3"),
        ("π*2", "6.283185307"), ("√(9)", "3"), ("2(3+1)", "8"), ("2pi", "6.283185307"), ("abs(-3)", "3"),
        ("10%4", "2"), ("SIN(30)", "0.5"),
    ])
    func degrees(_ expr: String, _ want: String) { #expect(first(m, expr: expr) == want) }

    @Test func radians() {
        #expect(first(m, expr: "sin(pi/2)", [:], rad) == "1")
        #expect(first(m, expr: "cos(pi)", [:], rad) == "-1")
        #expect(outputs(m, expr: "1", [:], rad)[0].label.contains("rad"))
    }
    @Test func ansCarriesOver() {
        #expect(first(m, expr: "ans*2", ["ans": "21"]) == "42")
        #expect(run(m, ModeInput(expr: "6*7"), settings: S()) == .success([OutputLine("Result (deg)", "42")], ans: "42.0"))
    }
    @Test func precision() { #expect(first(m, expr: "1/3", [:], S(precision: 4)) == "0.3333") }
    @Test func exponentFormat() {
        #expect(first(m, expr: "10^20") == "1e+20")
        #expect(first(m, expr: "1/10^12") == "1e-12")
        #expect(first(m, expr: "123456789012345678") == "1.234567890e+17".replacingOccurrences(of: "0e", with: "e"))
    }
    @Test func errors() {
        #expect(error(m, expr: "tan(90)") == "Undefined result")
        #expect(error(m, expr: "1/0") == "Division by zero")
        #expect(error(m, expr: "171!") == "Overflow")
        #expect(error(m, expr: "10^400") == "Overflow")
        #expect(error(m, expr: "sqrt(-1)") == "Complex result not supported")
        #expect(error(m, expr: "asin(2)") == "Complex result not supported")
        #expect(error(m, expr: "(-8)^(1/3)") == "Complex result not supported")
        #expect(error(m, expr: "ln(0)") == "Undefined result")
        #expect(error(m, expr: "2.5!").contains("whole number"))
        #expect(error(m, expr: "sin(") == "Incomplete expression")
        #expect(error(m, expr: "sin(1,2)").contains("1 argument"))
    }
    @Test(arguments: ["import(1)", "evaluate(1)", "system(1)", "foo", "x", "window", "f(x)=x", "a=1", "\"s\"", "[1]", "{1}", "1;2", "$", "@"])
    func onlyWhitelistedSymbols(_ expr: String) { #expect(error(m, expr: expr) != "NO ERROR") }
}
