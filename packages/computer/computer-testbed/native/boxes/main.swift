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
/// A button that is there only while the pointer is over the line it is in, as many applications have them.
private final class HoverLine: NSView {
  let button: NSButton
  init(_ button: NSButton) {
    self.button = button
    super.init(frame: NSRect(x: 0, y: 0, width: 200, height: 28))
    let words = NSTextField(labelWithString: "A line")
    words.frame = NSRect(x: 0, y: 4, width: 80, height: 20)
    button.frame = NSRect(x: 100, y: 0, width: 90, height: 28)
    button.isHidden = true
    for one in [words, button] { addSubview(one) }
    widthAnchor.constraint(equalToConstant: 200).isActive = true
    heightAnchor.constraint(equalToConstant: 28).isActive = true
    addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
  }
  required init?(coder _: NSCoder) { nil }
  override func mouseEntered(with _: NSEvent) { button.isHidden = false; says("over") }
  override func mouseExited(with _: NSEvent) { button.isHidden = true; says("off") }
}
/// Where a card can be put.
private final class Shelf: NSView {
  override init(frame: NSRect) { super.init(frame: frame); registerForDraggedTypes([.string]) }
  required init?(coder _: NSCoder) { nil }
  override func draw(_: NSRect) { NSColor.systemOrange.setFill(); bounds.fill() }
  override func draggingEntered(_: NSDraggingInfo) -> NSDragOperation { .copy }
  override func performDragOperation(_: NSDraggingInfo) -> Bool { says("dropped"); return true }
}
/// Says of the other button when it comes, whatever is made of it.
private final class Label: NSTextField {
  override func rightMouseDown(with event: NSEvent) {
    says("right \(event.buttonNumber) \(event.clickCount) \(menu == nil ? "none" : "menu")")
    super.rightMouseDown(with: event)
  }
}
private final class Boxes: NSObject, NSApplicationDelegate, NSTextViewDelegate, NSMenuDelegate {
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
    let few = NSPopUpButton(title: "Few", target: self, action: #selector(picks))
    few.addItems(withTitles: ["One", "Two", "Three"])
    few.setAccessibilityLabel("Few")
    let ends = NSComboBox(frame: NSRect(x: 0, y: 0, width: 160, height: 26))
    ends.addItems(withObjectValues: ["apple", "apricot", "avocado"])
    ends.completes = true
    ends.setAccessibilityLabel("Fruit")
    let marks = NSMenu()
    marks.delegate = self
    for title in ["Mark", "Stamp"] { marks.addItem(withTitle: title, action: #selector(marked), keyEquivalent: "").target = self }
    let more = NSMenuItem(title: "More", action: nil, keyEquivalent: "")
    more.submenu = NSMenu()
    more.submenu!.addItem(withTitle: "Deep", action: #selector(marked), keyEquivalent: "").target = self
    marks.addItem(more)
    let here = Label(labelWithString: "Press me the other way")
    here.menu = marks
    let line = HoverLine(NSButton(title: "Archive", target: self, action: #selector(archive)))
    let text = NSTextView(frame: NSRect(x: 0, y: 0, width: 300, height: 60))
    text.setAccessibilityLabel("Rich")
    text.delegate = self
    text.widthAnchor.constraint(equalToConstant: 300).isActive = true
    text.heightAnchor.constraint(equalToConstant: 60).isActive = true
    let slide = NSSlider(value: 10, minValue: 0, maxValue: 100, target: self, action: #selector(slides))
    slide.widthAnchor.constraint(equalToConstant: 200).isActive = true
    slide.isContinuous = false
    let (card, shelf) = (Card(says), Shelf())
    for one in [card, shelf] as [NSView] {
      one.widthAnchor.constraint(equalToConstant: 80).isActive = true
      one.heightAnchor.constraint(equalToConstant: 24).isActive = true
    }
    let across = NSStackView(views: [card, shelf])
    across.spacing = 60
    for one in [few, ends, here, line, text, slide, across] as [NSView] { stack.addArrangedSubview(one) }
    window.setContentSize(NSSize(width: 420, height: 530))
    window.contentView = stack
    window.makeKeyAndOrderFront(nil)
    // Where the middle of each is, from the upper left corner of the window.
    window.layoutIfNeeded()
    let asks = stack.arrangedSubviews.compactMap { $0 as? NSButton }.first { $0.title == "Ask" }!
    let named: [(String, NSView)] = [("Few", few), ("Fruit", ends), ("Here", here), ("Line", line), ("Archive", line.button), ("Rich", text), ("Ask", asks), ("Slide", slide), ("Card", card), ("Shelf", shelf)]
    let places = Dictionary(uniqueKeysWithValues: named.map { name, one -> (String, [Double]) in
      let box = one.convert(one.bounds, to: nil)
      return (name, [box.midX, window.frame.height - box.midY])
    })
    says(String(decoding: try! JSONSerialization.data(withJSONObject: places, options: .sortedKeys), as: UTF8.self))
    says("up")
  }
  @objc private func picks(_ one: NSPopUpButton) { says("pick \(one.titleOfSelectedItem ?? "")") }
  @objc private func slides(_ one: NSSlider) { says("slide \(Int((one.doubleValue / 10).rounded()) * 10)") }
  @objc private func marked(_ one: NSMenuItem) { says("marked \(one.title)") }
  func menuWillOpen(_: NSMenu) { says("menu opens \(NSApp.isActive)") }
  func menuDidClose(_: NSMenu) { says("menu closes") }
  @objc private func archive() { says("archive") }
  func textDidChange(_ told: Notification) {
    guard let text = told.object as? NSTextView, let kept = text.textStorage else { return }
    var parts: [String] = []
    kept.enumerateAttribute(.font, in: NSRange(location: 0, length: kept.length)) { font, range, _ in
      let isBold = (font as? NSFont).map { NSFontManager.shared.traits(of: $0).contains(.boldFontMask) } ?? false
      parts.append((isBold ? "b:" : "") + kept.attributedSubstring(from: range).string)
    }
    says("rich \(parts.joined(separator: "|"))")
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
