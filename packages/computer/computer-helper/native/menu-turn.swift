// One menu can be open on this machine at a time: whoever opens one closes that of anybody else, in whatever application. So
// an agent opens none while the person has one, nor while another agent does.
import AppKit

enum MenuTurn {
  private static let one = DispatchSemaphore(value: 1)
  private static let layer = Int(CGWindowLevelForKey(.popUpMenuWindow))
  /// A press takes the application of the person a moment to answer with a menu.
  private static let answer = 0.35

  private static func isOpen(but pid: pid_t) -> Bool {
    (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []).contains {
      $0[kCGWindowLayer as String] as? Int == layer && $0[kCGWindowOwnerPID as String] as? pid_t != pid
    }
  }
  private static func mayBeOpening() -> Bool {
    let kinds: [CGEventType] = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
    return kinds.contains { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) < answer }
      || CGEventSource.buttonState(.hidSystemState, button: .left) || CGEventSource.buttonState(.hidSystemState, button: .right)
  }

  /// Does what opens one once nobody else has one; `go` is asked all the while whether it is still wanted.
  static func take(_ pid: pid_t, within seconds: Double = 5, _ go: () throws -> Void, _ work: (_ isFree: () -> Bool) throws -> Void) throws {
    let until = ProcessInfo.processInfo.systemUptime + seconds
    while one.wait(timeout: .now() + .milliseconds(50)) != .success {
      try go()
      if ProcessInfo.processInfo.systemUptime > until { throw Unable.menuElsewhere }
    }
    defer { one.signal() }
    // The press is looked for last, for the windows may take a while to be told.
    let isFree = { !isOpen(but: pid) && !mayBeOpening() }
    while !isFree() {
      try go()
      if ProcessInfo.processInfo.systemUptime > until { throw Unable.menuElsewhere }
      usleep(50_000)
    }
    try work(isFree)
  }
}
