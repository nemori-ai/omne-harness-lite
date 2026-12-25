// The applications whose windows are on the screen of the agents. One that has a window a person can see stays where it is;
// any other goes there hidden, shows itself there, and is hidden again before its windows go back to where they were.
import AppKit
import ApplicationServices

/// Where a window goes on the screen: side by side while there is room, then each a little further down than the last.
func slot(_ nth: Int, _ size: CGSize, in screen: CGRect) -> CGRect {
  let room = screen.insetBy(dx: 20, dy: 40)
  let fitted = CGSize(width: min(size.width, room.width), height: min(size.height, room.height))
  let (column, row, round) = (nth % 2, nth / 2 % 2, CGFloat(nth / 4))
  let at = CGPoint(
    x: room.minX + CGFloat(column) * room.width / 2 + round * 40, y: room.minY + CGFloat(row) * room.height / 2 + round * 40)
  let last = CGPoint(x: room.maxX - fitted.width, y: room.maxY - fitted.height)
  return CGRect(origin: CGPoint(x: min(at.x, last.x), y: min(at.y, last.y)), size: fitted)
}

enum Staged: String { case staged, inPlace = "in-place", gone }

private struct Moved { let window: AXUIElement; let was: CGRect }
private struct Guest {
  let run: Run
  var moved: [CGWindowID: Moved] = [:]
  var frontSince: Double?
  /// Started here a moment ago, and not shown yet: whatever comes of it is for the screen of the agents.
  var isComing = false
  var wanted = Date(timeIntervalSinceNow: 60)
}
/// On a disk while they are there: were this program killed, the system would put their windows before the person.
private struct Kept: Codable { let run: String; let windows: [UInt32: CGRect] }

final class Stage: @unchecked Sendable {
  let screen = OwnScreen()
  private let lock = NSCondition()
  private var guests: [String: Guest] = [:]
  private var placed = 0
  private var stirred = 0.0
  private var closing: Date?
  private let seat: SeatWatch
  private let place: URL?

  init(_ seat: SeatWatch, _ box: String?) {
    (self.seat, place) = (seat, box.map { URL(fileURLWithPath: $0 + ".stage") })
    let watch = Thread { [self] in
      while true {
        let isIdle = lock.withLock { () -> Bool in
          while guests.isEmpty, closing == nil { lock.wait() }
          return uptime() - stirred > 3
        }
        autoreleasepool(invoking: looks)
        usleep(isIdle ? 100_000 : 8_000)
      }
    }
    watch.qualityOfService = .userInteractive
    watch.start()
    seat.onAct = { [weak self] in self?.stirs() }
    seat.unseen = { [screen] in screen.frame }
  }

  /// Something is done there just now, of which a window may come.
  func stirs() { lock.withLock { stirred = uptime() } }
  func has(_ run: Run) -> Bool { lock.withLock { guests[run.name] != nil } }

  func expects(_ run: Run) {
    guard screen.frame != nil else { return }
    lock.withLock {
      if guests[run.name] == nil { guests[run.name] = Guest(run: run, isComing: true) }
      (stirred, closing) = (uptime(), nil)
      lock.broadcast()
    }
  }
  /// Not for the main thread: a display takes its time to come.
  func takes(_ run: Run) -> Staged {
    let known = lock.withLock { guests[run.name] }
    if let known, !known.isComing { return .staged }
    guard Run(name: run.name) != nil else { return .gone }
    let app = asked(run)
    guard known != nil || frontPid() != run.pid && visible(run.pid).isEmpty else { return .inPlace }
    guard let frame = screen.opens(), known != nil || hides(app) else { return .inPlace }
    var guest = known ?? Guest(run: run)
    guest.isComing = false
    moves(&guest, onto: frame)
    lock.withLock {
      (guests[run.name], stirred, closing) = (guest, uptime(), nil)
      lock.broadcast()
    }
    keeps()
    seat.acts(on: run.pid)
    AXUIElementSetAttributeValue(app, kAXHiddenAttribute as CFString, kCFBooleanFalse)
    // It keeps the keyboard of its application from now on: where that window is, the next ones come.
    if let first = windows(of: app).first, let number = numberOf(first), let box = try? Box(first)?.frame {
      Aim(pid: run.pid, window: number, bounds: box, hands: Aim.hands()).becomesKey()
    }
    return .staged
  }

  /// Those whose windows an agent has now; one that nobody has any more goes back.
  func wants(_ runs: [String]) {
    let over = lock.withLock { () -> [Guest] in
      for run in runs { guests[run]?.wanted = .distantPast }
      return guests.values.filter { !runs.contains($0.run.name) && $0.wanted < Date() }
    }
    DispatchQueue.global(qos: .userInitiated).async { [self] in for one in over { returns(one.run.name, isPersons: false) } }
  }
  func endsAll() { for run in lock.withLock({ Array(guests.keys) }) { returns(run, isPersons: false) } }

  /// What a helper before this one left there: the system has put it before the person by now.
  func recalls() {
    guard let place, let kept = try? Data(contentsOf: place) else { return }
    for one in (try? JSONDecoder().decode([Kept].self, from: kept)) ?? [] {
      guard let run = Run(name: one.run), frontPid() != run.pid else { continue }
      let app = asked(run)
      _ = hides(app)
      for window in windows(of: app) { if let number = numberOf(window), let was = one.windows[number] { puts(window, was) } }
    }
    try? FileManager.default.removeItem(at: place)
  }

  private func returns(_ name: String, isPersons: Bool) {
    guard let guest = lock.withLock({ guests.removeValue(forKey: name) }) else { return }
    let app = asked(guest.run)
    if !isPersons { _ = hides(app) }
    for one in guest.moved.values { puts(one.window, one.was) }
    lock.withLock { if guests.isEmpty { closing = Date(timeIntervalSinceNow: 20) } }
    keeps()
  }

  private func looks() {
    if let closing = lock.withLock({ guests.isEmpty ? closing : nil }) {
      if Date() > closing {
        screen.closes()
        lock.withLock { self.closing = nil }
      }
      return
    }
    let (front, all) = (frontPid(), lock.withLock { Array(guests.values) })
    guard let frame = screen.frame else {
      for one in all { returns(one.run.name, isPersons: false) }
      return
    }
    for var guest in all {
      guard Run(name: guest.run.name) != nil else {
        lock.withLock { _ = guests.removeValue(forKey: guest.run.name) }
        continue
      }
      let before = guest.moved.count
      if !visible(guest.run.pid).isEmpty { moves(&guest, onto: frame) }
      // Whatever a step of an agent brings forward is given back at once: one that stays there is where the person went.
      guest.frontSince = front == guest.run.pid ? guest.frontSince ?? uptime() : nil
      if let since = guest.frontSince, uptime() - since > 0.4 { returns(guest.run.name, isPersons: true); continue }
      lock.withLock {
        guests[guest.run.name]?.moved = guest.moved
        guests[guest.run.name]?.frontSince = guest.frontSince
      }
      if guest.moved.count != before { keeps() }
    }
  }

  private func moves(_ guest: inout Guest, onto frame: CGRect) {
    for window in windows(of: asked(guest.run)) {
      guard let number = numberOf(window), let was = try? Box(window)?.frame,
        !frame.contains(CGPoint(x: was.midX, y: was.midY)), isUp(window)
      else { continue }
      // Told of once: where it was before it ever came here is where it goes back to.
      if guest.moved[number] == nil { guest.moved[number] = Moved(window: window, was: was) }
      let nth = lock.withLock { () -> Int in placed += 1; return placed - 1 }
      puts(window, slot(nth, was.size, in: frame))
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
    for _ in 0..<50 { if (try? attribute(app, kAXHiddenAttribute)) as? Bool == true { return true }; usleep(10_000) }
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
    let all = lock.withLock { guests.values.map { Kept(run: $0.run.name, windows: $0.moved.mapValues(\.was)) } }
    if all.isEmpty { try? FileManager.default.removeItem(at: place) } else { try? JSONEncoder().encode(all).write(to: place, options: .atomic) }
  }
}
private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }
