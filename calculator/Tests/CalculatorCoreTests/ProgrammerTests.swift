import Testing
@testable import CalculatorCore

@Suite struct ProgrammerTests {
    let m = ProgrammerMode()
    func P(_ base: String = "dec", _ bits: String = "32", _ signed: String = "signed") -> Values {
        ["base": base, "bits": bits, "signed": signed]
    }
    func dec(_ e: String, _ v: Values) -> String? { outputs(m, expr: e, v)["DEC"] }

    @Test func precedenceFollowsC() {
        #expect(dec("2+3*4", P()) == "14")
        #expect(dec("6&3^1", P()) == "3")
        #expect(dec("1|2^3", P()) == "1")
        #expect(dec("1<<2+1", P()) == "8")
        #expect(dec("(1<<2)+1", P()) == "5")
        #expect(dec("10-4-3", P()) == "3")
        #expect(dec("-7/2", P()) == "-3")
    }
    @Test func baseConversion() {
        let o = outputs(m, expr: "255", P())
        #expect(o["HEX"] == "FF")
        #expect(o["OCT"] == "377")
        #expect(o["BIN"] == "1111 1111")
    }
    @Test func inputBases() {
        #expect(dec("FF+1", P("hex")) == "256")
        #expect(dec("1010", P("bin")) == "10")
        #expect(dec("17", P("oct")) == "15")
        #expect(dec("0xff & 0b1111", P()) == "15")
    }
    @Test func bitwise() {
        #expect(dec("12 ^ 10", P()) == "6")
        #expect(dec("~0", P("dec", "8", "unsigned")) == "255")
        #expect(dec("~0", P("dec", "8")) == "-1")
        #expect(outputs(m, expr: "-1", P("dec", "16"))["HEX"] == "FFFF")
        #expect(dec("0xFFFF", P("dec", "16")) == "-1")
        #expect(dec("-8>>1", P()) == "-4")
    }
    @Test func overflowWrapsAndWarns() {
        let o = outputs(m, expr: "1<<31", P())
        #expect(o["DEC"] == "-2147483648")
        #expect(o["Note"]?.contains("Overflow") == true)
        #expect(dec("255+1", P("dec", "8", "unsigned")) == "0")
        #expect(dec("127+1", P("dec", "8")) == "-128")
        #expect(outputs(m, expr: "1+1", P())["Note"] == nil)
        #expect(outputs(m, expr: "0x1FF", P("dec", "8"))["Note"] != nil)
    }
    @Test func sixtyFourBit() {
        #expect(dec("0xFFFFFFFFFFFFFFFF", P("dec", "64", "unsigned")) == "18446744073709551615")
        #expect(dec("0xFFFFFFFFFFFFFFFF", P("dec", "64")) == "-1")
        #expect(outputs(m, expr: "0x7FFFFFFFFFFFFFFF+1", P("dec", "64"))["Note"] != nil)
    }
    @Test func errors() {
        #expect(error(m, expr: "5/0", P()) == "Division by zero")
        #expect(error(m, expr: "5%0", P()) == "Division by zero")
        #expect(error(m, expr: "19", P("oct")).contains("not valid in base 8"))
        #expect(error(m, expr: "FF", P()).contains("not valid in base 10"))
        #expect(error(m, expr: "(1+2", P()) == "Missing )")
        #expect(error(m, expr: "1+2)", P()) == "Unbalanced )")
        #expect(error(m, expr: "1+", P()) == "Incomplete expression")
        #expect(error(m, expr: "1<<999", P()).contains("Shift"))
        #expect(error(m, expr: "1.5", P()) != "NO ERROR")
        #expect(error(m, expr: "", P()) == "Enter an expression")
        #expect(error(m, expr: "FFFFFFFFFFFFFFFFF", P("hex")).contains("too large"))
    }
    @Test func digitKeysDisabledByBase() {
        guard case .keypad(let k) = m.layout else { Issue.record("expected keypad"); return }
        let keys = k.rows.flatMap { $0 }
        func disabled(_ l: String, _ base: String) -> Bool { keys.first { $0.label == l }!.disabledWhen(["base": base]) }
        #expect(disabled("2", "bin"))
        #expect(!disabled("1", "bin"))
        #expect(disabled("8", "oct"))
        #expect(disabled("A", "dec"))
        #expect(!disabled("F", "hex"))
    }
}
