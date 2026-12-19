import CalculatorCore
import Testing
@testable import CalculatorUI

@MainActor @Suite struct CalculatorModelTests {
    func key(_ m: CalculatorModel, _ label: String) -> Key {
        guard case .keypad(let k) = m.current.layout else { fatalError("not a keypad mode") }
        return k.rows.flatMap { $0 }.first { $0.label == label }!
    }

    @Test func defaultsToFirstMode() {
        #expect(CalculatorModel(store: MemoryStore()).currentID == "basic")
    }

    @Test func restoresModeFavoritesAndSettingsAfterRelaunch() {
        let store = MemoryStore()
        let a = CalculatorModel(store: store)
        a.select("programmer")
        a.toggleFavorite()
        a.settings = Settings(theme: .dark, precision: 4, angle: .rad)

        let b = CalculatorModel(store: store) // "relaunch"
        #expect(b.currentID == "programmer")
        #expect(b.prefs.favorites == ["programmer"])
        #expect(b.settings == Settings(theme: .dark, precision: 4, angle: .rad))
        #expect(b.orderedModes.first?.id == "programmer")
        #expect(b.favoriteModes.map(\.id) == ["programmer"])
    }

    @Test func keypadPressesAndEvaluate() {
        let m = CalculatorModel(store: MemoryStore())
        for k in ["1", "2", "+", "3", "="] { m.press(key(m, k)) }
        #expect(m.state.result?.outputs?.first?.value == "15")
        #expect(m.state.showingResult)
        m.press(key(m, "⌫"))
        #expect(m.state.expr == "12+" && !m.state.showingResult)
        m.press(key(m, "AC"))
        #expect(m.state.expr.isEmpty && m.state.result == nil)
    }

    @Test func hardwareKeyboardFiltersCharacters() {
        let m = CalculatorModel(store: MemoryStore())
        m.type("1+a2;")
        #expect(m.state.expr == "1+2")
    }

    @Test func modesKeepIndependentState() {
        let m = CalculatorModel(store: MemoryStore())
        m.type("7*6"); m.evaluate()
        m.select("scientific")
        #expect(m.state.expr.isEmpty)
        m.select("basic")
        #expect(m.state.expr == "7*6")
        #expect(m.state.result?.outputs?.first?.value == "42")
    }

    @Test func settingsChangeRecomputesShownResults() {
        let m = CalculatorModel(store: MemoryStore())
        m.select("scientific")
        m.type("sin(30)"); m.recompute()
        #expect(m.state.result?.outputs?.first?.value == "0.5")
        m.settings.angle = .rad
        #expect(m.state.result?.outputs?.first?.value == "-0.9880316241")
        m.settings.precision = 99 // clamped
        #expect(m.settings.precision == 15)
    }

    @Test func scientificAns() {
        let m = CalculatorModel(store: MemoryStore())
        m.select("scientific")
        m.type("6*7"); m.recompute()
        m.clear(); m.type("ans+1"); m.recompute()
        #expect(m.state.result?.outputs?.first?.value == "43")
    }

    @Test func liveFormsComputeOnOpenAndOnChange() {
        let m = CalculatorModel(store: MemoryStore())
        m.select("financial")
        #expect(m.state.result?.outputs?.first?.value == "867.82")
        m.setValue("calc", "npv")
        #expect(m.state.result?.outputs?.first?.value == "-21.04")
    }

    @Test func dependentSelectsStayValid() {
        let m = CalculatorModel(store: MemoryStore())
        m.select("units")
        m.setValue("cat", "temperature")
        #expect(m.state.values["from"] == "C" && m.state.values["to"] == "F")
        m.setValue("value", "1")
        #expect(m.state.result?.outputs?.first?.value == "33.8 F")
    }

    @Test func programmerBaseChangeReevaluatesAndGatesKeys() {
        let m = CalculatorModel(store: MemoryStore())
        m.select("programmer")
        m.setValue("base", "hex")
        m.type("FF"); m.recompute()
        #expect(m.state.result?.outputs?.first?.value == "255")
        m.setValue("base", "bin")
        #expect(key(m, "2").disabledWhen(m.state.values))
        #expect(m.state.result?.error?.contains("base 2") == true)
    }

    // MARK: Behaviour of the new keypad

    @Test func operatorAfterEqualsContinuesFromResult() {
        let m = CalculatorModel(store: MemoryStore())
        for k in ["1", "2", "+", "3", "=", "×", "2", "="] { m.press(key(m, k)) }
        #expect(m.state.result?.outputs?.first?.value == "30")
        #expect(m.state.expr == "15*2")
    }

    @Test func continuationKeepsFullPrecision() {
        let m = CalculatorModel(store: MemoryStore())
        for k in ["1", "÷", "3", "=", "×", "3", "="] { m.press(key(m, k)) }
        #expect(m.state.result?.outputs?.first?.value == "1")
    }

    @Test func digitAfterEqualsStartsFresh() {
        let m = CalculatorModel(store: MemoryStore())
        for k in ["1", "+", "1", "=", "7"] { m.press(key(m, k)) }
        #expect(m.state.expr == "7")
        #expect(!m.state.showingResult && m.state.result == nil)
    }

    @Test func percentKey() {
        let m = CalculatorModel(store: MemoryStore())
        for k in ["2", "0", "0", "×", "1", "0", "%", "="] { m.press(key(m, k)) }
        #expect(m.state.result?.outputs?.first?.value == "20")
    }

    @Test func plusMinusKey() {
        let m = CalculatorModel(store: MemoryStore())
        for k in ["5", "±"] { m.press(key(m, k)) }
        #expect(m.state.expr == "-5")
        for k in ["+", "3", "±"] { m.press(key(m, k)) }
        #expect(m.state.expr == "-5-3") // ± flips the operator in front of the current number
        m.press(key(m, "="))
        #expect(m.state.result?.outputs?.first?.value == "-8")
        m.press(key(m, "±")) // negates the shown result
        #expect(m.state.expr == "8")
    }

    @Test func errorThenDigitStartsFresh() {
        let m = CalculatorModel(store: MemoryStore())
        for k in ["5", "÷", "0", "="] { m.press(key(m, k)) }
        #expect(m.state.result?.error == "Division by zero")
        m.press(key(m, "+")) // no result to continue from → starts over
        #expect(m.state.expr == "+")
    }

    @Test func scientificContinuesWithAns() {
        let m = CalculatorModel(store: MemoryStore())
        m.select("scientific")
        m.type("sin(30)"); m.evaluate()
        m.type("*4"); m.evaluate()
        #expect(m.state.expr == "ans*4")
        #expect(m.state.result?.outputs?.first?.value == "2")
    }

    @Test func programmerContinuesWithExpression() {
        let m = CalculatorModel(store: MemoryStore())
        m.select("programmer")
        m.setValue("base", "hex")
        m.type("ff&0f"); m.evaluate()
        m.type("+1"); m.evaluate()
        #expect(m.state.expr == "(ff&0f)+1")
        #expect(m.state.result?.outputs?.first?.value == "16")
    }

    @Test func returnKeyPathEvaluates() {
        let m = CalculatorModel(store: MemoryStore())
        m.type("2+2")
        m.evaluate()
        #expect(m.state.showingResult && m.state.result?.outputs?.first?.value == "4")
    }
}
