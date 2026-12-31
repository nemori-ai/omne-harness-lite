import AppKit
import Carbon

/// `grabs`: an application that comes to the front whenever it is told to, or begins another that does so once. Otherwise the person types in a window of this
/// one, as from the keyboard itself, while that one takes the front again and again.
@main struct Asked {
  static let app = NSApplication.shared
  static func main() {
    app.setActivationPolicy(.regular)
    if ["grabs", "comes"].contains(CommandLine.arguments[1]) {
      for sent in [SIGUSR1, SIGUSR2] { signal(sent, SIG_IGN) }
      let told = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: .main)
      told.setEventHandler { app.activate(ignoringOtherApps: true) }
      told.resume()
      let begins = DispatchSource.makeSignalSource(signal: SIGUSR2, queue: .main)
      begins.setEventHandler { _ = try? Process.run(Bundle.main.executableURL!, arguments: ["comes"]) }
      begins.resume()
      if CommandLine.arguments[1] == "comes" {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { app.activate(ignoringOtherApps: true) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { exit(0) }
      }
      // The system lets nothing to the front that shows no window.
      let speck = NSWindow(contentRect: NSRect(x: 10, y: 10, width: 60, height: 60), styleMask: [.borderless], backing: .buffered, defer: false)
      speck.alphaValue = 0.02
      speck.orderFrontRegardless()
      return withExtendedLifetime(speck) { app.run() }
    }
    if CommandLine.arguments[2] == "goes" { return goes(from: pid_t(CommandLine.arguments[1])!, to: pid_t(CommandLine.arguments[3])!, CommandLine.arguments[4]) }
    let (agent, isGuarded, isPinyin, isHurried) = (
      pid_t(CommandLine.arguments[1])!, CommandLine.arguments[2] == "guarded", CommandLine.arguments[3] == "pinyin", CommandLine.arguments[3] == "hurried"
    )
    let window = NSWindow(contentRect: NSRect(x: 60, y: 60, width: 420, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
    let page = NSTextView(frame: window.contentView!.bounds)
    page.isAutomaticSpellingCorrectionEnabled = false
    window.contentView!.addSubview(page)
    // Looked at from outside: what is back within a few milliseconds never hears that it was not in front.
    var (taken, touched) = (0, 0)
    let (seat, was) = (SeatWatch(NSPasteboard(name: .init("fronted"))) { _ in touched += 1 }, TISCopyCurrentKeyboardInputSource().takeRetainedValue())
    let keys = KeyGuard { seat.whereabouts() }
    seat.guarded = { keys.stood }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
      window.makeKeyAndOrderFront(nil)
      app.activate(ignoringOtherApps: true)
      window.makeFirstResponder(page)
      takes(isPinyin ? "com.apple.inputmethod.SCIM.ITABC" : nil)
    }
    Thread {
      usleep(1_200_000)
      if isGuarded { keys.stands(at: agent) }
      seat.begins("one", 1, on: agent)
      let typed = isPinyin ? Array("nihao") : Array(String(repeating: "abcdefghijklmnopqrstuvwxyz", count: isHurried ? 30 : 2))
      for (at, letter) in typed.enumerated() {
        if at % (isPinyin ? 2 : 6) == 1 {
          // Long enough apart that the system lets it come, and close enough before a key that the key finds it there.
          // The system refuses it now and then: whoever chooses characters is taken from at least once.
          for _ in 0..<(isPinyin ? 6 : 1) {
            seat.acts(on: agent)
            kill(agent, SIGUSR1)
            if comes(agent, within: isPinyin ? 0.25 : 0.02) { taken += 1 }
            if isPinyin { usleep(100_000) }
            if taken > 0 { break }
          }
        }
        // Whoever works holds a key now and then, and clicks in what is theirs.
        let isAtWork = !isPinyin && !isHurried
        if isAtWork, at % 3 == 0 { shifts() }
        if isAtWork, at % 9 == 4 { clicks(in: DispatchQueue.main.sync { window.frame }) }
        guard types(codes[letter]!, agent) else { print("somebody came"); break }
        // Faster than a hand: on a machine out of breath the keys of one come as close together.
        usleep(isPinyin ? 60_000 : isHurried ? 4_000 : 25_000)
      }
      usleep(isHurried ? 2_000_000 : 400_000)
      let (written, unfinished) = DispatchQueue.main.sync { (page.string, page.hasMarkedText() ? page.markedRange().length : 0) }
      if isPinyin {
        _ = types(49, agent)
        usleep(300_000)
      }
      DispatchQueue.main.sync {
        TISSelectInputSource(was)
        let said: [String: Any] = ["written": written, "unfinished": unfinished, "chosen": page.string, "taken": taken, "touched": touched]
        print(String(decoding: try! JSONSerialization.data(withJSONObject: said, options: .sortedKeys), as: UTF8.self))
        exit(0)
      }
    }.start()
    app.run()
  }
  /// Another application comes to the front just after a step in the one that is acted in. `told`: it is heard a moment
  /// later that the person pressed for it. `agents` and `others`: it only begins now, and by whom.
  static func goes(from agent: pid_t, to other: pid_t, _ how: String) {
    let window = NSWindow(contentRect: NSRect(x: 60, y: 60, width: 420, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
    var touched = 0
    let seat = SeatWatch(NSPasteboard(name: .init("fronted"))) { _ in touched += 1 }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
      window.makeKeyAndOrderFront(nil)
      app.activate(ignoringOtherApps: true)
    }
    Thread {
      usleep(2_500_000)
      seat.begins("one", 1, on: agent)
      usleep(100_000)
      seat.acts(on: agent)
      switch how {
      case "agents": kill(agent, SIGUSR2)
      case "others": kill(other, SIGUSR2)
      default: kill(other, SIGUSR1)
      }
      let end = ProcessInfo.processInfo.systemUptime + 1.4
      while frontPid() == getpid(), ProcessInfo.processInfo.systemUptime < end {
        seat.acts(on: agent)
        usleep(500)
      }
      let there = frontPid()
      usleep(20_000)
      if how == "told" { seat.personWent() }
      usleep(500_000)
      let said: [String: Any] = ["came": there != getpid(), "stayed": frontPid() == there, "touched": touched]
      print(String(decoding: try! JSONSerialization.data(withJSONObject: said, options: .sortedKeys), as: UTF8.self))
      exit(0)
    }.start()
    withExtendedLifetime(window) { app.run() }
  }
  static func comes(_ pid: pid_t, within seconds: Double) -> Bool {
    let end = ProcessInfo.processInfo.systemUptime + seconds
    while frontPid() != pid {
      guard ProcessInfo.processInfo.systemUptime < end else { return false }
      usleep(300)
    }
    return true
  }
  static let codes = Dictionary(uniqueKeysWithValues: zip("abcdefghijklmnopqrstuvwxyz", [0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6] as [CGKeyCode]))
  /// Only while one of the two is in front: a key must never reach anything of whoever sits here.
  static func types(_ code: CGKeyCode, _ agent: pid_t) -> Bool {
    let hands = CGEventSource(stateID: .hidSystemState)
    for down in [true, false] {
      let since = { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) }
      let isOurs = since(.leftMouseDown) + 0.02 > ProcessInfo.processInfo.systemUptime - ownClick
      guard [getpid(), agent].contains(frontPid()), since(.scrollWheel) > 1, since(.leftMouseDown) > 1 || isOurs else { return false }
      let event = CGEvent(keyboardEventSource: hands, virtualKey: code, keyDown: down)
      // Made while the system still takes the shift key for down, it would be a capital.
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
      usleep(2_000)
    }
  }
  static func clicks(in frame: NSRect) {
    let hands = CGEventSource(stateID: .hidSystemState)
    // Below the line it is typed in, so that the writing goes on at its end.
    let at = CGPoint(x: frame.midX, y: CGDisplayBounds(CGMainDisplayID()).height - frame.minY - 12)
    guard inOrder().first(where: { $0.frame.contains(at) })?.pid == getpid() else { return }
    for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
      CGEvent(mouseEventSource: hands, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
      usleep(2_000)
    }
    ownClick = ProcessInfo.processInfo.systemUptime
  }
  nonisolated(unsafe) static var ownClick = -Double.infinity
  /// Without a name: letters as they are, in whichever layout this machine has for them.
  static func takes(_ id: String?) {
    let named = id.flatMap { TISCreateInputSourceList([kTISPropertyInputSourceID: $0] as CFDictionary, false)?.takeRetainedValue() as? [TISInputSource] }
    guard let one = id == nil ? TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue() : named?.first,
      TISSelectInputSource(one) == noErr
    else {
      print("no such way of typing here: \(id ?? "letters")")
      exit(1)
    }
  }
}
