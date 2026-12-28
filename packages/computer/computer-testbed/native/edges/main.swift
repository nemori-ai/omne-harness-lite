// Windows of a person that reach over every edge of their display, and one that does not. As long as this runs nobody moves
// them. `over <program>`: one alone, that lies over the lower corner of the window of that program. `last`: one that comes to
// the front as by a click of theirs, and is closed again.
import AppKit

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
private let screen = NSScreen.screens[0].frame
private func paper(_ name: String, _ x: CGFloat, _ y: CGFloat) -> NSWindow {
  let window = NSWindow(
    contentRect: NSRect(x: 200, y: 200, width: 360, height: 240), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
  window.title = name
  window.isReleasedWhenClosed = false
  window.orderFrontRegardless()
  window.setFrameOrigin(NSPoint(x: x, y: y))
  return window
}
private func box(of program: String) -> CGRect? {
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  let one = all.first { $0[kCGWindowOwnerName as String] as? String == program && $0[kCGWindowLayer as String] as? Int == 0 }
  return (one?[kCGWindowBounds as String] as? NSDictionary).flatMap { CGRect(dictionaryRepresentation: $0) }
}
private let words = CommandLine.arguments
/// What an application asks of the window server for a window that was clicked.
private func clicked(_ window: NSWindow) {
  typealias Connection = @convention(c) () -> Int32
  typealias Asks = @convention(c) (Int32, UInt32, Int32, Int32, UInt64, Int32, Int32) -> Int32
  let all = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)
  guard let connection = dlsym(all, "SLSMainConnectionID"), let asks = dlsym(all, "SLSDoDeferredOrdering") else { exit(1) }
  let now = UInt64(ProcessInfo.processInfo.systemUptime * 1e9)
  _ = unsafeBitCast(asks, to: Asks.self)(unsafeBitCast(connection, to: Connection.self)(), UInt32(window.windowNumber), 0, 0, now, 0, 0)
}
if words.last == "last" {
  let window = paper("Last", 60, 60)
  DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
    clicked(window)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { window.close(); exit(0) }
  }
  app.run()
}
let all =
  if words.count == 3, let under = box(of: words[2]) {
    [paper("Over", under.maxX - 60, screen.maxY - under.maxY - 180)]
  } else {
    [
      paper("Inside", 420, 420), paper("Left", -160, 300), paper("Right", screen.maxX - 160, 300), paper("Below", 800, -140),
    ]
  }
DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
  print("ready")
  fflush(stdout)
}
app.run()
