// The applications whose windows are on the screen of the agents. One that has a window a person can see stays where it is;
// any other goes there hidden, shows itself there, and is hidden again before its windows go back to where they were.
import AppKit
import ApplicationServices

/// Where a window goes on the screen, by what is there now: side by side while there is room, then where it hides least and
/// is not hidden itself.
func slot(_ size: CGSize, in screen: CGRect, beside others: [CGRect]) -> CGRect {
  let room = screen.insetBy(dx: 20, dy: 40)
  let fitted = CGSize(width: min(size.width, room.width), height: min(size.height, room.height))
  let last = CGPoint(x: room.maxX - fitted.width, y: room.maxY - fitted.height)
  let places = (0..<40).map { nth -> CGRect in
    let (column, row, round) = (nth % 2, nth / 2 % 2, CGFloat(nth / 4))
    let at = CGPoint(
      x: room.minX + CGFloat(column) * room.width / 2 + round * 40, y: room.minY + CGFloat(row) * room.height / 2 + round * 40)
    return CGRect(origin: CGPoint(x: min(at.x, last.x), y: min(at.y, last.y)), size: fitted)
  }
  func cost(_ place: CGRect) -> CGFloat {
    others.reduce(0) { sum, other in
      let shared = place.intersection(other)
      let isHiding = other.contains(place) || place.contains(other)
      return sum + (shared.isNull ? 0 : shared.width * shared.height) + (isHiding ? screen.width * screen.height : 0)
    }
  }
  return places.min { cost($0) < cost($1) }!
}

enum Staged: String { case staged, inPlace = "in-place", gone }

/// `was`: before it came here; nil for one that was opened here.
private struct Moved { let window: AXUIElement; var was: CGRect? }
private struct Guest {
  let run: Run
  /// What began it: it stays here as long as that does, and its windows are told as those of that one.
  var parent: String?
  var moved: [CGWindowID: Moved] = [:]
  /// Those that are not told when others cover them, and whether they were before.
  var drawing: [CGWindowID: Bool] = [:]
  /// Where one that is still told lies uncovered, and since when; and how often one was moved to be so.
  var bare: [CGWindowID: (frame: CGRect, since: Double)] = [:]
  var spread: [CGWindowID: Int] = [:]
  /// How often the application was asked for one that is not known yet.
  var asked: [CGWindowID: Int] = [:]
  /// How large each is here, seen so twice: one look may fall where the system has just made them small.
  var seen: [CGWindowID: CGSize] = [:]
  var sizes: [CGWindowID: CGSize] = [:]
  var frontSince: Double?
  /// Started here a moment ago, and not shown yet: whatever comes of it is for the screen of the agents.
  var isComing = false
  /// Whether it was given its desktop since it is known to have spoken to the window server, which hears nothing of one that has
  /// not. Whatever one opens that has lost its desktop, or never had it, comes before the person.
  var isGiven = false
  /// Since when one that tells of no window has had one before the person all the same.
  var out: Double?
  /// Until then somebody may be about to have a window of it.
  var wanted = soon()
  /// Nobody has it any more, and it could not be hidden, as while a box of it asks something: it is tried again after this.
  var leaves: Double?
}
private func soon() -> Date { Date(timeIntervalSinceNow: 60) }
/// On a disk while they are there: were this program killed, the system would put their windows before the person.
private struct Kept: Codable { let run: String; let windows: [UInt32: CGRect] }

final class Stage: @unchecked Sendable {
  /// Every time a display comes or goes some applications put the windows of the person elsewhere for a moment, so ours stays
  /// for whoever comes back to work soon.
  private static let linger = trial ? 20.0 : 600.0
  let screen = OwnScreen()
  private let lock = NSCondition()
  private var guests: [String: Guest] = [:]
  /// Those that an agent has a window of; and those on their way back, of which nobody else may move a window meanwhile.
  private var (had, going) = (Set<String>(), Set<String>())
  private var stirred = 0.0
  private var closing: Date?
  /// Everybody on it is on the way from one screen to the next.
  private var isMoving = false
  /// The displays of the person as they were looked at last, and when they last changed.
  private var (persons, changed) = ([CGRect](), -Double.infinity)
  /// Who was in front last that is none of those here.
  private var home: pid_t?
  /// Those that a guest began and that were not known to show anything yet, and since when.
  private var unborn: [pid_t: Double] = [:]
  /// Since when, and when last, something was sent to each. What one that stays on the screen of the person begins then is for
  /// this one.
  private var acted: [pid_t: (since: Double, last: Double)] = [:]
  /// What draws the panels of those that an agent is at, and which of them the keys of the person are kept from.
  private var drawers = PanelDrawers()
  private var kept = Set<pid_t>()
  private let seat: SeatWatch
  private let keys: KeyGuard
  private let place: URL?

  init(_ seat: SeatWatch, _ box: String?) {
    (self.seat, place) = (seat, box.map { URL(fileURLWithPath: $0 + ".stage") })
    keys = KeyGuard { seat.whereabouts() }
    let watch = Thread { [self] in
      while true {
        let pause = lock.withLock { () -> UInt32 in
          while guests.isEmpty, closing == nil, kept.isEmpty, uptime() - stirred > Self.begins { lock.wait() }
          // One that is only just starting is given its desktop before its first window comes.
          if guests.values.contains(where: \.isComing) { return 2_000 }
          return uptime() - stirred > 3 ? 100_000 : 8_000
        }
        autoreleasepool(invoking: looks)
        usleep(pause)
      }
    }
    watch.qualityOfService = .userInteractive
    watch.start()
    seat.onAct = { [weak self] in self?.acts(on: $0) }
    seat.unseen = { [screen] in screen.frame }
    seat.isUnseen = { [screen] in screen.desktop.map(Desktops.having($0).contains) ?? false }
    seat.guarded = { [keys] in keys.stood }
    seat.guardedBriefly = { [keys] in keys.stoodBriefly }
  }

  /// Something is done there just now, of which a window may come.
  func stirs() { lock.withLock { stirred = uptime() } }
  /// How long after a step an application may begin another for it.
  private static let begins = 10.0
  private func acts(on pid: pid_t) {
    lock.withLock {
      stirred = uptime()
      acted = acted.filter { stirred - $0.value.last < Self.begins }
      acted[pid] = (acted[pid]?.since ?? stirred, stirred)
      lock.broadcast()
    }
  }
  func has(_ run: Run) -> Bool {
    lock.withLock {
      let end = Date(timeIntervalSinceNow: 8)
      while isMoving, lock.wait(until: end) {}
      return guests[run.name] != nil
    }
  }

  /// Does what takes the keyboard for a moment in an application whose windows the person has before them. It has it no more
  /// before the guard goes. False: no guard can stand there, and nothing was done.
  func guarding(_ pid: pid_t, _ work: () throws -> Void) rethrows -> Bool {
    let done: Void? = try keys.whileStanding(at: pid) { () throws -> Void in
      defer { _ = waits(1) { !seat.hasKeyboard(pid) } }
      try work()
    }
    return done != nil
  }
  /// The last of all: until then something may still take the keyboard from the person.
  func letsGoOfKeys() { keys.endsAll() }
  /// Does what has the keyboard for a while, and has the person write in the right order all the same.
  func inLine(_ work: () throws -> Void) rethrows { try keys.inLine(work) }
  func children(of run: Run) -> [Run] { lock.withLock { guests.values.filter { $0.parent == run.name }.map(\.run) } }
  /// What one of them began is for this screen too, from before its first window comes. So is what an agent had one begin that
  /// is where the person opened it: what that began before the step is theirs.
  private func adopts() {
    let now = uptime()
    let (all, had, acted) = lock.withLock { (Array(guests.values), self.had, self.acted) }
    let here = all.filter { $0.parent == nil }.map { (run: $0.run, since: -Double.infinity) }
    let theirs = acted.compactMap { pid, at -> (run: Run, since: Double)? in
      guard now - at.last < Self.begins, !all.contains(where: { $0.run.pid == pid }), let name = had.first(where: { Run(name: $0)?.pid == pid }) else { return nil }
      return Run(name: name).map { ($0, at.since) }
    }
    for (run, first) in here + theirs {
      for pid in begun(by: run.pid) where !all.contains(where: { $0.run.pid == pid }) {
        let since = unborn[pid] ?? now
        unborn[pid] = since
        // Every one is told as showing nothing until it says for itself what it is.
        guard now - since < 10, now - (age(of: pid) ?? .infinity) > first, let app = NSRunningApplication(processIdentifier: pid),
          app.activationPolicy != .prohibited, let new = Run(app)
        else { continue }
        unborn[pid] = -.infinity
        seat.shows(pid, for: 5)
        let isHidden = screen.frame == nil
        if isHidden { opensUnseen(app) }
        expects(new, begunBy: run.name)
        if isHidden { app.unhide() }
      }
    }
    if unborn.count > 512 { unborn = unborn.filter { isRunning($0.key) } }
  }
  /// A screen takes half a second to come, and until then the window of one that was just begun would stand before the person.
  /// The system hides it, for it may answer nobody itself; it is shown again once it belongs to the other desktop.
  private func opensUnseen(_ app: NSRunningApplication) {
    let isOpen = DispatchGroup()
    DispatchQueue.global(qos: .userInteractive).async(group: isOpen) { [screen] in _ = screen.opens() }
    // One that is only just starting does not hear it the first time.
    repeat { app.hide() } while isOpen.wait(timeout: .now() + 0.01) == .timedOut
    if let desktop = screen.desktop { Desktops.give(app.processIdentifier, to: desktop) }
  }
  /// On some systems what draws a panel takes the keyboard as soon as it shows, from whoever has it.
  private func guardsPanels() {
    let (guests, had) = lock.withLock { (self.guests.values.map(\.run.pid), self.had.compactMap { Run(name: $0)?.pid }) }
    let front = frontPid()
    // Nothing stands on the way of the keys of a person who is there.
    let now = drawers.all(for: guests + had.filter { $0 != front && !guests.contains($0) })
    for (pid, app) in now { keys.stands(at: pid, drawingFor: app) }
    for gone in kept.subtracting(now.map(\.pid)) { keys.leaves(gone) }
    lock.withLock { kept = Set(now.map(\.pid)) }
  }
  func expects(_ run: Run, begunBy parent: String? = nil) {
    guard screen.frame != nil else { return }
    keys.stands(at: run.pid)
    lock.withLock {
      if guests[run.name] == nil { guests[run.name] = Guest(run: run, parent: parent, isComing: true) }
      (stirred, closing) = (uptime(), nil)
      lock.broadcast()
    }
  }
  /// Not for the main thread: a display takes its time to come.
  /// `forWindow`: one that shows none is asked for one, as when a person clicks it in the dock.
  func takes(_ run: Run, forWindow: Bool) -> Staged {
    let known = lock.withLock { () -> Guest? in
      let end = Date(timeIntervalSinceNow: 8)
      while going.contains(run.name), lock.wait(until: end) {}
      return guests[run.name]
    }
    if let known, !known.isComing {
      lock.withLock {
        guests[run.name]?.leaves = nil
        guests[run.name]?.wanted = soon()
      }
      return .staged
    }
    guard Run(name: run.name) != nil else { return .gone }
    let app = asked(run)
    guard known != nil || frontPid() != run.pid && visible(run.pid).isEmpty else { return .inPlace }
    guard let frame = screen.opens(), known != nil || hides(app) else { return .inPlace }
    keys.stands(at: run.pid)
    var guest = known ?? Guest(run: run)
    guest.isComing = false
    if known == nil { notes(&guest) }
    if let desktop = screen.desktop { Desktops.give(run.pid, to: desktop) }
    moves(&guest, onto: frame)
    lock.withLock {
      (guests[run.name], stirred, closing) = (guest, uptime(), nil)
      lock.broadcast()
    }
    keeps()
    seat.shows(run.pid, for: 1.5)
    seat.acts(on: run.pid)
    AXUIElementSetAttributeValue(app, kAXHiddenAttribute as CFString, kCFBooleanFalse)
    if !wakes(run, app), forWindow {
      opensAgain(run, app)
    }
    return .staged
  }

  /// One that takes itself for awake already, as it was before it was hidden, is not woken by being told so again.
  private func wakes(_ run: Run, _ app: AXUIElement) -> Bool {
    guard let first = windows(of: app).first, let number = numberOf(first), let box = try? Box(first)?.frame else { return false }
    let aim = Aim(pid: run.pid, window: number, bounds: box)
    aim.rests()
    usleep(10_000)
    aim.becomesKey()
    return true
  }
  /// Some make no window while they start hidden, and one of the person's may have had its last closed.
  private func opensAgain(_ run: Run, _ app: AXUIElement) {
    let shows = { [self] in !windows(of: app).isEmpty }
    guard !waits(0.4, shows), let place = NSRunningApplication(processIdentifier: run.pid)?.bundleURL else { return }
    let quietly = NSWorkspace.OpenConfiguration()
    quietly.activates = false
    quietly.addsToRecentItems = false
    stirs()
    seat.shows(run.pid, for: 5)
    NSWorkspace.shared.openApplication(at: place, configuration: quietly)
    _ = waits(3, shows)
  }
  private func waits(_ seconds: Double, _ so: () -> Bool) -> Bool {
    let until = uptime() + seconds
    while uptime() < until { if so() { return true }; usleep(20_000) }
    return so()
  }

  /// Those whose windows an agent has now; one that nobody has any more goes back.
  func wants(_ runs: [String]) {
    lock.withLock {
      had = Set(runs)
      for run in runs { guests[run]?.wanted = .distantPast }
    }
    DispatchQueue.global(qos: .userInitiated).async(execute: unwanted)
  }
  private func unwanted() {
    let over = lock.withLock {
      guests.values.filter { one in one.parent.map { guests[$0] == nil } ?? true && !had.contains(one.parent ?? one.run.name) && one.wanted < Date() }
    }
    for one in over { returns(one.run.name, isPersons: false) }
  }
  func endsAll() { for run in lock.withLock({ Array(guests.keys) }) { returns(run, isPersons: false, isLast: true) } }

  /// What a helper before this one left there: the system has put it before the person by now.
  func recalls() {
    guard let place, let kept = try? Data(contentsOf: place) else { return }
    for one in (try? JSONDecoder().decode([Kept].self, from: kept)) ?? [] {
      guard let run = Run(name: one.run), frontPid() != run.pid else { continue }
      let app = asked(run)
      _ = hides(app)
      if let desktop = screen.desktop(at: one.windows.values.first) { Desktops.give(run.pid, to: desktop) }
      for window in windows(of: app) { if let number = numberOf(window), let was = one.windows[number] { puts(window, was) } }
    }
    try? FileManager.default.removeItem(at: place)
  }

  /// `isLast`: the screen goes, and whatever is on it goes back as it is.
  private func returns(_ name: String, isPersons: Bool, isLast: Bool = false) {
    let found = lock.withLock { () -> Guest? in
      guard let guest = guests.removeValue(forKey: name) else { return nil }
      going.insert(name)
      return guest
    }
    guard let guest = found else { return }
    defer {
      lock.withLock {
        going.remove(name)
        lock.broadcast()
      }
    }
    for one in children(of: guest.run) { returns(one.name, isPersons: false, isLast: isLast) }
    let app = asked(guest.run)
    if !isPersons, !hides(app), !isLast {
      // Back on the desktop of the person it would stand before them.
      AXUIElementSetAttributeValue(app, kAXHiddenAttribute as CFString, kCFBooleanFalse)
      return lock.withLock {
        guests[name] = guest
        guests[name]?.leaves = uptime() + 2
      }
    }
    keys.leaves(guest.run.pid)
    for (window, wasTold) in guest.drawing where wasTold { _ = Desktops.tells(window, whenCovered: true) }
    let (own, home) = (screen.frame ?? .zero, screen.persons.first { $0.origin == .zero } ?? .zero)
    if let desktop = screen.desktop(at: guest.moved.values.compactMap(\.was).first) { Desktops.give(guest.run.pid, to: desktop) }
    for one in guest.moved.values {
      guard one.was == nil, let now = (try? Box(one.window))?.frame else { puts(one.window, one.was ?? .zero); continue }
      // Opened here, it goes to the same place of the main display.
      puts(one.window, slot(now.size, in: home, beside: []).offsetBy(dx: (now.minX - own.minX) / 4, dy: (now.minY - own.minY) / 4))
    }
    lock.withLock { if guests.isEmpty { closing = Date(timeIntervalSinceNow: Self.linger) } }
    keeps()
  }

  private func looks() {
    guardsPanels()
    if let closing = lock.withLock({ guests.isEmpty ? closing : nil }) {
      guard Date() > closing else { return }
      let isHeld = screen.isHeld
      if !isHeld { screen.closes() }
      lock.withLock { if guests.isEmpty { self.closing = isHeld ? Date(timeIntervalSinceNow: Self.linger) : nil } }
      return
    }
    unwanted()
    let (front, all) = (frontPid(), lock.withLock { Array(guests.values) })
    if screen.persons != persons { (persons, changed) = (screen.persons, uptime()) }
    if screen.isAlone { return comesAgain(all) }
    screen.follows()
    adopts()
    guard let frame = screen.frame else {
      for one in all { returns(one.run.name, isPersons: false) }
      return
    }
    if !all.contains(where: { $0.run.pid == front }) { home = front }
    for var guest in all {
      guard Run(name: guest.run.name) != nil else {
        lock.withLock { _ = guests.removeValue(forKey: guest.run.name) }
        keys.leaves(guest.run.pid)
        continue
      }
      if let at = guest.leaves, uptime() > at { returns(guest.run.name, isPersons: false); continue }
      let before = guest.moved.count
      let isAstray = !visible(guest.run.pid).isEmpty
      if guest.isComing || !guest.isGiven || isAstray, let desktop = screen.desktop {
        Desktops.give(guest.run.pid, to: desktop)
        guest.isGiven = !guest.moved.isEmpty
        if guest.isComing { insists(&guest, on: desktop) }
      }
      if isAstray || hasNew(&guest) { moves(&guest, onto: frame) }
      if guest.isComing, guest.parent != nil, !guest.moved.isEmpty {
        guest.isComing = false
        _ = wakes(guest.run, asked(guest.run))
      }
      draws(&guest, over: frame)
      guest.frontSince = isTheirs(guest.run.pid, front) ? guest.frontSince ?? uptime() : nil
      if let since = guest.frontSince, uptime() - since > 0.4 { returns(guest.run.name, isPersons: true); continue }
      lock.withLock {
        // It may have been brought here meanwhile: what is known of its windows since then stands.
        guests[guest.run.name]?.moved.merge(guest.moved) { known, _ in known }
        if guest.parent != nil { guests[guest.run.name]?.isComing = guest.isComing }
        guests[guest.run.name]?.isGiven = guest.isGiven
        guests[guest.run.name]?.frontSince = guest.frontSince
        guests[guest.run.name]?.out = guest.out
        guests[guest.run.name]?.drawing = guest.drawing
        guests[guest.run.name]?.bare = guest.bare
        guests[guest.run.name]?.spread = guest.spread
        guests[guest.run.name]?.asked = guest.asked
        guests[guest.run.name]?.seen = guest.seen
        guests[guest.run.name]?.sizes = guest.sizes
      }
      if guest.moved.count != before { keeps() }
    }
  }

  /// One given to this desktop just as it came to the front is taken to be there, and its window stays where it was: it is given
  /// to that of the person and here again.
  private func insists(_ guest: inout Guest, on desktop: UInt64) {
    guard guest.parent != nil, guest.moved.isEmpty, let window = visible(guest.run.pid).first else { return guest.out = nil }
    let since = guest.out ?? uptime()
    guest.out = since
    guard uptime() - since > 0.05, let theirs = screen.desktop(at: window.frame), theirs != desktop else { return }
    Desktops.give(guest.run.pid, to: theirs)
    Desktops.give(guest.run.pid, to: desktop)
    guest.out = nil
  }

  /// Whatever is watched is given back at once: one that stays there is where the person went. While nothing is, one that came
  /// without a touch of theirs came by itself, as some do that take long to start.
  private func isTheirs(_ guest: pid_t, _ front: pid_t) -> Bool {
    guard front == guest else { return false }
    let known = seat.whereabouts()
    guard known == 0, let home, isRunning(home), !seat.isPersonAtIt() else { return known == 0 || known == guest }
    seat.shows(guest, for: 1.5, from: home)
    return false
  }

  /// The windows of the person are on this screen since their last display went. Without it the system finds them another place,
  /// and once a display stands for theirs it may come again, with whoever was on it.
  private func comesAgain(_ all: [Guest]) {
    lock.withLock { isMoving = true }
    defer { lock.withLock { isMoving = false; lock.broadcast() } }
    Turn.none(within: 3) {
      for one in all { returns(one.run.name, isPersons: false, isLast: true) }
      screen.closes()
      usleep(700_000)
      for one in all where Run(name: one.run.name) != nil {
        // The system may still be putting its windows elsewhere, and then it is not out of sight in time.
        for _ in 0..<3 where takes(one.run, forWindow: false) != .staged { usleep(300_000) }
        lock.withLock {
          guests[one.run.name]?.wanted = one.wanted
          guests[one.run.name]?.sizes = one.sizes
          for (number, known) in one.moved { guests[one.run.name]?.moved[number]?.was = known.was }
        }
      }
      // Those that came last may have put the first to sleep again.
      usleep(300_000)
      for one in all { _ = wakes(one.run, asked(one.run)) }
    }
    changed = uptime()
  }

  /// One that came where nobody looks is to be known all the same. Some are no windows to whoever asks the application.
  private func hasNew(_ guest: inout Guest) -> Bool {
    let new = inOrder().filter { $0.pid == guest.run.pid && guest.moved[$0.id] == nil && guest.asked[$0.id, default: 0] < 20 }
    for one in new { guest.asked[one.id, default: 0] += 1 }
    return !new.isEmpty
  }
  private func goes(_ window: AXUIElement, _ number: CGWindowID, _ size: CGSize, onto frame: CGRect) {
    puts(window, slot(size, in: frame, beside: inOrder().filter { $0.id != number && frame.intersects($0.frame) }.map(\.frame)))
  }
  /// From here on they do not hear that they are covered. One that lies under others has to hear first that it does not, and
  /// an engine of pages reckons for itself which of its own are hidden: such a one goes elsewhere. It is never brought up, for
  /// then the application would take what is being written for that window. One only just coming may not move at once.
  private func draws(_ guest: inout Guest, over frame: CGRect) {
    let order = inOrder()
    for (at, one) in order.enumerated() where one.pid == guest.run.pid && frame.intersects(one.frame) {
      if let was = guest.sizes[one.id], uptime() - changed < 6, let window = guest.moved[one.id]?.window,
        one.frame.width * one.frame.height < was.width * was.height / 4
      {
        // Where there was no display at all, the system makes them as small as that, at once or some seconds after.
        goes(window, one.id, was, onto: frame)
        continue
      }
      if guest.seen.updateValue(one.frame.size, forKey: one.id) == one.frame.size { guest.sizes[one.id] = one.frame.size }
      let isTold = guest.drawing[one.id] == nil
      let isUnderOwn = order[..<at].contains { $0.pid == one.pid && $0.frame.contains(one.frame) }
      if isUnderOwn || isTold && isCovered(one, by: order[..<at]) {
        guest.bare[one.id] = nil
        guard let window = guest.moved[one.id]?.window, guest.spread[one.id, default: 0] < 20 else { continue }
        guest.spread[one.id, default: 0] += 1
        goes(window, one.id, one.frame.size, onto: frame)
      } else if isTold {
        if guest.bare[one.id]?.frame != one.frame { guest.bare[one.id] = (one.frame, uptime()) }
        // Told no more before it has heard that it can be seen again, an engine of pages takes it for hidden for good.
        if let bare = guest.bare[one.id], uptime() - bare.since > 0.5 {
          guest.drawing[one.id] = Desktops.tells(one.id, whenCovered: false)
        }
      }
    }
  }
  private func moves(_ guest: inout Guest, onto frame: CGRect) {
    for window in windows(of: asked(guest.run)) {
      guard let number = numberOf(window), let now = try? Box(window)?.frame, isUp(window) else { continue }
      let isHere = frame.contains(CGPoint(x: now.midX, y: now.midY))
      // Told of once: where it was before it ever came here is where it goes back to. An application may remember a place
      // that no display of the person has.
      if guest.moved[number] == nil { guest.moved[number] = Moved(window: window, was: isPersons(now) ? now : nil) }
      if isHere { continue }
      goes(window, number, now.size, onto: frame)
    }
  }
  private func isPersons(_ box: CGRect) -> Bool {
    screen.persons.contains { $0.contains(CGPoint(x: box.midX, y: box.midY)) }
  }
  private func notes(_ guest: inout Guest) {
    for window in windows(of: asked(guest.run)) where isUp(window) {
      if let number = numberOf(window), let was = (try? Box(window))?.frame { guest.moved[number] = Moved(window: window, was: was) }
    }
  }
  private func isUp(_ window: AXUIElement) -> Bool {
    (try? attribute(window, kAXMinimizedAttribute)) as? Bool != true
  }
  private func puts(_ window: AXUIElement, _ box: CGRect) {
    var (at, size) = (box.origin, box.size)
    if let at = AXValueCreate(.cgPoint, &at) { AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, at) }
    guard let now = try? Box(window)?.frame.size, now != size, let size = AXValueCreate(.cgSize, &size) else { return }
    AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, size)
  }
  /// The windows of an application that are on a display of the person, also deep under theirs.
  private func visible(_ pid: pid_t) -> [Shown] {
    let persons = screen.persons
    return inOrder(onAnyLayer: true).filter { one in
      one.pid == pid && one.frame.width > 1 && one.frame.height > 1 && persons.contains { $0.intersects(one.frame) }
    }
  }
  private func hides(_ app: AXUIElement) -> Bool {
    AXUIElementSetAttributeValue(app, kAXHiddenAttribute as CFString, kCFBooleanTrue)
    var pid: pid_t = 0
    AXUIElementGetPid(app, &pid)
    // It says that it is hidden before its windows are gone, and they would go to another desktop in sight.
    for _ in 0..<50 {
      if (try? attribute(app, kAXHiddenAttribute)) as? Bool == true, !inOrder(onAnyLayer: true).contains(where: { $0.pid == pid && $0.frame.width > 1 }) { return true }
      usleep(10_000)
    }
    return false
  }
  /// Asked beside what is under way there, for a window must not wait for a step to be over.
  private func asked(_ run: Run) -> AXUIElement {
    let app = AXUIElementCreateApplication(run.pid)
    AXUIElementSetMessagingTimeout(app, 0.5)
    return app
  }
  private func windows(of app: AXUIElement) -> [AXUIElement] { (try? attribute(app, kAXWindowsAttribute)) as? [AXUIElement] ?? [] }
  private func keeps() {
    guard let place else { return }
    let all = lock.withLock { guests.values.map { Kept(run: $0.run.name, windows: $0.moved.compactMapValues(\.was)) } }
    if all.isEmpty { try? FileManager.default.removeItem(at: place) } else { try? JSONEncoder().encode(all).write(to: place, options: .atomic) }
  }
}
private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }
