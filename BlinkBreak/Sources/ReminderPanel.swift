import AppKit

/// Floating pop-up that never becomes the key or main window.
final class ReminderPanel: NSPanel {
    var onClose: (() -> Void)?

    private static let panelSize = NSSize(width: 320, height: 112)
    private static let screenMargin: CGFloat = 16

    private let messageLabel = NSTextField(
        wrappingLabelWithString: "Blink and look away from the screen for 20 seconds."
    )
    private let countdownLabel = NSTextField(labelWithString: "")

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }

    init() {
        super.init(
            contentRect: NSRect(origin: .zero, size: Self.panelSize),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        level = .statusBar
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        buildContent()
    }

    func present() {
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) }
            ?? NSScreen.main
        if let area = screen?.visibleFrame {
            setFrameOrigin(NSPoint(
                x: area.maxX - frame.width - Self.screenMargin,
                y: area.minY + Self.screenMargin
            ))
        }
        // Shows the panel without activating the app.
        orderFrontRegardless()
    }

    func showCountdown(_ seconds: Int) {
        countdownLabel.stringValue = "\(seconds)"
    }

    func showDone() {
        messageLabel.stringValue = "Done"
        countdownLabel.isHidden = true
    }

    private func buildContent() {
        let background = NSVisualEffectView()
        background.material = .popover
        background.state = .active
        background.wantsLayer = true
        background.layer?.cornerRadius = 12
        background.layer?.masksToBounds = true
        contentView = background

        messageLabel.font = .systemFont(ofSize: 14, weight: .medium)
        messageLabel.isSelectable = false
        countdownLabel.font = .monospacedDigitSystemFont(ofSize: 28, weight: .semibold)

        let closeButton = FirstClickButton()
        closeButton.image = NSImage(
            systemSymbolName: "xmark.circle.fill",
            accessibilityDescription: "Close"
        )
        closeButton.isBordered = false
        closeButton.contentTintColor = .secondaryLabelColor
        closeButton.target = self
        closeButton.action = #selector(closeClicked)

        let textStack = NSStackView(views: [messageLabel, countdownLabel])
        textStack.orientation = .vertical
        textStack.alignment = .leading
        textStack.spacing = 6

        for view in [textStack, closeButton] {
            view.translatesAutoresizingMaskIntoConstraints = false
            background.addSubview(view)
        }
        NSLayoutConstraint.activate([
            textStack.leadingAnchor.constraint(equalTo: background.leadingAnchor, constant: 16),
            textStack.trailingAnchor.constraint(equalTo: closeButton.leadingAnchor, constant: -8),
            textStack.centerYAnchor.constraint(equalTo: background.centerYAnchor),
            closeButton.topAnchor.constraint(equalTo: background.topAnchor, constant: 8),
            closeButton.trailingAnchor.constraint(equalTo: background.trailingAnchor, constant: -8),
            closeButton.widthAnchor.constraint(equalToConstant: 24),
            closeButton.heightAnchor.constraint(equalToConstant: 24),
        ])
    }

    @objc private func closeClicked() {
        onClose?()
    }
}

/// Responds to the first click even though the panel is never the key window.
private final class FirstClickButton: NSButton {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
