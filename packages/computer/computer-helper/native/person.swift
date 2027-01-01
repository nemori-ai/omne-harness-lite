// What a person does in the picture of a window they have. It goes the way the steps of an agent go: to that application
// alone, by a pointer and a keyboard that are not those the person has under their hands.
import AppKit
import ApplicationServices

/// What stays as it is from one thing they do to the next, until they give the window back.
private struct Held {
  /// The window that was made the one with the keyboard; another may have come up over it since.
  var awake: CGWindowID?
  var button: (isLeft: Bool, aim: Aim, at: CGPoint, clicks: Int)?
  /// A button that went down over a menu.
  var isInMenu = false
}

final class PersonHands: @unchecked Sendable {
  private let lock = NSLock()
  private var all: [String: Held] = [:]
  private let downs: DownBox
  init(_ downs: DownBox) { self.downs = downs }
  func lifts() { downs.lifts() }

  /// In the lane of the application, as all that is done there.
  func use(_ inputs: [[String: Any]], _ hand: Hand) throws {
    var (hand, held) = (hand, lock.withLock { all[hand.window.id] } ?? Held())
    defer { lock.withLock { all[hand.window.id] = held } }
    _ = hand.awake.takes(hand.window.run.pid)
    for input in inputs {
      hand.pointers.moves(hand.window.number)
      try does(input, &hand, &held)
    }
  }
  /// The window rests as it did before they came, and nothing is held down in it.
  func leaves(_ hand: Hand) throws {
    guard let held = lock.withLock({ all.removeValue(forKey: hand.window.id) }) else { return }
    try hand.pointers.leaves(hand.aim())
    if let (isLeft, aim, at, clicks) = held.button {
      aim.mouse(isLeft ? .leftMouseUp : .rightMouseUp, at: at, count: clicks, flags: [])
      downs.empty()
    }
    if held.awake != nil, !hand.staysAwake { try hand.aim().rests() }
  }

  /// An open menu goes by where the pointer of the person is, and closes at a press that is told to it. So what is under the
  /// press is asked for, and the application is let choose it.
  private func goesToMenu(_ input: [String: Any], _ hand: Hand, _ held: inout Held) throws -> Bool {
    let act = input["act"] as? String
    guard held.button == nil, act == "move" || act == "down" || act == "up", let over = try hand.menu(under: input) else {
      defer { if act == "up" { held.isInMenu = false } }
      return act == "up" && held.isInMenu
    }
    switch act {
    case "down": held.isInMenu = true
    case "up":
      held.isInMenu = false
      guard let item = over.item, try attribute(item, kAXEnabledAttribute) as? Bool != false else { break }
      hand.acts()
      AXUIElementPerformAction(item, kAXPressAction as CFString)
    default:
      if let item = over.item { AXUIElementSetAttributeValue(over.menu, kAXSelectedChildrenAttribute as CFString, [item] as CFArray) }
    }
    return true
  }

  private func does(_ input: [String: Any], _ hand: inout Hand, _ held: inout Held) throws {
    let keys = flags(input["held"] as? [String] ?? [])
    if try goesToMenu(input, hand, &held) { return }
    switch input["act"] as? String {
    case "move":
      let (aim, at) = try hand.over(input, held.button?.aim)
      let kind: NSEvent.EventType = held.button.map { $0.isLeft ? .leftMouseDragged : .rightMouseDragged } ?? .mouseMoved
      held.button?.at = at
      if hand.staysAwake, held.button == nil { return try hand.pointers.comes(aim, at) }
      aim.mouse(kind, at: at, count: held.button?.clicks ?? 0, flags: keys)
    case "down":
      try hand.wakes(&held.awake)
      let (aim, at) = try hand.over(input, nil)
      let (isLeft, clicks) = (input["button"] as? String != "right", input["clicks"] as? Int ?? 1)
      // They may be about to drag, to anywhere in it.
      if isLeft, hand.staysAwake, aim.window == hand.window.number, aim.front == nil { try? hand.comesUp(CGRect(origin: .zero, size: aim.bounds.size), of: aim) }
      held.button = (isLeft, aim, at, clicks)
      if isLeft { downs.put(Down(run: hand.window.run.name, window: aim.window, at: at, bounds: aim.bounds)) }
      hand.acts()
      aim.mouse(isLeft ? .leftMouseDown : .rightMouseDown, at: at, count: clicks, flags: keys)
    case "up":
      guard let (isLeft, was, _, clicks) = held.button else { return }
      let (aim, at) = try hand.over(input, was)
      held.button = nil
      hand.acts()
      aim.mouse(isLeft ? .leftMouseUp : .rightMouseUp, at: at, count: clicks, flags: keys)
      downs.empty()
    case "wheel":
      let (aim, at) = try hand.over(input, nil)
      let share = aim.bounds.width / 10_000
      func way(_ name: String) -> Int32 { Int32(((input[name] as? Double ?? 0) * -share).rounded()) }
      aim.scroll(x: way("dx"), y: way("dy"), at: at)
    case "key":
      guard let key = Key(input["key"] as? String ?? "", held: keys) else { throw Unable.noSuchKey }
      try hand.wakes(&held.awake)
      hand.strike(key.code, CGEventFlags(rawValue: UInt64(keys.rawValue)), key.text, try hand.aim())
    case "text":
      try hand.wakes(&held.awake)
      let aim = try hand.aim()
      for letter in input["text"] as? String ?? "" { hand.writes(letter, aim) }
    default: throw Unable.stale
    }
  }
}

extension Hand {
  private func family() -> [Hung] { over.all(of: window.number, window.run.pid) }
  /// The menu that a place of the picture is in, and which of its items.
  fileprivate func menu(under input: [String: Any]) throws -> (menu: AXUIElement, item: AXUIElement?)? {
    let at = place(of: input, in: try aim())
    guard let one = family().first(where: { $0.frame.contains(at) }), one.number != window.number else { return nil }
    return try OverWindows.menu(at, app)
  }
  private func place(of input: [String: Any], in own: Aim) -> CGPoint {
    let (x, y) = (input["x"] as? Double ?? 0, input["y"] as? Double ?? 0)
    return CGPoint(x: own.bounds.minX + x / 10_000 * own.bounds.width, y: own.bounds.minY + y / 10_000 * own.bounds.height)
  }
  /// Where in a window a place of the picture is; one that a button went down in keeps the pointer until it is up.
  fileprivate func over(_ input: [String: Any], _ kept: Aim?) throws -> (Aim, CGPoint) {
    let own = try aim()
    let at = place(of: input, in: own)
    let hung = family().first { $0.frame.contains(at) }.flatMap { $0.number == own.front?.key ? nil : $0 }.map { Aim(pid: own.pid, window: $0.number, bounds: $0.frame) }
    let aim = kept ?? hung ?? own
    return (aim, CGPoint(x: at.x - aim.bounds.minX, y: at.y - aim.bounds.minY))
  }
  /// It, or what is open over it, has the keyboard of its application before a key or a press comes.
  fileprivate func wakes(_ awake: inout CGWindowID?) throws {
    if window.isMute { return try aim().becomesKey() }
    let family = Set(family().map(\.number) + [window.number])
    let focused = try attribute(app, kAXFocusedWindowAttribute).flatMap { numberOf($0 as! AXUIElement) }
    let hears = focused.map(family.contains) ?? false
    if hears, awake == focused { return }
    awake = hears ? focused : window.number
    let own = try aim()
    let one = hears ? Aim(pid: own.pid, window: focused!, bounds: own.bounds) : own
    try gets(one, hears: { try hears || window.hasKeyboard() })
  }
}
