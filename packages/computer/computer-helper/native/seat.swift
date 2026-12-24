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

/// Whether a window of `target` went over one of another application between two looks, or came up new over those of the
/// application the person is at. A new one behind those is where the system puts the windows of whoever is not in front.
func rose(_ target: pid_t, over front: pid_t, from was: [Shown], to now: [Shown]) -> Bool {
  let before = Dictionary(was.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
  let persons = now.firstIndex { $0.pid == front } ?? 0
  return now.enumerated().contains { at, one in
    guard one.pid == target else { return false }
    guard let old = before[one.id] else { return at < persons }
    return now[(at + 1)...].contains { other in other.pid != target && (before[other.id].map { $0 < old } ?? false) }
  }
}
/// Puts the window the person has back over the others.
func raises(_ front: pid_t) {
  DispatchQueue.global(qos: .userInteractive).async {
    let app = AXUIElementCreateApplication(front)
    AXUIElementSetMessagingTimeout(app, 0.2)
    var raw: CFTypeRef?
    guard AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &raw) == .success, let raw else { return }
    let window = raw as! AXUIElement
    AXUIElementSetMessagingTimeout(window, 0.2)
    AXUIElementPerformAction(window, kAXRaiseAction as CFString)
  }
}

final class SeatWatch: @unchecked Sendable {
  private struct Cause: Equatable {
    let batch: String
    let number: Int
  }
  /// One application that is acted in; several are at the same time.
  private struct Watched {
    let hadKeyboard: Bool
    var front: pid_t
    var order: [Shown]
    /// The last step that sent something, and one that began since and sent nothing yet: a thing comes after its cause.
    var cause: Cause
    var next: Cause?
    var told: Cause?
    var until: Double?
    var givesBackFrom = 0.0
  }
  private let lock = NSCondition()
  private var all: [pid_t: Watched] = [:]
  private let tell: ([String: Any]) -> Void
  private var clicked = -Double.infinity
  private let system = AXUIElementCreateSystemWide()

  init(_ tell: @escaping ([String: Any]) -> Void) {
    self.tell = tell
    AXUIElementSetMessagingTimeout(system, 0.2)
    let thread = Thread { [self] in while true { autoreleasepool { watch() } } }
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  func begins(_ batch: String, _ number: Int, on target: pid_t) {
    let cause = Cause(batch: batch, number: number)
    let known = lock.withLock {
      all[target]?.next = cause
      all[target]?.until = nil
      return all[target] != nil
    }
    let front = frontPid()
    guard !known, front != target, front != 0 else { return }
    let now = Watched(hadKeyboard: keyboardOwner(system) == target, front: front, order: inOrder(), cause: cause)
    lock.withLock {
      all[target] = now
      lock.signal()
    }
  }
  /// The step under way there is about to send something.
  func acts(on target: pid_t) {
    lock.withLock {
      guard let next = all[target]?.next else { return }
      all[target]?.cause = next
      all[target]?.next = nil
    }
  }
  /// For a test to say what no program can do: that the person clicked just now.
  func personClicked() { lock.withLock { clicked = ProcessInfo.processInfo.systemUptime } }

  /// An application may take its time to come forward, and one that did once may do so again.
  func ends(on target: pid_t) {
    let now = ProcessInfo.processInfo.systemUptime
    lock.withLock {
      let wasTold = all[target]?.told != nil
      all[target]?.until = now + (wasTold ? 1.5 : 0.4)
    }
  }

  private func watch() {
    let watched = lock.withLock {
      while all.isEmpty { lock.wait() }
      return all
    }
    let front = frontPid()
    let (keyboard, order) = (keyboardOwner(system), inOrder())
    for (target, one) in watched {
      if let until = one.until, ProcessInfo.processInfo.systemUptime > until {
        lock.withLock { if all[target]?.until == until { all[target] = nil } }
      } else if front == target {
        touched(target, "front", order)
      } else if keyboard == target, !one.hadKeyboard {
        touched(target, "keyboard", order)
      } else {
        // The person may go from one application to another meanwhile: it is given back to the one they went to.
        if front != 0 { lock.withLock { all[target]?.front = front } }
        if rose(target, over: front, from: one.order, to: order) { touched(target, "order", order) }
      }
      lock.withLock { all[target]?.order = order }
    }
    usleep(6_000)
  }
  private func touched(_ target: pid_t, _ what: String, _ order: [Shown]) {
    let now = ProcessInfo.processInfo.systemUptime
    let (one, clicked) = lock.withLock { (all[target], self.clicked) }
    guard let one else { return }
    if personMayHave() || now - clicked < 1.5 {
      // They went there themselves: it is theirs now.
      if what != "order" { lock.withLock { all[target] = nil } }
      return
    }
    guard now >= one.givesBackFrom else { return }
    lock.withLock {
      all[target]?.told = one.cause
      all[target]?.givesBackFrom = now + 0.05
      if one.until != nil { all[target]?.until = now + 1.5 }
    }
    if one.told != one.cause {
      tell(["event": "touched", "batch": one.cause.batch, "number": one.cause.number, "what": what])
    }
    if what == "order" { raises(one.front) } else { NSRunningApplication(processIdentifier: one.front)?.activate(options: []) }
  }
}
