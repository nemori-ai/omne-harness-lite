// Windows of a person that reach over every edge of their display, and one that does not. As long as this runs nobody moves them.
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
let all = [
  paper("Inside", 420, 420), paper("Left", -160, 300), paper("Right", screen.maxX - 160, 300), paper("Below", 800, -140),
]
DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
  print("ready")
  fflush(stdout)
}
app.run()
