import AppKit
import ApplicationServices

private let windowOf: (@convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError)? = {
  let anywhere = UnsafeMutableRawPointer(bitPattern: -2)
  guard let found = dlsym(anywhere, "_AXUIElementGetWindow") else { return nil }
  return unsafeBitCast(found, to: (@convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError).self)
}()

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func text(_ element: AXUIElement, _ name: String) -> String? { attribute(element, name) as? String }

struct Box {
  let frame: CGRect
  init?(_ element: AXUIElement) {
    guard let place = attribute(element, kAXPositionAttribute), let size = attribute(element, kAXSizeAttribute) else {
      return nil
    }
    var (origin, extent) = (CGPoint.zero, CGSize.zero)
    AXValueGetValue(place as! AXValue, .cgPoint, &origin)
    AXValueGetValue(size as! AXValue, .cgSize, &extent)
    frame = CGRect(origin: origin, size: extent)
  }
}

/// An application built on a web engine draws its content without telling of it until something asks: a browser once its
/// role is asked for, the others once this switch is set, which an application of another kind does not know.
/// Answers whether it took the switch.
private func wake(_ app: AXUIElement) -> Bool {
  _ = attribute(app, kAXRoleAttribute)
  return AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success
}

enum Refused: Error { case gone, withheld, notOnScreen }

/// The number of a window is given out again, so it is told with the process that has it.
func named(_ number: CGWindowID, of pid: pid_t) -> String { "\(pid).\(number)" }

/// A window this helper has told of. The number of the system is given out again once a window is gone; `id` never is.
final class Window {
  let id: String
  let number: CGWindowID
  let run: Run
  let element: AXUIElement
  /// What the last look at it found, by the names it was told under.
  var elements: [String: AXUIElement] = [:]
  var minted = 0

  init(id: String, number: CGWindowID, run: Run, element: AXUIElement) {
    (self.id, self.number, self.run, self.element) = (id, number, run, element)
  }
}

final class WindowBook {
  private var known: [String: Window] = [:]
  private var minted = 0
  /// Told apart from the windows of a helper that ran before this one.
  private let era = String(UInt64(Date().timeIntervalSince1970 * 1000), radix: 36)
  /// The runs that show web content, and when each was first asked to tell of it.
  private var webRuns: [String: Double] = [:]
  private let opensWebAddresses: (Run) -> Bool

  init(opensWebAddresses: @escaping (Run) -> Bool) { self.opensWebAddresses = opensWebAddresses }

  func windows(of run: Run) throws -> [[String: Any]] {
    let app = AXUIElementCreateApplication(run.pid)
    AXUIElementSetMessagingTimeout(app, 2)
    if wake(app) || opensWebAddresses(run), webRuns[run.name] == nil {
      webRuns = webRuns.filter { Run(name: $0.key) != nil }
      webRuns[run.name] = ProcessInfo.processInfo.systemUptime
    }
    var raw: CFTypeRef?
    let answer = AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &raw)
    if answer == .apiDisabled || answer == .cannotComplete && !AXIsProcessTrusted() { throw Refused.withheld }
    let all = raw as? [AXUIElement] ?? []
    let shown = Set(onScreen())
    let now = all.compactMap { element -> (Window, AXUIElement)? in
      var number: CGWindowID = 0
      guard windowOf?(element, &number) == .success, number != 0 else { return nil }
      return (hold(number, run, element), element)
    }
    let kept = Set(now.map(\.0.id))
    known = known.filter { $0.value.run.name != run.name || kept.contains($0.key) }
    return now.map { window, element in
      let size = Box(element)?.frame.size ?? .zero
      return [
        "id": window.id, "title": text(element, kAXTitleAttribute) ?? "", "width": Int(size.width),
        "height": Int(size.height), "onScreen": shown.contains(window.number),
        "number": named(window.number, of: run.pid),
      ]
    }
  }

  func window(_ id: String) throws -> Window {
    guard let window = known[id], Run(name: window.run.name) != nil else { throw Refused.gone }
    var number: CGWindowID = 0
    guard windowOf?(window.element, &number) == .success, number == window.number else {
      known[id] = nil
      throw Refused.gone
    }
    return window
  }

  /// Waits a little for an application that was only just asked for its web content. True while that is still to come:
  /// a window that has none for this long is taken to have none.
  func stillBuilding(_ window: Window, waitSeconds: Double = 1.5, givesUpAfter: Double = 30) async -> Bool {
    guard let asked = webRuns[window.run.name] else { return false }
    let until = ProcessInfo.processInfo.systemUptime + waitSeconds
    while !webAreas(in: window.element).contains(where: \.told) {
      let now = ProcessInfo.processInfo.systemUptime
      if now > asked + givesUpAfter { return false }
      if now > until { return true }
      try? await Task.sleep(for: .milliseconds(50))
    }
    return false
  }

  private func hold(_ number: CGWindowID, _ run: Run, _ element: AXUIElement) -> Window {
    if let same = known.values.first(where: { $0.number == number && $0.run.name == run.name }) { return same }
    minted += 1
    let window = Window(id: "\(era)-\(minted)", number: number, run: run, element: element)
    known[window.id] = window
    return window
  }

  private func onScreen() -> [CGWindowID] {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    return all.compactMap { $0[kCGWindowNumber as String] as? CGWindowID }
  }
}
