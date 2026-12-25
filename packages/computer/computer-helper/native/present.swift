import AppKit
import ApplicationServices

/// Brings a window the person pressed for before them, out of the Dock, of a hidden application or from under the others.
/// What comes forward is where they go, so nothing of it is given back; the watch forgets that sooner than a window may take.
/// Once it has been in front they may go on to somewhere else, and are not dragged back.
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
      if frontPid() == window.run.pid { return isFirst(window, app) }
      usleep(20_000)
    }
    seat.personWent()
  }
  return false
}

/// Its application is in front, and the window comes after a moment, or before it what the application asks first.
private func isFirst(_ window: Window, _ app: AXUIElement) -> Bool {
  let until = Date(timeIntervalSinceNow: 1)
  while Date() < until, frontPid() == window.run.pid {
    if inOrder().first(where: { $0.pid == window.run.pid })?.id == window.number { return true }
    usleep(20_000)
  }
  var main: CFTypeRef?
  guard frontPid() == window.run.pid, AXUIElementCopyAttributeValue(app, kAXMainWindowAttribute as CFString, &main) == .success,
    let main
  else { return false }
  return numberOf(main as! AXUIElement) == window.number
}
