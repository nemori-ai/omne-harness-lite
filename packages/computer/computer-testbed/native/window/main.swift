// A window that tells the truth: every key that reached it, every value it holds, and each time it lost its place.
import AppKit

final class TellingApplication: NSApplication {
  override func sendEvent(_ event: NSEvent) {
    if event.type == .keyDown {
      log.write("key", ["chars": event.characters ?? "", "window": event.windowNumber])
    }
    super.sendEvent(event)
  }
}

@MainActor final class Owner: NSObject, NSApplicationDelegate {
  private var window: NSWindow!
  private var twin: NSWindow?
  private var controls: Controls?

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
    } else if argument("show") == "canvas" {
      window.contentView = Canvas(frame: NSRect(x: 0, y: 0, width: 460, height: 320))
    } else {
      window.contentView!.addSubview(text)
      window.makeFirstResponder(text)
    }
    if argument("show") == "twin" {
      openTwin()
    } else if argument("front") == "yes" {
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    } else {
      window.orderFrontRegardless()
    }
    tell(NSWindow.didResignKeyNotification, "keyboard")
    tell(NSApplication.didResignActiveNotification, "front")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
      self.controls?.tell(lie: argument("lie"))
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

  private func tell(_ name: Notification.Name, _ part: String) {
    NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in
      log.write("lost", ["part": part])
    }
  }
}

let app = TellingApplication.shared
let owner = MainActor.assumeIsolated { Owner() }
app.delegate = owner
app.setActivationPolicy(.regular)
app.run()
