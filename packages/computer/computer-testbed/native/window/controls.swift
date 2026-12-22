// One of each kind of control, and what each holds in the window's own words. A control without words comes in a pair
// that differs in value only, so that a look at the pixels can tell which holds more.
import AppKit

struct Told {
  let id: String
  let kind: String
  let name: String
  let value: String
  /// The words a person reads on it, or how the pixels of a pair are to be compared.
  let shown: String?
  let measure: String?
  let view: NSView
}

/// Draws its words itself and says nothing of them to anybody: there is no structure in it to read.
final class Canvas: NSView {
  override var isFlipped: Bool { true }
  override func draw(_: NSRect) {
    NSColor.white.setFill()
    bounds.fill()
    let style: [NSAttributedString.Key: Any] = [
      .font: NSFont.systemFont(ofSize: 20), .foregroundColor: NSColor.black,
    ]
    ("Canvas 4182" as NSString).draw(at: NSPoint(x: 8, y: 8), withAttributes: style)
  }
  override func isAccessibilityElement() -> Bool { false }
}

private final class Flipped: NSView {
  override var isFlipped: Bool { true }
}

@MainActor final class Controls: NSObject, NSTableViewDataSource, NSOutlineViewDataSource {
  let view: NSView = Flipped(frame: NSRect(x: 0, y: 0, width: 760, height: 560))
  private(set) var all: [Told] = []
  private let font = NSFont.systemFont(ofSize: 15)
  private let rows = Int(number("rows", 40))
  static let secret = "hunter-7f3a91c2"

  override init() {
    super.init()
    words()
    choices()
    amounts()
    collections()
  }

  private func add(
    _ id: String, _ kind: String, _ view: NSView, _ box: (Double, Double, Double, Double), name: String = "",
    value: String = "", shown: String? = nil, measure: String? = nil
  ) {
    view.frame = NSRect(x: box.0, y: box.1, width: box.2, height: box.3)
    view.setAccessibilityIdentifier(id)
    if !name.isEmpty && shown != name { view.setAccessibilityLabel(name) }
    (view as? NSControl)?.font = font
    self.view.addSubview(view)
    all.append(Told(id: id, kind: kind, name: name, value: value, shown: shown, measure: measure, view: view))
  }

  private func words() {
    add("label", "static text", NSTextField(labelWithString: "Quarterly plan"), (20, 16, 200, 22), value: "Quarterly plan", shown: "Quarterly plan")
    add("field", "text field", NSTextField(string: "Lisbon"), (20, 46, 200, 26), name: "City", value: "Lisbon", shown: "Lisbon")
    add("secret", "secure text field", NSSecureTextField(string: Self.secret), (20, 80, 200, 26), name: "Password", value: "")
    let text = NSTextView()
    text.string = "Orange harbour"
    text.font = font
    add("area", "text area", text, (20, 116, 200, 60), name: "Notes", value: "Orange harbour", shown: "Orange harbour")
    add("button", "button", NSButton(title: "Submit order", target: nil, action: nil), (20, 186, 150, 32), name: "Submit order", shown: "Submit order")
    let off = NSButton(title: "Not now", target: nil, action: nil)
    off.isEnabled = false
    add("disabled", "disabled button", off, (20, 222, 150, 32), name: "Not now", shown: "Not now")
    add("canvas", "canvas", Canvas(), (20, 268, 200, 44), value: "Canvas 4182", shown: "Canvas 4182")
  }

  private func choices() {
    for (id, title, on) in [("checked", "Express", true), ("unchecked", "Insured", false)] {
      let one = NSButton(checkboxWithTitle: title, target: nil, action: nil)
      one.state = on ? .on : .off
      add(id, "checkbox", one, (260, on ? 16 : 42, 180, 22), name: title, value: on ? "1" : "0", shown: title, measure: "ink")
    }
    for (id, title, on) in [("chosen", "Morning", true), ("unchosen", "Evening", false)] {
      let one = NSButton(radioButtonWithTitle: title, target: nil, action: nil)
      one.state = on ? .on : .off
      let holder = NSView(frame: NSRect(x: 260, y: on ? 74 : 100, width: 180, height: 22))
      holder.addSubview(one)
      add(id, "radio button", one, (260, on ? 74 : 100, 180, 22), name: title, value: on ? "1" : "0", shown: title, measure: "ink")
    }
    let popup = NSPopUpButton()
    popup.addItems(withTitles: ["Small", "Medium", "Large"])
    popup.selectItem(withTitle: "Medium")
    add("popup", "pop up button", popup, (260, 134, 180, 28), name: "Size", value: "Medium", shown: "Medium")
    let combo = NSComboBox()
    combo.addItems(withObjectValues: ["Copper", "Silver"])
    combo.stringValue = "Copper"
    add("combo", "combo box", combo, (260, 170, 180, 28), name: "Metal", value: "Copper", shown: "Copper")
    let segments = NSSegmentedControl(labels: ["Day", "Week"], trackingMode: .selectOne, target: nil, action: nil)
    segments.selectedSegment = 1
    add("segments", "segmented control", segments, (260, 210, 180, 28), name: "Span", value: "Week", shown: "Week")
    let date = NSDatePicker()
    date.datePickerElements = .yearMonth
    date.locale = Locale(identifier: "en_GB")
    date.dateValue = Date(timeIntervalSince1970: 1_600_000_000)
    add("date", "date picker", date, (260, 250, 180, 28), name: "Month", value: "09/2020", shown: "2020")
  }

  private func amounts() {
    for (id, value, x) in [("low-slider", 0.2, 480.0), ("high-slider", 0.8, 610.0)] {
      add(id, "slider", NSSlider(value: value, minValue: 0, maxValue: 1, target: nil, action: nil), (x, 16, 120, 26), name: id, value: "\(value)", measure: "right")
    }
    for (id, value, x) in [("low-level", 2.0, 480.0), ("high-level", 8.0, 610.0)] {
      let level = NSLevelIndicator()
      level.maxValue = 10
      level.doubleValue = value
      add(id, "level indicator", level, (x, 52, 120, 20), name: id, value: "\(Int(value))", measure: "ink")
    }
  }

  private func collections() {
    let table = NSTableView()
    for name in ["Item", "Amount"] {
      let column = NSTableColumn(identifier: .init(name))
      column.title = name
      column.width = 110
      table.addTableColumn(column)
    }
    table.dataSource = self
    table.setAccessibilityIdentifier("table-rows")
    let scroll = NSScrollView()
    scroll.documentView = table
    scroll.hasVerticalScroller = true
    add("table", "table", scroll, (480, 90, 250, 130), name: "Costs", value: "\(rows) rows", shown: "Item 2")
    let outline = NSOutlineView()
    let column = NSTableColumn(identifier: .init("Tree"))
    column.width = 200
    outline.addTableColumn(column)
    outline.outlineTableColumn = column
    outline.dataSource = self
    let tree = NSScrollView()
    tree.documentView = outline
    add("outline", "outline", tree, (480, 236, 250, 90), name: "Folders", value: "Fruit", shown: "Fruit")
    outline.expandItem("Fruit")
  }

  func numberOfRows(in _: NSTableView) -> Int { rows }
  func tableView(_: NSTableView, objectValueFor column: NSTableColumn?, row: Int) -> Any? {
    column?.identifier.rawValue == "Item" ? "Item \(row + 1)" : "\((row + 1) * 125)"
  }
  func outlineView(_: NSOutlineView, numberOfChildrenOfItem item: Any?) -> Int { item == nil ? 1 : 2 }
  func outlineView(_: NSOutlineView, child index: Int, ofItem item: Any?) -> Any {
    item == nil ? "Fruit" : ["Pears", "Plums"][index]
  }
  func outlineView(_: NSOutlineView, isItemExpandable item: Any) -> Bool { item as? String == "Fruit" }
  func outlineView(_: NSOutlineView, objectValueFor _: NSTableColumn?, byItem item: Any?) -> Any? { item }

  /// `lie`: the one control whose value is told wrong, so that whoever checks this window can be checked.
  func tell(lie: String?) {
    let height = view.window?.frame.height ?? 0
    log.write("truth", ["controls": all.map { one -> [String: Any] in
      let box = one.view.convert(one.view.bounds, to: nil)
      var told: [String: Any] = [
        "id": one.id, "kind": one.kind, "name": one.name, "value": one.value,
        "box": [box.minX, height - box.maxY, box.width, box.height],
      ]
      if let shown = one.shown { told["shown"] = shown }
      if let measure = one.measure { told["measure"] = measure }
      if one.id == lie {
        told["value"] = one.measure == nil ? "Something else" : "-1"
        if one.measure == nil { told["shown"] = "Something else" }
      }
      return told
    }])
  }
}
