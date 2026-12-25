import AppKit
import Carbon

/// A person at work: they write in a window of their own that is in front, by keys as those of the keyboard itself, hold
/// Shift now and then and click in what is theirs, until this is told to end. What they wrote and what came of it is said then.
/// Its arguments are the programs of the agents. Where any other takes the front, that is no doing of theirs: what was being
/// written is left out, and they go on once they are back.
@main struct Asked {
  static let app = NSApplication.shared
  nonisolated(unsafe) static var isOver = false
  /// Those that took the front, also for less than it takes to press a key.
  nonisolated(unsafe) static var others: [String: Int] = [:]
  static func main() {
    let old = Set(NSWorkspace.shared.runningApplications.map(\.processIdentifier)).subtracting([getpid()])
    app.setActivationPolicy(.regular)
    signal(SIGTERM, SIG_IGN)
    let told = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    told.setEventHandler { isOver = true }
    told.resume()
    let window = NSWindow(contentRect: NSRect(x: 60, y: 60, width: 420, height: 160), styleMask: [.titled], backing: .buffered, defer: false)
    let page = NSTextView(frame: window.contentView!.bounds)
    page.isAutomaticSpellingCorrectionEnabled = false
    page.isAutomaticTextCompletionEnabled = false
    window.contentView!.addSubview(page)
    var left = 0
    NotificationCenter.default.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: nil) { _ in left += 1 }
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: nil) { told in
      guard let app = told.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication, app.processIdentifier != getpid(),
        !old.contains(app.processIdentifier), let name = app.executableURL?.lastPathComponent, !CommandLine.arguments.dropFirst().contains(name)
      else { return }
      others[name, default: 0] += 1
    }
    let (was, copies) = (TISCopyCurrentKeyboardInputSource().takeRetainedValue(), NSPasteboard.general.changeCount)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
      window.makeKeyAndOrderFront(nil)
      app.activate(ignoringOtherApps: true)
      window.makeFirstResponder(page)
      chooses("com.apple.keylayout.ABC")
    }
    Thread {
      usleep(1_200_000)
      print("ready")
      fflush(stdout)
      let letters = Array("abcdefghijklmnopqrstuvwxyz")
      var (typed, lost, wrong, at, why) = (0, 0, "", 0, "told")
      // Shift is up again, and still taken to be held.
      var stuck: [String: Int] = ["presses": 0]
      while !isOver {
        // In pages of so many: one long text would come to be slow by itself.
        var part = ""
        var isVoid = false
        let before = DispatchQueue.main.sync { others }
        while part.count < 200, !isOver {
          if stranger(but: old) != nil {
            isVoid = true
            while !isOver, stranger(but: old) != nil {
              DispatchQueue.main.async { app.activate(ignoringOtherApps: true) }
              usleep(300_000)
            }
            break
          }
          let letter = letters[at % letters.count]
          if at % 3 == 0 {
            shifts()
            stuck["presses"]! += 1
            usleep(15_000)
            // The window server may be half a second late with everything: what is still so after that is so for good.
            let isHeld = { [CGEventSourceStateID.hidSystemState, .combinedSessionState].contains { CGEventSource.flagsState($0).contains(.maskShift) } }
            if isHeld() {
              stuck["late", default: 0] += 1
              for _ in 0..<150 where isHeld() { usleep(10_000) }
              if isHeld() { stuck["held", default: 0] += 1 }
            }
          }
          if at % 40 == 39 { clicks(in: DispatchQueue.main.sync { window.frame }) }
          guard types(codes[letter]!, but: old) else { (isOver, why) = (true, "somebody came"); break }
          part.append(letter)
          at += 1
          usleep(35_000)
        }
        usleep(250_000)
        let written = DispatchQueue.main.sync { () -> String in
          defer { page.string = "" }
          return page.string
        }
        if isVoid || DispatchQueue.main.sync(execute: { others }) != before { continue }
        typed += part.count
        if written != part { (lost, wrong) = (lost + abs(part.count - written.count) + (part.count == written.count ? 1 : 0), written) }
      }
      DispatchQueue.main.sync {
        TISSelectInputSource(was)
        let said: [String: Any] = [
          "typed": typed, "lost": lost, "wrong": wrong, "left": left, "copied": NSPasteboard.general.changeCount - copies, "stuck": stuck, "why": why, "others": others,
        ]
        print(String(decoding: try! JSONSerialization.data(withJSONObject: said, options: .sortedKeys), as: UTF8.self))
        exit(0)
      }
    }.start()
    app.run()
  }
  static let codes = Dictionary(uniqueKeysWithValues: zip("abcdefghijklmnopqrstuvwxyz", [0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6] as [CGKeyCode]))
  static let holds = CommandLine.arguments.lazy.compactMap { $0.hasPrefix("shift:") ? useconds_t($0.dropFirst(6)) : nil }.first ?? 110
  static func stranger(but old: Set<pid_t>) -> String? {
    let front = frontPid()
    guard front != getpid(), !old.contains(front) else { return nil }
    let name = NSRunningApplication(processIdentifier: front)?.executableURL?.lastPathComponent ?? "?"
    return CommandLine.arguments.dropFirst().contains(name) ? nil : name
  }
  /// Never while anything is in front that was there before: a key must not reach what is of whoever sits here.
  static func types(_ code: CGKeyCode, but old: Set<pid_t>) -> Bool {
    let hands = CGEventSource(stateID: .hidSystemState)
    for down in [true, false] {
      let since = CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .scrollWheel)
      guard !old.contains(frontPid()), since > 1 else { return false }
      let event = CGEvent(keyboardEventSource: hands, virtualKey: code, keyDown: down)
      // A keyboard tells with each key what is held on it now, whatever the system made of the keys before.
      event?.flags = []
      event?.post(tap: .cghidEventTap)
      usleep(3_000)
    }
    return true
  }
  static func shifts() {
    let hands = CGEventSource(stateID: .hidSystemState)
    for down in [true, false] {
      let event = CGEvent(keyboardEventSource: hands, virtualKey: 56, keyDown: down)
      event?.flags = down ? .maskShift : []
      event?.post(tap: .cghidEventTap)
      // As long as a hand does, or as long as was asked for: something may come before it is let go again.
      usleep(down ? holds * 1_000 : 2_000)
    }
  }
  static func clicks(in frame: NSRect) {
    let hands = CGEventSource(stateID: .hidSystemState)
    // Below the lines it is typed in, so that the writing goes on at its end.
    let at = CGPoint(x: frame.midX, y: CGDisplayBounds(CGMainDisplayID()).height - frame.minY - 12)
    guard inOrder().first(where: { $0.frame.contains(at) })?.pid == getpid() else { return }
    for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
      CGEvent(mouseEventSource: hands, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
      usleep(2_000)
    }
  }
  static func chooses(_ id: String) {
    let all = TISCreateInputSourceList([kTISPropertyInputSourceID: id] as CFDictionary, false)?.takeRetainedValue() as? [TISInputSource]
    if let one = all?.first { TISSelectInputSource(one) }
  }
}
