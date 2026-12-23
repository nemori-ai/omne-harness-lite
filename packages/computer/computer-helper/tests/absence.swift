import Foundation

@main struct Asked {
  static func main() {
    let console = "kCGSSessionOnConsoleKey"
    let lock = "CGSSessionScreenIsLocked"
    let sessions: [[String: Any]?] = [
      nil, [:], [console: false], [console: false, lock: true], [console: true], [console: true, lock: false],
      [console: true, lock: true],
    ]
    print(sessions.map { absence(in: $0) ?? "here" }.joined(separator: " "))
  }
}
