import AppKit
import ScreenCaptureKit

/// The screens of this machine, told in the way every backend of a screen tells them.
func screens() -> [[String: Any]] {
  NSScreen.screens.compactMap { screen in
    guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID,
      let mode = CGDisplayCopyDisplayMode(id)
    else { return nil }
    let frame = CGDisplayBounds(id)
    return [
      "id": String(id), "name": screen.localizedName, "primary": CGDisplayIsMain(id) != 0,
      "scale": Double(mode.pixelWidth) / Double(mode.width),
      "pixels": ["width": mode.pixelWidth, "height": mode.pixelHeight],
      "origin": ["x": frame.minX, "y": frame.minY],
    ]
  }
}

/// The parts of the system that are the screen itself: what a person sees around every window.
private let furniture: Set = [
  "com.apple.dock", "com.apple.finder", "com.apple.controlcenter", "com.apple.systemuiserver", "com.apple.WindowManager", "com.apple.Spotlight", "com.apple.wallpaper.agent",
  "com.apple.TextInputMenuAgent", "com.apple.TextInputSwitcher", "com.apple.PressAndHold", "com.apple.screencaptureui",
]
private let notices = "com.apple.notificationcenterui"
private let windowServer = "/System/Library/PrivateFrameworks/SkyLight.framework/"

/// Whose a window is, by the process that has it.
private func owner(_ pid: pid_t, _ apps: AppBook) -> [String: Any] {
  guard let app = NSRunningApplication(processIdentifier: pid), let place = app.bundleURL else {
    let path = program(of: pid) ?? ""
    return ["of": path.hasPrefix(windowServer) ? "system" : path.hasPrefix("/System/") ? "unknown-system" : "nobody"]
  }
  guard let facts = apps.facts(at: outermost(place)) else { return ["of": "nobody"] }
  let fromSystem = place.path.hasPrefix("/System/")
  if fromSystem, facts.bundle == notices { return ["of": "notices"] }
  if fromSystem, furniture.contains(facts.bundle) { return ["of": "system"] }
  if fromSystem, facts.part == nil, app.activationPolicy != .regular { return ["of": "unknown-system"] }
  return ["of": "app", "app": facts.told, "run": Run(app)?.name as Any? ?? NSNull()]
}

/// A password manager keeps small programs inside itself that show windows of their own: they are its windows.
func outermost(_ place: URL) -> URL {
  let parts = place.pathComponents
  guard let first = parts.firstIndex(where: { $0.hasSuffix(".app") }) else { return place }
  return URL(fileURLWithPath: NSString.path(withComponents: Array(parts[...first])))
}

private func program(of pid: pid_t) -> String? {
  var path = [CChar](repeating: 0, count: Int(MAXPATHLEN) * 4)
  return proc_pidpath(pid, &path, UInt32(path.count)) > 0 ? String(cString: path) : nil
}

/// The number of a window is given out again, so it is told with the process that has it.
func named(_ number: CGWindowID, of pid: pid_t) -> String { "\(pid).\(number)" }

private func listed() -> [[String: Any]] {
  CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
}
private func number(_ one: [String: Any]) -> CGWindowID? { one[kCGWindowNumber as String] as? CGWindowID }
private func process(_ one: [String: Any]) -> pid_t? { one[kCGWindowOwnerPID as String] as? pid_t }

/// Every window a person can see now, on all layers, front to back, but the pointer itself.
func shown(_ apps: AppBook) -> [[String: Any]] {
  var owners: [pid_t: [String: Any]] = [:]
  return listed().compactMap { one in
    let layer = one[kCGWindowLayer as String] as? Int ?? 0
    guard layer < Int(CGWindowLevelForKey(.cursorWindow)), let number = number(one), let pid = process(one),
      let box = (one[kCGWindowBounds as String] as? NSDictionary).flatMap({ CGRect(dictionaryRepresentation: $0) })
    else { return nil }
    let whose = owners[pid] ?? owner(pid, apps)
    owners[pid] = whose
    return whose.merging([
      "window": named(number, of: pid), "layer": layer, "opacity": one[kCGWindowAlpha as String] as? Double ?? 1,
      "shared": one[kCGWindowSharingState as String] as? Int != 0,
      "bounds": ["x": box.minX, "y": box.minY, "width": box.width, "height": box.height],
    ]) { $1 }
  }
}

/// The system puts named windows together ten times as fast in this call as in the one that is to replace it, which its
/// headers no longer let anybody name. It draws no window that is not named, and none that hangs on one.
private typealias Compose = @convention(c) (CGRect, CFArray, UInt32) -> Unmanaged<CGImage>?
private let compose = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImageFromArray")
  .map { unsafeBitCast($0, to: Compose.self) }

private func composed(_ screen: CGDirectDisplayID, _ windows: [CGWindowID]) -> CGImage? {
  var ids = windows.map { UnsafeRawPointer(bitPattern: UInt($0)) }
  guard let compose, let array = CFArrayCreate(nil, &ids, ids.count, nil) else { return nil }
  return compose(CGDisplayBounds(screen), array, CGWindowImageOption.bestResolution.rawValue)?.takeRetainedValue()
}

private func composedByKit(_ screen: CGDirectDisplayID, _ windows: [CGWindowID], _ mode: CGDisplayMode) async throws -> CGImage {
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  guard let display = content.displays.first(where: { $0.displayID == screen }) else { throw Refused.gone }
  let filter = SCContentFilter(display: display, including: content.windows.filter { windows.contains($0.windowID) })
  let settings = SCStreamConfiguration()
  settings.width = mode.pixelWidth
  settings.height = mode.pixelHeight
  settings.showsCursor = false
  settings.captureResolution = .best
  guard #available(macOS 14.2, *) else { throw CocoaError(.featureUnsupported) }
  filter.includeMenuBar = true
  settings.includeChildWindows = false
  return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: settings)
}

/// A part of one screen, in its pixels, with these windows alone: what came up after they were named is not in it.
func frame(of screen: String, part: CGRect, only: [String]) async throws -> (png: Data, width: Int, height: Int) {
  guard let id = CGDirectDisplayID(screen), screens().contains(where: { $0["id"] as? String == screen }),
    let mode = CGDisplayCopyDisplayMode(id)
  else { throw Refused.gone }
  let wanted = Set(only)
  let windows = listed().compactMap { one -> CGWindowID? in
    guard let number = number(one), let pid = process(one), wanted.contains(named(number, of: pid)) else { return nil }
    return number
  }
  let quick = composed(id, windows).flatMap { $0.width == mode.pixelWidth && $0.height == mode.pixelHeight ? $0 : nil }
  let whole = if let quick { quick } else { try await composedByKit(id, windows, mode) }
  guard let image = whole.cropping(to: part), CGFloat(image.width) == part.width, CGFloat(image.height) == part.height,
    let png = encoded(image)
  else { throw Refused.gone }
  return (png, image.width, image.height)
}
