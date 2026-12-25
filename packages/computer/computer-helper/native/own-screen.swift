// The screen of the agents: a display of this login session that nobody looks at but in omne. The displays of the person
// stay as they are, and it touches them at one corner only, so that their pointer has no way onto it.
import AppKit

private let isTrial = Bundle.main.bundleIdentifier == trialBundle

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
  var id: CGDirectDisplayID? { lock.withLock { display?.displayID } }
  /// Nil while there is none, or once the system took it away.
  var frame: CGRect? { id.flatMap { CGDisplayIsOnline($0) != 0 ? CGDisplayBounds($0) : nil } }
  /// The displays a person can see.
  var persons: [CGRect] { Displays(without: id).all.map(\.bounds) }

  /// Waits until it is there; not for the main thread.
  func opens() -> CGRect? {
    if let frame { return frame }
    // One built for trials adds none to the machine of a person who was not asked.
    if isTrial, !FileManager.default.fileExists(atPath: "/tmp/omne-own-screen-allowed") { return nil }
    let before = Displays(without: nil)
    guard let made = Self.made(), waits({ CGDisplayIsOnline(made.displayID) != 0 && CGDisplayBounds(made.displayID).width > 0 })
    else { return nil }
    lock.withLock { display = made }
    usleep(300_000)
    if Displays(without: made.displayID) != before { settles(before, made.displayID) }
    return frame
  }
  func closes() { lock.withLock { display = nil } }

  private static func made() -> CGVirtualDisplay? {
    let what = CGVirtualDisplayDescriptor()
    what.name = "omne"
    (what.maxPixelsWide, what.maxPixelsHigh) = size
    what.sizeInMillimeters = CGSize(width: 25.4 * Double(size.width) / 110, height: 25.4 * Double(size.height) / 110)
    (what.whitePoint, what.redPrimary) = (CGPoint(x: 0.3125, y: 0.3291), CGPoint(x: 0.6797, y: 0.3203))
    (what.greenPrimary, what.bluePrimary) = (CGPoint(x: 0.2559, y: 0.6983), CGPoint(x: 0.1494, y: 0.0557))
    // Always the same one, so the system knows where it stood.
    (what.vendorID, what.productID, what.serialNum) = (0x0505, 0x5679, isTrial ? 0x6002 : 0x6003)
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
    if let far = before.all.max(by: { $0.bounds.maxX < $1.bounds.maxX })?.bounds {
      CGConfigureDisplayOrigin(config, own, Int32(far.maxX), Int32(far.maxY))
    }
    CGCompleteDisplayConfiguration(config, .forSession)
  }
}
