// The pointer an agent has in a window, or a person in the picture of one. An application hears from the window server alone
// that a pointer came into a window, by a number the server gave that window; moves are nothing to it before that. Nobody else
// is told the number, but every program takes its numbers from a row that is handed to it once, one row after another: what is
// looked for lies between the row handed out before the application began and the one handed out now.
import AppKit

private let newConnection: (@convention(c) (Int32, UnsafeMutablePointer<Int32>) -> Int32)? = skyLight("SLSNewConnection")
private let releaseConnection: (@convention(c) (Int32) -> Int32)? = skyLight("SLSReleaseConnection")
private let newWindow: (@convention(c) (Int32, Int32, Float, Float, CFTypeRef, UnsafeMutablePointer<CGWindowID>) -> Int32)? = skyLight("SLSNewWindow")
private let releaseWindow: (@convention(c) (Int32, CGWindowID) -> Int32)? = skyLight("SLSReleaseWindow")
private let addRegion: (@convention(c) (Int32, CGWindowID, Int, CFTypeRef) -> UInt64)? = skyLight("SLSAddTrackingRegion")
private let newRegion: (@convention(c) (UnsafePointer<CGRect>, UnsafeMutablePointer<Unmanaged<CFTypeRef>?>) -> Int32)? = skyLight("CGSNewRegionWithRect")
private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }

/// The first number of a row that nobody else has, as a program that only just came would get it.
private func newRow() -> Int? {
  var (box, region, own, window) = (CGRect(x: 0, y: 0, width: 1, height: 1), Unmanaged<CFTypeRef>?.none, Int32(0), CGWindowID(0))
  guard let newConnection, let releaseConnection, let newWindow, let releaseWindow, let addRegion, newRegion?(&box, &region) == 0,
    let shape = region?.takeRetainedValue(), newConnection(0, &own) == 0
  else { return nil }
  defer { _ = releaseConnection(own) }
  // It is never shown.
  guard newWindow(own, 2, 0, 0, shape, &window) == 0 else { return nil }
  defer { _ = releaseWindow(own, window) }
  return Int(addRegion(own, window, 0, shape))
}

final class Pointers: @unchecked Sendable {
  private struct Rest { let aim: Aim; let at: CGPoint; let until: Double }
  /// So many numbers are tried and no more.
  private static let most = 20_000
  private let lock = NSLock()
  private var rows: [(at: Date, first: Int)] = []
  private var inside: Set<CGWindowID> = []
  private var resting: [CGWindowID: Rest] = [:]
  private let queue = DispatchQueue(label: "pointer", qos: .userInteractive)
  private var beat: DispatchSourceTimer?
  /// Where it was put last in a window that is only drawn, for each application.
  private var drawn: [pid_t: (window: CGWindowID, at: CGPoint)] = [:]

  init() {
    marks()
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: nil) { [weak self] _ in
      self?.queue.async { self?.marks() }
    }
  }
  /// What begins after this has its numbers after these.
  func marks() {
    let at = Date()
    if let first = newRow() { lock.withLock { rows.append((at, first)) } }
  }

  /// The pointer goes to a place in the window and stays there until it is wanted elsewhere: an application asks where the
  /// pointer of the person is whenever something in its window moves, so it is told again and again.
  func comes(_ aim: Aim, _ at: CGPoint, _ go: () throws -> Void = {}) throws {
    try enters(aim, at, go)
    aim.mouse(.mouseMoved, at: at, count: 0, flags: [])
    lock.withLock {
      resting[aim.window] = Rest(aim: aim, at: at, until: uptime() + 60)
      guard beat == nil else { return }
      let timer = DispatchSource.makeTimerSource(queue: queue)
      timer.schedule(deadline: .now(), repeating: .milliseconds(10))
      timer.setEventHandler { [self] in beats() }
      beat = timer
      timer.resume()
    }
  }
  /// What only draws goes by where it was told that the pointer is, also for a key. Whatever is pressed there takes that away,
  /// and so does what wakes it: it is told again before each key.
  func puts(_ aim: Aim, _ at: CGPoint) {
    lock.withLock { drawn = drawn.filter { isRunning($0.key) }.merging([aim.pid: (aim.window, at)]) { $1 } }
    aim.mouse(.mouseMoved, at: at, count: 0, flags: [])
  }
  func putsAgain(_ aim: Aim) {
    guard let last = lock.withLock({ drawn[aim.pid] }), last.window == aim.window else { return }
    aim.mouse(.mouseMoved, at: last.at, count: 0, flags: [])
  }
  /// It is wanted elsewhere in the window.
  func moves(_ window: CGWindowID) { lock.withLock { resting[window] = nil } }
  func isIn(_ window: CGWindowID) -> Bool { lock.withLock { inside.contains(window) } }
  func leaves(_ aim: Aim) {
    guard lock.withLock({ resting[aim.window] = nil; return inside.contains(aim.window) }) else { return }
    aim.mouse(.mouseMoved, at: CGPoint(x: -5, y: -5), count: 0, flags: [])
  }

  private func beats() {
    let (now, over) = lock.withLock { () -> ([Rest], [Rest]) in
      let over = resting.filter { $0.value.until < uptime() }
      for window in over.keys { resting[window] = nil }
      if resting.isEmpty { beat?.cancel(); beat = nil }
      return (Array(resting.values), Array(over.values))
    }
    for one in now { one.aim.mouse(.mouseMoved, at: one.at, count: 0, flags: []) }
    for one in over { leaves(one.aim) }
  }
  private func enters(_ aim: Aim, _ at: CGPoint, _ go: () throws -> Void) throws {
    guard !isIn(aim.window) else { return }
    let began = NSRunningApplication(processIdentifier: aim.pid)?.launchDate ?? .distantPast
    // One that was there before this program is not told to anybody: its numbers may be any.
    guard let from = lock.withLock({ rows.last { $0.at < began }?.first }), let now = newRow() else { throw Unable.notTheKeyWindow }
    for (sent, number) in (from...max(from, min(now, from + Self.most))).enumerated() {
      // An application loses what comes faster than it takes it.
      if sent % 500 == 499 { usleep(5_000); try go() }
      aim.enters(number, at: at)
    }
    _ = lock.withLock { inside.insert(aim.window) }
  }
}
