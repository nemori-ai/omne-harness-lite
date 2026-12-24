// A window that tells the truth: every key that reached it, every value it holds, and each time it lost its place.
import AppKit

final class TellingApplication: NSApplication {
  private var keys = 0
  private let stallEvery = Int(number("stall-every", 0))
  override func sendEvent(_ event: NSEvent) {
    defer { if event.type == .keyDown { log.write("handled") } }
    if event.type == .keyDown {
      log.write("key", ["chars": event.characters ?? "", "window": event.windowNumber])
      keys += 1
      if stallEvery > 0 && keys % stallEvery == 0 { usleep(UInt32(number("stall-ms", 120)) * 1000) }
    } else if [.scrollWheel, .mouseMoved, .leftMouseDragged, .leftMouseDown, .leftMouseUp].contains(event.type) {
      log.write(
        "came",
        ["type": Int(event.type.rawValue), "x": event.locationInWindow.x, "y": event.locationInWindow.y, "window": event.window?.windowNumber ?? 0])
    }
    // Counted against the keys that went down: one of them left down would go on writing.
    if event.type == .keyUp { log.write("key-up") }
    super.sendEvent(event)
  }
}

@MainActor final class Owner: NSObject, NSApplicationDelegate {
  private var window: NSWindow!
  private var twin: NSWindow?
  private var controls: Controls?
  private let trial = Trial()
  private var second: NSWindow?

  func applicationDidFinishLaunching(_: Notification) {
    let frame = NSRect(x: number("x", 200), y: number("y", 300), width: 460, height: 320)
    window = NSWindow(
      contentRect: frame, styleMask: [.titled, .closable], backing: .buffered, defer: false)
    window.title = argument("title") ?? "Testbed"
    let text = NSTextView(frame: NSRect(x: 12, y: 12, width: 436, height: 296))
    text.isRichText = false
    text.isAutomaticSpellingCorrectionEnabled = false
    text.isAutomaticTextCompletionEnabled = false
    text.isContinuousSpellCheckingEnabled = false
    text.allowedInputSourceLocales = [NSAllRomanInputSourcesLocaleIdentifier]
    if argument("show") == "controls" {
      let made = Controls()
      window.setContentSize(made.view.frame.size)
      window.contentView = made.view
      controls = made
    } else if argument("show") == "trial" {
      window.contentView = trial.view
    } else if argument("show") == "canvas" {
      window.contentView = Canvas(frame: NSRect(x: 0, y: 0, width: 460, height: 320))
    } else {
      window.contentView!.addSubview(text)
      window.makeFirstResponder(text)
    }
    if argument("show") == "twin" {
      openTwin()
    } else if Bundle.main.bundleIdentifier?.hasSuffix(".forward") == true {
      // The system refuses an application that was started quietly the front, but not one that is asked to be opened.
      window.makeKeyAndOrderFront(nil)
      NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: NSWorkspace.OpenConfiguration())
    } else if argument("front") == "yes" {
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
      // Once nobody has touched the machine for long the system refuses this too, and takes the other way for a wish.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
        guard !NSApp.isActive else { return }
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: NSWorkspace.OpenConfiguration())
      }
    } else {
      window.orderFrontRegardless()
    }
    if argument("second") == "trial" { openSecond() }
    tell(NSWindow.didResignKeyNotification, "keyboard")
    tell(NSApplication.didResignActiveNotification, "front")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
      self.controls?.tell(lie: argument("lie"))
      if argument("show") == "trial" { self.trial.tell(self.window) }
      if let second = self.second { self.trial.tell(second) }
      log.write("ready", ["pid": Int(getpid()), "window": self.window.windowNumber, "key": self.window.isKeyWindow])
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + number("seconds", 60)) {
      log.write("final", ["text": text.string])
      exit(0)
    }
  }

  /// A window to be told apart from the next: at a signal it is closed and one just like it opened.
  private func openTwin() {
    let made = NSWindow(
      contentRect: NSRect(x: 60, y: 60, width: 300, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
    made.isReleasedWhenClosed = false
    made.title = window.title
    made.contentView = NSTextField(labelWithString: "Twin")
    made.orderFrontRegardless()
    twin = made
    signal(SIGUSR1, SIG_IGN)
    let asked = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: .main)
    asked.setEventHandler {
      self.twin?.close()
      asked.cancel()
      self.openTwin()
      log.write("again", [:])
    }
    asked.resume()
    again = asked
  }
  private var again: DispatchSourceSignal?

  /// Another window of the same application, for the agent to act in while the person works in the first.
  private func openSecond() {
    let made = NSWindow(
      contentRect: NSRect(x: 760, y: 300, width: 460, height: 320), styleMask: [.titled], backing: .buffered, defer: false)
    made.isReleasedWhenClosed = false
    made.title = "Testbed second"
    made.contentView = trial.view
    made.orderFront(nil)
    window.makeKeyAndOrderFront(nil)
    second = made
  }

  private func tell(_ name: Notification.Name, _ part: String) {
    NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in
      log.write("lost", ["part": part])
    }
  }
}

leaveIfOver()
let app = TellingApplication.shared
let owner: NSApplicationDelegate = MainActor.assumeIsolated {
  if argument("trial") == nil { return Owner() as NSApplicationDelegate }
  return BenchOwner()
}
app.delegate = owner
app.setActivationPolicy(.regular)
app.run()
