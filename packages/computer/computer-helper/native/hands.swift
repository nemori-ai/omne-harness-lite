import AppKit
import ApplicationServices

/// Why nothing of a step was sent.
enum Unable: String, Error {
  case stale, halted, locked
  case noSuchKey = "no-such-key"
  /// The application is the one the person is at: whatever is sent to it lands among what they do.
  case personUsing = "person-using"
  case notTheKeyWindow = "not-the-key-window"
  case disabled, unfit
  /// Only the person types a password.
  case secret
  /// It would hide or end something of the person's, or write over what they copied.
  case touchesPerson = "touches-person"
  case outOfView = "out-of-view"
  /// A menu that opens takes the keyboard of the person.
  case opensMenu = "opens-menu"
  /// Somebody else has what there is one of on this machine: a menu that is open, or something they drag.
  case oneAtATime = "one-at-a-time"
  /// The system carries what is dragged for as long as the person holds the button of their own mouse, and for nobody else.
  case onlyByHand = "only-by-hand"
  /// Only the person themselves gives programs their permissions.
  case forThePerson = "for-the-person"
}
/// There is no such option, command, text or action; `has`: some of those there are, `more`: how many besides.
struct NoSuchChoice: Error {
  let has: [String]
  let more: Int
  init(has all: [String], atMost: Int = 40) { (has, more) = (Array(all.prefix(atMost)), max(0, all.count - atMost)) }
}
/// What came of a step: read back from the application as it was asked for, only sent, or so before it.
enum Came { case kept, sent, already }
extension Unable {
  init?(_ verdict: Stops.Verdict) {
    switch verdict {
    case .goes: return nil
    case .halted: self = .halted
    case .locked: self = .locked
    }
  }
}
/// A step that was stopped after a part of it was sent.
struct BrokenOff: Error { let why: String? }

/// What draws a page, by what only it tells of an element; nil for one that is not in a page.
private enum Engine {
  case webkit, chromium
  init?(_ element: AXUIElement) throws {
    if try attribute(element, "ChromeAXNodeId") != nil { self = .chromium; return }
    guard try attribute(element, "AXDOMIdentifier") != nil else { return nil }
    self = .webkit
  }
}

/// Carries out one step in one window. Runs in the lane of the application, so nothing is read in between.
struct Hand {
  let window: Window
  private let batch: String
  private let stops: Stops
  private let seat: SeatWatch
  let downs: DownBox
  let over: OverWindows
  let pointers: Pointers
  let awake: Woken
  /// On the screen of the agents nobody else is at the application, and it need not rest between two steps.
  let staysAwake: Bool
  /// Keeps the keys of the person from an application while something is done there; false where that cannot be.
  var guarding: (pid_t, () throws -> Void) throws -> Bool = { _, _ in false }
  /// Has the keys of the person come in the order they were pressed while something has the keyboard, and right after.
  var inLine: (() throws -> Void) throws -> Void = { try $0() }
  let app: AXUIElement
  /// Whether this step already saw to it that the application takes itself for the one in use.
  var isInUse = false
  /// Whether the application is left to rest, for it comes up over the person's when it is woken.
  private var isAsleep = false
  /// Whether it is awake still from the step before.
  private var isAwake = false
  var sent = false { didSet { if sent { seat.acts(on: window.run.pid) } } }

  init(_ window: Window, batch: String, stops: Stops, seat: SeatWatch, downs: DownBox, over: OverWindows, pointers: Pointers, awake: Woken, staysAwake: Bool) {
    (self.window, self.batch, self.stops, self.seat, self.downs, self.over, self.pointers, self.awake, self.staysAwake) =
      (window, batch, stops, seat, downs, over, pointers, awake, staysAwake)
    app = AXUIElementCreateApplication(window.run.pid)
  }

  mutating func take(_ step: [String: Any]) throws -> Came {
    // What shows only under the pointer is there until it is pressed, however long that has to wait.
    if step["do"] as? String != "click" { pointers.moves(window.number) }
    isAsleep = step["asleep"] as? Bool ?? false
    let before = awake.takes(window.run.pid)
    isAwake = before != nil
    defer { if let before, !awake.has(before.pid) { awake.keeps(before) } }
    do {
      switch step["do"] as? String {
      case "click": try click(step)
      case "type": return try type(step) ? .kept : .sent
      case "hover": try hover(step)
      case "key": try press(step)
      case "pick": return try pick(step)
      case "set": return try set(step)
      case "select": return try select(step)
      case "rows": return try rows(step)
      case "action": try act(step)
      case "menu": try menu(step)
      case "menu-of": try menuThere(step)
      case "scroll": return try scroll(step)
      case "window": return try reshape(step)
      case "drag": try drag(step)
      default: throw Unable.stale
      }
      return .sent
    } catch where sent {
      // An application that stopped answering half way took a part of it as well.
      let why = error as? Unable
      throw BrokenOff(why: [.personUsing, .halted, .locked].contains(why) ? why?.rawValue : nil)
    }
  }

  /// Said before what takes effect by itself: an application may answer only once all that came of it is over.
  func acts() { seat.acts(on: window.run.pid) }
  /// Before every key and every press: whether it may still go, and nobody is there.
  func go() throws {
    if let kept = Unable(stops.verdict(batch)) { throw kept }
    guard frontPid() != window.run.pid else { throw Unable.personUsing }
  }

  func aim() throws -> Aim {
    let options: CGWindowListOption = [.optionIncludingWindow]
    let all = CGWindowListCopyWindowInfo(options, window.number) as? [[String: Any]] ?? []
    // The system lists none of an application that is hidden; the window itself still says where it is.
    let listed = (all.first?[kCGWindowBounds as String] as? NSDictionary).flatMap { CGRect(dictionaryRepresentation: $0) }
    guard let bounds = try listed ?? Box(window.element)?.frame else { throw Refused.gone }
    return Aim(pid: window.run.pid, window: window.number, bounds: bounds, front: try window.front(), staysUnder: !staysAwake)
  }
  func element(_ step: [String: Any]) throws -> AXUIElement {
    guard let name = step["element"] as? String, let element = try window.part(name)
    else { throw Unable.stale }
    return element
  }
  func above(_ element: AXUIElement) throws -> AXUIElement? {
    if let name = window.elements.first(where: { CFEqual($0.value, element) })?.key, let above = window.above[name] {
      return above.isEmpty ? window.element : window.elements[above]
    }
    return try attribute(element, kAXParentAttribute).map { $0 as! AXUIElement }
  }
  /// What is in a row that a list has not drawn yet has no size of its own; the row has.
  func frame(of element: AXUIElement) throws -> CGRect? {
    if let own = try Box(element)?.frame, own.width > 0, own.height > 0 { return own }
    guard let above = try above(element), [kAXCellRole, kAXRowRole].contains(try text(above, kAXRoleAttribute)) else {
      return nil
    }
    return try frame(of: above)
  }
  /// What of an element shows: where the rest of it would be, scrolled away, lies something else.
  private func shown(of element: AXUIElement, in aim: Aim) throws -> CGRect? {
    guard var box = try frame(of: element) else { throw Unable.stale }
    box = box.intersection(aim.bounds)
    var at = try above(element)
    while let here = at, !box.isEmpty {
      if [kAXScrollAreaRole, "AXWebArea"].contains(try text(here, kAXRoleAttribute)), let area = try Box(here)?.frame {
        box = box.intersection(area)
      }
      at = CFEqual(here, window.element) ? nil : try above(here)
    }
    return box.width < 2 || box.height < 2 ? nil : box
  }
  mutating func reveal(_ spot: [String: Any], in aim: Aim) throws {
    guard spot["element"] != nil, try shown(of: element(spot), in: aim) == nil else { return }
    // Scrolled is not done yet: what goes wrong from here on is still that nothing of the step was sent.
    let before = sent
    defer { sent = before }
    _ = try scroll(["element": spot["element"]!, "by": "view"])
  }
  func middle(of element: AXUIElement, in aim: Aim) throws -> CGPoint {
    guard let shown = try shown(of: element, in: aim) else { throw Unable.outOfView }
    return CGPoint(x: shown.midX - aim.bounds.minX, y: shown.midY - aim.bounds.minY)
  }

  /// Chromium takes a press in a page whoever has the keyboard; WebKit takes one in a window without it for nothing more than
  /// being woken, and tells the page of none.
  private func turns(_ step: [String: Any], _ aim: Aim) throws -> Bool {
    if staysAwake { return step["turn"] as? Bool == true }
    if isAsleep { return false }
    if step["turn"] as? Bool == true { return true }
    guard let spot = step["at"] as? [String: Any] else { return false }
    let one = try spot["element"] == nil ? under(point(spot, in: aim), in: aim) : element(spot)
    return try Engine(one) == .webkit
  }
  /// The window has the keyboard of its application before the first key: else it would go to another window of it.
  func turned(_ step: [String: Any], _ aim: Aim, _ work: (Aim) throws -> Void) throws {
    guard try turns(step, aim) else {
      // A page needs no keyboard for a press, but some take one that comes while they rest for nothing more than being woken,
      // and the system lets every application rest when the person goes from one to another.
      if staysAwake { try gets(aim, hears: window.hasKeyboard) }
      return try work(self.aim())
    }
    acts()
    var staysSo = false
    defer { if staysSo, !staysAwake { awake.keeps(aim) } }
    try go()
    staysSo = true
    // One that comes up over the person's as soon as it is woken is let rest again, and hears all the rest as it is: nothing
    // of the step was sent yet.
    if staysAwake {
      try gets(aim, hears: window.hasKeyboard)
    } else if try !(isAwake && window.hasKeyboard()), try seat.isBroughtUp(aim.pid, by: { try gets(aim, hears: window.hasKeyboard) }) {
      staysSo = false
      aim.rests()
    }
    // The person may have moved it, or it has scrolled, since it was aimed at.
    try work(self.aim())
  }
  /// The window gets the keyboard of its application, and is left with it.
  func gets(_ aim: Aim, hears: () throws -> Bool) throws {
    for _ in 0..<2 where try !hears() {
      try go()
      if let other = try attribute(app, kAXFocusedWindowAttribute), let number = numberOf(other as! AXUIElement) {
        Aim(pid: aim.pid, window: number, bounds: .zero).rests()
        usleep(10_000)
      }
      aim.becomesKey()
      for _ in 0..<20 where try !hears() { usleep(10_000) }
    }
    guard try hears() else { throw Unable.notTheKeyWindow }
    // Told again even where it had it: an application that rests takes a first press only for being woken.
    try go()
    aim.becomesKey()
    usleep(40_000)
  }
  /// A key names no window: it goes to the one that has the keyboard of its application, and another may come up meanwhile.
  func goes() throws {
    try go()
    try hears()
  }
  func hears() throws {
    // One that rests tells of no window that has the keyboard: what it hears then is for the one it has before the others.
    if isAsleep, inOrder().first(where: { $0.pid == window.run.pid })?.id == window.number { return }
    guard try window.hasKeyboard() else { throw Unable.notTheKeyWindow }
  }

  /// A place in the window: of an element its middle, or a place in a picture taken when the window was this large.
  /// `opening`: what opens a menu is what is looked for there.
  func place(_ spot: Any?, in aim: Aim, opening: Bool = false) throws -> CGPoint {
    let told = spot as? [String: Any] ?? [:]
    if told["element"] != nil { return try middle(of: element(told), in: aim) }
    let point = try point(told, in: aim)
    try allowed(at: point, in: aim, opening: opening)
    return point
  }
  func point(_ told: [String: Any], in aim: Aim) throws -> CGPoint {
    guard let at = told["point"] as? [Double], let size = told["size"] as? [Double], at.count == 2, size.count == 2,
      abs(size[0] - aim.bounds.width) < 1, abs(size[1] - aim.bounds.height) < 1
    else { throw Unable.stale }
    return CGPoint(x: at[0], y: at[1])
  }
  /// What is at a place of a picture was not looked at before, so it is looked at here.
  private func allowed(at point: CGPoint, in aim: Aim, opening: Bool) throws {
    let one = try under(point, in: aim)
    if !opening, try opensMenu(one) { throw Unable.opensMenu }
    if try text(one, kAXSubroleAttribute) == kAXSecureTextFieldSubrole as String { throw Unable.secret }
  }
  func under(_ point: CGPoint, in aim: Aim) throws -> AXUIElement {
    var raw: AXUIElement?
    let (x, y) = (Float(aim.bounds.minX + point.x), Float(aim.bounds.minY + point.y))
    let answer = AXUIElementCopyElementAtPosition(app, x, y, &raw)
    if answer == .cannotComplete { throw Refused.noAnswer }
    // Another window of the application lies over this one there, or the system does not say what is: the click goes to this
    // one all the same.
    let over = try answer == .success ? raw.flatMap { try attribute($0, kAXWindowAttribute) } : nil
    let isHere = over.flatMap { numberOf($0 as! AXUIElement) } == window.number
    return try isHere ? raw! : lowest(at: CGPoint(x: CGFloat(x), y: CGFloat(y)))
  }
  /// Nothing is told of what is there: it is only drawn.
  private func isDrawn(at point: CGPoint, in aim: Aim) throws -> Bool {
    let one = try under(point, in: aim)
    return try CFEqual(one, window.element) || [kAXUnknownRole, kAXImageRole].contains(text(one, kAXRoleAttribute))
  }
  private func lowest(at point: CGPoint) throws -> AXUIElement {
    var here = window.element
    while let next = try Look.read(here, rows: LookLimits().rows)?.children.last(where: { one in
      try Box(one)?.frame.contains(point) ?? false
    }) { here = next }
    return here
  }
  /// Where in the window a step goes, in ten thousandths of its sides; nil for one that names no place, or whose place is gone.
  func landed(_ step: [String: Any]) -> [Int]? {
    let spots = [step["at"], step["to"], step].compactMap { $0 as? [String: Any] }
    guard let spot = spots.first(where: { $0["element"] is String || $0["point"] != nil }), let bounds = try? aim().bounds,
      bounds.width > 0, bounds.height > 0
    else { return nil }
    var place = (spot["point"] as? [Double]).flatMap { $0.count == 2 ? CGPoint(x: $0[0], y: $0[1]) : nil }
    if place == nil, let box = try? frame(of: element(spot)) {
      place = CGPoint(x: box.midX - bounds.minX, y: box.midY - bounds.minY)
    }
    guard let place, CGRect(origin: .zero, size: bounds.size).contains(place) else { return nil }
    return [Int(place.x / bounds.width * 10_000), Int(place.y / bounds.height * 10_000)]
  }
  func opensMenu(_ one: AXUIElement) throws -> Bool {
    let role = try text(one, kAXRoleAttribute)
    return [kAXPopUpButtonRole, kAXMenuButtonRole, kAXMenuBarItemRole].contains(role)
  }

  mutating func click(_ step: [String: Any]) throws {
    defer { pointers.moves(window.number) }
    let (aim, spot) = (try aim(), step["at"] as? [String: Any] ?? [:])
    let (count, held) = (step["times"] as? Int ?? 1, flags(step["held"] as? [String] ?? []))
    if count == 1, held.isEmpty, step["seconds"] == nil, step["turn"] as? Bool == true, spot["element"] != nil, let one = try pressable(spot) {
      return try asks(one, kAXPressAction)
    }
    try go()
    try reveal(spot, in: aim)
    try Turn.menu.take(window.run.pid, keepsKeys: false, go) { _ in try turned(step, aim) { aim in
      let place = try place(spot, in: aim)
      // What shows only under the pointer goes again before the next picture is drawn: the button is up by then.
      let isPointed = pointers.isIn(window.number)
      let isOnlyDrawn = try !staysAwake && spot["point"] != nil && isDrawn(at: place, in: aim)
      if isPointed {
        try pointers.comes(aim, place)
        usleep(30_000)
      }
      pointers.moves(window.number)
      try aim.holding(CGEventFlags(rawValue: UInt64(held.rawValue))) { _ in
        for at in 1...count {
          try go()
          sent = true
          if isPointed || isOnlyDrawn { aim.mouse(.mouseMoved, at: place, count: 0, flags: held) }
          aim.mouse(.leftMouseDown, at: place, count: at, flags: held)
          if !isPointed { usleep(12_000) }
          defer {
            aim.mouse(.leftMouseUp, at: place, count: at, flags: held)
            usleep(12_000)
          }
          guard at == count, let seconds = step["seconds"] as? Double else { continue }
          downs.put(Down(run: window.run.name, window: window.number, at: place, bounds: aim.bounds))
          defer { downs.empty() }
          try stays(seconds, go)
        }
      }
      if isOnlyDrawn { pointers.puts(aim, place) }
    } }
  }

  /// Whatever stops a step stops this too, and lets go.
  private func stays(_ seconds: Double, _ go: () throws -> Void) throws {
    let end = ProcessInfo.processInfo.systemUptime + seconds
    while ProcessInfo.processInfo.systemUptime < end {
      try go()
      usleep(10_000)
    }
  }

  /// Only where nobody sees it: on the screen of the person it is their own pointer that an application goes by, but for one
  /// that draws all of its window itself and goes by what it was told.
  mutating func hover(_ step: [String: Any]) throws {
    let (aim, spot) = (try aim(), step["at"] as? [String: Any] ?? [:])
    try go()
    guard staysAwake else {
      guard spot["point"] != nil, case let place = try point(spot, in: aim), try isDrawn(at: place, in: aim) else { throw Unable.notTheKeyWindow }
      sent = true
      return pointers.puts(aim, place)
    }
    try reveal(spot, in: aim)
    acts()
    try pointers.comes(self.aim(), place(spot, in: aim, opening: true), go)
    sent = true
  }

  mutating func press(_ step: [String: Any]) throws {
    let modifiers = flags(step["held"] as? [String] ?? [])
    guard let key = Key(step["key"] as? String ?? "", held: modifiers) else { throw Unable.noSuchKey }
    let aim = try aim()
    let held = CGEventFlags(rawValue: UInt64(modifiers.rawValue))
    try go()
    try turned(step, aim) { aim in
      try goes()
      pointers.putsAgain(aim)
      guard let seconds = step["seconds"] as? Double else { return strike(key.code, held, key.text, aim) }
      try keeps(key, held, aim, seconds)
    }
  }
  /// Told once: what says of itself that it is a repeat the system keeps from an application that is not in front, and without
  /// that each would be another press.
  private mutating func keeps(_ key: Key, _ held: CGEventFlags, _ aim: Aim, _ seconds: Double) throws {
    sent = true
    let heard = Down.Key(pid: aim.front?.pid ?? aim.pid, code: key.code)
    downs.put(Down(run: window.run.name, window: window.number, at: .zero, bounds: aim.bounds, key: heard))
    defer { downs.empty() }
    try aim.holding(held) { held in
      aim.key(key.code, flags: held, text: key.text, down: true)
      defer { aim.key(key.code, flags: held, text: key.text, down: false) }
      try stays(seconds, goes)
    }
  }
  mutating func strike(_ code: CGKeyCode, _ held: CGEventFlags = [], _ text: String? = nil, _ aim: Aim) {
    sent = true
    aim.holding(held) { held in
      for down in [true, false] {
        aim.key(code, flags: held, text: text, down: down)
        usleep(12_000)
      }
    }
  }

  mutating func type(_ step: [String: Any]) throws -> Bool {
    let (aim, spot) = (try aim(), step["at"] as? [String: Any] ?? [:])
    if spot["point"] != nil { return try write(step, spot, aim) }
    let field = try element(spot)
    let words = step["text"] as? String ?? ""
    let (after, finish) = (step["where"] as? String == "end", step["finish"] as? String ?? "stay")
    let manyLines = try text(field, kAXRoleAttribute) == kAXTextAreaRole as String
    let before = try text(field, kAXValueAttribute) ?? ""
    let wanted = after ? before + words : words
    try go()
    let part = after ? NSRange(location: before.utf16.count, length: 0) : NSRange(location: 0, length: before.utf16.count)
    let engine = try Engine(field)
    if let leave = try quietly(field, finish, manyLines: manyLines, engine) {
      let isPart = manyLines && engine == nil
      try put(isPart ? words : wanted, in: field, over: isPart ? part : nil)
      // Bare rich text looks like plain text until something is in it, and its page has heard nothing: written over again.
      if engine == .chromium, before.isEmpty, try until(400, { try !children(of: field).isEmpty }) {
        let all = NSRange(location: 0, length: try text(field, kAXValueAttribute)?.utf16.count ?? 0)
        try typeOut(step, field, aim, wanted, over: all, finish: finish, manyLines: manyLines)
      } else {
        try leave(&self)
      }
    } else {
      if step["turn"] as? Bool != true { try reveal(spot, in: aim) }
      // What a cell shows may be what came of a formula: written out again with more behind it, the formula would be gone.
      if after, !before.isEmpty, try isChosenWhole(field) { throw Unable.unfit }
      try typeOut(step, field, aim, words, over: part, finish: finish, manyLines: manyLines)
    }
    guard manyLines || finish == "leave" else { return false }
    // It takes a moment until the application has taken over the last key, or the field is left.
    return shows(500) { try text(field, kAXValueAttribute) ?? "" == wanted && (manyLines || !focused(field)) }
  }
  /// How the field is left once it was written in without a key, so that nothing can come to another window of the
  /// application; nil where only keys do it. In rich text Chromium wipes the form of all of it and tells the page nothing.
  private func quietly(
    _ field: AXUIElement, _ finish: String, manyLines: Bool, _ engine: Engine?
  ) throws -> ((inout Hand) throws -> Void)? {
    var written: DarwinBoolean = false
    AXUIElementIsAttributeSettable(field, kAXValueAttribute as CFString, &written)
    guard written.boolValue, try engine != .chromium || children(of: field).isEmpty, try !isChosenWhole(field) else { return nil }
    if finish == "stay" || finish == "leave" && manyLines && engine == nil { return { _ in } }
    if finish == "enter" {
      guard !manyLines, engine == nil, try actions(of: field).contains(kAXConfirmAction) else { return nil }
      // Only the key itself presses the button that a return stands for there.
      let box = try attribute(field, kAXTopLevelUIElementAttribute).map { $0 as! AXUIElement } ?? window.element
      guard try attribute(box, kAXDefaultButtonAttribute) == nil else { return nil }
      return { try $0.ask(field, kAXConfirmAction) }
    }
    if engine == .webkit { return { try $0.put(kCFBooleanFalse, kAXFocusedAttribute, on: field) } }
    let others = window.elements.filter { !CFEqual($0.value, field) }
    guard let next = try others.first(where: { try takesFocus($0.key, $0.value) })?.value else { return nil }
    return { try $0.put(kCFBooleanTrue, kAXFocusedAttribute, on: next) }
  }
  /// In a list the keyboard goes where the choice is: to give it to one there is to choose it.
  private func isInList(_ one: AXUIElement) throws -> Bool {
    guard let above = try above(one) else { return false }
    return [kAXTableRole, kAXOutlineRole, kAXRowRole, kAXCellRole].contains(try text(above, kAXRoleAttribute))
  }
  /// It says that not even a place in it is chosen: it is so itself, as a cell is. What is written in it without a key may
  /// come to nothing, and the first key takes the place of all of it.
  private func isChosenWhole(_ field: AXUIElement) throws -> Bool {
    try isInList(field) && chosen(in: field)?.location == NSNotFound
  }
  /// Told from the window down. Some applications end when one that they no longer show is asked anything.
  private func isThere(_ name: String) throws -> Bool {
    guard let one = window.elements[name], let above = window.above[name], try above.isEmpty || isThere(above),
      let parent = above.isEmpty ? window.element : window.elements[above]
    else { return false }
    return try Look.read(parent, rows: LookLimits().elements)?.children.contains { CFEqual($0, one) } ?? false
  }
  private func takesFocus(_ name: String, _ one: AXUIElement) throws -> Bool {
    guard [kAXTextFieldRole, kAXTextAreaRole].contains(try text(one, kAXRoleAttribute)), try !isInList(one), try isThere(name)
    else { return false }
    var settable: DarwinBoolean = false
    AXUIElementIsAttributeSettable(one, kAXFocusedAttribute as CFString, &settable)
    return settable.boolValue
  }
  private mutating func put(_ words: String, in field: AXUIElement, over part: NSRange?) throws {
    // Without the keyboard in it, a field shows what is put there and tells its application nothing.
    // An application that takes itself for active gives it only to its window in front, and another agent may have had one.
    if staysAwake { try gets(aim(), hears: window.hasKeyboard) }
    if try hasFocus(field) { return try fills(field, words, over: part) }
    guard !staysAwake else { throw Unable.unfit }
    // One in a window behind another of its application gets it only while that window has the keyboard.
    try turned(["turn": true], aim()) { _ in
      guard try hasFocus(field) else { throw Unable.unfit }
      try fills(field, words, over: part)
    }
  }
  /// Nothing is written yet: that it was asked for is no step that somebody could be in doubt about.
  private func hasFocus(_ field: AXUIElement) throws -> Bool {
    try go()
    acts()
    AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    return try until(300) { try focused(field) }
  }
  private mutating func fills(_ field: AXUIElement, _ words: String, over part: NSRange?) throws {
    if let part { try choose(field, part) }
    try put(words as CFString, part == nil ? kAXValueAttribute : kAXSelectedTextAttribute, on: field)
  }
  private mutating func typeOut(
    _ step: [String: Any], _ field: AXUIElement, _ aim: Aim, _ words: String, over part: NSRange, finish: String,
    manyLines: Bool
  ) throws {
    try turned(step, aim) { aim in
      try enter(field, aim, web: step["turn"] as? Bool != true)
      try hears()
      let isWhole = try isChosenWhole(field)
      if !isWhole { try choose(field, part) }
      if words.isEmpty, part.length > 0 {
        try goes()
        strike(isWhole ? 117 : 51, [], nil, aim)
      }
      try say(words, aim)
      // A tab leaves a field of one line; in a text of many it would be one more letter.
      guard finish == "enter" || finish == "leave" && !manyLines else { return }
      try goes()
      strike(finish == "enter" ? 36 : 48, [], nil, aim)
    }
  }
  mutating func say(_ words: String, _ aim: Aim) throws {
    for character in words {
      try goes()
      writes(character, aim)
    }
  }
  /// A line break written as a letter is taken for one by few applications.
  mutating func writes(_ letter: Character, _ aim: Aim) {
    if letter.isNewline { strike(36, [], nil, aim) } else { strike(0, [], String(letter), aim) }
  }
  /// Where only a picture shows the field there is nothing to read back.
  private mutating func write(_ step: [String: Any], _ spot: [String: Any], _ aim: Aim) throws -> Bool {
    try go()
    try turned(step, aim) { aim in
      let place = try place(spot, in: aim)
      try go()
      sent = true
      aim.mouse(.leftMouseDown, at: place, count: 1, flags: [])
      usleep(12_000)
      aim.mouse(.leftMouseUp, at: place, count: 1, flags: [])
      if try !staysAwake && isDrawn(at: place, in: aim) { pointers.puts(aim, place) }
      usleep(200_000)
      try hears()
      try say(step["text"] as? String ?? "", aim)
      let finish = step["finish"] as? String ?? "stay"
      guard finish != "stay" else { return }
      try goes()
      strike(finish == "enter" ? 36 : 48, [], nil, aim)
    }
    return false
  }
  func focused(_ field: AXUIElement) throws -> Bool {
    try attribute(field, kAXFocusedAttribute) as? Bool ?? false
  }
  /// Puts the keyboard into the field, and goes on only once it is there.
  mutating func enter(_ field: AXUIElement, _ aim: Aim, web: Bool) throws {
    if web {
      let place = try middle(of: field, in: aim)
      let isMarked = try marks(field)
      try go()
      sent = true
      aim.mouse(.leftMouseDown, at: place, count: 1, flags: [])
      usleep(12_000)
      aim.mouse(.leftMouseUp, at: place, count: 1, flags: [])
      // One that comes later than what is chosen next would put the letters where it fell.
      if isMarked { _ = try until(1_000) { try chosen(in: field)?.length == 0 } }
    } else if try !focused(field) {
      acts()
      AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    }
    for _ in 0..<30 {
      if try focused(field) { return }
      usleep(10_000)
    }
    throw Unable.notTheKeyWindow
  }
  /// A press goes to a page another way than what is asked of it, and either may come first. With all of the text chosen before
  /// it, that nothing is chosen any more says that the press was there. Whether all of it is chosen now: an empty one has nothing.
  private func marks(_ field: AXUIElement) throws -> Bool {
    let length = try text(field, kAXValueAttribute)?.utf16.count ?? 0
    guard length > 0, try focused(field) || hasFocus(field) else { return false }
    return (try? choose(field, NSRange(location: 0, length: length))) != nil
  }
  private func chosen(in field: AXUIElement) throws -> NSRange? {
    var now = CFRange()
    guard let told = try attribute(field, kAXSelectedTextRangeAttribute), AXValueGetValue(told as! AXValue, .cfRange, &now) else { return nil }
    return NSRange(location: now.location, length: now.length)
  }
  /// What is chosen is what the first key replaces, so it is read back before that key.
  func choose(_ field: AXUIElement, _ part: NSRange) throws {
    func isChosen(_ part: NSRange) throws -> Bool { try chosen(in: field) == part }
    func asks(_ part: NSRange) throws {
      var range = CFRange(location: part.location, length: part.length)
      if let value = AXValueCreate(.cfRange, &range) {
        AXUIElementSetAttributeValue(field, kAXSelectedTextRangeAttribute as CFString, value)
      }
      guard try until(200, { try isChosen(part) }) else { throw Unable.notTheKeyWindow }
    }
    // Told to be so before it was asked for, nothing says when it is done, and a page may do it only later, among the letters.
    // So where nothing is to be replaced it is not asked for, and else something other comes first.
    if try isChosen(part) {
      if part.length == 0 { return }
      try asks(NSRange(location: part.location, length: 0))
    }
    try asks(part)
  }
}
