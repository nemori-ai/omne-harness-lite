// An application that is all one surface, as those are that draw every part of themselves: it takes the keys as they come and
// before any window does, keeps count of what is held and of where the pointer is by itself, and brings its window up as soon
// as that has the keyboard. What reaches it is in `surface.log` beside it, a line for each thing.
import AppKit

private let log = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("surface.log")
private func says(_ what: [String: Any]) {
  if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
  guard let file = try? FileHandle(forWritingTo: log), let data = try? JSONSerialization.data(withJSONObject: what, options: .sortedKeys) else { return }
  file.seekToEndOfFile()
  file.write(data + Data("\n".utf8))
  try? file.close()
}

@objc(SurfaceApplication) private final class SurfaceApplication: NSApplication {
  private static let names: [(NSEvent.ModifierFlags, String)] = [(.command, "cmd"), (.control, "control"), (.option, "option"), (.shift, "shift")]
  private var held: NSEvent.ModifierFlags = []
  private var pointer: NSPoint?

  override func sendEvent(_ event: NSEvent) {
    switch event.type {
    case .flagsChanged: held = event.modifierFlags
    case .mouseMoved, .leftMouseDragged: pointer = event.locationInWindow
    case .keyDown: return tells("key", ["code": event.keyCode])
    case .leftMouseDown: tells("press", [:])
    // As those do that ask for the pointer itself at a press.
    case .leftMouseUp: pointer = nil
    default: break
    }
    super.sendEvent(event)
  }
  private func tells(_ kind: String, _ more: [String: Any]) {
    let height = Double(windows.first?.frame.height ?? 0)
    let at = pointer.map { [Double($0.x), height - Double($0.y)] } as Any? ?? NSNull()
    let what: [String: Any] = ["kind": kind, "held": Self.names.filter { held.contains($0.0) }.map(\.1), "at": at]
    says(what.merging(more) { $1 })
    (windows.first?.contentView as? Surface)?.turns()
  }
}

private final class Surface: NSView {
  private var isDark = false
  override var isFlipped: Bool { true }
  override func isAccessibilityElement() -> Bool { false }
  override func accessibilityChildren() -> [Any]? { [] }
  func turns() {
    isDark.toggle()
    needsDisplay = true
  }
  override func draw(_: NSRect) {
    (isDark ? NSColor.darkGray : .white).setFill()
    bounds.fill()
  }
}

private final class Owner: NSObject, NSApplicationDelegate, NSWindowDelegate {
  private let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 440, height: 340), styleMask: [.titled, .closable], backing: .buffered, defer: false)
  func applicationDidFinishLaunching(_: Notification) {
    window.title = "Surface"
    window.contentView = Surface()
    window.delegate = self
    window.acceptsMouseMovedEvents = true
    window.center()
    window.makeKeyAndOrderFront(nil)
  }
  func windowDidBecomeKey(_: Notification) {
    says(["kind": "up"])
    window.orderFrontRegardless()
  }
}
// Asked for first: a window that is made before it would have the system make one of the usual kind.
private let app = SurfaceApplication.shared
private let owner = Owner()
app.delegate = owner
app.setActivationPolicy(.regular)
app.run()
