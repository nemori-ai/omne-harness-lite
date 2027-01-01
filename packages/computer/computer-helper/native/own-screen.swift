// The screen of the agents: a display of this login session that nobody looks at but in omne. The displays of the person
// stay as they are, and it touches them at one corner only, so that their pointer has no way onto it. Where they have none on,
// the system would take it for theirs and put their windows there: another display stands for theirs then.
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
  private typealias Size = (width: UInt32, height: UInt32)
  private static let size = (width: UInt32(2560), height: UInt32(1600))
  /// What the system says made the display it puts there by itself where a machine has none.
  private static let nobody: UInt32 = 0x756e_6b6e
  private let lock = NSLock()
  private var display, standIn: CGVirtualDisplay?
  /// Several applications may be started at once, and there is one screen: whoever comes second waits for the first.
  private let opening = NSLock()
  private let places = WindowPlaces()
  var id: CGDirectDisplayID? { lock.withLock { display?.displayID } }
  /// Nil while there is none, or once the system took it away.
  var frame: CGRect? { id.flatMap { CGDisplayIsOnline($0) != 0 ? CGDisplayBounds($0) : nil } }
  /// The displays a person can see.
  var persons: [CGRect] { Displays(without: id).all.map(\.bounds) }
  var desktop: UInt64? { id.flatMap(Desktops.shown) }
  /// Whether a display is there that a person can look at.
  private var hasPersons: Bool {
    let ours = lock.withLock { [display, standIn].compactMap { $0?.displayID } }
    return Displays(without: nil).all.contains { !ours.contains($0.id) && CGDisplayVendorNumber($0.id) != Self.nobody }
  }
  /// The last display of the person went, and nothing stands for it: their windows are on this one now.
  var isAlone: Bool { !hasPersons && lock.withLock { display != nil && standIn == nil } }
  /// Follows the displays of the person as they come and go.
  func follows() {
    guard let id else { return }
    if let standing = lock.withLock({ standIn?.displayID }), hasPersons {
      // Theirs is the main one before the other goes, or this would be for a moment.
      yields(standing, to: Displays(without: id).all.filter { $0.id != standing }, id)
      lock.withLock { standIn = nil }
      usleep(300_000)
    }
    let persons = Displays(without: id)
    if !persons.all.isEmpty, !Self.isApart(id, persons) { settles(persons, id) }
  }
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
    if !hasPersons, lock.withLock({ standIn == nil }) {
      let size = CGDisplayBounds(CGMainDisplayID()).size
      guard let made = comes("omne, for a display", 0x6004, size.width < 640 ? Self.size : (UInt32(size.width), UInt32(size.height))) else { return nil }
      lock.withLock { standIn = made }
      // The system puts what was on its own display there.
      usleep(500_000)
    }
    let before = Displays(without: nil)
    return places.hold(within: persons) {
      guard let made = comes("omne", trial ? 0x6002 : 0x6003, Self.size) else { return nil }
      lock.withLock { display = made }
      usleep(300_000)
      if Displays(without: made.displayID) != before || !Self.isApart(made.displayID, before) { settles(before, made.displayID) }
      return frame
    }
  }
  /// Whether a window of the person would be moved by its going.
  var isHeld: Bool { WindowPlaces.reachesOut(persons) }
  /// Before this program goes: with it goes whatever it put up, and nobody else would put their windows back.
  func leaves() {
    guard id != nil else { return }
    closes()
    places.settles()
  }
  func closes() { places.hold(within: persons) { lock.withLock { (display, standIn) = (nil, nil) } } }
  /// Where it touches the displays of the person at one corner only: along an edge their pointer would go over to it.
  private static func corner(of all: Displays) -> CGPoint? {
    all.all.max { $0.bounds.maxX < $1.bounds.maxX }.map { CGPoint(x: $0.bounds.maxX, y: $0.bounds.maxY) }
  }
  private static func isApart(_ own: CGDirectDisplayID, _ all: Displays) -> Bool {
    corner(of: all).map { CGDisplayBounds(own).origin == $0 } ?? true
  }

  private func comes(_ name: String, _ number: UInt32, _ size: Size) -> CGVirtualDisplay? {
    guard let made = Self.made(name, number, size), waits({ CGDisplayIsOnline(made.displayID) != 0 && CGDisplayBounds(made.displayID).width > 0 })
    else { return nil }
    return made
  }
  private static func made(_ name: String, _ number: UInt32, _ size: Size) -> CGVirtualDisplay? {
    let what = CGVirtualDisplayDescriptor()
    what.name = name
    (what.maxPixelsWide, what.maxPixelsHigh) = size
    what.sizeInMillimeters = CGSize(width: 25.4 * Double(size.width) / 110, height: 25.4 * Double(size.height) / 110)
    (what.whitePoint, what.redPrimary) = (CGPoint(x: 0.3125, y: 0.3291), CGPoint(x: 0.6797, y: 0.3203))
    (what.greenPrimary, what.bluePrimary) = (CGPoint(x: 0.2559, y: 0.6983), CGPoint(x: 0.1494, y: 0.0557))
    // Always the same one, so the system knows where it stood.
    (what.vendorID, what.productID, what.serialNum) = (0x0505, 0x5679, number)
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
  private func yields(_ standing: CGDirectDisplayID, to theirs: [Displays.One], _ own: CGDirectDisplayID) {
    var config: CGDisplayConfigRef?
    guard let first = theirs.first, CGBeginDisplayConfiguration(&config) == .success, let config else { return }
    let left = theirs.map(\.bounds.minX).min()!, right = theirs.map(\.bounds.maxX).max()! - first.bounds.minX
    for one in theirs { CGConfigureDisplayOrigin(config, one.id, Int32(one.bounds.minX - first.bounds.minX), Int32(one.bounds.minY - first.bounds.minY)) }
    CGConfigureDisplayOrigin(config, standing, Int32(left - first.bounds.minX - CGDisplayBounds(standing).width), 0)
    CGConfigureDisplayOrigin(config, own, Int32(right), Int32(first.bounds.height))
    CGCompleteDisplayConfiguration(config, .forSession)
    usleep(300_000)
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
  private static let spaces: (@convention(c) (Int32, Int32, CFArray) -> Unmanaged<CFArray>?)? = skyLight("SLSCopySpacesForWindows")

  /// The one a display shows now; nil where all displays share theirs.
  static func shown(on display: CGDirectDisplayID) -> UInt64? {
    guard let id = connection?(), let all = managed?(id)?.takeRetainedValue() as? [[String: Any]],
      let uuid = CGDisplayCreateUUIDFromDisplayID(display)?.takeRetainedValue(),
      let name = CFUUIDCreateString(nil, uuid) as String?
    else { return nil }
    let one = all.first { $0["Display Identifier"] as? String == name }?["Current Space"] as? [String: Any]
    return (one?["ManagedSpaceID"] as? NSNumber)?.uint64Value
  }
  static func having(_ window: CGWindowID) -> [UInt64] {
    guard let id = connection?(), let all = spaces?(id, 7, [window] as CFArray)?.takeRetainedValue() as? [NSNumber] else { return [] }
    return all.map(\.uint64Value)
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
