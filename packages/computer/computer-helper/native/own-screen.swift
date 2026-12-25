// The screen of the agents: a display of this login session that nobody looks at but in omne. The displays of the person
// stay as they are, and it touches them at one corner only, so that their pointer has no way onto it.
import AppKit

private struct Displays: Equatable {
  struct One: Equatable { let id: CGDirectDisplayID; let bounds: CGRect; let mirrors: CGDirectDisplayID }
  let all: [One]
  init(without own: CGDirectDisplayID?) {
    var (ids, count) = ([CGDirectDisplayID](repeating: 0, count: 32), UInt32(0))
    CGGetOnlineDisplayList(32, &ids, &count)
    all = ids.prefix(Int(count)).filter { $0 != own }.sorted().map {
      One(id: $0, bounds: CGDisplayBounds($0), mirrors: CGDisplayMirrorsDisplay($0))
    }
  }
}

final class OwnScreen: @unchecked Sendable {
  private static let size = (width: UInt32(2560), height: UInt32(1600))
  private let lock = NSLock()
  private var display: CGVirtualDisplay?
  /// Several applications may be started at once, and there is one screen: whoever comes second waits for the first.
  private let opening = NSLock()
  var id: CGDirectDisplayID? { lock.withLock { display?.displayID } }
  /// Nil while there is none, or once the system took it away.
  var frame: CGRect? { id.flatMap { CGDisplayIsOnline($0) != 0 ? CGDisplayBounds($0) : nil } }
  /// The displays a person can see.
  var persons: [CGRect] { Displays(without: id).all.map(\.bounds) }
  var desktop: UInt64? { id.flatMap(Desktops.shown) }
  /// Of the person: the one shown where a window is to go, or else on their main display.
  func desktop(at box: CGRect?) -> UInt64? {
    let all = Displays(without: id).all
    let one = box.flatMap { box in all.first { $0.bounds.contains(CGPoint(x: box.midX, y: box.midY)) } }
    return Desktops.shown(on: one?.id ?? CGMainDisplayID())
  }

  /// Waits until it is there; not for the main thread.
  func opens() -> CGRect? {
    opening.lock()
    defer { opening.unlock() }
    if let frame { return frame }
    // One built for trials adds none to the machine of a person who was not asked.
    if trial, !FileManager.default.fileExists(atPath: "/tmp/omne-own-screen-allowed") { return nil }
    let before = Displays(without: nil)
    guard let made = Self.made(), waits({ CGDisplayIsOnline(made.displayID) != 0 && CGDisplayBounds(made.displayID).width > 0 })
    else { return nil }
    lock.withLock { display = made }
    usleep(300_000)
    if Displays(without: made.displayID) != before || !Self.isApart(made.displayID, before) { settles(before, made.displayID) }
    return frame
  }
  func closes() { lock.withLock { display = nil } }
  /// Where it touches the displays of the person at one corner only: along an edge their pointer would go over to it.
  private static func corner(of all: Displays) -> CGPoint? {
    all.all.max { $0.bounds.maxX < $1.bounds.maxX }.map { CGPoint(x: $0.bounds.maxX, y: $0.bounds.maxY) }
  }
  private static func isApart(_ own: CGDirectDisplayID, _ all: Displays) -> Bool {
    corner(of: all).map { CGDisplayBounds(own).origin == $0 } ?? true
  }

  private static func made() -> CGVirtualDisplay? {
    let what = CGVirtualDisplayDescriptor()
    what.name = "omne"
    (what.maxPixelsWide, what.maxPixelsHigh) = size
    what.sizeInMillimeters = CGSize(width: 25.4 * Double(size.width) / 110, height: 25.4 * Double(size.height) / 110)
    (what.whitePoint, what.redPrimary) = (CGPoint(x: 0.3125, y: 0.3291), CGPoint(x: 0.6797, y: 0.3203))
    (what.greenPrimary, what.bluePrimary) = (CGPoint(x: 0.2559, y: 0.6983), CGPoint(x: 0.1494, y: 0.0557))
    // Always the same one, so the system knows where it stood.
    (what.vendorID, what.productID, what.serialNum) = (0x0505, 0x5679, trial ? 0x6002 : 0x6003)
    what.queue = .global(qos: .userInitiated)
    let settings = CGVirtualDisplaySettings()
    settings.modes = [CGVirtualDisplayMode(width: size.width, height: size.height, refreshRate: 60)]
    guard let display = CGVirtualDisplay(descriptor: what), display.apply(settings) else { return nil }
    return display
  }
  private func waits(_ so: () -> Bool) -> Bool {
    for _ in 0..<200 { if so() { return true }; usleep(10_000) }
    return false
  }
  /// Puts the displays of the person back as they were, where the system moved them for the new one.
  private func settles(_ before: Displays, _ own: CGDirectDisplayID) {
    var config: CGDisplayConfigRef?
    guard CGBeginDisplayConfiguration(&config) == .success, let config else { return }
    if CGDisplayIsInMirrorSet(own) != 0 { CGConfigureDisplayMirrorOfDisplay(config, own, 0) }
    for one in before.all where one.mirrors == 0 {
      if CGDisplayMirrorsDisplay(one.id) != 0 { CGConfigureDisplayMirrorOfDisplay(config, one.id, 0) }
      CGConfigureDisplayOrigin(config, one.id, Int32(one.bounds.minX), Int32(one.bounds.minY))
    }
    if let far = Self.corner(of: before) { CGConfigureDisplayOrigin(config, own, Int32(far.x), Int32(far.y)) }
    CGCompleteDisplayConfiguration(config, .forSession)
  }
}

/// A desktop of the system, as the mission control of a person has them: each display shows one of its own. An application
/// that is given to one opens its windows there from the first, and those it has go there, whatever it does itself.
enum Desktops {
  private static let connection: (@convention(c) () -> Int32)? = skyLight("SLSMainConnectionID")
  private static let managed: (@convention(c) (Int32) -> Unmanaged<CFArray>?)? = skyLight("SLSCopyManagedDisplaySpaces")
  private static let assign: (@convention(c) (Int32, pid_t, UInt64) -> Int32)? = skyLight("SLSProcessAssignToSpace")

  /// The one a display shows now; nil where all displays share theirs.
  static func shown(on display: CGDirectDisplayID) -> UInt64? {
    guard let id = connection?(), let all = managed?(id)?.takeRetainedValue() as? [[String: Any]],
      let uuid = CGDisplayCreateUUIDFromDisplayID(display)?.takeRetainedValue(),
      let name = CFUUIDCreateString(nil, uuid) as String?
    else { return nil }
    let one = all.first { $0["Display Identifier"] as? String == name }?["Current Space"] as? [String: Any]
    return (one?["ManagedSpaceID"] as? NSNumber)?.uint64Value
  }
  private static let tellsCovered: (@convention(c) (Int32, CGWindowID, Bool, UnsafeMutablePointer<UInt8>?) -> Int32)? =
    skyLight("SLSPackagesEnableWindowOcclusionNotifications")
  /// An application that hears that a window of it is covered may stop drawing it, and an engine of pages forgets what is in
  /// it. One that is not told goes on; it has to be uncovered when that begins. Answers whether it was told before.
  static func tells(_ window: CGWindowID, whenCovered isTold: Bool) -> Bool {
    var before: UInt8 = 0
    guard let id = connection?(), tellsCovered?(id, window, isTold, &before) == 0 else { return false }
    return before != 0
  }
  /// It keeps to that desktop until it is given to another. One that has not yet spoken to the window server is not heard of.
  static func give(_ pid: pid_t, to desktop: UInt64) {
    if let id = connection?() { _ = assign?(id, pid, desktop) }
  }
}
