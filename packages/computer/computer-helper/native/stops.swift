import Foundation

/// What keeps the keys back: a batch that is to stop, and the locks of the person, under which there are none at all. Both
/// are set without waiting for anything, and asked before every key.
final class Stops: @unchecked Sendable {
  enum Verdict { case goes, halted, locked }
  private let lock = NSCondition()
  private var halted: [String] = []
  private var busy: Set<String> = []
  private var locks: Set<String> = []
  /// Whoever this program works for is gone. It is no lock of the person: they may still press theirs.
  private var isLeaving = false

  private func judged(_ batch: String) -> Verdict {
    if isLeaving || !locks.isEmpty { return .locked }
    return halted.contains(batch) ? .halted : .goes
  }
  func verdict(_ batch: String) -> Verdict { lock.withLock { judged(batch) } }

  /// Whether it may begin; one that begins is waited for by `rests`.
  func begins(_ batch: String) -> Verdict {
    lock.withLock {
      let verdict = judged(batch)
      if verdict == .goes { busy.insert(batch) }
      return verdict
    }
  }
  func ends(_ batch: String) {
    lock.withLock {
      busy.remove(batch)
      lock.broadcast()
    }
  }

  func halt(_ batch: String) {
    lock.withLock {
      // Whoever asks for a stop asks for no step of that batch after it, so the old ones may be forgotten.
      halted = halted.suffix(63) + [batch]
    }
  }
  /// Waits until no key of the batch can come any more.
  func rests(_ batch: String) {
    lock.withLock { while busy.contains(batch) { lock.wait() } }
  }

  /// No key begins after this; answers once the one under way is up again, or when that takes too long to wait for.
  func endsAll(until: Date) {
    lock.withLock {
      isLeaving = true
      while !busy.isEmpty, lock.wait(until: until) {}
    }
  }

  var marks: [String] { lock.withLock { locks.sorted() } }
  func mark(_ name: String) { lock.withLock { _ = locks.insert(name) } }
  func clear(_ name: String) { lock.withLock { _ = locks.remove(name) } }
}

/// Sees to it and goes. While this program is there no other may do anything at the desktop: once its time is over it goes all
/// the same, and the next one sees to what it left.
func goes(within seconds: Double, _ first: () -> Void) -> Never {
  Thread.detachNewThread {
    Thread.sleep(forTimeInterval: seconds)
    _exit(0)
  }
  first()
  _exit(0)
}

/// The locks nobody else has written down yet, on a disk of this program's own: it is pressed also while the server hangs.
struct LockBox {
  private let place: URL?
  init(_ path: String?) { place = path.map { URL(fileURLWithPath: $0) } }

  var all: [String] {
    guard let place, let kept = try? Data(contentsOf: place) else { return [] }
    // One that nobody can read was put there by somebody who stopped everything.
    return (try? JSONDecoder().decode([String].self, from: kept)) ?? ["all-unreadable"]
  }
  /// Whether it is on the disk now.
  func put(_ name: String) -> Bool { write(all.filter { $0 != name } + [name]) }
  func take(_ name: String) { _ = write(all.filter { $0 != name }) }

  private func write(_ names: [String]) -> Bool {
    guard let place else { return false }
    do {
      if names.isEmpty {
        if FileManager.default.fileExists(atPath: place.path) { try FileManager.default.removeItem(at: place) }
      } else {
        try FileManager.default.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(names).write(to: place, options: .atomic)
      }
      return true
    } catch {
      fputs("the locks could not be kept: \((error as NSError).domain) \((error as NSError).code)\n", stderr)
      return false
    }
  }
}

/// Where a button went down that stays so for a while, or which key did, on the disk until it is up: when this program is
/// killed on the way, an application would go on dragging, and the next helper lets go there before it does anything else.
struct Down: Codable {
  let run: String
  let window: UInt32
  let at: CGPoint
  let bounds: CGRect
  /// Of whoever hears the keys there, and which it is.
  var key: Key?
  struct Key: Codable { let pid: pid_t; let code: CGKeyCode }
}
struct DownBox: Sendable {
  private let place: URL?
  init(_ box: String?) { place = box.map { URL(fileURLWithPath: $0 + ".down") } }

  func put(_ down: Down) {
    guard let place else { return }
    try? FileManager.default.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? JSONEncoder().encode(down).write(to: place, options: .atomic)
  }
  func empty() { if let place { try? FileManager.default.removeItem(at: place) } }
  func lifts() {
    guard let place, let kept = try? Data(contentsOf: place) else { return }
    if let down = try? JSONDecoder().decode(Down.self, from: kept), let run = Run(name: down.run) {
      let aim = Aim(pid: down.key?.pid ?? run.pid, window: down.window, bounds: down.bounds)
      if let key = down.key {
        aim.key(key.code, down: false)
        aim.holdsNone()
      } else {
        aim.mouse(.leftMouseUp, at: down.at, count: 1, flags: [])
      }
    }
    empty()
  }
}
