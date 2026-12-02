// Renders the app icon (1024px PNG): a dark rounded tile with a centered "S" over a terminal cursor bar.
// Usage: swift macos/icon.swift <out.png>
import AppKit

let size: CGFloat = 1024
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"

let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let ctx = NSGraphicsContext.current!.cgContext

func hex(_ v: UInt32, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: a)
}

// macOS icon grid: 824px tile centered in 1024 canvas.
let tile = NSRect(x: 100, y: 100, width: 824, height: 824)
let tilePath = NSBezierPath(roundedRect: tile, xRadius: 185, yRadius: 185)
ctx.saveGState()
let shadow = NSShadow()
shadow.shadowColor = hex(0x000000, 0.5)
shadow.shadowBlurRadius = 30
shadow.shadowOffset = NSSize(width: 0, height: -12)
shadow.set()
hex(0x0b0d11).setFill()
tilePath.fill()
ctx.restoreGState()
NSGradient(starting: hex(0x1a1f2a), ending: hex(0x0b0d11))!.draw(in: tilePath, angle: -90)
hex(0x303846).setStroke()
tilePath.lineWidth = 4
tilePath.stroke()

// The initial, centered by its ink (side bearings are uneven), sits slightly high to balance the cursor below.
let font = NSFont.monospacedSystemFont(ofSize: 520, weight: .heavy)
let initial = NSAttributedString(string: "S", attributes: [.font: font, .foregroundColor: hex(0x7aa2f7)])
let ink = initial.boundingRect(with: .zero, options: [.usesLineFragmentOrigin, .usesDeviceMetrics])
let sx = 512 - ink.midX
let baseline: CGFloat = 548 - font.capHeight / 2
ctx.saveGState()
let glow = NSShadow()
glow.shadowColor = hex(0x7aa2f7, 0.7)
glow.shadowBlurRadius = 50
glow.set()
initial.draw(at: NSPoint(x: sx, y: baseline + font.descender)) // draw(at:) takes the line's bottom-left; descender is negative
ctx.restoreGState()

// Cursor bar under the S, matching its ink width.
hex(0x9ece6a).setFill()
NSBezierPath(roundedRect: NSRect(x: sx + ink.minX, y: baseline + ink.minY - 92, width: ink.width, height: 44), xRadius: 10, yRadius: 10).fill()

NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
