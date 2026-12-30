import AppKit
import ApplicationServices

private let windowOf: (@convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError)? = {
  let anywhere = UnsafeMutableRawPointer(bitPattern: -2)
  guard let found = dlsym(anywhere, "_AXUIElementGetWindow") else { return nil }
  return unsafeBitCast(found, to: (@convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError).self)
}()

/// The number the system gave this window; nil for one that has none, or does not say.
func numberOf(_ window: AXUIElement) -> CGWindowID? {
  var number: CGWindowID = 0
  return windowOf?(window, &number) == .success && number != 0 ? number : nil
}

/// How long an application has to answer one question. Set for this process as a whole: set on one element it holds for
/// that element alone.
func limitEveryQuestion(seconds: Float = 2) {
  AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), seconds)
}

/// Nil when the element has none of it. An application that does not answer is not asked on: each question more would
/// wait as long again.
func attribute(_ element: AXUIElement, _ name: String) throws -> CFTypeRef? {
  var value: CFTypeRef?
  switch AXUIElementCopyAttributeValue(element, name as CFString, &value) {
  case .success: return value
  case .cannotComplete: throw Refused.noAnswer
  default: return nil
  }
}
func text(_ element: AXUIElement, _ name: String) throws -> String? { try attribute(element, name) as? String }

struct Box {
  let frame: CGRect
  init?(_ element: AXUIElement) throws {
    guard let place = try attribute(element, kAXPositionAttribute), let size = try attribute(element, kAXSizeAttribute)
    else { return nil }
    self.init(place: place, size: size)
  }
  init(place: CFTypeRef, size: CFTypeRef) {
    var (origin, extent) = (CGPoint.zero, CGSize.zero)
    AXValueGetValue(place as! AXValue, .cgPoint, &origin)
    AXValueGetValue(size as! AXValue, .cgSize, &extent)
    frame = CGRect(origin: origin, size: extent)
  }
}

/// An application built on a web engine draws its content without telling of it until something asks: a browser once its
/// role is asked for, the others once this switch is set, which an application of another kind does not know.
/// Answers whether it took the switch.
private func wake(_ app: AXUIElement) throws -> Bool {
  _ = try attribute(app, kAXRoleAttribute)
  return AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success
}

enum Refused: String, Error {
  case gone, withheld
  case notOnScreen = "not-on-screen"
  /// The application is there and does not answer: nothing is known of its windows, and none is taken to be gone.
  case noAnswer = "no-answer"
  /// Where the passwords in a window are is not known to the end, so no picture of it is given.
  case passwordsUnsure = "passwords-unsure"
}

/// The number of a window is given out again, so it is told with the process that has it.
func named(_ number: CGWindowID, of pid: pid_t) -> String { "\(pid).\(number)" }

/// A window this helper has told of. The number of the system is given out again once a window is gone; `id` never is.
/// What changes in it is touched only in the lane of its run.
final class Window: @unchecked Sendable {
  let id: String
  let number: CGWindowID
  let run: Run
  var element: AXUIElement
  /// What the last look at it found, by the names it was told under.
  var elements: [String: AXUIElement] = [:]
  var places: [String: Place] = [:]
  /// Whose part each is, as the last look came to it: what an element says of what is above it may be something else.
  var above: [String: String] = [:]
  var minted = 0
  /// Of the settings of the system: the page chosen when it was last asked, and since when it is known to be.
  var page: (name: String, since: Double)?
  /// Its application answers nobody: only the window server knows of it, and nothing of what is in it can be told.
  var isMute = false
  /// Whether one of its pages is known for that of the permissions.
  var tellsPermissions = false

  init(id: String, number: CGWindowID, run: Run, element: AXUIElement) {
    (self.id, self.number, self.run, self.element) = (id, number, run, element)
  }

  /// As it is now: one that a list made anew since is found where it was, if it is still called the same.
  func part(_ name: String) throws -> AXUIElement? {
    guard let known = elements[name] else { return nil }
    if try text(known, kAXRoleAttribute) != nil { return known }
    guard let place = places[name], let above = place.parent.isEmpty ? element : try part(place.parent),
      let children = try Look.read(above, rows: LookLimits().elements)?.children, children.indices.contains(place.at),
      let now = try Look.read(children[place.at], rows: 1), now.role == place.role, now.name == place.name
    else { return nil }
    elements[name] = children[place.at]
    return children[place.at]
  }
}

final class WindowBook: @unchecked Sendable {
  private let lock = NSLock()
  private var known: [String: Window] = [:]
  /// The numbers of those that were known here and have gone: an application may keep one it closed.
  private var closed: Set<String> = []
  private var minted = 0
  /// Told apart from the windows of a helper that ran before this one.
  private let era = String(UInt64(Date().timeIntervalSince1970 * 1000), radix: 36)
  /// The runs that show web content, and when each was first asked to tell of it.
  private var webRuns: [String: Double] = [:]
  private let opensWebAddresses: (Run) -> Bool
  /// Those that an application began and that show windows of their own.
  private let children: (Run) -> [Run]
  private let lanes: Lanes
  private let putAway = PutAway()

  init(_ lanes: Lanes, opensWebAddresses: @escaping (Run) -> Bool, children: @escaping (Run) -> [Run]) {
    (self.lanes, self.opensWebAddresses, self.children) = (lanes, opensWebAddresses, children)
  }

  /// Asks one window in the lane of its run.
  func ask<T>(_ id: String, _ question: @escaping (Window) throws -> T) async throws -> T {
    let window = try window(id)
    return try await lanes.ask(window.run) { [self] in
      try holds(window)
      return try question(window)
    }
  }

  func windows(of run: Run) async throws -> [[String: Any]] {
    try await lanes.ask(run) { [self] in try listed(run) }
  }

  private func listed(_ run: Run) throws -> [[String: Any]] {
    try own(run) + children(run).flatMap { one in (try? own(one)) ?? mute(one) }
  }
  /// What an application began may never answer. It is told all the same, for a person can go on with it.
  private func mute(_ run: Run) -> [[String: Any]] {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    return all.compactMap { one in
      guard one[kCGWindowOwnerPID as String] as? pid_t == run.pid, one[kCGWindowLayer as String] as? Int == 0,
        let number = one[kCGWindowNumber as String] as? CGWindowID,
        let size = (one[kCGWindowBounds as String] as? NSDictionary).flatMap({ CGRect(dictionaryRepresentation: $0) })?.size, size.width > 1, size.height > 1
      else { return nil }
      let window = hold(number, run, AXUIElementCreateApplication(run.pid), isMute: true)
      return [
        "id": window.id, "title": one[kCGWindowName as String] as? String ?? "", "width": Int(size.width), "height": Int(size.height),
        "onScreen": true, "number": named(number, of: run.pid), "asks": false, "document": NSNull(),
      ]
    }
  }
  private func own(_ run: Run) throws -> [[String: Any]] {
    guard AXIsProcessTrusted() else { throw Refused.withheld }
    let app = AXUIElementCreateApplication(run.pid)
    putAway.listens(to: run.pid)
    if try wake(app) || opensWebAddresses(run) { asks(run) }
    let shown = Set(onScreen())
    // An application may tell of one window twice.
    var once: Set<CGWindowID> = []
    let listed = try told(app).compactMap { element in
      try numbered(element).flatMap { once.insert($0).inserted ? hold($0, run, element) : nil }
    }
    let all = listed + (try others(run, than: listed))
    let panels = putAway.panels(of: run.pid, except: Set(all.map(\.number))).map { hold($0, run, $1) }
    return try (all + panels).map { window in
      let element = window.element
      let size = try Box(element)?.frame.size ?? .zero
      return [
        "id": window.id, "title": try text(element, kAXTitleAttribute) ?? "", "width": Int(size.width),
        "height": Int(size.height), "onScreen": shown.contains(window.number),
        "number": named(window.number, of: run.pid),
        // It asks something, and its application takes nothing else before that is answered.
        "asks": try attribute(element, kAXModalAttribute) as? Bool ?? false, "document": try document(element) as Any? ?? NSNull(),
      ]
    }
  }

  private func told(_ app: AXUIElement) throws -> [AXUIElement] {
    var raw: CFTypeRef?
    switch AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &raw) {
    case .success, .noValue, .attributeUnsupported, .notImplemented: return raw as? [AXUIElement] ?? []
    case .apiDisabled: throw Refused.withheld
    default: throw Refused.noAnswer
    }
  }
  /// An application tells of none that is on another desktop of the system, but one known from before answers there too, and
  /// none that has closed does.
  private func others(_ run: Run, than listed: [Window]) throws -> [Window] {
    let ids = Set(listed.map(\.id))
    let missing = lock.withLock { known.values.filter { $0.run.name == run.name && !ids.contains($0.id) } }
    return try missing.sorted { $0.number < $1.number }.filter { window in
      let stands = try numbered(window.element) == window.number
      if !stands { forgets(window) }
      return stands
    }
  }
  private func forgets(_ window: Window) {
    lock.withLock {
      known[window.id] = nil
      closed.insert(named(window.number, of: window.run.pid))
    }
  }
  /// Whether one that is not listed may be there all the same: it was never known here, and the system has it.
  func mayBeThere(_ number: String, of run: Run) -> Bool {
    let parts = number.split(separator: ".")
    guard parts.count == 2, let pid = pid_t(parts[0]), let id = CGWindowID(parts[1]), pid == run.pid || begun(by: run.pid).contains(pid) else { return false }
    guard lock.withLock({ !closed.contains(number) }) else { return false }
    let all = CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]] ?? []
    return all.contains { $0[kCGWindowOwnerPID as String] as? pid_t == pid }
  }
  /// The window that one in front belongs to: what hangs on a window, such as a sheet, has a number of its own.
  func under(_ front: CGWindowID, of run: Run) async throws -> CGWindowID {
    try await lanes.ask(run) { [self] in
      let app = AXUIElementCreateApplication(run.pid)
      if try told(app).contains(where: { try numbered($0) == front }) { return front }
      guard let main = try attribute(app, kAXMainWindowAttribute) else { return front }
      return try numbered(main as! AXUIElement) ?? front
    }
  }

  private func document(_ element: AXUIElement) throws -> String? {
    guard let told = try text(element, kAXDocumentAttribute), let url = URL(string: told), url.isFileURL else { return nil }
    return plainPath(url.path)
  }

  private func window(_ id: String) throws -> Window {
    guard let window = lock.withLock({ known[id] }), Run(name: window.run.name) != nil else { throw Refused.gone }
    return window
  }

  private func holds(_ window: Window) throws {
    guard try window.isMute ? isThere(window) : numbered(window.element) == window.number else {
      forgets(window)
      throw Refused.gone
    }
  }

  private func isThere(_ window: Window) -> Bool {
    let all = CGWindowListCopyWindowInfo([.optionIncludingWindow], window.number) as? [[String: Any]] ?? []
    return all.contains { $0[kCGWindowOwnerPID as String] as? pid_t == window.run.pid }
  }
  private func numbered(_ element: AXUIElement) throws -> CGWindowID? {
    var number: CGWindowID = 0
    let answer = windowOf?(element, &number)
    if answer == .cannotComplete { throw Refused.noAnswer }
    return answer == .success && number != 0 ? number : nil
  }

  private func asks(_ run: Run) {
    lock.withLock {
      guard webRuns[run.name] == nil else { return }
      webRuns = webRuns.filter { Run(name: $0.key) != nil }
      webRuns[run.name] = ProcessInfo.processInfo.systemUptime
    }
  }

  /// Waits a little for an application that was only just asked for its web content. True while that is still to come:
  /// a window that has none for this long is taken to have none.
  func stillBuilding(_ id: String, waitSeconds: Double = 1.5, givesUpAfter: Double = 30) async throws -> Bool {
    let run = try window(id).run
    guard let asked = lock.withLock({ webRuns[run.name] }) else { return false }
    let until = ProcessInfo.processInfo.systemUptime + waitSeconds
    while try await !ask(id, { try webAreas(in: $0.element).contains(where: \.told) }) {
      let now = ProcessInfo.processInfo.systemUptime
      if now > asked + givesUpAfter { return false }
      if now > until { return true }
      try? await Task.sleep(for: .milliseconds(50))
    }
    return false
  }

  private func hold(_ number: CGWindowID, _ run: Run, _ element: AXUIElement, isMute: Bool = false) -> Window {
    lock.withLock {
      if let same = known.values.first(where: { $0.number == number && $0.run.name == run.name }) {
        (same.element, same.isMute) = (element, isMute)
        return same
      }
      minted += 1
      closed.remove(named(number, of: run.pid))
      let window = Window(id: "\(era)-\(minted)", number: number, run: run, element: element)
      window.isMute = isMute
      known[window.id] = window
      return window
    }
  }

  private func onScreen() -> [CGWindowID] {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    return all.compactMap { $0[kCGWindowNumber as String] as? CGWindowID }
  }
}
