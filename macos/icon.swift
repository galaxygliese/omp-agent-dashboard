// Renders the app icon (1024px PNG): a dark rounded tile with an omp diamond and agent nodes.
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

let center = NSPoint(x: 512, y: 540)
let nodes: [(NSPoint, UInt32)] = [
    (NSPoint(x: 290, y: 300), 0x9ece6a),
    (NSPoint(x: 512, y: 250), 0xe0af68),
    (NSPoint(x: 734, y: 300), 0xbb9af7),
]
// Links from the manager diamond to each agent.
for (p, _) in nodes {
    let link = NSBezierPath()
    link.move(to: center)
    link.line(to: p)
    link.lineWidth = 14
    link.lineCapStyle = .round
    hex(0x7aa2f7, 0.35).setStroke()
    link.stroke()
}
for (p, color) in nodes {
    let r: CGFloat = 52
    let dot = NSBezierPath(ovalIn: NSRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2))
    hex(0x0b0d11).setFill()
    dot.fill()
    dot.lineWidth = 16
    hex(color).setStroke()
    dot.stroke()
}

// Glowing diamond.
let d: CGFloat = 170
let diamond = NSBezierPath()
diamond.move(to: NSPoint(x: center.x, y: center.y + d))
diamond.line(to: NSPoint(x: center.x + d, y: center.y))
diamond.line(to: NSPoint(x: center.x, y: center.y - d))
diamond.line(to: NSPoint(x: center.x - d, y: center.y))
diamond.close()
ctx.saveGState()
let glow = NSShadow()
glow.shadowColor = hex(0x7aa2f7, 0.8)
glow.shadowBlurRadius = 60
glow.set()
hex(0x7aa2f7).setFill()
diamond.fill()
ctx.restoreGState()
NSGradient(starting: hex(0xa9c4ff), ending: hex(0x5a83e6))!.draw(in: diamond, angle: -90)

// Terminal prompt inside the diamond.
let prompt = NSAttributedString(string: "›_", attributes: [
    .font: NSFont.monospacedSystemFont(ofSize: 120, weight: .heavy),
    .foregroundColor: hex(0x0b0d11),
])
let ps = prompt.size()
prompt.draw(at: NSPoint(x: center.x - ps.width / 2, y: center.y - ps.height / 2 + 6))

NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
