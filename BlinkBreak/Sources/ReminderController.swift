import AppKit

/// Owns the only reminder timer and the only pop-up.
@MainActor
final class ReminderController {
    private var reminderTimer: DispatchSourceTimer?
    private var popupTimer: DispatchSourceTimer?
    private var panel: ReminderPanel?

    /// Starts a fresh interval, replacing any existing timer and pop-up.
    func start() {
        stop()
        // A repeating dispatch timer fires on a fixed grid from its first
        // deadline, so late callbacks do not accumulate as drift.
        reminderTimer = makeTimer(every: Constants.reminderInterval) { [weak self] in
            self?.showPopup()
        }
    }

    func stop() {
        reminderTimer?.cancel()
        reminderTimer = nil
        closePopup()
    }

    private func showPopup() {
        closePopup()

        let panel = ReminderPanel()
        panel.onClose = { [weak self] in self?.closePopup() }
        panel.showCountdown(Int(Constants.countdownDuration))
        panel.present()
        self.panel = panel

        let shownAt = DispatchTime.now().uptimeNanoseconds
        popupTimer = makeTimer(every: 1) { [weak self] in
            let nanoseconds = DispatchTime.now().uptimeNanoseconds - shownAt
            self?.updatePopup(elapsed: (Double(nanoseconds) / 1_000_000_000).rounded())
        }
    }

    private func updatePopup(elapsed: TimeInterval) {
        if elapsed >= Constants.autoCloseDelay {
            closePopup()
        } else if elapsed >= Constants.countdownDuration {
            panel?.showDone()
        } else {
            panel?.showCountdown(Int(Constants.countdownDuration - elapsed))
        }
    }

    private func closePopup() {
        popupTimer?.cancel()
        popupTimer = nil
        panel?.orderOut(nil)
        panel = nil
    }

    private func makeTimer(
        every interval: TimeInterval,
        handler: @escaping @MainActor () -> Void
    ) -> DispatchSourceTimer {
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(
            deadline: .now() + interval,
            repeating: interval,
            leeway: .milliseconds(50)
        )
        timer.setEventHandler { MainActor.assumeIsolated { handler() } }
        timer.resume()
        return timer
    }
}
