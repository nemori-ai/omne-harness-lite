// When the person last pressed a button of their mouse or a key that is held with others, told as it happens. What the system
// says when asked for that may be half a second old, and by then an application has long come forward for a press.
import AppKit

final class Presses: @unchecked Sendable {
  static let now = Presses()
  private static let kinds: [CGEventType] = [.leftMouseDown, .leftMouseUp, .rightMouseDown, .otherMouseDown, .flagsChanged]
  private let lock = NSLock()
  private var last: [CGEventType: Double] = [:]
  private var tap: CFMachPort?

  /// Only listens: nothing of the person waits for it, and no letter is told to it. Not before the system lets this program do so.
  func listens() {
    guard lock.withLock({ tap == nil }) else { return }
    let mask = Self.kinds.reduce(CGEventMask(0)) { $0 | 1 << CGEventMask($1.rawValue) }
    let told: CGEventTapCallBack = { _, kind, event, _ in
      Presses.now.hears(kind, event)
      return Unmanaged.passUnretained(event)
    }
    guard let made = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: mask, callback: told, userInfo: nil)
    else { return }
    lock.withLock { tap = made }
    let thread = Thread {
      CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(nil, made, 0), .commonModes)
      CFRunLoopRun()
    }
    thread.qualityOfService = .userInteractive
    thread.start()
  }
  private func hears(_ kind: CGEventType, _ event: CGEvent) {
    if kind == .tapDisabledByTimeout || kind == .tapDisabledByUserInput {
      if let tap = lock.withLock({ tap }) { CGEvent.tapEnable(tap: tap, enable: true) }
      return
    }
    // What other programs send as their own is no press of the person.
    guard event.getIntegerValueField(.eventSourceStateID) == Int64(CGEventSourceStateID.hidSystemState.rawValue) else { return }
    lock.withLock { last[kind] = ProcessInfo.processInfo.systemUptime }
  }
  func since(_ kinds: [CGEventType]) -> Double {
    let (now, told) = (ProcessInfo.processInfo.systemUptime, lock.withLock { last })
    return kinds.map { min(now - (told[$0] ?? -.infinity), CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0)) }.min() ?? .infinity
  }
}
