import Foundation

enum Constants {
    /// Time from one pop-up appearing to the next.
    static let reminderInterval: TimeInterval = 20 * 60
    /// Length of the visible countdown.
    static let countdownDuration: TimeInterval = 20
    /// Time after appearing at which an open pop-up closes itself.
    static let autoCloseDelay: TimeInterval = 30
}
