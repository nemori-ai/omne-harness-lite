import AppKit

struct Seen {
  let id: UInt32
  let pid: pid_t
  let layer: Int
  let bounds: CGRect
  /// A mark in the menu bar, which any program may add there: it lies over no window.
  var isInTheBar: Bool { layer == Int(CGWindowLevelForKey(.statusWindow)) && bounds.height < 45 }
}

/// Every window on the screen, the frontmost first. The pointer itself is one of them, and no part of the order.
func windows() -> [Seen] {
  let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  let all = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] ?? []
  return all.compactMap { one in
    guard let id = one[kCGWindowNumber as String] as? UInt32,
      let pid = one[kCGWindowOwnerPID as String] as? pid_t,
      let box = one[kCGWindowBounds as String] as? NSDictionary,
      let bounds = CGRect(dictionaryRepresentation: box),
      let layer = one[kCGWindowLayer as String] as? Int, layer < Int(CGWindowLevelForKey(.cursorWindow))
    else { return nil }
    return Seen(id: id, pid: pid, layer: layer, bounds: bounds)
  }
}
func windowOf(_ pid: pid_t) -> Seen? {
  windows().filter { $0.pid == pid && $0.layer == 0 }
    .max { $0.bounds.width * $0.bounds.height < $1.bounds.width * $1.bounds.height }
}
func frontPid() -> pid_t { NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0 }
