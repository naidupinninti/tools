import Foundation
import Testing
@testable import CalculatorCore

/// A brand-new mode nothing else knows about.
struct TipMode: Mode {
    let id = "tip"
    let name = "Tip Splitter"
    let summary = "Dummy mode registered only in tests"
    let symbol = "person.3"
    var layout: Layout {
        .form(FormLayout(fields: [
            Field(id: "bill", label: "Bill", kind: .number, default: "100"),
            Field(id: "people", label: "People", kind: .number, default: "4"),
        ]))
    }
    func validate(_ i: ModeInput, settings: Settings) -> String? { Int(i.values["people"] ?? "") ?? 0 > 0 ? nil : "People must be > 0" }
    func compute(_ i: ModeInput, settings: Settings) throws -> CalcResult {
        let each = (Double(i.values["bill"] ?? "0") ?? 0) * 1.2 / Double(Int(i.values["people"]!)!)
        return .success([OutputLine("Each pays", String(format: "%.2f", each))])
    }
}

struct Boom: Mode {
    let id = "boom", name = "Boom", summary = "", symbol = "flame"
    var layout: Layout { .form(FormLayout(fields: [])) }
    func validate(_ i: ModeInput, settings: Settings) -> String? { nil }
    func compute(_ i: ModeInput, settings: Settings) throws -> CalcResult { struct Weird: Error {}; throw Weird() }
}

@Suite struct RegistryTests {
    @Test func builtInModes() {
        #expect(Modes.registry().ids == ["basic", "scientific", "financial", "programmer", "units"])
    }

    @Test func newModeNeedsOnlyRegistration() throws {
        var reg = Modes.registry()
        try reg.register(TipMode())
        let m = try #require(reg.mode("tip"))
        let values = resolvedValues(for: m.layout, current: [:])
        #expect(values == ["bill": "100", "people": "4"])
        #expect(run(m, ModeInput(values: values), settings: .default).outputs?.first?.value == "30.00")
        #expect(run(m, ModeInput(values: ["bill": "1", "people": "0"]), settings: .default).error == "People must be > 0")
    }

    @Test func uiSourceReferencesNoSpecificMode() throws {
        let ui = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../Sources/CalculatorUI").standardized
        let files = try FileManager.default.contentsOfDirectory(at: ui, includingPropertiesForKeys: nil).filter { $0.pathExtension == "swift" }
        #expect(!files.isEmpty)
        for f in files {
            let src = try String(contentsOf: f, encoding: .utf8)
            for name in ["BasicMode", "ScientificMode", "FinancialMode", "ProgrammerMode", "UnitsMode", "\"basic\"", "\"scientific\"", "\"programmer\"", "\"units\"", "\"financial\""] {
                #expect(!src.contains(name), "\(f.lastPathComponent) references \(name)")
            }
        }
    }

    @Test func rejectsBadRegistrations() throws {
        var reg = Registry()
        try reg.register(TipMode())
        #expect(throws: Registry.RegistrationError.duplicateID("tip")) { try reg.register(TipMode()) }
        struct Bad: Mode {
            let id = "Bad ID", name = "", summary = "", symbol = ""
            var layout: Layout { .form(FormLayout(fields: [])) }
            func validate(_ i: ModeInput, settings: Settings) -> String? { nil }
            func compute(_ i: ModeInput, settings: Settings) throws -> CalcResult { .failure("") }
        }
        #expect(throws: Registry.RegistrationError.invalidID("Bad ID")) { try reg.register(Bad()) }
    }

    @Test func throwingModeIsContained() {
        #expect(run(Boom(), ModeInput(), settings: .default) == .failure("Calculation failed"))
    }
}

@Suite struct PrefsTests {
    let known = ["basic", "programmer"]

    @Test func roundTrip() {
        let store = MemoryStore()
        var p = Prefs()
        p.lastMode = "programmer"
        p.favorites = ["programmer"]
        p.settings = Settings(theme: .dark, precision: 4, angle: .rad)
        PrefsStore.save(p, to: store)
        #expect(PrefsStore.load(from: store, knownModes: known) == p)
    }
    @Test func missingOrCorrupt() {
        let store = MemoryStore()
        #expect(PrefsStore.load(from: store, knownModes: known) == Prefs())
        store.set(Data("{not json".utf8), forKey: PrefsStore.key)
        #expect(PrefsStore.load(from: store, knownModes: known) == Prefs())
    }
    @Test func hostileValuesSanitized() {
        let store = MemoryStore()
        let json = #"{"lastMode":"evil","favorites":["basic","x",1,"basic"],"settings":{"precision":999,"theme":"<script>","angle":"grad"}}"#
        store.set(Data(json.utf8), forKey: PrefsStore.key)
        let p = PrefsStore.load(from: store, knownModes: known)
        #expect(p.lastMode == nil)
        #expect(p.favorites == ["basic"])
        #expect(p.settings == .default)
    }
    @Test func worksWithUserDefaults() throws {
        let suite = "calc-test-\(UUID().uuidString)"
        let d = try #require(UserDefaults(suiteName: suite))
        defer { d.removePersistentDomain(forName: suite) }
        var p = Prefs()
        p.lastMode = "basic"
        PrefsStore.save(p, to: d)
        #expect(PrefsStore.load(from: d, knownModes: known).lastMode == "basic")
    }
}

@Suite struct FormatTests {
    @Test func decimalFormatting() throws {
        #expect(try formatDecimal(Decimal(string: "9.9999")!, precision: 3) == "10")
        #expect(try formatDecimal(Decimal(string: "-0.000123456")!, precision: 3) == "-0.000123")
        #expect(try formatDecimal(Decimal(string: "1e20")!, precision: 10) == "1e+20")
        #expect(try formatDecimal(Decimal(string: "1.5e-12")!, precision: 10) == "1.5e-12")
    }
    @Test func money() throws {
        #expect(try formatMoney(Decimal(string: "1234567.005")!) == "1,234,567.01")
        #expect(try formatMoney(Decimal(string: "-0.001")!) == "0.00")
        #expect(try formatMoney(Decimal(string: "-1234.5")!) == "-1,234.50")
    }
}
