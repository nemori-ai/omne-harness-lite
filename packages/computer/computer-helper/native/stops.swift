import Foundation

/// Which batches are to stop, and which one is at it. A batch is stopped from the thread that listens, so that it waits
/// for nothing; it is asked before every key.
final class Stops: @unchecked Sendable {
  private let lock = NSCondition()
  private var halted: [String] = []
  private var busy: Set<String> = []

  /// False for one that was stopped before it began.
  func begins(_ batch: String) -> Bool {
    lock.withLock {
      guard !halted.contains(batch) else { return false }
      busy.insert(batch)
      return true
    }
  }
  func ends(_ batch: String) {
    lock.withLock {
      busy.remove(batch)
      lock.broadcast()
    }
  }
  func stands(_ batch: String) -> Bool { lock.withLock { !halted.contains(batch) } }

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
}
