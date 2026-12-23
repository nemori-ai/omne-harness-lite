import AppKit
import ApplicationServices

struct LookLimits {
  let elements = 12_000
  /// Of the rows of one table or the parts of one list, so that a long one does not hide the rest of its window. One
  /// that is asked for by itself is read on.
  let rows = 200
  let milliseconds = 1500.0
  let text = 400_000
}

/// What was found of one window: each element with a name it keeps while it lives, a password never with its value.
struct Look {
  private(set) var elements: [[String: Any]] = []
  private(set) var complete = true

  private static let wanted = [
    kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute,
    kAXEnabledAttribute, kAXFocusedAttribute, kAXSelectedAttribute, kAXExpandedAttribute, kAXPlaceholderValueAttribute,
    kAXVisibleChildrenAttribute, kAXVisibleRowsAttribute, kAXChildrenAttribute, kAXRowsAttribute, kAXHeaderAttribute,
  ]

  init(at window: Window, under id: String?, limits: LookLimits = LookLimits()) throws {
    let start = id.map { window.elements[$0] } ?? window.element
    guard let start else { throw Refused.gone }
    var role: CFTypeRef?
    let answer = AXUIElementCopyAttributeValue(start, kAXRoleAttribute as CFString, &role)
    if answer == .apiDisabled { throw Refused.withheld }
    guard answer == .success else { throw Refused.gone }
    let until = ProcessInfo.processInfo.systemUptime + limits.milliseconds / 1000
    var names = NameBook(window)
    if id == nil { names.forgetOld() }
    let frame = Self.frame(of: window.element)
    var waiting: [(AXUIElement, Int)] = [(start, 0)]
    var room = limits.text
    while let (element, depth) = waiting.popLast() {
      guard elements.count < limits.elements, room > 0, ProcessInfo.processInfo.systemUptime < until else {
        complete = false
        break
      }
      if frame.contains(where: { CFEqual($0, element) }) { continue }
      guard var seen = Self.read(element, rows: element == start ? limits.elements : limits.rows) else { continue }
      if seen.shortened { complete = false }
      if let value = seen.value, value.utf8.count > room {
        seen.value = String(value.prefix(room / 4))
        complete = false
      }
      if element != window.element || id != nil {
        room -= seen.name.utf8.count + (seen.value?.utf8.count ?? 0)
        elements.append(seen.told(names.name(of: element), max(depth - 1, 0)))
      }
      for child in seen.children.reversed() { waiting.append((child, depth + 1)) }
    }
    names.keep()
  }

  private struct Seen {
    let role: String
    let name: String
    var value: String?
    let states: [String]
    let children: [AXUIElement]
    let shortened: Bool

    func told(_ id: String, _ depth: Int) -> [String: Any] {
      ["id": id, "role": plain(role), "name": name, "value": value ?? NSNull(), "states": states, "depth": depth]
    }
    private func plain(_ role: String) -> String {
      let bare = role.hasPrefix("AX") ? String(role.dropFirst(2)) : role
      return bare.reduce(into: "") { $0 += ($1.isUppercase && !$0.isEmpty ? " " : "") + $1.lowercased() }
    }
  }

  /// The buttons and the title every window has: they say nothing of what is in it.
  private static func frame(of window: AXUIElement) -> [AXUIElement] {
    [
      kAXCloseButtonAttribute, kAXMinimizeButtonAttribute, kAXZoomButtonAttribute, kAXFullScreenButtonAttribute,
      kAXTitleUIElementAttribute,
    ].compactMap { attribute(window, $0).map { $0 as! AXUIElement } }
  }

  private static func read(_ element: AXUIElement, rows most: Int) -> Seen? {
    var raw: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(element, wanted as CFArray, [], &raw) == .success,
      let values = raw as? [AnyObject], values.count == wanted.count
    else { return nil }
    func given(_ at: Int) -> AnyObject? {
      let one = values[at]
      if CFGetTypeID(one) == AXValueGetTypeID(), AXValueGetType(one as! AXValue) == .axError { return nil }
      return one is NSNull ? nil : one
    }
    guard let role = given(0) as? String else { return nil }
    let secret = given(1) as? String == (kAXSecureTextFieldSubrole as String)
    let title = [given(2), given(3), given(9)].compactMap { $0 as? String }.first { !$0.isEmpty } ?? ""
    let value = secret ? "[password]" : words(given(4))
    let label = role == kAXStaticTextRole as String && title.isEmpty ? value ?? "" : title
    var states: [String] = []
    if given(5) as? Bool == false { states.append("disabled") }
    if given(6) as? Bool == true { states.append("focused") }
    if given(7) as? Bool == true { states.append("selected") }
    if let open = given(8) as? Bool { states.append(open ? "expanded" : "collapsed") }
    func elements(_ at: Int) -> [AXUIElement]? { (given(at) as? [AXUIElement]).flatMap { $0.isEmpty ? nil : $0 } }
    let rows = elements(13)
    let all = rows ?? elements(12) ?? []
    var children = all
    if all.count > most {
      let seen = rows == nil ? elements(10)?.first : elements(11)?.first
      let from = min(seen.flatMap { one in all.firstIndex { CFEqual($0, one) } } ?? 0, all.count - most)
      children = Array(all[from..<from + most])
      states.append("showing \(from + 1)-\(from + most) of \(all.count)")
    }
    if rows != nil, let header = given(14) { children.insert(header as! AXUIElement, at: 0) }
    return Seen(
      role: secret ? "AXPasswordField" : role, name: label, value: label == value ? nil : value, states: states,
      children: children, shortened: all.count > most)
  }

  private static func words(_ value: AnyObject?) -> String? {
    switch value {
    case let text as String: return text.isEmpty ? nil : text
    case let number as NSNumber: return number.stringValue
    case let date as Date:
      return date.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day().time(includingFractionalSeconds: false))
    default: return nil
    }
  }
}

struct WebArea {
  let element: AXUIElement
  /// Whether it has begun to tell of its content.
  let told: Bool
}

/// The web pages a window shows, not those inside other pages.
func webAreas(in window: AXUIElement) -> [WebArea] {
  var waiting = [window]
  var found: [WebArea] = []
  var left = 2000
  while let element = waiting.popLast(), left > 0 {
    left -= 1
    let children = attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
    if text(element, kAXRoleAttribute) == "AXWebArea" {
      found.append(WebArea(element: element, told: !children.isEmpty))
    } else {
      waiting += children
    }
  }
  return found
}

/// Where the page in a window comes from: of several pages, the largest. A page that is not from a website is told by how
/// it is addressed.
func site(of window: AXUIElement) -> String? {
  func size(_ area: WebArea) -> CGFloat { Box(area.element).map { $0.frame.width * $0.frame.height } ?? 0 }
  let page = webAreas(in: window).max { size($0) < size($1) }?.element
  guard let address = page.flatMap({ attribute($0, kAXURLAttribute) as? URL }), let scheme = address.scheme else { return nil }
  guard let host = address.host, !host.isEmpty else { return "\(scheme):" }
  return "\(scheme)://\(host)\(address.port.map { ":\($0)" } ?? "")"
}

/// Gives an element the name it already had, so that a reference holds from one look to the next.
private struct NameBook {
  private let window: Window
  private var old: [Int: [(String, AXUIElement)]] = [:]
  private var now: [String: AXUIElement]
  private var fresh = false

  init(_ window: Window) {
    self.window = window
    now = window.elements
    for (name, element) in window.elements { old[Int(CFHash(element)), default: []].append((name, element)) }
  }
  mutating func forgetOld() { now = [:] }
  mutating func name(of element: AXUIElement) -> String {
    let known = old[Int(CFHash(element))]?.first { CFEqual($0.1, element) }?.0
    let name = known ?? { window.minted += 1; return "e\(window.minted)" }()
    now[name] = element
    return name
  }
  func keep() { window.elements = now }
}

/// Where in a window its password fields are: a picture of it is given with these painted over.
func secretPlaces(in window: Window) throws -> [CGRect] {
  guard attribute(window.element, kAXRoleAttribute) != nil else { throw Refused.withheld }
  var waiting = [window.element]
  var places: [CGRect] = []
  var left = 6000
  while let element = waiting.popLast(), left > 0 {
    left -= 1
    if text(element, kAXSubroleAttribute) == kAXSecureTextFieldSubrole as String, let box = Box(element) {
      places.append(box.frame)
    }
    waiting += attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
  }
  return places
}
