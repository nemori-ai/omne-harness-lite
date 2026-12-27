// An application that only draws: whoever asks what is in its window is told of nothing. What reaches it is in `canvas.log`
// beside it, a line for each thing, with places counted from the upper left corner of the window.
import AppKit

private let log = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("canvas.log")
private func says(_ what: [String: Any]) {
  if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
  guard let file = try? FileHandle(forWritingTo: log), let data = try? JSONSerialization.data(withJSONObject: what, options: .sortedKeys) else { return }
  file.seekToEndOfFile()
  file.write(data + Data("\n".utf8))
  try? file.close()
}

private final class Canvas: NSView {
  private var strokes: [[NSPoint]] = []
  private var (began, pressed) = (0.0, 0.0)
  /// So small that nobody hits one who has not looked closely: ten rows of ten, each four points wide.
  static let dots = NSRect(x: 300, y: 40, width: 100, height: 100)
  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  override func isAccessibilityElement() -> Bool { false }
  override func accessibilityChildren() -> [Any]? { [] }

  private func place(_ event: NSEvent) -> [Double] {
    let (x, y) = (Double(event.locationInWindow.x), Double(window!.frame.height - event.locationInWindow.y))
    return [(x * 10).rounded() / 10, (y * 10).rounded() / 10]
  }
  private func dot(_ at: NSPoint) -> Int? {
    guard Self.dots.contains(at) else { return nil }
    let (x, y) = ((at.x - Self.dots.minX) / 10, (at.y - Self.dots.minY) / 10)
    return x.truncatingRemainder(dividingBy: 1) < 0.4 && y.truncatingRemainder(dividingBy: 1) < 0.4 ? Int(y) * 10 + Int(x) : nil
  }
  private func held(_ event: NSEvent) -> UInt { event.modifierFlags.intersection([.shift, .control, .option, .command]).rawValue }

  override func draw(_: NSRect) {
    NSColor.white.setFill()
    bounds.fill()
    NSColor.black.setStroke()
    for stroke in strokes where !stroke.isEmpty {
      let line = NSBezierPath()
      line.move(to: stroke[0])
      for point in stroke.dropFirst() { line.line(to: point) }
      line.stroke()
    }
    for at in 0..<100 {
      (at == 37 ? NSColor.red : .lightGray).setFill()
      NSRect(x: Self.dots.minX + CGFloat(at % 10) * 10, y: Self.dots.minY + CGFloat(at / 10) * 10, width: 4, height: 4).fill()
    }
  }
  private var path: [[Double]] = []
  override func mouseDown(with event: NSEvent) {
    let at = convert(event.locationInWindow, from: nil)
    (began, path) = (event.timestamp, [place(event)])
    strokes.append([at])
  }
  override func mouseDragged(with event: NSEvent) {
    path.append(place(event))
    strokes[strokes.count - 1].append(convert(event.locationInWindow, from: nil))
    needsDisplay = true
  }
  override func mouseUp(with event: NSEvent) {
    let seconds = event.timestamp - began
    let hit = dot(convert(event.locationInWindow, from: nil)) as Any? ?? NSNull()
    says(["kind": path.count > 1 ? "stroke" : "click", "path": path, "up": place(event), "count": event.clickCount, "seconds": seconds, "dot": hit, "held": held(event)])
  }
  override func keyDown(with event: NSEvent) {
    if !event.isARepeat { pressed = event.timestamp }
  }
  override func keyUp(with event: NSEvent) {
    says(["kind": "key", "code": event.keyCode, "seconds": event.timestamp - pressed])
  }
  override func scrollWheel(with event: NSEvent) {
    says(["kind": "wheel", "at": place(event), "x": event.scrollingDeltaX, "y": event.scrollingDeltaY, "held": held(event)])
  }
}

private final class Owner: NSObject, NSApplicationDelegate {
  private let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 440, height: 340), styleMask: [.titled, .closable], backing: .buffered, defer: false)
  func applicationDidFinishLaunching(_: Notification) {
    window.title = "Canvas"
    window.contentView = Canvas()
    window.center()
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(window.contentView)
    let above = window.frame.height - window.contentView!.frame.height
    says(["kind": "up", "above": above, "dots": [Canvas.dots.minX, Canvas.dots.minY + above]])
  }
}
private let owner = Owner()
NSApplication.shared.delegate = owner
NSApp.setActivationPolicy(.regular)
NSApp.run()
