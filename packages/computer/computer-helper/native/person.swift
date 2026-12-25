// What a person does in the picture of a window they have. It goes the way the steps of an agent go: to that application
// alone, by a pointer and a keyboard that are not those the person has under their hands.
import AppKit
import ApplicationServices

private let associated: (@convention(c) (Int32, CGWindowID) -> Unmanaged<CFArray>?)? = skyLight("SLSCopyAssociatedWindows")
private let connection: (@convention(c) () -> Int32)? = skyLight("SLSMainConnectionID")

/// What stays as it is from one thing they do to the next, until they give the window back.
private struct Held {
  var isAwake = false
  var button: (isLeft: Bool, aim: Aim, at: CGPoint, clicks: Int)?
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
    for input in inputs { try does(input, &hand, &held) }
  }
  /// The window rests as it did before they came, and nothing is held down in it.
  func leaves(_ hand: Hand) throws {
    guard let held = lock.withLock({ all.removeValue(forKey: hand.window.id) }) else { return }
    if let (isLeft, aim, at, clicks) = held.button {
      aim.mouse(isLeft ? .leftMouseUp : .rightMouseUp, at: at, count: clicks, flags: [])
      downs.empty()
    }
    if held.isAwake { try hand.rests(hand.aim()) }
  }

  private func does(_ input: [String: Any], _ hand: inout Hand, _ held: inout Held) throws {
    let keys = flags(input["held"] as? [String] ?? [])
    switch input["act"] as? String {
    case "move":
      let (aim, at) = try hand.over(input, held.button?.aim)
      let kind: NSEvent.EventType = held.button.map { $0.isLeft ? .leftMouseDragged : .rightMouseDragged } ?? .mouseMoved
      held.button?.at = at
      aim.mouse(kind, at: at, count: held.button?.clicks ?? 0, flags: keys)
    case "down":
      try hand.wakes(&held.isAwake)
      let (aim, at) = try hand.over(input, nil)
      let (isLeft, clicks) = (input["button"] as? String != "right", input["clicks"] as? Int ?? 1)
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
      try hand.wakes(&held.isAwake)
      hand.strike(key.code, CGEventFlags(rawValue: UInt64(keys.rawValue)), key.text, try hand.aim())
    case "text":
      try hand.wakes(&held.isAwake)
      let aim = try hand.aim()
      for letter in input["text"] as? String ?? "" { hand.writes(letter, aim) }
    default: throw Unable.stale
    }
  }
}

extension Hand {
  /// Its window and what hangs on it, such as a sheet, the one in front first.
  private func family() -> [Shown] {
    let known = connection.flatMap { associated?($0(), window.number)?.takeRetainedValue() as? [CGWindowID] } ?? []
    return inOrder().filter { $0.pid == window.run.pid && ($0.id == window.number || known.contains($0.id)) }
  }
  /// Where in a window a place of the picture is; one that a button went down in keeps the pointer until it is up.
  fileprivate func over(_ input: [String: Any], _ kept: Aim?) throws -> (Aim, CGPoint) {
    let own = try aim()
    let (x, y) = (input["x"] as? Double ?? 0, input["y"] as? Double ?? 0)
    let at = CGPoint(x: own.bounds.minX + x / 10_000 * own.bounds.width, y: own.bounds.minY + y / 10_000 * own.bounds.height)
    let hung = family().first { $0.frame.contains(at) }.map { Aim(pid: own.pid, window: $0.id, bounds: $0.frame, hands: own.hands) }
    let aim = kept ?? hung ?? own
    return (aim, CGPoint(x: at.x - aim.bounds.minX, y: at.y - aim.bounds.minY))
  }
  /// It, or what hangs on it, has the keyboard of its application before a key or a press comes.
  fileprivate func wakes(_ isAwake: inout Bool) throws {
    let family = Set(family().map(\.id) + [window.number])
    let focused = try attribute(app, kAXFocusedWindowAttribute).flatMap { numberOf($0 as! AXUIElement) }
    let hears = focused.map(family.contains) ?? false
    if isAwake, hears { return }
    isAwake = true
    let own = try aim()
    let one = hears ? Aim(pid: own.pid, window: focused!, bounds: own.bounds, hands: own.hands) : own
    try gets(one, hears: { try hears || hasKeyboard() })
  }
}
