// The windows of the third leg: the one the person types in, the one that is acted on, or both in one application.
import AppKit

private final class Stamped: NSWindow {
  var stamps = 0
  @objc func stamp(_: Any?) { stamps += 1 }
}

@MainActor final class BenchOwner: NSObject, NSApplicationDelegate, NSWindowDelegate {
  private let bench = Bench()
  private let grid = argument("grid") == "yes" ? Grid(frame: NSRect(x: 0, y: 0, width: 460, height: 340)) : nil
  private let text = NSTextView(frame: NSRect(x: 0, y: 0, width: 460, height: 370))
  private let isPerson = argument("trial") == "person"
  private let editor = Composing()
  private var work: Stamped?
  private var acted: Stamped?
  private var ledger: Ledger?
  private var marked = 0
  private var settled = false

  func applicationWillFinishLaunching(_: Notification) {
    if argument("documents") == "yes" { _ = Papers() }
    let (bar, file, own) = (NSMenu(), NSMenu(title: "File"), NSMenu())
    let mark = NSMenuItem(title: "Mark", action: #selector(mark), keyEquivalent: "j")
    mark.target = self
    file.addItem(mark)
    file.addItem(NSMenuItem(title: "Stamp", action: #selector(Stamped.stamp), keyEquivalent: ""))
    for menu in [own, file] {
      let item = NSMenuItem()
      item.submenu = menu
      bar.addItem(item)
    }
    NSApp.mainMenu = bar
  }
  @objc private func mark() { marked += 1 }
  /// As most applications of documents do when the system asks one without a window to show itself, but not at its start.
  func applicationShouldOpenUntitledFile(_: NSApplication) -> Bool { settled && argument("untitled") == "yes" }

  func applicationDidFinishLaunching(_: Notification) {
    if !isPerson || argument("second") == "yes" {
      let box = isPerson ? CGRect(x: 340, y: 120, width: 460, height: 400) : wantedPlace()
      acted = window("Testbed bench", box, grid.map(besides) ?? bench.view)
      acted?.orderFrontRegardless()
    }
    if isPerson { openWork() }
    raises = whenAsked { [weak self] in self?.disturbs() }
    NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: nil) { _ in
      log.write("active")
    }
    ledger = Ledger(holds: { [unowned self] in holds() }, obey: { [unowned self] in obey($0) })
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.tell() }
    DispatchQueue.main.asyncAfter(deadline: .now() + number("seconds", 60)) { exit(0) }
  }

  private var raises: DispatchSourceSignal?
  private let asked = NSTextField()
  private func disturbs() {
    switch argument("does") {
    case "question":
      // Behind the window of the person, as the system puts those of whoever is not in front: only the keyboard goes to it.
      let made = window("Testbed question", CGRect(x: 60, y: 500, width: 260, height: 90), NSView())
      asked.frame = NSRect(x: 20, y: 30, width: 200, height: 24)
      made.contentView?.addSubview(asked)
      if let acted { made.order(.below, relativeTo: acted.windowNumber) }
      made.makeKey()
      made.makeFirstResponder(asked)
    case "other":
      let other = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("Testbed Modern.app")
      NSWorkspace.shared.openApplication(at: other, configuration: NSWorkspace.OpenConfiguration())
    case "copies":
      // Not the clipboard of whoever sits here.
      NSPasteboard(name: NSPasteboard.Name("test.computer-testbed")).clearContents()
    default: acted?.orderFrontRegardless()
    }
  }
  /// At a signal of a test: does by itself what no step asked for, such as putting its window over that of the person.
  private func whenAsked(_ work: @escaping () -> Void) -> DispatchSourceSignal {
    signal(SIGUSR1, SIG_IGN)
    let asked = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: .main)
    asked.setEventHandler(handler: work)
    asked.resume()
    return asked
  }

  private func window(_ title: String, _ box: CGRect, _ content: NSView) -> Stamped {
    let made = Stamped(
      contentRect: .zero, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    made.isReleasedWhenClosed = false
    made.isRestorable = false
    made.title = title
    made.delegate = self
    made.contentView = content
    if argument("quiet") == "yes" {
      made.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)) - 1)
      made.ignoresMouseEvents = true
    }
    place(made, box)
    return made
  }
  /// The cells, and what shows others in their place.
  private func besides(_ grid: Grid) -> NSView {
    let all = NSView(frame: NSRect(x: 0, y: 0, width: 460, height: 370))
    let next = NSButton(title: "Next sheet", target: grid, action: #selector(Grid.next))
    next.frame = NSRect(x: 20, y: 340, width: 120, height: 28)
    let name = NSTextField(frame: NSRect(x: 160, y: 342, width: 140, height: 24))
    name.setAccessibilityLabel("Name")
    for one in [grid, next, name, grid.band] { all.addSubview(one) }
    return all
  }
  private func openWork() {
    text.isRichText = false
    text.isAutomaticSpellingCorrectionEnabled = false
    text.isAutomaticTextCompletionEnabled = false
    text.isContinuousSpellCheckingEnabled = false
    text.allowedInputSourceLocales = argument("ime") == "yes" ? ["zh-Hans"] : [NSAllRomanInputSourcesLocaleIdentifier]
    let made = window("Testbed person", wantedPlace(), text)
    made.makeKeyAndOrderFront(nil)
    made.makeFirstResponder(text)
    NSApp.activate(ignoringOtherApps: true)
    for (name, object, part) in [
      (NSWindow.didResignKeyNotification, made as AnyObject, "keyboard"),
      (NSApplication.didResignActiveNotification, NSApp as AnyObject, "front"),
    ] {
      NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { _ in
        log.write("lost", ["part": part])
      }
    }
    work = made
  }
  func windowWillReturnFieldEditor(_: NSWindow, to client: Any?) -> Any? {
    guard client as? NSTextField === bench.field else { return nil }
    editor.isFieldEditor = true
    return editor
  }

  private func holds() -> [String: Any] {
    var now: [String: Any] = ["marked": marked, "asked": asked.stringValue]
    if isPerson { now["typed"] = argument("ime") == "yes" ? text.string : String(text.string.suffix(12)) }
    now["stamped-work"] = work?.stamps ?? 0
    if argument("untitled") == "yes" {
      let mine = NSApp.windows.filter { $0.styleMask.contains(.titled) }
      now["open"] = mine.filter { $0.isVisible && !$0.isMiniaturized }.count
      now["papers"] = NSDocumentController.shared.documents.count
    }
    guard let acted else { return now }
    now["stamped-bench"] = acted.stamps
    now["minimized"] = acted.isMiniaturized
    now["visible"] = acted.isVisible
    now["frame"] = placeOf(acted)
    now["documents"] = argument("documents") == "yes" ? NSDocumentController.shared.documents.count : 0
    return now.merging(grid?.holds() ?? bench.holds()) { mine, _ in mine }
  }

  private func obey(_ order: [String: Any]) {
    if order["forward"] != nil { return work?.orderFrontRegardless() ?? () }
    if order["steal"] != nil {
      return NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: NSWorkspace.OpenConfiguration())
    }
    if let how = order["put"] as? String { return put(how) }
    if order["hide"] != nil { return NSApp.hide(nil) }
    if let flash = order["flash"] as? [String: Double] { return self.flash(flash) }
    if let on = order["tick"] as? Bool { return bench.ticks.tick(on) }
    if let on = order["sheet"] as? Bool { return hangs(on) }
    if order["full"] != nil { return (acted ?? work)?.toggleFullScreen(nil) ?? () }
    if order["shut"] != nil { return acted?.close() ?? () }
    marked = 0
    work?.stamps = 0
    acted?.stamps = 0
    bench.setBack(order)
    if argument("documents") == "yes" { for one in NSDocumentController.shared.documents { one.close() } }
    guard let acted, !isPerson else { return }
    let small = order["minimized"] as? Bool ?? false
    if small != acted.isMiniaturized { small ? acted.miniaturize(nil) : acted.deminiaturize(nil) }
    if !small && !acted.isVisible { acted.orderFrontRegardless() }
    if !small { place(acted, wantedPlace()) }
  }

  /// What an application asks before it goes on, hung on its window.
  private func hangs(_ on: Bool) {
    guard on else { return acted?.attachedSheet.map { acted?.endSheet($0) } ?? () }
    let sheet = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 260, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
    acted?.beginSheet(sheet)
  }
  private func put(_ how: String) {
    for one in NSDocumentController.shared.documents { one.close() }
    switch how {
    case "small": work?.miniaturize(nil)
    case "gone": work?.close()
    default:
      if work?.isMiniaturized == true { work?.deminiaturize(nil) }
      work?.makeKeyAndOrderFront(nil)
      work?.makeFirstResponder(text)
    }
  }

  /// Comes over the window of the person for a moment and goes back under it, and makes sure each time that it was over it.
  private func flash(_ how: [String: Double]) {
    guard let acted, let below = how["below"].map({ Int($0) }) else { return }
    let hold = UInt64((how["ms"] ?? 40) * 1e6)
    Task { @MainActor in
      for at in 0..<Int(how["times"] ?? 1) {
        let raised = nowNs()
        acted.orderFrontRegardless()
        CATransaction.flush()
        let ids = windows().map(\.id)
        let mine = ids.firstIndex(of: UInt32(acted.windowNumber)) ?? .max
        let above = mine < ids.firstIndex(of: UInt32(below)) ?? .max
        while nowNs() - raised < hold { usleep(200) }
        acted.order(.below, relativeTo: below)
        CATransaction.flush()
        log.write("flash", ["at": at, "from": raised, "to": nowNs(), "above": above])
        try? await Task.sleep(for: .milliseconds(120))
      }
      log.write("flashed", ["n": how["n"] ?? 0])
    }
  }

  private func tell() {
    settled = true
    if let acted, grid == nil { log.write("places", bench.places(in: acted)) }
    log.write("ready", [
      "pid": Int(getpid()), "window": (acted ?? work)?.windowNumber ?? 0, "work": work?.windowNumber ?? 0,
      "key": work?.isKeyWindow ?? false,
    ])
  }
}
