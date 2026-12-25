// What there is one of on this machine, whoever uses it. One menu can be open at a time: whoever opens one closes that of
// anybody else, in whatever application. One thing can be dragged at a time: what is carried lies in one place for all, and
// the pointer of the person may be carrying something just now. An agent has either only while nobody else does.
import AppKit

final class Turn: @unchecked Sendable {
  static let menu = Turn { pid in isUp(.popUpMenuWindow) { $0 != pid } || isPressed(within: answer) }
  static let drag = Turn { pid in isUp(.draggingWindow) { $0 != pid } || isPressed(within: 0) }
  /// What an application let go of is put down only a while after: until then the system has a window up for it.
  static func isCarrying(_ pid: pid_t) -> Bool { isUp(.draggingWindow) { $0 == pid } }
  /// A press takes the application of the person a moment to answer with a menu.
  private static let answer = 0.35

  private static func isUp(_ level: CGWindowLevelKey, _ whose: (pid_t) -> Bool) -> Bool {
    let layer = Int(CGWindowLevelForKey(level))
    return (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []).contains {
      $0[kCGWindowLayer as String] as? Int == layer && ($0[kCGWindowOwnerPID as String] as? pid_t).map(whose) == true
    }
  }
  private static func isPressed(within seconds: Double) -> Bool {
    let kinds: [CGEventType] = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
    return kinds.contains { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) < seconds }
      || CGEventSource.buttonState(.hidSystemState, button: .left) || CGEventSource.buttonState(.hidSystemState, button: .right)
  }

  private let one = DispatchSemaphore(value: 1)
  /// Whether anybody but an application has it. Whether something is pressed is looked for last, for the windows may take a
  /// while to be told.
  private let isTaken: (pid_t) -> Bool
  private init(_ isTaken: @escaping (pid_t) -> Bool) { self.isTaken = isTaken }

  /// Does what takes it once nobody else has it; `go` is asked all the while whether it is still wanted.
  func take(_ pid: pid_t, within seconds: Double = 5, _ go: () throws -> Void, _ work: (_ isFree: () -> Bool) throws -> Void) throws {
    let until = ProcessInfo.processInfo.systemUptime + seconds
    while one.wait(timeout: .now() + .milliseconds(50)) != .success {
      try go()
      if ProcessInfo.processInfo.systemUptime > until { throw Unable.oneAtATime }
    }
    defer { one.signal() }
    let isFree = { [self] in !isTaken(pid) }
    while !isFree() {
      try go()
      if ProcessInfo.processInfo.systemUptime > until { throw Unable.oneAtATime }
      usleep(50_000)
    }
    try work(isFree)
  }
}
