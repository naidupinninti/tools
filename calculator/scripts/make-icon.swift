// Draws the 1024×1024 app icon with AppKit.
//   swift scripts/make-icon.swift Assets/AppIcon-1024.png        (iOS: full-bleed, system masks it)
//   swift scripts/make-icon.swift out.png mac                     (macOS: 824pt rounded square + transparent margin)
import AppKit

let size: CGFloat = 1024
let args = Array(CommandLine.arguments.dropFirst())
let out = args.first ?? "AppIcon-1024.png"
let mac = args.dropFirst().first == "mac"
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8,
                           samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, r: CGFloat, _ color: NSColor) {
    color.setFill()
    // Flip y so coordinates read top-down.
    NSBezierPath(roundedRect: NSRect(x: x, y: size - y - h, width: w, height: h), xRadius: r, yRadius: r).fill()
}
let blue = NSColor(srgbRed: 0.12, green: 0.44, blue: 0.92, alpha: 1)
let pale = NSColor(srgbRed: 0.81, green: 0.88, blue: 1, alpha: 1)
let orange = NSColor(srgbRed: 0.98, green: 0.45, blue: 0.09, alpha: 1)

if mac {
    // Apple macOS grid: 824×824 body, ~185 corner radius, centred; draw the artwork scaled into it.
    let inset: CGFloat = 100, body: CGFloat = 824
    NSBezierPath(roundedRect: NSRect(x: inset, y: inset, width: body, height: body), xRadius: 185, yRadius: 185).addClip()
    let t = NSAffineTransform()
    t.translateX(by: inset, yBy: inset)
    t.scale(by: body / size)
    t.concat()
}
// Full-bleed square (iOS applies its own corner mask).
blue.setFill(); NSRect(x: 0, y: 0, width: size, height: size).fill()
rect(224, 176, 576, 672, r: 80, .white)
rect(288, 240, 448, 144, r: 32, pale)
for (col, row) in [(0, 0), (1, 0), (2, 0), (0, 1), (1, 1)] {
    rect(288 + CGFloat(col) * 168, 448 + CGFloat(row) * 160, 112, 112, r: 24, blue)
}
rect(624, 608, 112, 176, r: 24, orange)

NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
print("wrote \(out)")
