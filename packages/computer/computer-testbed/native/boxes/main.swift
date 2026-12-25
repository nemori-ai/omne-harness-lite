// An application that does what is hard to keep out of the way of a person: boxes and panels of its own, new windows in the
// middle of the main screen, and coming to the front. What it was told is in `boxes.log` beside it.
import AppKit

private let log = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("boxes.log")
private func says(_ text: String) {
  if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
  guard let file = try? FileHandle(forWritingTo: log) else { return }
  file.seekToEndOfFile()
  file.write(Data("\(text)\n".utf8))
  try? file.close()
}
private final class Boxes: NSObject, NSApplicationDelegate {
  private var all: [NSWindow] = []

  private func make(_ title: String) -> NSWindow {
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 420, height: 260), styleMask: [.titled, .closable, .resizable], backing: .buffered,
      defer: false)
    window.isReleasedWhenClosed = false
    window.title = title
    window.center()
    all.append(window)
    return window
  }
  func applicationDidFinishLaunching(_: Notification) {
    let (window, stack) = (make("Boxes"), NSStackView())
    stack.orientation = .vertical
    let does: [(String, Selector)] = [
      ("Ask", #selector(ask)), ("Panel", #selector(panel)), ("New", #selector(new)), ("Front", #selector(front)), ("Sheet", #selector(sheet)),
    ]
    for (title, action) in does { stack.addArrangedSubview(NSButton(title: title, target: self, action: action)) }
    window.contentView = stack
    window.makeKeyAndOrderFront(nil)
    says("up")
  }
  @objc private func ask() {
    DispatchQueue.main.async {
      let box = NSAlert()
      box.messageText = "Go on?"
      for title in ["Yes", "No"] { box.addButton(withTitle: title) }
      says("ask \(box.runModal() == .alertFirstButtonReturn ? "yes" : "no")")
    }
  }
  @objc private func panel() { DispatchQueue.main.async { NSOpenPanel().begin { says("panel \($0 == .OK ? "ok" : "cancel")") } } }
  @objc private func new() {
    make("Second").makeKeyAndOrderFront(nil)
    says("new")
  }
  @objc private func front() {
    NSApp.activate(ignoringOtherApps: true)
    says("front")
  }
  @objc private func sheet() {
    let box = NSAlert()
    box.messageText = "Keep?"
    box.addButton(withTitle: "Keep")
    box.beginSheetModal(for: all[0]) { _ in says("sheet") }
  }
}
private let boxes = Boxes()
NSApplication.shared.delegate = boxes
NSApp.setActivationPolicy(.regular)
NSApp.run()
