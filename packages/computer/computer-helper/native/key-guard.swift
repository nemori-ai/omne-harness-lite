// Stands at the applications on the screen of the agents: one of them may come to the front for some milliseconds, or open a
// menu, and what the person types would go to it. That is kept from it, and brought to where the person is. Nothing is
// listened to on the way of their own keys.
import AppKit

final class KeyGuard: @unchecked Sendable {
  private let lock = NSLock()
  private var taps: [pid_t: CFMachPort] = [:]
  private var loop: CFRunLoop?
  private let ready = DispatchSemaphore(value: 0)
  /// Where the person is now.
  private let person: () -> pid_t

  init(_ person: @escaping () -> pid_t) {
    self.person = person
    let thread = Thread { [self] in
      loop = CFRunLoopGetCurrent()
      // A loop without anything in it ends.
      CFRunLoopAddSource(loop, CFRunLoopSourceCreate(nil, 0, &Self.idle), .commonModes)
      ready.signal()
      CFRunLoopRun()
    }
    thread.qualityOfService = .userInteractive
    thread.start()
    ready.wait()
  }
  nonisolated(unsafe) private static var idle = CFRunLoopSourceContext()

  func stands(at pid: pid_t) {
    guard lock.withLock({ taps[pid] == nil }) else { return }
    let kinds: [CGEventType] = [.keyDown, .keyUp, .flagsChanged]
    let tap = CGEvent.tapCreateForPid(
      pid: pid, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: kinds.reduce(0) { $0 | 1 << $1.rawValue },
      callback: { _, kind, event, own in Unmanaged<KeyGuard>.fromOpaque(own!).takeUnretainedValue().hears(kind, event) },
      userInfo: Unmanaged.passUnretained(self).toOpaque())
    guard let tap else { return }
    lock.withLock { taps[pid] = tap }
    CFRunLoopAddSource(loop, CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
  }
  var stood: Set<pid_t> { lock.withLock { Set(taps.keys) } }
  func leaves(_ pid: pid_t) {
    if let tap = lock.withLock({ taps.removeValue(forKey: pid) }) { CFMachPortInvalidate(tap) }
  }

  private func hears(_ kind: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
    guard kind != .tapDisabledByTimeout, kind != .tapDisabledByUserInput else {
      for tap in lock.withLock({ Array(taps.values) }) { CGEvent.tapEnable(tap: tap, enable: true) }
      return nil
    }
    // What the helper sends comes from hands of its own; what comes from the keyboard itself is the person's.
    let isTheirs = event.getIntegerValueField(.eventSourceStateID) == Int64(CGEventSourceStateID.hidSystemState.rawValue)
    let (target, home) = (pid_t(event.getIntegerValueField(.eventTargetUnixProcessID)), person())
    guard isTheirs, home != 0, home != target, lock.withLock({ taps[home] == nil }), let copy = event.copy() else {
      return Unmanaged.passUnretained(event)
    }
    Aim.passes(copy, to: home)
    return nil
  }
}
