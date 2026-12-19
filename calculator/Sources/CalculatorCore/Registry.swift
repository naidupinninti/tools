import Foundation

public struct Registry: Sendable {
    public private(set) var modes: [any Mode] = []

    public init() {}
    public init(_ modes: [any Mode]) throws { for m in modes { try register(m) } }

    public enum RegistrationError: Error, Equatable { case invalidID(String), duplicateID(String) }

    public mutating func register(_ mode: any Mode) throws {
        guard mode.id.range(of: #"^[a-z][a-z0-9-]{1,31}$"#, options: .regularExpression) != nil else {
            throw RegistrationError.invalidID(mode.id)
        }
        guard !modes.contains(where: { $0.id == mode.id }) else { throw RegistrationError.duplicateID(mode.id) }
        modes.append(mode)
    }

    public func mode(_ id: String) -> (any Mode)? { modes.first { $0.id == id } }
    public var ids: [String] { modes.map(\.id) }
}

/// validate → compute. Any thrown error becomes a user-facing failure, never a crash.
public func run(_ mode: any Mode, _ input: ModeInput, settings: Settings) -> CalcResult {
    do {
        if let message = try mode.validate(input, settings: settings) { return .failure(message) }
        return try mode.compute(input, settings: settings)
    } catch let e as CalcError {
        return .failure(e.message)
    } catch {
        return .failure("Calculation failed")
    }
}

/// Resolve a field's default for the current values, keeping selects within their options.
public func resolvedValues(for layout: Layout, current: Values) -> Values {
    var v = current
    for f in layout.fields {
        if v[f.id] == nil { v[f.id] = f.defaultValue(v) }
        if f.kind == .select {
            let opts = f.options(v)
            if !opts.contains(where: { $0.value == v[f.id] }) {
                let d = f.defaultValue(v)
                v[f.id] = opts.contains(where: { $0.value == d }) ? d : (opts.first?.value ?? "")
            }
        }
    }
    return v
}
