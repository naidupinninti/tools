import Foundation

public struct Prefs: Codable, Equatable, Sendable {
    public var version = 1
    public var lastMode: String?
    public var favorites: [String] = []
    public var settings = Settings.default
    public init() {}
}

/// Abstracted so tests use memory and the apps use UserDefaults.
public protocol KeyValueStore: AnyObject {
    func data(forKey key: String) -> Data?
    func set(_ value: Any?, forKey key: String)
}
extension UserDefaults: KeyValueStore {}

public final class MemoryStore: KeyValueStore, @unchecked Sendable {
    private var storage: [String: Any] = [:]
    public init() {}
    public func data(forKey key: String) -> Data? { storage[key] as? Data }
    public func set(_ value: Any?, forKey key: String) { storage[key] = value }
}

public enum PrefsStore {
    public static let key = "calc.prefs.v1"

    /// Load and sanitize: stored data is untrusted (could be stale, corrupted or hand-edited).
    public static func load(from store: KeyValueStore, knownModes: [String]) -> Prefs {
        guard let data = store.data(forKey: key),
              let raw = try? JSONDecoder().decode(LoosePrefs.self, from: data) else { return Prefs() }
        var p = Prefs()
        if let m = raw.lastMode, knownModes.contains(m) { p.lastMode = m }
        var seen = Set<String>()
        p.favorites = (raw.favorites ?? []).filter { knownModes.contains($0) && seen.insert($0).inserted }
        if let t = raw.settings?.theme.flatMap(Theme.init(rawValue:)) { p.settings.theme = t }
        if let a = raw.settings?.angle.flatMap(AngleUnit.init(rawValue:)) { p.settings.angle = a }
        if let pr = raw.settings?.precision, Settings.precisionRange.contains(pr) { p.settings.precision = pr }
        return p
    }

    public static func save(_ p: Prefs, to store: KeyValueStore) {
        if let data = try? JSONEncoder().encode(p) { store.set(data, forKey: key) }
    }

    /// Lenient mirror of Prefs so one bad field doesn't discard the rest.
    struct LoosePrefs: Decodable {
        var lastMode: String?
        var favorites: [String]?
        var settings: LooseSettings?
        struct LooseSettings: Decodable { var theme: String?; var precision: Int?; var angle: String? }

        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: K.self)
            lastMode = try? c.decode(String.self, forKey: .lastMode)
            favorites = (try? c.decode([Lossy].self, forKey: .favorites))?.compactMap(\.value)
            settings = try? c.decode(LooseSettings.self, forKey: .settings)
        }
        enum K: String, CodingKey { case lastMode, favorites, settings }
        struct Lossy: Decodable {
            var value: String?
            init(from d: Decoder) throws { value = try? d.singleValueContainer().decode(String.self) }
        }
    }
}
