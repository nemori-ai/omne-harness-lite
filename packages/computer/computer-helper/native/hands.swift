import AppKit
import ApplicationServices

/// Why nothing of a step was sent.
enum Unable: String, Error {
  case stale, halted, locked
  case noSuchKey = "no-such-key"
  /// The application is the one the person is at: whatever is sent to it lands among what they do.
  case personUsing = "person-using"
  case notTheKeyWindow = "not-the-key-window"
}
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

/// Carries out one step in one window. Runs in the lane of the application, so nothing is read in between.
struct Hand {
  private let window: Window
  private let batch: String
  private let stops: Stops
  private let app: AXUIElement
  private var sent = false

  init(_ window: Window, batch: String, stops: Stops) {
    (self.window, self.batch, self.stops) = (window, batch, stops)
    app = AXUIElementCreateApplication(window.run.pid)
  }

  /// Answers whether what was typed was read back once the application had taken it over.
  mutating func take(_ step: [String: Any]) throws -> Bool {
    do {
      switch step["do"] as? String {
      case "click": try click(step)
      case "type": return try type(step)
      case "key": try press(step)
      default: throw Unable.stale
      }
      return false
    } catch where sent {
      // An application that stopped answering half way took a part of it as well.
      let why = error as? Unable
      throw BrokenOff(why: [.personUsing, .halted, .locked].contains(why) ? why?.rawValue : nil)
    }
  }

  /// Before every key and every press: whether it may still go, and nobody is there.
  private func go() throws {
    if let kept = Unable(stops.verdict(batch)) { throw kept }
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier != window.run.pid else { throw Unable.personUsing }
  }

  private func aim() throws -> Aim {
    let options: CGWindowListOption = [.optionIncludingWindow]
    let all = CGWindowListCopyWindowInfo(options, window.number) as? [[String: Any]] ?? []
    guard let box = all.first?[kCGWindowBounds as String] as? NSDictionary,
      let bounds = CGRect(dictionaryRepresentation: box)
    else { throw Refused.gone }
    return Aim(pid: window.run.pid, window: window.number, bounds: bounds)
  }
  private func element(_ step: [String: Any]) throws -> AXUIElement {
    guard let name = step["element"] as? String, let element = window.elements[name],
      try text(element, kAXRoleAttribute) != nil
    else { throw Unable.stale }
    return element
  }
  private func middle(of element: AXUIElement, in aim: Aim) throws -> CGPoint {
    guard let box = try Box(element)?.frame, box.width > 0, box.height > 0 else { throw Unable.stale }
    let shown = box.intersection(aim.bounds)
    guard !shown.isNull, !shown.isEmpty else { throw Unable.stale }
    return CGPoint(x: shown.midX - aim.bounds.minX, y: shown.midY - aim.bounds.minY)
  }

  /// The window has the keyboard of its application before the first key: else it would go to another window of it.
  private func turned(_ step: [String: Any], _ aim: Aim, _ work: () throws -> Void) throws {
    guard step["turn"] as? Bool == true else { return try work() }
    for _ in 0..<2 where try !hasKeyboard() {
      try go()
      if let other = try attribute(app, kAXFocusedWindowAttribute), let number = numberOf(other as! AXUIElement) {
        Aim(pid: aim.pid, window: number, bounds: .zero).rests()
        usleep(10_000)
      }
      aim.becomesKey()
      for _ in 0..<20 where try !hasKeyboard() { usleep(10_000) }
    }
    guard try hasKeyboard() else { throw Unable.notTheKeyWindow }
    // Told again even where it had it: an application that rests takes a first press only for being woken.
    try go()
    aim.becomesKey()
    usleep(40_000)
    defer { aim.rests() }
    try work()
  }
  private func hasKeyboard() throws -> Bool {
    guard let one = try attribute(app, kAXFocusedWindowAttribute) else { return false }
    return numberOf(one as! AXUIElement) == window.number
  }

  private mutating func click(_ step: [String: Any]) throws {
    let (aim, element) = (try aim(), try element(step))
    let (count, held) = (step["times"] as? Int ?? 1, flags(step["held"] as? [String] ?? []))
    try go()
    try turned(step, aim) {
      let place = try middle(of: element, in: aim)
      for at in 1...count {
        try go()
        sent = true
        aim.mouse(.leftMouseDown, at: place, count: at, flags: held)
        usleep(12_000)
        aim.mouse(.leftMouseUp, at: place, count: at, flags: held)
        usleep(12_000)
      }
    }
  }

  private mutating func press(_ step: [String: Any]) throws {
    guard let key = Key(step["key"] as? String ?? "") else { throw Unable.noSuchKey }
    let aim = try aim()
    let held = CGEventFlags(rawValue: UInt64(flags(step["held"] as? [String] ?? []).rawValue))
    try go()
    try turned(step, aim) {
      try go()
      strike(key.code, held, key.text, aim)
    }
  }
  private mutating func strike(_ code: CGKeyCode, _ held: CGEventFlags = [], _ text: String? = nil, _ aim: Aim) {
    sent = true
    for down in [true, false] {
      aim.key(code, flags: held, text: text, down: down)
      usleep(12_000)
    }
  }

  private mutating func type(_ step: [String: Any]) throws -> Bool {
    let (aim, field) = (try aim(), try element(step))
    let words = step["text"] as? String ?? ""
    let (after, finish) = (step["where"] as? String == "end", step["finish"] as? String ?? "stay")
    let manyLines = try text(field, kAXRoleAttribute) == kAXTextAreaRole as String
    let before = try text(field, kAXValueAttribute) ?? ""
    let wanted = after ? before + words : words
    try go()
    try turned(step, aim) {
      try enter(field, aim, web: step["turn"] as? Bool != true)
      try choose(field, after ? NSRange(location: before.utf16.count, length: 0) : NSRange(location: 0, length: before.utf16.count))
      if words.isEmpty, !after, !before.isEmpty {
        try go()
        strike(51, [], nil, aim)
      }
      for character in words {
        try go()
        // A line break written as a letter is taken for one by few applications.
        if character.isNewline { strike(36, [], nil, aim) } else { strike(0, [], String(character), aim) }
      }
      // A tab leaves a field of one line; in a text of many it would be one more letter.
      guard finish == "enter" || finish == "leave" && !manyLines else { return }
      try go()
      strike(finish == "enter" ? 36 : 48, [], nil, aim)
    }
    guard manyLines || finish == "leave" else { return false }
    // It takes a moment until the application has taken over the last key, or the field is left.
    for _ in 0..<20 {
      if try text(field, kAXValueAttribute) ?? "" == wanted, try manyLines || !focused(field) { return true }
      usleep(25_000)
    }
    return false
  }
  private func focused(_ field: AXUIElement) throws -> Bool {
    try attribute(field, kAXFocusedAttribute) as? Bool ?? false
  }
  /// Puts the keyboard into the field, and goes on only once it is there.
  private mutating func enter(_ field: AXUIElement, _ aim: Aim, web: Bool) throws {
    if web {
      let place = try middle(of: field, in: aim)
      sent = true
      aim.mouse(.leftMouseDown, at: place, count: 1, flags: [])
      usleep(12_000)
      aim.mouse(.leftMouseUp, at: place, count: 1, flags: [])
    } else if try !focused(field) {
      AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    }
    for _ in 0..<30 {
      if try focused(field) { return }
      usleep(10_000)
    }
    throw Unable.notTheKeyWindow
  }
  /// What is chosen is what the first key replaces, so it is read back before that key.
  private func choose(_ field: AXUIElement, _ part: NSRange) throws {
    var range = CFRange(location: part.location, length: part.length)
    if let value = AXValueCreate(.cfRange, &range) {
      AXUIElementSetAttributeValue(field, kAXSelectedTextRangeAttribute as CFString, value)
    }
    for _ in 0..<20 {
      var now = CFRange(location: -1, length: -1)
      if let told = try attribute(field, kAXSelectedTextRangeAttribute) { AXValueGetValue(told as! AXValue, .cfRange, &now) }
      if now.location == part.location && now.length == part.length { return }
      usleep(10_000)
    }
    throw Unable.notTheKeyWindow
  }
}
