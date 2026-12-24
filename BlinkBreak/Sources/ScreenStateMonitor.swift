import AppKit

/// Merges sleep, wake, lock and unlock events into one active/inactive state.
/// `onChange` runs only when that state changes, so overlapping or repeated
/// events cannot start a second timer.
@MainActor
final class ScreenStateMonitor: NSObject {
    private enum Blocker: Hashable {
        case systemAsleep, displayAsleep, locked, sessionInactive
    }

    var onChange: ((Bool) -> Void)?

    private var blockers: Set<Blocker> = []
    private var lastReported: Bool?

    func begin() {
        let workspace = NSWorkspace.shared.notificationCenter
        let workspaceEvents: [(NSNotification.Name, Selector)] = [
            (NSWorkspace.willSleepNotification, #selector(systemWillSleep)),
            (NSWorkspace.didWakeNotification, #selector(systemDidWake)),
            (NSWorkspace.screensDidSleepNotification, #selector(displaysDidSleep)),
            (NSWorkspace.screensDidWakeNotification, #selector(displaysDidWake)),
            (NSWorkspace.sessionDidResignActiveNotification, #selector(sessionDidResign)),
            (NSWorkspace.sessionDidBecomeActiveNotification, #selector(sessionDidBecomeActive)),
        ]
        for (name, selector) in workspaceEvents {
            workspace.addObserver(self, selector: selector, name: name, object: nil)
        }

        // Undocumented notification names. AppKit suspends distributed
        // notifications for inactive apps, and this app is always inactive,
        // so .deliverImmediately is required.
        let distributed = DistributedNotificationCenter.default()
        distributed.addObserver(
            self, selector: #selector(screenDidLock),
            name: NSNotification.Name("com.apple.screenIsLocked"),
            object: nil, suspensionBehavior: .deliverImmediately
        )
        distributed.addObserver(
            self, selector: #selector(screenDidUnlock),
            name: NSNotification.Name("com.apple.screenIsUnlocked"),
            object: nil, suspensionBehavior: .deliverImmediately
        )

        var initial: Set<Blocker> = []
        if CGDisplayIsAsleep(CGMainDisplayID()) != 0 { initial.insert(.displayAsleep) }
        if sessionReportsLocked() { initial.insert(.locked) }
        update(adding: initial)
    }

    @objc private func systemWillSleep() { update(adding: [.systemAsleep]) }
    @objc private func systemDidWake() { update(removing: [.systemAsleep]) }
    @objc private func displaysDidSleep() { update(adding: [.displayAsleep]) }

    @objc private func displaysDidWake() {
        // A lit display means the Mac is awake, even if didWake arrives later.
        update(
            adding: sessionReportsLocked() ? [.locked] : [],
            removing: [.displayAsleep, .systemAsleep]
        )
    }

    @objc private func screenDidLock() { update(adding: [.locked]) }
    @objc private func screenDidUnlock() { update(removing: [.locked]) }
    @objc private func sessionDidResign() { update(adding: [.sessionInactive]) }
    @objc private func sessionDidBecomeActive() { update(removing: [.sessionInactive]) }

    private func update(adding added: Set<Blocker> = [], removing removed: Set<Blocker> = []) {
        blockers.subtract(removed)
        blockers.formUnion(added)

        let isActive = blockers.isEmpty
        guard isActive != lastReported else { return }
        lastReported = isActive
        onChange?(isActive)
    }

    /// The function is public, but this dictionary key is undocumented.
    /// If the key disappears, this returns false.
    private func sessionReportsLocked() -> Bool {
        guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
        return session["CGSSessionScreenIsLocked"] as? Bool ?? false
    }
}
