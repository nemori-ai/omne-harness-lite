// The steps that ask the application itself, or need more than a click or a key: choosing, setting, menus, scrolling.
import AppKit
import ApplicationServices

private let pressed = [
  kAXButtonRole, kAXCheckBoxRole, kAXRadioButtonRole, kAXDisclosureTriangleRole, "AXLink", "AXSwitch", "AXTab",
]

private func now() -> Double { ProcessInfo.processInfo.systemUptime }

/// Parts of a window that a drag moves, and nothing leaves it by.
private let moving: Set = [kAXSliderRole, kAXValueIndicatorRole, kAXScrollBarRole, kAXSplitterRole, kAXHandleRole]
/// Commands that put something over what the person sees, take it away from them, or write over what they copied, by the
/// name of what they do.
private let touchesThePerson: Set = [
  "hideOtherApplications:", "unhideAllApplications:", "arrangeInFront:", "toggleFullScreen:", "hide:", "terminate:",
  "copy:", "cut:",
]

func actions(of element: AXUIElement) throws -> [String] {
  var names: CFArray?
  let answer = AXUIElementCopyActionNames(element, &names)
  if answer == .cannotComplete { throw Refused.noAnswer }
  return answer == .success ? names as? [String] ?? [] : []
}
func children(of element: AXUIElement) throws -> [AXUIElement] {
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
  /// As the first thing of a step. An application that does not take itself for the one in use keeps its floating panels out
  /// of sight, also one that is asked for now. Not where a menu is open: that goes as its window is told so again.
  mutating func asks(_ one: AXUIElement, _ action: String) throws {
    try go()
    if staysAwake, !isInUse {
      isInUse = true
      try? gets(aim(), hears: window.hasKeyboard)
    }
    try ask(one, action)
  }
  mutating func put(_ value: CFTypeRef, _ name: String, on one: AXUIElement) throws {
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
      // At a space some engines open the list of a page, and their window comes up with it: only the first word is said.
      let isPage = step["turn"] as? Bool != true
      let first = isPage ? String(wanted.drop(while: \.isWhitespace).prefix { !$0.isWhitespace }) : wanted
      try say(first, aim)
      right = shows(first == wanted ? 1800 : 1100, stands)
      // Of several that begin so, their letter said again and again leads from each to the next.
      var met: Set<String> = []
      while !right, isPage, let letter = first.first, met.insert(try chosen(one)).inserted {
        try goes()
        writes(letter, aim)
        right = shows(200, stands)
      }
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
        try asks(one, before < to ? kAXIncrementAction : kAXDecrementAction)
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
      try asks(one, kAXPressAction)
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
    try asks(one, action)
  }

  private func titles(_ all: [AXUIElement]) throws -> [String] {
    try all.compactMap { try text($0, kAXTitleAttribute) }.filter { !$0.isEmpty }
  }
  /// The items of a menu, or of the menu an item leads to.
  private func below(_ one: AXUIElement, from first: Int = 0) throws -> [AXUIElement] {
    try children(of: one).dropFirst(first).flatMap { try text($0, kAXRoleAttribute) == kAXMenuRole as String ? try children(of: $0) : [$0] }
  }
  /// The last of a path, from the items of the first menu on.
  private func item(_ path: [String], among first: [AXUIElement]) throws -> AXUIElement {
    var (all, at) = (first, AXUIElement?.none)
    for name in path {
      guard let next = try all.first(where: { alike(try text($0, kAXTitleAttribute) ?? "") == alike(name) }) else {
        throw NoSuchChoice(has: try titles(all))
      }
      (at, all) = (next, try below(next))
    }
    guard let at else { throw Unable.stale }
    // One whose menu is filled only when it opens leads on as well.
    let leadsOn = try text(at, kAXRoleAttribute) != kAXMenuItemRole as String
      || children(of: at).contains { try text($0, kAXRoleAttribute) == kAXMenuRole as String }
    if leadsOn { throw NoSuchChoice(has: try titles(all)) }
    guard try attribute(at, kAXEnabledAttribute) as? Bool == true else { throw Unable.disabled }
    return at
  }
  /// Whether a command writes over what the person copied, or does something to what they see. Where an application does not
  /// say what its command does, it is told by the name the same command has in its menu bar.
  private func touches(_ item: AXUIElement) throws -> Bool {
    func copies(_ one: AXUIElement) throws -> Bool {
      if ["copy:", "cut:"].contains(try text(one, kAXIdentifierAttribute) ?? "") { return true }
      let held = try attribute(one, kAXMenuItemCmdModifiersAttribute) as? Int
      let key = try text(one, kAXMenuItemCmdCharAttribute)?.uppercased()
      return held == 0 && (key == "C" || key == "X")
    }
    if let does = try text(item, kAXIdentifierAttribute), touchesThePerson.contains(does) { return true }
    if try copies(item) { return true }
    guard let bar = try attribute(app, kAXMenuBarAttribute) else { return false }
    let name = alike(try text(item, kAXTitleAttribute) ?? "")
    return try below(bar as! AXUIElement, from: 1).contains { top in
      try below(top).contains { one in try copies(one) && name.hasPrefix(alike(try text(one, kAXTitleAttribute) ?? "\u{0}")) }
    }
  }

  /// The menu of an element or of a place is opened, and what the path leads to is pressed in it. An open menu takes the keys
  /// of whoever types, so it is done only where a guard brings those back to the person. It is never left open.
  mutating func menuThere(_ step: [String: Any]) throws {
    guard staysAwake else { throw Unable.opensMenu }
    let (aim, spot) = (try aim(), step["at"] as? [String: Any] ?? [:])
    try go()
    try reveal(spot, in: aim)
    let (number, pid) = (window.number, window.run.pid)
    let inLine = inLine
    try Turn.menu.take(pid, go) { isFree in try inLine { try turned(["turn": true], aim) { aim in
      var isButton = false
      if spot["element"] != nil { isButton = try opensMenu(element(spot)) }
      let place = try spot["element"] != nil ? chosen(in: element(spot), aim) ?? middle(of: element(spot), in: aim) : place(spot, in: aim, opening: true)
      let before = over.all(of: number, pid)
      try Turn.whileHeard(orElse: { for down in [true, false] { aim.key(53, down: down) } }) { isHeard in
        var menu: AXUIElement?
        // An application that was only just shown may close the first one again. To open it changes nothing. A press of the person
        // closes every menu there is, whosesoever: that was no try, and it is opened again at once.
        var (tries, isPressedAway) = (0, false)
        let end = now() + 6
        while menu == nil, tries < 2, now() < end {
          try go()
          // The person may have come in between.
          guard try until(1_000, { try go(); return isFree() }) else { throw Unable.oneAtATime }
          acts()
          let opened = now()
          aim.mouse(isButton ? .leftMouseDown : .rightMouseDown, at: place, count: 1, flags: [])
          usleep(12_000)
          aim.mouse(isButton ? .leftMouseUp : .rightMouseUp, at: place, count: 1, flags: [])
          // The window server may take half a second to tell of the windows, and more than once.
          isPressedAway = false
          _ = try until(2_000) {
            guard let up = over.all(of: number, pid).first(where: { isNew($0, before) }) else {
              // One that comes only after the press stays open.
              let ago = Presses.now.since([.leftMouseDown, .rightMouseDown, .otherMouseDown])
              isPressedAway = ago > 0.2 && ago < now() - opened
              return isPressedAway
            }
            menu = try OverWindows.menu(CGPoint(x: up.frame.midX, y: up.frame.midY), app)?.menu
            guard let found = menu, try !children(of: found).isEmpty else { menu = nil; return false }
            return true
          }
          if menu == nil { closes(nil, aim, before) }
          if !isPressedAway { tries += 1 }
        }
        guard let menu else { throw isPressedAway ? Unable.oneAtATime : Unable.unfit }
        do {
          let item = try item(step["path"] as? [String] ?? [], among: children(of: menu))
          if try touches(item) { throw Unable.touchesPerson }
          guard isHeard() else { throw Unable.oneAtATime }
          try ask(item, kAXPressAction)
        } catch {
          closes(menu, aim, before)
          throw error
        }
        if !shows(800, { !over.all(of: number, pid).contains { isNew($0, before) } }) { closes(menu, aim, before) }
      }
    } } }
  }
  /// The middle of the words chosen in a text, as a person goes there: pressed elsewhere, others are chosen instead.
  private func chosen(in one: AXUIElement, _ aim: Aim) throws -> CGPoint? {
    guard let told = try attribute(one, kAXSelectedTextRangeAttribute) else { return nil }
    var (range, raw, box) = (CFRange(), CFTypeRef?.none, CGRect.zero)
    guard AXValueGetValue(told as! AXValue, .cfRange, &range), range.length > 0,
      AXUIElementCopyParameterizedAttributeValue(one, kAXBoundsForRangeParameterizedAttribute as CFString, told, &raw) == .success, let raw,
      AXValueGetValue(raw as! AXValue, .cgRect, &box)
    else { return nil }
    let part = box.intersection(aim.bounds).intersection(try Box(one)?.frame ?? aim.bounds)
    return part.width < 2 || part.height < 2 ? nil : CGPoint(x: part.midX - aim.bounds.minX, y: part.midY - aim.bounds.minY)
  }
  /// The window of a menu that closed may be there for a while yet, and serve for the next one at another place.
  private func isNew(_ one: Hung, _ before: [Hung]) -> Bool { !before.contains(one) }
  private func closes(_ menu: AXUIElement?, _ aim: Aim, _ before: [Hung]) {
    let isClosed = { !over.all(of: window.number, window.run.pid).contains { isNew($0, before) } }
    if let menu { AXUIElementPerformAction(menu, kAXCancelAction as CFString) }
    for _ in 0..<3 where !shows(300, isClosed) {
      for down in [true, false] { aim.key(53, down: down) }
    }
  }

  /// Down the menu bar without opening anything, and only the last of the path is pressed.
  mutating func menu(_ step: [String: Any]) throws {
    guard let bar = try attribute(app, kAXMenuBarAttribute) else { throw Unable.unfit }
    let aim = try aim()
    try go()
    try turned(["turn": true], aim) { _ in
      // The first menu is that of the system: it puts the machine to sleep and logs the person out.
      let at = try item(step["path"] as? [String] ?? [], among: below(bar as! AXUIElement, from: 1))
      if touchesThePerson.contains(try text(at, kAXIdentifierAttribute) ?? "") { throw Unable.touchesPerson }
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
  private func wheelHeld(_ step: [String: Any]) -> CGEventFlags {
    CGEventFlags(rawValue: UInt64(flags(step["held"] as? [String] ?? []).rawValue))
  }
  /// Whatever lies at a place of a picture, which may be all that is known of it: nobody can say how far it goes, or whether it did.
  private mutating func scrollThere(_ step: [String: Any], _ spot: [String: Any]) throws -> Came {
    let aim = try aim()
    let (at, held) = (try point(spot, in: aim), wheelHeld(step))
    let part = try? Box(area(around: under(at, in: aim)))?.frame.intersection(aim.bounds)
    let size = part.flatMap { $0.isEmpty ? nil : $0.size } ?? aim.bounds.size
    let by = step["by"] as? String ?? "down"
    let (x, y): (CGFloat, CGFloat) = ["up": (0, 1), "left": (1, 0), "right": (-1, 0)][by] ?? (0, -1)
    try go()
    try turned(["turn": false], aim) { aim in
      for _ in 0..<max(1, min(Int(step["pages"] as? Double ?? 1), 20)) {
        try go()
        sent = true
        aim.holding(held) { held in
          aim.scroll(x: Int32((x * size.width * 0.9).rounded()), y: Int32((y * size.height * 0.9).rounded()), at: at, flags: held)
        }
        usleep(60_000)
      }
    }
    return .sent
  }
  mutating func scroll(_ step: [String: Any]) throws -> Came {
    if let spot = step["at"] as? [String: Any] { return try scrollThere(step, spot) }
    var one = step["element"] is String ? try element(step) : nil
    let (aim, area) = (try aim(), try area(around: one))
    guard let shown = try Box(area)?.frame.intersection(aim.bounds), !shown.isNull, !shown.isEmpty else { throw Unable.stale }
    let middle = CGPoint(x: shown.midX - aim.bounds.minX, y: shown.midY - aim.bounds.minY)
    let held = wheelHeld(step)
    func wheel(_ x: CGFloat, _ y: CGFloat) throws {
      try go()
      sent = true
      aim.holding(held) { aim.scroll(x: Int32(x.rounded()), y: Int32(y.rounded()), at: middle, flags: $0) }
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
    let (aim, pid) = (try aim(), window.run.pid)
    try go()
    try reveal(step["from"] as? [String: Any] ?? [:], in: aim)
    if staysAwake { return try carries(step, aim) }
    // Before the person: what moves by itself takes nothing, and for the rest the system hands the keyboard over meanwhile.
    var done: Result<Void, Error> = .success(())
    var hand = self
    guard try guarding(pid, { done = Result { try hand.carries(step, aim) } }) else { throw Unable.notTheKeyWindow }
    self = hand
    try done.get()
  }
  private mutating func carries(_ step: [String: Any], _ aim: Aim) throws {
    let pid = window.run.pid
    let inLine = inLine
    try Turn.drag.take(pid, go) { _ in try Turn.menu.take(pid, go) { _ in try inLine {
      // Until it is put down no window may come over the place.
      func isDown() {
        usleep(20_000)
        // Where a display goes away meanwhile, the system lets nothing go by itself, and the window hears no press after that.
        if shows(2_000, { !Turn.isCarrying(pid) }) { return }
        for down in [true, false] { aim.key(53, down: down) }
        _ = shows(1_000) { !Turn.isCarrying(pid) }
      }
      defer { isDown() }
      isDown()
      for last in [false, false, true] {
        do {
          return try turned(step, aim) { aim in
            let via = try (step["via"] as? [[String: Any]] ?? []).map { try point($0, in: aim) }
            try drags(from: place(step["from"], in: aim), via, to: place(step["to"], in: aim), aim)
          }
        } catch Unable.notTheKeyWindow where staysAwake && !sent && !last {
          // Something came up over it and it was given up: nothing was done, and it is not there for long.
          isDown()
          usleep(200_000)
        }
      }
    } } }
  }
  /// `via`: one stroke through all of them, that stays where it was broken off.
  private mutating func drags(from: CGPoint, _ via: [CGPoint], to: CGPoint, _ aim: Aim) throws {
    let pid = window.run.pid
    let isLifted = try !moving.contains(text(under(from, in: aim), kAXRoleAttribute) ?? "")
    let way = (via + [to]).reduce(CGRect(origin: from, size: .zero)) { $0.union(CGRect(origin: $1, size: .zero)) }
    try comesUp(way, of: aim, orMoves: from)
    try go()
    downs.put(Down(run: window.run.name, window: window.number, at: from, bounds: aim.bounds))
    sent = true
    Turn.lifts(pid)
    aim.mouse(.leftMouseDown, at: from, count: 1, flags: [])
    var (last, isThere) = (from, false)
    // The button goes up again whatever happens on the way. What the system carries is given up then, and anything else is put
    // back where it was: it would be dropped on whatever lies there.
    defer {
      if !isThere, Turn.isCarrying(pid) {
        for down in [true, false] { aim.key(53, down: down) }
      } else if !isThere, via.isEmpty {
        aim.mouse(.leftMouseDragged, at: from, count: 1, flags: [])
      }
      let isLate = isLifted && !Turn.isCarrying(pid)
      aim.mouse(.leftMouseUp, at: isThere || !via.isEmpty ? last : from, count: 1, flags: [])
      downs.empty()
      if isLate { Turn.givesUp(pid, liftedWithin: 10) { aim.key(53, down: $0) } }
    }
    // When it was last asked and not lifted yet, and whether it is by now.
    var (notYet, isUp) = (now(), false)
    /// Moves told there for so long without a break.
    func holds(for seconds: Double = 0.7) throws {
      let end = now() + 3
      var (since, told) = (now(), now())
      while told - since < seconds, told < end {
        try go()
        if now() - told > 0.08 { since = now() }
        told = now()
        aim.mouse(.leftMouseDragged, at: last, count: 1, flags: [])
        usleep(12_000)
        try staysHere()
      }
    }
    /// What the system carries is put down in whatever window is in front at that place, whosesoever it is.
    func staysHere() throws {
      let asked = now()
      let isCarrying = Turn.isCarrying(pid)
      // Every window goes elsewhere then, and the pointer stays.
      let isMoved = DisplaysChange.isOn
      if isUp, !isCarrying, !isMoved, !Turn.carriesForUs {
        sent = false
        throw Unable.onlyByHand
      }
      let isFirst = isCarrying && !isUp
      if isCarrying { isUp = true } else { notYet = asked }
      guard isMoved || isCarrying && !isBare(way, of: aim) else {
        // Where it carries nothing for an agent it lets go of it wherever that is by then, and what lies there may take it. So
        // it stays where it was lifted until that is known: half a second, and as long again until what it shows of it is gone.
        if isFirst, !Turn.carriesForUs {
          last = from
          try holds(for: 1.5)
          Turn.carriesForUs = true
        }
        return
      }
      if isCarrying { sent = false }
      throw isMoved ? Unable.oneAtATime : Unable.notTheKeyWindow
    }
    usleep(30_000)
    func goesThere() throws {
      var here = from
      for next in via + [to] {
        let parts = via.isEmpty ? 12 : max(1, min(12, 600 / (via.count + 1), Int(hypot(next.x - here.x, next.y - here.y) / 12)))
        for part in 1...parts {
          try go()
          let share = Double(part) / Double(parts)
          last = CGPoint(x: here.x + (next.x - here.x) * share, y: here.y + (next.y - here.y) * share)
          aim.mouse(.leftMouseDragged, at: last, count: 1, flags: [])
          usleep(12_000)
          try staysHere()
        }
        here = next
        // An application that is slow to draw gets several moves as one, and this place is one that was asked for.
        if !via.isEmpty { usleep(30_000) }
      }
    }
    try goesThere()
    // An application lifts a thing only when it comes to it. Let go of before, it hangs there for good, and the window hears
    // no press after that. What is lifted late has heard nothing of the way.
    if isLifted, via.isEmpty, !Turn.isCarrying(pid), try until(1_000, { try go(); return Turn.isCarrying(pid) }) { try goesThere() }
    usleep(60_000)
    try staysHere()
    // Some 280 ms after it came to where it is put down the system takes a thing out of there once, by the pointer of the
    // person, and it comes back only by moves that are told after that: let go of in between it falls nowhere. Kept out for
    // longer than a tenth of a second it is taken out once more. So it is put down well before that, or else once moves were told
    // for long enough without a break.
    if isUp, now() - notYet > 0.3 { try holds() }
    isThere = true
  }
  private func isBare(_ part: CGRect, of aim: Aim) -> Bool {
    let box = part.offsetBy(dx: aim.bounds.minX, dy: aim.bounds.minY).insetBy(dx: -1, dy: -1)
    return inOrder(onAnyLayer: true).prefix { $0.id != aim.window }.allSatisfy { !$0.frame.intersects(box) }
  }
  /// In front of all that lies over a part of it, on the screen of the agents alone: before the person nothing is moved.
  /// There something is dragged only where nothing lies over the way: it would be put down on that.
  func comesUp(_ part: CGRect, of aim: Aim, orMoves at: CGPoint? = nil) throws {
    guard staysAwake else {
      if let at, try isBare(part, of: aim) || moving.contains(text(under(at, in: aim), kAXRoleAttribute) ?? "") { return }
      throw Unable.notTheKeyWindow
    }
    if isBare(part, of: aim) { return }
    acts()
    AXUIElementPerformAction(window.element, kAXRaiseAction as CFString)
    guard shows(1_000, { isBare(part, of: aim) }) else { throw Unable.notTheKeyWindow }
  }
}
