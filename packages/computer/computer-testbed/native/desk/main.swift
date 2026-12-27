// An application that many work in at once: a window for each file it is given, and it tells of every key and every press which
// window it came to. Beside it lies its log, a line for each. Nothing is told by what anybody meant to do.
import AppKit

private let log = Bundle.main.bundleURL.deletingLastPathComponent()
  .appendingPathComponent("\(Bundle.main.bundleIdentifier!.split(separator: ".").last!).log")
private func says(_ kind: String, _ window: NSWindow?, _ what: String = "") {
  if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
  let line: [String: Any] = ["at": ProcessInfo.processInfo.systemUptime, "kind": kind, "window": window?.title ?? "", "what": what]
  guard let data = try? JSONSerialization.data(withJSONObject: line, options: .sortedKeys), let file = try? FileHandle(forWritingTo: log) else { return }
  file.seekToEndOfFile()
  file.write(data + Data("\n".utf8))
  try? file.close()
}

private final class Paper: NSObject, NSTextViewDelegate {
  let file: URL
  let window: NSWindow
  private let page = NSTextView(frame: NSRect(x: 0, y: 0, width: 380, height: 160))

  init(_ file: URL) {
    self.file = file
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 420, height: 320), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    super.init()
    window.isReleasedWhenClosed = false
    window.title = file.deletingPathExtension().lastPathComponent
    window.representedURL = file
    page.string = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
    page.setAccessibilityLabel("Page")
    page.allowsUndo = true
    for off in [\NSTextView.isAutomaticSpellingCorrectionEnabled, \.isAutomaticQuoteSubstitutionEnabled, \.isAutomaticTextReplacementEnabled] { page[keyPath: off] = false }
    page.autoresizingMask = .width
    let around = NSScrollView(frame: page.frame)
    around.documentView = page
    around.hasVerticalScroller = true
    around.heightAnchor.constraint(equalToConstant: 160).isActive = true
    around.widthAnchor.constraint(equalToConstant: 380).isActive = true
    let few = NSPopUpButton(title: "Few", target: self, action: #selector(picks))
    few.addItems(withTitles: ["One", "Two", "Three"])
    few.setAccessibilityLabel("Few")
    let slide = NSSlider(value: 10, minValue: 0, maxValue: 100, target: self, action: #selector(slides))
    slide.widthAnchor.constraint(equalToConstant: 300).isActive = true
    slide.isContinuous = false
    slide.setAccessibilityLabel("Slide")
    let buttons = NSStackView(views: [NSButton(title: "Count", target: self, action: #selector(counts)), NSButton(title: "Ask", target: self, action: #selector(asks)), few])
    let stack = NSStackView(views: [buttons, slide, around])
    stack.orientation = .vertical
    window.contentView = stack
    window.center()
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(page)
    says("up", window, file.path)
  }
  @objc func saveDocument(_: Any?) {
    try? page.string.write(to: file, atomically: true, encoding: .utf8)
    says("saved", window)
  }
  @objc private func counts() { says("count", window) }
  @objc private func picks(_ one: NSPopUpButton) { says("pick", window, one.titleOfSelectedItem ?? "") }
  @objc private func slides(_ one: NSSlider) { says("slide", window, String(Int(one.doubleValue.rounded()))) }
  /// The whole application waits for the answer, as with many that ask whether to save.
  @objc private func asks() {
    DispatchQueue.main.async { [window] in
      let box = NSAlert()
      box.messageText = "Go on with \(window.title)?"
      for title in ["Yes", "No"] { box.addButton(withTitle: title) }
      says("asks", window)
      says("answered", window, box.runModal() == .alertFirstButtonReturn ? "yes" : "no")
    }
  }
}

private final class Desk: NSObject, NSApplicationDelegate {
  private var papers: [Paper] = []
  func applicationDidFinishLaunching(_: Notification) {
    let (bar, own, edit) = (NSMenu(), NSMenu(), NSMenu(title: "File"))
    own.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate), keyEquivalent: "q")
    edit.addItem(withTitle: "Save", action: #selector(save), keyEquivalent: "s").target = self
    for menu in [own, edit] {
      let item = NSMenuItem()
      item.submenu = menu
      bar.addItem(item)
    }
    NSApp.mainMenu = bar
    NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .flagsChanged]) { event in
      let window = event.window ?? NSApp.keyWindow
      let held = event.modifierFlags.intersection([.shift, .control, .option, .command]).rawValue
      switch event.type {
      case .keyDown: says("key", window, "\(held):\(event.charactersIgnoringModifiers ?? "")")
      case .flagsChanged: says("held", window, String(held))
      default: says("press", window, "\(Int(event.locationInWindow.x)) \(Int(event.locationInWindow.y))")
      }
      return event
    }
    says("began", nil)
  }
  func application(_: NSApplication, open files: [URL]) {
    for file in files where !papers.contains(where: { $0.file == file }) { papers.append(Paper(file)) }
  }
  func applicationDidUnhide(_: Notification) {
    guard Bundle.main.bundleIdentifier!.hasSuffix(".eager") else { return }
    says("shown", nil)
    // The system lets nothing to the front that shows no window, and one that takes itself for active does not ask again.
    for after in [0.05, 6] {
      DispatchQueue.main.asyncAfter(deadline: .now() + after) {
        says("forward", nil)
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: NSWorkspace.OpenConfiguration())
      }
    }
  }
  @objc private func save() { papers.first { $0.window.isKeyWindow }?.saveDocument(nil) }
}
private let desk = Desk()
NSApplication.shared.delegate = desk
NSApp.setActivationPolicy(.regular)
NSApp.run()
