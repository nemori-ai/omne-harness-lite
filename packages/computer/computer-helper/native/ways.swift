// The steps that ask the application itself, or need more than a click or a key: choosing, setting, menus, scrolling.
import AppKit
import ApplicationServices

private let pressed = [
  kAXButtonRole, kAXCheckBoxRole, kAXRadioButtonRole, kAXDisclosureTriangleRole, "AXLink", "AXSwitch", "AXTab",
]
/// Commands that put something over what the person sees, take it away from them, or write over what they copied, by the
/// name of what they do.
private let touchesThePerson: Set = [
  "hideOtherApplications:", "unhideAllApplications:", "arrangeInFront:", "toggleFullScreen:", "hide:", "terminate:",
  "copy:", "cut:",
]

private func actions(of element: AXUIElement) throws -> [String] {
  var names: CFArray?
  let answer = AXUIElementCopyActionNames(element, &names)
  if answer == .cannotComplete { throw Refused.noAnswer }
  return answer == .success ? names as? [String] ?? [] : []
}
private func children(of element: AXUIElement) throws -> [AXUIElement] {
  try attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
}
/// As it is read, not as it is written: an ellipsis has two spellings, and space at the ends none sees.
private func alike(_ words: String) -> String {
  words.replacingOccurrences(of: "...", with: "…").trimmingCharacters(in: CharacterSet(charactersIn: "… ")).lowercased()
}

extension Hand {
  /// An application that is at something, such as a window on its way to the Dock, may not answer for a while.
  func until(_ milliseconds: Int, _ so: () throws -> Bool) rethrows -> Bool {
    let end = ProcessInfo.processInfo.systemUptime + Double(milliseconds) / 1000
    while true {
      let last = ProcessInfo.processInfo.systemUptime >= end
      do {
        if try so() { return true }
      } catch Refused.noAnswer where !last {}
      if last { return false }
      usleep(20_000)
    }
  }
  /// For the last look at what came of a step: all of it was sent, and one that does not answer then only leaves it unproven.
  func shows(_ milliseconds: Int, _ so: () throws -> Bool) -> Bool { (try? until(milliseconds, so)) ?? false }
  /// One that opens a question answers only once that is over, so no answer in time is none here.
  mutating func ask(_ one: AXUIElement, _ action: String) throws {
    try go()
    acts()
    let answer = AXUIElementPerformAction(one, action as CFString)
    if [.actionUnsupported, .invalidUIElement].contains(answer) { throw Unable.stale }
    sent = true
  }
  mutating private func put(_ value: CFTypeRef, _ name: String, on one: AXUIElement) throws {
    try go()
    acts()
    let answer = AXUIElementSetAttributeValue(one, name as CFString, value)
    // One that does not answer in time was asked, and may still do it.
    guard [.success, .cannotComplete].contains(answer) else { throw Unable.unfit }
    sent = true
  }
  func pressable(_ spot: [String: Any]) throws -> AXUIElement? {
    let one = try element(spot)
    if try opensMenu(one) { throw Unable.opensMenu }
    guard let role = try text(one, kAXRoleAttribute), pressed.contains(role), try actions(of: one).contains(kAXPressAction)
    else { return nil }
    return one
  }
  private func chosen(_ one: AXUIElement) throws -> String {
    try text(one, kAXValueAttribute) ?? text(one, kAXTitleAttribute) ?? ""
  }
  private func number(_ one: AXUIElement, _ name: String = kAXValueAttribute) throws -> Double? {
    let raw = try attribute(one, name)
    // Pages write numbers as words.
    return (raw as? NSNumber)?.doubleValue ?? (raw as? String).flatMap(Double.init)
  }

  /// The application chooses by itself once no letter came for a second; its menu never opens. A tool bar does it to what
  /// has the keyboard, which is this list then: it shows the choice, and shows the old one again once the keyboard is back.
  mutating func pick(_ step: [String: Any]) throws -> Came {
    let (aim, one, wanted) = (try aim(), try element(step), step["option"] as? String ?? "")
    func stands() throws -> Bool { alike(try chosen(one)) == alike(wanted) }
    if try stands() { return .already }
    try go()
    var right = false
    try turned(step, aim) { aim in
      let had = try attribute(app, kAXFocusedUIElementAttribute).map { $0 as! AXUIElement }
      let part = try had.flatMap { try attribute($0, kAXSelectedTextRangeAttribute) }
      AXUIElementSetAttributeValue(one, kAXFocusedAttribute as CFString, kCFBooleanTrue)
      guard try until(300, { try focused(one) }) else { throw Unable.notTheKeyWindow }
      try hears()
      try say(wanted, aim)
      right = shows(1800, stands)
      guard let had, !CFEqual(had, one) else { return }
      AXUIElementSetAttributeValue(had, kAXFocusedAttribute as CFString, kCFBooleanTrue)
      // A field of one line that gets the keyboard chooses all of its text.
      if let part { AXUIElementSetAttributeValue(had, kAXSelectedTextRangeAttribute as CFString, part) }
      usleep(150_000)
      right = right && shows(0, stands)
    }
    return right ? .kept : .sent
  }

  mutating func set(_ step: [String: Any]) throws -> Came {
    let one = try element(step)
    if let on = step["to"] as? String { return try turn(one, on: on == "on") }
    guard let to = step["to"] as? Double, let now = try number(one) else { throw Unable.unfit }
    let (least, most) = (try number(one, kAXMinValueAttribute), try number(one, kAXMaxValueAttribute))
    // Some pages round both ends to the same number.
    if let least, let most, least < most, to < least || to > most { throw NoSuchChoice(has: ["\(least)", "\(most)"]) }
    func same(_ value: Double) -> Bool { abs(value - to) <= max(abs(to), 1) * 1e-6 }
    func there() throws -> Bool { try number(one).map(same) ?? false }
    if same(now) { return .already }
    let listed = try actions(of: one)
    let role = try text(one, kAXRoleAttribute)
    var written: DarwinBoolean = false
    AXUIElementIsAttributeSettable(one, kAXValueAttribute as CFString, &written)
    if listed.contains(kAXIncrementAction), role == kAXIncrementorRole as String || !written.boolValue {
      for _ in 0..<200 where try !there() {
        let before = try number(one) ?? to
        try ask(one, before < to ? kAXIncrementAction : kAXDecrementAction)
        guard try until(300, { try number(one) != before }) else { return .sent }
        // One step over it: the value asked for is between two of its steps, and it stays at the nearer.
        guard let after = try number(one), (before < to) != (after < to), try !there() else { continue }
        if abs(before - to) < abs(after - to) { try ask(one, before < to ? kAXDecrementAction : kAXIncrementAction) }
        return .sent
      }
      return try there() ? .kept : .sent
    }
    // That it reads back as it was written says nothing of whether the application heard of it.
    try put(to as CFNumber, kAXValueAttribute, on: one)
    return .sent
  }
  private mutating func turn(_ one: AXUIElement, on: Bool) throws -> Came {
    /// Neither 0 nor 1 is a box that stands for several, some of them on.
    func state() throws -> Double? {
      if let value = try number(one) { return value }
      let open = try attribute(one, kAXExpandedAttribute) as? Bool ?? attribute(one, kAXDisclosingAttribute) as? Bool
      return open.map { $0 ? 1 : 0 }
    }
    let wanted = on ? 1.0 : 0
    guard var now = try state(), try actions(of: one).contains(kAXPressAction), try !opensMenu(one) else { throw Unable.unfit }
    if now == wanted { return .already }
    // From in between a press may lead to the other one first.
    for _ in 0..<(now == 1 - wanted ? 1 : 2) where now != wanted {
      let before = now
      try ask(one, kAXPressAction)
      guard try until(500, { try state() != before }) else { return .sent }
      now = try state() ?? before
    }
    return now == wanted ? .kept : .sent
  }

  mutating func select(_ step: [String: Any]) throws -> Came {
    let field = try element(step)
    let all = try text(field, kAXValueAttribute) ?? ""
    let wanted = step["text"] as? String
    let part = wanted.map { (all as NSString).range(of: $0) } ?? NSRange(location: 0, length: all.utf16.count)
    guard part.location != NSNotFound else { throw NoSuchChoice(has: []) }
    try go()
    // A field of one line has nothing chosen in it before the keyboard of its window is there.
    acts()
    if try !focused(field) {
      AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
      _ = try until(300) { try focused(field) }
    }
    sent = true
    do { try choose(field, part) } catch { return .sent }
    return .kept
  }

  /// The rows of a list chosen together, as the person does with a key held; the list tells its application itself.
  mutating func rows(_ step: [String: Any]) throws -> Came {
    let row = try element(step)
    var list = row
    while let above = try attribute(list, kAXParentAttribute) {
      list = above as! AXUIElement
      if try attribute(list, kAXRowsAttribute) != nil { break }
    }
    let all = try attribute(list, kAXRowsAttribute) as? [AXUIElement] ?? []
    let old = try attribute(list, kAXSelectedRowsAttribute) as? [AXUIElement] ?? []
    guard let at = all.firstIndex(where: { CFEqual($0, row) }) else { throw Unable.unfit }
    let was = all.indices.filter { here in old.contains { CFEqual($0, all[here]) } }
    let to = step["how"] as? String == "range" ? Array(min(was.first ?? at, at)...max(was.first ?? at, at))
      : was.contains(at) ? was.filter { $0 != at } : was + [at]
    try put(to.map { all[$0] } as CFArray, kAXSelectedRowsAttribute, on: list)
    // What is chosen is all that was wanted, and nothing else has to hear of it: here it is enough to read it back.
    return shows(500) {
      let now = try attribute(list, kAXSelectedRowsAttribute) as? [AXUIElement] ?? []
      return now.count == to.count && to.allSatisfy { here in now.contains { CFEqual($0, all[here]) } }
    } ? .kept : .sent
  }

  /// Only what the element lists; what brings a window to the front or opens a menu is not named among it.
  mutating func act(_ step: [String: Any]) throws {
    let one = try element(step)
    let listed = try actions(of: one).filter { ![kAXRaiseAction, kAXShowMenuAction, kAXPickAction].contains($0) }
    func said(_ name: String) -> String {
      // One an application adds is told as three lines, the first with its name.
      let line = name.split(separator: "\n").first.map(String.init) ?? name
      if line.hasPrefix("Name:") { return String(line.dropFirst(5)) }
      return line.hasPrefix("AX") ? String(line.dropFirst(2)) : line
    }
    guard let action = listed.first(where: { alike(said($0)) == alike(step["name"] as? String ?? "") }) else {
      throw NoSuchChoice(has: listed.map(said))
    }
    if try opensMenu(one), action == kAXPressAction { throw Unable.opensMenu }
    try ask(one, action)
  }

  /// Down the menu bar without opening anything, and only the last of the path is pressed.
  mutating func menu(_ step: [String: Any]) throws {
    guard let bar = try attribute(app, kAXMenuBarAttribute) else { throw Unable.unfit }
    let aim = try aim()
    try go()
    try turned(["turn": true], aim) { _ in
      let bar = bar as! AXUIElement
      var at = bar
      func below(_ one: AXUIElement) throws -> [AXUIElement] {
        // The first menu is that of the system: it puts the machine to sleep and logs the person out.
        try children(of: one).dropFirst(CFEqual(one, bar) ? 1 : 0).flatMap { try text($0, kAXRoleAttribute) == kAXMenuRole as String ? try children(of: $0) : [$0] }
      }
      func titles(_ all: [AXUIElement]) throws -> [String] {
        try all.compactMap { try text($0, kAXTitleAttribute) }.filter { !$0.isEmpty }
      }
      for name in step["path"] as? [String] ?? [] {
        let all = try below(at)
        guard let next = try all.first(where: { alike(try text($0, kAXTitleAttribute) ?? "") == alike(name) }) else {
          throw NoSuchChoice(has: try titles(all))
        }
        at = next
      }
      // One whose menu is filled only when it opens leads on as well.
      let leadsOn = try text(at, kAXRoleAttribute) != kAXMenuItemRole as String
        || children(of: at).contains { try text($0, kAXRoleAttribute) == kAXMenuRole as String }
      if leadsOn { throw NoSuchChoice(has: try titles(below(at))) }
      if touchesThePerson.contains(try text(at, kAXIdentifierAttribute) ?? "") { throw Unable.notTheKeyWindow }
      guard try attribute(at, kAXEnabledAttribute) as? Bool == true else { throw Unable.disabled }
      try ask(at, kAXPressAction)
      usleep(40_000)
    }
  }

  private func scrolled(_ area: AXUIElement) throws -> [Double] {
    try [kAXVerticalScrollBarAttribute, kAXHorizontalScrollBarAttribute].map { name in
      guard let bar = try attribute(area, name) else { return -1 }
      return try number(bar as! AXUIElement) ?? -1
    }
  }
  /// The part that scrolls: the one this element is in, or else the largest of the window.
  private func area(around one: AXUIElement?) throws -> AXUIElement {
    var at = one
    while let here = at {
      if [kAXScrollAreaRole as String, "AXWebArea"].contains(try text(here, kAXRoleAttribute)) { return here }
      at = CFEqual(here, window.element) ? nil : try above(here)
    }
    var (waiting, found, left) = ([window.element], [(AXUIElement, CGFloat)](), 2000)
    while let here = waiting.popLast(), left > 0 {
      left -= 1
      if [kAXScrollAreaRole as String, "AXWebArea"].contains(try text(here, kAXRoleAttribute)) {
        found.append((here, try Box(here).map { $0.frame.width * $0.frame.height } ?? 0))
      } else {
        waiting += try children(of: here)
      }
    }
    guard let largest = found.max(by: { $0.1 < $1.1 }) else { throw Unable.unfit }
    return largest.0
  }
  mutating func scroll(_ step: [String: Any]) throws -> Came {
    var one = step["element"] is String ? try element(step) : nil
    let (aim, area) = (try aim(), try area(around: one))
    guard let shown = try Box(area)?.frame.intersection(aim.bounds), !shown.isNull, !shown.isEmpty else { throw Unable.stale }
    let middle = CGPoint(x: shown.midX - aim.bounds.minX, y: shown.midY - aim.bounds.minY)
    func wheel(_ x: CGFloat, _ y: CGFloat) throws {
      try go()
      sent = true
      aim.scroll(x: Int32(x.rounded()), y: Int32(y.rounded()), at: middle)
      usleep(60_000)
    }
    let by = step["by"] as? String ?? "down"
    guard by == "view" else {
      let before = try scrolled(area)
      let pages = max(1, min(Int(step["pages"] as? Double ?? 1), 20))
      let (wide, high) = (shown.width * 0.9, shown.height * 0.9)
      for _ in 0..<pages {
        switch by {
        case "up": try wheel(0, high)
        case "left": try wheel(wide, 0)
        case "right": try wheel(-wide, 0)
        default: try wheel(0, -high)
        }
      }
      let bar = by == "left" || by == "right" ? 1 : 0
      // Without a bar to read nobody can say whether it moved.
      if before[bar] < 0 { return .sent }
      if try until(300, { try scrolled(area) != before }) { return .kept }
      return .already
    }
    guard one != nil else { throw Unable.stale }
    for _ in 0..<40 {
      // A list may have made it anew on the way.
      one = try element(step)
      guard let one, let box = try frame(of: one) else { throw Unable.stale }
      if shown.contains(CGPoint(x: min(max(box.midX, shown.minX), shown.maxX - 1), y: box.midY)) {
        return sent ? .kept : .already
      }
      let off = max(-shown.height * 0.9, min(shown.midY - box.midY, shown.height * 0.9))
      try wheel(0, off)
      guard try until(300, { try frame(of: one)?.midY != box.midY }) else { return .sent }
    }
    return .sent
  }

  mutating func reshape(_ step: [String: Any]) throws -> Came {
    let shape = window.element
    if step["to"] as? String == "minimized" {
      if try attribute(shape, kAXMinimizedAttribute) as? Bool == true { return .already }
      try put(kCFBooleanTrue, kAXMinimizedAttribute, on: shape)
      return shows(4000) { try attribute(shape, kAXMinimizedAttribute) as? Bool == true } ? .kept : .sent
    }
    guard let to = step["to"] as? [Double], to.count == 2 else { throw Unable.unfit }
    func there() throws -> Bool {
      let now = try aim().bounds
      return abs(now.width - to[0]) < 1.5 && abs(now.height - to[1]) < 1.5
    }
    if try there() { return .already }
    var size = CGSize(width: to[0], height: to[1])
    try put(AXValueCreate(.cgSize, &size)!, kAXSizeAttribute, on: shape)
    return shows(500, there) ? .kept : .sent
  }

  mutating func drag(_ step: [String: Any]) throws {
    let aim = try aim()
    try go()
    try reveal(step["from"] as? [String: Any] ?? [:], in: aim)
    try turned(step, aim) { aim in
      let (from, to) = (try place(step["from"], in: aim), try place(step["to"], in: aim))
      try go()
      downs.put(Down(run: window.run.name, window: window.number, at: from, bounds: aim.bounds))
      sent = true
      aim.mouse(.leftMouseDown, at: from, count: 1, flags: [])
      var (last, isThere) = (from, false)
      // The button goes up again whatever happens on the way, and what is stopped half way is put back where it was: it would
      // be dropped on whatever lies there.
      defer {
        if !isThere { aim.mouse(.leftMouseDragged, at: from, count: 1, flags: []) }
        aim.mouse(.leftMouseUp, at: isThere ? last : from, count: 1, flags: [])
        downs.empty()
      }
      usleep(30_000)
      for part in 1...12 {
        try go()
        let share = Double(part) / 12
        last = CGPoint(x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share)
        aim.mouse(.leftMouseDragged, at: last, count: 1, flags: [])
        usleep(12_000)
      }
      isThere = true
      usleep(60_000)
    }
  }
}
