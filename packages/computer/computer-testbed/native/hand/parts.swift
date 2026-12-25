// Finds one part of a window by what the application says of it, and asks the application to change or to press it.
import AppKit
import ApplicationServices

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func childrenOf(_ element: AXUIElement) -> [AXUIElement] {
  attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
}
func boxOf(_ element: AXUIElement) -> CGRect? {
  guard let at = attribute(element, kAXPositionAttribute), let size = attribute(element, kAXSizeAttribute) else { return nil }
  var (point, extent) = (CGPoint.zero, CGSize.zero)
  AXValueGetValue(at as! AXValue, .cgPoint, &point)
  AXValueGetValue(size as! AXValue, .cgSize, &extent)
  return CGRect(origin: point, size: extent)
}
func actionsOf(_ element: AXUIElement) -> [String] {
  var names: CFArray?
  return AXUIElementCopyActionNames(element, &names) == .success ? names as? [String] ?? [] : []
}

struct Name: Decodable {
  var id: String?
  var title: String?
  var role: String?
  /// Of the part found, the part under this attribute of it.
  var under: String?

  private func fits(_ one: AXUIElement) -> Bool {
    if let id {
      let ids = [kAXIdentifierAttribute, "AXDOMIdentifier"].map { attribute(one, $0) as? String }
      guard ids.contains(id) else { return false }
    }
    if let role, attribute(one, kAXRoleAttribute) as? String != role { return false }
    if let title {
      let words = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute].map { attribute(one, $0) as? String }
      return words.contains(title)
    }
    return id != nil || role != nil
  }
  func find(in pid: pid_t) -> AXUIElement? {
    let app = AXUIElementCreateApplication(pid)
    var queue = attribute(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    var at = 0
    while at < queue.count, at < 3000 {
      if fits(queue[at]) {
        guard let under else { return queue[at] }
        return attribute(queue[at], under).map { $0 as! AXUIElement }
      }
      queue += childrenOf(queue[at])
      at += 1
    }
    return nil
  }
}

/// The item at the end of a path through the menu bar; no menu is opened on the way.
func menuItem(_ pid: pid_t, _ path: [String]) -> AXUIElement? {
  guard let bar = attribute(AXUIElementCreateApplication(pid), kAXMenuBarAttribute) else { return nil }
  return path.reduce(bar as! AXUIElement?) { at, name in
    guard let at else { return nil }
    let below = childrenOf(at).flatMap { attribute($0, kAXRoleAttribute) as? String == kAXMenuRole ? childrenOf($0) : [$0] }
    return below.first { attribute($0, kAXTitleAttribute) as? String == name }
  }
}

/// Everything the application says of its windows, for reading afterwards.
func tree(_ pid: pid_t) -> [[String: Any]] {
  var queue = (attribute(AXUIElementCreateApplication(pid), kAXWindowsAttribute) as? [AXUIElement] ?? []).map { ($0, 0) }
  var (at, said) = (0, [[String: Any]]())
  while at < queue.count, at < 1500 {
    let (one, depth) = queue[at]
    let names = [("role", kAXRoleAttribute), ("subrole", kAXSubroleAttribute), ("id", kAXIdentifierAttribute), ("title", kAXTitleAttribute)]
    var line: [String: Any] = ["depth": depth, "actions": actionsOf(one)]
    for (key, name) in names { line[key] = attribute(one, name) as? String }
    line["settable"] = [kAXValueAttribute, "AXSelectedRows", "AXSelectedTextRange", kAXSelectedAttribute].filter { name in
      var yes: DarwinBoolean = false
      return AXUIElementIsAttributeSettable(one, name as CFString, &yes) == .success && yes.boolValue
    }
    said.append(line)
    queue += childrenOf(one).map { ($0, depth + 1) }
    at += 1
  }
  return said
}
