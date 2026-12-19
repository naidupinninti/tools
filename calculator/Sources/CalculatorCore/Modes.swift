/// The ONLY place modes are wired in. To add a mode: create Modes/<Name>Mode.swift
/// conforming to `Mode`, then add it to this array. The UI needs no changes.
public enum Modes {
    public static let all: [any Mode] = [
        BasicMode(),
        ScientificMode(),
        FinancialMode(),
        ProgrammerMode(),
        UnitsMode(),
    ]

    public static func registry() -> Registry {
        // Built-in modes are statically valid; a failure here is a programmer error caught by tests.
        try! Registry(all)
    }
}
