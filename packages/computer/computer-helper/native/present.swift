import AppKit
import ApplicationServices

/// Brings a window the person pressed for before them, out of the Dock, of a hidden application or from under the others.
/// What comes forward is where they go, so nothing of it is given back; the watch forgets that sooner than a window may take.
func comesForward(_ window: Window, _ seat: SeatWatch) -> Bool {
  let app = AXUIElementCreateApplication(window.run.pid)
  seat.personWent()
  AXUIElementSetAttributeValue(app, kAXHiddenAttribute as CFString, kCFBooleanFalse)
  AXUIElementSetAttributeValue(window.element, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
  AXUIElementPerformAction(window.element, kAXRaiseAction as CFString)
  AXUIElementSetAttributeValue(window.element, kAXMainAttribute as CFString, kCFBooleanTrue)
  for _ in 0..<15 {
    AXUIElementSetAttributeValue(app, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    let until = Date(timeIntervalSinceNow: 0.2)
    while Date() < until {
      if isBeforeAll(window) { return true }
      usleep(20_000)
    }
    seat.personWent()
  }
  return false
}

private func isBeforeAll(_ window: Window) -> Bool {
  frontPid() == window.run.pid && inOrder().first { $0.pid == window.run.pid }?.id == window.number
}
