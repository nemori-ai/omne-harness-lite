import AppKit

/// A person who goes on pressing in a window of their own, here and there in it, as with the mouse itself. Says at the last how
/// often they pressed and how often the window heard of it.
@main struct Asked {
  static let app = NSApplication.shared
  static let hardlyRests = CommandLine.arguments.contains("hardly-rests")
  nonisolated(unsafe) static var (pressed, heard, let_go) = (0, 0, 0)
  final class Pad: NSView {
    override func mouseDown(with _: NSEvent) { Asked.heard += 1 }
    override func mouseUp(with _: NSEvent) { Asked.let_go += 1 }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
  }
  static func main() {
    app.setActivationPolicy(.regular)
    signal(SIGTERM, SIG_IGN)
    let window = NSWindow(contentRect: NSRect(x: 300, y: 300, width: 300, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
    window.contentView = Pad()
    window.makeKeyAndOrderFront(nil)
    app.activate(ignoringOtherApps: true)
    let high = NSScreen.screens[0].frame.height
    let hands = CGEventSource(stateID: .hidSystemState)
    let isOver = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
    nonisolated(unsafe) var ends = false
    isOver.setEventHandler { ends = true }
    isOver.resume()
    Thread.detachNewThread {
      usleep(800_000)
      print("ready")
      fflush(stdout)
      while !ends {
        let at = CGPoint(x: 450, y: high - 400)
        for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
          CGEvent(mouseEventSource: hands, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
          usleep(8_000)
        }
        pressed += 1
        // Many at once, then a while: nobody presses on without end, and what is dragged begins only once they rest a moment.
        // Where they hardly rest it is just long enough for a menu to be opened, and only each fourth time for one to be used.
        let rest: useconds_t = !hardlyRests ? 600_000 : pressed % 40 == 0 ? 2_000_000 : 420_000
        usleep(pressed % 10 == 0 ? rest : 30_000)
      }
      usleep(400_000)
      print("{\"pressed\":\(pressed),\"heard\":\(heard),\"up\":\(let_go)}")
      exit(0)
    }
    app.run()
  }
}
