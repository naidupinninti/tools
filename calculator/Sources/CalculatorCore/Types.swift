import Foundation

// MARK: - Settings

public enum Theme: String, Codable, CaseIterable, Sendable { case system, light, dark }
public enum AngleUnit: String, Codable, CaseIterable, Sendable { case deg, rad }

public struct Settings: Codable, Equatable, Sendable {
    public var theme: Theme
    /// Significant digits shown (1–15).
    public var precision: Int
    public var angle: AngleUnit

    public init(theme: Theme = .system, precision: Int = 10, angle: AngleUnit = .deg) {
        self.theme = theme
        self.precision = precision
        self.angle = angle
    }
    public static let `default` = Settings()
    public static let precisionRange = 1...15
}

// MARK: - Mode contract

public typealias Values = [String: String]

public struct Option: Hashable, Sendable {
    public let value: String
    public let label: String
    public init(_ value: String, _ label: String) { self.value = value; self.label = label }
}

public struct Field: Sendable {
    public enum Kind: Sendable { case number, text, select }
    public let id: String
    public let label: String
    public let kind: Kind
    public let defaultValue: @Sendable (Values) -> String
    public let options: @Sendable (Values) -> [Option]
    public let visibleWhen: @Sendable (Values) -> Bool
    public let hint: String?

    public init(
        id: String, label: String, kind: Kind,
        default defaultValue: @escaping @Sendable (Values) -> String,
        options: @escaping @Sendable (Values) -> [Option] = { _ in [] },
        visibleWhen: @escaping @Sendable (Values) -> Bool = { _ in true },
        hint: String? = nil
    ) {
        self.id = id; self.label = label; self.kind = kind; self.defaultValue = defaultValue
        self.options = options; self.visibleWhen = visibleWhen; self.hint = hint
    }

    /// Convenience for a static default and static options.
    public init(id: String, label: String, kind: Kind, default value: String, options: [Option] = [],
                visibleWhen: @escaping @Sendable (Values) -> Bool = { _ in true }, hint: String? = nil) {
        self.init(id: id, label: label, kind: kind, default: { _ in value }, options: { _ in options },
                  visibleWhen: visibleWhen, hint: hint)
    }
}

public struct Key: Sendable, Identifiable {
    public enum Action: Sendable { case clear, back, eval, negate }
    public enum Variant: Sendable { case num, op, fn, eq, ctl }
    public var id: String { label }
    public let label: String
    public let insert: String
    public let action: Action?
    public let accessibilityLabel: String?
    public let variant: Variant
    /// Width in grid columns.
    public let span: Int
    public let disabledWhen: @Sendable (Values) -> Bool

    public init(_ label: String, insert: String? = nil, action: Action? = nil, a11y: String? = nil,
                variant: Variant = .num, span: Int = 1,
                disabledWhen: @escaping @Sendable (Values) -> Bool = { _ in false }) {
        self.label = label; self.insert = insert ?? label; self.action = action
        self.accessibilityLabel = a11y; self.variant = variant; self.span = span; self.disabledWhen = disabledWhen
    }
}

/// What an operator key typed right after "=" continues from.
public enum Continuation: Sendable, Equatable {
    /// The result's `ans` value as a literal (e.g. "8.5").
    case result
    /// A symbol the mode understands (e.g. "ans").
    case symbol(String)
    /// The previous expression, parenthesised.
    case expression
}

public struct KeypadLayout: Sendable {
    public let fields: [Field]
    public let rows: [[Key]]
    /// Characters accepted from a hardware keyboard.
    public let allowedCharacters: Set<Character>
    public let continuation: Continuation
    public init(fields: [Field] = [], rows: [[Key]], allowedCharacters: String, continuation: Continuation = .expression) {
        self.fields = fields; self.rows = rows; self.allowedCharacters = Set(allowedCharacters); self.continuation = continuation
    }
    public var columns: Int { rows.map { $0.reduce(0) { $0 + $1.span } }.max() ?? 1 }
}

public struct FormLayout: Sendable {
    public let fields: [Field]
    public init(fields: [Field]) { self.fields = fields }
}

public enum Layout: Sendable {
    case keypad(KeypadLayout)
    case form(FormLayout)

    public var fields: [Field] {
        switch self { case .keypad(let k): k.fields; case .form(let f): f.fields }
    }
}

public struct ModeInput: Sendable {
    public var expr: String
    public var values: Values
    public init(expr: String = "", values: Values = [:]) { self.expr = expr; self.values = values }
}

public struct OutputLine: Hashable, Sendable {
    public let label: String
    public let value: String
    public init(_ label: String, _ value: String) { self.label = label; self.value = value }
}

public enum CalcResult: Equatable, Sendable {
    /// `ans` is kept by the shell and passed back as `values["ans"]`.
    case success([OutputLine], ans: String? = nil)
    case failure(String)

    public var outputs: [OutputLine]? { if case .success(let o, _) = self { o } else { nil } }
    public var error: String? { if case .failure(let e) = self { e } else { nil } }
}

/// A user-facing calculation error.
public struct CalcError: Error, Equatable, CustomStringConvertible {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var description: String { message }
}

/// Every calculator type implements this. The UI knows nothing else about modes.
public protocol Mode: Sendable {
    var id: String { get }
    var name: String { get }
    var summary: String { get }
    /// SF Symbol name for menus and the sidebar.
    var symbol: String { get }
    var layout: Layout { get }
    /// Return a message for unacceptable input, or nil.
    func validate(_ input: ModeInput, settings: Settings) throws -> String?
    func compute(_ input: ModeInput, settings: Settings) throws -> CalcResult
}
