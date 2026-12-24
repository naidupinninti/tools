import AppKit

// Top-level code always runs on the main thread.
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    // NSApplication holds its delegate weakly, so keep it alive here.
    withExtendedLifetime(delegate) {
        app.delegate = delegate
        app.setActivationPolicy(.accessory)
        app.run()
    }
}
