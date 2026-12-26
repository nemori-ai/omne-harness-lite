// What an application opens over one of its windows: menus, lists, boxes that ask something. Each is a window of its own to
// the system, and none to whoever looks at the one it belongs to.
import AppKit
import ApplicationServices

private let associated: (@convention(c) (Int32, CGWindowID) -> Unmanaged<CFArray>?)? = skyLight("SLSCopyAssociatedWindows")
private let connection: (@convention(c) () -> Int32)? = skyLight("SLSMainConnectionID")

/// One of them. The system may draw a window of an application by another one of its own, larger by a clear edge: that one is
/// in the picture, and what is done goes to the first.
struct Hung: Equatable {
  let drawn: CGWindowID
  let number: CGWindowID
  let frame: CGRect
}

/// Whose window each is, asked of its application once.
final class OverWindows: @unchecked Sendable {
  /// `alone`: a window in its own right, as another paper is. `edge`: how much of what is drawn is clear all around it.
  private enum Place { case over(CGWindowID, of: CGWindowID, edge: NSEdgeInsets), alone }
  private let lock = NSLock()
  private struct Told { var place: Place?; var tries = 0 }
  /// By the application, for what is there of one says nothing of another.
  private var known: [pid_t: [CGWindowID: Told]] = [:]

  /// The menu at a place of the screen, and which of its items is there.
  static func menu(_ place: CGPoint, _ app: AXUIElement) throws -> (menu: AXUIElement, item: AXUIElement?)? {
    var raw: AXUIElement?
    guard AXUIElementCopyElementAtPosition(app, Float(place.x), Float(place.y), &raw) == .success, var here = raw else { return nil }
    var item: AXUIElement?
    for _ in 0..<4 {
      let role = try text(here, kAXRoleAttribute)
      if role == kAXMenuRole as String { return (here, item) }
      if role == kAXMenuItemRole as String { item = here }
      guard let above = try attribute(here, kAXParentAttribute) else { return nil }
      here = above as! AXUIElement
    }
    return nil
  }

  /// The window itself and what is open over it, the one in front first.
  func all(of number: CGWindowID, _ pid: pid_t) -> [Hung] {
    let shown = shownBy(pid)
    let there = Set(shown.map(\.one.id))
    lock.withLock { known[pid] = there.isEmpty ? nil : known[pid]?.filter { there.contains($0.key) } }
    let hung = Set(connection.flatMap { associated?($0(), number)?.takeRetainedValue() as? [CGWindowID] } ?? [])
    return shown.compactMap { one, layer in
      if one.id == number || hung.contains(one.id) { return Hung(drawn: one.id, number: one.id, frame: one.frame) }
      guard case .over(let own, let under, let edge) = place(of: one, layer), under == number else { return nil }
      let (x, y) = (one.frame.minX + edge.left, one.frame.minY + edge.top)
      let size = CGSize(width: one.frame.width - edge.left - edge.right, height: one.frame.height - edge.top - edge.bottom)
      return Hung(drawn: one.id, number: own, frame: CGRect(origin: CGPoint(x: x, y: y), size: size))
    }
  }

  private func shownBy(_ pid: pid_t) -> [(one: Shown, layer: Int)] {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return all.compactMap { one in
      guard one[kCGWindowOwnerPID as String] as? pid_t == pid, let id = one[kCGWindowNumber as String] as? CGWindowID,
        one[kCGWindowAlpha as String] as? Double ?? 1 > 0, let box = one[kCGWindowBounds as String] as? NSDictionary,
        let frame = CGRect(dictionaryRepresentation: box), frame.width > 1, frame.height > 1
      else { return nil }
      return (Shown(id: id, pid: pid, frame: frame), one[kCGWindowLayer as String] as? Int ?? 0)
    }
  }
  private func place(of one: Shown, _ layer: Int) -> Place {
    if let place = lock.withLock({ known[one.pid]?[one.id]?.place }) { return place }
    let place = asked(one, layer)
    return lock.withLock {
      var told = known[one.pid]?[one.id] ?? Told()
      told.tries += 1
      // One that is only just coming may not be told of yet.
      told.place = place ?? (told.tries > 20 ? .alone : nil)
      known[one.pid, default: [:]][one.id] = told
      return place ?? .alone
    }
  }
  private func asked(_ shown: Shown, _ layer: Int) -> Place? {
    let (id, app) = (shown.id, AXUIElementCreateApplication(shown.pid))
    AXUIElementSetMessagingTimeout(app, 0.2)
    func one(_ name: String) -> CGWindowID? {
      (try? attribute(app, name)).flatMap { $0 }.flatMap { numberOf($0 as! AXUIElement) }
    }
    let told = (try? attribute(app, kAXWindowsAttribute)) as? [AXUIElement] ?? []
    func asks(_ window: AXUIElement) -> Bool { (try? attribute(window, kAXModalAttribute)) as? Bool == true }
    // One that asks something asks it of the window that was at work, and no other takes anything until it is answered.
    func under(_ asking: CGWindowID) -> CGWindowID? {
      one(kAXMainWindowAttribute).flatMap { $0 == asking ? nil : $0 } ?? told.lazy.filter { !asks($0) }.compactMap(numberOf).first { $0 != asking }
    }
    func edge(_ box: CGRect) -> NSEdgeInsets {
      NSEdgeInsets(
        top: max(0, box.minY - shown.frame.minY), left: max(0, box.minX - shown.frame.minX),
        bottom: max(0, shown.frame.maxY - box.maxY), right: max(0, shown.frame.maxX - box.maxX))
    }
    if let own = told.first(where: { numberOf($0) == id }) {
      return asks(own) ? under(id).map { .over(id, of: $0, edge: NSEdgeInsetsZero) } : .alone
    }
    if let box = told.first(where: { window in asks(window) && ((try? Box(window)?.frame).flatMap { $0 }.map(shown.frame.contains) ?? false) }),
      let own = numberOf(box), let frame = try? Box(box)?.frame
    {
      return under(own).map { .over(own, of: $0, edge: edge(frame)) }
    }
    guard layer > 0 else { return nil }
    // What is no menu, such as a list under a field, is as large as its window.
    if let menu = (try? Self.menu(CGPoint(x: shown.frame.midX, y: shown.frame.midY), app)).flatMap({ $0 }), let box = try? Box(menu.menu)?.frame {
      return (one(kAXFocusedWindowAttribute) ?? one(kAXMainWindowAttribute)).map { .over(id, of: $0, edge: edge(box)) }
    }
    return (one(kAXFocusedWindowAttribute) ?? one(kAXMainWindowAttribute)).map { .over(id, of: $0, edge: NSEdgeInsetsZero) }
  }
}
