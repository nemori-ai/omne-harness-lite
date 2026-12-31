import AppKit
import ApplicationServices

/// Where an element was, counted in the whole list, and what it was called there. Only one that is called something is told
/// by it.
struct Place: Hashable {
  let parent: String
  let at: Int
  let role: String
  let name: String
}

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
    kAXHelpAttribute,
  ]

  init(at window: Window, under id: String?, limits: LookLimits = LookLimits()) throws {
    if window.isMute {
      complete = false
      return
    }
    let start = try id.map { try window.part($0) } ?? window.element
    guard let start else { throw Refused.gone }
    var role: CFTypeRef?
    let answer = AXUIElementCopyAttributeValue(start, kAXRoleAttribute as CFString, &role)
    if answer == .apiDisabled { throw Refused.withheld }
    if answer == .cannotComplete { throw Refused.noAnswer }
    guard answer == .success else { throw Refused.gone }
    let until = ProcessInfo.processInfo.systemUptime + limits.milliseconds / 1000
    var names = NameBook(window)
    let frame = try Self.frame(of: window.element)
    var waiting: [(AXUIElement, Int, (parent: String, at: Int)?)] = [(start, 0, nil)]
    var room = limits.text
    while let (element, depth, spot) = waiting.popLast() {
      guard elements.count < limits.elements, room > 0, ProcessInfo.processInfo.systemUptime < until else {
        complete = false
        break
      }
      if frame.contains(where: { CFEqual($0, element) }) { continue }
      let read: Seen?
      do { read = try Self.read(element, rows: element == start ? limits.elements : limits.rows) } catch {
        // What it told before it stopped answering is told on; when that is nothing, nothing is known.
        if elements.isEmpty { throw error }
        complete = false
        break
      }
      guard var seen = read else { continue }
      if seen.shortened { complete = false }
      if let value = seen.value, value.utf8.count > room {
        seen.value = String(value.prefix(room / 4))
        complete = false
      }
      var named = ""
      if element != window.element || id != nil {
        let place = spot.map { Place(parent: $0.parent, at: $0.at, role: seen.role, name: seen.name) }
        named = names.name(of: element, at: seen.name.isEmpty ? nil : place, under: spot?.parent)
        room -= seen.name.utf8.count + (seen.value?.utf8.count ?? 0)
        elements.append(seen.told(named, max(depth - 1, 0)))
      }
      for (at, child) in seen.children.enumerated().reversed() { waiting.append((child, depth + 1, (named, seen.first + at))) }
    }
    // What a look did not come to may still be there.
    names.keep(forgets: id == nil && (complete || window.elements.count > limits.elements))
  }

  struct Seen {
    let role: String
    let name: String
    var value: String?
    let states: [String]
    let children: [AXUIElement]
    /// How many of the whole list come before those.
    let first: Int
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
  private static func frame(of window: AXUIElement) throws -> [AXUIElement] {
    try [
      kAXCloseButtonAttribute, kAXMinimizeButtonAttribute, kAXZoomButtonAttribute, kAXFullScreenButtonAttribute,
      kAXTitleUIElementAttribute,
    ].compactMap { try attribute(window, $0).map { $0 as! AXUIElement } }
  }

  static func read(_ element: AXUIElement, rows most: Int) throws -> Seen? {
    guard let values = try attributes(element, wanted) else { return nil }
    func given(_ at: Int) -> AnyObject? { values[at] }
    guard let role = given(0) as? String else { return nil }
    let secret = given(1) as? String == (kAXSecureTextFieldSubrole as String)
    // What a person sees only while the pointer rests on it; a button with nothing but a picture has no other name.
    let title = [given(2), given(3), given(9), given(15)].compactMap { $0 as? String }.first { !$0.isEmpty } ?? ""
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
    var (children, first) = (all, 0)
    if all.count > most {
      let seen = rows == nil ? elements(10)?.first : elements(11)?.first
      let from = min(seen.flatMap { one in all.firstIndex { CFEqual($0, one) } } ?? 0, all.count - most)
      (children, first) = (Array(all[from..<from + most]), from)
      states.append("showing \(from + 1)-\(from + most) of \(all.count)")
    }
    if rows != nil, let header = given(14) { children.insert(header as! AXUIElement, at: 0) }
    return Seen(
      role: secret ? "AXPasswordField" : given(1) as? String == "AXHostingView" ? "AXHostingView" : role, name: label, value: label == value ? nil : value, states: states,
      children: children, first: first, shortened: all.count > most)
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

/// Many at once: one question to the application in place of one for each. Nil for an element that went meanwhile, or
/// that tells nothing of itself.
func attributes(_ element: AXUIElement, _ names: [String]) throws -> [AnyObject?]? {
  var raw: CFArray?
  let answer = AXUIElementCopyMultipleAttributeValues(element, names as CFArray, [], &raw)
  if answer == .cannotComplete { throw Refused.noAnswer }
  guard answer == .success, let values = raw as? [AnyObject], values.count == names.count else { return nil }
  return try values.map { one in
    guard CFGetTypeID(one) == AXValueGetTypeID(), AXValueGetType(one as! AXValue) == .axError else {
      return one is NSNull ? nil : one
    }
    var error = AXError.success
    AXValueGetValue(one as! AXValue, .axError, &error)
    if error == .cannotComplete { throw Refused.noAnswer }
    return nil
  }
}

struct WebArea {
  let element: AXUIElement
  /// Whether it has begun to tell of its content.
  let told: Bool
}

/// The web pages a window shows, not those inside other pages.
func webAreas(in window: AXUIElement) throws -> [WebArea] {
  var waiting = [window]
  var found: [WebArea] = []
  var left = 2000
  while let element = waiting.popLast(), left > 0 {
    left -= 1
    let children = try attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
    if try text(element, kAXRoleAttribute) == "AXWebArea" {
      found.append(WebArea(element: element, told: !children.isEmpty))
    } else {
      waiting += children
    }
  }
  return found
}

/// Where the page in a window comes from: of several pages, the largest. A page that is not from a website is told by how
/// it is addressed.
func siteShown(in window: AXUIElement) throws -> String? {
  func size(_ area: WebArea) throws -> CGFloat { try Box(area.element).map { $0.frame.width * $0.frame.height } ?? 0 }
  let page = try webAreas(in: window).max { try size($0) < size($1) }?.element
  guard let address = try page.flatMap({ try attribute($0, kAXURLAttribute) as? URL }), let scheme = address.scheme else { return nil }
  guard let host = address.host, !host.isEmpty else { return "\(scheme):" }
  return "\(scheme)://\(host)\(address.port.map { ":\($0)" } ?? "")"
}

/// Gives an element the name it already had, so that a reference holds from one look to the next. What a list does not show
/// yet, some applications make anew each time they are asked: there it is the same as long as it is called the same, in the
/// same place of the same element.
private struct NameBook {
  private let window: Window
  private var old: [Int: [(String, AXUIElement)]] = [:]
  private var now: [String: AXUIElement] = [:]
  private var taken: Set<String> = []
  private let placed: [Place: String]
  private var places: [String: Place] = [:]
  private var above: [String: String] = [:]

  init(_ window: Window) {
    self.window = window
    placed = Dictionary(window.places.map { ($1, $0) }, uniquingKeysWith: { $1 })
    for (name, element) in window.elements { old[Int(CFHash(element)), default: []].append((name, element)) }
  }
  mutating func name(of element: AXUIElement, at place: Place?, under parent: String?) -> String {
    let known = old[Int(CFHash(element))]?.first { CFEqual($0.1, element) }?.0
    let name = known ?? place.flatMap { placed[$0] }.flatMap { taken.contains($0) || lives($0) ? nil : $0 } ?? { window.minted += 1; return "e\(window.minted)" }()
    now[name] = element
    taken.insert(name)
    if let place { places[name] = place }
    if let parent { above[name] = parent }
    return name
  }
  /// One that is still there keeps its name, wherever it went.
  private func lives(_ name: String) -> Bool {
    guard let one = window.elements[name] else { return false }
    return (try? text(one, kAXRoleAttribute) != nil) ?? true
  }
  func keep(forgets: Bool) {
    window.elements = forgets ? now : window.elements.merging(now) { $1 }
    // Of two that were at one place, it is the one that is there now.
    let held = Set(places.values)
    window.places = forgets ? places : window.places.filter { !held.contains($1) }.merging(places) { $1 }
    window.above = forgets ? above : window.above.merging(above) { $1 }
  }
}

/// Where in a window its password fields are: a picture of it is given with these painted over. Of a table only the rows
/// that show are gone through, for the picture has no others. Throws rather than tell only some of them.
func secretPlaces(in window: Window, milliseconds: Double = 4000) throws -> [CGRect] {
  if window.isMute { throw Refused.passwordsUnsure }
  guard try attribute(window.element, kAXRoleAttribute) != nil else { throw Refused.withheld }
  let wanted = [
    kAXSubroleAttribute, kAXPositionAttribute, kAXSizeAttribute, kAXChildrenAttribute, kAXVisibleRowsAttribute,
    kAXHeaderAttribute,
  ]
  let until = ProcessInfo.processInfo.systemUptime + milliseconds / 1000
  var waiting = [window.element]
  var places: [CGRect] = []
  while let element = waiting.popLast() {
    guard ProcessInfo.processInfo.systemUptime < until else { throw Refused.passwordsUnsure }
    guard let told = try attributes(element, wanted) else { continue }
    if told[0] as? String == kAXSecureTextFieldSubrole as String {
      guard let place = told[1], let size = told[2] else { throw Refused.passwordsUnsure }
      places.append(Box(place: place, size: size).frame)
    }
    if let rows = told[4] as? [AXUIElement], !rows.isEmpty {
      waiting += rows
      if let header = told[5] { waiting.append(header as! AXUIElement) }
    } else {
      waiting += told[3] as? [AXUIElement] ?? []
    }
  }
  return places
}
