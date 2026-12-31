// Stands at the applications on the screen of the agents: one of them may come to the front for some milliseconds, or open a
// menu, and what the person types would go to it. That is kept from it, and brought to where the person is. Nothing is
// heard on the way of their own keys, but while some of them are still kept here: what is pressed next waits for those.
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
  /// Each goes on once the one before it has come to where the person is, which may take the window server a while. One that
  /// went astray also waits, where an input method is to hear it, until the person is in front again: it hears none that an
  /// application gets while it is not.
  private var kept: [(event: CGEvent, home: pid_t, since: Double, isAstray: Bool)] = []
  /// When the first of those went on, and whether it was seen to come.
  private var (sent, hasCome): (Double?, Bool) = (nil, false)
  private var waiting = 0
  /// Stands where the person is for as long as anything is kept: what they press once they are in front again comes there by
  /// itself, and would be there before what they had pressed until then. It stays there for the next time, and hears nothing
  /// until then: to make one takes as long as from one key to the next.
  private var own: (pid: pid_t, tap: CFMachPort, hears: Bool)?
  /// What went on from here says so where it comes by there.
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
    guard lock.withLock({ own == nil }) else { return }
    let home = whereabouts()
    guard home != 0, home != pid else { return }
    standsBefore(home)
    leavesOwn()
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
    let isThere = lock.withLock { () -> Bool in
      guard let (pid, tap, hears) = own, pid == home else { return false }
      if !hears { CGEvent.tapEnable(tap: tap, enable: true) }
      own = (pid, tap, true)
      return true
    }
    guard !isThere else { return }
    let tap = listens(at: home)
    let was = lock.withLock { defer { own = tap.map { (home, $0, true) } }; return own?.tap }
    if let was { Self.ends(was) }
  }
  private func leavesOwn() {
    lock.withLock {
      guard waiting == 0, let (pid, tap, _) = own else { return }
      CGEvent.tapEnable(tap: tap, enable: false)
      own = (pid, tap, false)
    }
  }
  /// A key that is on its way through one that is gone is gone with it: it hears no more first, and what it has heard goes on.
  private static func ends(_ tap: CFMachPort) {
    CGEvent.tapEnable(tap: tap, enable: false)
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.5) { CFMachPortInvalidate(tap) }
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
    let gone = lock.withLock { () -> [CFMachPort] in
      drawing[pid] = nil
      let tap = taps.removeValue(forKey: pid)
      guard taps.isEmpty, waiting == 0, let last = own?.tap else { return [tap].compactMap { $0 } }
      own = nil
      return [tap, last].compactMap { $0 }
    }
    for tap in gone { Self.ends(tap) }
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
      lock.withLock { for tap in Array(taps.values) + (own.map { $0.hears ? [$0.tap] : [] } ?? []) { CGEvent.tapEnable(tap: tap, enable: true) } }
      return nil
    }
    if event.getIntegerValueField(.eventSourceUserData) == Self.brought {
      passing.async { [self] in hasCome = true }
      return Unmanaged.passUnretained(event)
    }
    // What the helper sends comes from hands of its own; what comes from the keyboard itself is the person's.
    let isTheirs = event.getIntegerValueField(.eventSourceStateID) == Int64(CGEventSourceStateID.hidSystemState.rawValue)
    let target = pid_t(event.getIntegerValueField(.eventTargetUnixProcessID))
    // It came to where the person is by itself, and only waits for its turn.
    if lock.withLock({ taps[target] == nil }) {
      guard isTheirs, lock.withLock({ waiting > 0 }), let copy = event.copy() else { return Unmanaged.passUnretained(event) }
      keeps(copy, for: target, isAstray: false)
      return nil
    }
    let home = whereabouts()
    guard isTheirs, home != 0, home != target, lock.withLock({ taps[home] == nil && drawing[target] != home }), let copy = event.copy() else {
      return Unmanaged.passUnretained(event)
    }
    keeps(copy, for: home, isAstray: true)
    standsBefore(home)
    return nil
  }
  private func keeps(_ event: CGEvent, for home: pid_t, isAstray: Bool) {
    lock.withLock { waiting += 1 }
    passing.async { [self] in
      kept.append((event, home, ProcessInfo.processInfo.systemUptime, isAstray))
      if kept.count == 1 { passes() }
    }
  }
  /// In the order they were pressed. One that waited long goes to where the person is all the same, and holds up no other.
  private func passes() {
    while let (event, was, since, isAstray) = kept.first {
      let now = ProcessInfo.processInfo.systemUptime
      let later = { [self] in passing.asyncAfter(deadline: .now() + .milliseconds(1)) { [self] in passes() } }
      guard let gone = sent else {
        let here = isAstray ? whereabouts() : was
        let home = here == 0 ? was : here
        guard !isAstray || !Layout.now.goesByMethod || frontPid() == home || now - since > 0.6 else { return later() }
        standsBefore(home)
        (sent, hasCome) = (now, lock.withLock { own?.pid != home })
        event.setIntegerValueField(.eventSourceUserData, value: Self.brought)
        Aim.passes(event, to: home)
        continue
      }
      guard hasCome || now - gone > 0.6 else { return later() }
      sent = nil
      kept.removeFirst()
      lock.withLock { waiting -= 1 }
    }
    // What was pressed just now may still be on its way there.
    passing.asyncAfter(deadline: .now() + 0.1) { [self] in leavesOwn() }
  }
}
