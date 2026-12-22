import Foundation

/// The one line to the process that started this host: a socket it inherited, one JSON object a line.
final class Channel {
  private let descriptor: Int32
  private let writing = DispatchQueue(label: "channel.write")

  init?(descriptor: Int32) {
    var status = stat()
    guard fstat(descriptor, &status) == 0, status.st_mode & S_IFMT == S_IFSOCK else { return nil }
    self.descriptor = descriptor
    signal(SIGPIPE, SIG_IGN)
  }

  func listen(_ heard: @escaping (Any) -> Void, closed: @escaping () -> Void) {
    Thread.detachNewThread { [descriptor] in
      var pending = Data()
      var chunk = [UInt8](repeating: 0, count: 65536)
      while true {
        let count = read(descriptor, &chunk, chunk.count)
        if count < 0 && errno == EINTR { continue }
        if count <= 0 { break }
        pending.append(contentsOf: chunk[0..<count])
        while let end = pending.firstIndex(of: 10) {
          let line = pending[pending.startIndex..<end]
          pending = Data(pending[pending.index(after: end)...])
          if let message = try? JSONSerialization.jsonObject(with: line) {
            DispatchQueue.main.async { heard(message) }
          }
        }
      }
      DispatchQueue.main.async(execute: closed)
    }
  }

  func send(_ message: [String: Any], sent: (() -> Void)? = nil) {
    guard var line = try? JSONSerialization.data(withJSONObject: message) else { return }
    line.append(10)
    writing.async { [descriptor] in
      line.withUnsafeBytes { bytes in
        var offset = 0
        while offset < bytes.count {
          let count = write(descriptor, bytes.baseAddress! + offset, bytes.count - offset)
          if count < 0 && errno == EINTR { continue }
          if count <= 0 { break }
          offset += count
        }
      }
      if let sent { DispatchQueue.main.async(execute: sent) }
    }
  }
}
