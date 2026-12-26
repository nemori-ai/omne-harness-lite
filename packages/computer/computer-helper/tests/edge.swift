import AppKit
import ScreenCaptureKit

/// A window of the desktop of a second display that reaches over its edge: how much of it is drawn on the first display, and,
/// to know that it would be seen, how much of one that is of the first.
@main struct Asked {
  static let app = NSApplication.shared
  static func main() {
    app.setActivationPolicy(.accessory)
    var (ids, count) = ([CGDirectDisplayID](repeating: 0, count: 8), UInt32(0))
    CGGetOnlineDisplayList(8, &ids, &count)
    let all = ids.prefix(Int(count)).map { (id: $0, box: CGDisplayBounds($0)) }
    let (first, second) = (all.first { $0.box.origin == .zero }!, all.first { $0.box.origin != .zero }!)
    // Most of it is where it belongs, and a hundred points are not.
    let side = 300.0
    let isLeft = second.box.maxX <= 0
    let y = max(first.box.minY, second.box.minY) + 100
    let over = CGRect(x: isLeft ? -side + 100 : second.box.minX - 100, y: y, width: side, height: side)
    let own = CGRect(x: 100, y: 100, width: side, height: side)
    Task { @MainActor in
      do {
        let reaches = try await shown(over, of: second, on: first)
        let isIn = try await shown(own, of: first, on: first)
        print("over the edge \(reaches) inside \(isIn)")
      } catch { print("not seen: \(error)") }
      exit(0)
    }
    app.run()
  }
  /// The share of what a window has on a display that is drawn there.
  @MainActor static func shown(
    _ frame: CGRect, of owner: (id: CGDirectDisplayID, box: CGRect), on display: (id: CGDirectDisplayID, box: CGRect)
  ) async throws -> Double {
    if let desktop = Desktops.shown(on: owner.id) { Desktops.give(getpid(), to: desktop) }
    let high = CGDisplayBounds(CGMainDisplayID()).height
    let window = NSWindow(
      contentRect: NSRect(x: frame.minX, y: high - frame.maxY, width: frame.width, height: frame.height), styleMask: [.borderless],
      backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.backgroundColor = NSColor(srgbRed: 1, green: 0, blue: 1, alpha: 1)
    window.orderFrontRegardless()
    defer { window.close() }
    try await Task.sleep(for: .milliseconds(600))
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    let settings = SCStreamConfiguration()
    (settings.width, settings.height, settings.showsCursor) = (Int(display.box.width), Int(display.box.height), false)
    let filter = SCContentFilter(display: content.displays.first { $0.displayID == display.id }!, excludingWindows: [])
    let picture = NSBitmapImageRep(cgImage: try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: settings))
    let part = frame.intersection(display.box)
    var (all, seen) = (0, 0)
    for y in stride(from: Int(part.minY) + 2, to: Int(part.maxY) - 2, by: 3) {
      for x in stride(from: Int(part.minX) + 2, to: Int(part.maxX) - 2, by: 3) {
        all += 1
        if let one = picture.colorAt(x: x, y: y), one.redComponent > 0.8, one.greenComponent < 0.35, one.blueComponent > 0.8 { seen += 1 }
      }
    }
    return all == 0 ? -1 : (Double(seen) / Double(all) * 100).rounded() / 100
  }
}
