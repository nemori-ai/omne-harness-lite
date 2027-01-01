// What there is one of on this machine, whoever uses it. One menu can be open at a time: whoever opens one closes that of
// anybody else, in whatever application. One thing can be dragged at a time: what is carried lies in one place for all, and
// the pointer of the person may be carrying something just now. An agent has either only while nobody else does.
import AppKit
import Carbon

/// While the displays change the system finds other places for what is open: a menu comes to be on the desktop of the person,
/// and stays there.
enum DisplaysChange {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var until = 0.0
  static var isOn: Bool { lock.withLock { ProcessInfo.processInfo.systemUptime < until } }
  /// Told before anything is moved, and once more for each display after it was. Of the main thread.
  @MainActor static func follow() {
    CGDisplayRegisterReconfigurationCallback({ _, what, _ in
      let still = what.contains(.beginConfigurationFlag) ? 5.0 : 1.0
      DisplaysChange.lock.withLock { DisplaysChange.until = ProcessInfo.processInfo.systemUptime + still }
    }, nil)
  }
}

final class Turn: @unchecked Sendable {
  /// A page that is pressed while another application has a menu open hears no pointer any more, so a press waits as well.
  static let menu = Turn { pid in isUp(.popUpMenuWindow) { $0 != pid } || isPressed(within: answer) }
  /// Where the person writes a password the system lets nobody hear the keys: what takes the keyboard would have them, and no
  /// guard could bring them back.
  private static var isDeaf: Bool { IsSecureEventInputEnabled() }
  private static var isNoTime: Bool { isDeaf || DisplaysChange.isOn }
  /// Does what has the keyboard, and has it shut the moment the system lets nobody hear the keys any more, or the displays change.
  static func whileHeard(orElse shuts: @escaping @Sendable () -> Void, _ work: (_ isHeard: () -> Bool) throws -> Void) throws {
    let (lock, ended) = (NSLock(), DispatchSemaphore(value: 0))
    nonisolated(unsafe) var (isOver, isHeard) = (false, true)
    Thread.detachNewThread {
      while lock.withLock({ !isOver && isHeard }) {
        if isNoTime {
          lock.withLock { isHeard = false }
          shuts()
        }
        usleep(4_000)
      }
      ended.signal()
    }
    defer {
      lock.withLock { isOver = true }
      ended.wait()
    }
    let stillHeard = { lock.withLock { isHeard } }
    do { try work(stillHeard) } catch { throw stillHeard() ? error : Unable.oneAtATime }
  }
  static let drag = Turn { pid in isUp(.draggingWindow) { $0 != pid } || isPressed(within: 0) || isWriting() }
  /// What an application let go of is put down only a while after: until then the system has a window up for it.
  static func isCarrying(_ pid: pid_t) -> Bool { isUp(.draggingWindow) { $0 == pid } }
  /// Whether it is known to carry for an agent at all: some systems ask for the button of the person's mouse, find it up, and
  /// end it half a second after it began.
  static var carriesForUs: Bool {
    get { lateLock.withLock { lasts } }
    set { lateLock.withLock { lasts = newValue } }
  }
  nonisolated(unsafe) private static var lasts = false
  /// The last thing let go of in each application before it was lifted.
  nonisolated(unsafe) private static var late: [pid_t: NSObject] = [:]
  private static let lateLock = NSLock()
  /// What is lifted so long after it was let go of is given up, for nobody puts it down any more. No turn is waited for: those
  /// who have one wait for this to be over.
  static func givesUp(_ pid: pid_t, liftedWithin seconds: Double, _ escape: @escaping @Sendable (_ down: Bool) -> Void) {
    nonisolated(unsafe) let mine = NSObject()
    let isLast = { @Sendable in lateLock.withLock { late[pid] === mine } }
    lateLock.withLock { late[pid] = mine }
    let end = ProcessInfo.processInfo.systemUptime + seconds
    Thread.detachNewThread {
      while isLast(), ProcessInfo.processInfo.systemUptime < end {
        usleep(100_000)
        // The person may drag there themselves.
        guard isCarrying(pid), !isPressed(within: 0), isLast() else { continue }
        for down in [true, false] { escape(down) }
      }
      lateLock.withLock { if late[pid] === mine { late[pid] = nil } }
    }
  }
  /// From here on what the application carries is what is pressed now.
  static func lifts(_ pid: pid_t) { lateLock.withLock { late[pid] = nil } }
  /// A press takes the application of the person a moment to answer with a menu.
  private static let answer = 0.35

  private static func isUp(_ level: CGWindowLevelKey, _ whose: (pid_t) -> Bool) -> Bool {
    let layer = Int(CGWindowLevelForKey(level))
    return (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []).contains {
      guard $0[kCGWindowLayer as String] as? Int == layer, let pid = $0[kCGWindowOwnerPID as String] as? pid_t else { return false }
      return whose(pid) && !isMethod(pid)
    }
  }
  /// The characters that an input method offers lie where menus do, and are none.
  private static func isMethod(_ pid: pid_t) -> Bool {
    program(of: pid)?.contains("/Input Methods/") ?? false
  }
  /// Whether the person writes now, where they may choose characters by an input method. The system hands the keyboard to
  /// whatever is dragged from, with no way round it: a word that is being chosen meanwhile comes to nothing, and so does going
  /// over to that method. Told by the half second, which does for this.
  private static func isWriting() -> Bool {
    Layout.now.mayGoByMethod && CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .keyDown) < 2.5
  }
  private static func isPressed(within seconds: Double) -> Bool {
    Presses.now.since([.leftMouseDown, .rightMouseDown, .otherMouseDown]) < seconds
      || CGEventSource.buttonState(.hidSystemState, button: .left) || CGEventSource.buttonState(.hidSystemState, button: .right)
  }

  private let one = DispatchSemaphore(value: 1)
  /// Whether anybody but an application has it. Whether something is pressed is looked for last, for the windows may take a
  /// while to be told.
  private let isTaken: (pid_t) -> Bool
  private init(_ isTaken: @escaping (pid_t) -> Bool) { self.isTaken = isTaken }

  /// Does it while no agent has either: one that is hidden with its menu open has it open still, and nobody sees that it does.
  static func none(within seconds: Double, _ work: () -> Void) {
    let held = [drag, menu].filter { $0.one.wait(timeout: .now() + seconds) == .success }
    defer { for turn in held { turn.one.signal() } }
    work()
  }

  /// Does what takes it once nobody else has it; `go` is asked all the while whether it is still wanted.
  /// `keepsKeys`: it takes the keyboard for a while.
  func take(_ pid: pid_t, within seconds: Double = 5, keepsKeys: Bool = true, _ go: () throws -> Void, _ work: (_ isFree: () -> Bool) throws -> Void) throws {
    let until = ProcessInfo.processInfo.systemUptime + seconds
    while one.wait(timeout: .now() + .milliseconds(50)) != .success {
      try go()
      if ProcessInfo.processInfo.systemUptime > until { throw Unable.oneAtATime }
    }
    defer { one.signal() }
    let isFree = { [self] in !(keepsKeys && Self.isNoTime) && !isTaken(pid) }
    while !isFree() {
      try go()
      if ProcessInfo.processInfo.systemUptime > until { throw Unable.oneAtATime }
      usleep(50_000)
    }
    try work(isFree)
  }
}
