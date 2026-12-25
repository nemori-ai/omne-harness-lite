// Stands by for as long as a trial has the screen. At the first touch of a real hand it ends every program that writes
// into the trial's own directory, looks again for late ones, and puts back the input source the person had.
import AppKit
import Carbon.HIToolbox

final class Guard: @unchecked Sendable {
  private let directory = argument("directory") ?? ""
  private let parent = pid_t(number("parent", 0))
  private let source = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue()
  private let lock = NSLock()
  private var last = nowNs()
  private var clear = false
  private var closing = false

  func stand() {
    guard !directory.isEmpty, kill(parent, 0) == 0 else { refuse("no directory, or nobody to stand by for") }
    let session = CGSessionCopyCurrentDictionary() as? [String: Any]
    guard session?[kCGSessionOnConsoleKey as String] as? Bool == true, session?["CGSSessionScreenIsLocked"] as? Bool != true
    else { refuse("the screen is locked, or somebody else has it") }
    guard Hands.shared.watch({ [self] in touched() }) else { refuse("the real keyboard and pointer cannot be watched") }
    Thread.detachNewThread { [self] in
      waitForRest(number("rest", 3), patience: number("patience", 60))
      log.write("clear", ["source": inputSource()])
      let end = nowNs() + UInt64(number("seconds", 60) * 1e9)
      while kill(parent, 0) == 0, nowNs() < end { usleep(200_000) }
      close(kill(parent, 0) == 0 ? "the time of the guard is up" : "the program that drives the trial is gone", lettingGoMs: 500)
    }
  }
  /// Two sources have to say that nobody is there: what is listened to here, and the system's own clock of the last input.
  /// A listener that hears nothing would find every machine free, so it also has to hear a mark of its own.
  private func waitForRest(_ rest: Double, patience: Double) {
    let from = nowNs()
    repeat {
      while !rested(rest) || Hands.sinceLastInput() < rest {
        if Double(nowNs() - from) / 1e9 > patience { refuse("the person is using the machine") }
        usleep(20_000)
      }
      if !Hands.shared.hearsItself() { refuse("the guard does not hear its own mark: it would miss a real hand") }
    } while !lock.withLock {
      clear = Double(nowNs() - last) / 1e9 >= rest
      return clear
    }
  }
  private func rested(_ seconds: Double) -> Bool { lock.withLock { Double(nowNs() - last) / 1e9 >= seconds } }
  private func refuse(_ why: String) -> Never {
    log.write("stopped", ["why": why])
    exit(77)
  }
  private func touched() {
    let isTrial = lock.withLock {
      last = nowNs()
      return clear
    }
    guard isTrial else { return }
    DispatchQueue.global(qos: .userInteractive).async { [self] in close("the person is back", lettingGoMs: 80) }
  }

  func close(_ why: String, lettingGoMs: UInt32) {
    let isFirst = lock.withLock {
      defer { closing = true }
      return !closing
    }
    guard isFirst else { return }
    log.write("closing", ["why": why])
    let left = Closing(directory: directory, own: argument("log") ?? "").all(lettingGoMs: lettingGoMs)
    log.write("closed", ["left": left.map { Int($0) }])
    // The windows that chose another input source are gone now, or they would choose it again.
    DispatchQueue.main.async { [self] in putBack(rounds: 5) }
  }
  private func putBack(rounds: Int) {
    let same = source.map { idOf($0) == inputSource() } ?? false
    if let source, !same { TISSelectInputSource(source) }
    if rounds > 0 { return DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [self] in putBack(rounds: rounds - 1) } }
    log.write("restored", ["source": inputSource(), "same": same])
    exit(0)
  }
}
