import Foundation

/// The one line to the process that started this helper: a socket in a directory only this login user can enter, one JSON
/// object a line. Bytes follow the line that says how many there are.
final class Channel: @unchecked Sendable {
  private let descriptor: Int32
  private let writing = DispatchQueue(label: "channel.write")

  init?(path: String) {
    descriptor = socket(AF_UNIX, SOCK_STREAM, 0)
    guard descriptor >= 0 else { return nil }
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let fits = withUnsafeMutableBytes(of: &address.sun_path) { room in
      path.utf8.count < room.count && { room.copyBytes(from: path.utf8); return true }()
    }
    guard fits else { return nil }
    let connected = withUnsafePointer(to: &address) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        connect(descriptor, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
      }
    }
    guard connected == 0 else { return nil }
    signal(SIGPIPE, SIG_IGN)
  }

  func listen(_ heard: @escaping @Sendable (Data) -> Void, closed: @escaping @Sendable () -> Void) {
    Thread.detachNewThread { [descriptor] in
      var pending = Data()
      var chunk = [UInt8](repeating: 0, count: 65536)
      while true {
        let count = read(descriptor, &chunk, chunk.count)
        if count < 0 && errno == EINTR { continue }
        if count <= 0 { break }
        pending.append(contentsOf: chunk[0..<count])
        // This thread never ends, and nobody else lets go of what reading a line leaves behind.
        autoreleasepool {
          while let end = pending.firstIndex(of: 10) {
            heard(Data(pending[pending.startIndex..<end]))
            pending = Data(pending[pending.index(after: end)...])
          }
        }
      }
      closed()
    }
  }

  func send(_ message: [String: Any], bytes: Data? = nil) {
    var message = message
    if let bytes { message["bytes"] = bytes.count }
    guard var line = try? JSONSerialization.data(withJSONObject: message) else { return }
    line.append(10)
    if let bytes { line.append(bytes) }
    writing.async { [descriptor, line] in
      line.withUnsafeBytes { all in
        var offset = 0
        while offset < all.count {
          let count = write(descriptor, all.baseAddress! + offset, all.count - offset)
          if count < 0 && errno == EINTR { continue }
          if count <= 0 { return }
          offset += count
        }
      }
    }
  }
}
