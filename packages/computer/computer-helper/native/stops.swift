import Foundation

/// What keeps the keys back: a batch that is to stop, and the locks of the person, under which there are none at all. Both
/// are set without waiting for anything, and asked before every key.
final class Stops: @unchecked Sendable {
  enum Verdict { case goes, halted, locked }
  private let lock = NSCondition()
  private var halted: [String] = []
  private var busy: Set<String> = []
  private var locks: Set<String> = []

  private func judged(_ batch: String) -> Verdict {
    if !locks.isEmpty { return .locked }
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
  func endsAll(within seconds: Double) {
    let until = Date(timeIntervalSinceNow: seconds)
    lock.withLock {
      locks.insert("gone")
      while !busy.isEmpty, lock.wait(until: until) {}
    }
  }

  var marks: [String] { lock.withLock { locks.sorted() } }
  func mark(_ name: String) { lock.withLock { _ = locks.insert(name) } }
  func clear(_ name: String) { lock.withLock { _ = locks.remove(name) } }
}

/// The locks nobody else has written down yet, on a disk of this program's own: it is pressed also while the server hangs.
struct LockBox {
  private let place: URL?
  init(_ path: String?) { place = path.map { URL(fileURLWithPath: $0) } }

  var all: [String] {
    guard let place, let kept = try? Data(contentsOf: place) else { return [] }
    return (try? JSONDecoder().decode([String].self, from: kept)) ?? []
  }
  func put(_ name: String) { write(all.filter { $0 != name } + [name]) }
  func take(_ name: String) { write(all.filter { $0 != name }) }

  private func write(_ names: [String]) {
    guard let place else { return }
    guard !names.isEmpty else {
      try? FileManager.default.removeItem(at: place)
      return
    }
    try? FileManager.default.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? JSONEncoder().encode(names).write(to: place, options: .atomic)
  }
}
