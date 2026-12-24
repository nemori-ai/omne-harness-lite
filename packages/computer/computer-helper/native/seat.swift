// Watches what the person has while a step is done and for a moment after: the front, the keyboard and the order of the
// windows. What a step took is given back at once, and said, so that this way of acting is not used here again.
import AppKit
import ApplicationServices

struct Shown {
  let id: CGWindowID
  let pid: pid_t
}
/// From the front to the back; what has a layer of its own, such as the bar of menus, is not among them.
func inOrder() -> [Shown] {
  let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  return (CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] ?? []).compactMap { one in
    guard one[kCGWindowLayer as String] as? Int == 0, let id = one[kCGWindowNumber as String] as? CGWindowID,
      let pid = one[kCGWindowOwnerPID as String] as? pid_t
    else { return nil }
    return Shown(id: id, pid: pid)
  }
}
private func keyboardOwner(_ system: AXUIElement) -> pid_t? {
  var raw: CFTypeRef?
  guard AXUIElementCopyAttributeValue(system, kAXFocusedApplicationAttribute as CFString, &raw) == .success, let raw else {
    return nil
  }
  var pid: pid_t = 0
  return AXUIElementGetPid(raw as! AXUIElement, &pid) == .success ? pid : nil
}
/// Whether the person may have done it: a click, or a key held as when going from one application to the next.
func personMayHave() -> Bool {
  [.leftMouseDown, .leftMouseUp, .rightMouseDown, .flagsChanged].contains { (kind: CGEventType) in
    CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: kind) < 0.7
  }
}

final class SeatWatch: @unchecked Sendable {
  private struct Step {
    let batch: String
    let number: Int
    let target: pid_t
    let front: pid_t
    let keyboard: pid_t?
    /// The windows of the target that lay behind the first one of the person.
    let above: Set<CGWindowID>
    var until: Double?
  }
  private let lock = NSCondition()
  private var step: Step?
  private let tell: ([String: Any]) -> Void
  private var clicked = -Double.infinity
  private let system = AXUIElementCreateSystemWide()

  init(_ tell: @escaping ([String: Any]) -> Void) {
    self.tell = tell
    AXUIElementSetMessagingTimeout(system, 0.2)
    let thread = Thread { [self] in while true { watch() } }
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  func begins(_ batch: String, _ number: Int, on target: pid_t) {
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
    guard front != target, front != 0 else { return }
    let above = Self.above(inOrder(), of: front, target)
    let now = Step(batch: batch, number: number, target: target, front: front, keyboard: keyboardOwner(system), above: above)
    lock.withLock {
      step = now
      lock.signal()
    }
  }
  /// For a test to say what no program can do: that the person clicked just now.
  func personClicked() { lock.withLock { clicked = ProcessInfo.processInfo.systemUptime } }

  /// An application may take its time to come forward.
  func ends(_ batch: String, _ number: Int) {
    let until = ProcessInfo.processInfo.systemUptime + 0.4
    lock.withLock { if step?.batch == batch, step?.number == number { step?.until = until } }
  }

  static func above(_ all: [Shown], of front: pid_t, _ target: pid_t) -> Set<CGWindowID> {
    guard let first = all.firstIndex(where: { $0.pid == front }) else { return Set(all.filter { $0.pid == target }.map(\.id)) }
    return Set(all[..<first].filter { $0.pid == target }.map(\.id))
  }

  private func watch() {
    let now: Step = lock.withLock {
      while step == nil { lock.wait() }
      return step!
    }
    if let until = now.until, ProcessInfo.processInfo.systemUptime > until {
      return over(now)
    }
    guard let what = taken(from: now) else {
      usleep(6_000)
      return
    }
    // Once is enough to know; the rest of this step would only say it again.
    over(now)
    let clicked = lock.withLock { self.clicked }
    guard !personMayHave(), ProcessInfo.processInfo.systemUptime - clicked > 1.5 else { return }
    tell(["event": "touched", "batch": now.batch, "number": now.number, "what": what])
    guard what != "order" else { return }
    NSRunningApplication(processIdentifier: now.front)?.activate(options: [])
  }
  private func over(_ one: Step) {
    lock.withLock { if step?.batch == one.batch, step?.number == one.number { step = nil } }
  }
  private func taken(from step: Step) -> String? {
    if NSWorkspace.shared.frontmostApplication?.processIdentifier == step.target { return "front" }
    if step.keyboard != step.target, keyboardOwner(system) == step.target { return "keyboard" }
    return Self.above(inOrder(), of: step.front, step.target).isSubset(of: step.above) ? nil : "order"
  }
}
