import Testing
@testable import CalculatorCore

@Suite struct UnitsTests {
    let m = UnitsMode()
    func U(_ cat: String, _ value: String, _ from: String, _ to: String) -> Values { ["cat": cat, "value": value, "from": from, "to": to] }

    @Test(arguments: [
        (["length", "1", "km", "mi"], "0.6213711922 mi"),
        (["length", "1", "in", "cm"], "2.54 cm"),
        (["mass", "1", "lb", "kg"], "0.45359237 kg"),
        (["temperature", "100", "C", "F"], "212 F"),
        (["temperature", "-40", "F", "C"], "-40 C"),
        (["temperature", "0", "K", "C"], "-273.15 C"),
        (["data", "1", "GiB", "MB"], "1073.741824 MB"),
        (["volume", "1", "gal", "l"], "3.785411784 l"),
        (["speed", "100", "kmh", "mph"], "62.13711922 mph"),
        (["time", "1", "d", "s"], "86400 s"),
        (["area", "1", "ac", "m2"], "4046.856422 m2"),
    ])
    func conversions(_ a: [String], _ want: String) { #expect(first(m, U(a[0], a[1], a[2], a[3])) == want) }

    @Test func exactNoFloatDrift() { #expect(first(m, U("length", "0.1", "m", "mm")) == "100 mm") }
    @Test func precision() { #expect(first(m, U("length", "1", "km", "mi"), S(precision: 3)) == "0.621 mi") }
    @Test func scientificInput() { #expect(first(m, U("length", "1e3", "m", "km")) == "1 km") }
    @Test func errors() {
        #expect(error(m, U("temperature", "-500", "C", "K")) == "Below absolute zero")
        #expect(error(m, U("length", "abc", "km", "mi")).contains("number"))
        #expect(error(m, U("length", "1e200", "km", "mi")) == "Value too large")
        #expect(error(m, U("nope", "1", "a", "b")) == "Choose a category")
    }
    @Test func staleUnitsFallBackToCategoryDefault() { #expect(first(m, U("mass", "1", "km", "mi")) == "2.204622622 lb") }
}
