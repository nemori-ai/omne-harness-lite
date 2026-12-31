// Stands at the applications on the screen of the agents: one of them may come to the front for some milliseconds, or open a
// menu, and what the person types would go to it. That is kept from it, and brought to where the person is. Nothing is
// listened to on the way of their own keys.
import AppKit

final class KeyGuard: @unchecked Sendable {
  private let lock = NSLock()
  /// Two at each, one behind the other. The system waits a second for the first, and where the whole machine stood still for
  /// that long it is sent away before it could answer: what comes until it hears again would be the application's. The other
  /// hears that, for it is waited for from then on.
  private(set) var taps: [pid_t: [CFMachPort]] = [:]
  /// What went on to the person already: the first may hear a key after all that has gone on to the other.
  private var brought: [Pressed] = []
  private struct Pressed: Equatable {
    let at: CGEventTimestamp, kind: CGEventType, code: Int64
    init(_ kind: CGEventType, _ event: CGEvent) { (at, self.kind, code) = (event.timestamp, kind, event.getIntegerValueField(.keyboardEventKeycode)) }
  }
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
    guard lock.withLock({ taps[pid] == nil }) else { return }
    let both = (0..<2).compactMap { _ in listens(at: pid) }
    guard !both.isEmpty else { return }
    lock.withLock { (taps[pid], drawing[pid]) = (both, app) }
  }
  /// Behind those that listen there already.
  private func listens(at pid: pid_t) -> CFMachPort? {
    let kinds: [CGEventType] = [.keyDown, .keyUp, .flagsChanged]
    let tap = CGEvent.tapCreateForPid(
      pid: pid, place: .tailAppendEventTap, options: .defaultTap, eventsOfInterest: kinds.reduce(0) { $0 | 1 << $1.rawValue },
      callback: { _, kind, event, own in Unmanaged<KeyGuard>.fromOpaque(own!).takeUnretainedValue().hears(kind, event) },
      userInfo: Unmanaged.passUnretained(self).toOpaque())
    if let tap { CFRunLoopAddSource(loop, CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes) }
    return tap
  }
  /// One that was sent away comes to stand behind the other. In its old place it would hear what is pressed next while the other
  /// still has what was pressed before.
  func standsAgain() {
    for (pid, was) in lock.withLock({ taps }) {
      let gone = was.filter { !CGEvent.tapIsEnabled(tap: $0) }
      let new = gone.compactMap { _ in listens(at: pid) }
      let isTaken = lock.withLock { () -> Bool in
        guard new.count == gone.count, taps[pid] == was else { return false }
        taps[pid] = was.filter { !gone.contains($0) } + new
        return true
      }
      for tap in isTaken ? gone : new { Self.ends(tap) }
      if !isTaken { for tap in gone { CGEvent.tapEnable(tap: tap, enable: true) } }
    }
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
    for tap in lock.withLock({ drawing[pid] = nil; return taps.removeValue(forKey: pid) ?? [] }) { Self.ends(tap) }
  }
  /// A key on its way through one that is gone is gone with it: it hears no more first, and what it has heard goes on.
  private static func ends(_ tap: CFMachPort) {
    CGEvent.tapEnable(tap: tap, enable: false)
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.5) { CFMachPortInvalidate(tap) }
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
      standsAgain()
      return nil
    }
    // What the helper sends comes from hands of its own; what comes from the keyboard itself is the person's.
    let isTheirs = event.getIntegerValueField(.eventSourceStateID) == Int64(CGEventSourceStateID.hidSystemState.rawValue)
    let (target, home) = (pid_t(event.getIntegerValueField(.eventTargetUnixProcessID)), whereabouts())
    guard isTheirs, home != 0, home != target, lock.withLock({ taps[home] == nil && drawing[target] != home }), let copy = event.copy() else {
      return Unmanaged.passUnretained(event)
    }
    let pressed = Pressed(kind, event)
    if brought.contains(pressed) { return nil }
    brought = brought.suffix(63) + [pressed]
    guard Layout.now.goesByMethod || lock.withLock({ waiting > 0 }) else {
      Aim.passes(copy, to: home)
      return nil
    }
    lock.withLock { waiting += 1 }
    passing.async { [self] in
      kept.append((copy, home, ProcessInfo.processInfo.systemUptime))
      if kept.count == 1 { passes() }
    }
    return nil
  }
  /// In the order they were pressed. One that waited long goes to where the person is all the same.
  private func passes() {
    while let (event, was, since) = kept.first {
      let now = whereabouts()
      let home = now == 0 ? was : now
      guard frontPid() == home || ProcessInfo.processInfo.systemUptime - since > 0.6 else {
        return passing.asyncAfter(deadline: .now() + .milliseconds(2)) { [self] in passes() }
      }
      Aim.passes(event, to: home)
      kept.removeFirst()
      lock.withLock { waiting -= 1 }
    }
  }
}
