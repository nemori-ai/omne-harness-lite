// Watches what the person has while a step is done or an application is opened, and for a moment after: the front, the
// keyboard, the order of the windows and what they copied. What was taken is given back at once, and said.
import AppKit
import ApplicationServices

struct Shown {
  let id: CGWindowID
  let pid: pid_t
  let frame: CGRect
}
/// From the front to the back; what has a layer of its own is not among them, and the bar of menus never is.
func inOrder(onAnyLayer: Bool = false) -> [Shown] {
  let options: CGWindowListOption = onAnyLayer ? .optionOnScreenOnly : [.optionOnScreenOnly, .excludeDesktopElements]
  return (CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] ?? []).compactMap { one in
    guard let layer = one[kCGWindowLayer as String] as? Int, onAnyLayer ? layer < 20 : layer == 0, let id = one[kCGWindowNumber as String] as? CGWindowID,
      let pid = one[kCGWindowOwnerPID as String] as? pid_t, one[kCGWindowAlpha as String] as? Double ?? 1 > 0,
      let box = one[kCGWindowBounds as String] as? NSDictionary, let frame = CGRect(dictionaryRepresentation: box)
    else { return nil }
    return Shown(id: id, pid: pid, frame: frame)
  }
}
private func keyboardOwner(_ system: AXUIElement) -> pid_t? {
  var raw: CFTypeRef?
  guard AXUIElementCopyAttributeValue(system, kAXFocusedApplicationAttribute as CFString, &raw) == .success, let raw else {
    return nil
  }
  var pid: pid_t = 0
  return AXUIElementGetPid(raw as! AXUIElement, &pid) == .success ? pid : nil
}
/// Seconds since the person clicked, or held a key as when going from one application to the next.
private func sincePersonWent() -> Double {
  Presses.now.since([.leftMouseDown, .leftMouseUp, .rightMouseDown, .flagsChanged])
}
private func returnIsDown() -> Bool { [36, 76].contains { CGEventSource.keyState(.hidSystemState, key: $0) } }
private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }
/// Whether the pointer is at this application in the dock.
private func isAtDockItem(of pid: pid_t) -> Bool {
  var (found, url): (AXUIElement?, CFTypeRef?) = (nil, nil)
  let system = AXUIElementCreateSystemWide()
  AXUIElementSetMessagingTimeout(system, 0.1)
  guard let at = CGEvent(source: nil)?.location, let place = NSRunningApplication(processIdentifier: pid)?.bundleURL,
    AXUIElementCopyElementAtPosition(system, Float(at.x), Float(at.y), &found) == .success, let found,
    AXUIElementCopyAttributeValue(found, kAXURLAttribute as CFString, &url) == .success, let url = url as? URL
  else { return false }
  return url.resolvingSymlinksInPath().path == place.resolvingSymlinksInPath().path
}
private func isSearching() -> Bool {
  (CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []).contains {
    $0[kCGWindowOwnerName as String] as? String == "Spotlight" && $0[kCGWindowLayer as String] as? Int ?? 0 > 0
  }
}

/// Whether a window of `target` hides more than before of what a person could see of any other application.
func covers(_ target: pid_t, from was: [Shown], to now: [Shown]) -> Bool {
  func hides(_ order: [Shown]) -> [CGWindowID: Double] {
    var hidden: [CGWindowID: Double] = [:]
    for (at, one) in order.enumerated() where one.pid == target {
      for other in order[(at + 1)...] where other.pid != target {
        // What lies over both was hiding it already.
        let seen = order[..<at].reduce([one.frame.intersection(other.frame)]) { rest, over in rest.flatMap { without(over.frame, $0) } }
        hidden[other.id, default: 0] += seen.reduce(0) { $0 + $1.width * $1.height }
      }
    }
    return hidden
  }
  // One that lay over both and is gone was hiding it already, and who took it away is not this one.
  let there = Set(now.lazy.map(\.id))
  let before = hides(was.filter { $0.pid == target || there.contains($0.id) })
  return hides(now).contains { id, area in area > before[id, default: 0] + 1 }
}
private func ids(of target: pid_t, in order: [Shown]) -> Set<CGWindowID> { Set(order.lazy.filter { $0.pid == target }.map(\.id)) }
/// Whether nothing of a window is left under those above it.
func isCovered(_ one: Shown, by above: ArraySlice<Shown>) -> Bool {
  above.reduce([one.frame]) { rest, over in rest.flatMap { without(over.frame, $0) } }.isEmpty
}
/// What is left of a box where another lies over it.
private func without(_ over: CGRect, _ box: CGRect) -> [CGRect] {
  let cut = box.intersection(over)
  if box.isEmpty { return [] }
  if cut.isEmpty { return [box] }
  return [
    CGRect(x: box.minX, y: box.minY, width: box.width, height: cut.minY - box.minY),
    CGRect(x: box.minX, y: cut.maxY, width: box.width, height: box.maxY - cut.maxY),
    CGRect(x: box.minX, y: cut.minY, width: cut.minX - box.minX, height: cut.height),
    CGRect(x: cut.maxX, y: cut.minY, width: box.maxX - cut.maxX, height: cut.height),
  ].filter { !$0.isEmpty }
}
/// Puts the window the person has back over the others.
func raises(_ front: pid_t) {
  DispatchQueue.global(qos: .userInteractive).async {
    let app = AXUIElementCreateApplication(front)
    AXUIElementSetMessagingTimeout(app, 0.2)
    var raw: CFTypeRef?
    guard AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &raw) == .success, let raw else { return }
    let window = raw as! AXUIElement
    AXUIElementSetMessagingTimeout(window, 0.2)
    AXUIElementPerformAction(window, kAXRaiseAction as CFString)
  }
}

/// How long one has had the front lately. Nothing keeps an application from taking it for itself: where a guard stands,
/// the keys of the person go on to them, and to have been there for a moment is no touch.
struct Stay {
  private var (time, last) = (0.0, -Double.infinity)
  /// `before`: when it was looked last, whoever was in front then. One that was in front at both looks was so all the while.
  mutating func isTouch(_ now: Double, before: Double, isGuarded: Bool) -> Bool {
    if now - last > 1 { time = 0 } else { time += last == before ? now - last : min(now - last, 0.02) }
    last = now
    return !isGuarded || time > 0.05
  }
}

final class SeatWatch: @unchecked Sendable {
  private struct Cause: Equatable {
    let batch: String
    let number: Int
  }
  /// One application that is acted in; several are at the same time.
  private struct Watched {
    var hadKeyboard: Bool
    /// `listed`: when it was asked for, for one that was asked for before says nothing any more.
    var order: [Shown]
    var listed = -Double.infinity
    /// The last step that sent something, and one that began since and sent nothing yet: a thing comes after its cause.
    /// None where its windows were only shown.
    var cause: Cause?
    var next: Cause?
    var told: Cause?
    /// Its windows as that step sent something: one that came since is what the step was for, and not how it was done.
    var had: Set<CGWindowID> = []
    var until: Double?
    var sentAt = -Double.infinity
    var stay = Stay()
    /// While it is only being woken, and whether its windows came up for that.
    var isWoken = false
    /// It is awake until then with no step under way there: a window it brings up meanwhile is no less in the way.
    var awakeUntil = -Double.infinity
    var cameUp = false
  }
  /// One that is being opened: it is known by where it lies until the system has started it.
  struct Opening {
    fileprivate var pid: pid_t?
    fileprivate var order: [Shown]
    fileprivate(set) var cameAt: Double?
    fileprivate(set) var isPersons = false
    fileprivate var stay = Stay()
  }
  private enum Stranger { case persons, opened(URL), brought, unknown }

  private let lock = NSCondition()
  private var all: [pid_t: Watched] = [:]
  private var opening: [URL: Opening] = [:]
  /// Where the person is, once for all that are acted in: whoever else is in front is not to stay there.
  private var person: pid_t = 0
  private var began = 0.0
  private var went: [Double] = []
  private var clicked = -Double.infinity
  /// Until when the system may still be putting windows elsewhere, since a display came or went.
  private var shaken = -Double.infinity
  private var displays: [CGDirectDisplayID: CGRect] = [:]
  /// When the person last went through the applications by the keyboard, or chose what they had searched for.
  private var (switched, sought) = (-Double.infinity, -Double.infinity)
  private var gaveBack = 0.0
  /// When each was woken first. One whose windows did not come up for a while after that is known not to bring them up for it.
  private var woken: [pid_t: Double] = [:]
  private static let tells = 2.0
  /// Whoever is in front that nobody acts in and that the person was not known to have gone to.
  private var stranger = (pid: pid_t(0), since: 0.0)
  private var keyboard: pid_t?
  private var (copies, copiesSeen) = (0, 0)
  /// The windows a person has before them, as they were told of last, and when the front was looked at last.
  private var (order, listed, looked) = ([Shown](), 0.0, 0.0)
  private let tell: ([String: Any]) -> Void
  private let system = AXUIElementCreateSystemWide()
  private let clipboard: NSPasteboard
  /// Whoever else has to look closely while something is sent.
  var onAct: (pid_t) -> Void = { _ in }
  /// Where nobody looks: what lies over what there takes nothing from the person.
  var unseen: () -> CGRect? = { nil }
  /// Those from which the keys of the person are kept.
  var guarded: () -> Set<pid_t> = { [] }
  /// And those from which they are kept for as long as something is dragged there: these are before the person, who may go to
  /// them as ever.
  var guardedBriefly: () -> Set<pid_t> = { [] }

  init(_ clipboard: NSPasteboard, _ tell: @escaping ([String: Any]) -> Void) {
    (self.clipboard, self.tell) = (clipboard, tell)
    // The others ask an application, which may hang, and for the windows there are, which the window server may take half a
    // second to tell; the first must go on seeing meanwhile, for until it gives the front back the person writes nothing.
    for look in [watch, asks, lists] {
      let thread = Thread { [self] in
        while true {
          let isEasy = lock.withLock {
            while isIdle { lock.wait() }
            return self.isEasy
          }
          autoreleasepool(invoking: look)
          usleep(isEasy ? 30_000 : 6_000)
        }
      }
      thread.qualityOfService = .userInteractive
      thread.start()
    }
  }
  private var isIdle: Bool { all.isEmpty && opening.isEmpty }

  /// As it is now, before anything of ours happens.
  private func sees(_ add: ([Shown], pid_t?) -> Void) {
    Presses.now.listens()
    let asked = uptime()
    let (front, order, key, copied) = (frontPid(), before(), keyboardOwner(system), clipboard.changeCount)
    lock.withLock {
      if isIdle {
        // They may have changed just now, while nobody looked.
        changes(to: displaysNow())
        (person, keyboard, copies, copiesSeen, began) = (front, key, copied, copied, uptime())
        (self.order, listed) = (order, asked)
        went = []
      }
      add(order, key)
      lock.broadcast()
    }
  }
  func hasKeyboard(_ pid: pid_t) -> Bool { lock.withLock { !isIdle && keyboard == pid } }
  /// Where the person is; zero while nothing is watched, and then they are wherever the front is.
  func whereabouts() -> pid_t { lock.withLock { isIdle ? 0 : person } }
  func begins(_ batch: String, _ number: Int, on target: pid_t) {
    let cause = Cause(batch: batch, number: number)
    let known = lock.withLock {
      all[target]?.next = cause
      all[target]?.until = nil
      return all[target] != nil
    }
    if !known { sees { all[target] = Watched(hadKeyboard: $1 == target, order: $0, cause: cause, had: ids(of: target, in: $0)) } }
  }
  /// The step under way there is about to send something.
  func acts(on target: pid_t) {
    onAct(target)
    lock.withLock {
      guard let one = all[target] else { return }
      all[target]?.sentAt = uptime()
      guard let next = one.next else { return }
      // At the first of it alone: what a press asked for may be there before the press is over.
      all[target]?.had = ids(of: target, in: one.order)
      all[target]?.cause = next
      all[target]?.next = nil
    }
  }
  /// Whether its windows came up over those of the person for `waking` it, before anything was sent. They are put back, and what
  /// is off since is to wake it there.
  func isBroughtUp(_ target: pid_t, by waking: () throws -> Void) rethrows -> Bool {
    lock.withLock {
      all[target]?.isWoken = true
      all[target]?.cameUp = false
    }
    defer { lock.withLock { all[target]?.isWoken = false } }
    try waking()
    // It answers before it brings a window up, so nothing it says tells that it will not.
    let isKnown = lock.withLock { () -> Bool in
      if woken[target] == nil { woken = woken.filter { isRunning($0.key) }.merging([target: uptime()]) { was, _ in was } }
      return staysDown(target, uptime())
    }
    let end = uptime() + (isKnown ? 0 : 0.3)
    while true {
      let isUp = cameUpNow(target)
      if isUp || uptime() > end { return isUp }
      usleep(10_000)
    }
  }
  private func staysDown(_ target: pid_t, _ now: Double) -> Bool { woken[target].map { now - $0 > Self.tells } ?? true }
  /// Looked at here, for whoever looks on may be told of the windows only a while after.
  private func cameUpNow(_ target: pid_t) -> Bool {
    let (asked, now) = (uptime(), before())
    let (isUp, said, home) = lock.withLock { () -> (Bool, [[String: Any]], pid_t) in
      guard let one = all[target] else { return (false, [], person) }
      let said = asked > shaken && covers(target, from: one.order, to: now) ? wasBroughtUp(target) : []
      all[target]?.order = now
      all[target]?.listed = asked
      return (one.cameUp || !said.isEmpty, said, person)
    }
    for one in said { tell(one) }
    if !said.isEmpty { raises(home) }
    return isUp
  }
  private func wasBroughtUp(_ target: pid_t) -> [[String: Any]] {
    guard let one = all[target], !one.cameUp, let cause = one.cause else { return [] }
    all[target]?.cameUp = true
    return [["event": "touched", "batch": cause.batch, "number": cause.number, "what": "woken"]]
  }
  /// An application may take its time to come forward, or to bring another, and one that did once may do so again.
  func ends(on target: pid_t) {
    lock.withLock {
      let wasTold = all[target]?.told != nil
      let awake = all[target]?.awakeUntil ?? 0
      all[target]?.until = max(uptime() + (wasTold ? 1.5 : 1), awake)
    }
  }
  func staysAwake(_ target: pid_t, for seconds: Double) {
    lock.withLock {
      all[target]?.awakeUntil = uptime() + seconds
      if seconds == 0, all[target]?.until != nil { all[target]?.until = uptime() + 1 }
    }
  }
  /// While nothing is under way anywhere there is time to look.
  private var isEasy: Bool {
    let now = uptime()
    return opening.isEmpty && all.values.allSatisfy { $0.until != nil && now - $0.sentAt > 1.5 }
  }

  /// Its windows are about to be shown: one that asked for the front while it was hidden is given it then.
  /// `home`: where the person was, where it has the front already.
  func shows(_ target: pid_t, for seconds: Double, from home: pid_t? = nil) {
    if lock.withLock({ all[target] == nil }) {
      sees {
        if let home, isIdle { person = home }
        all[target] = Watched(hadKeyboard: $1 == target && home == nil, order: $0)
      }
    }
    lock.withLock {
      // Without an end it is watched already, for a step that is under way.
      guard let one = all[target], one.cause == nil && one.next == nil || one.until != nil else { return }
      all[target]?.until = max(one.until ?? 0, uptime() + seconds)
    }
  }

  func opens(_ path: URL, _ pid: pid_t?) {
    if lock.withLock({ opening[path] == nil }) { return sees { order, _ in opening[path] = Opening(pid: pid, order: order) } }
    lock.withLock { opening[path]?.pid = pid }
  }
  func seen(_ path: URL) -> Opening? { lock.withLock { opening[path] } }
  func opened(_ path: URL) { lock.withLock { opening[path] = nil } }

  /// Waits until nothing is watched any more: what was done last may still take the front, and nobody else gives it back.
  func rests(until end: Date) {
    while Date() < end, lock.withLock({ !isIdle }) { usleep(20_000) }
  }
  /// The person goes somewhere just now without a click in it: they pressed for a window, or a test says that they did.
  func personWent() { lock.withLock { clicked = uptime() } }
  /// Whether they did anything a moment ago that may have brought an application to the front, a key among others.
  func isPersonAtIt() -> Bool {
    let since = min(sincePersonWent(), CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .keyDown))
    return since < 1.5 || uptime() - lock.withLock { clicked } < 1.5
  }

  /// The windows a person has before them, or could have.
  private func before() -> [Shown] {
    guard let out = unseen() else { return inOrder() }
    return inOrder().filter { !out.contains(CGPoint(x: $0.frame.midX, y: $0.frame.midY)) }
  }
  private func lists() {
    let asked = uptime()
    let (now, there) = (before(), displaysNow())
    // One that was asked for before the watch began says how it was then.
    lock.withLock {
      changes(to: there)
      if asked >= listed { (order, listed) = (now, asked) }
    }
  }
  /// The system puts windows elsewhere for a while after that, and what it does says nothing of an application.
  private func changes(to there: [CGDirectDisplayID: CGRect]) {
    guard there != displays else { return }
    // Where that of the agents is there at the first look, it came just before.
    if !displays.isEmpty || unseen() != nil { shaken = uptime() + 2 }
    displays = there
  }
  private func displaysNow() -> [CGDirectDisplayID: CGRect] {
    var (ids, count) = ([CGDirectDisplayID](repeating: 0, count: 32), UInt32(0))
    CGGetOnlineDisplayList(32, &ids, &count)
    return Dictionary(uniqueKeysWithValues: ids.prefix(Int(count)).map { ($0, CGDisplayBounds($0)) })
  }
  private func asks() {
    let (key, copied) = (keyboardOwner(system), clipboard.changeCount)
    lock.withLock { (keyboard, copies) = (key, copied) }
  }

  /// Whether the person may have gone somewhere just now; when they did is kept for what comes of it later.
  private func mayHaveGone(_ now: Double) -> Bool {
    let (since, pressed) = (sincePersonWent(), returnIsDown())
    return lock.withLock {
      for at in [now - since, clicked] + (pressed ? [now] : []) where at > (went.last ?? began - 2) + 0.05 {
        went = went.suffix(31) + [at]
      }
      return since < 0.7 || now - clicked < 1.5
    }
  }
  /// Whether the person went to one on the screen of the agents. They may click and type all the while they are at work, so
  /// that says nothing: there are few ways to one that has no window before them.
  private func hasChosen(_ front: pid_t, _ now: Double) -> Bool {
    let isSwitching = CGEventSource.flagsState(.hidSystemState).contains(.maskCommand)
      && (CGEventSource.keyState(.hidSystemState, key: 48) || now - switched < 0.1)
    if isSwitching { switched = now }
    if returnIsDown(), isSearching() { sought = now }
    if now - lock.withLock({ clicked }) < 1.5 || now - switched < 1 || now - sought < 1.5 { return true }
    return Presses.now.since([.leftMouseDown, .leftMouseUp]) < 1 && isAtDockItem(of: front)
  }
  /// One that is in front and that nobody acts in: the person's, unless they did nothing that could have brought it.
  private func judged(_ front: pid_t, _ gone: Bool, _ now: Double) -> Stranger {
    if gone { return .persons }
    if front != stranger.pid { stranger = (front, now) }
    let here = now - stranger.since
    // Known to the system in a moment, or never.
    guard let app = NSRunningApplication(processIdentifier: front) else { return isRunning(front) && here < 0.3 ? .unknown : .persons }
    let path = app.bundleURL?.resolvingSymlinksInPath()
    let born = now - (age(of: front) ?? .infinity)
    let beginners = now - born < 10 ? beginners(of: front) : []
    return lock.withLock {
      if let path, opening[path] != nil { return .opened(path) }
      // A return may have chosen it, and one that the person started comes when it is ready.
      let started = now - born < 10 && (born < began || went.contains { (-0.3...1.5).contains(born - $0) })
      let chosen = now - (went.last ?? 0) < 1
      // One that comes as it begins was brought by whoever began it, and somebody else may begin one at any time.
      let isOthers = !beginners.isEmpty && !beginners.contains { all[$0] != nil }
      if app.activationPolicy != .regular || chosen || started || isOthers { return .persons }
      // That they pressed for it is told on another way, and may come a moment after it did.
      return here < 0.05 ? .unknown : .brought
    }
  }

  /// What was taken from the person at one look: the front or the keyboard, the place of their window, and what is said of it.
  private struct Taken {
    var isAway = false
    var isUnder = false
    var said: [[String: Any]] = []
  }
  private func watch() {
    let (front, now) = (frontPid(), uptime())
    let ((home, order, asked), safe, brief) = (lock.withLock { (person, self.order, listed) }, guarded(), guardedBriefly())
    // After the windows were: they may be told of where they are now while the displays still seem to be as they were.
    let there = displaysNow()
    // Where their application ended, the system puts another in front, and nobody took it.
    let isOver = front != home && !isRunning(home)
    let gone = mayHaveGone(now) || isOver
    let chosen = safe.contains(front) ? hasChosen(front, now) || isOver : false
    let wentTo = { (pid: pid_t) in safe.contains(pid) ? chosen && front == pid : gone }
    let isStrange = lock.withLock {
      front != 0 && front != person && all[front] == nil && !opening.values.contains { $0.pid == front }
    }
    if !isStrange { stranger.pid = 0 }
    let whose = isStrange ? judged(front, wentTo(front), now) : nil
    let (taken, back, isAgain) = lock.withLock {
      let isAgain = now - gaveBack < 0.3
      var taken = Taken()
      changes(to: there)
      comes(whose, front, now, &taken)
      for path in opening.keys { comes(path, front, order, wentTo, safe, now, &taken) }
      for target in all.keys { comes(target, front, (order, asked), wentTo(target), safe, brief, now, &taken) }
      // What they copied cannot be given back unread, only told of.
      if copies != copiesSeen, !gone, let one = latest(now) { taken.said += touched(one, "clipboard", now) }
      copiesSeen = copies
      looked = now
      if now - gaveBack < 0.05 { (taken.isAway, taken.isUnder) = (false, false) }
      if taken.isAway || taken.isUnder { gaveBack = now }
      return (taken, person, isAgain)
    }
    for one in taken.said { tell(one) }
    if taken.isAway {
      givesFront(to: back, again: isAgain)
    } else if taken.isUnder {
      raises(back)
    }
  }
  private func comes(_ whose: Stranger?, _ front: pid_t, _ now: Double, _ taken: inout Taken) {
    switch whose {
    case nil, .unknown: return
    case .opened(let path): opening[path]?.pid = front
    case .brought:
      // Without a step just before it, it is no doing of ours.
      guard let one = latest(now) else { return person = front }
      taken.said += touched(one, "front", now)
      taken.isAway = true
    case .persons: person = front
    }
  }
  private func comes(_ path: URL, _ front: pid_t, _ order: [Shown], _ wentTo: (pid_t) -> Bool, _ safe: Set<pid_t>, _ now: Double, _ taken: inout Taken) {
    guard let one = opening[path] else { return }
    opening[path]?.order = order
    guard let pid = one.pid, pid != person, front == pid || now > shaken && covers(pid, from: one.order, to: order) else { return }
    if wentTo(pid) {
      // They went there themselves: it is theirs, and says nothing of the application.
      opening[path]?.isPersons = true
      if front == pid { person = pid }
      return
    }
    if front == pid { taken.isAway = true } else { taken.isUnder = true }
    if front == pid, opening[path]?.stay.isTouch(now, before: looked, isGuarded: safe.contains(pid)) == false { return }
    opening[path]?.cameAt = now
  }
  private func comes(_ target: pid_t, _ front: pid_t, _ seen: (order: [Shown], asked: Double), _ gone: Bool, _ safe: Set<pid_t>, _ brief: Set<pid_t>, _ now: Double, _ taken: inout Taken) {
    guard let one = all[target] else { return }
    if let until = one.until, now > until { return all[target] = nil }
    let isNews = seen.asked >= one.listed
    let order = isNews ? seen.order : one.order
    if isNews {
      all[target]?.order = seen.order
      all[target]?.listed = seen.asked
    }
    if keyboard != target { all[target]?.hadKeyboard = false }
    guard target != person else { return }
    // An open menu has the keyboard as well; where a guard stands the keys of the person go on to them all the while.
    let hasKeyboard = keyboard == target && !one.hadKeyboard && !safe.contains(target) && !brief.contains(target)
    guard front == target || hasKeyboard || now > shaken && covers(target, from: one.order, to: order) else { return }
    if gone {
      if front == target { person = target } else if hasKeyboard { all[target]?.hadKeyboard = true }
      return
    }
    if front == target || hasKeyboard { taken.isAway = true } else { taken.isUnder = true }
    if one.isWoken, taken.isUnder, !taken.isAway {
      taken.said += wasBroughtUp(target)
      return
    }
    if front == target || hasKeyboard, all[target]?.stay.isTouch(now, before: looked, isGuarded: safe.contains(target)) == false { return }
    // What hangs on a window brings that one up with it, and is the doing of the control that asked for it.
    // On a busy machine it comes up only after something was sent: that it was woken is taken for the cause before the way is.
    let isWaking = !staysDown(target, now)
    if isWaking { woken[target] = nil }
    let under = order.contains { $0.pid == target && !one.had.contains($0.id) } ? "opened" : isWaking ? "woken late" : "order"
    taken.said += touched(target, front == target ? "front" : hasKeyboard ? "keyboard" : under, now)
  }
  private func latest(_ now: Double) -> pid_t? {
    all.filter { now - $1.sentAt < 1.5 }.max { $0.value.sentAt < $1.value.sentAt }?.key
  }
  private func touched(_ target: pid_t, _ what: String, _ now: Double) -> [[String: Any]] {
    guard let one = all[target] else { return [] }
    if let until = one.until { all[target]?.until = max(until, now + 1.5) }
    guard let cause = one.cause else { return [] }
    all[target]?.told = cause
    if one.told == cause { return [] }
    return [["event": "touched", "batch": cause.batch, "number": cause.number, "what": what]]
  }
}
