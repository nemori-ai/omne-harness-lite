import Foundation

func nowNs() -> UInt64 { clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) }

/// One JSON object a line, each with its moment: what every program of the testbed leaves behind.
final class Log: @unchecked Sendable {
  private let handle: FileHandle
  private let lock = NSLock()

  init(_ path: String) {
    FileManager.default.createFile(atPath: path, contents: nil)
    guard let opened = FileHandle(forWritingAtPath: path) else { exit(66) }
    handle = opened
  }

  func write(_ kind: String, _ fields: [String: Any] = [:], at moment: UInt64 = nowNs()) {
    var line = fields
    line["t"] = moment
    line["kind"] = kind
    guard let data = try? JSONSerialization.data(withJSONObject: line, options: [.sortedKeys]) else {
      return
    }
    lock.withLock { handle.write(data + Data("\n".utf8)) }
  }
}

func argument(_ name: String) -> String? {
  let all = CommandLine.arguments
  guard let at = all.firstIndex(of: "--" + name), at + 1 < all.count else { return nil }
  return all[at + 1]
}
func number(_ name: String, _ otherwise: Double) -> Double {
  argument(name).flatMap(Double.init) ?? otherwise
}
let log = Log(argument("log") ?? "/dev/null")
