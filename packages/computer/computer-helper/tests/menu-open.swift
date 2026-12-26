import AppKit

/// A person who opened a menu of their own with the mouse, in a window of theirs that is in front, and leaves it open until
/// this is told to end. Says when it opened and closed; one that something else closed they open again.
@main struct Asked {
  static let app = NSApplication.shared
  nonisolated(unsafe) static var (isOver, isOpen, began, times) = (false, false, 0.0, [String]())
  static func says(_ what: String) { times.append("\(what) \(Int((ProcessInfo.processInfo.systemUptime - began) * 1000))") }
  /// By the window server: a button does not tell of its own menu.
  static func isUp() -> Bool {
    (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []).contains {
      $0[kCGWindowOwnerPID as String] as? pid_t == getpid() && $0[kCGWindowLayer as String] as? Int ?? 0 > 0
    }
  }

  static func main() {
    app.setActivationPolicy(.regular)
    signal(SIGTERM, SIG_IGN)
    let window = NSWindow(contentRect: NSRect(x: 300, y: 300, width: 300, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
    let button = NSPopUpButton(frame: NSRect(x: 80, y: 90, width: 140, height: 28))
    button.addItems(withTitles: ["Alpha", "Beta", "Gamma"])
    window.contentView!.addSubview(button)
    let told = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
    told.setEventHandler {
      isOver = true
      print(times.joined(separator: ", "))
      exit(0)
    }
    told.resume()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
      window.makeKeyAndOrderFront(nil)
      app.activate(ignoringOtherApps: true)
    }
    Thread {
      usleep(1_200_000)
      print("ready")
      fflush(stdout)
      began = ProcessInfo.processInfo.systemUptime
      let hands = CGEventSource(stateID: .hidSystemState)
      var shut = 0.0
      while !isOver {
        let (now, up) = (ProcessInfo.processInfo.systemUptime, isUp())
        if up != isOpen {
          (isOpen, shut) = (up, now)
          says(up ? "open" : "closed")
        }
        if !up, now - shut > 1, frontPid() == getpid() {
          shut = now
          let box = DispatchQueue.main.sync { window.convertToScreen(button.convert(button.bounds, to: nil)) }
          let at = CGPoint(x: box.midX, y: CGDisplayBounds(CGMainDisplayID()).height - box.midY)
          says("presses at \(Int(at.x)),\(Int(at.y)) over \(inOrder(onAnyLayer: true).first { $0.frame.contains(at) }.map { "\($0.pid == getpid()) \($0.frame)" } ?? "none")")
          for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
            let event = CGEvent(mouseEventSource: hands, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)
            event?.setIntegerValueField(.mouseEventClickState, value: 1)
            event?.post(tap: .cghidEventTap)
            usleep(60_000)
          }
        }
        usleep(20_000)
      }
    }.start()
    app.run()
  }
}
