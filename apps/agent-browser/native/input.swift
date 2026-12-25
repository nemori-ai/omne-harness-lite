import AppKit
import WebKit

struct Key {
  let code: UInt16
  let characters: String

  private static let named: [String: Key] = [
    "Enter": Key(code: 36, characters: "\r"), "Tab": Key(code: 48, characters: "\t"),
    "Space": Key(code: 49, characters: " "), " ": Key(code: 49, characters: " "),
    "Backspace": Key(code: 51, characters: "\u{7f}"), "Escape": Key(code: 53, characters: "\u{1b}"),
    "Delete": Key(code: 117, characters: "\u{F728}"), "Home": Key(code: 115, characters: "\u{F729}"),
    "End": Key(code: 119, characters: "\u{F72B}"), "PageUp": Key(code: 116, characters: "\u{F72C}"),
    "PageDown": Key(code: 121, characters: "\u{F72D}"),
    "ArrowUp": Key(code: 126, characters: "\u{F700}"),
    "ArrowDown": Key(code: 125, characters: "\u{F701}"),
    "ArrowLeft": Key(code: 123, characters: "\u{F702}"),
    "ArrowRight": Key(code: 124, characters: "\u{F703}"),
  ]
  private static let codes: [Character: UInt16] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11,
    "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21,
    "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, "o": 31,
    "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42,
    ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "`": 50,
  ]
  private static let held: [String: NSEvent.ModifierFlags] = [
    "Shift": .shift, "Control": .control, "Alt": .option, "Meta": .command,
  ]

  static func flags(_ names: [String]) -> NSEvent.ModifierFlags {
    names.reduce(into: []) { flags, name in if let flag = held[name] { flags.insert(flag) } }
  }

  /// A key as the driver names it, `Shift+Tab`; nil for one this host does not know.
  static func parse(_ text: String) -> (key: Key, flags: NSEvent.ModifierFlags)? {
    var parts = text == "+" ? ["+"] : text.components(separatedBy: "+")
    let main = parts.removeLast()
    var flags: NSEvent.ModifierFlags = []
    for part in parts {
      guard let flag = held[part] else { return nil }
      flags.insert(flag)
    }
    if let key = named[main] { return (key, flags) }
    guard main.count == 1, let character = main.first else { return nil }
    let lower = Character(character.lowercased())
    return (Key(code: codes[lower] ?? 0, characters: main), flags)
  }
}

/// Input a page takes as a person's, given to its view and never to the system.
enum Input {
  static func mouse(
    _ type: NSEvent.EventType, _ web: WKWebView, _ point: NSPoint, clicks: Int,
    flags: NSEvent.ModifierFlags = [], pressed: Bool? = nil
  ) -> NSEvent? {
    guard let window = web.window else { return nil }
    let inView = NSPoint(x: point.x, y: web.isFlipped ? point.y : web.bounds.height - point.y)
    return NSEvent.mouseEvent(
      with: type, location: web.convert(inView, to: nil), modifierFlags: flags,
      timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
      context: nil, eventNumber: 0, clickCount: clicks, pressure: pressed ?? (clicks > 0) ? 1 : 0)
  }

  static func move(_ web: WKWebView, _ point: NSPoint) {
    if let event = mouse(.mouseMoved, web, point, clicks: 0) { Engine.move(web, event) }
  }

  static func click(_ web: WKWebView, _ point: NSPoint) {
    move(web, point)
    if let down = mouse(.leftMouseDown, web, point, clicks: 1) { web.mouseDown(with: down) }
    if let up = mouse(.leftMouseUp, web, point, clicks: 1) { web.mouseUp(with: up) }
  }

  static func type(_ web: WKWebView, _ text: String) {
    (web as NSResponder as? NSTextInputClient)?
      .insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
  }

  static func compose(_ web: WKWebView, _ text: String) {
    let end = NSRange(location: (text as NSString).length, length: 0)
    (web as NSResponder as? NSTextInputClient)?.setMarkedText(
      text, selectedRange: end, replacementRange: NSRange(location: NSNotFound, length: 0))
  }

  @MainActor static func paste(_ web: WKWebView, _ text: String) {
    Pasteboard.put(text)
    web.tryToPerform(#selector(NSText.paste(_:)), with: nil)
  }

  static func scroll(_ web: WKWebView, _ point: NSPoint, by delta: NSPoint, flags: NSEvent.ModifierFlags) {
    guard
      let wheel = CGEvent(
        scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
        wheel1: Int32(-delta.y.rounded()), wheel2: Int32(-delta.x.rounded()), wheel3: 0)
    else { return }
    // An event made this way has no window: the engine takes its place on the screen for the one in the view.
    let high = NSScreen.screens.first?.frame.height ?? 0
    wheel.location = CGPoint(x: point.x, y: high - (web.bounds.height - point.y))
    wheel.flags = CGEventFlags(rawValue: UInt64(flags.rawValue))
    if let event = NSEvent(cgEvent: wheel) { web.scrollWheel(with: event) }
  }

  /// What the menu of an app does for these keys; a view given a key alone does not do it.
  private static let editing: [String: Selector] = [
    "a": #selector(NSResponder.selectAll(_:)), "c": #selector(NSText.copy(_:)),
    "x": #selector(NSText.cut(_:)), "v": #selector(NSText.paste(_:)), "z": Selector(("undo:")),
    "Z": Selector(("redo:")),
  ]

  static func press(_ web: WKWebView, _ text: String) -> Bool {
    guard let (key, flags) = Key.parse(text), let window = web.window else { return false }
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      guard
        let event = NSEvent.keyEvent(
          with: type, location: .zero, modifierFlags: flags,
          timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
          context: nil, characters: key.characters, charactersIgnoringModifiers: key.characters,
          isARepeat: false, keyCode: key.code)
      else { return false }
      if type == .keyDown { web.keyDown(with: event) } else { web.keyUp(with: event) }
    }
    if flags.subtracting(.shift) == .command, let action = editing[key.characters] {
      web.tryToPerform(action, with: nil)
    }
    return true
  }
}
