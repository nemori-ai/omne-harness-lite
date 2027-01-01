// Applications on the screen of the person that were woken for a step. Each stays so for a while after it: what comes up only
// for as long as its window has the keyboard, such as a list of what may be found, would be gone before the next step.
import AppKit

final class Woken: @unchecked Sendable {
  /// Nineteen of twenty steps come sooner after the one before.
  private static let seconds = 20.0
  private let lock = NSLock()
  private var all: [pid_t: (aim: Aim, until: Double)] = [:]
  private var beat: DispatchSourceTimer?
  private let seat: SeatWatch
  init(_ seat: SeatWatch) { self.seat = seat }

  /// A step begins there: until it is over nobody lets the application rest. Which window had the keyboard, where it is awake.
  func takes(_ pid: pid_t) -> Aim? { lock.withLock { all.removeValue(forKey: pid) }?.aim }
  func has(_ pid: pid_t) -> Bool { lock.withLock { all[pid] != nil } }
  func keeps(_ aim: Aim) {
    seat.staysAwake(aim.pid, for: Self.seconds)
    lock.withLock {
      all[aim.pid] = (aim, ProcessInfo.processInfo.systemUptime + Self.seconds)
      guard beat == nil else { return }
      let timer = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
      timer.schedule(deadline: .now() + 0.5, repeating: .milliseconds(500))
      timer.setEventHandler { [self] in rests(after: ProcessInfo.processInfo.systemUptime) }
      beat = timer
      timer.resume()
    }
  }
  func endsAll() { rests(after: .infinity) }

  private func rests(after now: Double) {
    let front = frontPid()
    let over = lock.withLock { () -> [Aim] in
      // Where the person is by now it is awake for them.
      all[front] = nil
      let over = all.values.filter { $0.until <= now }.map(\.aim)
      for aim in over { all[aim.pid] = nil }
      if all.isEmpty { beat?.cancel(); beat = nil }
      return over
    }
    for aim in over {
      aim.rests()
      seat.staysAwake(aim.pid, for: 0)
    }
  }
}
