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

private let answersFor: (@convention(c) (pid_t) -> pid_t)? = skyLight("responsibility_get_pid_responsible_for_pid")
/// One such program is begun for each application that asks.
private func draws(_ pid: pid_t, for app: pid_t) -> Bool {
  guard let answersFor, pid != app, drawsPanels(pid) else { return false }
  return answersFor(pid) == answersFor(app)
}
/// What that program draws for an application lies just where the panel does, and is never on the screen itself. The parts of the
/// panel say in which window they are only on some systems.
private func drawn(for pid: pid_t, at place: CGRect) -> (pid_t, CGWindowID, CGRect)? {
  for one in CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [[String: Any]] ?? [] {
    guard let owner = one[kCGWindowOwnerPID as String] as? pid_t, let id = one[kCGWindowNumber as String] as? CGWindowID,
      let box = one[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: box),
      bounds.insetBy(dx: -1, dy: -1).contains(place), place.insetBy(dx: -1, dy: -1).contains(bounds),
      draws(owner, for: pid)
    else { continue }
    return (owner, id, bounds)
  }
  return nil
}

/// Those programs there are now. Asked over and over, so each that is something else is looked at once.
struct PanelDrawers {
  private var (known, others) = (Set<pid_t>(), Set<pid_t>())

  mutating func all(for apps: [pid_t]) -> [(pid: pid_t, app: pid_t)] {
    var pids = [pid_t](repeating: 0, count: 8192)
    let count = proc_listallpids(&pids, Int32(MemoryLayout<pid_t>.size * pids.count))
    let now = Set(pids.prefix(max(0, Int(count))))
    (known, others) = (known.intersection(now), others.intersection(now))
    for pid in now.subtracting(known).subtracting(others) {
      if drawsPanels(pid) { known.insert(pid); continue }
      // The system begins each as a program of another name, which then becomes the one it was begun for.
      if let place = program(of: pid), !["/sbin/launchd", "/usr/libexec/xpcproxy"].contains(place) || pid == 1 { others.insert(pid) }
    }
    return known.flatMap { pid in apps.filter { draws(pid, for: $0) }.map { (pid, $0) } }
  }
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
    if isInPanel {
      // Told to the application its keys would come to nothing, and those of the person might go there.
      for _ in 0..<50 {
        if let now = try Box(top)?.frame, let (pid, window, bounds) = drawn(for: run.pid, at: now) {
          return Front(pid: pid, window: window, bounds: bounds, key: key)
        }
        usleep(20_000)
      }
      throw Unable.notTheKeyWindow
    }
    return key == number ? nil : Front(pid: run.pid, window: key, bounds: box, key: key)
  }
  private func isPanel(_ one: AXUIElement) throws -> Bool { ["open-panel", "save-panel"].contains(try text(one, kAXIdentifierAttribute)) }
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
