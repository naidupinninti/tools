import CalculatorCore
import Foundation
import Observation

public struct ModeState: Equatable {
    public var expr = ""
    public var values: Values = [:]
    public var result: CalcResult?
}

/// App state shared by the iPhone and Mac apps. Knows modes only through `Mode`.
@MainActor @Observable
public final class CalculatorModel {
    public let registry: Registry
    @ObservationIgnored private let store: KeyValueStore
    public private(set) var prefs: Prefs
    public private(set) var currentID: String
    private var states: [String: ModeState] = [:]
    /// iPhone settings sheet visibility (kept here: plain UI state, not persisted).
    public var showSettings = false

    public init(registry: Registry = Modes.registry(), store: KeyValueStore = UserDefaults.standard) {
        precondition(!registry.modes.isEmpty, "No calculator modes registered")
        self.registry = registry
        self.store = store
        let p = PrefsStore.load(from: store, knownModes: registry.ids)
        self.prefs = p
        self.currentID = p.lastMode ?? registry.modes[0].id
    }

    // MARK: Modes & favorites

    public var current: any Mode { registry.mode(currentID) ?? registry.modes[0] }

    /// Favorites first, then the rest, each in registry order.
    public var orderedModes: [any Mode] {
        registry.modes.filter { isFavorite($0.id) } + registry.modes.filter { !isFavorite($0.id) }
    }
    public var favoriteModes: [any Mode] { registry.modes.filter { isFavorite($0.id) } }
    public var otherModes: [any Mode] { registry.modes.filter { !isFavorite($0.id) } }

    public func select(_ id: String) {
        guard registry.mode(id) != nil, id != currentID || prefs.lastMode != id else { return }
        currentID = id
        prefs.lastMode = id
        persist()
        // Live forms show a result as soon as they are opened.
        if case .form = current.layout, state.result == nil { recompute() }
    }

    public func isFavorite(_ id: String) -> Bool { prefs.favorites.contains(id) }

    public func toggleFavorite(_ id: String? = nil) {
        let id = id ?? currentID
        if isFavorite(id) { prefs.favorites.removeAll { $0 == id } } else { prefs.favorites.append(id) }
        persist()
    }

    // MARK: Settings

    public var settings: Settings {
        get { prefs.settings }
        set {
            var s = newValue
            s.precision = min(max(s.precision, Settings.precisionRange.lowerBound), Settings.precisionRange.upperBound)
            prefs.settings = s
            persist()
            // Re-run anything already showing a result so the new precision/angle applies.
            for id in states.keys where states[id]?.result != nil {
                if let m = registry.mode(id) { recompute(m) }
            }
        }
    }

    // MARK: Per-mode state

    public var state: ModeState { state(for: current) }

    public func state(for mode: any Mode) -> ModeState {
        var s = states[mode.id] ?? ModeState()
        s.values = resolvedValues(for: mode.layout, current: s.values)
        return s
    }

    private func update(_ mode: any Mode, _ change: (inout ModeState) -> Void) {
        var s = state(for: mode)
        change(&s)
        s.values = resolvedValues(for: mode.layout, current: s.values)
        states[mode.id] = s
    }

    public func setValue(_ fieldID: String, _ value: String) {
        let m = current
        update(m) { $0.values[fieldID] = value }
        switch m.layout {
        case .form: recompute(m)
        case .keypad: if !state.expr.trimmingCharacters(in: .whitespaces).isEmpty { recompute(m) }
        }
    }

    // MARK: Keypad input

    public func press(_ key: Key) {
        switch key.action {
        case .clear: clear()
        case .back: backspace()
        case .eval: recompute()
        case nil: insert(key.insert)
        }
    }

    public func insert(_ text: String) {
        update(current) { $0.expr += text }
    }

    /// Hardware keyboard / paste: keep only characters the mode accepts.
    public func type(_ text: String) {
        guard case .keypad(let k) = current.layout else { return }
        let filtered = String(text.filter { k.allowedCharacters.contains($0) })
        guard !filtered.isEmpty, state.expr.count + filtered.count <= 500 else { return }
        insert(filtered)
    }

    public func backspace() { update(current) { if !$0.expr.isEmpty { $0.expr.removeLast() } } }

    public func clear() { update(current) { $0.expr = ""; $0.result = nil } }

    public func recompute(_ mode: (any Mode)? = nil) {
        let m = mode ?? current
        let s = state(for: m)
        let r = run(m, ModeInput(expr: s.expr, values: s.values), settings: prefs.settings)
        update(m) {
            $0.result = r
            if case .success(_, let ans?) = r { $0.values["ans"] = ans }
        }
    }

    private func persist() { PrefsStore.save(prefs, to: store) }
}
