// The windows of the person stay where they are while a display of ours comes or goes. Every application hears that the
// displays are others now and puts its windows where it thinks they belong: one that reaches over an edge is pulled in.
// Nothing keeps it from that, so what moved is put back at once.
import AppKit
import ApplicationServices

private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }

final class WindowPlaces: @unchecked Sendable {
  private struct Kept {
    let pid: pid_t
    var frame: CGRect
    var window: AXUIElement?
    var tries = 0
    /// Not tried again before this: it may only just have heard, or be shown on its way from one size to the next.
    var next = 0.0
  }
  /// Between one try and the next. They reach over all the time that an application may take, and end: one that puts its window
  /// elsewhere each time has it so.
  private static let pauses = [0.02, 0.05, 0.1, 0.2, 0.4, 0.8, 1.0]
  /// The system goes on telling of it for a while, and some applications take their time.
  private static let seconds = 3.5
  private let lock = NSLock()
  private var kept: [CGWindowID: Kept] = [:]
  private var (until, isWatched) = (0.0, false)

  /// `within`: the displays that are theirs.
  func hold<T>(within displays: [CGRect], _ change: () -> T) -> T {
    let shown = Self.shown(within: displays)
    let known = Self.asked(Set(shown.map(\.pid)))
    lock.withLock {
      for one in shown where kept[one.id] == nil { kept[one.id] = Kept(pid: one.pid, frame: one.frame, window: known[one.id]) }
      until = .infinity
      guard !isWatched, !kept.isEmpty else { return }
      isWatched = true
      let watch = Thread(block: watches)
      watch.qualityOfService = .userInteractive
      watch.start()
    }
    defer { lock.withLock { until = uptime() + Self.seconds } }
    return change()
  }
  /// Waits until those that were to move have moved and stand where they were again.
  func settles() {
    let end = uptime() + 1.5
    var since = uptime()
    while uptime() < end, uptime() - since < 0.7 {
      let now = inOrder()
      if lock.withLock({ now.contains { one in kept[one.id].map { $0.frame != one.frame && $0.tries <= Self.pauses.count } ?? false } }) { since = uptime() }
      usleep(10_000)
    }
  }
  /// One that reaches over an edge is moved whenever a display goes, so none goes for as long as there is one.
  static func reachesOut(_ displays: [CGRect]) -> Bool {
    shown(within: displays).contains { one in !displays.contains { $0.contains(one.frame) } }
  }

  private static func shown(within displays: [CGRect]) -> [Shown] {
    inOrder().filter { one in displays.contains { $0.intersects(one.frame) } }
  }
  /// Before anything moves: an application that is busy with its windows is slow to say which is which.
  private static func asked(_ pids: Set<pid_t>) -> [CGWindowID: AXUIElement] {
    let (lock, all) = (NSLock(), Array(pids))
    nonisolated(unsafe) var known: [CGWindowID: AXUIElement] = [:]
    DispatchQueue.concurrentPerform(iterations: all.count) { at in
      let app = AXUIElementCreateApplication(all[at])
      AXUIElementSetMessagingTimeout(app, 0.2)
      for window in (try? attribute(app, kAXWindowsAttribute)) as? [AXUIElement] ?? [] {
        if let number = numberOf(window) { lock.withLock { known[number] = window } }
      }
    }
    return known
  }

  private func watches() {
    while true {
      autoreleasepool(invoking: looks)
      let isOver = lock.withLock { () -> Bool in
        guard uptime() > until else { return false }
        (kept, isWatched) = ([:], false)
        return true
      }
      if isOver { return }
      usleep(4_000)
    }
  }
  private func looks() {
    let isTheirs = CGEventSource.buttonState(.hidSystemState, button: .left)
    var moved: [pid_t: [(CGWindowID, AXUIElement, CGRect)]] = [:]
    // Those that were too busy to say which is which are asked again.
    var silent: Set<pid_t> = []
    let now = inOrder()
    lock.withLock {
      for one in now {
        guard let was = kept[one.id], was.frame != one.frame else { continue }
        // They have hold of it themselves: where they let go of it is its place.
        if isTheirs { kept[one.id]?.frame = one.frame; continue }
        guard was.tries <= Self.pauses.count, uptime() >= was.next else { continue }
        kept[one.id]?.next = uptime() + (was.tries < Self.pauses.count ? Self.pauses[was.tries] : 0)
        kept[one.id]?.tries += 1
        if let window = was.window { moved[one.pid, default: []].append((one.id, window, was.frame)) } else { silent.insert(one.pid) }
      }
    }
    if !silent.isEmpty {
      let known = Self.asked(silent)
      lock.withLock { for (id, window) in known where kept[id]?.window == nil { kept[id]?.window = window } }
    }
    let all = Array(moved.values)
    DispatchQueue.concurrentPerform(iterations: all.count) { at in for (_, window, frame) in all[at] { Self.puts(window, frame) } }
  }
  /// Its size first: one that is made larger at its place may be pulled in once more.
  private static func puts(_ window: AXUIElement, _ box: CGRect) {
    AXUIElementSetMessagingTimeout(window, 0.3)
    let now = (try? Box(window))?.frame
    // The application may take it to be there while the window server shows it elsewhere, and does nothing when it is asked for
    // what it has: then it is asked for a little less first.
    if let now, now.equalTo(box) { asks(window, CGRect(x: box.minX, y: box.minY + 1, width: box.width, height: box.height - 1), from: now) }
    asks(window, box, from: now)
  }
  private static func asks(_ window: AXUIElement, _ box: CGRect, from now: CGRect?) {
    var (at, size) = (box.origin, box.size)
    if now?.size != size || now?.equalTo(box) == true, let size = AXValueCreate(.cgSize, &size) {
      AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, size)
    }
    if let at = AXValueCreate(.cgPoint, &at) { AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, at) }
  }
}
