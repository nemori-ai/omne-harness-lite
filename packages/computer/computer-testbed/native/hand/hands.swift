// Tells the real keyboard and pointer from everything this testbed sends, which carries a mark. Once a real hand is seen
// nothing more is sent. What was touched is never written down, only that something was.
import AppKit

final class Hands: @unchecked Sendable {
  static let shared = Hands()
  private static let mark: Int64 = 0x0e4e_7e57
  private let lock = NSLock()
  private var reason: String?
  private var real = false
  private var hears = false
  private var seen: () -> Void = {}
  private var tap: CFMachPort?

  var stopped: String? { lock.withLock { reason } }
  var touched: Bool { lock.withLock { real } }
  func touch() {
    lock.withLock { real = true }
    stop("a real hand")
  }
  /// Answers whether this was the first reason to stop.
  @discardableResult func stop(_ why: String) -> Bool {
    lock.withLock {
      defer { reason = reason ?? why }
      return reason == nil
    }
  }
  static func signed(_ event: CGEvent) -> CGEvent {
    event.setIntegerValueField(.eventSourceUserData, value: mark)
    return event
  }

  static func sinceLastInput() -> Double {
    CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!)
  }
  /// Sends word that the modifiers are as they are, which changes nothing anywhere, and answers whether it was heard here.
  func hearsItself() -> Bool {
    for at in 0..<200 {
      if at % 50 == 0, let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true) {
        event.type = .flagsChanged
        event.flags = CGEventSource.flagsState(.combinedSessionState)
        Hands.signed(event).post(tap: .cghidEventTap)
      }
      usleep(5_000)
      if lock.withLock({ hears }) { return true }
    }
    return false
  }

  func watch(_ seen: @escaping () -> Void) -> Bool {
    self.seen = seen
    let kinds: [CGEventType] = [
      .keyDown, .flagsChanged, .mouseMoved, .leftMouseDown, .rightMouseDown, .otherMouseDown, .leftMouseDragged,
      .rightMouseDragged, .otherMouseDragged, .scrollWheel,
    ]
    let mask = kinds.reduce(CGEventMask(0)) { $0 | 1 << CGEventMask($1.rawValue) }
    // Listening alone asks for one more permission than changing events does; nothing is ever changed here.
    let how: CGEventTapOptions = CGPreflightListenEventAccess() ? .listenOnly : .defaultTap
    for place in [CGEventTapLocation.cghidEventTap, .cgSessionEventTap] where tap == nil {
      tap = CGEvent.tapCreate(
        tap: place, place: .headInsertEventTap, options: how, eventsOfInterest: mask,
        callback: { _, type, event, _ in
          Hands.shared.heard(type, event)
          return Unmanaged.passUnretained(event)
        }, userInfo: nil)
    }
    guard let tap else { return false }
    Thread.detachNewThread {
      CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
      CFRunLoopRun()
    }
    return true
  }
  private func heard(_ type: CGEventType, _ event: CGEvent) {
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
    } else if event.getIntegerValueField(.eventSourceUserData) == Hands.mark || sentHere(event) {
      let isFirst = lock.withLock {
        defer { hears = true }
        return !hears
      }
      if isFirst { log.write("hears") }
    } else {
      seen()
    }
  }
  private func sentHere(_ event: CGEvent) -> Bool {
    let sender = pid_t(event.getIntegerValueField(.eventSourceUnixProcessID))
    guard sender != 0, let mine = Bundle.main.bundleIdentifier else { return false }
    return NSRunningApplication(processIdentifier: sender)?.bundleIdentifier == mine
  }
}

/// Every program of the hand ends where it is safe to: no key and no button is left down.
func endsWhenTold(_ how: @escaping () -> Void) {
  for (number, why) in [(SIGTERM, "told to end"), (SIGUSR1, "told to stop")] {
    signal(number, SIG_IGN)
    let told = DispatchSource.makeSignalSource(signal: number, queue: .global(qos: .userInteractive))
    told.setEventHandler {
      if Hands.shared.stop(why) { log.write("heard-stop", ["why": why]) }
      how()
    }
    told.resume()
    kept.append(told)
  }
}
private nonisolated(unsafe) var kept: [DispatchSourceSignal] = []
