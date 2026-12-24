// The end of a trial, whoever calls for it: who of it is still there, how each is told, and a look afterwards for those
// the system was only just starting. Needs no window and no permission.
import Foundation

struct Closing {
  let directory: String
  /// The log of whoever calls: that one is left alone.
  let own: String

  /// Every program of the trial looks for this before it does anything else.
  private func declare() { FileManager.default.createFile(atPath: directory + "/over", contents: nil) }

  /// Those that send keys first, or a key would go to whatever comes forward when the window of the trial is gone. Answers
  /// who is still there in spite of all.
  func all(lettingGoMs: UInt32) -> [pid_t] {
    declare()
    tell(SIGTERM, running(" --mode (act|person)( |$)"))
    usleep(lettingGoMs * 1000)
    tell(SIGTERM, running())
    var (quiet, rounds) = (0, 0)
    while quiet < 8, rounds < 48 {
      usleep(250_000)
      rounds += 1
      let left = running()
      quiet = left.isEmpty ? quiet + 1 : 0
      tell(rounds > 12 ? SIGKILL : SIGTERM, left)
    }
    return running()
  }
  private func tell(_ number: Int32, _ whom: [pid_t]) { for pid in whom { kill(pid, number) } }

  private func running(_ mode: String = "") -> [pid_t] {
    let (asks, said) = (Process(), Pipe())
    asks.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
    asks.arguments = ["-lf", "--", "--log \(literally(directory))/[^/]*\(mode)"]
    asks.standardOutput = said
    guard (try? asks.run()) != nil else { return [] }
    let lines = String(decoding: said.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
    asks.waitUntilExit()
    return lines.split(separator: "\n").compactMap { line in
      guard let pid = line.split(separator: " ").first.flatMap({ pid_t($0) }), pid != getpid() else { return nil }
      // The driver looks for its programs by the same words.
      if line.contains("/pgrep ") || line.contains("/pkill ") || line.contains(" pgrep ") || line.contains(" pkill ") { return nil }
      return "\(line) ".contains("--log \(own) ") ? nil : pid
    }
  }
  private func literally(_ words: String) -> String {
    words.map { "\\^$.|?*+()[]{}".contains($0) ? "\\\($0)" : "\($0)" }.joined()
  }
}
