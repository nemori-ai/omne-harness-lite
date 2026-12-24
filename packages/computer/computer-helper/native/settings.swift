import ApplicationServices

/// The page of the settings of the system where the person says what programs may do. The rows of the sidebar are named
/// for the part of the system that draws each page, in every language, and stay chosen on the pages below it.
private let permissionsPage = "com.apple.settings.PrivacySecurity.extension"

private func first<T>(from root: AXUIElement, atMost: Int, _ wanted: (AXUIElement) throws -> T?) throws -> T? {
  var (queue, at) = ([root], 0)
  while at < min(queue.count, atMost) {
    if let found = try wanted(queue[at]) { return found }
    queue += try attribute(queue[at], kAXChildrenAttribute) as? [AXUIElement] ?? []
    at += 1
  }
  return nil
}

/// Whether a step may go to this window of the settings: not on that page, nor where nobody can tell which page it is.
/// Another page can always be chosen.
func maySet(_ window: Window, _ step: [String: Any]) throws -> Bool {
  if step["do"] as? String == "scroll" { return true }
  let sidebar = try first(from: window.element, atMost: 80) { one in
    try text(one, kAXRoleAttribute) == kAXOutlineRole as String ? one : nil
  }
  guard let sidebar else { return false }
  let spot = (step["at"] as? [String: Any])?["element"] as? String
  var here = spot
  while let name = here {
    if let one = window.elements[name], CFEqual(one, sidebar) { return true }
    here = window.above[name]
  }
  let chosen = try attribute(sidebar, kAXSelectedRowsAttribute) as? [AXUIElement] ?? []
  guard let row = chosen.first else { return false }
  let page = try first(from: row, atMost: 20) { one in
    try text(one, kAXIdentifierAttribute).flatMap { $0.hasPrefix("com.apple.") ? $0 : nil }
  }
  return page != nil && page != permissionsPage
}
