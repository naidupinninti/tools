import Foundation

public enum UnitTables {
    /// Factor to the category's base unit, as exact decimal strings (defined constants where they exist).
    public static let categories: [(id: String, label: String, units: [(id: String, label: String, factor: String)])] = [
        ("length", "Length", [("mm", "Millimetre", "0.001"), ("cm", "Centimetre", "0.01"), ("m", "Metre", "1"), ("km", "Kilometre", "1000"),
                              ("in", "Inch", "0.0254"), ("ft", "Foot", "0.3048"), ("yd", "Yard", "0.9144"), ("mi", "Mile", "1609.344"), ("nmi", "Nautical mile", "1852")]),
        ("mass", "Mass", [("mg", "Milligram", "0.000001"), ("g", "Gram", "0.001"), ("kg", "Kilogram", "1"), ("t", "Tonne", "1000"),
                          ("oz", "Ounce", "0.028349523125"), ("lb", "Pound", "0.45359237"), ("st", "Stone", "6.35029318")]),
        ("temperature", "Temperature", [("C", "Celsius", ""), ("F", "Fahrenheit", ""), ("K", "Kelvin", "")]),
        ("area", "Area", [("m2", "Square metre", "1"), ("km2", "Square kilometre", "1000000"), ("ha", "Hectare", "10000"),
                          ("ft2", "Square foot", "0.09290304"), ("ac", "Acre", "4046.8564224"), ("mi2", "Square mile", "2589988.110336")]),
        ("volume", "Volume", [("ml", "Millilitre", "0.001"), ("l", "Litre", "1"), ("m3", "Cubic metre", "1000"),
                              ("tsp", "US teaspoon", "0.00492892159375"), ("tbsp", "US tablespoon", "0.01478676478125"), ("cup", "US cup", "0.2365882365"),
                              ("floz", "US fluid ounce", "0.0295735295625"), ("gal", "US gallon", "3.785411784"), ("ukgal", "Imperial gallon", "4.54609")]),
        ("speed", "Speed", [("mps", "Metre/second", "1"), ("kmh", "Kilometre/hour", "1000/3600"), ("mph", "Mile/hour", "0.44704"), ("kn", "Knot", "1852/3600")]),
        ("time", "Time", [("ms", "Millisecond", "0.001"), ("s", "Second", "1"), ("min", "Minute", "60"), ("h", "Hour", "3600"),
                          ("d", "Day", "86400"), ("wk", "Week", "604800"), ("yr", "Year (365.25 d)", "31557600")]),
        ("data", "Data", [("b", "Bit", "0.125"), ("B", "Byte", "1"), ("KB", "Kilobyte (10³)", "1000"), ("MB", "Megabyte (10⁶)", "1000000"),
                          ("GB", "Gigabyte (10⁹)", "1000000000"), ("TB", "Terabyte (10¹²)", "1000000000000"),
                          ("KiB", "Kibibyte (2¹⁰)", "1024"), ("MiB", "Mebibyte (2²⁰)", "1048576"), ("GiB", "Gibibyte (2³⁰)", "1073741824"), ("TiB", "Tebibyte (2⁴⁰)", "1099511627776")]),
    ]

    public static let defaultPair: [String: (String, String)] = [
        "length": ("km", "mi"), "mass": ("kg", "lb"), "temperature": ("C", "F"), "area": ("m2", "ft2"),
        "volume": ("l", "gal"), "speed": ("kmh", "mph"), "time": ("h", "min"), "data": ("GB", "GiB"),
    ]

    static func factor(_ s: String) -> Decimal {
        let parts = s.split(separator: "/").compactMap { Decimal(string: String($0), locale: posix) }
        return parts.count == 2 ? parts[0] / parts[1] : parts[0]
    }

    static func units(_ cat: String) -> [(id: String, label: String, factor: String)] {
        categories.first { $0.id == cat }?.units ?? []
    }

    public static func convert(_ value: Decimal, category: String, from: String, to: String) throws -> Decimal {
        let us = units(category)
        guard let f = us.first(where: { $0.id == from }), let t = us.first(where: { $0.id == to }) else {
            throw CalcError("Unknown unit")
        }
        if category == "temperature" {
            let k: Decimal = switch from {
            case "K": value
            case "C": value + Decimal(string: "273.15")!
            default: (value - 32) * 5 / 9 + Decimal(string: "273.15")!
            }
            if k < 0 { throw CalcError("Below absolute zero") }
            return switch to {
            case "K": k
            case "C": k - Decimal(string: "273.15")!
            default: (k - Decimal(string: "273.15")!) * 9 / 5 + 32
            }
        }
        return value * factor(f.factor) / factor(t.factor)
    }
}

public struct UnitsMode: Mode {
    public init() {}
    public let id = "units"
    public let name = "Unit Converter"
    public let summary = "Length, mass, temperature, data and more"
    public let symbol = "ruler"

    static func unitOptions(_ v: Values) -> [Option] {
        UnitTables.units(v["cat"] ?? "").map { Option($0.id, "\($0.label) (\($0.id))") }
    }

    public var layout: Layout {
        .form(FormLayout(fields: [
            Field(id: "cat", label: "Category", kind: .select, default: "length",
                  options: UnitTables.categories.map { Option($0.id, $0.label) }),
            Field(id: "value", label: "Value", kind: .number, default: "1"),
            Field(id: "from", label: "From", kind: .select, default: { UnitTables.defaultPair[$0["cat"] ?? ""]?.0 ?? "" }, options: Self.unitOptions),
            Field(id: "to", label: "To", kind: .select, default: { UnitTables.defaultPair[$0["cat"] ?? ""]?.1 ?? "" }, options: Self.unitOptions),
        ]))
    }

    public func validate(_ input: ModeInput, settings: Settings) -> String? {
        let v = input.values
        guard UnitTables.categories.contains(where: { $0.id == v["cat"] }) else { return "Choose a category" }
        let raw = (v["value"] ?? "").trimmingCharacters(in: .whitespaces)
        guard let d = parseDecimal(raw, allowExponent: true) else {
            // Well-formed but beyond Decimal's range (~1e165) vs. not a number at all.
            return raw.range(of: #"^-?\d+(\.\d+)?[eE][-+]?\d+$"#, options: .regularExpression) != nil ? "Value too large" : "Value: enter a number"
        }
        if d.magnitude > Decimal(string: "1e100")! { return "Value too large" }
        return nil
    }

    public func compute(_ input: ModeInput, settings: Settings) throws -> CalcResult {
        // Resolve stale selections (e.g. "km" after switching to Mass) to the category defaults.
        let v = resolvedValues(for: layout, current: input.values)
        let value = parseDecimal(v["value"] ?? "", allowExponent: true)!
        let r = try UnitTables.convert(value, category: v["cat"]!, from: v["from"]!, to: v["to"]!)
        let shownValue = (v["value"] ?? "").trimmingCharacters(in: .whitespaces)
        return .success([OutputLine("\(shownValue) \(v["from"]!) =", "\(try formatDecimal(r, precision: settings.precision)) \(v["to"]!)")])
    }
}
