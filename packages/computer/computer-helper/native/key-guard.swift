// Stands at the applications on the screen of the agents: one of them may come to the front for some milliseconds, or open a
// menu, and what the person types would go to it. That is kept from it, and brought to where the person is. Nothing is
// listened to on the way of their own keys, but while some of them are still kept here: what is pressed next waits for those.
import AppKit

final class KeyGuard: @unchecked Sendable {
  private let lock = NSLock()
  private var taps: [pid_t: CFMachPort] = [:]
  /// Whose panels each of those draws that draw some: whoever is at that application writes there.
  private var drawing: [pid_t: pid_t] = [:]
  /// Those whose windows the person has before them: it stands there only while something is dragged.
  private var brief: Set<pid_t> = []
  private var loop: CFRunLoop?
  private let ready = DispatchSemaphore(value: 0)
  /// Kept until the person is in front again, where an input method is to hear them: it hears none that an application gets
  /// while it is not. Any other key goes on at once, and none that was pressed later comes before it.
  private var kept: [(event: CGEvent, home: pid_t, since: Double)] = []
  private var waiting = 0
  /// Stands where the person is for as long as anything is kept: what they press once they are in front again comes there by
  /// itself, and would be there before what they had pressed until then.
  private var own: (pid: pid_t, tap: CFMachPort)?
  /// What went on from here says so, for it comes by there as well.
  private static let brought: Int64 = 0x6f6d_6e65
  private let passing = DispatchQueue(label: "key-guard", qos: .userInteractive)
  /// Where the person is while something is watched, or zero.
  private let person: () -> pid_t
  private var last: pid_t = 0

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

  func stands(at pid: pid_t, drawingFor app: pid_t? = nil) {
    guard lock.withLock({ taps[pid] == nil }), let tap = listens(at: pid) else { return }
    lock.withLock { (taps[pid], drawing[pid]) = (tap, app) }
  }
  private func listens(at pid: pid_t) -> CFMachPort? {
    let kinds: [CGEventType] = [.keyDown, .keyUp, .flagsChanged]
    let tap = CGEvent.tapCreateForPid(
      pid: pid, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: kinds.reduce(0) { $0 | 1 << $1.rawValue },
      callback: { _, kind, event, own in Unmanaged<KeyGuard>.fromOpaque(own!).takeUnretainedValue().hears(kind, event) },
      userInfo: Unmanaged.passUnretained(self).toOpaque())
    if let tap { CFRunLoopAddSource(loop, CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes) }
    return tap
  }
  private func standsBefore(_ home: pid_t) {
    guard lock.withLock({ own?.pid != home }) else { return }
    let tap = listens(at: home)
    let was = lock.withLock { defer { own = tap.map { (home, $0) } }; return own?.tap }
    if let was { CFMachPortInvalidate(was) }
  }
  private func leavesOwn() {
    let tap = lock.withLock { () -> CFMachPort? in
      guard waiting == 0 else { return nil }
      defer { own = nil }
      return own?.tap
    }
    if let tap { CFMachPortInvalidate(tap) }
  }
  var stood: Set<pid_t> { lock.withLock { Set(taps.keys).subtracting(brief) } }
  var stoodBriefly: Set<pid_t> { lock.withLock { brief } }
  /// Nil where it cannot stand there.
  func whileStanding<T>(at pid: pid_t, _ work: () throws -> T) rethrows -> T? {
    if lock.withLock({ taps[pid] != nil }) { return try work() }
    _ = lock.withLock { brief.insert(pid) }
    defer { _ = lock.withLock { brief.remove(pid) } }
    stands(at: pid)
    guard lock.withLock({ taps[pid] != nil }) else { return nil }
    defer { leaves(pid) }
    return try work()
  }
  func leaves(_ pid: pid_t) {
    if let tap = lock.withLock({ drawing[pid] = nil; return taps.removeValue(forKey: pid) }) { CFMachPortInvalidate(tap) }
  }

  /// A menu may stand open long after the last step, when nothing is watched any more: then the person is where the front is,
  /// or where they were last while one of these has it.
  private func whereabouts() -> pid_t {
    let told = person()
    // The window server may take its time to say who is in front, and this is asked for with every key.
    let front = told == 0 ? frontPid() : 0
    return lock.withLock {
      if told != 0 { last = told } else if front != 0, taps[front] == nil { last = front }
      return last
    }
  }
  private func hears(_ kind: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
    guard kind != .tapDisabledByTimeout, kind != .tapDisabledByUserInput else {
      for tap in lock.withLock({ Array(taps.values) + [own?.tap].compactMap { $0 } }) { CGEvent.tapEnable(tap: tap, enable: true) }
      return nil
    }
    // What the helper sends comes from hands of its own; what comes from the keyboard itself is the person's.
    let isTheirs =
      event.getIntegerValueField(.eventSourceStateID) == Int64(CGEventSourceStateID.hidSystemState.rawValue)
      && event.getIntegerValueField(.eventSourceUserData) != Self.brought
    let target = pid_t(event.getIntegerValueField(.eventTargetUnixProcessID))
    if isTheirs, lock.withLock({ waiting > 0 && own?.pid == target }), let copy = event.copy() {
      keeps(copy, for: target)
      return nil
    }
    let home = whereabouts()
    guard isTheirs, home != 0, home != target, lock.withLock({ taps[home] == nil && drawing[target] != home }), let copy = event.copy() else {
      return Unmanaged.passUnretained(event)
    }
    guard Layout.now.goesByMethod || lock.withLock({ waiting > 0 }) else {
      brings(copy, to: home)
      return nil
    }
    keeps(copy, for: home)
    standsBefore(home)
    return nil
  }
  private func keeps(_ event: CGEvent, for home: pid_t) {
    lock.withLock { waiting += 1 }
    passing.async { [self] in
      kept.append((event, home, ProcessInfo.processInfo.systemUptime))
      if kept.count == 1 { passes() }
    }
  }
  private func brings(_ event: CGEvent, to home: pid_t) {
    event.setIntegerValueField(.eventSourceUserData, value: Self.brought)
    Aim.passes(event, to: home)
  }
  /// In the order they were pressed. One that waited long goes to where the person is all the same.
  private func passes() {
    while let (event, was, since) = kept.first {
      let now = whereabouts()
      let home = now == 0 ? was : now
      guard frontPid() == home || ProcessInfo.processInfo.systemUptime - since > 0.6 else {
        return passing.asyncAfter(deadline: .now() + .milliseconds(2)) { [self] in passes() }
      }
      brings(event, to: home)
      kept.removeFirst()
      lock.withLock { waiting -= 1 }
    }
    // What was pressed just now may still be on its way there.
    passing.asyncAfter(deadline: .now() + 0.1) { [self] in leavesOwn() }
  }
}
