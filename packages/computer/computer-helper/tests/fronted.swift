import AppKit
import Carbon

/// `grabs`: an application that comes to the front whenever it is told to. Otherwise the person types in a window of this
/// one, as from the keyboard itself, while that one takes the front again and again.
@main struct Asked {
  static let app = NSApplication.shared
  static func main() {
    app.setActivationPolicy(.regular)
    if CommandLine.arguments[1] == "grabs" {
      signal(SIGUSR1, SIG_IGN)
      let told = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: .main)
      told.setEventHandler { app.activate(ignoringOtherApps: true) }
      told.resume()
      return app.run()
    }
    let (agent, isGuarded, isPinyin) = (
      pid_t(CommandLine.arguments[1])!, CommandLine.arguments[2] == "guarded", CommandLine.arguments[3] == "pinyin"
    )
    let window = NSWindow(contentRect: NSRect(x: 60, y: 60, width: 420, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
    let page = NSTextView(frame: window.contentView!.bounds)
    page.isAutomaticSpellingCorrectionEnabled = false
    window.contentView!.addSubview(page)
    var (left, touched) = (0, 0)
    NotificationCenter.default.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: nil) { _ in left += 1 }
    let (seat, was) = (SeatWatch(NSPasteboard(name: .init("fronted"))) { _ in touched += 1 }, TISCopyCurrentKeyboardInputSource().takeRetainedValue())
    let keys = KeyGuard { seat.whereabouts() }
    seat.guarded = { keys.stood }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
      window.makeKeyAndOrderFront(nil)
      app.activate(ignoringOtherApps: true)
      window.makeFirstResponder(page)
      chooses(isPinyin ? "com.apple.inputmethod.SCIM.ITABC" : "com.apple.keylayout.ABC")
    }
    Thread {
      usleep(1_200_000)
      if isGuarded { keys.stands(at: agent) }
      seat.begins("one", 1, on: agent)
      let typed = isPinyin ? Array("nihao") : Array("abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz")
      for (at, letter) in typed.enumerated() {
        if at % (isPinyin ? 2 : 6) == 1 {
          // Long enough apart that the system lets it come, and close enough before a key that the key finds it there.
          seat.acts(on: agent)
          kill(agent, SIGUSR1)
          if !isPinyin { for _ in 0..<40 where frontPid() != agent { usleep(500) } } else { usleep(250_000) }
        }
        guard types(codes[letter]!, agent) else { print("somebody came"); break }
        usleep(isPinyin ? 60_000 : 25_000)
      }
      usleep(400_000)
      let (written, unfinished) = DispatchQueue.main.sync { (page.string, page.hasMarkedText() ? page.markedRange().length : 0) }
      if isPinyin {
        _ = types(49, agent)
        usleep(300_000)
      }
      DispatchQueue.main.sync {
        TISSelectInputSource(was)
        let said: [String: Any] = ["written": written, "unfinished": unfinished, "chosen": page.string, "left": left, "touched": touched]
        print(String(decoding: try! JSONSerialization.data(withJSONObject: said, options: .sortedKeys), as: UTF8.self))
        exit(0)
      }
    }.start()
    app.run()
  }
  static let codes = Dictionary(uniqueKeysWithValues: zip("abcdefghijklmnopqrstuvwxyz", [0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6] as [CGKeyCode]))
  /// Only while one of the two is in front: a key must never reach anything of whoever sits here.
  static func types(_ code: CGKeyCode, _ agent: pid_t) -> Bool {
    let hands = CGEventSource(stateID: .hidSystemState)
    for down in [true, false] {
      let moved = [.mouseMoved, .leftMouseDown, .scrollWheel].map { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) }
      guard [getpid(), agent].contains(frontPid()), moved.allSatisfy({ $0 > 1 }) else { return false }
      CGEvent(keyboardEventSource: hands, virtualKey: code, keyDown: down)?.post(tap: .cghidEventTap)
      usleep(3_000)
    }
    return true
  }
  static func chooses(_ id: String) {
    let all = TISCreateInputSourceList([kTISPropertyInputSourceID: id] as CFDictionary, false)?.takeRetainedValue() as? [TISInputSource]
    if let one = all?.first { TISSelectInputSource(one) }
  }
}
