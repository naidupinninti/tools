import AppKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem?
    private var activity: NSObjectProtocol?
    private let reminders = ReminderController()
    private let screenState = ScreenStateMonitor()

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Stops App Nap from delaying the timer. This option still allows
        // both the display and the Mac to sleep.
        activity = ProcessInfo.processInfo.beginActivity(
            options: .userInitiatedAllowingIdleSystemSleep,
            reason: "Eye-rest reminder timing"
        )

        installMenuBarIcon()

        screenState.onChange = { [weak self] isActive in
            if isActive {
                self?.reminders.start()
            } else {
                self?.reminders.stop()
            }
        }
        screenState.begin()
    }

    private func installMenuBarIcon() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = NSImage(systemSymbolName: "eye", accessibilityDescription: "BlinkBreak")

        let menu = NSMenu()
        menu.addItem(
            withTitle: "Quit",
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: ""
        )
        item.menu = menu
        statusItem = item
    }
}
