// Stands at the applications on the screen of the agents: one of them may come to the front for some milliseconds, or open a
// menu, and what the person types would go to it. That is kept from it, and brought to where the person is. On the way of
// their own keys it is listened only around what has the keyboard for a while.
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
  /// while it is not. Any other key goes on at once, but for where there is a line.
  private var kept: [(event: CGEvent, home: pid_t, since: Double, isAstray: Bool)] = []
  private var waiting = 0
  /// What went astray comes later than what is pressed after it and goes straight to the person, for as soon as a menu is shut
  /// the keys do. Where the window server was busy for a moment and has several to give out, those would change places. So all
  /// of them go one way from before a menu is opened until the person pauses, in the order they were pressed.
  /// Where the helper alone is held up for a second, the system gives up waiting for its answer to one key, and throws away all
  /// that were pressed since. The second of them hears what comes after that.
  private var line: (pid: pid_t, taps: [CFMachPort])?
  private var (lined, isLeaving) = (0, false)
  private var (hasStood, isOver) = (false, false)
  /// The two ways are heard at beside each other, and what was held up comes all at once: none goes on until nothing has come
  /// for the first of these, and none waits longer than the second.
  private static let (settles, most) = (0.015, 0.3)
  private var (came, isAsking) = (0.0, false)
  /// When the last one went on that was not heard of again yet: the window server may bring one that goes on meanwhile there
  /// before it.
  private var under: Double?
  /// What went on from here says so where it comes by there.
  private static let sent: Int64 = 0x6f6d_6e65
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
  /// `isLast`: what went on from here has come to the person once it was heard there.
  private func listens(at pid: pid_t, isLast: Bool = false) -> CFMachPort? {
    lock.withLock { hasStood = true }
    let kinds: [CGEventType] = [.keyDown, .keyUp, .flagsChanged]
    let tap = CGEvent.tapCreateForPid(
      pid: pid, place: .tailAppendEventTap, options: .defaultTap, eventsOfInterest: kinds.reduce(0) { $0 | 1 << $1.rawValue },
      callback: isLast ? { _, kind, event, own in Unmanaged<KeyGuard>.fromOpaque(own!).takeUnretainedValue().hears(kind, event, isLast: true) }
        : { _, kind, event, own in Unmanaged<KeyGuard>.fromOpaque(own!).takeUnretainedValue().hears(kind, event, isLast: false) },
      userInfo: Unmanaged.passUnretained(self).toOpaque())
    if let tap { CFRunLoopAddSource(loop, CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes) }
    return tap
  }
  /// Before this program goes, for what is on its way through it then would be gone with it. Between two keys nothing is: what
  /// waits with the system still would come before what is kept here. Whoever never pauses is not waited for long.
  func endsAll() {
    guard lock.withLock({ hasStood }) else { return }
    let end = ProcessInfo.processInfo.systemUptime + 1
    while ProcessInfo.processInfo.systemUptime < end, !passing.sync(execute: { isQuiet }) { usleep(2_000) }
    let all = lock.withLock {
      isOver = true
      return taps.values.flatMap { $0 } + (line?.taps ?? [])
    }
    for tap in all { CGEvent.tapEnable(tap: tap, enable: false) }
    passing.sync { passes() }
    usleep(500_000)
  }
  private var isQuiet: Bool {
    let at = ProcessInfo.processInfo.systemUptime
    return kept.isEmpty && at - came > 0.02 && under.map { at - $0 > 0.6 } ?? true
  }
  /// One that was sent away comes to stand behind the other. In its old place it would hear what is pressed next while the other
  /// still has what was pressed before.
  func standsAgain() {
    guard !lock.withLock({ isOver }) else { return }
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
    for tap in lock.withLock({ line?.taps ?? [] }) { CGEvent.tapEnable(tap: tap, enable: true) }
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
  /// Does what has the keyboard for a while.
  func inLine<T>(_ work: () throws -> T) rethrows -> T {
    let (home, was) = (whereabouts(), lock.withLock { lined += 1; return line?.pid })
    if home != 0, home != was, lock.withLock({ taps[home] == nil }) {
      let both = [listens(at: home), listens(at: home, isLast: true)].compactMap { $0 }
      let old = lock.withLock { defer { line = both.count < 2 ? nil : (home, both) }; return line?.taps ?? [] }
      for tap in old + (both.count < 2 ? both : []) { Self.ends(tap) }
    }
    defer {
      lock.withLock { lined -= 1 }
      passing.async { [self] in leavesLine() }
    }
    return try work()
  }
  /// Once they pause: a key that is still on its way through it would come after the next one. While the window server is held
  /// up nothing seems to be pressed either, and it would hear of this only after some of what is pressed next: so it is long
  /// after the last, when nobody is likely to begin again just then. After a quarter of a second as many change places as ever.
  private func leavesLine() {
    guard !isLeaving, lock.withLock({ line != nil }) else { return }
    isLeaving = true
    passing.asyncAfter(deadline: .now() + 0.1) { [self] in
      isLeaving = false
      let asked = ProcessInfo.processInfo.systemUptime
      _ = frontPid()
      let isPrompt = ProcessInfo.processInfo.systemUptime - asked < 0.01
      let ago = [CGEventType.keyDown, .keyUp, .flagsChanged].map { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) }.min()!
      guard isPrompt, ago > 5, kept.isEmpty, under.map({ asked - $0 > 0.6 }) ?? true else { return leavesLine() }
      let gone = lock.withLock { () -> [CFMachPort] in
        guard lined == 0 else { return [] }
        defer { line = nil }
        return line?.taps ?? []
      }
      for tap in gone { Self.ends(tap) }
    }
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
  private func hears(_ kind: CGEventType, _ event: CGEvent, isLast: Bool) -> Unmanaged<CGEvent>? {
    guard kind != .tapDisabledByTimeout, kind != .tapDisabledByUserInput else {
      standsAgain()
      return nil
    }
    guard event.getIntegerValueField(.eventSourceUserData) != Self.sent else {
      if isLast {
        passing.async { [self] in
          under = nil
          passes()
        }
      }
      return Unmanaged.passUnretained(event)
    }
    // What the helper sends comes from hands of its own; what comes from the keyboard itself is the person's.
    let isTheirs = event.getIntegerValueField(.eventSourceStateID) == Int64(CGEventSourceStateID.hidSystemState.rawValue)
    let target = pid_t(event.getIntegerValueField(.eventTargetUnixProcessID))
    // Also what it hears of only after the system had sent it away: nobody else brings that.
    let (isInLine, hasLine) = lock.withLock { (line?.pid == target, line != nil) }
    let home = isInLine ? target : whereabouts()
    guard isTheirs, home != 0, isInLine || home != target && lock.withLock({ taps[home] == nil && drawing[target] != home }), let copy = event.copy()
    else { return Unmanaged.passUnretained(event) }
    let pressed = Pressed(kind, event)
    if brought.contains(pressed) { return nil }
    brought = brought.suffix(63) + [pressed]
    copy.setIntegerValueField(.eventSourceUserData, value: Self.sent)
    guard hasLine || Layout.now.goesByMethod || lock.withLock({ waiting > 0 }) else {
      Aim.passes(copy, to: home)
      return nil
    }
    lock.withLock { waiting += 1 }
    passing.async { [self] in
      came = ProcessInfo.processInfo.systemUptime
      let before = kept.lastIndex { $0.event.timestamp <= copy.timestamp }
      kept.insert((copy, home, ProcessInfo.processInfo.systemUptime, !isInLine), at: before.map { $0 + 1 } ?? 0)
      if kept.count == 1 { passes() }
    }
    return nil
  }
  /// In the order they were pressed. One that waited long goes to where the person is all the same.
  private func passes() {
    while let (event, was, since, isAstray) = kept.first {
      let at = ProcessInfo.processInfo.systemUptime
      let ago = at - since
      let now = isAstray ? whereabouts() : was
      let home = now == 0 ? was : now
      let isHeard = !isAstray || !Layout.now.goesByMethod || frontPid() == home || ago > 0.6
      let (inLine, isOver) = lock.withLock { (line?.pid, self.isOver) }
      let isSettled = inLine == nil || at - came >= Self.settles || ago > Self.most
      guard isOver || isHeard && isSettled && under.map({ at - $0 > 0.6 }) ?? true else {
        guard !isAsking else { return }
        isAsking = true
        return passing.asyncAfter(deadline: .now() + .milliseconds(2)) { [self] in
          isAsking = false
          passes()
        }
      }
      if inLine == home { under = at }
      Aim.passes(event, to: home)
      kept.removeFirst()
      lock.withLock { waiting -= 1 }
    }
  }
}
