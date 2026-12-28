// Whatever of a window faces whoever works in it. A sheet that hangs on it takes the keys and the presses in its place, and a
// panel to open or to save is drawn by a program of the system, which hears of neither what is told to the application.
import AppKit
import ApplicationServices

/// `key`: the window of the application that has its keyboard then; the others are of whoever draws it.
struct Front {
  let pid: pid_t
  let window: CGWindowID
  let bounds: CGRect
  let key: CGWindowID
}

/// Whether this is the program by which the system itself opens and saves: nobody else can put one there, whatever it calls itself.
func drawsPanels(_ pid: pid_t) -> Bool {
  let place = "/System/Library/Frameworks/AppKit.framework/"
  guard let program = program(of: pid), program.hasPrefix(place) else { return false }
  return program.hasSuffix("/com.apple.appkit.xpc.openAndSavePanelService")
}

/// Whose a window is, also of one that is never on the screen itself: the system leaves such a one out where it is asked for by its number.
private func told(of number: CGWindowID) -> (pid_t, CGRect)? {
  var one = UnsafeRawPointer(bitPattern: UInt(number))
  let all = CFArrayCreate(nil, &one, 1, nil).flatMap(CGWindowListCreateDescriptionFromArray) as? [[String: Any]]
  guard let known = all?.first, let pid = known[kCGWindowOwnerPID as String] as? pid_t,
    let box = known[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: box)
  else { return nil }
  return (pid, bounds)
}

extension Window {
  func front() throws -> Front? {
    if isMute { return nil }
    let app = AXUIElementCreateApplication(run.pid)
    let focused = try attribute(app, kAXFocusedWindowAttribute).map { $0 as! AXUIElement }
    // One with a sheet on it never has the keyboard itself.
    var (top, isInPanel) = (element, try isPanel(element))
    if focused.flatMap(numberOf) != number {
      while let sheet = try children(of: top).last(where: { try text($0, kAXRoleAttribute) == kAXSheetRole as String }) {
        (top, isInPanel) = (sheet, try isInPanel || isPanel(sheet))
      }
    }
    guard let key = numberOf(top), let box = try Box(top)?.frame else { return nil }
    if isInPanel, let panel = try panel(in: top, key) { return panel }
    return key == number ? nil : Front(pid: run.pid, window: key, bounds: box, key: key)
  }
  private func isPanel(_ one: AXUIElement) throws -> Bool { ["open-panel", "save-panel"].contains(try text(one, kAXIdentifierAttribute)) }
  /// What hangs on such a panel, as where it asks for a folder to go to, is drawn by that program as well.
  private func panel(in top: AXUIElement, _ key: CGWindowID) throws -> Front? {
    for part in Set(try children(of: top).compactMap(numberOf)) where part != key {
      guard let (pid, bounds) = told(of: part), pid != run.pid else { continue }
      guard drawsPanels(pid) else { throw Unable.notTheKeyWindow }
      return Front(pid: pid, window: part, bounds: bounds, key: key)
    }
    return nil
  }
  /// It has the keyboard of its application, or a sheet on it has.
  func hasKeyboard() throws -> Bool {
    if isMute { return false }
    let app = AXUIElementCreateApplication(run.pid)
    var at = try attribute(app, kAXFocusedWindowAttribute).map { $0 as! AXUIElement }
    while let here = at {
      if numberOf(here) == number { return true }
      guard try text(here, kAXRoleAttribute) == kAXSheetRole as String else { return false }
      at = try attribute(here, kAXParentAttribute).map { $0 as! AXUIElement }
    }
    return false
  }
}
