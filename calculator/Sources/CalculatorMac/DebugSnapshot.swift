#if DEBUG
import AppKit

/// Debug builds only: lets the app verify its own window without Screen Recording permission.
///   CALC_DEBUG_SNAPSHOT=<dir>   capture each window (title bar + toolbar included) to PNG and print toolbar items
///   CALC_DEBUG_RESIZE=<w>x<h>   also resize the window first (checks resizability + key scaling)
@MainActor enum DebugSnapshot {
    static func scheduleIfRequested() {
        guard let dir = ProcessInfo.processInfo.environment["CALC_DEBUG_SNAPSHOT"] else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            for (i, window) in NSApp.windows.enumerated() where window.isVisible && window.contentView != nil {
                report(window, name: "\(dir)/window-\(i)-initial.png")
                if let spec = ProcessInfo.processInfo.environment["CALC_DEBUG_RESIZE"],
                   let w = Double(spec.split(separator: "x").first ?? ""), let h = Double(spec.split(separator: "x").last ?? "") {
                    window.setContentSize(NSSize(width: w, height: h))
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                        report(window, name: "\(dir)/window-\(i)-resized.png")
                        NSApp.terminate(nil)
                    }
                    return
                }
            }
            NSApp.terminate(nil)
        }
    }

    private static func report(_ window: NSWindow, name: String) {
        print("WINDOW title=\(window.title) frame=\(window.frame.size) content=\(window.contentLayoutRect.size) resizable=\(window.styleMask.contains(.resizable)) minContent=\(window.contentMinSize)")
        for item in window.toolbar?.items ?? [] {
            print("TOOLBAR id=\(item.itemIdentifier.rawValue) label=\(item.label) visible=\(item.isVisible) view=\(item.view.map { "\($0.className) \($0.frame.size)" } ?? "nil")")
        }
        guard let frameView = window.contentView?.superview,
              let rep = frameView.bitmapImageRepForCachingDisplay(in: frameView.bounds) else { return }
        frameView.cacheDisplay(in: frameView.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: name))
        print("SNAPSHOT \(name)")
    }
}
#endif
