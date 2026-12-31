import AppKit
import Carbon

/// A person at work: they write in a window of their own that is in front, by keys as those of the keyboard itself, hold
/// Shift now and then and click in what is theirs, until this is told to end. What they wrote and what came of it is said then.
/// Its arguments are the programs of the agents. Where any other takes the front, that is no doing of theirs: what was being
/// written is left out, and they go on once they are back.
/// How long the machine itself stood still: whoever asks to be woken in some milliseconds is woken as late as that.
private final class Stood: @unchecked Sendable {
  private let lock = NSLock()
  private var most = 0.0
  init() {
    let thread = Thread { [self] in
      var last = ProcessInfo.processInfo.systemUptime
      while true {
        usleep(5_000)
        let now = ProcessInfo.processInfo.systemUptime
        lock.withLock { most = max(most, now - last) }
        last = now
      }
    }
    thread.qualityOfService = .userInteractive
    thread.start()
  }
  /// The longest since it was asked last, in milliseconds.
  func taken() -> Int { lock.withLock { defer { most = 0 }; return Int(most * 1_000) } }
}

@main struct Asked {
  static let app = NSApplication.shared
  nonisolated(unsafe) static var isOver = false
  /// Their window fills the display, on a desktop of its own; after each page they go to the other desktop and back again.
  static let isFull = CommandLine.arguments.contains("full")
  /// They also choose characters by their sounds, and go to another application of theirs to write there and back again.
  static let isBusy = CommandLine.arguments.contains("busy")
  nonisolated(unsafe) static var second: pid_t = 0
  nonisolated(unsafe) static var (hasSettled, slowestTurn) = (false, 0.0)
  /// They stop to think after each page.
  static let isSlow = CommandLine.arguments.contains("slow")
  static let isSounding = CommandLine.arguments.contains("sounds")
  /// Those that took the front, also for less than it takes to press a key.
  nonisolated(unsafe) static var others: [String: Int] = [:]
  /// The other application: a window to write in, for as long as the first one is there.
  static func standsBy(_ first: pid_t) {
    app.setActivationPolicy(.regular)
    let window = NSWindow(contentRect: NSRect(x: 520, y: 60, width: 420, height: 160), styleMask: [.titled], backing: .buffered, defer: false)
    let page = NSTextView(frame: window.contentView!.bounds)
    page.isAutomaticSpellingCorrectionEnabled = false
    page.isAutomaticTextCompletionEnabled = false
    window.contentView!.addSubview(page)
    window.makeFirstResponder(page)
    window.orderFrontRegardless()
    Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in if kill(first, 0) != 0 { exit(0) } }
    app.run()
  }
  static func main() {
    if CommandLine.arguments.count > 2, CommandLine.arguments[1] == "second" { return standsBy(pid_t(CommandLine.arguments[2])!) }
    let old = Set(NSWorkspace.shared.runningApplications.map(\.processIdentifier)).subtracting([getpid()])
    app.setActivationPolicy(.regular)
    signal(SIGTERM, SIG_IGN)
    let told = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    told.setEventHandler { isOver = true }
    told.resume()
    let window = NSWindow(contentRect: NSRect(x: 60, y: 60, width: 420, height: 160), styleMask: isFull ? [.titled, .resizable] : [.titled], backing: .buffered, defer: false)
    let page = NSTextView(frame: window.contentView!.bounds)
    page.isAutomaticSpellingCorrectionEnabled = false
    page.isAutomaticTextCompletionEnabled = false
    window.contentView!.addSubview(page)
    var left = 0
    NotificationCenter.default.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: nil) { _ in left += 1 }
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: nil) { told in
      guard let app = told.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication, app.processIdentifier != getpid(), app.processIdentifier != second,
        !old.contains(app.processIdentifier), let name = app.executableURL?.lastPathComponent, !CommandLine.arguments.dropFirst().contains(name)
      else { return }
      others[name, default: 0] += 1
    }
    if isBusy {
      let other = Process()
      other.executableURL = Bundle.main.executableURL
      other.arguments = ["second", "\(getpid())"]
      try! other.run()
      second = other.processIdentifier
    }
    let (was, copies) = (TISCopyCurrentKeyboardInputSource().takeRetainedValue(), NSPasteboard.general.changeCount)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
      window.makeKeyAndOrderFront(nil)
      app.activate(ignoringOtherApps: true)
      window.makeFirstResponder(page)
      plainly()
      if isFull {
        window.collectionBehavior = .fullScreenPrimary
        page.autoresizingMask = [.width, .height]
        for turned in [NSWindow.didEnterFullScreenNotification, NSWindow.didExitFullScreenNotification] {
          NotificationCenter.default.addObserver(forName: turned, object: window, queue: nil) { _ in hasSettled = true }
        }
      }
    }
    Thread {
      usleep(1_200_000)
      if isFull, !turns(window) {
        print("their window never came to fill the display")
        exit(1)
      }
      if isBusy, !bothStand() {
        print("the other application never came")
        exit(1)
      }
      print("ready")
      fflush(stdout)
      let letters = Array("abcdefghijklmnopqrstuvwxyz")
      var (typed, lost, wrong, at, why) = (0, 0, "", 0, "told")
      // Shift is up again, and still taken to be held.
      var stuck: [String: Int] = ["presses": 0]
      var desktops: Set<UInt64> = []
      var pages = 0
      var (chosen, gone) = (0, 0)
      let stoodStill = Stood()
      var stills: [Int] = []
      while !isOver {
        // In pages of so many: one long text would come to be slow by itself.
        var part = ""
        var isVoid = false
        let before = DispatchQueue.main.sync { others }
        pages += 1
        _ = stoodStill.taken()
        if isBusy && pages % 4 == 0 || isSounding {
          let (count, bad) = pages % 8 == 0 || isSounding ? sounds(page, old) : elsewhere(window, old)
          if DispatchQueue.main.sync(execute: { others }) == before {
            typed += count
            if let bad { (lost, wrong) = (lost + 1, wrong + "/" + bad + " (still \(stoodStill.taken()) ms)") }
            if pages % 8 == 0 || isSounding { chosen += count } else { gone += count }
          }
          // They stop to think now and then, and only so can anything be dragged beside them.
          if isBusy { usleep(5_000_000) }
          continue
        }
        while part.count < (isFull || isBusy || isSlow ? 80 : 200), !isOver {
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
          if !isFull, at % 40 == 39 { clicks(in: DispatchQueue.main.sync { window.frame }) }
          guard types(codes[letter]!, but: old) else { (isOver, why) = (true, "somebody came"); break }
          part.append(letter)
          at += 1
          usleep(35_000)
        }
        usleep(isSlow ? 4_000_000 : 250_000)
        arrives { DispatchQueue.main.sync { page.string.count } >= part.count }
        let written = DispatchQueue.main.sync { () -> String in
          defer { page.string = "" }
          return page.string
        }
        if isFull {
          if let here = Desktops.shown(on: CGMainDisplayID()) { desktops.insert(here) }
          if !turns(window) { (isOver, why) = (true, "their window never settled") }
        }
        if isVoid || DispatchQueue.main.sync(execute: { others }) != before { continue }
        typed += part.count
        let still = stoodStill.taken()
        if still > 100 { stills.append(still) }
        if written != part { (lost, wrong) = (lost + abs(part.count - written.count) + (part.count == written.count ? 1 : 0), wrong + "/" + written + " (still \(still) ms)") }
      }
      DispatchQueue.main.sync {
        TISSelectInputSource(was)
        let said: [String: Any] = [
          "typed": typed, "lost": lost, "wrong": wrong, "left": left, "copied": NSPasteboard.general.changeCount - copies, "stuck": stuck, "why": why, "others": others,
          "desktops": desktops.count, "latestKeyMs": latest, "slowestTurnMs": Int(slowestTurn * 1_000), "chosen": chosen, "elsewhere": gone, "stills": stills,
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
    guard front != getpid(), front != second, !old.contains(front) else { return nil }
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
  /// Words by their sounds, chosen each time: how many keys that were, and what stands there where it is not what was meant.
  static func sounds(_ page: NSTextView, _ old: Set<pid_t>) -> (Int, String?) {
    DispatchQueue.main.sync { chooses("com.apple.inputmethod.SCIM.ITABC") }
    usleep(500_000)
    let words = 8
    for _ in 0..<words {
      for letter in "nihao" where !isOver { guard types(codes[letter]!, but: old) else { isOver = true; break }; usleep(60_000) }
      usleep(120_000)
      _ = types(49, but: old)
      usleep(150_000)
    }
    let meant = String(repeating: "你好", count: words)
    usleep(400_000)
    arrives { DispatchQueue.main.sync { page.string } == meant }
    let written = DispatchQueue.main.sync { () -> String in
      defer { page.string = ""; plainly() }
      return page.string
    }
    usleep(300_000)
    return (words * 6, isOver || written == meant ? nil : written)
  }
  /// The window server may be late with a key as well. What comes later than that is lost here, and too much on the next page.
  static func arrives(_ all: () -> Bool) {
    let from = ProcessInfo.processInfo.systemUptime
    while !all(), ProcessInfo.processInfo.systemUptime - from < 1.75 { usleep(10_000) }
    latest = max(latest, Int((ProcessInfo.processInfo.systemUptime - from) * 1_000))
  }
  /// The longest that anything written was not there yet, once they had stopped.
  nonisolated(unsafe) static var latest = 0
  /// A press in the window of their other application, some words there, and a press back in this one.
  static func elsewhere(_ window: NSWindow, _ old: Set<pid_t>) -> (Int, String?) {
    let there = AXUIElementCreateApplication(second)
    // On a busy machine it may not say in time where its window is, and is asked again.
    let found = (0..<10).lazy.compactMap { _ -> (box: CGRect, field: AXUIElement)? in
      guard let other = (try? attribute(there, kAXWindowsAttribute) as? [AXUIElement])?.first, let box = try? Box(other)?.frame,
        let field = field(in: other)
      else { usleep(200_000); return nil }
      return (box, field)
    }.first
    guard let (box, field) = found else { return (0, "no other window") }
    presses(CGPoint(x: box.midX, y: box.maxY - 14))
    guard arrives(second) else { return (0, "not there: \(frontPid())") }
    var meant = ""
    for letter in "thequickbrownfox" where !isOver { guard types(codes[letter]!, but: old) else { isOver = true; break }; meant.append(letter); usleep(40_000) }
    usleep(300_000)
    arrives { (try? text(field, kAXValueAttribute)) == meant }
    let written = (try? text(field, kAXValueAttribute)) ?? ""
    AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, "" as CFString)
    let own = DispatchQueue.main.sync { window.frame }
    presses(CGPoint(x: own.midX, y: CGDisplayBounds(CGMainDisplayID()).height - own.minY - 14))
    guard arrives(getpid()) else { return (0, "not back: \(frontPid())") }
    return (meant.count, written == meant ? nil : written)
  }
  /// The other application takes the keyboard when it comes, which may be seconds after it was begun: nothing is written before.
  static func bothStand() -> Bool {
    let there = AXUIElementCreateApplication(second)
    for _ in 0..<150 {
      if let all = try? attribute(there, kAXWindowsAttribute) as? [AXUIElement], !all.isEmpty {
        usleep(700_000)
        DispatchQueue.main.async { app.activate(ignoringOtherApps: true) }
        return arrives(getpid())
      }
      usleep(100_000)
    }
    return false
  }
  /// To the other desktop. They write on once their window stands there with the keyboard, and not while it still moves.
  static func turns(_ window: NSWindow) -> Bool {
    let from = ProcessInfo.processInfo.systemUptime
    DispatchQueue.main.sync {
      hasSettled = false
      window.toggleFullScreen(nil)
    }
    let isThere = { DispatchQueue.main.sync { hasSettled && window.isKeyWindow } }
    while !isThere() {
      guard ProcessInfo.processInfo.systemUptime - from < 15 else { return false }
      usleep(20_000)
    }
    slowestTurn = max(slowestTurn, ProcessInfo.processInfo.systemUptime - from)
    usleep(300_000)
    return true
  }
  static func arrives(_ pid: pid_t) -> Bool {
    for _ in 0..<200 where frontPid() != pid { usleep(10_000) }
    usleep(200_000)
    return frontPid() == pid
  }
  static func field(in one: AXUIElement) -> AXUIElement? {
    if (try? text(one, kAXRoleAttribute)) == kAXTextAreaRole { return one }
    return ((try? children(of: one)) ?? []).lazy.compactMap(field).first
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
    // Below the lines it is typed in, so that the writing goes on at its end.
    let at = CGPoint(x: frame.midX, y: CGDisplayBounds(CGMainDisplayID()).height - frame.minY - 12)
    guard inOrder().first(where: { $0.frame.contains(at) })?.pid == getpid() else { return }
    presses(at)
  }
  static func presses(_ at: CGPoint) {
    let hands = CGEventSource(stateID: .hidSystemState)
    for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
      CGEvent(mouseEventSource: hands, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
      usleep(2_000)
    }
  }
  static func chooses(_ id: String) {
    let all = TISCreateInputSourceList([kTISPropertyInputSourceID: id] as CFDictionary, false)?.takeRetainedValue() as? [TISInputSource]
    takes(all?.first, id)
  }
  /// Back to letters as they are, in whichever layout this machine has for them.
  static func plainly() { takes(TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(), "a layout for letters") }
  /// Where it is not to be had, all that is typed after would count as lost.
  static func takes(_ source: TISInputSource?, _ name: String) {
    guard let source, TISSelectInputSource(source) == noErr else {
      print("no such way of typing here: \(name)")
      exit(1)
    }
  }
}
