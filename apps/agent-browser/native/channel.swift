import Foundation

private func put(_ data: Data, on descriptor: Int32) {
  data.withUnsafeBytes { bytes in
    var offset = 0
    while offset < bytes.count {
      let count = write(descriptor, bytes.baseAddress! + offset, bytes.count - offset)
      if count < 0 && errno == EINTR { continue }
      if count <= 0 { return }
      offset += count
    }
  }
}

private func isSocket(_ descriptor: Int32) -> Bool {
  var status = stat()
  return fstat(descriptor, &status) == 0 && status.st_mode & S_IFMT == S_IFSOCK
}

/// The pictures of the pages being watched, on a socket of their own so that they never hold up a command. Each is the
/// length of its head, the length of its body, a head in JSON and the body.
final class Pictures: Sendable {
  private let descriptor: Int32
  private let writing = DispatchQueue(label: "pictures.write", qos: .userInteractive)

  init?(descriptor: Int32) {
    guard isSocket(descriptor) else { return nil }
    self.descriptor = descriptor
  }

  func send(_ head: [String: Any], _ body: Data) {
    guard let head = try? JSONSerialization.data(withJSONObject: head) else { return }
    var whole = Data(capacity: 8 + head.count + body.count)
    for count in [head.count, body.count] {
      withUnsafeBytes(of: UInt32(count).littleEndian) { whole.append(contentsOf: $0) }
    }
    whole.append(head)
    whole.append(body)
    writing.async { [descriptor, whole] in put(whole, on: descriptor) }
  }
}

/// The one line to the process that started this host: a socket it inherited, one JSON object a line.
final class Channel {
  private let descriptor: Int32
  private let writing = DispatchQueue(label: "channel.write")

  init?(descriptor: Int32) {
    guard isSocket(descriptor) else { return nil }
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
      put(line, on: descriptor)
      if let sent { DispatchQueue.main.async(execute: sent) }
    }
  }
}
