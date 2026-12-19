import Testing
@testable import CalculatorCore

@Suite struct EditingTests {
    @Test(arguments: [
        ("", "-"), ("12", "-12"), ("-12", "12"), ("5+3", "5-3"), ("5-3", "5+3"), ("2*3", "2*-3"), ("2*-3", "2*3"),
        ("(1+2)", "-((1+2))"), ("-((1+2))", "(1+2)"), ("50%", "-(50%)"), ("0.5", "-0.5"), ("FF", "-FF"), ("2+", "2-"), ("(-4", "(4"),
    ])
    func toggleSign(_ input: String, _ want: String) { #expect(Editing.toggleSign(input) == want) }

    @Test func continuationPolicies() {
        #expect(Editing.continuation(.result, expr: "1+2", ans: "3") == "3")
        #expect(Editing.continuation(.result, expr: "1-4", ans: "-3") == "(-3)")
        #expect(Editing.continuation(.result, expr: "1+2", ans: nil) == "(1+2)")
        #expect(Editing.continuation(.symbol("ans"), expr: "sin(30)", ans: "0.5") == "ans")
        #expect(Editing.continuation(.expression, expr: "ff&0f", ans: nil) == "(ff&0f)")
    }

    @Test func whatContinues() {
        for t in ["+", "-", "*", "/", "%", "^", "×", "÷", "−", "&", "<<"] { #expect(Editing.continuesResult(t), "\(t)") }
        for t in ["1", "sin(", "(", ".", "pi", "A"] { #expect(!Editing.continuesResult(t), "\(t)") }
    }
}
