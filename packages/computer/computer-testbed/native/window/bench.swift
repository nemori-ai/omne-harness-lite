// The controls the trials of the third leg act on. What each of them holds, and how often the application was told of it,
// is read here and nowhere else: whoever acts is never asked.
import AppKit

private final class Flat: NSView {
  override var isFlipped: Bool { true }
}
private final class Tile: NSView {
  var flagged = 0
  override func draw(_: NSRect) {
    NSColor.systemTeal.setFill()
    bounds.fill()
  }
  override func isAccessibilityElement() -> Bool { true }
  override func accessibilityRole() -> NSAccessibility.Role? { .group }
  override func accessibilityCustomActions() -> [NSAccessibilityCustomAction]? {
    [NSAccessibilityCustomAction(name: "Flag") { [self] in
      flagged += 1
      return true
    }]
  }
}

/// Says that it moves by itself, and leaves what comes to it to be told of.
private final class Strip: NSView {
  override func isAccessibilityElement() -> Bool { true }
  override func accessibilityRole() -> NSAccessibility.Role? { .slider }
  override func mouseDown(with _: NSEvent) {}
  override func mouseDragged(with _: NSEvent) {}
}

/// Shows how often it changed as a row of squares, a black one for each bit set, so a picture of it tells how old it is.
final class Ticks: NSView {
  private var n = 0
  private var timer: Timer?
  override func draw(_: NSRect) {
    for bit in 0..<12 {
      (n >> bit & 1 == 1 ? NSColor.black : .white).setFill()
      NSRect(x: Double(bit) * 10, y: 0, width: 10, height: 10).fill()
    }
  }
  func tick(_ on: Bool) {
    timer?.invalidate()
    guard on else { return }
    timer = Timer.scheduledTimer(withTimeInterval: 1 / 60, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.n = (self.n + 1) & 0xFFF
        self.needsDisplay = true
        log.write("tick", ["n": self.n])
      }
    }
  }
}

/// Says when an input method took what was typed, instead of the text itself.
final class Composing: NSTextView {
  /// As a tool bar does: a choice is for the text that has the keyboard, and the list shows what holds for that text.
  var dyed = "Plain"
  weak var dyes: NSPopUpButton?
  @objc func dye(_ choice: NSPopUpButton) { dyed = choice.titleOfSelectedItem ?? "" }
  override func becomeFirstResponder() -> Bool {
    dyes?.selectItem(withTitle: dyed)
    return super.becomeFirstResponder()
  }
  override func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) {
    log.write("marked")
    super.setMarkedText(string, selectedRange: selectedRange, replacementRange: replacementRange)
  }
}

@MainActor final class Bench: NSObject, NSTextFieldDelegate, NSTextViewDelegate, NSTableViewDataSource,
  NSTableViewDelegate, NSTabViewDelegate
{
  let view: NSView = Flat(frame: NSRect(x: 0, y: 0, width: 460, height: 370))
  let field = NSTextField()
  let ticks = Ticks()
  let area = Composing(frame: NSRect(x: 0, y: 0, width: 200, height: 36))
  private let words = NSTextView(frame: NSRect(x: 0, y: 0, width: 420, height: 22))
  private let slider = NSSlider(value: 0.05, minValue: 0, maxValue: 1, target: nil, action: nil)
  private let scroll = NSScrollView()
  private let rows = NSTableView()
  private let tabs = NSTabView()
  private let popup = NSPopUpButton()
  private let dyes = NSPopUpButton()
  private let stepper = NSStepper()
  private let check = NSButton(checkboxWithTitle: "Express", target: nil, action: nil)
  private let radios = ["Morning", "Evening"].map { NSButton(radioButtonWithTitle: $0, target: nil, action: nil) }
  private let tile = Tile()
  private var shown: [String: NSView] = [:]
  private var informed: [String: Int] = [:]
  private var named = ""
  private var carried: [String] = []

  override init() {
    super.init()
    marks()
    texts()
    lists()
  }

  private func add(_ id: String, _ one: NSView, _ box: (Double, Double, Double, Double)) {
    one.frame = NSRect(x: box.0, y: box.1, width: box.2, height: box.3)
    one.setAccessibilityIdentifier(id)
    view.addSubview(one)
    shown[id] = one
  }
  private func acts(_ id: String, _ one: NSControl, _ box: (Double, Double, Double, Double)) {
    one.target = self
    one.action = #selector(acted)
    add(id, one, box)
  }
  @objc private func acted(_ sender: NSControl) { informed[sender.accessibilityIdentifier(), default: 0] += 1 }
  /// macOS 14 tells of this one as if something else had sent it.
  @objc private func stepped() { informed["stepper", default: 0] += 1 }

  private func marks() {
    add("ticks", ticks, (20, 2, 120, 10))
    acts("slider", slider, (20, 16, 200, 24))
    acts("button", NSButton(title: "Press", target: nil, action: nil), (20, 50, 100, 28))
    add("tile", tile, (130, 50, 90, 28))
    acts("popup", popup, (20, 232, 140, 26))
    popup.toolTip = "Size"
    popup.addItems(withTitles: ["One", "Two", "Three", "New York", "New Jersey"])
    dyes.addItems(withTitles: ["Plain", "Red"])
    (dyes.target, dyes.action, area.dyes) = (self, #selector(dyes(_:)), dyes)
    add("dyes", dyes, (164, 232, 72, 26))
    acts("check", check, (240, 262, 90, 22))
    add("card", Card { [weak self] in self?.carried.append($0) }, (340, 262, 50, 22))
    acts("stepper", stepper, (400, 258, 20, 28))
    stepper.action = #selector(stepped)
    acts("radio-a", radios[0], (240, 290, 90, 22))
    acts("radio-b", radios[1], (340, 290, 90, 22))
    add("strip", Strip(), (232, 320, 208, 24))
  }
  private func texts() {
    field.delegate = self
    add("field", field, (240, 16, 200, 24))
    for text in [area, words] {
      text.isRichText = false
      text.isAutomaticSpellingCorrectionEnabled = false
      text.isAutomaticTextCompletionEnabled = false
      text.isContinuousSpellCheckingEnabled = false
      text.font = .systemFont(ofSize: 13)
      text.delegate = self
    }
    words.string = "The quick brown fox jumps over the lazy dog"
    words.isEditable = false
    add("area", area, (240, 46, 200, 36))
    add("words", words, (20, 88, 420, 22))
  }
  private func lists() {
    scroll.documentView = Flat(frame: NSRect(x: 0, y: 0, width: 180, height: 3000))
    scroll.hasVerticalScroller = true
    add("scroll", scroll, (20, 120, 200, 100))
    let column = NSTableColumn(identifier: .init("Item"))
    column.width = 170
    rows.addTableColumn(column)
    rows.headerView = nil
    rows.allowsMultipleSelection = true
    rows.dataSource = self
    rows.delegate = self
    rows.target = self
    rows.doubleAction = #selector(doubled)
    rows.setAccessibilityIdentifier("rows")
    let holder = NSScrollView()
    holder.documentView = rows
    add("rows-holder", holder, (240, 120, 200, 130))
    for name in ["First", "Second"] {
      let tab = NSTabViewItem(identifier: name)
      tab.label = name
      tabs.addTabViewItem(tab)
    }
    tabs.delegate = self
    add("tabs", tabs, (20, 264, 200, 90))
  }

  @objc private func dyes(_ choice: NSPopUpButton) { NSApp.sendAction(#selector(Composing.dye), to: nil, from: choice) }
  @objc private func doubled() { informed["doubled", default: 0] += 1 }
  func numberOfRows(in _: NSTableView) -> Int { 20 }
  func tableView(_: NSTableView, objectValueFor _: NSTableColumn?, row: Int) -> Any? { "Item \(row)" }
  func tableViewSelectionDidChange(_: Notification) { informed["rows", default: 0] += 1 }
  func tabView(_: NSTabView, didSelect _: NSTabViewItem?) { informed["tabs", default: 0] += 1 }
  func controlTextDidEndEditing(_: Notification) { named = field.stringValue }
  func textDidChange(_: Notification) { informed["text", default: 0] += 1 }
  func textViewDidChangeSelection(_ notification: Notification) {
    informed[notification.object as? NSTextView === words ? "words" : "area", default: 0] += 1
  }

  func holds() -> [String: Any] {
    let typing = field.currentEditor()
    return [
      "slider": (slider.doubleValue * 1e4).rounded() / 1e4, "scrolled": scroll.contentView.bounds.minY,
      "popup": popup.titleOfSelectedItem ?? "", "check": check.state == .on, "stepper": stepper.doubleValue,
      "radio": radios[0].state == .on ? "a" : radios[1].state == .on ? "b" : "", "flagged": tile.flagged,
      "tab": tabs.selectedTabViewItem?.label ?? "", "rows": rows.selectedRowIndexes.map { $0 },
      "last-row-seen": rows.rows(in: rows.visibleRect).upperBound - 1,
      "field": typing?.string ?? field.stringValue, "named": named, "area": area.string, "dyed": area.dyed,
      "words-selected": chosen(words), "area-selected": chosen(area),
      "field-selected": typing.map { ($0.string as NSString).substring(with: $0.selectedRange) } ?? "",
      "informed": informed, "carried": carried,
    ]
  }
  private func chosen(_ text: NSTextView) -> String { (text.string as NSString).substring(with: text.selectedRange()) }

  func setBack(_ order: [String: Any]) {
    slider.doubleValue = 0.05
    scroll.contentView.scroll(to: .zero)
    popup.selectItem(at: 0)
    dyes.selectItem(at: 0)
    area.dyed = "Plain"
    check.state = .off
    for radio in radios { radio.state = .off }
    stepper.doubleValue = 0
    tile.flagged = 0
    tabs.selectTabViewItem(at: 0)
    rows.deselectAll(nil)
    words.setSelectedRange(NSRange(location: 0, length: 0))
    area.string = order["area"] as? String ?? ""
    field.currentEditor()?.string = ""
    field.stringValue = order["field"] as? String ?? ""
    named = ""
    (informed, carried) = ([:], [])
  }

  /// Where each of them is, from the top left corner of the window; the slider also tells where its knob is at 0 and 1.
  func places(in window: NSWindow) -> [String: Any] {
    func box(_ rect: NSRect, of one: NSView) -> [Double] {
      let place = one.convert(rect, to: nil)
      return [place.minX, window.frame.height - place.maxY, place.width, place.height]
    }
    var places = shown.mapValues { box($0.bounds, of: $0) }
    for row in 0..<5 { places["row-\(row)"] = box(rows.rect(ofRow: row), of: rows) }
    // Counted from the track: from macOS 27 on the cell says where the knob was when it was last drawn.
    let track = (slider.cell as? NSSliderCell)?.barRect(flipped: slider.isFlipped) ?? .zero
    let ends = [track.minX + slider.knobThickness / 2, track.maxX - slider.knobThickness / 2].map {
      Double(slider.convert(NSPoint(x: $0, y: 0), to: nil).x)
    }
    return ["places": places, "track": ends, "window": window.windowNumber]
  }
}
