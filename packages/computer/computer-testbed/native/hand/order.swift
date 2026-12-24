// The word of the system itself that a window changed its place in the order: what the witness goes by first, as looking
// again and again can miss what lasts no longer than a frame.
import AppKit

private typealias Heard = @convention(c) (UInt32, UnsafeMutableRawPointer?, Int, UnsafeMutableRawPointer?, Int32) -> Void
private let connection = symbol("SLSMainConnectionID", (@convention(c) () -> Int32).self)
private let register = symbol(
  "SLSRegisterConnectionNotifyProc",
  (@convention(c) (Int32, Heard, UInt32, UnsafeMutableRawPointer?) -> Int32).self)
private let request = symbol(
  "SLSRequestNotificationsForWindows", (@convention(c) (Int32, UnsafePointer<UInt32>, Int32) -> Int32).self)
private let reordered: UInt32 = 808

final class OrderNews: @unchecked Sendable {
  private nonisolated(unsafe) static var tell: (UInt32) -> Void = { _ in }
  private var known: Set<UInt32> = []

  init(_ tell: @escaping (UInt32) -> Void) {
    OrderNews.tell = tell
    let heard: Heard = { _, data, length, _, _ in
      var window: UInt32 = 0
      if let data, length >= 4 { memcpy(&window, data, 4) }
      OrderNews.tell(window)
    }
    let answer = connection.flatMap { mine in register.map { $0(mine(), heard, reordered, nil) } }
    log.write("registered", ["answer": Int(answer ?? -1)])
  }
  /// The system tells only of windows it was asked about, so each new one has to be asked for. On the main thread only.
  func follow(_ ids: [UInt32]) {
    guard !Set(ids).isSubset(of: known), let connection, let request else { return }
    known = Set(ids)
    log.write("subscribed", ["windows": ids.count, "answer": Int(request(connection(), ids, Int32(ids.count)))])
  }
}
